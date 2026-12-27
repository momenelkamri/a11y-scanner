import assert from "node:assert/strict";
import AxeBuilder from "@axe-core/playwright";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import test from "node:test";
import { clientFolder, main, storedScans } from "./assignment.js";
import { SHOP_FLOW, SHOP_FLOW_FINDINGS, startShop } from "./fixtures/shop.js";
import { startReviewServer } from "./review-server.js";

test("uses one folder per website", () => {
  assert.equal(clientFolder("/k", "shop.nl"), "/k/shop.nl");
  assert.equal(clientFolder("/k", "https://www.shop.nl/nl/?a=b"), "/k/shop.nl");
  assert.equal(clientFolder("/k", "http://127.0.0.1:4173"), "/k/127.0.0.1-4173");
});

test("goes from a new assignment to a reviewed report and a comparison", async (t) => {
  const shop = await startShop();
  const root = await mkdtemp(join(tmpdir(), "a11y-klanten-"));
  t.after(async () => {
    await shop.close();
    await rm(root, { recursive: true, force: true });
  });
  t.mock.method(console, "log", () => undefined);
  await writeFile(join(root, "logo.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
  await writeFile(join(root, "standaard.json"), JSON.stringify({
    pauseMs: 0, maxPages: 2, cookieBanner: { timeoutMs: 500 }, report: { companyName: "Bureau", logo: "logo.svg" },
  }));
  const options = [shop.origin, "--allow-local", "--map", root];
  const folder = clientFolder(root, shop.origin);

  await assert.rejects(startReviewServer(shop.origin, { root, port: 0 }), /nog geen scan/);
  await main([...options, "--klant", "Winkel", "--voorbereiden"]);
  assert.deepEqual(await readdir(folder), ["config.json"]);
  await assert.rejects(main([...options, "--klant", "Anders"]), /Deze klant bestaat al/);
  // With a flow the filled cart is scanned as well.
  const settings = JSON.parse(await readFile(join(folder, "config.json"), "utf8"));
  await writeFile(join(folder, "config.json"), JSON.stringify({ ...settings, flows: [{ ...SHOP_FLOW, viewports: ["desktop"] }] }));
  await main(options);
  const [first] = await storedScans(folder, 2);
  for (const { ruleId, selector } of SHOP_FLOW_FINDINGS) {
    assert.ok(first.scan.issues.some((issue) => issue.ruleId === ruleId && issue.occurrences[0].node.target[0] === selector));
  }
  const report = (scanPath: string) => readFile(scanPath.replace("scan.json", "rapport.html"), "utf8");
  assert.match(await report(first.scanPath), /Winkel/);
  assert.doesNotMatch(await report(first.scanPath), /Vergelijking met de vorige scan/);

  const server = await startReviewServer(shop.origin, { root, port: 0 });
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(server.address);
    assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id), []);

    // Fields that belong together must be complete before anything is saved.
    await page.locator('[name="status:keyboard"][value=problem]').check();
    await page.getByRole("button", { name: "Opslaan" }).click();
    await page.getByText("Nog niet opgeslagen").waitFor();
    assert.ok(await page.locator('[name="status:keyboard"][value=problem]').isChecked());
    await page.locator("#notes-keyboard").fill("Menu sluit niet met Escape");

    const doubt = first.scan.issues.find(({ ruleId }) => ruleId === "keyboard-focus-visible");
    const contrast = first.scan.issues.find(({ outcome, ruleId }) => outcome === "review" && ruleId === "color-contrast");
    assert.ok(doubt !== undefined && contrast !== undefined);
    await page.locator(`[name="verdict:${doubt.id}"][value=confirmed]`).check();
    await page.locator(`[name="note:${doubt.id}"]`).fill("Zelf gezien in Firefox");
    await page.locator(`[name="verdict:${contrast.id}"][value=dismissed]`).check();
    await page.getByRole("button", { name: "Opslaan" }).click();
    await page.getByText("Opgeslagen. Het rapport is bijgewerkt.").waitFor();
    const reviewed = await report(first.scanPath);
    assert.match(reviewed, /Menu sluit niet met Escape/);
    assert.match(reviewed, /Zelf gezien in Firefox/);
    assert.ok(reviewed.includes('id="fail-keyboard-focus-visible"'));
    assert.match(reviewed, /Toetsenbordfocus niet zichtbaar/);
    assert.ok(!reviewed.includes(contrast.id));
    assert.match(reviewed, /1 melding is met de hand beoordeeld/);

    // Another website cannot submit the form or reach other files.
    const post = await fetch(server.address, { method: "POST", body: new URLSearchParams({ token: "fout" }) });
    assert.equal(post.status, 403);
    assert.equal((await fetch(`${server.address}config.json`)).status, 404);
    assert.equal((await fetch(`${server.address}..%2f..%2fconfig.json`)).status, 404);
  } finally {
    await browser.close();
    await server.close();
  }

  await main(options);
  const [second, previous] = await storedScans(folder, 3);
  assert.equal(previous.scanPath, first.scanPath);
  const manual = JSON.parse(await readFile(second.scanPath.replace("scan.json", "handmatig.json"), "utf8"));
  assert.equal(manual.findings.length, 2);
  assert.ok(manual.items.every(({ status }: { status: string }) => status === "not-checked"));
  assert.match(await report(second.scanPath), /Vergelijking met de vorige scan[\s\S]*<strong>0<\/strong> Niet meer gevonden/);
  assert.deepEqual(shop.writes, []);
});
