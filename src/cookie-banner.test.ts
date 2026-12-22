import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { acceptCookieBanner, findConsentBanner } from "./cookie-banner.js";

const TEXT = "We gebruiken cookies om de winkel goed te laten werken.";

test("recognizes consent banners without mistaking cookie links for one", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const bannerIn = async (body: string): Promise<string | undefined> => {
      await page.setContent(`<main><h1>Winkel</h1></main>${body}`);
      return findConsentBanner(page);
    };

    assert.equal(await bannerIn(`<footer><a class="cookie-link" href="/cookies">Cookiebeleid</a></footer>`), undefined);
    assert.equal(await bannerIn(`<p class="cookie-uitleg">${TEXT} <a href="/cookies">Lees meer</a></p>`), undefined, "not floating");
    assert.equal(await bannerIn(`<div id="cookie-bar" style="position:fixed;bottom:0" hidden>${TEXT}<button>Ok</button></div>`), undefined, "hidden");
    assert.match(await bannerIn(`<div id="cookie-bar" style="position:fixed;bottom:0">${TEXT}<button>Ok</button></div>`) ?? "", /We gebruiken/);
    assert.match(await bannerIn(`<div class="consent" role="dialog">${TEXT}<button>Ok</button></div>`) ?? "", /We gebruiken/);
    assert.match(await bannerIn(`<cookie-consent></cookie-consent><script>
      document.querySelector("cookie-consent").attachShadow({ mode: "open" }).innerHTML =
        '<div style="position:fixed;bottom:0"><p>${TEXT}</p><button>Akkoord</button></div>';
    </script>`) ?? "", /We gebruiken/);
  } finally {
    await browser.close();
  }
});

test("clicks a button inside a shadow root and reports banners it cannot close", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<main><h1>Winkel</h1></main><cookie-consent></cookie-consent><script>
      const root = document.querySelector("cookie-consent").attachShadow({ mode: "open" });
      root.innerHTML = '<div style="position:fixed;bottom:0"><p>${TEXT}</p><button id="ok">Akkoord</button></div>';
      root.querySelector("#ok").addEventListener("click", () => root.innerHTML = "");
    </script>`);
    assert.deepEqual(await acceptCookieBanner(page, { acceptSelectors: ["#ok"], timeoutMs: 500 }), { status: "accepted" });
    assert.equal(await findConsentBanner(page), undefined);

    await page.setContent(`<main><h1>Winkel</h1></main>
      <div id="cookies" style="position:fixed;bottom:0">${TEXT}<button id="ok">Akkoord</button></div>`);
    const stuck = await acceptCookieBanner(page, { acceptSelectors: ["#ok"], timeoutMs: 500 });
    assert.equal(stuck.status, "not-accepted");
    assert.match(stuck.detail ?? "", /#ok werd gevonden, maar de cookiebanner ging niet weg/);

    const unknown = await acceptCookieBanner(page, { acceptSelectors: ["#anders", "!!ongeldig"], timeoutMs: 300 });
    assert.equal(unknown.status, "not-accepted");
    assert.match(unknown.detail ?? "", /Voeg de knop om te accepteren toe/);

    await page.setContent(`<main><h1>Winkel</h1><p>${TEXT}</p></main>`);
    const started = Date.now();
    assert.deepEqual(await acceptCookieBanner(page, { acceptSelectors: ["#ok"], timeoutMs: 5_000 }), { status: "absent" });
    assert.ok(Date.now() - started < 1_000, "does not wait when there is no banner");
  } finally {
    await browser.close();
  }
});
