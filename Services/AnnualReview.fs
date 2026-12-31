module AnnualReview

open System
open System.Globalization
open System.Diagnostics
open System.IO
open System.Text.RegularExpressions
open System.Text.Json
open System.Text.Json.Serialization
open UnifiedFeeds

type ReviewWindow = {
    Year: int
    EndExclusive: DateOnly
}

type Count = {
    Key: string
    Count: int
}

type DayCount = {
    Date: DateOnly
    Count: int
}

type Snapshot = {
    SchemaVersion: int
    Status: string
    Year: int
    TimeZone: string
    Start: DateOnly
    EndExclusive: DateOnly
    SourceCommit: string
    Total: int
    ByType: Count list
    ByMonth: Count list
    ByDay: DayCount list
    ActiveDays: int
    ResponsesByType: Count list
    BookmarkHosts: Count list
    UniqueBookmarkHosts: int
    Excluded: Count list
}

type private NormalizedItem = {
    Id: string
    Kind: string
    Date: DateOnly
    ResponseType: string option
    TargetHost: string option
    Tags: Set<string>
}

let private zone = TimeZoneInfo.FindSystemTimeZoneById("America/Chicago")

let private tryLocalDate (value: string) =
    let mutable dateOnly = DateOnly.MinValue
    let mutable timestamp = DateTimeOffset.MinValue
    if DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, &dateOnly) then
        Some dateOnly
    elif DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, &timestamp) then
        let local = TimeZoneInfo.ConvertTime(timestamp, zone)
        Some(DateOnly.FromDateTime(local.DateTime))
    else None

let private canonicalId (url: string) =
    if String.IsNullOrWhiteSpace(url) then ""
    else
        match Uri.TryCreate(url, UriKind.Absolute) with
        | true, uri -> uri.GetLeftPart(UriPartial.Path).TrimEnd('/')
        | _ ->
            let path = url.Split([|'?'; '#'|], StringSplitOptions.None).[0].Trim()
            let normalized = if path.StartsWith('/') then path else "/" + path
            let withoutTrailing = normalized.TrimEnd('/')
            if String.IsNullOrEmpty(withoutTrailing) then "/" else withoutTrailing

let private targetHost (target: string option) =
    match target with
    | None -> None
    | Some value ->
        match Uri.TryCreate(value, UriKind.Absolute) with
        | true, uri when uri.Scheme = Uri.UriSchemeHttp || uri.Scheme = Uri.UriSchemeHttps ->
            Some(uri.IdnHost.TrimEnd('.').ToLowerInvariant())
        | _ -> None

let private isGeneratedNote (item: UnifiedFeedItem) =
    item.ContentType = "notes"
    && ((item.Tags |> Array.exists (fun tag -> String.Equals(tag, "weeklysummary", StringComparison.OrdinalIgnoreCase)))
        || item.Url.Contains("-weekly-post-summary", StringComparison.OrdinalIgnoreCase))

let private isAnnualReview (item: UnifiedFeedItem) =
    item.Tags |> Array.exists (fun tag -> String.Equals(tag, "annualreview", StringComparison.OrdinalIgnoreCase))

let private includedKinds =
    set [ "posts"; "notes"; "bookmarks"; "responses"; "reviews"; "media"; "snippets"; "presentations"; "album-collection"; "playlist-collection" ]

let private countBy key items =
    items
    |> Seq.groupBy key
    |> Seq.map (fun (name, values) -> { Key = name; Count = Seq.length values })
    |> Seq.sortBy (fun item -> (-item.Count, item.Key))
    |> Seq.toList

/// Aggregates public unified feed projections for a single explicit reporting window.
let aggregate (window: ReviewWindow) (sourceCommit: string) (source: UnifiedFeedItem list) : Result<Snapshot, string list> =
    if window.Year < 1 || window.Year > 9998 then
        Error [ "The review year must be between 0001 and 9998." ]
    elif window.EndExclusive <= DateOnly(window.Year, 1, 1) || window.EndExclusive > DateOnly(window.Year + 1, 1, 1) then
        Error [ "The exclusive cutoff must be after January 1 and no later than the next January 1." ]
    else
        let startDate = DateOnly(window.Year, 1, 1)
        let excluded =
            [ "unsupported-type", source |> List.filter (fun item -> not (includedKinds.Contains(item.ContentType))) |> List.length
              "generated-weekly-summary", source |> List.filter isGeneratedNote |> List.length
              "annual-review-recursion", source |> List.filter isAnnualReview |> List.length
              "legacy-bookmark-response", source |> List.filter (fun item -> item.ContentType = "responses" && item.ResponseType = Some "bookmark") |> List.length ]
            |> List.map (fun (key, count) -> { Key = key; Count = count })

        let candidateItems =
            source
            |> List.filter (fun item ->
                includedKinds.Contains(item.ContentType)
                && not (isGeneratedNote item)
                && not (isAnnualReview item)
                && not (item.ContentType = "responses" && item.ResponseType = Some "bookmark"))

        let parsed =
            candidateItems
            |> List.map (fun item -> item, tryLocalDate item.Date)

        let invalidDates = parsed |> List.choose (fun (item, date) -> if date.IsNone then Some item.Url else None)
        if not invalidDates.IsEmpty then
            Error (invalidDates |> List.map (fun url -> $"Invalid publication date for {url}"))
        else
            let normalized =
                parsed
                |> List.choose (fun (item, date) ->
                    let localDate = date.Value
                    if localDate < startDate || localDate >= window.EndExclusive then None
                    else
                        Some {
                            Id = canonicalId item.Url
                            Kind = item.ContentType
                            Date = localDate
                            ResponseType = if item.ContentType = "responses" then item.ResponseType |> Option.defaultValue "other" |> Some else None
                            TargetHost = if item.ContentType = "bookmarks" then targetHost item.TargetUrl else None
                            Tags = item.Tags |> Array.map (fun tag -> tag.Trim().ToLowerInvariant()) |> Array.filter (String.IsNullOrWhiteSpace >> not) |> Set.ofArray
                        })

            let conflictingIds =
                normalized
                |> List.groupBy (fun item -> item.Id)
                |> List.choose (fun (id, records) ->
                    let definitions = records |> List.map (fun item -> item.Kind, item.Date, item.ResponseType, item.TargetHost) |> Set.ofList
                    if String.IsNullOrWhiteSpace(id) || definitions.Count > 1 then Some id else None)

            if not conflictingIds.IsEmpty then
                Error (conflictingIds |> List.map (fun id -> $"Missing or conflicting canonical publication identity: {id}"))
            else
                let uniqueItems = normalized |> List.distinctBy (fun item -> item.Id)
                let byType = countBy (fun item -> item.Kind) uniqueItems
                let dailyCounts =
                    uniqueItems
                    |> Seq.groupBy (fun item -> item.Date)
                    |> Seq.map (fun (date, items) -> date, Seq.length items)
                    |> Map.ofSeq
                let dayCount = window.EndExclusive.DayNumber - startDate.DayNumber
                let daily =
                    [ for offset in 0 .. dayCount - 1 do
                        let date = startDate.AddDays(offset)
                        { Date = date; Count = dailyCounts |> Map.tryFind date |> Option.defaultValue 0 } ]
                let byMonth =
                    daily
                    |> List.groupBy (fun item -> item.Date.ToString("yyyy-MM", CultureInfo.InvariantCulture))
                    |> List.map (fun (month, days) -> { Key = month; Count = days |> List.sumBy (fun day -> day.Count) })
                    |> List.sortBy (fun item -> item.Key)
                let responses = uniqueItems |> List.filter (fun item -> item.Kind = "responses")
                let bookmarks = uniqueItems |> List.filter (fun item -> item.Kind = "bookmarks")
                let hostCounts =
                    bookmarks
                    |> List.choose (fun item -> item.TargetHost)
                    |> countBy id

                let status = if window.EndExclusive = DateOnly(window.Year + 1, 1, 1) then "final" else "preview"
                Ok {
                    SchemaVersion = 1
                    Status = status
                    Year = window.Year
                    TimeZone = "America/Chicago"
                    Start = startDate
                    EndExclusive = window.EndExclusive
                    SourceCommit = sourceCommit
                    Total = uniqueItems.Length
                    ByType = byType
                    ByMonth = byMonth
                    ByDay = daily
                    ActiveDays = daily |> List.filter (fun day -> day.Count > 0) |> List.length
                    ResponsesByType = countBy (fun item -> item.ResponseType |> Option.defaultValue "other") responses
                    BookmarkHosts = hostCounts
                    UniqueBookmarkHosts = hostCounts.Length
                    Excluded = excluded
                }

let serialize (snapshot: Snapshot) =
    let options = JsonSerializerOptions(WriteIndented = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase)
    options.Converters.Add(JsonStringEnumConverter())
    JsonSerializer.Serialize(snapshot, options) + Environment.NewLine

let withFinalOption (args: string array) (snapshot: Snapshot) =
    if Array.contains "--final" args then { snapshot with Status = "final" }
    else snapshot

let private optionValue (args: string array) (name: string) =
    args
    |> Array.tryFindIndex ((=) name)
    |> Option.bind (fun index -> if index + 1 < args.Length then Some args.[index + 1] else None)

let private runGit arguments =
    use git = new Process()
    git.StartInfo.FileName <- "git"
    git.StartInfo.WorkingDirectory <- Directory.GetCurrentDirectory()
    git.StartInfo.RedirectStandardOutput <- true
    git.StartInfo.RedirectStandardError <- true
    git.StartInfo.UseShellExecute <- false
    arguments |> List.iter git.StartInfo.ArgumentList.Add
    if git.Start() then
        let output = git.StandardOutput.ReadToEnd().Trim()
        git.WaitForExit()
        if git.ExitCode = 0 then Ok output
        else Error (git.StandardError.ReadToEnd().Trim())
    else Error "Could not start git."

/// Writes a reviewed preview or explicitly finalized editorial snapshot after validating provenance.
let exportFromArgs (args: string array) (items: UnifiedFeedItem list) =
    let required name = optionValue args name |> Option.filter (String.IsNullOrWhiteSpace >> not)
    match required "--annual-review-export", required "--review-year", required "--review-end-exclusive", required "--review-source-commit" with
    | Some outputArg, Some yearText, Some endText, Some sourceCommit ->
        let mutable year = 0
        let mutable endExclusive = DateOnly.MinValue
        if not (Regex.IsMatch(yearText, "^[0-9]{4}$") && Int32.TryParse(yearText, NumberStyles.None, CultureInfo.InvariantCulture, &year)) then
            Error "--review-year must be a four-digit calendar year."
        elif not (DateOnly.TryParseExact(endText, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, &endExclusive)) then
            Error "--review-end-exclusive must use YYYY-MM-DD."
        elif not (Regex.IsMatch(sourceCommit, "^[0-9a-fA-F]{40}$")) then
            Error "--review-source-commit must be a full 40-character Git SHA."
        elif not (Path.IsPathFullyQualified(outputArg)) then
            Error "--annual-review-export must be an absolute path outside the site repository."
        else
            match runGit [ "rev-parse"; "--show-toplevel" ], runGit [ "rev-parse"; "HEAD" ], runGit [ "status"; "--porcelain" ] with
            | Ok repoRoot, Ok head, Ok status when not (String.IsNullOrWhiteSpace(status)) ->
                Error "Annual export requires a clean worktree so the snapshot provenance is reproducible."
            | Ok repoRoot, Ok head, Ok _ when not (String.Equals(head, sourceCommit, StringComparison.OrdinalIgnoreCase)) ->
                Error $"--review-source-commit does not match HEAD ({head})."
            | Ok repoRoot, Ok _, Ok _ ->
                let outputPath = Path.GetFullPath(outputArg)
                let normalizedRoot = Path.GetFullPath(repoRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + string Path.DirectorySeparatorChar
                if outputPath.StartsWith(normalizedRoot, StringComparison.OrdinalIgnoreCase) then
                    Error "Write the snapshot outside the repository, review it, then copy an approved file into Data/annual."
                else
                    let window = { Year = year; EndExclusive = endExclusive }
                    match aggregate window sourceCommit items with
                    | Error errors -> Error(String.concat Environment.NewLine errors)
                    | Ok snapshot ->
                        let snapshot = withFinalOption args snapshot
                        try
                            let parent = Path.GetDirectoryName(outputPath)
                            if String.IsNullOrWhiteSpace(parent) then Error "The output path must have a parent directory."
                            else
                                Directory.CreateDirectory(parent) |> ignore
                                let tempPath = outputPath + ".tmp-" + Guid.NewGuid().ToString("N")
                                try
                                    File.WriteAllText(tempPath, serialize snapshot, System.Text.UTF8Encoding(false))
                                    File.Move(tempPath, outputPath, true)
                                    Ok outputPath
                                finally
                                    if File.Exists(tempPath) then File.Delete(tempPath)
                        with ex -> Error $"Could not write annual snapshot: {ex.Message}"
            | Error error, _, _ | _, Error error, _ | _, _, Error error -> Error $"Git provenance check failed: {error}"
    | _ -> Error "Annual export requires --annual-review-export, --review-year, --review-end-exclusive, and --review-source-commit. Add --final to close the review before the calendar year ends."
