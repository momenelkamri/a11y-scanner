import type { FailureComparison } from "./report-comparison.js";
import { html, type HtmlValue, SafeHtml } from "./html.js";
import { FOCUS_VISIBLE_RULE } from "./keyboard-check.js";
import { manualResults, type ManualCheck, type ManualStatus } from "./manual-check.js";
import { countByImpact, planRepairs, readContrast, readContrastObstacle, type Phase, type ReportModel, type RuleGroup } from "./report-model.js";
import { REPORT_TEXTS, WCAG_SOURCE, formatDate, type ReportTexts } from "./report-texts.js";
import { failureText } from "./rule-texts.js";
import type { Impact, Issue, PageRun } from "./scan-model.js";

const TOP_PRIORITIES = 5;
const PHASES: Phase[] = ["now", "next", "later"];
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
  /** What changed since an earlier scan, if there is one. */
  comparison?: FailureComparison;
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
main > section { margin-top: 72px; padding-top: 16px; border-top: 6px solid var(--brand); }
.part { margin: 0 0 4px; color: var(--soft); font-size: 14px; }
h2 { font-size: 30px; margin: 0 0 16px; }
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
.toc { margin-top: 48px; } .toc h2 { font-size: 21px; margin: 0 0 8px; }
.toc-parts { display: grid; grid-template-columns: 1fr 1fr; gap: 0 40px; } .toc h3 { font-size: 16px; margin: 8px 0; }
.conclusion { font-size: 22px; line-height: 1.4; }
.figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 0; margin: 24px 0; padding: 0; list-style: none; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.figures li { margin: 0; padding: 12px 12px 12px 0; } .figures strong { display: block; font-size: 44px; line-height: 1.1; margin-bottom: 4px; }
.notice { padding: 12px 16px; background: #fff6dd; border: 1px solid #b98900; max-width: none; }
.priorities th { font-weight: 700; } .priorities th:first-child { width: 27%; } .priorities th:nth-child(n+3) { width: 13%; } .cell-label { display: none; }
.plan { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin: 16px 0 24px; } .plan h4 { margin: 0 0 4px; padding-top: 8px; border-top: 3px solid var(--brand); font-size: 18px; }
.overview .kind th { padding-top: 20px; font-weight: 700; border-bottom-color: var(--ink); }
.badge { display: inline-block; white-space: nowrap; padding: 1px 10px; font-size: 14px; font-weight: 500; color: #fff; background: #44525c; }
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
  .cover h1 { font-size: 42px; margin-top: 48px; }
  .figures, .facts { grid-template-columns: 1fr 1fr; } .examples, .toc-parts, .plan { grid-template-columns: 1fr; }
  .priorities thead { display: none; } .priorities tr, .priorities th:first-child, .priorities td { display: block; width: auto; } .cell-label { display: inline; } .priorities th { border: 0; padding-bottom: 0; } .priorities td { border: 0; padding: 4px 0; } .priorities tr { padding: 8px 0; border-bottom: 1px solid var(--line); }
  .issue-body { grid-template-columns: 1fr; }
}
@media print {
  body { font-size: 10.5pt; line-height: 1.45; }
  main, .cover { max-width: none; padding: 0; } .skip, .end { display: none; }
  .cover { break-after: page; } .cover h1 { font-size: 46pt; margin-top: 56mm; }
  main > section { margin-top: 14mm; } h2 { font-size: 21pt; margin-bottom: 4mm; } h3 { font-size: 14pt; margin-top: 7mm; } #problems ~ .rule:first-of-type > h3 { margin-top: 6mm; } .rule > h3 { font-size: 16pt; margin-top: 9mm; } h4 { font-size: 10.5pt; margin-top: 4mm; } .facts { margin: 2.5mm 0 3mm; padding: 2mm 0; }
  p { max-width: 88ch; } .part, h2, h3, h4, h5, caption, .facts, .kind { break-after: avoid; } .keep { break-inside: avoid; } main > .new-page { break-before: page; margin-top: 0; } p, li { orphans: 3; widows: 3; }
  .figures, .notice, .plan, #about ~ ul { break-inside: avoid; } .figures { margin: 4mm 0; }
  #summary ~ h3 { margin-top: 6mm; }
  .issue { margin: 4mm 0; padding: 3.5mm; } .issue ul { padding-left: 16px; }
  .small, dt, .badge, .examples p, code, pre { font-size: 9pt; } .issue p, .issue ul, table { font-size: 9.5pt; }
  .conclusion { font-size: 14pt; } .issue img { max-height: 62mm; }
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
${input.model.notes.has(issue.id) && html`<p><strong>${t.reviewerNote}:</strong> ${input.model.notes.get(issue.id)}</p>`}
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
<div class="keep"><h3 id="${groupId(group)}">${group.text.title}</h3>
<dl class="facts">
<div><dt>${t.impactLabel}</dt><dd>${impactBadge(group.impact, t)}${group.outcome === "review" && html` <span class="badge verify">${t.toVerify}</span>`}</dd></div>
<div><dt>${t.effortLabel}</dt><dd>${t.effort[group.effort ?? "unknown"]}</dd></div>
<div><dt>${t.affectedPages}</dt><dd>${group.pageUrls.length} / ${scannedPages}</dd></div>
${group.criteria.length > 0 && html`<div><dt>${t.criterionLabel}</dt><dd>${group.criteria.map(({ id, level }) => `${id} (${t.level} ${level})`).join(", ")}</dd></div>`}
</dl>
<h4>${group.outcome === "review" ? t.solutionIfReal : t.solution}</h4><p>${group.text.fix}</p></div>
${group.example !== undefined && html`<div class="examples">
<div><p>${t.before}</p><pre><code>${group.example.before}</code></pre></div>
<div class="good"><p>${t.after}</p><pre><code>${group.example.after}</code></pre></div></div>`}
<h4>${group.outcome === "review" ? t.explanationIfReal : t.explanation}</h4><p>${group.text.explanation}</p>
${group.helpUrl !== undefined && html`<p class="small">${link(group.helpUrl, t.moreInfo)}</p>`}
<h4>${t.places(group.issues.length)}</h4>
${group.issues.slice(0, DETAILED_ISSUES).map((issue, index) => renderIssue(issue, index, input, t))}
${others.length > 0 && html`<h4>${t.otherPlaces}</h4><ul class="small">${others.slice(0, LISTED_ISSUES).map((issue) =>
    html`<li><code>${shorten(selectorOf(issue))}</code> <span class="soft">(${t.opensPage(new Set(issue.occurrences.map(({ pageUrl }) => pageUrl)).size)})</span></li>`)}</ul>`}
${omitted > 0 && html`<p class="small">${t.placesOmitted(omitted)}</p>`}
</section>`;
}

interface Section {
  id: string;
  title: string;
  content: HtmlValue;
  newPage: boolean;
}

function renderSection({ id, title, content, newPage }: Section, part: string): SafeHtml {
  return html`<section aria-labelledby="${id}"${newPage && html` class="new-page"`}><p class="part">${part}</p><h2 id="${id}">${title}</h2>${content}</section>`;
}

function countIssues(groups: RuleGroup[]): number {
  return groups.reduce((sum, { issues }) => sum + issues.length, 0);
}

function renderConclusion({ model, manual }: ReportInput, t: ReportTexts): SafeHtml {
  const { failures, reviews, scannedPages, unreliableRuns } = model;
  const unreliablePages = new Set(unreliableRuns.map(({ pageUrl }) => pageUrl)).size;
  const results = manualResults(manual, model.scan.issues);
  const countManual = (wanted: ManualStatus): number => results.filter(({ status }) => status === wanted).length;
  const [reviewCount, manualProblems, manualOpen] = [countIssues(reviews), countManual("problem"), countManual("not-checked")];
  return html`${scannedPages === 0
    ? html`<p class="notice">${t.noConclusion}</p>`
    : html`<p class="conclusion">${failures.length === 0 ? t.noProblems : t.conclusion(failures.length, countIssues(failures))}</p>`}
${failures.length > 0 && html`<ul class="figures">${countByImpact(failures).map(({ impact, count }) =>
    html`<li><strong>${count}</strong> ${impactBadge(impact, t)}</li>`)}</ul>`}
<ul>${scannedPages > 0 && html`<li>${t.pagesScanned(scannedPages)}</li>`}
${reviewCount > 0 && html`<li>${t.alsoReviews(reviewCount)} ${link("#reviews", t.reviews)}.</li>`}
${model.dismissed > 0 && html`<li>${t.dismissed(model.dismissed)}</li>`}
${manualProblems > 0 && html`<li><strong>${t.manualProblems(manualProblems)}</strong> ${link("#manual", t.manual)}.</li>`}
${manualOpen > 0 && html`<li>${t.manualOpen(manualOpen)} ${link("#manual", t.manual)}.</li>`}</ul>
${unreliableRuns.length > 0 && html`<p class="notice">${t.unreliableNotice(unreliablePages)} ${link("#unreliable", t.unreliableTitle)}.</p>`}
<p class="soft">${t.caveat} ${link("#disclaimer", t.disclaimerTitle)}.</p>`;
}

function renderComparison({ comparison, model }: ReportInput, t: ReportTexts): HtmlValue {
  if (comparison === undefined) {
    return undefined;
  }
  const { resolved, open, added, firstChecked, uncertain, previousDate, sameRules } = comparison;
  const list = (title: string, issues: Issue[]): HtmlValue => {
    const counts = new Map<string, number>();
    issues.forEach(({ ruleId }) => counts.set(ruleId, (counts.get(ruleId) ?? 0) + 1));
    return issues.length > 0 && html`<h4>${title}</h4><ul>${[...counts].map(([ruleId, count]) =>
      html`<li>${failureText(ruleId, model.language)?.title ?? ruleId} <span class="soft">(${t.elements(count)})</span></li>`)}</ul>`;
  };
  return html`<h3 id="comparison">${t.comparison}</h3><p>${t.comparisonIntro(formatDate(previousDate, model.language))}</p>
<ul class="figures"><li><strong>${resolved.length}</strong> ${t.resolved}</li><li><strong>${open.length}</strong> ${t.stillOpen}</li><li><strong>${added.length}</strong> ${t.added}</li>${firstChecked.length > 0 && html`<li><strong>${firstChecked.length}</strong> ${t.firstChecked}</li>`}${uncertain.length > 0 && html`<li><strong>${uncertain.length}</strong> ${t.uncertain}</li>`}</ul>
${list(t.resolved, resolved)}${list(t.added, added)}${list(t.firstChecked, firstChecked)}${list(t.uncertain, uncertain)}
${uncertain.length > 0 && html`<p>${t.uncertainExplanation}</p>`}
<p class="soft small">${t.comparisonCaveat}${!sameRules && ` ${t.otherRules}`}</p>`;
}

/** For readers who decide: no code, and links to the details for developers. */
function renderSummary(input: ReportInput, t: ReportTexts): SafeHtml {
  const { failures, scannedPages } = input.model;
  const top = failures.slice(0, TOP_PRIORITIES);
  const plan = planRepairs(failures);
  return html`${renderConclusion(input, t)}
${renderComparison(input, t)}
${failures.length > 0 && html`<h3 id="priorities">${t.priorities}</h3><p>${t.prioritiesIntro(top.length, failures.length)}</p>
<table class="priorities"><thead><tr>${t.priorityColumns.map((name) => html`<th scope="col">${name}</th>`)}</tr></thead><tbody>${top.map((group) =>
    html`<tr><th scope="row">${link(`#${groupId(group)}`, group.text.title)}<br><span class="question soft small">${t.onPages(group.pageUrls.length, scannedPages)}</span></th><td>${group.text.explanation}</td><td><span class="cell-label">${t.priorityColumns[2]}: </span>${impactBadge(group.impact, t)}</td><td><span class="cell-label">${t.priorityColumns[3]}: </span>${t.effort[group.effort ?? "unknown"]}</td></tr>`)}</tbody></table>
<h3 id="plan">${t.plan}</h3><div class="plan">${PHASES.map((phase) => html`<div><h4>${t.phases[phase].title}</h4><p class="soft small">${t.phases[phase].explanation}</p>${plan[phase].length === 0
    ? html`<p>${t.nothingHere}</p>`
    : html`<ul>${plan[phase].map((group) => html`<li>${link(`#${groupId(group)}`, group.text.title)}</li>`)}</ul>`}</div>`)}</div>`}
<h3 id="eaa">${t.eaaTitle}</h3>
${t.eaa.map((paragraph) => html`<p>${paragraph}</p>`)}
<p class="soft small">${t.eaaChecked} ${t.sources.map(({ label, url }, index) => html`${index > 0 && "; "}${link(url, label)}`)}.</p>`;
}

function renderOverview({ model }: ReportInput, t: ReportTexts): SafeHtml {
  const kinds: [title: string, groups: RuleGroup[]][] = [
    [t.problems, model.failures], [t.reviews, model.reviews], [t.bestPractices, model.bestPractices], [t.preview, model.wcag22],
  ];
  const filled = kinds.filter(([, groups]) => groups.length > 0);
  if (filled.length === 0) {
    return html`<p>${model.scannedPages === 0 ? t.noConclusion : t.noFindings}</p>`;
  }
  return html`<p>${t.overviewIntro}</p>
<table class="overview"><thead><tr>${t.overviewColumns.map((name) => html`<th scope="col">${name}</th>`)}</tr></thead>${filled.map(([title, groups]) =>
    html`<tbody><tr class="kind"><th scope="rowgroup" colspan="4">${title}</th></tr>${groups.map((group) =>
      html`<tr><th scope="row">${link(`#${groupId(group)}`, group.text.title)}<br><span class="soft small"><code>${group.ruleId}</code>${group.criteria.length > 0 && ` · WCAG ${group.criteria.map(({ id }) => id).join(", ")}`}</span></th><td>${impactBadge(group.impact, t)}</td><td>${t.effort[group.effort ?? "unknown"]}</td><td>${group.issues.length} <span class="soft">(${t.opensPage(group.pageUrls.length)})</span></td></tr>`)}</tbody>`)}</table>`;
}

export function hasManualResults(manual: ManualCheck): boolean {
  return manual.items.some(({ status }) => status !== "not-checked");
}

function renderManual(input: ReportInput, t: ReportTexts): SafeHtml {
  const { manual, model } = input;
  const { language } = model;
  const groups = [...model.failures, ...model.bestPractices, ...model.wcag22];
  const date = manual.checkedOn === "" ? "" : formatDate(manual.checkedOn, language);
  return html`<p>${t.manualIntro}</p>
${hasManualResults(manual)
    ? (manual.checkedBy !== "" || date !== "") && html`<p>${t.manualBy(manual.checkedBy, date)}</p>`
    : html`<p class="notice">${t.manualPending}</p>`}
<table><thead><tr>${t.manualColumns.map((name) => html`<th scope="col">${name}</th>`)}</tr></thead><tbody>
${manualResults(manual, model.scan.issues).map(({ item, status, notes, confirmedIds }) => {
    const related = groups.filter(({ issues }) => issues.some(({ id }) => confirmedIds.includes(id)));
    return html`<tr><th scope="row">${item[language].title}<br><span class="question">${item[language].check}<br><span class="soft small">WCAG ${item.criteria.join(", ")}</span></span></th>
<td>${t.manualStatus[status]}</td><td>${notes === "" && related.length === 0 && "–"}${notes !== "" && notes.split(/\n+/).map((line) => html`<p>${line}</p>`)}${related.map((group) =>
      html`<p>${t.manualRelated} ${link(`#${groupId(group)}`, group.text.title)}.</p>`)}</td></tr>`;
  })}</tbody></table>`;
}

function runSummary(runs: PageRun[], t: ReportTexts): HtmlValue {
  return runs.map((run) => {
    const status = run.status === "ok" ? t.pageScanned : html`<strong>${t.pageUnreliable}</strong>`;
    return html`<div>${run.state.id !== "default" && `${run.state.label}: `}${status}</div>`;
  });
}

/** One row per page, opened menu, modal or flow step and reason, naming every screen it applies to. */
function combineRuns(model: ReportModel, t: ReportTexts): { page: string; screens: string[]; reason: string }[] {
  const rows = new Map<string, { page: string; screens: string[]; reason: string }>();
  for (const { pageUrl, run } of model.unreliableRuns) {
    // The stored detail is Dutch, so the English report only has the reason.
    const reason = model.language === "nl" ? run.detail : t.reasons[run.reason];
    const page = `${pageName(pageUrl)}${run.state.id === "default" ? "" : ` (${run.state.label})`}`;
    const key = `${page}\n${reason}`;
    const row = rows.get(key) ?? { page, screens: [], reason };
    row.screens.push(t.viewport[run.viewport.id]);
    rows.set(key, row);
  }
  return [...rows.values()];
}

function renderPages(input: ReportInput, t: ReportTexts): SafeHtml {
  const { model } = input;
  const { scan, unreliableRuns } = model;
  const cookiePages = scan.pages.filter(({ runs }) => runs.some(({ cookieBanner }) => cookieBanner === "not-accepted")).length;
  return html`<p>${t.pagesIntro(scan.pages.length, scan.crawl.skippedPages)}${scan.crawl.onlyNamed && ` ${t.onlyNamed}`}</p>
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
  const { scan } = input.model;
  const { axeVersion, browserVersion, version } = scan.tool;
  return html`<h3 id="disclaimer">${t.disclaimerTitle}</h3><p>${t.disclaimer}</p>
<h3>${t.limitsTitle}</h3><ul>${t.limits.map((line) => html`<li>${line}</li>`)}</ul>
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
  const subjects: [id: string, title: string][] = [
    ...(input.comparison === undefined ? [] : [["comparison", t.comparison]] satisfies [string, string][]),
    ...(model.failures.length === 0 ? [] : [["priorities", t.priorities], ["plan", t.plan]] satisfies [string, string][]),
    ["eaa", t.eaaTitle],
  ];
  const parts: { title: string; sections: Section[]; subjects?: [id: string, title: string][] }[] = [
    { title: t.partBusiness, sections: [{ id: "summary", title: t.summary, content: renderSummary(input, t), newPage: true }], subjects },
    {
      title: t.partDevelopers,
      sections: [
        { id: "overview", title: t.overview, content: renderOverview(input, t), newPage: true },
        { id: "problems", title: t.problems, content: groups(model.failures, t.problemsIntro, model.scannedPages === 0 ? t.noConclusion : t.noProblems), newPage: true },
        { id: "reviews", title: t.reviews, content: groups(model.reviews, t.reviewsIntro, t.noReviews), newPage: model.reviews.length > 0 },
        { id: "manual", title: t.manual, content: renderManual(input, t), newPage: true },
        { id: "best-practices", title: t.bestPractices, content: groups(model.bestPractices, t.bestPracticesIntro, t.noBestPractices), newPage: model.bestPractices.length > 0 },
        { id: "preview", title: t.preview, content: groups(model.wcag22, t.previewIntro, t.noPreview), newPage: false },
        { id: "pages", title: t.pages, content: renderPages(input, t), newPage: true },
        { id: "about", title: t.about, content: renderAbout(input, t), newPage: true },
      ],
    },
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
<nav class="toc" aria-labelledby="toc"><h2 id="toc">${t.contents}</h2><div class="toc-parts">${parts.map(({ title, sections, subjects: extra = [] }) => html`<div><h3>${title}</h3><ul>${[...sections.map((section) => [section.id, section.title]), ...extra].map(([id, label]) => html`<li>${link(`#${id}`, label)}</li>`)}</ul></div>`)}</div></nav>
</div>
<main id="content" tabindex="-1">
${parts.map(({ title, sections }) => sections.map((section) => renderSection(section, title)))}
<div class="end"></div>
</main>
</body>
</html>
`.toString();
}
