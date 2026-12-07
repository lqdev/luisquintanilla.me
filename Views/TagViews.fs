module TagViews

open Giraffe.ViewEngine
open Domain

/// Sanitize tag names for URL usage while preserving display text
let private sanitizeTagForUrl (tag: string) =
    tag.Replace("#", "sharp").Replace("/", "-").Replace(" ", "-").Replace("\"", "")

let tagLinkView (tags: string array) = 
    ul [ _class "content-index__list tag-index" ] [
        for tag in tags do
            li [] [
                a [_href $"/tags/{sanitizeTagForUrl tag}"; _rel "tag"] [Text $"#{tag}"]
            ]
    ]

let tagPostLinkView (posts: Post array) (prefix:string) = 
    ul [ _class "content-index__list" ] [
        for post in posts do
            li [] [
                a [_href $"/{prefix}/{post.FileName}"] [Text $"{post.Metadata.Title}"]
            ]
    ]

let tagResponseLinkView (responses: Response array) (prefix: string) = 
    ul [ _class "content-index__list" ] [
        for post in responses do
            li [] [
                a [_href $"/{prefix}/{post.FileName}"] [Text $"{post.Metadata.Title}"]
            ]
    ]    

/// Generic content link view using ITaggable interface
let tagContentLinkView (content: ITaggable array) (prefix: string) (contentTypeName: string) = 
    if content.Length > 0 then
        [
            h3 [] [Text contentTypeName]
            ul [ _class "content-index__list" ] [
                for item in content do
                    li [] [
                        a [_href $"/{prefix}/{item.FileName}"] [Text item.Title]
                    ]
            ]
        ]
    else
        []

let allTagsView (tags: string array) = 
    let tagLinks = tagLinkView tags
    
    div [ _class "mr-auto content-index content-index--tags tag-index-page" ] [
        h2 [] [Text "Tags"]
        p [] [Text "A list of tags for posts on this page"]
        tagLinks
    ]

/// Enhanced unified tag view supporting all content types through ITaggable interface
let individualTagViewUnified (tagName: string) (allTaggableContent: (ITaggable array * string * string) list) = 
    let contentSections = 
        allTaggableContent
        |> List.collect (fun (content, prefix, displayName) ->
            tagContentLinkView content prefix displayName)

    div [ _class "mr-auto content-index content-index--tag tag-page" ] [
        h2 [] [Text $"{tagName}"]
        p [] [Text $"A list of content tagged {tagName}"]
        yield! contentSections
    ]
