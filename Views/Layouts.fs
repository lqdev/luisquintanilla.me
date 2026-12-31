module Layouts

    open Giraffe.ViewEngine

    type PageMetadata =
        { CanonicalPath: string
          Description: string
          OgType: string
          IncludeCanonicalLink: bool }

    let defaultPageMetadata (pageTitle: string) =
        { CanonicalPath = "/"
          Description = pageTitle + " - " + Constants.Author.name
          OgType = "website"
          IncludeCanonicalLink = false }

    let private absolutePageUrl (path: string) =
        if path.StartsWith("http", System.StringComparison.OrdinalIgnoreCase) then
            path
        elif path.StartsWith("/") then
            Constants.Urls.canonical + path
        else
            Constants.Urls.canonical + "/" + path

    let desertNavigation = Navigation.desertNavigation
    
    let styleSheets = [
        // Desert Theme CSS - Custom design system (Phase 1)
        link [_rel "stylesheet";_href "/assets/css/custom/main.css"]
        link [_rel "stylesheet";_href "/assets/css/custom/timeline.css"]  // Timeline styles for feed-as-homepage
        link [_rel "stylesheet";_href "/assets/css/custom/reactions.css"]
        link [_rel "stylesheet";_href "/assets/css/custom/resume.css"]    // Resume page styles
        
        // Keep essential external stylesheets
        link [_rel "stylesheet";_href "/assets/css/highlight.github-dark-dimmed.min.css"] //11.8.0
        
        // Preserve existing custom styles during transition
        link [_rel "stylesheet";_href "/assets/css/main.css"]
        
        // Web API enhancements
        link [_rel "stylesheet";_href "/assets/css/custom/permalink-buttons.css"]  // Permalink action buttons
        link [_rel "stylesheet";_href "/assets/css/custom/clipboard.css"]  // Code copy buttons
        link [_rel "stylesheet";_href "/assets/css/custom/share.css"]      // Content sharing
        link [_rel "stylesheet";_href "/assets/css/custom/link-preview.css"]
        link [_rel "stylesheet";_href "/assets/css/custom/qrcode.css"]     // QR code modal
        link [_rel "stylesheet";_href "/assets/css/pwa.css"]              // PWA notifications and install prompts
        
        // Note: Bootstrap removed in Phase 1 - replaced with desert theme CSS
        // Note: customthemes.css removed - functionality integrated into custom CSS
    ]

    let buildOpenGraphElements (pageTitle:string) (metadata: PageMetadata) =
        let pageUrl = absolutePageUrl metadata.CanonicalPath
        let imageAlt = Constants.Author.name + " avatar"
        let ogElements = [
                meta [_property "og:title"; _content pageTitle]
                meta [_property "og:type"; _content metadata.OgType]
                meta [_property "og:url"; _content pageUrl]
                meta [_property "og:description"; _content metadata.Description]
                meta [_property "og:image"; _content Constants.Avatar.displayUrl]
                meta [_property "og:image:secure_url"; _content Constants.Avatar.displayUrl]
                meta [_property "og:image:type"; _content "image/png"]
                meta [_property "og:image:width"; _content "200"]
                meta [_property "og:image:height"; _content "200"]
                meta [_property "og:image:alt"; _content imageAlt]
                meta [_property "og:site_name"; _content Constants.Site.title]
                meta [_property "og:locale"; _content "en_US"]
                meta [_name "twitter:card"; _content "summary"]
                meta [_name "twitter:title"; _content pageTitle]
                meta [_name "twitter:description"; _content metadata.Description]
                meta [_name "twitter:url"; _content pageUrl]
                meta [_property "twitter:image"; _content Constants.Avatar.displayUrl]
                meta [_name "twitter:image:alt"; _content imageAlt]
                meta [_property "fediverse:creator"; _content Constants.Author.fediverseHandle]
            
        ]

        ogElements

    let rssFeeds = [
        link [_rel "alternate"; _type "application/rss+xml" ; _title (sprintf "%s Everything RSS Feed" Constants.Author.name); _href "/feed/feed.xml"]
        link [_rel "alternate"; _type "application/rss+xml" ; _title (sprintf "%s Blog RSS Feed" Constants.Author.name); _href "/blog.rss"]
        link [_rel "alternate"; _type "application/rss+xml" ; _title (sprintf "%s Microblog RSS Feed" Constants.Author.name); _href "/microblog.rss"]
        link [_rel "alternate"; _type "application/rss+xml" ; _title (sprintf "%s Response RSS Feed" Constants.Author.name); _href "/responses.rss"]
    ]

    let webmentionLink = 
        link [_rel "webmention"; _title (sprintf "%s Webmention Endpoint" Constants.Author.name); _href Constants.Urls.webmentionInbox]


    let rollLinks = [
        link [_rel "feeds"; _type "text/xml" ; _title (sprintf "%s's Feeds" Constants.Author.name); _href "/feed/index.opml"]
        link [_rel "blogroll"; _type "text/xml" ; _title (sprintf "%s's Blogroll" Constants.Author.name); _href "/collections/blogroll/index.opml"]
        link [_rel "podroll"; _type "text/xml" ; _title (sprintf "%s's Podroll" Constants.Author.name); _href "/collections/podroll/index.opml"]
        link [_rel "youtuberoll"; _type "text/xml" ; _title (sprintf "%s's YouTube Roll" Constants.Author.name); _href "/collections/youtube/index.opml"]
    ]

    let scripts = [
        script [_src "/assets/lib/jquery/jquery.slim.min.js"] [] // 3.5.1
        script [_src "/assets/lib/highlight/highlight.min.js"] [] // 11.8.0
        script [_src "/assets/lib/highlight/highlight.fsharp.min.js"] [] // 11.8.0
        script [_src "/assets/lib/highlight/highlight.nix.min.js"] [] // 11.8.0

        // Main JavaScript functionality (theme management, copy-to-clipboard, etc.)
        script [_src "/assets/js/main.js"] []
        // Timeline functionality (filtering, progressive loading, etc.)
        script [_src "/assets/js/timeline.js"] []
        // UFO Cursor enhancement (dynamic direction-based tilting)
        script [_src "/assets/js/ufo-cursor.js"] []
        
        // Web API enhancements (progressive enhancement pattern)
        script [_src "/assets/js/clipboard.js"] []    // Code snippet copy buttons
        script [_src "/assets/js/share.js"] []        // Native content sharing
        script [_src "/assets/js/link-preview.js"; attr "defer" "defer"] []
        // QR codes are pre-rendered at build time into
        // `/assets/images/qr/<type>/<slug>.svg` by `Builder.buildPerPageQRs`
        // and revealed by a pure-CSS `<details>` disclosure
        // (see `Views/ComponentViews.qrCodeButton`). No runtime JS or CDN
        // library required — Phase 3.
        script [_src "/assets/js/lazy-images.js"] []  // Image lazy loading
        script [_src "/assets/js/page-visibility.js"] []  // Resource optimization when tab hidden

        
        // PWA Service Worker registration (offline support, caching)
        script [_src "/assets/js/sw-registration.js"] []

        script [_src "https://cdn.jsdelivr.net/npm/mermaid/dist/mermaid.min.js"] []

        script [_type "application/javascript"] [
            rawText "mermaid.initialize({startOnLoad:true});"
        ]

        script [_type "application/javascript"] [
            rawText "hljs.initHighlightingOnLoad();"
        ]
    ]

    let footerContent = 
        footer [] [
            a [_rel "me"; _href "https://toot.lqdev.tech/@lqdev"; attr "aria-label" "Mastodon"] []
            a [_rel "me"; _href "https://github.com/lqdev"; attr "aria-label" "GitHub"] []
            a [_rel "me"; _href "https://twitter.com/ljquintanilla"; attr "aria-label" "Twitter"] []
            a [_rel "me"; _href "https://www.linkedin.com/in/lquintanilla01/"; attr "aria-label" "LinkedIn"] []
            a [_rel "me"; _href "mailto:lqdev@outlook.com"; attr "aria-label" "Email"] []
        ]

    // Core site layout. `includeReveal` adds the Reveal.js presentation assets (CSS in head,
    // scripts + init in body); everything else is shared. Both variants emit the same
    // `<meta name="robots" content="nosnippet">` — nosnippet permits indexing but suppresses
    // search-result snippets. Keep Reveal.js asset scope site-wide to match the pinned B0 output;
    // narrowing it changes references and rel metadata across many non-presentation pages.
    let private layoutCore (includeReveal: bool) (extraHead: XmlNode list) (metadata: PageMetadata) (pageTitle:string) (content:string) =
        html [_lang "en"] [
            head [] [
                meta [_charset "UTF-8"]    
                meta [_name "viewport"; _content "width=device-width, initial-scale=1, shrink-to-fit=no"]

                // Stylesheets
                for sheet in styleSheets do
                    sheet

                // Reveal.js CSS for presentations
                if includeReveal then
                    link [_rel "stylesheet"; _href "/lib/revealjs/dist/reveal.css"]
                    link [_rel "stylesheet"; _href "/lib/revealjs/dist/theme/black.css"]
                    link [_rel "stylesheet"; _href "/lib/revealjs/plugin/highlight/monokai.css"]
                    link [_rel "stylesheet"; _href "/assets/css/presentation-layouts.css"]
                // Leaflet.js CSS loaded from CDN in travel-map.js

                // Opengraph
                let ogElements = buildOpenGraphElements pageTitle metadata

                for el in ogElements do
                    el

                if metadata.IncludeCanonicalLink then
                    link [_rel "canonical"; _href (absolutePageUrl metadata.CanonicalPath)]

                // RSS Feeds
                if metadata.CanonicalPath <> "/reactions/" then
                    for feed in rssFeeds do
                        feed

                // Webmentions
                webmentionLink

                // Rolls
                for roll in rollLinks do
                    roll
                
                // PWA Manifest
                link [_rel "manifest"; _href "/manifest.json"]
                meta [_name "theme-color"; _content Constants.Theme.color]
                meta [_name "apple-mobile-web-app-capable"; _content "yes"]
                meta [_name "apple-mobile-web-app-status-bar-style"; _content "black-translucent"]
                meta [_name "apple-mobile-web-app-title"; _content Constants.Author.name]

                // Per-page injected head nodes (e.g. the AT Protocol site.standard.document
                // verification <link>). Empty for virtually every page -> byte-identical output.
                for el in extraHead do
                    el

                // Robots
                meta [_name "robots"; _content "nosnippet"]
                title [] [Text pageTitle]

                // Site-wide schema.org identity graph (WebSite + Person).
                // Per-page nodes reference these via stable @id (#website / #person).
                script [ _type "application/ld+json" ] [ rawText (StructuredData.siteIdentityGraphJson ()) ]
            ]
            body [] [
                // Desert theme navigation
                for navElement in desertNavigation do
                    navElement

                main [attr "role" "main"; _class "main-content"; _id "main-content"] [
                    div [_class "content-wrapper"] [
                        rawText content
                    ]
                ]

                for scr in scripts do
                    scr

                // Conditionally load Reveal.js for presentations
                if includeReveal then
                    script [_src "/lib/revealjs/dist/reveal.js"] []
                    script [_src "/lib/revealjs/plugin/markdown/markdown.js"] []
                    script [_src "/lib/revealjs/plugin/highlight/highlight.js"] []
                    script [_src "/lib/revealjs/plugin/notes/notes.js"] []
                    script [_type "application/javascript"] [
                        rawText """
                    const isPresentationEmbed = window.self !== window.top;
                    const isPresentationPrint = new URLSearchParams(window.location.search).has('print-pdf');
                    if (isPresentationEmbed) {
                        document.documentElement.classList.add('presentation-embedded');
                    }
                    if (isPresentationPrint) document.documentElement.classList.add('presentation-printing');
                    // Initialize Reveal.js when a presentation container is found on the page
                    document.addEventListener('DOMContentLoaded', function() {
                        const presentationContainer = document.querySelector('.presentation-container');
                        if (presentationContainer && typeof Reveal !== 'undefined') {
                            let printRequested = false;
                            const printButton = document.querySelector('[data-print-now]');
                            const requestPrint = function() { window.print(); };
                            if (printButton) printButton.addEventListener('click', requestPrint);
                            if (isPresentationPrint) {
                                Reveal.on('pdf-ready', async function() {
                                    if (printRequested) return;
                                    printRequested = true;
                                    if (document.fonts && document.fonts.ready) await document.fonts.ready;
                                    const images = Array.from(presentationContainer.querySelectorAll('img'));
                                    await Promise.all(images.map(image => image.decode ? image.decode().catch(() => {}) : Promise.resolve()));
                                    window.requestAnimationFrame(() => window.requestAnimationFrame(requestPrint));
                                });
                            }
                            const frame = presentationContainer.querySelector('.presentation-player-frame');
                            const frameRect = frame ? frame.getBoundingClientRect() : presentationContainer.getBoundingClientRect();
                            const frameRatio = frameRect.height > 0 ? frameRect.width / frameRect.height : 16 / 9;
                            const slideSize = isPresentationPrint
                                ? { width: 960, height: 540 }
                                : frameRatio < 0.8
                                    ? { width: 360, height: 640 }
                                    : frameRatio < 1.2
                                        ? { width: 720, height: 540 }
                                        : { width: 960, height: 540 };
                            Reveal.initialize({
                                width: slideSize.width,
                                height: slideSize.height,
                                plugins: [RevealMarkdown, RevealHighlight, RevealNotes],
                                embedded: isPresentationEmbed || !isPresentationPrint,
                                hash: !isPresentationEmbed && !isPresentationPrint,
                                fragmentInURL: !isPresentationEmbed && !isPresentationPrint,
                                history: false,
                                keyboardCondition: 'focused',
                                autoAnimate: !isPresentationPrint,
                                controls: !isPresentationPrint,
                                progress: !isPresentationPrint,
                                autoSlide: 0,
                                pdfSeparateFragments: false
                            }).then(function() {
                                const presentation = document.querySelector('.presentation-detail');
                                if (presentation && !isPresentationPrint) {
                                    presentation.classList.add('presentation-player--ready');
                                    presentation.dispatchEvent(new CustomEvent('presentationplayerready', { detail: { reveal: Reveal } }));
                                }
                            });
                        }
                    });
                    """
                    ]

                // Travel map functionality (Leaflet.js loaded from CDN)
                script [_src "/assets/js/travel-map.js"] []

            ]
            footerContent
        ]

    let defaultLayout (pageTitle:string) (content:string) =
        layoutCore false [] (defaultPageMetadata pageTitle) pageTitle content

    /// defaultLayout with extra per-page <head> nodes injected.
    let defaultLayoutWithHead (extraHead: XmlNode list) (pageTitle:string) (content:string) =
        layoutCore false extraHead (defaultPageMetadata pageTitle) pageTitle content

    let defaultLayoutAt (metadata: PageMetadata) (pageTitle:string) (content:string) =
        layoutCore false [] metadata pageTitle content

    let defaultLayoutWithHeadAt (extraHead: XmlNode list) (metadata: PageMetadata) (pageTitle:string) (content:string) =
        layoutCore false extraHead metadata pageTitle content

    // Kept as the indexed-site layout for callers that share the historic key.
    // B0 includes the Reveal.js bundle on indexed pages too; preserve that scope.
    let defaultIndexedLayout (pageTitle:string) (content:string) =
        layoutCore true [] (defaultPageMetadata pageTitle) pageTitle content

    /// defaultIndexedLayout with extra per-page <head> nodes injected.
    let defaultIndexedLayoutWithHead (extraHead: XmlNode list) (pageTitle:string) (content:string) =
        layoutCore true extraHead (defaultPageMetadata pageTitle) pageTitle content

    let defaultIndexedLayoutAt (metadata: PageMetadata) (pageTitle:string) (content:string) =
        layoutCore true [] metadata pageTitle content

    let defaultIndexedLayoutWithHeadAt (extraHead: XmlNode list) (metadata: PageMetadata) (pageTitle:string) (content:string) =
        layoutCore true extraHead metadata pageTitle content




    // Text-Only Layout - Accessibility-First Universal Design
    let textOnlyLayout (pageTitle:string) (content:string) =
        html [_lang "en"] [
            head [] [
                meta [_charset "UTF-8"]
                meta [_name "viewport"; _content "width=device-width, initial-scale=1"]
                
                // Minimal CSS for text-only experience (<5KB target)
                link [_rel "stylesheet"; _href "/text/assets/text-only.css"]
                
                // Essential metadata
                meta [_name "description"; _content (sprintf "Text-only accessible version of %s's website" Constants.Author.name)]
                meta [_name "robots"; _content "noindex, nofollow"]
                
                title [] [Text $"{pageTitle} - Text-Only Site"]
            ]
            body [] [
                // Skip link for screen readers
                a [_href "#main-content"; _class "skip-link"] [Text "Skip to main content"]
                
                // Text-only navigation header
                header [attr "role" "banner"] [
                    h1 [] [
                        a [_href "/text/"] [Text Constants.Author.name]
                    ]
                    p [] [Text "Text-Only Accessible Website"]
                ]
                
                // Main navigation
                Navigation.renderTextOnlyNav
                
                // Main content
                main [attr "role" "main"; _id "main-content"] [
                    rawText content
                ]
                
                // Simple footer with essential links
                footer [attr "role" "contentinfo"] [
                    hr []
                    p [] [
                        a [_href "/"] [Text "Full Site"]
                        Text " | "
                        a [_href "/text/accessibility/"] [Text "Accessibility"]
                    ]
                ]
            ]
        ]

    let presentationLayoutAt
        (metadata: PageMetadata)
        (pageTitle:string)
        (content:string) =
        layoutCore true [ link [_rel "stylesheet"; _href "/assets/css/presentation-player.css"] ] metadata pageTitle content

    let presentationLayout (pageTitle:string) (content:string) =
        presentationLayoutAt (defaultPageMetadata pageTitle) pageTitle content
