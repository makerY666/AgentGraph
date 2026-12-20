import { createHash } from "node:crypto";
import { isAbsolute, basename } from "node:path";
import {
  derive,
  init,
  identify,
  project,
  rows,
  tx,
  updateInTransaction,
} from "./graph.mjs";

/*
 * Mirror live DSH sessions into AgentGraph. DSH already records a native
 * todo/write plan and turn boundaries in its append-only session log. This
 * bridge reads those committed events only; it never writes to DSH or infers
 * work from filenames, shell commands, tool arguments or message text.
 */
const hash = (value) => createHash("sha256").update(value).digest("hex");
const sessionKey = (id) => hash("dsh-session\0" + id).slice(0, 12);
const ROOT_SUFFIX = "-session";
const TODO_PREFIX = "-i-";
export const syncTable = "dsh_session_sync";

export function isTopLevel(session) {
  const header = session?.header || {};
  return (
    header.origin !== "subagent" &&
    !(Number(header.delegationDepth) > 0) &&
    typeof header.cwd === "string" &&
    isAbsolute(header.cwd)
  );
}

export function foldSession(events, fallbackTitle = "DSH 会话") {
  let title = "";
  let titleSeq = -1;
  let todos = [];
  let todoSeq = -1;
  let todoTime = null;
  let turn = { state: "none", seq: -1, time: null, code: "" };
  for (const event of events || []) {
    const data = event?.data || {};
    if (event.type === "session/title" && typeof data.title === "string") {
      const next = data.title.trim();
      if (next) {
        title = next;
        titleSeq = event.seq;
      }
    } else if (event.type === "todo/write" && Array.isArray(data.todos)) {
      const seen = new Set();
      todos = [];
      for (const item of data.todos) {
        if (typeof item?.content !== "string") continue;
        const content = item.content.trim();
        const status = item?.status;
        if (!content || seen.has(content)) continue;
        if (!["pending", "in_progress", "completed"].includes(status)) continue;
        seen.add(content);
        todos.push({ content, status });
      }
      todoSeq = event.seq;
      todoTime = event.time ?? null;
    } else if (event.type === "turn/start") {
      turn = {
        state: "running",
        seq: event.seq,
        time: event.time ?? null,
        code: "",
      };
    } else if (event.type === "turn/end") {
      const reason = data.reason || {};
      const kind = typeof reason.kind === "string" ? reason.kind : "unknown";
      const state =
        kind === "completed"
          ? "completed"
          : ["aborted", "interrupted"].includes(kind)
            ? "aborted"
            : ["error", "blocked", "max-tokens"].includes(kind)
              ? "blocked"
              : "paused";
      const code = String(reason.error?.code || reason.error?.message || kind)
        .replace(/[\r\n\t]+/g, " ")
        .slice(0, 120);
      turn = { state, seq: event.seq, time: event.time ?? null, code, kind };
    }
  }
  return {
    title: title || fallbackTitle,
    hasTitle: Boolean(title),
    titleSeq,
    todos,
    todoSeq,
    todoTime,
    turn,
  };
}

const stamp = (time) => {
  const value = Number(time);
  return Number.isFinite(value) && value >= 0
    ? new Date(value).toISOString()
    : "时间未知";
};
const labels = { pending: "todo", in_progress: "active", completed: "done" };
const blockers = {
  error: (code) => "DSH 回合失败：" + (code || "未知错误"),
  blocked: () => "DSH 报告当前回合受阻",
  "max-tokens": () => "DSH 回合达到输出上限（max-tokens）",
};

export function desiredTasks(state, sessionId) {
  const key = sessionKey(sessionId);
  const rootId = "dsh-" + key + ROOT_SUFFIX;
  const title = state.title.trim() || "DSH 会话";
  const todosDone =
    state.todos.length > 0 &&
    state.todos.every((x) => x.status === "completed");
  const base = {
    title,
    source: "import",
    description:
      "由本机 DSH 的运行中会话自动同步；只反映会话日志中的回合边界和原生 todo_write 清单，不代表独立验收。会话 " +
      sessionId +
      "。",
  };
  let root = { ...base, id: rootId, state: "todo" };
  const turn = state.turn || { state: "none" };
  if (turn.state === "running") root.state = "active";
  else if (turn.state === "completed") {
    if (!state.todos.length || todosDone) {
      root.state = "done";
      root.evidence =
        "DSH 会话回合完成（turn/end #" +
        turn.seq +
        "，" +
        stamp(turn.time) +
        "）；由会话日志自动同步，状态来自模型执行报告，不是独立验收。";
    } else root.state = "paused";
  } else if (turn.state === "blocked") {
    root.state = "blocked";
    root.blocker = (
      blockers[turn.kind] ||
      (() => "DSH 回合未正常完成（" + (turn.code || "unknown") + "）")
    )(turn.code);
  } else if (turn.state === "aborted" || turn.state === "paused")
    root.state = "paused";
  const out = [root];
  for (const item of state.todos) {
    const id =
      "dsh-" + key + TODO_PREFIX + hash("todo\0" + item.content).slice(0, 12);
    const task = {
      id,
      title: item.content,
      state: labels[item.status],
      source: "import",
      parent: rootId,
      description:
        "同步自本机 DSH 原生 todo_write（会话 " +
        sessionId +
        "）。状态是模型维护的计划：pending→todo、in_progress→active、completed→done，非独立验收。",
    };
    if (task.state === "done")
      task.evidence =
        "DSH todo_write #" +
        state.todoSeq +
        " 将此项标记为 completed（" +
        stamp(state.todoTime) +
        "）；模型清单状态，非独立验收。";
    out.push(task);
  }
  return out;
}

/* A desired DSH state plus the last AgentGraph snapshot yields the minimal
 * allowed patch. A null result means an idempotent refresh. */
function changeFor(old, d, reason = "DSH 会话自动同步") {
  const add = {};
  for (const key of ["title", "parent", "state", "source", "description"])
    if (d[key] !== undefined && old?.[key] !== d[key]) add[key] = d[key];
  if (d.state === "done") {
    if (
      (old?.state !== "done" || !old?.evidence) &&
      old?.evidence !== d.evidence
    )
      add.evidence = d.evidence;
  } else if (old?.evidence) add.evidence = "";
  if (d.state === "blocked") {
    if (old?.blocker !== d.blocker) add.blocker = d.blocker;
  } else if (old?.blocker) add.blocker = "";
  if (old && !Object.keys(add).length) return null;
  if (!old) {
    Object.assign(add, {
      title: d.title,
      state: d.state,
      source: "import",
      description: d.description,
    });
    if (d.parent !== undefined) add.parent = d.parent;
    if (d.state === "done") add.evidence = d.evidence;
    if (d.state === "blocked") add.blocker = d.blocker;
  }
  return {
    ...(old ? { id: d.id, version: old.version } : { id: d.id }),
    ...add,
    reason,
  };
}

const schema = `CREATE TABLE IF NOT EXISTS ${syncTable} (
  p TEXT NOT NULL,
  session TEXT NOT NULL,
  task TEXT NOT NULL,
  kind TEXT NOT NULL,
  version INTEGER NOT NULL,
  state TEXT,
  synced TEXT NOT NULL,
  overridden INTEGER NOT NULL DEFAULT 0,
  scope TEXT NOT NULL DEFAULT 'active',
  PRIMARY KEY (p, session, task)
)`;

export class DshSessionSync {
  constructor({
    db,
    log = () => {},
    clock = () => Date.now(),
    retryDelays = [200, 1000],
  }) {
    this.db = db;
    this.log = log;
    this.clock = clock;
    this.retryDelays = retryDelays;
    this.closed = false;
    this.jobs = new Map();
    this.gone = new Set();
    this.monitored = new Set();
    this.chain = Promise.resolve();
    db.exec(schema);
    // Earlier builds mirrored every loaded session. Existing rows have no
    // scope and are marked legacy so the live scan can remove them. Fresh
    // rows are active-scope and are intentionally limited to running turns.
    const columns = db.prepare(`PRAGMA table_info(${syncTable})`).all();
    if (!columns.some((column) => column.name === "scope"))
      db.exec(
        `ALTER TABLE ${syncTable} ADD COLUMN scope TEXT NOT NULL DEFAULT 'legacy'`,
      );
  }
  now() {
    return new Date(this.clock()).toISOString();
  }
  actor(sessionId) {
    return "dsh-monitor-" + sessionKey(sessionId);
  }
  identity(sessionId, name) {
    const actor = this.actor(sessionId);
    return {
      id: actor,
      session: sessionId,
      channel: "dsh-monitor",
      name: String(name || "DSH 会话").slice(0, 200),
      role: "unknown",
      lastWrite: this.now(),
    };
  }
  warn(error) {
    try {
      this.log(
        "DSH 会话自动同步失败：" + (error?.stack || error?.message || error),
      );
    } catch {}
  }
  dispose() {
    this.closed = true;
    this.jobs.clear();
    this.monitored.clear();
  }
  eligible(session) {
    return isTopLevel(session);
  }
  schedule(session) {
    if (this.closed || !this.eligible(session)) return;
    const id = String(session.id);
    this.gone.delete(id);
    const existing = this.jobs.get(id);
    if (existing) {
      existing.dirty = true;
      existing.session = session;
      existing.epoch++;
      return;
    }
    const job = { session, dirty: false, epoch: 0 };
    this.jobs.set(id, job);
    this.enqueue(async () => {
      let failures = 0;
      try {
        while (
          !this.closed &&
          !this.gone.has(id) &&
          this.jobs.get(id) === job
        ) {
          job.dirty = false;
          const epoch = job.epoch;
          let error = null;
          try {
            await this.refresh(
              job.session,
              () =>
                this.jobs.get(id) === job &&
                job.epoch === epoch &&
                !this.gone.has(id),
            );
          } catch (cause) {
            error = cause;
            this.warn(cause);
          }
          if (this.closed || this.gone.has(id) || this.jobs.get(id) !== job)
            return;
          if (job.dirty) {
            failures = 0;
            continue;
          }
          if (!error) {
            failures = 0;
            break;
          }
          if (failures >= this.retryDelays.length) break;
          const delay = this.retryDelays[failures++];
          await new Promise((resolve) => {
            const timer = setTimeout(resolve, delay);
          });
          if (job.dirty) {
            failures = 0;
            continue;
          }
        }
      } finally {
        if (this.jobs.get(id) === job) this.jobs.delete(id);
      }
    });
  }
  enqueue(task) {
    this.chain = this.chain.then(task, task).catch((error) => {
      if (!this.closed) this.warn(error);
    });
    return this.chain;
  }
  scan(sessions) {
    const live = new Set();
    for (const session of sessions) {
      if (!this.eligible(session)) continue;
      live.add(String(session.id));
      this.schedule(session);
    }
    return this.enqueue(() => {
      if (this.closed) return;
      this.pruneLegacy();
      this.pauseMissing(live);
    });
  }
  async refresh(session, current = () => true) {
    if (this.closed) return null;
    const id = String(session?.id || "");
    if (!id || !this.eligible(session) || this.gone.has(id)) return null;
    const events = await session.readEvents();
    if (this.closed || this.gone.has(id) || !current()) return null;
    const fallback =
      basename(session.header.cwd.replace(/[\\/]+$/, "")) || "DSH 会话";
    const state = foldSession(events, fallback);
    const running = state.turn.state === "running";
    if (running) this.monitored.add(id);
    else if (!this.monitored.has(id)) return null;
    const result = this.apply(id, session.header, state);
    if (result && running)
      this.db
        .prepare(`UPDATE ${syncTable} SET scope='active' WHERE session=?`)
        .run(id);
    if (result && !running) this.monitored.delete(id);
    return result;
  }
  projectFor(header) {
    const located = identify(header.cwd);
    let pr = project(this.db, located.id);
    if (!pr) pr = init(this.db, header.cwd, located.name);
    return pr;
  }
  apply(sessionId, header, state) {
    let pr;
    try {
      pr = this.projectFor(header);
    } catch (error) {
      this.warn(error);
      return null;
    }
    const p = pr.id;
    const managed = this.db
      .prepare(`SELECT * FROM ${syncTable} WHERE p=? AND session=?`)
      .all(p, sessionId);
    const recs = new Map(managed.map((r) => [r.task, r]));
    const tasks = new Map(rows(this.db, p, "tasks").map((t) => [t.id, t]));
    const [rootDesired, ...todoDesired] = desiredTasks(state, sessionId);
    const desiredIds = new Set([
      rootDesired.id,
      ...todoDesired.map((d) => d.id),
    ]);
    const overrides = new Set();
    const removed = [];
    for (const rec of managed) {
      if (rec.kind !== "todo" || rec.overridden || desiredIds.has(rec.task))
        continue;
      const old = tasks.get(rec.task);
      if (!old) {
        overrides.add(rec.task);
        continue;
      }
      if (old.version !== rec.version) {
        overrides.add(rec.task);
        continue;
      }
      // Keep an automatic item that a manual task still builds on. It turns
      // into a user-owned anchor instead of leaving a dangling reference.
      const referenced = [...tasks.values()].some(
        (t) =>
          t.id !== rec.task &&
          (t.parent === rec.task ||
            t.discovered === rec.task ||
            (t.deps || []).includes(rec.task)),
      );
      if (referenced) overrides.add(rec.task);
      else removed.push(rec);
    }
    const rootRec = recs.get(rootDesired.id),
      rootOld = tasks.get(rootDesired.id);
    let rootManaged = true;
    if (rootRec?.overridden) rootManaged = false;
    else if (rootRec && (!rootOld || rootOld.version !== rootRec.version)) {
      overrides.add(rootDesired.id);
      rootManaged = false;
    } else if (!rootRec && rootOld) rootManaged = false;
    const rootPlan = [],
      childPlan = [];
    if (rootManaged) {
      let provisional = rootDesired;
      if (
        rootDesired.state === "done" &&
        !(rootOld?.state === "done" && rootOld.evidence)
      ) {
        provisional = { ...rootDesired, state: "active" };
        delete provisional.evidence;
      }
      const change = changeFor(rootOld, provisional);
      if (change)
        rootPlan.push({
          d: { id: rootDesired.id, kind: "session", state: provisional.state },
          change,
        });
    }
    for (const d of todoDesired) {
      const rec = recs.get(d.id),
        old = tasks.get(d.id);
      if (rec?.overridden) continue;
      if (rec && (!old || old.version !== rec.version)) {
        overrides.add(d.id);
        continue;
      }
      if (!rec && old) {
        overrides.add(d.id);
        continue;
      }
      const change = changeFor(old, d);
      if (change)
        childPlan.push({
          d: { id: d.id, kind: "todo", state: d.state },
          change,
        });
    }
    // Even with no provisional diff, a completed turn must enter the
    // transaction below to re-evaluate the final child graph for root done.
    if (
      !rootPlan.length &&
      !childPlan.length &&
      !overrides.size &&
      !removed.length &&
      !(rootManaged && rootDesired.state === "done")
    )
      return { project: p, createdOrUpdated: 0, removed: 0 };
    const at = this.now();
    const changedIds = new Set();
    let removedCount = 0;
    tx(this.db, () => {
      const actor = this.actor(sessionId),
        identity = this.identity(sessionId, state.title);
      const applyBatch = (batch, progress = false) => {
        if (!batch.length) return;
        const receipt = updateInTransaction(
          this.db,
          p,
          batch.map((x) => x.change),
          actor,
          identity,
        );
        for (let i = 0; i < batch.length; i++) {
          const { d } = batch[i];
          this.db
            .prepare(
              `INSERT INTO ${syncTable}(p,session,task,kind,version,state,synced,overridden,scope) VALUES(?,?,?,?,?,?,?,0,'active') ON CONFLICT(p,session,task) DO UPDATE SET kind=excluded.kind,version=excluded.version,state=excluded.state,synced=excluded.synced,scope='active'`,
            )
            .run(p, sessionId, d.id, d.kind, receipt.versions[i], d.state, at);
          if (progress) changedIds.add(d.id);
        }
      };
      applyBatch(rootPlan, true);
      for (const rec of removed) {
        this.db
          .prepare("DELETE FROM events WHERE p=? AND task=?")
          .run(p, rec.task);
        this.db
          .prepare("DELETE FROM tasks WHERE p=? AND id=?")
          .run(p, rec.task);
        this.db
          .prepare(
            `DELETE FROM ${syncTable} WHERE p=? AND session=? AND task=?`,
          )
          .run(p, sessionId, rec.task);
        removedCount++;
      }
      if (removed.length)
        this.db
          .prepare("UPDATE projects SET revision=revision+1 WHERE id=?")
          .run(p);
      if (childPlan.length) {
        const receipt = updateInTransaction(
          this.db,
          p,
          childPlan.map((x) => x.change),
          actor,
          identity,
        );
        for (let i = 0; i < childPlan.length; i++) {
          const { d } = childPlan[i];
          this.db
            .prepare(
              `INSERT INTO ${syncTable}(p,session,task,kind,version,state,synced,overridden,scope) VALUES(?,?,?,?,?,?,?,0,'active') ON CONFLICT(p,session,task) DO UPDATE SET kind=excluded.kind,version=excluded.version,state=excluded.state,synced=excluded.synced,scope='active'`,
            )
            .run(p, sessionId, d.id, d.kind, receipt.versions[i], d.state, at);
          changedIds.add(d.id);
        }
      }
      if (rootManaged && rootDesired.state === "done") {
        // AgentGraph decides completion from the final child graph. A human-
        // reopened child or manual branch can keep the root open. Probe that
        // exact graph in memory before committing the root transition.
        const fresh = rows(this.db, p, "tasks");
        const current = fresh.find((t) => t.id === rootDesired.id);
        if (current) {
          const trial = fresh.map((t) => ({ ...t }));
          const trialRoot = trial.find((t) => t.id === rootDesired.id);
          trialRoot.state = "done";
          if (!trialRoot.evidence) trialRoot.evidence = rootDesired.evidence;
          derive(trial);
          const target =
            trialRoot.status === "done"
              ? rootDesired
              : { ...rootDesired, state: "active" };
          const finalChange = changeFor(current, target);
          if (finalChange) {
            applyBatch(
              [
                {
                  d: {
                    id: rootDesired.id,
                    kind: "session",
                    state: target.state,
                  },
                  change: finalChange,
                },
              ],
              true,
            );
          }
        }
      }
      for (const id of overrides)
        this.db
          .prepare(
            `UPDATE ${syncTable} SET overridden=1,scope='active' WHERE p=? AND session=? AND task=?`,
          )
          .run(p, sessionId, id);
      this.db
        .prepare(
          `UPDATE ${syncTable} SET scope='active' WHERE p=? AND session=?`,
        )
        .run(p, sessionId);
    });
    return {
      project: p,
      createdOrUpdated: changedIds.size,
      removed: removedCount,
    };
  }
  pauseSession(sessionId) {
    const recs = this.db
      .prepare(`SELECT * FROM ${syncTable} WHERE session=?`)
      .all(sessionId);
    const changes = [],
      updates = [],
      overrides = [];
    let p = "",
      name = "DSH 会话";
    for (const rec of recs) {
      if (rec.overridden) continue;
      const old = this.db
        .prepare("SELECT data FROM tasks WHERE p=? AND id=?")
        .get(rec.p, rec.task);
      if (!old) continue;
      const task = JSON.parse(old.data);
      p = rec.p;
      if (rec.kind === "session") name = task.title;
      if (task.version !== rec.version) {
        overrides.push(rec);
        continue;
      }
      if (!["active", "todo"].includes(task.state)) continue;
      changes.push({
        id: rec.task,
        version: task.version,
        state: "paused",
        evidence: "",
        blocker: "",
        reason: "DSH 会话已不在本机活跃进程中",
      });
      updates.push(rec);
    }
    if (!changes.length && !overrides.length) return;
    const at = this.now(),
      actor = this.actor(sessionId),
      identity = this.identity(sessionId, name);
    tx(this.db, () => {
      if (changes.length) {
        const receipt = updateInTransaction(
          this.db,
          p,
          changes,
          actor,
          identity,
        );
        for (let i = 0; i < updates.length; i++)
          this.db
            .prepare(
              `UPDATE ${syncTable} SET version=?, state=?, synced=? WHERE p=? AND session=? AND task=?`,
            )
            .run(
              receipt.versions[i],
              "paused",
              at,
              p,
              sessionId,
              changes[i].id,
            );
      }
      for (const rec of overrides)
        this.db
          .prepare(
            `UPDATE ${syncTable} SET overridden=1,scope='active' WHERE p=? AND session=? AND task=?`,
          )
          .run(rec.p, sessionId, rec.task);
    });
  }
  pruneUnwanted(sessionId) {
    const recs = this.db
      .prepare(`SELECT * FROM ${syncTable} WHERE session=? AND scope!='active'`)
      .all(sessionId);
    if (!recs.length) return;
    const p = recs[0].p;
    const tasks = new Map(rows(this.db, p, "tasks").map((t) => [t.id, t]));
    // Legacy roots and children belong to the same cleanup batch. Do not treat
    // a sibling that is also being removed as a manual reference that pins
    // its automatic parent.
    const candidates = new Set(
      recs
        .filter((rec) => {
          const old = tasks.get(rec.task);
          return old && !rec.overridden && old.version === rec.version;
        })
        .map((rec) => rec.task),
    );
    tx(this.db, () => {
      let changed = false;
      for (const rec of recs) {
        const old = tasks.get(rec.task);
        if (!old) {
          this.db
            .prepare(
              `DELETE FROM ${syncTable} WHERE p=? AND session=? AND task=?`,
            )
            .run(p, sessionId, rec.task);
          continue;
        }
        const referenced = [...tasks.values()].some(
          (t) =>
            t.id !== rec.task &&
            !candidates.has(t.id) &&
            (t.parent === rec.task ||
              t.discovered === rec.task ||
              (t.deps || []).includes(rec.task)),
        );
        if (rec.overridden || old.version !== rec.version || referenced) {
          this.db
            .prepare(
              `UPDATE ${syncTable} SET overridden=1,scope='active' WHERE p=? AND session=? AND task=?`,
            )
            .run(p, sessionId, rec.task);
          continue;
        }
        this.db
          .prepare("DELETE FROM events WHERE p=? AND task=?")
          .run(p, rec.task);
        this.db
          .prepare("DELETE FROM tasks WHERE p=? AND id=?")
          .run(p, rec.task);
        this.db
          .prepare(
            `DELETE FROM ${syncTable} WHERE p=? AND session=? AND task=?`,
          )
          .run(p, sessionId, rec.task);
        tasks.delete(rec.task);
        changed = true;
      }
      if (changed)
        this.db
          .prepare("UPDATE projects SET revision=revision+1 WHERE id=?")
          .run(p);
    });
  }
  pruneLegacy() {
    const recs = this.db
      .prepare(
        `SELECT DISTINCT session FROM ${syncTable} WHERE scope!='active'`,
      )
      .all();
    for (const { session } of recs) {
      if (this.monitored.has(session) || this.gone.has(session)) continue;
      try {
        this.pruneUnwanted(session);
      } catch (error) {
        this.warn(error);
      }
    }
  }
  sessionGone(sessionId) {
    this.monitored.delete(sessionId);
    if (this.closed) return;
    this.gone.add(sessionId);
    try {
      this.pauseSession(sessionId);
    } catch (error) {
      this.warn(error);
    }
  }
  pauseMissing(live) {
    if (this.closed) return;
    for (const session of [...this.monitored]) {
      if (live.has(session)) continue;
      this.monitored.delete(session);
      try {
        this.pauseSession(session);
      } catch (error) {
        this.warn(error);
      }
    }
  }
}
