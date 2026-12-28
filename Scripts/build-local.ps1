$ErrorActionPreference = 'Stop'

$repositoryRoot = Split-Path -Parent $PSScriptRoot
$projectPath = Join-Path $repositoryRoot 'PersonalSite.fsproj'
$dotnetPath = (Get-Command dotnet -ErrorAction Stop).Source
$localLockPath = Join-Path $env:TEMP ("lqdev-local-{0}.lock.json" -f [Guid]::NewGuid().ToString('N'))
$initialLocation = Get-Location
$hadGitHubToken = Test-Path Env:GITHUB_TOKEN
$previousGitHubToken = $env:GITHUB_TOKEN
$hadActivityPubStorageConnection = Test-Path Env:ACTIVITYPUB_STORAGE_CONNECTION
$previousActivityPubStorageConnection = $env:ACTIVITYPUB_STORAGE_CONNECTION

function Get-ResolvedPackageVersions([string] $lockPath) {
    $lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json -AsHashtable
    $versions = @{}
    foreach ($framework in $lock.dependencies.Keys) {
        foreach ($package in $lock.dependencies[$framework].Keys) {
            $versions["$framework/$package"] = [string]$lock.dependencies[$framework][$package].resolved
        }
    }
    return $versions
}

function Write-NativeOutput($output) {
    foreach ($line in $output) {
        Write-Host $line
    }
}

function Invoke-Restore([bool] $ignoreFailedSources) {
    $PSNativeCommandUseErrorActionPreference = $false
    $arguments = @(
        'restore',
        $projectPath,
        '--force-evaluate',
        "-p:NuGetLockFilePath=$localLockPath",
        '--verbosity',
        'minimal'
    )
    if ($ignoreFailedSources) {
        $arguments += '--ignore-failed-sources'
    }

    $output = & $dotnetPath @arguments 2>&1
    $exitCode = $LASTEXITCODE
    Write-NativeOutput $output
    return @{
        ExitCode = $exitCode
        Text = ($output | ForEach-Object { "$_" }) -join [Environment]::NewLine
    }
}

try {
    Copy-Item -LiteralPath (Join-Path $repositoryRoot 'packages.lock.json') -Destination $localLockPath

    Push-Location $env:TEMP
    try {
        $sdkVersion = & $dotnetPath --version
        if ($LASTEXITCODE -ne 0) {
            throw 'Could not select the installed .NET SDK from the temporary directory.'
        }
        Write-Host "Using .NET SDK $sdkVersion from the temporary directory."

        $restore = Invoke-Restore $false
        if ($restore.ExitCode -ne 0) {
            if ($restore.Text -notmatch 'NU1301|NU1302|NU1303|NU1304|NU1801|TLS|SSL|secure channel|credentials are available in the security package|authentication|handshake|network|socket|connection refused|timed out|unable to load the service index') {
                throw "NuGet restore failed for a non-network reason. See the restore output above."
            }

            Write-Warning 'NuGet could not reach a configured source. Retrying with cached packages only.'
            $restore = Invoke-Restore $true
            if ($restore.ExitCode -ne 0) {
                if ($restore.Text -match 'NU1101|NU1102|unable to find package|package .* was not found') {
                    throw 'NuGet sources are unavailable and at least one required package is missing from the local cache.'
                }
                throw 'NuGet restore still fails with failed sources ignored. See the restore output above.'
            }
        }

        $committedVersions = Get-ResolvedPackageVersions (Join-Path $repositoryRoot 'packages.lock.json')
        $localVersions = Get-ResolvedPackageVersions $localLockPath
        $versionChanges = @(
            foreach ($package in @($committedVersions.Keys) + @($localVersions.Keys) | Sort-Object -Unique) {
                if (!$committedVersions.ContainsKey($package) -or
                    !$localVersions.ContainsKey($package) -or
                    $committedVersions[$package] -ne $localVersions[$package]) {
                    $package
                }
            }
        )
        if ($versionChanges.Count -gt 0) {
            throw ('The temporary restore resolved different package versions: ' + ($versionChanges -join ', '))
        }

        & $dotnetPath build $projectPath --no-restore "-p:NuGetLockFilePath=$localLockPath" --verbosity minimal
        if ($LASTEXITCODE -ne 0) {
            throw 'The .NET build failed.'
        }
    } finally {
        Pop-Location
    }

    $env:GITHUB_TOKEN = ''
    $env:ACTIVITYPUB_STORAGE_CONNECTION = ''
    Push-Location $repositoryRoot
    try {
        & $dotnetPath (Join-Path $repositoryRoot 'bin\Debug\net11.0\PersonalSite.dll') --strict
        if ($LASTEXITCODE -ne 0) {
            throw 'Strict site generation failed.'
        }
    } finally {
        Pop-Location
        if ($hadGitHubToken) {
            $env:GITHUB_TOKEN = $previousGitHubToken
        } else {
            Remove-Item Env:GITHUB_TOKEN -ErrorAction SilentlyContinue
        }
        if ($hadActivityPubStorageConnection) {
            $env:ACTIVITYPUB_STORAGE_CONNECTION = $previousActivityPubStorageConnection
        } else {
            Remove-Item Env:ACTIVITYPUB_STORAGE_CONNECTION -ErrorAction SilentlyContinue
        }
    }
} finally {
    Set-Location $initialLocation
    Remove-Item -LiteralPath $localLockPath -Force -ErrorAction SilentlyContinue
}
