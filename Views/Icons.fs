module Icons

open Giraffe.ViewEngine

[<RequireQualifiedAccess>]
type Icon =
    | Home | About | Contact | Search | Subscribe | Marketplace
    | Collections | Resources | ChevronDown | Book | Braces | Building
    | Interested | Calendar | Note | Accepted | Project | Clock | Code
    | Euro | Relationship | Relationships | Download | Presentation
    | File | Post | Folder | Location | Globe | Bookmark | Journal
    | Lightbulb | Link | Map | Pen | Person | Tentative | Reply | Robot
    | Reshare | Watch | Star | Tag | Telephone | Tools | Wiki | Declined

let id icon =
    match icon with
    | Icon.Home -> "home" | Icon.About -> "about" | Icon.Contact -> "contact"
    | Icon.Search -> "search" | Icon.Subscribe -> "subscribe"
    | Icon.Marketplace -> "marketplace" | Icon.Collections -> "collections"
    | Icon.Resources -> "resources" | Icon.ChevronDown -> "chevron-down"
    | Icon.Book -> "book" | Icon.Braces -> "braces" | Icon.Building -> "building"
    | Icon.Interested -> "interested" | Icon.Calendar -> "calendar"
    | Icon.Note -> "note" | Icon.Accepted -> "accepted" | Icon.Project -> "project"
    | Icon.Clock -> "clock" | Icon.Code -> "code" | Icon.Euro -> "euro"
    | Icon.Relationship -> "relationship" | Icon.Relationships -> "relationships"
    | Icon.Download -> "download" | Icon.Presentation -> "presentation"
    | Icon.File -> "file" | Icon.Post -> "post" | Icon.Folder -> "folder"
    | Icon.Location -> "location" | Icon.Globe -> "globe"
    | Icon.Bookmark -> "bookmark" | Icon.Journal -> "journal"
    | Icon.Lightbulb -> "lightbulb" | Icon.Link -> "link" | Icon.Map -> "map"
    | Icon.Pen -> "pen" | Icon.Person -> "person" | Icon.Tentative -> "tentative"
    | Icon.Reply -> "reply" | Icon.Robot -> "robot" | Icon.Reshare -> "reshare"
    | Icon.Watch -> "watch" | Icon.Star -> "star" | Icon.Tag -> "tag"
    | Icon.Telephone -> "telephone" | Icon.Tools -> "tools" | Icon.Wiki -> "wiki"
    | Icon.Declined -> "declined"

let renderWithClass icon classes =
    let identifier = id icon
    let className =
        [ "site-icon"; $"site-icon-{identifier}"; classes ]
        |> List.filter (System.String.IsNullOrWhiteSpace >> not)
        |> String.concat " "
    tag "svg"
        [ _class className
          attr "width" "1em"
          attr "height" "1em"
          attr "viewBox" "0 0 24 24"
          attr "fill" "none"
          attr "stroke" "currentColor"
          attr "stroke-width" "1.75"
          attr "stroke-linecap" "round"
          attr "stroke-linejoin" "round"
          attr "aria-hidden" "true"
          attr "focusable" "false" ]
        [ tag "use" [ attr "href" $"/assets/images/icons.svg#{identifier}" ] [] ]

let render icon = renderWithClass icon ""

let colored icon color =
    tag "svg"
        [ _class $"site-icon site-icon-{id icon} site-icon-response"
          attr "width" "1em"
          attr "height" "1em"
          attr "viewBox" "0 0 24 24"
          attr "fill" "none"
          attr "stroke" "currentColor"
          attr "stroke-width" "1.75"
          attr "stroke-linecap" "round"
          attr "stroke-linejoin" "round"
          attr "style" $"color:{color};"
          attr "aria-hidden" "true"
          attr "focusable" "false" ]
        [ tag "use" [ attr "href" $"/assets/images/icons.svg#{id icon}" ] [] ]

let memex entryType =
    match entryType with
    | "project-report" -> Icon.Project
    | "research" -> Icon.Search
    | "reference" -> Icon.Book
    | "pattern" -> Icon.Lightbulb
    | "blog-post" -> Icon.Pen
    | _ -> Icon.Robot
