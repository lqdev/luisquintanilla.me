module BrowseViews

open System
open System.Net
open Giraffe.ViewEngine
open BrowseProjection
open ComponentViews

type ProgressiveBrowseItem =
    { contentType: string
      html: string }

type TimelineBrowseContext =
    { Id: string
      FilterKey: string
      DateKey: string
      Url: string
      ShowDate: bool }

let private sanitizeTagForUrl (tag: string) =
    tag.Replace("#", "sharp").Replace("/", "-").Replace(" ", "-").Replace("\"", "")

let private escapedText (value: string) =
    rawText (WebUtility.HtmlEncode(if isNull value then "" else value))

let private emptyNode = rawText ""

let private safeMediaUrl (value: string) =
    if String.IsNullOrWhiteSpace(value) then false
    elif value.StartsWith("/", StringComparison.Ordinal)
         && not (value.StartsWith("//", StringComparison.Ordinal)) then
        true
    else
        match Uri.TryCreate(value, UriKind.Absolute) with
        | true, uri -> uri.Scheme = Uri.UriSchemeHttp || uri.Scheme = Uri.UriSchemeHttps
        | false, _ -> false

let private titleNode (model: BrowseCardModel) =
    h2 [ _class "p-name card-title" ] [
        a [ _class "u-url title-link"; _href model.Url ] [ escapedText model.Title ]
    ]

let rec private inlinePreviewNodes (values: BrowsePreviewInline list) =
    values
    |> List.collect (function
        | PreviewText value -> [ escapedText value ]
        | PreviewLink(href, children) ->
            [ a [
                  _href href
                  attr "rel" "nofollow ugc noopener noreferrer"
              ] (inlinePreviewNodes children) ]
        | PreviewEmphasis children -> [ em [] (inlinePreviewNodes children) ]
        | PreviewStrong children -> [ strong [] (inlinePreviewNodes children) ]
        | PreviewCode value -> [ code [] [ escapedText value ] ]
        | PreviewLineBreak -> [ br [] ]
        | PreviewImage image ->
            [ img [
                  _src image.Url
                  _alt image.AltText
                  _class "browse-preview-image"
                  attr "loading" "lazy"
                  attr "decoding" "async"
                  attr "referrerpolicy" "no-referrer"
                  if image.Width.IsSome then attr "width" (string image.Width.Value)
                  if image.Height.IsSome then attr "height" (string image.Height.Value)
              ] ])

let rec private previewBlockNode (block: BrowsePreviewBlock) =
    match block with
    | PreviewParagraph values ->
        p [ _class "browse-excerpt-paragraph" ] (inlinePreviewNodes values)
    | PreviewHeading values ->
        p [ _class "browse-preview-heading" ] [ strong [] (inlinePreviewNodes values) ]
    | PreviewQuote blocks ->
        blockquote [ _class "browse-excerpt-quote" ] (blocks |> List.map previewBlockNode)
    | PreviewList(isOrdered, items) ->
        let renderItem item =
            li [] (item |> List.map previewBlockNode)
        if isOrdered then
            ol [ _class "browse-excerpt-list" ] (items |> List.map renderItem)
        else
            ul [ _class "browse-excerpt-list" ] (items |> List.map renderItem)
    | PreviewImageBlock image ->
        figure [ _class "browse-preview-image-block" ] [
            img [
                _src image.Url
                _alt image.AltText
                _class "browse-preview-image"
                attr "loading" "lazy"
                attr "decoding" "async"
                attr "referrerpolicy" "no-referrer"
                if image.Width.IsSome then attr "width" (string image.Width.Value)
                if image.Height.IsSome then attr "height" (string image.Height.Value)
            ]
        ]

let private excerptNode (model: BrowseCardModel) =
    match model.PreviewBlocks with
    | Some blocks when not (List.isEmpty blocks) ->
        div [ _class "p-summary card-content browse-excerpt" ] (blocks |> List.map previewBlockNode)
    | _ when not (String.IsNullOrWhiteSpace(model.Excerpt)) ->
        p [ _class "p-summary card-content browse-excerpt" ] [ escapedText model.Excerpt ]
    | _ -> emptyNode

let private continuationLabel = function
    | ContinueReading -> "Continue reading"
    | ReadPost -> "Read full post"
    | ReadFullNote -> "Read full note"
    | ReadFullReview -> "Read full review"
    | ViewAlbum -> "View album"
    | ViewGallery -> "View gallery"
    | WatchVideo -> "Watch video"

let private continuationNode (model: BrowseCardModel) =
    match model.Continuation with
    | Some continuation ->
        a [
            _class "browse-continuation"
            _href model.Url
        ] [ escapedText (continuationLabel continuation + " →") ]
    | None -> emptyNode

let private reviewMetadata (model: BrowseCardModel) (review: BrowseReview) =
    let hasCover = review.CoverUrl |> Option.exists safeMediaUrl
    let cover =
        match review.CoverUrl with
        | Some url when safeMediaUrl url ->
            figure [ _class "browse-review-cover" ] [
                img [
                    _src url
                    _alt (if String.IsNullOrWhiteSpace(review.ItemName) then "Review cover" else review.ItemName)
                    attr "loading" "lazy"
                    attr "decoding" "async"
                ]
            ]
        | _ -> emptyNode

    div [
        _class (
            if hasCover then "browse-review-metadata has-cover"
            else "browse-review-metadata"
        )
    ] [
        cover
        div [ _class "browse-review-content" ] [
            titleNode model
            div [ _class "browse-review-facts" ] [
                if not (String.IsNullOrWhiteSpace(review.ItemName)) then
                    span [ _class "browse-review-name" ] [ escapedText review.ItemName ]
                if review.Rating > 0.0 && review.Scale > 0.0 then
                    span [ _class "browse-review-rating" ] [
                        escapedText (sprintf "%.1f/%.1f" review.Rating review.Scale)
                    ]
                match review.Author with
                | Some author when not (String.IsNullOrWhiteSpace(author)) ->
                    span [ _class "browse-review-author" ] [ escapedText author ]
                | _ -> emptyNode
            ]
            excerptNode model
        ]
    ]

let private mediaMetadata (title: string) (media: BrowseMedia) =
    if safeMediaUrl media.Url then
        match media.ObjectType with
        | "Image" ->
            figure [ _class "browse-cover browse-media browse-media-image" ] [
                img [
                    _src media.Url
                    _alt (media.AltText |> Option.defaultValue "")
                    attr "loading" "lazy"
                    attr "decoding" "async"
                ]
                match media.Caption with
                | Some caption when not (String.IsNullOrWhiteSpace(caption)) ->
                    figcaption [ _class "browse-media-caption" ] [ escapedText caption ]
                | _ -> emptyNode
            ]
        | "Video" ->
            let caption =
                match media.Caption with
                | Some value when not (String.IsNullOrWhiteSpace(value)) -> value
                | _ -> "Open video file"
            figure [ _class "browse-cover browse-media browse-media-video" ] [
                video [
                    _src media.Url
                    attr "controls" "controls"
                    attr "playsinline" "playsinline"
                    attr "preload" "none"
                    attr "aria-label" (sprintf "Video: %s" title)
                ] []
                figcaption [ _class "browse-media-caption" ] [
                    a [ _class "browse-media-source"; _href media.Url ] [
                        escapedText caption
                    ]
                ]
            ]
        | "Audio" ->
            div [ _class "browse-media browse-media-link" ] [
                a [ _href media.Url ] [
                    escapedText (media.AltText |> Option.defaultValue media.ObjectType)
                ]
            ]
        | _ -> emptyNode
    else
        emptyNode

let private targetNode (model: BrowseCardModel) (targetUrl: string) =
    div [ _class "browse-target response-target" ] [
        a [ _href targetUrl ] [
            match model.YouTubeThumbnail with
            | Some thumbnailUrl ->
                img [
                    _src thumbnailUrl
                    _alt ""
                    attr "loading" "lazy"
                    attr "decoding" "async"
                    attr "referrerpolicy" "no-referrer"
                    _class "browse-youtube-thumbnail"
                ]
            | _ -> emptyNode
            span [ _class "browse-target-url" ] [ escapedText targetUrl ]
        ]
    ]

let private renderCardWithContext
    (model: BrowseCardModel)
    (timelineContext: TimelineBrowseContext option)
    =
    let showDate =
        match timelineContext with
        | Some context -> context.ShowDate
        | None -> true

    article [
        _class "h-entry content-card browse-card"
        if timelineContext.IsSome then
            _id timelineContext.Value.Id
        attr "data-type" model.ContentType
        if timelineContext.IsSome then
            attr "data-filter-key" timelineContext.Value.FilterKey
            attr "data-date-key" timelineContext.Value.DateKey
            attr "data-url" timelineContext.Value.Url
        attr "data-date" model.Date
    ] [
        header [ _class "card-header browse-card-header" ] [
            time [
                _class (
                    if showDate then "dt-published publication-date"
                    else "dt-published publication-date microformat-hidden"
                )
                attr "datetime" model.Date
            ] [ escapedText model.DisplayDate ]
        ]
        span [
            _class "content-type-badge browse-type-marker"
            attr "data-type" model.ContentType
        ] [
            span [ _class "browse-type-icon"; attr "aria-hidden" "true" ] [ escapedText model.TypeIcon ]
            span [ _class "browse-type-label" ] [ escapedText model.TypeLabel ]
        ]

        div [ _class "card-body" ] [
            match model.Review with
            | Some review -> reviewMetadata model review
            | None ->
                if model.ContentType = ContentTypes.Media then
                    titleNode model

                let previewHasImage =
                    model.PreviewBlocks
                    |> Option.exists (List.exists (fun block ->
                        let rec containsImage = function
                            | PreviewImageBlock _ -> true
                            | PreviewParagraph values
                            | PreviewHeading values ->
                                let rec inlineContainsImage = function
                                    | PreviewImage _ -> true
                                    | PreviewLink(_, children)
                                    | PreviewEmphasis children
                                    | PreviewStrong children -> List.exists inlineContainsImage children
                                    | _ -> false
                                List.exists inlineContainsImage values
                            | PreviewQuote blocks -> List.exists containsImage blocks
                            | PreviewList(_, items) -> items |> List.collect id |> List.exists containsImage
                        containsImage block))
                match model.Media with
                | Some media when not (previewHasImage && media.ObjectType = "Image") ->
                    mediaMetadata model.Title media
                | _ -> emptyNode

                if model.ContentType <> ContentTypes.Media then
                    titleNode model

            match model.TargetUrl with
            | Some targetUrl when safeMediaUrl targetUrl ->
                targetNode model targetUrl
            | _ -> emptyNode

            if model.Review.IsNone then
                excerptNode model

            continuationNode model
        ]

        footer [ _class "card-footer" ] [
            div [ _class "card-meta" ] [
                if model.Tags.Length > 0 then
                    div [ _class "p-category tags" ] [
                        for tag in model.Tags do
                            a [
                                _class "tag-link"
                                _href ("/tags/" + sanitizeTagForUrl tag + "/")
                            ] [ escapedText ("#" + tag) ]
                    ]

                postToolbar PostToolbarContext.Browse model.Url
            ]
        ]
    ]

let renderCard (model: BrowseCardModel) =
    renderCardWithContext model None

let renderTimelineCard (model: BrowseCardModel) (context: TimelineBrowseContext) =
    renderCardWithContext model (Some context)

let renderCardHtml (model: BrowseCardModel) =
    RenderView.AsString.xmlNode (renderCard model)

let renderTimelineCardHtml (model: BrowseCardModel) (context: TimelineBrowseContext) =
    RenderView.AsString.xmlNode (renderTimelineCard model context)
