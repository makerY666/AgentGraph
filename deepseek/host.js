window.agentGraphApp = {
  platform: "DeepSeek Harness",
  id: new URLSearchParams(location.search).get("id") || "",
  monitor: false,
  error: "",
  async api(route, body) {
    const result = await fetch("/api/agentgraph", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-AgentGraph-Client": "dsh",
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ route, body }),
    });
    const data = await result.json();
    if (!result.ok) throw Error(data.error || "无法读取任务");
    return data;
  },
};

// DSH owns the palette and wallpaper. The client wrapper forwards its live
// semantic tokens here; keep the local fallback untouched for other hosts.
const agentGraphTheme = (event) => {
  if (event.source !== window.parent || event.origin !== location.origin)
    return;
  const message = event.data;
  if (message?.type !== "agentgraph:host-theme") return;
  const scheme = message.scheme;
  if (scheme !== "light" && scheme !== "dark") return;
  const tokens = message.tokens;
  if (!tokens || typeof tokens !== "object" || Array.isArray(tokens)) return;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(tokens)) {
    if (
      !/^--dsw-(?:alias|specific)-[a-z0-9-]+$/.test(name) ||
      typeof value !== "string" ||
      value.length > 512 ||
      /[;{}]/.test(value)
    )
      continue;
    root.style.setProperty(name, value);
  }
  root.dataset.host = scheme;
  root.dataset.agentgraphHost = "dsh";
  window.dispatchEvent(new Event("host-theme"));
};
window.addEventListener("message", agentGraphTheme);

// Avoid a standalone light flash while the iframe waits for the first live
// token message. The server ignores this hint for standalone board access.
const initialScheme = new URLSearchParams(location.search).get("theme");
if (initialScheme === "light" || initialScheme === "dark") {
  document.documentElement.dataset.host = initialScheme;
  document.documentElement.dataset.theme = initialScheme;
  document.documentElement.dataset.agentgraphHost = "dsh";
}
