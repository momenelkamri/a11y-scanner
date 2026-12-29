import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { chromium, type Browser } from "playwright";
import { SHOP_KEYBOARD, startShop, type ShopServer } from "./fixtures/shop.js";
import { FOCUS_LOST_RULE, FOCUS_TRAP_RULE, FOCUS_VISIBLE_RULE, checkKeyboard } from "./keyboard-check.js";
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

test("walks through the controls of a player without calling it a focus trap", async () => {
  // One second of silence, so the player has working controls.
  const wav = Buffer.alloc(44 + 8_000, 128);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + 8_000, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8_000, 24);
  wav.writeUInt32LE(8_000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(8_000, 40);
  const source = `data:audio/wav;base64,${wav.toString("base64")}`;
  const page = await browser.newPage();
  try {
    for (const name of ["video", "audio"]) {
      await page.setContent(`<a href="#a">Voor</a><${name} controls src="${source}" style="width: 400px; height: 200px"></${name}><a href="#b">Na</a>`);
      await page.waitForFunction((player) => (document.querySelector(player) as HTMLMediaElement).readyState > 0, name);
      const { log, findings } = await checkKeyboard(page, { maxTabStops: 60 });
      assert.equal(log.ending, "end", name);
      assert.deepEqual(log.stops.map(({ target }) => target[0]), ["a:nth-of-type(1)", name, "a:nth-of-type(2)"]);
      assert.ok(findings.every(({ ruleId }) => ruleId !== FOCUS_TRAP_RULE));
    }
  } finally {
    await page.close();
  }
});

test("flags elements that drop the focus and keeps walking after them", async () => {
  const page = await browser.newPage();
  try {
    // The W3C demo of an inaccessible site does this with its whole menu.
    await page.setContent(`<a id="voor" href="#a">Voor</a>
      <a id="menu" href="#b" onfocus="blur();">Menu</a><a id="nieuws" href="#c" onfocus="this.blur()">Nieuws</a>
      <a id="na" href="#d">Na</a><x-knop></x-knop>
      <script>
        const root = document.querySelector("x-knop").attachShadow({ mode: "open" });
        root.innerHTML = '<button id="binnen">Binnen</button>';
        root.firstChild.addEventListener("focus", (event) => event.target.blur());
      </script>`);
    const { log, findings } = await checkKeyboard(page, { maxTabStops: 60 });
    log.stops.forEach((stop) => assert.ok(stop.target.length > 0));
    assert.equal(log.ending, "end");
    assert.deepEqual(log.stops.map(({ target }) => target.flat().join(" ")), ["#voor", "#menu", "#nieuws", "#na", "x-knop #binnen"]);
    assert.deepEqual(findings.map(({ ruleId, outcome }) => `${ruleId} ${outcome}`), [`${FOCUS_LOST_RULE} review`]);
    assert.deepEqual(findings[0].nodes.map(({ target }) => target.flat().join(" ")), ["#menu", "#nieuws", "x-knop #binnen"]);
    findingSchema.parse(findings[0]);
  } finally {
    await page.close();
  }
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
