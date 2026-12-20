import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const root = mkdtempSync(join(tmpdir(), "ag-directory-"));
process.env.AGENTGRAPH_HOME = join(root, "store");
process.env.CODEX_HOME = join(root, "codex");
const { open, init, update } = await import("../graph.mjs");
const { serve } = await import("../server.mjs");
const db = open(),
  server = serve(db);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const host = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({
  channel: process.env.CHANNEL || "chrome",
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(8000);
  const url = host + "/?overview=1";
  await page.goto(url);
  await page.getByText(/还没有登记项目/).waitFor();
  const folder = join(root, "a");
  mkdirSync(folder);
  const main = init(db, folder, "示例工程");
  update(db, main.id, [{ id: "task", title: "打包发布", state: "active" }]);
  init(db, root, "一个长项目名称".repeat(6));
  await page.getByText(/打包发布/).waitFor();
  const ring = page.locator(".overview-row.active");
  const rotation = () =>
    ring.evaluate((el) => getComputedStyle(el, "::before").transform);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const start = await rotation();
  await page.waitForFunction((initial) => {
    const style = getComputedStyle(
      document.querySelector(".overview-row.active"),
      "::before",
    );
    return (
      style.transform !== initial &&
      style.borderRightColor !== style.borderLeftColor
    );
  }, start);
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await rotation(), "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const width of [320, 430, 900]) {
    await page.setViewportSize({ width, height: 710 });
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      assert.ok(
        await page.evaluate(
          () =>
            document.body.scrollWidth <= innerWidth &&
            document.querySelector(".overview").scrollWidth <= innerWidth,
        ),
      );
    }
    await page.getByLabel("搜索项目").fill("打包");
    assert.equal(await page.locator(".overview-row").count(), 1);
    await page.locator(".overview-row").click();
    await page.locator("nav").waitFor();
    // The graph node can mount before its animation style is applied.
    // Keep requiring the exact animation, but allow the UI to settle.
    await page.waitForFunction(
      () => {
        const icon = document.querySelector(".node .status.active svg");
        return (
          icon && getComputedStyle(icon).animationName === "agentgraph-spin"
        );
      },
      undefined,
      { timeout: 8000 },
    );
    assert.equal(await page.getByLabel("切换项目").inputValue(), main.id);
    assert.equal(page.url(), url + "&id=" + main.id);
    assert.ok(
      await page.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth &&
          document.querySelector("header").scrollWidth <= innerWidth,
      ),
    );
    await page.getByRole("link", { name: "返回总览" }).click();
    await page.locator(".overview-row").first().waitFor();
    assert.equal(page.url(), url);
  }
  writeFileSync(join(folder, "PROGRESS.md"), "Private fixture text");
  await page.getByText("仓库有新进展，任务待核对").waitFor();
  assert.ok(
    !(await page.locator("body").innerText()).includes("Private fixture text"),
  );
  await page.getByText("任务 0 / 1").waitFor();
  const detail = await browser.newPage();
  detail.setDefaultTimeout(12000);
  await detail.goto(host + "/?id=" + main.id);
  await detail.locator(".sync-note").waitFor();
  await detail.locator(".review-open").click();
  await detail.getByRole("button", { name: "标为无关" }).click();
  await detail.locator(".sync-note").waitFor({ state: "hidden" });
  await detail.keyboard.press("Escape");
  await detail.locator(".review-open").click();
  await detail.getByRole("button", { name: "撤销标记" }).click();
  await detail.locator(".sync-note").waitFor();
  await detail.keyboard.press("Escape");
  update(db, main.id, [
    { id: "task", version: 1, checkpoint: "阶段成果已核对" },
  ]);
  await page.getByText("阶段成果已核对").waitFor();
  await page.getByText("仓库有新进展，任务待核对").waitFor({ state: "hidden" });
  await detail.locator(".sync-note").waitFor({ state: "hidden" });

  update(db, main.id, [
    { id: "task", version: 2, state: "done", evidence: "test" },
  ]);
  await page.getByText("任务 1 / 1").waitFor();
  await page.getByText("待验收").waitFor();
  await detail.locator(".ag-verdict").click();
  const form = detail.getByRole("dialog", { name: "核对交付" });
  const pass = form.getByRole("button", { name: "确认通过" });
  assert(await pass.isDisabled());
  await form.locator("textarea").fill("复测仍有一处失败");
  await form.getByRole("button", { name: "未通过", exact: true }).click();
  await page.getByText(/验收未通过/).waitFor();
  await detail.locator(".ag-verdict").click();
  await form.locator("textarea").fill("人工验收通过");
  await pass.click();
  await page.getByText(/已验收/).waitFor();
  update(db, main.id, [{ id: "task", version: 3, checkpoint: "新变更" }]);
  await page.getByText(/待复验/).waitFor();
  await detail.close();
  assert.equal(await ring.count(), 0);
  assert.equal(
    await page
      .locator(".overview-row.done")
      .evaluate((el) => getComputedStyle(el, "::before").animationName),
    "none",
  );
  await page.context().setOffline(true);
  await page.getByText("离线重连中").waitFor();
  await page.context().setOffline(false);
  await page.getByText("本地已连接").waitFor();
  assert.equal(await page.getByText("历史对话", { exact: true }).count(), 0);
  const archive = init(db, join(root, "store"), "对话示例");
  const cards = Array.from({ length: 24 }, (_, i) => {
    const uuid = "00000000-0000-4000-8000-" + String(i).padStart(12, "0");
    return {
      id: "cx-" + uuid,
      source: "import",
      handoff: "codex://threads/" + uuid,
      state: "paused",
      title: "示例长标题".repeat(5) + " #" + i,
      description: "最近更新 2026-01-01 11:" + String(i).padStart(2, "0"),
    };
  });
  update(db, archive.id, cards);
  await page.setViewportSize({ width: 318, height: 419 });
  await page.getByText("历史对话", { exact: true }).click();
  await page.getByText("共 24 条对话").waitFor();
  const list = await page.locator(".ag-conversations").boundingBox();
  assert.ok(list && list.height >= 140 && list.y + list.height <= 420);
  assert.equal(await page.locator(".ag-entry").count(), 24);
  assert.ok(
    (await page.locator(".ag-entry").first().innerText()).includes("#23"),
  );
  await page.getByLabel("搜索全部对话").fill("#17");
  await page.locator(".ag-entry").click();
  const original = page.getByRole("link", { name: "打开原对话" });
  await original.waitFor();
  assert.equal(await original.getAttribute("href"), cards[17].handoff);
  await page.getByRole("button", { name: "关闭详情" }).click();
  const last = page.locator(".ag-entry").last();
  await last.scrollIntoViewIfNeeded();
  assert.ok(
    await last.evaluate(
      (el) =>
        el.getBoundingClientRect().bottom <=
        document.querySelector("nav").getBoundingClientRect().top + 1,
    ),
  );
  assert.ok(
    await page.evaluate(
      () =>
        document.body.scrollWidth <= innerWidth &&
        document.querySelector("nav").getBoundingClientRect().bottom <=
          innerHeight + 1,
    ),
  );
  await last.click();
  assert.equal(await original.getAttribute("href"), cards[0].handoff);
  await page.getByRole("link", { name: "返回总览" }).click();
  await page.getByText("共 24 条对话").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS overview: fresh DB, registration, filter, correct graph, return, live progress, offline, reconnect",
  );
} finally {
  await browser.close();
  server.close();
  db.close();
}
