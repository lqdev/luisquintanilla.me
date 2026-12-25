# Architecture Decision Records

This directory contains Architecture Decision Records (ADRs) documenting significant technical decisions made in the development of lqdev.me.

## What is an ADR?

An ADR is a short document capturing an important architectural decision along with its context and consequences. ADRs help future contributors (human and AI) understand why things are the way they are.

## Index

| ADR | Title | Status |
|-----|-------|--------|
| [0001](0001-unified-content-processing.md) | Unified Content Processing with GenericBuilder | Accepted |
| [0002](0002-indieweb-microformats.md) | IndieWeb Microformats2 Compliance | Accepted |
| [0003](0003-static-site-architecture.md) | Static Site Generation Architecture | Accepted |
| [0004](0004-progressive-loading.md) | Progressive Loading for Large Content Sets | Superseded by 0012 |
| [0005](0005-desert-theme-design-system.md) | Desert Theme Design System | Accepted |
| [0006](0006-generic-build-driver.md) | Generic Build Driver for Content-Type Page Generation | Accepted |
| [0007](0007-content-type-roster-registry.md) | Content-Type Roster Registry for Unified-Feed Membership | Accepted |
| [0008](0008-structured-render-product.md) | Structured Render Product for the Timeline | Accepted |
| [0009](0009-at-protocol-integration.md) | AT Protocol Integration Architecture | Proposed |
| [0010](0010-websub-publisher-and-hub.md) | WebSub — Publisher Support and a Self-Hosted Forgetful Hub | Proposed |
| [0011](0011-follows-as-blogroll-state.md) | Follows as Blogroll State — Issue-Driven Entries, `u-follow-of`, and Follow Webmentions | Accepted |
| [0012](0012-static-html-timeline-pagination.md) | Static HTML Timeline Pagination | Accepted |

## Creating a New ADR

Copy [`template.md`](template.md) and follow the numbering convention. Use the next available number.
