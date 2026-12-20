import React, { useEffect, useState, useRef } from "react";
import { X, Plus, Pencil, ChevronRight, LocateFixed } from "lucide-react";
import {
  date,
  fields,
  states,
  sources,
  Context,
  Task,
  lineage,
  api,
} from "./model";
import { Status } from "./graph";
import { ThreadActions, threadURL } from "./conversations";

export function Row({ t, c }: { t: Task; c: Context }) {
  return (
    <button
      className={"row " + (c.selected === t ? "current" : "")}
      onClick={() => c.pick(t)}
      title={t.title}
    >
      <Status value={t.status} small />
      <span>{t.title}</span>
      {t.children.length > 0 && (
        <small>
          {t.done}/{t.total}
        </small>
      )}
      <ChevronRight size={14} />
    </button>
  );
}
export function Details({ c, hide }: { c: Context; hide: () => void }) {
  const t = c.selected!;
  const links = [
    ["子任务", t.children],
    ["前置依赖", t.deps],
    ["等待完成", t.waitingFor?.filter((id) => !t.deps.includes(id)) || []],
    [
      "后续任务",
      c.data.tasks.filter((k) => k.deps.includes(t.id)).map((k) => k.id),
    ],
    ["发现于", t.discovered ? [t.discovered] : []],
  ] as const;
  const path = lineage(t, c.map).slice(0, -1);
  const section = (keys: string[]) =>
    keys.map((k) => {
      const v = t[k as keyof Task];
      return v ? (
        <div className="section" key={k}>
          <h4>{fields[k as keyof typeof fields]}</h4>
          <p>{v}</p>
        </div>
      ) : null;
    });
  return (
    <aside className="details">
      <div className="dethead">
        <b>任务详情</b>
        <button
          onClick={() => c.locate(t)}
          title={threadURL(t) ? "定位对话" : "在进度图定位"}
        >
          <LocateFixed />
        </button>
        <button onClick={() => c.edit(t)} title="编辑任务">
          <Pencil />
        </button>
        <button onClick={hide} title="关闭详情">
          <X />
        </button>
      </div>
      <div className="scroll" key={t.id}>
        <div className="crumb">
          {path.map((a) => (
            <React.Fragment key={a.id}>
              <button onClick={() => c.pick(a)}>{a.title}</button>
              <ChevronRight size={12} />
            </React.Fragment>
          ))}
          <code>{t.id}</code>
        </div>
        <h2>{threadURL(t) ? t.title.replace(/^\[归档\]\s*/, "") : t.title}</h2>
        <ThreadActions key={t.id} task={t} />
        <div className="tags">
          <Status value={t.status} />
          <b className={"pill " + t.priority}>{t.priority}</b>
          <span>{sources[t.source]}</span>
        </div>
        <dl>
          <dt>负责 Agent</dt>
          <dd>{c.agent(t) || "未分配"}</dd>
          {t.module && (
            <>
              <dt>功能模块</dt>
              <dd>{t.module}</dd>
            </>
          )}
          {t.milestone && (
            <>
              <dt>里程碑</dt>
              <dd>{t.milestone}</dd>
            </>
          )}
          {t.weight != null && (
            <>
              <dt>工作权重</dt>
              <dd>{t.weight}</dd>
            </>
          )}
          <dt>{threadURL(t) && t.version === 1 ? "导入时间" : "最近更新"}</dt>
          <dd>{date(t.updated)}</dd>
        </dl>
        {section([
          "description",
          "acceptance",
          "blocker",
          "checkpoint",
          "next",
          "issues",
          "notes",
        ])}
        {links.map(([label, ids], i) =>
          ids.length || i === 0 ? (
            <div key={i} className="section">
              <h4>
                {label} <small>{ids.length}</small>
                {i === 0 && (
                  <button
                    onClick={() => c.edit(undefined, t.id)}
                    title="新增子任务"
                  >
                    <Plus size={16} />
                    添加
                  </button>
                )}
              </h4>
              {ids.map(
                (id) =>
                  c.map.get(id) && <Row key={id} c={c} t={c.map.get(id)!} />,
              )}
            </div>
          ) : null,
        )}
        {section([
          "constraints",
          "input",
          "output",
          "edgeCases",
          "solution",
          "decision",
          "failed",
          "files",
          "result",
          "tests",
          "evidence",
          "commit",
          "handoff",
        ])}
        <dl>
          <dt>创建时间</dt>
          <dd>{date(t.created)}</dd>
          <dt>开始时间</dt>
          <dd>{date(t.started)}</dd>
          <dt>完成时间</dt>
          <dd>{date(t.finished)}</dd>
          <dt>版本</dt>
          <dd>{t.version}</dd>
        </dl>
      </div>
    </aside>
  );
}

export function Editor({
  c,
  task: t,
  parent,
  close,
}: {
  c: Context;
  task?: Task;
  parent?: string;
  close: (id?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    [deps, setDeps] = useState(t?.deps || []);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const possible = c.data.tasks.filter((x) => x.id !== t?.id);
  const options = possible.map((x) => (
    <option key={x.id} value={x.id}>
      {x.title} · {x.id}
    </option>
  ));
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const change: Record<string, unknown> = { id: t?.id, version: t?.version };
    for (const [k, v] of new FormData(e.currentTarget)) {
      const value = k === "weight" ? (v ? Number(v) : null) : v;
      if (value !== (t?.[k as keyof Task] ?? "")) change[k] = value;
    }
    if (deps !== t?.deps) change.deps = deps;
    setSaving(true);
    try {
      const { ids } = await api("update", {
        id: c.data.project.id,
        changes: [change],
      });
      close(ids[0]);
    } catch (ex) {
      setError(String(ex));
      setSaving(false);
    }
  }
  return (
    <dialog ref={dialog} onCancel={() => close()}>
      <form onSubmit={submit}>
        <div className="dethead">
          <b>{t ? "编辑任务" : "新增任务"}</b>
          <button type="button" onClick={() => close()} title="关闭">
            <X />
          </button>
        </div>
        <div className="editfields">
          <label className="wide">
            任务标题
            <input name="title" required defaultValue={t?.title} autoFocus />
          </label>
          <label>
            状态
            <select name="state" defaultValue={t?.state || "todo"}>
              {Object.entries(states)
                .filter(([s]) => s !== "ready" && s !== "waiting")
                .map(([s, n]) => (
                  <option key={s} value={s}>
                    {s === "todo" ? "待执行（自动判定依赖）" : n}
                  </option>
                ))}
            </select>
          </label>
          <label>
            优先级
            <select name="priority" defaultValue={t?.priority || "P2"}>
              {["P0", "P1", "P2", "P3"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            父任务
            <select name="parent" defaultValue={t?.parent || parent || ""}>
              <option value="">项目主线</option>
              {options}
            </select>
          </label>
          <label>
            负责 Agent
            <input
              name="agent"
              defaultValue={t?.agent}
              list="agents"
              placeholder="输入或选择 Agent ID"
            />
            <datalist id="agents">
              {c.data.agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </datalist>
          </label>
          <div className="wide">
            <label>
              前置依赖
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value && !deps.includes(e.target.value))
                    setDeps([...deps, e.target.value]);
                }}
              >
                <option value="">添加依赖…</option>
                {options}
              </select>
            </label>
            {deps.map((id) => (
              <button
                className="chip"
                key={id}
                type="button"
                onClick={() => setDeps(deps.filter((d) => d !== id))}
              >
                {c.map.get(id)?.title}
                <X size={14} />
              </button>
            ))}
          </div>
          {Object.entries(fields).map(([key, label]) => (
            <label key={key} className="wide">
              {label}
              <textarea
                name={key}
                defaultValue={t?.[key as keyof typeof fields]}
              />
            </label>
          ))}
          <label>
            需求来源
            <select name="source" defaultValue={t?.source || "user"}>
              {Object.entries(sources).map(([s, label]) => (
                <option key={s} value={s}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            工作权重
            <input
              name="weight"
              type="number"
              min="0.00001"
              step="any"
              defaultValue={t?.weight ?? ""}
            />
          </label>
          <label>
            功能模块
            <input name="module" defaultValue={t?.module} />
          </label>
          <label>
            里程碑
            <input name="milestone" defaultValue={t?.milestone} />
          </label>
          <label className="wide">
            变更原因
            <input name="reason" />
          </label>
        </div>
        <footer>
          <small role="alert">
            {error || "状态变更不会暂停或终止正在运行的 Agent"}
          </small>
          <button type="button" onClick={() => close()}>
            取消
          </button>
          <button className="primary" disabled={saving}>
            保存任务
          </button>
        </footer>
      </form>
    </dialog>
  );
}
