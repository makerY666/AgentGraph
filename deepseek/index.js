import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { defineTool } from "@deepseek-ai/dsh-tools";
import {
  open,
  requireEnabled,
  identify,
  init,
  project,
  update,
} from "./graph.mjs";
import {
  viewData,
  createLocal,
  reviewActivity,
  recordAcceptance,
} from "./server.mjs";
import { call } from "./context.mjs";
import { DshSessionSync } from "./monitor.mjs";

export const inject = ["tools", "workingDirectory"];
export const name = "agentgraph";
const prefix = "/api/agentgraph";
export function apply(ctx) {
  const db = open(),
    cache = new Map();
  function mountPanel(panel) {
    let lastSync = 0;
    function syncWorkspaces() {
      if (Date.now() - lastSync < 10000) return;
      lastSync = Date.now();
      for (const w of panel.workspaceRegistry.list()) {
        if (!w.path || !isAbsolute(w.path)) continue;
        try {
          const { id } = identify(w.path);
          if (!project(db, id)) init(db, w.path, w.title);
        } catch {
          /* Missing/unmounted folders are not projects on this host. */
        }
      }
    }
    registerRoutes(panel, syncWorkspaces);
  }
  let alive = true;
  ctx.effect(() => () => {
    alive = false;
    db.close();
  });
  function check() {
    if (!alive) throw Error("AgentGraph 已停用");
    requireEnabled();
  }
  // Optional: a reduced host without live sessions keeps the explicit tool
  // and board working. In DSH Desktop this bridge mirrors native todo plans
  // and turn boundaries from the current host's sessions into AgentGraph.
  ctx.inject(["sessions"], (scope) => {
    const monitor = new DshSessionSync({
      db,
      log: (message) => scope.logger?.warn?.(message),
    });
    scope.on("session/event", (session, event) => {
      if (
        ["todo/write", "turn/start", "turn/end", "session/title"].includes(
          event.type,
        )
      )
        monitor.schedule(session);
    });
    scope.on("session/created", (session) => monitor.schedule(session));
    scope.on("session/disposed", (session) => {
      try {
        monitor.sessionGone(String(session.id));
      } catch (error) {
        scope.logger?.warn?.(String(error));
      }
    });
    scope.effect(() => () => monitor.dispose());
    void monitor.scan(scope.sessions.list());
  });
  ctx.tools.register(
    defineTool({
      name: "agentgraph",
      description:
        "Use proactively for substantial multi-stage work, even if the user did not mention AgentGraph. Read focus once first; if this workspace has no tasks, initialize a concise task tree from the user's explicit goal. Batch milestone changes as a JSON string. Use id, title, optional parent, deps (IDs), state (todo, active, review, done, blocked, paused, cancelled). Each edit needs version (ids[i] → versions[i]). Use review for outstanding checks, done with evidence for verified tasks only. Address failed acceptance. Blocked needs blocker. Skip small single-step requests; never invent requirements, progress, or evidence. Reuse IDs.",
      parameters: {
        view: {
          type: "string",
          description: "focus (default), ready, handoff, summary or check",
        },
        limit: { type: "number", description: "Read up to 100 items per page" },
        offset: { type: "number", description: "Number of items to skip" },
        targets: {
          type: "string",
          description: "JSON array of IDs for handoff or leaves for check",
        },
        candidates: {
          type: "string",
          description:
            "check only: JSON array of leaf IDs for a read-only dependency preview",
        },
        expectedCount: {
          type: "number",
          description: "Known number of distinct task IDs in changes",
        },
        changes: { type: "string", description: "JSON array of task patches" },
        id: {
          type: "string",
          description: "Read a task with its version. Omit for focus.",
        },
      },
      output: {
        schema: { type: "string" },
        render: (_args, value) => [{ type: "text", text: value }],
      },
      async execute(args, exec) {
        check();
        exec.signal.throwIfAborted();
        if (!exec.agent?.session) throw Error("缺少项目会话");
        const path = ctx.workingDirectory.get(exec.agent.session);
        const input = { path, agent: "DSH-" + exec.agent.id, id: args.id };
        for (const k of ["offset", "limit"])
          if (args[k] !== undefined) {
            if (!Number.isInteger(args[k]) || args[k] < 0)
              throw Error("请输入非负整数 " + k);
            input[k] = args[k];
          }
        if (args.view) {
          if (
            !["focus", "ready", "handoff", "summary", "check"].includes(
              args.view,
            )
          )
            throw Error("未知视图");
          input.view = args.view;
        }
        if (
          ["check", "handoff"].includes(args.view) &&
          args.targets !== undefined
        )
          input.targets = JSON.parse(args.targets);
        if (args.view === "check" && args.candidates !== undefined)
          input.candidates = JSON.parse(args.candidates || "[]");
        if (args.changes !== undefined) {
          if (args.view) throw Error("读取和写入请分开调用");
          input.expectedCount = args.expectedCount;
          input.changes = JSON.parse(args.changes);
          if (!Array.isArray(input.changes)) throw Error("任务应为数组");
        }
        return JSON.stringify(call(db, input, "dsh"));
      },
    }),
  );
  ctx.inject(["webServer", "workspaceRegistry"], mountPanel);
  function registerRoutes(panel, syncWorkspaces) {
    const file = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
    const html =
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
      file("dist/app.css") +
      '</style></head><body><div id="root"></div><script>' +
      file("host.js") +
      "</script><script>" +
      file("dist/app.js").replaceAll("</script", "<\\/script") +
      "</script></body></html>";
    panel.effect(() =>
      panel.webServer.register({
        kind: "prefix",
        path: prefix,
        async handler(req, res) {
          const send = (v, status = 200, page = false) => {
            res.writeHead(status, {
              "Content-Type":
                (page ? "text/html" : "application/json") + "; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Frame-Options": "SAMEORIGIN",
              "Content-Security-Policy":
                "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'",
            });
            res.end(page ? v : JSON.stringify(v));
          };
          try {
            check();
            const peer = req.socket.remoteAddress;
            // DSH Desktop forwards dsh-app://app requests through its authenticated
            // host bridge, omitting Origin and Sec-Fetch-Site. The HTML shell
            // contains no project data. All data calls use a marked JSON POST.
            const site = req.headers["sec-fetch-site"];
            if (
              !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer) ||
              (site !== "same-origin" &&
                (site !== undefined || req.headers.origin !== undefined))
            )
              return send({}, 403);
            const path = new URL(req.url, "http://localhost").pathname;
            if (path === prefix + "/board" && req.method === "GET")
              return send(html, 200, true);
            if (
              path !== prefix ||
              req.method !== "POST" ||
              req.headers["content-type"] !== "application/json" ||
              req.headers["x-agentgraph-client"] !== "dsh"
            )
              return send({}, 405);
            let raw = "";
            req.setEncoding("utf8");
            for await (const part of req) {
              raw += part;
              if (raw.length > 4000000) throw Error("请求过大");
            }
            check();
            const { route, body } = JSON.parse(raw);
            if (route === "overview" || route === "dock") syncWorkspaces();
            if (route === "dock") {
              if (!body?.path || !isAbsolute(body.path)) return send(null);
              const id = identify(body.path).id;
              return send(viewData(db, cache, "summary?id=" + id));
            }
            if (body && route === "projects")
              return send(createLocal(db, body));
            if (body && route === "acceptance")
              return send(recordAcceptance(db, body));
            if (body && route === "review")
              return send(await reviewActivity(db, body));
            if (body && route === "update")
              return send(update(db, body.id, body.changes, "user"));
            return send(await viewData(db, cache, route));
          } catch (e) {
            return send({ error: e.message }, 400);
          }
        },
      }),
    );
  }
}
