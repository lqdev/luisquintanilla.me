// Verify the text-only stylesheet is generated and referenced by its pages.
// Run from the project root after site generation:
//   dotnet fsi test-scripts/test-text-only-assets.fsx

open System.IO

let stylesheetPath =
    Path.Combine("_public", "text", "assets", "text-only.css")
let pagePaths =
    [ Path.Combine("_public", "text", "index.html")
      Path.Combine("_public", "text", "about", "index.html") ]
let stylesheetReference = "href=\"/text/assets/text-only.css\""
let failures = ResizeArray<string>()

let check description condition =
    if condition then
        printfn "PASS %s" description
    else
        failures.Add(description)
        printfn "FAIL %s" description

let stylesheetExists = File.Exists(stylesheetPath)
check "generated stylesheet exists" stylesheetExists

if stylesheetExists then
    let stylesheetLength = (FileInfo stylesheetPath).Length
    check "generated stylesheet is not empty" (stylesheetLength > 0L)
    check "generated stylesheet is under 5 KB" (stylesheetLength < 5L * 1024L)

for pagePath in pagePaths do
    let pageExists = File.Exists(pagePath)
    check $"{pagePath} exists" pageExists
    if pageExists then
        let html = File.ReadAllText(pagePath)
        check $"{pagePath} references the generated stylesheet"
            (html.Contains(stylesheetReference))

if failures.Count = 0 then
    printfn "All text-only asset checks passed."
    exit 0
else
    printfn "%d text-only asset check(s) failed." failures.Count
    exit 1
