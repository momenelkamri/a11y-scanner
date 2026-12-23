# Accessibility Scanner

A TypeScript CLI that scans one public HTTP(S) page with Playwright and axe-core. It detects only issues that automated testing can find; it is not a complete WCAG compliance checker.

## Setup

```bash
npm install
npx playwright install chromium
```

This project intentionally pins Playwright and Playwright Core to 1.62.1 because it is the last release line that supports Ubuntu 20.04. Upgrade the operating system before upgrading Playwright past 1.62.

## Quick scan (in development)

```bash
npm run scan -- https://example.com --out reports/client
```

This uses the default settings. For your own settings, create a `config.json`
in the project folder (it is ignored by Git) and add `--config config.json`:

```json
{
  "cookieBanner": { "acceptSelectors": [".accept-cookies"] },
  "report": { "clientName": "Shop" }
}
```

`acceptSelectors` replaces the built-in list of common cookie buttons; leave
`cookieBanner` out to keep that list.

To scan only the pages you name, for example to check a repair, add `--only`:

```bash
npm run scan -- https://example.com/contact /checkout --only
```

Every named page is scanned, the first address included, whatever `maxPages`
says. The sitemap, links and `criticalUrls` are not used. Menus and modals from
`states` are still opened on these pages. An address of another site, a file or
an address that performs an action is refused.

### Flows: steps that belong together

Every page is normally opened in a new browser window, so a cart is always
empty. A flow takes steps in one window and scans after each of them:

```json
{
  "flows": [{
    "id": "bestellen",
    "label": "Bestellen",
    "start": "/product/regenjas",
    "steps": [
      { "id": "toevoegen", "label": "In winkelwagen", "click": ["#add"], "waitFor": ".cart-message" },
      { "id": "kassa", "label": "Kassa", "click": [".cart-message a", "#checkout"], "waitFor": "#delivery" }
    ]
  }]
}
```

`waitFor` is something that only becomes visible because of that step; a step
whose `waitFor` is visible beforehand fails. When a step fails, it and the steps
after it are reported as unreliable. Add `"viewports": ["desktop"]` when the
phone needs other clicks, and give the phone its own flow.

The scanner never fills in or submits forms, so a flow only works in shops that
add products with a script. It clicks nothing but the configured elements, and
refuses buttons whose text says that they place an order or start a payment,
also in `states`. It recognises those by their text, so always let the last step
stop before the order. A flow must stay on the scanned site. `--only` skips flows.

This is the new core. It crawls the site, scans every page at 1280px and 390px,
and writes one folder per scan with `scan.json` (`src/scan-model.ts`),
`screenshots/`, `handmatig.json`, `rapport.html` and `rapport.pdf`. WCAG 2.1
failures, WCAG 2.2 results, best practices and undecided results are kept
apart. A page that is empty, blocked by a bot check, an error page or too slow
is stored as `unreliable`, without findings, so it never counts as clean. All
settings and their defaults are in `src/config.ts`; invalid settings are
reported by name.

### Report

```bash
npm run report -- reports/client/scan-<time>/scan.json --config config.json --lang nl
```

This makes the report again without a new scan and replaces the earlier
`rapport.html` and `rapport.pdf`. The house style comes from the configuration;
the logo path is relative to that file:

```json
{ "report": { "clientName": "Shop", "companyName": "Agency", "logo": "logo.svg", "color": "#0f766e" } }
```

A colour that is too light for readable text is darkened. Record the manual
check in `handmatig.json`, next to the scan, and make the report again. Each
item has a `status` (`not-checked`, `ok`, `problem` or `not-applicable`) and
`notes`, which are required for a problem. `--manual <file>` reads another file.

Explanations and code examples are fixed texts per rule in `src/rule-texts.ts`.
A rule without one gets a general text, and the command names it. The report
has a part for the organisation (conclusion, counts per severity, priorities)
and a part for developers (overview, solutions, code). It gives no score, as
that could be read as proof of compliance. The legal text
in `src/report-texts.ts` carries the date on which it was checked: compare it
with its sources again, and update that date, when the law or standard changes.

### Compare two scans

```bash
npm run compare -- reports/client/scan-<old>/scan.json reports/client/scan-<new>/scan.json
```

This prints what was resolved, what is new and what is still open. A problem is
only called resolved when every place it was found (page, viewport and state)
was scanned again with success. Otherwise it is listed as not checked again,
with the reason. After a scan with `--only`, that applies to problems that also
occurred on other pages. Problems on pages that the old scan did not cover are
listed apart, as they need not be new.

A problem is recognised by its rule and the selector of the element. When a
redesign renames an element, the same problem can therefore show up as resolved
and as new.

`--allow-local` permits the exact host and port of the start URL, for test
environments only. Other private addresses and cloud metadata stay blocked.
To try it locally:

```bash
npm run testsite -- --no-cookies   # serves the test shop on http://127.0.0.1:4173
npm run scan -- http://127.0.0.1:4173/producten --allow-local
```

Without `--no-cookies` the shop shows a cookie wall. Configure
`"cookieBanner": { "acceptSelectors": ["#cookies-accepteren"] }` to accept it;
otherwise those pages are correctly reported as unreliable.

The commands below still work and will be replaced.

## Scan a page

```bash
npm run scan:a11y -- https://example.com
```

Each scan is saved as a new JSON file under
`reports/<page-folder>/<timestamp>-<scan-id>.json`, alongside scan metadata and
the full, unmodified axe result categories. The page folder is based on the
final URL and includes a hash, so different paths and query strings get their
own folder without unsafe filename characters. Existing reports are created
exclusively and can never be overwritten.

Set `A11Y_NAVIGATION_TIMEOUT_MS` to configure the navigation timeout (default: 30000).

## AI-assisted accessibility analysis (Phase 3)

The analysis command reads an existing scanner JSON report and uses the OpenAI
Responses API to explain its axe-core **violations**. It does not open a browser,
run another scan, or change the source report.

Copy the example configuration and supply an API key through your environment
(do not commit the resulting `.env` file):

```bash
cp .env.example .env
# Set OPENAI_API_KEY in your shell or load it using your preferred environment manager.
export OPENAI_API_KEY="your_api_key_here"
export OPENAI_MODEL="gpt-4o-mini" # optional; this is the default when unset
```

Run analysis against an existing report:

```bash
npm run analyze:a11y -- reports/example/accessibility-report.json
```

By default this writes a separate, exclusive file alongside the input, for
example `reports/example/accessibility-report-analysis.json`. Use a specific
destination when needed:

```bash
npm run analyze:a11y -- reports/example/accessibility-report.json \
  --output reports/example/accessibility-analysis.json
```

The output contains analysis metadata, summary counts, and one analysis for
each source violation. Every issue keeps the original `ruleId`; its evidence
references must point to a real node index and exact selector array from the
source report. The command rejects malformed reports, unknown rule IDs, invalid
structured output, and invented evidence references rather than writing a
successful-looking result. Existing output files are never overwritten.

Only violation evidence needed for interpretation is sent to the model: rule
details, tags (including WCAG-related tags when present), impact, and affected
node HTML, selectors, and failure summaries. Passes, incomplete findings, and
inapplicable results are not interpreted. Larger inputs are sent in batches of
10 by default; configure `A11Y_ANALYSIS_BATCH_SIZE` (positive integer) or
`A11Y_OPENAI_TIMEOUT_MS` (positive milliseconds) if needed.

An empty source report produces a valid empty analysis file without requiring an
API key or calling OpenAI. For reports containing violations, `OPENAI_API_KEY`
is required; `OPENAI_MODEL` selects the model. The API key is neither written to
reports nor printed in errors.

This is AI-assisted accessibility analysis, not WCAG certification. Axe findings
are automated signals, and model explanations are suggestions based only on the
supplied scan evidence. Context-dependent questions, WCAG mapping confidence,
and proposed remediations require human verification. The tool does not claim a
fix was implemented or tested, and it cannot establish full WCAG compliance.

## Generate an HTML accessibility report (Phase 4)

The report command creates a standalone, responsive HTML report from an existing
Phase 2 scan JSON file and, when available, its Phase 3 AI analysis JSON file.
It does not scan the website, call the AI provider, or modify either JSON input.

Required input: the scan JSON created by `scan:a11y`. The analysis JSON is
optional; by default the command looks for the matching `-analysis.json` file
next to the scan JSON. Provide a different analysis file with `--analysis`.

```bash
npm run report:a11y -- reports/example/2026-11-06T08-20-40-420Z-scan-id.json
```

By default, the HTML is saved alongside the scan input with the suffix
`-accessibility-report.html`. Choose another path with `--output`:

```bash
npm run report:a11y -- reports/example/accessibility-report.json \
  --analysis reports/example/accessibility-analysis.json \
  --output reports/example/client-accessibility-report.html
```

The report includes the scan metadata, axe severity counts, prioritized and
detailed findings, source selectors and HTML snippets, and any valid matching
AI interpretations. Missing or incomplete AI analysis is identified in the
report, and report generation makes no API calls. The HTML embeds its styles
and supports browser printing. Automated findings and AI interpretations are
identified separately; manual verification is required, and the report does
not claim WCAG conformance.

## Safety

Only public HTTP(S) targets are accepted. A loopback outbound proxy validates and pins the resolved public IP for each HTTP request, WebSocket upgrade, and HTTPS tunnel, so redirects and embedded pages cannot reach private addresses or rebind DNS between validation and connection. Chromium's implicit localhost and link-local proxy bypass is removed so those requests reach the rejecting proxy. Known special-use IPv4/IPv6 ranges and IPv4-embedded IPv6 forms are rejected. Service workers are blocked, the page context does not expose WebRTC peer connections, and Chromium disables non-proxied WebRTC UDP.

Blocked or unresolvable subresources are recorded as warnings and do not stop the scan. A blocked main-frame navigation or an HTTP error response fails the scan instead of producing a report for an error page. The JSON report and generated HTML report include any request warnings.

## Development

```bash
npm run typecheck
npm run lint
npm test
npm run validate:a11y
```

## Quality validation (Phase 5)

`npm run validate:a11y` scans the controlled fixtures with the installed
Playwright and axe-core versions, runs analysis checks with a local mock, checks
report consistency and escaping, and prints a JSON validation summary to
standard output. It does not need `OPENAI_API_KEY` and makes no external API
calls. It exits unsuccessfully if an automated check fails. `npm test` also
runs this validation as an automated test.

The summary lists expected and detected violations, missing and unexpected
rules, node and selector preservation, scan data safety checks, mocked AI
analysis checks, WCAG tag matching, and HTML report consistency. A `passed`
automated status means those programmed checks passed for the current fixtures
and installed axe-core version. The `manualReview` section is always marked
`required`; it describes checks that automation does not perform. Redirect the
JSON output to save a snapshot if useful, for example:

```bash
npm run --silent validate:a11y > reports/quality-validation.json
```

### Add a fixture

1. Add a self-contained HTML page under `src/fixtures/`.
2. Add its filename and expected rule IDs and selectors to
   `VALIDATION_FIXTURES` in `src/quality-validation.ts`.
3. Document the expected axe-core results and the purpose of the page in
   [`src/fixtures/README.md`](src/fixtures/README.md).
4. Run `npm run validate:a11y` and review any missing or unexpected rules. Keep
   each fixture small so a result can be tied to a known page condition.

Fixture scans open local files directly in Playwright. The production scanner
still accepts only public HTTP(S) URLs and does not navigate to these local
fixtures.

### Interpret results and limits

The expected violation fixture covers `image-alt`, `label`, `button-name`,
`color-contrast`, and `aria-valid-attr`; the accessible comparison fixture is
expected to have no violations. These IDs and thresholds depend on the pinned
axe-core rules and can change after a dependency update.

AI validation uses deterministic mocked responses. Automated checks confirm
that rule IDs and evidence references match the source, that unsupported WCAG
mapping identifiers trigger manual review, and that report output retains
source data. They cannot establish that an AI explanation is semantically
accurate or that a recommendation is suitable for the page. A WCAG tag match
only checks that the identifier appears in the source axe tags; it does not
prove a WCAG failure or applicability. Review the manual items in the summary
before relying on an interpretation.

Automated scanning cannot establish every accessibility requirement. These
fixtures do not test changing application states, full keyboard workflows,
focus order, assistive technology output, whether alternative text is
meaningful, or whether content and instructions make sense in context. A clean
fixture or a passing automated summary is not a WCAG conformance claim.
