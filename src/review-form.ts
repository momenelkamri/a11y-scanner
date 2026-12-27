import { SafeHtml, html, type HtmlValue } from "./html.js";
import { MANUAL_CHECK_ITEMS, correctionNotices, manualResults, type ManualCheck, type ManualStatus, type Verdict } from "./manual-check.js";
import type { ReportModel, RuleGroup } from "./report-model.js";
import { REPORT_TEXTS } from "./report-texts.js";
import type { Issue } from "./scan-model.js";

const STATUSES: ManualStatus[] = ["not-checked", "ok", "problem", "not-applicable"];
const SHOWN_PAGES = 3;

export interface FormError {
  /** Id of the field to correct. */
  field: string;
  message: string;
}

export interface ReviewForm {
  /** Built without judgements, so dismissed issues can be brought back. */
  model: ReportModel;
  manual: ManualCheck;
  /** The manual check of the scan before this one. */
  previousManual?: ManualCheck;
  /** Pages worth testing by hand. */
  keyPages: string[];
  clientName: string;
  today: string;
  token: string;
  errors: FormError[];
  saved: boolean;
}

const STYLES = new SafeHtml(`
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 900px; padding: 24px 24px 120px; font: 17px/1.5 system-ui, sans-serif; color: #1b2329; background: #fff; overflow-wrap: anywhere; }
h1, h2, h3 { line-height: 1.25; } h2 { margin-top: 48px; padding-top: 16px; border-top: 4px solid #0b4f6c; }
a { color: #0b4f6c; } :focus-visible { outline: 3px solid #0b4f6c; outline-offset: 2px; }
fieldset, .group { margin: 0 0 20px; padding: 16px; border: 1px solid #6b7780; border-radius: 6px; } legend { font-weight: 700; padding: 0 6px; }
.issue { padding: 16px 0; border-top: 1px solid #cfd6da; } .issue img { display: block; max-width: 100%; max-height: 320px; border: 1px solid #cfd6da; margin: 8px 0; }
label { display: block; font-weight: 600; margin: 12px 0 4px; } .choices label { display: inline-block; font-weight: 400; margin: 4px 20px 4px 0; }
input[type=text], input[type=date], textarea, select { font: inherit; width: 100%; max-width: 640px; padding: 8px; border: 1px solid #4c5860; border-radius: 4px; background: #fff; color: inherit; }
input[type=radio] { width: 20px; height: 20px; vertical-align: -4px; }
code { font: 15px ui-monospace, Consolas, monospace; } .soft { color: #4c5860; } summary { cursor: pointer; padding: 8px 0; font-weight: 600; }
.message { padding: 12px 16px; border-left: 6px solid #1c6b3a; background: #eef7f0; } .message.wrong { border-color: #8c1c1c; background: #fbeeee; }
.bar { position: fixed; inset: auto 0 0; padding: 12px 24px; background: #fff; border-top: 1px solid #6b7780; text-align: center; }
html { scroll-padding-bottom: 100px; }
button { font: inherit; font-weight: 700; padding: 10px 24px; color: #fff; background: #0b4f6c; border: 0; border-radius: 4px; cursor: pointer; }`);

export function groupKey({ ruleId, outcome }: Pick<RuleGroup, "ruleId" | "outcome">): string {
  return `${outcome}-${ruleId}`;
}

/** Only links to web addresses, because the scan file may come from elsewhere. */
function pageLink(url: string): HtmlValue {
  return /^https?:\/\//.test(url) ? html`<a href="${url}" target="_blank" rel="noreferrer">${url}</a>` : url;
}

function renderIssue(issue: Issue, index: number, form: ReviewForm): SafeHtml {
  const judged = form.manual.findings.find(({ id }) => id === issue.id);
  const isDoubt = issue.outcome === "review";
  const options: [value: Verdict | "", label: string][] = isDoubt
    ? [["", "Nog niet beoordeeld"], ["confirmed", "Echt een probleem"], ["dismissed", "Geen probleem"]]
    : [["", "Klopt"], ["dismissed", "Geen probleem, weglaten"]];
  const pages = [...new Set(issue.occurrences.map(({ pageUrl }) => pageUrl))];
  const [{ node, viewportId }] = issue.occurrences;
  const verdict = !isDoubt && judged?.verdict === "confirmed" ? "" : judged?.verdict ?? "";
  return html`<div class="issue" role="group" aria-labelledby="issue-${issue.id}">
<p id="issue-${issue.id}"><strong>${index + 1}.</strong> <code>${node.target.flat().join(" ")}</code></p>
${issue.screenshot !== null && html`<img src="/${issue.screenshot}" loading="lazy" alt="Schermafbeelding van onderdeel ${index + 1}, met een roze kader eromheen">`}
<p class="soft">${viewportId === "mobile" ? "Telefoon" : "Computer"}: ${pages.slice(0, SHOWN_PAGES).map((url, number) => [number > 0 && ", ", pageLink(url)])}${pages.length > SHOWN_PAGES && ` en nog ${pages.length - SHOWN_PAGES}`}</p>
<div class="choices" role="radiogroup" aria-label="Beoordeling van onderdeel ${index + 1}">${options.map(([value, label]) =>
    html`<label><input type="radio" name="verdict:${issue.id}" value="${value}"${verdict === value && html` checked`}> ${label}</label>`)}</div>
<label for="note-${issue.id}">Toelichting voor de klant (mag leeg)</label>
<input type="text" id="note-${issue.id}" name="note:${issue.id}" value="${judged?.notes ?? ""}">
</div>`;
}

function renderGroup(group: RuleGroup, form: ReviewForm): SafeHtml {
  const isDoubt = group.outcome === "review";
  const key = groupKey(group);
  return html`<div class="group"><h3>${group.text.title}</h3>
<p>${group.text.explanation}</p>
${group.helpUrl !== undefined && html`<p>${pageLink(group.helpUrl)}</p>`}
${isDoubt && group.issues.length > 1 && html`<label for="all-${key}">Alle ${group.issues.length} nog niet beoordeelde onderdelen tegelijk</label>
<select id="all-${key}" name="all:${key}"><option value="">Per stuk beoordelen</option><option value="confirmed">Echt een probleem</option><option value="dismissed">Geen probleem</option></select>`}
<details${isDoubt && group.issues.length <= 3 && html` open`}><summary>${group.issues.length === 1 ? "1 onderdeel" : `${group.issues.length} onderdelen`} bekijken</summary>
${group.issues.map((issue, index) => renderIssue(issue, index, form))}</details></div>`;
}

function renderItem(item: (typeof MANUAL_CHECK_ITEMS)[number], form: ReviewForm): SafeHtml {
  const texts = REPORT_TEXTS.nl.manualStatus;
  const result = form.manual.items.find(({ id }) => id === item.id);
  const earlier = form.previousManual?.items.find(({ id }) => id === item.id);
  const error = form.errors.find(({ field }) => field === `notes-${item.id}`);
  return html`<fieldset><legend>${item.nl.title}</legend>
<p>${item.nl.check} <span class="soft">WCAG ${item.criteria.join(", ")}</span></p>
${earlier !== undefined && earlier.status !== "not-checked" && html`<p class="soft">Vorige keer: ${texts[earlier.status].toLowerCase()}.${earlier.notes !== "" && ` ${earlier.notes}`}</p>`}
<div class="choices">${STATUSES.map((status) =>
    html`<label><input type="radio" name="status:${item.id}" value="${status}"${(result?.status ?? "not-checked") === status && html` checked`}> ${texts[status]}</label>`)}</div>
<label for="notes-${item.id}">Bevindingen (verplicht bij een probleem, behalve als je hieronder een melding erover bevestigt)</label>
${error !== undefined && html`<p class="message wrong" id="error-${item.id}">${error.message}</p>`}
<textarea id="notes-${item.id}" name="notes:${item.id}" rows="3"${error !== undefined && html` aria-invalid="true" aria-describedby="error-${item.id}"`}>
${result?.notes ?? ""}</textarea></fieldset>`;
}

export function renderReviewForm(form: ReviewForm): string {
  const { model, manual, errors } = form;
  const doubts = [...model.reviews, ...[...model.bestPractices, ...model.wcag22].filter(({ outcome }) => outcome === "review")];
  const certain = [...model.failures, ...[...model.bestPractices, ...model.wcag22].filter(({ outcome }) => outcome === "fail")];
  const judged = new Set(manual.findings.map(({ id }) => id));
  const open = doubts.flatMap(({ issues }) => issues).filter(({ id }) => !judged.has(id)).length;
  const corrections = errors.length > 0 ? [] : correctionNotices(manual, model.scan.issues);
  return html`<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${errors.length > 0 && "Fout: "}Handmatige controle - ${form.clientName}</title><style>${STYLES}</style></head><body>
<main><h1>Handmatige controle van ${form.clientName}</h1>
${form.saved && html`<p class="message" role="status">Opgeslagen. Het rapport is bijgewerkt.</p>`}
${corrections.length > 0 && html`<div class="message wrong"><p><strong>Twee antwoorden spreken elkaar tegen.</strong></p><ul>${corrections.map((correction) => html`<li>${correction}</li>`)}</ul></div>`}
${errors.length > 0 && html`<div class="message wrong" role="alert"><p><strong>Nog niet opgeslagen. Het rapport toont nog je vorige antwoorden.</strong></p><ul>${errors.map(({ field, message }) =>
    html`<li>${field === "" ? message : html`<a href="#${field}">${message}</a>`}</li>`)}</ul></div>`}
<p><a href="/rapport.html" target="_blank">Rapport bekijken</a> · <a href="/rapport.pdf" target="_blank">PDF bekijken</a></p>
<form method="post" action="/" autocomplete="off"><input type="hidden" name="token" value="${form.token}">
<h2>1. Zelf testen</h2>
${form.keyPages.length > 0 && html`<p>Test in elk geval deze pagina's. Is het een webshop, leg dan voor het afrekenen eerst zelf een product in de winkelwagen. De scan doet dat alleen als er een flow is ingesteld.</p><ul>${form.keyPages.map((url) => html`<li>${pageLink(url)}</li>`)}</ul>`}
${MANUAL_CHECK_ITEMS.map((item) => renderItem(item, form))}
<h2>2. Twijfelgevallen</h2>
<p>${open === 0 ? "Alles is beoordeeld." : `Nog ${open} te beoordelen.`} Een echt probleem telt daarna mee in de conclusie van het rapport. Geen probleem verdwijnt uit het rapport.</p>
${doubts.map((group) => renderGroup(group, form))}
<h2>3. Vastgestelde punten</h2>
<p>Deze staan al in het rapport. Laat alleen weg wat echt niet klopt.</p>
${certain.map((group) => renderGroup(group, form))}
<h2>4. Afronden</h2>
<label for="checkedBy">Gecontroleerd door</label><input type="text" id="checkedBy" name="checkedBy" autocomplete="name" value="${manual.checkedBy}">
<label for="checkedOn">Datum</label><input type="date" id="checkedOn" name="checkedOn" value="${manual.checkedOn || form.today}">
<div class="bar"><button type="submit">Opslaan en rapport bijwerken</button></div>
</form></main></body></html>
`.toString();
}

/** Reads the submitted form. Judgements only count for issues of this scan. */
export function readReviewForm(data: URLSearchParams, model: ReportModel): { manual: unknown; errors: FormError[] } {
  const value = (name: string): string => (data.get(name) ?? "").trim();
  const errors: FormError[] = [];
  const findings = [...model.failures, ...model.reviews, ...model.bestPractices, ...model.wcag22].flatMap((group) => {
    const all = value(`all:${groupKey(group)}`);
    return group.issues.flatMap(({ id }) => {
      const notes = value(`note:${id}`);
      const verdict = value(`verdict:${id}`) || all || (group.outcome === "fail" && notes !== "" ? "confirmed" : "");
      if (verdict === "" && notes !== "") {
        errors.push({ field: `note-${id}`, message: `Kies ook een beoordeling bij de toelichting "${notes.slice(0, 60)}".` });
      }
      return verdict === "" ? [] : [{ id, verdict, notes }];
    });
  });
  const items = MANUAL_CHECK_ITEMS.map((item) => ({
    id: item.id,
    check: item[model.language].check,
    status: value(`status:${item.id}`) || "not-checked",
    notes: value(`notes:${item.id}`).replace(/\r\n/g, "\n"),
  }));
  const manual = { checkedBy: value("checkedBy"), checkedOn: value("checkedOn"), items, findings };
  // The report links to a confirmed issue, so that problem needs no second description.
  const missing = manualResults(manual as ManualCheck, model.scan.issues)
    .filter(({ status, notes, confirmedIds }) => status === "problem" && notes === "" && confirmedIds.length === 0)
    .map(({ item }) => ({ field: `notes-${item.id}`, message: `Beschrijf het probleem bij "${item.nl.title}".` }));
  return { manual, errors: [...missing, ...errors] };
}
