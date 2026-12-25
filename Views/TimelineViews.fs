module TimelineViews

open Giraffe.ViewEngine
open System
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
//     estate and avoids clipping the corner finder patterns. The visible front
//     face uses the original /avatar.png image in a compact, fixed-size box.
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

// New stratified timeline homepage view - takes 5 items from each content type initially
// Progressive loading is content-type aware for better filtering experience
let timelineHomeViewStratified (initialItems: UnifiedFeeds.UnifiedFeedItem array) (remainingItemsByType: (string * UnifiedFeeds.UnifiedFeedItem list) list) (pinnedUrls: Set<string>) =
    
    div [ _class "h-feed unified-timeline" ] [
        // Header with personal intro and content filters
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
                        _type "image/jpeg"
                        attr "media" "(min-width: 768px)"
                        attr "srcset" "/assets/images/redesign/monument-valley-desktop-480.jpg 480w, /assets/images/redesign/monument-valley-desktop-960.jpg 960w, /assets/images/redesign/monument-valley-desktop-1440.jpg 1440w, /assets/images/redesign/monument-valley-desktop-1920.jpg 1920w"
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
                ]
            ]
            
            // Content type filters (will be styled as buttons in CSS)
            div [ _class "content-filters mt-3"; _id "contentFilters" ] [
                button [ _class "filter-btn active"; attr "data-filter" "all"; _type "button" ] [ Text "All" ]
                button [ _class "filter-btn"; attr "data-filter" "posts"; _type "button" ] [ Text "Blog Posts" ]
                button [ _class "filter-btn"; attr "data-filter" "notes"; _type "button" ] [ Text "Notes" ]
                button [ _class "filter-btn"; attr "data-filter" "responses"; _type "button" ] [ Text "Responses" ]
                button [ _class "filter-btn"; attr "data-filter" "reviews"; _type "button" ] [ Text "Reviews" ]
                button [ _class "filter-btn"; attr "data-filter" "bookmarks"; _type "button" ] [ Text "Bookmarks" ]
                button [ _class "filter-btn"; attr "data-filter" "media"; _type "button" ] [ Text "Media" ]
            ]
        ]
        
        // Timeline content area with stratified loading
        main [ _class "timeline-content" ] [
            // Initial stratified content (5 items from each content type)
            div [ _class "initial-content"; _id "initialContent" ] [
                for item in initialItems do
                    item
                    |> fun current -> BrowseProjection.project current (pinnedUrls.Contains(current.Url))
                    |> BrowseViews.renderCard
            ]
            
            // Progressive loading container for additional content chunks per type
            div [ 
                _class "progressive-content"
                _id "progressiveContent"
            ] []
            
            // Type-aware progressive loading data and controls
            if not remainingItemsByType.IsEmpty then
                // Generate JSON data for each content type separately
                for (contentType, items) in remainingItemsByType do
                    if not items.IsEmpty then
                        let contentTypeItemsJson =
                            items
                            |> List.map (fun item ->
                                { BrowseViews.ProgressiveBrowseItem.contentType = contentType
                                  BrowseViews.ProgressiveBrowseItem.html =
                                      item
                                      |> fun current -> BrowseProjection.project current false
                                      |> BrowseViews.renderCardHtml })
                            |> List.toArray
                            |> JsonSerializer.Serialize

                        script [ _type "application/json"; _id $"remainingContentData-{contentType}" ] [
                            rawText contentTypeItemsJson
                        ]
                
                // Progressive loading controls (JavaScript will handle type-specific loading)
                div [ _class "load-more-section"; _id "loadMoreSection" ] [
                    let totalRemaining = remainingItemsByType |> List.sumBy (fun (_, items) -> items.Length)
                    button [ 
                        _class "load-more-btn"
                        _id "loadMoreBtn"
                        _type "button"
                        attr "data-chunk-size" "10"
                    ] [
                        Text $"Load More ({totalRemaining} items remaining)"
                    ]
                    div [ _class "loading-indicator hidden"; _id "loadingIndicator" ] [
                        div [ _class "loading-spinner" ] []
                        Text "Loading more content..."
                    ]
                ]
        ]
        
        // Back to top button for long content scrolling (UX best practice)
        button [ 
            _class "back-to-top"
            _id "backToTopBtn"
            _type "button"
            _title "Back to top"
            attr "aria-label" "Scroll back to top of page"
        ] [
            // Using simple up arrow for universal recognition
            span [ _class "icon"; attr "aria-hidden" "true" ] [ Text "↑" ]
        ]
    ]
