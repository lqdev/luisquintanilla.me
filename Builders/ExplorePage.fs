module ExplorePageBuilder

open System
open System.IO
open ViewGenerator
open BuilderCommon

let buildExplorePage () =
    let metadata =
        pageMetadata
            "/explore/"
            "Explore every major section and specialized destination on Luis Quintanilla's website."
            "website"

    let html =
        generatePage
            metadata
            Navigation.exploreDirectoryView
            "default"
            "Explore - Luis Quintanilla"

    writePageToDir (Path.Join(outputDir, "explore")) "index.html" html
