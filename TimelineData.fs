module TimelineData

open System
open System.Globalization
open System.Security.Cryptography
open System.Text
open Domain
open UnifiedFeeds

[<Literal>]
let AllFilter = "all"

[<Literal>]
let FeaturedFilter = "featured"

[<Literal>]
let PageSize = 20

type TimelineFilterDefinition =
    { Key: string
      Label: string
      Href: string }

type TimelineItem =
    { id: string
      contentType: string
      filter: string
      date: string
      dateKey: string
      displayDate: string
      url: string
      html: string
      groupedHtml: string
      pinned: bool }

type TimelineJsonPage =
    { filter: string
      page: int
      pageSize: int
      totalItems: int
      totalPages: int
      items: TimelineItem array }

type TimelineManifestFilter =
    { key: string
      label: string
      href: string
      dataPath: string
      totalItems: int
      totalPages: int }

type TimelineManifest =
    { version: int
      pageSize: int
      totalItems: int
      filters: TimelineManifestFilter array }

type TimelinePage =
    { Filter: string
      Page: int
      TotalItems: int
      TotalPages: int
      Items: UnifiedFeedItem list }

let parseDate (value: string) =
    DateTimeOffset.Parse(value, CultureInfo.InvariantCulture, DateTimeStyles.AllowWhiteSpaces)

let private ensureTrailingSlash (path: string) =
    if path.EndsWith("/", StringComparison.Ordinal) then path
    else path + "/"

let canonicalUrl (item: UnifiedFeedItem) =
    let source = item.Url.Trim()
    let mutable absoluteUri = Unchecked.defaultof<Uri>

    let relativePath =
        if Uri.TryCreate(source, UriKind.Absolute, &absoluteUri)
           && (absoluteUri.Scheme = Uri.UriSchemeHttp || absoluteUri.Scheme = Uri.UriSchemeHttps) then
            ensureTrailingSlash absoluteUri.AbsolutePath + absoluteUri.Query
        elif source.StartsWith("/", StringComparison.Ordinal) then
            let fragmentIndex = source.IndexOf('#')
            let withoutFragment =
                if fragmentIndex >= 0 then source.Substring(0, fragmentIndex) else source
            let queryIndex = withoutFragment.IndexOf('?')

            if queryIndex >= 0 then
                ensureTrailingSlash (withoutFragment.Substring(0, queryIndex))
                + withoutFragment.Substring(queryIndex)
            else
                ensureTrailingSlash withoutFragment
        else
            invalidArg (nameof item) $"Timeline item has no site-relative canonical URL: {source}"

    relativePath

let private fileNameOf (url: string) =
    url.Split('?', '#')
    |> Array.head
    |> fun path -> path.TrimEnd('/').Split('/') |> Array.last

let private titleCase (value: string) =
    if String.IsNullOrWhiteSpace value then ""
    else value.Substring(0, 1).ToUpperInvariant() + value.Substring(1).ToLowerInvariant()

let filterKey (contentType: string) =
    if contentType = ContentTypes.Bookmark then
        ContentTypes.Bookmarks
    else
        ContentTypes.normalizeResponseSubtype contentType

let sortChronologically (items: UnifiedFeedItem list) =
    items
    |> List.sortWith (fun left right ->
        let byDate = parseDate(right.Date).CompareTo(parseDate(left.Date))
        if byDate <> 0 then
            byDate
        else
            StringComparer.Ordinal.Compare(canonicalUrl left, canonicalUrl right))

let private preferredFilterKeys : string list =
    [ ContentTypes.Posts
      ContentTypes.Notes
      ContentTypes.Responses
      ContentTypes.Bookmarks
      ContentTypes.Reviews
      ContentTypes.Media
      ContentTypes.AlbumCollection
      ContentTypes.Snippets
      ContentTypes.Wiki
      ContentTypes.Presentations
      ContentTypes.Streams
      ContentTypes.AiMemex
      ContentTypes.PlaylistCollection
      ContentTypes.Marketplace ]

let filterLabel (key: string) =
    match key with
    | value when value = ContentTypes.Posts -> "Blog Posts"
    | value when value = ContentTypes.Notes -> "Notes"
    | value when value = ContentTypes.Responses -> "Responses"
    | value when value = ContentTypes.Bookmarks -> "Bookmarks"
    | value when value = ContentTypes.Reviews -> "Reviews"
    | value when value = ContentTypes.Media -> "Media"
    | value when value = ContentTypes.AlbumCollection -> "Albums"
    | value when value = ContentTypes.Snippets -> "Snippets"
    | value when value = ContentTypes.Wiki -> "Wiki"
    | value when value = ContentTypes.Presentations -> "Presentations"
    | value when value = ContentTypes.Streams -> "Streams"
    | value when value = ContentTypes.AiMemex -> "AI Memex"
    | value when value = ContentTypes.PlaylistCollection -> "Playlists"
    | value when value = ContentTypes.Marketplace -> "Marketplace"
    | _ ->
        key.Split('-')
        |> Array.map titleCase
        |> String.concat " "

let private filterHref (key: string) =
    $"/timeline/{Uri.EscapeDataString key}/page/1/"

let availableFilters (items: UnifiedFeedItem list) =
    let available =
        items
        |> List.map (fun item -> filterKey item.ContentType)
        |> Set.ofList
    let available =
        if available.Contains ContentTypes.AlbumCollection then
            available.Add ContentTypes.Media
        else
            available

    let preferred =
        preferredFilterKeys
        |> List.filter available.Contains

    let additional =
        available
        |> Set.toList
        |> List.filter (fun key -> not (preferredFilterKeys |> List.contains key))
        |> List.sortWith (fun left right -> StringComparer.Ordinal.Compare(left, right))

    [ { Key = AllFilter; Label = "All"; Href = "/" }
      { Key = FeaturedFilter; Label = "Featured"; Href = "/featured/" } ]
    @ ((preferred @ additional)
       |> List.map (fun key ->
           { Key = key
             Label = filterLabel key
             Href = filterHref key }))

let resolvePinnedItems (pinnedConfig: PinnedPost array) (items: UnifiedFeedItem list) =
    let resolved =
        pinnedConfig
        |> Array.indexed
        |> Array.sortBy (fun (_, config) -> config.Order)
        |> Array.map (fun (_, config) ->
            let matches =
                items
                |> List.filter (fun item ->
                    fileNameOf item.Url = config.FileName
                    && item.ContentType = config.ContentType)

            match matches with
            | [ item ] -> item
            | [] ->
                invalidOp
                    $"Pinned item '{config.ContentType}/{config.FileName}' was not found in the timeline registry."
            | _ ->
                invalidOp
                    $"Pinned item '{config.ContentType}/{config.FileName}' matched more than one timeline URL.")
        |> Array.toList

    let duplicateUrls =
        resolved
        |> List.groupBy canonicalUrl
        |> List.filter (fun (_, duplicates) -> duplicates.Length > 1)
        |> List.map fst

    match duplicateUrls with
    | [] -> resolved
    | duplicates ->
        let duplicateList = String.concat ", " duplicates
        invalidOp $"Pinned configuration resolves duplicate canonical URLs: {duplicateList}"

let createCatalog (pinnedConfig: PinnedPost array) (groupedItems: (string * UnifiedFeedItem list) list) =
    let allItems =
        groupedItems
        |> List.collect snd

    let duplicateUrls =
        allItems
        |> List.groupBy canonicalUrl
        |> List.filter (fun (_, duplicates) -> duplicates.Length > 1)
        |> List.map fst

    match duplicateUrls with
    | [] -> ()
    | duplicates ->
        let duplicateList = String.concat ", " duplicates
        invalidOp $"Timeline registry contains duplicate canonical URLs: {duplicateList}"

    let chronological = sortChronologically allItems
    let featured = resolvePinnedItems pinnedConfig allItems

    chronological,
    featured,
    availableFilters allItems

let itemsForFilter (filter: string) (items: UnifiedFeedItem list) : UnifiedFeedItem list =
    match filter with
    | AllFilter -> items
    | FeaturedFilter -> []
    | value when value = ContentTypes.Media ->
        items
        |> List.filter (fun item ->
            let key = filterKey item.ContentType
            key = ContentTypes.Media || key = ContentTypes.AlbumCollection)
    | _ -> items |> List.filter (fun item -> filterKey item.ContentType = filter)

let pagesForFilter (filter: string) (items: UnifiedFeedItem list) : TimelinePage list =
    itemsForFilter filter items
    |> List.chunkBySize PageSize
    |> List.mapi (fun index pageItems ->
        let totalItems = List.length (itemsForFilter filter items)
        { Filter = filter
          Page = index + 1
          TotalItems = totalItems
          TotalPages = (totalItems + PageSize - 1) / PageSize
          Items = pageItems })

let timelineItemId (canonical: string) =
    use sha256 = SHA256.Create()
    let canonicalBytes: byte array = Encoding.UTF8.GetBytes(canonical)
    sha256.ComputeHash(canonicalBytes)
    |> Array.take 8
    |> Array.map (sprintf "%02x")
    |> String.concat ""
    |> fun digest -> "timeline-item-" + digest

let projectItem (pinnedUrls: Set<string>) (item: UnifiedFeedItem) =
    let parsed = parseDate item.Date
    let url = canonicalUrl item

    { id = timelineItemId url
      contentType = item.ContentType
      filter = filterKey item.ContentType
      date = item.Date
      dateKey = parsed.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
      displayDate = parsed.ToString("MMM d, yyyy", CultureInfo.InvariantCulture)
      url = url
      html = ""
      groupedHtml = ""
      pinned = pinnedUrls.Contains url }

let projectPage (pinnedUrls: Set<string>) (page: TimelinePage) =
    { filter = page.Filter
      page = page.Page
      pageSize = PageSize
      totalItems = page.TotalItems
      totalPages = page.TotalPages
      items = page.Items |> List.map (projectItem pinnedUrls) |> List.toArray }
