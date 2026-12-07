module TimelineViews

open Giraffe.ViewEngine
open System
open System.IO
open System.Text.Json
open Domain
open ComponentViews
open CollectionViews
open BrowseProjection

// Reusable avatar flip-card component (pure CSS, native disclosure).
//
// Renders the avatar as the front face of a 3D card built on a native
// `<details>`/`<summary>` element. Clicking, tapping, or activating the
// avatar via Enter/Space (native disclosure semantics) flips the card to
// reveal a pre-rendered QR code on the back face. Clicking the avatar a
// second time flips back. The flip is driven entirely by CSS via the
// `details[open]` selector — no JavaScript and no runtime QR generation.
// Phase 3 (post-#2389) extended this pattern to every content page, so the
// layout no longer loads `qr-code-styling` from a CDN at all — per-page
// QRs are now pre-rendered SVGs revealed by a `<details>` disclosure (see
// `ComponentViews.qrCodeButton`).
//
// Architecture:
//   - The QR SVG is pre-rendered at build time by `Services/QRStyled.fs`,
//     invoked from `Builder.copyStaticFiles` (see `Builder.fs:144-149`).
//   - Output lands at `_public/assets/images/contact/qr-home.svg`, served
//     directly as a static asset (path embedded by `avatarFlipCard` below,
//     with a `?v=<contentHash>` cache-buster from `QRStyled.HomeCacheKey`).
//   - 3D-flip + shape-morph styles live in `_src/css/custom/timeline.css`
//     (selectors prefixed with `details.avatar-flip`).
//   - The card visually morphs from circle (front, avatar) to rounded-square
//     (back, QR) during the flip, which gives the QR its natural square real
//     estate and avoids clipping the corner finder patterns.
//
// Accessibility:
//   - Native `<details>`/`<summary>` provides `aria-expanded` automatically,
//     keyboard activation (Enter/Space) for free, and inert closed content
//     for screen readers — no custom ARIA management required.
//   - Works fully without JavaScript: the flip, the QR, and the dismiss-by-
//     second-click all behave as expected.
//
// Trade-offs (vs. the previous JS implementation):
//   - LOST: Escape-key dismissal and click-outside dismissal — pure CSS
//     cannot read keyboard events, and the only pure-CSS outside-click
//     workaround intercepts all page clicks (unacceptable).
//   - PRESERVED: click avatar again to dismiss (standard disclosure pattern).
//
// Parameters:
//   altText      : alt text for the avatar image (front face)
//   flipUrl      : kept for API compatibility with existing call sites; the
//                  QR destination is baked into the pre-rendered SVG, so this
//                  parameter is currently unused for the home QR. Kept so the
//                  function signature stays stable if we later support multiple
//                  pre-rendered destinations.
//   ariaLabel    : accessible label applied to the <summary> element so screen
//                  readers announce the affordance (e.g. "Show QR code for homepage").
//   destinationSr: human-readable destination name used in the QR's alt text
//                  (e.g., "Luis Quintanilla's homepage").
let avatarFlipCard (altText: string) (flipUrl: string) (ariaLabel: string) (destinationSr: string) =
    // `flipUrl` is intentionally unused here — the QR SVG is pre-rendered for
    // the homepage. The parameter is preserved so call sites don't need to
    // change and so we can extend to multiple destinations later.
    ignore flipUrl
    tag "details" [ _class "avatar-flip" ] [
        tag "summary" [ _class "avatar-flip-summary"; attr "aria-label" ariaLabel ] [
            div [ _class "avatar-flip-inner" ] [
                // Front face: the avatar image
                div [ _class "avatar-flip-front" ] [
                    img [ _src ("/" + Constants.Avatar.sourceFileName)
                          _alt altText
                          _class "rounded-circle avatar-flip-image u-photo"
                          _height "96"
                          _width "96" ]
                ]
                // Back face: pre-rendered QR code. Decorative `aria-hidden`
                // because the QR is described by the summary's aria-label and
                // by the `<details>` disclosure semantics.
                //
                // Cache-buster (`?v=<hash>`): the PWA service worker uses a
                // `cacheFirstStaleWhileRevalidate` strategy for SVG assets,
                // which would otherwise serve a stale homepage QR on first
                // load after a style/URL change. The hash comes from the
                // generated SVG content, so it only changes when the SVG
                // actually changes.
                div [ _class "avatar-flip-back" ] [
                    let cacheKey =
                        if System.String.IsNullOrEmpty Services.QRStyled.HomeCacheKey
                        then ""
                        else "?v=" + Services.QRStyled.HomeCacheKey
                    img [ _src ("/assets/images/contact/qr-home.svg" + cacheKey)
                          _alt (sprintf "QR code linking to %s" destinationSr)
                          _class "avatar-flip-qr" ]
                ]
            ]
        ]
    ]

let private renderFilters
    (filters: TimelineData.TimelineFilterDefinition list)
    (activeFilter: string)
    =
    nav [
        _class "content-filters mt-3"
        _id "contentFilters"
        attr "role" "navigation"
        attr "aria-label" "Timeline filters"
    ] [
        for filter in filters do
            let active = filter.Key = activeFilter
            a [
                _class (if active then "filter-btn active" else "filter-btn")
                _href filter.Href
                attr "data-filter" filter.Key
                if active then attr "aria-current" "page"
            ] [
                Text filter.Label
            ]
    ]

let private renderTimelineCard (showDate: bool) (item: TimelineData.TimelineItem) =
    rawText (if showDate then item.html else item.groupedHtml)

let private timelineBrowseContext
    (showDate: bool)
    (item: TimelineData.TimelineItem)
    : BrowseViews.TimelineBrowseContext
    =
    { Id = item.id
      FilterKey = item.filter
      DateKey = item.dateKey
      Url = item.url
      ShowDate = showDate }

let private projectTimelineItem
    (pinnedUrls: Set<string>)
    (item: UnifiedFeeds.UnifiedFeedItem)
    =
    let projected = TimelineData.projectItem pinnedUrls item
    let model =
        { BrowseProjection.project item (pinnedUrls.Contains projected.url) with
            Url = projected.url }

    { projected with
        html =
            BrowseViews.renderTimelineCardHtml
                model
                (timelineBrowseContext true projected)
        groupedHtml =
            BrowseViews.renderTimelineCardHtml
                model
                (timelineBrowseContext false projected) }

let renderTimelineItems
    (pinnedUrls: Set<string>)
    (_showDate: bool)
    (items: UnifiedFeeds.UnifiedFeedItem list)
    =
    items |> List.map (projectTimelineItem pinnedUrls)

let renderTimelinePage
    (pinnedUrls: Set<string>)
    (page: TimelineData.TimelinePage)
    : TimelineData.TimelineJsonPage
    =
    { filter = page.Filter
      page = page.Page
      pageSize = TimelineData.PageSize
      totalItems = page.TotalItems
      totalPages = page.TotalPages
      items =
          page.Items
          |> renderTimelineItems pinnedUrls (page.Filter <> TimelineData.AllFilter)
          |> List.toArray }

let private adjacentDateGroups (items: TimelineData.TimelineItem list) =
    items
    |> List.fold (fun groups item ->
        match groups with
        | (dateKey, displayDate, groupedItems) :: remaining when dateKey = item.dateKey ->
            (dateKey, displayDate, item :: groupedItems) :: remaining
        | _ ->
            (item.dateKey, item.displayDate, [ item ]) :: groups)
        []
    |> List.rev
    |> List.map (fun (dateKey, displayDate, groupedItems) ->
        dateKey, displayDate, List.rev groupedItems)

let private renderTimelineList
    (groupByDate: bool)
    (items: TimelineData.TimelineItem list)
    =
    div [ _class "timeline-items"; _id "timelineItems" ] [
        div [ _class "initial-content"; _id "initialContent" ] [
            if groupByDate then
                for dateKey, displayDate, dateItems in adjacentDateGroups items do
                    section [
                        _class "timeline-date-group"
                        attr "data-date-key" dateKey
                        attr "aria-labelledby" $"timeline-date-{dateKey}"
                    ] [
                        h2 [
                            _class "timeline-date-heading"
                            _id $"timeline-date-{dateKey}"
                        ] [
                            time [ attr "datetime" dateKey ] [ Text displayDate ]
                        ]
                        for item in dateItems do
                            renderTimelineCard false item
                    ]
            else
                for item in items do
                    renderTimelineCard true item
        ]
        div [ _class "progressive-content"; _id "progressiveContent" ] []
    ]

let private timelineHeader
    (filters: TimelineData.TimelineFilterDefinition list)
    (activeFilter: string)
    (tagline: string)
    =
    header [ _class "timeline-header profile-masthead text-center h-card" ] [
        figure [ _class "profile-masthead-banner" ] [
            tag "picture" [] [
                tag "source" [
                    _type "image/avif"
                    attr "media" "(min-width: 768px)"
                    attr "srcset" "/assets/images/redesign/monument-valley-desktop-480.avif 480w, /assets/images/redesign/monument-valley-desktop-960.avif 960w, /assets/images/redesign/monument-valley-desktop-1440.avif 1440w, /assets/images/redesign/monument-valley-desktop-1920.avif 1920w"
                    attr "sizes" "(min-width: 1200px) 800px, (min-width: 768px) 720px, 100vw"
                ] []
                tag "source" [
                    _type "image/webp"
                    attr "media" "(min-width: 768px)"
                    attr "srcset" "/assets/images/redesign/monument-valley-desktop-480.webp 480w, /assets/images/redesign/monument-valley-desktop-960.webp 960w, /assets/images/redesign/monument-valley-desktop-1440.webp 1440w, /assets/images/redesign/monument-valley-desktop-1920.webp 1920w"
                    attr "sizes" "(min-width: 1200px) 800px, (min-width: 768px) 720px, 100vw"
                ] []
                tag "source" [
                    _type "image/avif"
                    attr "srcset" "/assets/images/redesign/monument-valley-mobile-480.avif 480w, /assets/images/redesign/monument-valley-mobile-960.avif 960w, /assets/images/redesign/monument-valley-mobile-1440.avif 1440w"
                    attr "sizes" "100vw"
                ] []
                tag "source" [
                    _type "image/webp"
                    attr "srcset" "/assets/images/redesign/monument-valley-mobile-480.webp 480w, /assets/images/redesign/monument-valley-mobile-960.webp 960w, /assets/images/redesign/monument-valley-mobile-1440.webp 1440w"
                    attr "sizes" "100vw"
                ] []
                img [
                    _src "/assets/images/redesign/monument-valley-mobile-480.jpg"
                    attr "srcset" "/assets/images/redesign/monument-valley-mobile-480.jpg 480w, /assets/images/redesign/monument-valley-mobile-960.jpg 960w, /assets/images/redesign/monument-valley-mobile-1440.jpg 1440w"
                    attr "sizes" "100vw"
                    _alt "Starry night sky over the buttes in Monument Valley"
                    _class "profile-masthead-image"
                    _width "480"
                    _height "180"
                    attr "loading" "eager"
                ]
            ]
            figcaption [ _class "profile-masthead-caption" ] [
                a [
                    _class "profile-masthead-credit"
                    _href "https://unsplash.com/photos/milky-way-over-monument-valley-buttes-BMhglVdk3lA"
                ] [ Text "Photo by Joseph Corl on Unsplash" ]
            ]
        ]
        div [ _class "avatar-section profile-masthead-identity" ] [
            avatarFlipCard "Luis Quintanilla Avatar Image" "/" "Show QR code for homepage" "Luis Quintanilla's homepage"
            div [ _class "profile-masthead-copy" ] [
                h1 [] [
                    str "Hi, I'm "
                    a [ _href "/about"; _class "author-link" ] [ Text "Luis" ]
                    span [] [ Text " &#x1F44B;" ]
                ]
                span [ _class "p-name microformat-hidden" ] [ Text Constants.Author.name ]
                a [ _class "u-url u-uid microformat-hidden"; _href (Constants.Urls.canonical + "/") ] []
                a [ _class "u-email microformat-hidden"; _href Constants.Author.email ] []
                span [ _class "p-job-title microformat-hidden" ] [ Text Constants.Author.jobTitle ]
                p [ _class "tagline profile-location" ] [ Text "Creator based in Chicago." ]
                p [ _class "tagline profile-interests p-note" ] [
                    Text "Interested in AI, open source, the open web, nature and the relationship between humanity and technology."
                ]
                if not (String.IsNullOrWhiteSpace tagline) then
                    p [ _class "tagline timeline-page-tagline" ] [ Text tagline ]
            ]
        ]
        renderFilters filters activeFilter
    ]

let private staticPageHref (filter: string) (page: int) =
    if filter = TimelineData.AllFilter && page = 1 then
        "/"
    else
        $"/timeline/{Uri.EscapeDataString(filter)}/page/{page}/"

let timelinePageView
    (filters: TimelineData.TimelineFilterDefinition list)
    (activeFilter: string)
    (page: int)
    (totalPages: int)
    (totalItems: int)
    (items: TimelineData.TimelineItem list)
    =
    let isChronological = activeFilter = TimelineData.AllFilter

    div [
        _class "h-feed unified-timeline"
        attr "data-timeline-mode" "paged"
        attr "data-filter" activeFilter
        attr "data-page" (string page)
        attr "data-page-size" (string TimelineData.PageSize)
        attr "data-total-pages" (string totalPages)
        attr "data-total-items" (string totalItems)
    ] [
        timelineHeader filters activeFilter ""

        main [ _class "timeline-content" ] [
            renderTimelineList isChronological items

            p [
                _class "timeline-empty"
                _id "timelineEmpty"
                if not items.IsEmpty then attr "hidden" "hidden"
                attr "role" "status"
            ] [
                Text "No entries found."
            ]

            div [
                _class "load-more-section"
                _id "loadMoreSection"
                if page >= totalPages then attr "hidden" "hidden"
            ] [
                if page < totalPages then
                    a [
                        _class "load-more-btn"
                        _id "loadMoreBtn"
                        _href (staticPageHref activeFilter (page + 1))
                        attr "data-page" (string (page + 1))
                        attr "aria-controls" "timelineItems"
                    ] [
                        Text "Load older"
                    ]
                span [
                    _class "loading-indicator"
                    _id "loadingIndicator"
                    attr "hidden" "hidden"
                    attr "role" "status"
                ] [
                    Text "Loading older entries…"
                ]
                span [
                    _class "microformat-hidden"
                    _id "timelineLoadStatus"
                    attr "aria-live" "polite"
                ] []
            ]
        ]

        button [
            _class "back-to-top"
            _id "backToTopBtn"
            _type "button"
            _title "Back to top"
            attr "aria-label" "Scroll back to top of page"
        ] [
            span [ _class "icon"; attr "aria-hidden" "true" ] [ Text "↑" ]
        ]
    ]

let featuredTimelineView
    (filters: TimelineData.TimelineFilterDefinition list)
    (items: TimelineData.TimelineItem list)
    =
    div [
        _class "h-feed unified-timeline"
        attr "data-timeline-mode" "curated"
        attr "data-filter" TimelineData.FeaturedFilter
    ] [
        timelineHeader filters TimelineData.FeaturedFilter ""

        main [ _class "timeline-content" ] [
            h1 [ _class "timeline-page-title" ] [ Text "Featured" ]
            renderTimelineList false items
            p [
                _class "timeline-empty"
                if not items.IsEmpty then attr "hidden" "hidden"
                attr "role" "status"
            ] [
                Text "No entries found."
            ]
        ]

        button [
            _class "back-to-top"
            _id "backToTopBtn"
            _type "button"
            _title "Back to top"
            attr "aria-label" "Scroll back to top of page"
        ] [
            span [ _class "icon"; attr "aria-hidden" "true" ] [ Text "↑" ]
        ]
    ]
