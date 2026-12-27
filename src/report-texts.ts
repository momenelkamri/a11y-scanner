import type { ManualStatus } from "./manual-check.js";
import type { ContrastObstacle, Phase } from "./report-model.js";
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
  partBusiness: string;
  partDevelopers: string;
  conclusion: (kinds: number, places: number) => string;
  noConclusion: string;
  caveat: string;
  alsoReviews: (count: number) => string;
  manualProblems: (count: number) => string;
  manualOpen: (count: number) => string;
  pagesScanned: (count: number) => string;
  unreliableNotice: (pages: number) => string;
  priorities: string;
  prioritiesIntro: (shown: number, total: number) => string;
  priorityColumns: [string, string, string, string];
  plan: string;
  phases: Record<Phase, { title: string; explanation: string }>;
  nothingHere: string;
  noProblems: string;
  onPages: (count: number, total: number) => string;
  eaaTitle: string;
  eaa: string[];
  eaaChecked: string;
  sources: Source[];
  overview: string;
  overviewIntro: string;
  overviewColumns: [string, string, string, string];
  noFindings: string;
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
  manualRelated: string;
  pages: string;
  pagesIntro: (scanned: number, skipped: number) => string;
  onlyNamed: string;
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
  reviewerNote: string;
  dismissed: (count: number) => string;
  comparison: string;
  comparisonIntro: (date: string) => string;
  resolved: string;
  stillOpen: string;
  added: string;
  firstChecked: string;
  uncertain: string;
  uncertainExplanation: string;
  comparisonCaveat: string;
  otherRules: string;
  elements: (count: number) => string;
  axeMessage: string;
  contrast: (ratio: string, expected: string, foreground: string, background: string) => string;
  focusBehind: string;
  contrastObstacle: Record<ContrastObstacle, string>;
  viewport: { desktop: string; mobile: string };
}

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
    partBusiness: "Deel 1: voor uw organisatie",
    partDevelopers: "Deel 2: voor developers",
    conclusion: (kinds, places) => `De scan vond ${kinds === 1 ? "1 soort probleem" : `${kinds} soorten problemen`} op ${places === 1 ? "1 onderdeel" : `${places} onderdelen`} van de website. Bezoekers met een beperking kunnen daardoor vastlopen.`,
    noConclusion: "Geen conclusie: er is geen pagina betrouwbaar gescand.",
    caveat: "Dit is een automatische quick scan. De uitkomst zegt niet dat de website aan de wet voldoet, ook niet als er geen fouten zijn gevonden.",
    alsoReviews: (count) => count === 1 ? "1 twijfelgeval moet nog door een mens worden beoordeeld." : `${count} twijfelgevallen moeten nog door een mens worden beoordeeld.`,
    manualProblems: (count) => `De handmatige controle vond problemen bij ${count === 1 ? "1 onderdeel" : `${count} onderdelen`}.`,
    manualOpen: (count) => `Van de handmatige controle ${count === 1 ? "staat nog 1 onderdeel" : `staan nog ${count} onderdelen`} open.`,
    pagesScanned: (count) => count === 1 ? "1 pagina is gescand." : `${count} pagina's zijn gescand.`,
    unreliableNotice: (pages) => `${pages === 1 ? "1 pagina kon" : `${pages} pagina's konden`} niet of niet volledig worden gescand. Daar kunnen problemen zijn die niet in dit rapport staan.`,
    priorities: "Dit pakt u als eerste aan",
    prioritiesIntro: (shown, total) => shown < total
      ? `Dit zijn de ${shown} belangrijkste van de ${total} soorten problemen. De ernstigste staan bovenaan.`
      : "De ernstigste problemen staan bovenaan.",
    priorityColumns: ["Probleem", "Wat merkt een bezoeker?", "Ernst", "Moeite"],
    plan: "Aanbevolen volgorde",
    phases: {
      now: { title: "Nu", explanation: "Kritieke problemen, en ernstige problemen die weinig werk kosten." },
      next: { title: "Daarna", explanation: "De andere ernstige problemen." },
      later: { title: "Later", explanation: "Alle overige problemen." },
    },
    nothingHere: "Geen problemen in deze stap.",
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
    overview: "Overzicht van alle punten",
    overviewIntro: "Elke regel is een soort probleem. De link gaat naar de oplossing en de plekken in de code.",
    overviewColumns: ["Punt", "Ernst", "Moeite", "Plekken"],
    noFindings: "De scan heeft geen punten gevonden.",
    problems: "Gevonden problemen",
    problemsIntro: "Dit zijn fouten tegen WCAG 2.1 niveau A of AA die de scan automatisch heeft vastgesteld, of die bij de handmatige controle zijn bevestigd. Hetzelfde probleem op hetzelfde onderdeel telt één keer, ook als het op meerdere pagina's staat.",
    reviews: "Twijfelgevallen",
    reviewsIntro: "De scan kon hier niet vaststellen of het echt een fout is. Een mens moet dit beoordelen. Deze punten staan niet in de aantallen van de samenvatting.",
    noReviews: "Er staan geen twijfelgevallen open.",
    bestPractices: "Aanbevelingen",
    bestPracticesIntro: "Deze punten maken de website prettiger in gebruik, maar zijn geen WCAG-fouten. Ze staan niet in de aantallen van de samenvatting.",
    noBestPractices: "Er zijn geen extra aanbevelingen.",
    preview: "Vooruitblik op WCAG 2.2",
    previewIntro: "WCAG 2.2 voegt nieuwe eisen toe. De scan controleert daarvan alleen de grootte van knoppen en links. Deze punten staan niet in de aantallen van de samenvatting.",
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
    manualRelated: "Zie het vastgestelde probleem:",
    pages: "Gescande pagina's",
    pagesIntro: (scanned, skipped) => `De scan bekeek ${scanned === 1 ? "1 pagina" : `${scanned} pagina's`} op een computerscherm (1280 pixels breed) en een telefoonscherm (390 pixels breed).${skipped === 0 ? "" : ` ${skipped === 1 ? "Er is nog 1 andere pagina gevonden die niet is gescand." : `Er zijn nog ${skipped} andere pagina's gevonden die niet zijn gescand.`}`}`,
    onlyNamed: "Vooraf is gekozen welke pagina's zijn gescand. Er is niet gezocht naar andere pagina's.",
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
      "state-failed": "Een menu, venster of vervolgstap kon niet worden geopend.",
    },
    cookiesNotAccepted: (pages) => `Op ${pages === 1 ? "1 pagina" : `${pages} pagina's`} bleef een cookiemelding in beeld. Die kan een deel van de pagina hebben bedekt.`,
    about: "Over deze scan",
    methodTitle: "Zo is er gescand",
    method: [
      "Elke pagina is geopend in een echte browser en gecontroleerd met axe-core, een veelgebruikt programma voor toegankelijkheidstests. Waar dat was ingesteld, zijn ook menu's en vensters geopend en stappen na elkaar doorlopen, zoals een product in de winkelwagen leggen.",
      "Op het computerscherm liep de scan met de Tab-toets door de pagina. Wat daarbij opviel, staat bij de twijfelgevallen, tenzij een mens het heeft beoordeeld.",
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
    impactLabel: "Ernst",
    impact: { critical: "Kritiek", serious: "Ernstig", moderate: "Matig", minor: "Licht", unknown: "Nog te bepalen" },
    effortLabel: "Geschatte moeite",
    effort: { small: "Klein", medium: "Middel", large: "Groot", unknown: "Nog te bepalen" },
    criterionLabel: "WCAG-criterium",
    level: "niveau",
    affectedPages: "Getroffen pagina's",
    explanation: "Gevolg voor bezoekers",
    explanationIfReal: "Gevolg voor bezoekers als het een fout is",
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
    reviewerNote: "Toelichting",
    dismissed: (count) => count === 1
      ? "1 melding is met de hand beoordeeld en bleek geen probleem. Die staat niet in dit rapport."
      : `${count} meldingen zijn met de hand beoordeeld en bleken geen probleem. Die staan niet in dit rapport.`,
    comparison: "Vergelijking met de vorige scan",
    comparisonIntro: (date) => `Dit is er veranderd sinds de scan van ${date}. De aantallen gaan over onderdelen met een WCAG 2.1-fout.`,
    resolved: "Niet meer gevonden",
    stillOpen: "Nog open",
    added: "Nieuw gevonden",
    firstChecked: "Voor het eerst gecontroleerd",
    uncertain: "Niet te vergelijken",
    uncertainExplanation: "Niet te vergelijken betekent dat niet elke plek opnieuw met succes is gescand, of dat de scan niet meer kan vaststellen of het een fout is.",
    comparisonCaveat: "Is een onderdeel omgebouwd, dan kan hetzelfde probleem zowel bij niet meer gevonden als bij nieuw gevonden staan. Voor het eerst gecontroleerd zijn plekken die de vorige scan niet had bekeken. Die problemen hoeven dus niet nieuw te zijn.",
    otherRules: "De vorige scan gebruikte een andere versie van de controleregels. Ook dat kan verschil maken.",
    elements: (count) => count === 1 ? "1 onderdeel" : `${count} onderdelen`,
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
    partBusiness: "Part 1: for your organisation",
    partDevelopers: "Part 2: for developers",
    conclusion: (kinds, places) => `The scan found ${kinds === 1 ? "1 kind of problem" : `${kinds} kinds of problems`} on ${places === 1 ? "1 element" : `${places} elements`} of the website. These can stop visitors with a disability.`,
    noConclusion: "No conclusion: no page was scanned reliably.",
    caveat: "This is an automated quick scan. The result does not mean that the website complies with the law, not even if no failures were found.",
    alsoReviews: (count) => count === 1 ? "1 undecided result still has to be assessed by a person." : `${count} undecided results still have to be assessed by a person.`,
    manualProblems: (count) => `The manual check found problems in ${count === 1 ? "1 part" : `${count} parts`}.`,
    manualOpen: (count) => `${count === 1 ? "1 part" : `${count} parts`} of the manual check still ${count === 1 ? "has" : "have"} to be done.`,
    pagesScanned: (count) => count === 1 ? "1 page was scanned." : `${count} pages were scanned.`,
    unreliableNotice: (pages) => `${pages === 1 ? "1 page" : `${pages} pages`} could not be scanned, or only in part. There may be problems there that are not in this report.`,
    priorities: "What to fix first",
    prioritiesIntro: (shown, total) => shown < total
      ? `These are the ${shown} most important of the ${total} kinds of problems. The most severe come first.`
      : "The most severe problems come first.",
    priorityColumns: ["Problem", "What does a visitor notice?", "Severity", "Effort"],
    plan: "Recommended order",
    phases: {
      now: { title: "Now", explanation: "Critical problems, and serious problems that take little work." },
      next: { title: "Next", explanation: "The other serious problems." },
      later: { title: "Later", explanation: "All remaining problems." },
    },
    nothingHere: "No problems in this step.",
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
    overview: "Overview of all findings",
    overviewIntro: "Each row is one kind of problem. The link leads to the solution and the places in the code.",
    overviewColumns: ["Finding", "Severity", "Effort", "Places"],
    noFindings: "The scan has no findings.",
    problems: "Problems found",
    problemsIntro: "These are failures of WCAG 2.1 level A or AA that the scan established automatically, or that were confirmed in the manual check. The same problem on the same element counts once, even if it appears on several pages.",
    reviews: "Undecided results",
    reviewsIntro: "The scan could not establish whether these are real failures. A person has to assess them. They are not in the counts of the summary.",
    noReviews: "There are no undecided results.",
    bestPractices: "Recommendations",
    bestPracticesIntro: "These points make the website easier to use, but are not WCAG failures. They are not in the counts of the summary.",
    noBestPractices: "There are no further recommendations.",
    preview: "Looking ahead to WCAG 2.2",
    previewIntro: "WCAG 2.2 adds new requirements. Of those, the scan only checks the size of buttons and links. These points are not in the counts of the summary.",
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
    manualRelated: "See the confirmed problem:",
    pages: "Scanned pages",
    pagesIntro: (scanned, skipped) => `The scan looked at ${scanned === 1 ? "1 page" : `${scanned} pages`} on a computer screen (1280 pixels wide) and a phone screen (390 pixels wide).${skipped === 0 ? "" : ` ${skipped === 1 ? "1 other page was found but not scanned." : `${skipped} other pages were found but not scanned.`}`}`,
    onlyNamed: "The pages to scan were chosen beforehand. The scan did not look for other pages.",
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
      "state-failed": "A menu, window or next step could not be opened.",
    },
    cookiesNotAccepted: (pages) => `A cookie notice stayed visible on ${pages === 1 ? "1 page" : `${pages} pages`}. It may have covered part of the page.`,
    about: "About this scan",
    methodTitle: "How the scan works",
    method: [
      "Every page was opened in a real browser and checked with axe-core, a widely used program for accessibility tests. Where configured, menus and windows were opened too, and steps were taken one after another, such as adding a product to the cart.",
      "On the computer screen the scan moved through the page with the Tab key. Anything it noticed is listed under the undecided results, unless a person has assessed it.",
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
    impactLabel: "Severity",
    impact: { critical: "Critical", serious: "Serious", moderate: "Moderate", minor: "Minor", unknown: "To be determined" },
    effortLabel: "Estimated effort",
    effort: { small: "Small", medium: "Medium", large: "Large", unknown: "To be determined" },
    criterionLabel: "WCAG criterion",
    level: "level",
    affectedPages: "Affected pages",
    explanation: "Effect on visitors",
    explanationIfReal: "Effect on visitors if it is a failure",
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
    reviewerNote: "Note",
    dismissed: (count) => count === 1
      ? "1 result was assessed by hand and found not to be a problem. It is not in this report."
      : `${count} results were assessed by hand and found not to be problems. They are not in this report.`,
    comparison: "Comparison with the previous scan",
    comparisonIntro: (date) => `This is what changed since the scan of ${date}. The numbers are elements with a WCAG 2.1 failure.`,
    resolved: "No longer found",
    stillOpen: "Still open",
    added: "Newly found",
    firstChecked: "Checked for the first time",
    uncertain: "Not comparable",
    uncertainExplanation: "Not comparable means that not every place was scanned again with success, or that the scan can no longer establish whether it is a failure.",
    comparisonCaveat: "If an element was rebuilt, the same problem can be listed both as no longer found and as newly found. Checked for the first time means places that the previous scan did not cover, so those problems need not be new.",
    otherRules: "The previous scan used a different version of the rules. That can make a difference too.",
    elements: (count) => count === 1 ? "1 element" : `${count} elements`,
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
