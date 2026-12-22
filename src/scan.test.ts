import assert from "node:assert/strict";
import { access, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseConfig } from "./config.js";
import { SHOP_STATES, startShop } from "./fixtures/shop.js";
import { parseSiteScan, type Viewport } from "./scan-model.js";
import { VIEWPORTS } from "./scan-session.js";
import { main, scanSite, statesFor } from "./scan.js";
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

test("explains wrong arguments", async () => {
  await assert.rejects(main([]), /Geef precies één adres op/);
  await assert.rejects(main(["https://example.com", "--onbekend"]), /--onbekend/);
  await assert.rejects(main(["https://example.com", "--config", "/bestaat/niet.json"]), /kan niet worden gelezen/);
  await assert.rejects(main(["https://example.com", "--max-pages", "veel"]), /maxPages: moet een getal zijn/);
  await assert.rejects(main(["https://example.com", "--max-pages", "0"]), /maxPages: moet minstens 1 zijn/);
});
