import assert from "node:assert/strict";
import test from "node:test";
import AxeBuilder from "@axe-core/playwright";
import type { Result } from "axe-core";
import { chromium, type Page } from "playwright";
import { SHOP_PAGES, SHOP_STATES, SHOP_KEYBOARD, startShop } from "./shop.js";

const RULE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

async function runAxe(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page })
    .options({ runOnly: RULE_TAGS, rules: { "target-size": { enabled: true } } })
    .analyze();
  const list = (outcome: string, rules: Result[]): string[] =>
    rules.flatMap(({ id, nodes }) => nodes.map(({ target }) => `${outcome} ${id} ${target.join(" ")}`));
  return [...list("fail", results.violations), ...list("review", results.incomplete)].sort();
}

test("the shop contains exactly the documented problems", async () => {
  const shop = await startShop({ cookieBanner: false });
  const browser = await chromium.launch();
  try {
    for (const viewport of [
      { id: "desktop" as const, width: 1280, height: 720 },
      { id: "mobile" as const, width: 390, height: 844 },
    ]) {
      const page = await (await browser.newContext({ viewport })).newPage();
      for (const { path, findings } of SHOP_PAGES) {
        await page.goto(shop.origin + path);
        if (path === "/traag") {
          await page.waitForSelector("h1");
        }
        const expected = findings
          .filter(({ viewports }) => viewports?.includes(viewport.id) ?? true)
          .map(({ outcome, ruleId, selector }) => `${outcome} ${ruleId} ${selector}`)
          .sort();
        assert.deepEqual(await runAxe(page), expected, `${path} on ${viewport.id}`);
      }

      for (const { path, click, waitFor, finding } of SHOP_STATES) {
        await page.goto(shop.origin + path);
        const line = `${finding.outcome} ${finding.ruleId} ${finding.selector}`;
        assert.ok(!(await runAxe(page)).includes(line), `${line} must be hidden at first`);
        await page.click(click[0]);
        await page.waitForSelector(waitFor);
        assert.ok((await runAxe(page)).includes(line), `${line} must appear`);
      }
    }
    assert.deepEqual(shop.writes, []);
  } finally {
    await browser.close();
    await shop.close();
  }
});

test("the cookie banner hides a contrast failure until it is accepted", async () => {
  const shop = await startShop();
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(shop.origin);
    assert.ok(!(await runAxe(page)).includes("fail color-contrast #actie"));
    await page.click("#cookies-accepteren");
    assert.ok((await runAxe(page)).includes("fail color-contrast #actie"));
    await page.reload();
    assert.equal(await page.locator("#cookiebanner").count(), 0);
  } finally {
    await browser.close();
    await shop.close();
  }
});

test("the keyboard problems are real", async () => {
  const shop = await startShop({ cookieBanner: false });
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext()).newPage();
    const { focusTrap, invisibleFocus } = SHOP_KEYBOARD;
    await page.goto(shop.origin + focusTrap.path);
    await page.focus(focusTrap.selector);
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => `#${document.activeElement?.id}`), focusTrap.selector);

    await page.goto(shop.origin + invisibleFocus.path);
    await page.focus(invisibleFocus.selector);
    assert.equal(
      await page.locator(invisibleFocus.selector).evaluate((element) => getComputedStyle(element).outlineStyle),
      "none",
    );
  } finally {
    await browser.close();
    await shop.close();
  }
});
