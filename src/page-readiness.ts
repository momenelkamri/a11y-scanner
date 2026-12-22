import type { Page } from "playwright";
import type { UnreliableReason } from "./scan-model.js";

export interface PageProblem {
  reason: UnreliableReason;
  detail: string;
}

/** What a visitor can see on the page at one moment. */
export interface PageSnapshot {
  contentType: string;
  title: string;
  heading: string;
  textLength: number;
  /** The page has a main area, but nothing is visible in it. */
  mainIsEmpty: boolean;
  hasChallenge: boolean;
}

export interface ReadinessOptions {
  contentTimeoutMs: number;
  minTextLength: number;
}

const POLL_INTERVAL_MS = 250;
/** Bot checks are short pages; longer pages merely mention these words. */
const MAX_CHALLENGE_TEXT_LENGTH = 2_000;

const CHALLENGE_TITLE =
  /^(just a moment|een moment geduld|attention required|access denied|pardon our interruption|checking your browser|verify(ing)? (that )?you are (a )?human|robot check|are you a robot)/i;
const ERROR_TEXT =
  /\b(pagina|page) (is )?(niet gevonden|not found|bestaat niet|could ?n[o']?t be found|does ?n[o']?t exist)|^404\b|^(error|fout)[\s:]*(404|410|5\d\d)\b|\b(404|410|500|502|503|504)\b[\s:|–-]*(error|fout|not found|niet gevonden|internal server|bad gateway|service unavailable|gateway time-?out)/i;

/**
 * Waits until the page shows content that no longer changes, or until the
 * time is up. Returns the problem that makes a scan unreliable, if any.
 */
export async function waitForContent(
  page: Page,
  httpStatus: () => number | null,
  options: ReadinessOptions,
): Promise<{ snapshot: PageSnapshot; problem: PageProblem | undefined }> {
  const deadline = Date.now() + options.contentTimeoutMs;
  let previousLength = -1;
  for (;;) {
    let snapshot: PageSnapshot;
    try {
      snapshot = await takeSnapshot(page);
    } catch (error) {
      // The page navigated while we were looking; look again at the new page.
      if (!isNavigationInterruption(error) || Date.now() >= deadline) {
        throw error;
      }
      previousLength = -1;
      await page.waitForTimeout(POLL_INTERVAL_MS);
      continue;
    }
    const problem = findPageProblem(snapshot, httpStatus(), options.minTextLength);
    const isStable = snapshot.textLength === previousLength;
    // An error page stays an error page; other problems may still resolve,
    // for example when content loads late or a bot check passes by itself.
    if (problem?.reason === "error-page" || (problem === undefined && isStable) || Date.now() >= deadline) {
      return { snapshot, problem };
    }
    previousLength = snapshot.textLength;
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
}

export function findPageProblem(
  snapshot: PageSnapshot,
  httpStatus: number | null,
  minTextLength: number,
): PageProblem | undefined {
  const isShort = snapshot.textLength < MAX_CHALLENGE_TEXT_LENGTH;
  if (isShort && (snapshot.hasChallenge || CHALLENGE_TITLE.test(snapshot.title))) {
    return { reason: "blocked", detail: `De site toont een botcontrole ("${snapshot.title}").` };
  }
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
    return { reason: "blocked", detail: `De site weigerde de scanner (HTTP ${httpStatus}).` };
  }
  if (httpStatus !== null && httpStatus >= 400) {
    return { reason: "error-page", detail: `De pagina gaf een foutmelding (HTTP ${httpStatus}).` };
  }
  if (!/html/i.test(snapshot.contentType)) {
    return { reason: "error-page", detail: `Dit is geen webpagina maar ${snapshot.contentType}.` };
  }
  const errorText = [snapshot.title, snapshot.heading].find((text) => ERROR_TEXT.test(text));
  if (errorText !== undefined) {
    return { reason: "error-page", detail: `De pagina lijkt een foutpagina ("${errorText}").` };
  }
  if (minTextLength > 0 && snapshot.textLength < minTextLength) {
    return {
      reason: "empty",
      detail: `De pagina bleef leeg: ${snapshot.textLength} zichtbare tekens, minimaal ${minTextLength} verwacht.`,
    };
  }
  if (minTextLength > 0 && snapshot.mainIsEmpty) {
    return { reason: "empty", detail: "Het hoofdgedeelte van de pagina bleef leeg." };
  }
  return undefined;
}

/** Consent banners are not page content: an empty page often still has one. */
export const CONSENT_SELECTOR = [
  "[id*=cookie i]", "[class*=cookie i]", "[id*=consent i]", "[class*=consent i]",
  "#usercentrics-root", "#usercentrics-cmp-ui", "#didomi-host", ".qc-cmp2-container",
].join(", ");

export async function takeSnapshot(page: Page): Promise<PageSnapshot> {
  // No named functions in here: tsx adds a helper to those that does not
  // exist inside the browser.
  return page.evaluate((consentSelector) => {
    const isShown = document.body?.checkVisibility() ?? false;
    let textLength = isShown ? document.body.innerText.trim().length : 0;

    // Sites also put such class names on wrappers around the whole page.
    const banners = [...document.querySelectorAll<HTMLElement>(consentSelector)]
      .filter((element) => !element.matches("html, body, main, h1") && element.querySelector("main, h1") === null)
      .filter((element, _index, all) => !all.some((other) => other !== element && other.contains(element)));
    for (const banner of banners) {
      if (banner.checkVisibility()) {
        textLength -= (banner.innerText ?? "").trim().length;
      }
    }

    // innerText skips shadow roots, where web components keep their content.
    const roots: ParentNode[] = [document];
    for (const root of roots) {
      for (const element of root.querySelectorAll("*")) {
        if (
          element.shadowRoot !== null && element.checkVisibility() &&
          !banners.some((banner) => banner.contains(element))
        ) {
          roots.push(element.shadowRoot);
          for (const child of element.shadowRoot.children) {
            if (child instanceof HTMLElement && child.checkVisibility()) {
              textLength += child.innerText.trim().length;
            }
          }
        }
      }
    }

    const mains = [...document.querySelectorAll<HTMLElement>("main, [role=main]")];
    const mainIsEmpty = mains.length > 0 && mains.every((main) =>
      !main.checkVisibility() || (
        main.innerText.trim() === "" &&
        ![...main.querySelectorAll("*")].some((element) =>
          (element.shadowRoot !== null || element.matches("img, video, canvas, iframe, input, select, textarea")) &&
          element.checkVisibility({ visibilityProperty: true }))
      ));

    return {
      contentType: document.contentType,
      title: document.title.trim().slice(0, 300),
      heading: (document.querySelector("h1")?.textContent ?? "").trim().slice(0, 300),
      textLength: Math.max(0, textLength),
      mainIsEmpty,
      hasChallenge: document.querySelector(
        "#challenge-form, #challenge-running, #cf-wrapper, #px-captcha, #sec-if-cpt-container, " +
        "iframe[src*='captcha-delivery.com'], iframe[src*='_Incapsula_Resource']",
      ) !== null,
    };
  }, CONSENT_SELECTOR);
}

function isNavigationInterruption(error: unknown): boolean {
  return error instanceof Error && /execution context was destroyed|because of a navigation/i.test(error.message);
}
