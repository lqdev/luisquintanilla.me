// Run after dotnet build.
#r "../bin/Debug/net11.0/PersonalSite.dll"

open System
open System.Globalization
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
          Tags = [||]
          IsPinned = false
          ResponseType = None
          TargetUrl = None
          RsvpStatus = None
          Review = None
          Media = None }
    let html = BrowseViews.renderCardHtml model
    html.Contains("&lt;img src=x onerror=alert(1)&gt; &amp; safe text.")
    && not (html.Contains("<script>alert"))
    && not (html.Contains("class=\"e-content\"")))

check "long sentence and no whitespace fail closed at whole-sentence limit" (
    excerptText None (String.replicate 700 "x") = ""
    && excerptText None (String.replicate 100 "word " + ".") = "")

check "excerpts stay within sentence, word, and character caps" (
    let body =
        [ 1 .. 120 ]
        |> List.map (fun index -> sprintf "word%d" index)
        |> String.concat " "
        |> fun words -> words + "."
    let result = excerptText (Some body) ""
    Regex.Matches(result, @"\S+").Count <= 100
    && StringInfo(result).LengthInTextElements <= 650
    && (result = "" || result.EndsWith(".", StringComparison.Ordinal)))

check "Unicode grapheme safety" (
    let sentence =
        ([ 1 .. 41 ]
         |> List.map (fun index -> if index % 2 = 0 then "café" else "👩🏽‍💻")
         |> String.concat " ") + "."
    let result = excerptText (Some sentence) ""
    result = sentence
    && (result.EndsWith("👩🏽‍💻.", StringComparison.Ordinal)
        || result.EndsWith("café.", StringComparison.Ordinal)))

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
check "full source retained exactly" (
    originalItem.Content = originalContent
    && originalItem.SourceMarkdown = Some originalSource
    && projected.Excerpt = "The original Markdown remains byte-for-byte.")
check "browse markup uses p-summary, not truncated e-content" (
    let html = BrowseViews.renderCardHtml projected
    html.Contains("class=\"p-summary card-content browse-excerpt\"")
    && not (html.Contains("class=\"e-content")))

if failures > 0 then
    printfn "Browse excerpt fixture failures: %d" failures
    exit 1
else
    printfn "All browse excerpt fixtures passed."
