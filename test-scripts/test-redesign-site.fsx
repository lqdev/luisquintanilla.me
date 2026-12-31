// Checks the generated site for breakage a visitor would notice.
// Run from the repository root after strict generation:
//   dotnet fsi test-scripts/test-redesign-site.fsx

open System
open System.Collections.Generic
open System.IO
open System.Text.RegularExpressions

let mutable failures = 0

let check name (problems: string list) =
    if problems.IsEmpty then
        printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name
        problems |> List.truncate 10 |> List.iter (printfn "          %s")

let publicRoot = Path.GetFullPath "_public"
let read (path: string) = File.ReadAllText(Path.Join(publicRoot, path))
let group (index: int) (found: Match) = found.Groups[index].Value
let matches pattern text = Regex.Matches(text, pattern, RegexOptions.Singleline) |> Seq.toList

let known = Dictionary<string, bool>()

let isGenerated (path: string) =
    match known.TryGetValue path with
    | true, found -> found
    | _ ->
        let found = File.Exists path || File.Exists(Path.Join(path, "index.html"))
        known[path] <- found
        found

let resolve (fromFile: string) (reference: string) =
    let path = Uri.UnescapeDataString(reference.Split([| '?'; '#' |])[0])
    if path.StartsWith('/') then Path.Join(publicRoot, path)
    else Path.GetFullPath(Path.Join(Path.GetDirectoryName fromFile, path))

let isLocal (reference: string) =
    reference <> "" && not (reference.StartsWith '#') && not (reference.StartsWith "//")
    && not (Regex.IsMatch(reference, "^[A-Za-z][A-Za-z0-9+.-]*:"))

// This bookmark is stored in _src/responses, so it was never given a QR code. The live site has the same gap.
let alreadyMissing = set [ "/assets/images/qr/responses/ssh3-http3.svg" ]

let filesUsedBy (pattern: string) (extension: string) =
    Directory.EnumerateFiles(publicRoot, extension, SearchOption.AllDirectories)
    |> Seq.collect (fun file ->
        matches pattern (File.ReadAllText file) |> List.map (fun found -> file, group 1 found))
    |> Seq.toList

let missing references =
    references
    |> List.filter (fun (file, reference) ->
        isLocal reference && not (alreadyMissing.Contains reference) && not (isGenerated (resolve file reference)))
    |> List.map (fun (file, reference) -> $"{Path.GetRelativePath(publicRoot, file)} needs {reference}")

let nonEmpty name references =
    if List.isEmpty references then [ $"found no {name}, so this check tested nothing" ] else []

let pageFiles =
    filesUsedBy "<(?:link|script|img|source|video)\\b[^>]*?\\s(?:href|src|poster)=\"([^\"]+)\"" "*.html"
let cssFiles = filesUsedBy "url\\(\\s*[\"']?(?!%23)([^\"')]+)" "*.css"

check "every script, style, image and video a page uses is published" (nonEmpty "page files" pageFiles @ missing pageFiles)
check "every font and image a stylesheet uses is published" (nonEmpty "stylesheet files" cssFiles @ missing cssFiles)

let linksOn page =
    matches "<a\\b[^>]*?\\shref=\"([^\"]+)\"" (read page)
    |> List.map (fun found -> Path.Join(publicRoot, page), group 1 found)

// Explore also carries the header and footer that every page shares.
let exploreLinks = linksOn "explore/index.html" |> List.filter (snd >> isLocal)
let contactFiles =
    linksOn "contact/index.html"
    |> List.filter (fun (_, link) -> isLocal link && Path.HasExtension link)

check "Explore, the header and the footer have no dead links" (nonEmpty "links" exploreLinks @ missing exploreLinks)

let exploreHtml = read "explore/index.html"
let exploreSections =
    matches "<section class=\"explore-section\">(.*?)</section>" exploreHtml
    |> List.map (fun section ->
        let content = group 1 section
        let heading =
            matches "<h2[^>]*>(.*?)</h2>" content
            |> List.tryHead
            |> Option.map (group 1 >> System.Net.WebUtility.HtmlDecode)
            |> Option.defaultValue ""
        let links = matches "<a\\b[^>]*?href=\"([^\"]+)\"" content |> List.map (group 1)
        heading, links)

let resourcesSection = exploreSections |> List.tryFind (fst >> (=) "Resources")
let activitySection = exploreSections |> List.tryFind (fst >> (=) "Writing & activity")
let reactionLinkCount =
    exploreSections
    |> List.collect snd
    |> List.filter ((=) "/reactions/")
    |> List.length

let reactionPlacementProblems =
    [ if resourcesSection.IsNone then "missing Resources section"
      if activitySection.IsNone then "missing Writing & activity section"
      if reactionLinkCount <> 1 then $"expected one Reactions link, found {reactionLinkCount}"
      match resourcesSection with
      | Some (_, links) when links |> List.contains "/reactions/" -> yield "Resources contains Reactions"
      | _ -> ()
      match activitySection with
      | Some (_, links) ->
          if not (links |> List.contains "/reactions/") then
              yield "Writing & activity does not contain Reactions"
          let expectedOrder = [ "/bookmarks/"; "/reactions/"; "/rsvp/" ]
          let actualIndex = links |> List.tryFindIndex ((=) "/bookmarks/")
          match actualIndex with
          | Some index when links |> List.skip index |> List.truncate expectedOrder.Length = expectedOrder -> ()
          | _ -> yield "Bookmarks, Reactions, and RSVPs are not consecutive in the expected order"
      | None -> () ]

check "Explore lists Reactions once under Writing & activity" reactionPlacementProblems

check "every file offered on Contact is published" (nonEmpty "files" contactFiles @ missing contactFiles)

let home = read "index.html"

check "the homepage still identifies the author to IndieWeb tools" (
    [ "h-card", "class=\"[^\"]*\\bh-card\\b"
      "u-uid link to the site", "<a\\b(?=[^>]*\\bu-uid\\b)(?=[^>]*href=\"https://lqdev\\.me/\")"
      "p-name", "class=\"[^\"]*\\bp-name\\b" ]
    |> List.filter (fun (_, pattern) -> not (Regex.IsMatch(home, pattern)))
    |> List.map (fun (name, _) -> $"missing {name}"))

let videos = matches "<video\\b[^>]*>" home |> List.map (group 0)

check "homepage video waits for the reduced-motion setting" (
    nonEmpty "video" videos
    @ (videos |> List.filter (fun video -> Regex.IsMatch(video, "\\sautoplay(?=[\\s=>])"))))

let luminance (hex: string) =
    let channel offset =
        let value = float (Convert.ToInt32(hex.Substring(offset, 2), 16)) / 255.0
        if value <= 0.04045 then value / 12.92 else Math.Pow((value + 0.055) / 1.055, 2.4)
    0.2126 * channel 1 + 0.7152 * channel 3 + 0.0722 * channel 5

let contrast first second =
    let lighter, darker = max (luminance first) (luminance second), min (luminance first) (luminance second)
    (lighter + 0.05) / (darker + 0.05)

let themes =
    matches "([^{}]+)\\{([^{}]*--background:[^{}]*)\\}" (read "assets/css/custom/desert-observatory-tokens.css")
    |> List.map (fun block ->
        (group 1 block).Trim(),
        matches "--([a-z-]+):\\s*(#[0-9A-Fa-f]{6})" (group 2 block)
        |> List.map (fun token -> group 1 token, group 2 token)
        |> Map.ofList)

// WCAG 2.2 AA: 4.5 for text, 3 for focus outlines.
let pairs =
    [ for surface in [ "background"; "surface" ] do
          for text in [ "text"; "muted"; "accent"; "type"; "tag" ] do
              text, surface, 4.5
          "focus", surface, 3.0
      "on-accent", "accent", 4.5 ]

check "text and focus colours are readable in every appearance" (
    nonEmpty "themes" themes
    @ [ for selector, colours in themes do
            for foreground, background, minimum in pairs do
                match colours.TryFind foreground, colours.TryFind background with
                | Some first, Some second when contrast first second >= minimum -> ()
                | Some first, Some second ->
                    $"{selector}: {foreground} on {background} is {contrast first second:F2}, needs {minimum}"
                | _ -> $"{selector}: {foreground} or {background} has no colour" ])

if failures > 0 then
    printfn "%d CHECK(S) FAILED" failures
    exit 1

printfn "ALL CHECKS PASSED"
