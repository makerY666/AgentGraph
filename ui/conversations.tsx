import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronRight, Copy, MessageSquare } from "lucide-react";
import { api, states, type Task } from "./model";
import { host } from "./host";

export function threadURL(t: Task) {
  if (
    host ||
    t.source !== "import" ||
    !/^cx-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(t.id)
  )
    return "";
  const link = "codex://threads/" + t.id.slice(3);
  return t.handoff === link ? link : "";
}
type Card = Pick<Task, "id" | "title" | "status" | "module"> & {
  timestamp?: string;
  description?: string;
};
function updated(t: Card) {
  return (
    t.timestamp ||
    /最近更新 (\d{4}-\d\d-\d\d \d\d:\d\d)/.exec(t.description || "")?.[1] ||
    ""
  );
}
export function ThreadActions({ task }: { task: Task }) {
  const url = threadURL(task);
  const [result, say] = useState("");
  if (!url) return null;
  return (
    <div className="ag-thread-actions">
      <a href={url}>
        <ArrowUpRight size={16} />
        打开原对话
      </a>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            say("已复制");
          } catch {
            say("请手动复制下方地址");
          }
        }}
      >
        <Copy />
        复制地址
      </button>
      <small role="status">{result}</small>
    </div>
  );
}
type Entry<T extends Card = Card> = { task: T; project?: string; pid?: string };
export function ConversationList<T extends Card>({
  entries,
  pick,
  selected,
  focus,
  search,
}: {
  entries: Entry<T>[];
  pick?: (task: T) => void;
  selected?: string;
  focus?: { id: string } | null;
  search: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.scrollTo(0, 0);
  }, [search]);
  useEffect(() => {
    if (focus)
      list.current
        ?.querySelector('[aria-current="true"]')
        ?.scrollIntoView({ block: "nearest" });
  }, [focus]);
  const sorted = [...entries].sort((a, b) =>
    updated(b.task).localeCompare(updated(a.task)),
  );
  return (
    <div
      className="ag-conversations"
      ref={list}
      aria-label="对话列表"
      tabIndex={0}
    >
      {!sorted.length && <p>没有匹配的对话</p>}
      {sorted.map(({ task: t, project, pid }) => {
        const archived = t.module === "Codex 归档";
        const label =
          archived && t.status === "paused" ? "已归档" : states[t.status];
        const title = t.title.replace(/^\[归档\]\s*/, "");
        const body = (
          <>
            <span className="ag-subline">
              <time>{updated(t)}</time>
              <span className={"ag-label " + t.status}>{label}</span>
            </span>
            <strong>{title}</strong>
            {project && <small>{project}</small>}
            <ChevronRight size={15} />
          </>
        );
        return pick ? (
          <button
            key={t.id}
            className="ag-entry"
            aria-current={selected === t.id}
            onClick={() => pick(t)}
          >
            {body}
          </button>
        ) : (
          <a
            key={pid + "-" + t.id}
            className="ag-entry"
            href={
              "/?overview=1&id=" +
              encodeURIComponent(pid!) +
              "&thread=" +
              encodeURIComponent(t.id)
            }
          >
            {body}
          </a>
        );
      })}
    </div>
  );
}
export function AllConversations({
  revision,
  query,
}: {
  revision: string;
  query: string;
}) {
  const [rows, setRows] = useState<Entry[]>();
  const [failed, fail] = useState(false);
  const [retry, reload] = useState(0);
  useEffect(() => {
    let cancelled = false;
    api("conversations")
      .then((data) => {
        if (!cancelled) {
          setRows(data);
          fail(false);
        }
      })
      .catch(() => {
        if (!cancelled) fail(true);
      });
    return () => {
      cancelled = true;
    };
  }, [revision, retry]);
  if (!rows && failed)
    return (
      <p>
        读取失败，<button onClick={() => reload((x) => x + 1)}>重试</button>
      </p>
    );
  if (!rows) return <p>正在读取本地对话…</p>;
  const needle = query.trim().toLowerCase();
  const filtered = rows.filter(({ task: t, project }) =>
    [t.title, t.id, project, updated(t), t.module].some((v) =>
      v?.toLowerCase().includes(needle),
    ),
  );
  return (
    <>
      <div className="ag-count">
        <MessageSquare size={14} />
        {needle ? "匹配 " + filtered.length + " / " : "共 "}
        {rows.length} 条对话
        <button onClick={() => reload((x) => x + 1)}>
          {failed ? "刷新失败，重试" : "刷新列表"}
        </button>
      </div>
      <ConversationList entries={filtered} search={needle} />
    </>
  );
}
