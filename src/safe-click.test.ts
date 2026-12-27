import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { clickConfigured, placesOrder } from "./safe-click.js";

test("recognises buttons that place an order or start a payment", () => {
  for (const text of [
    "Bestelling plaatsen", "Plaats je bestelling", "Bestellen en betalen", "Betaal met iDEAL", "Nu kopen", "Koop nu",
    "Bestelling met betalingsverplichting", "Afronden", " Place\n your order ", "Pay €20", "Buy it now", "PayPal", "Bestellen",
  ]) {
    assert.equal(placesOrder(text, false), true, text);
  }
  for (const text of ["In winkelwagen", "Afrekenen", "Naar de kassa", "Checkout", "Betaalmethoden", "Bekijk je bestelling", "Display", "Verder"]) {
    assert.equal(placesOrder(text, false), false, text);
  }
  assert.equal(placesOrder("Bestellen", true), false, "a link to the checkout");
  assert.equal(placesOrder("Bestelling plaatsen", true), true);
});

test("looks at the control around the element and at all its names", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<body data-clicks="">
      <button><span id="binnenin">→</span> Bestelling plaatsen</button>
      <button id="label" aria-label="Nu betalen">→</button>
      <input id="invoer" type="submit" value="Koop nu">
      <button id="plaatje"><img alt="PayPal" src="data:,"></button>
      <a id="nep" href="#">Bestellen</a>
      <button id="veilig">Afrekenen</button>
      <button id="verborgen" hidden>Weg</button>
      <script>document.addEventListener("click", (event) => { document.body.dataset.clicks += event.target.id; });</script>`);
    for (const id of ["binnenin", "label", "invoer", "plaatje", "nep"]) {
      await assert.rejects(clickConfigured(page, `#${id}`), /lijkt een bestelling te plaatsen/, id);
    }
    await assert.rejects(clickConfigured(page, "#verborgen"), /niet gevonden of niet zichtbaar/);
    await clickConfigured(page, "#veilig");
    assert.equal(await page.evaluate(() => document.body.dataset.clicks), "veilig");
  } finally {
    await browser.close();
  }
});
