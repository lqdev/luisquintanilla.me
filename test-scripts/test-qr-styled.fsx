// Checks the parts of a page QR code that decide whether a phone can scan it.
// Run from the repository root after strict generation:
//   dotnet fsi test-scripts/test-qr-styled.fsx

#r "../bin/Debug/net11.0/PersonalSite.dll"
#r "../bin/Debug/net11.0/QrCodeGenerator.dll"

open System
open System.IO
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

let url = "https://lqdev.me/posts/" + String.replicate 10 "desert-observatory-" + "end/"
let centerImage = Path.GetFullPath(Path.Join("_public", "assets", "identity", "lq9a-rounded.svg"))
let output = Path.Join(Path.GetTempPath(), $"lqdev-qr-{Guid.NewGuid():N}.svg")

let svg =
    try
        QRStyled.renderPageQR (QRStyled.perPageOptions url (Some centerImage)) output url |> ignore
        File.ReadAllText output
    finally
        File.Delete output

let size = QrCode.EncodeText(url, QrCode.Ecc.High).Size + 8
let imageIndex = svg.IndexOf("<image ", StringComparison.Ordinal)
let modulesIndex = svg.IndexOf("<path ", StringComparison.Ordinal)

check "there are four blank modules around the code" (
    XDocument.Parse(svg).Root.Attribute(XName.Get "viewBox").Value = $"0 0 {size} {size}")
check "the logo is drawn under the code, not over it" (imageIndex >= 0 && modulesIndex > imageIndex)
check "the logo is stored inside the file" (svg.Contains "href=\"data:image/")

if failures > 0 then
    printfn "%d CHECK(S) FAILED" failures
    exit 1

printfn "ALL CHECKS PASSED"
