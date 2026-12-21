#!/usr/bin/env dotnet fsi

#r "../bin/Debug/net11.0/PersonalSite.dll"

open System
open System.IO
open System.Text.Json
open System.Text.RegularExpressions
open MarkdownService

let mutable failures = 0

let check name condition =
    if condition then
        printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name

let root = Directory.GetCurrentDirectory()
let read (path: string) = File.ReadAllText(Path.Combine(root, path))
let publicPath (path: string) =
    Path.Combine(root, "_public", path.TrimStart('/').Replace('/', Path.DirectorySeparatorChar))
let page (path: string) = read (Path.Combine("_public", path, "index.html"))
let tagWithClass (tagName: string) (className: string) (html: string) =
    Regex.Matches(
        html,
        $"<%s{tagName}\\b[^>]*class=\"[^\"]*\\b%s{Regex.Escape(className)}\\b[^\"]*\"[^>]*>",
        RegexOptions.IgnoreCase)
    |> Seq.cast<Match>
    |> Seq.tryHead
let attribute (name: string) (tag: Match) =
    let match' =
        Regex.Match(
            tag.Value,
            $"\\b%s{Regex.Escape(name)}=\"([^\"]*)\"",
            RegexOptions.IgnoreCase)
    if match'.Success then Some match'.Groups[1].Value else None

let home = read (Path.Combine("_public", "index.html"))
let featured = page "featured"
let about = page "about"
let contact = page "contact"
let textOnlyHome = page "text"
let textOnlyAbout = page (Path.Combine("text", "about"))
let heroVideoPath = "/assets/images/redesign/hero-loop-galaxy.mp4"
let heroPosterPath = "/assets/images/redesign/hero-galaxy-still.avif"
let feedPageUsesHeroVideo (html: string) =
    let masthead =
        Regex.Match(
            html,
            "<header\\b(?=[^>]*\\bprofile-masthead\\b)[^>]*>(?<inner>.*?)</header>",
            RegexOptions.IgnoreCase ||| RegexOptions.Singleline)
    if not masthead.Success then
        false
    else
        let inner = masthead.Groups["inner"].Value
        match tagWithClass "video" "profile-masthead-video" inner,
              tagWithClass "img" "profile-masthead-image" inner with
        | Some video, Some fallback ->
            attribute "poster" video = Some heroPosterPath
            && inner.Contains($"src=\"{heroVideoPath}\"", StringComparison.Ordinal)
            && inner.Contains("type=\"video/mp4\"", StringComparison.Ordinal)
            && attribute "controls" video = Some "controls"
            && attribute "muted" video = Some "muted"
            && attribute "loop" video = Some "loop"
            && attribute "playsinline" video = Some "playsinline"
            && attribute "preload" video = Some "none"
            && attribute "data-masthead-autoplay" video = Some "true"
            && attribute "src" fallback = Some heroPosterPath
            && (attribute "alt" fallback |> Option.exists (String.IsNullOrWhiteSpace >> not))
            && not (inner.Contains("monument-valley-", StringComparison.Ordinal))
            && not (inner.Contains("profile-masthead-credit", StringComparison.Ordinal))
            && not (Regex.IsMatch(inner, "<picture\\b", RegexOptions.IgnoreCase))
        | _ -> false

printfn "=== Redesign profile-page presentation ==="

printfn "\nHomepage masthead"
for copy in
    [ "Hi, I&#39;m "
      "Creator based in Chicago."
      "Interested in AI, open source, the open web, nature and the relationship between humanity and technology." ] do
    check $"Homepage contains approved copy: {copy}" (home.Contains(copy, StringComparison.Ordinal))
check "Homepage removes the superseded intro" (
    not (home.Contains("Latest updates from across the site", StringComparison.Ordinal)))
check "Homepage keeps the hidden h-card identity" (
    home.Contains("p-name microformat-hidden", StringComparison.Ordinal)
    && home.Contains("u-url u-uid microformat-hidden", StringComparison.Ordinal)
    && home.Contains("u-email microformat-hidden", StringComparison.Ordinal)
    && home.Contains("p-job-title microformat-hidden", StringComparison.Ordinal))
check "Homepage keeps a native avatar disclosure" (
    home.Contains("details class=\"avatar-flip\"", StringComparison.Ordinal)
    && home.Contains("<summary", StringComparison.Ordinal))
match tagWithClass "img" "avatar-flip-image" home with
| Some image ->
    check "Homepage visibly uses the exact original avatar" (attribute "src" image = Some "/avatar.png")
    check "Homepage avatar declares a compact 96px desktop size" (
        attribute "width" image = Some "96" && attribute "height" image = Some "96")
| None ->
    check "Homepage contains its avatar image" false
check "Homepage hero video and AVIF poster are copied to static output" (
    File.Exists(publicPath heroVideoPath)
    && File.Exists(publicPath heroPosterPath))
match tagWithClass "video" "profile-masthead-video" home with
| Some video ->
    check "Homepage video uses the local MP4 and matching AVIF poster" (
        attribute "poster" video = Some heroPosterPath
        && home.Contains($"src=\"{heroVideoPath}\"", StringComparison.Ordinal)
        && home.Contains("type=\"video/mp4\"", StringComparison.Ordinal))
    check "Homepage video has native pause controls and inline muted looping playback" (
        attribute "controls" video = Some "controls"
        && attribute "muted" video = Some "muted"
        && attribute "loop" video = Some "loop"
        && attribute "playsinline" video = Some "playsinline"
        && attribute "preload" video = Some "none")
    check "Homepage video does not autoplay before reduced-motion preferences are checked" (
        not (Regex.IsMatch(video.Value, "(?:^|\\s)autoplay(?:\\s|=|>)", RegexOptions.IgnoreCase))
        && attribute "data-masthead-autoplay" video = Some "true")
| None ->
    check "Homepage contains its masthead video" false
match tagWithClass "img" "profile-masthead-image" home with
| Some image ->
    check "Homepage video fallback uses the AVIF poster and descriptive text" (
        attribute "src" image = Some heroPosterPath
        && (attribute "alt" image
            |> Option.exists (fun alt -> not (String.IsNullOrWhiteSpace(alt)))))
| None ->
    check "Homepage contains an accessible static video fallback" false
check "Homepage does not repeat attribution for its own video" (
    not (home.Contains("profile-masthead-credit", StringComparison.Ordinal))
    && not (home.Contains("Muted excerpt from my Heroes by Flying Lotus video", StringComparison.Ordinal)))
check "Text-only homepage remains free of video assets and markup" (
    not (textOnlyHome.Contains("profile-masthead-video", StringComparison.Ordinal))
    && not (textOnlyHome.Contains("hero-loop-galaxy", StringComparison.Ordinal)))
let timelineRoot = publicPath "timeline"
let timelinePages =
    Directory.EnumerateFiles(timelineRoot, "index.html", SearchOption.AllDirectories)
    |> Seq.map (fun path -> Path.GetRelativePath(Path.Combine(root, "_public"), path))
    |> Seq.toList
let requiredFeedPages =
    [ "index.html"
      Path.Combine("featured", "index.html")
      Path.Combine("timeline", "all", "page", "2", "index.html")
      Path.Combine("timeline", "posts", "page", "1", "index.html")
      Path.Combine("timeline", "posts", "page", "2", "index.html")
      Path.Combine("timeline", "album-collection", "page", "1", "index.html") ]
let missingFeedPages =
    requiredFeedPages
    |> List.filter (fun relativePath ->
        not (File.Exists(Path.Combine(root, "_public", relativePath))))
let generatedFeedPages =
    (requiredFeedPages @ timelinePages)
    |> List.distinct
    |> List.filter (fun relativePath ->
        File.Exists(Path.Combine(root, "_public", relativePath)))
let invalidVideoPages =
    generatedFeedPages
    |> List.filter (fun relativePath ->
        let html = File.ReadAllText(Path.Combine(root, "_public", relativePath))
        not (feedPageUsesHeroVideo html))
let pagesWithSidebar =
    generatedFeedPages
    |> List.filter (fun relativePath ->
        let html = File.ReadAllText(Path.Combine(root, "_public", relativePath))
        Regex.IsMatch(html, "<aside\\b[^>]*class=\"[^\"]*\\bhome-explore-sidebar\\b"))
check "All generated feed routes use the same video masthead" (
    timelinePages.Length > 0
    && missingFeedPages.IsEmpty
    && invalidVideoPages.IsEmpty)
if not missingFeedPages.IsEmpty || not invalidVideoPages.IsEmpty then
    printfn "  Missing feed pages: %s" (String.Join(", ", missingFeedPages |> List.truncate 10))
    printfn "  Feed pages without the video contract: %s" (String.Join(", ", invalidVideoPages |> List.truncate 10))
check "No feed route renders the homepage-only Explore sidebar" (pagesWithSidebar.IsEmpty)
if not pagesWithSidebar.IsEmpty then
    printfn "  Feed pages with duplicate sidebar: %s" (String.Join(", ", pagesWithSidebar |> List.truncate 10))
check "Explore remains available in the shared site header" (
    Regex.IsMatch(
        home,
        "<a\\b[^>]*href=\"/explore/\"[^>]*>\\s*Explore\\s*</a>",
        RegexOptions.IgnoreCase ||| RegexOptions.Singleline))
let assetManifestPath = publicPath "/assets/design/asset-manifest.json"
check "PR 01 asset manifest is available" (File.Exists(assetManifestPath))
if File.Exists(assetManifestPath) then
    let manifest = JsonDocument.Parse(File.ReadAllText(assetManifestPath)).RootElement
    let fallback =
        manifest.GetProperty("assets").EnumerateArray()
        |> Seq.tryFind (fun asset ->
            asset.GetProperty("path").GetString() =
                "/assets/images/redesign/monument-valley-mobile-480.jpg")
    match fallback with
    | Some asset ->
        check "Original landscape provenance stays in the asset manifest" (
            asset.GetProperty("creator").GetString() = "Joseph Corl"
            && asset.GetProperty("source").GetString() =
                "https://unsplash.com/photos/milky-way-over-monument-valley-buttes-BMhglVdk3lA"
            && asset.GetProperty("licenseUrl").GetString() =
                "https://unsplash.com/license")
    | None ->
        check "Masthead exists in the PR 01 manifest" false
check "Machine identity retains the generated Doom avatar" (
    Constants.Avatar.displayPath = "/avatar-doom.png"
    && home.Contains(Constants.Avatar.displayUrl, StringComparison.Ordinal))

printfn "\nAbout page"
let aboutSource = parseAbout (Path.Combine(root, "_src", "about.md"))
let renderedBiography = convertMdToHtml aboutSource.Content
check "Main About contains the unchanged rendered biography" (
    about.Contains(renderedBiography, StringComparison.Ordinal))
check "Text-only About retains the source biography" (
    [ "I'm Luis Quintanilla."
      "I'm a creator based out of Chicago."
      "I'm passionate about:"
      "How this site is built" ]
    |> List.forall (fun text -> textOnlyAbout.Contains(text, StringComparison.Ordinal)))
match tagWithClass "img" "profile-page-avatar" about with
| Some image ->
    check "About visibly uses the exact original avatar" (attribute "src" image = Some "/avatar.png")
    check "About avatar is declared 96px" (
        attribute "width" image = Some "96" && attribute "height" image = Some "96")
| None ->
    check "About contains its avatar image" false

printfn "\nContact page"
let contactSourceHtml = convertFileToHtml (Path.Combine(root, "_src", "contact.md"))
check "Contact retains its exact authored content rendering" (
    contact.Contains(contactSourceHtml, StringComparison.Ordinal))
let contactDestinations =
    [ "/gravatar"
      "/linkedin"
      "/assets/images/contact/qr-linkedin.png"
      "/mastodon"
      "/assets/images/contact/qr-mastodon.png"
      "/github"
      "/assets/images/contact/qr-github.png"
      "/twitter"
      "/assets/images/contact/qr-twitter.png"
      "/bluesky"
      "/assets/images/contact/qr-bluesky.png"
      "/vcard.vcf"
      "/assets/images/contact/qr-vcard.png"
      "/mecard.txt"
      "/assets/images/contact/qr-mecard.png" ]
for destination in contactDestinations do
    check $"Contact retains {destination}" (
        contact.Contains($"href=\"%s{destination}\"", StringComparison.Ordinal))
for destination in
    contactDestinations
    |> List.filter (fun item ->
        item.EndsWith(".png", StringComparison.Ordinal)
        || item.EndsWith(".vcf", StringComparison.Ordinal)
        || item.EndsWith(".txt", StringComparison.Ordinal)) do
    check $"Generated Contact download/QR exists: {destination}" (File.Exists(publicPath destination))
check "Contact does not add a fake form" (
    not (Regex.IsMatch(contact, "<form\\b", RegexOptions.IgnoreCase)))
let contactPage =
    Regex.Match(
        contact,
        "<div\\b[^>]*class=\"[^\"]*\\bcontact-page\\b[^\"]*\"[^>]*>(?<content>.*?)</div>",
        RegexOptions.IgnoreCase ||| RegexOptions.Singleline)
check "Contact has no Explore pseudo-breadcrumb" (
    contactPage.Success
    && not (contactPage.Groups["content"].Value.Contains("Explore", StringComparison.Ordinal)))

let config = JsonDocument.Parse(read "staticwebapp.config.json").RootElement
let redirects =
    config.GetProperty("routes").EnumerateArray()
    |> Seq.choose (fun route ->
        let mutable redirect = Unchecked.defaultof<JsonElement>
        if route.TryGetProperty("redirect", &redirect) then
            Some (route.GetProperty("route").GetString(), redirect.GetString())
        else
            None)
    |> Map.ofSeq
for route, destination in
    [ "/github", "https://github.com/lqdev"
      "/mastodon", "https://toot.lqdev.tech/@lqdev"
      "/linkedin", "https://www.linkedin.com/in/lquintanilla01/"
      "/twitter", "https://twitter.com/ljquintanilla"
      "/gravatar", "https://gravatar.com/contactd7db6e1f14" ] do
    check $"Contact redirect target remains {route}" (
        Map.tryFind route redirects = Some destination)

if failures = 0 then
    printfn "\nALL PROFILE CHECKS PASSED"
    exit 0
else
    printfn "\n%d PROFILE CHECK(S) FAILED" failures
    exit 1
