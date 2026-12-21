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
dotnet fsi test-scripts\test-content-details.fsx
python test-scripts\redesign\content_details.py --public <candidate_public> --fixtures test-scripts\redesign\fixtures.json --report <artifact_dir>\content-details.json
python test-scripts\redesign\compare.py --baseline <baseline_public_one> --candidate <baseline_public_two> --report <artifact_dir>\b0-self.json
python test-scripts\redesign\routing.py --public <baseline_public> --config staticwebapp.config.json --report <artifact_dir>\routing.json
python test-scripts\redesign\timeline_checks.py --baseline <baseline_public> --candidate <candidate_public> --report <artifact_dir>\timeline.json
python test-scripts\redesign\memex_contract.py --baseline <baseline_public> --candidate <candidate_public> --report <artifact_dir>\memex-contract.json
npm ci
npx playwright install chromium firefox webkit
node test-scripts\redesign\browser-checks.mjs --baseline <baseline_public> --candidate <candidate_public> --fixtures test-scripts\redesign\fixtures.json --out <artifact_dir>\browser
node test-scripts\redesign\presentation-checks.mjs --baseline <baseline_public> --candidate <candidate_public> --fixtures test-scripts\redesign\fixtures.json --out <artifact_dir>\presentation
node test-scripts\redesign\accessibility-checks.mjs --public <candidate_public> --fixtures test-scripts\redesign\fixtures.json --out <artifact_dir>\accessibility
node test-scripts\redesign\performance-checks.mjs --public <candidate_public> --fixtures test-scripts\redesign\fixtures.json --out <artifact_dir>\performance
```

`compare.py` inventories every generated file and parses HTML, microformats2, JSON-LD, RDF, XML
feeds/OPML/GPX, JSON, forms, authored `e-content`, raw presentation Markdown, and binary hashes.
It fails missing files, parse failures, protected relation loss, and unused exceptions. It is not
proof of browser interaction or host response behavior.

`test-content-details.fsx` covers renderer edge cases that the real site does not currently
contain, including reviews with and without covers and self-origin response targets.
`content_details.py` checks the real generated detail and index routes, shared action toolbar,
review cover grid, multi-asset media gallery, authored code, tables, and custom media blocks.

`memex_contract.py` compares the normalized graph JSON bytes and semantics, graph Turtle/JSON-LD,
entry routes and types, authored entry content, provenance, backlinks, entities, and schemas. It
also checks generated index filters and the graph's no-JavaScript list.

`browser-checks.mjs` blocks external and mutating requests, serves generated roots locally, and
reports Chromium, Firefox, and WebKit independently. It checks the shared toolbar on each content
type, delegated Copy and Share behavior, exact mocked Webmention requests, dynamic browse cards,
native no-JavaScript QR disclosure and download, and offline QR decoding at 160, 240, 320, and 740
pixels. Chromium also decodes every generated per-page QR. A missing browser is `NOT RUN`, never a
pass.
PR06 adds generated-registry, pinned-order, stable chronology, page/filter union, static fallback,
bounded auto-load, history/scroll, no-JS, keyboard, date-group merge, and Featured checks to that
evidence set. AI Memex checks cover search, filters, graph selection, D3 controls, drag, pan,
keyboard navigation, node routes, and the no-JavaScript list. A missing browser is `NOT RUN`, never
a pass.
The timeline pager also generates a single JSON page for the configured Featured set. JavaScript
uses the existing pager to filter any timeline view without changing the address or replacing the
masthead; Back and Forward restore the selected filter and loaded pages. The original filter links
remain usable when JavaScript is unavailable, including the static Featured and paginated routes.
The generated JSON and browser checks verify Featured order, unchanged addresses, no main-frame
navigation, and preservation of the masthead video.
The candidate also runs at 200% zoom and uses Tab and Enter to open and close the detail-page QR
disclosure. Azure route headers/content negotiation, physical QR scans, screen-reader behavior,
performance, and offline PWA behavior remain separate staged release gates.

`presentation-checks.mjs` compares baseline and candidate Reveal snapshots, slide counts, fragments,
speaker notes, resources, hash state, keyboard/touch navigation, fullscreen/overview/print behavior,
and CSS scope. Existing decks remain on the existing black Reveal theme. No branded presentation
theme is enabled in this change because that requires a safe author opt-in in presentation metadata.

A failure that exists only in B0 and has a corresponding candidate pass is reported as fixed but
does not hide candidate failures. A candidate failure or `NOT RUN` always fails the gate.

`accessibility-checks.mjs` runs axe across the representative route set, three engines, desktop and
mobile viewports, and all six lighting/presentation appearances. Manual screen-reader behavior
remains `NOT RUN`. `performance-checks.mjs` captures local cold/warm timing, bytes, requests, Web
Vitals, long tasks, screenshots, and traces; owner-approved limits remain a separate `NOT RUN` gate.

[RELEASE-VALIDATION.md](RELEASE-VALIDATION.md) records the cumulative PR 12 matrix, evidence
format, parent-handoff requirements, and final reporting rules. PR 12 is rebased onto the finalized
PR 11 branch; the matrix is complete only when every release row has a recorded outcome.
