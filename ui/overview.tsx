import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  Search,
  Waypoints,
  RefreshCw,
  X,
  ArrowUpRight,
  GitCommitHorizontal,
  Files,
  FileText,
} from "lucide-react";
import {
  api,
  date,
  states,
  State,
  Context,
  Acceptance,
  verdict,
} from "./model";
import { Theme } from "./project";
import { AllConversations } from "./conversations";
import { shortcutKey } from "./graph";
import "./overview.css";
import { host, selectProject } from "./host";

const params = new URLSearchParams(location.search);
export const overviewEntry = !!host || params.get("overview") === "1";
export const showOverview = overviewEntry && !params.get("id");

interface Signals {
  updated: string;
  committed?: string;
  edited?: string;
  progressAt?: string;
  pending?: boolean;
  newer?: number;
  awaiting?: boolean;
}

export interface Summary extends Signals {
  conversationRevision?: number;
  acceptance?: Acceptance;
  id: string;
  name: string;
  done: number;
  total: number;
  active: number;
  blocked: number;
  review: number;
  focus: string;
  status: State | "";
  checkpoint?: string;
  lastActivity?: string;
  commit?: string;
  changed?: number;
  event?: string;
}

function Pending({ p }: { p: Signals }) {
  const since = Date.parse(p.updated) || 0;
  const pending =
    p.pending ??
    [p.edited, p.progressAt, p.committed].some(
      (t) => t && Date.parse(t) > since,
    );
  if (!pending && !p.awaiting) return null;
  return (
    <b className="pending-sync" title="仓库活动不代表任务完成或项目验收。">
      {pending
        ? p.newer
          ? "有 " + p.newer + (p.newer === 100 ? "+" : "") + " 次提交，待核对"
          : "仓库有新进展，任务待核对"
        : ""}
      {pending && p.awaiting && " · "}
      {p.awaiting && "有主会话待回报进度"}
    </b>
  );
}
interface ActivityItem {
  key: string;
  kind: "commit" | "file" | "progress";
  at: string;
  commit?: string;
  count: number;
  tasks: { id: string; title: string; status: State }[];
  reviewed: boolean;
}
interface ActivityData extends Signals {
  items?: ActivityItem[];
  truncated?: boolean;
}

function shortHash(commit?: string) {
  return commit && /^[a-f0-9]{7,64}$/i.test(commit) ? commit.slice(0, 8) : "";
}

export function Activity({ c }: { c: Context }) {
  const id = c.data.project.id;
  const [p, set] = useState<ActivityData | null>(null);
  const [offline, fail] = useState(false);
  const [busy, saving] = useState("");
  const [error, notify] = useState("");
  const [open, show] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const refresh = useRef(async (_force: boolean) => {});
  const writing = useRef(false);
  useLayoutEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  useEffect(() => {
    let disposed = false,
      polling = false,
      generation = 0;
    const poll = async (force: boolean) => {
      if (
        disposed ||
        (!force && (polling || writing.current || document.hidden))
      )
        return;
      const request = ++generation;
      polling = true;
      try {
        const result: ActivityData = await api(
          "activity?id=" + encodeURIComponent(id),
        );
        if (disposed || request !== generation) return;
        set(result);
        fail(false);
      } catch {
        if (!disposed && request === generation) fail(true);
      } finally {
        if (request === generation) polling = false;
      }
    };
    refresh.current = poll;
    const tick = () => poll(false);
    void tick();
    const timer = setInterval(tick, 4500);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, [id]);

  async function review(item: ActivityItem) {
    if (writing.current || offline) return;
    writing.current = true;
    saving(item.key);
    notify("");
    try {
      const result = await api("review", {
        id,
        key: item.key,
        reviewed: !item.reviewed,
      });
      if (!result?.ok) throw Error();
    } catch {
      notify(item.key);
    } finally {
      await refresh.current(true);
      writing.current = false;
      saving("");
    }
  }

  const items = [...(p?.items || [])].sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at),
  );
  const pending = p?.pending || p?.awaiting;
  if (!pending && !items.length && !offline && !open) return null;
  const retry = (
    <span role="alert">
      活动读取失败
      <button onClick={() => refresh.current(false)}>
        <RefreshCw />
        重试
      </button>
    </span>
  );
  return (
    <>
      <div className={pending ? "sync-note" : "review-note"}>
        {p && pending && (
          <span role="status">
            <Pending p={p} />
          </span>
        )}
        {pending && p?.updated && <span>任务更新 {date(p.updated)}</span>}
        {offline && !open && retry}
        {(items.length > 0 || open) && (
          <button
            className="review-open"
            aria-haspopup="dialog"
            onClick={() => show(true)}
          >
            核对仓库活动
            <ChevronRight />
          </button>
        )}
      </div>
      {open && (
        <dialog
          ref={dialog}
          className="activity-review"
          aria-labelledby="review-title"
          aria-describedby="review-help"
          onClose={() => show(false)}
        >
          <div className="dethead">
            <b id="review-title">核对仓库活动</b>
            <button
              aria-label="关闭核对"
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </div>
          <div className="scroll">
            <p id="review-help">
              请人工核对活动与任务的关系。标为无关只会移除该条提醒，不会验收任务或更改进度。
            </p>
            {offline && retry}
            {p?.truncated && <p>仅显示部分活动。</p>}
            {!items.length && <p role="status">暂无待核对的仓库活动</p>}
            <ol>
              {items.map((item) => {
                const Icon =
                  item.kind === "commit"
                    ? GitCommitHorizontal
                    : item.kind === "file"
                      ? Files
                      : FileText;
                const linked = item.tasks.length > 0;
                return (
                  <li className="activity-item" key={item.key}>
                    <div className="activity-meta">
                      <Icon size={16} />
                      <b>
                        {item.kind === "commit" ? (
                          <>
                            提交 <code>{shortHash(item.commit)}</code>
                          </>
                        ) : item.kind === "file" ? (
                          "工作区改动"
                        ) : (
                          "进度文档"
                        )}
                      </b>
                      <span>{item.count} 个文件</span>
                      <time dateTime={item.at}>{date(item.at)}</time>
                    </div>
                    <div className="activity-decision">
                      <span role="status">
                        {item.reviewed
                          ? "已标为无关"
                          : linked
                            ? "可能关联，需人工核对"
                            : "仅项目活动，待核对"}
                      </span>
                      <button
                        className="review-action"
                        aria-disabled={!!busy || offline}
                        onClick={(e) => {
                          if (e.detail < 2) void review(item);
                        }}
                      >
                        {busy === item.key
                          ? "保存中…"
                          : item.reviewed
                            ? "撤销标记"
                            : "标为无关"}
                      </button>
                    </div>
                    {error === item.key && (
                      <p role="alert">未能保存，请重试。</p>
                    )}
                    {!item.reviewed &&
                      item.tasks.map((task) => {
                        const current = c.map.get(task.id);
                        return (
                          <button
                            className="activity-task"
                            key={task.id}
                            disabled={!current}
                            onClick={() => {
                              if (!current) return;
                              dialog.current?.close();
                              c.locate(current);
                              c.pick(current);
                            }}
                          >
                            <ArrowUpRight />
                            <span>{current?.title || task.title}</span>
                            <small>
                              {states[current?.status || task.status]}
                            </small>
                          </button>
                        );
                      })}
                  </li>
                );
              })}
            </ol>
          </div>
        </dialog>
      )}
    </>
  );
}

export function BackToOverview() {
  return (
    <a
      href={
        host
          ? "#"
          : params.has("thread")
            ? "/?overview=1#threads"
            : "/?overview=1"
      }
      onClick={
        host
          ? (e) => {
              e.preventDefault();
              selectProject(host!.monitor ? host!.id : "");
            }
          : undefined
      }
      className="back-to-overview"
      aria-label={host?.monitor ? "收起进度图" : "返回总览"}
      title={host?.monitor ? "收起进度图" : "返回总览"}
    >
      <ArrowLeft size={16} />
      {host?.monitor ? "收起进度图" : "返回总览"}
    </a>
  );
}

function ProjectLink({ project: p }: { project: Summary }) {
  const status =
    p.status ||
    (p.active
      ? "active"
      : p.blocked
        ? "blocked"
        : p.review
          ? "review"
          : p.total && p.done === p.total
            ? "done"
            : "todo");
  const label = status === "ready" ? "下一步" : states[status];
  const updated = p.updated && new Date(p.updated);
  return (
    <a
      className={
        "overview-row " +
        status +
        (status === "done" && p.acceptance?.status !== "passed"
          ? " unaccepted"
          : "")
      }
      href={host ? "#" : "/?overview=1&id=" + encodeURIComponent(p.id)}
      onClick={
        host
          ? (e) => {
              e.preventDefault();
              selectProject(p.id);
            }
          : undefined
      }
    >
      <span className="overview-name">
        <strong>{p.name}</strong>
        <span>
          任务 {p.done} / {p.total}
        </span>
      </span>
      <span className="bar">
        <i style={{ width: (p.total ? (p.done / p.total) * 100 : 0) + "%" }} />
      </span>
      <span className="overview-focus">
        {p.acceptance?.status === "failed" ? (
          <strong className="ag-result failed">
            验收未通过 · {p.acceptance.note}
          </strong>
        ) : p.focus ? (
          <>
            <b>{label}</b> {p.focus}
          </>
        ) : !p.total ? (
          "暂无项目任务"
        ) : status === "done" ? (
          <strong
            className={"ag-result " + (p.acceptance?.status || "pending")}
          >
            {verdict(p.acceptance)}
            {p.acceptance?.note && " · " + p.acceptance.note}
          </strong>
        ) : (
          label
        )}
      </span>
      {p.checkpoint && <span className="overview-detail">{p.checkpoint}</span>}
      {(p.committed || p.progressAt || !!p.changed || p.awaiting) && (
        <span className="overview-meta">
          {!!p.changed && (
            <span>
              {p.changed} 个已跟踪文件有改动
              {p.edited ? " · " + date(p.edited) : ""}
            </span>
          )}
          {p.committed && (
            <time dateTime={p.committed} title={date(p.committed)}>
              提交 {shortHash(p.commit)} · {date(p.committed)}
            </time>
          )}
          {p.progressAt && (
            <time dateTime={p.progressAt}>进度文档 {date(p.progressAt)}</time>
          )}
          <Pending p={p} />
        </span>
      )}
      {(p.blocked > 0 || updated || p.lastActivity) && (
        <span className="overview-meta">
          {p.blocked > 0 && <span className="blocked">{p.blocked} 项阻塞</span>}
          {updated && (
            <time dateTime={p.updated} title={date(p.updated)}>
              任务更新{" "}
              {updated.toLocaleString("zh-CN", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                hour12: false,
                ...(updated.getFullYear() !== new Date().getFullYear()
                  ? { year: "numeric" }
                  : {}),
              })}
            </time>
          )}
          {p.lastActivity &&
            (!p.updated ||
              Date.parse(p.lastActivity) > Date.parse(p.updated)) && (
              <time dateTime={p.lastActivity} title={date(p.lastActivity)}>
                {p.event === "Stop"
                  ? "本轮结束"
                  : p.event === "SessionEnd"
                    ? "会话结束"
                    : "最近活动"}{" "}
                {new Date(p.lastActivity).toLocaleTimeString("zh-CN", {
                  hour12: false,
                })}
              </time>
            )}
        </span>
      )}
      <ChevronRight size={17} />
    </a>
  );
}

export function Overview() {
  const [historyTab, setThreads] = useState(
    !host && location.hash === "#threads",
  );
  const [projects, setProjects] = useState<Summary[]>();
  const revision = projects
    ?.filter((p) => p.conversationRevision != null)
    .map((p) => p.id + ":" + p.conversationRevision)
    .sort()
    .join(",");
  const threads = historyTab && !!revision;
  const [online, setOnline] = useState(true);
  const [checked, check] = useState("");
  const manual = useRef(() => {});
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    document.title = "AgentGraph · 项目进度";
    let running = false;
    async function refresh() {
      if (running) return;
      running = true;
      try {
        const result = await api("overview");
        setProjects(result);
        check(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
        setOnline(true);
      } catch {
        setOnline(false);
      } finally {
        running = false;
      }
    }
    function search(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    }
    refresh();
    manual.current = refresh;
    const timer = setInterval(refresh, 2000);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    document.addEventListener("keydown", search);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
      document.removeEventListener("keydown", search);
    };
  }, []);

  const needle = query.trim().toLowerCase();
  const visible = projects?.filter((p) =>
    [p.name, p.focus, p.id].some((value) =>
      value?.toLowerCase().includes(needle),
    ),
  );
  return (
    <>
      <header className="overview-header">
        <div className="brand">
          <span>
            <Waypoints size={23} strokeWidth={2.4} />
          </span>
          AgentGraph
          <small className="host-name">{host?.platform || "Codex"}</small>
        </div>
        <Theme />
      </header>
      <main
        className={"overview" + (threads ? " ag-history" : "")}
        aria-label="项目总览"
      >
        <div className="overview-title">
          <h1>项目进度</h1>
          <button
            className="check-now"
            title="立即刷新"
            aria-label="立即刷新"
            onClick={() => manual.current()}
          >
            <RefreshCw size={13} />
            {checked && "检查于 " + checked}
          </button>
          <span role="status" className={"sync " + (!online ? "offline" : "")}>
            {!online ? "离线重连中" : projects ? "本地已连接" : "正在连接…"}
          </span>
        </div>
        {!host && revision && (
          <div className="ag-tabs">
            <button
              aria-pressed={!threads}
              onClick={() => {
                setThreads(false);
                setQuery("");
                history.replaceState(
                  null,
                  "",
                  location.pathname + location.search,
                );
              }}
            >
              项目总览
            </button>
            <button
              aria-pressed={threads}
              onClick={() => {
                setThreads(true);
                setQuery("");
                history.replaceState(null, "", "#threads");
              }}
            >
              历史对话
            </button>
          </div>
        )}
        <div className="search">
          <Search size={16} />
          <input
            ref={input}
            type="search"
            placeholder={
              threads ? "搜索全部对话、项目或日期" : "搜索项目或当前任务"
            }
            aria-label={threads ? "搜索全部对话" : "搜索项目"}
            aria-keyshortcuts="Control+K Meta+K"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setQuery("");
            }}
          />
          {!query && <kbd>{shortcutKey} K</kbd>}
        </div>
        {!online && (
          <p>
            {projects ? "当前显示上次同步的内容。" : "尚未连接到本地服务。"}每 2
            秒自动重试。
          </p>
        )}
        {threads ? (
          <AllConversations query={query} revision={revision!} />
        ) : projects && !projects.length ? (
          <p>
            还没有登记项目。在项目会话中说「用 AgentGraph
            初始化当前项目」即可开始。
          </p>
        ) : visible && !visible.length ? (
          <p>
            没有匹配的项目。
            <button
              onClick={() => {
                setQuery("");
                input.current?.focus();
              }}
            >
              清除筛选
            </button>
          </p>
        ) : (
          <div className="overview-list">
            {visible?.map((p) => (
              <ProjectLink key={p.id} project={p} />
            ))}
          </div>
        )}
      </main>
    </>
  );
}
