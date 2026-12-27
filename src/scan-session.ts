import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { startPinnedProxy, type PinnedProxy } from "./pinned-proxy.js";
import type { Viewport } from "./scan-model.js";
import { PUBLIC_ONLY, parsePublicHttpUrl, type UrlPolicy } from "./url-security.js";

const MAX_RECORDED_WARNINGS = 50;

export const VIEWPORTS: Viewport[] = [
  { id: "desktop", width: 1280, height: 720 },
  { id: "mobile", width: 390, height: 844 },
];

/** A browser whose traffic can only reach destinations allowed by the policy. */
export interface ScanSession {
  policy: UrlPolicy;
  browserVersion(): Promise<string>;
  openPage(viewport: Viewport, warnings: WarningLog): Promise<GuardedPage>;
  /** Why the proxy last refused or failed to reach a host, if it did. */
  connectionFailure(hostname: string): string | undefined;
  close(): Promise<void>;
}

export interface GuardedPage {
  page: Page;
  context: BrowserContext;
  /** Why the page itself, rather than one of its resources, was blocked. */
  blockedNavigation(): string | undefined;
}

export class WarningLog {
  readonly #warnings = new Set<string>();

  add(warning: string): void {
    if (this.#warnings.size < MAX_RECORDED_WARNINGS || this.#warnings.has(warning)) {
      this.#warnings.add(warning);
    } else {
      this.#warnings.add("Verdere meldingen zijn weggelaten.");
    }
  }

  list(): string[] {
    return [...this.#warnings];
  }
}

export async function startScanSession(policy: UrlPolicy = PUBLIC_ONLY): Promise<ScanSession> {
  const failures = new Map<string, string>();
  const proxy = await startPinnedProxy((hostname, reason) => failures.set(hostname, reason), { policy });
  let browser: Promise<Browser> | undefined;

  // Started on demand, so a crashed browser costs one page and not the scan.
  // Pages that start at the same time must share one launch: a second browser
  // would never be closed.
  const getBrowser = (): Promise<Browser> => {
    if (browser === undefined) {
      const launch = launchBrowser(proxy);
      const forget = (): void => {
        if (browser === launch) {
          browser = undefined;
        }
      };
      launch.then((started) => started.once("disconnected", forget), forget);
      browser = launch;
    }
    return browser;
  };

  return {
    policy,
    browserVersion: async () => (await getBrowser()).version(),
    openPage: async (viewport, warnings) => openGuardedPage(await getBrowser(), viewport, policy, warnings),
    connectionFailure: (hostname) => failures.get(hostname),
    close: async () => {
      try {
        await (await browser?.catch(() => undefined))?.close();
      } finally {
        await proxy.close();
      }
    },
  };
}

function launchBrowser(proxy: PinnedProxy): Promise<Browser> {
  return chromium.launch({
    // Remove Chromium's implicit localhost/link-local proxy bypass so these
    // destinations are rejected by the proxy instead of reached directly.
    proxy: { server: proxy.server, bypass: "<-loopback>" },
    args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
  });
}

async function openGuardedPage(
  browser: Browser,
  viewport: Viewport,
  policy: UrlPolicy,
  warnings: WarningLog,
): Promise<GuardedPage> {
  const isMobile = viewport.id === "mobile";
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile,
    hasTouch: isMobile,
    locale: "nl-NL",
    reducedMotion: "reduce",
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  await context.addInitScript(() => {
    for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) {
      Object.defineProperty(globalThis, name, { configurable: true, value: undefined, writable: false });
    }
  });
  const page = await context.newPage();
  let blockedNavigation: string | undefined;

  await context.route("**/*", async (route) => {
    const request = route.request();
    let isPageNavigation = false;
    let isWindowNavigation = false;
    try {
      isPageNavigation = request.isNavigationRequest() && request.frame() === page.mainFrame();
      isWindowNavigation = request.isNavigationRequest() && request.frame().parentFrame() === null;
    } catch {
      // Requests from detached frames are ordinary resource requests, but a
      // window that is still opening has no frame yet either.
      isWindowNavigation = request.isNavigationRequest();
    }
    try {
      assertAllowedRequest(request.url(), policy);
      if (isWindowNavigation && request.method() !== "GET") {
        throw new Error("De scanner verstuurt geen formulieren.");
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warnings.add(`Verzoek aan ${hostnameOf(request.url())} geblokkeerd: ${reason}`);
      if (isPageNavigation) {
        blockedNavigation ??= reason;
      }
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });

  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "onbekende fout";
    // Aborted requests are normal: pages cancel their own requests, and
    // requests blocked above have already been recorded.
    if (reason !== "net::ERR_ABORTED" && reason !== "net::ERR_BLOCKED_BY_CLIENT") {
      warnings.add(`Verzoek aan ${hostnameOf(request.url())} mislukt: ${reason}`);
    }
  });

  return { page, context, blockedNavigation: () => blockedNavigation };
}

function assertAllowedRequest(requestUrl: string, policy: UrlPolicy): void {
  const url = new URL(requestUrl);
  // Browser-local resources that never reach the network. Every other scheme,
  // including file:, is rejected by the HTTP(S)-only parser.
  if (url.protocol === "data:" || url.protocol === "blob:") {
    return;
  }
  parsePublicHttpUrl(requestUrl, policy);
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname || "onbekende host";
  } catch {
    return "onbekende host";
  }
}
