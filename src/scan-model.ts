import { z } from "zod";
import { InvalidInputError, parseJsonWithSchema } from "./schema-errors.js";

/** Increase when a stored scan can no longer be read by older or newer code. */
export const SCAN_SCHEMA_VERSION = 1;

export const viewportSchema = z.strictObject({
  id: z.enum(["desktop", "mobile"]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

/**
 * What was open on the page: "default", a menu or modal from the configuration,
 * or a step of a flow, written as "<flow>/<step>".
 */
export const pageStateSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
});

/** Configured ids never contain a slash, so a flow step cannot be mistaken for a state. */
export function flowStateId(flowId: string, stepId: string): string {
  return `${flowId}/${stepId}`;
}

export function isFlowState(stateId: string): boolean {
  return stateId.includes("/");
}

export const DEFAULT_PAGE_STATE: PageState = { id: "default", label: "Standaard" };

export const wcagCriterionSchema = z.strictObject({
  id: z.string().regex(/^\d\.\d\.\d{1,2}$/, "moet een WCAG-nummer zijn, zoals 1.4.3"),
  level: z.enum(["A", "AA"]),
});

export const impactSchema = z.enum(["critical", "serious", "moderate", "minor"]);

/**
 * `norm` says which rule set the finding belongs to; only "wcag21" counts
 * as a failure in the conclusion. `outcome` separates established failures from results
 * axe could not decide, which a person has to check.
 */
export const normSchema = z.enum(["wcag21", "wcag22", "best-practice"]);
export const outcomeSchema = z.enum(["fail", "review"]);

export const findingNodeSchema = z.strictObject({
  /** Selector path; more than one entry means the element is inside a frame. */
  target: z.array(z.union([z.string(), z.array(z.string())])).min(1),
  html: z.string(),
  summary: z.string(),
});

/** "keyboard" findings come from this tool's keyboard check, not from axe. */
export const findingSourceSchema = z.enum(["axe", "keyboard"]);

export const findingSchema = z.strictObject({
  ruleId: z.string().min(1),
  source: findingSourceSchema,
  norm: normSchema,
  outcome: outcomeSchema,
  impact: impactSchema.nullable(),
  criteria: z.array(wcagCriterionSchema),
  tags: z.array(z.string()),
  help: z.string(),
  description: z.string(),
  helpUrl: z.string(),
  nodes: z.array(findingNodeSchema).min(1),
}).refine(
  (finding) => finding.source === "axe" || finding.outcome === "review",
  { message: "een bevinding van de toetsenbordcheck moet altijd handmatig worden geverifieerd", path: ["outcome"] },
);

/** One element reached with the Tab key, in order. */
export const keyboardStopSchema = z.strictObject({
  target: findingNodeSchema.shape.target,
  description: z.string(),
  /** Whether the element looked different with focus; null when unknown. */
  focusVisible: z.boolean().nullable(),
});

export const keyboardLogSchema = z.strictObject({
  stops: z.array(keyboardStopSchema),
  /** end: focus left the page after the last element; limit: maxTabStops reached; trap: focus got stuck. */
  ending: z.enum(["end", "limit", "trap"]),
});

export const unreliableReasonSchema = z.enum([
  "empty",
  "blocked",
  "error-page",
  "timeout",
  "navigation-failed",
  "scan-failed",
  /** A configured menu, modal or flow step could not be opened. */
  "state-failed",
]);

/**
 * accepted: a configured button was clicked. absent: no banner was seen.
 * not-accepted: something that looks like a banner stayed visible.
 */
export const cookieBannerStatusSchema = z.enum(["accepted", "absent", "not-accepted", "not-checked"]);

const runBase = {
  viewport: viewportSchema,
  state: pageStateSchema,
  finalUrl: z.string().nullable(),
  title: z.string(),
  httpStatus: z.number().int().nullable(),
  cookieBanner: cookieBannerStatusSchema,
  startedAt: z.iso.datetime(),
  durationMs: z.number().nonnegative(),
  warnings: z.array(z.string()),
};

/**
 * One scan of one page, viewport and state. An unreliable run has no place to
 * store findings, so it can never be mistaken for a page without problems.
 */
export const pageRunSchema = z.discriminatedUnion("status", [
  z.strictObject({
    ...runBase,
    status: z.literal("ok"),
    findings: z.array(findingSchema),
    passedRuleIds: z.array(z.string()),
    /** Only for the desktop viewport in the default state. */
    keyboard: keyboardLogSchema.optional(),
  }),
  z.strictObject({
    ...runBase,
    status: z.literal("unreliable"),
    reason: unreliableReasonSchema,
    detail: z.string().min(1),
  }),
]);

export const pageSchema = z.strictObject({
  url: z.url(),
  source: z.enum(["start", "critical", "sitemap", "link", "flow"]),
  runs: z.array(pageRunSchema).min(1),
});

/** The same problem on the same (template) element, wherever it was found. */
export const issueSchema = z.strictObject({
  id: z.string().min(1),
  ruleId: z.string().min(1),
  source: findingSourceSchema,
  norm: normSchema,
  outcome: outcomeSchema,
  impact: impactSchema.nullable(),
  criteria: z.array(wcagCriterionSchema),
  occurrences: z.array(z.strictObject({
    pageUrl: z.url(),
    viewportId: viewportSchema.shape.id,
    stateId: z.string().min(1),
    node: findingNodeSchema,
  })).min(1),
  /** Path relative to the scan file; nothing else, so a report cannot be sent elsewhere. */
  screenshot: z.string().regex(/^screenshots\/[a-z0-9-]+\.jpg$/, "moet screenshots/<id>.jpg zijn").nullable(),
});

/** How the pages were chosen. */
export const crawlSchema = z.strictObject({
  /** Only the pages that were named; the site was not searched for others. */
  onlyNamed: z.boolean().default(false),
  maxPages: z.number().int().positive(),
  sitemap: z.strictObject({
    status: z.enum(["found", "not-found", "not-read"]),
    files: z.array(z.string()),
    pages: z.number().int().nonnegative(),
  }),
  /** Pages that were found but did not fit within maxPages. */
  skippedPages: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
});

export const siteScanSchema = z.strictObject({
  schemaVersion: z.literal(SCAN_SCHEMA_VERSION),
  tool: z.strictObject({
    name: z.string(),
    version: z.string(),
    axeVersion: z.string(),
    browserVersion: z.string(),
  }),
  startUrl: z.url(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  crawl: crawlSchema,
  pages: z.array(pageSchema).min(1),
  /** Every finding, combined over pages, viewports and states. */
  issues: z.array(issueSchema),
});

export type Viewport = z.infer<typeof viewportSchema>;
export type PageState = z.infer<typeof pageStateSchema>;
export type WcagCriterion = z.infer<typeof wcagCriterionSchema>;
export type Impact = z.infer<typeof impactSchema>;
export type Norm = z.infer<typeof normSchema>;
export type Outcome = z.infer<typeof outcomeSchema>;
export type FindingNode = z.infer<typeof findingNodeSchema>;
export type Finding = z.infer<typeof findingSchema>;
export type KeyboardStop = z.infer<typeof keyboardStopSchema>;
export type KeyboardLog = z.infer<typeof keyboardLogSchema>;
export type UnreliableReason = z.infer<typeof unreliableReasonSchema>;
export type CookieBannerStatus = z.infer<typeof cookieBannerStatusSchema>;
export type PageRun = z.infer<typeof pageRunSchema>;
export type ScannedPage = z.infer<typeof pageSchema>;
export type Crawl = z.infer<typeof crawlSchema>;
export type Issue = z.infer<typeof issueSchema>;
export type SiteScan = z.infer<typeof siteScanSchema>;

export function parseSiteScan(text: string, source: string): SiteScan {
  // Check the version first: a different version would otherwise produce a
  // long list of confusing field errors.
  const { schemaVersion } = parseJsonWithSchema(
    z.object({ schemaVersion: z.number() }),
    text,
    source,
  );
  if (schemaVersion !== SCAN_SCHEMA_VERSION) {
    throw new InvalidInputError(
      `${source} heeft schemaversie ${schemaVersion}, maar deze tool leest versie ${SCAN_SCHEMA_VERSION}.`,
    );
  }
  return parseJsonWithSchema(siteScanSchema, text, source);
}
