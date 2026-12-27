import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { chromium, type Browser } from "playwright";
import { SHOP_KEYBOARD, startShop, type ShopServer } from "./fixtures/shop.js";
import { FOCUS_TRAP_RULE, FOCUS_VISIBLE_RULE, checkKeyboard } from "./keyboard-check.js";
import { findingSchema, keyboardLogSchema } from "./scan-model.js";

let shop: ShopServer;
let browser: Browser;

before(async () => {
  shop = await startShop({ cookieBanner: false });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await shop?.close();
});

async function check(path: string, maxTabStops = 60): ReturnType<typeof checkKeyboard> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.goto(shop.origin + path);
    const result = await checkKeyboard(page, { maxTabStops });
    keyboardLogSchema.parse(result.log);
    result.findings.forEach((finding) => findingSchema.parse(finding));
    return result;
  } finally {
    await page.close();
  }
}

const targets = (nodes: { target: unknown[] }[]): string[] => nodes.map(({ target }) => target.join(" "));

test("logs the focus order and flags focus that cannot be seen", async () => {
  const { log, findings } = await check(SHOP_KEYBOARD.invisibleFocus.path);
  assert.equal(log.ending, "end");
  assert.deepEqual(log.stops.slice(0, 3).map(({ target, description }) => `${target.join(" ")} | ${description}`), [
    "header > nav > a:nth-of-type(1) | a: Home",
    "header > nav > a:nth-of-type(2) | a: Producten",
    "header > nav > a:nth-of-type(3) | a: Winkelwagen",
  ]);
  assert.ok(log.stops.some(({ target }) => target[0] === "#nieuwsbrief-email"));

  assert.deepEqual(findings.map(({ ruleId, outcome, source }) => `${ruleId} ${outcome} ${source}`), [
    `${FOCUS_VISIBLE_RULE} review keyboard`,
  ]);
  assert.deepEqual(targets(findings[0].nodes), [SHOP_KEYBOARD.invisibleFocus.selector]);
  assert.deepEqual(findings[0].criteria, [{ id: "2.4.7", level: "AA" }]);
  assert.deepEqual(
    log.stops.filter(({ focusVisible }) => focusVisible === false).map(({ target }) => target.join(" ")),
    [SHOP_KEYBOARD.invisibleFocus.selector],
  );
});

test("flags a possible focus trap for manual verification", async () => {
  const { log, findings } = await check(SHOP_KEYBOARD.focusTrap.path);
  assert.equal(log.ending, "trap");
  assert.deepEqual(findings.map(({ ruleId, outcome }) => `${ruleId} ${outcome}`), [`${FOCUS_TRAP_RULE} review`]);
  assert.deepEqual(targets(findings[0].nodes), [SHOP_KEYBOARD.focusTrap.selector]);
  assert.equal(log.stops.at(-1)?.target[0], SHOP_KEYBOARD.focusTrap.selector);
});

test("stops at the limit and finds nothing on a page without problems", async () => {
  const limited = await check("/producten", 3);
  assert.equal(limited.log.ending, "limit");
  assert.equal(limited.log.stops.length, 3);

  const { log, findings } = await check("/winkelwagen");
  assert.equal(log.ending, "end");
  assert.deepEqual(findings, []);
  assert.ok(log.stops.every(({ focusVisible }) => focusVisible === true), JSON.stringify(log.stops));
});

test("refuses a keyboard finding that is not marked for manual verification", () => {
  const { findings } = { findings: [{
    ruleId: FOCUS_TRAP_RULE, source: "keyboard", norm: "wcag21", outcome: "fail", impact: "critical",
    criteria: [], tags: [], help: "", description: "", helpUrl: "", nodes: [{ target: ["#a"], html: "", summary: "" }],
  }] };
  assert.throws(() => findingSchema.parse(findings[0]), /handmatig/);
});

test("follows focus into shadow roots and through iframes without calling it a trap", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.setContent(`<main><h1>Test</h1>
      <x-knop></x-knop>
      <iframe title="Kaart" srcdoc="<a href='#1'>Een</a> <a href='#2'>Twee</a> <a href='#3'>Drie</a>"></iframe>
      <a id="laatste" href="#">Laatste</a></main>
      <script>
        document.querySelector("x-knop").attachShadow({ mode: "open" }).innerHTML =
          '<style>button:focus { outline: none; }</style><button id="binnen">Binnen</button>';
      </script>`);
    await page.locator("iframe").contentFrame().locator("a").first().waitFor();
    const { log, findings } = await checkKeyboard(page, { maxTabStops: 20 });
    assert.equal(log.ending, "end");
    assert.deepEqual(log.stops.map(({ target, focusVisible }) => [target, focusVisible]), [
      [[["main > x-knop", "#binnen"]], false],
      [["main > iframe"], null],
      [["#laatste"], true],
    ]);
    assert.deepEqual(findings.map(({ ruleId, nodes }) => [ruleId, nodes.map(({ target }) => target)]), [
      [FOCUS_VISIBLE_RULE, [[["main > x-knop", "#binnen"]]]],
    ]);
  } finally {
    await page.close();
  }
});
