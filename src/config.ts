import { readFile } from "node:fs/promises";
import { z } from "zod";
import { DEFAULT_PAGE_STATE, viewportSchema } from "./scan-model.js";
import { InvalidInputError, parseJsonWithSchema, parseWithSchema } from "./schema-errors.js";

const text = z.string().trim().min(1);

/** A path on the scanned site ("/contact") or a full HTTP(S) address. */
const pageAddress = text.refine(
  (value) => value.startsWith("/") ? !value.startsWith("//") : /^https?:\/\//i.test(value) && URL.canParse(value),
  "moet met / beginnen of een volledig http(s)-adres zijn",
);

const stateSchema = z.strictObject({
  id: text
    .regex(/^[a-z0-9-]+$/, "mag alleen kleine letters, cijfers en streepjes bevatten")
    .refine((id) => id !== DEFAULT_PAGE_STATE.id, `"${DEFAULT_PAGE_STATE.id}" is gereserveerd`),
  label: text,
  /** Elements to click, in order, to reach this state. Nothing else is clicked. */
  click: z.array(text).min(1),
  /** Element that must be visible before the state counts as open. */
  waitFor: text,
  /** Pages on which to try this state; every page when omitted. */
  pages: z.array(pageAddress).min(1).optional(),
  viewports: z.array(viewportSchema.shape.id).min(1).optional(),
});

export const configSchema = z.strictObject({
  language: z.enum(["nl", "en"]).default("nl"),
  maxPages: z.number().int().min(1).max(500).default(25),
  criticalUrls: z.array(pageAddress).default([]),
  /** Pause between two page loads, to spare the client's server. */
  pauseMs: z.number().int().min(0).max(60_000).default(1_000),
  concurrency: z.number().int().min(1).max(4).default(1),
  navigationTimeoutMs: z.number().int().min(1_000).max(120_000).default(30_000),
  /** How long slow content gets to appear before a page counts as empty. */
  contentTimeoutMs: z.number().int().min(0).max(60_000).default(10_000),
  /** Upper limit for one page in one viewport, whatever the page does. */
  pageTimeoutMs: z.number().int().min(5_000).max(600_000).default(120_000),
  /** Visible characters a page needs before it counts as loaded. */
  minTextLength: z.number().int().min(0).default(50),
  cookieBanner: z.strictObject({
    acceptSelectors: z.array(text).default([]),
  }).prefault({}),
  states: z.array(stateSchema).default([]).refine(
    (states) => new Set(states.map(({ id }) => id)).size === states.length,
    "elke id mag maar één keer voorkomen",
  ),
  report: z.strictObject({
    clientName: text.optional(),
    companyName: text.optional(),
    /** Path to an image, relative to the configuration file. */
    logo: text.optional(),
    color: z.string().regex(/^#[0-9a-f]{6}$/i, "moet een kleurcode zijn, zoals #1a5fb4").optional(),
  }).prefault({}),
});

export type ScanConfig = z.output<typeof configSchema>;
export type StateConfig = z.output<typeof stateSchema>;

export function parseConfig(value: unknown, source = "De configuratie"): ScanConfig {
  return parseWithSchema(configSchema, value, source);
}

export async function loadConfig(path: string | undefined): Promise<ScanConfig> {
  if (path === undefined) {
    return parseConfig({});
  }
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "onbekende fout";
    throw new InvalidInputError(`Configbestand ${path} kan niet worden gelezen (${code}).`);
  }
  return parseJsonWithSchema(configSchema, content, `Configbestand ${path}`);
}
