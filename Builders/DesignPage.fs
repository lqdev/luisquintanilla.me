module DesignPageBuilder

open System
open System.Globalization
open System.IO
open System.Security.Cryptography
open System.Text
open System.Text.Json
open System.Text.Json.Nodes
open Giraffe.ViewEngine
open Net.Codecrete.QrCodeGenerator
open SkiaSharp
open ViewGenerator
open BuilderCommon

type AssetGroup =
    { Id: string
      Label: string
      Paths: string list }

type DesignQrDefinition =
    { Id: string
      Label: string
      Payload: string
      SvgPath: string
      PngPath: string
      DecodeSizes: int list }

type DesignAsset =
    { Path: string
      MediaType: string
      Variant: string
      Source: string
      Creator: string
      License: string
      LicenseUrl: string
      Dimensions: JsonElement option
      CreatorUrl: string
      Title: string
      Bytes: int64
      Sha256: string }

type DesignPalette =
    { Name: string
      Colors: (string * string) list }

type ContrastCell =
    { Palette: string
      Foreground: string
      Background: string
      Ratio: float }

type GeneratedQr =
    { Definition: DesignQrDefinition
      Svg: DesignAsset
      Png: DesignAsset }

let private stringProperty (element: JsonElement) (name: string) =
    let property = element.GetProperty(name)
    property.GetString()

let private optionalStringProperty (element: JsonElement) (name: string) =
    match element.TryGetProperty(name) with
    | true, property when property.ValueKind <> JsonValueKind.Null ->
        property.GetString()
    | _ -> ""

let private outputPath (publicPath: string) =
    Path.Join(outputDir, publicPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar))

let private sha256Hex (path: string) =
    File.ReadAllBytes(path)
    |> SHA256.HashData
    |> Array.map _.ToString("x2")
    |> String.concat ""

let private tryDimensions (element: JsonElement) =
    match element.TryGetProperty("dimensions") with
    | true, dimensions -> Some (dimensions.Clone())
    | _ -> None

let private parseAsset (element: JsonElement) =
    let path = stringProperty element "path"
    let file = outputPath path
    if not (File.Exists(file)) then
        failwithf "Design asset manifest references a missing output file: %s" path

    { Path = path
      MediaType = stringProperty element "mediaType"
      Variant = stringProperty element "variant"
      Source = stringProperty element "source"
      Creator = stringProperty element "creator"
      License = stringProperty element "license"
      LicenseUrl = optionalStringProperty element "licenseUrl"
      Dimensions = tryDimensions element
      CreatorUrl = optionalStringProperty element "creatorUrl"
      Title = optionalStringProperty element "title"
      Bytes = FileInfo(file).Length
      Sha256 = stringProperty element "sha256" }

let private loadDesignConfiguration () =
    let path = Path.Join("Data", "design-page.json")
    use document = JsonDocument.Parse(File.ReadAllText(path))
    let root = document.RootElement
    let groups =
        root.GetProperty("assetGroups").EnumerateArray()
        |> Seq.map (fun group ->
            { Id = stringProperty group "id"
              Label = stringProperty group "label"
              Paths =
                group.GetProperty("paths").EnumerateArray()
                |> Seq.map _.GetString()
                |> Seq.toList })
        |> Seq.toList
    let qrCodes =
        root.GetProperty("qrCodes").EnumerateArray()
        |> Seq.map (fun qr ->
            { Id = stringProperty qr "id"
              Label = stringProperty qr "label"
              Payload = stringProperty qr "payload"
              SvgPath = stringProperty qr "svgPath"
              PngPath = stringProperty qr "pngPath"
              DecodeSizes =
                qr.GetProperty("decodeSizes").EnumerateArray()
                |> Seq.map _.GetInt32()
                |> Seq.toList })
        |> Seq.toList
    stringProperty root "route", groups, qrCodes

let private loadDesignAssets () =
    let path = Path.Join(outputDir, "assets", "design", "asset-manifest.json")
    use document = JsonDocument.Parse(File.ReadAllText(path))
    document.RootElement.GetProperty("assets").EnumerateArray()
    |> Seq.map parseAsset
    |> Seq.toList

let private loadPalettes () =
    let path = Path.Join(outputDir, "assets", "design", "tokens.json")
    use document = JsonDocument.Parse(File.ReadAllText(path))
    let root = document.RootElement
    let palettes =
        root.GetProperty("palettes").EnumerateObject()
        |> Seq.map (fun property ->
            { Name = property.Name
              Colors =
                property.Value.EnumerateObject()
                |> Seq.map (fun color -> color.Name, color.Value.GetString())
                |> Seq.toList })
        |> Seq.toList
    root.Clone(), palettes

let private writeQrSvg (definition: DesignQrDefinition) =
    let qr = QrCode.EncodeText(definition.Payload, QrCode.Ecc.High)
    let quietZone = 4
    let extent = qr.Size + quietZone * 2
    let modules = ResizeArray<string>()
    for y in 0 .. qr.Size - 1 do
        for x in 0 .. qr.Size - 1 do
            if qr.GetModule(x, y) then
                modules.Add($"M{x + quietZone},{y + quietZone}h1v1h-1z")
    let escapedPayload = Security.SecurityElement.Escape(definition.Payload)
    let modulePath = String.concat " " modules
    let svg =
        $"""<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {extent} {extent}" width="768" height="768"><title>{definition.Label}: {escapedPayload}</title><rect width="{extent}" height="{extent}" fill="#FFFFFF"/><path fill="#171717" d="{modulePath}"/></svg>
"""
    let path = outputPath definition.SvgPath
    Directory.CreateDirectory(Path.GetDirectoryName(path)) |> ignore
    File.WriteAllText(path, svg)

    { Path = definition.SvgPath
      MediaType = "image/svg+xml"
      Variant = definition.Label + " SVG QR"
      Source = "Generated at build time from Data/design-page.json"
      Creator = "lqdev.me site generator"
      License = "Repository-generated verification asset"
      LicenseUrl = ""
      Dimensions =
        JsonSerializer.SerializeToElement
            {| width = 768
               height = 768
               viewBox = $"0 0 {extent} {extent}" |}
        |> Some
      CreatorUrl = ""
      Title = definition.Label
      Bytes = FileInfo(path).Length
      Sha256 = sha256Hex path }

let private writeQrPng (definition: DesignQrDefinition) =
    let qr = QrCode.EncodeText(definition.Payload, QrCode.Ecc.High)
    let quietZone = 4
    let modulePixels = 16
    let extent = qr.Size + quietZone * 2
    let canvasSize = extent * modulePixels
    use bitmap = new SKBitmap(canvasSize, canvasSize)
    use canvas = new SKCanvas(bitmap)
    canvas.Clear(SKColors.White)
    use paint = new SKPaint(Color = SKColor.Parse("#171717"))
    paint.IsAntialias <- false
    for y in 0 .. qr.Size - 1 do
        for x in 0 .. qr.Size - 1 do
            if qr.GetModule(x, y) then
                canvas.DrawRect(
                    SKRect.Create(
                        float32 ((x + quietZone) * modulePixels),
                        float32 ((y + quietZone) * modulePixels),
                        float32 modulePixels,
                        float32 modulePixels),
                    paint)
    use image = SKImage.FromBitmap(bitmap)
    use encoded = image.Encode(SKEncodedImageFormat.Png, 100)
    let path = outputPath definition.PngPath
    do
        use stream = File.Create(path)
        encoded.SaveTo(stream)

    { Path = definition.PngPath
      MediaType = "image/png"
      Variant = definition.Label + " PNG QR"
      Source = "Generated at build time from Data/design-page.json"
      Creator = "lqdev.me site generator"
      License = "Repository-generated verification asset"
      LicenseUrl = ""
      Dimensions =
        JsonSerializer.SerializeToElement {| width = canvasSize; height = canvasSize |}
        |> Some
      CreatorUrl = ""
      Title = definition.Label
      Bytes = FileInfo(path).Length
      Sha256 = sha256Hex path }

let private createQrAssets definitions =
    definitions
    |> List.map (fun definition ->
        { Definition = definition
          Svg = writeQrSvg definition
          Png = writeQrPng definition })

let private dimensionsNode (dimensions: JsonElement option) =
    dimensions
    |> Option.map (fun value -> JsonNode.Parse(value.GetRawText()))

let private publicAssetNode (asset: DesignAsset) =
    let node = JsonObject()
    node.["path"] <- asset.Path
    node.["mediaType"] <- asset.MediaType
    node.["sha256"] <- asset.Sha256
    node.["bytes"] <- asset.Bytes
    node.["source"] <- asset.Source
    node.["license"] <- asset.License
    match dimensionsNode asset.Dimensions with
    | Some dimensions -> node.["dimensions"] <- dimensions
    | None -> ()
    node

let private writePublicDesignManifest (selectedAssets: DesignAsset list) (qrAssets: GeneratedQr list) =
    let root = JsonObject()
    root.["schemaVersion"] <- 1
    root.["route"] <- "/design/"
    root.["sourceManifest"] <- "/assets/design/asset-manifest.json"
    let assets = JsonArray()
    for asset in selectedAssets do
        assets.Add(publicAssetNode asset)
    for qr in qrAssets do
        let svg = publicAssetNode qr.Svg
        svg.["payload"] <- qr.Definition.Payload
        svg.["decodeSizes"] <- JsonSerializer.SerializeToNode(qr.Definition.DecodeSizes)
        let png = publicAssetNode qr.Png
        png.["payload"] <- qr.Definition.Payload
        png.["decodeSizes"] <- JsonSerializer.SerializeToNode(qr.Definition.DecodeSizes)
        assets.Add(svg)
        assets.Add(png)
    root.["assets"] <- assets
    let destination = outputPath "/design/manifest.json"
    Directory.CreateDirectory(Path.GetDirectoryName(destination)) |> ignore
    File.WriteAllText(
        destination,
        root.ToJsonString(JsonSerializerOptions(WriteIndented = true)) + Environment.NewLine)

let private displayDimensions (asset: DesignAsset) =
    match asset.Dimensions with
    | Some dimensions ->
        match dimensions.TryGetProperty("width"), dimensions.TryGetProperty("height") with
        | (true, width), (true, height) ->
            $"{width.GetInt32()} x {height.GetInt32()}"
        | _ ->
            match dimensions.TryGetProperty("viewBox") with
            | true, viewBox -> viewBox.GetString()
            | _ -> "Metadata download"
    | None ->
        match asset.MediaType with
        | "font/woff2" -> "WOFF2"
        | "text/plain" -> "Text license"
        | "text/css" -> "CSS"
        | "application/json" -> "JSON"
        | _ -> asset.MediaType

let private downloadLink (asset: DesignAsset) =
    a
        [_href asset.Path
         attr "download" (Path.GetFileName(asset.Path))
         _class "design-download"
         attr "data-download-path" asset.Path]
        [Text "Download"]

let private provenance (asset: DesignAsset) =
    div [_class "design-provenance"] [
        dl [] [
            dt [] [Text "Source"]
            dd [] [
                if asset.Source.StartsWith("http", StringComparison.OrdinalIgnoreCase) then
                    a [_href asset.Source; _rel "nofollow external"] [Text asset.Source]
                else
                    Text asset.Source
            ]
            dt [] [Text "License"]
            dd [] [
                if String.IsNullOrWhiteSpace(asset.LicenseUrl) then
                    Text asset.License
                else
                    a [_href asset.LicenseUrl; _rel "nofollow external"] [Text asset.License]
            ]
            dt [] [Text "File"]
            dd [] [Text $"{asset.MediaType}; {asset.Bytes} bytes; {displayDimensions asset}"]
            dt [] [Text "SHA-256"]
            dd [] [code [] [Text asset.Sha256]]
        ]
    ]

let private assetCard thumbnailClass (asset: DesignAsset) =
    article [_class ("design-asset-card " + thumbnailClass); attr "data-asset-path" asset.Path] [
        div [_class "design-asset-preview"] [
            let altText = if String.IsNullOrWhiteSpace(asset.Title) then asset.Variant else asset.Title
            img [_src asset.Path; _alt altText; attr "loading" "lazy"; attr "decoding" "async"]
        ]
        div [_class "design-asset-details"] [
            h3 [] [Text asset.Variant]
            provenance asset
            downloadLink asset
        ]
    ]

let private metadataDownloadCard (asset: DesignAsset) =
    article [_class "design-reference-card"; attr "data-asset-path" asset.Path] [
        div [] [
            h3 [] [Text asset.Variant]
            p [_class "design-reference-path"] [code [] [Text asset.Path]]
            provenance asset
        ]
        div [_class "design-reference-actions"] [
            a [_href asset.Path; _class "design-download"; attr "download" (Path.GetFileName(asset.Path))] [
                Text "Download"
            ]
        ]
    ]

let private paletteByName palettes name =
    palettes |> List.find (fun palette -> palette.Name = name)

let private colorValue palette role =
    palette.Colors |> List.find (fun (name, _) -> name = role) |> snd

let private colorChannels (value: string) =
    [0; 2; 4]
    |> List.map (fun offset -> float (Int32.Parse(value.Substring(offset + 1, 2), NumberStyles.HexNumber)) / 255.0)

let private luminance (value: string) =
    let channels =
        colorChannels value
        |> List.map (fun channel ->
            if channel <= 0.04045 then channel / 12.92
            else Math.Pow((channel + 0.055) / 1.055, 2.4))
    0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]

let private contrastRatio first second =
    let firstLuminance = luminance first
    let secondLuminance = luminance second
    (max firstLuminance secondLuminance + 0.05) / (min firstLuminance secondLuminance + 0.05)

let private contrastCells palettes =
    palettes
    |> List.collect (fun palette ->
        [ "background"; "surface" ]
        |> List.collect (fun background ->
            palette.Colors
            |> List.filter (fun (role, _) -> role <> "background" && role <> "surface" && role <> "earth-decorative")
            |> List.map (fun (foreground, value) ->
                { Palette = palette.Name
                  Foreground = foreground
                  Background = background
                  Ratio = contrastRatio value (colorValue palette background) })))

let private typographyValue (tokens: JsonElement) (section: string) (fallback: string) =
    match tokens.GetProperty("typography").TryGetProperty(section) with
    | true, property when property.ValueKind = JsonValueKind.String -> property.GetString()
    | _ -> fallback

let private renderTypography (tokens: JsonElement) fontAssets =
    let weights = tokens.GetProperty("typography").GetProperty("weights")
    let headingWeight = weights.GetProperty("heading").GetInt32()
    let bodyWeight = weights.GetProperty("body").GetInt32()
    let controlWeight = weights.GetProperty("control").GetInt32()
    section [_id "typography"; _class "design-section"; attr "aria-labelledby" "typography-title"] [
        div [_class "design-section-heading"] [
            p [_class "design-kicker"] [Text "Type"]
            h2 [_id "typography-title"] [Text "Typography"]
            p [] [Text "The site generator ships the WOFF2 files and OFL notices from the approved asset foundation. No web-font request leaves the site."]
        ]
        div [_class "design-type-specimens"] [
            article [_class "design-type-role design-type-heading"] [
                p [_class "design-role-label"] [Text "Heading"]
                h3 [] [Text "Observing the desert, one page at a time."]
                code [] [Text (typographyValue tokens "heading" "Alegreya, Georgia, serif")]
                p [] [Text $"Weight {headingWeight}"]
            ]
            article [_class "design-type-role design-type-body"] [
                p [_class "design-role-label"] [Text "Body and interface"]
                p [] [Text "A public design record should explain the choice, point to the exact source, and remain useful without JavaScript."]
                code [] [Text (typographyValue tokens "body" "\"Alegreya Sans\", system-ui, sans-serif")]
                p [] [Text $"Body weight {bodyWeight}; control weight {controlWeight}"]
            ]
            article [_class "design-type-role design-type-mono"] [
                p [_class "design-role-label"] [Text "Code and proof"]
                pre [] [
                    code [
                        attr "tabindex" "0"
                        attr "aria-label" "Contrast calculation example"
                    ] [
                        Text "contrast(\"#303332\", \"#F4EFE5\") == 11.14"
                    ]
                ]
                code [] [Text (typographyValue tokens "mono" "ui-monospace, monospace")]
            ]
        ]
        div [_class "design-reference-grid"] [
            for asset in fontAssets do
                metadataDownloadCard asset
        ]
    ]

let private renderLogos assets =
    section [_id "logos"; _class "design-section"; attr "aria-labelledby" "logos-title"] [
        div [_class "design-section-heading"] [
            p [_class "design-kicker"] [Text "Identity"]
            h2 [_id "logos-title"] [Text "Approved logo suite"]
            p [] [Text "Every preview and download is the exact SVG or PNG export named by the public asset manifest. No geometry is rebuilt for this page."]
        ]
        div [_class "design-logo-grid"] [
            for asset in assets do
                assetCard "design-logo-card" asset
        ]
        p [_class "design-note"] [
            Text "These are Luis Quintanilla's identity assets. Publishing their files for this site does not add a new license grant."
        ]
    ]

let private renderAvatars assets =
    section [_id "avatars"; _class "design-section"; attr "aria-labelledby" "avatars-title"] [
        div [_class "design-section-heading"] [
            p [_class "design-kicker"] [Text "Continuity"]
            h2 [_id "avatars-title"] [Text "Original avatars"]
            p [] [Text "The visible avatar and historical machine avatar remain original public PNG files. This page does not replace either with a vector interpretation."]
        ]
        div [_class "design-avatar-grid"] [
            for asset in assets do
                assetCard "design-avatar-card" asset
        ]
    ]

let private renderPalettes palettes =
    let day = paletteByName palettes "day"
    let deepOchre = colorValue day "accent"
    let golden = colorValue day "decorative-accent"
    section [_id "color"; _class "design-section"; attr "aria-labelledby" "color-title"] [
        div [_class "design-section-heading"] [
            p [_class "design-kicker"] [Text "Color"]
            h2 [_id "color-title"] [Text "All four palettes"]
            p [] [Text "Each swatch is rendered from the copied token manifest. Border values are structural, so their lower contrast is reported rather than treated as body text."]
        ]
        aside [_class "design-approval-note"; attr "aria-label" "Pending owner approval"] [
            strong [] [Text "Pending owner approval."]
            Text $" Day separates deep functional ochre {deepOchre} from decorative golden {golden}. The deeper value is for links, controls, and focus; the golden value remains decorative. PR 11 does not activate this refinement site-wide."
        ]
        div [_class "design-palette-grid"] [
            for palette in palettes do
                section [_class "design-palette"; attr "data-palette" palette.Name] [
                    h3 [] [Text palette.Name]
                    div [_class "design-swatch-grid"] [
                        for role, value in palette.Colors do
                            div [
                                _class "design-swatch"
                                attr "data-token" role
                                attr "data-value" value
                                attr "style" $"--design-swatch:{value}"
                            ] [
                                span [_class "design-swatch-color"; attr "aria-hidden" "true"] []
                                span [_class "design-swatch-label"] [Text role]
                                code [] [Text value]
                            ]
                    ]
                ]
        ]
    ]

let private renderContrast palettes =
    let matrix = contrastCells palettes
    section [_id "contrast"; _class "design-section"; attr "aria-labelledby" "contrast-title"] [
        div [_class "design-section-heading"] [
            p [_class "design-kicker"] [Text "Verification"]
            h2 [_id "contrast-title"] [Text "Computed contrast matrix"]
            p [] [Text "These values are recomputed from the served token colors during page generation. Normal text uses 4.5:1. Focus and UI use 3:1."]
        ]
        div [
            _class "design-table-scroll"
            attr "role" "region"
            attr "aria-label" "Design contrast matrix"
            attr "tabindex" "0"
        ] [
            table [_class "design-contrast-table"] [
                caption [] [Text "WCAG contrast ratios for every foreground role on background and surface colors"]
                thead [] [
                    tr [] [
                        th [_scope "col"] [Text "Palette"]
                        th [_scope "col"] [Text "Foreground"]
                        th [_scope "col"] [Text "Background"]
                        th [_scope "col"] [Text "Ratio"]
                        th [_scope "col"] [Text "Normal text"]
                        th [_scope "col"] [Text "Large/UI"]
                    ]
                ]
                tbody [] [
                    for cell in matrix do
                        tr [] [
                            th [_scope "row"] [Text cell.Palette]
                            td [] [Text cell.Foreground]
                            td [] [Text cell.Background]
                            td [] [Text (cell.Ratio.ToString("F2", CultureInfo.InvariantCulture))]
                            td [] [Text (if cell.Ratio >= 4.5 then "Pass" else "Not for normal text")]
                            td [] [Text (if cell.Ratio >= 3.0 then "Pass" else "Fail")]
                        ]
                ]
            ]
        ]
    ]

let private photoAsset assets (suffix: string) =
    assets
    |> List.find (fun asset -> asset.Path.EndsWith(suffix, StringComparison.OrdinalIgnoreCase))

let private renderPhoto assets =
    let photoDesktopAvif = photoAsset assets "desktop-960.avif"
    let photoDesktopWebp = photoAsset assets "desktop-960.webp"
    let photoDesktopJpg = photoAsset assets "desktop-960.jpg"
    let photoMobileAvif = photoAsset assets "mobile-960.avif"
    let photoMobileWebp = photoAsset assets "mobile-960.webp"
    let photoMobileJpg = photoAsset assets "mobile-960.jpg"
    figure [_class "design-photo-sample"] [
        tag "picture" [] [
            tag "source" [attr "media" "(max-width: 48rem)"; _type photoMobileAvif.MediaType; _srcset photoMobileAvif.Path] []
            tag "source" [attr "media" "(max-width: 48rem)"; _type photoMobileWebp.MediaType; _srcset photoMobileWebp.Path] []
            tag "source" [_type photoDesktopAvif.MediaType; _srcset photoDesktopAvif.Path] []
            tag "source" [_type photoDesktopWebp.MediaType; _srcset photoDesktopWebp.Path] []
            img [
                _src photoDesktopJpg.Path
                attr "width" "960"
                attr "height" "192"
                _alt photoDesktopJpg.Title
                attr "loading" "lazy"
                attr "decoding" "async"
            ]
        ]
        figcaption [] [
            Text "\"Starry night sky over desert rock formations\" by "
            a [_href photoDesktopJpg.CreatorUrl; _rel "nofollow external"] [Text photoDesktopJpg.Creator]
            Text ". "
            a [_href photoDesktopJpg.Source; _rel "nofollow external"] [Text "Original photo"]
            Text ". Used under the "
            a [_href photoDesktopJpg.LicenseUrl; _rel "nofollow external"] [Text photoDesktopJpg.License]
            Text "."
        ]
        div [_class "design-photo-actions"] [
            for asset in assets do
                downloadLink asset
        ]
        provenance photoDesktopJpg
    ]

let private renderQr (qr: GeneratedQr) =
    article [_class "design-qr-card"; attr "data-qr-id" qr.Definition.Id; attr "data-qr-payload" qr.Definition.Payload] [
        div [_class "design-qr-preview"] [
            img [_src qr.Definition.SvgPath; _alt ($"{qr.Definition.Label} QR code"); _width "240"; _height "240"]
        ]
        div [] [
            h3 [] [Text qr.Definition.Label]
            p [] [Text "Encoded payload"]
            code [_class "design-qr-payload"] [Text qr.Definition.Payload]
            p [] [
                Text "Required decode widths: "
                Text (qr.Definition.DecodeSizes |> List.map string |> String.concat ", ")
                Text " px."
            ]
            div [_class "design-qr-downloads"] [
                a [_href qr.Definition.SvgPath; attr "download" (Path.GetFileName(qr.Definition.SvgPath)); _class "design-download"] [
                    Text "Download SVG"
                ]
                a [_href qr.Definition.PngPath; attr "download" (Path.GetFileName(qr.Definition.PngPath)); _class "design-download"] [
                    Text "Download PNG"
                ]
            ]
            dl [] [
                dt [] [Text "SVG SHA-256"]
                dd [] [code [] [Text qr.Svg.Sha256]]
                dt [] [Text "PNG SHA-256"]
                dd [] [code [] [Text qr.Png.Sha256]]
            ]
        ]
    ]

let private designView
    (route: string)
    (tokensRoot: JsonElement)
    (palettes: DesignPalette list)
    (groups: Map<string, AssetGroup>)
    (groupedAssets: Map<string, DesignAsset list>)
    (qrAssets: GeneratedQr list) =
    let logoAssets = groupedAssets.["logos"]
    let avatarAssets = groupedAssets.["avatars"]
    let fontAssets = groupedAssets.["fonts"]
    let tokenAssets = groupedAssets.["tokens"]
    let photoAssets = groupedAssets.["photo"]
    article [_class "design-page"; attr "data-route" route] [
        header [_class "design-hero"] [
            p [_class "design-kicker"] [Text "Public design record"]
            h1 [] [Text "Desert Observatory"]
            p [_class "design-lede"] [
                Text "The approved identity, typography, palettes, media provenance, and verification assets for this website, generated from the same manifests used by the site."
            ]
            nav [_class "design-jump-links"; attr "aria-label" "Design page sections"] [
                a [_href "#logos"] [Text "Logos"]
                a [_href "#avatars"] [Text "Avatars"]
                a [_href "#typography"] [Text "Typography"]
                a [_href "#color"] [Text "Color"]
                a [_href "#contrast"] [Text "Contrast"]
                a [_href "#photo"] [Text "Photo"]
                a [_href "#qr"] [Text "QR"]
            ]
            div [_class "design-hero-actions"] [
                a [_href "/design/manifest.json"; attr "download" "design-manifest.json"; _class "design-download"] [
                    Text "Download public manifest"
                ]
                a [_href "/assets/design/asset-manifest.json"; _class "design-download"] [
                    Text "Open foundation manifest"
                ]
            ]
        ]
        renderLogos logoAssets
        renderAvatars avatarAssets
        renderTypography tokensRoot fontAssets
        renderPalettes palettes
        renderContrast palettes
        section [_id "photo"; _class "design-section"; attr "aria-labelledby" "photo-title"] [
            div [_class "design-section-heading"] [
                p [_class "design-kicker"] [Text "Photography"]
                h2 [_id "photo-title"] [Text "Photo sample and provenance"]
                p [] [Text "The photo is bundled and responsive. The page does not request it from a third-party image host at runtime."]
            ]
            renderPhoto photoAssets
        ]
        section [_id "qr"; _class "design-section"; attr "aria-labelledby" "qr-title"] [
            div [_class "design-section-heading"] [
                p [_class "design-kicker"] [Text "Portable proof"]
                h2 [_id "qr-title"] [Text "Verified QR downloads"]
                p [] [Text "The site generator creates every SVG and PNG from the displayed payload, with a four-module quiet zone and high error correction."]
            ]
            div [_class "design-qr-grid"] [
                for qr in qrAssets do
                    renderQr qr
            ]
        ]
        section [_id "reference"; _class "design-section"; attr "aria-labelledby" "reference-title"] [
            div [_class "design-section-heading"] [
                p [_class "design-kicker"] [Text "Source files"]
                h2 [_id "reference-title"] [Text "Token and font references"]
                p [] [Text "These are reference downloads. The shared site stylesheets do not activate the Observatory palette globally, and the font faces are loaded only by pages that request them."]
            ]
            div [_class "design-reference-grid"] [
                for asset in tokenAssets do
                    metadataDownloadCard asset
            ]
        ]
        footer [_class "design-page-footer"] [
            p [] [
                Text "Provenance and licensing come from "
                a [_href "/assets/design/asset-manifest.json"] [Text "the shared public asset manifest"]
                Text ". This page adds no new grant for owner artwork."
            ]
        ]
    ]

let buildDesignPage () =
    let route, groups, qrDefinitions = loadDesignConfiguration ()
    if route <> "/design/" then
        failwithf "The design page configuration unexpectedly targets %s" route
    let designOutputDirectory = Path.Join(outputDir, "design")
    if Directory.Exists(designOutputDirectory) then
        failwithf "The /design/ route is already owned by %s" designOutputDirectory
    let assets = loadDesignAssets ()
    let assetLookup =
        assets
        |> List.map (fun asset -> asset.Path, asset)
        |> Map.ofList
    let groupedAssets =
        groups
        |> List.map (fun group ->
            let selected =
                group.Paths
                |> List.map (fun path ->
                    match assetLookup |> Map.tryFind path with
                    | Some asset -> asset
                    | None -> failwithf "Page asset group %s references %s, which is absent from the shared manifest" group.Id path)
            group.Id, selected)
        |> Map.ofList
    let groupsById = groups |> List.map (fun group -> group.Id, group) |> Map.ofList
    let selectedAssets =
        groups
        |> List.collect (fun group -> groupedAssets.[group.Id])
        |> List.distinctBy (fun asset -> asset.Path)
    let tokensRoot, palettes = loadPalettes ()
    let qrAssets = createQrAssets qrDefinitions
    writePublicDesignManifest selectedAssets qrAssets

    let extraHead =
        [ link [_rel "stylesheet"; _href "/assets/css/custom/desert-observatory-tokens.css"]
          link [_rel "stylesheet"; _href "/assets/css/custom/alegreya.css"]
          link [_rel "stylesheet"; _href "/assets/css/custom/design-page.css"] ]
    let html =
        generateWithPageMetadata
            extraHead
            (pageMetadata route "Public Desert Observatory identity, typography, color, photo, and QR design record." "website")
            (designView route tokensRoot palettes groupsById groupedAssets qrAssets)
            "default"
            "Design - Luis Quintanilla"
    writePageToDir designOutputDirectory "index.html" html
