module BrowseProjection

open System
open System.Globalization
open System.Text.RegularExpressions
open AngleSharp.Dom
open AngleSharp.Html.Parser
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

type BrowsePreviewImage =
    { Url: string
      AltText: string
      Width: int option
      Height: int option }

type BrowsePreviewInline =
    | PreviewText of string
    | PreviewLink of string * BrowsePreviewInline list
    | PreviewEmphasis of BrowsePreviewInline list
    | PreviewStrong of BrowsePreviewInline list
    | PreviewCode of string
    | PreviewLineBreak
    | PreviewImage of BrowsePreviewImage

type BrowsePreviewBlock =
    | PreviewParagraph of BrowsePreviewInline list
    | PreviewHeading of BrowsePreviewInline list
    | PreviewQuote of BrowsePreviewBlock list
    | PreviewList of bool * BrowsePreviewBlock list list
    | PreviewImageBlock of BrowsePreviewImage

type BrowseContinuation =
    | ContinueReading
    | ReadPost
    | ReadFullNote
    | ReadFullReview
    | ViewAlbum
    | ViewGallery
    | WatchVideo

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
      PreviewBlocks: BrowsePreviewBlock list option
      Continuation: BrowseContinuation option
      Tags: string array
      IsPinned: bool
      ResponseType: string option
      TargetUrl: string option
      RsvpStatus: string option
      Review: BrowseReview option
      Media: BrowseMedia option
      YouTubeThumbnail: string option }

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

let private proseParagraphs (markdown: string) (includeQuotedParagraphs: bool) =
    let body = ASTParsing.stripFrontMatter (if isNull markdown then "" else markdown)
    let document = ASTParsing.parseMarkdownAst body
    let mutable containsQuoteBlock = false
    let rec paragraphTexts (block: Block) =
        match block with
        | :? QuoteBlock as quote when includeQuotedParagraphs ->
            containsQuoteBlock <- true
            quote
            |> Seq.cast<Block>
            |> Seq.collect paragraphTexts
        | :? ParagraphBlock as paragraph when not (paragraphContainsOnlyEmbed paragraph) ->
            let text =
                paragraph.Inline
                |> Seq.cast<Inline>
                |> Seq.map inlineText
                |> String.concat ""
                |> normalizeWhitespace
            if String.IsNullOrWhiteSpace(text) then Seq.empty else Seq.singleton text
        | _ -> Seq.empty
    let paragraphs =
        document
        |> Seq.cast<Block>
        |> Seq.collect paragraphTexts
        |> Seq.toList
    paragraphs, containsQuoteBlock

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

let private boundedWholeSentencesWithLimits (maxWords: int) (targetWords: int) (text: string) =
    let selected = ResizeArray<string>()
    let mutable stop = false
    for sentence in sentenceParts text do
        if not stop then
            let candidate =
                if selected.Count = 0 then sentence
                else String.concat " " (Seq.append selected [ sentence ])
            if wordCount candidate > maxWords || graphemeCount candidate > 650 then
                stop <- true
            else
                selected.Add(sentence)
                if wordCount candidate >= targetWords then
                    stop <- true
    normalizeWhitespace (String.concat " " selected)

let private boundedWholeSentences (text: string) =
    boundedWholeSentencesWithLimits 80 40 text

let private fromMarkdown (markdown: string) =
    let paragraphs, _ = proseParagraphs markdown false
    paragraphs
    |> String.concat " "
    |> boundedWholeSentences

let private fromResponseMarkdown (markdown: string) =
    let paragraphs, containsQuoteBlock = proseParagraphs markdown true
    let text = String.concat " " paragraphs
    if containsQuoteBlock then boundedWholeSentencesWithLimits 120 120 text
    else boundedWholeSentences text

let private excerptWithBodyRenderer
    (fromBodyMarkdown: string -> string)
    (authoredDescription: string option)
    (markdown: string)
    =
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
            let marked = fromBodyMarkdown (source.Substring(0, marker.Index))
            if not (String.IsNullOrWhiteSpace(marked)) then
                marked, AuthoredMarker
            else
                let opening = fromBodyMarkdown source
                if String.IsNullOrWhiteSpace(opening) then "", NoExcerpt else opening, OpeningProse
        else
            let opening = fromBodyMarkdown source
            if String.IsNullOrWhiteSpace(opening) then "", NoExcerpt else opening, OpeningProse

let excerpt (authoredDescription: string option) (markdown: string) =
    excerptWithBodyRenderer fromMarkdown authoredDescription markdown

let private responseExcerpt (authoredDescription: string option) (markdown: string) =
    excerptWithBodyRenderer fromResponseMarkdown authoredDescription markdown

let private safePreviewLink (value: string) =
    if String.IsNullOrWhiteSpace(value)
       || value.Contains('\\')
       || value.Contains(char 0) then
        false
    elif value.StartsWith("/", StringComparison.Ordinal) then
        not (value.StartsWith("//", StringComparison.Ordinal))
    else
        match Uri.TryCreate(value, UriKind.Absolute) with
        | true, uri ->
            (uri.Scheme = Uri.UriSchemeHttp || uri.Scheme = Uri.UriSchemeHttps)
            && String.IsNullOrEmpty(uri.UserInfo)
        | false, _ -> false

let private safePreviewImage (value: string) =
    if String.IsNullOrWhiteSpace(value)
       || value.Contains('\\')
       || value.Contains(char 0) then
        false
    elif value.StartsWith("/", StringComparison.Ordinal) then
        not (value.StartsWith("//", StringComparison.Ordinal))
    else
        match Uri.TryCreate(value, UriKind.Absolute) with
        | true, uri when uri.Scheme = Uri.UriSchemeHttps && String.IsNullOrEmpty(uri.UserInfo) ->
            let host = uri.Host.ToLowerInvariant()
            host = "lqdev.me"
            || host = "www.lqdev.me"
            || host = "cdn.lqdev.tech"
            || (host = "github.com"
                && uri.AbsolutePath.StartsWith("/user-attachments/assets/", StringComparison.Ordinal))
            || host = "user-images.githubusercontent.com"
        | _ -> false

let private positiveDimension (value: string) =
    match Int32.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture) with
    | true, dimension when dimension > 0 -> Some dimension
    | _ -> None

let private previewImage (element: IElement) =
    let url = element.GetAttribute("src")
    if not (safePreviewImage url) then
        None
    else
        let width = element.GetAttribute("width") |> Option.ofObj |> Option.bind positiveDimension
        let height = element.GetAttribute("height") |> Option.ofObj |> Option.bind positiveDimension
        let width, height =
            match width, height with
            | Some width, Some height -> Some width, Some height
            | _ -> None, None
        Some
            { Url = url
              AltText = element.GetAttribute("alt") |> Option.ofObj |> Option.defaultValue ""
              Width = width
              Height = height }

let private normalizedNodeText (value: string) =
    if isNull value then ""
    else Regex.Replace(value, @"\s+", " ").Trim()

let private collectPreviewNodes
    (nodes: INode seq)
    (convert: INode -> BrowsePreviewInline list option)
    =
    nodes
    |> Seq.fold (fun collected node ->
        match collected, convert node with
        | Some previous, Some next -> Some(previous @ next)
        | _ -> None) (Some [])

let private convertPreviewInline (node: INode) : BrowsePreviewInline list option =
    let rec convert (current: INode) =
        if current.NodeType = NodeType.Text then
            let value = current.TextContent
            if String.IsNullOrEmpty(value) then Some [] else Some [ PreviewText value ]
        elif current.NodeType <> NodeType.Element then
            Some []
        else
            let element = current :?> IElement
            let tagName = element.TagName.ToLowerInvariant()
            let children () =
                collectPreviewNodes
                    (element.ChildNodes |> Seq.cast<INode>)
                    convert
            match tagName with
            | "img" ->
                match previewImage element with
                | Some image -> Some [ PreviewImage image ]
                | None -> None
            | "br" -> Some [ PreviewLineBreak ]
            | "a" ->
                let href = element.GetAttribute("href")
                match children() with
                | Some values when safePreviewLink href -> Some [ PreviewLink(href, values) ]
                | Some values -> Some values
                | None -> None
            | "em"
            | "i" ->
                children() |> Option.map (fun values -> [ PreviewEmphasis values ])
            | "strong"
            | "b" ->
                children() |> Option.map (fun values -> [ PreviewStrong values ])
            | "code" ->
                Some [ PreviewCode element.TextContent ]
            | "span"
            | "div" ->
                children()
            | _ -> None
    convert node

let private previewBlocksFromHtml (html: string) =
    let parser = HtmlParser()
    let document = parser.ParseDocument("<html><body>" + html + "</body></html>")
    let rec blocks (nodes: INode seq) =
        nodes
        |> Seq.fold (fun state node ->
            match state with
            | None -> None
            | Some accumulated when node.NodeType = NodeType.Text ->
                if String.IsNullOrWhiteSpace(node.TextContent) then Some accumulated
                else None
            | Some accumulated when node.NodeType <> NodeType.Element -> Some accumulated
            | Some accumulated ->
                let element = node :?> IElement
                let children () =
                    element.ChildNodes
                    |> Seq.cast<INode>
                    |> blocks
                let appendOne value = Some(accumulated @ [ value ])
                match element.TagName.ToLowerInvariant() with
                | "p" ->
                    match collectPreviewNodes
                              (element.ChildNodes |> Seq.cast<INode>)
                              convertPreviewInline with
                    | Some inlines when not (List.isEmpty inlines) ->
                        appendOne (PreviewParagraph inlines)
                    | Some _ -> Some accumulated
                    | None -> None
                | "h1"
                | "h2"
                | "h3"
                | "h4"
                | "h5"
                | "h6" ->
                    match collectPreviewNodes
                              (element.ChildNodes |> Seq.cast<INode>)
                              convertPreviewInline with
                    | Some inlines when not (List.isEmpty inlines) ->
                        appendOne (PreviewHeading inlines)
                    | Some _ -> Some accumulated
                    | None -> None
                | "figcaption" ->
                    match collectPreviewNodes
                              (element.ChildNodes |> Seq.cast<INode>)
                              convertPreviewInline with
                    | Some inlines when not (List.isEmpty inlines) ->
                        appendOne (PreviewParagraph inlines)
                    | Some _ -> Some accumulated
                    | None -> None
                | "blockquote" ->
                    match children() with
                    | Some nested when not (List.isEmpty nested) ->
                        appendOne (PreviewQuote nested)
                    | Some _ -> Some accumulated
                    | None -> None
                | "ul"
                | "ol" ->
                    let items =
                        element.Children
                        |> Seq.filter (fun child -> child.TagName.Equals("LI", StringComparison.OrdinalIgnoreCase))
                        |> Seq.map (fun item ->
                            item.ChildNodes
                            |> Seq.cast<INode>
                            |> blocks)
                        |> Seq.toList
                    if items |> List.forall Option.isSome then
                        let converted = items |> List.choose id
                        if List.isEmpty converted then Some accumulated
                        else appendOne (PreviewList(element.TagName.Equals("OL", StringComparison.OrdinalIgnoreCase), converted))
                    else
                        None
                | "img" ->
                    match previewImage element with
                    | Some image -> appendOne (PreviewImageBlock image)
                    | None -> None
                | "figure"
                | "div" ->
                    children()
                    |> Option.map (fun nested -> accumulated @ nested)
                | "pre"
                | "table"
                | "iframe"
                | "video"
                | "audio"
                | "object"
                | "embed"
                | "script"
                | "style"
                | "form"
                | "hr" -> None
                | _ -> None) (Some [])

    match document.Body with
    | null -> [], true
    | body ->
        match blocks (body.ChildNodes |> Seq.cast<INode>) with
        | Some values -> values, false
        | None ->
            let rec untilUnsupported (nodes: INode seq) =
                let values = ResizeArray<BrowsePreviewBlock>()
                let mutable supported = true
                for node in nodes do
                    if supported then
                        match blocks [ node ] with
                        | Some converted -> values.AddRange(converted)
                        | None -> supported <- false
                values |> Seq.toList, not supported
            untilUnsupported (body.ChildNodes |> Seq.cast<INode>)

let rec private recPreviewTextInline (values: BrowsePreviewInline list) =
    values
    |> List.map (function
        | PreviewText value
        | PreviewCode value -> value
        | PreviewLink(_, children)
        | PreviewEmphasis children
        | PreviewStrong children -> recPreviewTextInline children
        | PreviewLineBreak -> " "
        | PreviewImage _ -> "")
    |> String.concat ""

let rec private previewText (block: BrowsePreviewBlock) =
    match block with
    | PreviewParagraph values
    | PreviewHeading values -> recPreviewTextInline values
    | PreviewQuote blocks -> blocks |> List.map previewText |> String.concat " "
    | PreviewList(_, items) ->
        items
        |> List.collect id
        |> List.map previewText
        |> String.concat " "
    | PreviewImageBlock _ -> ""

let rec private previewWordCount (block: BrowsePreviewBlock) =
    match block with
    | PreviewParagraph _
    | PreviewHeading _ -> 1
    | PreviewQuote blocks -> blocks |> List.sumBy previewWordCount
    | PreviewList(_, items) -> items.Length
    | PreviewImageBlock _ -> 0

let rec private previewImageCount (block: BrowsePreviewBlock) =
    let rec inlineCount values =
        values
        |> List.sumBy (function
            | PreviewImage _ -> 1
            | PreviewLink(_, children)
            | PreviewEmphasis children
            | PreviewStrong children -> inlineCount children
            | _ -> 0)
    match block with
    | PreviewParagraph values
    | PreviewHeading values -> inlineCount values
    | PreviewQuote blocks -> blocks |> List.sumBy previewImageCount
    | PreviewList(_, items) -> items |> List.collect id |> List.sumBy previewImageCount
    | PreviewImageBlock _ -> 1

let private previewTextMetrics (blocks: BrowsePreviewBlock list) =
    blocks
    |> List.map previewText
    |> String.concat " "
    |> normalizedNodeText

let private compactQuote (maxWords: int) (maxGraphemes: int) (block: BrowsePreviewBlock) =
    match block with
    | PreviewQuote nested ->
        let text =
            nested
            |> List.map previewText
            |> String.concat " "
            |> normalizedNodeText
        let selected = ResizeArray<string>()
        let mutable wordCount = 0
        let mutable stop = false
        for word in Regex.Matches(text, @"\S+") do
            if not stop then
                let candidate =
                    String.concat " " (Seq.append selected [ word.Value ])
                    + "…"
                if wordCount = maxWords
                   || StringInfo(candidate).LengthInTextElements > maxGraphemes then
                    stop <- true
                else
                    selected.Add(word.Value)
                    wordCount <- wordCount + 1
        if selected.Count = 0 then None
        else
            let shortened = String.concat " " selected + "…"
            Some(PreviewQuote [ PreviewParagraph [ PreviewText shortened ] ])
    | _ -> None

let private compactParagraph (maxWords: int) (maxGraphemes: int) (block: BrowsePreviewBlock) =
    match block with
    | PreviewParagraph _
    | PreviewHeading _ ->
        let text = previewText block |> normalizedNodeText
        let words = Regex.Matches(text, @"\S+") |> Seq.cast<Match> |> Seq.map (fun word -> word.Value)
        let selected = ResizeArray<string>()
        let mutable stop = false
        for word in words do
            if not stop then
                let candidate = String.concat " " (Seq.append selected [ word ]) + "…"
                if selected.Count >= maxWords
                   || StringInfo(candidate).LengthInTextElements > maxGraphemes then
                    stop <- true
                else
                    selected.Add(word)
        if selected.Count = 0 then None
        else
            let shortened =
                String.concat " " selected
                + (if selected.Count < Regex.Matches(text, @"\S+").Count then "…" else "")
            let inlineText = [ PreviewText shortened ]
            match block with
            | PreviewHeading _ -> Some(PreviewHeading inlineText)
            | _ -> Some(PreviewParagraph inlineText)
    | _ -> None

let private takeConversationalPreview
    (blocks: BrowsePreviewBlock list)
    =
    let selected = ResizeArray<BrowsePreviewBlock>()
    let mutable wordTotal = 0
    let mutable textBlocks = 0
    let mutable images = 0
    let mutable more = false
    let mutable stopped = false
    let mutable index = 0
    while index < blocks.Length && not stopped do
            let block = blocks.[index]
            let blockText = previewText block
            let words = if String.IsNullOrWhiteSpace(blockText) then 0 else Regex.Matches(blockText, @"\S+").Count
            let existingGraphemes =
                selected
                |> Seq.toList
                |> previewTextMetrics
                |> fun text -> StringInfo(text).LengthInTextElements
            let graphemes =
                Seq.append selected [ block ]
                |> Seq.toList
                |> previewTextMetrics
                |> StringInfo
                |> fun text -> text.LengthInTextElements
            let nextImages = images + previewImageCount block
            let nextTextBlocks = textBlocks + previewWordCount block
            if wordTotal + words <= 120
               && graphemes <= 800
               && nextTextBlocks <= 6
               && nextImages <= 1 then
                selected.Add(block)
                wordTotal <- wordTotal + words
                images <- nextImages
                textBlocks <- nextTextBlocks
            else
                let followingText =
                    blocks
                    |> List.skip (index + 1)
                    |> List.exists (fun next -> not (String.IsNullOrWhiteSpace(previewText next)))
                let wordReserve = if followingText then 40 else 0
                let graphemeReserve = if followingText then 240 else 0
                match compactQuote
                          (max 0 (120 - wordTotal - wordReserve))
                          (max 0 (800 - existingGraphemes - graphemeReserve))
                          block with
                | Some shortened ->
                    let shortenedWords = Regex.Matches(previewText shortened, @"\S+").Count
                    let shortenedGraphemes =
                        Seq.append selected [ shortened ]
                        |> Seq.toList
                        |> previewTextMetrics
                        |> StringInfo
                        |> fun text -> text.LengthInTextElements
                    if wordTotal + shortenedWords <= 120
                       && shortenedGraphemes <= 800
                       && textBlocks + 1 <= 6 then
                        selected.Add(shortened)
                        wordTotal <- wordTotal + shortenedWords
                        textBlocks <- textBlocks + 1
                        more <- true
                    else
                        stopped <- true
                        more <- true
                | None ->
                    let remainingWords = max 0 (120 - wordTotal)
                    let remainingGraphemes =
                        max 0 (800 - existingGraphemes - (if selected.Count > 0 then 1 else 0))
                    match compactParagraph remainingWords remainingGraphemes block with
                    | Some shortened ->
                        let shortenedWords = Regex.Matches(previewText shortened, @"\S+").Count
                        let shortenedGraphemes =
                            Seq.append selected [ shortened ]
                            |> Seq.toList
                            |> previewTextMetrics
                            |> StringInfo
                            |> fun text -> text.LengthInTextElements
                        if wordTotal + shortenedWords <= 120
                           && shortenedGraphemes <= 800
                           && textBlocks + 1 <= 6 then
                            selected.Add(shortened)
                            more <- true
                        stopped <- true
                        more <- true
                    | None ->
                        stopped <- true
                        more <- true
            index <- index + 1
    if selected.Count < blocks.Length then more <- true
    selected |> Seq.toList, more, images

let private visibleBlocks (markdown: string) =
    let html =
        markdown
        |> ASTParsing.stripFrontMatter
        |> MarkdownService.convertMdToCardHtml
    previewBlocksFromHtml html

let private containsVisibleContent (blocks: BrowsePreviewBlock list) (hasUnsupportedContent: bool) =
    hasUnsupportedContent
    || not (String.IsNullOrWhiteSpace(previewTextMetrics blocks))
    || (blocks |> List.exists (fun block -> previewImageCount block > 0))

let private continuationFor (item: UnifiedFeedItem) (hasMore: bool) =
    if item.ContentType = ContentTypes.AlbumCollection then
        Some ViewAlbum
    elif not hasMore then
        None
    elif item.ContentType = ContentTypes.Reviews then
        Some ReadFullReview
    elif item.ContentType = ContentTypes.Notes then
        Some ReadFullNote
    elif item.ResponseType.IsSome && item.ContentType <> ContentTypes.Bookmarks then
        Some ContinueReading
    elif item.ContentType = ContentTypes.Media
         && (item.MediaData |> Option.exists (fun media -> media.ObjectType = "Video")) then
        Some WatchVideo
    elif item.ContentType = ContentTypes.Media then
        Some ViewGallery
    elif item.ContentType = ContentTypes.Posts then
        Some ReadPost
    else
        Some ContinueReading

let private richConversationalPreview
    (source: string)
    (description: string option)
    =
    let source = if isNull source then "" else source
    let marker = markerPattern.Match(source)
    let bodyMarkdown =
        if marker.Success then source.Substring(0, marker.Index)
        else source
    let bodyBlocks, bodyUnsupported = visibleBlocks bodyMarkdown
    let candidateMarkdown, candidateOrigin =
        match description with
        | Some value when not (String.IsNullOrWhiteSpace(value)) -> value, AuthoredDescription
        | _ when marker.Success -> bodyMarkdown, AuthoredMarker
        | _ -> bodyMarkdown, OpeningProse
    let candidateBlocks, candidateUnsupported =
        if String.Equals(candidateMarkdown, bodyMarkdown, StringComparison.Ordinal) then
            bodyBlocks, bodyUnsupported
        else
            visibleBlocks candidateMarkdown
    let selected, truncated, _ = takeConversationalPreview candidateBlocks
    let candidateText = previewTextMetrics candidateBlocks
    let bodyText = previewTextMetrics bodyBlocks
    let hasMarkedRemainder =
        if not marker.Success then false
        else
            let remainder = source.Substring(marker.Index + marker.Length)
            let remainderBlocks, remainderUnsupported = visibleBlocks remainder
            containsVisibleContent remainderBlocks remainderUnsupported
    let descriptionDiffers =
        if candidateOrigin = AuthoredDescription then
            bodyText <> candidateText
            || (bodyBlocks |> List.sumBy previewImageCount)
               > (candidateBlocks |> List.sumBy previewImageCount)
            || bodyUnsupported
        else false
    let hasMore =
        truncated
        || candidateUnsupported
        || hasMarkedRemainder
        || descriptionDiffers
    let text = previewTextMetrics selected
    let origin =
        if String.IsNullOrWhiteSpace(text) then NoExcerpt
        else candidateOrigin
    let preview =
        if List.isEmpty selected then None
        else Some selected
    text, origin, preview, hasMore

let private hasMoreNonConversational
    (source: string)
    (description: string option)
    (excerptText: string)
    (hasRenderedMedia: bool)
    =
    let source = if isNull source then "" else source
    let marker = markerPattern.Match(source)
    let body = if marker.Success then source.Substring(0, marker.Index) else source
    let bodyBlocks, bodyUnsupported = visibleBlocks body
    let excerptBlocks, excerptUnsupported =
        match description with
        | Some text when not (String.IsNullOrWhiteSpace(text)) -> visibleBlocks text
        | _ -> [], false
    let selectedText =
        match description with
        | Some text when not (String.IsNullOrWhiteSpace(text)) -> previewTextMetrics excerptBlocks
        | _ -> normalizeWhitespace excerptText
    let bodyText =
        proseParagraphs body false
        |> fst
        |> String.concat " "
        |> normalizeWhitespace
    let selectedImages = excerptBlocks |> List.sumBy previewImageCount
    let bodyImages = bodyBlocks |> List.sumBy previewImageCount
    let markedRemainder =
        if not marker.Success then false
        else
            let remainder = source.Substring(marker.Index + marker.Length)
            let remainderBlocks, remainderUnsupported = visibleBlocks remainder
            containsVisibleContent remainderBlocks remainderUnsupported
    let moreText =
        match description with
        | Some text when not (String.IsNullOrWhiteSpace(text)) ->
            bodyText <> selectedText
        | _ ->
            if String.IsNullOrWhiteSpace(selectedText) then
                not (String.IsNullOrWhiteSpace(bodyText))
            else
                let normalizedBody = normalizeWhitespace bodyText
                let isPrefix =
                    normalizedBody.StartsWith(selectedText, StringComparison.OrdinalIgnoreCase)
                isPrefix && wordCount normalizedBody > wordCount selectedText
    markedRemainder
    ||     (bodyUnsupported && not hasRenderedMedia)
    || excerptUnsupported
    || bodyImages > selectedImages
    || moreText

let private typePresentation (contentType: string) (rsvpStatus: string option) =
    match contentType with
    | value when value = ContentTypes.Posts -> "Blog Post", "✎"
    | value when value = ContentTypes.Notes -> "Note", "🗒︎"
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

let private videoIdPattern =
    Regex(@"^[A-Za-z0-9_-]{11}$", RegexOptions.Compiled)

let private videoIdFromTargetUrl (value: string) =
    match Uri.TryCreate(value, UriKind.Absolute) with
    | true, uri
        when (uri.Scheme = Uri.UriSchemeHttp || uri.Scheme = Uri.UriSchemeHttps)
             && String.IsNullOrEmpty(uri.UserInfo)
             && uri.IsDefaultPort ->
        let segments =
            uri.AbsolutePath.Trim('/')
                .Split([| '/' |], StringSplitOptions.RemoveEmptyEntries)
        let videoId =
            match uri.Host.ToLowerInvariant(), segments with
            | ("youtube.com" | "www.youtube.com"), [| "watch" |] ->
                uri.Query.TrimStart('?')
                    .Split([| '&' |], StringSplitOptions.RemoveEmptyEntries)
                |> Array.choose (fun parameter ->
                    let parts = parameter.Split([| '=' |], 2, StringSplitOptions.None)
                    if Uri.UnescapeDataString(parts.[0].Replace("+", " ")) = "v" then
                        Some (
                            if parts.Length = 2 then
                                Uri.UnescapeDataString(parts.[1].Replace("+", " "))
                            else
                                ""
                        )
                    else
                        None)
                |> fun values -> if values.Length = 1 then Some values.[0] else None
            | "youtu.be", [| id |] -> Some id
            | _ -> None
        videoId |> Option.filter (fun id -> videoIdPattern.IsMatch(id))
    | _ -> None

let private thumbnailUrlForVideo (videoId: string) (value: string) =
    match Uri.TryCreate(value, UriKind.Absolute) with
    | true, uri
        when (uri.Scheme = Uri.UriSchemeHttp || uri.Scheme = Uri.UriSchemeHttps)
             && (uri.Host.Equals("img.youtube.com", StringComparison.OrdinalIgnoreCase)
                 || uri.Host.Equals("i.ytimg.com", StringComparison.OrdinalIgnoreCase))
             && String.IsNullOrEmpty(uri.UserInfo)
             && uri.IsDefaultPort ->
        match uri.AbsolutePath.Trim('/').Split([| '/' |], StringSplitOptions.RemoveEmptyEntries) with
        | [| "vi"; imageVideoId; filename |]
            when imageVideoId = videoId
                 && Set.contains
                     (System.IO.Path.GetExtension(filename).ToLowerInvariant())
                     (set [ ".jpg"; ".jpeg"; ".png"; ".webp" ]) ->
            let secureUri = UriBuilder(uri)
            secureUri.Scheme <- Uri.UriSchemeHttps
            secureUri.Port <- -1
            Some secureUri.Uri.AbsoluteUri
        | _ -> None
    | _ -> None

let private authoredYouTubeThumbnailAndPreviewSource
    (targetUrl: string option)
    (sourceMarkdown: string option)
    (isResponse: bool)
    =
    match targetUrl, sourceMarkdown with
    | Some target, Some source when isResponse && not (String.IsNullOrWhiteSpace(source)) ->
        match videoIdFromTargetUrl target with
        | None -> None
        | Some videoId ->
            let body = ASTParsing.stripFrontMatter source
            let document = ASTParsing.parseMarkdownAst body
            let links : seq<LinkInline> =
                Markdig.Syntax.MarkdownObjectExtensions.Descendants<LinkInline>(
                    document :> MarkdownObject
                )
            links
            |> Seq.tryPick (fun (imageLink: LinkInline) ->
                if not imageLink.IsImage then
                    None
                else
                    match imageLink.Parent with
                    | :? LinkInline as targetLink when not targetLink.IsImage ->
                        match videoIdFromTargetUrl targetLink.Url with
                        | Some linkedVideoId when linkedVideoId = videoId ->
                            thumbnailUrlForVideo videoId imageLink.Url
                            |> Option.bind (fun thumbnailUrl ->
                                let imageIsOnlyLinkContent =
                                    Object.ReferenceEquals(targetLink.FirstChild, imageLink)
                                    && isNull imageLink.NextSibling
                                let hasAuthoredLinkText =
                                    targetLink
                                    |> Seq.cast<Inline>
                                    |> Seq.map inlineText
                                    |> String.concat ""
                                    |> normalizeWhitespace
                                    |> String.IsNullOrWhiteSpace
                                    |> not
                                let imageStart = imageLink.Span.Start
                                let imageEndExclusive = imageLink.Span.End + 1
                                let start = targetLink.Span.Start
                                let endExclusive = targetLink.Span.End + 1
                                if not imageIsOnlyLinkContent then
                                    if imageStart >= 0
                                       && imageEndExclusive > imageStart
                                       && imageEndExclusive <= body.Length then
                                        Some(
                                            thumbnailUrl,
                                            body.Remove(imageStart, imageEndExclusive - imageStart),
                                            hasAuthoredLinkText
                                        )
                                    else
                                        Some(thumbnailUrl, body, hasAuthoredLinkText)
                                elif start >= 0
                                     && endExclusive > start
                                     && endExclusive <= body.Length then
                                    Some(thumbnailUrl, body.Remove(start, endExclusive - start), false)
                                else
                                    None)
                        | _ -> None
                    | _ -> None)
    | _ -> None

let private displayDate (value: string) =
    match DateTimeOffset.TryParse(
              value,
              CultureInfo.InvariantCulture,
              DateTimeStyles.AllowWhiteSpaces) with
    | true, parsed -> parsed.ToString("MMM dd, yyyy", CultureInfo.InvariantCulture)
    | false, _ -> value

let project (item: UnifiedFeedItem) (isPinned: bool) =
    let contentSource = item.SourceMarkdown |> Option.defaultValue item.Content
    let youTubeThumbnail, source, thumbnailContinuation =
        match
            authoredYouTubeThumbnailAndPreviewSource
                item.TargetUrl
                item.SourceMarkdown
                (item.ResponseType.IsSome || item.ContentType = ContentTypes.Bookmarks)
        with
        | Some(thumbnail, previewSource, preserveContinuation) ->
            Some thumbnail, previewSource, preserveContinuation
        | None -> None, contentSource, false
    let excerptDescription =
        match item.ContentType, item.MediaData, item.AuthoredDescription with
        | contentType, Some media, Some description
            when contentType = ContentTypes.Media
                 && media.ObjectType = "Video"
                 && (media.Caption
                     |> Option.exists (fun caption ->
                        String.Equals(
                            caption.Trim(),
                            description.Trim(),
                            StringComparison.Ordinal
                        ))) ->
            None
        | _ -> item.AuthoredDescription
    let isConversational =
        item.ContentType = ContentTypes.Notes
        || (item.ResponseType.IsSome && item.ContentType <> ContentTypes.Bookmarks)
    let excerptText, origin, previewBlocks, hasMore =
        if isConversational then
            let text, previewOrigin, preview, more =
                richConversationalPreview source excerptDescription
            text, previewOrigin, preview, more
        else
            let excerptBuilder =
                if item.ResponseType.IsSome then responseExcerpt
                else excerpt
            let text, excerptOrigin = excerptBuilder excerptDescription source
            let mediaIsRendered =
                item.MediaData
                |> Option.exists (fun media -> safePreviewLink media.MediaUrl)
            let more =
                hasMoreNonConversational
                    source
                    excerptDescription
                    text
                    mediaIsRendered
            text, excerptOrigin, None, more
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
      PreviewBlocks = previewBlocks
      Continuation = continuationFor item (hasMore || thumbnailContinuation)
      Tags = if isNull item.Tags then [||] else item.Tags
      IsPinned = isPinned
      ResponseType = item.ResponseType
      TargetUrl = item.TargetUrl
      RsvpStatus = item.RsvpStatus
      Review = review
      Media = media
      YouTubeThumbnail = youTubeThumbnail }
