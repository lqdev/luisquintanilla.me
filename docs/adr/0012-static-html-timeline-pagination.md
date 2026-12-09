# ADR-0012: Static HTML Timeline Pagination

## Status
Accepted

## Context

`Builders/Homepage.fs` generated a static HTML file and a JSON copy for each timeline page. The
client used the JSON copy, while visitors without JavaScript used the HTML route. That duplicated
the timeline output and increased the generated file count.

## Decision

Use the static HTML page as the source for both no-JavaScript navigation and progressive loading.
Keep the first 20 cards on the home page. The all timeline's first page stays at `/`; its older
pages and every page for other filters use static HTML routes. `_src/js/timeline.js` fetches the
page, reads the timeline metadata and cards, and appends those cards to the current view.
`Builders/Homepage.fs` keeps writing the HTML routes and the manifest, but no longer writes JSON
copies of each page.

## Consequences

Each timeline card has one rendered form, and every page remains available without JavaScript. The
pager depends on stable card IDs and `data-*` attributes, so the browser check compares loaded IDs
with the IDs in the static page. The redesign workflow checks that the generated site stays below
the documented 15,000-file limit.
