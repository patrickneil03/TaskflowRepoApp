$ErrorActionPreference = "Stop"

$sourceDirectory = $PSScriptRoot
$buildDirectory = Join-Path $env:TEMP "taskflow-profile-lambda-$([guid]::NewGuid().ToString('N'))"
$outputArchive = Join-Path $sourceDirectory "profileimagetos3.zip"

New-Item -ItemType Directory -Path $buildDirectory | Out-Null
try {
    python -m pip install `
        --requirement (Join-Path $sourceDirectory "requirements.txt") `
        --target $buildDirectory `
        --platform manylinux2014_x86_64 `
        --implementation cp `
        --python-version 3.12 `
        --only-binary=:all:

    if ($LASTEXITCODE -ne 0) {
        throw "Could not install the Lambda dependencies."
    }

    Copy-Item -LiteralPath (Join-Path $sourceDirectory "profileimagetos3.py") -Destination $buildDirectory
    Compress-Archive -Path (Join-Path $buildDirectory "*") -DestinationPath $outputArchive -Force
    Write-Output "Created $outputArchive"
}
finally {
    $resolvedTempRoot = [System.IO.Path]::GetFullPath($env:TEMP).TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
    $resolvedBuildDirectory = [System.IO.Path]::GetFullPath($buildDirectory)
    if ($resolvedBuildDirectory.StartsWith($resolvedTempRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $resolvedBuildDirectory -Recurse -Force
    }
}
