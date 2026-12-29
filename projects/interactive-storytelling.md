# Interactive storytelling implementation

## Purpose

Add interactive, data-driven presentations to lqdev.me using the existing F# static site generator, Markdown authoring, Reveal.js and static hosting. The 2026 review will be the first complete application. Keep the reusable rendering modules independent of website-specific content types so they can be extracted if another consumer needs them.

## Decisions

- Keep implementation in this repository and existing F# project.
- Use the existing `presentations` content type and routes.
- Preserve standard presentation rendering by default.
- Use HTML, SVG and CSS for content and figures. Use Reveal.js for navigation and a small scoped script for the reading mode switch.
- Allow notes and posts to link to or embed a presentation and reuse generated SVG figures.
- Keep annual statistics in a separate website adapter over existing content projections.
- Do not publish synthetic fixtures or preview snapshots.
- Use one long-lived umbrella branch with short-lived implementation branches and worktrees.

## Phase gates

1. Native story presentations, reading mode and embedding. Existing presentations pass regression checks.
2. Reproducible annual statistics and reusable visualization components.
3. Complete 2026 review and final publication after the year closes in America/Chicago.

## Work packages

| Package | Deliverable | Status |
| --- | --- | --- |
| 00 | Baseline and umbrella worktree | Complete. Baseline strict build succeeded at `origin/main` 799230c0. |
| 01 | Story metadata, readable view and initial generic SVG renderer | Integrated into the local umbrella. Build and targeted regressions pass. |
| 02 | Responsive story navigation | Segmented scene controls and opt-in playback implemented. Browser review remains. |
| 03 | First-class presentation integration | Existing presentation path has opt-in story mode. |
| 04 | Post and note embeds, previews and figure references | Same-origin player block implemented and covered by regression checks. |
| 05 | Annual aggregation and explicit snapshot export | Implemented locally on `story/05-annual-metrics`; focused regression checks pass. |
| 06 | Reusable charts and annual review narrative | Not started. |
| 07 | Release validation and documentation | Not started. |

## Current implementation

`presentation_mode: story` selects a responsive Reveal presentation and a readable HTML rendering generated from the same Markdown. The author can switch between Present and Read modes, use scene progress controls, and start optional playback. Invalid mode values are rejected by the content processor. Existing files without the field keep standard rendering.

The `Storytelling` namespace contains a generic chart input model and a deterministic SVG horizontal bar chart. It has no references to website content types or annual review code.

Posts and notes can use `:::presentation` with a local presentation slug. The renderer constructs the same-origin route, adds an accessible title and standalone link, and rejects unsafe slugs. Text-only rendering removes the iframe while retaining its standalone link.

## Validation run

- .NET SDK 11.0.100 selected from the user-local installation.
- `dotnet restore --force-evaluate -p:NuGetLockFilePath=<private temp lock>` succeeded. NuGet reports existing advisories for Lucene.Net.Analysis.Common 4.8.0-beta00017 and YamlDotNet 16.3.0.
- `dotnet build --no-restore -p:NuGetLockFilePath=<private temp lock>` succeeded. The existing FS1104 warning remains.
- `dotnet fsi test-scripts/test-presentation-story.fsx` passed.
- `dotnet fsi test-scripts/test-content-details.fsx` passed.
- `node --check _src/js/presentation-story.js` passed.
- `git diff --check` passed after correcting workflow line endings.
- A full strict site generation completed with the existing 68 broken-link findings. The same 68 links were present in the clean baseline before implementation.
- Browser screenshots, responsive interaction tests and final annual data have not been produced.

## Annual aggregation

`AnnualReview` aggregates the existing unified public content projections. It converts timestamps to `America/Chicago`, deduplicates canonical local URLs, includes an explicit exclusive cutoff, excludes generated weekly summaries, annual-review entries and legacy bookmark responses, and records exclusion counts. Invalid dates or conflicting identities stop export rather than silently producing a partial snapshot.

The exporter requires a clean Git worktree and a full source SHA matching `HEAD`. It writes atomically outside the repository. The JSON snapshot records preview/final status, cutoff, source commit, content-type/month/day counts, active days, response types and bookmark hosts. Annual figures can then be reviewed and committed as content; the exporter does not publish them.

## Next work

Complete browser validation of the current player and embedded route. Then add first-class references from annual review content to reviewed exported SVG figures, verify RSS fallbacks, and produce the final 2026 snapshot only after the `America/Chicago` year closes.
