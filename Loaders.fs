module Loaders

    open System.IO
    open System.Text.Json
    open System.Text.Json.Serialization
    open Domain
    open MarkdownService
    open ASTParsing
    open GenericBuilder

    let loadPosts (srcDir: string) = 
        let postPaths = 
            Directory.GetFiles(Path.Join(srcDir,"posts"))
        
        let posts = postPaths |> Array.map(MarkdownService.parsePost)
        
        posts

    let loadLiveStreams (srcDir: string) =
        let streamPaths = 
            Directory.GetFiles(Path.Join(srcDir,"streams"))
        
        let streams = streamPaths |> Array.map(parseLivestream)
        
        streams

    let loadSnippets (srcDir: string) = 
        let snippetPaths = 
            Directory.GetFiles(Path.Join(srcDir,"snippets"))
        
        let snippets = snippetPaths |> Array.map(parseSnippet)
        
        snippets

    let loadWikis (srcDir: string) = 
        let wikiPaths = 
            Directory.GetFiles(Path.Join(srcDir,"wiki"))
        
        let wikis = wikiPaths |> Array.map(parseWiki)
        
        wikis        

    let loadFeedLinks (srcDir: string) = 
        let links =  
            File.ReadAllText(Path.Join("Data","feeds.json"))
            |> JsonSerializer.Deserialize<Outline array>
    
        links

    let loadBlogrollLinks () = 
        let links =  
            File.ReadAllText(Path.Join("Data","blogroll.json"))
            |> JsonSerializer.Deserialize<Outline array>
    
        links

    let loadPodrollLinks () = 
        let links =  
            File.ReadAllText(Path.Join("Data","podroll.json"))
            |> JsonSerializer.Deserialize<Outline array>
    
        links

    let loadForumsLinks () = 
        let links =  
            File.ReadAllText(Path.Join("Data","forums.json"))
            |> JsonSerializer.Deserialize<Outline array>
    
        links

    let loadYouTubeLinks () = 
        let links =  
            File.ReadAllText(Path.Join("Data","youtube.json"))
            |> JsonSerializer.Deserialize<Outline array>
    
        links

    let loadAIStarterPackLinks () =
        let links =  
            File.ReadAllText(Path.Join("Data","ai-starter-pack.json"))
            |> JsonSerializer.Deserialize<Outline array>
    
        links

    let loadReadLaterLinks () =
        let links =  
            File.ReadAllText(Path.Join("Data","read-later.json"))
            |> JsonSerializer.Deserialize<ReadLaterLink array>
    
        links

    let loadReactions () =
        let json = File.ReadAllText(Path.Join("Data", "reactions.json"))
        use document = JsonDocument.Parse(json)
        if document.RootElement.ValueKind <> JsonValueKind.Array then
            invalidArg "reactions" "Data/reactions.json must contain a JSON array."
        let options = JsonSerializerOptions()
        options.UnmappedMemberHandling <- JsonUnmappedMemberHandling.Disallow
        let rows = JsonSerializer.Deserialize<Reaction array>(json, options)
        Reactions.sortAndValidate rows

    let loadBooks (srcDir: string) = 
        let bookPaths = 
            Directory.GetFiles(Path.Join(srcDir,"reviews", "library"))

        let books = bookPaths |> Array.map(parseBook)

        books

    let loadAlbums (srcDir: string) = 
        let albumPaths = 
            Directory.GetFiles(Path.Join(srcDir,"media"))

        let albums = albumPaths |> Array.map(parseAlbum)

        albums

    let loadAlbumCollections (srcDir: string) = 
        let albumPath = Path.Join(srcDir, "albums")
        
        // Check if directory exists, if not return empty array
        if not (Directory.Exists(albumPath)) then
            [||]
        else
            let albumCollectionPaths = Directory.GetFiles(albumPath)
            albumCollectionPaths |> Array.map(parseAlbumCollection)

    let loadFeed (srcDir: string) =
        // Load notes using AST-based system (same as Program.fs)
        let noteFiles = 
            Directory.GetFiles(Path.Join(srcDir, "notes"))
            |> Array.filter (fun f -> f.EndsWith(".md"))
            |> Array.toList
        let processor = NoteProcessor.create()
        let feedData = GenericBuilder.buildContentWithFeeds processor noteFiles
        feedData |> List.map (fun item -> item.Content) |> List.toArray

    let loadReponses (srcDir: string) =
        // Load responses using AST-based system (same as Program.fs)
        let responseFiles = 
            Directory.GetFiles(Path.Join(srcDir, "responses"))
            |> Array.filter (fun f -> f.EndsWith(".md"))
            |> Array.toList
        let processor = ResponseProcessor.create()
        let feedData = GenericBuilder.buildContentWithFeeds processor responseFiles
        feedData |> List.map (fun item -> item.Content) |> List.toArray

    let loadPinnedPosts () = 
        let pinnedPostsPath = Path.Join("Data", "pinned-posts.json")
        if File.Exists(pinnedPostsPath) then
            File.ReadAllText(pinnedPostsPath)
            |> JsonSerializer.Deserialize<PinnedPost array>
            |> Array.sortBy (fun p -> p.Order)
        else
            [||]

    // =====================================================================
    // Resume Loader
    // =====================================================================
    
    let loadResume (filePath: string) : Resume option =
        if not (File.Exists(filePath)) then
            None
        else
            try
                let result = MarkdownService.getContentAndMetadata<ResumeMetadata>(filePath)
                let fileName = Path.GetFileNameWithoutExtension(filePath)
                
                Some {
                    FileName = fileName
                    Metadata = result.Yaml
                    Content = result.Content
                    AboutSection = None  // Will be populated by builder
                    InterestsSection = None  // Will be populated by builder
                    Experience = []  // Will be populated by builder
                    Skills = []
                    Projects = []
                    Education = []
                    Testimonials = []
                }
            with
            | ex ->
                printfn "Warning: Failed to load resume from %s: %s" filePath ex.Message
                None
