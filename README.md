# Accessibility Scanner

A TypeScript CLI that scans one public HTTP(S) page with Playwright and axe-core. It detects only issues that automated testing can find; it is not a complete WCAG compliance checker.

## Setup

```bash
npm install
npx playwright install chromium
```

This project intentionally pins Playwright and Playwright Core to 1.62.1 because it is the last release line that supports Ubuntu 20.04. Upgrade the operating system before upgrading Playwright past 1.62.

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
```

## Scanner validation fixture

`src/fixtures/accessibility-violations.html` is a controlled test page used by
the automated Playwright integration test. It intentionally includes an image
without text alternative, an unnamed input, an unnamed button, low-contrast
text, and an invalid ARIA attribute. Axe automatically detects those examples
as `image-alt`, `label`, `button-name`, `color-contrast`, and
`aria-valid-attr`, respectively.

The production CLI continues to accept only public HTTP(S) URLs, so it never
navigates to local files or local web servers. The integration test opens the
local fixture directly in Playwright and invokes the scanner's same axe scan
and JSON-report functions. This keeps the public-target safety boundary intact
while making the fixture deterministic.

Automated scanning cannot establish every WCAG requirement. The fixture does
not attempt to automate context-dependent questions such as whether alternative
text is appropriate, instructions are understandable, keyboard interaction is
usable, focus order is logical, or a page's content conveys the intended
meaning.
