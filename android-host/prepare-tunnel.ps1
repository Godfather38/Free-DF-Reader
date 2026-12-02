[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$version = '2026.11.2'
$sha256 = '04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281'
$directory = Join-Path $PSScriptRoot 'app/src/main/jniLibs/arm64-v8a'
$target = Join-Path $directory 'libfreedf_tunnel.so'
if (Test-Path -LiteralPath $target) {
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant() -ne $sha256) {
        throw 'Existing bundled tunnel binary differs from the pinned release.'
    }
    Write-Output "Verified cloudflared $version for ARM64."
    return
}
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$download = Join-Path $directory ([Guid]::NewGuid().ToString('N') + '.download')
try {
    Invoke-WebRequest -Uri "https://github.com/cloudflare/cloudflared/releases/download/$version/cloudflared-linux-arm64" -OutFile $download
    if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash.ToLowerInvariant() -ne $sha256) {
        throw 'Downloaded tunnel binary did not match the pinned release.'
    }
    [IO.File]::Move($download, $target)
    Write-Output "Prepared cloudflared $version for ARM64."
} finally {
    if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
}

