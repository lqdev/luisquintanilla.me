// Run after dotnet build.
#r "../bin/Debug/net11.0/PersonalSite.dll"

open System
open System.Globalization
open System.IO
open System.Text.RegularExpressions
open System.Xml.Linq
open BrowseProjection
open UnifiedFeeds

let mutable failures = 0

let check (name: string) (condition: bool) =
    if condition then
        printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name

let excerptText description markdown =
    BrowseProjection.excerpt description markdown |> fst

let excerptOrigin description markdown =
    BrowseProjection.excerpt description markdown |> snd

check "description priority" (
    let body = "Opening prose is less specific. <!-- more --> Marked prose is also secondary."
    excerptText (Some "The authored description wins.") body = "The authored description wins."
    && excerptOrigin (Some "The authored description wins.") body = BrowseExcerptOrigin.AuthoredDescription)

check "authored marker" (
    let body = "This prose appears before the authored marker. <!-- more --> This prose stays on the detail page."
    excerptText None body = "This prose appears before the authored marker."
    && excerptOrigin None body = BrowseExcerptOrigin.AuthoredMarker)

check "opening prose" (
    let body = "# Duplicated title\n\nFirst opening sentence. Second opening sentence."
    excerptText None body = "First opening sentence. Second opening sentence."
    && excerptOrigin None body = BrowseExcerptOrigin.OpeningProse)

check "headings only" (
    let body = "# Title\n\n## Subtitle\n\n### Detail"
    excerptText None body = ""
    && excerptOrigin None body = BrowseExcerptOrigin.NoExcerpt)

check "code and table skipped" (
    let body = """```fsharp
let unsafe = "not prose."
```

| Column | Value |
| --- | --- |
| x | y |
"""
    excerptText None body = "")

check "custom block skipped" (
    let body = """:::media
- mediaType: image
  url: https://example.test/image.jpg
  alt: Embedded media is not prose
:::

Prose after the custom block remains available."""
    excerptText None body = "Prose after the custom block remains available.")

check "malicious HTML is skipped and safe entities are escaped by the renderer" (
    let description = "&lt;img src=x onerror=alert(1)&gt; &amp; safe text."
    let result = excerptText (Some description) "<script>alert('source')</script>"
    let model =
        { Title = "<script>alert('title')</script>"
          ContentType = ContentTypes.Posts
          TypeLabel = "Blog Post"
          TypeIcon = "✎"
          Date = "2026-01-15 08:00 -05:00"
          DisplayDate = "Jan 15, 2026"
          Url = "/posts/safe/"
          Excerpt = result
          ExcerptOrigin = BrowseExcerptOrigin.AuthoredDescription
          PreviewBlocks = None
          Continuation = None
          Tags = [||]
          IsPinned = false
          ResponseType = None
          TargetUrl = None
          RsvpStatus = None
          Review = None
          Media = None
          YouTubeThumbnail = None }
    let html = BrowseViews.renderCardHtml model
    html.Contains("&lt;img src=x onerror=alert(1)&gt; &amp; safe text.")
    && not (html.Contains("<script>alert"))
    && not (html.Contains("class=\"e-content\"")))

check "long sentence and no whitespace fail closed at whole-sentence limit" (
    excerptText None (String.replicate 700 "x") = ""
    && excerptText None (String.replicate 100 "word " + ".") = "")

let sentenceOf count word = String.replicate (count - 1) (word + " ") + word + "."

check "a sentence that would pass the word limit is left out whole" (
    let first = sentenceOf 30 "word"
    excerptText (Some(first + " " + sentenceOf 90 "word")) "" = first)

check "a sentence that would pass the character limit is left out whole" (
    let first = sentenceOf 8 "abcdefghijklmnopqrstuvwxyz"
    excerptText (Some(first + " " + sentenceOf 30 "abcdefghijklmnopqrstuvwxyz")) "" = first)

check "a family emoji counts as one character, not eleven" (
    let sentence = sentenceOf 70 "\U0001F468\u200D\U0001F469\u200D\U0001F467\u200D\U0001F466"
    excerptText (Some sentence) "" = sentence)

let originalContent = "<p>The original rendered content remains byte-for-byte.</p>"
let originalSource = """---
title: Source retention
---

The original Markdown remains byte-for-byte.
"""
let originalItem : UnifiedFeedItem =
    { Title = "Source retention"
      Content = originalContent
      Url = "https://example.test/posts/source-retention"
      Date = "2026-01-15 08:00 -05:00"
      ContentType = ContentTypes.Posts
      Tags = [| "tests" |]
      RssXml = XElement(XName.Get "item", XElement(XName.Get "link", "https://example.test/posts/source-retention"))
      ResponseType = None
      TargetUrl = None
      UpdatedDate = None
      RsvpStatus = None
      ReviewData = None
      MediaData = None
      BodyHtml = lazy originalContent
      AuthoredDescription = None
      SourceMarkdown = Some originalSource }

let projected = BrowseProjection.project originalItem false
check "a complete short post does not receive a continuation" (
    projected.Continuation.IsNone)

let longPostSource =
    sentenceOf 40 "postfirst"
    + " "
    + sentenceOf 40 "postsecond"
let longPost =
    BrowseProjection.project
        { originalItem with
            Content = longPostSource
            SourceMarkdown = Some longPostSource }
        false
check "a post with additional authored prose receives a continuation" (
    longPost.Continuation.IsSome
    && longPost.Excerpt.Contains("postfirst")
    && not (longPost.Excerpt.Contains("postsecond")))

let quotedResponseSource =
    "> A thoughtful quote begins here.\n\n> Another observation follows.\n\n> A final note closes the thought.\n\nMy response adds context after the quote."
let quotedResponse =
    BrowseProjection.project
        { originalItem with
            Title = "Ryan Barrett"
            Content = quotedResponseSource
            Url = "https://example.test/responses/ryan-barrett-vive-les-quotes-2026-12-09"
            ContentType = ContentTypes.Responses
            ResponseType = Some ContentTypes.Reply
            SourceMarkdown = Some quotedResponseSource }
        false
let quotedResponseHtml = BrowseViews.renderCardHtml quotedResponse
check "response excerpt retains blockquotes and the author's context in order" (
    let passages =
        [ "A thoughtful quote begins here."
          "Another observation follows."
          "A final note closes the thought."
          "My response adds context after the quote." ]
    let mutable previous = -1
    let passagesAppearInOrder =
        passages
        |> List.forall (fun passage ->
            let current = quotedResponse.Excerpt.IndexOf(passage, StringComparison.Ordinal)
            let appearsAfterPrevious = current > previous
            if appearsAfterPrevious then previous <- current
            appearsAfterPrevious)
    passagesAppearInOrder
    && quotedResponseHtml.Contains("<blockquote")
    && (quotedResponse.PreviewBlocks
        |> Option.exists (List.exists (function PreviewQuote _ -> true | _ -> false)))
    && Regex.Matches(quotedResponse.Excerpt, @"\S+").Count <= 120
    && StringInfo(quotedResponse.Excerpt).LengthInTextElements <= 800)

check "a complete short response has no continuation" (
    quotedResponse.Continuation.IsNone)

let oversizedQuote =
    let quote =
        [ 1 .. 140 ]
        |> List.map (fun index -> sprintf "quoted%d" index)
        |> String.concat " "
    let markdown = "> " + quote + "\n\nA short reply stays outside the quotation."
    BrowseProjection.project
        { originalItem with
            Title = "Long quote with reply"
            ContentType = ContentTypes.Responses
            ResponseType = Some ContentTypes.Reply
            Content = markdown
            SourceMarkdown = Some markdown }
        false
let oversizedQuoteHtml = BrowseViews.renderCardHtml oversizedQuote
check "long quoted text is shortened without losing the author's separate reply" (
    let quoteEnd = oversizedQuoteHtml.IndexOf("</blockquote>", StringComparison.Ordinal)
    let replyPosition =
        oversizedQuoteHtml.IndexOf("A short reply stays outside the quotation.", StringComparison.Ordinal)
    quoteEnd >= 0
    && replyPosition > quoteEnd
    && oversizedQuote.Excerpt.Contains("…", StringComparison.Ordinal)
    && Regex.Matches(oversizedQuote.Excerpt, @"\S+").Count <= 120)

let manyParagraphNote =
    [ 1 .. 8 ]
    |> List.map (fun index -> sprintf "Paragraph %d stays visible." index)
    |> String.concat "\n\n"
let boundedBlocks =
    BrowseProjection.project
        { originalItem with
            ContentType = ContentTypes.Notes
            Content = manyParagraphNote
            SourceMarkdown = Some manyParagraphNote }
        false
check "conversational previews retain at most six text blocks" (
    boundedBlocks.PreviewBlocks
    |> Option.exists (fun blocks ->
        blocks
        |> List.sumBy (function PreviewParagraph _ | PreviewHeading _ -> 1 | _ -> 0)
        |> fun count -> count = 6)
    && boundedBlocks.Continuation.IsSome)

check "browse markup uses p-summary, not truncated e-content" (
    let html = BrowseViews.renderCardHtml projected
    html.Contains("class=\"p-summary card-content browse-excerpt\"")
    && not (html.Contains("class=\"e-content")))

let reviewModel =
    { projected with
        Title = "Shelter review"
        ContentType = ContentTypes.Reviews
        Review =
            Some
                { ItemName = "Shelter"
                  ItemType = "Movie"
                  Rating = 4.5
                  Scale = 5.0
                  CoverUrl = Some "https://images.example.test/shelter.jpg"
                  Author = Some "Reviewer" } }
let reviewHtml = BrowseViews.renderCardHtml reviewModel
let completeReview =
    BrowseProjection.project
        { originalItem with
            ContentType = ContentTypes.Reviews
            Content = "A complete review summary."
            SourceMarkdown = Some "A complete review summary." }
        false
let reviewWithAdditionalProse =
    BrowseProjection.project
        { originalItem with
            ContentType = ContentTypes.Reviews
            Content = longPostSource
            SourceMarkdown = Some longPostSource }
        false
check "review continuation appears only when the review has additional prose" (
    completeReview.Continuation.IsNone
    && reviewWithAdditionalProse.Continuation = Some ReadFullReview)

check "review cover, title, rating and excerpt share the metadata layout" (
    let imageIndex = reviewHtml.IndexOf("browse-review-cover", StringComparison.Ordinal)
    let titleIndex = reviewHtml.IndexOf("class=\"p-name card-title\"", StringComparison.Ordinal)
    let ratingIndex = reviewHtml.IndexOf("4.5/5.0", StringComparison.Ordinal)
    let excerptIndex = reviewHtml.IndexOf("class=\"p-summary card-content browse-excerpt\"", StringComparison.Ordinal)
    reviewHtml.Contains("browse-review-metadata has-cover")
    && imageIndex >= 0
    && imageIndex < titleIndex
    && titleIndex < ratingIndex
    && ratingIndex < excerptIndex
    && Regex.Matches(reviewHtml, "class=\"p-name card-title\"").Count = 1)

check "missing or unsafe review covers leave full-width readable text" (
    let missing =
        BrowseViews.renderCardHtml
            { reviewModel with Review = reviewModel.Review |> Option.map (fun review -> { review with CoverUrl = None }) }
    let unsafe =
        BrowseViews.renderCardHtml
            { reviewModel with Review = reviewModel.Review |> Option.map (fun review -> { review with CoverUrl = Some "javascript:alert(1)" }) }
    not (missing.Contains("browse-review-metadata has-cover"))
    && not (missing.Contains("browse-review-cover"))
    && missing.Contains("Shelter review")
    && not (unsafe.Contains("javascript:"))
    && not (unsafe.Contains("browse-review-metadata has-cover")))

let youtubeTarget = "https://youtube.com/watch?v=MYyyhAhHgT8&si=HSX11qIqKyh9SR5E"
let youtubeThumbnail = "http://img.youtube.com/vi/MYyyhAhHgT8/0.jpg"
let youtubeMarkdown =
    sprintf
        """---
targeturl: "%s"
---

[![Metro](%s)](%s "Metro")
"""
        youtubeTarget
        youtubeThumbnail
        youtubeTarget

let youtubeItem =
    { originalItem with
        Title = "Metro: The Documentary"
        ContentType = ContentTypes.Reshare
        ResponseType = Some ContentTypes.Reshare
        TargetUrl = Some youtubeTarget
        SourceMarkdown = Some youtubeMarkdown
        Content = youtubeMarkdown }
let youtubeProjected = BrowseProjection.project youtubeItem false
let youtubeHtml = BrowseViews.renderCardHtml youtubeProjected

check "authored YouTube thumbnail is upgraded and kept on its target link" (
    youtubeProjected.YouTubeThumbnail = Some "https://img.youtube.com/vi/MYyyhAhHgT8/0.jpg"
    && youtubeHtml.Contains("referrerpolicy=\"no-referrer\"")
    && youtubeHtml.Contains("loading=\"lazy\"")
    && youtubeHtml.Contains("href=\"https://youtube.com/watch?v=MYyyhAhHgT8&amp;si=HSX11qIqKyh9SR5E\"")
    && not (youtubeHtml.Contains("&amp;amp;"))
    && not (youtubeHtml.Contains("<video")))

check "a complete thumbnail-only response has no continuation" (
    youtubeProjected.Continuation.IsNone
    && not (youtubeHtml.Contains("browse-continuation")))

let youtubeBookmark =
    BrowseProjection.project
        { youtubeItem with
            ContentType = ContentTypes.Bookmarks
            ResponseType = Some ContentTypes.Bookmark }
        false
check "a complete thumbnail-only bookmark has no continuation" (
    youtubeBookmark.YouTubeThumbnail.IsSome
    && youtubeBookmark.Continuation.IsNone)

let youtubeMarkdownWithAuthoredLinkText =
    sprintf
        """---
targeturl: "%s"
---

[My explanation. ![Metro](%s)](%s "Metro")
"""
        youtubeTarget
        youtubeThumbnail
        youtubeTarget
let youtubeWithAuthoredLinkText =
    BrowseProjection.project
        { youtubeItem with
            SourceMarkdown = Some youtubeMarkdownWithAuthoredLinkText
            Content = youtubeMarkdownWithAuthoredLinkText }
        false
let youtubeWithAuthoredLinkTextHtml = BrowseViews.renderCardHtml youtubeWithAuthoredLinkText
check "mixed text and thumbnail links retain authored text and continuation" (
    youtubeWithAuthoredLinkText.YouTubeThumbnail.IsSome
    && youtubeWithAuthoredLinkText.Excerpt.Contains("My explanation.")
    && youtubeWithAuthoredLinkText.Continuation.IsSome
    && youtubeWithAuthoredLinkTextHtml.Contains("browse-continuation"))

let completeYoutubeProse =
    BrowseProjection.project
        { youtubeItem with
            SourceMarkdown =
                Some(youtubeMarkdown + "\nThe author adds two complete paragraphs.\n\nA second thought follows.")
            Content =
                youtubeMarkdown + "\nThe author adds two complete paragraphs.\n\nA second thought follows." }
        false
let completeYoutubeProseHtml = BrowseViews.renderCardHtml completeYoutubeProse
check "a valid thumbnail does not hide complete authored paragraphs" (
    completeYoutubeProse.Excerpt.Contains("The author adds two complete paragraphs.")
    && completeYoutubeProse.Excerpt.Contains("A second thought follows.")
    && completeYoutubeProse.Continuation.IsNone
    && not (completeYoutubeProseHtml.Contains("browse-continuation")))

let longYoutubeProse =
    [ 1 .. 130 ]
    |> List.map (fun index -> sprintf "authored%d" index)
    |> String.concat " "
let youtubeWithLongProse =
    BrowseProjection.project
        { youtubeItem with
            SourceMarkdown = Some(youtubeMarkdown + "\n" + longYoutubeProse)
            Content = youtubeMarkdown + "\n" + longYoutubeProse }
        false
let youtubeWithLongProseHtml = BrowseViews.renderCardHtml youtubeWithLongProse
check "a valid thumbnail does not suppress continuation for truncated authored prose" (
    youtubeWithLongProse.Excerpt.Contains("authored1")
    && youtubeWithLongProse.Continuation.IsSome
    && youtubeWithLongProseHtml.Contains("browse-continuation"))

check "bare YouTube target remains a link without a generated preview" (
    let bare =
        { youtubeItem with
            SourceMarkdown =
                Some
                    ("---\ntargeturl: \""
                     + youtubeTarget
                     + "\"\n---\n\nA bare target.") }
    let projectedBare = BrowseProjection.project bare false
    let html = BrowseViews.renderCardHtml projectedBare
    projectedBare.YouTubeThumbnail.IsNone
    && html.Contains("href=\"" + youtubeTarget.Replace("&", "&amp;") + "\"")
    && not (html.Contains("&amp;amp;"))
    && not (html.Contains("browse-youtube-thumbnail")))

check "thumbnail is rejected when its video id does not match" (
    let mismatched =
        youtubeMarkdown.Replace(
            youtubeThumbnail,
            "https://img.youtube.com/vi/AAAAAAAAAAA/0.jpg"
        )
    let projectedMismatch =
        BrowseProjection.project { youtubeItem with SourceMarkdown = Some mismatched } false
    projectedMismatch.YouTubeThumbnail.IsNone
    && projectedMismatch.Continuation.IsSome)

check "thumbnail is rejected from an untrusted image host" (
    let untrusted =
        youtubeMarkdown.Replace(
            youtubeThumbnail,
            "https://evil.example/vi/MYyyhAhHgT8/0.jpg"
        )
    let projectedUntrusted =
        BrowseProjection.project { youtubeItem with SourceMarkdown = Some untrusted } false
    projectedUntrusted.YouTubeThumbnail.IsNone
    && projectedUntrusted.Continuation.IsSome)

check "playlist and duplicate video-id targets never receive thumbnails" (
    let playlist =
        { youtubeItem with
            TargetUrl = Some "https://youtube.com/playlist?list=PL1234567890"
            SourceMarkdown =
                Some
                    (youtubeMarkdown.Replace(
                        youtubeTarget,
                        "https://youtube.com/playlist?list=PL1234567890"
                    )) }
    let duplicate =
        { youtubeItem with
            TargetUrl = Some "https://youtube.com/watch?v=MYyyhAhHgT8&v=AAAAAAAAAAA"
            SourceMarkdown =
                Some
                    (youtubeMarkdown.Replace(
                        youtubeTarget,
                        "https://youtube.com/watch?v=MYyyhAhHgT8&v=AAAAAAAAAAA"
                    )) }
    (BrowseProjection.project playlist false).YouTubeThumbnail.IsNone
    && (BrowseProjection.project duplicate false).YouTubeThumbnail.IsNone)

let videoMarkdown =
    """---
title: Heroes by Flying Lotus Video
post_type: media
---

:::media
- url: "https://cdn.lqdev.tech/files/videos/heroes-video-silent.mp4"
  mediaType: "video"
  aspectRatio: "landscape"
  caption: "heroes-video-silent.mp4"
:::media

I'd been wanting to create this video for a long time.
"""
let videoItem =
    { originalItem with
        Title = "Heroes by Flying Lotus Video"
        ContentType = ContentTypes.Media
        Url = "https://example.test/media/heroes/"
        Content = videoMarkdown
        MediaData = MediaExtractor.extractPrimaryMedia videoMarkdown
        AuthoredDescription = Some "heroes-video-silent.mp4"
        SourceMarkdown = Some videoMarkdown }
let videoProjected = BrowseProjection.project videoItem false
let videoHtml = BrowseViews.renderCardHtml videoProjected

check "video feed summary uses the authored prose rather than its filename caption" (
    videoProjected.Excerpt = "I'd been wanting to create this video for a long time."
    && videoProjected.ExcerptOrigin = BrowseExcerptOrigin.OpeningProse
    && videoProjected.Continuation.IsNone)

let noteItem =
    { originalItem with
        Title = "Illustrated note"
        ContentType = ContentTypes.Notes
        Content = "First paragraph.\n\n![Descriptive still](/assets/images/redesign/hero-galaxy-still.avif)\n\nFinal thought."
        SourceMarkdown =
            Some "First paragraph.\n\n![Descriptive still](/assets/images/redesign/hero-galaxy-still.avif)\n\nFinal thought." }
let noteProjected = BrowseProjection.project noteItem false
let noteHtml = BrowseViews.renderCardHtml noteProjected
check "note preview keeps one safe image between its surrounding paragraphs" (
    noteHtml.IndexOf("First paragraph.", StringComparison.Ordinal)
        < noteHtml.IndexOf("hero-galaxy-still.avif", StringComparison.Ordinal)
    && noteHtml.IndexOf("hero-galaxy-still.avif", StringComparison.Ordinal)
        < noteHtml.IndexOf("Final thought.", StringComparison.Ordinal)
    && Regex.Matches(noteHtml, "class=\"browse-preview-image\"").Count = 1
    && noteHtml.Contains("alt=\"Descriptive still\"")
    && noteHtml.Contains("referrerpolicy=\"no-referrer\""))

let unsafeImageNote =
    { noteItem with
        Content = "Opening.\n\n![Unsafe](https://evil.example/unsafe.jpg)\n\nHidden after unsafe image."
        SourceMarkdown = Some "Opening.\n\n![Unsafe](https://evil.example/unsafe.jpg)\n\nHidden after unsafe image." }
let unsafeImageModel = BrowseProjection.project unsafeImageNote false
let unsafeImageHtml = BrowseViews.renderCardHtml unsafeImageModel
check "untrusted note images stop the preview and show a contextual reading link" (
    not (unsafeImageHtml.Contains("evil.example"))
    && unsafeImageHtml.Contains("browse-continuation")
    && unsafeImageHtml.Contains("Read full note"))

let completeNote =
    { noteItem with
        Content = "A complete short note."
        SourceMarkdown = Some "A complete short note." }
let completeNoteHtml =
    BrowseProjection.project completeNote false
    |> BrowseViews.renderCardHtml
check "complete short notes do not receive a redundant continuation link" (
    not (completeNoteHtml.Contains("browse-continuation")))

let longNoteText =
    [ 1 .. 130 ]
    |> List.map (fun index -> sprintf "note%d" index)
    |> String.concat " "
let longNote =
    { noteItem with
        Content = longNoteText
        SourceMarkdown = Some longNoteText }
let longNoteModel = BrowseProjection.project longNote false
let longNoteHtml = BrowseViews.renderCardHtml longNoteModel
check "long notes receive an in-body continuation link instead of a toolbar action" (
    longNoteHtml.Contains("browse-continuation")
    && longNoteHtml.Contains("Read full note")
    && longNoteModel.Excerpt.Length > 0
    && StringInfo(longNoteModel.Excerpt).LengthInTextElements <= 800
    && Regex.Matches(longNoteModel.Excerpt, @"\S+").Count <= 120
    && longNoteModel.Excerpt.EndsWith("…", StringComparison.Ordinal)
    && not (longNoteHtml.Contains("continue-action-btn")))

check "media card offers one native inline player, source caption and post summary" (
    let titleIndex = videoHtml.IndexOf("class=\"p-name card-title\"", StringComparison.Ordinal)
    let playerIndex = videoHtml.IndexOf("<video", StringComparison.Ordinal)
    let captionIndex = videoHtml.IndexOf("<figcaption", StringComparison.Ordinal)
    let summaryIndex = videoHtml.IndexOf("class=\"p-summary card-content browse-excerpt\"", StringComparison.Ordinal)
    titleIndex >= 0
    && titleIndex < playerIndex
    && playerIndex < captionIndex
    && captionIndex < summaryIndex
    && Regex.Matches(videoHtml, "<video\\b").Count = 1
    && videoHtml.Contains("controls=\"controls\"")
    && videoHtml.Contains("playsinline=\"playsinline\"")
    && videoHtml.Contains("preload=\"none\"")
    && videoHtml.Contains("href=\"https://cdn.lqdev.tech/files/videos/heroes-video-silent.mp4\""))

if failures > 0 then
    printfn "Browse excerpt fixture failures: %d" failures
    exit 1
else
    printfn "All browse excerpt fixtures passed."
