# Interactive presentations

Interactive presentations use the existing Presentations content type and static site build. A regular presentation needs no new metadata.

## Create a story presentation

Add `presentation_mode: "story"` to presentation frontmatter.

```yaml
---
title: "Example story"
date: "2026-12-01 12:00 -06:00"
tags: "example,storytelling"
presentation_mode: "story"
resources: []
---

# First scene

Write the narrative in Markdown.

---

<!-- .slide: data-auto-animate -->

## Next scene

Reveal.js handles navigation. The Present and Read controls switch between the slide player and a readable rendering of the same Markdown.
```

The mode accepts `standard` or `story`. Existing files without this setting use `standard`. The build reports an error for any other value.

Story pages provide portrait and landscape CSS, scene progress controls and optional playback. Playback pauses when the reader interacts with the presentation or the browser tab becomes hidden. Reduced-motion preferences disable playback.

## Embed a presentation in a post or note

Use the local presentation slug and a descriptive title.

```markdown
:::presentation
slug: example-story
title: Example story
:::
```

The block produces a lazy same-origin iframe and a link to the standalone presentation. Keep the link in surrounding prose so readers and feed applications have a direct destination.

Slugs use lowercase letters and numbers separated by single hyphens. The renderer constructs the URL from the existing presentation route and does not accept external iframe destinations.

## Reuse an image or figure

Use ordinary Markdown links and images for existing static assets.

```markdown
![Example chart description](/resources/presentations/example-story/figures/chart.svg)

[Read the full presentation](/resources/presentations/example-story/)
```

The generic SVG renderer is available to site code for figures generated from reviewed data. The annual aggregation adapter is implemented in `AnnualReview`; it reads the site's existing unified content projections and does not introduce a separate data store.

## Export a reviewed annual snapshot

The site generator has an explicit export mode. It refuses to run against a dirty Git worktree, requires the supplied full SHA to match `HEAD`, and writes outside the repository so the result can be reviewed before adding it to site content.

```powershell
dotnet run --no-restore -- --annual-review-export C:\Dev\annual-review-2026.json `
  --review-year 2026 `
  --review-end-exclusive 2027-01-01 `
  --review-source-commit <full-40-character-commit-sha>
```

Use an earlier exclusive cutoff for a preview. The output records the cutoff, `America/Chicago` timezone, source commit, schema version, totals by content type and month, daily counts, response types, bookmark hosts and exclusion counts. A final snapshot is marked `final` only when its cutoff is January 1 of the following year. The exporter rejects content-loading errors and invalid or conflicting publication identities. It does not publish the generated file; review it and copy an approved snapshot into `Data/annual` as part of the content change.

## Accessible and static output

Presentation pages contain a readable rendering alongside the player. If JavaScript does not start, the readable rendering remains visible. Text-only pages remove embedded iframes and preserve the standalone presentation link. RSS descriptions retain the link following each embed.

All browser assets are hosted locally. The feature does not require a frontend package build or server-side runtime.
