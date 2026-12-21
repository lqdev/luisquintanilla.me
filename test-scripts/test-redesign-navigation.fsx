// PR 02 regression guard: Explore must be generated from the navigation and
// registered-destination sources, and every linked destination must still exist.
// Run from the project root after `dotnet build`.

#r "../bin/Debug/net11.0/Giraffe.ViewEngine.dll"
#r "../bin/Debug/net11.0/PersonalSite.dll"

open System
open System.IO
open System.Text.Json
open System.Text.RegularExpressions
open Giraffe.ViewEngine
open Navigation

let mutable failures = 0
let check name condition =
    if condition then
        printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name

let normalizeHref (href: string) =
    if href = "/" then "/" else href.TrimEnd('/')

let desktopLinks =
    desktopSections
    |> List.collect (fun section ->
        match section with
        | NavSection.LinkGroup links -> links |> List.map (fun link -> link.Href)
        | NavSection.DropdownGroup(_, _, _, entries) ->
            entries
            |> List.choose (fun entry ->
                match entry with
                | NavMenuEntry.MenuLink link -> Some link.Href
                | NavMenuEntry.MenuDivider -> None))

let registeredLinks =
    SiteDestinations.registeredPublicDestinations
    |> List.map (fun destination -> destination.Href)

let exploreLinks =
    exploreSections
    |> List.collect (fun section -> section.Links)
    |> List.map (fun link -> link.Href)

let routeFile (href: string) =
    let relative =
        href.TrimStart('/').Replace('/', Path.DirectorySeparatorChar)
    let direct = Path.Join("_public", relative)
    if href.EndsWith("/", StringComparison.Ordinal) || href = "/" || Directory.Exists(direct) then
        Path.Join(direct, "index.html")
    else
        direct

let renderedHeader =
    siteHeader
    |> List.map RenderView.AsString.xmlNode
    |> String.concat ""

check
    "shared brand provides a CSS-mask mark and image fallback"
    (renderedHeader.Contains("site-brand-mark")
     && renderedHeader.Contains("lq9a-rounded.svg")
     && renderedHeader.Contains("site-brand-wordmark"))

printfn "=== PR 02 navigation and route guard ==="

check
    "every desktop navigation href appears in Explore"
    (desktopLinks |> List.forall (fun href -> exploreLinks |> List.exists (fun actual -> normalizeHref actual = normalizeHref href)))

check
    "every registered public destination appears in Explore"
    (registeredLinks |> List.forall (fun href -> exploreLinks |> List.exists (fun actual -> normalizeHref actual = normalizeHref href)))

let distinctExploreLinks =
    exploreLinks
    |> List.map normalizeHref
    |> List.distinct

check
    "Explore has no duplicate destinations"
    (distinctExploreLinks.Length = exploreLinks.Length)

check
    "every Explore destination was generated"
    (exploreLinks |> List.forall (routeFile >> File.Exists))

let fixturesPath = Path.Join("test-scripts", "redesign", "fixtures.json")
let fixtures = JsonDocument.Parse(File.ReadAllText(fixturesPath))
let fixtureRoutes =
    fixtures.RootElement.GetProperty("routes").EnumerateObject()
    |> Seq.choose (fun property ->
        if property.Value.ValueKind = JsonValueKind.String
        then Some (property.Value.GetString())
        else None)
    |> Seq.toList

check
    "all PR 00 representative routes remain generated"
    (fixtureRoutes |> List.forall (routeFile >> File.Exists))

check
    "generated Explore page exists"
    (File.Exists(Path.Join("_public", "explore", "index.html")))

let homepage = File.ReadAllText(Path.Join("_public", "index.html"))
let hasNamedFooterLink href label =
    let pattern =
        $"<a\\b(?=[^>]*\\brel=\"me\")(?=[^>]*\\bhref=\"{Regex.Escape(href)}\")(?=[^>]*\\baria-label=\"{Regex.Escape(label)}\")[^>]*>"
    Regex.IsMatch(homepage, pattern, RegexOptions.IgnoreCase)

for href, label in
    [ "https://toot.lqdev.tech/@lqdev", "Mastodon"
      "https://github.com/lqdev", "GitHub"
      "https://twitter.com/ljquintanilla", "Twitter"
      "https://www.linkedin.com/in/lquintanilla01/", "LinkedIn"
      "mailto:lqdev@outlook.com", "Email" ] do
    check $"footer {label} link has an accessible name" (hasNamedFooterLink href label)

printfn ""
if failures = 0 then
    printfn "ALL CHECKS PASSED (%d Explore destinations, %d representative routes)" exploreLinks.Length fixtureRoutes.Length
    exit 0
else
    printfn "%d CHECK(S) FAILED" failures
    exit 1
