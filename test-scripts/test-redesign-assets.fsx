// PR 01 regression guard for Desert Observatory assets and tokens.
//
// Run after `dotnet run --no-build -- --strict`:
//   dotnet fsi test-scripts/test-redesign-assets.fsx

open System
open System.Buffers.Binary
open System.IO
open System.Security.Cryptography
open System.Text
open System.Text.RegularExpressions
open System.Text.Json
open System.Xml.Linq

let mutable failures = 0

let check name condition =
    if condition then
        printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name

let sha256 path =
    Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant()

let uint24Le (bytes: byte[]) offset =
    int bytes[offset]
    ||| (int bytes[offset + 1] <<< 8)
    ||| (int bytes[offset + 2] <<< 16)

let sequenceAt (bytes: byte[]) offset (expected: string) =
    offset >= 0
    && offset + expected.Length <= bytes.Length
    && bytes.AsSpan(offset, expected.Length).SequenceEqual(Encoding.ASCII.GetBytes(expected))

let pngDimensions path =
    let bytes = File.ReadAllBytes(path)
    check (Path.GetFileName(path) + " has a PNG signature")
        (bytes.Length >= 24 && bytes.AsSpan(0, 8).SequenceEqual([| 137uy; 80uy; 78uy; 71uy; 13uy; 10uy; 26uy; 10uy |]))
    int (BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(16, 4))),
    int (BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(20, 4)))

let jpegDimensions path =
    let bytes = File.ReadAllBytes(path)
    let mutable offset = 2
    let mutable dimensions = None
    let sofMarkers = set [ 0xC0uy; 0xC1uy; 0xC2uy; 0xC3uy; 0xC5uy; 0xC6uy; 0xC7uy; 0xC9uy; 0xCAuy; 0xCBuy; 0xCDuy; 0xCEuy; 0xCFuy ]

    while offset + 8 < bytes.Length && dimensions.IsNone do
        if bytes[offset] <> 0xFFuy then
            offset <- offset + 1
        else
            let marker = bytes[offset + 1]
            if sofMarkers.Contains(marker) then
                let height = int (BinaryPrimitives.ReadUInt16BigEndian(bytes.AsSpan(offset + 5, 2)))
                let width = int (BinaryPrimitives.ReadUInt16BigEndian(bytes.AsSpan(offset + 7, 2)))
                dimensions <- Some(width, height)
            else
                let length = int (BinaryPrimitives.ReadUInt16BigEndian(bytes.AsSpan(offset + 2, 2)))
                offset <- offset + 2 + length

    dimensions |> Option.defaultValue (0, 0)

let webpDimensions path =
    let bytes = File.ReadAllBytes(path)
    check (Path.GetFileName(path) + " has a WebP signature") (sequenceAt bytes 0 "RIFF" && sequenceAt bytes 8 "WEBP")

    if sequenceAt bytes 12 "VP8X" then
        uint24Le bytes 24 + 1, uint24Le bytes 27 + 1
    elif sequenceAt bytes 12 "VP8 " then
        int (BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(26, 2))),
        int (BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(28, 2)))
    elif sequenceAt bytes 12 "VP8L" then
        let bits =
            int bytes[21]
            ||| (int bytes[22] <<< 8)
            ||| (int bytes[23] <<< 16)
            ||| (int bytes[24] <<< 24)
        (bits &&& 0x3FFF) + 1, ((bits >>> 14) &&& 0x3FFF) + 1
    else
        0, 0

let avifDimensions path =
    let bytes = File.ReadAllBytes(path)
    let mutable marker = -1

    for index in 0 .. bytes.Length - 12 do
        if marker = -1 && sequenceAt bytes index "ispe" then
            marker <- index

    if marker < 0 then
        0, 0
    else
        int (BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(marker + 8, 4))),
        int (BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(marker + 12, 4)))

let publicPath (path: string) =
    Path.Join("_public", path.TrimStart('/').Replace('/', Path.DirectorySeparatorChar))

let expectedMime (suffix: string) =
    match suffix.ToLowerInvariant() with
    | ".png" -> "image/png"
    | ".svg" -> "image/svg+xml"
    | ".ico" -> "image/x-icon"
    | ".woff2" -> "font/woff2"
    | ".txt" -> "text/plain"
    | ".css" -> "text/css"
    | ".json" -> "application/json"
    | ".jpg" | ".jpeg" -> "image/jpeg"
    | ".webp" -> "image/webp"
    | ".avif" -> "image/avif"
    | _ -> failwithf "No MIME expectation for %s" suffix

let parseJsonPath path =
    JsonDocument.Parse(File.ReadAllText(path))

printfn "=== Desert Observatory PR 01 assets ==="

let roundedPath = publicPath "/assets/identity/lq9a-rounded.svg"
let rounded = File.ReadAllText(roundedPath)
let roundedXml = XDocument.Parse(rounded)
let svgNamespace = XName.Get("{http://www.w3.org/2000/svg}svg")
let pathName = XName.Get("{http://www.w3.org/2000/svg}path")
let svgRoot = roundedXml.Root
let paths = svgRoot.Elements(pathName) |> Seq.map (fun path -> path.Attribute(XName.Get("d")).Value) |> Seq.toList

check "LQ9A SVG keeps the approved hash"
    (sha256 roundedPath = "e06602fd31749211f7e6251b1333dc1053d00f0f8c8df5db09fc00c13d1ff25e")
check "LQ9A SVG is checked out with LF line endings"
    (not (File.ReadAllText(roundedPath).Contains("\r\n")))
check "LQ9A SVG keeps the approved root geometry"
    (svgRoot.Name = svgNamespace
     && svgRoot.Attribute(XName.Get("viewBox")).Value = "-10 -8 125 128"
     && svgRoot.Attribute(XName.Get("stroke-width")).Value = "7"
     && svgRoot.Attribute(XName.Get("stroke-linejoin")).Value = "round")
check "LQ9A SVG keeps exactly the approved paths"
    (paths = [ "M60 12A32 32 0 1 0 76.6 56.1"; "M60 12L25 105L95 105Z" ])
check "LQ9A SVG has no external or script payload"
    (Seq.isEmpty (roundedXml.Descendants(XName.Get("{http://www.w3.org/2000/svg}script")))
     && Seq.isEmpty (roundedXml.Descendants(XName.Get("{http://www.w3.org/2000/svg}image"))))

let manifest = parseJsonPath "_public/assets/design/asset-manifest.json"
let manifestRoot = manifest.RootElement
let assets = manifestRoot.GetProperty("assets").EnumerateArray() |> Seq.toList
check "public manifest uses schema version 1" (manifestRoot.GetProperty("schemaVersion").GetInt32() = 1)
check "public manifest makes the proposed ochre status explicit"
    (manifestRoot.GetProperty("status").GetString().Contains("pending owner review"))
check "public manifest contains 64 public asset records" (assets.Length = 64)
check "public manifest has only unique paths"
    ((assets |> List.map (fun asset -> asset.GetProperty("path").GetString()) |> Set.ofList |> Set.count) = assets.Length)

let requiredFields =
    [ "path"; "mediaType"; "variant"; "source"; "creator"; "license"; "licenseUrl"; "modification"; "sha256" ]

for asset in assets do
    let path = asset.GetProperty("path").GetString()
    let file = publicPath path
    let expectedMimeValue = expectedMime (Path.GetExtension(file))
    check (path + " exposes the expected route") (File.Exists(file))
    check (path + " declares the expected MIME") (asset.GetProperty("mediaType").GetString() = expectedMimeValue)
    check (path + " declares required provenance fields")
        (requiredFields |> List.forall (fun field -> asset.TryGetProperty(field) |> fst))
    check (path + " hash matches the served file")
        (File.Exists(file) && asset.GetProperty("sha256").GetString() = sha256 file)

    match Path.GetExtension(file).ToLowerInvariant() with
    | ".png" ->
        let actualWidth, actualHeight = pngDimensions file
        let dimensions = asset.GetProperty("dimensions")
        check (path + " dimensions match bytes")
            (actualWidth = dimensions.GetProperty("width").GetInt32()
             && actualHeight = dimensions.GetProperty("height").GetInt32())
    | ".jpg" ->
        let actualWidth, actualHeight = jpegDimensions file
        let dimensions = asset.GetProperty("dimensions")
        check (path + " dimensions match bytes")
            (actualWidth = dimensions.GetProperty("width").GetInt32()
             && actualHeight = dimensions.GetProperty("height").GetInt32())
    | ".webp" ->
        let actualWidth, actualHeight = webpDimensions file
        let dimensions = asset.GetProperty("dimensions")
        check (path + " dimensions match bytes")
            (actualWidth = dimensions.GetProperty("width").GetInt32()
             && actualHeight = dimensions.GetProperty("height").GetInt32())
    | ".avif" ->
        let actualWidth, actualHeight = avifDimensions file
        let dimensions = asset.GetProperty("dimensions")
        check (path + " dimensions match bytes")
            (actualWidth = dimensions.GetProperty("width").GetInt32()
             && actualHeight = dimensions.GetProperty("height").GetInt32())
    | ".woff2" ->
        let bytes = File.ReadAllBytes(file)
        check (path + " has the WOFF2 signature") (bytes.Length >= 4 && sequenceAt bytes 0 "wOF2")
    | ".ico" ->
        let bytes = File.ReadAllBytes(file)
        if path = "/favicon.ico" then
            check (path + " preserves its existing PNG-backed bytes")
                (bytes.Length >= 8
                 && bytes.AsSpan(0, 8).SequenceEqual([| 137uy; 80uy; 78uy; 71uy; 13uy; 10uy; 26uy; 10uy |]))
        else
            check (path + " has the ICO signature")
                (bytes.Length >= 6
                 && BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(0, 2)) = 0us
                 && BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(2, 2)) = 1us
                 && BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(4, 2)) > 0us)
    | _ -> ()

let manifestText = File.ReadAllText("_public/assets/design/asset-manifest.json")
check "public manifest contains no private/session paths"
    (not (manifestText.Contains(@"C:\"))
     && not (manifestText.Contains(".copilot"))
     && not (manifestText.Contains("session-state")))

check "Alegreya OFL is the approved upstream file"
    (sha256 "_public/assets/fonts/licenses/OFL-Alegreya.txt" = "f6f60d5d4cf4f4b1fc4e41353c897a2f5a16e6396c0cd8fa8bdfd2f4586a9a68")
check "Alegreya Sans OFL is the approved upstream file"
    (sha256 "_public/assets/fonts/licenses/OFL-Alegreya-Sans.txt" = "0677891e6a143f297350d260ad766ad33bfc18ed5fa4f213acf648d6b597ec1a")

let fontCss = File.ReadAllText("_public/assets/css/custom/alegreya.css")
check "font CSS references only self-hosted WOFF2 paths"
    (not (fontCss.Contains("http://"))
     && not (fontCss.Contains("https://"))
     && fontCss.Split("url(", StringSplitOptions.None).Length = 9)

let tokenCss = File.ReadAllText("_public/assets/css/custom/desert-observatory-tokens.css")
let mainCss = File.ReadAllText("_public/assets/css/custom/main.css")
check "PR 02 activates the approved font definitions"
    (mainCss.Contains("alegreya.css"))
check "PR 02 activates the Observatory token exports"
    (mainCss.Contains("desert-observatory-tokens.css"))
check "token CSS covers all four approved appearances"
    (tokenCss.Contains("[data-theme=\"night\"]")
     && tokenCss.Contains("[data-theme=\"day\"]")
     && tokenCss.Contains("[data-theme=\"night\"][data-mode=\"field\"]")
     && tokenCss.Contains("[data-theme=\"day\"][data-mode=\"field\"]"))

let onAccentValues =
    Regex.Matches(tokenCss, @"--on-accent:\s*(#[0-9A-Fa-f]{6});")
    |> Seq.cast<Match>
    |> Seq.map (fun declaration -> declaration.Groups[1].Value)
    |> Seq.toList
check "token CSS exports on-accent for all four appearances and light default"
    (onAccentValues = [ "#111720"; "#FFFFFF"; "#101010"; "#FFFFFF"; "#FFFFFF" ])

let color (value: string) =
    let text = value.TrimStart('#')
    [| 0; 2; 4 |]
    |> Array.map (fun start -> float (Convert.ToInt32(text.Substring(start, 2), 16)) / 255.0)

let luminance (value: string) =
    let channels =
        color value
        |> Array.map (fun channel ->
            if channel <= 0.04045 then channel / 12.92
            else Math.Pow((channel + 0.055) / 1.055, 2.4))
    0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]

let contrastRatio first second =
    let firstLuminance = luminance first
    let secondLuminance = luminance second
    (max firstLuminance secondLuminance + 0.05) / (min firstLuminance secondLuminance + 0.05)

let tokens = parseJsonPath "_public/assets/design/tokens.json"
let palettes = tokens.RootElement.GetProperty("palettes")
let themes = [ "night"; "day"; "night-field"; "day-field" ]
let normalRoles = [ "text"; "muted"; "accent"; "type"; "tag" ]
let reportedOnAccentValues =
    [ "night", "#111720", 8.05
      "day", "#FFFFFF", 5.88
      "night-field", "#101010", 14.69
      "day-field", "#FFFFFF", 17.93 ]

for theme in themes do
    let palette = palettes.GetProperty(theme)
    for role in normalRoles do
        for background in [ "background"; "surface" ] do
            let ratio =
                contrastRatio
                    (palette.GetProperty(role).GetString())
                    (palette.GetProperty(background).GetString())
            check $"{theme} {role} on {background} meets AA normal text" (ratio >= 4.5)
    for background in [ "background"; "surface" ] do
        let ratio =
            contrastRatio
                (palette.GetProperty("focus").GetString())
                (palette.GetProperty(background).GetString())
        check $"{theme} focus on {background} meets the 3:1 UI threshold" (ratio >= 3.0)

for theme, expectedColor, expectedRatio in reportedOnAccentValues do
    let palette = palettes.GetProperty(theme)
    let onAccent = palette.GetProperty("on-accent").GetString()
    let ratio =
        contrastRatio
            onAccent
            (palette.GetProperty("accent").GetString())
    check $"{theme} on-accent token remains {expectedColor}"
        (onAccent = expectedColor)
    check $"{theme} on-accent retains {expectedRatio:F2}:1 contrast"
        (Math.Round(ratio, 2) = expectedRatio)

check "original avatar remains byte-identical"
    (sha256 "_src/avatar.png" = sha256 "_public/avatar.png"
     && sha256 "_public/avatar.png" = "0ef9e8f238b0e419332da88a2d1bb20677aec33cfdacc6bf234170a74a43fb5e")
check "legacy machine avatar remains byte-identical"
    (sha256 "_public/avatar-doom.png" = "bd1d4f8b3b8076fe1ca103e4744fa79a1671f165a27a01e84b95d06fad9165c8")
check "existing favicon remains byte-identical"
    (sha256 "_src/favicon.ico" = sha256 "_public/favicon.ico"
     && sha256 "_public/favicon.ico" = "b55b6e73760b5979b8b53278c92ce31098e2095a4f35b6c94575731e4245f987")
check "shared displayed avatar constant remains unchanged"
    (File.ReadAllText("Constants.fs").Contains("let displayPath = \"/\" + displayFileName"))

check "generated /assets/lib contains only referenced shared libraries"
    (Directory.GetDirectories(Path.Join("_public", "assets", "lib"))
     |> Array.map Path.GetFileName
     |> Array.sort
     |> Array.toList = [ "boostrap"; "d3"; "highlight"; "jquery" ])
check "generated /lib contains only presentation libraries"
    (Directory.GetDirectories(Path.Join("_public", "lib"))
     |> Array.map Path.GetFileName
     |> Array.toList = [ "revealjs" ])
check "referenced shared and presentation libraries are complete"
    ([ "assets/lib/boostrap/bootstrap.min.js"
       "assets/lib/d3/d3.v7.min.js"
       "assets/lib/d3/LICENSE"
       "assets/lib/highlight/highlight.min.js"
       "assets/lib/highlight/highlight.fsharp.min.js"
       "assets/lib/highlight/highlight.nix.min.js"
       "assets/lib/jquery/jquery.slim.min.js"
       "lib/revealjs/dist/reveal.css"
       "lib/revealjs/dist/reveal.js"
       "lib/revealjs/dist/theme/black.css"
       "lib/revealjs/plugin/markdown/markdown.js"
       "lib/revealjs/plugin/highlight/highlight.js"
       "lib/revealjs/plugin/highlight/monokai.css"
       "lib/revealjs/plugin/notes/notes.js" ]
     |> List.forall (fun path -> File.Exists(Path.Join("_public", path))))

check "PR 01 font/token runtime CSS has no third-party host"
    (not ((fontCss + tokenCss).Contains("http://"))
     && not ((fontCss + tokenCss).Contains("https://"))
     && not ((fontCss + tokenCss).Contains("fonts.googleapis.com"))
     && not ((fontCss + tokenCss).Contains("images.unsplash.com")))

if failures = 0 then
    printfn "ALL CHECKS PASSED"
    exit 0
else
    printfn "%d CHECK(S) FAILED" failures
    exit 1
