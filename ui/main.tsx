import { AcceptanceControl } from "./acceptance";
import { ConversationList, threadURL } from "./conversations";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Waypoints,
  ArrowLeft,
  GitFork,
  Network,
  History,
  ChartNoAxesGantt,
  ListTree,
  Bot,
  Plus,
  Download,
  Search,
  SlidersHorizontal,
  ChevronRight,
  ChevronDown,
  ChevronsUpDown,
  PanelRightOpen,
  Folder,
  ArrowUpRight,
} from "lucide-react";
import {
  Snapshot,
  Project,
  api,
  date,
  states,
  Task,
  Context,
  lineage,
  toggle,
} from "./model";
import { Details, Editor, Row } from "./details";
import { Graph, Status, shortcutKey } from "./graph";
import "./style.css";
import { Widget, widgetEntry } from "./widget";
import { host, prefs } from "./host";
import { Monitor } from "./monitor";
import { Theme, NewProject } from "./project";
import {
  BackToOverview,
  Activity,
  Overview,
  overviewEntry,
  showOverview,
} from "./overview";
import "./conversations.css";

const views = ["进度图", "任务树", "依赖图", "未完成", "Agent", "活动记录"];
const icons = [GitFork, ListTree, Network, ChartNoAxesGantt, Bot, History];
function List({
  view,
  c,
  matches,
  q,
}: {
  view: number;
  c: Context;
  matches: Set<string> | null;
  q: string;
}) {
  const [open, expand] = useState(
    () => new Set(c.data.tasks.filter((t) => !t.parent).map((t) => t.id)),
  );
  function tree(t: Task, depth = 0): React.ReactNode {
    if (matches && !matches.has(t.id)) return null;
    return (
      <React.Fragment key={t.id}>
        <div
          className="tree"
          style={{ "--depth": depth * 22 + "px" } as React.CSSProperties}
        >
          {t.children.length && !matches ? (
            <button
              title={(open.has(t.id) ? "折叠" : "展开") + " · " + t.title}
              aria-label={"展开或折叠 · " + t.title}
              aria-expanded={open.has(t.id)}
              onClick={() => expand(toggle(open, t.id))}
            >
              {open.has(t.id) ? <ChevronDown /> : <ChevronRight />}
            </button>
          ) : (
            <span style={{ width: 32 }} />
          )}
          <Row c={c} t={t} />
          <span className="owner">{c.agent(t)}</span>
          <Status value={t.status} />
        </div>
        {(matches || open.has(t.id)) &&
          t.children.map((id) => tree(c.map.get(id)!, depth + 1))}
      </React.Fragment>
    );
  }
  const ok = (t: Task) => !matches || matches.has(t.id);
  let content: React.ReactNode[] = [],
    bar = null;
  const [pages, older] = useState<Snapshot["history"][]>([]),
    [busy, loading] = useState(false),
    [error, fail] = useState(false);
  const history = pages.at(-1) ?? c.data.history;
  async function next() {
    loading(true);
    fail(false);
    try {
      const batch = await api(
        "history?id=" + c.data.project.id + "&before=" + history.at(-1)?.seq,
      );
      older([...pages, batch]);
    } catch {
      fail(true);
    } finally {
      loading(false);
    }
  }
  useEffect(() => {
    if (view === 5) document.querySelector(".list")?.scrollTo(0, 0);
  }, [pages]);
  if (view === 1) {
    bar = !matches && c.data.tasks.some((t) => t.children.length) && (
      <div className="tree">
        <button onClick={() => expand(new Set(c.data.tasks.map((t) => t.id)))}>
          展开全部
        </button>
        <button onClick={() => expand(new Set())}>折叠全部</button>
      </div>
    );
    content = c.data.tasks
      .filter((t) => !t.parent && ok(t))
      .map((t) => tree(t));
  } else if (view === 3) {
    content = [
      "blocked",
      "active",
      "review",
      "ready",
      "waiting",
      "paused",
      "todo",
    ].map((s) => {
      const group = c.data.tasks.filter((t) => ok(t) && t.status === s);
      return group.length ? (
        <section key={s}>
          <h4>
            {states[s as keyof typeof states]} · {group.length}
          </h4>
          {group.map((t) => (
            <Row c={c} t={t} key={t.id} />
          ))}
        </section>
      ) : null;
    });
  } else if (view === 4) {
    content = c.data.agents.map((a) => {
      const jobs = c.data.tasks.filter((t) => t.agent === a.id && ok(t));
      if (
        matches &&
        !jobs.length &&
        !JSON.stringify(a).toLowerCase().includes(q)
      )
        return null;
      return (
        <section key={a.id}>
          <h4>
            <Bot />
            {a.name} · {a.role} ·{" "}
            {Date.now() - Date.parse(a.last) < 300000
              ? "近期有活动"
              : "当前状态未知"}
          </h4>
          <p>
            {a.device} · {a.event} · {date(a.last)}
          </p>
          <p>
            会话 {a.session || a.id}
            {a.parent && " · 上级 " + a.parent}
          </p>
          {jobs.map((t) => (
            <div key={t.id}>
              <Row c={c} t={t} />
              {t.status === "blocked" && t.blocker}
            </div>
          ))}
        </section>
      );
    });
  } else {
    bar = (
      <div className="tree">
        <button
          disabled={busy || !pages.length}
          onClick={() => older(pages.slice(0, -1))}
        >
          上一页
        </button>
        <small>第 {pages.length + 1} 页</small>
        <button disabled={busy || history.length < 100} onClick={next}>
          下一页
        </button>
        {error && "读取失败，请重试"}
      </div>
    );
    content = history.map((h, i) => {
      const t = c.map.get(h.task);
      if (
        matches &&
        (!t || !ok(t)) &&
        (!q || !JSON.stringify(h).toLowerCase().includes(q))
      )
        return null;
      return (
        <section key={i}>
          <small>
            {date(h.at)} · {h.actor}
          </small>
          <h4>
            <button onClick={() => t && c.pick(t)}>
              {h.title || h.task}
              <ArrowUpRight />
            </button>
          </h4>
          <details>
            <summary>{h.reason || "查看变更"}</summary>
            {h.previous && (
              <>
                <small>变更前</small>
                <pre>{JSON.stringify(h.previous, null, 2)}</pre>
              </>
            )}
            <small>变更后</small>
            <pre>{JSON.stringify(h.changes, null, 2)}</pre>
          </details>
        </section>
      );
    });
  }
  return (
    <div className="list">
      {bar}
      {content.some(Boolean) ? (
        content
      ) : (
        <div className="empty">
          {view === 4 ? "暂无匹配的 Agent 活动" : "暂无匹配记录"}
        </div>
      )}
    </div>
  );
}

function Workspace({
  widget,
  setWidget,
  created,
  data,
  projects,
  switchTo,
  reload,
  online,
}: {
  widget: boolean;
  setWidget: (enabled: boolean) => void;
  created: (id: string) => Promise<void>;
  data: Snapshot;
  projects: Project[];
  switchTo: (id: string) => void;
  reload: (id: string) => Promise<void>;
  online: boolean;
}) {
  const { project, tasks } = data,
    map = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const requested = map.get(
    new URLSearchParams(location.search).get("thread") || "",
  );
  const historyOnly =
    tasks.length > 0 &&
    tasks.every((t) => threadURL(t) && !t.parent && !t.deps.length);
  const initial =
    requested ||
    tasks.find((t) => t.status === "active" && !t.children.length) ||
    tasks.find((t) => t.status === "ready" && t.parent) ||
    tasks[0];
  const [id, setId] = useState(initial?.id),
    [view, navigate] = useState(0),
    [q, query] = useState(""),
    [filter, setFilter] = useState(""),
    [focus, jump] = useState<{ id: string } | null>(() =>
      requested ? { id: requested.id } : null,
    ),
    [show, details] = useState(!!requested || innerWidth >= 1050),
    [edit, setEdit] = useState<{ task?: Task; parent?: string } | null>(null);
  const selected = map.get(id) || initial;
  useEffect(() => {
    const media = matchMedia("(min-width:1050px)");
    const onChange = () => details(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  const [adding, showAdd] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const pick = (t: Task) => {
    setId(t.id);
    details(true);
  };
  const clear = () => {
    query("");
    setFilter("");
  };
  function locate(t: Task) {
    clear();
    navigate(0);
    setId(t.id);
    jump({ id: t.id });
    if (innerWidth < 1050) details(false);
  }
  const c: Context = {
    data,
    map,
    selected,
    pick,
    locate,
    edit: (task, parent) => setEdit({ task, parent }),
    agent: (t) => data.agents.find((a) => a.id === t.agent)?.name || t.agent,
  };
  const search = q.trim().toLowerCase();
  const results = useMemo(
    () =>
      tasks.filter(
        (t) =>
          (!filter || t.status === filter) &&
          (!search ||
            Object.values(t).some(
              (v) => typeof v === "string" && v.toLowerCase().includes(search),
            )),
      ),
    [filter, search, tasks],
  );
  const matches = useMemo(
    () =>
      !search && !filter
        ? null
        : new Set(
            results.flatMap((t) =>
              (view === 1 || view === 0 ? lineage(t, map) : [t]).map(
                (x) => x.id,
              ),
            ),
          ),
    [results, view, map],
  );
  const roots = tasks.filter((t) => !t.parent),
    archive = roots.filter((t) => t.module === "规划档案"),
    deliverables = roots.filter((t) => t.module !== "规划档案"),
    sum = (key: "total" | "done") =>
      deliverables.reduce((a, t) => a + t[key], 0);
  const total = sum("total"),
    done = sum("done");
  const start = roots
    .slice(0, 2)
    .filter((t) => t.children.length <= 10)
    .map((t) => t.id);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (edit || adding || widget || document.querySelector("dialog[open]"))
        return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (innerWidth < 1050) details(false);
        searchRef.current?.focus();
        searchRef.current?.select();
      }
      if (e.key === "Escape") {
        if (document.activeElement === searchRef.current || q || filter) {
          e.preventDefault();
          clear();
          searchRef.current?.blur();
        } else details(false);
      }
    }
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [edit, adding, q, filter, widget]);
  function openBoard(t?: Task) {
    setWidget(false);
    if (t) {
      locate(t);
      pick(t);
    }
  }
  return (
    <>
      <header className={widget ? "widget-heading" : undefined}>
        {overviewEntry ? (
          <BackToOverview />
        ) : widgetEntry && !widget ? (
          <button className="back-to-widget" onClick={() => setWidget(true)}>
            <ArrowLeft />
            返回进度卡
          </button>
        ) : (
          <div className="brand">
            <span>
              <Waypoints size={23} strokeWidth={2.4} />
            </span>
            {!widget && "AgentGraph"}
          </div>
        )}
        {!widget && <span className="divider" />}
        <label className="project" title={project.path}>
          <Folder size={18} />
          <select
            aria-label="切换项目"
            value={project.id}
            onChange={(e) =>
              e.target.value === "__new__"
                ? showAdd(true)
                : switchTo(e.target.value)
            }
          >
            {projects.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
            <option value="__new__">＋ 新建项目…</option>
          </select>
          <ChevronsUpDown size={15} />
        </label>
        <span className={"sync " + (!online ? "offline" : "")}>
          {online ? "本地已连接" : "离线重连中"}
        </span>
        <Theme />
        {!widget && (
          <>
            {!host && (
              <a
                className="icon"
                title="导出项目"
                href={"/api/export?id=" + project.id}
                download
              >
                <Download />
              </a>
            )}
            <button
              className="primary"
              title="新增任务"
              aria-label="新增任务"
              onClick={() => setEdit({})}
            >
              <Plus />
              <span>新增任务</span>
            </button>
          </>
        )}
      </header>
      {widget ? (
        <Widget
          c={c}
          total={total}
          done={done}
          archive={archive}
          openBoard={openBoard}
        />
      ) : (
        <main className={historyOnly ? "ag-imported" : undefined}>
          <nav>
            {views.map((v, i) => {
              const Icon = icons[i];
              return (
                <button
                  key={v}
                  aria-current={view === i}
                  onClick={() => {
                    if (innerWidth < 1050) details(false);
                    navigate(i);
                    jump(null);
                    clear();
                  }}
                >
                  <Icon size={21} />
                  {historyOnly && i === 0 ? "对话" : v}
                </button>
              );
            })}
          </nav>
          <article>
            <div className="toolbar">
              <h1>
                {view === 0
                  ? historyOnly
                    ? "对话 " + tasks.length
                    : "项目进度"
                  : views[view]}
              </h1>
              <div className="search">
                <Search size={16} />
                <input
                  ref={searchRef}
                  type="search"
                  aria-keyshortcuts="Control+K Meta+K"
                  placeholder={historyOnly ? "搜索对话" : "搜索任务或 ID"}
                  aria-label="搜索任务"
                  value={q}
                  onChange={(e) => query(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && results.length)
                      historyOnly ? pick(results[0]) : locate(results[0]);
                  }}
                />
                {!q && <kbd>{shortcutKey} K</kbd>}
              </div>
              <label className={"filter " + (filter ? "on" : "")}>
                <SlidersHorizontal size={16} />
                {states[filter as keyof typeof states] || "筛选"}
                <select
                  aria-label="筛选状态"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="">全部状态</option>
                  {Object.entries(states).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              {!show && selected && (
                <button title="打开详情" onClick={() => details(true)}>
                  <PanelRightOpen />
                </button>
              )}
            </div>
            <Activity key={project.id} c={c} />
            <AcceptanceControl key={project.id} data={data} reload={reload} />
            <div className={"track" + (view === 2 ? " critical" : "")}>
              {matches ? (
                <>
                  <span>匹配 {results.length} 项</span>
                  <button onClick={clear}>清除筛选</button>
                </>
              ) : historyOnly && view !== 2 ? null : view === 2 ? (
                <>
                  <b>关键路径</b>
                  <div className="route">
                    {data.critical.map((id) => (
                      <button
                        key={id}
                        onClick={() => pick(map.get(id)!)}
                        title={map.get(id)?.title}
                      >
                        {id} <ChevronRight />
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <span title={project.goal}>
                    任务完成 <b>{done}</b> / {total} 项
                  </span>
                  <span className="bar">
                    <i
                      style={{
                        width: (total ? (done / total) * 100 : 0) + "%",
                      }}
                    />
                  </span>
                  {archive.length > 0 && (
                    <span>
                      规划归档 {archive.reduce((a, t) => a + t.done, 0)} 项
                    </span>
                  )}
                  {archive.length === 0 && data.weighted != null && (
                    <span>加权 {Math.round(data.weighted * 100)}%</span>
                  )}
                  <span>
                    {deliverables.filter((t) => t.status === "done").length} /{" "}
                    {deliverables.length} 阶段
                  </span>
                  <div className="legend">
                    {[
                      "done",
                      "ready",
                      "active",
                      "waiting",
                      "blocked",
                      "review",
                      "paused",
                    ].map(
                      (s) =>
                        tasks.some((t) => t.status === s) && (
                          <Status key={s} value={s as keyof typeof states} />
                        ),
                    )}
                  </div>
                </>
              )}
            </div>
            {historyOnly && view === 0 ? (
              <ConversationList
                entries={results.map((task) => ({ task }))}
                pick={pick}
                selected={selected?.id}
                focus={focus}
                search={search + ":" + filter}
              />
            ) : view === 0 || view === 2 ? (
              <Graph
                key={view}
                c={c}
                matches={matches}
                dep={view === 2}
                focus={focus}
                initial={start}
              />
            ) : (
              <List key={view} view={view} c={c} matches={matches} q={search} />
            )}
          </article>
          {show && selected && <Details c={c} hide={() => details(false)} />}
        </main>
      )}
      {adding && <NewProject created={created} close={() => showAdd(false)} />}
      {edit && (
        <Editor
          c={c}
          {...edit}
          close={async (saved) => {
            setEdit(null);
            if (saved) {
              await reload(project.id);
              setId(saved);
              details(true);
              clear();
              jump({ id: saved });
            }
          }}
        />
      )}
    </>
  );
}
function App() {
  const [widget, setWidget] = useState(widgetEntry && !overviewEntry);
  const [projects, setProjects] = useState<Project[]>([]),
    [data, set] = useState<Snapshot>(),
    [online, sync] = useState(true),
    [loading, load] = useState(true);
  const active = useRef(
    host?.id ||
      new URLSearchParams(location.search).get("id") ||
      prefs.getItem("project") ||
      "",
  );
  async function reload(id: string) {
    active.current = id;
    try {
      const state = await api("state?id=" + id);
      if (active.current === id) {
        set((old) =>
          old && old.project.id === id && old.revision > state.revision
            ? old
            : state,
        );
        prefs.setItem("project", id);
        document.title =
          state.project.name + (widgetEntry ? " · 进度卡" : " · 进度图");
        const url = new URL(location.href);
        if (!host && url.searchParams.get("id") !== id) {
          url.searchParams.delete("thread");
          url.searchParams.set("id", id);
          history.replaceState(history.state, "", url);
        }
        sync(true);
      }
    } catch {
      sync(false);
    }
  }
  useEffect(() => {
    let running = false;
    async function refresh() {
      if (running) return;
      running = true;
      try {
        const ps: Project[] = await api("projects");
        setProjects((prev) =>
          prev.length === ps.length &&
          prev.every((v, i) => v.id === ps[i]?.id && v.name === ps[i]?.name)
            ? prev
            : ps,
        );
        const id =
          ps.find((p) => p.id === active.current)?.id ||
          (!host ? ps[0]?.id : undefined);
        if (!id) sync(true);
        if (id) {
          if (
            data?.project.id !== id ||
            data.revision !== (await api("revision?id=" + id)).revision
          ) {
            if (!data || active.current === id) await reload(id);
          } else sync(true);
        }
      } catch {
        sync(false);
      } finally {
        load(false);
        running = false;
      }
    }
    if (!data) refresh();
    const interval = setInterval(refresh, 2000);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [data]);
  async function created(id: string) {
    const ps: Project[] = await api("projects");
    setProjects(ps);
    await reload(id);
  }
  if (!data && !loading && online && !overviewEntry)
    return <NewProject created={created} />;
  return data ? (
    <Workspace
      widget={widget}
      setWidget={setWidget}
      created={created}
      key={data.project.id}
      data={data}
      online={online}
      reload={reload}
      projects={projects}
      switchTo={reload}
    />
  ) : (
    <div className="empty">
      {overviewEntry && <BackToOverview />}
      {loading
        ? "正在读取项目…"
        : online
          ? "未找到已登记的项目"
          : "连接中断，正在重试…"}
    </div>
  );
}
function Embedded() {
  const [{ id, error, expanded }, change] = useState({
    id: host!.id,
    error: host!.error,
    expanded: false,
  });
  useEffect(() => {
    const sync = () =>
      change({ id: host!.id, error: host!.error, expanded: false });
    window.addEventListener("host-project", sync);
    const theme = () => {
      document.documentElement.dataset.theme =
        document.documentElement.dataset.host || "light";
    };
    theme();
    window.addEventListener("host-theme", theme);
    sync();
    return () => {
      window.removeEventListener("host-project", sync);
      window.removeEventListener("host-theme", theme);
    };
  }, []);
  useEffect(() => {
    if (host!.monitor) host!.resize(expanded ? 640 : 108);
  }, [expanded, id]);
  if (error)
    return (
      <div role="alert" className="empty">
        {error}
      </div>
    );
  if (host!.monitor && !expanded)
    return (
      <Monitor
        key={id}
        id={id}
        expand={() => change({ id, error, expanded: true })}
      />
    );
  return id ? <App key={id} /> : <Overview />;
}
createRoot(document.getElementById("root")!).render(
  host ? <Embedded /> : showOverview ? <Overview /> : <App />,
);
