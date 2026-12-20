import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

const root = resolve(import.meta.dirname, "..");
const origin = "http://127.0.0.1:41234";

function sameDeps(previous, next) {
  return (
    previous.length === next.length &&
    previous.every((value, index) => Object.is(value, next[index]))
  );
}

test("DSH client forwards live palette and scheme to the embedded board", () => {
  const code = readFileSync(resolve(root, "deepseek/client.cjs"), "utf8");
  let definition;
  let cursor = 0;
  let pending = [];
  const hooks = [];
  const messages = [];
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children };
    },
    useState(initial) {
      const index = cursor++;
      if (!(index in hooks))
        hooks[index] = typeof initial === "function" ? initial() : initial;
      const value = hooks[index];
      return [
        value,
        (next) => {
          hooks[index] = typeof next === "function" ? next(value) : next;
        },
      ];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = { current: initial };
      return hooks[index];
    },
    useEffect(effect, deps) {
      const index = cursor++;
      const previous = hooks[index];
      if (!previous || !sameDeps(previous.deps, deps)) {
        hooks[index] = { deps, effect };
        pending.push(index);
      }
    },
  };
  let tokens = {};
  const context = {
    window: {
      __ModuleLoader__: {
        load(loaded) {
          definition = loaded;
        },
      },
    },
    document: { body: {} },
    getComputedStyle() {
      return { getPropertyValue: (name) => tokens[name] || "" };
    },
    location: { origin },
    AbortSignal,
    setInterval,
    clearInterval,
  };
  vm.runInNewContext(code, context, { filename: "deepseek/client.cjs" });
  assert.equal(definition.id, "dsh-agentgraph");
  const exports = definition.factory((name) => {
    assert.equal(name, "react");
    return React;
  });
  assert.deepEqual(Array.from(exports.inject), ["slots", "layout", "theme"]);
  const registrations = [];
  exports.apply({
    slots: {
      inject(_owner, build) {
        build();
      },
      register(options, component) {
        registrations.push({ options, component });
        return () => {};
      },
    },
    layout: { selectPanel() {} },
  });
  const board = registrations.find((item) => item.options.name === "main");
  assert.ok(board, "main panel registration is present");
  function render(active) {
    cursor = 0;
    pending = [];
    const element = board.component({
      useTheme: (selector) => selector({ active }),
    });
    if (!element.props.ref.current)
      element.props.ref.current = {
        contentWindow: {
          postMessage(message, target) {
            messages.push({ message, target });
          },
        },
      };
    for (const index of pending) hooks[index].effect();
    return element;
  }
  tokens = {
    "--dsw-alias-bg-base": "rgba(24, 28, 36, 0.4)",
    "--dsw-alias-bg-layer-1": "rgb(31, 36, 45)",
    "--dsw-alias-label-primary": "rgb(250, 250, 250)",
    "--dsw-alias-label-secondary": "rgb(190, 200, 214)",
    "--dsw-alias-border-l2": "rgba(255, 255, 255, 0.12)",
    "--dsw-alias-link": "rgb(122, 170, 255)",
    "--dsw-alias-state-success-primary": "rgb(75, 205, 155)",
    "--dsw-alias-state-warn-primary": "rgb(242, 171, 55)",
    "--dsw-alias-bg-overlay": "should-not-be-forwarded",
  };
  let element = render({ colorScheme: "dark", tokens: {} });
  assert.match(element.props.src, /&theme=dark$/);
  assert.equal(element.props.style.background, "transparent");
  assert.equal(messages.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(messages[0])), {
    target: origin,
    message: {
      type: "agentgraph:host-theme",
      scheme: "dark",
      tokens: {
        "--dsw-alias-bg-base": tokens["--dsw-alias-bg-base"],
        "--dsw-alias-bg-layer-1": tokens["--dsw-alias-bg-layer-1"],
        "--dsw-alias-label-primary": tokens["--dsw-alias-label-primary"],
        "--dsw-alias-label-secondary": tokens["--dsw-alias-label-secondary"],
        "--dsw-alias-border-l2": tokens["--dsw-alias-border-l2"],
        "--dsw-alias-link": tokens["--dsw-alias-link"],
        "--dsw-alias-state-success-primary":
          tokens["--dsw-alias-state-success-primary"],
        "--dsw-alias-state-warn-primary":
          tokens["--dsw-alias-state-warn-primary"],
      },
    },
  });
  tokens["--dsw-alias-bg-layer-1"] = "rgb(217, 230, 248)";
  element = render({ colorScheme: "dark", tokens: { color: "new" } });
  assert.equal(messages.length, 2, "token override layer change resends");
  assert.equal(
    messages[1].message.tokens["--dsw-alias-bg-layer-1"],
    "rgb(217, 230, 248)",
  );
  assert.equal(element.props.src, "/api/agentgraph/board?id=&theme=dark");
  tokens["--dsw-alias-label-primary"] = "rgb(28, 28, 30)";
  element = render({ colorScheme: "light", tokens: {} });
  assert.equal(messages.length, 3);
  assert.equal(messages[2].message.scheme, "light");
  assert.equal(
    messages[2].message.tokens["--dsw-alias-label-primary"],
    "rgb(28, 28, 30)",
  );
});

test("DSH board applies origin-checked host theme messages and filters tokens", () => {
  const code = readFileSync(resolve(root, "deepseek/host.js"), "utf8");
  const listeners = [];
  const events = [];
  const styles = new Map();
  const parent = {};
  const rootElement = {
    dataset: {},
    style: {
      setProperty(name, value) {
        styles.set(name, value);
      },
    },
  };
  const window = {
    parent,
    addEventListener(type, listener) {
      if (type === "message") listeners.push(listener);
    },
    dispatchEvent(event) {
      events.push(event.type);
    },
  };
  vm.runInNewContext(
    code,
    {
      window,
      document: { documentElement: rootElement },
      location: { origin, search: "?theme=light" },
      URLSearchParams,
      Event: class {
        constructor(type) {
          this.type = type;
        }
      },
    },
    { filename: "deepseek/host.js" },
  );
  assert.equal(window.agentGraphApp.platform, "DeepSeek Harness");
  assert.equal(rootElement.dataset.host, "light");
  assert.equal(rootElement.dataset.theme, "light");
  assert.equal(rootElement.dataset.agentgraphHost, "dsh");
  assert.equal(listeners.length, 1);
  const [receive] = listeners;
  const message = {
    type: "agentgraph:host-theme",
    scheme: "dark",
    tokens: {
      "--dsw-alias-bg-layer-1": "rgb(31, 36, 45)",
      "--dsw-alias-label-primary": "rgb(250, 250, 250)",
      "--dsw-alias-label-primary) { color: red": "bad",
      "--dsw-alias-link": "red; background: blue",
      "--not-a-dsh-token": "x",
    },
  };
  receive({ source: {}, origin, data: message });
  assert.equal(rootElement.dataset.host, "light");
  receive({
    source: parent,
    origin: "https://elsewhere.invalid",
    data: message,
  });
  assert.equal(rootElement.dataset.host, "light");
  receive({ source: parent, origin, data: message });
  assert.equal(rootElement.dataset.host, "dark");
  assert.equal(rootElement.dataset.agentgraphHost, "dsh");
  assert.equal(styles.get("--dsw-alias-bg-layer-1"), "rgb(31, 36, 45)");
  assert.equal(styles.get("--dsw-alias-label-primary"), "rgb(250, 250, 250)");
  assert.equal(styles.has("--dsw-alias-link"), false);
  assert.equal(
    [...styles.keys()].filter((key) => key === "--not-a-dsh-token").length,
    0,
  );
  assert.deepEqual(events, ["host-theme"]);
  receive({ source: parent, origin, data: { ...message, scheme: "sepia" } });
  assert.equal(rootElement.dataset.agentgraphHost, "dsh");
  assert.equal(events.length, 1);
});
