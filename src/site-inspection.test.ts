import assert from "node:assert/strict";
import test from "node:test";
import { parseConfig } from "./config.js";
import { startShop } from "./fixtures/shop.js";
import { chooseAcceptButton, findKeyPages, inspectSite } from "./site-inspection.js";
import { allowLocalTarget } from "./url-security.js";

test("recognizes the important pages of common shops", () => {
  const pages = (paths: string[]) => Object.fromEntries([...findKeyPages(paths.map((path) => `https://shop.example${path}`))]
    .map(([kind, url]) => [kind, url.slice("https://shop.example".length)]));
  assert.deepEqual(pages(["/", "/collections/jassen", "/collections/jassen/products/regenjas", "/products/laars", "/cart", "/checkout", "/account/login"]), {
    category: "/collections/jassen", product: "/collections/jassen/products/regenjas", cart: "/cart", checkout: "/checkout", account: "/account/login",
  });
  assert.deepEqual(pages(["/nl/winkelmand/", "/nl/klantenservice", "/nl/zoeken?q=jas", "/toegankelijkheidsverklaring", "/blog/contactlenzen", "/cart/add?id=1"]), {
    cart: "/nl/winkelmand/", search: "/nl/zoeken?q=jas", contact: "/nl/klantenservice", statement: "/toegankelijkheidsverklaring",
  });
});

test("chooses the button that accepts all cookies, and never one that refuses", () => {
  assert.equal(chooseAcceptButton(["Menu", "Alleen noodzakelijke cookies accepteren", "Accepteren", "Alle cookies toestaan"]), "Alle cookies toestaan");
  assert.equal(chooseAcceptButton(["Niet akkoord", "Akkoord"]), "Akkoord");
  assert.equal(chooseAcceptButton(["Voorwaarden accepteren", "Reject all", "Cookie settings"]), undefined);
});

test("gets past an unknown cookie wall and finds pages without a sitemap", async (t) => {
  const shop = await startShop({ sitemap: false });
  t.after(() => shop.close());
  const inspection = await inspectSite(new URL(shop.origin), parseConfig({ pauseMs: 0, cookieBanner: { timeoutMs: 500 } }), allowLocalTarget(shop.origin));
  assert.equal(inspection.startPage.status, "ok");
  assert.equal(inspection.acceptSelector, 'role=button[name="Accepteren"]');
  assert.ok(inspection.keyPages.has("product"));
  assert.deepEqual(shop.writes, []);
});
