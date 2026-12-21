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

## PR 12 replay validation

Parent snapshot: `5db5dd16824c2cdea2e4b2a4abc5bd1131443774` from PR #3117

Pinned B0: `8f3b310e8f861fe9e8d33b09521c1baa603d9499`

The replay keeps the B0 commit and input snapshot unchanged. It does not rewrite exception ledgers.
The final immediate-parent and cumulative exception rows must be recomputed only after the parent
stack settles. Evidence is stored outside the repository.

| Gate | Status | Exact result |
| --- | --- | --- |
| Restore, build, strict generation | PASS | Private-lock restore and build completed with 0 errors and the expected FS1104 warning. Two strict generations produced 14,887 files. |
| B0 self-determinism | PASS | Two B0 generations each contain 14,710 files and match at normalized tree SHA-256 `503b898823dbca0ecda536f5c45f564f533a271a1725c55068e71d000ae3d7a4`. Only feed build timestamps and Memex `generatedAt` are normalized. |
| Candidate self-determinism | PASS | Two candidate generations match at normalized tree SHA-256 `0b906962ef52114aff54117b3c7ad3f429cb303998a862f7b4d78c50aad519f1`. |
| Routing | PASS | B0 and candidate each report 0 routing failures. |
| Timeline and paging | PASS | 0 failures. |
| AI Memex | PASS | 0 contract failures. |
| Content details | PASS | 15 detail routes and 13 indexes pass; renderer fixtures pass. |
| Browser matrix | PASS | Candidate: 964 PASS, 0 FAIL, 0 `NOT RUN`. The 33 B0-only failures cover the text-only stylesheet, B0 Memex graph loading, and B0 narrow resume overflow. |
| Presentation behavior | PASS | 78 PASS, 0 FAIL, 0 `NOT RUN`. |
| Shell and appearance | PASS | 21 PASS, 0 FAIL, 0 `NOT RUN`. |
| Design page | PASS | 29 PASS, 0 FAIL, 0 `NOT RUN`. |
| Accessibility automation | PASS | 174 PASS, 0 FAIL, 0 `NOT RUN`. |
| Performance measurement | PASS | 9 PASS, 0 FAIL, 0 `NOT RUN`. No threshold was supplied; the gate records measurements without making a threshold claim. |
| Offline site regressions | PASS | 19 F# scripts and the 2 follow Node scripts pass. |
| Python redesign tests | PASS | 59 tests pass. |
| Browser reporter tests | PASS | 5 tests pass. |
| API | PASS | 5 tests pass and `npm audit` reports 0 vulnerabilities. |
| Offline protocol coverage | PASS | ActivityPub: 1,819 parsed activities, 37 outbox pages, 1,819 unique outbox items, 5 featured items, and 0 followers. AT Protocol: 96 documents, 15 posts, 1 media record, 9 bookmarks, 1 quote, and 26 reshares. AT Protocol unit fixtures pass 123 checks, social discovery and follow contracts pass, and no live write ran. |
| Static Web Apps file limit | PASS | 14,887 tracked candidate files, below 15,000. The separately preserved 16-path staged content overlay was previously verified at 14,982 files and is not part of this branch. |
| Immediate-parent comparison | FAIL | CI removed 81 generated library files from the `67480920` base. Evidence shows 71 byte-identical relocations and 10 unreferenced removals, with 0 candidate references to a removed path. `compare.py` forbids `missing` exception rows, so no ledger was altered. Owner decision is required: approve a narrow comparator rule for this proven class, or restore the files and revise the file-cap fix. |
| Cumulative B0 comparison | FAIL | CI removed 79 generated library files from pinned B0. Evidence shows 69 byte-identical relocations and 10 unreferenced removals, with 0 candidate references to a removed path. The same `compare.py` missing-file policy blocks release; no ledger was altered. |
| Manual screen reader | NOT RUN | No manual assistive-technology session or hardware was available. |
| Physical QR scan | NOT RUN | Automated decoding passes; physical camera scans were not performed. |

Hosting response, redirect, CORS, content negotiation, and deployed MIME checks are post-merge
verification. They are not a pre-merge release-validation row and were not triggered locally.
