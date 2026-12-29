import type { Page } from "playwright";
import type { Finding, FindingNode, KeyboardLog, KeyboardStop } from "./scan-model.js";

export interface KeyboardOptions {
  maxTabStops: number;
}

export const FOCUS_VISIBLE_RULE = "keyboard-focus-visible";
export const FOCUS_TRAP_RULE = "keyboard-focus-trap";
export const FOCUS_LOST_RULE = "keyboard-focus-lost";

/** Margin around an element in which a focus indicator may appear. */
const FOCUS_MARGIN_PX = 6;
/** Iframes and media players keep the focus while it moves through their own controls. */
const MAX_INNER_REPEATS = 30;

interface FocusWindow extends Window {
  /** The last element that received the focus, even if it lost it right away. */
  a11yScannerFocused?: EventTarget;
}

interface ActiveElement {
  /** lost: Tab reached this element, but it gave the focus up at once. */
  kind: "none" | "element" | "lost";
  target: FindingNode["target"];
  html: string;
  description: string;
  rect: { x: number; y: number; width: number; height: number } | null;
  isFrame: boolean;
  /** Focus can move inside this element without the page noticing. */
  hasInnerStops: boolean;
}

/**
 * Walks through the page with the Tab key and logs where the focus goes. It
 * points out elements whose focus could not be seen, elements that drop the
 * focus and focus that cannot leave an element or group. These are signals to verify by hand, never
 * established failures: a script cannot judge whether focus is clear enough.
 * Only Tab is pressed, so nothing is activated.
 */
export async function checkKeyboard(
  page: Page,
  options: KeyboardOptions,
): Promise<{ log: KeyboardLog; findings: Finding[] }> {
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    (document.activeElement as HTMLElement | null)?.blur?.();
    // Capturing, so this runs before a handler of the page can blur the element.
    document.addEventListener("focus", (event) => {
      (window as FocusWindow).a11yScannerFocused = event.composedPath()[0];
    }, true);
  });

  const stops: KeyboardStop[] = [];
  const invisible: FindingNode[] = [];
  const lost: FindingNode[] = [];
  const seen = new Set<string>();
  let previous: string | undefined;
  let innerRepeats = 0;
  let ending: KeyboardLog["ending"] = "limit";
  let trap: FindingNode | undefined;

  for (let press = 0; press < options.maxTabStops + MAX_INNER_REPEATS; press += 1) {
    if (stops.length >= options.maxTabStops) {
      break;
    }
    await page.evaluate(() => { (window as FocusWindow).a11yScannerFocused = undefined; });
    await page.keyboard.press("Tab");
    const active = await describeActiveElement(page);
    if (active.kind === "none") {
      // Focus left the page after its last element: the walk is complete.
      if (stops.length > 0 || press > 0) {
        ending = "end";
        break;
      }
      continue;
    }

    const key = JSON.stringify(active.target);
    if (key === previous) {
      if (active.hasInnerStops && innerRepeats < MAX_INNER_REPEATS) {
        innerRepeats += 1;
        continue;
      }
      ending = "trap";
      trap = toNode(active, "Na het indrukken van Tab bleef de focus op dit element staan.");
      break;
    }
    innerRepeats = 0;
    if (seen.has(key)) {
      ending = "trap";
      trap = toNode(active, "De focus ging rond in een groep elementen en bereikte de rest van de pagina niet.");
      break;
    }
    seen.add(key);
    previous = key;

    if (active.kind === "lost") {
      stops.push({ target: active.target, description: active.description, focusVisible: false });
      lost.push(toNode(active, "Dit element kreeg de focus met Tab, maar verloor die meteen weer."));
      continue;
    }
    const focusVisible = active.isFrame ? null : await focusChangesAppearance(page, active);
    stops.push({ target: active.target, description: active.description, focusVisible });
    if (focusVisible === false) {
      invisible.push(toNode(active, "Bij focus veranderde het element en de ruimte eromheen niet zichtbaar."));
    }
  }

  const findings: Finding[] = [];
  if (invisible.length > 0) {
    findings.push({
      ruleId: FOCUS_VISIBLE_RULE,
      source: "keyboard",
      norm: "wcag21",
      outcome: "review",
      impact: "serious",
      criteria: [{ id: "2.4.7", level: "AA" }],
      tags: ["wcag2aa", "wcag247", "keyboard-check"],
      help: "Controleer of de toetsenbordfocus zichtbaar is",
      description: "Bij het tabben veranderde dit element niet zichtbaar. Een toetsenbordgebruiker ziet dan mogelijk niet waar de focus is.",
      helpUrl: "https://www.w3.org/WAI/WCAG21/Understanding/focus-visible.html",
      nodes: invisible,
    });
  }
  if (lost.length > 0) {
    findings.push({
      ruleId: FOCUS_LOST_RULE,
      source: "keyboard",
      norm: "wcag21",
      outcome: "review",
      impact: "critical",
      criteria: [{ id: "2.1.1", level: "A" }],
      tags: ["wcag2a", "wcag211", "keyboard-check"],
      help: "Controleer of dit element met het toetsenbord te gebruiken is",
      description: "Het element raakte de focus kwijt zodra Tab het bereikte. Een toetsenbordgebruiker kan het dan niet activeren.",
      helpUrl: "https://www.w3.org/WAI/WCAG21/Techniques/failures/F55",
      nodes: lost,
    });
  }
  if (trap !== undefined) {
    findings.push({
      ruleId: FOCUS_TRAP_RULE,
      source: "keyboard",
      norm: "wcag21",
      outcome: "review",
      impact: "critical",
      criteria: [{ id: "2.1.2", level: "A" }],
      tags: ["wcag2a", "wcag212", "keyboard-check"],
      help: "Controleer of de toetsenbordfocus hier niet vast komt te zitten",
      description: "Met de Tab-toets kwam de focus niet verder. Een toetsenbordgebruiker kan dan mogelijk de rest van de pagina niet bereiken.",
      helpUrl: "https://www.w3.org/WAI/WCAG21/Understanding/no-keyboard-trap.html",
      nodes: [trap],
    });
  }
  return { log: { stops, ending }, findings };
}

function toNode(active: ActiveElement, summary: string): FindingNode {
  return { target: active.target, html: active.html, summary };
}

/**
 * Compares the element and its surroundings with and without focus. Returns
 * null when that cannot be judged, for example for an element outside the
 * window. Leaves the focus where it was for the next Tab.
 */
async function focusChangesAppearance(page: Page, active: ActiveElement): Promise<boolean | null> {
  const viewport = page.viewportSize();
  if (active.rect === null || viewport === null) {
    return null;
  }
  const x = Math.max(0, Math.floor(active.rect.x - FOCUS_MARGIN_PX));
  const y = Math.max(0, Math.floor(active.rect.y - FOCUS_MARGIN_PX));
  const width = Math.min(viewport.width, Math.ceil(active.rect.x + active.rect.width + FOCUS_MARGIN_PX)) - x;
  const height = Math.min(viewport.height, Math.ceil(active.rect.y + active.rect.height + FOCUS_MARGIN_PX)) - y;
  if (width < 2 || height < 2) {
    return null;
  }
  const clip = { x, y, width, height };
  const element = await page.evaluateHandle(() => {
    let current = document.activeElement;
    while (current?.shadowRoot?.activeElement) {
      current = current.shadowRoot.activeElement;
    }
    return current as HTMLElement | null;
  });
  try {
    const focused = await page.screenshot({ clip, animations: "disabled", caret: "hide" });
    await element.evaluate((current) => current?.blur());
    const unfocused = await page.screenshot({ clip, animations: "disabled", caret: "hide" });
    // Focus the element again, so the next Tab reaches the page through it,
    // exactly as it would without this comparison.
    await element.evaluate((current) => current?.focus({ preventScroll: true }));
    return !focused.equals(unfocused);
  } finally {
    await element.dispose();
  }
}

/** Describes the focused element, also inside open shadow roots. */
async function describeActiveElement(page: Page): Promise<ActiveElement> {
  // No named functions in here: tsx adds a helper to those that does not
  // exist inside the browser.
  return page.evaluate(() => {
    const chain: Element[] = [];
    for (
      let element: Element | null = document.activeElement;
      element !== null && element !== document.body && element !== document.documentElement;
      element = element.shadowRoot?.activeElement ?? null
    ) {
      chain.push(element);
    }
    const received = (window as FocusWindow).a11yScannerFocused;
    const isLost = chain.length === 0 && received instanceof Element && received.isConnected;
    if (isLost) {
      for (let element: Element | null = received; element !== null;) {
        chain.unshift(element);
        const root: Node = element.getRootNode();
        element = root instanceof ShadowRoot ? root.host : null;
      }
    }
    const focused = chain.at(-1);
    if (focused === undefined) {
      return { kind: "none" as const, target: ["body"], html: "", description: "", rect: null, isFrame: false, hasInnerStops: false };
    }

    const selectors = chain.map((element) => {
      const root = element.getRootNode() as Document | ShadowRoot;
      const parts: string[] = [];
      for (let node: Element | null = element; node !== null && node.localName !== "body"; node = node.parentElement) {
        if (node.id !== "" && root.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
          parts.unshift(`#${CSS.escape(node.id)}`);
          break;
        }
        let part = node.localName;
        const current = node;
        const siblings = [...(node.parentElement?.children ?? [])].filter((child) => child.localName === current.localName);
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
        }
        parts.unshift(part);
      }
      return parts.join(" > ");
    });

    const html = focused.outerHTML;
    const opening = html.slice(0, html.indexOf(">") + 1 || html.length);
    const box = focused.getBoundingClientRect();
    const label = focused.getAttribute("aria-label") || (focused as HTMLElement).innerText ||
      (focused as HTMLInputElement).value || focused.getAttribute("title") || "";
    return {
      kind: isLost ? "lost" as const : "element" as const,
      target: chain.length === 1 ? selectors : [selectors],
      html: opening.length > 300 ? `${opening.slice(0, 297)}...` : opening,
      description: `${focused.localName}${label.trim() === "" ? "" : `: ${label.replace(/\s+/g, " ").trim().slice(0, 80)}`}`,
      rect: box.width > 0 && box.height > 0 ? { x: box.x, y: box.y, width: box.width, height: box.height } : null,
      isFrame: focused.matches("iframe, frame"),
      hasInnerStops: focused.matches("iframe, frame, video[controls], audio[controls]"),
    };
  });
}
