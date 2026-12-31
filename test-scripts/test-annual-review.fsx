#r "../bin/Debug/net11.0/PersonalSite.dll"

open System
open System.Xml.Linq
open AnnualReview
open UnifiedFeeds

let fail message = failwithf "annual review regression: %s" message

let item kind url date responseType targetUrl tags = {
    Title = url
    Content = ""
    Url = url
    Date = date
    ContentType = kind
    Tags = tags
    RssXml = XElement(XName.Get "item")
    ResponseType = responseType
    TargetUrl = targetUrl
    UpdatedDate = None
    RsvpStatus = None
    ReviewData = None
    MediaData = None
    BodyHtml = lazy ""
    AuthoredDescription = None
    SourceMarkdown = None
}

let entries = [
    item "posts" "/posts/before-local-year/" "2026-01-01T03:00:00Z" None None [||]
    item "posts" "/posts/midnight/" "2026-01-01T06:00:00Z" None None [||]
    item "posts" "/posts/midnight/" "2026-01-01T06:00:00Z" None None [||]
    item "notes" "/notes/date-only/" "2026-01-02" None None [||]
    item "bookmarks" "/bookmarks/a/" "2026-01-02T12:00:00-06:00" None (Some "https://example.org/a") [||]
    item "bookmarks" "/bookmarks/b/" "2026-01-02T13:00:00-06:00" None (Some "https://example.org/b") [||]
    item "responses" "/responses/old-bookmark/" "2026-01-02T14:00:00-06:00" (Some "bookmark") (Some "https://example.org/c") [||]
    item "notes" "/notes/2026-01-02-weekly-post-summary/" "2026-01-02" None None [| "weeklysummary" |]
    item "presentations" "/resources/presentations/2026-in-review/" "2026-01-02" None None [| "annualreview" |]
]

let window = { Year = 2026; EndExclusive = DateOnly(2026, 1, 3) }

match aggregate window (String.replicate 40 "a") entries with
| Error errors -> fail (String.concat "; " errors)
| Ok snapshot ->
    if snapshot.Status <> "preview" then fail "partial year should be a preview"
    if (withFinalOption [| "--final" |] snapshot).Status <> "final" then fail "explicit early finalization should be final"
    if (withFinalOption [||] snapshot).Status <> "preview" then fail "partial year should remain a preview without explicit finalization"
    if snapshot.Total <> 4 then fail $"expected 4 counted items, found {snapshot.Total}"
    if snapshot.ActiveDays <> 2 then fail $"expected 2 active days, found {snapshot.ActiveDays}"
    if snapshot.ByDay.Length <> 2 then fail $"expected all 2 covered dates, found {snapshot.ByDay.Length}"
    if snapshot.ByDay.[0].Date <> DateOnly(2026, 1, 1) then fail "UTC instant was not converted to the Chicago date"
    if snapshot.UniqueBookmarkHosts <> 1 then fail "same external host should be counted once"
    if snapshot.BookmarkHosts.Head.Count <> 2 then fail "two bookmark records to one host should count twice"
    if (snapshot.Excluded |> List.find (fun row -> row.Key = "legacy-bookmark-response")).Count <> 1 then
        fail "legacy response bookmarks should not be counted as responses"

match aggregate window "abc" [ item "posts" "/posts/bad/" "not-a-date" None None [||] ] with
| Ok _ -> fail "invalid dates must block snapshot generation"
| Error _ -> ()

match aggregate { Year = 2026; EndExclusive = DateOnly(2027, 1, 1) } (String.replicate 40 "b") [] with
| Ok snapshot when snapshot.Status = "final" && snapshot.ByDay.Length = 365 -> ()
| Ok snapshot -> fail $"final empty year had {snapshot.ByDay.Length} days"
| Error errors -> fail (String.concat "; " errors)

match aggregate { Year = 9999; EndExclusive = DateOnly(9999, 1, 1) } "" [] with
| Error _ -> ()
| Ok _ -> fail "year 9999 must be rejected because its exclusive next-year cutoff cannot be represented"

match exportFromArgs [| "--annual-review-export"; "C:\\Dev\\annual-review-test.json" |] [] with
| Error message when message.Contains("--review-year") -> ()
| Error message -> fail $"missing CLI options were not identified: {message}"
| Ok _ -> fail "export unexpectedly proceeded without explicit year, cutoff, and source commit"

match exportFromArgs [| "--annual-review-export"; "C:\\Dev\\annual-review-test.json"; "--review-year"; "26"; "--review-end-exclusive"; "2026-12-29"; "--review-source-commit"; String.replicate 40 "a" |] [] with
| Error message when message.Contains("four-digit") -> ()
| Error message -> fail $"invalid year format was not identified: {message}"
| Ok _ -> fail "export unexpectedly accepted a non-four-digit year"

printfn "Annual review aggregation checks passed."
