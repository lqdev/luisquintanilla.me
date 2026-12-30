#r "../bin/Debug/net11.0/PersonalSite.dll"
#r "../bin/Debug/net11.0/Giraffe.ViewEngine.dll"

open System
open System.IO
open Domain
open Giraffe.ViewEngine
open Storytelling
open MarkdownService

let fail message = failwithf "presentation story regression: %s" message

let assertContains (expected: string) (actual: string) =
    if not (actual.Contains(expected, StringComparison.Ordinal)) then
        fail $"expected output to contain {expected}"

let assertNotContains (expected: string) (actual: string) =
    if actual.Contains(expected, StringComparison.Ordinal) then
        fail $"expected output not to contain {expected}"

let processor = PresentationProcessor.create()
let fixturePath = "test-scripts/fixtures/storytelling/hello-story.md"

match processor.Parse fixturePath with
| Error error -> fail $"fixture did not parse: {error}"
| Ok presentation ->
    if not (String.Equals(presentation.Metadata.PresentationMode, "story", StringComparison.OrdinalIgnoreCase)) then
        fail "story presentation mode was not read from frontmatter"

    let html =
        Layouts.presentationLayout "Synthetic Story Demo"
            (LayoutViews.presentationPageView presentation |> RenderView.AsString.xmlNode)
        |> RenderView.AsString.xmlNode
    assertContains "presentation-detail--story" html
    assertContains "presentation-story-controls" html
    assertContains "presentation-story-progress" html
    assertContains "data-story-play" html
    assertContains "presentation-story-reading" html
    assertContains "First chapter" html
    assertContains "Second chapter" html
    assertContains "/assets/css/presentation-story.css" html
    assertContains "/assets/js/presentation-story.js" html
    assertContains "data-auto-animate" html

match processor.Parse "_src/resources/presentations/hello-world.md" with
| Error error -> fail $"existing presentation failed to parse: {error}"
| Ok legacy ->
    let legacyHtml = LayoutViews.presentationPageView legacy |> RenderView.AsString.xmlNode
    assertNotContains "presentation-detail--story" legacyHtml
    assertNotContains "presentation-story-controls" legacyHtml

match processor.Parse "test-scripts/fixtures/storytelling/invalid-mode.md" with
| Ok _ -> fail "invalid presentation_mode should be rejected"
| Error _ -> ()

printfn "Presentation story regression checks passed."

let svg =
    Storytelling.Svg.barChart {
        Title = "Posts by type"
        Description = "Synthetic values for the demo."
        Values = [ { Label = "<Notes>"; Value = 10 }; { Label = "Posts"; Value = 5 } ]
    }

assertContains "role=\"img\"" svg
assertContains "&lt;Notes&gt;" svg
assertContains "Synthetic values for the demo." svg

let embedHtml =
    convertMdToHtml ":::presentation\nslug: 2026-in-review\ntitle: My Review\n:::"
assertContains "class=\"presentation-embed\"" embedHtml
assertContains "/resources/presentations/2026-in-review/?embed=1" embedHtml
assertContains "</iframe>" embedHtml
assertContains "Open My Review" embedHtml

let storyCss = File.ReadAllText "_src/css/presentation-story.css"
assertContains "aspect-ratio: 9 / 16" storyCss
assertContains "aspect-ratio: 16 / 9" storyCss
assertContains "prefers-reduced-motion: reduce" storyCss
assertContains "--r-main-font-size" storyCss
assertContains "presentation-embedded body > .site-header" storyCss
assertContains "presentation-story-reading h1" storyCss
assertContains "padding: clamp(1.25rem, 4vw, 3.5rem) !important" storyCss
assertContains "width: min(100%, 18rem)" storyCss
assertContains ".presentation-story--reading .presentation-story-play" storyCss
assertContains "presentation-story-progress-fill" storyCss
assertContains "width: min(100%, 44rem)" storyCss
assertContains "presentation-story-play-pulse" storyCss
assertContains "aspect-ratio: 4 / 3" storyCss
assertContains "data-story-paused=\"true\"" storyCss
assertNotContains "max-height: 72svh" storyCss
assertNotContains "max-height: 54svh" storyCss

let storyScript = File.ReadAllText "_src/js/presentation-story.js"
assertContains "if (root.classList.contains('presentation-story--reading')) return;" storyScript
assertContains "root.dataset.storyPlaying = 'true'" storyScript
assertContains "Pause automatic playback" storyScript
assertContains "Resume automatic playback" storyScript
assertContains "performance.now() + remaining" storyScript
assertContains "window.setTimeout" storyScript
assertNotContains "window.setInterval" storyScript

let svgSource = File.ReadAllText "Storytelling/Svg.fs"
assertContains "fill=\\\"#f4f1ea\\\"" svgSource
assertContains "fill=\\\"#e2a950\\\"" svgSource

let presentationLayoutSource = File.ReadAllText "Views/LayoutViews.fs"
assertContains "not (isNull presentation.Metadata.Resources) && presentation.Metadata.Resources.Length > 0" presentationLayoutSource

let invalidEmbedHtml = convertMdToHtml ":::presentation\nslug: ../private\ntitle: Unsafe\n:::"
assertContains "presentation-embed-error" invalidEmbedHtml
assertNotContains "src=\"/resources/presentations/../private" invalidEmbedHtml
