module AssetsBuilder

    open System
    open System.IO
    open System.Security.Cryptography
    open System.Text.Json
    open System.Text.Json.Nodes
    open BuilderCommon

    let private sha256Hex (path: string) =
        File.ReadAllBytes(path)
        |> SHA256.HashData
        |> Array.map _.ToString("x2")
        |> String.concat ""

    let private generateAssetManifest () =
        let sourcePath = Path.Join("Data", "desert-observatory-assets.json")
        let manifest =
            JsonNode.Parse(File.ReadAllText(sourcePath))

        if isNull manifest then
            failwithf "Asset manifest source is empty: %s" sourcePath

        let assets = manifest.["assets"].AsArray()

        for node in assets do
            let asset = node.AsObject()
            let publicPath = asset.["path"].GetValue<string>()
            let relativePath =
                publicPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar)
            let outputPath = Path.Join(outputDir, relativePath)

            if not (File.Exists(outputPath)) then
                failwithf "Asset manifest references a missing generated file: %s" publicPath

            asset.["sha256"] <- JsonValue.Create(sha256Hex outputPath)

        let destinationPath = Path.Join(outputDir, "assets", "design", "asset-manifest.json")
        Directory.CreateDirectory(Path.GetDirectoryName(destinationPath)) |> ignore
        let options = JsonSerializerOptions(WriteIndented = true)
        File.WriteAllText(
            destinationPath,
            manifest.ToJsonString(options) + Environment.NewLine)

    let rec cleanOutputDirectory (outputDir:string) = 
        if Directory.Exists(outputDir) then
            let dirInfo = DirectoryInfo(outputDir)

            dirInfo.GetFiles()
            |> Array.iter(fun x -> x.Delete())

            dirInfo.GetDirectories()
            |> Array.iter(fun x -> 
                cleanOutputDirectory x.FullName
                x.Delete())

    let copyStaticFiles () =
        // Asset directories to copy to /assets/
        let assetDirectories = [
            ("css", "assets/css")
            ("js", "assets/js")
            ("lib/boostrap", "assets/lib/boostrap")
            ("lib/d3", "assets/lib/d3")
            ("lib/highlight", "assets/lib/highlight")
            ("lib/jquery", "assets/lib/jquery")
            ("assets/design", "assets/design")
            ("assets/fonts", "assets/fonts")
            ("assets/identity", "assets/identity")
        ]

        // Copy asset directories to /assets/
        assetDirectories
        |> List.iter(fun (srcPath, destPath) ->
            let sourcePath = Path.Join(srcDir, srcPath)
            let destPath = Path.Join(outputDir, destPath)
            
            if Directory.Exists(sourcePath) then
                Directory.CreateDirectory(destPath) |> ignore
                
                // Copy all files recursively
                Directory.GetFiles(sourcePath, "*", SearchOption.AllDirectories)
                |> Array.iter(fun file ->
                    let relativePath = Path.GetRelativePath(sourcePath, file)
                    let destFile = Path.Join(destPath, relativePath)
                    Directory.CreateDirectory(Path.GetDirectoryName(destFile)) |> ignore
                    File.Copy(file, destFile, true))
        )

        // Keep the text-only stylesheet at the route referenced by
        // Layouts.textOnlyLayout while storing its source with the other CSS.
        let textOnlyAssetsPath = Path.Join(outputDir, "text", "assets")
        Directory.CreateDirectory(textOnlyAssetsPath) |> ignore
        File.Copy(
            Path.Join(srcDir, "css", "text-only.css"),
            Path.Join(textOnlyAssetsPath, "text-only.css"),
            true)

        // Copy other static directories at root level
        let staticDirectories = [
            "assets/images"
            ".well-known"
            "lib/revealjs"
        ]

        staticDirectories
        |> List.iter(fun dir ->
            let sourcePath = Path.Join(srcDir, dir)
            let destPath = Path.Join(outputDir, dir)
            
            if Directory.Exists(sourcePath) then
                Directory.CreateDirectory(destPath) |> ignore
                
                Directory.GetFiles(sourcePath, "*", SearchOption.AllDirectories)
                |> Array.iter(fun file ->
                    let relativePath = Path.GetRelativePath(sourcePath, file)
                    let destFile = Path.Join(destPath, relativePath)
                    Directory.CreateDirectory(Path.GetDirectoryName(destFile)) |> ignore
                    File.Copy(file, destFile, true))
        )

        // Copy favicon & avatar
        File.Copy(Path.Join(srcDir,"favicon.ico"),Path.Join(outputDir,"favicon.ico"),true)
        File.Copy(Path.Join(srcDir,Constants.Avatar.sourceFileName),Path.Join(outputDir,Constants.Avatar.sourceFileName),true)
        File.Copy(Path.Join(srcDir,"art-profile.png"),Path.Join(outputDir,"art-profile.png"),true)

        // Generate the Doom-style retro avatar from the just-copied full-color
        // avatar. This is the site's *displayed* avatar (all UI, u-photo,
        // og:image, ActivityPub icon, PWA icon and QR center reference
        // Constants.Avatar.displayFileName); the original source avatar stays served
        // untouched. See Services/RetroAvatar.fs. Runs before the QR
        // generators below so they can embed the retro face.
        Services.RetroAvatar.generateDoomAvatar
            (Path.Join(outputDir, Constants.Avatar.sourceFileName))
            (Path.Join(outputDir, Constants.Avatar.displayFileName))
            Services.RetroAvatar.defaultOptions
        |> ignore

        generateAssetManifest ()

        // Copy contact cards
        File.Copy(Path.Join(srcDir,"vcard.vcf"),Path.Join(outputDir,"vcard.vcf"),true)
        File.Copy(Path.Join(srcDir,"mecard.txt"),Path.Join(outputDir,"mecard.txt"),true)
        
        // Copy PWA files.
        //
        // manifest.json and service-worker.js are DERIVED from Constants at
        // build time (see Builders/GeneratedConfig.fs) rather than copied:
        //   - manifest.json is generated in full from Constants.Pwa/Theme/Avatar.
        //   - service-worker.js is `_src/service-worker.js` (a template) with
        //     __CACHE_VERSION__ / __PRECACHE_URLS__ injected from Constants.Pwa.
        // offline.html has no identity strings and is still copied verbatim.
        GeneratedConfig.generateManifest ()
        GeneratedConfig.generateServiceWorker ()
        GeneratedConfig.generateRobots ()
        File.Copy(Path.Join(srcDir,"offline.html"),Path.Join(outputDir,"offline.html"),true)

        // Verify the federation actor document (api/data/actor.json) is still
        // consistent with Constants. It is deployed with the `api/` Functions
        // app and byte-coupled to that deploy, so we verify rather than rewrite;
        // this fails the build loudly if site identity has drifted.
        GeneratedConfig.verifyActor ()

        // Generate the homepage avatar flip-card QR. Emits a fully styled
        // SVG (slate rounded dots, orange rounded finder corners, embedded
        // avatar at center) directly into _public/assets/images/contact/ so
        // the avatarFlipCard view can reference it as a static asset without
        // pulling in qr-code-styling JS on the homepage hot path. Runs after
        // copyStaticFiles so it lands on top of (or alongside) any copied
        // contact-QR family members. See Services/QRStyled.fs.
        let qrOpts =
            Services.QRStyled.defaultOptions
                "https://lqdev.me/"
                (Some (Path.Join(outputDir, Constants.Avatar.displayFileName)))
        let qrOutPath = Path.Join(outputDir, "assets", "images", "contact", "qr-home.svg")
        Services.QRStyled.renderToFile qrOpts qrOutPath |> ignore

    /// Copy the Azure Static Web Apps config and pre-create the fixed output
    /// subdirectories the typed builders write into. Pure filesystem setup,
    /// lifted verbatim from Program.main's prep block (composition-root tidy).
    let prepareDirectories (outputDir: string) =
        // Copy Azure Static Web Apps configuration
        let configSourcePath = "staticwebapp.config.json"
        let configTargetPath = Path.Join(outputDir, "staticwebapp.config.json")
        if File.Exists(configSourcePath) then
            File.Copy(configSourcePath, configTargetPath, true)
            printfn "✅ Azure Static Web Apps configuration copied to output directory"

        // Create the fixed output subdirectories the typed builders write into
        Path.Join(outputDir,"feed") |> Directory.CreateDirectory |> ignore
        Path.Join(outputDir,"feed","responses") |> Directory.CreateDirectory |> ignore
        Path.Join(outputDir,"feed","starter") |> Directory.CreateDirectory |> ignore
        Path.Join(outputDir,"posts") |> Directory.CreateDirectory |> ignore
        Path.Join(outputDir,"presentations") |> Directory.CreateDirectory |> ignore
        Path.Join(outputDir,"snippets") |> Directory.CreateDirectory |> ignore
        Path.Join(outputDir,"wiki") |> Directory.CreateDirectory |> ignore
        Path.Join(outputDir,"tags") |> Directory.CreateDirectory |> ignore

    // Phase 3: pre-render a per-page styled QR SVG for every content page.
    // Same look as the homepage QR (slate dots #1a2332, orange finders
    // #ff6b35) with the PR 01 LQ9A center mark, written to
    // `_public/assets/images/qr/<type>/<slug>.svg`. Replaces the runtime
    // `qr-code-styling` JS modal in `_src/js/qrcode.js`.
    //
    // The legacy downsized avatar path remains for compatibility. New per-page
    // QRs embed the exact approved `/assets/identity/lq9a-rounded.svg` asset.
    let buildPerPageQRs (outputDir: string) (items: UnifiedFeeds.UnifiedFeedItem list) =
        let avatarSrc = Path.Join(outputDir, Constants.Avatar.displayFileName)
        let smallAvatarPath = Path.Join(outputDir, "assets", "images", "qr", "_avatar-sm.png")
        Services.QRStyled.ensureSmallAvatar avatarSrc smallAvatarPath |> ignore
        let lq9aCenterPath =
            Path.Join(outputDir, "assets", "identity", "lq9a-rounded.svg")

        let mutable count = 0
        let mutable totalBytes = 0L
        for item in items do
            // Strip either origin, trim trailing slash, and emit one SVG per item.
            // QR payload uses the canonical origin to match
            // the homepage QR convention (Phase 2 decision).
            let relPath =
                item.Url
                    .Replace(Constants.Urls.legacyWww + "/", "")
                    .Replace(Constants.Urls.canonical + "/", "")
                    .TrimEnd('/')
            if not (String.IsNullOrWhiteSpace relPath) then
                let payload = "https://lqdev.me/" + relPath + "/"
                let svgPath = Path.Join(outputDir, "assets", "images", "qr", relPath + ".svg")
                let opts =
                    Services.QRStyled.perPageOptions payload (Some lq9aCenterPath)
                Services.QRStyled.renderPageQR opts svgPath item.Url |> ignore
                count <- count + 1
                totalBytes <- totalBytes + (FileInfo svgPath).Length
        printfn "📱 Generated %d per-page QR SVGs (%.1f MB total, %.1f KB avg)"
            count
            (float totalBytes / 1048576.0)
            (float totalBytes / float (max 1 count) / 1024.0)
