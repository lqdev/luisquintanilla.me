#r "../bin/Debug/net11.0/PersonalSite.dll"
#r "../bin/Debug/net11.0/Giraffe.ViewEngine.dll"

open System
open System.IO
open Domain
open Giraffe.ViewEngine
open Storytelling
open MarkdownService
open TextOnlyContent

let fail (message: string) = failwithf "presentation player regression: %s" message
let contains (expected: string) (actual: string) = if not (actual.Contains(expected, StringComparison.Ordinal)) then fail $"expected output to contain {expected}"
let excludes (expected: string) (actual: string) = if actual.Contains(expected, StringComparison.Ordinal) then fail $"expected output not to contain {expected}"

let processor = PresentationProcessor.create()
for fixture in [ "test-scripts/fixtures/storytelling/hello-story.md"; "_src/resources/presentations/hello-world.md" ] do
    match processor.Parse fixture with
    | Error error -> fail $"presentation failed to parse: {error}"
    | Ok presentation ->
        let html =
            Layouts.presentationLayout "Presentation Demo"
                (LayoutViews.presentationPageView presentation |> RenderView.AsString.xmlNode)
            |> RenderView.AsString.xmlNode
        contains "presentation-player-controls" html
        contains "data-view=\"slides\"" html
        contains "data-view=\"reading\"" html
        contains "data-player-play" html
        contains "data-player-fullscreen" html
        contains "presentation-player-progress" html
        contains "presentation-player-reading" html
        contains "/assets/css/presentation-player.css" html
        contains "/assets/js/presentation-player.js" html
        excludes "presentation_mode" html

let embedHtml = convertMdToHtml ":::presentation\nslug: 2026-in-review\ntitle: My Review\n:::"
contains "class=\"presentation-embed\"" embedHtml
contains "src=\"/resources/presentations/2026-in-review/\"" embedHtml
excludes "embed=1" embedHtml
contains "Open My Review" embedHtml
let presentationText = TextOnlyContentProcessor.replaceImagesWithText embedHtml
excludes "<iframe" presentationText
contains "Open My Review" presentationText
let formEmbed = "<iframe src=\"https://forms.example/test\" title=\"Form\"></iframe>"
contains "forms.example/test" (TextOnlyContentProcessor.replaceImagesWithText formEmbed)

let css = File.ReadAllText "_src/css/presentation-player.css"
contains "aspect-ratio: 9 / 16" css
contains "aspect-ratio: 16 / 9" css
contains "prefers-reduced-motion: reduce" css
contains "width: min(100%, 44rem)" css
contains "presentation-player--reading" css

let script = File.ReadAllText "_src/js/presentation-player.js"
contains "presentationplayerready" (File.ReadAllText "Views/Layouts.fs")
contains "startViewTransition" script
contains "requestFullscreen" script
contains "performance.now() + remaining" script
contains "window.setTimeout" script
contains "setAttribute('data-player-playing', 'true')" script
contains "await document.exitFullscreen()" script
contains "remaining = currentDuration();" script
contains "const slideSize = isPresentationPrint" (File.ReadAllText "Views/Layouts.fs")
let readable = PresentationProcessor.readableMarkdown "# Slide\n\nVisible text.\n\nNote:\nPrivate speaker note.\n\n---\n\n## Next slide\n\n```fsharp\nlet note = \"Note:\"\n```"
contains "Visible text." readable
contains "Next slide" readable
contains "let note" readable
excludes "Private speaker note" readable
let fencedNotes = PresentationProcessor.readableMarkdown "# Slide\n\nNotes: inline secret\n```text\nsecret code\n```\n---\n\n## Next\n\nVisible again"
excludes "inline secret" fencedNotes
excludes "secret code" fencedNotes
contains "Visible again" fencedNotes
let inlineNote = PresentationProcessor.readableMarkdown "# Slide\n\nNote: private\n---\n\n## Next"
excludes "private" inlineNote

let standaloneSvg = Svg.barChartSvg {
    Title = "Posts by type"
    Description = "Synthetic values for the demo."
    Values = [ { Label = "<Notes>"; Value = 10 }; { Label = "Posts"; Value = 5 } ]
}
contains "<svg" standaloneSvg
contains "role=\"img\"" standaloneSvg
contains "&lt;Notes&gt;" standaloneSvg

printfn "Presentation player regression checks passed."
