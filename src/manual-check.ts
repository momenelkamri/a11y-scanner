import { z } from "zod";
import type { Language } from "./rule-texts.js";
import type { Issue } from "./scan-model.js";
import { parseJsonWithSchema } from "./schema-errors.js";

/** Lies next to the scan file; the reviewer fills it in by hand. */
export const MANUAL_CHECK_FILE = "handmatig.json";

interface ManualCheckItem {
  id: string;
  criteria: string[];
  nl: { title: string; check: string };
  en: { title: string; check: string };
}

/** What a script cannot judge and a person has to look at. */
export const MANUAL_CHECK_ITEMS = [
  {
    id: "alt-texts",
    criteria: ["1.1.1"],
    nl: { title: "Inhoud van alt-teksten", check: "Beschrijven de alt-teksten wat er op de afbeelding te zien is of wat de link doet? Hebben versieringen een lege alt-tekst?" },
    en: { title: "Content of alt texts", check: "Do the alt texts describe what the image shows or what the link does? Do decorative images have an empty alt text?" },
  },
  {
    id: "reading-order",
    criteria: ["1.3.2"],
    nl: { title: "Leesvolgorde", check: "Is de inhoud nog logisch als de pagina van boven naar beneden wordt voorgelezen?" },
    en: { title: "Reading order", check: "Does the content still make sense when the page is read aloud from top to bottom?" },
  },
  {
    id: "error-messages",
    criteria: ["3.3.1", "3.3.3"],
    nl: { title: "Foutmeldingen in formulieren", check: "Zegt de melding in tekst bij welk veld het misgaat en wat de oplossing is? Leest een schermlezer de melding voor?" },
    en: { title: "Error messages in forms", check: "Does the message say in text which field is wrong and how to fix it? Does a screen reader announce it?" },
  },
  {
    id: "keyboard",
    criteria: ["2.1.1", "2.1.2", "2.4.3", "2.4.7"],
    nl: { title: "Bediening met het toetsenbord", check: "Is alles zonder muis te bedienen, zoals het menu, zoeken, formulieren en in een webshop het afrekenen? Is steeds te zien waar de focus is?" },
    en: { title: "Keyboard operation", check: "Can everything be operated without a mouse, such as the menu, search, forms and, in a web shop, the checkout? Can you always see where the focus is?" },
  },
  {
    id: "screen-reader",
    criteria: ["1.3.1", "4.1.2", "4.1.3"],
    nl: { title: "Gebruik met een schermlezer", check: "Zijn het menu, de inhoud, formulieren en in een webshop de winkelwagen en betaling te begrijpen en te bedienen met een schermlezer?" },
    en: { title: "Use with a screen reader", check: "Can the menu, the content, forms and, in a web shop, the cart and payment be understood and operated with a screen reader?" },
  },
  {
    id: "zoom",
    criteria: ["1.4.4", "1.4.10"],
    nl: { title: "Vergroten", check: "Is alles nog te lezen en te bedienen bij 200% en 400% zoom, zonder opzij te scrollen?" },
    en: { title: "Zoom", check: "Can everything still be read and operated at 200% and 400% zoom, without scrolling sideways?" },
  },
  {
    id: "media",
    criteria: ["1.2.1", "1.2.2", "1.2.5"],
    nl: { title: "Video en geluid", check: "Hebben video's ondertiteling? Is er een tekst of gesproken beschrijving voor wat alleen te zien of te horen is?" },
    en: { title: "Video and audio", check: "Do videos have captions? Is there a text or spoken description for what can only be seen or heard?" },
  },
] as const satisfies ManualCheckItem[];

export const manualStatusSchema = z.enum(["not-checked", "ok", "problem", "not-applicable"]);
export type ManualStatus = z.infer<typeof manualStatusSchema>;

/** What the reviewer decided about one issue of the scan. */
export const verdictSchema = z.enum(["confirmed", "dismissed"]);
export type Verdict = z.infer<typeof verdictSchema>;

const ITEM_IDS = MANUAL_CHECK_ITEMS.map(({ id }) => id) as [string, ...string[]];

const manualCheckSchema = z.strictObject({
  checkedBy: z.string().trim().default(""),
  checkedOn: z.union([z.literal(""), z.iso.date("moet een datum zijn, zoals 2026-12-31")]).default(""),
  items: z.array(z.strictObject({
    id: z.enum(ITEM_IDS),
    /** Only there to help the person who fills in the file. */
    check: z.string().optional(),
    status: manualStatusSchema.default("not-checked"),
    notes: z.string().trim().default(""),
  })).refine(
    (items) => new Set(items.map(({ id }) => id)).size === items.length,
    "elke id mag maar één keer voorkomen",
  ).default([]),
  /** Judgements of single issues, by the id that the report shows as "Kenmerk". */
  findings: z.array(z.strictObject({
    id: z.string().min(1),
    verdict: verdictSchema,
    notes: z.string().trim().default(""),
  })).refine(
    (findings) => new Set(findings.map(({ id }) => id)).size === findings.length,
    "elke id mag maar één keer voorkomen",
  ).default([]),
}).superRefine(({ items, findings }, context) => {
  // A confirmed issue can be the description. The form checks that it belongs to the question.
  if (findings.some(({ verdict }) => verdict === "confirmed")) {
    return;
  }
  items.forEach(({ status, notes }, index) => {
    if (status === "problem" && notes === "") {
      context.addIssue({ code: "custom", message: "beschrijf het gevonden probleem", path: ["items", index, "notes"] });
    }
  });
});

export type ManualCheck = z.output<typeof manualCheckSchema>;

export function parseManualCheck(text: string, source: string): ManualCheck {
  return parseJsonWithSchema(manualCheckSchema, text, source);
}

/** An empty checklist, with the questions in it. */
export function manualCheckTemplate(language: Language): ManualCheck {
  return {
    checkedBy: "",
    checkedOn: "",
    items: MANUAL_CHECK_ITEMS.map((item) => ({
      id: item.id,
      check: item[language].check,
      status: "not-checked",
      notes: "",
    })),
    findings: [],
  };
}

export interface ManualResult {
  item: (typeof MANUAL_CHECK_ITEMS)[number];
  status: ManualStatus;
  notes: string;
  /** Issues with the same WCAG criterion that the reviewer confirmed. */
  confirmedIds: string[];
  /** The answer said there was no problem, but a confirmed issue says otherwise. */
  corrected: boolean;
}

/** The answers as the report shows them. A confirmed issue outweighs an answer that denies it. */
export function manualResults(manual: ManualCheck, issues: Pick<Issue, "id" | "criteria">[]): ManualResult[] {
  const confirmed = new Set(manual.findings.filter(({ verdict }) => verdict === "confirmed").map(({ id }) => id));
  return MANUAL_CHECK_ITEMS.map((item) => {
    const criteria: readonly string[] = item.criteria;
    const answer = manual.items.find(({ id }) => id === item.id);
    const status = answer?.status ?? "not-checked";
    const confirmedIds = issues
      .filter((issue) => confirmed.has(issue.id) && issue.criteria.some(({ id }) => criteria.includes(id)))
      .map(({ id }) => id);
    const corrected = confirmedIds.length > 0 && (status === "ok" || status === "not-applicable");
    return { item, status: corrected ? "problem" : status, notes: answer?.notes ?? "", confirmedIds, corrected };
  });
}

/** Tells the reviewer which answers the report shows differently, and why. */
export function correctionNotices(manual: ManualCheck, issues: Pick<Issue, "id" | "criteria">[]): string[] {
  return manualResults(manual, issues)
    .filter(({ corrected }) => corrected)
    .map(({ item }) => `Bij "${item.nl.title}" koos je geen probleem, maar je bevestigde wel een melding die daarbij hoort. Het rapport toont daarom "Probleem gevonden".`);
}
