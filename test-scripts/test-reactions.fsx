#r "../bin/Debug/net11.0/PersonalSite.dll"

open System
open System.IO
open System.Text.Json
open System.Xml.Linq
open Domain
open Reactions
open RollsBuilder

let check name condition =
    if not condition then failwith $"FAIL: {name}"
    printfn "PASS: %s" name

let rejects name action =
    try action (); failwith $"FAIL: {name} (did not reject)"
    with :? ArgumentException -> printfn "PASS: %s" name

let urlCases = File.ReadAllText("test-scripts/reaction-url-cases.json") |> JsonSerializer.Deserialize<JsonElement array>
urlCases |> Array.iter (fun item ->
    let input = item.GetProperty("input").GetString()
    let expected = item.GetProperty("expected").GetString()
    check $"shared URL key {input}" (normalizeUrl input = expected))
rejects "unsafe URL scheme" (fun () -> normalizeUrl "file:///etc/passwd" |> ignore)
rejects "URL credentials" (fun () -> normalizeUrl "https://user:pass@example.org/a" |> ignore)
rejects "URL control character" (fun () -> normalizeUrl ("https://example.org/" + string (char 10)) |> ignore)

for emoji in [ "❤️"; "👏🏽"; "🇲🇽"; "👨‍👩‍👧"; "1️⃣" ] do
    check $"accept emoji {emoji}" (isSingleEmoji emoji)
for text in [ ""; "1"; "A"; "👏😂"; "👏 great" ] do
    check $"reject {text}" (not (isSingleEmoji text))

let instant = DateTimeOffset.Parse("2026-12-29T18:37:52Z")
let row = { Url = "https://example.org/a?x=1&y=2#intro"; Title = " R&D   <notes> "; Reaction = "👏🏽"; DateAdded = instant }
let validated = validateRow row
check "title whitespace normalization" (validated.Title = "R&D <notes>")
check "date uses canonical UTC seconds" (formatUtc validated.DateAdded = "2026-12-29T18:37:52Z")
check "reaction ID is stable for a URL" (fragmentId validated.Url = fragmentId validated.Url)
check "reaction ID is lowercase SHA-256" (System.Text.RegularExpressions.Regex.IsMatch(fragmentId validated.Url, "^reaction-[0-9a-f]{64}$"))
check "single row sorts" ((sortAndValidate [| row |]).Length = 1)
rejects "duplicate URL keys" (fun () -> sortAndValidate [| row; { row with Url = "HTTPS://EXAMPLE.ORG:443/a?x=1&y=2#intro" } |] |> ignore)

let outputRoot = Environment.GetEnvironmentVariable("REACTIONS_PREVIEW_ROOT") |> Option.ofObj |> Option.defaultValue "_public"
let htmlPath = Path.GetFullPath(Path.Join(outputRoot, "reactions", "index.html"))
let jsonPath = Path.GetFullPath(Path.Join(outputRoot, "reactions", "index.jsonld"))
let rssPath = Path.GetFullPath(Path.Join(outputRoot, "reactions", "index.rss"))
if File.Exists htmlPath && File.Exists jsonPath && File.Exists rssPath then
    let html = File.ReadAllText htmlPath
    let json = File.ReadAllText jsonPath
    use sourceRows = JsonDocument.Parse(File.ReadAllText("Data/reactions.json"))
    let expectedCount = sourceRows.RootElement.GetArrayLength()
    let rss = XDocument.Load(rssPath)
    let rssItems = rss.Root.Element(XName.Get "channel").Elements(XName.Get "item") |> Seq.toArray
    use generatedJson = JsonDocument.Parse(json)
    let mainEntity = generatedJson.RootElement.GetProperty("mainEntity")
    check "generated page, JSON-LD, and RSS match source count" (html.Contains("Things I’ve reacted to around the web.") && html.Contains("type=\"application/ld+json\" href=\"/reactions/index.jsonld\"") && mainEntity.GetProperty("numberOfItems").GetInt32() = expectedCount && mainEntity.GetProperty("itemListElement").GetArrayLength() = expectedCount && rssItems.Length = expectedCount)
    check "generated page keeps the main landmark" (not (html.Contains("class=\"reactions-page\" id=\"main-content\"")))
else
    printfn "SKIP: generated output checks (run the strict site build first)"

let fixtureRoot = Path.Combine(Path.GetTempPath(), "lqdev-reactions-test-" + Guid.NewGuid().ToString("N"))
try
    buildReactionsPageTo fixtureRoot [||]
    let emptyHtml = File.ReadAllText(Path.Combine(fixtureRoot, "reactions", "index.html"))
    use emptyDoc = JsonDocument.Parse(File.ReadAllText(Path.Combine(fixtureRoot, "reactions", "index.jsonld")))
    let emptyRss = XDocument.Load(Path.Combine(fixtureRoot, "reactions", "index.rss"))
    check "empty collection keeps its message and linked-data array" (emptyHtml.Contains("No reactions yet.") && emptyDoc.RootElement.GetProperty("mainEntity").GetProperty("itemListElement").GetArrayLength() = 0)
    check "JSON-LD alternate link and one page landmark" (emptyHtml.Contains("type=\"application/ld+json\" href=\"/reactions/index.jsonld\"") && not (emptyHtml.Contains("class=\"reactions-page\" id=\"main-content\"")))
    check "empty RSS is valid and has no items" (emptyRss.Root.Attribute(XName.Get "version").Value = "2.0" && (emptyRss.Root.Element(XName.Get "channel").Elements(XName.Get "item") |> Seq.isEmpty))
    let older = { row with DateAdded = DateTimeOffset.Parse("2026-12-30T04:30:00Z") }
    let newer = { row with Url = "https://example.org/new"; Title = "Newest"; Reaction = "❤️"; DateAdded = DateTimeOffset.Parse("2026-12-30T05:30:00Z") }
    buildReactionsPageTo fixtureRoot [| older; newer |]
    let fixtureHtml = File.ReadAllText(Path.Combine(fixtureRoot, "reactions", "index.html"))
    let fixtureJson = File.ReadAllText(Path.Combine(fixtureRoot, "reactions", "index.jsonld"))
    let fixtureRss = XDocument.Load(Path.Combine(fixtureRoot, "reactions", "index.rss"))
    check "escaped hostile-looking title in HTML" (fixtureHtml.Contains("R&amp;D &lt;notes&gt;"))
    check "two Eastern local calendar day groups" (fixtureHtml.Contains("December 30, 2026") && fixtureHtml.Contains("December 29, 2026"))
    check "reaction filter starts hidden" (fixtureHtml.Contains("data-reaction-filters=\"\" role=\"group\" hidden=\"\""))
    check "Microformats2 reaction and feed markup" (fixtureHtml.Contains("h-feed") && fixtureHtml.Contains("h-entry") && fixtureHtml.Contains("p-content") && fixtureHtml.Contains("u-in-reply-to") && fixtureHtml.Contains("dt-published"))
    let feedItems = fixtureRss.Root.Element(XName.Get "channel").Elements(XName.Get "item") |> Seq.toArray
    check "RSS items and stable permalinks" (feedItems.Length = 2 && feedItems[0].Element(XName.Get "guid").Value = Constants.Urls.canonical.TrimEnd('/') + "/reactions/#" + fragmentId newer.Url && feedItems[0].Element(XName.Get "title").Value = newer.Reaction + " " + newer.Title)
    check "reactions RSS discovery precedes global feed links" (fixtureHtml.Contains("/reactions/index.rss") && not (fixtureHtml.Contains("/feed/feed.xml")))
    let xmlUnsafe = { row with Url = "https://example.org/xml-invalid"; Title = "Invalid\u0001 control 😀"; Reaction = "🔥" }
    buildReactionsPageTo fixtureRoot [| xmlUnsafe |]
    let safeRss = XDocument.Load(Path.Combine(fixtureRoot, "reactions", "index.rss"))
    let safeTitle = safeRss.Root.Element(XName.Get "channel").Element(XName.Get "item").Element(XName.Get "title").Value
    check "RSS title removes XML-invalid controls and preserves supplementary Unicode" (safeTitle = "🔥 Invalid control 😀")
    use parsed = JsonDocument.Parse(fixtureJson)
    let items = parsed.RootElement.GetProperty("mainEntity").GetProperty("itemListElement")
    check "linked-data array count and newest-first order" (items.GetArrayLength() = 2 && items[0].GetProperty("item").GetProperty("object").GetProperty("url").GetString() = newer.Url)
    check "JSON-LD action ID matches stable reaction permalink" (items[0].GetProperty("item").GetProperty("@id").GetString() = Constants.Urls.canonical.TrimEnd('/') + "/reactions/#" + fragmentId newer.Url)
    check "linked-data preserves exact emoji and UTC instant" (items[1].GetProperty("item").GetProperty("name").GetString() = older.Reaction && items[1].GetProperty("item").GetProperty("startTime").GetString() = "2026-12-30T04:30:00Z")
    let many = [| for index in 1 .. 1000 -> { row with Url = $"https://example.org/{index}"; Title = $"Entry {index}"; DateAdded = DateTimeOffset.Parse("2026-12-29T18:37:52Z").AddSeconds(float index) } |]
    buildReactionsPageTo fixtureRoot many
    let files = Directory.GetFiles(Path.Combine(fixtureRoot, "reactions"))
    let largeHtmlPath = Path.Combine(fixtureRoot, "reactions", "index.html")
    let largeJsonPath = Path.Combine(fixtureRoot, "reactions", "index.jsonld")
    use largeDoc = JsonDocument.Parse(File.ReadAllText(largeJsonPath))
    let largeRssPath = Path.Combine(fixtureRoot, "reactions", "index.rss")
    let largeRss = XDocument.Load(largeRssPath)
    check "1,000 rows retain exactly three generated files" (files.Length = 3 && largeDoc.RootElement.GetProperty("mainEntity").GetProperty("numberOfItems").GetInt32() = 1000 && (largeRss.Root.Element(XName.Get "channel").Elements(XName.Get "item") |> Seq.length) = 1000)
    printfn "1,000-row fixture bytes: HTML=%d JSON-LD=%d RSS=%d" (FileInfo(largeHtmlPath).Length) (FileInfo(largeJsonPath).Length) (FileInfo(largeRssPath).Length)
finally
    if Directory.Exists(fixtureRoot) then Directory.Delete(fixtureRoot, true)
