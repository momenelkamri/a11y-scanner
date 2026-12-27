import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, before } from "node:test";
import { SHOP_FLOW, SHOP_KEYBOARD, SHOP_PAGES, SHOP_STATES, SHOP_UNRELIABLE, startShop, type ShopServer } from "./fixtures/shop.js";
import { scanFlow, scanPage, scanState, type PageScanOptions } from "./page-scanner.js";
import { pageRunSchema, type PageRun, type Viewport } from "./scan-model.js";
import { VIEWPORTS, startScanSession, type ScanSession } from "./scan-session.js";
import { PUBLIC_ONLY, allowLocalTarget } from "./url-security.js";

const OPTIONS: PageScanOptions = {
  navigationTimeoutMs: 20_000,
  contentTimeoutMs: 6_000,
  pageTimeoutMs: 60_000,
  minTextLength: 50,
  cookieBanner: { acceptSelectors: ["#cookies-accepteren"], timeoutMs: 2_000 },
  keyboard: { enabled: false, maxTabStops: 60 },
};
const PARALLEL_PAGES = 3;

let shop: ShopServer;
let session: ScanSession;

before(async () => {
  shop = await startShop({ cookieBanner: false });
  session = await startScanSession(allowLocalTarget(shop.origin));
});
after(async () => {
  await session?.close();
  await shop?.close();
});

async function inParallel<T>(items: readonly T[], action: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: PARALLEL_PAGES }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      await action(item);
    }
  }));
}

function findingLines(run: PageRun): string[] {
  assert.equal(run.status, "ok", JSON.stringify(run));
  return run.status !== "ok" ? [] : run.findings
    .flatMap(({ outcome, norm, ruleId, nodes }) =>
      nodes.map(({ target }) => `${outcome} ${norm} ${ruleId} ${target.join(" ")}`))
    .sort();
}

test("finds exactly the documented problems on both viewports", async () => {
  const jobs = SHOP_PAGES.flatMap((page) => VIEWPORTS.map((viewport) => ({ page, viewport })));
  await inParallel(jobs, async ({ page, viewport }) => {
    const run = await scanPage(session, shop.origin + page.path, viewport, OPTIONS);
    const expected = page.findings
      .filter(({ viewports }) => viewports?.includes(viewport.id) ?? true)
      .map(({ outcome, norm, ruleId, selector }) => `${outcome} ${norm} ${ruleId} ${selector}`)
      .sort();
    assert.deepEqual(findingLines(run), expected, `${page.path} on ${viewport.id}`);
    assert.equal(run.httpStatus, 200);
    assert.deepEqual(pageRunSchema.parse(run), run);
  });
  assert.deepEqual(shop.writes, []);
});

test("never reports an unusable page as scanned", async () => {
  await inParallel(SHOP_UNRELIABLE, async ({ path, reason }) => {
    const run = await scanPage(session, shop.origin + path, VIEWPORTS[0], {
      ...OPTIONS,
      contentTimeoutMs: 1_000,
      navigationTimeoutMs: path === "/hangt" ? 1_500 : OPTIONS.navigationTimeoutMs,
      pageTimeoutMs: path === "/vastloper" ? 6_000 : OPTIONS.pageTimeoutMs,
    });
    assert.equal(run.status, "unreliable", path);
    assert.equal(run.status === "unreliable" ? run.reason : "", reason, `${path}: ${JSON.stringify(run)}`);
    assert.deepEqual(pageRunSchema.parse(run), run);
  });
});

test("accepts the cookie wall, or says that it could not", async () => {
  const walled = await startShop({ cookieBanner: true });
  const walledSession = await startScanSession(allowLocalTarget(walled.origin));
  try {
    const accepted = await scanPage(walledSession, walled.origin, VIEWPORTS[0], OPTIONS);
    assert.equal(accepted.cookieBanner, "accepted");
    const home = SHOP_PAGES.find(({ path }) => path === "/");
    assert.deepEqual(
      findingLines(accepted),
      home?.findings.map(({ outcome, norm, ruleId, selector }) => `${outcome} ${norm} ${ruleId} ${selector}`).sort(),
    );

    // Without the right button the wall hides the page, which must never
    // count as scanned; "/leeg" has nothing behind its banner either.
    const withoutButton = { ...OPTIONS, contentTimeoutMs: 500, cookieBanner: { acceptSelectors: ["#bestaat-niet"], timeoutMs: 500 } };
    await inParallel(["/", "/leeg"], async (path) => {
      const run = await scanPage(walledSession, walled.origin + path, VIEWPORTS[0], withoutButton);
      assert.equal(run.status === "unreliable" ? run.reason : run.status, "empty", path);
      assert.equal(run.cookieBanner, "not-accepted", path);
      assert.match(run.status === "unreliable" ? run.detail : "", /cookiebanner kon niet worden geaccepteerd/);
      assert.match(run.warnings.join("\n"), /cookieBanner\.acceptSelectors/);
    });
    assert.deepEqual(walled.writes, []);
  } finally {
    await walledSession.close();
    await walled.close();
  }
});

test("opens menus and modals and scans them as separate states", async () => {
  await inParallel([...SHOP_STATES], async ({ id, label, path, click, waitFor, finding }) => {
    const state = { id, label, click: [...click], waitFor };
    const run = await scanState(session, shop.origin + path, VIEWPORTS[0], state, false, OPTIONS);
    assert.ok(run !== undefined);
    assert.deepEqual(run.state, { id, label });
    assert.ok(findingLines(run).includes(`${finding.outcome} ${finding.norm} ${finding.ruleId} ${finding.selector}`), id);
    assert.deepEqual(pageRunSchema.parse(run), run);
  });

  const modal = { id: "maattabel", label: "Maattabel", click: ["#maattabel-knop"], waitFor: "#maattabel" };
  assert.equal(await scanState(session, shop.origin, VIEWPORTS[0], modal, false, OPTIONS), undefined, "not on this page");

  const failures: [typeof modal, boolean, RegExp][] = [
    [modal, true, /#maattabel-knop is niet gevonden/],
    [{ ...modal, click: ["#menu-knop"], waitFor: "#bestaat-niet" }, true, /#bestaat-niet werd niet zichtbaar/],
    [{ ...modal, click: ["#menu-knop", "#bestaat-niet"] }, false, /#bestaat-niet is niet gevonden/],
    [{ ...modal, click: ["nav a[href='/producten']"], waitFor: "h1" }, false, /opende een andere pagina/],
    [{ ...modal, click: ["#menu-knop", "!!"] }, false, /geen geldige selector/],
  ];
  await inParallel(failures, async ([state, required, message]) => {
    const run = await scanState(session, shop.origin, VIEWPORTS[0], state, required, OPTIONS);
    assert.equal(run?.status === "unreliable" ? run.reason : run?.status, "state-failed", String(message));
    assert.match(run?.status === "unreliable" ? run.detail : "", message);
  });
  assert.deepEqual(shop.writes, []);
});

test("ends a flow that fails, without counting the later steps as scanned", async () => {
  const [add, cart, checkout] = SHOP_FLOW.steps;
  const cases: { steps: typeof SHOP_FLOW.steps; start?: string; expected: string[]; message: RegExp }[] = [
    { steps: [add, { ...cart, click: ["#bestaat-niet"] }, checkout], expected: ["ok", "state-failed", "state-failed"], message: /#bestaat-niet is niet gevonden/ },
    { steps: [{ ...add, click: ["#toevoegen-formulier"] }], expected: ["state-failed"], message: /De scanner verstuurt geen formulieren/ },
    { steps: [{ ...add, waitFor: "h1" }], expected: ["state-failed"], message: /was al zichtbaar vóór het klikken/ },
    { steps: [add, cart, checkout, { id: "besteld", label: "Besteld", click: ["#bestellen"], waitFor: "#klaar" }],
      expected: ["ok", "ok", "ok", "state-failed"], message: /"Bestelling plaatsen"\) lijkt een bestelling te plaatsen/ },
    { steps: [{ ...add, click: ["a[href*='extern']"] }], start: "/", expected: ["state-failed"], message: /andere site|geblokkeerd/ },
    { steps: [add, cart], start: "/storing", expected: ["error-page", "state-failed"], message: /HTTP 500/ },
    { steps: [{ ...add, click: ["#toevoegen"], waitFor: "!!" }], expected: ["state-failed"], message: /geen geldige selector/ },
  ];
  await inParallel(cases, async ({ steps, start = SHOP_FLOW.start, expected, message }) => {
    const results = await scanFlow(session, shop.origin + start, VIEWPORTS[0], { ...SHOP_FLOW, start, steps }, { ...OPTIONS, navigationTimeoutMs: 5_000 }, {
      pauseMs: 0,
      isOnSite: (url) => url.startsWith(shop.origin),
    });
    assert.deepEqual(results.map(({ run }) => run.status === "unreliable" ? run.reason : run.status), expected, String(message));
    const failed = results.map(({ run }) => run).find(({ status }) => status === "unreliable");
    assert.match(failed?.status === "unreliable" ? failed.detail : "", message);
    results.forEach(({ run }) => assert.deepEqual(pageRunSchema.parse(run), run));
  });
  assert.deepEqual(shop.writes, []);
});

test("runs the keyboard check on desktop in the default state only", async () => {
  const withKeyboard = { ...OPTIONS, keyboard: { enabled: true, maxTabStops: 60 } };
  const { path, selector } = SHOP_KEYBOARD.invisibleFocus;
  const [desktop, mobile] = await Promise.all(VIEWPORTS.map((viewport) =>
    scanPage(session, shop.origin + path, viewport, withKeyboard)));
  assert.ok(findingLines(desktop).includes(`review wcag21 keyboard-focus-visible ${selector}`));
  assert.equal(desktop.status === "ok" ? desktop.keyboard?.ending : undefined, "end");
  assert.ok(!findingLines(mobile).some((line) => line.includes("keyboard")));
  assert.equal(mobile.status === "ok" ? mobile.keyboard : null, undefined);
  assert.deepEqual(pageRunSchema.parse(desktop), desktop);
});

test("handles unusual pages through the real, guarded route", async (t) => {
  const text = "<p>Genoeg zichtbare tekst om als een echte pagina met inhoud te tellen.</p>";
  const pages: Record<string, string> = {
    "/schaduw": `<main><x-app></x-app></main><script>
      document.querySelector("x-app").attachShadow({ mode: "open" }).innerHTML = "<h1>Hallo</h1>${text}";
    </script>`,
    "/cookieklasse": `<div class="cookies-accepted"><main><h1>Winkel</h1>${text}</main></div>
      <div id="cookie-consent"><div class="cookie-text">Wij gebruiken cookies.</div></div>`,
    "/doorsturen": `<script>setTimeout(() => location.replace("/doel"), 50);</script>`,
    "/doel": `<main><h1>Doel</h1>${text}</main>`,
    "/verstuurt": `<main><h1>Formulier</h1>${text}</main><form method="post" action="/doel"></form>
      <script>document.forms[0].submit();</script>`,
    "/verstuurt-nieuw-venster": `<main><h1>Formulier</h1>${text}<button id="open" type="button">Open</button></main>
      <form method="post" action="/doel" target="_blank"></form>
      <script>document.querySelector("#open").addEventListener("click", () => document.forms[0].submit());</script>`,
    "/prive-plaatje": `<main><h1>Plaatje</h1>${text}<img alt="Plaatje" src="http://192.168.0.1/geheim.png"></main>`,
  };
  const writes: string[] = [];
  const server = createServer((request, response) => {
    if (request.method !== "GET") {
      writes.push(request.url ?? "");
    }
    if (request.url === "/naar-prive") {
      response.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" }).end();
      return;
    }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(`<!doctype html><html lang="nl"><head><title>Test</title></head><body>${pages[request.url ?? ""] ?? ""}</body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const local = await startScanSession(allowLocalTarget(origin));
  t.after(async () => {
    await local.close();
    server.close();
  });
  const scan = (path: string, viewport: Viewport = VIEWPORTS[0]): Promise<PageRun> =>
    scanPage(local, origin + path, viewport, { ...OPTIONS, contentTimeoutMs: 3_000 });

  assert.equal((await scan("/schaduw")).status, "ok");

  const wrapped = await scan("/cookieklasse");
  assert.equal(wrapped.status, "ok", JSON.stringify(wrapped));

  const redirected = await scan("/doorsturen");
  assert.equal(redirected.status, "ok", JSON.stringify(redirected));
  assert.equal(redirected.finalUrl, `${origin}/doel`);

  const submitting = await scan("/verstuurt");
  assert.equal(submitting.status === "unreliable" ? submitting.reason : "", "navigation-failed");
  assert.deepEqual(writes, []);

  const newWindow = { id: "open", label: "Open", click: ["#open"], waitFor: "h1" };
  const opened = await scanState(local, `${origin}/verstuurt-nieuw-venster`, VIEWPORTS[0], newWindow, true, OPTIONS);
  assert.match(opened?.warnings.join("\n") ?? "", /verstuurt geen formulieren/);
  assert.deepEqual(writes, []);

  const image = await scan("/prive-plaatje");
  assert.equal(image.status, "ok");
  assert.match(image.warnings.join("\n"), /192\.168\.0\.1 geblokkeerd/);

  const toPrivate = await scan("/naar-prive");
  assert.equal(toPrivate.status === "unreliable" ? toPrivate.reason : "", "navigation-failed");
});

test("refuses local addresses without the exception and explains closed ports", async () => {
  const publicOnly = await startScanSession(PUBLIC_ONLY);
  const closedPort = await startScanSession(allowLocalTarget("http://127.0.0.1:9"));
  try {
    const refused = await scanPage(publicOnly, shop.origin, VIEWPORTS[0], OPTIONS);
    assert.equal(refused.status === "unreliable" ? refused.reason : "", "navigation-failed");
    assert.match(refused.status === "unreliable" ? refused.detail : "", /non-public/);

    const closed = await scanPage(closedPort, "http://127.0.0.1:9/", VIEWPORTS[0], OPTIONS);
    assert.equal(closed.status === "unreliable" ? closed.reason : "", "navigation-failed");
    assert.equal(closed.httpStatus, null);
  } finally {
    await publicOnly.close();
    await closedPort.close();
  }
});
