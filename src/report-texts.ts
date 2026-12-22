import type { ManualStatus } from "./manual-check.js";
import { IMPACT_POINTS, WIDESPREAD_FACTOR, type ContrastObstacle } from "./report-model.js";
import type { Effort, Language } from "./rule-texts.js";
import type { Impact, UnreliableReason } from "./scan-model.js";

/** When the legal text below was last compared with its sources. */
const LEGAL_CHECKED_ON = "2026-12-22";

export interface Source {
  label: string;
  url: string;
}

const ACM_URL = "https://www.acm.nl/nl/toegankelijkheid/toegankelijkheid-van-e-handelsdiensten-en-elektronische-communicatiediensten";
const DIRECTIVE_URL = "https://eur-lex.europa.eu/eli/dir/2019/882/oj";
const WCAG_URL = "https://www.w3.org/TR/WCAG21/";

export interface ReportTexts {
  documentTitle: string;
  skipToContent: string;
  client: string;
  website: string;
  scanDate: string;
  madeBy: string;
  contents: string;
  page: string;
  opensPage: (count: number) => string;
  summary: string;
  scoreLabel: string;
  scoreOutOf: string;
  noScore: string;
  scoreMeaning: (score: number) => string;
  scoreCaveat: string;
  figures: { problems: string; reviews: string; pages: string; unreliable: string };
  unreliableNotice: (pages: number) => string;
  priorities: string;
  prioritiesIntro: string;
  noProblems: string;
  onPages: (count: number, total: number) => string;
  eaaTitle: string;
  eaa: string[];
  eaaChecked: string;
  sources: Source[];
  problems: string;
  problemsIntro: string;
  reviews: string;
  reviewsIntro: string;
  noReviews: string;
  bestPractices: string;
  bestPracticesIntro: string;
  noBestPractices: string;
  preview: string;
  previewIntro: string;
  noPreview: string;
  manual: string;
  manualIntro: string;
  manualPending: string;
  manualBy: (name: string, date: string) => string;
  manualColumns: [string, string, string];
  manualStatus: Record<ManualStatus, string>;
  pages: string;
  pagesIntro: (scanned: number, skipped: number) => string;
  pagesColumns: [string, string, string];
  pageScanned: string;
  pageUnreliable: string;
  unreliableTitle: string;
  unreliableIntro: string;
  noUnreliable: string;
  unreliableColumns: [string, string, string];
  reasons: Record<UnreliableReason, string>;
  cookiesNotAccepted: (pages: number) => string;
  about: string;
  scoreTitle: string;
  scoreExplanation: string[];
  scoreColumns: [string, string, string, string];
  scoreResult: string;
  noDeductions: string;
  yes: string;
  no: string;
  methodTitle: string;
  method: string[];
  tools: string;
  limitsTitle: string;
  limits: string[];
  disclaimerTitle: string;
  disclaimer: string;
  impactLabel: string;
  impact: Record<Impact | "unknown", string>;
  effortLabel: string;
  effort: Record<Effort | "unknown", string>;
  criterionLabel: string;
  level: string;
  affectedPages: string;
  explanation: string;
  explanationIfReal: string;
  solution: string;
  solutionIfReal: string;
  before: string;
  after: string;
  moreInfo: string;
  places: (count: number) => string;
  otherPlaces: string;
  placesOmitted: (count: number) => string;
  pagesOmitted: (count: number) => string;
  screenshotAlt: string;
  noScreenshot: string;
  element: string;
  foundOn: string;
  reference: string;
  toVerify: string;
  axeMessage: string;
  contrast: (ratio: string, expected: string, foreground: string, background: string) => string;
  focusBehind: string;
  contrastObstacle: Record<ContrastObstacle, string>;
  viewport: { desktop: string; mobile: string };
}

const points = `${IMPACT_POINTS.critical}, ${IMPACT_POINTS.serious}, ${IMPACT_POINTS.moderate}`;

export const REPORT_TEXTS: Record<Language, ReportTexts> = {
  nl: {
    documentTitle: "EAA quick scan",
    skipToContent: "Naar de inhoud",
    client: "Klant",
    website: "Website",
    scanDate: "Datum van de scan",
    madeBy: "Uitgevoerd door",
    contents: "Inhoud",
    page: "Pagina",
    opensPage: (count) => count === 1 ? "1 pagina" : `${count} pagina's`,
    summary: "Samenvatting",
    scoreLabel: "Indicatiescore",
    scoreOutOf: "van 100",
    noScore: "Geen score: er is geen pagina betrouwbaar gescand.",
    scoreMeaning: (score) => score === 100
      ? "De scan vond geen fouten die een computer kan vaststellen."
      : score >= 85
        ? "De scan vond enkele fouten die een computer kan vaststellen."
        : score >= 50
          ? "De scan vond meerdere soorten fouten. Een deel van de bezoekers loopt waarschijnlijk vast."
          : "De scan vond veel soorten fouten. Bezoekers met een beperking lopen waarschijnlijk vast.",
    scoreCaveat: "De score telt alleen problemen die automatisch zijn vast te stellen. Het is geen percentage en zegt niet dat de website aan de regels voldoet, ook niet bij 100.",
    figures: {
      problems: "soorten problemen",
      reviews: "twijfelgevallen",
      pages: "pagina's gescand",
      unreliable: "pagina's niet betrouwbaar",
    },
    unreliableNotice: (pages) => `${pages === 1 ? "1 pagina kon" : `${pages} pagina's konden`} niet of niet volledig worden gescand. Daar kunnen problemen zijn die niet in dit rapport staan.`,
    priorities: "Dit pakt u als eerste aan",
    prioritiesIntro: "Deze problemen hinderen bezoekers het meest. Problemen op veel pagina's staan hoger.",
    noProblems: "De scan vond geen WCAG 2.1-fouten die automatisch zijn vast te stellen. De twijfelgevallen en de handmatige controle blijven belangrijk.",
    onPages: (count, total) => `op ${count} van ${total} pagina's`,
    eaaTitle: "Wat de EAA voor u kan betekenen",
    eaa: [
      "De European Accessibility Act (EAA) is Europese wetgeving voor de toegankelijkheid van producten en diensten. Sinds 28 juni 2025 gelden de regels onder meer voor webwinkels en andere diensten waarmee consumenten online een overeenkomst sluiten.",
      "Niet elk bedrijf valt eronder. Dienstverleners met minder dan 10 medewerkers en een jaaromzet of balanstotaal van maximaal 2 miljoen euro zijn uitgezonderd. Dit rapport stelt niet vast of de regels voor u gelden.",
      "De Autoriteit Consument & Markt (ACM) houdt toezicht op webwinkels. Voor sommige andere diensten geldt een andere toezichthouder. Gelden de regels voor u en kunt u een probleem niet direct oplossen, dan moet u dat bij de ACM melden. De termijn hangt af van de ernst. Ook hoort er een toegankelijkheidsverklaring op uw website te staan.",
      "De ACM noemt WCAG 2.1 niveau AA als norm. Volgens de ACM wordt dat in de loop van 2027 WCAG 2.2 niveau AA.",
    ],
    eaaChecked: `Deze tekst is op ${formatDate(LEGAL_CHECKED_ON, "nl")} vergeleken met de bronnen:`,
    sources: [
      { label: "ACM over toegankelijkheid van e-handelsdiensten", url: ACM_URL },
      { label: "Richtlijn (EU) 2019/882, artikel 3 en 4", url: DIRECTIVE_URL },
    ],
    problems: "Gevonden problemen",
    problemsIntro: "Dit zijn fouten tegen WCAG 2.1 niveau A of AA die de scan automatisch heeft vastgesteld. Hetzelfde probleem op hetzelfde onderdeel telt één keer, ook als het op meerdere pagina's staat.",
    reviews: "Twijfelgevallen",
    reviewsIntro: "De scan kon hier niet vaststellen of het echt een fout is. Een mens moet dit beoordelen. Deze punten tellen niet mee in de score.",
    noReviews: "Er zijn geen twijfelgevallen gevonden.",
    bestPractices: "Aanbevelingen",
    bestPracticesIntro: "Deze punten maken de website prettiger in gebruik, maar zijn geen WCAG-fouten. Ze tellen niet mee in de score.",
    noBestPractices: "Er zijn geen extra aanbevelingen.",
    preview: "Vooruitblik op WCAG 2.2",
    previewIntro: "WCAG 2.2 voegt nieuwe eisen toe. De scan controleert daarvan alleen de grootte van knoppen en links. Deze punten tellen niet mee in de score.",
    noPreview: "De scan vond hiervoor geen punten.",
    manual: "Handmatige controle",
    manualIntro: "Een computer kan niet alles beoordelen. Deze onderdelen vragen om controle door een mens.",
    manualPending: "De handmatige controle is nog niet uitgevoerd. De vragen hieronder laten zien wat er nog moet gebeuren.",
    manualBy: (name, date) => `Gecontroleerd${name === "" ? "" : ` door ${name}`}${date === "" ? "" : ` op ${date}`}.`,
    manualColumns: ["Onderdeel", "Resultaat", "Bevindingen"],
    manualStatus: {
      "not-checked": "Nog niet gecontroleerd",
      ok: "Geen problemen gevonden",
      problem: "Probleem gevonden",
      "not-applicable": "Niet van toepassing",
    },
    pages: "Gescande pagina's",
    pagesIntro: (scanned, skipped) => `De scan bekeek ${scanned === 1 ? "1 pagina" : `${scanned} pagina's`} op een computerscherm (1280 pixels breed) en een telefoonscherm (390 pixels breed).${skipped === 0 ? "" : ` ${skipped === 1 ? "Er is nog 1 andere pagina gevonden die niet is gescand." : `Er zijn nog ${skipped} andere pagina's gevonden die niet zijn gescand.`}`}`,
    pagesColumns: ["Pagina", "Computer", "Telefoon"],
    pageScanned: "Gescand",
    pageUnreliable: "Niet betrouwbaar",
    unreliableTitle: "Niet betrouwbaar gescand",
    unreliableIntro: "Van deze scans is het resultaat niet bruikbaar. Ze tellen niet mee als pagina's zonder problemen.",
    noUnreliable: "Alle scans zijn betrouwbaar uitgevoerd.",
    unreliableColumns: ["Pagina", "Scherm", "Reden"],
    reasons: {
      empty: "De pagina bleef leeg.",
      blocked: "De website blokkeerde de scan.",
      "error-page": "De pagina gaf een foutmelding.",
      timeout: "De pagina reageerde te traag.",
      "navigation-failed": "De pagina kon niet worden geopend.",
      "scan-failed": "De scan van de pagina is mislukt.",
      "state-failed": "Een menu of venster kon niet worden geopend.",
    },
    cookiesNotAccepted: (pages) => `Op ${pages === 1 ? "1 pagina" : `${pages} pagina's`} bleef een cookiemelding in beeld. Die kan een deel van de pagina hebben bedekt.`,
    about: "Over deze scan",
    scoreTitle: "Zo is de score berekend",
    scoreExplanation: [
      `De score begint op 100. Voor elke soort probleem gaan er punten af: ${points} of ${IMPACT_POINTS.minor} punten bij een kritieke, hoge, middelgrote of lage impact.`,
      `Komt een probleem op meer dan de helft van de gescande pagina's voor, dan telt het ${String(WIDESPREAD_FACTOR).replace(".", ",")} keer zo zwaar. Het aantal plekken op een pagina telt niet mee. De uitkomst wordt naar beneden afgerond en is nooit lager dan 0.`,
    ],
    scoreColumns: ["Probleem", "Impact", "Op meer dan de helft van de pagina's", "Punten eraf"],
    scoreResult: "Score",
    noDeductions: "Er gingen geen punten af.",
    yes: "Ja",
    no: "Nee",
    methodTitle: "Zo is er gescand",
    method: [
      "Elke pagina is geopend in een echte browser en gecontroleerd met axe-core, een veelgebruikt programma voor toegankelijkheidstests. Waar dat was ingesteld, zijn ook menu's en vensters geopend.",
      "Op het computerscherm liep de scan met de Tab-toets door de pagina. Wat daarbij opviel, staat altijd bij de twijfelgevallen.",
      "De scan heeft geen formulieren verstuurd en geen bestellingen geplaatst.",
    ],
    tools: "Gebruikte versies",
    limitsTitle: "Wat deze scan niet ziet",
    limits: [
      "Automatische regels raken ongeveer 20 van de 50 eisen van WCAG 2.1 niveau A en AA, en meestal maar voor een deel.",
      "Alleen de genoemde pagina's zijn bekeken. Pagina's achter een inlog, bestanden zoals pdf's en apps vallen buiten de scan.",
      "De inschatting van de moeite is een richtlijn. De echte tijd hangt af van hoe de website is gebouwd.",
    ],
    disclaimerTitle: "Disclaimer",
    disclaimer: "Dit is een quick scan. Het is geen volledige WCAG-audit, geen certificering en geen juridisch advies. Aan dit rapport kunt u niet ontlenen dat uw website aan de wet voldoet. Het rapport beschrijft de website op het moment van de scan.",
    impactLabel: "Impact",
    impact: { critical: "Kritiek", serious: "Hoog", moderate: "Middel", minor: "Laag", unknown: "Nog te bepalen" },
    effortLabel: "Geschatte moeite",
    effort: { small: "Klein", medium: "Middel", large: "Groot", unknown: "Nog te bepalen" },
    criterionLabel: "WCAG-criterium",
    level: "niveau",
    affectedPages: "Getroffen pagina's",
    explanation: "Wat merkt een bezoeker?",
    explanationIfReal: "Wat merkt een bezoeker als dit klopt?",
    solution: "Oplossing",
    solutionIfReal: "Oplossing als het een fout is",
    before: "Voorbeeld van fout",
    after: "Voorbeeld van goed",
    moreInfo: "Technische uitleg (Engels)",
    places: (count) => count === 1 ? "Gevonden op 1 onderdeel" : `Gevonden op ${count} onderdelen`,
    otherPlaces: "Overige onderdelen",
    placesOmitted: (count) => `En nog ${count} andere onderdelen. De volledige lijst staat in het databestand van de scan.`,
    pagesOmitted: (count) => count === 1 ? "en nog 1 pagina" : `en nog ${count} pagina's`,
    screenshotAlt: "Schermafbeelding van de pagina, met een roze kader om het onderdeel",
    noScreenshot: "Van dit onderdeel is geen schermafbeelding, omdat het niet zichtbaar was.",
    element: "Code",
    foundOn: "Gevonden op",
    reference: "Kenmerk",
    toVerify: "Handmatig verifiëren",
    axeMessage: "Melding van axe (Engels)",
    contrast: (ratio, expected, foreground, background) =>
      `Gemeten contrast: ${ratio.replace(".", ",")}:1. Nodig: ${expected.replace(".", ",")}:1. Tekstkleur ${foreground}, achtergrond ${background}.`,
    focusBehind: "Ziet u het onderdeel niet binnen het kader? Dan ligt er waarschijnlijk iets anders overheen, zoals een paneel. Ook dan is de focus niet te zien.",
    contrastObstacle: {
      gradient: "Het contrast is niet te meten, omdat de achtergrond een kleurverloop is. Meet het op de lichtste en donkerste plek.",
      image: "Het contrast is niet te meten, omdat er een afbeelding achter de tekst staat. Meet het waar de tekst het slechtst leesbaar is.",
      overlap: "Het contrast is niet te meten, omdat een ander onderdeel over of achter de tekst ligt.",
    },
    viewport: { desktop: "Computer", mobile: "Telefoon" },
  },
  en: {
    documentTitle: "EAA quick scan",
    skipToContent: "Skip to content",
    client: "Client",
    website: "Website",
    scanDate: "Scan date",
    madeBy: "Carried out by",
    contents: "Contents",
    page: "Page",
    opensPage: (count) => count === 1 ? "1 page" : `${count} pages`,
    summary: "Summary",
    scoreLabel: "Indicative score",
    scoreOutOf: "out of 100",
    noScore: "No score: no page was scanned reliably.",
    scoreMeaning: (score) => score === 100
      ? "The scan found no failures that a computer can establish."
      : score >= 85
        ? "The scan found a few failures that a computer can establish."
        : score >= 50
          ? "The scan found several kinds of failures. Some visitors probably get stuck."
          : "The scan found many kinds of failures. Visitors with a disability probably get stuck.",
    scoreCaveat: "The score only counts problems that can be established automatically. It is not a percentage and does not mean that the website meets the rules, not even at 100.",
    figures: {
      problems: "kinds of problems",
      reviews: "undecided results",
      pages: "pages scanned",
      unreliable: "pages not reliable",
    },
    unreliableNotice: (pages) => `${pages === 1 ? "1 page" : `${pages} pages`} could not be scanned, or only in part. There may be problems there that are not in this report.`,
    priorities: "What to fix first",
    prioritiesIntro: "These problems hinder visitors the most. Problems on many pages are ranked higher.",
    noProblems: "The scan found no WCAG 2.1 failures that can be established automatically. The undecided results and the manual check remain important.",
    onPages: (count, total) => `on ${count} of ${total} pages`,
    eaaTitle: "What the EAA may mean for you",
    eaa: [
      "The European Accessibility Act (EAA) is European legislation on the accessibility of products and services. Since 28 June 2025 the rules apply to, among others, web shops and other services through which consumers conclude a contract online.",
      "Not every business is covered. Service providers with fewer than 10 employees and an annual turnover or balance sheet total of at most 2 million euros are exempt. This report does not establish whether the rules apply to you.",
      "In the Netherlands, the Authority for Consumers and Markets (ACM) supervises web shops. Some other services have a different supervisor. If the rules apply to you and you cannot fix a problem immediately, you must report it to the ACM. The deadline depends on the severity. Your website must also have an accessibility statement.",
      "The ACM names WCAG 2.1 level AA as the standard. According to the ACM this becomes WCAG 2.2 level AA in the course of 2027.",
    ],
    eaaChecked: `This text was compared with its sources on ${formatDate(LEGAL_CHECKED_ON, "en")}:`,
    sources: [
      { label: "ACM on the accessibility of e-commerce services (Dutch)", url: ACM_URL },
      { label: "Directive (EU) 2019/882, articles 3 and 4", url: DIRECTIVE_URL },
    ],
    problems: "Problems found",
    problemsIntro: "These are failures of WCAG 2.1 level A or AA that the scan established automatically. The same problem on the same element counts once, even if it appears on several pages.",
    reviews: "Undecided results",
    reviewsIntro: "The scan could not establish whether these are real failures. A person has to assess them. They do not affect the score.",
    noReviews: "There are no undecided results.",
    bestPractices: "Recommendations",
    bestPracticesIntro: "These points make the website easier to use, but are not WCAG failures. They do not affect the score.",
    noBestPractices: "There are no further recommendations.",
    preview: "Looking ahead to WCAG 2.2",
    previewIntro: "WCAG 2.2 adds new requirements. Of those, the scan only checks the size of buttons and links. These points do not affect the score.",
    noPreview: "The scan found nothing here.",
    manual: "Manual check",
    manualIntro: "A computer cannot judge everything. These parts need to be checked by a person.",
    manualPending: "The manual check has not been carried out yet. The questions below show what remains to be done.",
    manualBy: (name, date) => `Checked${name === "" ? "" : ` by ${name}`}${date === "" ? "" : ` on ${date}`}.`,
    manualColumns: ["Part", "Result", "Findings"],
    manualStatus: {
      "not-checked": "Not checked yet",
      ok: "No problems found",
      problem: "Problem found",
      "not-applicable": "Not applicable",
    },
    pages: "Scanned pages",
    pagesIntro: (scanned, skipped) => `The scan looked at ${scanned === 1 ? "1 page" : `${scanned} pages`} on a computer screen (1280 pixels wide) and a phone screen (390 pixels wide).${skipped === 0 ? "" : ` ${skipped === 1 ? "1 other page was found but not scanned." : `${skipped} other pages were found but not scanned.`}`}`,
    pagesColumns: ["Page", "Computer", "Phone"],
    pageScanned: "Scanned",
    pageUnreliable: "Not reliable",
    unreliableTitle: "Not scanned reliably",
    unreliableIntro: "The results of these scans cannot be used. They do not count as pages without problems.",
    noUnreliable: "All scans were carried out reliably.",
    unreliableColumns: ["Page", "Screen", "Reason"],
    reasons: {
      empty: "The page stayed empty.",
      blocked: "The website blocked the scan.",
      "error-page": "The page returned an error.",
      timeout: "The page responded too slowly.",
      "navigation-failed": "The page could not be opened.",
      "scan-failed": "The scan of the page failed.",
      "state-failed": "A menu or window could not be opened.",
    },
    cookiesNotAccepted: (pages) => `A cookie notice stayed visible on ${pages === 1 ? "1 page" : `${pages} pages`}. It may have covered part of the page.`,
    about: "About this scan",
    scoreTitle: "How the score is calculated",
    scoreExplanation: [
      `The score starts at 100. Points are deducted for each kind of problem: ${points} or ${IMPACT_POINTS.minor} points for critical, high, medium or low impact.`,
      `A problem on more than half of the scanned pages counts ${WIDESPREAD_FACTOR} times as much. The number of places on a page does not matter. The result is rounded down and never below 0.`,
    ],
    scoreColumns: ["Problem", "Impact", "On more than half of the pages", "Points deducted"],
    scoreResult: "Score",
    noDeductions: "No points were deducted.",
    yes: "Yes",
    no: "No",
    methodTitle: "How the scan works",
    method: [
      "Every page was opened in a real browser and checked with axe-core, a widely used program for accessibility tests. Where configured, menus and windows were opened too.",
      "On the computer screen the scan moved through the page with the Tab key. Anything it noticed is always listed under the undecided results.",
      "The scan did not submit any forms or place any orders.",
    ],
    tools: "Versions used",
    limitsTitle: "What this scan does not see",
    limits: [
      "Automated rules touch about 20 of the 50 requirements of WCAG 2.1 level A and AA, and most of them only in part.",
      "Only the listed pages were examined. Pages behind a login, files such as PDFs, and apps are outside the scan.",
      "The effort is a rough estimate. The actual time depends on how the website is built.",
    ],
    disclaimerTitle: "Disclaimer",
    disclaimer: "This is a quick scan. It is not a full WCAG audit, not a certification and not legal advice. This report does not show that your website complies with the law. It describes the website at the time of the scan.",
    impactLabel: "Impact",
    impact: { critical: "Critical", serious: "High", moderate: "Medium", minor: "Low", unknown: "To be determined" },
    effortLabel: "Estimated effort",
    effort: { small: "Small", medium: "Medium", large: "Large", unknown: "To be determined" },
    criterionLabel: "WCAG criterion",
    level: "level",
    affectedPages: "Affected pages",
    explanation: "What does a visitor notice?",
    explanationIfReal: "What does a visitor notice if this is real?",
    solution: "Solution",
    solutionIfReal: "Solution if it is a failure",
    before: "Incorrect example",
    after: "Correct example",
    moreInfo: "Technical explanation",
    places: (count) => count === 1 ? "Found on 1 element" : `Found on ${count} elements`,
    otherPlaces: "Other elements",
    placesOmitted: (count) => `And ${count} more elements. The full list is in the data file of the scan.`,
    pagesOmitted: (count) => count === 1 ? "and 1 more page" : `and ${count} more pages`,
    screenshotAlt: "Screenshot of the page, with a pink frame around the element",
    noScreenshot: "There is no screenshot of this element, because it was not visible.",
    element: "Code",
    foundOn: "Found on",
    reference: "Reference",
    toVerify: "Verify by hand",
    axeMessage: "Message from axe",
    contrast: (ratio, expected, foreground, background) =>
      `Measured contrast: ${ratio}:1. Required: ${expected}:1. Text colour ${foreground}, background ${background}.`,
    focusBehind: "Is the element not visible inside the frame? Then something else, such as a panel, probably covers it. The focus cannot be seen in that case either.",
    contrastObstacle: {
      gradient: "The contrast cannot be measured, because the background is a gradient. Measure it at the lightest and darkest point.",
      image: "The contrast cannot be measured, because there is an image behind the text. Measure it where the text is hardest to read.",
      overlap: "The contrast cannot be measured, because another element is in front of or behind the text.",
    },
    viewport: { desktop: "Computer", mobile: "Phone" },
  },
};

export const WCAG_SOURCE: Source = { label: "WCAG 2.1", url: WCAG_URL };

export function formatDate(date: string, language: Language): string {
  return new Intl.DateTimeFormat(language === "nl" ? "nl-NL" : "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/Amsterdam",
  }).format(new Date(date));
}
