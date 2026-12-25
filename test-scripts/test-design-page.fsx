open System
open System.Buffers.Binary
open System.IO
open System.Security.Cryptography
open System.Text
open System.Text.Json
open System.Text.RegularExpressions
open System.Xml.Linq

let mutable failures = 0

let check name condition =
    if condition then
        printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name

let sha256 (path: string) =
    File.ReadAllBytes(path)
    |> SHA256.HashData
    |> Convert.ToHexString
    |> _.ToLowerInvariant()

let publicPath (path: string) =
    Path.Join("_public", path.TrimStart('/').Replace('/', Path.DirectorySeparatorChar))

let requiredString (element: JsonElement) (name: string) =
    element.GetProperty(name).GetString()

let allowedFields =
    set [
        "path"
        "mediaType"
        "sha256"
        "bytes"
        "source"
        "license"
        "dimensions"
        "payload"
        "decodeSizes"
    ]

let pngDimensions path =
    let bytes = File.ReadAllBytes(path)
    int (BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(16, 4))),
    int (BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(20, 4)))

let hasDownloadLink (html: string) (path: string) =
    let marker = $"href=\"{path}\""
    let mutable offset = 0
    let mutable found = false
    while not found && offset >= 0 do
        let markerIndex = html.IndexOf(marker, offset, StringComparison.Ordinal)
        if markerIndex < 0 then
            offset <- -1
        else
            let tagEnd = html.IndexOf('>', markerIndex)
            found <-
                tagEnd > markerIndex
                && html.AsSpan(markerIndex, tagEnd - markerIndex).Contains("download".AsSpan(), StringComparison.Ordinal)
            offset <- markerIndex + marker.Length
    found

printfn "=== Desert Observatory public design page ==="

let htmlPath = Path.Join("_public", "design", "index.html")
let manifestPath = Path.Join("_public", "design", "manifest.json")
let html = File.ReadAllText(htmlPath)
let foundationDocument =
    JsonDocument.Parse(File.ReadAllText(Path.Join("_public", "assets", "design", "asset-manifest.json")))
let designDocument = JsonDocument.Parse(File.ReadAllText(manifestPath))
let configDocument = JsonDocument.Parse(File.ReadAllText(Path.Join("Data", "design-page.json")))
let tokensDocument = JsonDocument.Parse(File.ReadAllText(Path.Join("_public", "assets", "design", "tokens.json")))

let foundationAssets =
    foundationDocument.RootElement.GetProperty("assets").EnumerateArray()
    |> Seq.map (fun asset -> requiredString asset "path", asset.Clone())
    |> Map.ofSeq

let designAssets =
    designDocument.RootElement.GetProperty("assets").EnumerateArray()
    |> Seq.map _.Clone()
    |> Seq.toList

check "design route is generated" (File.Exists(htmlPath))
check "design manifest uses schema version 1"
    (designDocument.RootElement.GetProperty("schemaVersion").GetInt32() = 1)
check "design manifest names only the public design route"
    (requiredString designDocument.RootElement "route" = "/design/")
check "design manifest points to the shared foundation manifest"
    (requiredString designDocument.RootElement "sourceManifest" = "/assets/design/asset-manifest.json")

for asset in designAssets do
    let path = requiredString asset "path"
    let file = publicPath path
    check ($"{path} uses public fields only")
        (asset.EnumerateObject() |> Seq.forall (fun property -> allowedFields.Contains(property.Name)))
    check ($"{path} exists") (File.Exists(file))
    if File.Exists(file) then
        check ($"{path} byte count matches the manifest")
            (asset.GetProperty("bytes").GetInt64() = FileInfo(file).Length)
        check ($"{path} hash matches the manifest")
            (requiredString asset "sha256" = sha256 file)
        check ($"{path} is downloadable from the page")
            (hasDownloadLink html path)

    match foundationAssets |> Map.tryFind path with
    | Some source ->
        check ($"{path} source stays aligned with the foundation")
            (requiredString asset "source" = requiredString source "source"
             && requiredString asset "license" = requiredString source "license"
             && requiredString asset "sha256" = requiredString source "sha256")
    | None ->
        check ($"{path} is a generated QR proof")
            (asset.TryGetProperty("payload") |> fst)

    match asset.TryGetProperty("dimensions") with
    | true, dimensions when dimensions.TryGetProperty("width") |> fst ->
        if Path.GetExtension(file).Equals(".png", StringComparison.OrdinalIgnoreCase) then
            let width, height = pngDimensions file
            check ($"{path} PNG dimensions match the manifest")
                (width = dimensions.GetProperty("width").GetInt32()
                 && height = dimensions.GetProperty("height").GetInt32())
    | _ -> ()

let manifestText = File.ReadAllText(manifestPath)
check "public design manifest contains no private or session paths"
    (not (manifestText.Contains(@"C:\"))
     && not (manifestText.Contains(".copilot"))
     && not (manifestText.Contains("session-state")))

let expectedSelectedPaths =
    configDocument.RootElement.GetProperty("assetGroups").EnumerateArray()
    |> Seq.collect (fun group -> group.GetProperty("paths").EnumerateArray())
    |> Seq.map _.GetString()
    |> Set.ofSeq
let actualFoundationPaths =
    designAssets
    |> Seq.map (fun asset -> requiredString asset "path")
    |> Seq.filter (fun path -> expectedSelectedPaths.Contains(path))
    |> Set.ofSeq
check "design manifest uses every configured foundation asset"
    (actualFoundationPaths = expectedSelectedPaths)

check "original avatar remains byte-identical"
    (sha256 (Path.Combine("_src", "avatar.png")) = sha256 (Path.Combine("_public", "avatar.png")))
check "historical machine avatar remains the approved original"
    (sha256 "_public/avatar-doom.png" = "bd1d4f8b3b8076fe1ca103e4744fa79a1671f165a27a01e84b95d06fad9165c8")

let expectedApprovedLogoHash =
    requiredString foundationAssets.["/assets/identity/lq9a-rounded.svg"] "sha256"
let roundedLogo = File.ReadAllText("_public/assets/identity/lq9a-rounded.svg")
let roundedXml = XDocument.Parse(roundedLogo)
let svgRoot = roundedXml.Root
check "page downloads the exact shared rounded logo bytes"
    (sha256 "_public/assets/identity/lq9a-rounded.svg" = expectedApprovedLogoHash
     && html.Contains("/assets/identity/lq9a-rounded.svg"))
check "rounded logo geometry remains exact"
    (svgRoot.Attribute(XName.Get("viewBox")).Value = "-10 -8 125 128"
     && svgRoot.Attribute(XName.Get("stroke-width")).Value = "7"
     && svgRoot.Attribute(XName.Get("stroke-linejoin")).Value = "round")

let tokens = tokensDocument.RootElement.GetProperty("palettes")
for palette in tokens.EnumerateObject() do
    for color in palette.Value.EnumerateObject() do
        check ($"page swatch aligns with {palette.Name} {color.Name}")
            (html.Contains($"data-palette=\"{palette.Name}\"")
             && html.Contains($"data-token=\"{color.Name}\"")
             && html.Contains($"data-value=\"{color.Value.GetString()}\""))
check "page renders every computed contrast row"
    (html.Split("<th scope=\"row\">", StringSplitOptions.None).Length - 1 = 72)
check "contrast matrix is a named, keyboard-focusable region"
    (Regex.IsMatch(
        html,
        "<div\\b(?=[^>]*\\bclass=\"[^\"]*\\bdesign-table-scroll\\b[^\"]*\")(?=[^>]*\\brole=\"region\")(?=[^>]*\\baria-label=\"Design contrast matrix\")(?=[^>]*\\btabindex=\"0\")[^>]*>",
        RegexOptions.IgnoreCase))
check "contrast example is keyboard-focusable after syntax highlighting"
    (Regex.IsMatch(
        html,
        "<code\\b(?=[^>]*\\btabindex=\"0\")(?=[^>]*\\baria-label=\"Contrast calculation example\")[^>]*>contrast",
        RegexOptions.IgnoreCase))
check "page makes the ochre owner decision explicit"
    (html.Contains("Pending owner approval")
     && html.Contains("deep functional ochre")
     && html.Contains("decorative golden"))

check "Explore links to the design route"
    (File.ReadAllText("_public/explore/index.html").Contains("href=\"/design/\""))
check "Colophon links to the design route"
    (File.ReadAllText("_public/colophon/index.html").Contains("href=\"/design/\""))
check "static route config does not reserve the design route"
    (not (File.ReadAllText("staticwebapp.config.json").Contains("\"route\": \"/design")))

let qrDefinitions =
    configDocument.RootElement.GetProperty("qrCodes").EnumerateArray()
    |> Seq.map _.Clone()
    |> Seq.toList
for definition in qrDefinitions do
    let id = requiredString definition "id"
    let payload = requiredString definition "payload"
    let svgPath = requiredString definition "svgPath"
    let pngPath = requiredString definition "pngPath"
    check ($"{id} displays its real payload")
        (html.Contains($"data-qr-id=\"{id}\"") && html.Contains($"data-qr-payload=\"{payload}\""))
    check ($"{id} exposes SVG and PNG downloads")
        (File.Exists(publicPath svgPath)
         && File.Exists(publicPath pngPath)
         && html.Contains($"href=\"{svgPath}\" download=")
         && html.Contains($"href=\"{pngPath}\" download="))
    check ($"{id} proof metadata records the payload")
        (designAssets
         |> List.filter (fun asset ->
            let path = requiredString asset "path"
            path = svgPath || path = pngPath)
         |> List.forall (fun asset -> requiredString asset "payload" = payload))

let fontCss = File.ReadAllText("_public/assets/css/custom/alegreya.css")
check "design page has no remote font or photo runtime asset"
    (not (Regex.IsMatch(html, "(?is)<(?:img|source)\\b[^>]*(?:src|srcset)=\"https://"))
     && not (Regex.IsMatch(fontCss, "(?is)url\\(\\s*[\"']?https?://")))
check "Joseph Corl credit and provenance are public"
    (html.Contains("Joseph Corl")
     && html.Contains("https://unsplash.com/photos/milky-way-over-monument-valley-buttes-BMhglVdk3lA")
     && html.Contains("Unsplash License"))

printfn ""
if failures = 0 then
    printfn "ALL CHECKS PASSED"
    exit 0
else
    printfn "%d CHECK(S) FAILED" failures
    exit 1
