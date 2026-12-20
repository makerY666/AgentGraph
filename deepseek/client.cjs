window.__ModuleLoader__.load({
  id: "dsh-agentgraph",
  factory(require) {
    const exports = {};
    const React = require("react");
    const { createElement: h, useState, useEffect, useRef } = React;
    const panel = "agentgraph";
    exports.inject = ["slots", "layout", "theme"];
    const themeTokens = [
      "--dsw-alias-bg-base",
      "--dsw-alias-bg-layer-1",
      "--dsw-alias-bg-layer-2",
      "--dsw-alias-bg-layer-3",
      "--dsw-alias-label-primary",
      "--dsw-alias-label-primary-inverted",
      "--dsw-alias-label-secondary",
      "--dsw-alias-label-tertiary",
      "--dsw-alias-border-l2",
      "--dsw-alias-border-l3",
      "--dsw-alias-interactive-bg-hover",
      "--dsw-alias-link",
      "--dsw-alias-state-success-primary",
      "--dsw-alias-state-warn-primary",
    ];
    function syncHostTheme(frame, active) {
      if (!frame?.contentWindow) return;
      const style = getComputedStyle(document.body);
      const tokens = {};
      for (const name of themeTokens) {
        const value = style.getPropertyValue(name).trim();
        if (value) tokens[name] = value;
      }
      frame.contentWindow.postMessage(
        {
          type: "agentgraph:host-theme",
          scheme: active.colorScheme,
          tokens,
        },
        location.origin,
      );
    }
    exports.apply = function (ctx) {
      let selected = "";
      const icon = ({ size = 16 }) =>
        h(
          "svg",
          {
            width: size,
            height: size,
            viewBox: "0 0 24 24",
            fill: "none",
            stroke: "currentColor",
            strokeWidth: 1.7,
            strokeLinecap: "round",
            "aria-hidden": true,
          },
          h("path", { d: "M6 8v8m0-3q12 0 12-5" }),
          ...[
            [6, 5],
            [6, 19],
            [18, 5],
          ].map(([cx, cy]) =>
            h("circle", { key: cx + "-" + cy, cx, cy, r: 2.7 }),
          ),
        );
      function Board({ useTheme }) {
        const [id] = useState(() => selected);
        const frame = useRef(null);
        const active = useTheme((snapshot) => snapshot.active);
        const [src] = useState(
          () =>
            "/api/agentgraph/board?id=" +
            encodeURIComponent(id) +
            "&theme=" +
            encodeURIComponent(active.colorScheme),
        );
        const sync = () => syncHostTheme(frame.current, active);
        useEffect(() => {
          sync();
        }, [active]);
        useEffect(() => {
          selected = "";
        }, []);
        return h("iframe", {
          ref: frame,
          onLoad: sync,
          title: "AgentGraph 项目进度",
          src,
          style: {
            width: "100%",
            height: "100%",
            minHeight: 320,
            flex: 1,
            border: 0,
            display: "block",
            background: "transparent",
            colorScheme: "normal",
          },
        });
      }
      function Dock({ useProjection }) {
        const cwd = useProjection("workingDirectory");
        const [state, set] = useState(null);
        useEffect(() => {
          let live = true,
            busy = false;
          async function refresh() {
            if (busy || document.hidden || !cwd) return;
            busy = true;
            try {
              const res = await fetch("/api/agentgraph", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-AgentGraph-Client": "dsh",
                },
                signal: AbortSignal.timeout(8000),
                body: JSON.stringify({ route: "dock", body: { path: cwd } }),
              });
              if (!res.ok) throw Error();
              const data = await res.json();
              if (live) set({ cwd, data });
            } catch {
              if (live) set({ cwd, offline: true });
            } finally {
              busy = false;
            }
          }
          refresh();
          const t = setInterval(refresh, 3000);
          document.addEventListener("visibilitychange", refresh);
          return () => {
            live = false;
            clearInterval(t);
            document.removeEventListener("visibilitychange", refresh);
          };
        }, [cwd]);
        const p = state?.cwd === cwd ? state?.data : null;
        const progress = p?.total ? (100 * p.done) / p.total : 0;
        const title = p
          ? [p.name, p.focus, p.blocked ? p.blocked + " 项阻塞" : ""]
              .filter(Boolean)
              .join(" · ")
          : "打开 AgentGraph 项目进度";
        return h(
          "button",
          {
            type: "button",
            title,
            "aria-label": title,
            onClick: () => {
              selected = p?.id || "";
              ctx.layout.selectPanel(panel);
            },
            style: {
              display: "flex",
              alignItems: "center",
              gap: 7,
              maxWidth: "100%",
              background: "transparent",
              color: "inherit",
              border: 0,
              cursor: "pointer",
              font: "inherit",
              fontSize: 12,
              opacity: 0.88,
            },
          },
          h(icon, { size: 14 }),
          h(
            "span",
            null,
            p
              ? p.done + " / " + p.total
              : state?.offline
                ? "AgentGraph · 离线"
                : "AgentGraph",
          ),
          p &&
            h(
              "span",
              {
                style: {
                  width: 52,
                  height: 4,
                  borderRadius: 4,
                  background:
                    "var(--dsw-alias-border-l2, rgba(130,139,154,.2))",
                },
              },
              h("span", {
                style: {
                  display: "block",
                  width: progress + "%",
                  borderRadius: 4,
                  height: "100%",
                  background: "var(--dsw-alias-state-success-primary, #159675)",
                },
              }),
            ),
          p?.focus
            ? h(
                "span",
                {
                  style: {
                    maxWidth: "26vw",
                    textOverflow: "ellipsis",
                    overflow: "hidden",
                    whiteSpace: "nowrap",
                  },
                },
                p.focus,
              )
            : null,
          p?.blocked
            ? h(
                "span",
                {
                  style: {
                    color: "var(--dsw-alias-state-warn-primary, #c27629)",
                  },
                },
                p.blocked + " 阻塞",
              )
            : null,
        );
      }
      function seat(name, options, component) {
        ctx.slots.inject(name, () =>
          ctx.slots.register({ name, ...options }, component),
        );
      }
      seat("main", { key: panel }, Board);
      seat(
        "sidebar.panellist",
        { id: panel, order: 10, label: () => "AgentGraph" },
        icon,
      );
      seat("conversation.composer.dock", { id: panel, order: 0 }, Dock);
    };
    return exports;
  },
});
