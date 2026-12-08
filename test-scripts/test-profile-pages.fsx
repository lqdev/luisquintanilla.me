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
let about = page "about"
let contact = page "contact"
let textOnlyAbout = page (Path.Combine("text", "about"))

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
match tagWithClass "img" "profile-masthead-image" home with
| Some image ->
    let source = attribute "src" image |> Option.defaultValue ""
    check "Homepage masthead uses the approved PR 01 fallback" (
        source = "/assets/images/redesign/monument-valley-mobile-480.jpg")
    check "Homepage masthead asset exists in generated output" (
        not (String.IsNullOrWhiteSpace(source)) && File.Exists(publicPath source))
    check "Homepage masthead has descriptive alt text" (
        attribute "alt" image
        |> Option.exists (fun alt -> not (String.IsNullOrWhiteSpace(alt))))
    check "Homepage masthead selects approved mobile and desktop sources" (
        home.Contains("monument-valley-mobile-1440.avif", StringComparison.Ordinal)
        && home.Contains("monument-valley-desktop-1920.avif", StringComparison.Ordinal))
| None ->
    check "Homepage contains the Monument Valley masthead" false
let mastheadCredit =
    Regex.Match(
        home,
        "<a\\b[^>]*class=\"[^\"]*\\bprofile-masthead-credit\\b[^\"]*\"[^>]*>(?<text>.*?)</a>",
        RegexOptions.IgnoreCase ||| RegexOptions.Singleline)
check "Homepage displays image credit" (
    mastheadCredit.Success
    && mastheadCredit.Groups["text"].Value = "Photo by Joseph Corl on Unsplash"
    && not (mastheadCredit.Value.Contains("microformat-hidden", StringComparison.Ordinal))
    && mastheadCredit.Value.Contains(
        "href=\"https://unsplash.com/photos/milky-way-over-monument-valley-buttes-BMhglVdk3lA\"",
        StringComparison.Ordinal))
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
        check "Masthead provenance matches the visible credit" (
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
