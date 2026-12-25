// Regression guard for issue #3068.
// Run from the project root after strict site generation:
//   dotnet fsi test-scripts/test-text-only-assets.fsx

open System
open System.IO

let mutable failures = 0

let check name condition =
    if condition then
        printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name

let stylesheetPath = Path.Combine("_public", "text", "assets", "text-only.css")
let homepagePath = Path.Combine("_public", "text", "index.html")

printfn "=== Issue #3068 regression guard: text-only stylesheet ==="

check "generated stylesheet exists" (File.Exists stylesheetPath)
check
    "generated stylesheet is nonempty"
    (File.Exists stylesheetPath && FileInfo(stylesheetPath).Length > 0L)
check "generated text-only homepage exists" (File.Exists homepagePath)

let homepageHtml =
    if File.Exists homepagePath then File.ReadAllText homepagePath else ""

check
    "generated text-only homepage references the stylesheet"
    (homepageHtml.Contains("href=\"/text/assets/text-only.css\""))

if failures = 0 then
    printfn "ALL CHECKS PASSED"
else
    printfn "%d CHECK(S) FAILED" failures
    exit 1
