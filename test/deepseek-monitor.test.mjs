import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const temp = mkdtempSync(join(tmpdir(), "dsh-monitor-"));
process.env.AGENTGRAPH_HOME = join(temp, "store");
const { open, identify, snapshot, update } = await import("../graph.mjs");
const { DshSessionSync, foldSession, desiredTasks, isTopLevel, syncTable } =
  await import("../plugins/agentgraph/monitor.mjs");

const at = (seconds) => Date.UTC(2026, 11, 20, 8, 30, seconds);
const title = (seq, value) => ({
  type: "session/title",
  seq,
  time: at(seq),
  data: { title: value },
});
const start = (seq) => ({ type: "turn/start", seq, time: at(seq), data: {} });
const finish = (seq, kind, extra = {}) => ({
  type: "turn/end",
  seq,
  time: at(seq),
  data: { reason: { kind, ...extra } },
});
const plan = (seq, todos) => ({
  type: "todo/write",
  seq,
  time: at(seq),
  data: { todos },
});
const folder = mkdtempSync(join(temp, "workspace-"));
const header = { cwd: folder, origin: undefined, delegationDepth: 0 };

test("DSH fold recognizes only committed titles, turn boundaries and native todo plans", () => {
  const events = [
    {
      type: "tool/call",
      seq: 0,
      time: at(0),
      data: { name: "write_file", arguments: '{"content":"invented task"}' },
    },
    start(1),
    title(2, "修复潮位插值"),
    plan(3, [
      { content: "确认失败用例", status: "completed" },
      { content: "修复插值", status: "in_progress" },
      { content: "补回归测试", status: "pending" },
    ]),
  ];
  const running = foldSession(events, "fallback");
  assert.equal(running.title, "修复潮位插值");
  assert.equal(running.turn.state, "running");
  assert.equal(running.todoSeq, 3);
  const desired = desiredTasks(running, "session-demo");
  assert.equal(desired.length, 4);
  assert.equal(desired[0].state, "active");
  assert.ok(desired.slice(1).every((x) => x.parent === desired[0].id));
  assert.deepEqual(
    desired.slice(1).map((x) => x.state),
    ["done", "active", "todo"],
  );
  assert.match(desired[1].evidence, /todo_write #3.*completed/);
  assert.deepEqual(
    desiredTasks(running, "session-demo"),
    desired,
    "deterministic IDs and fields",
  );
  assert.notEqual(desiredTasks(running, "session-other")[0].id, desired[0].id);
  const failed = foldSession([
    ...events,
    finish(4, "error", { error: { code: "TIMEOUT" } }),
  ]);
  const blockedRoot = desiredTasks(failed, "session-demo")[0];
  assert.equal(blockedRoot.state, "blocked");
  assert.match(blockedRoot.blocker, /TIMEOUT/);
  assert.equal(
    desiredTasks(
      foldSession([...events, finish(4, "completed")]),
      "session-demo",
    )[0].state,
    "paused",
  );
  assert.equal(
    desiredTasks(
      foldSession([...events, finish(4, "aborted")]),
      "session-demo",
    )[0].state,
    "paused",
  );
  assert.equal(
    desiredTasks(foldSession([...events, plan(5, [])]), "session-demo")[0]
      .title,
    "修复潮位插值",
  );
  assert.equal(foldSession([], "潮位工作区").title, "潮位工作区");
});

test("live DSH monitor mirrors plan progress and turn state into AgentGraph", async () => {
  mkdirSync(folder, { recursive: true });
  const db = open();
  const sync = new DshSessionSync({ db, clock: () => at(20) });
  const sessionId = "session-live-fixture";
  const events = [
    start(1),
    title(2, "修复潮位插值"),
    plan(3, [
      { content: "确认失败用例", status: "completed" },
      { content: "修复插值", status: "in_progress" },
      { content: "补回归测试", status: "pending" },
    ]),
  ];
  const session = {
    id: sessionId,
    header,
    readEvents: async () => [...events],
  };
  const pid = identify(folder).id;
  assert.equal(
    await sync.refresh({
      ...session,
      header: { ...header, origin: "subagent" },
    }),
    null,
  );
  assert.equal(
    await sync.refresh({
      ...session,
      header: { ...header, delegationDepth: 1 },
    }),
    null,
  );
  assert.ok(isTopLevel(session));
  const first = await sync.refresh(session);
  assert.deepEqual(first, { project: pid, createdOrUpdated: 4, removed: 0 });
  let state = snapshot(db, pid);
  let root = state.tasks.find((t) => !t.parent);
  assert.equal(root.title, "修复潮位插值");
  assert.equal(root.state, "active");
  assert.equal(root.total, 3);
  assert.equal(root.done, 1);
  let tests = state.tasks.find((t) => t.title === "补回归测试");
  let completed = state.tasks.find((t) => t.title === "确认失败用例");
  let active = state.tasks.find((t) => t.title === "修复插值");
  assert.equal(tests.state, "todo");
  assert.equal(tests.source, "import");
  assert.equal(tests.parent, root.id);
  assert.equal(completed.state, "done");
  assert.match(completed.evidence, /todo_write #3/);
  assert.equal(active.state, "active");
  assert.equal(state.agents[0].channel, "dsh-monitor");
  assert.equal(state.agents[0].session, sessionId);
  const revision = state.revision;
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 0,
    removed: 0,
  });
  assert.equal(
    snapshot(db, pid).revision,
    revision,
    "an unchanged refresh is a no-op",
  );

  // DSH replaces the whole list. The mirror stays lean: automatic items that
  // are no longer planned are deleted together with their monitor history.
  events.push(
    plan(8, [
      { content: "确认失败用例", status: "completed" },
      { content: "修复插值", status: "in_progress" },
      { content: "补回归测试", status: "pending" },
      { content: "补充边界值测试", status: "pending" },
    ]),
  );
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 0,
  });
  events.push(
    plan(9, [
      { content: "确认失败用例", status: "in_progress" },
      { content: "修复插值", status: "completed" },
      { content: "补充边界值测试", status: "pending" },
    ]),
  );
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 2,
    removed: 1,
  });
  state = snapshot(db, pid);
  completed = state.tasks.find((t) => t.title === "确认失败用例");
  active = state.tasks.find((t) => t.title === "修复插值");
  const added = state.tasks.find((t) => t.title === "补充边界值测试");
  assert.equal(completed.state, "active");
  assert.equal(
    completed.evidence,
    "",
    "a reopened item loses its old completion evidence",
  );
  assert.equal(completed.finished, "");
  assert.equal(active.state, "done");
  assert.match(active.evidence, /todo_write #9/);
  assert.equal(
    state.tasks.some((t) => t.title === "补回归测试"),
    false,
    "an automatic item omitted from the new plan is removed",
  );
  assert.equal(added.state, "todo");
  root = state.tasks.find((t) => !t.parent);
  assert.equal(root.state, "active");

  events.push(
    plan(11, [
      { content: "确认失败用例", status: "completed" },
      { content: "修复插值", status: "completed" },
      { content: "补充边界值测试", status: "completed" },
    ]),
  );
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 2,
    removed: 0,
  });
  assert.equal(
    snapshot(db, pid).tasks.find((t) => !t.parent).state,
    "active",
    "an open turn waits for turn/end even when its plan is done",
  );
  events.push(finish(12, "completed"));
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 0,
  });
  state = snapshot(db, pid);
  root = state.tasks.find((t) => !t.parent);
  assert.equal(root.state, "done");
  assert.match(root.evidence, /turn\/end #12.*不是独立验收/);
  assert.equal(root.status, "done");
  assert.equal(root.total, 3);
  assert.equal(root.done, 3);
  assert.equal(state.acceptance.ready, true);
  assert.equal(
    state.acceptance.status,
    "pending",
    "automatic done remains a pending AgentGraph review, not an external acceptance",
  );
  assert.equal(
    state.tasks.some((t) => t.title === "补回归测试"),
    false,
  );
  assert.equal(
    db
      .prepare("SELECT count(*) AS n FROM tasks WHERE p=? AND id=?")
      .get(pid, tests.id).n,
    0,
    "the replaced automatic task row is removed",
  );
  assert.equal(
    db
      .prepare("SELECT count(*) AS n FROM events WHERE p=? AND task=?")
      .get(pid, tests.id).n,
    0,
    "the removed task's monitor history is removed",
  );
  assert.equal(
    db
      .prepare(`SELECT count(*) AS n FROM ${syncTable} WHERE p=? AND task=?`)
      .get(pid, tests.id).n,
    0,
    "its ledger row is removed",
  );

  // A human edit makes that task user-owned. Later DSH refreshes must not
  // overwrite its title or status, while other synced items may still change.
  const manual = state.tasks.find((t) => t.title === "确认失败用例");
  update(
    db,
    pid,
    [{ id: manual.id, version: manual.version, title: "我手动改的任务" }],
    "user",
  );
  const manualVersion = snapshot(db, pid).tasks.find(
    (t) => t.id === manual.id,
  ).version;
  events.push(start(12));
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 0,
  });
  events.push(
    plan(13, [
      { content: "确认失败用例", status: "pending" },
      { content: "修复插值", status: "in_progress" },
      { content: "补充边界值测试", status: "completed" },
    ]),
  );
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 0,
  });
  state = snapshot(db, pid);
  const kept = state.tasks.find((t) => t.id === manual.id);
  assert.equal(kept.title, "我手动改的任务");
  assert.equal(kept.state, "done");
  assert.equal(kept.version, manualVersion);
  assert.equal(state.tasks.find((t) => t.title === "修复插值").state, "active");
  assert.equal(
    db
      .prepare(`SELECT overridden FROM ${syncTable} WHERE session=? AND task=?`)
      .get(sessionId, manual.id).overridden,
    1,
  );
  root = state.tasks.find((t) => !t.parent);
  assert.equal(root.state, "active");

  await sync.scan([]);
  let paused = snapshot(db, pid).tasks;
  assert.equal(
    paused.find((t) => !t.parent).state,
    "paused",
    "sessions absent from a fresh host are not left active",
  );
  assert.equal(
    paused.find((t) => t.title === "修复插值").state,
    "paused",
    "active children pause with the session",
  );
  assert.equal(
    paused.find((t) => t.title === "补充边界值测试").state,
    "done",
    "finished work stays done",
  );
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 2,
    removed: 0,
  });
  paused = snapshot(db, pid).tasks;
  assert.equal(paused.find((t) => !t.parent).state, "active");
  assert.equal(paused.find((t) => t.title === "修复插值").state, "active");
  sync.sessionGone(sessionId);
  paused = snapshot(db, pid).tasks;
  assert.equal(paused.find((t) => !t.parent).state, "paused");
  assert.equal(paused.find((t) => t.title === "修复插值").state, "paused");
  assert.equal(await sync.refresh(session), null);
  sync.dispose();
  db.close();
});

test("a merged list shrink and completed turn prune dropped work before completing the root", async () => {
  const db = open();
  const sync = new DshSessionSync({
    db,
    clock: () => at(30),
    retryDelays: [1],
  });
  const workspace = mkdtempSync(join(temp, "shrink-"));
  const id = "session-merged-shrink";
  const events = [
    start(1),
    title(2, "合并事件缩减计划"),
    plan(3, [
      { content: "保留的完成项", status: "completed" },
      { content: "被新清单删掉的进行项", status: "in_progress" },
    ]),
  ];
  const session = {
    id,
    header: { ...header, cwd: workspace },
    readEvents: async () => [...events],
  };
  const pid = identify(workspace).id;
  await sync.refresh(session);
  // The todo/write and turn/end arrive before one coalesced refresh. The old
  // active child must be pruned in the same transaction as root completion.
  events.push(
    plan(4, [{ content: "保留的完成项", status: "completed" }]),
    finish(5, "completed"),
  );
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 1,
  });
  const state = snapshot(db, pid);
  const root = state.tasks.find((t) => !t.parent);
  assert.equal(root.state, "done");
  assert.equal(root.status, "done");
  assert.equal(root.total, 1);
  assert.equal(root.done, 1);
  assert.match(root.evidence, /turn\/end #5/);
  assert.equal(
    state.tasks.some((t) => t.title === "被新清单删掉的进行项"),
    false,
  );
  assert.equal(
    await sync.refresh(session),
    null,
    "completed history is no longer an active monitored turn",
  );
  sync.dispose();
  db.close();
});

test("a human-reopened child keeps the automatic root valid and blocks completion until it is done", async () => {
  const db = open();
  const sync = new DshSessionSync({
    db,
    clock: () => at(40),
    retryDelays: [1],
  });
  const workspace = mkdtempSync(join(temp, "reopen-"));
  const id = "session-human-reopen";
  const events = [
    start(1),
    title(2, "人工重开子项"),
    plan(3, [
      { content: "子项 A", status: "completed" },
      { content: "子项 B", status: "completed" },
    ]),
  ];
  const session = {
    id,
    header: { ...header, cwd: workspace },
    readEvents: async () => [...events],
  };
  const pid = identify(workspace).id;
  await sync.refresh(session);
  assert.equal(snapshot(db, pid).tasks.find((t) => !t.parent).state, "active");
  events.push(finish(4, "completed"));
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 0,
  });
  let state = snapshot(db, pid);
  assert.equal(state.tasks.find((t) => !t.parent).state, "done");
  const childA = state.tasks.find((t) => t.title === "子项 A");
  update(
    db,
    pid,
    [{ id: childA.id, version: childA.version, state: "active" }],
    "user",
  );
  const reopenedVersion = snapshot(db, pid).tasks.find(
    (t) => t.id === childA.id,
  ).version;
  events.push(start(5));
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 0,
  });
  assert.equal(snapshot(db, pid).tasks.find((t) => !t.parent).state, "active");
  events.push(finish(6, "completed"));
  // Before the fix this attempted a forbidden root done transition and threw.
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 0,
    removed: 0,
  });
  state = snapshot(db, pid);
  assert.equal(state.tasks.find((t) => t.id === childA.id).state, "active");
  assert.equal(state.tasks.find((t) => !t.parent).state, "active");
  assert.equal(state.tasks.find((t) => !t.parent).status, "active");
  assert.equal(
    db
      .prepare(`SELECT overridden FROM ${syncTable} WHERE session=? AND task=?`)
      .get(id, childA.id).overridden,
    1,
  );
  const currentA = snapshot(db, pid).tasks.find((t) => t.id === childA.id);
  update(
    db,
    pid,
    [
      {
        id: childA.id,
        version: currentA.version,
        state: "done",
        evidence: "人工复核完成",
      },
    ],
    "user",
  );
  assert.equal(
    snapshot(db, pid).tasks.find((t) => t.id === childA.id).version,
    reopenedVersion + 1,
  );
  events.push(start(7));
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 0,
    removed: 0,
  });
  events.push(finish(8, "completed"));
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 0,
  });
  state = snapshot(db, pid);
  const root = state.tasks.find((t) => !t.parent);
  assert.equal(root.state, "done");
  assert.equal(root.status, "done");
  assert.match(root.evidence, /turn\/end #8/);
  assert.equal(root.total, 2);
  assert.equal(root.done, 2);
  sync.dispose();
  db.close();
});

test("coalesced updates survive read errors and stale reads cannot overwrite a replacement session", async () => {
  const db = open();
  const warnings = [];
  const sync = new DshSessionSync({
    db,
    log: (message) => warnings.push(message),
    retryDelays: [1, 2],
  });
  const workspace = mkdtempSync(join(temp, "resilient-"));
  const headerHere = { ...header, cwd: workspace };
  let rejectOld;
  const oldSession = {
    id: "session-flaky-read",
    header: headerHere,
    readEvents: () =>
      new Promise((_, reject) => {
        rejectOld = reject;
      }),
  };
  const replacementEvents = [
    start(1),
    title(2, "恢复后的新读取"),
    plan(3, [{ content: "仍要推进的项", status: "in_progress" }]),
  ];
  const replacement = {
    ...oldSession,
    readEvents: async () => [...replacementEvents],
  };
  sync.schedule(oldSession);
  await new Promise((resolve) => setTimeout(resolve, 5));
  sync.schedule(replacement);
  rejectOld(new Error("transient old read failure"));
  await sync.chain;
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /transient old read failure/);
  let state = snapshot(db, identify(workspace).id);
  assert.equal(
    state.tasks.find((t) => !t.parent).title,
    "恢复后的新读取",
    "the dirty replacement read was not dropped",
  );
  assert.equal(
    state.tasks.find((t) => t.title === "仍要推进的项").state,
    "active",
  );
  assert.equal(state.agents[0].session, "session-flaky-read");

  let releaseOld;
  const staleOld = {
    id: "session-stale-result",
    header: headerHere,
    readEvents: () =>
      new Promise((resolve) => {
        releaseOld = resolve;
      }),
  };
  sync.schedule(staleOld);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const freshEvents = [
    start(1),
    title(2, "新实例的状态"),
    plan(3, [{ content: "新实例的唯一项", status: "pending" }]),
  ];
  const fresh = { ...staleOld, readEvents: async () => [...freshEvents] };
  sync.schedule(fresh);
  releaseOld([
    start(1),
    title(2, "旧实例的过期结果"),
    plan(3, [{ content: "不应覆盖的旧项", status: "in_progress" }]),
  ]);
  await sync.chain;
  state = snapshot(db, identify(workspace).id);
  assert.ok(
    state.tasks.find((t) => t.title === "新实例的状态"),
    "the replacement session result is committed",
  );
  assert.equal(
    state.tasks.some(
      (t) => t.title === "旧实例的过期结果" || t.title === "不应覆盖的旧项",
    ),
    false,
    "the stale result is ignored",
  );

  let attempts = 0;
  const flaky = {
    id: "session-retry-read",
    header: headerHere,
    readEvents: async () => {
      attempts++;
      if (attempts === 1) throw new Error("temporary read outage");
      return [...replacementEvents];
    },
  };
  sync.schedule(flaky);
  await sync.chain;
  assert.equal(attempts, 2, "a clean read failure retries with backoff");
  assert.equal(warnings.length, 2);
  assert.match(warnings[1], /temporary read outage/);
  const retryRoot = snapshot(db, identify(workspace).id)
    .tasks.filter((t) => !t.parent)
    .find((t) => t.description.includes("session-retry-read"));
  assert.ok(retryRoot, "the retry completes");
  sync.dispose();
  db.close();
});

test("task updates and synchronization bookkeeping commit or roll back together", async () => {
  const db = open();
  const warnings = [];
  const sync = new DshSessionSync({
    db,
    log: (message) => warnings.push(message),
  });
  const workspace = mkdtempSync(join(temp, "atomic-"));
  const id = "session-atomic";
  const events = [
    start(1),
    title(2, "事务一致性"),
    plan(3, [{ content: "原子同步项", status: "in_progress" }]),
  ];
  const session = {
    id,
    header: { ...header, cwd: workspace },
    readEvents: async () => [...events],
  };
  const pid = identify(workspace).id;
  db.exec(
    "CREATE TEMP TRIGGER reject_sync_ledger BEFORE INSERT ON dsh_session_sync WHEN NEW.kind='todo' BEGIN SELECT RAISE(ABORT, 'simulated ledger failure'); END",
  );
  await assert.rejects(sync.refresh(session), /simulated ledger failure/);
  assert.equal(
    snapshot(db, pid).tasks.length,
    0,
    "task updates rolled back with the failed ledger write",
  );
  assert.equal(
    db.prepare(`SELECT count(*) AS n FROM ${syncTable} WHERE session=?`).get(id)
      .n,
    0,
  );
  assert.deepEqual(
    warnings,
    [],
    "refresh propagates the failure for caller retry",
  );
  db.exec("DROP TRIGGER temp.reject_sync_ledger");
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 2,
    removed: 0,
  });
  assert.equal(snapshot(db, pid).tasks.length, 2);
  assert.equal(
    db.prepare(`SELECT count(*) AS n FROM ${syncTable} WHERE session=?`).get(id)
      .n,
    2,
  );
  sync.dispose();
  db.close();
});

test("completed or interrupted turns pause once, then an idle session is ignored until a new turn starts", async () => {
  const db = open();
  const sync = new DshSessionSync({
    db,
    clock: () => at(45),
    retryDelays: [1],
  });
  const workspace = mkdtempSync(join(temp, "turn-scope-"));
  const id = "session-turn-scope";
  const events = [
    start(1),
    title(2, "只跟正在处理的工作"),
    plan(3, [{ content: "仍需继续的步骤", status: "in_progress" }]),
    finish(4, "completed"),
  ];
  let current = [...events];
  const session = {
    id,
    header: { ...header, cwd: workspace },
    readEvents: async () => [...current],
  };
  const pid = identify(workspace).id;
  // First load is already terminal: a loaded historical session is not mirrored.
  assert.equal(await sync.refresh(session), null);
  assert.throws(
    () => snapshot(db, pid),
    /项目不存在/,
    "merely loaded history creates no project or tasks",
  );

  current = events.slice(0, 3);
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 2,
    removed: 0,
  });
  assert.equal(snapshot(db, pid).tasks.find((t) => !t.parent).state, "active");
  current.push(finish(4, "completed"));
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 0,
  });
  let state = snapshot(db, pid);
  assert.equal(
    state.tasks.find((t) => !t.parent).state,
    "paused",
    "an unfinished plan at turn completion does not stay active",
  );
  assert.equal(state.tasks.find((t) => !t.parent).status, "paused");
  assert.equal(
    state.tasks.find((t) => t.title === "仍需继续的步骤").state,
    "active",
    "the unfinished child keeps its DSH-reported state",
  );
  assert.equal(
    await sync.refresh(session),
    null,
    "idle refreshes stop once the turn is finalized",
  );
  // A new user turn reopens the same root; it is not a new project or duplicate.
  current.push(start(5));
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 0,
  });
  assert.equal(snapshot(db, pid).tasks.find((t) => !t.parent).state, "active");
  current.push(finish(6, "aborted"));
  assert.deepEqual(await sync.refresh(session), {
    project: pid,
    createdOrUpdated: 1,
    removed: 0,
  });
  assert.equal(snapshot(db, pid).tasks.find((t) => !t.parent).state, "paused");
  sync.dispose();
  db.close();
});

test("legacy broad mirrors are pruned once while active sessions keep only their current plan", async () => {
  const db = open();
  const sync = new DshSessionSync({
    db,
    clock: () => at(50),
    retryDelays: [1],
  });
  const idleWorkspace = mkdtempSync(join(temp, "legacy-idle-"));
  const activeWorkspace = mkdtempSync(join(temp, "legacy-active-"));
  const idleId = "session-legacy-idle";
  const activeId = "session-legacy-active";
  const stale = [
    start(1),
    title(2, "旧版全量镜像"),
    plan(3, [{ content: "旧版已完成条目", status: "completed" }]),
    finish(4, "completed"),
  ];
  const idleHeader = { ...header, cwd: idleWorkspace };
  const idlePid = identify(idleWorkspace).id;
  // Seed the shape produced by the earlier broad release, then mark its rows legacy.
  sync.apply(idleId, idleHeader, foldSession(stale, "旧版全量镜像"));
  db.prepare(`UPDATE ${syncTable} SET scope='legacy' WHERE session=?`).run(
    idleId,
  );
  const oldTasks = snapshot(db, idlePid).tasks;
  assert.equal(oldTasks.length, 2);
  db.prepare("UPDATE projects SET revision=revision+1 WHERE id=?").run(idlePid);

  const activeHeader = { ...header, cwd: activeWorkspace };
  const activeEvents = [
    start(1),
    title(2, "当前活跃会话"),
    plan(3, [{ content: "当前计划项", status: "in_progress" }]),
  ];
  const activeSession = {
    id: activeId,
    header: activeHeader,
    readEvents: async () => [...activeEvents],
  };
  const activePid = identify(activeWorkspace).id;
  await sync.scan([
    { id: idleId, header: idleHeader, readEvents: async () => [...stale] },
    activeSession,
  ]);
  assert.equal(
    snapshot(db, idlePid).tasks.length,
    0,
    "unloaded-scope historical mirror is removed",
  );
  assert.equal(
    db
      .prepare(`SELECT count(*) AS n FROM ${syncTable} WHERE session=?`)
      .get(idleId).n,
    0,
    "legacy ledger rows are removed",
  );
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM events WHERE p=?").get(idlePid).n,
    0,
    "legacy monitor history is removed",
  );
  const activeState = snapshot(db, activePid);
  assert.equal(
    activeState.tasks.length,
    2,
    "the running session keeps its root and current plan",
  );
  assert.equal(
    db
      .prepare(
        `SELECT count(*) AS n FROM ${syncTable} WHERE session=? AND scope='active'`,
      )
      .get(activeId).n,
    2,
  );

  sync.dispose();
  db.close();
});
