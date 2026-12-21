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
python test-scripts\redesign\compare.py --baseline <exact_parent_public> --candidate <candidate_public> --exceptions test-scripts\redesign\parent-exceptions.json --report <artifact_dir>\immediate-parent.json
python test-scripts\redesign\compare.py --baseline <baseline_public> --candidate <candidate_public> --exceptions test-scripts\redesign\exceptions.json --report <artifact_dir>\cumulative.json
dotnet fsi test-scripts\test-content-details.fsx
python test-scripts\redesign\content_details.py --public <candidate_public> --fixtures test-scripts\redesign\fixtures.json --report <artifact_dir>\content-details.json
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
It parses microformats before removing legacy permalink labels and action toolbars from visual and
reference comparisons. Webmention forms remain in the comparison. It fails missing files, parse
failures, protected relation loss, malformed or self-superseding exceptions, and unused exceptions.
It is not proof of browser interaction or host response behavior.

CI keeps B0 and its input snapshot fixed, gates its self-comparison and route checks, and retains
the B0-to-candidate comparison as a report of drift. That report preserves failures and new paths
but does not decide whether the candidate regressed. The gate for regressions compares the live PR
base and candidate generated from the same content snapshot.

The B0 report uses `exceptions.json`. In `validate-site-upgrade.yml`, the strict live-parent
comparison selects a dedicated ledger only for PR #3074 (`parent-exceptions.json`), PR #3076
(`pr05-parent-exceptions.json`), PR #3077 (`pr06-parent-exceptions.json`), and PR #3079
(`pr08-parent-exceptions.json`). Other pull requests compare against their live base without a
parent ledger. Each entry applies to one exact path, check, and before/after hash pair. Unused
entries and differences outside those pairs fail the comparison.

`test-content-details.fsx` covers renderer edge cases that the real site does not currently
contain, including reviews with and without covers, self-origin response targets, and separate
bookmark action and identity URLs. `content_details.py` checks real generated detail and index
routes, requiring each representative detail type's permalink, Copy, and Share actions to target
its generated route. It checks bookmark QR actions at `/bookmarks/{slug}/` while preserving the
existing microformat and JSON-LD identity at `/responses/{slug}/`. It also checks one toolbar,
one Respond action/target and one Webmention form on album and playlist details, review cover
grids, multi-asset media galleries, authored code, tables, and custom media blocks.

The workflow builds the exact PR parent once and compares it with the candidate separately from
the exception-free B0 self-check and the cumulative B0 comparison. The parent comparison uses only
the ledger selected for that PR; the cumulative B0 comparison uses `exceptions.json`. Keep these
ledgers separate because their fingerprints come from different baselines, and include only exact,
reviewed changes from the current PR in its parent ledger. CI allowances document implementation
scope; they do not replace Luis's final exception review. The workflow records the baseline, parent,
candidate checkout and source-tree hashes, generated-output hashes, and tool versions in the
redesign evidence artifact.

`memex_contract.py` compares the normalized graph JSON bytes and semantics, graph Turtle/JSON-LD,
entry routes and types, authored entry content, provenance, backlinks, entities, and schemas. It
also checks newest-first index ordering with an ordinal route tie-break, generated index filters,
and ordinal node ID ordering in the graph's no-JavaScript list.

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
15,000 files, and CI stops at the Static Web Apps limit. AI Memex checks cover search, filters,
graph selection, D3 controls, drag, pan, keyboard navigation, node routes, and the no-JavaScript
list. A missing browser is `NOT RUN`, never a pass.
The Featured filter is a static HTML route. JavaScript can load its cards without changing the
address or replacing the masthead; Back and Forward restore the selected filter and loaded pages.
The original filter links remain usable when JavaScript is unavailable, including the static
Featured and paginated routes. Browser checks verify Featured order, unchanged addresses, no
main-frame navigation, and preservation of the masthead video.
The candidate also runs at 200% zoom and uses Tab and Enter to open and close the detail-page QR
disclosure. Azure route headers/content negotiation, physical QR scans, screen-reader behavior,
performance, and offline PWA behavior remain separate staged release gates.

`presentation-checks.mjs` compares baseline and candidate Reveal snapshots, slide counts, fragments,
speaker notes, resources, hash state, keyboard/touch navigation, fullscreen/overview/print behavior,
and CSS scope. Existing decks remain on the existing black Reveal theme. No branded presentation
theme is enabled in this change because that requires a safe author opt-in in presentation metadata.

`accessibility-checks.mjs` runs axe across the representative route set, three engines, desktop and
mobile viewports, and all six lighting/presentation appearances. Manual screen-reader behavior
remains `NOT RUN`. `performance-checks.mjs` captures local cold/warm timing, bytes, requests, Web
Vitals, long tasks, screenshots, and traces; owner-approved limits remain a separate `NOT RUN` gate.

[RELEASE-VALIDATION.md](RELEASE-VALIDATION.md) records the cumulative release matrix, evidence
format, parent-handoff requirements, and final reporting rules.
