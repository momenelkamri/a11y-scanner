import assert from "node:assert/strict";
import { access, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseConfig } from "./config.js";
import { SHOP_FLOW, SHOP_FLOW_FINDINGS, SHOP_STATES, startShop } from "./fixtures/shop.js";
import { parseSiteScan, siteScanSchema, type Viewport } from "./scan-model.js";
import { VIEWPORTS } from "./scan-session.js";
import { main, namedPages, scanSite, statesFor } from "./scan.js";
import { allowLocalTarget } from "./url-security.js";

test("scans a local site from the command line and writes a valid scan file", async (t) => {
  const shop = await startShop({ cookieBanner: false });
  const directory = await mkdtemp(join(tmpdir(), "a11y-scan-"));
  t.after(async () => {
    await shop.close();
    await rm(directory, { recursive: true, force: true });
  });
  t.mock.method(console, "log", () => undefined);

  await assert.rejects(main([shop.origin, "--out", directory]), /Blocked non-public IP address/);
  assert.deepEqual(await readdir(directory), []);

  await main([`${shop.origin}/producten`, "--allow-local", "--max-pages", "2", "--out", directory]);
  const [folder] = await readdir(directory);
  assert.match(folder, /^scan-\d{4}-\d\d-\d\dT/);
  const file = join(directory, folder, "scan.json");
  const scan = parseSiteScan(await readFile(file, "utf8"), file);
  for (const name of ["rapport.html", "rapport.pdf", "handmatig.json"]) {
    await access(join(directory, folder, name));
  }
  assert.equal(scan.pages.length, 2);
  assert.ok(scan.issues.length > 0);
  for (const { screenshot } of scan.issues) {
    assert.ok(screenshot !== null);
    await access(join(directory, folder, screenshot));
  }
  assert.equal(scan.pages[0].url, `${shop.origin}/producten`);
  assert.deepEqual(scan.pages[0].runs.map(({ viewport, status }) => [viewport.id, status]), [
    ["desktop", "ok"],
    ["mobile", "ok"],
  ]);
});

test("scans only the named pages with --only, however many there are", async (t) => {
  const shop = await startShop({ cookieBanner: false });
  const directory = await mkdtemp(join(tmpdir(), "a11y-only-"));
  t.after(async () => {
    await shop.close();
    await rm(directory, { recursive: true, force: true });
  });
  t.mock.method(console, "log", () => undefined);
  const configPath = join(directory, "config.json");
  // Neither the limit nor the critical page may change what was asked for.
  await writeFile(configPath, JSON.stringify({ maxPages: 1, pauseMs: 0, criticalUrls: ["/checkout"] }));

  const out = join(directory, "uit");
  await main([`${shop.origin}/contact`, "/winkelwagen", "/contact/", "--only", "--allow-local", "--config", configPath, "--out", out]);
  const [folder] = await readdir(out);
  const file = join(out, folder, "scan.json");
  const scan = parseSiteScan(await readFile(file, "utf8"), file);
  assert.deepEqual(scan.pages.map(({ url }) => url), [`${shop.origin}/contact`, `${shop.origin}/winkelwagen`]);
  assert.deepEqual(scan.crawl, {
    onlyNamed: true, maxPages: 2, sitemap: { status: "not-read", files: [], pages: 0 }, skippedPages: 0, warnings: [],
  });
  assert.deepEqual([...new Set(shop.requests)].filter((path) => path !== "/favicon.ico").sort(), ["/contact", "/winkelwagen"]);
  assert.match(await readFile(join(out, folder, "rapport.html"), "utf8"), /Vooraf is gekozen welke pagina/);
});

test("refuses named pages that cannot be scanned instead of skipping them", () => {
  const site = new URL("https://shop.example/a");
  assert.deepEqual(namedPages(site, ["/b", "https://www.shop.example/a/", "/b?utm_source=x"]), ["https://shop.example/a", "https://shop.example/b"]);
  assert.throws(() => namedPages(site, ["https://andere.example/"]), /hoort niet bij shop\.example/);
  assert.throws(() => namedPages(site, ["/voorwaarden.pdf"]), /geen pagina die de scanner mag openen/);
  assert.throws(() => namedPages(site, ["/uitloggen"]), /geen pagina die de scanner mag openen/);
});

test("chooses the states that apply to a page and viewport", () => {
  const site = new URL("https://shop.example/");
  const config = {
    states: [
      { id: "menu", label: "Menu", click: ["#menu"], waitFor: "nav" },
      { id: "mobiel-menu", label: "Mobiel menu", click: ["#hamburger"], waitFor: "nav", viewports: ["mobile" as const] },
      { id: "maattabel", label: "Maattabel", click: ["#maat"], waitFor: "dialog", pages: ["/product/jas", "https://shop.example/product/laars"] },
    ],
  };
  const ids = (url: string, viewport: Viewport): string[] =>
    statesFor(config, site, url, viewport).map(({ state, required }) => `${state.id}${required ? "!" : ""}`);
  assert.deepEqual(ids("https://shop.example/", VIEWPORTS[0]), ["menu"]);
  assert.deepEqual(ids("https://shop.example/", VIEWPORTS[1]), ["menu", "mobiel-menu"]);
  assert.deepEqual(ids("https://www.shop.example/product/jas/", VIEWPORTS[0]), ["menu", "maattabel!"]);
  assert.deepEqual(ids("https://shop.example/product/laars?utm_source=x", VIEWPORTS[0]), ["menu", "maattabel!"]);
});

test("scans menus and modals behind the cookie wall on every page that has them", async () => {
  const shop = await startShop();
  try {
    const config = parseConfig({
      maxPages: 2,
      pauseMs: 0,
      cookieBanner: { acceptSelectors: ["#cookies-accepteren"] },
      states: SHOP_STATES.map(({ id, label, path, click, waitFor }) =>
        ({ id, label, click, waitFor, ...(id === "menu" ? {} : { pages: [path] }) })),
    });
    const scan = await scanSite(shop.origin, config, { policy: allowLocalTarget(shop.origin) });
    const summary = scan.pages.map(({ url, runs }) => [
      url.slice(shop.origin.length),
      runs.map((run) => `${run.viewport.id}/${run.state.id}/${run.status}/${run.cookieBanner}`),
    ]);
    assert.deepEqual(summary, [
      ["/", [
        "desktop/default/ok/accepted", "desktop/menu/ok/accepted",
        "mobile/default/ok/accepted", "mobile/menu/ok/accepted",
      ]],
      ["/product/regenjas", [
        "desktop/default/ok/accepted", "desktop/menu/ok/accepted", "desktop/maattabel/ok/accepted",
        "mobile/default/ok/accepted", "mobile/menu/ok/accepted", "mobile/maattabel/ok/accepted",
      ]],
    ]);
    assert.equal(scan.pages[1].source, "critical");
    assert.deepEqual(shop.writes, []);
  } finally {
    await shop.close();
  }
});

test("walks through a flow in one window and stores each step with its page", async () => {
  const shop = await startShop();
  try {
    const config = parseConfig({
      maxPages: 2,
      pauseMs: 0,
      cookieBanner: { acceptSelectors: ["#cookies-accepteren"] },
      keyboard: { enabled: false },
      flows: [SHOP_FLOW, { ...SHOP_FLOW, id: "elders", label: "Elders", start: "https://andere.example/" }],
    });
    const scan = await scanSite(shop.origin, config, { policy: allowLocalTarget(shop.origin) });
    siteScanSchema.parse(scan);
    assert.deepEqual(scan.pages.map(({ url, source, runs }) => [
      url.slice(shop.origin.length), source, runs.map((run) => `${run.viewport.id}/${run.state.id}/${run.status}/${run.cookieBanner}`),
    ]), [
      ["/", "start", ["desktop/default/ok/accepted", "mobile/default/ok/accepted"]],
      ["/product/regenjas", "critical", [
        "desktop/default/ok/accepted", "mobile/default/ok/accepted",
        "desktop/bestellen/toevoegen/ok/accepted", "mobile/bestellen/toevoegen/ok/accepted",
      ]],
      ["/winkelwagen", "flow", ["desktop/bestellen/winkelwagen/ok/accepted", "mobile/bestellen/winkelwagen/ok/accepted"]],
      ["/checkout", "flow", ["desktop/bestellen/kassa/ok/accepted", "mobile/bestellen/kassa/ok/accepted"]],
    ]);
    for (const { path, stepId, ruleId, selector } of SHOP_FLOW_FINDINGS) {
      const issue = scan.issues.find((other) => other.ruleId === ruleId && other.occurrences[0].node.target[0] === selector);
      assert.deepEqual(issue?.occurrences.map(({ pageUrl, viewportId, stateId }) => [pageUrl, viewportId, stateId]), [
        [shop.origin + path, "desktop", `bestellen/${stepId}`],
        [shop.origin + path, "mobile", `bestellen/${stepId}`],
      ], selector);
    }
    // Of the 8 sitemap pages above the limit, the flow scanned the cart and the checkout.
    assert.equal(scan.crawl.skippedPages, 6);
    assert.match(scan.crawl.warnings.join("\n"), /Flow "Elders" overgeslagen/);
    assert.deepEqual(shop.writes, []);
  } finally {
    await shop.close();
  }
});

test("opens a page again that gave no answer the first time", async (t) => {
  const shop = await startShop({ cookieBanner: false, silentOnce: "/contact" });
  t.after(() => shop.close());
  const config = parseConfig({ pauseMs: 0, navigationTimeoutMs: 3_000, keyboard: { enabled: false } });
  const { pages: [{ runs }] } = await scanSite(`${shop.origin}/contact`, config, { policy: allowLocalTarget(shop.origin), only: [] });
  assert.deepEqual(runs.map(({ status, warnings }) => [status, warnings.length]), [["ok", 1], ["ok", 0]]);
  assert.match(runs[0].warnings[0], /tweede keer geopend/);
});

test("explains wrong arguments", async () => {
  await assert.rejects(main([]), /Geef precies één adres op/);
  await assert.rejects(main(["https://example.com", "/contact"]), /of meer adressen met --only/);
  await assert.rejects(main(["https://example.com", "--only", "--max-pages", "2"]), /niet allebei/);
  await assert.rejects(main(["https://example.com", "--onbekend"]), /--onbekend/);
  await assert.rejects(main(["https://example.com", "--config", "/bestaat/niet.json"]), /kan niet worden gelezen/);
  await assert.rejects(main(["https://example.com", "--max-pages", "veel"]), /maxPages: moet een getal zijn/);
  await assert.rejects(main(["https://example.com", "--max-pages", "0"]), /maxPages: moet minstens 1 zijn/);
});
