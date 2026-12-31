module Reactions

open System
open System.Globalization
open System.IO
open System.Security.Cryptography
open System.Text
open System.Text.RegularExpressions
open Domain

let private isControl (value: string) = value |> Seq.exists Char.IsControl

/// Canonical write and comparison key for public HTTP(S) URLs.
let normalizeUrl (value: string) =
    if isNull value then invalidArg "value" "URL is required."
    if isControl value then invalidArg "value" "URL cannot contain control characters."
    let trimmed = value.Trim()
    if trimmed.Length = 0 || isControl trimmed then invalidArg "value" "URL is required and cannot contain control characters."
    match Uri.TryCreate(trimmed, UriKind.Absolute) with
    | true, uri when (uri.Scheme = Uri.UriSchemeHttp || uri.Scheme = Uri.UriSchemeHttps)
                     && String.IsNullOrWhiteSpace(uri.UserInfo) && not (String.IsNullOrWhiteSpace(uri.Host)) ->
        let builder = UriBuilder(uri)
        builder.Scheme <- uri.Scheme.ToLowerInvariant()
        builder.Host <- uri.IdnHost.ToLowerInvariant()
        if (builder.Scheme = Uri.UriSchemeHttp && builder.Port = 80)
           || (builder.Scheme = Uri.UriSchemeHttps && builder.Port = 443) then builder.Port <- -1
        if String.IsNullOrEmpty(builder.Path) then builder.Path <- "/"
        builder.Uri.AbsoluteUri
    | _ -> invalidArg "value" "URL must be an absolute HTTP or HTTPS URL without credentials."

let private isEmojiBase scalar =
    (scalar >= 0x1F000 && scalar <= 0x1FAFF)
    || (scalar >= 0x2600 && scalar <= 0x27BF)
    || (scalar >= 0x2300 && scalar <= 0x23FF)

let private rgiEmoji = lazy (
    File.ReadAllLines(Path.Join("Scripts", "emoji-test.txt"))
    |> Array.choose (fun line ->
        let parts = line.Split(';', 2)
        if parts.Length = 2 && parts[1].TrimStart().StartsWith("fully-qualified", StringComparison.Ordinal) then
            let codepoints = parts[0].Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries)
            let text = codepoints |> Array.map (fun hex -> Rune(Convert.ToInt32(hex, 16)).ToString()) |> String.concat ""
            Some text
        else None)
    |> Set.ofArray)

/// Accept only one sequence listed as fully-qualified in pinned Unicode 18.0 emoji-test data.
let isSingleEmoji (value: string) =
    if String.IsNullOrWhiteSpace(value) then false
    else rgiEmoji.Value.Contains(value.Trim())

let validateTitle (value: string) =
    let normalized =
        if isNull value then ""
        else Regex.Replace(value, "\\s+", " ", RegexOptions.CultureInvariant).Trim()
    let scalars = normalized.EnumerateRunes() |> Seq.length
    if scalars > 300 then invalidArg "value" "Title must be at most 300 Unicode scalar values."
    normalized

let validateRow (row: Reaction) =
    if isNull (box row) then invalidArg "row" "Reaction row is null."
    let url = normalizeUrl row.Url
    let reaction = if isNull row.Reaction then "" else row.Reaction.Trim()
    if not (isSingleEmoji reaction) then invalidArg "row" "Reaction must be one emoji grapheme."
    let title = validateTitle row.Title
    if String.IsNullOrWhiteSpace(title) then invalidArg "row" "Reaction title is required."
    if row.DateAdded = DateTimeOffset.MinValue then invalidArg "row" "dateAdded is required."
    { row with Url = url; Title = title; Reaction = reaction; DateAdded = row.DateAdded.ToUniversalTime() }

let sortAndValidate (rows: Reaction array) =
    if isNull rows then invalidArg "rows" "Reaction data must be a JSON array."
    let checkedRows = rows |> Array.map validateRow
    let duplicate = checkedRows |> Array.countBy (fun row -> row.Url) |> Array.tryFind (fun (_, count) -> count > 1)
    match duplicate with
    | Some (url, _) -> invalidArg "rows" $"Duplicate reaction URL key: {url}"
    | None -> ()
    checkedRows |> Array.sortWith (fun left right ->
        let byDate = compare right.DateAdded left.DateAdded
        if byDate <> 0 then byDate else StringComparer.Ordinal.Compare(left.Url, right.Url))

let formatUtc (value: DateTimeOffset) =
    let utc = value.ToUniversalTime()
    let baseText = utc.ToString("yyyy-MM-dd'T'HH:mm:ss", CultureInfo.InvariantCulture)
    if utc.Ticks % TimeSpan.TicksPerSecond = 0L then baseText + "Z"
    else
        let fraction = (utc.Ticks % TimeSpan.TicksPerSecond).ToString("D7", CultureInfo.InvariantCulture).TrimEnd('0')
        baseText + "." + fraction + "Z"

/// Stable fragment identifier for a validated reaction URL.
let fragmentId (validatedUrl: string) =
    SHA256.HashData(Encoding.UTF8.GetBytes(validatedUrl))
    |> Convert.ToHexString
    |> fun digest -> "reaction-" + digest.ToLowerInvariant()
