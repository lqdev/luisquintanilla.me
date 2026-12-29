module Navigation

// Single source of truth for site navigation.
//
// Two surfaces are modelled here, intentionally kept independent:
//   - the desktop "desert" sidebar nav (root URL space, icons + dropdowns)
//   - the text-only nav (the /text/ URL space, a curated flat list)
//
// They are NOT unified into one value: the text-only surface is a deliberately
// minimal, curated set that routes through aggregation pages (e.g. "All Content")
// rather than mirroring every collection, so it does not drift when collections
// are added on the desktop side. The data is co-located here for discoverability;
// each renderer owns its own markup.
//
// The desktop dropdown contents are the high-churn surface ("add a collection to
// the menu"): adding an item is now a one-line data edit below. This value is the
// seam the future content-type registry (bet B1) will feed.

open Giraffe.ViewEngine

// ---------------------------------------------------------------------------
// Locally owned SVG sprite icons.
// ---------------------------------------------------------------------------

let private navIcon icon = Icons.renderWithClass icon "nav-icon"
let private homeIcon = navIcon Icons.Icon.Home
let private aboutIcon = navIcon Icons.Icon.About
let private contactIcon = navIcon Icons.Icon.Contact
let private searchIcon = navIcon Icons.Icon.Search
let private subscribeIcon = navIcon Icons.Icon.Subscribe
let private marketplaceIcon = navIcon Icons.Icon.Marketplace
let private collectionsIcon = navIcon Icons.Icon.Collections
let private resourcesIcon = navIcon Icons.Icon.Resources
let private dropdownArrow = Icons.renderWithClass Icons.Icon.ChevronDown "dropdown-arrow"

// ---------------------------------------------------------------------------
// Navigation data model
// ---------------------------------------------------------------------------

/// A navigable link. Icon is present on desktop top-level links, absent on
/// dropdown items and text-only links.
type NavLink =
    { Href: string
      Label: string
      Icon: XmlNode option }

/// An entry inside a desktop dropdown menu: a link or a visual divider.
type NavMenuEntry =
    | MenuLink of NavLink
    | MenuDivider

/// A top-level section of the desktop sidebar nav.
type NavSection =
    /// A plain group of links (rendered as <div class="nav-section">).
    | LinkGroup of NavLink list
    /// A dropdown. `Id` is used for both the toggle's data-target and the menu's id.
    | DropdownGroup of Id: string * Label: string * Icon: XmlNode * Entries: NavMenuEntry list

let private link href label icon = { Href = href; Label = label; Icon = icon }
let private item href label = MenuLink { Href = href; Label = label; Icon = None }

// ---------------------------------------------------------------------------
// Desktop ("desert") navigation data
// ---------------------------------------------------------------------------

let desktopSections : NavSection list =
    [
        // Main navigation with explicit Home button
        LinkGroup [
            link "/" "Home" (Some homeIcon)
            link "/about" "About" (Some aboutIcon)
            link "/contact" "Contact" (Some contactIcon)
            link "/marketplace" "Marketplace" (Some marketplaceIcon)
            link "/search" "Search" (Some searchIcon)
            link "/feed" "Subscribe" (Some subscribeIcon)
        ]

        // Collections dropdown
        DropdownGroup("collections-dropdown", "Collections", collectionsIcon, [
            item "/directory/" "Directory"
            MenuDivider
            // Rolls (content-type)
            item "/collections/blogroll" "Blogroll"
            item "/collections/podroll" "Podroll"
            item "/collections/youtube" "YouTube"
            item "/collections/forums" "Forums"
            MenuDivider
            // Starter packs / travel guides
            item "/collections/starter-packs" "Starter Packs"
            item "/collections/travel-guides" "Travel Guides"
            MenuDivider
            // Media collections
            item "/collections/albums" "Albums"
            item "/collections/playlists" "Playlists"
            MenuDivider
            item "/radio" "Radio"
            item "/tags" "Tags"
        ])

        // Resources dropdown
        DropdownGroup("resources-dropdown", "Resources", resourcesIcon, [
            item "/resources/snippets" "Snippets"
            item "/resources/wiki" "Wiki"
            item "/resources/presentations" "Presentations"
            item "/resources/read-later" "Read Later"
            item "/tools" "Tools"
            MenuDivider
            item "/resources/ai-memex/" "AI Memex"
        ])
    ]

// ---------------------------------------------------------------------------
// Shared Explore model
// ---------------------------------------------------------------------------

type ExploreLink =
    { Href: string
      Label: string }

type ExploreSection =
    { Title: string
      Links: ExploreLink list }

let private menuLinks entries =
    entries
    |> List.choose (fun entry ->
        match entry with
        | MenuLink link -> Some { Href = link.Href; Label = link.Label }
        | MenuDivider -> None)

let private desktopExploreGroups =
    desktopSections
    |> List.map (fun section ->
        match section with
        | LinkGroup links ->
            "Start here",
            links
            |> List.map (fun link -> { Href = link.Href; Label = link.Label })
        | DropdownGroup(_, label, _, entries) ->
            label, menuLinks entries)

let private registeredExploreGroups =
    SiteDestinations.registeredPublicDestinations
    |> List.map (fun destination ->
        destination.Group,
        { Href = destination.Href; Label = destination.Label })

let private hrefKey href =
    if href = "/" then "/" else href.TrimEnd('/')

/// One deduplicated directory model for /explore/.
/// Desktop editorial navigation remains the first authority; the registered
/// destination groups fill in specialized routes that are not header links.
let exploreSections : ExploreSection list =
    let groups = desktopExploreGroups @ (registeredExploreGroups |> List.groupBy fst |> List.map (fun (title, links) -> title, links |> List.map snd))
    let groupTitles = groups |> List.map fst |> List.distinct
    let mutable seen = Set.empty

    groupTitles
    |> List.map (fun title ->
        let links =
            groups
            |> List.filter (fun (groupTitle, _) -> groupTitle = title)
            |> List.collect snd
            |> List.filter (fun link ->
                let key = hrefKey link.Href
                if seen.Contains key then false
                else
                    seen <- seen.Add key
                    true)
        { Title = title; Links = links })
    |> List.filter (fun section -> not section.Links.IsEmpty)

let private appearanceChoice kind value label =
    button [
        _class "appearance-choice"
        _type "button"
        attr kind value
        attr "aria-pressed" "false"
        attr "disabled" ""
    ] [ Text label ]

let siteHeader : XmlNode list =
    [
        a [_class "skip-link"; _href "#main-content"] [Text "Skip to main content"]
        header [_class "site-header"; attr "role" "banner"] [
            div [_class "site-header-inner"] [
                a [_class "site-brand"; _href "/"] [
                    span [_class "site-brand-mark"; attr "aria-hidden" "true"] []
                    img [_src "/assets/identity/lq9a-rounded.svg"; _alt ""; _width "32"; _height "32"]
                    span [_class "site-brand-wordmark"] [Text Constants.Author.name]
                ]
                nav [_class "site-header-nav"; attr "aria-label" "Main navigation"] [
                    a [_href "/explore/"] [Text "Explore"]
                    a [_href "/search/"] [Text "Search"]
                    a [_href "/feed/"] [Text "Subscribe"]
                    tag "details" [_class "appearance-control"] [
                        tag "summary" [_class "appearance-summary"] [Text "Appearance"]
                        div [_class "appearance-panel"] [
                            fieldset [] [
                                legend [] [Text "Lighting"]
                                div [_class "appearance-options"] [
                                    appearanceChoice "data-appearance-lighting" "system" "System"
                                    appearanceChoice "data-appearance-lighting" "day" "Day"
                                    appearanceChoice "data-appearance-lighting" "night" "Night"
                                ]
                            ]
                            fieldset [] [
                                legend [] [Text "Presentation"]
                                div [_class "appearance-options"] [
                                    appearanceChoice "data-appearance-presentation" "standard" "Standard"
                                    appearanceChoice "data-appearance-presentation" "field" "Field"
                                ]
                            ]
                            p [_class "appearance-status"; _id "appearance-status"; attr "aria-live" "polite"] [
                                Text "System lighting · Standard presentation"
                            ]
                            tag "noscript" [] [
                                p [_class "appearance-noscript"] [
                                    Text "Appearance preferences require JavaScript. Navigation remains available."
                                ]
                            ]
                        ]
                    ]
                ]
            ]
        ]
    ]

/// Compatibility name for callers that still spread the shared shell nodes.
let desertNavigation = siteHeader

let exploreDirectoryView : XmlNode =
    section [_class "explore-directory"; attr "aria-labelledby" "explore-title"] [
        header [_class "explore-directory-header"] [
            p [_class "eyebrow"] [Text "Site directory"]
            h1 [_id "explore-title"] [Text "Explore"]
            p [] [Text "Browse every major section, collection, and specialized destination on the site."]
        ]
        div [_class "explore-directory-grid"] [
            for exploreSection in exploreSections do
                section [_class "explore-section"] [
                    h2 [] [Text exploreSection.Title]
                    ul [] [
                        for link in exploreSection.Links do
                            li [] [a [_href link.Href] [Text link.Label]]
                    ]
                ]
        ]
    ]

// ---------------------------------------------------------------------------
// Text-only navigation (separate curated surface over the /text/ URL space)
// ---------------------------------------------------------------------------

let textOnlyNav : (string * string) list =
    [
        "/text/", "Home"
        "/text/about/", "About"
        "/text/contact/", "Contact"
        "/text/content/", "All Content"
        "/text/feeds/", "RSS Feeds"
        "/text/help/", "Help"
    ]

/// The text-only main navigation block.
let renderTextOnlyNav : XmlNode =
    nav [attr "role" "navigation"; attr "aria-label" "Main navigation"] [
        ul [] [
            for (href, label) in textOnlyNav ->
                li [] [a [_href href] [Text label]]
        ]
    ]
