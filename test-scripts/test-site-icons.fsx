open System
open System.IO
open System.Xml.Linq
open System.Text.RegularExpressions

let root = Path.GetFullPath(Path.Combine(__SOURCE_DIRECTORY__, ".."))
let publicRoot = Path.Combine(root, "_public")
let spritePath = Path.Combine(publicRoot, "assets", "images", "icons.svg")

let fail message = failwith message
let check condition message = if not condition then fail message

check (File.Exists spritePath) "Generated icon sprite exists"

let svgNamespace = XNamespace.Get "http://www.w3.org/2000/svg"
let sprite = XDocument.Load spritePath
let symbols = sprite.Descendants(svgNamespace + "symbol") |> Seq.toList
let ids =
    symbols
    |> List.map (fun symbol ->
        let attribute = symbol.Attribute(XName.Get "id")
        if isNull attribute then fail "SVG symbol has no id"
        attribute.Value)
    |> Set.ofList

check (ids.Count = 47) "Sprite has 47 unique symbols"

let referencePattern =
    Regex("""<use\b[^>]*\bhref=["']/assets/images/icons\.svg#([^"']+)["']""",
          RegexOptions.IgnoreCase)

let iconPattern =
    Regex("""<svg\b(?=[^>]*\bclass=["'][^"']*\bsite-icon\b)[^>]*>""",
          RegexOptions.IgnoreCase)

let getAttribute (tag: string) name =
    let pattern = Regex($"""\b{Regex.Escape name}=["']([^"']+)["']""", RegexOptions.IgnoreCase)
    let matched = pattern.Match tag
    if matched.Success then Some matched.Groups.[1].Value else None

let legacyPattern =
    Regex("""\bbi-[a-z0-9-]+""", RegexOptions.IgnoreCase)

let mutable uses = 0
let mutable clockIcons = 0
let mutable responseIcons = 0

for file in Directory.EnumerateFiles(publicRoot, "*.html", SearchOption.AllDirectories) do
    let html = File.ReadAllText file
    for matched in iconPattern.Matches html do
        let tag = matched.Value
        let classes = getAttribute tag "class" |> Option.defaultValue ""
        let required =
            [ "width", "1em"; "height", "1em"; "viewBox", "0 0 24 24"
              "fill", "none"; "stroke", "currentColor"; "stroke-width", "1.75"
              "stroke-linecap", "round"; "stroke-linejoin", "round"
              "aria-hidden", "true"; "focusable", "false" ]
        for name, expected in required do
            check (getAttribute tag name = Some expected)
                ($"Icon in {file} has invalid {name} attribute")
        if classes.Contains("site-icon-clock", StringComparison.Ordinal) then clockIcons <- clockIcons + 1
        if classes.Contains("site-icon-response", StringComparison.Ordinal) then responseIcons <- responseIcons + 1
    for matched in referencePattern.Matches html do
        let id = matched.Groups.[1].Value
        check (ids.Contains id) ($"Unknown icon symbol {id}")
        uses <- uses + 1
    check (not (legacyPattern.IsMatch html)) ($"Bootstrap icon class remains in {file}")
    check
        (not (html.Contains("bootstrap-icons-1.5.0", StringComparison.OrdinalIgnoreCase)))
        ($"Bootstrap icon stylesheet remains in {file}")
    check
        (not (html.Contains("/assets/lib/boostrap/bootstrap.min.js", StringComparison.OrdinalIgnoreCase)))
        ($"Bootstrap JavaScript remains in {file}")

check (uses > 0) "Generated pages reference the icon sprite"
check (clockIcons > 0) "Generated pages contain a clock icon"
check (responseIcons > 0) "Generated pages contain a colored response icon"
printfn "Validated 47 symbols and %d generated icon references" uses
