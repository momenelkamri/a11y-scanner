# Scanner validation fixtures

These local HTML files are scanned with the axe-core and Playwright versions
installed from the package lockfile. The expected rule IDs below are the
automated results for the controlled page structure; affected content and user
impact still need human review.

## `accessibility-violations.html`

Expected axe-core violations:

| Rule ID | Expected selector | Purpose |
| --- | --- | --- |
| `image-alt` | `#image-without-alternative-text` | Image has no text alternative. |
| `label` | `#input-without-accessible-name` | Input has no accessible label. |
| `button-name` | `#button-without-accessible-name` | Button has no accessible name. |
| `color-contrast` | `#low-contrast-text` | Text contrast is below the axe rule threshold. |
| `aria-valid-attr` | `#element-with-invalid-aria-attribute` | Element has an unknown ARIA attribute. |

The validation expects exactly those five violation rule IDs. It also checks
that each expected selector, node HTML snippet, and failure summary are present.

## `accessibility-clean.html`

Expected axe-core violations: none. This page provides an image alternative,
an explicitly labeled input, a named button, high contrast text, and a valid
ARIA reference. The validation treats any violation on this page as an
unexpected result.

## `shop.ts`

A small Dutch web shop on a local port, used to test complete scans. Start it
with `npm run testsite`. The expected results are data in the file itself
(`SHOP_PAGES`, `SHOP_STATES`, `SHOP_FLOW`, `SHOP_KEYBOARD` and
`SHOP_UNRELIABLE`), and
`shop.test.ts` checks them against axe directly, without the scanner.

It covers a cookie wall, a menu, a modal, a cart that shows more once filled, a mobile-only failure, a repeated
template failure, a focus trap, invisible focus, slow content, and pages that
must never count as scanned: empty, error, bot check, hanging and frozen pages.
The server records every request that is not a GET or HEAD, so tests can prove
that a scan never submits a form.

## Limits

The fixtures test specific axe rules and do not establish that the pages are
fully accessible or WCAG conformant. Axe may report `incomplete` checks that
need human review, and passing these fixtures does not cover context-dependent
questions such as whether alternative text is meaningful or a workflow works
with assistive technology.
