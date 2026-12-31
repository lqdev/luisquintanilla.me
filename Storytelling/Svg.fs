namespace Storytelling

open System.Net
open System.Text

/// Pure, deterministic SVG generation for reusable static figures.
module Svg =
    let private esc (value: string) = WebUtility.HtmlEncode(value)

    let barChartSvg (chart: BarChart) =
        let values = chart.Values |> List.truncate 20
        let maxValue = values |> List.map (fun item -> max 0 item.Value) |> List.fold max 0 |> max 1
        let rowHeight = 42
        let width = 720
        let height = 54 + rowHeight * values.Length
        let bars =
            values
            |> List.mapi (fun index item ->
                let y = 42 + index * rowHeight
                let barWidth = int (float (width - 260) * float (max 0 item.Value) / float maxValue)
                sprintf "<g><text x=\"0\" y=\"%d\" dominant-baseline=\"middle\">%s</text><rect x=\"200\" y=\"%d\" width=\"%d\" height=\"24\" rx=\"4\" fill=\"#e2a950\" /><text x=\"%d\" y=\"%d\" dominant-baseline=\"middle\">%d</text></g>"
                    y (esc item.Label) (y - 12) barWidth (210 + barWidth) y item.Value)
            |> String.concat ""
        let description =
            chart.Description
            |> fun value -> if System.String.IsNullOrWhiteSpace(value) then chart.Title else value
            |> esc

        StringBuilder()
            .Append("<svg xmlns=\"http://www.w3.org/2000/svg\" role=\"img\" aria-label=\"").Append(esc chart.Title).Append(". ").Append(description).Append("\" viewBox=\"0 0 ")
            .Append(width).Append(' ').Append(height).Append("\" preserveAspectRatio=\"xMinYMin meet\"><g fill=\"#f4f1ea\" font-family=\"system-ui,sans-serif\" font-size=\"16\">")
            .Append(bars).Append("</g></svg>")
            .ToString()

    let barChart (chart: BarChart) =
        let description = if System.String.IsNullOrWhiteSpace(chart.Description) then chart.Title else chart.Description
        sprintf "<figure class=\"story-figure story-figure--bars\">%s<figcaption>%s</figcaption></figure>" (barChartSvg chart) (esc description)
