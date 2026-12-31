# Interactive presentations and 2026 Wrapped

## Purpose

Consolidate interactive storytelling into the existing presentations content type, F# static site generator, Markdown authoring workflow and locally hosted Reveal.js. The completed 2026 annual review is the first data-driven presentation.

## Decisions

- Keep implementation in this website repository.
- Use Markdown and existing presentation metadata.
- Remove the `presentation_mode` setting.
- Provide the shared viewer to every presentation.
- Reuse Reveal.js for slide navigation, fragments, transitions and PDF layout.
- Use native browser fullscreen and iframe detection.
- Use static SVG figures generated from a reviewed annual snapshot.
- Keep annual statistics separate from generic SVG rendering.
- Close the 2026 review on December 30, 2026 using an explicit final editorial snapshot.
- Keep reusable modules inside the site until a second independent consumer exists.
- Integrate work into the long-lived umbrella branch `feature/interactive-storytelling`.

## Current status

| Package | Status |
|---|---|
| Baseline and branch setup | Complete |
| Story presentation prototype | Complete |
| Shared viewer across presentations | In progress |
| Viewer design and responsive layouts | In progress |
| Reveal navigation, playback and fullscreen | In progress |
| Read conversion and accessibility | In progress |
| Print and PDF | In progress |
| Embeds | In progress |
| Annual chart generation | In progress |
| Final 2026 Wrapped content | In progress |
| Release documentation and validation | In progress |

## Architecture

Presentation Markdown is processed by the existing F# content pipeline. Reveal.js renders the slides. The same Markdown is converted to a readable HTML view. Posts and notes embed the generated static presentation page. Annual review data is exported to JSON, reviewed, and rendered as static SVG files.

Static routes use the existing presentation route. Reveal.js URL hashes identify individual slides. The existing `?print-pdf` query activates Reveal's print layout. Iframe detection identifies embedded pages without an application-specific URL parameter.

## Annual review

The review reports content from January 1 through December 30, 2026, in the `America/Chicago` timezone. December 31 is the exclusive end date. Use `--final` to mark this intentional early editorial close as final. Preserve the reviewed snapshot under `Data/annual/2026.json` and generate figures with `Scripts/Generate-AnnualFigures.fsx`.

## Validation

Run the existing site build and test workflow for the current repository SDK. Keep a fresh baseline of existing warnings and broken links. Browser verification must cover existing presentations, mobile reflow, embeds, playback, fullscreen, Read mode and actual PDF output.

## Release

Use isolated worktrees for implementation branches, integrate packages into the umbrella, and prepare one reviewed umbrella PR against `main`. Do not deploy or publish from this worktree.
