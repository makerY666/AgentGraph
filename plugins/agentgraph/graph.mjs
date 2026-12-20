import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  realpathSync,
  existsSync,
  statSync,
  readFileSync,
} from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve, basename, dirname } from "node:path";

const baseHome = process.env.AGENTGRAPH_HOME || join(homedir(), ".agentgraph");
// The host is a property of the installed bundle, never of a tool argument.
export const platform = existsSync(
  new URL("./mcp_config.json", import.meta.url),
)
  ? "antigravity"
  : existsSync(new URL("./cordis.patch.yml", import.meta.url))
    ? "deepseek"
    : "codex";
export const home =
  platform === "codex" ? baseHome : join(baseHome, "hosts", platform);
export const disabledFile = join(home, "disabled");
// The stdio client may filter CODEX_HOME. Recognize an installed Codex
// cache by its layout, without assuming a drive, shell, or user name.
const cache = resolve(import.meta.dirname, "../../..");
const cached =
  basename(cache) === "cache" &&
  basename(dirname(cache)) === "plugins" &&
  basename(dirname(import.meta.dirname)) === "agentgraph" &&
  basename(resolve(import.meta.dirname, "../..")) === "agentgraph-local";
const installed =
  cached || existsSync(new URL("./.codex-plugin/plugin.json", import.meta.url));
const settings = join(
  process.env.CODEX_HOME ||
    (cached ? resolve(cache, "../..") : join(homedir(), ".codex")),
  "config.toml",
);
let settingsStamp,
  configured = false,
  settingOff = false;
export function disabled(requireInstall = false) {
  if (existsSync(disabledFile)) return true;
  // Each host manages its own plugin lifetime.
  if (platform !== "codex") return false;
  // Existing stdio sessions may outlive the native Codex plugin switch.
  // Only inspect the enabled flag in the section emitted by the Codex CLI.
  try {
    const stat = statSync(settings, { throwIfNoEntry: false, bigint: true });
    if (!stat) {
      settingsStamp = undefined;
      return installed || requireInstall;
    }
    const stamp = [stat.ino, stat.mtimeNs, stat.size].join(":");
    if (settingsStamp !== stamp) {
      const section = readFileSync(settings, "utf8")
        .replace(/^\uFEFF/, "")
        .split(/(?=^[ \t]*\[)/m)
        .find((s) =>
          /^[ \t]*\[plugins\.["']agentgraph@agentgraph-local["']\][ \t]*(?:#.*)?\r?$/m.test(
            s,
          ),
        );
      configured = Boolean(
        section &&
        /^[ \t]*enabled[ \t]*=[ \t]*true[ \t]*(?:#.*)?\r?$/m.test(section),
      );
      settingOff = section
        ? /^[ \t]*enabled[ \t]*=[ \t]*false[ \t]*(?:#.*)?\r?$/m.test(section)
        : installed;
      settingsStamp = stamp;
    }
    return settingOff || ((installed || requireInstall) && !configured);
  } catch {
    return true;
  }
}
export function requireEnabled() {
  if (disabled()) throw Error("AgentGraph 已关闭，请先开启插件。");
}
export const now = () => new Date().toISOString();
export const token = () => randomUUID().slice(0, 12);
export const fields =
  "title parent state source description acceptance evidence agent checkpoint next files decision issues tests commit handoff blocker solution failed result milestone priority constraints input output edgeCases notes discovered module".split(
    " ",
  );
export const states = "todo active blocked review done paused cancelled".split(
  " ",
);
export function check(ok, message) {
  if (!ok) throw Error(message);
}
const pathCache = new Map();
export function identify(path) {
  let actual = realpathSync.native(resolve(path)),
    key = actual;
  const cached = pathCache.get(actual);
  if (cached && Date.now() - cached.at < 30000) return cached.result;
  let dir = actual;
  while (!existsSync(join(dir, ".git")) && dirname(dir) !== dir)
    dir = dirname(dir);
  if (existsSync(join(dir, ".git")))
    try {
      const git = (...args) =>
        execFileSync("git", ["-C", actual, "rev-parse", ...args], {
          encoding: "utf8",
          windowsHide: true,
          timeout: 1500,
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
      const common = realpathSync.native(
        git("--path-format=absolute", "--git-common-dir"),
      );
      key = basename(common) === ".git" ? dirname(common) : common;
    } catch {}
  const id = createHash("sha256")
    .update(platform === "codex" ? "" : platform + "\0")
    .update(process.platform === "win32" ? key.toLowerCase() : key)
    .digest("hex")
    .slice(0, 16);
  const result = { id, path: key, name: basename(key) };
  pathCache.set(actual, { at: Date.now(), result });
  return result;
}
export function open() {
  mkdirSync(home, { recursive: true });
  const db = new DatabaseSync(join(home, "graph.sqlite"));
  db.exec(
    "PRAGMA busy_timeout=2500;PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;",
  );
  const version = db.prepare("pragma user_version").get().user_version;
  check(version <= 1, "数据库版本较新，请升级 AgentGraph");
  if (!version)
    db.exec(
      "BEGIN IMMEDIATE;" +
        "CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT,path TEXT,goal TEXT,revision INTEGER DEFAULT 0);" +
        "CREATE TABLE IF NOT EXISTS tasks(p TEXT REFERENCES projects,id TEXT,data TEXT,PRIMARY KEY(p,id));" +
        "CREATE TABLE IF NOT EXISTS agents(p TEXT REFERENCES projects,id TEXT,data TEXT,PRIMARY KEY(p,id));" +
        "CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,p TEXT REFERENCES projects,task TEXT,data TEXT);" +
        "CREATE INDEX IF NOT EXISTS by_project ON events(p,seq);PRAGMA user_version=1;COMMIT;",
    );
  db.exec(
    "CREATE TABLE IF NOT EXISTS reviews(p TEXT REFERENCES projects ON DELETE CASCADE,k TEXT,PRIMARY KEY(p,k))",
  );
  db.exec(
    "CREATE TABLE IF NOT EXISTS acceptances(id INTEGER PRIMARY KEY,p TEXT REFERENCES projects ON DELETE CASCADE,seq INTEGER,status TEXT,note TEXT,at TEXT);CREATE INDEX IF NOT EXISTS accepted_project ON acceptances(p,id)",
  );
  // Each live connection follows the Codex toggle. TEMP triggers leave no
  // persistent lock in the file when the plugin is enabled again.
  let writing = false;
  db.function("agentgraph_off", () => Number(!writing && disabled()));
  for (const table of [
    "tasks",
    "projects",
    "agents",
    "events",
    "reviews",
    "acceptances",
  ])
    for (const action of ["INSERT", "UPDATE", "DELETE"])
      db.exec(
        "CREATE TEMP TRIGGER guard_" +
          table +
          "_" +
          action +
          " BEFORE " +
          action +
          " ON main." +
          table +
          " WHEN agentgraph_off() BEGIN SELECT RAISE(ABORT, 'AgentGraph 已关闭'); END;",
      );
  // Batch updates check the switch once at each transaction boundary.
  writeGuards.set(db, (value) => {
    writing = value;
  });
  return db;
}
const writeGuards = new WeakMap();
export function tx(db, fn, read = false) {
  const guard = !read && writeGuards.get(db);
  if (guard) requireEnabled();
  db.exec(read ? "BEGIN" : "BEGIN IMMEDIATE");
  try {
    if (guard) guard(true);
    let out = fn();
    if (guard) requireEnabled();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  } finally {
    if (guard) guard(false);
  }
}
export const projects = (db) =>
  db.prepare("SELECT * FROM projects ORDER BY rowid").all();
export const project = (db, id) =>
  db.prepare("SELECT * FROM projects WHERE id=?").get(id);
export function init(db, path, name, goal = "") {
  requireEnabled();
  const p = identify(path);
  db.prepare(
    "INSERT OR IGNORE INTO projects(id,name,path,goal) VALUES(?,?,?,?)",
  ).run(p.id, name || p.name, p.path, goal);
  return project(db, p.id);
}
export function rows(db, p, table) {
  return db
    .prepare("SELECT data FROM " + table + " WHERE p=? ORDER BY rowid")
    .all(p)
    .map((x) => JSON.parse(x.data));
}
export function history(
  db,
  p,
  task = "",
  limit = 100,
  before = Number.MAX_SAFE_INTEGER,
) {
  return db
    .prepare(
      "SELECT seq,data FROM events WHERE p=? AND (?='' OR task=?) AND seq<? ORDER BY seq DESC LIMIT ?",
    )
    .all(p, task, task, before, limit)
    .map((x) => ({ ...JSON.parse(x.data), seq: x.seq }));
}
export function presence(db, p, a, event = "MCP") {
  requireEnabled();
  check(a.id && typeof a.id === "string", "需提供身份");
  const prev = db
    .prepare("SELECT data FROM agents WHERE p=? AND id=?")
    .get(p, a.id);
  const prior = JSON.parse(prev?.data || "{}");
  let info = {
    name: a.id,
    session: "",
    role: "unknown",
    parent: "",
    device: hostname(),
    ...prior,
    ...a,
    last: now(),
    event,
  };
  if (a.role === "unknown" && prior.role && prior.role !== "unknown") {
    Object.assign(info, {
      role: prior.role,
      parent: prior.parent,
      name: prior.name,
    });
  }
  db.prepare("INSERT OR REPLACE INTO agents VALUES(?,?,?)").run(
    p,
    a.id,
    JSON.stringify(info),
  );
  db.prepare("UPDATE projects SET revision=revision+1 WHERE id=?").run(p);
  return info;
}
const idle = (t) => ["done", "cancelled"].includes(t.status);
export function derive(tasks) {
  const map = new Map(tasks.map((t) => [t.id, t]));
  const get = (id) => {
    check(map.has(id), "不存在的任务 " + id);
    return map.get(id);
  };
  for (let t of tasks) t.children = [];
  for (let t of tasks) {
    if (t.parent) get(t.parent).children.push(t.id);
    if (t.discovered) get(t.discovered);
  }
  let visiting = new Set(),
    seen = new Set(),
    routes = new Map();
  const longest = (paths) =>
    paths.reduce((a, b) => (a.length >= b.length ? a : b), []);
  // Inherit group prerequisites and cancellation before computing dependents
  // or critical paths. Keep the stored state intact for reopening the group.
  const inherited = new Map();
  function gates(t) {
    if (inherited.has(t)) return inherited.get(t);
    check(!visiting.has(t), "父子关系形成循环 " + t.id);
    visiting.add(t);
    const parent = t.parent ? gates(get(t.parent)) : null;
    const gate = {
      deps: [...new Set([...t.deps, ...(parent?.deps ?? [])])],
      state: parent?.state === "cancelled" ? "cancelled" : t.state,
    };
    inherited.set(t, gate);
    visiting.delete(t);
    return gate;
  }
  tasks.forEach(gates);
  function visit(t) {
    if (seen.has(t)) return;
    check(!visiting.has(t), "父子或依赖关系形成循环 " + t.id);
    visiting.add(t);
    const { state, deps: ids } = gates(t);
    let kids = t.children.map(get),
      deps = ids.map(get);
    for (let x of [...kids, ...deps]) visit(x);
    let live = kids.filter((k) => k.status !== "cancelled");
    let childrenDone = live.every((k) => k.status === "done");
    t.total =
      state === "cancelled"
        ? 0
        : live.length
          ? live.reduce((s, k) => s + k.total, 0)
          : 1;
    t.done =
      t.total === 0
        ? 0
        : live.length
          ? live.reduce((s, k) => s + k.done, 0)
          : Number(state === "done");
    t.waitingFor = deps.filter((x) => x.status !== "done").map((x) => x.id);
    t.status = state;
    if (!["paused", "cancelled", "blocked"].includes(state)) {
      if (live.length && !childrenDone) {
        t.status = live.some((x) => x.status === "blocked")
          ? "blocked"
          : live.some((x) => ["active", "done", "review"].includes(x.status))
            ? "active"
            : live.every((x) => x.status === "waiting")
              ? "waiting"
              : "ready";
      } else if (live.length && childrenDone && state !== "done")
        t.status =
          t.acceptance || t.issues || state === "review" || state === "active"
            ? "review"
            : "done";
      else if (state === "todo") t.status = "ready";
      if (t.waitingFor.length && !["active", "blocked"].includes(t.status))
        t.status = "waiting";
    }
    if (t.status === "waiting" && !live.length) t.done = 0;
    routes.set(
      t,
      idle(t)
        ? []
        : [
            ...new Set([
              ...longest(deps.map((d) => routes.get(d))),
              ...longest(live.map((k) => routes.get(k))),
              t.id,
            ]),
          ],
    );
    visiting.delete(t);
    seen.add(t);
  }
  tasks.forEach(visit);
  function propagate(t, wait = [], hold = false) {
    t.waitingFor = [...new Set([...wait, ...t.waitingFor])];
    if (t.status === "ready") {
      if (hold) t.status = "paused";
      else if (t.waitingFor.length) t.status = "waiting";
    }
    for (let k of t.children)
      propagate(
        get(k),
        t.waitingFor,
        hold || ["blocked", "paused"].includes(t.state),
      );
  }
  tasks.filter((t) => !t.parent).forEach((t) => propagate(t));
  return [...new Set(longest([...routes.values()]))];
}
// A project decision belongs to one exact set of task edits. Presence,
// repository review and retries do not replace or invalidate that evidence.
export function acceptance(db, p, tasks) {
  const seq =
    db.prepare("SELECT max(seq) AS seq FROM events WHERE p=?").get(p).seq ?? 0;
  const last = db
    .prepare(
      "SELECT rowid AS decision,seq AS assessed,status AS outcome,note,at FROM acceptances WHERE p=? ORDER BY rowid DESC LIMIT 1",
    )
    .get(p);
  const roots = tasks.filter(
    (t) => !t.parent && t.status !== "cancelled" && t.module !== "规划档案",
  );
  const ready =
    roots.length > 0 &&
    roots.every((t) => t.status === "done" && t.done === t.total) &&
    roots.some((t) => t.total > 0);
  const status =
    last?.assessed === seq
      ? last.outcome
      : last
        ? "stale"
        : ready
          ? "pending"
          : "open";
  return { seq, ready, status, decision: 0, ...last };
}
export function recordAcceptance(
  db,
  { id, seq, decision, status, note, failedTask },
) {
  requireEnabled();
  return tx(db, () => {
    check(project(db, id), "项目不存在");
    const tasks = rows(db, id, "tasks");
    derive(tasks);
    const current = acceptance(db, id, tasks);
    check(
      seq === current.seq && decision === current.decision,
      "任务或验收记录有变化，请刷新后重新核对",
    );
    check(status === "passed" || status === "failed", "验收结果无效");
    check(
      current.ready || (status === "failed" && current.seq > 0),
      "尚有未完成的交付任务",
    );
    check(
      typeof note === "string" && note.trim() && note.trim().length <= 800,
      "请填写验收依据（1–800 字）",
    );
    if (failedTask) {
      const task = tasks.find((t) => t.id === failedTask);
      check(
        status === "failed" &&
          task &&
          !task.children.length &&
          task.status === "done",
        "只能重新打开已完成的末级任务",
      );
      applyChanges(
        db,
        id,
        [
          {
            id: task.id,
            version: task.version,
            state: "blocked",
            blocker: note.trim(),
            evidence: "",
            reason: "交付验收未通过",
          },
        ],
        "user",
      );
      seq = db
        .prepare("SELECT max(seq) AS seq FROM events WHERE p=?")
        .get(id).seq;
    }
    db.prepare(
      "INSERT INTO acceptances(p,seq,status,note,at) VALUES(?,?,?,?,?)",
    ).run(id, seq, status, note.trim(), now());
    db.prepare("UPDATE projects SET revision=revision+1 WHERE id=?").run(id);
    const refreshed = rows(db, id, "tasks");
    derive(refreshed);
    return acceptance(db, id, refreshed);
  });
}

export function snapshot(db, p, lean = false) {
  return tx(
    db,
    () => {
      let pr = project(db, p);
      check(pr, "项目不存在");
      const tasks = rows(db, p, "tasks"),
        critical = derive(tasks);
      const leaves = tasks.filter(
        (t) => !t.children.length && t.status !== "cancelled",
      );
      let weighted = null;
      if (leaves.length && leaves.every((t) => t.weight > 0))
        weighted =
          leaves.reduce((s, t) => s + (t.status === "done" ? t.weight : 0), 0) /
          leaves.reduce((s, t) => s + t.weight, 0);
      return {
        project: pr,
        acceptance: acceptance(db, p, tasks),
        tasks,
        critical,
        weighted,
        ...(!lean && {
          agents: rows(db, p, "agents"),
          history: history(db, p),
        }),
        revision: pr.revision,
      };
    },
    true,
  );
}
export function update(db, p, changes, actor = "user", identity) {
  requireEnabled();
  return tx(db, () => applyChanges(db, p, changes, actor, identity));
}
// Caller owns the write transaction and can atomically maintain its own
// bookkeeping beside this batch. Never call inside an existing transaction via
// update(), which opens its own BEGIN IMMEDIATE.
export function updateInTransaction(db, p, changes, actor = "user", identity) {
  requireEnabled();
  return applyChanges(db, p, changes, actor, identity);
}
function applyChanges(db, p, changes, actor, identity) {
  check(project(db, p), "项目不存在");
  check(
    Array.isArray(changes) && changes.length && changes.length <= 5000,
    "请提交 1–5000 条变更",
  );
  const map = new Map(rows(db, p, "tasks").map((t) => [t.id, t]));
  // Reject the entire batch before patching. Distinguish omitted versions
  // from actual concurrent edits and make one scoped reread sufficient.
  const missing = [],
    stale = [];
  for (const change of changes) {
    const id = change?.id;
    if (typeof id !== "string" || !map.has(id)) continue;
    const current = map.get(id);
    if (change.version == null) missing.push(id);
    else if (current.version !== change.version) stale.push(id);
  }
  if (missing.length || stale.length) {
    const count = missing.length + stale.length;
    const targets = [...new Set([...missing, ...stale])].slice(0, 12);
    throw Error(
      "版本冲突，整批未写入。" +
        (missing.length ? "缺少 version " + missing.length + " 项。" : "") +
        (stale.length ? "版本不符 " + stale.length + " 项。" : "") +
        "请重新读取 view=handoff targets=" +
        JSON.stringify(targets) +
        (count > 12 ? " 等 " + count + " 项" : "") +
        "，核对后为每个已有任务传入各自的 version。",
    );
  }
  const ids = [],
    at = now(),
    dirty = new Map();
  const put = db.prepare(
    "INSERT INTO tasks VALUES(?,?,?) ON CONFLICT(p,id) DO UPDATE SET data=excluded.data",
  );
  const log = db.prepare("INSERT INTO events(p,task,data) VALUES(?,?,?)");
  function patch(c) {
    const id = c.id || token();
    check(typeof id === "string" && /^[\w.-]{1,80}$/.test(id), "ID 无效");
    const old = map.get(id);
    check(
      !old ? c.version == null || c.version === 0 : c.version === old.version,
      "版本冲突，请重新读取 " + id,
    );
    const t = {
      parent: "",
      state: "todo",
      source: actor === "user" ? "user" : "agent",
      priority: "P2",
      deps: [],
      agent: "",
      created: at,
      started: "",
      finished: "",
      weight: null,
      ...old,
      id,
      version: (old?.version || 0) + 1,
      updated: at,
    };
    for (const key of Object.keys(c)) {
      if (fields.includes(key)) {
        check(typeof c[key] === "string", "无效文本 " + key);
        t[key] = c[key].trim();
      } else
        check(
          [
            "id",
            "version",
            "reason",
            "deps",
            "weight",
            "claim",
            "mergeInto",
          ].includes(key),
          "不支持的字段 " + key,
        );
    }
    if (c.deps !== undefined) {
      check(
        Array.isArray(c.deps) &&
          c.deps.every(
            (x) => typeof x === "string" && /^[\w.-]{1,80}$/.test(x),
          ),
        "依赖必须是任务 ID 数组，无依赖请传 []",
      );
      t.deps = [...new Set(c.deps)];
    }
    if (c.weight !== undefined) {
      check(
        c.weight === null || (Number.isFinite(c.weight) && c.weight > 0),
        "权重必须是正数",
      );
      t.weight = c.weight;
    }
    check(
      t.title &&
        states.includes(t.state) &&
        ["user", "agent", "import"].includes(t.source) &&
        /^P[0-3]$/.test(t.priority),
      "检查标题、状态、来源与优先级",
    );
    if (c.claim) {
      check(
        !old?.agent ||
          old.agent === actor ||
          (old.lease <= Date.now() && old.lease > 0),
        "已有负责人 " + old?.agent,
      );
      t.agent = actor;
      t.state = "active";
    }
    if (
      old?.agent &&
      actor !== "user" &&
      old.agent !== actor &&
      !c.claim &&
      t.agent !== old.agent
    )
      throw Error("请由当前负责人交接");
    if (t.agent !== old?.agent) t.lease = 0;
    if (t.agent === actor && t.state === "active")
      t.lease = Date.now() + 1800000;
    if (t.state === "blocked") check(t.blocker, "请记录阻塞原因");
    if (t.state === "active") t.started ||= at;
    if (t.state !== "active") t.lease = 0;
    if (t.state === "done") {
      check(t.evidence && !t.issues, "完成需要验收证据且无未解决问题");
      if (
        old?.state === "done" &&
        t.acceptance !== old.acceptance &&
        old.evidence === t.evidence
      )
        throw Error("验收条件已变，请补充证据或重新打开");
      t.finished ||= at;
    } else t.finished = "";
    if (c.mergeInto) t.mergedInto = c.mergeInto;
    check(!dirty.has(id), "一个批次内请合并同一任务的修改 " + id);
    map.set(id, t);
    dirty.set(id, { t, old, c });
  }
  for (let c of changes) {
    if (c.mergeInto) {
      let target = map.get(c.mergeInto),
        source = map.get(c.id);
      check(target && source && target !== source, "合并目标无效");
      patch({ ...c, state: "cancelled" });
      for (let t of map.values())
        if (
          t !== source &&
          t.id !== source.id &&
          (t.parent === source.id || t.deps.includes(source.id) || t === target)
        ) {
          patch({
            id: t.id,
            version: t.version,
            parent: t.parent === source.id ? target.id : t.parent,
            deps: [...t.deps, ...(t === target ? source.deps : [])]
              .map((d) => (d === source.id ? target.id : d))
              .filter((d) => d !== t.id),
            ...(t === target
              ? {
                  notes: [
                    target.notes,
                    source.title,
                    source.description,
                    source.acceptance,
                  ]
                    .filter(Boolean)
                    .join("\n"),
                }
              : {}),
            reason: "合并 " + source.id,
          });
        }
    } else patch(c);
    ids.push(c.id || [...dirty.keys()].at(-1));
  }
  const calculated = [...map.values()].map((t) => ({ ...t }));
  derive(calculated);
  let receipt;
  for (let r of calculated) {
    let d = dirty.get(r.id);
    if (d?.t.state === "done" && d.old?.state !== "done")
      check(r.status === "done", "子任务或依赖尚未完成 " + r.id);
    if (!d) continue;
    const { t, old, c } = d;
    const delta = Object.fromEntries(
      Object.keys(t)
        .filter(
          (k) =>
            !["updated", "created", "lease", "version"].includes(k) &&
            JSON.stringify(t[k]) !== JSON.stringify(old?.[k]),
        )
        .map((k) => [k, t[k]]),
    );
    // Retries with identical fields are not progress. Do not move the
    // task clock or consume a version for an unchanged patch.
    if (!Object.keys(delta).length) {
      map.set(t.id, old);
      continue;
    }
    put.run(p, t.id, JSON.stringify(t));
    const entry = log.run(
      p,
      t.id,
      JSON.stringify({
        at,
        actor,
        ...(identity?.session && { session: identity.session }),
        ...(identity?.parent && { parentAgent: identity.parent }),
        ...(identity?.channel && { channel: identity.channel }),
        task: t.id,
        title: t.title,
        reason: String(c.reason || (old ? "更新任务" : "新增任务")),
        changes: delta,
        previous:
          old && Object.fromEntries(Object.keys(delta).map((k) => [k, old[k]])),
      }),
    );
    receipt = { seq: Number(entry.lastInsertRowid), at };
  }
  const result = { ids, versions: ids.map((id) => map.get(id).version) };
  if (!receipt) return result;
  if (identity) {
    presence(db, p, { ...identity, lastWrite: at }, "更新任务");
    // A named agent may write under an alias. Keep the hook's session
    // clock accurate without crediting child updates to their parent.
    if (
      identity.session &&
      identity.session !== identity.id &&
      !identity.parent
    )
      db.prepare(
        "UPDATE agents SET data=json_set(data,'$.lastWrite',?) WHERE p=? AND id=?",
      ).run(at, p, identity.session);
  } else
    db.prepare("UPDATE projects SET revision=revision+1 WHERE id=?").run(p);
  return identity?.channel === "mcp" && platform === "codex"
    ? { ...result, receipt }
    : result;
}
