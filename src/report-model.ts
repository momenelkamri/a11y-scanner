import { ruleText, type CodeExample, type Effort, type Language, type RuleText } from "./rule-texts.js";
import type { Finding, Impact, Issue, PageRun, SiteScan, WcagCriterion } from "./scan-model.js";

/** All issues of one rule: one explanation, with every element it applies to. */
export interface RuleGroup {
  ruleId: string;
  outcome: Issue["outcome"];
  text: RuleText;
  effort: Effort | null;
  example?: CodeExample;
  /** The rule has no text of its own, so the report shows a general one. */
  isFallback: boolean;
  impact: Impact | null;
  criteria: WcagCriterion[];
  helpUrl: string | undefined;
  issues: Issue[];
  pageUrls: string[];
}

export interface Deduction {
  group: RuleGroup;
  widespread: boolean;
  points: number;
}

export interface Score {
  /** 0 to 100, or null when no page was scanned reliably. */
  value: number | null;
  deductions: Deduction[];
}

export interface UnreliableRun {
  pageUrl: string;
  run: Extract<PageRun, { status: "unreliable" }>;
}

export interface ReportModel {
  scan: SiteScan;
  language: Language;
  score: Score;
  /** Established WCAG 2.1 failures; the only findings that affect the score. */
  failures: RuleGroup[];
  reviews: RuleGroup[];
  bestPractices: RuleGroup[];
  wcag22: RuleGroup[];
  /** Pages with at least one successful run. */
  scannedPages: number;
  unreliableRuns: UnreliableRun[];
  missingTexts: string[];
}

export const IMPACTS: Impact[] = ["critical", "serious", "moderate", "minor"];
const EFFORTS: Effort[] = ["small", "medium", "large"];

/** Points per kind of problem, however many elements have it. */
export const IMPACT_POINTS: Record<Impact, number> = { critical: 10, serious: 7, moderate: 4, minor: 2 };
export const WIDESPREAD_FACTOR = 1.5;

const FALLBACK: Record<Language, (help: string) => RuleText> = {
  nl: (help) => ({
    title: `Technisch aandachtspunt: ${help}`,
    explanation: "Een automatische regel vond hier een mogelijke drempel voor mensen die hulpsoftware gebruiken. Voor deze regel is nog geen uitleg in gewone taal beschikbaar.",
    fix: "Bekijk de technische uitleg via de link hieronder en laat een ontwikkelaar dit beoordelen.",
  }),
  en: (help) => ({
    title: `Technical point of attention: ${help}`,
    explanation: "An automated rule found a possible barrier for people who use assistive technology. No plain explanation is available for this rule yet.",
    fix: "See the technical explanation through the link below and have a developer assess it.",
  }),
};

const POSSIBLE: Record<Language, (title: string) => string> = {
  nl: (title) => `Mogelijk: ${lowerFirst(title)}`,
  en: (title) => `Possible: ${lowerFirst(title)}`,
};

function lowerFirst(title: string): string {
  // Leave abbreviations such as "SVG" alone.
  return /^[A-Z][a-z]/.test(title) ? title[0].toLowerCase() + title.slice(1) : title;
}

function impactRank(impact: Impact | null): number {
  return impact === null ? IMPACTS.length : IMPACTS.indexOf(impact);
}

function effortRank(effort: Effort | null): number {
  return effort === null ? EFFORTS.length : EFFORTS.indexOf(effort);
}

/** Most serious first, then most widespread, then easiest to repair. */
function byPriority(a: RuleGroup, b: RuleGroup): number {
  return impactRank(a.impact) - impactRank(b.impact) ||
    b.pageUrls.length - a.pageUrls.length ||
    effortRank(a.effort) - effortRank(b.effort) ||
    a.ruleId.localeCompare(b.ruleId);
}

function groupIssues(issues: Issue[], findings: ReadonlyMap<string, Finding>, language: Language): RuleGroup[] {
  const groups = new Map<string, Issue[]>();
  for (const issue of issues) {
    const key = `${issue.ruleId}\n${issue.outcome}`;
    groups.set(key, [...(groups.get(key) ?? []), issue]);
  }
  return [...groups.values()].map((members): RuleGroup => {
    const [first] = members;
    const finding = findings.get(first.ruleId);
    const known = ruleText(first.ruleId, language);
    const { title, explanation, fix } = known ?? FALLBACK[language](finding?.help ?? first.ruleId);
    // A rule that could not decide must not read as an established failure.
    const isDoubt = first.outcome === "review" && first.source === "axe";
    const helpUrl = finding?.helpUrl;
    return {
      ruleId: first.ruleId,
      outcome: first.outcome,
      text: { title: isDoubt ? POSSIBLE[language](title) : title, explanation, fix },
      effort: known?.effort ?? null,
      example: known?.example,
      isFallback: known === undefined,
      impact: members.map(({ impact }) => impact).sort((a, b) => impactRank(a) - impactRank(b))[0],
      criteria: first.criteria,
      // The scan file may come from elsewhere: never link to another scheme.
      helpUrl: helpUrl !== undefined && /^https:\/\//.test(helpUrl) ? helpUrl : undefined,
      issues: members,
      pageUrls: [...new Set(members.flatMap(({ occurrences }) => occurrences.map(({ pageUrl }) => pageUrl)))],
    };
  }).sort(byPriority);
}

/**
 * Starts at 100 and subtracts points per kind of problem, not per element: a
 * shop with a thousand products would otherwise always end at zero. A problem
 * on more than half of the scanned pages counts one and a half times.
 */
export function calculateScore(failures: RuleGroup[], scannedPages: number): Score {
  const deductions = failures.map((group): Deduction => {
    const widespread = group.pageUrls.length > 1 && group.pageUrls.length > scannedPages / 2;
    const points = group.impact === null ? IMPACT_POINTS.minor : IMPACT_POINTS[group.impact];
    return { group, widespread, points: widespread ? points * WIDESPREAD_FACTOR : points };
  });
  const total = deductions.reduce((sum, { points }) => sum + points, 0);
  // Rounded down, so a site with failures never gets the full score.
  return { value: scannedPages === 0 ? null : Math.max(0, Math.floor(100 - total)), deductions };
}

export function buildReportModel(scan: SiteScan, language: Language): ReportModel {
  const findings = new Map<string, Finding>();
  const unreliableRuns: UnreliableRun[] = [];
  for (const page of scan.pages) {
    for (const run of page.runs) {
      if (run.status === "unreliable") {
        unreliableRuns.push({ pageUrl: page.url, run });
        continue;
      }
      for (const finding of run.findings) {
        findings.set(finding.ruleId, finding);
      }
    }
  }
  const select = (test: (issue: Issue) => boolean): RuleGroup[] =>
    groupIssues(scan.issues.filter(test), findings, language);
  const failures = select(({ norm, outcome }) => norm === "wcag21" && outcome === "fail");
  const reviews = select(({ norm, outcome }) => norm === "wcag21" && outcome === "review");
  const bestPractices = select(({ norm }) => norm === "best-practice");
  const wcag22 = select(({ norm }) => norm === "wcag22");
  const scannedPages = scan.pages.filter(({ runs }) => runs.some(({ status }) => status === "ok")).length;
  return {
    scan,
    language,
    score: calculateScore(failures, scannedPages),
    failures,
    reviews,
    bestPractices,
    wcag22,
    scannedPages,
    unreliableRuns,
    missingTexts: [...new Set([...failures, ...reviews, ...bestPractices, ...wcag22]
      .filter(({ isFallback }) => isFallback)
      .map(({ ruleId }) => ruleId))].sort(),
  };
}

/** Reads the measured colours from axe's English message, if they are there. */
export function readContrast(
  summary: string,
): { ratio: string; expected: string; foreground: string; background: string } | undefined {
  const match = /contrast of ([\d.]+) \(foreground color: (#[0-9a-f]{3,8}), background color: (#[0-9a-f]{3,8}),[\s\S]*?Expected contrast ratio of ([\d.]+):1/i
    .exec(summary);
  return match === null
    ? undefined
    : { ratio: match[1], foreground: match[2], background: match[3], expected: match[4] };
}

export type ContrastObstacle = "gradient" | "image" | "overlap";

/** Why axe could not measure the contrast, for the most common reasons. */
export function readContrastObstacle(summary: string): ContrastObstacle | undefined {
  return /background gradient/i.test(summary)
    ? "gradient"
    : /background image/i.test(summary)
      ? "image"
      : /overlap|obscured/i.test(summary) ? "overlap" : undefined;
}
