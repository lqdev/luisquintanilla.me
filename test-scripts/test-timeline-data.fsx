// Deterministic guard for homepage chronology, filters, pinned order, and paging.
// Run from the repository root after `dotnet build`.

#r "../bin/Debug/net11.0/PersonalSite.dll"

open System
open System.Xml.Linq
open Domain
open GenericBuilder
open UnifiedFeeds

let mutable failures = 0

let check name condition =
    if condition then
        printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name

let item title url date contentType =
    { Title = title
      Content = ""
      Url = url
      Date = date
      ContentType = contentType
      Tags = [||]
      RssXml = XElement(XName.Get "item")
      ResponseType = None
      TargetUrl = None
      UpdatedDate = None
      RsvpStatus = None
      ReviewData = None
      MediaData = None
      BodyHtml = lazy ""
      AuthoredDescription = None
      SourceMarkdown = None }

let pinned fileName contentType order =
    { FileName = fileName
      ContentType = contentType
      Order = order
      Note = None }

let sameInstantA =
    item "B URL" "https://lqdev.me/notes/b/" "2026-01-02 01:00 -05:00" ContentTypes.Notes

let sameInstantB =
    item "A URL" "https://lqdev.me/notes/a/" "2026-01-02 10:00 +04:00" ContentTypes.Notes

// One minute later than the other two, but not first if dates were compared as text.
let newerAtDifferentOffset =
    item "Later instant" "https://lqdev.me/notes/later/" "2026-01-02 01:01 -05:00" ContentTypes.Notes

let sorted = TimelineData.sortChronologically [ sameInstantA; newerAtDifferentOffset; sameInstantB ]

printfn "=== Timeline order, filters, and paging ==="
check
    "chronology compares DateTimeOffset instants"
    (sorted |> List.head |> TimelineData.canonicalUrl = "/notes/later/")

check
    "equal instants use canonical URL as stable tie break"
    (sorted |> List.tail |> List.map TimelineData.canonicalUrl = [ "/notes/a/"; "/notes/b/" ])

let projected = TimelineData.projectItem Set.empty sameInstantA

check
    "calendar grouping preserves the original offset date"
    (projected.dateKey = "2026-01-02" && projected.displayDate = "Jan 2, 2026")

check
    "datetime attribute preserves the original value"
    (projected.date = "2026-01-02 01:00 -05:00")

check
    "response subtypes normalize to responses"
    ([ ContentTypes.Reply; ContentTypes.Reshare; ContentTypes.Star; ContentTypes.Rsvp ]
     |> List.map TimelineData.filterKey
     |> List.forall (fun key -> key = ContentTypes.Responses))

check
    "bookmark subtype remains in bookmarks"
    (TimelineData.filterKey ContentTypes.Bookmark = ContentTypes.Bookmarks)

let universe =
    [ 0 .. 224 ]
    |> List.map (fun index ->
        item
            $"Item {index:D2}"
            $"https://lqdev.me/notes/item-{index:D2}/"
            "2026-01-02 12:00 -05:00"
            ContentTypes.Notes)

let pages = TimelineData.pagesForFilter ContentTypes.Notes universe

let urls = List.map TimelineData.canonicalUrl

check
    "paging loses, repeats, and reorders nothing"
    (pages |> List.collect (fun page -> page.Items) |> urls = urls universe)

// "Load older" relies on TotalPages, so it must match the pages written, even when the last one is full.
let fullLastPage =
    TimelineData.pagesForFilter
        ContentTypes.Notes
        (universe |> List.truncate (TimelineData.InitialPageSize + TimelineData.PageSize))

check
    "the page total matches the pages written"
    ([ pages; fullLastPage ]
     |> List.forall (fun written -> written |> List.forall (fun page -> page.TotalPages = written.Length)))

let oldPinned =
    item "Old pinned" "https://lqdev.me/posts/old-pinned/" "2020-01-01 10:00 -05:00" ContentTypes.Posts

let recent =
    item "Recent" "https://lqdev.me/notes/recent/" "2026-01-01 10:00 -05:00" ContentTypes.Notes

let secondPinned =
    item "Second pinned" "https://lqdev.me/posts/second-pinned/" "2024-01-01 10:00 -05:00" ContentTypes.Posts

let chronological, featured, _ =
    TimelineData.createCatalog
        [| pinned "old-pinned" ContentTypes.Posts 2
           pinned "second-pinned" ContentTypes.Posts 1 |]
        [ "posts", [ oldPinned; secondPinned ]; "notes", [ recent ] ]

let chronologicalUrls =
    chronological
    |> List.map TimelineData.canonicalUrl

check
    "pinned items stay at chronological positions in All"
    (chronologicalUrls = [ "/notes/recent/"; "/posts/second-pinned/"; "/posts/old-pinned/" ])

let featuredUrls =
    featured
    |> List.map TimelineData.canonicalUrl

check
    "Featured preserves configured order"
    (featuredUrls = [ "/posts/second-pinned/"; "/posts/old-pinned/" ])

let rare =
    item
        "Album"
        "https://lqdev.me/collections/albums/sample-event-2024/"
        "2024-10-15 14:30 -05:00"
        ContentTypes.AlbumCollection

check
    "rare content uses its source canonical URL"
    (TimelineData.canonicalUrl rare = "/collections/albums/sample-event-2024/")

let mediaItem =
    item
        "Media file"
        "https://lqdev.me/media/photo-2024/"
        "2024-10-14 14:30 -05:00"
        ContentTypes.Media
let albumAndMedia = [ rare; mediaItem ] |> TimelineData.sortChronologically
let mediaFilters = TimelineData.availableFilters albumAndMedia |> List.map (fun filter -> filter.Key)
check
    "album collections appear in the shared Media filter without losing their legacy filter"
    (List.contains ContentTypes.Media mediaFilters
     && List.contains ContentTypes.AlbumCollection mediaFilters
     && (TimelineData.itemsForFilter ContentTypes.Media albumAndMedia
         |> List.map TimelineData.canonicalUrl
         |> List.sort) = [ "/collections/albums/sample-event-2024/"; "/media/photo-2024/" ]
     && TimelineData.itemsForFilter ContentTypes.AlbumCollection albumAndMedia = [ rare ])

let duplicatesRejected =
    try
        TimelineData.createCatalog [||] [ ("notes", [ recent; recent ]) ] |> ignore
        false
    with :? InvalidOperationException ->
        true

check "duplicate canonical URLs fail generation" duplicatesRejected

printfn ""
if failures = 0 then
    printfn "ALL CHECKS PASSED"
    exit 0
else
    printfn "%d CHECK(S) FAILED" failures
    exit 1
