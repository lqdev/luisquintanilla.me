module RollsBuilder

    open System.IO
    open System
    open System.Security.Cryptography
    open System.Text
    open System.Globalization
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
