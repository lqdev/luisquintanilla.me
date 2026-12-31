namespace Storytelling

/// Data shared by a small SVG visualization. This model has no website dependencies.
type ChartValue = {
    Label: string
    Value: int
}

type BarChart = {
    Title: string
    Description: string
    Values: ChartValue list
}
