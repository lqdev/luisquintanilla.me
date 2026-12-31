module RollsBuilder

    open System.IO
    open System
    open System.Net
    open System.Security.Cryptography
    open System.Text
    open System.Globalization
    open System.Collections.Generic
    open System.Text.Json
    open System.Text.Json.Nodes
    open System.Xml.Linq
    open Giraffe.ViewEngine
    open Domain
    open OpmlService
    open ViewGenerator
    open PartialViews
    open BuilderCommon

    let buildBlogrollPage (links:Outline array) = 
        let blogRollContent = links |> blogRollView
        let blogRollPage =
            generatePage
                (pageMetadata "/collections/blogroll/" "Blogs followed by Luis Quintanilla." "website")
                blogRollContent
                "default"
                "Blogroll - Luis Quintanilla"
        let saveDir = Path.Join(outputDir,"collections","blogroll")
        writePageToDir saveDir "index.html" blogRollPage

    let buildPodrollPage (links:Outline array) = 
        let podrollContent = links |> podRollView
        let podrollPage =
            generatePage
                (pageMetadata "/collections/podroll/" "Podcasts followed by Luis Quintanilla." "website")
                podrollContent
                "default"
                "Podroll - Luis Quintanilla"
        let saveDir = Path.Join(outputDir,"collections","podroll")
        writePageToDir saveDir "index.html" podrollPage

    let buildForumsPage (links:Outline array) = 
        let forumContent = links |> forumsView
        let forumsPage =
            generatePage
                (pageMetadata "/collections/forums/" "Forums followed by Luis Quintanilla." "website")
                forumContent
                "default"
                "Forums - Luis Quintanilla"
        let saveDir = Path.Join(outputDir,"collections","forums")
        writePageToDir saveDir "index.html" forumsPage

    let buildYouTubeChannelsPage (links:Outline array) = 
        let ytContent = links |> youTubeFeedView
        let ytFeedPage =
            generatePage
                (pageMetadata "/collections/youtube/" "YouTube channels followed by Luis Quintanilla." "website")
                ytContent
                "default"
                "YouTube Channels - Luis Quintanilla"
        let saveDir = Path.Join(outputDir,"collections","youtube")
        writePageToDir saveDir "index.html" ytFeedPage

    let buildAIStarterPackPage (links:Outline array) = 
        let aiStarterPackContent = links |> aiStarterPackFeedView
        let ytFeedPage =
            generatePage
                (pageMetadata "/collections/starter-packs/ai/" "An AI-focused starter pack curated by Luis Quintanilla." "website")
                aiStarterPackContent
                "default"
                "AI Starter Pack - Luis Quintanilla"
        let saveDir = Path.Join(outputDir,"collections","starter-packs","ai")
        writePageToDir saveDir "index.html" ytFeedPage

    let buildReadLaterPage (links:ReadLaterLink array) = 
        let feedPath = "/resources/read-later/index.rss"
        let feedUrl = Constants.Urls.canonical.TrimEnd('/') + feedPath
        let orderedLinks =
            links
            |> Array.map (fun link ->
                match Uri.TryCreate(link.Url, UriKind.Absolute) with
                | true, uri when (uri.Scheme = Uri.UriSchemeHttp || uri.Scheme = Uri.UriSchemeHttps) && String.IsNullOrEmpty(uri.UserInfo) -> ()
                | _ -> invalidArg "links" $"Invalid Read Later URL: {link.Url}"
                match GenericBuilder.tryParseRssDate link.DateAdded with
                | Some date -> link, date.ToUniversalTime()
                | _ -> invalidArg "links" $"Invalid Read Later date: {link.DateAdded}")
            |> Array.sortByDescending snd
        let duplicateUrl =
            orderedLinks
            |> Array.countBy (fun (link, _) -> link.Url)
            |> Array.tryFind (fun (_, count) -> count > 1)
        match duplicateUrl with
        | Some (url, _) -> invalidArg "links" $"Duplicate Read Later URL: {url}"
        | None -> ()
        let items =
            orderedLinks
            |> Array.map (fun (link, date) ->
                let guidInput = link.Url + "\n" + date.ToString("O", CultureInfo.InvariantCulture)
                let guid = SHA256.HashData(Encoding.UTF8.GetBytes(guidInput)) |> Convert.ToHexString |> fun value -> value.ToLowerInvariant()
                XElement(XName.Get "item",
                    XElement(XName.Get "title", if String.IsNullOrWhiteSpace(link.Title) then link.Url else link.Title),
                    XElement(XName.Get "link", link.Url),
                    XElement(XName.Get "guid", XAttribute(XName.Get "isPermaLink", "false"), guid),
                    XElement(XName.Get "pubDate", GenericBuilder.formatRssDate date)))
        let atom = XNamespace.Get "http://www.w3.org/2005/Atom"
        let collectionNs = XNamespace.Get "https://lqdev.me/resources/read-later/"
        let rss =
            XElement(XName.Get "rss",
                XAttribute(XName.Get "version", "2.0"),
                XAttribute(XNamespace.Xmlns + "atom", atom),
                XElement(XName.Get "channel",
                    XElement(XName.Get "title", "Read Later - Luis Quintanilla"),
                    XElement(XName.Get "link", Constants.Urls.canonical.TrimEnd('/') + "/resources/read-later/"),
                    XElement(XName.Get "description", "Articles and resources Luis Quintanilla plans to read later."),
                    XElement(atom + "link", XAttribute(XName.Get "href", feedUrl), XAttribute(XName.Get "rel", "self"), XAttribute(XName.Get "type", "application/rss+xml")),
                    XElement(collectionNs + "count", orderedLinks.Length),
                    items |> Array.map (fun item -> item :> obj)))
        let rssContent = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" + Environment.NewLine + rss.ToString()
        let readLaterContent = links |> readLaterView
        let readLaterPage =
            generateWithPageMetadata
                [ link [ _rel "alternate"; _type "application/rss+xml"; _title "Read Later RSS"; _href feedPath ] ]
                (pageMetadata "/resources/read-later/" "Articles and resources Luis Quintanilla plans to read later." "website")
                readLaterContent
                "default"
                "Read Later - Luis Quintanilla"
        let saveDir = Path.Join(outputDir,"resources","read-later")
        writePageToDir saveDir "index.html" readLaterPage
        writeFileToDir saveDir "index.rss" rssContent

    let buildReactionsPageTo (targetRoot:string) (rows:Reaction array) =
        let rows = Reactions.sortAndValidate rows
        let siteUrl = Constants.Urls.canonical.TrimEnd('/')
        let collectionUrl = siteUrl + "/reactions/"
        let feedPath = "/reactions/index.rss"
        let feedUrl = siteUrl + feedPath
        let entries = rows |> Array.map (fun row -> row, Reactions.fragmentId row.Url)
        let siteZone = TimeZoneInfo.FindSystemTimeZoneById("America/New_York")
        let localDate (row:Reaction) = TimeZoneInfo.ConvertTime(row.DateAdded, siteZone).Date
        let dayGroups = rows |> Array.groupBy localDate
        let dayViews =
            dayGroups
            |> Array.map (fun (day, entries) ->
                section [ _class "reaction-day"; attr "data-reaction-day" "" ] [
                    h2 [ _class "reaction-day-heading" ] [ Text(day.ToString("MMMM d, yyyy", CultureInfo.InvariantCulture)) ]
                    ul [ _class "reaction-list" ] [
                        for row in entries do
                            let instant = Reactions.formatUtc row.DateAdded
                            let localTime = TimeZoneInfo.ConvertTime(row.DateAdded, siteZone).ToString("h:mm tt", CultureInfo.InvariantCulture)
                            let host = Uri(row.Url).IdnHost
                            let fragmentId = Reactions.fragmentId row.Url
                            let permalink = collectionUrl + "#" + fragmentId
                            li [ _class "reaction-row h-entry"; _id fragmentId ] [
                                span [ _class "reaction-emoji p-content"; attr "role" "img"; attr "aria-label" ("Reaction " + row.Reaction) ] [ Text row.Reaction ]
                                div [ _class "reaction-copy" ] [
                                    a [ _class "reaction-title u-in-reply-to"; _href row.Url; attr "rel" "noopener noreferrer" ] [ rawText (WebUtility.HtmlEncode row.Title) ]
                                    p [ _class "reaction-meta" ] [
                                        span [] [ Text host ]
                                        Text " · "
                                        a [ _class "u-url"; _href permalink; attr "aria-label" ("Permalink to reaction to " + row.Title) ] [
                                            time [ _class "dt-published"; _datetime instant ] [ Text localTime ]
                                        ]
                                    ]
                                    div [ _class "u-author h-card microformat-hidden" ] [
                                        img [ _src Constants.Avatar.displayPath; _class "u-photo"; _alt Constants.Author.name ]
                                        a [ _href "/about"; _class "u-url p-name" ] [ Text Constants.Author.name ]
                                    ]
                                ]
                            ]
                    ]
                ])
        let controls =
            div [ _class "reaction-filters"; attr "data-reaction-filters" ""; attr "role" "group"; attr "hidden" ""; attr "aria-label" "Filter reactions" ] []
        let count = rows.Length
        let body =
            div [ _class "reactions-page h-feed" ] [
                h1 [ _class "p-name" ] [ Text "Reactions" ]
                a [ _class "u-url"; _href collectionUrl; attr "hidden" "" ] [ Text "Reactions" ]
                p [ _class "reactions-intro" ] [ Text "Things I’ve reacted to around the web." ]
                p [] [ a [ _href feedPath; _type "application/rss+xml" ] [ Text "Subscribe to the Reactions RSS feed" ] ]
                controls
                p [ _class "reaction-result-count"; attr "data-reaction-count" ""; attr "aria-live" "polite" ] [ Text $"{count} reactions" ]
                if count = 0 then p [ _class "reaction-empty"; attr "data-reaction-empty" "" ] [ Text "No reactions yet." ]
                for day in dayViews do day
                script [ _src "/assets/js/reactions.js"; attr "defer" "" ] []
            ]
        let jsonLd =
            let personId = StructuredData.personId
            let author = JsonObject()
            author["@type"] <- JsonValue.Create("Person")
            author["@id"] <- JsonValue.Create(personId)
            author["name"] <- JsonValue.Create(Constants.Author.name)
            author["url"] <- JsonValue.Create(Constants.Urls.canonical + "/")
            let elements = JsonArray()
            entries |> Array.iteri (fun index (row, fragmentId) ->
                let webPage = JsonObject()
                webPage["@type"] <- JsonValue.Create("WebPage")
                webPage["url"] <- JsonValue.Create(row.Url)
                webPage["name"] <- JsonValue.Create(row.Title)
                let action = JsonObject()
                action["@type"] <- JsonValue.Create("ReactAction")
                action["@id"] <- JsonValue.Create(collectionUrl + "#" + fragmentId)
                action["name"] <- JsonValue.Create(row.Reaction)
                let agent = JsonObject()
                agent["@id"] <- JsonValue.Create(personId)
                action["agent"] <- agent
                action["object"] <- webPage
                action["startTime"] <- JsonValue.Create(Reactions.formatUtc row.DateAdded)
                action["actionStatus"] <- JsonValue.Create("https://schema.org/CompletedActionStatus")
                let item = JsonObject()
                item["@type"] <- JsonValue.Create("ListItem")
                item["position"] <- JsonValue.Create(index + 1)
                item["item"] <- action
                elements.Add(item))
            let list = JsonObject()
            list["@type"] <- JsonValue.Create("ItemList")
            list["numberOfItems"] <- JsonValue.Create(rows.Length)
            list["itemListOrder"] <- JsonValue.Create("https://schema.org/ItemListOrderDescending")
            list["itemListElement"] <- elements
            let document = JsonObject()
            document["@context"] <- JsonValue.Create("https://schema.org")
            document["@type"] <- JsonValue.Create("CollectionPage")
            document["@id"] <- JsonValue.Create(Constants.Urls.canonical + "/reactions/")
            document["name"] <- JsonValue.Create("Reactions")
            document["author"] <- author
            document["mainEntity"] <- list
            document.ToJsonString(JsonSerializerOptions(WriteIndented = true)) + Environment.NewLine
        let page =
            generateWithPageMetadata
                [ link [ _rel "alternate"; _type "application/ld+json"; _href "/reactions/index.jsonld" ]
                  link [ _rel "alternate"; _type "application/rss+xml"; _title "Reactions RSS Feed"; _href feedPath ] ]
                (pageMetadata "/reactions/" "Things I’ve reacted to around the web." "website")
                body
                "default"
                "Reactions - Luis Quintanilla"
        let outputPath = Path.Join(targetRoot, "reactions")
        let rssItems =
            entries
            |> Array.map (fun (row, fragmentId) ->
                let rssTitle =
                    row.Title.EnumerateRunes()
                    |> Seq.filter (fun rune ->
                        let value = rune.Value
                        value = 0x9 || value = 0xA || value = 0xD
                        || (value >= 0x20 && value <= 0xD7FF)
                        || (value >= 0xE000 && value <= 0xFFFD)
                        || (value >= 0x10000 && value <= 0x10FFFF))
                    |> Seq.map (fun rune -> rune.ToString())
                    |> String.concat ""
                XElement(XName.Get "item",
                    XElement(XName.Get "title", row.Reaction + " " + rssTitle),
                    XElement(XName.Get "link", row.Url),
                    XElement(XName.Get "guid", XAttribute(XName.Get "isPermaLink", "true"), collectionUrl + "#" + fragmentId),
                    XElement(XName.Get "pubDate", GenericBuilder.formatRssDate row.DateAdded)))
        let atom = XNamespace.Get "http://www.w3.org/2005/Atom"
        let reactionsNs = XNamespace.Get collectionUrl
        let rss =
            XElement(XName.Get "rss",
                XAttribute(XName.Get "version", "2.0"),
                XAttribute(XNamespace.Xmlns + "atom", atom),
                XAttribute(XNamespace.Xmlns + "reactions", reactionsNs),
                XElement(XName.Get "channel",
                    XElement(XName.Get "title", "Reactions - " + Constants.Author.name),
                    XElement(XName.Get "link", collectionUrl),
                    XElement(XName.Get "description", "Things I’ve reacted to around the web."),
                    XElement(atom + "link", XAttribute(XName.Get "href", feedUrl), XAttribute(XName.Get "rel", "self"), XAttribute(XName.Get "type", "application/rss+xml")),
                    XElement(reactionsNs + "count", entries.Length),
                    rssItems |> Array.map (fun item -> item :> obj)))
        let rssContent = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" + Environment.NewLine + rss.ToString()
        writePageToDir outputPath "index.html" page
        writeFileToDir outputPath "index.jsonld" jsonLd
        writeFileToDir outputPath "index.rss" rssContent

    let buildReactionsPage (rows:Reaction array) = buildReactionsPageTo outputDir rows

    let buildFeedsOpml (links:Outline array) = 
        let feed = buildOpmlFeed "Luis Quintanilla Feeds" Constants.Urls.canonical links
        let saveDir = Path.Join(outputDir,"feed")
        writeFileToDir saveDir "index.opml" (feed.ToString())

    let buildBlogrollOpml (links:Outline array) = 
        let feed = buildOpmlFeed "Luis Quintanilla Blogroll" Constants.Urls.canonical links
        let saveDir = Path.Join(outputDir,"collections","blogroll")
        let content = feed.ToString()
        writeFileToDir saveDir "index.xml" content
        writeFileToDir saveDir "index.opml" content

    let buildPodrollOpml (links:Outline array) = 
        let feed = buildOpmlFeed "Luis Quintanilla Podroll" Constants.Urls.canonical links
        let saveDir = Path.Join(outputDir,"collections","podroll")
        let content = feed.ToString()
        writeFileToDir saveDir "index.xml" content
        writeFileToDir saveDir "index.opml" content

    let buildForumsOpml (links:Outline array) = 
        let feed = buildOpmlFeed "Luis Quintanilla Forums" Constants.Urls.canonical links
        let saveDir = Path.Join(outputDir,"collections","forums")
        let content = feed.ToString()
        writeFileToDir saveDir "index.xml" content
        writeFileToDir saveDir "index.opml" content

    let buildYouTubeOpml (links:Outline array) = 
        let feed = buildOpmlFeed "Luis Quintanilla YouTube Channels" Constants.Urls.canonical links
        let saveDir = Path.Join(outputDir,"collections","youtube")
        let content = feed.ToString()
        writeFileToDir saveDir "index.xml" content
        writeFileToDir saveDir "index.opml" content

    let buildAIStarterPackOpml (links:Outline array) = 
        let feed = buildOpmlFeed "Luis Quintanilla AI Starter Pack" Constants.Urls.canonical links
        let saveDir = Path.Join(outputDir,"collections","starter-packs","ai")
        let content = feed.ToString()
        writeFileToDir saveDir "index.xml" content
        writeFileToDir saveDir "index.opml" content
