import { html, type HtmlValue, SafeHtml } from "./html.js";
import { FOCUS_VISIBLE_RULE } from "./keyboard-check.js";
import { MANUAL_CHECK_ITEMS, type ManualCheck } from "./manual-check.js";
import { readContrast, readContrastObstacle, type ReportModel, type RuleGroup } from "./report-model.js";
import { REPORT_TEXTS, WCAG_SOURCE, formatDate, type ReportTexts } from "./report-texts.js";
import type { Impact, Issue, PageRun } from "./scan-model.js";

const TOP_PRIORITIES = 5;
/** Elements shown with screenshot and code; the others go in a short list. */
const DETAILED_ISSUES = 4;
const LISTED_ISSUES = 25;
const LISTED_PAGES = 4;
const MAX_SNIPPET_LENGTH = 320;
const DEFAULT_COLOR = "#0b4f6c";

export interface ReportBranding {
  clientName?: string;
  companyName?: string;
  color?: string;
  /** The logo as a data: address. */
  logo?: string;
}

export interface ReportInput {
  model: ReportModel;
  manual: ManualCheck;
  branding: ReportBranding;
  /** Screenshots as data: addresses, by issue id. */
  screenshots: ReadonlyMap<string, string>;
}

type Rgb = [number, number, number];

function parseColor(color: string): Rgb {
  return [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16)) as Rgb;
}

function contrastWithWhite(color: Rgb): number {
  const [red, green, blue] = color.map((value) => {
    const share = value / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05);
}

/** Darkens a brand colour until text in it, or white text on it, is readable. */
export function readableColor(color: string): string {
  let rgb = parseColor(color);
  // Above the required 4.5, because the text also appears on light grey.
  while (contrastWithWhite(rgb) < 5.2) {
    rgb = rgb.map((value) => Math.floor(value * 0.95)) as Rgb;
  }
  return `#${rgb.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function styles(color: string): SafeHtml {
  // The colour is checked by the configuration schema and rebuilt above, so
  // nothing from outside ends up in this style sheet.
  return new SafeHtml(`
:root { --brand: ${readableColor(color)}; --ink: #1b2329; --soft: #4c5860; --line: #cfd6da; --paper: #f4f6f7; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; color: var(--ink); background: #fff; font: 16px/1.55 Ubuntu, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; overflow-wrap: anywhere; }
main, .cover { max-width: 860px; margin: 0 auto; padding: 0 24px; }
a { color: var(--brand); text-decoration: underline; }
a:focus-visible { outline: 3px solid var(--brand); outline-offset: 2px; }
.skip { position: absolute; left: -9999px; } .skip:focus { left: 16px; top: 16px; padding: 8px 16px; background: #fff; }
h1, h2, h3, h4 { line-height: 1.2; margin: 0; text-wrap: balance; }
h2 { font-size: 30px; margin: 72px 0 16px; padding-top: 16px; border-top: 6px solid var(--brand); }
h3 { font-size: 21px; margin: 32px 0 8px; }
h4 { font-size: 16px; margin: 20px 0 4px; }
p { margin: 0 0 12px; max-width: 70ch; }
ul, ol { margin: 0 0 12px; padding-left: 22px; } li { margin-bottom: 4px; }
.soft { color: var(--soft); } .small { font-size: 14px; }
.cover { padding-top: 32px; }
.cover header { min-height: 80px; display: flex; align-items: center; }
.logo { max-height: 80px; max-width: 260px; }
.company { font-size: 20px; font-weight: 700; }
.cover h1 { font-size: 60px; letter-spacing: -0.02em; margin: 88px 0 12px; }
.cover .site { font-size: 24px; color: var(--brand); margin-bottom: 56px; }
dl { margin: 0; } dt { color: var(--soft); font-size: 14px; } dd { margin: 0 0 12px; font-weight: 500; }
.cover dl { border-left: 6px solid var(--brand); padding-left: 20px; }
.toc { margin-top: 48px; } .toc h2 { font-size: 21px; margin: 0 0 8px; padding: 0; border: 0; }
.toc ol { columns: 2; column-gap: 40px; }
.score { display: flex; gap: 32px; align-items: center; margin: 24px 0; }
.score-value { flex: none; width: 190px; padding: 20px; color: #fff; background: var(--brand); }
.score-value strong { display: block; font-size: 72px; line-height: 1; letter-spacing: -0.03em; }
.score-value span { display: block; font-size: 15px; }
.score-text p:first-child { font-size: 20px; line-height: 1.4; }
.figures { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0; margin: 24px 0; padding: 0; list-style: none; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.figures li { margin: 0; padding: 12px 12px 12px 0; } .figures strong { display: block; font-size: 30px; line-height: 1.2; }
.notice { padding: 12px 16px; background: #fff6dd; border: 1px solid #b98900; max-width: none; }
.priorities { list-style: none; padding: 0; counter-reset: priority; }
.priorities li { counter-increment: priority; position: relative; padding: 12px 0 12px 48px; margin: 0; border-bottom: 1px solid var(--line); break-inside: avoid; }
.priorities li::before { content: counter(priority) / ""; position: absolute; left: 0; top: 8px; font-size: 28px; font-weight: 700; color: var(--brand); }
.priorities p { margin: 2px 0 0; }
.badge { display: inline-block; padding: 1px 10px; font-size: 14px; font-weight: 500; color: #fff; background: #44525c; }
.badge.critical { background: #8c1c1c; } .badge.serious { background: #9a4300; } .badge.moderate { background: #6a5600; } .badge.verify { color: var(--ink); background: #fff; outline: 1px solid var(--ink); outline-offset: -1px; }
.rule { margin: 0 0 40px; } .rule > h3 { font-size: 24px; margin-top: 40px; }
.facts { display: grid; grid-template-columns: repeat(4, auto); gap: 4px 24px; margin: 12px 0 16px; padding: 12px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.facts dd { margin: 0; }
.examples { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin: 12px 0; break-inside: avoid; }
.examples p { margin: 0 0 4px; font-size: 14px; font-weight: 700; }
code, pre { font-family: "Ubuntu Mono", Consolas, "Liberation Mono", monospace; font-size: 14px; }
pre { margin: 0; padding: 10px 12px; white-space: pre-wrap; background: var(--paper); border-left: 4px solid #8c1c1c; }
.examples .good pre { border-color: #1c6b3a; } .snippet pre { border-color: var(--line); } .snippet { margin-top: 4px; } .issue-body { margin-bottom: 12px; }
.issue { margin: 16px 0; padding: 16px; border: 1px solid var(--line); break-inside: avoid; }
.issue-body { display: grid; grid-template-columns: 58% 1fr; gap: 16px; align-items: start; }
.issue img { display: block; max-width: 100%; max-height: 380px; margin: 0; border: 1px solid var(--line); }
.issue h5 { margin: 0 0 8px; font-size: 16px; } .issue p, .issue ul { font-size: 15px; margin-bottom: 8px; }
table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 15px; }
caption { text-align: left; font-weight: 700; padding-bottom: 8px; }
th, td { text-align: left; vertical-align: top; padding: 8px 12px 8px 0; border-bottom: 1px solid var(--line); } thead th { border-bottom: 2px solid var(--ink); }
tbody th { font-weight: 500; } .question { font-weight: 400; } tr { break-inside: avoid; } .number { text-align: right; padding-right: 0; }
.end { height: 64px; }
@media (max-width: 640px) {
  .cover h1 { font-size: 42px; margin-top: 48px; } .score { display: block; } .score-value { margin-bottom: 16px; }
  .figures, .facts { grid-template-columns: 1fr 1fr; } .examples { grid-template-columns: 1fr; } .toc ol { columns: 1; }
  .issue-body { grid-template-columns: 1fr; }
}
@media print {
  body { font-size: 10.5pt; line-height: 1.45; }
  main, .cover { max-width: none; padding: 0; } .skip, .end { display: none; }
  .cover { break-after: page; } .cover h1 { font-size: 46pt; margin-top: 56mm; }
  h2 { font-size: 21pt; margin-top: 14mm; } h3 { font-size: 14pt; margin-top: 7mm; } #problems ~ .rule:first-of-type > h3 { margin-top: 6mm; } .rule > h3 { font-size: 16pt; margin-top: 9mm; } h4 { font-size: 10.5pt; margin-top: 4mm; } .facts { margin: 2.5mm 0 3mm; padding: 2mm 0; }
  p { max-width: 88ch; } h2, h3, h4, h5, caption, .facts { break-after: avoid; } .new-page { break-before: page; margin-top: 0; } p, li { orphans: 3; widows: 3; }
  .score, .figures, .notice, #about ~ ul { break-inside: avoid; } .score, .figures { margin: 5mm 0; }
  .priorities li { padding: 2.2mm 0 2.2mm 12mm; } .priorities li::before { top: 1.6mm; font-size: 18pt; } #summary ~ h3 { margin-top: 6mm; }
  .issue { margin: 4mm 0; padding: 3.5mm; } .issue ul { padding-left: 16px; }
  .small, dt, .badge, .examples p, code, pre { font-size: 9pt; } .issue p, .issue ul, table { font-size: 9.5pt; }
  .score-text p:first-child { font-size: 13pt; } .issue img { max-height: 62mm; }
}
`);
}

function pageName(address: string): string {
  const { pathname, search } = new URL(address);
  return pathname + search;
}

function impactKey(impact: Impact | null): Impact | "unknown" {
  return impact ?? "unknown";
}

function shorten(text: string): string {
  return text.length > MAX_SNIPPET_LENGTH ? `${text.slice(0, MAX_SNIPPET_LENGTH)}…` : text;
}

function impactBadge(impact: Impact | null, t: ReportTexts): SafeHtml {
  return html`<span class="badge ${impactKey(impact)}">${t.impact[impactKey(impact)]}</span>`;
}

function link(url: string, label: string): SafeHtml {
  return html`<a href="${url}">${label}</a>`;
}

/** Pages on which an issue was found, with the screen and opened menu or modal. */
function occurrenceList(issue: Issue, model: ReportModel, t: ReportTexts): SafeHtml {
  const labels = new Map<string, string>();
  for (const { runs } of model.scan.pages) {
    for (const { state } of runs) {
      labels.set(state.id, state.label);
    }
  }
  const pages = new Map<string, { viewports: Set<string>; states: Set<string> }>();
  for (const { pageUrl, viewportId, stateId } of issue.occurrences) {
    const places = pages.get(pageUrl) ?? { viewports: new Set(), states: new Set() };
    places.viewports.add(t.viewport[viewportId]);
    if (stateId !== "default") {
      places.states.add(labels.get(stateId) ?? stateId);
    }
    pages.set(pageUrl, places);
  }
  const entries = [...pages];
  const rest = entries.length - LISTED_PAGES;
  return html`<ul>${entries.slice(0, LISTED_PAGES).map(([url, { viewports, states }]) =>
    html`<li>${pageName(url)} <span class="soft">(${[[...viewports].join(", "), ...states].join(" · ")})</span></li>`)}${rest > 0 && html`<li>${t.pagesOmitted(rest)}</li>`}</ul>`;
}

function measurement(issue: Issue, t: ReportTexts): HtmlValue {
  const { summary } = issue.occurrences[0].node;
  if (issue.ruleId === FOCUS_VISIBLE_RULE) {
    return html`<p>${t.focusBehind}</p>`;
  }
  if (issue.source === "keyboard" || summary === "") {
    return undefined;
  }
  const contrast = readContrast(summary);
  if (contrast !== undefined) {
    return html`<p>${t.contrast(contrast.ratio, contrast.expected, contrast.foreground, contrast.background)}</p>`;
  }
  const obstacle = readContrastObstacle(summary);
  if (issue.ruleId === "color-contrast" && obstacle !== undefined) {
    return html`<p>${t.contrastObstacle[obstacle]}</p>`;
  }
  // Only these messages add something to the explanation of the rule.
  return issue.ruleId.startsWith("aria-") || issue.outcome === "review"
    ? html`<p class="small"><strong>${t.axeMessage}:</strong> <span lang="en">${shorten(summary)}</span></p>`
    : undefined;
}

function renderIssue(issue: Issue, index: number, input: ReportInput, t: ReportTexts): SafeHtml {
  const screenshot = input.screenshots.get(issue.id);
  return html`<div class="issue">
<h5>${index + 1}. <code>${shorten(selectorOf(issue))}</code></h5>
<div class="issue-body">
${screenshot === undefined
    ? html`<p class="soft">${t.noScreenshot}</p>`
    : html`<img src="${screenshot}" alt="${t.screenshotAlt}">`}
<div>${measurement(issue, t)}
<p><strong>${t.foundOn}</strong></p>${occurrenceList(issue, input.model, t)}
<p class="soft small">${t.reference}: ${issue.id}</p></div></div>
<p><strong>${t.element}</strong></p><div class="snippet"><pre><code>${shorten(issue.occurrences[0].node.html)}</code></pre></div>
</div>`;
}

function selectorOf(issue: Issue): string {
  return issue.occurrences[0].node.target.flat().join(" ");
}

function groupId(group: RuleGroup): string {
  return `${group.outcome}-${group.ruleId}`;
}

function renderGroup(group: RuleGroup, input: ReportInput, t: ReportTexts): SafeHtml {
  const { scannedPages } = input.model;
  const others = group.issues.slice(DETAILED_ISSUES);
  const omitted = others.length - LISTED_ISSUES;
  return html`<section class="rule">
<h3 id="${groupId(group)}">${group.text.title}</h3>
<dl class="facts">
<div><dt>${t.impactLabel}</dt><dd>${impactBadge(group.impact, t)}${group.outcome === "review" && html` <span class="badge verify">${t.toVerify}</span>`}</dd></div>
<div><dt>${t.effortLabel}</dt><dd>${t.effort[group.effort ?? "unknown"]}</dd></div>
<div><dt>${t.affectedPages}</dt><dd>${group.pageUrls.length} / ${scannedPages}</dd></div>
${group.criteria.length > 0 && html`<div><dt>${t.criterionLabel}</dt><dd>${group.criteria.map(({ id, level }) => `${id} (${t.level} ${level})`).join(", ")}</dd></div>`}
</dl>
<h4>${group.outcome === "review" ? t.explanationIfReal : t.explanation}</h4><p>${group.text.explanation}</p>
<h4>${group.outcome === "review" ? t.solutionIfReal : t.solution}</h4><p>${group.text.fix}</p>
${group.example !== undefined && html`<div class="examples">
<div><p>${t.before}</p><pre><code>${group.example.before}</code></pre></div>
<div class="good"><p>${t.after}</p><pre><code>${group.example.after}</code></pre></div></div>`}
${group.helpUrl !== undefined && html`<p class="small">${link(group.helpUrl, t.moreInfo)}</p>`}
<h4>${t.places(group.issues.length)}</h4>
${group.issues.slice(0, DETAILED_ISSUES).map((issue, index) => renderIssue(issue, index, input, t))}
${others.length > 0 && html`<h4>${t.otherPlaces}</h4><ul class="small">${others.slice(0, LISTED_ISSUES).map((issue) =>
    html`<li><code>${shorten(selectorOf(issue))}</code> <span class="soft">(${t.opensPage(new Set(issue.occurrences.map(({ pageUrl }) => pageUrl)).size)})</span></li>`)}</ul>`}
${omitted > 0 && html`<p class="small">${t.placesOmitted(omitted)}</p>`}
</section>`;
}

function section(id: string, title: string, content: HtmlValue, newPage = false): SafeHtml {
  return html`<section aria-labelledby="${id}"><h2 id="${id}"${newPage && html` class="new-page"`}>${title}</h2>${content}</section>`;
}

function renderSummary(input: ReportInput, t: ReportTexts): SafeHtml {
  const { model } = input;
  const { score, failures, scannedPages, unreliableRuns } = model;
  const unreliablePages = new Set(unreliableRuns.map(({ pageUrl }) => pageUrl)).size;
  const figures: [number, string][] = [
    [failures.length, t.figures.problems],
    [model.reviews.reduce((sum, { issues }) => sum + issues.length, 0), t.figures.reviews],
    [scannedPages, t.figures.pages],
    [unreliablePages, t.figures.unreliable],
  ];
  return html`${score.value === null
    ? html`<p class="notice">${t.noScore}</p>`
    : html`<div class="score"><p class="score-value"><span>${t.scoreLabel}</span><strong>${score.value}</strong><span>${t.scoreOutOf}</span></p>
<div class="score-text"><p>${t.scoreMeaning(score.value)}</p><p class="soft">${t.scoreCaveat} ${link("#score", t.scoreTitle)}.</p></div></div>`}
<ul class="figures">${figures.map(([value, label]) => html`<li><strong>${value}</strong> ${label}</li>`)}</ul>
${unreliableRuns.length > 0 && html`<p class="notice">${t.unreliableNotice(unreliablePages)} ${link("#unreliable", t.unreliableTitle)}.</p>`}
<h3>${t.priorities}</h3>
${failures.length === 0
    ? score.value !== null && html`<p>${t.noProblems}</p>`
    : html`<p>${t.prioritiesIntro}</p><ol class="priorities" role="list">${failures.slice(0, TOP_PRIORITIES).map((group) =>
      html`<li>${impactBadge(group.impact, t)} <strong>${link(`#${groupId(group)}`, group.text.title)}</strong> <span class="soft">${t.onPages(group.pageUrls.length, scannedPages)}</span><p>${group.text.explanation}</p></li>`)}</ol>`}
<h3>${t.eaaTitle}</h3>
${t.eaa.map((paragraph) => html`<p>${paragraph}</p>`)}
<p class="soft small">${t.eaaChecked}</p><ul class="small">${t.sources.map(({ label, url }) => html`<li>${link(url, label)}</li>`)}</ul>`;
}

export function hasManualResults(manual: ManualCheck): boolean {
  return manual.items.some(({ status }) => status !== "not-checked");
}

function renderManual(input: ReportInput, t: ReportTexts): SafeHtml {
  const { manual, model: { language } } = input;
  const date = manual.checkedOn === "" ? "" : formatDate(manual.checkedOn, language);
  const results = new Map(manual.items.map((item) => [item.id, item]));
  return html`<p>${t.manualIntro}</p>
${hasManualResults(manual)
    ? (manual.checkedBy !== "" || date !== "") && html`<p>${t.manualBy(manual.checkedBy, date)}</p>`
    : html`<p class="notice">${t.manualPending}</p>`}
<table><thead><tr>${t.manualColumns.map((name) => html`<th scope="col">${name}</th>`)}</tr></thead><tbody>
${MANUAL_CHECK_ITEMS.map((item) => {
    const result = results.get(item.id);
    return html`<tr><th scope="row">${item[language].title}<br><span class="question">${item[language].check}<br><span class="soft small">WCAG ${item.criteria.join(", ")}</span></span></th>
<td>${t.manualStatus[result?.status ?? "not-checked"]}</td><td>${(result?.notes ?? "") === "" ? "–" : result?.notes.split(/\n+/).map((line) => html`<p>${line}</p>`)}</td></tr>`;
  })}</tbody></table>`;
}

function runSummary(runs: PageRun[], t: ReportTexts): HtmlValue {
  return runs.map((run) => {
    const status = run.status === "ok" ? t.pageScanned : html`<strong>${t.pageUnreliable}</strong>`;
    return html`<div>${run.state.id !== "default" && `${run.state.label}: `}${status}</div>`;
  });
}

/** One row per page and reason, naming every screen it applies to. */
function combineRuns(model: ReportModel, t: ReportTexts): { page: string; screens: string[]; reason: string }[] {
  const rows = new Map<string, { page: string; screens: string[]; reason: string }>();
  for (const { pageUrl, run } of model.unreliableRuns) {
    // The stored detail is Dutch, so the English report only has the reason.
    const reason = model.language === "nl" ? run.detail : t.reasons[run.reason];
    const key = `${pageUrl}\n${reason}`;
    const row = rows.get(key) ?? { page: pageName(pageUrl), screens: [], reason };
    row.screens.push(t.viewport[run.viewport.id]);
    rows.set(key, row);
  }
  return [...rows.values()];
}

function renderPages(input: ReportInput, t: ReportTexts): SafeHtml {
  const { model } = input;
  const { scan, unreliableRuns } = model;
  const cookiePages = scan.pages.filter(({ runs }) => runs.some(({ cookieBanner }) => cookieBanner === "not-accepted")).length;
  return html`<p>${t.pagesIntro(scan.pages.length, scan.crawl.skippedPages)}</p>
${cookiePages > 0 && html`<p class="notice">${t.cookiesNotAccepted(cookiePages)}</p>`}
<table><thead><tr>${t.pagesColumns.map((name) => html`<th scope="col">${name}</th>`)}</tr></thead><tbody>${scan.pages.map(({ url, runs }) =>
    html`<tr><th scope="row">${pageName(url)}</th>${(["desktop", "mobile"] as const).map((id) =>
      html`<td>${runSummary(runs.filter(({ viewport }) => viewport.id === id), t)}</td>`)}</tr>`)}</tbody></table>
<h3 id="unreliable">${t.unreliableTitle}</h3>
${unreliableRuns.length === 0
    ? html`<p>${t.noUnreliable}</p>`
    : html`<p>${t.unreliableIntro}</p><table><thead><tr>${t.unreliableColumns.map((name) => html`<th scope="col">${name}</th>`)}</tr></thead><tbody>${combineRuns(model, t).map(({ page, screens, reason }) =>
      html`<tr><th scope="row">${page}</th><td>${screens.join(", ")}</td><td>${reason}</td></tr>`)}</tbody></table>`}`;
}

function renderAbout(input: ReportInput, t: ReportTexts): SafeHtml {
  const { score, scan, language } = input.model;
  const number = (value: number): string => value.toLocaleString(language === "nl" ? "nl-NL" : "en-GB");
  const { axeVersion, browserVersion, version } = scan.tool;
  return html`<h3>${t.disclaimerTitle}</h3><p>${t.disclaimer}</p>
<h3>${t.limitsTitle}</h3><ul>${t.limits.map((line) => html`<li>${line}</li>`)}</ul>
<h3 id="score">${t.scoreTitle}</h3>
${t.scoreExplanation.map((paragraph) => html`<p>${paragraph}</p>`)}
${score.deductions.length === 0
    ? html`<p>${t.noDeductions}</p>`
    : html`<table><thead><tr>${t.scoreColumns.map((name, index) => html`<th scope="col"${index === 3 && html` class="number"`}>${name}</th>`)}</tr></thead><tbody>
${score.deductions.map(({ group, widespread, points }) => html`<tr><th scope="row">${group.text.title}</th><td>${t.impact[impactKey(group.impact)]}</td><td>${widespread ? t.yes : t.no}</td><td class="number">${number(points)}</td></tr>`)}
<tr><th scope="row" colspan="3"><strong>${t.scoreResult}</strong></th><td class="number"><strong>${score.value ?? "–"}</strong></td></tr></tbody></table>`}
<h3>${t.methodTitle}</h3><ul>${t.method.map((line) => html`<li>${line}</li>`)}</ul>
<p class="small soft">${t.tools}: axe-core ${axeVersion}, Chromium ${browserVersion}, ${scan.tool.name} ${version}. ${link(WCAG_SOURCE.url, WCAG_SOURCE.label)}.</p>`;
}

export function reportTitle({ model, branding }: Pick<ReportInput, "model" | "branding">): string {
  const site = new URL(model.scan.startUrl).host;
  return `${REPORT_TEXTS[model.language].documentTitle} - ${branding.clientName ?? site}`;
}

/** A standalone page: images and styles are inside, and nothing is loaded. */
export function renderReportHtml(input: ReportInput): string {
  const { model, branding } = input;
  const t = REPORT_TEXTS[model.language];
  const groups = (list: RuleGroup[], intro: string, none: string): HtmlValue =>
    list.length === 0 ? html`<p>${none}</p>` : [html`<p>${intro}</p>`, list.map((group) => renderGroup(group, input, t))];
  const sections: [id: string, title: string, content: HtmlValue, newPage: boolean][] = [
    ["summary", t.summary, renderSummary(input, t), true],
    ["problems", t.problems, groups(model.failures, t.problemsIntro, model.score.value === null ? t.noScore : t.noProblems), true],
    ["reviews", t.reviews, groups(model.reviews, t.reviewsIntro, t.noReviews), true],
    ["manual", t.manual, renderManual(input, t), true],
    ["best-practices", t.bestPractices, groups(model.bestPractices, t.bestPracticesIntro, t.noBestPractices), true],
    ["preview", t.preview, groups(model.wcag22, t.previewIntro, t.noPreview), false],
    ["pages", t.pages, renderPages(input, t), true],
    ["about", t.about, renderAbout(input, t), true],
  ];
  const company = branding.companyName;
  return html`<!doctype html>
<html lang="${model.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${reportTitle(input)}</title>
<style>${styles(branding.color ?? DEFAULT_COLOR)}</style>
</head>
<body>
<a class="skip" href="#content">${t.skipToContent}</a>
<div class="cover">
<header>${branding.logo !== undefined
    ? html`<img class="logo" src="${branding.logo}" alt="${company ?? "Logo"}">`
    : company !== undefined && html`<p class="company">${company}</p>`}</header>
<div role="region" aria-labelledby="title">
<h1 id="title">${t.documentTitle}</h1>
<p class="site">${new URL(model.scan.startUrl).host}</p>
<dl>${branding.clientName !== undefined && html`<div><dt>${t.client}</dt><dd>${branding.clientName}</dd></div>`}
<div><dt>${t.website}</dt><dd>${model.scan.startUrl}</dd></div>
<div><dt>${t.scanDate}</dt><dd>${formatDate(model.scan.startedAt, model.language)}</dd></div>
${company !== undefined && html`<div><dt>${t.madeBy}</dt><dd>${company}</dd></div>`}</dl>
</div>
<nav class="toc" aria-labelledby="toc"><h2 id="toc">${t.contents}</h2><ol>${sections.map(([id, title]) => html`<li>${link(`#${id}`, title)}</li>`)}</ol></nav>
</div>
<main id="content" tabindex="-1">
${sections.map(([id, title, content, newPage]) => section(id, title, content, newPage))}
<div class="end"></div>
</main>
</body>
</html>
`.toString();
}
