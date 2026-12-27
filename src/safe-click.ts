import type { Locator, Page } from "playwright";

const ACTION_TIMEOUT_MS = 5_000;

/**
 * Texts of buttons that place an order or start a payment. Rather one button
 * too many than one order: a refused step is reported, an order is not undone.
 */
const ORDER_TEXT = new RegExp([
  "betaal", "betalen", "betalingsverplichting", "afronden", "voltooien",
  "(bestelling|order|aankoop) (nu )?(plaatsen|bevestigen|verzenden|versturen)",
  "(plaats|bevestig|verzend|verstuur)( (je|jouw|uw|de|mijn))? (bestelling|order|aankoop)",
  "(bestel|koop)( direct)? nu", "nu (bestellen|kopen)", "direct (bestellen|kopen)",
  "(place|submit|confirm|complete|finish)( (your|my|the))? (order|purchase|payment)",
  "pay", "buy( it)? now", "(paypal|apple pay|google pay|shop pay)",
].map((words) => `\\b(${words})\\b`).join("|"), "i");

/** Just "Bestellen" may lead to the checkout, but only a link certainly does nothing else. */
const BARE_ORDER_TEXT = /^(bestel(len)?|kopen|koop|order|buy)$/i;

export function placesOrder(text: string, isLink: boolean): boolean {
  const words = text.replace(/\s+/g, " ").trim();
  return ORDER_TEXT.test(words) || (!isLink && BARE_ORDER_TEXT.test(words));
}

/** Why a configured click did not happen. */
export class ClickError extends Error {
  /** The selector is valid, but nothing visible matches it. */
  readonly isMissing: boolean;

  constructor(message: string, isMissing = false) {
    super(message);
    this.isMissing = isMissing;
  }
}

/** Clicks the first visible match of a configured selector, unless that would place an order. */
export async function clickConfigured(page: Page, selector: string): Promise<void> {
  const element = page.locator(selector).filter({ visible: true }).first();
  let found: boolean;
  try {
    found = await element.count() > 0;
  } catch (error) {
    throw new ClickError(`${selector} is geen geldige selector (${firstLine(error)}).`);
  }
  if (!found) {
    throw new ClickError(`${selector} is niet gevonden of niet zichtbaar.`, true);
  }
  try {
    const { texts, isLink } = await describe(element);
    const orderText = texts.find((text) => placesOrder(text, isLink));
    if (orderText !== undefined) {
      throw new ClickError(`${selector} ("${orderText.slice(0, 60)}") lijkt een bestelling te plaatsen of te betalen. De scanner klikt daar niet op.`);
    }
    await element.click({ timeout: ACTION_TIMEOUT_MS });
  } catch (error) {
    throw error instanceof ClickError ? error : new ClickError(`klikken op ${selector} lukte niet (${firstLine(error)}).`);
  }
}

/** The names of the control that a click on this element activates. */
async function describe(element: Locator): Promise<{ texts: string[]; isLink: boolean }> {
  return element.evaluate((node) => {
    const label = node.closest("label");
    const control = node.closest("button, a, input, summary, [role=button], [role=link]") ?? label?.control ?? node;
    const labelledBy = (control.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    const images = [...control.querySelectorAll("img[alt]")].map((image) => image.getAttribute("alt") ?? "");
    const isSubmit = control.matches("input[type=submit], input[type=button], input[type=image]");
    return {
      isLink: control.matches("a[href]") && !/^\s*(#|javascript:)/i.test(control.getAttribute("href") ?? ""),
      texts: [
        control.textContent ?? "",
        control.getAttribute("aria-label") ?? "",
        control.getAttribute("title") ?? "",
        labelledBy,
        ...images,
        ...(isSubmit ? [control.getAttribute("value") ?? "", control.getAttribute("alt") ?? ""] : []),
      ].map((text) => text.replace(/\s+/g, " ").trim()).filter((text) => text !== ""),
    };
  }, undefined, { timeout: ACTION_TIMEOUT_MS });
}

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split("\n", 1)[0];
}
