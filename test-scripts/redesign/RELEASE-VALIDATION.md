# Redesign release validation

This is the cumulative evidence plan for the verification-only layer of PR 12. This layer is stacked
on the locally verified PR 12a product commit. It adds no product output. It does not report a final
result until every required row below has a recorded `PASS`, `FAIL`, or `NOT RUN` outcome and the
complete parent stack has settled.

The validation commands in this plan are offline and non-mutating. They do not deploy, publish,
sync, deliver ActivityPub activities, send Webmentions, or write to Bluesky or the Fediverse.

## Identities and inputs

Record these values in every final report.

| Value | Expected source |
| --- | --- |
| B0 commit | `8f3b310e8f861fe9e8d33b09521c1baa603d9499` |
| B0 input snapshot | `70099290e2f6e46da067b8cfd1ccb1cede724792c3f930bca944232a4c0ed125` |
| PR 00 through PR 11 commits | Parent-stack handoffs, one full SHA each |
| Immediate parent commit | Verified PR 12a product commit |
| Candidate commit | Final verification-layer head |
| Immediate parent PR | PR 12a draft PR |
| Candidate PR base | PR 12a branch |

Each parent handoff must state its base and head commit, changed routes and output families,
intentional output differences, commands run, artifacts produced, defects found, and residual
`NOT RUN` items. A branch commit that still matches PR 00 is not a completed handoff.

## Evidence and redaction

Store generated sites, screenshots, browser traces, machine-readable reports, and logs outside the
repository. Do not commit `_public/`, downloaded browsers, local SDKs, caches, or reports.

Published reports must use relative route names, commit SHAs, counts, and sanitized error text. They
must not contain local user names, absolute paths, environment-variable values, tokens, account
data, or any private or sensitive data.

The final evidence set contains:

| Report | Comparison or gate |
| --- | --- |
| `b0-self.json` | Two clean B0 generations |
| `candidate-self.json` | Two clean candidate generations |
| `immediate-parent.json` | PR 12a output against the first verification-layer generation |
| `cumulative.json` | B0 output against the candidate, with no unused exceptions |
| `routing.json` | Static route, rewrite, MIME, and redirect contract checks |
| `protocols.json` | ActivityPub, AT Protocol, Webmention, feed, and discovery contracts |
| `outputs.json` | Search, Memex, graph, GPX, OPML, M3U, vCard, slides, text-only, QR, and PWA artifacts |
| `browser/report.json` | Engines, viewports, themes, and browser modes |
| `accessibility/report.json` | Automated and keyboard checks |
| `performance/report.json` | Repeatable local performance measurements and limits |
| `pwa-offline/report.json` | Manifest, service worker, cache, and offline behavior |
| `qr/report.json` | Automated QR decode results and explicit physical-scan status |
| `tests.json` | Every repository and API test with command, exit code, and outcome |

Screenshots and traces use route and mode names, not machine paths. A failure report keeps the
smallest reproducible route, browser, viewport, mode, and sanitized error.

## Comparison gates

Run these comparisons before any exception is considered.

1. Build B0 twice from the pinned commit and compare with no accepted semantic changes.
2. Build verified PR 12a once and capture it as the immediate parent.
3. Build the verification layer twice and compare the two clean generations.
4. Compare PR 12a with the first verification-layer build. It must add no semantic output change.
5. Compare B0 with final PR 12 using the PR 00 semantic harness. Every intentional redesign
   difference must be visible as a named, reviewable parent handoff difference. `exceptions.json`
   remains empty unless the owner explicitly approves an exact exception with reason and ticket.

The B0 comparison protects routes, files, metadata, JSON-LD, RDF, microformats2, forms, authored
`e-content`, presentation source, references, feeds, OPML, GPX, and binary outputs. It does not
replace direct assertions for membership, order, GUID, protocol, or interaction contracts.

## Output contract matrix

Every row is a gate. A row reports `PASS`, `FAIL`, or `NOT RUN`; a missing row is a failure of the
evidence process.

| Contract | Required checks |
| --- | --- |
| Source routes | Every post, note, response subtype, bookmark, review, media item, snippet, wiki, Memex entry, presentation, marketplace item, album, playlist, tag, and collection route resolves to its expected generated file. |
| Page families | Home timeline, feed page, static/profile pages, specialized pages, design page, resume, directory, collections, radio, events, livestreams, read later, tags, bookmarks, RSVPs, presentations, and text-only pages render without lost links or content. |
| Content identity | Slugs, canonical URLs, titles, language, dates, tags, authors, microformats2 classes, and response subtype semantics survive each changed view. |
| Timeline and paging | Pinned membership, chronological order, initial item membership, progressive chunks, pagination boundaries, empty states, and JSON chunk URLs are correct. |
| Feeds | RSS, Atom-relevant elements, JSON Feed, per-type feeds, tag feeds, item membership, item content, CDATA, stable GUIDs, permalinks, dates, and descending order are correct. |
| Feed aliases | Legacy feed paths and friendly aliases redirect to the intended target with the expected status. |
| Structured data | Every JSON-LD document and RDF/Turtle/JSON-LD graph parses, keeps stable identities, and has the expected types and relationships. |
| Microformats2 | Representative `h-entry`, `p-name`, `dt-published`, `e-content`, response relations, identity links, and author data parse with mf2py. |
| Routing | Static route config, trailing slash behavior, rewrites, redirects, status, MIME types, headers, CORS, navigation fallback exclusions, 404 rewrite, and in-page fragment targets are correct. |
| ActivityPub | Generated activities, outbox pagination, featured collection, followers/following references, nodeinfo, actor, inbox/outbox discovery, WebFinger, host-meta, and route content types are correct; no live writes run. |
| AT Protocol | Flag-gated staged records, source membership, facets, media handling, deterministic TIDs, collision checks, and manifest shape are correct; no sync uses `--commit`. |
| Webmention | Discovery links, endpoint references, request forms, metadata, and local receiving artifacts are correct; no endpoint sends run. |
| PWA | Manifest fields/icons/shortcuts, service worker syntax, precache paths, installability metadata, offline fallback, and offline navigation are correct. |
| Search | Search data is parseable and includes expected URLs, titles, dates, tags, types, and query results without missing or duplicate entries. |
| AI Memex | Detail/index/graph pages, graph JSON and RDF, tags, links, stats, and generated timestamps preserve expected relationships. |
| GPX | Rich and Garmin GPX parse, use valid coordinates/order, and preserve the expected waypoint contract. |
| OPML | Blogroll, podroll, YouTube, forums, following, and starter-pack OPML parse and preserve expected outlines, types, and CORS routes. |
| M3U and radio | Playlist syntax, station URLs/order, page links, and `/radio/playlist` redirect are correct. |
| vCard | vCard parses, expected fields are present, and `/.well-known/contact.vcf` rewrites with the expected content type and CORS. |
| Slides | Raw presentation Markdown, slide controls, keyboard behavior, assets, frame policy, and text-only presentation links are correct. |
| Text only | Pages remain JavaScript-free and image-free, use descriptive image links, keep content and identity semantics, and stay within the documented 50 KB target with any exception listed. |
| QR | Every expected per-page QR asset exists, is valid SVG, encodes the canonical route, and decodes automatically. Physical scans are a manual release gate and are recorded as `NOT RUN` when no physical scan is performed. |
| Security-sensitive output | No token, environment path, account secret, local user path, or private data appears in generated pages, reports, screenshots, traces, or logs. |

## Browser and interaction matrix

Run the representative route set in Chromium, Firefox, and WebKit. Run every route at 1440x900,
1024x768, 768x1024, 390x844, and 320x800. The final handoff may add routes; it may not remove a B0
representative route without a documented replacement.

Apply the following modes and record each combination that runs.

| Mode | Acceptance |
| --- | --- |
| Appearance combinations | Test lighting `system`, `day`, and `night` with presentation `standard` and `field`. The six concrete combinations have no horizontal overflow, missing text, broken local request, JavaScript page error, or unreadable state. |
| Field | Field is monochrome and may show meaningful content in original color when useful. It hides decorative masthead only, keeps credit/source in the colophon, preserves content/functionality/typography/media, underlines links, shows visible focus, retains a light QR backing, keeps graph shape legends useful, and never replaces `/text/`. Test print and both normal and reduced motion without reflow. |
| No JavaScript | Navigation, native disclosures, forms, links, text content, and representative QR disclosure still work where they do not require script. |
| Reduced motion | No essential behavior depends on animation and the rendered state remains usable. |
| Storage denied | The page handles denied local/session storage without a page error or blocked navigation. |
| Keyboard | Focus order is logical, controls have visible focus, menus/disclosures work, and no keyboard trap exists. |
| 200 percent zoom | Text and controls reflow without overlap, clipping, horizontal page scrolling, or loss of function. |

The matrix checks preference persistence and denied storage for both axes. It also checks copy,
share, search, menus, timeline loading, appearance controls, filters, pagination, presentation
navigation, graph shape legends, print, and QR/form interactions on routes where those controls
exist.

## Accessibility, performance, and offline

Run an automated accessibility engine on the representative route set in light and dark themes at
desktop and mobile widths. Record the rule set and version. Keyboard and focus checks are still
required even when the automated scan passes.

Record local timing on cold and warm loads for the home page and representative detail, browse,
search, specialized, and presentation pages. Use fixed browser/version, viewport, network and CPU
profiles. Report at minimum Largest Contentful Paint, Cumulative Layout Shift, Interaction to Next
Paint where available, total transfer bytes, request count, long tasks, and a screenshot. PR 12
blocks a regression to a published threshold only when the finalized parent handoff supplies that
threshold; otherwise the result reports measured values and the missing threshold as `NOT RUN`.

Run the PWA gate with service workers allowed. Verify the service worker installs and activates,
the expected app shell and routes work offline, navigation receives the offline fallback, and a
storage-denied state fails safely. The local static server must emulate any host behavior required
by the check.

## Build and test commands

Run from the repository root with a private .NET 11.0.100 executable. Use a copy of the committed
NuGet lock file and never overwrite the repository lock file.

```powershell
$localLock = Join-Path $env:TEMP 'lqdev-pr12-local.lock.json'
Copy-Item packages.lock.json $localLock
$dotnet = '<private-dotnet-11-path>'
& $dotnet restore --force-evaluate -p:NuGetLockFilePath=$localLock
& $dotnet build --no-restore -p:NuGetLockFilePath=$localLock
$env:GITHUB_TOKEN = ''
$env:ACTIVITYPUB_STORAGE_CONNECTION = ''
& $dotnet run --no-build -- --strict
Copy-Item _public '<external-evidence>\candidate-one' -Recurse
& $dotnet run --no-build -- --strict
Copy-Item _public '<external-evidence>\candidate-two' -Recurse
```

Run the PR workflow test list, the redesign Python unit tests, every applicable output contract
script under `test-scripts/`, and the two Node follow tests. In `api/`, run `npm ci`, `npm audit`,
and `npm test`. A script that depends on production, migration of source files, historical issue
behavior, or a completed one-time migration is `NOT RUN` with the exact reason; it is not silently
excluded and it is never run against production.

Run the same PR 00 commands documented in [README.md](README.md) for inventory, B0 self-comparison,
routing, cumulative comparison, and browser smoke checks. Add the immediate-parent and candidate
self-comparisons before the cumulative run.

## Defects, exceptions, and reporting

A reproducible PR 12 defect may receive a small, isolated fix in this PR only when the fix is directly
required by a failed release gate and does not broaden the redesign. Record the failing gate, root
cause, changed files, and rerun evidence. Put a larger cleanup, design change, or non-blocking gap in
a follow-on issue with steps and expected output.

A failed required row blocks the draft PR from reporting a passing release. `NOT RUN` rows name the
capability or evidence that is missing and the owner needed to run it. No exception is implicit.
An exception requires exact before and after evidence, a reason, an approver, and a ticket.
Do not refresh fixtures or snapshots merely to accept the candidate, and do not mix unrelated
cleanup into a validation defect fix.

The final PR checklist reports:

1. Total `PASS`, `FAIL`, and `NOT RUN` counts.
2. Each exception, or `None`.
3. Every failing command and blocker.
4. All `NOT RUN` rows and reasons, including manual physical QR scans.
5. Residual design, browser, hosting, accessibility, performance, offline, and protocol risks.
6. Rollback to the verified PR 12a commit, with no generated or evidence artifacts committed.

## Local closeout for the PR 12a verification layer

Validated HEAD: `17927196929c75e4e2f3d009be666dab651b903b`

Immediate parent: `86eb36ad7948ca6305911347666370506d238928`

The verification layer has 11 changed files and no change under `Builders/`, `Views/`, `_src/`,
`ContentTypes.fs`, `TimelineData.fs`, or `PersonalSite.fsproj`. The worktree is clean. The
verification evidence is external to the repository under `pr12-verification/`.

Mechanical exception matching is not owner approval. The cumulative comparator consumed all 13
exact exception rows and reported no unapproved difference, but every row in
`test-scripts/redesign/exceptions.json` still names `Pending owner review` or
`Implementation scope only; owner review pending`. The exception-approval gate is therefore
`NOT RUN/blocking`, and the local packet is review-ready but not release-ready.

| Gate | Status | Exact result |
| --- | --- | --- |
| Private-lock restore, build, strict generation | PASS | `dotnet restore --force-evaluate -p:NuGetLockFilePath=<private-lock>`, `dotnet build --no-restore -p:NuGetLockFilePath=<private-lock>`, and `dotnet run --no-build -- --strict`; 0 errors, one expected FS1104 warning, 1,912 items, 14,968 files. |
| B0 self-determinism | PASS | Existing pinned-B0 evidence for `8f3b310e8f861fe9e8d33b09521c1baa603d9499`: 0 failures and 0 new paths. B0 source is unchanged. |
| Candidate self-determinism | PASS | `compare.py` over two strict verification-layer generations; `candidate-self-fixed.json`: 0 failures and 0 new paths. |
| Immediate parent identity | PASS | `compare.py --baseline <PR12a-public> --candidate _public --exceptions parent-exceptions.json`; `immediate-parent-fixed.json`: 0 unapproved differences and 0 new paths. |
| Cumulative B0 mechanical ledger | PASS | `compare.py --baseline <B0-public> --candidate _public --exceptions exceptions.json`; `cumulative-fixed.json`: 0 unapproved differences and 258 expected new paths. |
| Cumulative owner exception approval | NOT RUN | Blocking. All 13 exact rows still await owner approval. Consuming the rows proves only mechanical equivalence to the pending ledger. |
| Routing, aliases, rewrites, MIME, fragments | PASS | `routing.py`; `routing-fixed.json`: 108 checks, 0 failures. Fragment targets are covered by the generated-page and browser suites. |
| Timeline and paging | PASS | `timeline_checks.py`; `timeline-fixed.json`: 0 failures, 1,743 items, 8 filters, 178 pages, 49 duplicate-day boundaries, 5 Featured items. |
| AI Memex | PASS | `memex_contract.py`; `memex-contract-fixed.json`: 0 failures. |
| Content details | PASS | `test-content-details.fsx` and `content_details.py`; 15 detail routes and 13 indexes pass. |
| Microformats2, JSON-LD, RDF, feeds, OPML, GPX, JSON, forms, authored content | PASS | Covered by the cumulative comparator plus the 5 RSS scripts, `test-garmin-gpx.fsx`, `test-social-discovery.fsx`, and the generated detail/Memex checks. |
| ActivityPub and AT Protocol local artifacts | PASS | `test-atproto-document-json.fsx`, `test-atproto-response-mapping.fsx`, `test-atproto-media.fsx`, and `test-atproto-tid.fsx` pass; no live write runs. |
| Webmention local contracts | PASS | Forms, endpoints, and actions pass the generated-output, detail, and browser tests. Production endpoint delivery is `NOT RUN`. |
| Search, M3U, vCard, text-only, and generated binary/data outputs | PASS | `routing.py`, cumulative compare, `test-text-only-assets.fsx`, `test-redesign-assets.fsx`, and offline suite pass. Host response behavior remains `NOT RUN`. |
| Browser matrix | PASS | Corrected-tree `browser-checks.mjs`: candidate 964 PASS, 0 FAIL, 0 `NOT RUN`; 33 B0-only failures are classified as fixed in candidate. `browser-fixed/report.json`. |
| Presentation behavior | PASS | 78 PASS, 0 FAIL, 0 `NOT RUN`. `presentations/report.json`. The badge correction did not touch the presentation subsystem. |
| Shell and appearance | PASS | 21 PASS, 0 FAIL, 0 `NOT RUN`. `shell/report.json`. The badge correction did not change shell controls. |
| Design page | PASS | 29 PASS, 0 FAIL, 0 `NOT RUN`. `design/report.json`. The badge correction did not touch the Design page. |
| Accessibility automation | PASS | Fresh corrected-tree `accessibility-checks.mjs`: 174 PASS, 0 FAIL, 0 `NOT RUN`; report written 2026-12-20 06:51:12. `accessibility-fixed/report.json`. |
| Performance measurement | PASS | 9 PASS, 0 FAIL, 0 `NOT RUN`; `performance/report.json`. Owner-approved thresholds remain `NOT RUN`. |
| Local offline/PWA behavior | PASS | Browser and specialized checks pass the local service-worker/cache and no-network paths covered by the suite. Production hosting remains `NOT RUN`. |
| Automated QR decode | PASS | Browser/action checks decode representative and generated QR payloads; no candidate failure. |
| Offline site and Node regressions | PASS | 25/25 commands in `tests.json` pass, including all five RSS scripts, AT Protocol, GPX, docs integrity, redesign assets/navigation/profile/Design, and the two follow Node tests. |
| Release-focused F# fixtures | PASS | Release build plus `test-link-preview.fsx` passes all 25 link preview checks. |
| Python redesign unit tests | PASS | `python -m unittest discover -s test-scripts/redesign/tests -v`: 59/59. |
| Browser reporter tests | PASS | `node --test test-scripts/redesign/tests/test_browser_report.mjs`: 5/5. |
| API | PASS | In `api/`: `npm ci`, `npm audit`, and `npm test`; 5/5 tests and 0 vulnerabilities. |
| Static Web Apps file limit | PASS | 14,968 generated files, below the 15,000-file limit. |
| Manual screen reader | NOT RUN | No manual assistive-technology session or hardware was available. |
| Physical QR scan | NOT RUN | Automated decode passes; physical camera scans were not performed. |
| Production hosting | NOT RUN | Azure response status, real redirects, CORS, content negotiation, and deployed MIME behavior were not tested. |
| Production protocols | NOT RUN | No live ActivityPub delivery, AT Protocol sync, Webmention send, or production endpoint test ran. |
| Performance thresholds | NOT RUN | Measurements pass as a capture gate, but no owner-approved threshold was supplied. |
| Sensitive/private-data scan | NOT RUN | No dedicated closeout report was generated; evidence files remain external and the committed diff has no generated output. |

The documented verification commands represented by these results are:

```powershell
$localLock = Join-Path $env:TEMP 'lqdev-pr12a-verification.lock.json'
Copy-Item packages.lock.json $localLock
$dotnet = '<private-dotnet-11-path>'
& $dotnet restore --force-evaluate -p:NuGetLockFilePath=$localLock
& $dotnet build --no-restore -p:NuGetLockFilePath=$localLock
$env:GITHUB_TOKEN = ''
$env:ACTIVITYPUB_STORAGE_CONNECTION = ''
& $dotnet run --no-build -- --strict

python -m unittest discover -s test-scripts/redesign/tests -v
node --test test-scripts/redesign/tests/test_browser_report.mjs
python test-scripts/redesign/compare.py --baseline <PR12a-public> --candidate _public --exceptions test-scripts/redesign/parent-exceptions.json --report <evidence>/immediate-parent-fixed.json
python test-scripts/redesign/compare.py --baseline <B0-public> --candidate _public --exceptions test-scripts/redesign/exceptions.json --report <evidence>/cumulative-fixed.json
python test-scripts/redesign/routing.py --public _public --config staticwebapp.config.json --report <evidence>/routing-fixed.json
python test-scripts/redesign/timeline_checks.py --baseline <B0-public> --candidate _public --report <evidence>/timeline-fixed.json
python test-scripts/redesign/memex_contract.py --baseline <B0-public> --candidate _public --report <evidence>/memex-contract-fixed.json
node test-scripts/redesign/browser-checks.mjs --baseline <B0-public> --candidate _public --fixtures <evidence>/fixtures.generated.json --out <evidence>/browser-fixed
node test-scripts/redesign/presentation-checks.mjs --baseline <B0-public> --candidate _public --fixtures <evidence>/fixtures.generated.json --out <evidence>/presentations
node test-scripts/redesign/shell-checks.mjs --public _public --fixtures <evidence>/fixtures.generated.json --out <evidence>/shell
node test-scripts/redesign/design-page-checks.mjs --public _public --out <evidence>/design
node test-scripts/redesign/accessibility-checks.mjs --public _public --fixtures <evidence>/fixtures.generated.json --out <evidence>/accessibility-fixed
node test-scripts/redesign/performance-checks.mjs --public _public --fixtures <evidence>/fixtures.generated.json --out <evidence>/performance
```

Overall closeout status is `BLOCKED — owner review pending`, not a release pass. The mechanical
evidence is complete for the local candidate, but owner approval of the 13-row exception ledger is
the required decision gate. Manual screen-reader, physical QR, production hosting/protocol, and
performance-threshold gates remain explicitly `NOT RUN`.

