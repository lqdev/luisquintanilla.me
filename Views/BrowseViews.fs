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

let private reviewMetadata (review: BrowseReview) =
    let cover =
        match review.CoverUrl with
        | Some url when safeMediaUrl url ->
            div [ _class "browse-cover browse-review-cover" ] [
                img [
                    _src (WebUtility.HtmlEncode(url))
                    _alt (WebUtility.HtmlEncode(if String.IsNullOrWhiteSpace(review.ItemName) then "Review cover" else review.ItemName))
                    attr "loading" "lazy"
                    attr "decoding" "async"
                ]
            ]
        | _ -> emptyNode

    div [ _class "browse-review-metadata" ] [
        cover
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
    ]

let private mediaMetadata (media: BrowseMedia) =
    if safeMediaUrl media.Url then
        match media.ObjectType with
        | "Image" ->
            figure [ _class "browse-cover browse-media" ] [
                img [
                    _src (WebUtility.HtmlEncode(media.Url))
                    _alt (WebUtility.HtmlEncode(media.AltText |> Option.defaultValue ""))
                    attr "loading" "lazy"
                    attr "decoding" "async"
                ]
                match media.Caption with
                | Some caption when not (String.IsNullOrWhiteSpace(caption)) ->
                    figcaption [ _class "browse-media-caption" ] [ escapedText caption ]
                | _ -> emptyNode
            ]
        | "Video" | "Audio" ->
            div [ _class "browse-media browse-media-link" ] [
                a [ _href (WebUtility.HtmlEncode(media.Url)) ] [
                    escapedText (media.AltText |> Option.defaultValue media.ObjectType)
                ]
            ]
        | _ -> emptyNode
    else
        emptyNode

let private pinIndicator =
    div [ _class "pin-indicator" ] [
        span [ _class "pin-icon"; attr "aria-hidden" "true" ] [ escapedText "📌" ]
        span [ _class "pin-label" ] [ escapedText "Pinned" ]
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
        _class (if model.IsPinned then "h-entry content-card browse-card pinned-post" else "h-entry content-card browse-card")
        if timelineContext.IsSome then
            _id timelineContext.Value.Id
        attr "data-type" model.ContentType
        if timelineContext.IsSome then
            attr "data-filter-key" timelineContext.Value.FilterKey
            attr "data-date-key" timelineContext.Value.DateKey
            attr "data-url" timelineContext.Value.Url
        attr "data-date" model.Date
    ] [
        if model.IsPinned then pinIndicator

        header [ _class "card-header" ] [
            time [
                _class (
                    if showDate then "dt-published publication-date"
                    else "dt-published publication-date microformat-hidden"
                )
                attr "datetime" model.Date
            ] [ escapedText model.DisplayDate ]
            div [ _class "content-type-info" ] [
                span [
                    _class "content-type-badge browse-type-marker"
                    attr "data-type" model.ContentType
                ] [
                    span [ _class "browse-type-icon"; attr "aria-hidden" "true" ] [ escapedText model.TypeIcon ]
                    span [ _class "browse-type-label" ] [ escapedText model.TypeLabel ]
                ]
            ]
        ]

        div [ _class "card-body" ] [
            match model.Review with
            | Some review -> reviewMetadata review
            | None ->
                match model.Media with
                | Some media -> mediaMetadata media
                | None -> emptyNode

            h2 [ _class "p-name card-title" ] [
                a [ _class "u-url title-link"; _href model.Url ] [ escapedText model.Title ]
            ]

            match model.TargetUrl with
            | Some targetUrl when safeMediaUrl targetUrl ->
                div [ _class "browse-target response-target" ] [
                    a [ _href (WebUtility.HtmlEncode(targetUrl)) ] [ escapedText targetUrl ]
                ]
            | _ -> emptyNode

            if not (String.IsNullOrWhiteSpace(model.Excerpt)) then
                p [ _class "p-summary card-content browse-excerpt" ] [ escapedText model.Excerpt ]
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
