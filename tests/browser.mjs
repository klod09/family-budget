// Дополнительный браузерный тест: npm install --no-save playwright @sparticuz/chromium
// Запустите приложение на localhost:8080; node tests/browser.mjs
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
import * as D from "../public/domain.js";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { mkdir } from "node:fs/promises";
const { chromium } = await import(
  process.env.PLAYWRIGHT_PATH
    ? pathToFileURL(process.env.PLAYWRIGHT_PATH).href
    : "playwright"
);
const { default: binary } = await import(
  process.env.CHROMIUM_PATH
    ? pathToFileURL(process.env.CHROMIUM_PATH).href
    : "@sparticuz/chromium"
);
const browser = await chromium.launch({
    executablePath: await binary.executablePath(),
    args: binary.args.filter(
      (a) =>
        ![
          "--single-process",
          "--disable-web-security",
          "--allow-running-insecure-content",
        ].includes(a),
    ),
    headless: true,
  }),
  ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  }),
  page = await ctx.newPage(),
  errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const server = createServer(async (req, res) => {
  try {
    const path = resolve(
      "public",
      "." +
        (req.url.split("?")[0] === "/" ? "/index.html" : req.url.split("?")[0]),
    );
    const data = await readFile(path);
    res.setHeader(
      "Content-Type",
      {
        ".js": "text/javascript",
        ".html": "text/html",
        ".css": "text/css",
        ".json": "application/json",
        ".webmanifest": "application/manifest+json",
        ".svg": "image/svg+xml",
        ".png": "image/png",
      }[extname(path)] || "application/octet-stream",
    );
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise((r) => server.listen(8080, "127.0.0.1", r));
const url = process.env.TEST_URL || "http://127.0.0.1:8080";
await mkdir("qa", { recursive: true });
await page.goto(url);
await page.getByText("Открыть локальный бюджет", { exact: true }).click();
await page.getByRole("heading", { name: "Главная", exact: true }).waitFor();
await page.locator(".nav [data-action=new-tx]").click();
await page.getByLabel("Название", { exact: true }).fill("Kaspi");
await page.getByLabel("Начальный остаток, ₸").fill("2000000");
await page.getByRole("button", { name: "Сохранить", exact: true }).click();
await page.waitForFunction(
  () => document.querySelector("#modal").innerHTML === "",
);
await page.locator(".nav [data-action=new-tx]").click();
await page.getByLabel("Сумма, ₸", { exact: true }).fill("15000");
await page.getByLabel("Дата", { exact: true }).fill("2026-10-09");
await page.getByRole("button", { name: "Сохранить", exact: true }).click();
await page.waitForFunction(
  () => document.querySelector("#modal").innerHTML === "",
);
assert.match(await page.locator(".hero .big").textContent(), /1\s985\s000/);
await page.locator(".nav [data-page=settings]").click();
await page.locator("[data-page=loans]").click();
await page.locator("[data-action=new-loan]").first().click();
await page.getByLabel("Название", { exact: true }).fill("Автокредит");
await page.getByLabel("Начальная сумма, ₸").fill("1200000");
await page.getByLabel("Ежемесячный платёж, ₸").fill("100000");
await page.getByLabel("Дата первого платежа").fill("2026-10-20");
await page.getByLabel("Количество платежей").fill("12");
await page.getByRole("button", { name: "Сохранить", exact: true }).click();
await page.waitForFunction(
  () => document.querySelector("#modal").innerHTML === "",
);
for (let i = 0; i < 3; i++) {
  await page.locator("[data-action=loan-detail]").first().click();
  await page.locator("[data-action=loan-pay]").nth(i).click();
  await page.getByRole("button", { name: "Оплатить", exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector("#modal").innerHTML === "",
  );
}
await page.locator("[data-action=loan-detail]").first().click();
assert.match(await page.locator("#modal .big").textContent(), /900\s000/);
await page.locator("[data-action=loan-pay]").nth(1).click();
await page.getByRole("button", { name: "Подтвердить", exact: true }).click();
await page.waitForTimeout(100);
assert.match(await page.locator("#modal .big").textContent(), /1\s000\s000/);
await page.locator("[data-action=loan-early]").click();
await page.getByRole("button", { name: "Подтвердить погашение" }).click();
await page.waitForFunction(
  () => document.querySelector("#modal").innerHTML === "",
);
await page.locator("[data-action=toggle-archive]").click();
await page.getByText("Погашен", { exact: true }).waitFor();
await page.screenshot({ path: "qa/mobile-loans.png", fullPage: true });
await page.locator(".nav [data-page=home]").click();
await page.screenshot({ path: "qa/mobile-home.png", fullPage: true });
assert.equal(
  await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  true,
);
await page.evaluate(async () => {
  await navigator.serviceWorker.ready;
});
await page.waitForTimeout(300);
await ctx.setOffline(true);
await page.reload();
await page.getByRole("heading", { name: "Главная", exact: true }).waitFor();
await page.locator(".nav [data-action=new-tx]").click();
await page.getByLabel("Сумма, ₸", { exact: true }).fill("500");
await page.getByLabel("Дата", { exact: true }).fill("2026-10-09");
await page.getByRole("button", { name: "Сохранить", exact: true }).click();
await page.waitForFunction(
  () => document.querySelector("#modal").innerHTML === "",
);
await page.reload();
await page.getByRole("heading", { name: "Главная", exact: true }).waitFor();
assert.match(await page.locator(".hero .big").textContent(), /784\s500/);
await ctx.setOffline(false);
await page.locator(".nav [data-page=journal]").click();
await page
  .locator("[data-action=tx-detail]")
  .filter({ hasText: "Продукты" })
  .first()
  .click();
await page.getByRole("button", { name: "Изменить", exact: true }).click();
await page.getByLabel("Сумма, ₸", { exact: true }).fill("1000");
await page.getByRole("button", { name: "Сохранить", exact: true }).click();
await page.waitForFunction(
  () => document.querySelector("#modal").innerHTML === "",
);
await page
  .locator("[data-action=tx-detail]")
  .filter({ hasText: "Продукты" })
  .first()
  .click();
await page.getByRole("button", { name: "Удалить", exact: true }).click();
await page.getByRole("button", { name: "Подтвердить", exact: true }).click();
for (const name of ["home", "journal", "analysis", "settings"]) {
  await page.locator(`.nav [data-page=${name}]`).click();
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await page.screenshot({ path: `qa/mobile-${name}.png`, fullPage: true });
}
await page.locator("#theme").selectOption("dark");
await page.screenshot({ path: "qa/mobile-dark.png", fullPage: true });
await page.locator("#theme").selectOption("light");
await page.setViewportSize({ width: 1280, height: 900 });
await page.locator(".nav [data-page=home]").click();
await page.screenshot({ path: "qa/desktop-home.png", fullPage: true });
assert.equal(
  await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  true,
);
assert.deepEqual(errors, []);

// Полное восстановление через пользовательский интерфейс.
await page.locator(".nav [data-page=settings]").click();
const downloadPromise = page.waitForEvent("download");
await page.locator("[data-action=export-json]").click();
const backupDownload = await downloadPromise;
await backupDownload.saveAs("qa/browser-backup.json");
await page.locator("[data-action=delete-account]").click();
await page.getByRole("button", { name: "Подтвердить", exact: true }).click();
await page.waitForFunction(
  () => document.querySelector("#modal").innerHTML === "",
);
const chooserPromise = page.waitForEvent("filechooser");
await page.locator("[data-action=import-json]").click();
const chooser = await chooserPromise;
await chooser.setFiles("qa/browser-backup.json");
await page.getByRole("button", { name: "Подтвердить", exact: true }).click();
await page.waitForFunction(
  () => document.querySelector("#modal").innerHTML === "",
);
await page.locator(".nav [data-page=home]").click();
assert.match(await page.locator(".hero .big").textContent(), /785\s000/);
// Два независимых браузерных хранилища; транспорт сервера имитируется.
let remote = D.empty();
remote.accounts = [{ id: "bank", name: "Карта", type: "card", initial: 10000 }];
const seen = new Set();
const peerCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
  }),
  peer = await peerCtx.newPage();
await peer.goto(url);
for (const p of [page, peer]) {
  await p.exposeFunction("testRPC", async (name, args) => {
    if (name === "apply_changes" && !seen.has(args.p_operation)) {
      remote = D.applyOps(remote, args.p_ops);
      seen.add(args.p_operation);
    }
    return { data: D.clone(remote), revision: seen.size };
  });
  await p.evaluate(async () => {
    const { SyncStore } = await import("./storage.js");
    window.testDomain = await import("./domain.js");
    window.testStore = new SyncStore(
      { rpc: window.testRPC },
      "test-sync",
      () => {},
    );
    await testStore.load(testDomain.empty());
    await testStore.sync();
    window.addEventListener("online", () => testStore.sync());
    window.testTimer = setInterval(() => testStore.sync(), 300);
  });
}
await ctx.setOffline(true);
await page.evaluate(async () => {
  const next = testDomain.clone(testStore.state);
  testDomain.transaction(next, {
    id: "offline-expense",
    type: "expense",
    amount: 1234,
    accountId: "bank",
    categoryId: "food",
    date: "2026-10-09",
  });
  await testStore.enqueue(testDomain.diff(testStore.state, next));
});
assert.equal(remote.transactions.length, 0);
assert.equal(await page.evaluate(() => testStore.record.queue.length), 1);
await ctx.setOffline(false);
await peer.waitForFunction(() => testStore.state.transactions.length === 1);
assert.equal(remote.transactions.length, 1);
assert.equal(await page.evaluate(() => testStore.record.queue.length), 0);
await page.evaluate(() => testStore.sync());
assert.equal(remote.transactions.length, 1);
await peer.reload();
await peer.evaluate(async () => {
  const { read } = await import("./storage.js");
  const record = await read("test-sync");
  window.cachedSyncCount = record.base.transactions.length;
});
assert.equal(await peer.evaluate(() => cachedSyncCount), 1);
await browser.close();
server.close();
console.log(
  "PASS: mobile/desktop UI; account, expense, loan payments/cancellation/early closure; offline reload and persistent operation; operation edit/delete; navigation; dark theme; two-browser offline queue/automatic sync/retry deduplication with simulated transport; no overflow or uncaught browser errors.",
);
