import assert from "node:assert/strict";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";
import test from "node:test";
import { finding, okRun, siteScan, unreliableRun } from "./fixtures/scan-data.js";
import { html } from "./html.js";
import { manualCheckTemplate, parseManualCheck } from "./manual-check.js";
import { readableColor, renderReportHtml, type ReportInput } from "./report-html.js";
import { buildReportModel } from "./report-model.js";
import type { Language } from "./rule-texts.js";
import type { SiteScan } from "./scan-model.js";

const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
const ATTACK = `"><script>alert(1)</script><img src=x onerror=alert(2)>`;

function input(scan: SiteScan, language: Language = "nl", values: Partial<ReportInput> = {}): ReportInput {
  return {
    model: buildReportModel(scan, language),
    manual: manualCheckTemplate(language),
    branding: {},
    screenshots: new Map(scan.issues.map(({ id }) => [id, PIXEL])),
    ...values,
  };
}

/** Every section filled, with more elements and pages than fit in detail. */
function fullScan(): SiteScan {
  const nodes = Array.from({ length: 40 }, (_, index) => ({ target: [`#veld${"abcdefghij"[index % 10]}${"klmn"[Math.floor(index / 10)]}`], html: "<input>", summary: "" }));
  const all = [
    finding(), finding({ ruleId: "label", nodes }), finding({ ruleId: "color-contrast", impact: "serious", outcome: "review" }),
    finding({ ruleId: "heading-order", norm: "best-practice", impact: "moderate" }), finding({ ruleId: "onbekend", impact: null }),
    finding({ ruleId: "keyboard-focus-visible", source: "keyboard", outcome: "review", impact: "serious" }),
    finding({ ruleId: "target-size", norm: "wcag22", impact: "minor" }),
  ];
  return siteScan({
    ...Object.fromEntries(["/", "/a", "/b", "/c", "/d", "/e"].map((path) => [path, [okRun(all)]])),
    "/leeg": [unreliableRun("De pagina bleef leeg: 0 tekens.")],
  });
}

test("escapes text from the scanned site, the checklist and the configuration", () => {
  assert.equal(html`<p>${ATTACK}${[1, html`<b>x</b>`]}${undefined}${false}</p>`.toString(),
    "<p>&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(2)&gt;1<b>x</b></p>");
  const scan = siteScan({
    [`/?q=${ATTACK}`]: [okRun([
      finding({ help: ATTACK, helpUrl: `https://x.example/${ATTACK}`, ruleId: "onbekend", nodes: [{ target: [ATTACK], html: ATTACK, summary: ATTACK }] }),
      finding({ ruleId: "aria-roles", nodes: [{ target: [ATTACK], html: ATTACK, summary: ATTACK }] }),
    ], { state: { id: "menu", label: ATTACK } })],
    "/leeg": [unreliableRun(ATTACK)],
  });
  const manual = parseManualCheck(JSON.stringify({ checkedBy: ATTACK, items: [{ id: "keyboard", status: "problem", notes: ATTACK }] }), "test");
  const report = renderReportHtml(input(scan, "nl", { manual, branding: { clientName: ATTACK, companyName: ATTACK } }));
  assert.doesNotMatch(report, /<script|<img src=x/);
  assert.ok(report.includes("&lt;script&gt;"));
});

test("keeps doubts, recommendations and unreliable pages apart from failures", () => {
  const report = renderReportHtml(input(fullScan()));
  const part = (id: string): string => report.split(`<section aria-labelledby="${id}"`)[1].split("<section aria-labelledby=")[0];
  assert.match(part("problems"), /Invoervelden zonder label/);
  assert.doesNotMatch(part("problems"), /te weinig contrast|Koppen slaan|Kleine of dicht/);
  assert.match(part("reviews"), /Mogelijk: tekst met te weinig contrast[\s\S]*Handmatig verifiëren/);
  assert.match(part("reviews"), /ligt er waarschijnlijk iets anders overheen/);
  assert.match(part("best-practices"), /Koppen slaan een niveau over/);
  assert.match(part("preview"), /Kleine of dicht op elkaar/);
  assert.match(part("pages"), /De pagina bleef leeg: 0 tekens/);
  assert.match(part("summary"), /1 pagina kon niet of niet volledig worden gescand/);
  assert.match(part("manual"), /nog niet uitgevoerd/);
  // 40 elements: 4 in detail, 25 listed, and the rest is mentioned.
  assert.match(part("problems"), /En nog 11 andere onderdelen/);
  assert.match(part("about"), /geen volledige WCAG-audit, geen certificering en geen juridisch advies/);
});

test("separates the part for the organisation from the part for developers", () => {
  const manual = parseManualCheck(JSON.stringify({ items: [{ id: "keyboard", status: "problem", notes: "Menu" }] }), "test");
  const report = renderReportHtml(input(fullScan(), "nl", { manual }));
  const [business, developers] = report.split('<section aria-labelledby="overview"');
  assert.match(business, /De scan vond 3 soorten problemen op 42 onderdelen/);
  assert.match(business, /handmatige controle vond problemen bij 1 onderdeel/);
  assert.match(business, /Aanbevolen volgorde/);
  assert.doesNotMatch(business.split("</style>")[1], /<code|<pre|score/i);
  for (const ruleId of ["image-alt", "label", "onbekend", "color-contrast", "heading-order", "target-size"]) {
    assert.ok(developers.split("<section aria-labelledby=")[0].includes(`<code>${ruleId}</code>`), ruleId);
  }
});

test("does not present a scan without failures as proof of accessibility", () => {
  const report = renderReportHtml(input(siteScan({ "/": [okRun([])] })));
  assert.match(report, /vond geen WCAG[\s\S]*zegt niet dat de website aan de wet voldoet/);
  const failed = renderReportHtml(input(siteScan({ "/": [unreliableRun()] })));
  assert.match(failed, /Geen conclusie/);
  assert.doesNotMatch(failed, /vond geen WCAG/);
});

test("makes every brand colour readable", () => {
  assert.equal(readableColor("#0b4f6c"), "#0b4f6c");
  assert.notEqual(readableColor("#ffe600"), "#ffe600");
  assert.match(readableColor("#ffffff"), /^#[0-9a-f]{6}$/);
});

test("is accessible itself, in both languages, on a computer and a phone", async () => {
  const browser = await chromium.launch();
  try {
    await Promise.all((["nl", "en"] as const).map(async (language, index) => {
      const context = await browser.newContext({ viewport: index === 0 ? { width: 1280, height: 720 } : { width: 390, height: 844 } });
      const page = await context.newPage();
      const branding = { clientName: "Winkel", companyName: "Bureau", color: "#ffe600", logo: PIXEL };
      await page.setContent(renderReportHtml(input(fullScan(), language, { branding })));
      const { violations } = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes[0].target]), []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      const broken = await page.evaluate(() => [...document.querySelectorAll("a[href^='#']")]
        .map((link) => link.getAttribute("href") ?? "").filter((href) => document.getElementById(href.slice(1)) === null));
      assert.deepEqual(broken, []);
    }));
  } finally {
    await browser.close();
  }
});
