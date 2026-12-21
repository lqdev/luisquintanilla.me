#r "../bin/Debug/net11.0/PersonalSite.dll"
#r "../bin/Debug/net11.0/Giraffe.ViewEngine.dll"

open System
open System.Text.Json
open System.Text.RegularExpressions
open Domain
open Giraffe.ViewEngine

let fail message =
    failwithf "content-detail regression: %s" message

let assertContains (needle: string) (haystack: string) =
    if not (haystack.Contains(needle, StringComparison.Ordinal)) then
        fail $"expected output to contain {needle}"

let assertNotContains (needle: string) (haystack: string) =
    if haystack.Contains(needle, StringComparison.Ordinal) then
        fail $"expected output not to contain {needle}"

let metadata cover = {
    Title = "Synthetic review"
    PublishedDate = "2026-01-15 08:00 -05:00"
    Tags = [| "testing" |]
    Author = ""
    Isbn = ""
    Cover = cover
    Source = ""
    Rating = 4.0
    DatePublished = ""
}

let review cover fileName = {
    FileName = fileName
    Metadata = metadata cover
    Content = "<p>Full authored review body.</p>"
    MarkdownSource = Some "Full authored review body."
    ItemType = "book"
    AdditionalFields = Map.empty
}

let render node =
    RenderView.AsString.xmlNode node

let responseJsonLd (html: string) =
    let matchResult =
        Regex.Match(html, "<script type=\"application/ld\\+json\">(.*?)</script>", RegexOptions.Singleline)
    if not matchResult.Success then
        fail "expected response detail JSON-LD"
    JsonDocument.Parse(matchResult.Groups[1].Value)

let reviewWithCover =
    ContentViews.reviewPostView (review "https://cdn.example.test/cover.jpg" "review-with-cover")
    |> render

let reviewWithoutCover =
    ContentViews.reviewPostView (review "" "review-without-cover")
    |> render

assertContains "review-card-media" reviewWithCover
assertContains "cdn.example.test/cover.jpg" reviewWithCover
assertNotContains "review-card-media" reviewWithoutCover
assertNotContains "book-placeholder" reviewWithoutCover

let browseToolbar =
    ComponentViews.postToolbar ComponentViews.PostToolbarContext.Browse "/posts/action-test/"
    |> render

let detailToolbar =
    ComponentViews.postToolbar ComponentViews.PostToolbarContext.Detail "/posts/action-test/"
    |> render

assertNotContains "continue-action-btn" browseToolbar
assertNotContains "continue-action-btn" detailToolbar
assertNotContains ">View<" detailToolbar
assertContains "copy-permalink-btn" browseToolbar
assertContains "web-share-btn" browseToolbar
assertContains "respond-action-btn" browseToolbar
assertContains "qr-code-disclosure" browseToolbar
assertContains "respond-action-btn" detailToolbar
assertContains "qr-code-disclosure" detailToolbar
assertContains "post-action-controls" detailToolbar

for (responseType, rsvpStatus) in [
    ("reply", None)
    ("reshare", None)
    ("star", None)
    ("rsvp", Some "yes")
] do
    let detail =
        LayoutViews.responsePostView
            "responses"
            "Synthetic response"
            "<p>Full authored response body.</p>"
            "2026-01-15 08:00 -05:00"
            $"response-{responseType}"
            "https://example.test/source"
            [| "testing" |]
            (Some 1)
            responseType
            rsvpStatus
        |> render

    assertContains $"content-detail--{responseType}" detail
    assertContains "e-content post-content" detail
    assertContains "content-actions-toolbar" detail
    assertContains "aria-label=\"Respond\"" detail

let bookmarkDetail =
    LayoutViews.responsePostView
        "bookmarks"
        "Synthetic bookmark"
        "<p>Full authored bookmark body.</p>"
        "2026-01-15 08:00 -05:00"
        "bookmark-fixture"
        "https://example.test/article"
        [| "testing" |]
        (Some 1)
        "bookmark"
        None
    |> render

assertContains "content-detail--bookmark" bookmarkDetail
assertContains "href=\"/bookmarks/bookmark-fixture/\"" bookmarkDetail
assertContains "data-url=\"/bookmarks/bookmark-fixture/\"" bookmarkDetail
assertContains "assets/images/qr/bookmarks/bookmark-fixture.svg" bookmarkDetail
assertContains "class=\"u-url microformat-hidden\"" bookmarkDetail
assertContains "href=\"/responses/bookmark-fixture/\"" bookmarkDetail

let assertBookmarkSchemaContract (html: string) =
    use bookmarkSchema = responseJsonLd html
    let bookmarkGraph = bookmarkSchema.RootElement.GetProperty("@graph").EnumerateArray() |> Seq.toArray
    let bookmarkPosting =
        bookmarkGraph
        |> Array.find (fun node -> node.GetProperty("@type").GetString() = "SocialMediaPosting")
    let bookmarkBreadcrumbs =
        bookmarkGraph
        |> Array.find (fun node -> node.GetProperty("@type").GetString() = "BreadcrumbList")
        |> fun node -> node.GetProperty("itemListElement").EnumerateArray() |> Seq.toArray

    if bookmarkPosting.GetProperty("@id").GetString() <> "https://lqdev.me/responses/bookmark-fixture/#socialmediaposting"
       || bookmarkPosting.GetProperty("url").GetString() <> "https://lqdev.me/responses/bookmark-fixture/" then
        fail "bookmark JSON-LD did not preserve the /responses/ schema identity"
    if bookmarkBreadcrumbs.Length <> 3 then
        fail "expected bookmark breadcrumb to contain Home, Responses, and the item"
    if bookmarkBreadcrumbs[1].GetProperty("name").GetString() <> "Responses"
       || bookmarkBreadcrumbs[1].GetProperty("item").GetString() <> "https://lqdev.me/responses/"
       || bookmarkBreadcrumbs[2].GetProperty("item").GetString() <> "https://lqdev.me/responses/bookmark-fixture/" then
        fail "bookmark JSON-LD breadcrumb did not preserve the /responses/ contract"

assertBookmarkSchemaContract bookmarkDetail

let selfOriginResponse =
    LayoutViews.responsePostView
        "responses"
        "Self-origin response"
        "<p>Authored body remains present.</p>"
        "2026-01-15 08:00 -05:00"
        "self-origin-response"
        "https://lqdev.me/posts/original/"
        [||]
        None
        "reply"
        None
    |> render

assertContains "response-target content-detail__target mb-3 microformat-hidden" selfOriginResponse
assertContains "https://lqdev.me/posts/original/" selfOriginResponse

if not (ComponentViews.isSelfOriginUrl "/posts/original/") then
    fail "relative site path was not recognized as self-origin"
if not (ComponentViews.isSelfOriginUrl "https://www.lqdev.me/posts/original/") then
    fail "legacy site origin was not recognized as self-origin"
if ComponentViews.isSelfOriginUrl "https://example.test/source" then
    fail "external origin was recognized as self-origin"

printfn "content detail renderer checks passed"
