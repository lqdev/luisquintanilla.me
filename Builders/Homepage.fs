module HomepageBuilder

    open System
    open System.IO
    open System.Text.Json
    open Giraffe.ViewEngine
    open Domain
    open Loaders
    open ViewGenerator
    open PartialViews
    open BuilderCommon

    // IndieAuth discovery is published on the canonical homepage only. Keep
    // the endpoint URLs explicit here rather than adding them to the shared
    // layout, so content pages do not claim to be the identity profile.
    let private indieAuthDiscoveryLinks = [
        link [ _rel "indieauth-metadata"
               _href "https://indieauth.lqdev.tech/.well-known/oauth-authorization-server" ]
        link [ _rel "authorization_endpoint"
               _href "https://indieauth.lqdev.tech/api/authorize" ]
    ]

    let buildHomePage (blogPosts:Post array) (feedPosts:Post array) (responsePosts:Response array)= 
        let recentBlog = 
            blogPosts 
            |> Array.sortByDescending(fun x-> DateTimeOffset.Parse(x.Metadata.Date))
            |> Array.head

        let recentFeedPost = 
            feedPosts
            |> Array.sortByDescending(fun x -> DateTimeOffset.Parse(x.Metadata.Date))
            |> Array.head

        let recentResponsePost = 
            responsePosts
            |> Array.sortByDescending(fun x -> DateTimeOffset.Parse(x.Metadata.DateUpdated))
            |> Array.head

        // let recentPostsContent = generatePartial (recentPostsView recentPosts)
        let homeMetadata =
            pageMetadata "/" Constants.Author.bio "profile"
        let homePage =
            generateWithPageMetadata
                indieAuthDiscoveryLinks
                homeMetadata
                (homeView recentBlog recentFeedPost recentResponsePost)
                "default"
                "Home - Luis Quintanilla"
        File.WriteAllText(Path.Join(outputDir,"index.html"),homePage)

    let private assertRouteAvailable (path: string) (route: string) =
        if File.Exists(path) || Directory.Exists(path) then
            invalidOp $"Cannot generate {route}: the route already exists."

    let private writeTimelineJson (relativePath: string) (value: 'T) =
        let targetPath = Path.Join(outputDir, relativePath)
        Directory.CreateDirectory(Path.GetDirectoryName(targetPath)) |> ignore
        File.WriteAllText(targetPath, JsonSerializer.Serialize(value))

    let private writeTimelineHtml
        (relativePath: string)
        (canonicalPath: string)
        (title: string)
        (description: string)
        (view: XmlNode)
        =
        let metadata = pageMetadata canonicalPath description "website"
        let page =
            generateWithPageMetadata [] metadata view "default" title
        let targetPath = Path.Join(outputDir, relativePath)
        Directory.CreateDirectory(Path.GetDirectoryName(targetPath)) |> ignore
        File.WriteAllText(targetPath, page)

    let private timelineStaticPath (filter: string) (page: int) =
        if filter = TimelineData.AllFilter && page = 1 then
            "index.html"
        else
            Path.Join("timeline", filter, "page", string page, "index.html")

    let private timelineCanonicalPath (filter: string) (page: int) =
        if filter = TimelineData.AllFilter && page = 1 then
            "/"
        else
            $"/timeline/{Uri.EscapeDataString(filter)}/page/{page}/"

    let private timelineJsonPath (filter: string) (page: int) =
        Path.Join("timeline", filter, $"page-{page}.json")

    let buildTimelineHomePage (allUnifiedItems: (string * UnifiedFeeds.UnifiedFeedItem list) list) =
        let pinnedConfig = loadPinnedPosts()
        let chronologicalItems, featuredItems, filters =
            TimelineData.createCatalog pinnedConfig allUnifiedItems

        let pinnedUrls =
            featuredItems
            |> List.map TimelineData.canonicalUrl
            |> Set.ofList

        let dataFilters =
            filters
            |> List.filter (fun filter ->
                filter.Key <> TimelineData.AllFilter
                && filter.Key <> TimelineData.FeaturedFilter)

        let allPages = TimelineData.pagesForFilter TimelineData.AllFilter chronologicalItems

        let firstPage =
            allPages
            |> List.tryHead
            |> Option.defaultWith (fun () ->
                { Filter = TimelineData.AllFilter
                  Page = 1
                  TotalItems = 0
                  TotalPages = 1
                  Items = [] })

        for filter in TimelineData.AllFilter :: (dataFilters |> List.map (fun item -> item.Key)) do
            let pages = TimelineData.pagesForFilter filter chronologicalItems
            for page in pages do
                writeTimelineJson
                    (timelineJsonPath filter page.Page)
                    (TimelineViews.renderTimelinePage pinnedUrls page)

                if not (filter = TimelineData.AllFilter && page.Page = 1) then
                    let projectedItems =
                        page.Items
                        |> TimelineViews.renderTimelineItems pinnedUrls (filter <> TimelineData.AllFilter)

                    let title =
                        if filter = TimelineData.AllFilter then
                            $"Timeline, page {page.Page} - Luis Quintanilla"
                        else
                            $"{TimelineData.filterLabel filter}, page {page.Page} - Luis Quintanilla"

                    writeTimelineHtml
                        (timelineStaticPath filter page.Page)
                        (timelineCanonicalPath filter page.Page)
                        title
                        $"Browse {TimelineData.filterLabel filter} content, page {page.Page}."
                        (TimelineViews.timelinePageView
                            filters
                            filter
                            page.Page
                            page.TotalPages
                            page.TotalItems
                            projectedItems)

        let firstItems =
            firstPage.Items
            |> TimelineViews.renderTimelineItems pinnedUrls false

        let homeMetadata =
            pageMetadata "/" Constants.Author.bio "profile"
        let timelineHomePage =
            generateWithPageMetadata
                indieAuthDiscoveryLinks
                homeMetadata
                (TimelineViews.timelinePageView
                    filters
                    TimelineData.AllFilter
                    firstPage.Page
                    firstPage.TotalPages
                    firstPage.TotalItems
                    firstItems)
                "default"
                "Luis Quintanilla - Personal Website"
        File.WriteAllText(Path.Join(outputDir, "index.html"), timelineHomePage)

        let featuredRoute = Path.Join(outputDir, "featured")
        assertRouteAvailable featuredRoute "/featured/"
        let featuredProjected =
            featuredItems
            |> TimelineViews.renderTimelineItems pinnedUrls true
        let featuredJsonPage: TimelineData.TimelineJsonPage =
            { filter = TimelineData.FeaturedFilter
              page = 1
              pageSize = TimelineData.PageSize
              totalItems = featuredProjected.Length
              totalPages = if featuredProjected.IsEmpty then 0 else 1
              items = featuredProjected |> List.toArray }
        writeTimelineJson
            (timelineJsonPath TimelineData.FeaturedFilter 1)
            featuredJsonPage
        writeTimelineHtml
            "featured/index.html"
            "/featured/"
            "Featured - Luis Quintanilla"
            "A curated set of featured writing and updates."
            (TimelineViews.featuredTimelineView
                filters
                featuredJsonPage.totalPages
                featuredJsonPage.totalItems
                featuredProjected)

        let filterManifests =
            filters
            |> List.map (fun filter ->
                let totalItems =
                    if filter.Key = TimelineData.FeaturedFilter then
                        featuredItems.Length
                    else
                        TimelineData.itemsForFilter filter.Key chronologicalItems |> List.length

                let totalPages =
                    if filter.Key = TimelineData.FeaturedFilter then
                        if totalItems = 0 then 0 else 1
                    else
                        (totalItems + TimelineData.PageSize - 1) / TimelineData.PageSize

                let manifestFilter: TimelineData.TimelineManifestFilter =
                    { key = filter.Key
                      label = filter.Label
                      href = filter.Href
                      dataPath = $"/timeline/{Uri.EscapeDataString(filter.Key)}/page-{{page}}.json"
                      totalItems = totalItems
                      totalPages = totalPages }

                manifestFilter)
            |> List.toArray

        let manifest: TimelineData.TimelineManifest =
            { version = 1
              pageSize = TimelineData.PageSize
              totalItems = chronologicalItems.Length
              filters = filterManifests }

        writeTimelineJson
            "timeline/manifest.json"
            manifest

        printfn
            "✅ Timeline homepage created with %d chronological items, %d featured items, and %d filters"
            firstPage.Items.Length
            featuredItems.Length
            filters.Length

    let buildUnifiedFeedPage (allUnifiedItems: (string * UnifiedFeeds.UnifiedFeedItem list) list) =
        // Flatten all feed items and sort chronologically
        let flattenedItems = 
            allUnifiedItems
            |> List.collect snd
            |> List.sortByDescending (fun item -> DateTimeOffset.Parse(item.Date))
            |> List.take (min 30 (allUnifiedItems |> List.collect snd |> List.length)) // Limit to 30 items
            |> List.toArray
        
        // Generate the unified feed page
        let feedMetadata =
            pageMetadata "/feed/" "Subscribe to Luis Quintanilla's feeds and discover content." "website"
        let unifiedFeedHtml =
            generatePage feedMetadata (enhancedSubscriptionHubView flattenedItems) "defaultindex" "Feeds & Content Discovery - Luis Quintanilla"
        let feedIndexDir = Path.Join(outputDir, "feed")
        Directory.CreateDirectory(feedIndexDir) |> ignore
        File.WriteAllText(Path.Join(feedIndexDir, "index.html"), unifiedFeedHtml)
        
        printfn "✅ Unified feed page created at /feed/index.html with %d items" flattenedItems.Length
