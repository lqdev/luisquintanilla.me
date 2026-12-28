// Run after `dotnet build` from the project root.
#r "../bin/Debug/net11.0/PersonalSite.dll"
#r "../bin/Debug/net11.0/Giraffe.ViewEngine.dll"

open System
open System.IO
open System.Net
open System.Text.Json
open System.Text.RegularExpressions
open Collections.CollectionConfig
open Collections.CollectionProcessor
open Domain
open Giraffe.ViewEngine
open TravelViews

let mutable failures = 0

let check (name: string) (condition: bool) =
    if condition then
        printfn "  PASS  %s" name
    else
        failures <- failures + 1
        printfn "  FAIL  %s" name

let collection =
    getDefaultCollections ()
    |> Array.find (fun item -> item.Id = "chicago-favorites")
let paths = getCollectionPaths collection
let processor = createCollectionProcessor collection
let collectionData = processor.LoadData paths.DataPath collection
let travelData =
    JsonSerializer.Deserialize<TravelRecommendationData>(File.ReadAllText(paths.DataPath))
let html =
    generateTravelCollectionPage collectionData travelData
    |> RenderView.AsString.xmlNode

let placesAttribute = Regex.Match(html, "data-places=\"([^\"]*)\"")
let serializedPlaces =
    if placesAttribute.Success then
        WebUtility.HtmlDecode(placesAttribute.Groups.[1].Value)
        |> fun json -> JsonSerializer.Deserialize<GpxPlace array>(json)
    else
        [||]

check "the interactive map has an accessible status and label" (
    html.Contains("id=\"travel-map-status\"")
    && html.Contains("role=\"status\"")
    && html.Contains("aria-live=\"polite\"")
    && html.Contains("aria-label=\"Map of recommended places\""))

check "each place marker has a matching recommendation anchor" (
    travelData.Places.Length > 0
    && (travelData.Places
        |> Array.forall (fun place ->
           not (String.IsNullOrWhiteSpace(place.Id))
           && Regex.IsMatch(
               html,
               "<article[^>]*\\bid=\"" + Regex.Escape(place.Id) + "\""
           )
           && (serializedPlaces
               |> Array.exists (fun marker -> marker.Id = place.Id)))))

check "map data keeps the stable place identifiers unique" (
    let ids = travelData.Places |> Array.map (fun place -> place.Id)
    ids.Length = (ids |> Array.distinct).Length
    && serializedPlaces.Length = ids.Length)

if failures = 0 then
    printfn "All travel guide rendering checks passed."
    exit 0
else
    printfn "%d travel guide rendering check(s) failed." failures
    exit 1
