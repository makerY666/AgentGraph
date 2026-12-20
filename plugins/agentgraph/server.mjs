import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { repositorySignals, signalsFor, reviewActivity } from "./activity.mjs";
export { reviewActivity, recordAcceptance };
import { readFileSync, existsSync } from "node:fs";
import {
  open,
  acceptance,
  recordAcceptance,
  home,
  platform,
  disabled,
  requireEnabled,
  projects,
  derive,
  snapshot,
  project,
  update,
  history,
  tx,
  rows,
  check,
  token,
} from "./graph.mjs";
import { pathToFileURL } from "node:url";
export const port = Number(process.env.AGENTGRAPH_PORT || 47321);
export const origin = "http://127.0.0.1:" + port;
// The managed install keeps a stable path. Retire its old HTTP listener
// on upgrade, without terminating the MCP transport of an active turn.
const manifest = new URL("./.codex-plugin/plugin.json", import.meta.url);
function installedRelease() {
  try {
    return JSON.parse(readFileSync(manifest, "utf8")).version;
  } catch {
    return "";
  }
}
const release = existsSync(manifest) ? installedRelease() : "";
export function superseded() {
  if (!release) return false;
  const current = installedRelease();
  return !!current && current !== release;
}
export const storeId = createHash("sha256")
  .update(resolve(home))
  .digest("hex")
  .slice(0, 16);

const html =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AgentGraph · 项目进度</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"></head><body style="margin:0"><div id="root"></div><script src="/app.js"></script></body></html>';
// Only explicitly imported rows can link to a Codex conversation.
function isConversation(t) {
  return (
    platform === "codex" &&
    t.source === "import" &&
    /^cx-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(t.id) &&
    t.handoff === "codex://threads/" + t.id.slice(3)
  );
}

// Read the local graph only. Do not scan the host's session files or send
// full project snapshots, handoff notes or task history to the directory.
function conversations(db) {
  return tx(
    db,
    () => {
      const entries = [];
      for (const { id: pid, name: project } of projects(db)) {
        const tasks = rows(db, pid, "tasks");
        const imported = tasks.filter(isConversation);
        if (!imported.length) continue;
        derive(tasks);
        for (const t of imported) {
          const { id, title, status, module } = t;
          const timestamp = /最近更新 (\d{4}-\d\d-\d\d \d\d:\d\d)/.exec(
            t.description || "",
          )?.[1];
          entries.push({
            pid,
            project,
            task: { id, title, status, module, timestamp },
          });
        }
      }
      return entries;
    },
    true,
  );
}
// Keep the sidebar directory bounded to one small record per project.
// Resolve progress from the same derived tree as the full graph, skipping
// planning archives and avoiding duplicate counts from rolled-up statuses.
export function overview(db, cache = new Map()) {
  return tx(
    db,
    () => {
      const all = projects(db);
      const ids = new Set(all.map((p) => p.id));
      for (const key of cache.keys()) if (!ids.has(key)) cache.delete(key);
      const list = all.map(({ id, name, revision }) => {
        const cached = cache.get(id);
        if (
          cached &&
          !cached.summary.awaiting &&
          cached.revision === revision &&
          cached.summary.name === name
        )
          return cached.summary;
        const tasks = rows(db, id, "tasks");
        derive(tasks);
        const byId = new Map(tasks.map((t) => [t.id, t]));
        const roots = tasks.filter(
          (t) =>
            !t.parent && t.module !== "规划档案" && t.status !== "cancelled",
        );
        const candidates = [];
        const rank = {
          active: 0,
          blocked: 1,
          review: 2,
          ready: 3,
          waiting: 4,
          paused: 5,
          todo: 6,
        };
        const pending = roots.slice();
        let updated = "";
        for (const t of tasks)
          if (Date.parse(t.updated) > (Date.parse(updated) || 0))
            updated = t.updated;
        while (pending.length) {
          const t = pending.pop();
          if (t.status === "cancelled" || t.status === "done") continue;
          const children = t.children
            .map((k) => byId.get(k))
            .filter((t) => t.status !== "cancelled");
          if (
            !children.length ||
            t.status === "review" ||
            t.state === "blocked" ||
            t.state === "paused"
          )
            candidates.push(t);
          pending.push(...children);
        }
        candidates.sort(
          (a, b) =>
            rank[a.status] - rank[b.status] ||
            a.priority.localeCompare(b.priority) ||
            b.updated.localeCompare(a.updated),
        );
        const count = (s) => candidates.filter((t) => t.status === s).length;
        const sum = (field) => roots.reduce((n, t) => n + t[field], 0);
        const focus = candidates[0];
        const agents = rows(db, id, "agents").sort(
          (a, b) => Date.parse(b.last) - Date.parse(a.last),
        );
        const activity = agents[0];
        const awaiting = agents.some(
          (a) =>
            a.role === "main" &&
            a.event === "PostToolUse" &&
            Date.now() - Date.parse(a.last) < 180000 &&
            a.lastHint &&
            (!a.lastWrite ||
              Date.parse(a.lastWrite) < Date.parse(a.lastHint)) &&
            a.checkpointDue,
        );
        const summary = {
          id,
          name,
          ...(tasks.some(isConversation)
            ? { conversationRevision: revision }
            : {}),
          acceptance: acceptance(db, id, tasks),
          done: sum("done"),
          total: sum("total"),
          active: count("active"),
          blocked: count("blocked"),
          review: count("review"),
          focus: candidates[0]?.title || "",
          status: candidates[0]?.status || "",
          checkpoint: (
            focus?.blocker ||
            focus?.checkpoint ||
            focus?.next ||
            ""
          ).slice(0, 145),
          lastActivity: activity?.last || "",
          event: activity?.event || "",
          awaiting,
          updated,
        };
        cache.set(id, { revision, summary });
        return summary;
      });
      return list.sort(
        (a, b) =>
          b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name),
      );
    },
    true,
  );
}
export function createLocal(db, data) {
  requireEnabled();
  const sample = data.sample === true;
  const name =
    String(data.name || "").trim() || (sample ? "示例 · 算法对照实验" : "");
  check(name.length > 0 && name.length <= 100, "请输入不超过 100 字的项目名称");
  const id = "local-" + token();
  db.prepare("INSERT INTO projects(id,name,path,goal) VALUES(?,?,?,?)").run(
    id,
    name,
    "本地独立项目",
    sample ? "核对候选的正确性，再比较性能。" : "",
  );
  if (sample)
    update(
      db,
      id,
      JSON.parse(
        readFileSync(new URL("./example.json", import.meta.url), "utf8"),
      ),
      "示例",
    );
  return { id };
}
export function serve(db) {
  requireEnabled();
  const summaryCache = new Map();

  const http = createServer(async (req, res) => {
    const send = (data, status = 200, type = "application/json") => {
      res.writeHead(status, {
        "Content-Type": type + "; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy":
          "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      });
      res.end(type === "application/json" ? JSON.stringify(data) : data);
    };
    try {
      requireEnabled();
      const host = "127.0.0.1:" + req.socket.localPort;
      if (
        req.headers.host !== host ||
        (req.headers.origin && req.headers.origin !== "http://" + host) ||
        req.headers["sec-fetch-site"] === "cross-site"
      )
        return send({ error: "仅限本机同源" }, 403);
      const { pathname: path, searchParams: q } = new URL(req.url, origin),
        id = q.get("id") || "";
      if (
        req.method === "POST" &&
        [
          "/api/acceptance",
          "/api/review",
          "/api/update",
          "/api/projects",
        ].includes(path)
      ) {
        check(
          req.headers["content-type"]?.split(";")[0] === "application/json" &&
            req.headers.origin,
          "需要同源 JSON",
        );
        let body = "";
        req.setEncoding("utf8");
        for await (let s of req) {
          body += s;
          check(body.length < 4e6, "请求过大");
        }
        requireEnabled();
        const data = JSON.parse(body);
        if (path === "/api/acceptance") return send(recordAcceptance(db, data));
        if (path === "/api/review") return send(await reviewActivity(db, data));
        if (path === "/api/projects") return send(createLocal(db, data));
        return send(update(db, data.id, data.changes, "user"));
      }
      if (req.method !== "GET") return send({}, 405);
      if (platform === "codex" && path === "/api/conversations")
        return send(conversations(db));
      if (path === "/") return send(html, 200, "text/html");
      if (["/app.js", "/app.css"].includes(path))
        return send(
          readFileSync(new URL("./dist" + path, import.meta.url)),
          200,
          path === "/app.js" ? "text/javascript" : "text/css",
        );
      if (path === "/health")
        return send({
          name: "AgentGraph",
          version: 3,
          storeId,
          release,
          upgrading: superseded(),
        });
      if (path === "/api/projects") return send(projects(db));
      if (path === "/api/overview" || (path === "/api/activity" && id))
        return send(await viewData(db, summaryCache, path.slice(5) + "?" + q));
      if (path === "/api/revision")
        return send({ revision: project(db, id)?.revision ?? -1 });
      if (path === "/api/state") return send(snapshot(db, id));
      if (path === "/api/history")
        return send(
          history(
            db,
            id,
            q.get("task") || "",
            100,
            Number(q.get("before") || Number.MAX_SAFE_INTEGER),
          ),
        );
      if (path === "/api/export") {
        res.setHeader(
          "Content-Disposition",
          'attachment; filename="agentgraph.json"',
        );
        return send(dump(db, id));
      }
      send({ error: "未找到" }, 404);
    } catch (e) {
      send({ error: e.message }, e.message.startsWith("版本冲突") ? 409 : 400);
    }
  });
  const checkSwitch = setInterval(() => {
    if (disabled()) {
      http.close();
      http.closeAllConnections();
    } else if (superseded()) http.close();
  }, 750).unref();
  const clear = () => clearInterval(checkSwitch);
  http.once("close", clear);
  http.once("error", clear);
  return http;
}
export function dump(db, id) {
  return tx(
    db,
    () => ({
      format: 1,
      project: project(db, id),
      tasks: rows(db, id, "tasks"),
      agents: rows(db, id, "agents"),
      events: rows(db, id, "events"),
    }),
    true,
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const server = serve(open());
  if (process.argv.includes("--on-demand")) {
    let last = Date.now();
    server.on("request", () => {
      last = Date.now();
    });
    setInterval(() => {
      if (Date.now() - last > 900000) server.close();
    }, 30000).unref();
  }
  server.on("error", (err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
  server.listen(port, "127.0.0.1", () => console.log(origin));
}

export function viewData(db, cache, route) {
  requireEnabled();
  const [key, q] = route.split("?");
  const params = new URLSearchParams(q);
  const id = params.get("id");
  switch (key) {
    case "projects":
      return projects(db).map(({ id, name, revision }) => ({
        id,
        name,
        revision,
      }));
    case "overview":
      return repositorySignals(db).then((signals) =>
        overview(db, cache).map((p) => ({
          ...p,
          ...signalsFor(db, p, signals),
        })),
      );
    case "activity":
      check(id, "缺少项目");
      return repositorySignals(db, id).then((signals) => {
        const p = overview(db, cache).find((p) => p.id === id);
        return p
          ? {
              ...signalsFor(db, p, signals, true),
              updated: p.updated,
              awaiting: p.awaiting,
            }
          : null;
      });
    case "summary":
      return overview(db, cache).find((p) => p.id === id) || null;
    case "state":
      return snapshot(db, id);
    case "revision":
      return { revision: project(db, id)?.revision ?? -1 };
    case "history":
      return history(
        db,
        id,
        "",
        100,
        Number(params.get("before") || Number.MAX_SAFE_INTEGER),
      );
    default:
      throw Error("未知视图");
  }
}
