import type { Page } from "playwright";
import { runAxe } from "./axe-findings.js";
import type { ScanConfig } from "./config.js";
import { waitForContent, type PageProblem } from "./page-readiness.js";
import { PROXY_ERROR_HEADER } from "./pinned-proxy.js";
import { DEFAULT_PAGE_STATE, type PageRun, type Viewport } from "./scan-model.js";
import { WarningLog, type GuardedPage, type ScanSession } from "./scan-session.js";
import { parsePublicHttpUrl } from "./url-security.js";

const LOAD_TIMEOUT_MS = 10_000;
const NETWORK_IDLE_TIMEOUT_MS = 5_000;
const CLOSE_TIMEOUT_MS = 5_000;
const MAX_SCROLL_STEPS = 20;
const SCROLL_PAUSE_MS = 100;

export type PageScanOptions = Pick<
  ScanConfig,
  "navigationTimeoutMs" | "contentTimeoutMs" | "pageTimeoutMs" | "minTextLength"
>;

/** Lets the caller look at a page while it is open. */
export interface PageHooks {
  /** Receives every link on a page that loaded correctly. */
  onLinks?: (links: string[]) => void;
}

const MAX_LINKS = 2_000;

type PageFacts = Pick<PageRun, "finalUrl" | "title" | "httpStatus">;
type Result = Pick<Extract<PageRun, { status: "ok" }>, "findings" | "passedRuleIds">;

class UnreliablePageError extends Error {
  readonly problem: PageProblem;

  constructor(problem: PageProblem) {
    super(problem.detail);
    this.problem = problem;
  }
}

/**
 * Scans one page in one viewport. Never throws for a problem with the page:
 * that becomes an unreliable run, so the rest of the site can continue.
 */
export async function scanPage(
  session: ScanSession,
  url: string,
  viewport: Viewport,
  options: PageScanOptions,
  hooks: PageHooks = {},
): Promise<PageRun> {
  const startedAt = new Date();
  const warnings = new WarningLog();
  const facts: PageFacts = { finalUrl: null, title: "", httpStatus: null };
  let guarded: GuardedPage | undefined;
  let result: Result | undefined;
  let problem: PageProblem | undefined;

  try {
    result = await withTimeout(options.pageTimeoutMs, async () => {
      guarded = await session.openPage(viewport, warnings);
      return loadAndAnalyze(session, guarded, url, options, facts, warnings, hooks);
    });
  } catch (error) {
    problem = error instanceof UnreliablePageError
      ? error.problem
      : { reason: "scan-failed", detail: `De scan van deze pagina is mislukt: ${firstLine(error)}` };
  } finally {
    // A frozen page may not respond to closing either.
    await withTimeout(CLOSE_TIMEOUT_MS, async () => guarded?.context.close()).catch(() => undefined);
  }

  const run = {
    viewport,
    state: DEFAULT_PAGE_STATE,
    ...facts,
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    warnings: warnings.list(),
  };
  return result === undefined
    ? { ...run, status: "unreliable", ...(problem as PageProblem) }
    : { ...run, status: "ok", ...result };
}

async function loadAndAnalyze(
  session: ScanSession,
  guarded: GuardedPage,
  url: string,
  options: PageScanOptions,
  facts: PageFacts,
  warnings: WarningLog,
  hooks: PageHooks,
): Promise<Result> {
  const { page } = guarded;
  let proxyFailed = false;
  // Follow every navigation: a bot check can replace itself with the real page.
  page.on("response", (response) => {
    try {
      if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) {
        facts.httpStatus = response.status();
        proxyFailed = response.headers()[PROXY_ERROR_HEADER] !== undefined;
      }
    } catch {
      // The frame is already gone.
    }
  });

  const navigationProblem = (fallback: string): UnreliablePageError => {
    const reason = guarded.blockedNavigation() ?? session.connectionFailure(new URL(url).hostname) ?? fallback;
    return new UnreliablePageError({
      reason: "navigation-failed",
      detail: `De pagina kon niet worden geopend: ${reason}`,
    });
  };

  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: options.navigationTimeoutMs });
  } catch (error) {
    if (isTimeout(error)) {
      throw new UnreliablePageError({
        reason: "timeout",
        detail: `De pagina reageerde niet binnen ${options.navigationTimeoutMs / 1000} seconden.`,
      });
    }
    throw navigationProblem(firstLine(error));
  }
  if (proxyFailed) {
    // The status came from our own proxy, not from the site.
    facts.httpStatus = null;
    throw navigationProblem("geen verbinding");
  }
  if (!(await settles(page, "load", LOAD_TIMEOUT_MS))) {
    warnings.add("De pagina was na 10 seconden nog niet volledig geladen.");
  }
  await settles(page, "networkidle", NETWORK_IDLE_TIMEOUT_MS);

  const { snapshot, problem } = await waitForContent(page, () => facts.httpStatus, options);
  facts.title = snapshot.title;
  if (guarded.blockedNavigation() !== undefined) {
    throw navigationProblem("geblokkeerd");
  }
  facts.finalUrl = parsePublicHttpUrl(page.url(), session.policy).toString();
  if (problem !== undefined) {
    throw new UnreliablePageError(problem);
  }

  await scrollThrough(page);
  if (hooks.onLinks !== undefined) {
    hooks.onLinks(await page.evaluate((max) =>
      [...document.querySelectorAll<HTMLAnchorElement | HTMLAreaElement>("a[href], area[href]")]
        .slice(0, max)
        .map((link) => link.href), MAX_LINKS));
  }
  return runAxe(page);
}

/** Scrolls down and back up, so content that loads on scroll is scanned too. */
async function scrollThrough(page: Page): Promise<void> {
  for (let step = 1; step <= MAX_SCROLL_STEPS; step += 1) {
    const atEnd = await page.evaluate((index) => {
      window.scrollTo({ top: index * window.innerHeight, behavior: "instant" });
      return window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
    }, step);
    await page.waitForTimeout(SCROLL_PAUSE_MS);
    if (atEnd) {
      break;
    }
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await settles(page, "networkidle", NETWORK_IDLE_TIMEOUT_MS);
}

async function settles(page: Page, state: "load" | "networkidle", timeout: number): Promise<boolean> {
  try {
    await page.waitForLoadState(state, { timeout });
    return true;
  } catch (error) {
    if (isTimeout(error)) {
      return false;
    }
    throw error;
  }
}

async function withTimeout<T>(timeoutMs: number, action: () => Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new UnreliablePageError({
      reason: "timeout",
      detail: `De pagina was na ${timeoutMs / 1000} seconden nog niet klaar.`,
    })), timeoutMs);
  });
  try {
    return await Promise.race([action(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split("\n", 1)[0];
}
