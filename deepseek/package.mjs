import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
} from "node:fs";
import { createHash } from "node:crypto";
const src = import.meta.dirname,
  root = dirname(src),
  out = join(root, "output");
mkdirSync(out, { recursive: true });
const staging = mkdtempSync(join(out, "dsh-pkg-")),
  dir = join(staging, "package");
function copy(base, items) {
  for (const f of items) {
    const dest = join(dir, f);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(base, f), dest);
  }
}
copy(src, [
  "index.js",
  "client.cjs",
  "host.js",
  "cordis.patch.yml",
  "package.json",
]);
copy(join(root, "plugins/agentgraph"), [
  "LICENSE",
  "assets/icon.svg",
  "graph.mjs",
  "monitor.mjs",
  "context.mjs",
  "activity.mjs",
  "server.mjs",
  "dist/app.css",
  "dist/app.js",
  "example.json",
  ...["lucide-react", "react", "react-dom", "scheduler"].map(
    (x) => "licenses/" + x + ".txt",
  ),
]);
const name = "AgentGraph-DeepSeek.tgz",
  file = join(out, name);
execFileSync("tar", ["-czf", file, "package"], {
  cwd: staging,
  windowsHide: true,
});
const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
writeFileSync(file + ".sha256", hash + "  " + name + "\n");
console.log(file, hash);
