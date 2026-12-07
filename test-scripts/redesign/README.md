# Redesign baseline guardrails

PR 00 uses these scripts to capture and compare real generated sites. The scripts never run a
publish, deploy, sync, delivery, or live Webmention command.

Run from the repository root after installing Python 3.11 or later:

```powershell
python -m venv $env:TEMP\lqdev-redesign-venv
& $env:TEMP\lqdev-redesign-venv\Scripts\Activate.ps1
python -m pip install -r test-scripts\redesign\requirements.txt
python -m unittest discover -s test-scripts\redesign\tests -v
python test-scripts\redesign\inventory.py --public <baseline_public> --baseline-sha <40-char-sha> --input-snapshot-sha <input-hash> --out test-scripts\redesign\fixtures.json
python test-scripts\redesign\compare.py --baseline <baseline_public_one> --candidate <baseline_public_two> --report <artifact_dir>\b0-self.json
dotnet fsi test-scripts\test-content-details.fsx
python test-scripts\redesign\content_details.py --public <candidate_public> --fixtures test-scripts\redesign\fixtures.json --report <artifact_dir>\content-details.json
python test-scripts\redesign\routing.py --public <baseline_public> --config staticwebapp.config.json --report <artifact_dir>\routing.json
python test-scripts\redesign\timeline_checks.py --baseline <baseline_public> --candidate <candidate_public> --report <artifact_dir>\timeline.json
npm ci
npx playwright install chromium firefox webkit
node test-scripts\redesign\browser-checks.mjs --baseline <baseline_public> --candidate <candidate_public> --fixtures test-scripts\redesign\fixtures.json --out <artifact_dir>\browser
```

`compare.py` inventories every generated file and parses HTML, microformats2, JSON-LD, RDF, XML
feeds/OPML/GPX, JSON, forms, authored `e-content`, raw presentation Markdown, and binary hashes.
It fails missing files, parse failures, protected relation loss, and unused exceptions. It is not
proof of browser interaction or host response behavior.

CI keeps B0 and its input snapshot fixed, gates its self-comparison and route checks, and retains
the B0-to-candidate comparison as a report of drift. That report preserves failures and new paths
but does not decide whether the candidate regressed. The gate for regressions compares the live PR
base and candidate generated from the same content snapshot.

The B0 report uses `exceptions.json`. In `validate-site-upgrade.yml`, the strict live-main control
uses `parent-exceptions.json` only for PR #3074, `pr05-parent-exceptions.json` only for PR #3076,
and `pr06-parent-exceptions.json` only for PR #3077. Other pull requests compare against their
live base without a parent ledger. Each entry applies to one exact path, check, and before/after
hash pair. Unused entries and differences outside those pairs fail the comparison.

`test-content-details.fsx` covers renderer edge cases that the real site does not currently
contain, including reviews with and without covers and self-origin response targets.
`content_details.py` checks the real generated detail and index routes, shared action toolbar,
review cover grid, multi-asset media gallery, authored code, tables, and custom media blocks.

`browser-checks.mjs` blocks external and mutating requests, serves generated roots locally, and
reports Chromium, Firefox, and WebKit independently. It checks the shared toolbar on each content
type, delegated Copy and Share behavior, exact mocked Webmention requests, dynamic browse cards,
native no-JavaScript QR disclosure and download, and offline QR decoding at 160, 240, 320, and 740
pixels. Chromium also decodes every generated per-page QR. A missing browser is `NOT RUN`, never a
pass.
PR06 adds generated-registry, pinned-order, stable chronology, page/filter union, static fallback,
bounded auto-load, history/scroll, no-JS, keyboard, date-group merge, and Featured checks to that
evidence set. The home and each filter's first static page contain 20 cards; older static HTML
pages contain up to 100 cards to stay within the file limit without dropping timeline routes. The
pager fetches each static HTML page and appends its cards. The browser check compares loaded item
IDs with the IDs in that page. The timeline guard checks that the generated site stays below
15,000 files, and CI stops at the Static Web Apps limit.
Azure route headers/content negotiation, physical QR scans, screen-reader behavior, performance,
and offline PWA behavior remain separate staged release gates. The candidate also runs at 200%
zoom and uses Tab and Enter to open and close the detail-page QR disclosure.
