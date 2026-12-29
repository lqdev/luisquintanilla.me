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

Individual annual-review figures will be added when the annual data pipeline is implemented.

## Accessible and static output

Presentation pages contain a readable rendering alongside the player. If JavaScript does not start, the readable rendering remains visible. Text-only pages remove embedded iframes and preserve the standalone presentation link. RSS descriptions retain the link following each embed.

All browser assets are hosted locally. The feature does not require a frontend package build or server-side runtime.
