// Guard RSVP federation IDs and text-only rendering when the site icon markup changes.
// Run after build: dotnet fsi test-scripts/test-rsvp-icon-regressions.fsx

#r "../bin/Debug/net11.0/PersonalSite.dll"
#r "../bin/Debug/net11.0/Giraffe.ViewEngine.dll"

open System
open System.Xml.Linq
open ActivityPubBuilder
open UnifiedFeeds
open TextOnlyContent

let mutable failures = 0
let check name passed =
    if passed then printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name

let canonicalUrl = "https://lqdev.me/responses/example-rsvp/"
let stableUrl = "https://www.lqdev.me/responses/example-rsvp/"
let statuses = [
    "yes", "accepted", "bi bi-check-circle-fill", "#28a745"
    "no", "declined", "bi bi-x-circle-fill", "#dc3545"
    "maybe", "tentative", "bi bi-question-circle-fill", "#ffc107"
    "interested", "interested", "bi bi-calendar-check-fill", "#6c757d"
]

for status, svgId, oldIconClass, color in statuses do
    let currentCard =
        $"<article class=\"response-card h-entry\"><div class=\"response-target\"><svg class=\"site-icon site-icon-{svgId} site-icon-response\" viewBox=\"0 0 24 24\"><use href=\"/assets/images/icons.svg#{svgId}\"></use></svg><span class=\"p-rsvp\">{status}</span> to <a href=\"https://example.com/event\" class=\"u-in-reply-to\">https://example.com/event</a></div></article>"
    let oldCard =
        $"<article class=\"response-card h-entry\"><div class=\"response-target\"><span class=\"{oldIconClass}\" style=\"margin-right:5px;color:{color};\"></span><span class=\"p-rsvp\">{status}</span> to <a href=\"https://example.com/event\" class=\"u-in-reply-to\">https://example.com/event</a></div></article>"
    let item = {
        Title = "Example RSVP"
        Content = currentCard
        Url = canonicalUrl
        Date = "2026-01-01T00:00:00Z"
        ContentType = "rsvp"
        Tags = [||]
        RssXml = XElement(XName.Get "item", XElement(XName.Get "guid", canonicalUrl))
        ResponseType = Some "rsvp"
        TargetUrl = Some "https://example.com/event"
        UpdatedDate = None
        RsvpStatus = Some status
        ReviewData = None
        MediaData = None
        BodyHtml = lazy ""
        AuthoredDescription = None
        SourceMarkdown = None
    }
    let generatedId = (convertToRsvpActivity item).Id
    let expectedId = generateActivityId stableUrl oldCard
    check $"{status} RSVP ActivityPub ID matches the historical card HTML" (generatedId = expectedId)

let textOnly =
    TextOnlyContentProcessor.replaceImagesWithText
        "<div class=\"response-target\"><svg class=\"site-icon site-icon-accepted site-icon-response\"><use href=\"/assets/images/icons.svg#accepted\"></use></svg><span class=\"p-rsvp\">yes</span> to <a href=\"https://example.com/event\">event</a></div><svg class=\"authored-diagram\"><path d=\"M0 0\"></path></svg>"
check "text-only RSVP removes decorative site SVG" (not (textOnly.Contains("site-icon-response", StringComparison.Ordinal)))
check "text-only rendering keeps authored SVG content" (textOnly.Contains("class=\"authored-diagram\"", StringComparison.Ordinal))
check "text-only RSVP preserves status and event link" (textOnly.Contains("class=\"p-rsvp\">yes</span>", StringComparison.Ordinal) && textOnly.Contains("href=\"https://example.com/event\"", StringComparison.Ordinal))

if failures > 0 then exit 1
printfn "ALL CHECKS PASSED"

