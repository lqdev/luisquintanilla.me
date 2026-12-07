// Offline structural checks and a browser-decode fixture for per-page QRs.
//
// Run from the repository root after `dotnet build` and strict generation:
//   dotnet fsi test-scripts/test-qr-styled.fsx --output <temporary-directory>

#r "../bin/Debug/net11.0/PersonalSite.dll"
#r "../bin/Debug/net11.0/QrCodeGenerator.dll"

open System
open System.IO
open System.Security.Cryptography
open System.Text
open System.Text.Json
open System.Xml.Linq
open Net.Codecrete.QrCodeGenerator
open Services

let mutable failures = 0
let check name condition =
    if condition then
        printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name

let argumentValue name defaultValue =
    let args = fsi.CommandLineArgs
    args
    |> Array.tryFindIndex ((=) name)
    |> Option.bind (fun index -> Array.tryItem (index + 1) args)
    |> Option.defaultValue defaultValue

let fixtureRoot =
    argumentValue "--output" (Path.Join(Path.GetTempPath(), "lqdev-qr-styled"))

Directory.CreateDirectory fixtureRoot |> ignore

let lq9aCenterImage =
    Path.Join("_public", "assets", "identity", "lq9a-rounded.svg")
    |> Path.GetFullPath
    |> fun path -> if File.Exists path then Some path else None

let contactCenterImage =
    [ Path.Join("_public", Constants.Avatar.displayFileName)
      Path.Join("_src", Constants.Avatar.displayFileName)
      Path.Join("_src", Constants.Avatar.sourceFileName) ]
    |> List.tryFind File.Exists
    |> Option.map Path.GetFullPath

let shortUrl = "https://lqdev.me/posts/qr-offline-contract/"
let longUrl =
    "https://lqdev.me/posts/" +
    String.replicate 10 "desert-observatory-" +
    "shared-actions/?ref=offline-decode"

let shortQr = QRStyled.render (QRStyled.perPageOptions shortUrl lq9aCenterImage)
let contactQr = QRStyled.render (QRStyled.defaultOptions "https://lqdev.me/" contactCenterImage)
let longPath = Path.Join(fixtureRoot, "long.svg")
QRStyled.renderPageQR (QRStyled.perPageOptions longUrl lq9aCenterImage) longPath longUrl |> ignore

let shortMatrix = QrCode.EncodeText(shortUrl, QrCode.Ecc.High)

let viewBox (svg: string) =
    XDocument.Parse(svg).Root.Attribute(XName.Get "viewBox").Value
let svgRoot = XDocument.Parse(shortQr).Root

check "per-page QR reserves a four-module quiet zone"
    (viewBox shortQr = $"0 0 {shortMatrix.Size + 8} {shortMatrix.Size + 8}")
check "contact QR keeps its legacy viewBox"
    (viewBox contactQr = $"0 0 280 280")
check "contact QR keeps its legacy fixed dimensions"
    (contactQr.Contains($"viewBox=\"0 0 280 280\" width=\"280\" height=\"280\""))
check "per-page QR has no fixed dimensions"
    (isNull (svgRoot.Attribute(XName.Get "width")) &&
     isNull (svgRoot.Attribute(XName.Get "height")))

match lq9aCenterImage with
| Some path ->
    let normalizedSvg =
        File.ReadAllText(path).Replace("\r\n", "\n") |> Encoding.UTF8.GetBytes
    let hash =
        SHA256.HashData(normalizedSvg)
        |> Convert.ToHexString
        |> _.ToLowerInvariant()
    check "LQ9A center uses the PR 01 approved SVG"
        (hash = "e06602fd31749211f7e6251b1333dc1053d00f0f8c8df5db09fc00c13d1ff25e")
    let imageIndex = shortQr.IndexOf("<image ", StringComparison.Ordinal)
    let dotsIndex = shortQr.IndexOf("<path ", StringComparison.Ordinal)
    check "center image is below protected QR modules" (imageIndex >= 0 && dotsIndex > imageIndex)
    check "long URL fixture is self-contained" (File.ReadAllText(longPath).Contains("data:image/"))
| None ->
    check "test image exists for safe center protection" false

let manifest =
    {| fixtures =
        [ {| name = "long"
             file = Path.GetFileName(longPath)
             payload = longUrl |} ] |}
File.WriteAllText(
    Path.Join(fixtureRoot, "manifest.json"),
    JsonSerializer.Serialize(manifest))

printfn ""
if failures = 0 then
    printfn "ALL CHECKS PASSED"
    exit 0
else
    printfn "%d CHECK(S) FAILED" failures
    exit 1
