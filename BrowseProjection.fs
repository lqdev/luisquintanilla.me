module BrowseProjection

open System
open System.Globalization
open System.IO
open System.Text
open System.Text.RegularExpressions
open Markdig.Syntax
open Markdig.Syntax.Inlines
open UnifiedFeeds

type BrowseExcerptOrigin =
    | AuthoredDescription
    | AuthoredMarker
    | OpeningProse
    | NoExcerpt

type BrowseReview =
    { ItemName: string
      ItemType: string
      Rating: float
      Scale: float
      CoverUrl: string option
      Author: string option }

type BrowseMedia =
    { Url: string
      MimeType: string
      ObjectType: string
      AltText: string option
      Caption: string option }

type BrowseCardModel =
    { Title: string
      ContentType: string
      TypeLabel: string
      TypeIcon: string
      Date: string
      DisplayDate: string
      Url: string
      Excerpt: string
      ExcerptOrigin: BrowseExcerptOrigin
      Tags: string array
      IsPinned: bool
      ResponseType: string option
      TargetUrl: string option
      RsvpStatus: string option
      Review: BrowseReview option
      Media: BrowseMedia option }

let private markerPattern =
    Regex(@"<!--\s*(?:more|excerpt)\s*-->", RegexOptions.Compiled ||| RegexOptions.IgnoreCase)

let private normalizeWhitespace (value: string) =
    if isNull value then ""
    else Regex.Replace(value, @"\s+", " ").Trim()

let rec private inlineText (node: Inline) =
    match node with
    | :? LiteralInline as literal -> literal.Content.ToString()
    | :? CodeInline as code -> code.Content
    | :? HtmlInline -> ""
    | :? HtmlEntityInline as entity -> entity.Transcoded.ToString()
    | :? LineBreakInline -> " "
    | :? AutolinkInline as link -> link.Url
    | :? LinkInline as link when link.IsImage -> ""
    | :? LinkInline as link ->
        link
        |> Seq.cast<Inline>
        |> Seq.map inlineText
        |> String.concat ""
    | :? ContainerInline as container ->
        container
        |> Seq.cast<Inline>
        |> Seq.map inlineText
        |> String.concat ""
    | _ -> ""

let private paragraphContainsOnlyEmbed (paragraph: ParagraphBlock) =
    match paragraph.Inline with
    | null -> true
    | inlineValue ->
        match inlineValue |> Seq.cast<Inline> |> Seq.toList with
        | [ :? LinkInline as link ] ->
            link.IsImage || link.IsAutoLink
        | [ :? AutolinkInline ] -> true
        | [] -> true
        | _ -> false

let private proseParagraphs (markdown: string) =
    let body = ASTParsing.stripFrontMatter (if isNull markdown then "" else markdown)
    let document = ASTParsing.parseMarkdownAst body
    document
    |> Seq.choose (fun block ->
        match block with
        | :? ParagraphBlock as paragraph when not (paragraphContainsOnlyEmbed paragraph) ->
            paragraph.Inline
            |> Seq.cast<Inline>
            |> Seq.map inlineText
            |> String.concat ""
            |> normalizeWhitespace
            |> fun text -> if String.IsNullOrWhiteSpace(text) then None else Some text
        | _ -> None)
    |> Seq.toList

let private sentenceParts (text: string) =
    let value = normalizeWhitespace text
    if value.Length = 0 then
        []
    else
        let sentences = ResizeArray<string>()
        let mutable start = 0
        let mutable index = 0
        while index < value.Length do
            if value.[index] = '.'
               || value.[index] = '!'
               || value.[index] = '?'
               || value.[index] = '…' then
                let mutable endExclusive = index + 1
                while endExclusive < value.Length
                      && (value.[endExclusive] = '"'
                          || value.[endExclusive] = '\''
                          || value.[endExclusive] = '”'
                          || value.[endExclusive] = '’') do
                    endExclusive <- endExclusive + 1
                if endExclusive = value.Length || Char.IsWhiteSpace(value.[endExclusive]) then
                    let sentence = value.Substring(start, endExclusive - start).Trim()
                    if sentence.Length > 0 then sentences.Add(sentence)
                    index <- endExclusive
                    start <- index
                    while start < value.Length && Char.IsWhiteSpace(value.[start]) do
                        start <- start + 1
                    index <- start
                else
                    index <- index + 1
            else
                index <- index + 1
        if start < value.Length then
            let sentence = value.Substring(start).Trim()
            if sentence.Length > 0 then sentences.Add(sentence)
        sentences |> Seq.toList

let private wordCount (value: string) =
    if String.IsNullOrWhiteSpace(value) then 0
    else Regex.Matches(value, @"\S+").Count

let private graphemeCount (value: string) =
    (StringInfo(value)).LengthInTextElements

let private boundedWholeSentences (text: string) =
    let selected = ResizeArray<string>()
    let mutable stop = false
    for sentence in sentenceParts text do
        if not stop then
            let candidate =
                if selected.Count = 0 then sentence
                else String.concat " " (Seq.append selected [ sentence ])
            if wordCount candidate > 80 || graphemeCount candidate > 650 then
                stop <- true
            else
                selected.Add(sentence)
                if wordCount candidate >= 40 then
                    stop <- true
    normalizeWhitespace (String.concat " " selected)

let private fromMarkdown (markdown: string) =
    proseParagraphs markdown
    |> String.concat " "
    |> boundedWholeSentences

let excerpt (authoredDescription: string option) (markdown: string) =
    let authored =
        authoredDescription
        |> Option.bind (fun description ->
            let text = fromMarkdown description
            if String.IsNullOrWhiteSpace(text) then None else Some text)

    match authored with
    | Some text -> text, AuthoredDescription
    | None ->
        let source = if isNull markdown then "" else markdown
        let marker = markerPattern.Match(source)
        if marker.Success then
            let marked = fromMarkdown (source.Substring(0, marker.Index))
            if not (String.IsNullOrWhiteSpace(marked)) then
                marked, AuthoredMarker
            else
                let opening = fromMarkdown source
                if String.IsNullOrWhiteSpace(opening) then "", NoExcerpt else opening, OpeningProse
        else
            let opening = fromMarkdown source
            if String.IsNullOrWhiteSpace(opening) then "", NoExcerpt else opening, OpeningProse

let private typePresentation (contentType: string) (rsvpStatus: string option) =
    match contentType with
    | value when value = ContentTypes.Posts -> "Blog Post", "✎"
    | value when value = ContentTypes.Notes -> "Note", "✦"
    | value when value = ContentTypes.Responses -> "Response", "↔"
    | value when value = ContentTypes.Reply -> "Reply", "↩"
    | value when value = ContentTypes.Reshare -> "Reshare", "↻"
    | value when value = ContentTypes.Star -> "Star", "★"
    | value when value = ContentTypes.Rsvp ->
        let label =
            match rsvpStatus with
            | Some status when not (String.IsNullOrWhiteSpace(status)) ->
                let trimmed = status.Trim()
                sprintf "RSVP · %c%s" (Char.ToUpperInvariant(trimmed.[0])) (trimmed.Substring(1))
            | _ -> "RSVP"
        label, "✓"
    | value when value = ContentTypes.Bookmarks -> "Bookmark", "◆"
    | value when value = ContentTypes.Bookmark -> "Bookmark", "◆"
    | value when value = ContentTypes.Snippets -> "Snippet", "</>"
    | value when value = ContentTypes.Wiki -> "Wiki", "§"
    | value when value = ContentTypes.Presentations -> "Presentation", "▣"
    | value when value = ContentTypes.Reviews -> "Review", "★"
    | value when value = ContentTypes.Media -> "Media", "▣"
    | value when value = ContentTypes.Streams -> "Stream", "▶"
    | value when value = ContentTypes.AiMemex -> "AI Memex", "◇"
    | value when value = ContentTypes.AlbumCollection -> "Album Collection", "▦"
    | value when value = ContentTypes.PlaylistCollection -> "Playlist", "♫"
    | value when value = ContentTypes.Marketplace -> "Marketplace", "◇"
    | other -> other, "•"

let private permalink (item: UnifiedFeedItem) =
    let slug =
        item.Url.TrimEnd('/').Split('/')
        |> Array.last
    sprintf "%s%s/" (ContentTypes.urlPrefixForKey item.ContentType) slug

let private displayDate (value: string) =
    match DateTimeOffset.TryParse(
              value,
              CultureInfo.InvariantCulture,
              DateTimeStyles.AllowWhiteSpaces) with
    | true, parsed -> parsed.ToString("MMM dd, yyyy", CultureInfo.InvariantCulture)
    | false, _ -> value

let project (item: UnifiedFeedItem) (isPinned: bool) =
    let source = item.SourceMarkdown |> Option.defaultValue item.Content
    let excerptText, origin = excerpt item.AuthoredDescription source
    let (typeLabel, typeIcon) = typePresentation item.ContentType item.RsvpStatus
    let review =
        item.ReviewData
        |> Option.map (fun value ->
            { ItemName = value.ItemName
              ItemType = value.ItemType
              Rating = value.Rating
              Scale = value.Scale
              CoverUrl = value.ImageUrl
              Author = value.Author })
    let media =
        item.MediaData
        |> Option.map (fun value ->
            { Url = value.MediaUrl
              MimeType = value.MediaType
              ObjectType = value.ObjectType
              AltText = value.AltText
              Caption = value.Caption })

    { Title = item.Title
      ContentType = item.ContentType
      TypeLabel =
          match review with
          | Some metadata when not (String.IsNullOrWhiteSpace(metadata.ItemType)) ->
              let itemType = metadata.ItemType.Trim()
              sprintf "%c%s" (Char.ToUpperInvariant(itemType.[0])) (itemType.Substring(1))
          | _ -> typeLabel
      TypeIcon = typeIcon
      Date = item.Date
      DisplayDate = displayDate item.Date
      Url = permalink item
      Excerpt = excerptText
      ExcerptOrigin = origin
      Tags = if isNull item.Tags then [||] else item.Tags
      IsPinned = isPinned
      ResponseType = item.ResponseType
      TargetUrl = item.TargetUrl
      RsvpStatus = item.RsvpStatus
      Review = review
      Media = media }
