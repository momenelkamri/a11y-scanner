import type { Page } from "playwright";
import { runAxe } from "./axe-findings.js";
import type { ScanConfig, StateConfig } from "./config.js";
import { acceptCookieBanner } from "./cookie-banner.js";
import { checkKeyboard } from "./keyboard-check.js";
import { captureFindings, type ScreenshotStore } from "./screenshots.js";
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
const STATE_ACTION_TIMEOUT_MS = 5_000;
const STATE_SETTLE_MS = 300;

export type PageScanOptions = Pick<
  ScanConfig,
  "navigationTimeoutMs" | "contentTimeoutMs" | "pageTimeoutMs" | "minTextLength" | "cookieBanner" | "keyboard"
>;

/** Lets the caller look at a page while it is open. */
export interface PageHooks {
  /** Receives every link on a page that loaded correctly. */
  onLinks?: (links: string[]) => void;
  /** Where to keep a screenshot of each issue. */
  screenshots?: ScreenshotStore;
}

const MAX_LINKS = 2_000;

type PageFacts = Pick<PageRun, "finalUrl" | "title" | "httpStatus" | "cookieBanner">;
type Result = Pick<Extract<PageRun, { status: "ok" }>, "findings" | "passedRuleIds" | "keyboard">;

/** The first element of a state that applies to every page is not on this page. */
class StateNotOnPageError extends Error {}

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
  return await scanRun(session, url, viewport, options, hooks, undefined) as PageRun;
}

/**
 * Opens a menu or modal by clicking the configured elements and scans the
 * page in that state. When `required` is false (the state applies to every
 * page) and its first element is not on this page, nothing is scanned and
 * the result is undefined.
 */
export async function scanState(
  session: ScanSession,
  url: string,
  viewport: Viewport,
  state: StateConfig,
  required: boolean,
  options: PageScanOptions,
  hooks: PageHooks = {},
): Promise<PageRun | undefined> {
  return scanRun(session, url, viewport, options, hooks, { config: state, required });
}

interface StateRequest {
  config: StateConfig;
  required: boolean;
}

async function scanRun(
  session: ScanSession,
  url: string,
  viewport: Viewport,
  options: PageScanOptions,
  hooks: PageHooks,
  state: StateRequest | undefined,
): Promise<PageRun | undefined> {
  const startedAt = new Date();
  const warnings = new WarningLog();
  const facts: PageFacts = { finalUrl: null, title: "", httpStatus: null, cookieBanner: "not-checked" };
  let guarded: GuardedPage | undefined;
  let result: Result | undefined;
  let problem: PageProblem | undefined;

  try {
    result = await withTimeout(options.pageTimeoutMs, async () => {
      guarded = await session.openPage(viewport, warnings);
      return loadAndAnalyze(session, guarded, url, options, facts, warnings, hooks, state, viewport);
    });
  } catch (error) {
    if (error instanceof StateNotOnPageError) {
      return undefined;
    }
    problem = error instanceof UnreliablePageError
      ? error.problem
      : { reason: "scan-failed", detail: `De scan van deze pagina is mislukt: ${firstLine(error)}` };
  } finally {
    // A frozen page may not respond to closing either.
    await withTimeout(CLOSE_TIMEOUT_MS, async () => guarded?.context.close()).catch(() => undefined);
  }

  const run = {
    viewport,
    state: state === undefined ? DEFAULT_PAGE_STATE : { id: state.config.id, label: state.config.label },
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
  state: StateRequest | undefined,
  viewport: Viewport,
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

  const cookies = await acceptCookieBanner(page, options.cookieBanner);
  facts.cookieBanner = cookies.status;
  if (cookies.detail !== undefined) {
    warnings.add(cookies.detail);
  }
  if (cookies.status === "accepted") {
    // Some consent tools reload the page after accepting.
    await settles(page, "load", LOAD_TIMEOUT_MS);
    await settles(page, "networkidle", NETWORK_IDLE_TIMEOUT_MS);
  }

  const { snapshot, problem } = await waitForContent(page, () => facts.httpStatus, options);
  facts.title = snapshot.title;
  if (guarded.blockedNavigation() !== undefined) {
    throw navigationProblem("geblokkeerd");
  }
  facts.finalUrl = parsePublicHttpUrl(page.url(), session.policy).toString();
  if (problem !== undefined) {
    if (cookies.status === "not-accepted") {
      problem.detail += " De cookiebanner kon niet worden geaccepteerd en verbergt mogelijk de inhoud.";
    }
    throw new UnreliablePageError(problem);
  }

  if (state !== undefined) {
    await openState(page, state);
    if (guarded.blockedNavigation() !== undefined) {
      throw navigationProblem("geblokkeerd");
    }
    const result = await runAxe(page);
    await capture(page, result.findings, hooks, warnings);
    return result;
  }

  await scrollThrough(page);
  if (facts.cookieBanner === "absent") {
    // A banner that appeared only after the page had loaded.
    const late = await acceptCookieBanner(page, options.cookieBanner);
    if (late.status !== "absent") {
      facts.cookieBanner = late.status;
      if (late.detail !== undefined) {
        warnings.add(late.detail);
      }
    }
  }
  if (hooks.onLinks !== undefined) {
    hooks.onLinks(await page.evaluate((max) =>
      [...document.querySelectorAll<HTMLAnchorElement | HTMLAreaElement>("a[href], area[href]")]
        .slice(0, max)
        .map((link) => link.href), MAX_LINKS));
  }
  const result: Result = await runAxe(page);
  await capture(page, result.findings, hooks, warnings);
  if (options.keyboard.enabled && viewport.id === "desktop") {
    try {
      const keyboard = await checkKeyboard(page, options.keyboard);
      result.findings.push(...keyboard.findings);
      result.keyboard = keyboard.log;
      // Without focus, so the screenshot shows what the visitor sees.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
      await capture(page, keyboard.findings, hooks, warnings);
    } catch (error) {
      warnings.add(`De toetsenbordcheck is niet afgerond: ${firstLine(error)}`);
    }
  }
  return result;
}

async function capture(page: Page, findings: Result["findings"], hooks: PageHooks, warnings: WarningLog): Promise<void> {
  if (hooks.screenshots === undefined) {
    return;
  }
  try {
    await captureFindings(page, findings, hooks.screenshots);
  } catch (error) {
    warnings.add(`Niet alle schermafbeeldingen konden worden gemaakt: ${firstLine(error)}`);
  }
}

async function openState(page: Page, { config, required }: StateRequest): Promise<void> {
  const failed = (detail: string): UnreliablePageError =>
    new UnreliablePageError({ reason: "state-failed", detail: `Toestand "${config.label}": ${detail}` });
  const before = withoutHash(page.url());

  for (const [index, selector] of config.click.entries()) {
    const element = page.locator(selector).filter({ visible: true }).first();
    let found: boolean;
    try {
      found = await element.count() > 0;
    } catch (error) {
      throw failed(`${selector} is geen geldige selector (${firstLine(error)}).`);
    }
    if (!found) {
      if (index === 0 && !required) {
        throw new StateNotOnPageError();
      }
      throw failed(`${selector} is niet gevonden of niet zichtbaar.`);
    }
    try {
      await element.click({ timeout: STATE_ACTION_TIMEOUT_MS });
    } catch (error) {
      throw failed(`klikken op ${selector} lukte niet (${firstLine(error)}).`);
    }
  }

  try {
    await page.locator(config.waitFor).first().waitFor({ state: "visible", timeout: STATE_ACTION_TIMEOUT_MS });
  } catch {
    throw failed(`${config.waitFor} werd niet zichtbaar na het klikken.`);
  }
  if (withoutHash(page.url()) !== before) {
    throw failed("de klik opende een andere pagina.");
  }
  // Give opening animations and content loaded on opening a moment.
  await page.waitForTimeout(STATE_SETTLE_MS);
  await settles(page, "networkidle", NETWORK_IDLE_TIMEOUT_MS);
}

function withoutHash(url: string): string {
  return url.replace(/#.*$/, "");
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
