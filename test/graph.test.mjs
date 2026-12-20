import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
const temp = mkdtempSync(join(tmpdir(), "graph-test-"));
process.env.AGENTGRAPH_HOME = join(temp, "store");
process.env.CODEX_HOME = join(temp, "codex");
const { open, init, identify, update, snapshot, history, project, rows } =
  await import("../graph.mjs");
const { query, call } = await import("../context.mjs");
const { serve } = await import("../server.mjs");
const db = open();
test("terminal view isolates projects, explains inherited waits and stays read-only", async () => {
  const { terminal } = await import("../plugins/agentgraph/terminal.mjs");
  const other = folder();
  assert.throws(() => terminal(db, { path: "." }), /绝对路径/);
  assert.match(terminal(db, { path: other }), /尚未登记/);
  assert.equal(project(db, identify(other).id), undefined);
  const { path, put, state } = fixture();
  put(
    { id: "A", title: "历史回放", state: "blocked", blocker: "缺少\n时间戳" },
    { id: "B", title: "评估", deps: ["A"] },
    { id: "B1", title: "误差报告", parent: "B" },
    { id: "C", title: "校准", state: "done", evidence: "12 站通过" },
    {
      id: "D",
      title: "旧计划",
      module: "规划档案",
      state: "done",
      evidence: "ok",
    },
    { id: "E", title: "取消项", state: "cancelled" },
  );
  const before = state();
  const out = terminal(db, { path });
  assert.match(out, /任务 1\/3/);
  assert.match(out, /缺少 时间戳/);
  assert.doesNotMatch(out, /旧计划|取消项/);
  assert.match(terminal(db, { path, id: "B1" }), /← 已阻塞 \[A\] 历史回放/);
  assert.match(terminal(db, { path, id: "C" }), /12 站通过/);
  assert.throws(() => terminal(db, { path, id: "missing" }), /未找到/);
  assert.deepEqual(state(), before);
});
const folder = () => mkdtempSync(join(temp, "task-"));
function fixture() {
  const path = folder(),
    { id } = init(db, path, "试验", "目标");
  const put = (...changes) => update(db, id, changes);
  const state = () => snapshot(db, id);
  return {
    path,
    id,
    put,
    state,
    get: (key) => state().tasks.find((t) => t.id === key),
  };
}
const node = (args, input = "", env = process.env) =>
  execFileSync(process.execPath, args, {
    input,
    env,
    encoding: "utf8",
    windowsHide: true,
  });
test("hierarchy, inherited gates, evidence, weighted count and reopening", () => {
  const { put, get, state } = fixture();
  put(
    { id: "a", title: "架构", weight: 1 },
    { id: "b", title: "实现", deps: ["a"], acceptance: "编译通过" },
    { id: "b1", title: "端口", parent: "b", weight: 2 },
  );
  assert.equal(get("b1").status, "waiting");
  assert.throws(() => put({ id: "a", version: 1, state: "done" }));
  put({ id: "a", version: 1, state: "done", evidence: "评审通过" });
  assert.equal(state().weighted, 1 / 3);
  assert.equal(get("b1").status, "ready");
  put({ id: "b1", version: 1, state: "done", evidence: "测试通过" });
  assert.equal(get("b").status, "review");
  put({ id: "b", version: 1, state: "done", evidence: "构建成功" });
  put({ id: "b1", version: 2, state: "blocked", blocker: "回归" });
  assert.equal(get("b").status, "blocked");
  assert.equal(get("b").done, 0);
});
test("cancelling a group gates dependents of a done descendant until reopened", () => {
  const { id, put, get } = fixture();
  put(
    { id: "release", title: "发布", deps: ["check"] },
    {
      id: "check",
      title: "检查",
      parent: "suite",
      state: "done",
      evidence: "通过",
    },
    { id: "suite", title: "测试", parent: "group" },
    { id: "group", title: "准备" },
  );
  assert.equal(get("release").status, "ready");
  put({ id: "group", version: 1, state: "cancelled" });
  assert.equal(get("check").status, "cancelled");
  assert.equal(get("release").status, "waiting");
  assert.deepEqual(get("release").waitingFor, ["check"]);
  assert.equal(query(db, id, { view: "ready" }).total, 0);
  assert.throws(
    () => put({ id: "release", version: 1, state: "done", evidence: "已发布" }),
    /子任务或依赖尚未完成 release/,
  );
  assert.equal(get("release").version, 1);
  put({ id: "group", version: 2, state: "todo" });
  assert.equal(get("check").status, "done");
  assert.equal(get("check").evidence, "通过");
  assert.equal(get("release").status, "ready");
});
test("critical path ignores unfinished descendants of cancelled groups", () => {
  const { put, state } = fixture();
  put(
    { id: "group", title: "已取消", state: "cancelled" },
    { id: "suite", title: "测试", parent: "group" },
    { id: "check", title: "检查", parent: "suite" },
    { id: "other", title: "另一项" },
  );
  assert.deepEqual(state().critical, ["other"]);
  put({ id: "other", version: 1, state: "cancelled" });
  assert.deepEqual(state().critical, []);
});
test("DAG check rolls back batch, resolves merge and keeps history", () => {
  let { id, put, get } = fixture();
  put(
    { id: "a", title: "a" },
    { id: "b", title: "b", parent: "a" },
    { id: "c", title: "c", deps: ["b"] },
  );
  assert.throws(() =>
    put({ id: "a", version: 1, deps: ["c"] }, { id: "x", title: "x" }),
  );
  assert.equal(get("x"), undefined);
  put({ id: "b", version: 1, mergeInto: "a", reason: "重复" });
  assert.deepEqual(get("c").deps, ["a"]);
  assert.equal(get("b").status, "cancelled");
  assert.equal(history(db, id, "b").length, 2);
});
test("two independent processes compete, stale writes fail; handoff visible across sessions", async () => {
  const { id, path, put, get } = fixture();
  put({ id: "a", title: "协作" });
  const jobs = ["one", "two"].map((agent) =>
    promisify(execFile)(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "import {open,update} from './graph.mjs';update(open(),'" +
          id +
          "',[{id:'a',version:1,claim:true}],'" +
          agent +
          "')",
      ],
      { windowsHide: true },
    ),
  );
  const all = await Promise.allSettled(jobs);
  assert.equal(all.filter((r) => r.status === "fulfilled").length, 1);
  const t = get("a");
  assert.throws(() =>
    update(db, id, [{ id: "a", version: 2, claim: true }], "three"),
  );
  update(
    db,
    id,
    [
      {
        id: "a",
        version: 2,
        checkpoint: "首轮",
        handoff: "复测",
        agent: "other",
      },
    ],
    t.agent,
  );
  assert.equal(call(open(), { path, agent: "other" }).mine[0].handoff, "复测");
  put({ id: "a", version: 3, acceptance: "新的验收" });
  assert.equal(call(db, { path, agent: "other" }).human[0][0], "a");
  assert.throws(() => put({ id: "a", version: 3, state: "paused" }));
});
test("worktree resolves to same project, other folders isolated", () => {
  const path = folder(),
    work = path + "-copy";
  const git = (...args) =>
    execFileSync("git", ["-C", path, ...args], {
      windowsHide: true,
      stdio: "ignore",
    });
  git("init");
  git(
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--allow-empty",
    "-m",
    "fixture",
  );
  git("worktree", "add", "--detach", work);
  assert.equal(identify(path).id, identify(work).id);
  assert.notEqual(identify(path).id, identify(folder()).id);
});
test("stdio lifecycle and child registration, compact recovery, offline MCP does not crash", () => {
  const { path, id, put } = fixture();
  put({
    id: "job",
    title: "研究",
    agent: "child",
    state: "active",
    checkpoint: "checkpoint",
  });
  const hook = (event) =>
    node(
      ["hook.mjs"],
      JSON.stringify({
        session_id: "main",
        agent_id: "child",
        cwd: path,
        hook_event_name: event,
        source: "compact",
      }),
    );
  hook("SubagentStart");
  assert.equal(rows(db, id, "agents")[0].parent, "main");
  assert.match(hook("SessionStart"), /job/);
  const request = (id, method, params) =>
    JSON.stringify({ jsonrpc: "2.0", id, method, params });
  const input = [
    request(1, "initialize", { protocolVersion: "2025-06-18" }),
    request(2, "tools/list"),
    request(3, "tools/call", {
      name: "graph_read",
      arguments: { path, id: "job" },
    }),
  ].join("\n");
  assert.match(node(["mcp.mjs"], input), /checkpoint/);
  const bad = join(temp, "file");
  writeFileSync(bad, "bad");
  const out = node(["mcp.mjs"], input, {
    ...process.env,
    AGENTGRAPH_HOME: bad,
  });
  assert.match(out, /isError/);
  assert.equal(
    node(["hook.mjs"], "invalid", { ...process.env, AGENTGRAPH_HOME: bad }),
    "",
  );
});
test("dashboard shared DB, rejects foreign origin and preserves snapshot on export/import", async (t) => {
  const { path, id, get } = fixture(),
    server = serve(db);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  const post = (origin) =>
    fetch(url + "/api/update", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ id, changes: [{ id: "a", title: "说明" }] }),
    });
  assert.equal((await post("https://example.org")).status, 403);
  assert.equal((await post(url)).status, 200);
  assert.equal(get("a").source, "user");
  for (const sample of [true, false]) {
    const response = await fetch(url + "/api/projects", {
      method: "POST",
      headers: { origin: url, "content-type": "application/json" },
      body: JSON.stringify({ name: "独立项目", sample }),
    });
    assert.equal(response.status, 200);
    const standalone = snapshot(db, (await response.json()).id);
    assert.equal(standalone.tasks.length, sample ? 5 : 0);
  }
  const target = folder(),
    file = join(temp, "out.json");
  node(["cli.mjs", "export", path, file]);
  node(["cli.mjs", "import", target, file]);
  assert.equal(snapshot(db, identify(target).id).tasks[0].title, "说明");
  node(["cli.mjs", "backup", join(temp, "save.sqlite")]);
});
test("install, upgrade and remove preserve unrelated config, hooks and data", () => {
  const dir = process.env.CODEX_HOME;
  mkdirSync(dir);
  const config = join(dir, "config.toml"),
    hooks = join(dir, "hooks.json");
  const orig = "[features]\nhooks = true\n";
  writeFileSync(config, orig);
  writeFileSync(
    hooks,
    '{"hooks":{"Stop":[{"hooks":[{"command":"existing"}]}]}}',
  );
  node(["setup.mjs", "install"]);
  node(["setup.mjs", "install"]);
  assert.equal(JSON.parse(readFileSync(hooks)).hooks.Stop.length, 2);
  assert.equal(
    (readFileSync(config, "utf8").match(/mcp_servers.agentgraph/g) || [])
      .length,
    1,
  );
  node(["setup.mjs", "uninstall"]);
  assert.equal(readFileSync(config, "utf8"), orig);
  assert.equal(JSON.parse(readFileSync(hooks)).hooks.Stop.length, 1);
});
test("project overview excludes planning, avoids double counts, refreshes on changes", async (t) => {
  const { id, put } = fixture(),
    server = serve(db);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/api/overview";
  const summary = async () =>
    (await (await fetch(url)).json()).find((x) => x.id === id);
  assert.equal((await summary()).total, 0);
  put(
    {
      id: "plan",
      title: "规划",
      module: "规划档案",
      state: "done",
      evidence: "OK",
    },
    { id: "root", title: "交付" },
    { id: "ok", title: "已测", parent: "root", state: "done", evidence: "OK" },
    {
      id: "blocked",
      title: "受阻",
      parent: "root",
      state: "blocked",
      blocker: "保密细节",
    },
    { id: "doing", title: "执行", parent: "root", state: "active" },
    { id: "cancel", title: "已放弃", parent: "root", state: "cancelled" },
  );
  const before = await summary();
  assert.deepEqual(
    [before.total, before.done, before.active, before.blocked, before.focus],
    [3, 1, 1, 1, "执行"],
  );
  assert.equal(before.path, undefined);
  assert.ok(!JSON.stringify(before).includes("保密细节"));
  assert.deepEqual(before, await summary());
  put({ id: "doing", version: 1, state: "done", evidence: "OK" });
  const after = await summary();
  assert.deepEqual([after.done, after.active, after.focus], [2, 0, "受阻"]);
});
test("Codex history is opt-in and exposes only the imported card fields", async (t) => {
  const { id, put, state } = fixture(),
    server = serve(db);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/api/";
  const summary = async () =>
    (await (await fetch(url + "overview")).json()).find((p) => p.id === id);
  const uuid = "00000000-0000-4000-8000-000000000001";
  const card = {
    id: "cx-" + uuid,
    source: "import",
    title: "测试对话",
    state: "paused",
    module: "Codex 归档",
    notes: "private notes",
    description: "最近更新 2026-01-15 12:34 private description",
  };
  put({ ...card, handoff: "codex://threads/" + uuid + "?extra=1" });
  assert.equal((await summary()).conversationRevision, undefined);
  put({ id: card.id, version: 1, handoff: "codex://threads/" + uuid });
  const before = state();
  assert.equal((await summary()).conversationRevision, before.revision);
  const res = await fetch(url + "conversations");
  assert.equal(res.status, 200);
  assert.deepEqual(
    (await res.json()).filter((x) => x.pid === id),
    [
      {
        pid: id,
        project: "试验",
        task: {
          id: card.id,
          title: card.title,
          status: "paused",
          module: card.module,
          timestamp: "2026-01-15 12:34",
        },
      },
    ],
  );
  assert.deepEqual(state(), before);
});
test("a legacy session can change Git without advancing accepted work", async (t) => {
  const path = folder();
  const git = (...args) =>
    execFileSync("git", ["-C", path, ...args], {
      encoding: "utf8",
      windowsHide: true,
    }).trim();
  git("init", "-q");
  const { id } = init(db, path, "老会话");
  update(db, id, [{ id: "work", title: "开发", state: "active" }]);
  // Git stores seconds. Move the fixture task back to avoid rounding races.
  db.prepare(
    "UPDATE tasks SET data=json_set(data,'$.updated','2020-01-01T00:00:00Z') WHERE p=?",
  ).run(id);
  const file = join(path, "unpublished file.txt");
  writeFileSync(file, "initial");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.org",
    "commit",
    "--no-gpg-sign",
    "-qm",
    "private commit text",
  );
  writeFileSync(file, "private working copy");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.org",
    "commit",
    "--allow-empty",
    "--no-gpg-sign",
    "-qm",
    "private second",
  );
  writeFileSync(join(path, "untracked.txt"), "not counted");
  const server = serve(db);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const overview = async () => {
    const res = await fetch(
      "http://127.0.0.1:" + server.address().port + "/api/overview",
    );
    return (await res.json()).find((p) => p.id === id);
  };
  const before = await overview();
  assert.equal(before.newer, 2);
  const signal = await (
    await fetch(
      "http://127.0.0.1:" + server.address().port + "/api/activity?id=" + id,
    )
  ).json();
  assert.equal(signal.pending, true);
  assert.equal(signal.newer, 2);
  assert.doesNotMatch(JSON.stringify(signal), /private|unpublished/);
  assert.equal(before.commit, git("rev-parse", "HEAD").slice(0, 8));
  assert.equal(before.changed, 1);
  assert.ok(before.edited);
  assert.doesNotMatch(
    JSON.stringify(before),
    /unpublished|private commit|private working/,
  );
  assert.deepEqual([before.done, before.total, before.active], [0, 1, 1]);
  update(db, id, [
    { id: "work", version: 1, state: "done", evidence: "checked" },
  ]);
  assert.equal((await overview()).done, 1);
  assert.equal((await overview()).newer, 0);
});
test("1000-node staged graph and bounded reads", () => {
  const { id, put, state } = fixture();
  const start = performance.now();
  put(
    ...Array.from({ length: 1000 }, (_, i) => ({
      id: "t" + i,
      title: "模块 " + i,
      parent: i ? "t" + Math.floor((i - 1) / 5) : "",
    })),
  );
  const written = performance.now();
  const graph = state();
  const end = performance.now();
  assert.equal(graph.tasks.length, 1000);
  const summary = JSON.stringify(query(db, id, {}, "new"));
  assert.ok(summary.length < 2000);
  console.log({
    writeMs: written - start,
    readMs: end - written,
    summaryChars: summary.length,
  });
});
