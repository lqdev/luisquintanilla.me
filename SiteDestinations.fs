module SiteDestinations

/// Static pages participate in both generation and discovery. The builder
/// dispatches this closed union so every registered page remains buildable.
[<RequireQualifiedAccess>]
type StaticPage =
    | About
    | Collections
    | StarterPacks
    | TravelGuides
    | Uses
    | Colophon
    | Tools
    | Contact
    | Search
    | Radio
    | Events

[<RequireQualifiedAccess>]
type DestinationSource =
    | StaticPage of StaticPage
    | Generated

type PublicDestination =
    { Group: string
      Href: string
      Label: string
      Source: DestinationSource }

let registeredPublicDestinations : PublicDestination list =
    [
        { Group = "Start here"; Href = "/about/"; Label = "About"; Source = DestinationSource.StaticPage StaticPage.About }
        { Group = "Start here"; Href = "/contact/"; Label = "Contact"; Source = DestinationSource.StaticPage StaticPage.Contact }
        { Group = "Start here"; Href = "/search/"; Label = "Search"; Source = DestinationSource.StaticPage StaticPage.Search }

        { Group = "Writing & activity"; Href = "/posts/"; Label = "Posts"; Source = DestinationSource.Generated }
        { Group = "Writing & activity"; Href = "/notes/"; Label = "Notes"; Source = DestinationSource.Generated }
        { Group = "Writing & activity"; Href = "/responses/"; Label = "Responses"; Source = DestinationSource.Generated }
        { Group = "Writing & activity"; Href = "/bookmarks/"; Label = "Bookmarks"; Source = DestinationSource.Generated }
        { Group = "Writing & activity"; Href = "/reactions/"; Label = "Reactions"; Source = DestinationSource.Generated }
        { Group = "Writing & activity"; Href = "/rsvp/"; Label = "RSVPs"; Source = DestinationSource.Generated }
        { Group = "Writing & activity"; Href = "/reviews/"; Label = "Reviews"; Source = DestinationSource.Generated }
        { Group = "Writing & activity"; Href = "/media/"; Label = "Media"; Source = DestinationSource.Generated }
        { Group = "Writing & activity"; Href = "/streams/"; Label = "Stream recordings"; Source = DestinationSource.Generated }
        { Group = "Writing & activity"; Href = "/live/"; Label = "Live"; Source = DestinationSource.Generated }

        { Group = "Collections"; Href = "/collections/"; Label = "Collections"; Source = DestinationSource.StaticPage StaticPage.Collections }
        { Group = "Collections"; Href = "/collections/starter-packs/"; Label = "Starter Packs"; Source = DestinationSource.StaticPage StaticPage.StarterPacks }
        { Group = "Collections"; Href = "/collections/starter-packs/ai/"; Label = "AI Starter Pack"; Source = DestinationSource.Generated }
        { Group = "Collections"; Href = "/collections/travel-guides/"; Label = "Travel Guides"; Source = DestinationSource.StaticPage StaticPage.TravelGuides }

        { Group = "Resources"; Href = "/tools/"; Label = "Tools"; Source = DestinationSource.StaticPage StaticPage.Tools }
        { Group = "Resources"; Href = "/archive/"; Label = "Portable archives"; Source = DestinationSource.Generated }
        { Group = "Resources"; Href = "/resume/"; Label = "Resume"; Source = DestinationSource.Generated }
        { Group = "Resources"; Href = "/text/"; Label = "Text-only site"; Source = DestinationSource.Generated }

        { Group = "Site"; Href = "/uses/"; Label = "In Real Life Stack"; Source = DestinationSource.StaticPage StaticPage.Uses }
        { Group = "Site"; Href = "/colophon/"; Label = "Colophon"; Source = DestinationSource.StaticPage StaticPage.Colophon }
        { Group = "Site"; Href = "/design/"; Label = "Design"; Source = DestinationSource.Generated }
        { Group = "Site"; Href = "/radio/"; Label = "Radio"; Source = DestinationSource.StaticPage StaticPage.Radio }
        { Group = "Site"; Href = "/events/"; Label = "Events"; Source = DestinationSource.StaticPage StaticPage.Events }
    ]

let registeredStaticPages =
    registeredPublicDestinations
    |> List.choose (fun destination ->
        match destination.Source with
        | DestinationSource.StaticPage page -> Some page
        | DestinationSource.Generated -> None)
