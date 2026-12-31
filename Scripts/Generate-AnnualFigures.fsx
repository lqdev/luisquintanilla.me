#r "../bin/Debug/net11.0/PersonalSite.dll"

open System
open System.IO
open System.Text.Json
open Storytelling

let fail message = eprintfn "%s" message; exit 1
let args = fsi.CommandLineArgs |> Array.skip 1 |> Array.filter ((<>) "--")
let yearArg =
    match args |> Array.tryFindIndex ((=) "--year") with
    | Some index when index + 1 < args.Length -> args.[index + 1]
    | _ -> fail "Usage: dotnet fsi Scripts/Generate-AnnualFigures.fsx -- --year YYYY"; ""

let mutable year = 0
if not (Int32.TryParse(yearArg, &year)) || year < 2000 || year > 9998 then fail "--year must be a valid four-digit year."

let snapshotPath = Path.Combine("Data", "annual", string year + ".json")
if not (File.Exists(snapshotPath)) then fail $"Reviewed snapshot not found: {snapshotPath}"
let document = JsonDocument.Parse(File.ReadAllText(snapshotPath))
let root = document.RootElement
if root.GetProperty("year").GetInt32() <> year then fail "Snapshot year does not match --year."
if root.GetProperty("status").GetString() <> "final" then fail "Production figures require a reviewed final snapshot."

let readCounts (propertyName: string) =
    root.GetProperty(propertyName).EnumerateArray()
    |> Seq.map (fun item -> { Label = item.GetProperty("key").GetString(); Value = item.GetProperty("count").GetInt32() })
    |> Seq.toList

let outputDirectory = Path.Combine("_src", "assets", "presentations", $"{year}-in-review")
Directory.CreateDirectory(outputDirectory) |> ignore
let write file title description values =
    let svg = Svg.barChartSvg { Title = title; Description = description; Values = values }
    File.WriteAllText(Path.Combine(outputDirectory, file), svg, System.Text.UTF8Encoding(false))
    let compactSvg = Svg.barChartCompactSvg { Title = title; Description = description; Values = values }
    File.WriteAllText(Path.Combine(outputDirectory, Path.GetFileNameWithoutExtension(file) + "-mobile.svg"), compactSvg, System.Text.UTF8Encoding(false))

let monthNames = [| "January"; "February"; "March"; "April"; "May"; "June"; "July"; "August"; "September"; "October"; "November"; "December" |]
let months =
    readCounts "byMonth"
    |> List.map (fun item ->
        let month = Int32.Parse(item.Label.Substring(5, 2))
        { item with Label = monthNames.[month - 1] })
write "monthly.svg" $"Monthly activity in {year}" "Published and saved items by month." months

let typeLabel = function
    | "bookmarks" -> "Bookmarks"
    | "notes" -> "Notes"
    | "posts" -> "Posts"
    | "reviews" -> "Reviews"
    | "media" -> "Media"
    | "playlist-collection" -> "Playlists"
    | "presentations" -> "Presentations"
    | other -> other
let contentTypes = readCounts "byType" |> List.map (fun item -> { item with Label = typeLabel item.Label }) |> List.sortBy (fun item -> -item.Value, item.Label)
write "content-types.svg" $"Content types in {year}" "Published and saved items grouped by content type." contentTypes

let domains = readCounts "bookmarkHosts" |> List.sortBy (fun item -> -item.Value, item.Label) |> List.truncate 5
write "bookmark-domains.svg" $"Bookmark sources in {year}" "The five most frequently saved website hosts." domains
printfn "Generated annual review figures in %s" outputDirectory
