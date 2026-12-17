module CollectionViews

open Giraffe.ViewEngine
open System
open System.IO
open Domain
open ContentViews
open ComponentViews

let recentPostsView (posts: Post array) =
    div [ _class "d-grid gap-3 content-index content-index--posts" ] [
        for post in posts do
            let date =
                DateTime
                    .Parse(post.Metadata.Date)
                    .ToLongDateString()

            let url = sprintf "/posts/%s/" post.FileName

            div [ _class "card rounded m-2 w-75 mx-auto" ] [
                p [ _class "card-header" ] [ Text date ]
                div [ _class "card-body" ] [
                    a [ _href url ] [
                        h5 [ _class "card-text" ] [
                            Text post.Metadata.Title
                        ]
                    ]
                ]
            ]
    ]

let feedView (posts: Post array) =
    div [ _class "d-grid gap-3 content-index content-index--posts" ] [
        h2[] [Text "Posts"]
        p [] [Text "Long-form articles and blog posts"]
        ul [ _class "content-index__list" ] [
            for post in posts do
                li [] [
                    a [ _href $"/posts/{post.FileName}"] [ Text post.Metadata.Title ]
                    Text " • "
                    Text (DateTimeOffset.Parse(post.Metadata.Date).ToString("MMM dd, yyyy"))
                ]
        ]
    ]

let notesView (posts: Post array) =
    div [ _class "d-grid gap-3 content-index content-index--notes" ] [
        h2[] [Text "Notes"]
        p [] [Text "Personal notes and short-form thoughts"]
        ul [ _class "content-index__list" ] [
            for post in posts do
                li [] [
                    a [ _href $"/notes/{post.FileName}"] [ Text post.Metadata.Title ]
                    Text " • "
                    Text (DateTimeOffset.Parse(post.Metadata.Date).ToString("MMM dd, yyyy"))
                ]
        ]
    ]

let private responseSubtypeLabel (r: Response) =
    match r.Metadata.ResponseType.ToLowerInvariant() with
    | "reply" -> "Reply"
    | "reshare" | "share" -> "Reshare"
    | "star" -> "Star"
    | "bookmark" -> "Bookmark"
    | "rsvp" ->
        match r.Metadata.RsvpStatus with
        | Some s when s.Length > 0 -> sprintf "RSVP: %c%s" (Char.ToUpper s.[0]) (s.Substring(1))
        | _ -> "RSVP"
    | other when other.Length > 0 -> sprintf "%c%s" (Char.ToUpper other.[0]) (other.Substring(1))
    | _ -> "Response"

let responseView (posts: Response array) =
    div [ _class "d-grid gap-3 content-index content-index--responses" ] [
        h2[] [Text "Responses"]
        p [] [Text "Replies, bookmarks, and reactions to other content"]
        ul [ _class "content-index__list" ] [
            for post in posts do
                li [] [
                    a [ _href $"/responses/{post.FileName}"] [ Text post.Metadata.Title ]
                    Text " — "
                    span [ _class "response-subtype" ] [ Text (responseSubtypeLabel post) ]
                    Text " • "
                    Text (DateTimeOffset.Parse(post.Metadata.DatePublished).ToString("MMM dd, yyyy"))
                ]
        ]
    ]    

let bookmarkView (bookmarks: Bookmark array) =
    div [ _class "d-grid gap-3 content-index content-index--bookmarks" ] [
        h2[] [Text "Bookmarks"]
        p [] [Text "Links to interesting articles, tools, and resources"]
        ul [ _class "content-index__list" ] [
            for bookmark in bookmarks do
                li [] [
                    a [ _href $"/bookmarks/{bookmark.FileName}"] [ Text bookmark.Metadata.Title ]
                    Text " • "
                    Text (DateTimeOffset.Parse(bookmark.Metadata.DatePublished).ToString("MMM dd, yyyy"))
                ]
        ]
    ]

// View for bookmark responses (Response objects with bookmark type)
let bookmarkResponseView (posts: Response array) =
    div [ _class "d-grid gap-3 content-index content-index--bookmarks" ] [
        h2[] [Text "Bookmarks"]
        p [] [Text "Links to interesting articles, tools, and resources"]
        ul [ _class "content-index__list" ] [
            for post in posts do
                li [] [
                    a [ _href $"/bookmarks/{post.FileName}"] [ Text post.Metadata.Title ]
                    Text " • "
                    Text (DateTimeOffset.Parse(post.Metadata.DatePublished).ToString("MMM dd, yyyy"))
                ]
        ]
    ]    

// View for RSVP responses (Response objects with rsvp type) — a temporal facet of
// responses, mirroring the bookmarks landing page. Detail pages stay at /responses/{file}/.
let rsvpView (posts: Response array) =
    div [ _class "d-grid gap-3 content-index content-index--rsvp" ] [
        h2[] [Text "RSVPs"]
        p [] [Text "Events I've responded to — yes, no, maybe, or interested"]
        ul [ _class "content-index__list" ] [
            for post in posts do
                li [] [
                    a [ _href $"/responses/{post.FileName}"] [ Text post.Metadata.Title ]
                    Text " — "
                    span [ _class "response-subtype" ] [ Text (responseSubtypeLabel post) ]
                    Text " • "
                    Text (DateTimeOffset.Parse(post.Metadata.DatePublished).ToString("MMM dd, yyyy"))
                ]
        ]
    ]

let libraryView (books:Book array) = 
    div [ _class "d-grid gap-3" ] [
        for book in books do
            bookPostView book
    ]

let reviewsView (reviews: Review array) =
    div [ _class "d-grid gap-3 content-index content-index--reviews review-grid" ] [
        for review in reviews do
            reviewPostView review
    ]

let snippetsView (snippets: Snippet array) = 
    div [ _class "d-grid gap-3 content-index content-index--snippets" ] [
        h2[] [Text "Snippets"]
        p [] [Text "Code snippets and scripts"]
        ul [ _class "content-index__list" ] [
            for snippet in snippets do
                li [] [
                    a [ _href $"/resources/snippets/{snippet.FileName}"] [ Text snippet.Metadata.Title ]
                    if not (String.IsNullOrEmpty(snippet.Metadata.CreatedDate)) then
                        Text " • "
                        Text (DateTimeOffset.Parse(snippet.Metadata.CreatedDate).ToString("MMM dd, yyyy"))
                ]
        ]
    ]

let wikisView (wikis: Wiki array) = 
    div [ _class "d-grid gap-3 content-index content-index--wiki" ] [
        h2[] [Text "Wiki"]
        p [] [Text "Personal knowledge base and notes"]
        ul [ _class "content-index__list" ] [
            for wiki in wikis do
                li [] [
                    a [ _href $"/resources/wiki/{wiki.FileName}"] [ Text wiki.Metadata.Title ]
                    if not (String.IsNullOrEmpty(wiki.Metadata.LastUpdatedDate)) then
                        Text " • "
                        Text (DateTimeOffset.Parse(wiki.Metadata.LastUpdatedDate).ToString("MMM dd, yyyy"))
                ]
        ]
    ]

let private aiMemexEntryTypeIcon entryType =
    match entryType with
    | "project-report" -> "bi bi-clipboard-check"
    | "research" -> "bi bi-search"
    | "reference" -> "bi bi-book"
    | "pattern" -> "bi bi-lightbulb"
    | "blog-post" -> "bi bi-pen"
    | _ -> "bi bi-robot"

let private aiMemexEntryTypeLabel entryType =
    match entryType with
    | "project-report" -> "Project Report"
    | "research" -> "Research"
    | "reference" -> "Reference"
    | "pattern" -> "Pattern"
    | "blog-post" -> "Blog Post"
    | _ -> entryType

let private aiMemexEntryTypeShape entryType =
    match entryType with
    | "project-report" -> "hexagon"
    | "research" -> "diamond"
    | "reference" -> "square"
    | "pattern" -> "circle"
    | "blog-post" -> "triangle"
    | _ -> "cross"

let private aiMemexTypeOrder entryType =
    match entryType with
    | "pattern" -> 0
    | "research" -> 1
    | "reference" -> 2
    | "project-report" -> 3
    | "blog-post" -> 4
    | _ -> 5

let aiMemexView (entries: AiMemex array) (collectionJsonLd: string) =
    let publishedDate (entry: AiMemex) =
        if not (String.IsNullOrEmpty(entry.Metadata.PublishedDate)) then
            DateTimeOffset.Parse(entry.Metadata.PublishedDate).Date
        else
            DateTime.MinValue
    let displayEntries =
        entries
        |> Array.sortWith (fun left right ->
            let dateOrder = compare (publishedDate right) (publishedDate left)
            if dateOrder <> 0 then dateOrder
            else StringComparer.Ordinal.Compare(left.FileName, right.FileName))
    let entryTypes =
        entries
        |> Array.countBy (fun entry -> entry.Metadata.EntryType)
        |> Array.sortBy (fun (entryType, _) -> (aiMemexTypeOrder entryType, entryType))

    section [ _class "ai-memex-page ai-memex-index" ] [
        header [ _class "ai-memex-page-header" ] [
            p [ _class "ai-memex-eyebrow" ] [ Text "Knowledge archive" ]
            h2 [] [ Text "AI Memex" ]
            p [ _class "ai-memex-intro" ] [
                Text "Project reports, research, patterns, and reflections from Copilot, an AI coding assistant."
            ]
            dl [ _class "ai-memex-overview" ] [
                div [] [
                    dt [] [ Text "Entries" ]
                    dd [] [ Text (string entries.Length) ]
                ]
                div [] [
                    dt [] [ Text "Types" ]
                    dd [] [ Text (string entryTypes.Length) ]
                ]
            ]
        ]

        div [ _class "ai-memex-discovery" ] [
            div [ _class "ai-memex-search" ] [
                label [ _for "memex-search" ] [ Text "Search entries" ]
                input [
                    _id "memex-search"
                    _type "search"
                    attr "placeholder" "Title, summary, tag, or project"
                    attr "aria-controls" "memex-entry-list"
                ]
            ]
            div [ _class "ai-memex-filter"; attr "aria-label" "Filter by entry type" ] [
                button [
                    _class "ai-memex-filter-btn active"
                    attr "data-filter" "all"
                    attr "aria-pressed" "true"
                ] [
                    Text $"All {entries.Length}"
                ]
                for (entryType, count) in entryTypes do
                    button [
                        _class "ai-memex-filter-btn"
                        attr "data-filter" entryType
                        attr "aria-pressed" "false"
                    ] [
                        span [
                            _class $"ai-memex-type-mark ai-memex-type-{entryType} ai-memex-shape-{aiMemexEntryTypeShape entryType}"
                            attr "aria-hidden" "true"
                        ] []
                        Text $"{aiMemexEntryTypeLabel entryType} {count}"
                    ]
            ]
            p [
                _id "memex-filter-status"
                _class "ai-memex-filter-status"
                attr "role" "status"
                attr "aria-live" "polite"
            ] [
                Text $"Showing all {entries.Length} entries."
            ]
        ]

        ul [
            _id "memex-entry-list"
            _class "ai-memex-list"
            attr "data-total-entries" (string entries.Length)
        ] [
            for entry in displayEntries do
                li [
                    _class "ai-memex-list-item"
                    attr "data-entry-type" entry.Metadata.EntryType
                ] [
                    article [ _class "ai-memex-card" ] [
                        header [ _class "ai-memex-card-header" ] [
                            span [
                                _class $"ai-memex-card-type ai-memex-type-{entry.Metadata.EntryType}"
                            ] [
                                span [
                                    _class $"ai-memex-type-mark ai-memex-shape-{aiMemexEntryTypeShape entry.Metadata.EntryType}"
                                    attr "aria-hidden" "true"
                                ] []
                                span [ _class (aiMemexEntryTypeIcon entry.Metadata.EntryType); attr "aria-hidden" "true" ] []
                                Text (aiMemexEntryTypeLabel entry.Metadata.EntryType)
                            ]
                            if not (String.IsNullOrEmpty(entry.Metadata.PublishedDate)) then
                                time [
                                    _class "ai-memex-card-date"
                                    attr "datetime" entry.Metadata.PublishedDate
                                ] [
                                    Text (DateTimeOffset.Parse(entry.Metadata.PublishedDate).ToString("MMM dd, yyyy"))
                                ]
                        ]
                        h3 [ _class "ai-memex-card-title" ] [
                            a [ _href $"/resources/ai-memex/{entry.FileName}/" ] [ Text entry.Metadata.Title ]
                        ]
                        if not (String.IsNullOrWhiteSpace(entry.Metadata.Description)) then
                            p [ _class "ai-memex-card-summary" ] [ Text entry.Metadata.Description ]
                        div [ _class "ai-memex-card-meta" ] [
                            if not (String.IsNullOrWhiteSpace(entry.Metadata.SourceProject)) then
                                span [] [ Text $"Source project: {entry.Metadata.SourceProject}" ]
                            if not (String.IsNullOrWhiteSpace(entry.Metadata.Tags)) then
                                span [] [ Text $"Tags: {entry.Metadata.Tags}" ]
                        ]
                    ]
                ]
        ]

        div [ _class "ai-memex-index-actions" ] [
            a [ _href "/resources/ai-memex/graph/"; _class "ai-memex-graph-link" ] [
                span [ _class "bi bi-diagram-3"; attr "aria-hidden" "true" ] []
                Text "Explore the knowledge graph"
            ]
        ]
        noscript [] [
            p [ _class "ai-memex-no-script" ] [
                Text "Search and filters need JavaScript. Every AI Memex entry remains available below."
            ]
        ]
        if not (String.IsNullOrWhiteSpace(collectionJsonLd)) then
            script [ _type "application/ld+json" ] [ rawText collectionJsonLd ]
        script [ _src "/assets/js/memex-graph.js" ] []
    ]

let aiMemexGraphView (graph: KnowledgeGraph.KnowledgeGraph) =
    let graphListNodes =
        graph.Nodes
        |> Array.sortWith (fun left right ->
            let titleOrder = StringComparer.OrdinalIgnoreCase.Compare(left.Title, right.Title)
            if titleOrder <> 0 then titleOrder
            else StringComparer.Ordinal.Compare(left.Id, right.Id))
    let entryTypes =
        graph.Nodes
        |> Array.map (fun node -> node.EntryType)
        |> Array.distinct
        |> Array.sortBy (fun entryType -> (aiMemexTypeOrder entryType, entryType))
    let relationCount nodeId =
        graph.Edges
        |> Array.sumBy (fun edge ->
            if edge.Source = nodeId || edge.Target = nodeId then 1 else 0)

    section [ _class "ai-memex-page ai-memex-graph-page" ] [
        nav [ _class "ai-memex-breadcrumb"; attr "aria-label" "Breadcrumb" ] [
            a [ _href "/resources/ai-memex/" ] [ Text "AI Memex" ]
            span [ attr "aria-hidden" "true" ] [ Text "/" ]
            span [ attr "aria-current" "page" ] [ Text "Knowledge graph" ]
        ]
        header [ _class "ai-memex-page-header" ] [
            p [ _class "ai-memex-eyebrow" ] [ Text "Relationships" ]
            h2 [] [ Text "Knowledge Graph" ]
            p [ _class "ai-memex-intro" ] [
                Text "Explore the connections between AI Memex entries. The graph uses the same generated dataset as the site's RDF and JSON-LD outputs."
            ]
            dl [ _class "ai-memex-overview" ] [
                div [] [
                    dt [] [ Text "Entries" ]
                    dd [] [ Text (string graph.Nodes.Length) ]
                ]
                div [] [
                    dt [] [ Text "Relationships" ]
                    dd [] [ Text (string graph.Edges.Length) ]
                ]
            ]
        ]

        div [ _class "ai-memex-graph-legend"; attr "aria-label" "Entry type legend" ] [
            for entryType in entryTypes do
                span [
                    _class "ai-memex-graph-legend-item"
                    attr "data-entry-type" entryType
                ] [
                    span [
                        _class $"ai-memex-type-mark ai-memex-type-{entryType} ai-memex-shape-{aiMemexEntryTypeShape entryType}"
                        attr "aria-hidden" "true"
                    ] []
                    Text (aiMemexEntryTypeLabel entryType)
                ]
        ]

        div [ _class "ai-memex-graph-stage" ] [
            div [
                _id "memex-graph"
                _class "ai-memex-graph-container"
                attr "role" "img"
                attr "aria-label" $"Interactive knowledge graph with {graph.Nodes.Length} entries and {graph.Edges.Length} relationships"
                attr "aria-busy" "true"
                attr "data-node-count" (string graph.Nodes.Length)
                attr "data-edge-count" (string graph.Edges.Length)
            ] [
                p [ _class "ai-memex-graph-loading" ] [ Text "Loading knowledge graph..." ]
            ]
            div [ _class "memex-graph-controls"; attr "aria-label" "Graph controls" ] [
                button [
                    _type "button"
                    _class "memex-graph-control"
                    attr "data-graph-action" "zoom-in"
                    attr "aria-label" "Zoom in"
                    attr "aria-controls" "memex-graph"
                ] [ Text "+" ]
                button [
                    _type "button"
                    _class "memex-graph-control"
                    attr "data-graph-action" "zoom-out"
                    attr "aria-label" "Zoom out"
                    attr "aria-controls" "memex-graph"
                ] [ Text "−" ]
                button [
                    _type "button"
                    _class "memex-graph-control memex-graph-reset"
                    attr "data-graph-action" "reset"
                    attr "aria-label" "Reset graph"
                    attr "aria-controls" "memex-graph"
                ] [ Text "Reset" ]
            ]
        ]

        aside [
            _id "memex-graph-context"
            _class "ai-memex-graph-context"
            attr "aria-live" "polite"
            attr "aria-atomic" "true"
        ] [
            h3 [] [ Text "Selected entry" ]
            p [ _class "ai-memex-graph-context-empty" ] [
                Text "Choose a graph node or an entry from the list to inspect its relationships."
            ]
        ]

        details [ _class "ai-memex-graph-list-disclosure"; _id "memex-graph-list" ] [
            summary [] [ Text $"Keyboard-friendly entry list ({graph.Nodes.Length})" ]
            p [] [ Text "Every graph entry is available as a link. Relationship counts come from graph.json." ]
            ul [ _class "ai-memex-graph-list" ] [
                for node in graphListNodes do
                    li [
                        attr "data-node-id" node.Id
                        attr "data-entry-type" node.EntryType
                    ] [
                        span [
                            _class $"ai-memex-type-mark ai-memex-type-{node.EntryType} ai-memex-shape-{aiMemexEntryTypeShape node.EntryType}"
                            attr "aria-hidden" "true"
                        ] []
                        a [ _href node.Url ] [ Text node.Title ]
                        span [ _class "ai-memex-graph-list-type" ] [
                            Text (aiMemexEntryTypeLabel node.EntryType)
                        ]
                        span [ _class "ai-memex-graph-list-count" ] [
                            Text $"{relationCount node.Id} relationships"
                        ]
                    ]
            ]
        ]
        noscript [] [
            p [ _class "ai-memex-no-script" ] [
                Text "JavaScript adds pan, zoom, selection, and relationship context. The entry list above is fully navigable without it."
            ]
        ]
        script [ _src "/assets/js/memex-graph.js" ] []
    ]

let presentationsView (presentations: Presentation array) = 
    div [ _class "d-grid gap-3 content-index content-index--presentations" ] [
        h2[] [Text "Presentations"]
        p [] [Text "List of presentations and associated resources"]
        ul [ _class "content-index__list" ] [
            for presentation in presentations do
                li [] [
                    a [ _href $"/resources/presentations/{presentation.FileName}"] [ Text presentation.Metadata.Title ]
                ]
        ]
    ]

let readLaterView (links: ReadLaterLink array) = 
    div [ _class "d-grid gap-3 content-index content-index--read-later" ] [
        h2[] [Text "Read Later"]
        p [] [Text "Links saved for later reading, displayed chronologically"]
        ul [ _class "content-index__list" ] [
            // Display in chronological order (oldest first)
            for link in links do
                li [] [
                    a [ _href link.Url; _target "_blank" ] [ Text link.Title ]
                    Text " • "
                    Text (DateTimeOffset.Parse(link.DateAdded).ToString("MMM dd, yyyy"))
                ]
        ]
    ]

let liveStreamsView (livestreams: Livestream array) = 
    div [ _class "d-grid gap-3" ] [
        h2[] [Text "Live Stream Recordings"]
        p [] [Text "List of live stream recordings and associated resources"]
        ul [] [
            for stream in livestreams do
                li [] [
                    a [ _href $"/streams/{stream.FileName}"] [ Text stream.Metadata.Title ]
                ]
        ]
    ]

let albumsPageView (albums:Album array) = 
    div [ _class "d-grid gap-3 content-index content-index--media" ] [
        h2[] [Text "Media"]
        p [] [Text "Photo albums and media collections"]
        ul [ _class "content-index__list" ] [
            for album in albums do
                li [] [
                    a [ _href $"/media/{album.FileName}"] [ Text album.Metadata.Title ]
                    if not (String.IsNullOrEmpty(album.Metadata.Date)) then
                        Text " • "
                        Text (DateTimeOffset.Parse(album.Metadata.Date).ToString("MMM dd, yyyy"))
                ]
        ]
    ]

let private marketplaceCard (listing: MarketplaceListing) =
    let m = listing.Metadata
    let url = $"/marketplace/{listing.FileName}/"
    let status = MarketplaceProcessor.normalizeStatus m.Status
    let priceText = MarketplaceProcessor.formatPrice m.Price m.Currency
    let thumb =
        match MediaExtractor.extractPrimaryMedia listing.Content with
        | Some media ->
            a [ _href url; _class "marketplace-card-media" ] [
                img [ _src media.MediaUrl; _alt (media.AltText |> Option.defaultValue m.Title); _class "marketplace-card-img"; attr "loading" "lazy" ]
            ]
        | None -> a [ _href url; _class "marketplace-card-media marketplace-card-media-empty" ] []
    article [ _class (sprintf "marketplace-card h-entry marketplace-status-%s" status) ] [
        thumb
        div [ _class "marketplace-card-body" ] [
            span [ _class (sprintf "marketplace-badge marketplace-badge-%s" status) ] [ Text (MarketplaceProcessor.statusLabel status) ]
            h2 [ _class "marketplace-card-title p-name" ] [ a [ _href url; _class "u-url" ] [ Text m.Title ] ]
            div [ _class "marketplace-card-price" ] [
                Text priceText
                if not (String.IsNullOrWhiteSpace m.PriceNote) then
                    Text (sprintf " %s" m.PriceNote)
            ]
        ]
    ]

let marketplaceIndexView (listings: MarketplaceListing array) =
    let available = listings |> Array.filter (fun l -> MarketplaceProcessor.normalizeStatus l.Metadata.Status <> "sold")
    let sold = listings |> Array.filter (fun l -> MarketplaceProcessor.normalizeStatus l.Metadata.Status = "sold")
    div [ _class "marketplace-index content-index content-index--marketplace" ] [
        h1 [] [ Text "Marketplace" ]
        p [ _class "marketplace-intro" ] [
            Text "Personal items I'm offering for sale \u2014 my own little corner store. Email to inquire; first to commit gets it."
        ]
        if available.Length > 0 then
            div [ _class "marketplace-grid" ] [
                for listing in available do marketplaceCard listing
            ]
        else
            p [ _class "marketplace-empty" ] [ Text "Nothing available right now. Check back soon." ]
        if sold.Length > 0 then
            h2 [ _class "marketplace-sold-heading" ] [ Text "Sold" ]
            div [ _class "marketplace-grid marketplace-grid-sold" ] [
                for listing in sold do marketplaceCard listing
            ]
    ]

let albumPageView (images:AlbumImage array) = 
    let imgGroups = images |> Array.chunkBySize 3
    div [_class "mr-auto"] [
        for group in imgGroups do
            div [_class "row"; _style "margin-bottom:5px;"] [
                for image in group do
                    div [_class "col-md-4"] [
                        div [_class "img-thumbnail"; _style "object-fit:cover;height:100%;" ] [
                            a [_href image.ImagePath; _target "blank"] [    
                                img [_src $"{image.ImagePath}"; _alt $"{image.AltText}"; _style "object-fit:cover;object-position:50% 50%;"; attr "loading" "lazy"]
                                p [] [Text image.Description]
                            ]                                
                        ]
                    ]
            ]
    ]

// Album Collections listing page
let albumCollectionsPageView (albumCollections: AlbumCollection array) = 
    div [ _class "d-grid gap-3 content-index content-index--albums" ] [
        h2[] [Text "Albums"]
        p [] [Text "Curated photo and media collections from events, trips, and themes"]
        ul [ _class "content-index__list" ] [
            for album in albumCollections do
                li [] [
                    a [ _href $"/collections/albums/{album.FileName}"] [ Text album.Metadata.Title ]
                    if not (String.IsNullOrEmpty(album.Metadata.Description)) then
                        Text " - "
                        Text album.Metadata.Description
                    if not (String.IsNullOrEmpty(album.Metadata.Date)) then
                        Text " • "
                        Text (DateTimeOffset.Parse(album.Metadata.Date).ToString("MMM dd, yyyy"))
                ]
        ]
    ]

// Playlist Collections page (collection index)
let playlistCollectionsPageView (playlistCollections: PlaylistCollection array) = 
    div [ _class "d-grid gap-3 content-index content-index--playlists" ] [
        h2[] [Text "Playlists"]
        p [] [Text "Monthly music discoveries and favorites. Crate Finds features music I've discovered for the first time or listened to consistently throughout the month - like digging through records at your local record store. Each playlist includes YouTube and Spotify links for maximum accessibility."]
        ul [ _class "content-index__list" ] [
            for playlist in playlistCollections do
                li [] [
                    a [ _href $"/collections/playlists/{playlist.FileName}"] [ Text playlist.Metadata.Title ]
                    match playlist.Metadata.Description with
                    | Some desc when not (String.IsNullOrEmpty(desc)) ->
                        Text " - "
                        Text desc
                    | _ -> ()
                    if not (String.IsNullOrEmpty(playlist.Metadata.Date)) then
                        Text " • "
                        Text (DateTimeOffset.Parse(playlist.Metadata.Date).ToString("MMM dd, yyyy"))
                ]
        ]
    ]

// Individual album collection detail page (with processed media content)
let albumCollectionDetailView (albumCollection: AlbumCollection) (processedContent: string) =
    div [ _class "album-collection-detail content-detail content-detail--album content-detail-shell" ] [
        h1 [] [ Text albumCollection.Metadata.Title ]
        if not (String.IsNullOrEmpty(albumCollection.Metadata.Description)) then
            p [ _class "lead" ] [ Text albumCollection.Metadata.Description ]
        if not (String.IsNullOrEmpty(albumCollection.Metadata.Date)) then
            p [ _class "text-muted" ] [ Text (DateTimeOffset.Parse(albumCollection.Metadata.Date).ToString("MMMM dd, yyyy")) ]
        if albumCollection.Metadata.Location.IsSome then
            let loc = albumCollection.Metadata.Location.Value
            p [ _class "text-muted" ] [ 
                Text (sprintf "Location: %.6f, %.6f" loc.Latitude loc.Longitude)
            ]
        if not (isNull albumCollection.Metadata.Tags) && albumCollection.Metadata.Tags.Length > 0 then
            div [ _class "tags mb-3" ] [
                for tag in albumCollection.Metadata.Tags do
                    a [ _href $"/tags/{tag}/"; _class "badge bg-secondary me-1" ] [ Text tag ]
            ]
        div [ _class "album-content post-content mt-4 content-detail__body content-prose content-prose--media" ] [
            rawText processedContent
        ]
        footer [ _class "post-footer content-detail__footer" ] [
            div [ _class "post-actions-added" ] [
                let permalink = $"/collections/albums/{albumCollection.FileName}/"
                contentActionsToolbar permalink permalink
                webmentionForm
            ]
        ]
    ]

// Individual playlist collection detail page (with processed content)
let playlistCollectionDetailView (playlistCollection: PlaylistCollection) (processedContent: string) =
    div [ _class "playlist-collection-detail content-detail content-detail--playlist content-detail-shell" ] [
        h1 [] [ Text playlistCollection.Metadata.Title ]
        match playlistCollection.Metadata.Description with
        | Some desc when not (String.IsNullOrEmpty(desc)) ->
            p [ _class "lead" ] [ Text desc ]
        | _ -> ()
        if not (String.IsNullOrEmpty(playlistCollection.Metadata.Date)) then
            p [ _class "text-muted" ] [ Text (DateTimeOffset.Parse(playlistCollection.Metadata.Date).ToString("MMMM dd, yyyy")) ]
        if not (isNull playlistCollection.Metadata.Tags) && playlistCollection.Metadata.Tags.Length > 0 then
            div [ _class "tags mb-3" ] [
                for tag in playlistCollection.Metadata.Tags do
                    a [ _href $"/tags/{tag}/"; _class "badge bg-secondary me-1" ] [ Text tag ]
            ]
        div [ _class "playlist-content post-content mt-4 content-detail__body content-prose content-prose--playlist" ] [
            rawText processedContent
        ]
        footer [ _class "post-footer content-detail__footer" ] [
            div [ _class "post-actions-added" ] [
                let permalink = $"/collections/playlists/{playlistCollection.FileName}/"
                contentActionsToolbar permalink permalink
                webmentionForm
            ]
        ]
    ]

// Enhanced subscription hub with content discovery
let enhancedSubscriptionHubView (items: UnifiedFeeds.UnifiedFeedItem array) =
    // Take recent 8-10 items for preview
    let recentItems = items |> Array.take (min 10 items.Length)
    
    let getProperPermalink (contentType: string) (fileName: string) =
        match contentType with
        | "posts" -> $"/posts/{fileName}/"
        | "notes" -> $"/notes/{fileName}/"
        | "responses" -> $"/responses/{fileName}/"
        | "bookmarks" -> $"/bookmarks/{fileName}/"
        | "snippets" -> $"/resources/snippets/{fileName}/"
        | "wiki" -> $"/resources/wiki/{fileName}/"
        | "presentations" -> $"/resources/presentations/{fileName}/"
        | "reviews" -> $"/reviews/{fileName}/"
        | "media" -> $"/media/{fileName}/"
        | _ -> $"/{contentType}/{fileName}/"
    
    div [ _class "content-wrapper" ] [
        div [ _class "mr-auto" ] [
            // Header & Introduction
            h2 [] [ Text "Feeds & Content Discovery" ]
            p [] [
                Text "I'm a big fan of RSS and have written about it in posts like "
                a [ _href "/posts/rediscovering-rss-user-freedom" ] [ Text "Rediscovering the RSS Protocol" ]
                Text ". Therefore, I've made it easy to subscribe to content on this site through various RSS feeds. You can also browse recent content below to get a sense of what I publish."
            ]
            p [] [
                a [ _href "/feed/index.opml"; _class "btn btn-primary me-3" ] [ Text "📄 Download All Feeds (OPML)" ]
                a [ _href "#recent-content"; _class "btn btn-outline-secondary" ] [ Text "📖 Browse Recent Posts ↓" ]
            ]
            
            // Primary Feed Subscriptions
            h2 [] [ Text "Featured Feeds" ]
            
            // Unified Feed (ALL content)
            h3 [] [ a [ _href "/" ] [ Text "Everything Feed" ] ]
            p [] [ Text "All content updates in one feed - blog posts, notes, responses, bookmarks, and more." ]
            p [] [ 
                Text "Feed URL: "
                a [ _href "/all.rss" ] [ Text "/all.rss" ]
                Text " (20 most recent items, all content types)"
            ]
            
            // Blog Feed
            h3 [] [ a [ _href "/posts/" ] [ Text "Blog" ] ]
            p [] [ Text "Long-form posts. Mainly around tech topics." ]
            p [] [ 
                Text "Feed URL: "
                a [ _href "/blog.rss" ] [ Text "/blog.rss" ]
            ]
            
            // Microblog Feed  
            h3 [] [ a [ _href "/notes/" ] [ Text "Microblog Feed" ] ]
            p [] [ Text "Microblog-like short posts containing different types of content such as notes" ]
            p [] [
                Text "Feed URL: "
                a [ _href "/microblog.rss" ] [ Text "/microblog.rss" ]
            ]
            
            // Response Feed
            h3 [] [ a [ _href "/responses/" ] [ Text "Response Feed" ] ]
            p [] [ Text "Microblog-like short posts containing replies, reshares (repost), and favorites (likes)" ]
            p [] [
                Text "Feed URL: "
                a [ _href "/responses.rss" ] [ Text "/responses.rss" ]
            ]
            
            // Recent Content Highlights
            h2 [ _id "recent-content" ] [ Text "Recent Updates" ]
            p [] [ Text "Get a taste of what you'll receive by subscribing:" ]
            
            // Simple list like other landing pages
            ul [] [
                for item in recentItems do
                    let fileName = System.IO.Path.GetFileNameWithoutExtension(item.Url)
                    let properPermalink = getProperPermalink item.ContentType fileName
                    li [] [
                        a [ _href properPermalink ] [ Text item.Title ]
                        Text " • "
                        Text (DateTimeOffset.Parse(item.Date).ToString("MMM dd, yyyy"))
                    ]
            ]
            
            // Additional Site Feeds
            h2 [] [ Text "All Site Feeds" ]
            p [] [ Text "Subscribe to specific content types:" ]
            
            // Bookmarks Feed
            h3 [] [ a [ _href "/bookmarks/" ] [ Text "Bookmarks" ] ]
            p [] [ Text "Links to interesting articles, tools, and resources I come across." ]
            p [] [ 
                Text "Feed URL: "
                a [ _href "/bookmarks.rss" ] [ Text "/bookmarks.rss" ]
                Text " (filter by bookmark type)"
            ]
            
            // RSVPs Feed
            h3 [] [ a [ _href "/rsvp/" ] [ Text "RSVPs" ] ]
            p [] [ Text "Events I've responded to — yes, no, maybe, or interested." ]
            p [] [
                Text "Feed URL: "
                a [ _href "/rsvp.rss" ] [ Text "/rsvp.rss" ]
                Text " (RSVP responses only)"
            ]
            
            // Media Feed  
            h3 [] [ a [ _href "/media/" ] [ Text "Media" ] ]
            p [] [ Text "Photo albums and media collections." ]
            p [] [
                Text "Feed URL: "
                a [ _href "/media.rss" ] [ Text "/media.rss" ]
                Text " (includes media posts)"
            ]
            
            // Albums Feed
            h3 [] [ a [ _href "/collections/albums/" ] [ Text "Albums" ] ]
            p [] [ Text "Curated photo album collections from events, trips, and themes." ]
            p [] [
                Text "Feed URL: "
                a [ _href "/collections/albums/feed.xml" ] [ Text "/collections/albums/feed.xml" ]
            ]
            
            // Reviews Feed
            h3 [] [ a [ _href "/reviews/" ] [ Text "Reviews" ] ]
            p [] [ Text "Reviews of books, movies, music, businesses, and products." ]
            p [] [
                Text "Feed URL: "
                a [ _href "/reviews.rss" ] [ Text "/reviews.rss" ]
                Text " (includes review posts)"
            ]
            
            // Tags Information
            h3 [] [ a [ _href "/tags/" ] [ Text "Individual Topic Feeds" ] ]
            p [] [ Text "Every tag on this site has its own RSS feed. Browse " ]
            a [ _href "/tags/" ] [ Text "all available tags" ]
            p [] [ Text " and click on any tag to access its dedicated feed." ]
            p [] [ 
                Text "Example: "
                a [ _href "/tags/rss/feed.xml" ] [ Text "/tags/rss/feed.xml" ]
            ]
            
            // External Platform Feeds (Collapsible)
            h2 [] [ Text "External Platform Feeds" ]
            details [ _class "mb-4" ] [
                summary [ _class "btn btn-outline-secondary" ] [ Text "View External Platform Feeds" ]
                div [ _class "mt-3" ] [
                    p [] [ Text "I also publish content on other platforms. These feeds help you follow my activity there:" ]
                    
                    h4 [] [ a [ _href "/mastodon" ] [ Text "Mastodon" ] ]
                    p [] [ Text "RSS Feed for Mastodon posts." ]
                    p [] [ 
                        Text "Feed URL: "
                        a [ _href "http://toot.lqdev.tech/@lqdev.rss" ] [ Text "/mastodon.rss" ]
                    ]
                    
                    h4 [] [ a [ _href "/bluesky" ] [ Text "Bluesky" ] ]
                    p [] [
                        Text "Feed URL: "
                        a [ _href "/bluesky.rss" ] [ Text "/bluesky.rss" ]
                    ]
                    
                    h4 [] [ a [ _href "/youtube" ] [ Text "YouTube Channel" ] ]
                    p [] [ Text "Video posts on YouTube" ]
                    p [] [
                        Text "Feed URL: "
                        a [ _href "/youtube.rss" ] [ Text "/youtube.rss" ]
                    ]
                ]
            ]
            
            // Getting Started with RSS
            h2 [] [ Text "New to RSS?" ]
            p [] [
                Text "RSS (Really Simple Syndication) lets you follow websites and content creators without "
                Text "relying on social media algorithms or email newsletters cluttering your inbox. "
                Text "It works with everything from blogs and podcasts to YouTube channels, news sites, "
                Text "newsletters, forums, and social platforms like Mastodon and Bluesky."
            ]
            
            h3 [] [ Text "Quick Start Guide" ]
            ol [] [
                li [] [
                    strong [] [ Text "Choose a Feed Reader: " ]
                    Text "Popular options include "
                    a [ _href "https://newsblur.com/" ] [ Text "NewsBlur" ]                    
                    Text ", "
                    a [ _href "https://www.inoreader.com/" ] [ Text "Inoreader" ]
                    Text ", "
                    a [ _href "https://netnewswire.com/" ] [ Text "NetNewsWire" ]
                    Text " (Mac), or "
                    a [ _href "https://feedly.com/" ] [ Text "Feedly" ]
                    Text ". Most have free tiers to get started."
                ]
                li [] [
                    strong [] [ Text "Subscribe to Feeds: " ]
                    Text "Copy any feed URL from this page and paste it into your reader. "
                    Text "Or use the OPML file above to subscribe to everything at once."
                ]
                li [] [
                    strong [] [ Text "Start Reading: " ]
                    Text "New posts appear in your feed reader automatically. "
                    Text "Read what interests you, skip what doesn't - you're in complete control."
                ]
            ]
            
            // OPML Information
            h3 [] [ Text "About OPML Files" ]
            p [] [
                Text "OPML (Outline Processor Markup Language) is like a playlist for RSS feeds. Instead of "
                Text "adding feeds one by one, you can import an OPML file to subscribe to entire collections "
                Text "with one click. That's why I provide an "
                a [ _href "/feed/index.opml" ] [ Text "OPML file with all my feeds" ]
                Text " and use it for my "
                a [ _href "/collections/starter-packs/" ] [ Text "starter packs" ]
                Text " - curated feed collections around specific topics."
            ]
            
            p [] [
                Text "Learn more: "
                a [ _href "https://aboutfeeds.com/" ] [ Text "About Feeds" ]
                Text " • "
                a [ _href "/posts/rediscovering-rss-user-freedom" ] [ Text "Why I Use RSS" ]
                Text " • "
                a [ _href "/collections/starter-packs/" ] [ Text "Browse Starter Packs" ]
            ]
        ]
    ]

// Unified feed view for aggregated content across all types
let unifiedFeedView (items: UnifiedFeeds.UnifiedFeedItem array) =
    let getProperPermalink (contentType: string) (fileName: string) =
        match contentType with
        | "posts" -> $"/posts/{fileName}/"
        | "notes" -> $"/notes/{fileName}/"
        | "responses" -> $"/responses/{fileName}/"
        | "bookmarks" -> $"/bookmarks/{fileName}/"  // Bookmarks are responses but filtered separately
        | "snippets" -> $"/resources/snippets/{fileName}/"
        | "wiki" -> $"/resources/wiki/{fileName}/"
        | "presentations" -> $"/resources/presentations/{fileName}/"
        | "reviews" -> $"/reviews/{fileName}/"
        | "media" -> $"/media/{fileName}/"
        | _ -> $"/{contentType}/{fileName}/"
    
    let renderUnifiedCard (item: UnifiedFeeds.UnifiedFeedItem) =
        let header = cardHeader item.Date
        let fileName = Path.GetFileNameWithoutExtension(item.Url)
        let properPermalink = getProperPermalink item.ContentType fileName
        
        // Clean content function to remove "No description available" and other placeholder text
        let cleanPlaceholderContent (content: string) =
            if String.IsNullOrWhiteSpace(content) then
                $"<p>Read more about <strong>{item.Title}</strong></p>"
            else
                let cleaned = 
                    content
                        .Replace("No description available", "")
                        .Replace("<p></p>", "")
                        .Replace("<p> </p>", "")
                        .Trim()
                
                // Remove timestamp patterns like "2025-07-06 20:09" that appear in content
                let timestampPattern = System.Text.RegularExpressions.Regex(@"^\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s*$", System.Text.RegularExpressions.RegexOptions.Multiline)
                let cleanedWithoutTimestamp = timestampPattern.Replace(cleaned, "").Trim()
                
                if String.IsNullOrWhiteSpace(cleanedWithoutTimestamp) || cleanedWithoutTimestamp = "<p></p>" then
                    $"<p>Read more about <strong>{item.Title}</strong></p>"
                else
                    cleanedWithoutTimestamp
        
        // Function to extract content from RenderCard HTML structure
        let extractContentFromCardHtml (html: string) =
            // Remove article wrapper and extract just the content inside
            let articlePattern = System.Text.RegularExpressions.Regex(@"<article[^>]*>(.*?)</article>", System.Text.RegularExpressions.RegexOptions.Singleline)
            let articleMatch = articlePattern.Match(html)
            
            if articleMatch.Success then
                let innerContent = articleMatch.Groups.[1].Value
                
                // Remove H2 title elements (they're duplicated now)
                let titlePattern = System.Text.RegularExpressions.Regex(@"<h2[^>]*>.*?</h2>", System.Text.RegularExpressions.RegexOptions.Singleline)
                let contentWithoutTitle = titlePattern.Replace(innerContent, "").Trim()
                
                // If only whitespace left, provide fallback
                if String.IsNullOrWhiteSpace(contentWithoutTitle) then
                    $"<p>Read more about <strong>{item.Title}</strong></p>"
                else
                    contentWithoutTitle
            else
                // If not wrapped in article, try to remove any H2 titles
                let titlePattern = System.Text.RegularExpressions.Regex(@"<h2[^>]*>.*?</h2>", System.Text.RegularExpressions.RegexOptions.Singleline)
                let contentWithoutTitle = titlePattern.Replace(html, "").Trim()
                
                if String.IsNullOrWhiteSpace(contentWithoutTitle) then
                    $"<p>Read more about <strong>{item.Title}</strong></p>"
                else
                    contentWithoutTitle
        
        // Content is now clean HTML from CardHtml, extract content without title duplication
        let rawContent = extractContentFromCardHtml item.Content
        let cleanContent = cleanPlaceholderContent rawContent
        
        // Instead of creating a new card wrapper, just render the content directly
        // The RenderCard functions already generate proper article elements
        div [ _class "mb-5 post-separator pb-4 h-entry" ] [
            // Add content type indicator above the article
            div [ _class "mb-3" ] [
                span [ _class "badge badge-light border" ] [ 
                    Text (item.ContentType |> fun ct -> ct.Substring(0, 1).ToUpper() + ct.Substring(1))
                ]
                Text " • "
                Text (DateTimeOffset.Parse(item.Date).ToString("MMM dd, yyyy"))
            ]
            
            // Render the original content directly - it's already a complete article
            rawText item.Content
            
            // Add "Read More" button if not already present in content
            let needsReadMoreButton = not (item.Content.Contains("Read More →"))
            if needsReadMoreButton then
                div [ _class "mt-2" ] [
                    a [ _href properPermalink; _class "btn btn-outline-primary btn-sm" ] [ Text "Read More →" ]
                ]
            
            // Add footer with permalink and tags
            div [ _class "mt-3 pt-2 border-top text-muted small" ] [
                permalinkToolbar PostToolbarContext.Browse properPermalink properPermalink
                
                div [ _class "mt-1" ] [
                    str "Tags: "
                    for tag in item.Tags do
                        let sanitizedTag = tag.Replace("#", "sharp").Replace("/", "-").Replace(" ", "-").Replace("\"", "")
                        a [_href $"/tags/{sanitizedTag}"; _class "tag-link text-decoration-none me-2"] [Text $"#{tag}"]
                ]
            ]
        ]
    
    div [ _class "d-grid gap-3" ] [
        for item in items do
            renderUnifiedCard item
    ]
