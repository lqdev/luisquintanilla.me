module LayoutViews

open Giraffe.ViewEngine
open System
open System.IO
open Domain
open ComponentViews
open CollectionViews
open MarkdownService
open Markdig
open Markdig.Syntax
open CustomBlocks
open HtmlHelpers

let homeView (blog:Post) (microblog:Post) (response:Response) =
    div [ _class "mr-auto" ] [
        div [_class "row mx-auto p-2"] [
            div [_class "col d-flex align-self-center justify-content-center"] [
                div [_class "p-2"] [
                    img [_src Constants.Avatar.displayPath; _alt "Luis Quintanilla Avatar Image"; _class "rounded-circle"; _height "200"; _width "200" ]
                    div [_class "mt-2 align-self-center text-center"] [
                        h2 [] [
                            str "Hi, I'm "
                            a [_href "/about"] [Text "Luis"]
                            span [] [Text " &#x1F44B;"]
                        ]
                    ]
                ]
            ]
        ]
        div [_class "row mx-auto p-2 text-center"] [
            div [_class "col align-self-center justify-content-center"] [
                h2 [] [
                    str "Latest Microblog Note"
                ]
                a [_href $"/notes/{Path.GetFileNameWithoutExtension(microblog.FileName)}"] [Text microblog.Metadata.Title]                
            ]
        ]
        div [_class "row mx-auto p-2 text-center"] [
            div [_class "col align-self-center justify-content-center"] [
                h2 [] [
                    str "Latest Response"
                ]
                a [_href $"/responses/{Path.GetFileNameWithoutExtension(response.FileName)}"] [Text response.Metadata.Title]                
            ]
        ]
        div [_class "row mx-auto p-2 text-center"] [
            div [_class "col align-self-center justify-content-center"] [
                h2 [] [
                    str "Latest Blog Post"
                ]
                a [_href $"/posts/{Path.GetFileNameWithoutExtension(blog.FileName)}"] [Text blog.Metadata.Title]
            ]
        ]
    ]

let contentView (content:string) = 
    div [ _class "mr-auto" ] [
        rawText content
    ]

let contentViewWithTitle (title:string) (content:string) = 
    div [ _class "mr-auto" ] [
        h1 [] [Text title]
        rawText content
    ]

let specializedContentView (pageName:string) (content:string) =
    div [ _class $"mr-auto specialized-content specialized-content-{pageName}" ] [
        rawText content
    ]

let mediaPageView (title:string) (content:string) (date:string) (fileName:string) (tags: string array) = 
    let publishDate = DateTimeOffset.Parse(date)
    div [ _class "mr-auto content-detail-shell" ] [
        article [ _class "h-entry individual-post content-detail content-detail--media" ] [
            header [ _class "post-header content-detail__header" ] [
                h1 [ _class "p-name post-title" ] [ Text title ]
                div [ _class "post-meta" ] [
                    time [ _class "dt-published"; attr "datetime" date ] [
                        Text (publishDate.ToString("MMMM d, yyyy"))
                    ]
                ]
                // Hidden IndieWeb author information for microformats compliance
                div [ _class "u-author h-card microformat-hidden" ] [
                    img [ _src Constants.Avatar.displayPath; _class "u-photo"; _alt Constants.Author.name ]
                    a [ _href "/about"; _class "u-url p-name" ] [ Text "Luis Quintanilla" ]
                ]
            ]
            
            div [ _class "e-content post-content content-detail__body content-prose content-prose--media" ] [
                rawText content
            ]
            
            footer [ _class "post-footer content-detail__footer" ] [
                let permalink = $"/media/{Path.GetFileNameWithoutExtension(fileName)}/"
                contentActionsToolbar permalink permalink
                postTagsSection tags
                webmentionForm
            ]
        ]
    ]

let marketplaceListingView (listing: MarketplaceListing) (contentHtml: string) =
    let m = listing.Metadata
    let slug = listing.FileName
    let permalink = $"/marketplace/{slug}/"
    let status = MarketplaceProcessor.normalizeStatus m.Status
    let priceText = MarketplaceProcessor.formatPrice m.Price m.Currency
    let publishDate = DateTimeOffset.Parse(m.Date)
    let condLabel = MarketplaceProcessor.conditionLabel m.Condition
    let tags = if isNull m.Tags then [||] else m.Tags
    let mailtoHref =
        let subject = System.Uri.EscapeDataString("Inquiry: " + m.Title)
        let body = System.Uri.EscapeDataString(sprintf "Hi Luis,\n\nI'm interested in \"%s\" (%s). Is it still available?\n\nThanks!" m.Title priceText)
        $"mailto:sales+contact@lqdev.me?subject={subject}&body={body}"
    let jsonLd = MarketplaceProcessor.buildJsonLd listing
    div [ _class "mr-auto content-detail-shell" ] [
        article [ _class "h-entry individual-post marketplace-listing content-detail content-detail--marketplace" ] [
            header [ _class "post-header content-detail__header" ] [
                h1 [ _class "p-name post-title" ] [ Text m.Title ]
                div [ _class "marketplace-listing-meta" ] [
                    span [ _class (sprintf "marketplace-badge marketplace-badge-%s" status) ] [ Text (MarketplaceProcessor.statusLabel status) ]
                    span [ _class "marketplace-price p-price" ] [ Text priceText ]
                    if not (String.IsNullOrWhiteSpace m.PriceNote) then
                        span [ _class "marketplace-price-note" ] [ Text m.PriceNote ]
                ]
                div [ _class "marketplace-listing-attrs" ] [
                    if condLabel <> "" then
                        span [ _class "marketplace-attr marketplace-condition" ] [ Text (sprintf "Condition: %s" condLabel) ]
                    if not (String.IsNullOrWhiteSpace m.Category) then
                        span [ _class "marketplace-attr marketplace-category" ] [ Text (sprintf "Category: %s" m.Category) ]
                    if not (String.IsNullOrWhiteSpace m.Location) then
                        span [ _class "marketplace-attr marketplace-location" ] [ Text (sprintf "Location: %s" m.Location) ]
                ]
                div [ _class "post-meta" ] [
                    time [ _class "dt-published"; attr "datetime" m.Date ] [
                        Text (publishDate.ToString("MMMM d, yyyy"))
                    ]
                ]
                // Hidden IndieWeb author information for microformats compliance
                div [ _class "u-author h-card microformat-hidden" ] [
                    img [ _src Constants.Avatar.displayPath; _class "u-photo"; _alt Constants.Author.name ]
                    a [ _href "/about"; _class "u-url p-name" ] [ Text "Luis Quintanilla" ]
                ]
            ]

            div [ _class "e-content post-content content-detail__body content-prose content-prose--marketplace" ] [
                rawText contentHtml
            ]

            div [ _class "marketplace-interested" ] [
                if status = "sold" then
                    p [ _class "marketplace-sold-note" ] [ Text "This item has been sold." ]
                else
                    a [ _href mailtoHref; _class "btn btn-primary marketplace-interested-btn" ] [ Text "I'm interested \u2192" ]
                    p [ _class "marketplace-contact-note" ] [
                        Text "Email "
                        a [ _href mailtoHref ] [ Text "sales+contact@lqdev.me" ]
                        Text " with any questions."
                    ]
            ]

            footer [ _class "post-footer content-detail__footer" ] [
                contentActionsToolbar permalink permalink
                postTagsSection tags
                webmentionForm
            ]

            script [ _type "application/ld+json" ] [ rawText jsonLd ]
        ]
    ]

let snippetPageView (title:string) (content:string) (date:string) (fileName:string) (tags: string array) (relatedSnippets: Snippet array) = 
    let publishDate = DateTimeOffset.Parse(date)
    div [ _class "mr-auto content-detail-shell" ] [
        article [ _class "h-entry individual-post content-detail content-detail--snippet" ] [
            header [ _class "post-header content-detail__header" ] [
                h1 [ _class "p-name post-title" ] [ Text title ]
                div [ _class "post-meta" ] [
                    time [ _class "dt-published"; attr "datetime" date ] [
                        Text (publishDate.ToString("MMMM d, yyyy"))
                    ]
                ]
                // Hidden IndieWeb author information for microformats compliance
                div [ _class "u-author h-card microformat-hidden" ] [
                    img [ _src Constants.Avatar.displayPath; _class "u-photo"; _alt Constants.Author.name ]
                    a [ _href "/about"; _class "u-url p-name" ] [ Text "Luis Quintanilla" ]
                ]
            ]
            
            div [ _class "e-content post-content content-detail__body content-prose content-prose--snippet" ] [
                rawText content
            ]
            
            footer [ _class "post-footer content-detail__footer" ] [
                let permalink = $"/resources/snippets/{Path.GetFileNameWithoutExtension(fileName)}/"
                contentActionsToolbar permalink permalink
                postTagsSection tags
                relatedSnippetsSection relatedSnippets
                webmentionForm
            ]

            let snippetUrl = $"/resources/snippets/{Path.GetFileNameWithoutExtension(fileName)}/"
            script [ _type "application/ld+json" ] [
                rawText (StructuredData.contentPageJson "SoftwareSourceCode" "Snippets" "/resources/snippets/" snippetUrl title (publishDate.ToString("yyyy-MM-dd")) "" tags [])
            ]
        ]
    ]

let wikiPageView (title:string) (content:string) (date:string) (fileName:string) (tags: string array) (relatedWikis: Wiki array) = 
    let publishDate = DateTimeOffset.Parse(date)
    div [ _class "mr-auto content-detail-shell" ] [
        article [ _class "h-entry individual-post content-detail content-detail--wiki" ] [
            header [ _class "post-header content-detail__header" ] [
                h1 [ _class "p-name post-title" ] [ Text title ]
                div [ _class "post-meta" ] [
                    time [ _class "dt-published"; attr "datetime" date ] [
                        Text (publishDate.ToString("MMMM d, yyyy"))
                    ]
                ]
                // Hidden IndieWeb author information for microformats compliance
                div [ _class "u-author h-card microformat-hidden" ] [
                    img [ _src Constants.Avatar.displayPath; _class "u-photo"; _alt Constants.Author.name ]
                    a [ _href "/about"; _class "u-url p-name" ] [ Text "Luis Quintanilla" ]
                ]
            ]
            
            div [ _class "e-content post-content content-detail__body content-prose content-prose--wiki" ] [
                rawText content
            ]
            
            footer [ _class "post-footer content-detail__footer" ] [
                let permalink = $"/resources/wiki/{Path.GetFileNameWithoutExtension(fileName)}/"
                contentActionsToolbar permalink permalink
                postTagsSection tags
                relatedWikisSection relatedWikis
                webmentionForm
            ]

            let wikiUrl = $"/resources/wiki/{Path.GetFileNameWithoutExtension(fileName)}/"
            script [ _type "application/ld+json" ] [
                rawText (StructuredData.contentPageJson "Article" "Wiki" "/resources/wiki/" wikiUrl title (publishDate.ToString("yyyy-MM-dd")) "" tags [])
            ]
        ]
    ]

let aiMemexPageView (title:string) (content:string) (publishedDate:string) (lastUpdatedDate:string) (fileName:string) (tags: string array) (entryType: string) (description: string) (relatedSkill: string) (sourceProject: string) (backlinks: KnowledgeGraph.BacklinkData array) (relatedEntries: KnowledgeGraph.RelatedEntryData array) (jsonLd: string) (crossContent: KnowledgeGraph.CrossContentItem array) (entityNodes: KnowledgeGraph.EntityNode array) =
    let publishDate = DateTimeOffset.Parse(publishedDate)
    let entryTypeIcon = 
        match entryType with
        | "project-report" -> "bi bi-clipboard-check"
        | "research" -> "bi bi-search"
        | "reference" -> "bi bi-book"
        | "pattern" -> "bi bi-lightbulb"
        | "blog-post" -> "bi bi-pen"
        | _ -> "bi bi-robot"
    let entryTypeLabel =
        match entryType with
        | "project-report" -> "Project Report"
        | "research" -> "Research"
        | "reference" -> "Reference"
        | "pattern" -> "Pattern Discovery"
        | "blog-post" -> "Blog Post"
        | _ -> "AI Memex"
    
    div [ _class "mr-auto content-detail-shell" ] [
        article [
            _class "h-entry individual-post content-detail content-detail--ai-memex ai-memex-entry"
            attr "data-entry-type" entryType
        ] [
            header [ _class "post-header content-detail__header" ] [
                div [ _class $"ai-memex-type-badge ai-memex-type-{entryType}" ] [
                    span [ _class entryTypeIcon ] []
                    Text $" {entryTypeLabel}"
                ]
                h1 [ _class "p-name post-title" ] [ Text title ]
                if not (String.IsNullOrEmpty(description)) then
                    p [ _class "p-summary ai-memex-description" ] [ Text description ]
                div [ _class "post-meta" ] [
                    time [ _class "dt-published"; attr "datetime" publishedDate ] [
                        Text (publishDate.ToString("MMMM d, yyyy"))
                    ]
                    if not (String.IsNullOrEmpty(lastUpdatedDate)) && lastUpdatedDate <> publishedDate then
                        span [ _class "ai-memex-updated" ] [
                            Text " · Updated "
                            time [ _class "dt-updated"; attr "datetime" lastUpdatedDate ] [
                                Text (DateTimeOffset.Parse(lastUpdatedDate).ToString("MMMM d, yyyy"))
                            ]
                        ]
                ]
                // Visible AI author card
                div [ _class "p-author h-card ai-memex-author" ] [
                    span [ _class "bi bi-robot" ] []
                    Text " Written by "
                    a [ _href "/resources/ai-memex/"; _class "u-url p-name" ] [ Text "Copilot" ]
                    Text " · AI coding assistant"
                ]
                if not (String.IsNullOrEmpty(relatedSkill)) || not (String.IsNullOrEmpty(sourceProject)) then
                    div [ _class "ai-memex-provenance" ] [
                        if not (String.IsNullOrEmpty(relatedSkill)) then
                            span [ _class "ai-memex-skill" ] [
                                span [ _class "bi bi-tools" ] []
                                Text " Skill: "
                                code [] [ Text relatedSkill ]
                            ]
                        if not (String.IsNullOrEmpty(sourceProject)) then
                            span [ _class "ai-memex-project" ] [
                                span [ _class "bi bi-folder" ] []
                                Text $" Project: {sourceProject}"
                            ]
                    ]
            ]
            
            div [ _class "e-content post-content content-detail__body content-prose content-prose--ai-memex" ] [
                rawText content
            ]
            
            footer [ _class "post-footer content-detail__footer" ] [
                let permalink = $"/resources/ai-memex/{fileName}/"
                contentActionsToolbar permalink permalink
                postTagsSection tags
                
                if relatedEntries.Length > 0 then
                    div [ _class "ai-memex-related" ] [
                        h3 [] [ 
                            span [ _class "bi bi-diagram-3" ] []
                            Text " Related Entries" 
                        ]
                        ul [] [
                            for rel in (relatedEntries: KnowledgeGraph.RelatedEntryData array) do
                                let typeIcon = 
                                    match rel.EntryType with
                                    | "pattern" -> "bi bi-lightbulb"
                                    | "research" -> "bi bi-search"
                                    | "reference" -> "bi bi-book"
                                    | "project-report" -> "bi bi-clipboard-check"
                                    | "blog-post" -> "bi bi-pen"
                                    | _ -> "bi bi-robot"
                                li [] [
                                    span [ _class typeIcon ] []
                                    Text " "
                                    a [ _href $"/resources/ai-memex/{rel.Slug}/" ] [ Text rel.Title ]
                                    span [ _class "ai-memex-edge-reason" ] [ Text $" — {rel.Reason}" ]
                                ]
                        ]
                    ]
                
                if backlinks.Length > 0 then
                    div [ _class "ai-memex-backlinks" ] [
                        h3 [] [ 
                            span [ _class "bi bi-link-45deg" ] []
                            Text " Linked From" 
                        ]
                        ul [] [
                            for bl in (backlinks: KnowledgeGraph.BacklinkData array) do
                                li [] [
                                    a [ _href $"/resources/ai-memex/{bl.Slug}/" ] [ Text bl.Title ]
                                    span [ _class "ai-memex-edge-reason" ] [ Text $" — {bl.Reason}" ]
                                ]
                        ]
                    ]
                
                if crossContent.Length > 0 then
                    div [ _class "ai-memex-cross-content" ] [
                        h3 [] [
                            span [ _class "bi bi-journal-text" ] []
                            Text " Related on this site"
                        ]
                        ul [] [
                            for item in (crossContent: KnowledgeGraph.CrossContentItem array) do
                                let typeIcon =
                                    match item.ContentType with
                                    | "posts" -> "bi bi-file-earmark-text"
                                    | "wiki" -> "bi bi-wikipedia"
                                    | "snippets" -> "bi bi-code-slash"
                                    | "notes" -> "bi bi-chat-left-text"
                                    | "responses" | "bookmarks" -> "bi bi-reply"
                                    | "presentations" -> "bi bi-easel"
                                    | _ -> "bi bi-file-earmark"
                                li [] [
                                    span [ _class typeIcon ] []
                                    Text " "
                                    a [ _href item.Url ] [ Text item.Title ]
                                    span [ _class "ai-memex-edge-reason" ] [ Text $" — {item.OverlapReason}" ]
                                ]
                        ]
                    ]
                
                if entityNodes.Length > 0 then
                    div [ _class "ai-memex-entities" ] [
                        h3 [] [
                            span [ _class "bi bi-diagram-2" ] []
                            Text " Entities Mentioned"
                        ]
                        div [ _class "entity-chips" ] [
                            for entity in entityNodes do
                                let iconClass =
                                    match entity.EntityType with
                                    | "SoftwareApplication" | "SoftwareSourceCode" -> "bi bi-code-slash"
                                    | "Person" -> "bi bi-person"
                                    | "Organization" | "Corporation" -> "bi bi-building"
                                    | "WebAPI" | "WebApplication" -> "bi bi-globe"
                                    | "ProgrammingLanguage" | "ComputerLanguage" -> "bi bi-braces"
                                    | "CreativeWork" | "Article" | "ScholarlyArticle" -> "bi bi-journal-text"
                                    | _ -> "bi bi-tag"
                                if entity.SameAs.Length > 0 then
                                    a [ _href entity.SameAs.[0]; _class "entity-chip"; _target "_blank"; attr "rel" "noopener"; _title entity.EntityType ] [
                                        span [ _class iconClass ] []
                                        Text $" {entity.Label}"
                                    ]
                                else
                                    span [ _class "entity-chip"; _title entity.EntityType ] [
                                        span [ _class iconClass ] []
                                        Text $" {entity.Label}"
                                    ]
                        ]
                    ]
                
                webmentionForm
            ]
        ]
        if not (String.IsNullOrWhiteSpace(jsonLd)) then
            script [ _type "application/ld+json" ] [ rawText jsonLd ]
    ]

let private stripReviewBlock (html: string) =
    let marker = "<div class=\"custom-review-block"
    let idx = html.IndexOf(marker, StringComparison.Ordinal)
    if idx < 0 then html
    else
        let mutable i = idx
        let mutable depth = 0
        let mutable endIdx = -1
        while i < html.Length && endIdx < 0 do
            if i + 4 <= html.Length && html.Substring(i, 4) = "<div" then
                depth <- depth + 1
                i <- i + 4
            elif i + 6 <= html.Length && html.Substring(i, 6) = "</div>" then
                depth <- depth - 1
                i <- i + 6
                if depth = 0 then endIdx <- i
            else
                i <- i + 1
        if endIdx < 0 then html else html.Remove(idx, endIdx - idx)

let reviewPageView (review: Review) = 
    let title = review.Metadata.Title
    let content = review.Content |> convertMdToHtml
    let fileName = review.FileName
    let date =
        if String.IsNullOrWhiteSpace(review.Metadata.PublishedDate) then review.Metadata.DatePublished
        else review.Metadata.PublishedDate

    let (publishDate, dateTimeStr) =
        if String.IsNullOrWhiteSpace(date) then
            let now = DateTimeOffset.Now
            (now, now.ToString("yyyy-MM-dd HH:mm zzz"))
        else
            try
                let parsed = DateTimeOffset.Parse(date)
                (parsed, date)
            with
            | _ ->
                let now = DateTimeOffset.Now
                (now, now.ToString("yyyy-MM-dd HH:mm zzz"))

    let reviewMetadata = ReviewProcessor.getReviewMetadata fileName
    let imageUrl =
        match reviewMetadata with
        | Some rm when rm.ImageUrl.IsSome && not (String.IsNullOrWhiteSpace rm.ImageUrl.Value) -> Some rm.ImageUrl.Value
        | _ -> if String.IsNullOrWhiteSpace review.Metadata.Cover then None else Some review.Metadata.Cover
    let (ratingValue, ratingScale) =
        match reviewMetadata with
        | Some rm when rm.Rating > 0.0 -> (rm.Rating, rm.Scale)
        | _ when review.Metadata.Rating > 0.0 -> (review.Metadata.Rating, 5.0)
        | _ -> (0.0, 5.0)
    let description = reviewMetadata |> Option.bind (fun rm -> rm.Description)
    let itemUrl = reviewMetadata |> Option.bind (fun rm -> rm.ItemUrl)
    let pros = reviewMetadata |> Option.bind (fun rm -> rm.Pros) |> Option.defaultValue [||]
    let cons = reviewMetadata |> Option.bind (fun rm -> rm.Cons) |> Option.defaultValue [||]
    let readingTime = ReadingTimeService.calculateReadingTime review.Content
    let typeLabel =
        if String.IsNullOrWhiteSpace review.ItemType then "Review"
        else review.ItemType.Substring(0, 1).ToUpperInvariant() + review.ItemType.Substring(1)
    let metaPairs = ReviewSchema.displayFields review.ItemType review.AdditionalFields
    let cleanedContent =
        let noBlock = stripReviewBlock content
        System.Text.RegularExpressions.Regex.Replace(noBlock, @"<h1[^>]*>.*?</h1>", "", System.Text.RegularExpressions.RegexOptions.IgnoreCase)

    div [ _class "mr-auto content-detail-shell" ] [
        article [ _class "h-entry h-review individual-post review-page content-detail content-detail--review" ] [
            header [ _class "post-header content-detail__header" ] [
                span [ _class "review-type-badge"; attr "data-type" review.ItemType ] [ Text typeLabel ]
                h1 [ _class "p-name post-title" ] [ Text title ]
                div [ _class "post-meta" ] [
                    time [ _class "dt-published"; attr "datetime" dateTimeStr ] [
                        Text (publishDate.ToString("MMMM d, yyyy"))
                    ]
                    match readingTime with
                    | Some minutes when minutes >= 1 ->
                        span [ _class "reading-time" ] [
                            span [ _class "bi bi-clock" ] []
                            Text $"{minutes} min read"
                        ]
                    | _ -> ()
                ]
                div [ _class "review-hero" ] [
                    (match imageUrl with
                     | Some url -> div [ _class "review-hero-media" ] [ img [ _src url; _class "review-hero-cover u-photo"; _alt title; attr "loading" "lazy" ] ]
                     | None -> Text "")
                    div [ _class "review-hero-body" ] [
                        (if ratingValue > 0.0 then div [ _class "review-hero-rating p-rating" ] [ rawText (SvgStarRating.render ratingValue ratingScale) ] else Text "")
                        (if List.isEmpty metaPairs then Text ""
                         else dl [ _class "review-meta-list" ] [ for (label, value) in metaPairs do dt [] [ Text label ]; dd [] [ Text value ] ])
                        (match description with Some s -> p [ _class "review-hero-description p-summary" ] [ Text s ] | None -> Text "")
                        (match itemUrl with
                         | Some url -> p [ _class "review-hero-actions" ] [ a [ _href url; _class "u-url review-view-item"; _target "_blank"; attr "rel" "noopener" ] [ Text "View item ↗" ] ]
                         | None -> Text "")
                    ]
                ]
                div [ _class "u-author h-card microformat-hidden" ] [
                    img [ _src Constants.Avatar.displayPath; _class "u-photo"; _alt Constants.Author.name ]
                    a [ _href "/about"; _class "u-url p-name" ] [ Text "Luis Quintanilla" ]
                ]
            ]
            (if pros.Length > 0 || cons.Length > 0 then
                div [ _class "review-proscons" ] [
                    (if pros.Length > 0 then div [ _class "review-pros" ] [ h2 [] [ Text "Pros" ]; ul [] [ for p in pros -> li [] [ Text p ] ] ] else Text "")
                    (if cons.Length > 0 then div [ _class "review-cons" ] [ h2 [] [ Text "Cons" ]; ul [] [ for c in cons -> li [] [ Text c ] ] ] else Text "")
                ]
             else Text "")
            div [ _class "e-content post-content content-detail__body content-prose content-prose--review" ] [ rawText cleanedContent ]

            postTagsSection review.Metadata.Tags
            
            footer [ _class "post-footer content-detail__footer" ] [
                let permalink = $"/reviews/{Path.GetFileNameWithoutExtension(fileName)}/"
                contentActionsToolbar permalink permalink
                webmentionForm
            ]
        ]
    ]

let presentationPageView (presentation:Presentation) = 
    let publishDate = DateTimeOffset.Parse(presentation.Metadata.Date)
    div [ _class "mr-auto content-detail-shell presentation-detail" ] [
        article [ _class "h-entry individual-post content-detail content-detail--presentation presentation-shell presentation-article" ] [
            header [ _class "post-header content-detail__header presentation-header" ] [
                h1 [ _class "p-name post-title" ] [ Text presentation.Metadata.Title ]
                div [ _class "post-meta presentation-meta" ] [
                    time [ _class "dt-published"; attr "datetime" presentation.Metadata.Date ] [
                        Text (publishDate.ToString("MMMM d, yyyy"))
                    ]
                ]
                // Hidden IndieWeb author information for microformats compliance
                div [ _class "u-author h-card microformat-hidden" ] [
                    img [ _src Constants.Avatar.displayPath; _class "u-photo"; _alt Constants.Author.name ]
                    a [ _href "/about"; _class "u-url p-name" ] [ Text "Luis Quintanilla" ]
                ]
            ]
            
            div [ _class "e-content post-content content-detail__body content-prose content-prose--presentation presentation-content" ] [
                // Embed Reveal.js presentation in the post content
                div [ _class "presentation-container" ] [
                    div [ _class "reveal" ] [
                        div [ _class "slides" ] [
                            section [ flag "data-markdown"; attr "data-separator-vertical" "\\r?\\n--\\r?\\n" ] [
                                textarea [ flag "data-template" ] [
                                    rawText presentation.Content
                                ]
                            ]
                        ]
                    ]
                ]
                
                // Resources section as part of the content
                hr []
                h3 [] [Text "Resources"]
                ul [] [
                    for resource in presentation.Metadata.Resources do
                        li [] [a [_href $"{resource.Url}"] [Text resource.Text]]
                ]
            ]
            
            footer [ _class "post-footer content-detail__footer presentation-footer" ] [
                div [ _class "presentation-toolbar" ] [
                    a [
                        _class "presentation-toolbar__link"
                        _href $"/resources/presentations/{Path.GetFileNameWithoutExtension(presentation.FileName)}/#/"
                    ] [ Text "Open presentation" ]
                    a [
                        _class "presentation-toolbar__link"
                        _href $"/resources/presentations/{Path.GetFileNameWithoutExtension(presentation.FileName)}/?print-pdf"
                    ] [ Text "Print / PDF" ]
                ]
                let permalink = $"/resources/presentations/{Path.GetFileNameWithoutExtension(presentation.FileName)}/"
                contentActionsToolbar permalink permalink
                webmentionForm
            ]

            script [ _type "application/ld+json" ] [
                let presUrl = $"/resources/presentations/{Path.GetFileNameWithoutExtension(presentation.FileName)}/"
                rawText (StructuredData.contentPageJson "PresentationDigitalDocument" "Presentations" "/resources/presentations/" presUrl presentation.Metadata.Title (publishDate.ToString("yyyy-MM-dd")) "" [||] [])
            ]
        ]
    ]


let liveStreamView (title:string) = 
    div [ _class "mr-auto" ] [
        h1 [] [Text title]
        iframe [
            _src "https://owncast-app.jollybeach-ea688d6c.northcentralus.azurecontainerapps.io/embed/video"
            _title "lqdev Live Stream"
            _height "350px"
            _width "550px"
            attr "referrerpolicy" "origin"
            flag "allowfullscreen"
        ] []
    ]

let blogPostView (title:string) (content:string) (date:string) (fileName:string) (tags: string array) (readingTimeMinutes: int option) (relatedPosts: Post array) = 
    let publishDate = DateTimeOffset.Parse(date)
    div [ _class "mr-auto content-detail-shell" ] [
        article [ _class "h-entry individual-post content-detail content-detail--post" ] [
            header [ _class "post-header content-detail__header" ] [
                h1 [ _class "p-name post-title" ] [ Text title ]
                div [ _class "post-meta" ] [
                    time [ _class "dt-published"; attr "datetime" date ] [
                        Text (publishDate.ToString("MMMM d, yyyy"))
                    ]
                    match readingTimeMinutes with
                    | Some minutes when minutes >= 1 ->
                        span [ _class "reading-time" ] [
                            span [ _class "bi bi-clock" ] []
                            Text $"{minutes} min read"
                        ]
                    | _ -> ()
                ]
                // Hidden IndieWeb author information for microformats compliance
                div [ _class "u-author h-card microformat-hidden" ] [
                    img [ _src Constants.Avatar.displayPath; _class "u-photo"; _alt Constants.Author.name ]
                    a [ _href "/about"; _class "u-url p-name" ] [ Text "Luis Quintanilla" ]
                ]
            ]
            
            div [ _class "e-content post-content content-detail__body content-prose content-prose--post" ] [
                rawText content
            ]
            
            footer [ _class "post-footer content-detail__footer" ] [
                let permalink = $"/posts/{Path.GetFileNameWithoutExtension(fileName)}/"
                contentActionsToolbar permalink permalink
                postTagsSection tags
                relatedPostsSection relatedPosts "posts"
                webmentionForm
            ]

            let postUrl = $"/posts/{Path.GetFileNameWithoutExtension(fileName)}/"
            let isoDate = publishDate.ToString("yyyy-MM-dd")
            script [ _type "application/ld+json" ] [
                rawText (StructuredData.blogPostingJson postUrl title isoDate "" tags)
            ]
        ]
    ]

let notePostView (title:string) (content:string) (date:string) (fileName:string) (tags: string array) (readingTimeMinutes: int option) (relatedPosts: Post array) = 
    let publishDate = DateTimeOffset.Parse(date)
    div [ _class "mr-auto content-detail-shell" ] [
        article [ _class "h-entry individual-post content-detail content-detail--note" ] [
            header [ _class "post-header content-detail__header" ] [
                h1 [ _class "p-name post-title" ] [ Text title ]
                div [ _class "post-meta" ] [
                    time [ _class "dt-published"; attr "datetime" date ] [
                        Text (publishDate.ToString("MMMM d, yyyy"))
                    ]
                    match readingTimeMinutes with
                    | Some minutes when minutes >= 1 ->
                        span [ _class "reading-time" ] [
                            span [ _class "bi bi-clock" ] []
                            Text $"{minutes} min read"
                        ]
                    | _ -> ()
                ]
                // Hidden IndieWeb author information for microformats compliance
                div [ _class "u-author h-card microformat-hidden" ] [
                    img [ _src Constants.Avatar.displayPath; _class "u-photo"; _alt Constants.Author.name ]
                    a [ _href "/about"; _class "u-url p-name" ] [ Text "Luis Quintanilla" ]
                ]
            ]
            
            div [ _class "e-content post-content content-detail__body content-prose content-prose--note" ] [
                rawText content
            ]
            
            footer [ _class "post-footer content-detail__footer" ] [
                let permalink = $"/notes/{Path.GetFileNameWithoutExtension(fileName)}/"
                contentActionsToolbar permalink permalink
                postTagsSection tags
                relatedPostsSection relatedPosts "notes"
                webmentionForm
            ]

            let noteUrl = $"/notes/{Path.GetFileNameWithoutExtension(fileName)}/"
            script [ _type "application/ld+json" ] [
                rawText (StructuredData.contentPageJson "SocialMediaPosting" "Notes" "/notes/" noteUrl title (publishDate.ToString("yyyy-MM-dd")) "" tags [])
            ]
        ]
    ]

let responsePostView (contentType: string) (title:string) (content:string) (date:string) (fileName:string) (targetUrl:string) (tags: string array) (readingTimeMinutes: int option) (responseType: string) (rsvpStatus: string option) =
    let publishDate = DateTimeOffset.Parse(date)
    let collectionPath =
        if responseType = "bookmark" then "/responses/"
        else $"/{contentType}/"
    let permalink = $"/{contentType}/{Path.GetFileNameWithoutExtension(fileName)}/"
    let microformatUrl = $"{collectionPath}{Path.GetFileNameWithoutExtension(fileName)}/"
    
    // Phase 6A: Choose appropriate icon and microformat class based on response type
    let (iconClass, iconColor, targetClass) =
        match responseType with
        | "rsvp" ->
            let (icon, color) =
                match rsvpStatus with
                | Some "yes" -> ("bi bi-check-circle-fill", "#28a745")
                | Some "no" -> ("bi bi-x-circle-fill", "#dc3545")
                | Some "maybe" -> ("bi bi-question-circle-fill", "#ffc107")
                | Some "interested" -> ("bi bi-calendar-check-fill", "#6c757d")
                | _ -> ("bi bi-calendar-event-fill", "#4a60b6")
            (icon, color, "u-in-reply-to")
        | "reply" -> ("bi bi-reply-fill", "#3F5576", "u-in-reply-to")
        | "reshare" | "share" -> ("bi bi-share-fill", "#C0587E", "u-repost-of")
        | "star" -> ("bi bi-star-fill", "#ff7518", "u-like-of")
        | "bookmark" -> ("bi bi-journal-bookmark-fill", "#4a60b6", "u-bookmark-of")
        | _ -> ("bi bi-link-45deg", "#6c757d", "u-bookmark-of")
    
    div [ _class "mr-auto content-detail-shell" ] [
        article [ _class (sprintf "h-entry individual-post content-detail content-detail--response content-detail--%s" responseType) ] [
            header [ _class "post-header content-detail__header" ] [
                h1 [ _class "p-name post-title" ] [ Text title ]
                div [ _class "post-meta" ] [
                    time [ _class "dt-published"; attr "datetime" date ] [
                        Text (publishDate.ToString("MMMM d, yyyy"))
                    ]
                    match readingTimeMinutes with
                    | Some minutes when minutes >= 1 ->
                        span [ _class "reading-time" ] [
                            span [ _class "bi bi-clock" ] []
                            Text $"{minutes} min read"
                        ]
                    | _ -> ()
                ]
                // Hidden IndieWeb author information for microformats compliance
                div [ _class "u-author h-card microformat-hidden" ] [
                    img [ _src Constants.Avatar.displayPath; _class "u-photo"; _alt Constants.Author.name ]
                    a [ _href "/about"; _class "u-url p-name" ] [ Text "Luis Quintanilla" ]
                ]
            ]
            
            // Target URL display for responses with type-specific microformats
            div [ _class (targetDisplayClass "response-target content-detail__target mb-3" targetUrl) ] [
                p [] [
                    span [ _class iconClass; _style $"margin-right:5px;color:{iconColor};" ] []
                    // Phase 6A: Include p-rsvp microformat for RSVP responses
                    match responseType, rsvpStatus with
                    | "rsvp", Some status ->
                        span [ _class "p-rsvp" ] [ Text status ]
                        Text " to "
                    | _ ->
                        Text "→ "
                    a [ _class targetClass; _href targetUrl; _target "_blank" ] [ 
                        Text targetUrl 
                    ]
                ]
            ]
            
            div [ _class "e-content post-content content-detail__body content-prose content-prose--response" ] [
                rawText content
            ]
            
            footer [ _class "post-footer content-detail__footer" ] [
                contentActionsToolbar permalink microformatUrl
                postTagsSection tags
                webmentionForm
            ]

            let respUrl = $"/responses/{Path.GetFileNameWithoutExtension(fileName)}/"
            script [ _type "application/ld+json" ] [
                rawText (StructuredData.responsePageJson "Responses" "/responses/" respUrl title (publishDate.ToString("yyyy-MM-dd")) tags responseType targetUrl)
            ]
        ]
    ]

let postPaginationView (currentPage: int) (lastPage: int) (posts: Post array) =
    let nextPage = currentPage + 1
    let previousPage = currentPage - 1

    div [ _class "mr-auto" ] [
        div [] [ recentPostsView posts ]

        div [ _class "mt-2 text-center" ] [
            if (lastPage > 1) then
                if (currentPage = 1) then
                    div [ _class "btn-group" ] [
                        a [ _href "/posts/1"
                            _class "btn btn-secondary" ] [
                            Text "First"
                        ]
                        a [ _href (sprintf "/posts/%i" nextPage)
                            _class "btn btn-secondary" ] [
                            Text "Next"
                        ]
                        a [ _href (sprintf "/posts/%i" lastPage)
                            _class "btn btn-secondary" ] [
                            Text "Last"
                        ]
                    ]
                else if (currentPage = lastPage) then
                    div [ _class "btn-group" ] [
                        a [ _href "/posts/1"
                            _class "btn btn-secondary" ] [
                            Text "First"
                        ]
                        a [ _href (sprintf "/posts/%i" previousPage)
                            _class "btn btn-secondary" ] [
                            Text "Back"
                        ]
                        a [ _href (sprintf "/posts/%i" lastPage)
                            _class "btn btn-secondary" ] [
                            Text "Last"
                        ]
                    ]
                else if (currentPage > 1) then
                    div [ _class "btn-group" ] [
                        a [ _href "/posts/1"
                            _class "btn btn-secondary" ] [
                            Text "First"
                        ]
                        a [ _href (sprintf "/posts/%i" previousPage)
                            _class "btn btn-secondary" ] [
                            Text "Back"
                        ]
                        a [ _href (sprintf "/posts/%i" nextPage)
                            _class "btn btn-secondary" ] [
                            Text "Next"
                        ]
                        a [ _href (sprintf "/posts/%i" lastPage)
                            _class "btn btn-secondary" ] [
                            Text "Last"
                        ]
                    ]
        ]
    ]

let eventView (events: Event array) =
    div [ _class "mr-auto events-page" ] [
        h2 [] [ Text "Upcoming events" ]
        p [ _class "events-timezone-note" ] [
            Text "All times are in EST (UTC -5) unless otherwise stated"
        ]
        div [ _class "events-table-scroll"; attr "role" "region"; attr "aria-label" "Events table"; attr "tabindex" "0" ] [
            table [ _class "table events-table" ] [
                thead [] [
                    tr [] [
                        th [ attr "scope" "col" ] [ Text "Date/Time" ]
                        th [ attr "scope" "col" ] [ Text "Name" ]
                        th [ attr "scope" "col" ] [ Text "Url" ]
                    ]
                ]
                tbody [] [
                    for event in events do
                        tr [] [
                            td [] [
                                time [ attr "datetime" event.Date ] [
                                    Text(DateTimeOffset.Parse(event.Date).ToString("f"))
                                ]
                            ]
                            td [] [ Text event.Name ]
                            td [] [
                                a [ _href event.Url ] [ Text "Url" ]
                            ]
                        ]
                ]
            ]
        ]
    ]

let linkView (links: Link array) = 
    div [ _class "mr-auto" ] [
        h2 [] [ Text "Linkblog" ]
        p [] [Text "Link aggregator"]
        ul [] [
            for link in links do 
                li [] [
                    a [_href link.Url] [Text link.Title]
                ]
        ]
     ]
