// Test the shipped DSH server and UI against a minimal host lifecycle.
// Desktop forwards requests without two browser headers. Web keeps them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const base = mkdtempSync(join(tmpdir(), "ag-dsh-test-"));
process.env.AGENTGRAPH_HOME = join(base, "store");
const folder = join(base, "sample");
mkdirSync(folder);
execFileSync("tar", ["-xzf", resolve("output/AgentGraph-DeepSeek.tgz")], {
  cwd: base,
  windowsHide: true,
});
const tools = join(base, "node_modules/@deepseek-ai/dsh-tools");
mkdirSync(tools, { recursive: true });
writeFileSync(
  join(tools, "package.json"),
  JSON.stringify({ type: "module", main: "index.js" }),
);
writeFileSync(
  join(tools, "index.js"),
  "export const defineTool = definition => definition;",
);
const { apply } = await import(pathToFileURL(join(base, "package/index.js")));
let route;
function mount(panel = true, live = []) {
  const dispose = [];
  const listeners = new Map();
  const warnings = [];
  let tool;
  apply({
    inject(names, fn) {
      if (names.length === 1 && names[0] === "sessions") {
        fn({
          sessions: { list: () => live.map((item) => item.session) },
          logger: { warn: (...args) => warnings.push(args.join(" ")) },
          on(name, listener) {
            listeners.set(name, [...(listeners.get(name) || []), listener]);
          },
          effect: (fn) => dispose.push(fn()),
        });
        return;
      }
      assert.deepEqual(names, ["webServer", "workspaceRegistry"]);
      if (panel) fn(this);
    },
    effect: (fn) => dispose.push(fn()),
    tools: {
      register: (definition) => {
        tool = definition;
      },
    },
    webServer: {
      register: (r) => {
        route = r;
        return () => {
          route = null;
        };
      },
    },
    workspaceRegistry: { list: () => [{ path: folder, title: "海岸样例" }] },
    workingDirectory: { get: () => folder },
  });
  const staleRoute = route;
  return {
    read: async (args) =>
      JSON.parse(
        await tool.execute(args, {
          agent: { session: {}, id: "fixture" },
          signal: new AbortController().signal,
        }),
      ),
    preview: (targets) =>
      tool.execute(
        {
          view: "check",
          candidates: JSON.stringify(["a"]),
          targets: JSON.stringify(targets),
        },
        {
          agent: { session: {}, id: "fixture" },
          signal: new AbortController().signal,
        },
      ),
    write: (changes, expectedCount) =>
      tool.execute(
        { changes: JSON.stringify(changes), expectedCount },
        {
          agent: { session: {}, id: "fixture" },
          signal: new AbortController().signal,
        },
      ),
    shutdown: () => {
      for (const stop of dispose.reverse()) stop();
    },
    staleRoute,
    tool,
    warnings,
    emit(name, ...args) {
      for (const listener of listeners.get(name) || []) listener(...args);
    },
  };
}
let desktop = true;
const server = createServer((req, res) => {
  if (req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end('<iframe src="/api/agentgraph/board"></iframe>');
    return;
  }
  if (!route) {
    res.writeHead(503);
    res.end();
    return;
  }
  if (desktop) {
    delete req.headers.origin;
    delete req.headers["sec-fetch-site"];
  }
  route.handler(req, res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = "http://127.0.0.1:" + server.address().port + "/api/agentgraph";
let app = mount();
assert.match(app.tool.description, /Use proactively/);
assert.match(app.tool.description, /initialize a concise task tree/);
const browser = await chromium.launch({
  channel: process.env.CHANNEL || "chrome",
});
try {
  const host = await browser.newPage();
  host.setDefaultTimeout(10000);
  await host.goto(new URL(url).origin);
  const page = host.frameLocator("iframe");
  await page.getByText("海岸样例").waitFor();
  const boardFrame = host
    .frames()
    .find((frame) => frame.url().includes("/api/agentgraph/board"));
  assert.ok(boardFrame, "AgentGraph board frame is mounted");
  const hostTokens = {
    "--dsw-alias-bg-base": "rgba(24, 28, 36, 0.35)",
    "--dsw-alias-bg-layer-1": "rgb(31, 36, 45)",
    "--dsw-alias-bg-layer-2": "rgb(42, 47, 57)",
    "--dsw-alias-bg-layer-3": "rgb(50, 55, 65)",
    "--dsw-alias-label-primary": "rgb(250, 250, 250)",
    "--dsw-alias-label-primary-inverted": "rgb(25, 30, 40)",
    "--dsw-alias-label-secondary": "rgb(190, 200, 214)",
    "--dsw-alias-label-tertiary": "rgb(150, 160, 175)",
    "--dsw-alias-border-l2": "rgba(255, 255, 255, 0.12)",
    "--dsw-alias-border-l3": "rgba(255, 255, 255, 0.16)",
    "--dsw-alias-interactive-bg-hover": "rgba(255, 255, 255, 0.08)",
    "--dsw-alias-link": "rgb(122, 170, 255)",
  };
  await host.locator("iframe").evaluate((frame, tokens) => {
    frame.contentWindow.postMessage(
      { type: "agentgraph:host-theme", scheme: "dark", tokens },
      location.origin,
    );
  }, hostTokens);
  await boardFrame.waitForFunction(
    () => document.documentElement.dataset.agentgraphHost === "dsh",
  );
  assert.deepEqual(
    await boardFrame.locator("html").evaluate((root) => ({
      host: root.dataset.host,
      theme: root.dataset.theme,
      canvas: getComputedStyle(root).backgroundColor,
      rootScheme: getComputedStyle(root).colorScheme,
      bodyScheme: getComputedStyle(document.body).colorScheme,
      ink: getComputedStyle(root).getPropertyValue("--ink").trim(),
      body: getComputedStyle(document.body).backgroundColor,
    })),
    {
      host: "dark",
      theme: "dark",
      canvas: "rgba(0, 0, 0, 0)",
      rootScheme: "light",
      bodyScheme: "dark",
      ink: hostTokens["--dsw-alias-label-primary"],
      body: "rgba(0, 0, 0, 0)",
    },
  );
  assert.equal(
    await page.locator('select[aria-label="外观"]').count(),
    0,
    "embedded AgentGraph does not expose the standalone theme selector",
  );
  const lightHostTokens = {
    "--dsw-alias-bg-layer-1": "rgb(248, 250, 254)",
    "--dsw-alias-label-primary": "rgb(30, 38, 56)",
    "--dsw-alias-label-primary-inverted": "rgb(255, 255, 255)",
    "--dsw-alias-label-secondary": "rgb(78, 92, 116)",
    "--dsw-alias-border-l2": "rgba(30, 38, 56, 0.14)",
    "--dsw-alias-border-l3": "rgba(30, 38, 56, 0.24)",
  };
  await host.locator("iframe").evaluate((frame, tokens) => {
    frame.contentWindow.postMessage(
      { type: "agentgraph:host-theme", scheme: "light", tokens },
      location.origin,
    );
  }, lightHostTokens);
  await boardFrame.waitForFunction(
    () => document.documentElement.dataset.theme === "light",
  );
  const lightTheme = await boardFrame.locator("html").evaluate((root) => {
    const probe = document.createElement("div");
    probe.style.background = "var(--rail)";
    document.body.append(probe);
    const rail = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
      host: root.dataset.host,
      theme: root.dataset.theme,
      bodyScheme: getComputedStyle(document.body).colorScheme,
      ink: getComputedStyle(root).getPropertyValue("--ink").trim(),
      rail,
    };
  });
  assert.equal(lightTheme.host, "light");
  assert.equal(lightTheme.theme, "light");
  assert.equal(lightTheme.bodyScheme, "light");
  assert.equal(lightTheme.ink, lightHostTokens["--dsw-alias-label-primary"]);
  assert.match(
    lightTheme.rail,
    /0\.68|68%/,
    "missing optional host tokens fall back without breaking the theme",
  );
  await host.locator("iframe").evaluate((frame, tokens) => {
    frame.contentWindow.postMessage(
      { type: "agentgraph:host-theme", scheme: "dark", tokens },
      location.origin,
    );
  }, hostTokens);
  await boardFrame.waitForFunction(
    () => document.documentElement.dataset.theme === "dark",
  );
  await app.write([{ id: "a", title: "潮位校准", state: "active" }]);
  await page.getByText("潮位校准").waitFor();
  assert.match(
    await boardFrame.locator("html").evaluate(() => {
      const probe = document.createElement("div");
      probe.style.background = "var(--surface)";
      document.body.append(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    }),
    /0\.88|88%/,
    "DSH task cards use the translucent host surface",
  );
  assert.deepEqual(JSON.parse(await app.preview()).eligible, ["a"]);
  assert.deepEqual(JSON.parse(await app.preview([])).eligible, []);
  await assert.rejects(
    app.write([{ id: "a", version: 1, checkpoint: "omission" }], 2),
    /独立 ID/,
  );
  await page.getByText("任务 0 / 1").waitFor();
  writeFileSync(join(folder, "PROGRESS.md"), "new local activity");
  await page.locator(".overview-row").first().click();
  // Keep the default 300 x 150 embed. A wrapping activity message once put
  // the review action behind the bottom navigation on Linux.
  assert.deepEqual(
    await page.locator("body").evaluate(() => [innerWidth, innerHeight]),
    [300, 150],
  );
  await page.locator(".review-open").click();
  await page.locator(".review-action").first().click();
  await page.getByRole("button", { name: "撤销标记" }).click();
  await page.getByRole("button", { name: "关闭核对" }).click();
  await host.locator("iframe").evaluate((frame) => {
    frame.width = "430";
    frame.height = "680";
  });
  await page.locator(".node").first().waitFor();
  for (const selector of [".node", ".controls"]) {
    const background = await page
      .locator(selector)
      .first()
      .evaluate((node) => getComputedStyle(node).backgroundColor);
    assert.match(
      background,
      /0\.88|88%/,
      selector + " uses the translucent host surface",
    );
    assert.notEqual(background, "rgb(38, 38, 38)");
  }
  await page.getByRole("button", { name: "新增任务" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  assert.match(
    await dialog.evaluate((node) => getComputedStyle(node).backgroundColor),
    /0\.88|88%/,
    "dialog uses the translucent host surface",
  );
  await dialog.getByRole("button", { name: "取消" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.locator(".review-open").click();
  await page.getByRole("button", { name: "关闭核对" }).click();
  await page.getByRole("link", { name: "返回总览" }).click();
  await app.write([{ id: "a", version: 1, checkpoint: "实现完成，等待校验" }]);
  await page.getByText("实现完成，等待校验").waitFor();
  await app.write([{ id: "a", version: 2, state: "done", evidence: "test" }]);
  await page.getByText("任务 1 / 1").waitFor();
  app.shutdown();
  await assert.rejects(app.write([{ id: "blocked", title: "停用时" }]), /停用/);
  await app.staleRoute.handler(
    {},
    {
      writeHead: (status) => assert.equal(status, 400),
      end: (body) => assert.match(JSON.parse(body).error, /停用/),
    },
  );
  await page.getByText("离线重连中").waitFor();
  desktop = false;
  app = mount();
  await page.getByText("本地已连接").waitFor();
  await page.getByText("任务 1 / 1").waitFor();
  await host.reload();
  await page.getByText("任务 1 / 1").waitFor();
  await app.write([{ id: "b", title: "恢复后新增", state: "active" }]);
  await page.getByText("任务 1 / 2").waitFor();
  app.shutdown();
  const cli = mount(false);
  assert.equal(route, null);
  const handoff = { view: "handoff", targets: '["b","a","b"]', limit: 1 };
  const first = await cli.read(handoff);
  const second = await cli.read({ ...handoff, offset: 1 });
  assert.equal(first.total, 2);
  assert.equal(first.items[0].id, "b");
  assert.equal(second.items[0].id, "a");
  assert.equal(first.revision, second.revision);
  assert.equal((await cli.read({ view: "ready" })).total, 0);
  await assert.rejects(cli.read({ ...handoff, offset: -1 }), /非负/);
  await cli.write([{ id: "b", version: 1, checkpoint: "resumed" }]);
  assert.notEqual((await cli.read(handoff)).revision, first.revision);
  cli.shutdown();
  await assert.rejects(cli.read(handoff), /停用/);
  // The packaged Host observes committed DSH events, without touching session
  // logs. A live session is mirrored as a parent task plus its native todo
  // children; completion, reopening and disposal follow the event feed.
  const monitored = join(base, "monitored");
  mkdirSync(monitored, { recursive: true });
  const monitorEvents = [
    {
      type: "session/title",
      seq: 1,
      time: 1797731000000,
      data: { title: "本机会话自动同步" },
    },
    { type: "turn/start", seq: 2, time: 1797731001000, data: {} },
    {
      type: "todo/write",
      seq: 3,
      time: 1797731002000,
      data: {
        todos: [
          { content: "自动识别正在处理的任务", status: "in_progress" },
          { content: "等待运行回归测试", status: "pending" },
        ],
      },
    },
  ];
  const packageGraph = await import(
    pathToFileURL(join(base, "package/graph.mjs")).href
  );
  const observedDb = packageGraph.open();
  const monitoredId = packageGraph.identify(monitored).id;
  const monitorSession = {
    id: "session-monitor-fixture",
    header: { cwd: monitored, origin: undefined, delegationDepth: 0 },
    readEvents: async () => [...monitorEvents],
  };
  const monitorApp = mount(false, [{ session: monitorSession }]);
  const monitorView = async (predicate, reason) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (packageGraph.project(observedDb, monitoredId)) {
        const view = packageGraph.snapshot(observedDb, monitoredId);
        if (predicate(view)) return view;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw Error(
      "monitor did not converge: " +
        reason +
        " " +
        JSON.stringify(monitorApp.warnings),
    );
  };
  let observed = await monitorView(
    (view) => view.tasks?.length === 3,
    "initial session and todo plan",
  );
  let observedRoot = observed.tasks.find((task) => !task.parent);
  assert.equal(observedRoot.title, "本机会话自动同步");
  assert.equal(observedRoot.state, "active");
  assert.deepEqual(
    observed.tasks
      .filter((task) => task.parent === observedRoot.id)
      .map((task) => task.state),
    ["active", "todo"],
  );
  assert.equal(
    observed.tasks.find((task) => task.title === "自动识别正在处理的任务")
      .source,
    "import",
  );
  monitorEvents.push({
    type: "todo/write",
    seq: 4,
    time: 1797731003000,
    data: {
      todos: [
        { content: "自动识别正在处理的任务", status: "completed" },
        { content: "等待运行回归测试", status: "completed" },
      ],
    },
  });
  monitorApp.emit("session/event", monitorSession, monitorEvents.at(-1));
  observed = await monitorView(
    (view) => view.tasks?.filter((task) => task.state === "done").length === 2,
    "native todo completion",
  );
  assert.equal(observed.tasks.find((task) => !task.parent).state, "active");
  monitorEvents.push({
    type: "turn/end",
    seq: 5,
    time: 1797731004000,
    data: { reason: { kind: "completed" } },
  });
  monitorApp.emit("session/event", monitorSession, monitorEvents.at(-1));
  observed = await monitorView(
    (view) => view.tasks?.find((task) => !task.parent).state === "done",
    "completed turn",
  );
  observedRoot = observed.tasks.find((task) => !task.parent);
  assert.match(observedRoot.evidence, /turn\/end #5/);
  assert.equal(observedRoot.status, "done");
  assert.equal(
    observed.acceptance.status,
    "pending",
    "automatic completion waits for AgentGraph acceptance",
  );
  monitorEvents.push({
    type: "turn/start",
    seq: 6,
    time: 1797731005000,
    data: {},
  });
  monitorApp.emit("session/event", monitorSession, monitorEvents.at(-1));
  observed = await monitorView(
    (view) => view.tasks?.find((task) => !task.parent).state === "active",
    "reopened turn",
  );
  monitorApp.emit("session/disposed", monitorSession);
  observed = await monitorView(
    (view) => view.tasks?.find((task) => !task.parent).state === "paused",
    "disposed session",
  );
  assert.deepEqual(monitorApp.warnings, []);
  observedDb.close();
  monitorApp.shutdown();
  console.log(
    "PASS DSH headless pagination, desktop forwarding, Web, live UI, stale tool and handler, resume, automatic session monitoring",
  );
} finally {
  await browser.close();
  if (route) app.shutdown();
  server.close();
}
