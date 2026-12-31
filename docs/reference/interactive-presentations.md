# Presentations

Presentations are ordinary Markdown files under `_src/resources/presentations/`. The site uses its existing F# static site generator and locally hosted Reveal.js to generate static presentation pages.

## Create a presentation

Create a Markdown file such as `_src/resources/presentations/example.md`.

```markdown
---
title: "Example presentation"
date: "2026-12-30 10:00 -06:00"
tags: "example"
resources: []
---

# First slide

Write the slide content in Markdown.

---

## Second slide

- Add a slide with three hyphens on a line by themselves.
- Use ordinary Markdown content.
```

The generated page is available at `/resources/presentations/example/`. Presentations without special configuration receive Slides and Read views, playback, fullscreen, progress and PDF controls.

## Use Reveal.js features

Reveal.js handles navigation, keyboard and touch input, vertical slides, fragments and URL hashes. Existing layout classes are documented in the `layout-reference` presentation.

Use a vertical slide separator with two hyphens on a line by themselves.

```markdown
## Section

Parent slide content.

--

### Vertical continuation

Additional detail.
```

Use a fragment to reveal content incrementally.

```markdown
## Steps

<p class="fragment">First point</p>
<p class="fragment">Second point</p>
```

Speaker notes remain part of the slide presentation and are excluded from Read mode.

```markdown
Note:
Presenter-only notes go here.
```

## Add images and charts

Use a local static image or SVG and provide descriptive alternative text.

```markdown
![Monthly publishing activity in 2026](/assets/presentations/2026-in-review/monthly.svg)
```

Keep the chart takeaway in the surrounding Markdown so it remains available in Read mode and feeds.

## Embed a presentation

Use the local presentation slug.

```markdown
:::presentation
slug: example
title: Example presentation
:::
```

The embed is a lazy, same-origin iframe. It provides a link to the standalone presentation. Text-only output and feeds retain a standalone link.

Link directly to an individual slide using the Reveal.js hash.

```markdown
[See the second slide](/resources/presentations/example/#/1)
```

## Print and PDF

Use the presentation's **Print / PDF** link to open its Reveal.js print layout. The browser print dialog opens when the slide layout is ready. Choose **Save as PDF** in the browser's destination options.

Use the browser's normal print command while in Read mode to print the continuous article.

## Generate annual review figures

First export a snapshot from a clean worktree and identified source commit. The end date is exclusive. Add `--final` when intentionally closing the review before the calendar year ends.

```powershell
$reviewCommit = git rev-parse HEAD

dotnet run --no-restore -- --annual-review-export C:\Dev\annual-review-2026.json `
  --review-year 2026 `
  --review-end-exclusive 2026-12-31 `
  --review-source-commit $reviewCommit `
  --final
```

Review the output and preserve it as `Data/annual/2026.json`. Then generate the static figures.

```powershell
dotnet fsi Scripts/Generate-AnnualFigures.fsx -- --year 2026
```

The script writes SVG files to `_src/assets/presentations/2026-in-review/`. Production generation requires a snapshot whose status is `final`.

## Troubleshooting

- If slides do not initialize, check that the local Reveal.js scripts load and inspect the browser console.
- If an image is missing, check its path from the site's root and confirm it is under `_src/`.
- If a PDF appears clipped, verify the standalone `?print-pdf` page and check browser background graphics settings.
- If a fragment link opens the wrong slide, use Reveal.js's zero-based slide number in the URL hash.
- If a presentation is embedded, use its standalone link for fullscreen and PDF export.
