# Download the exact ARM64 tunnel executable used by Free DF OCR Host.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$version = '2026.11.2'
$expected = '04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281'
$url = "https://github.com/cloudflare/cloudflared/releases/download/$version/cloudflared-linux-arm64"
$directory = Join-Path $PSScriptRoot 'app/src/main/jniLibs/arm64-v8a'
$target = Join-Path $directory 'libfreedf_tunnel.so'
if (Test-Path -LiteralPath $target) {
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq $expected) {
        Write-Output "cloudflared $version is ready."
        return
    }
    throw "Existing tunnel binary has an unexpected checksum. Move it aside before running this helper."
}
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$partial = Join-Path $directory ([Guid]::NewGuid().ToString('N') + '.partial')
try {
    Invoke-WebRequest -Uri $url -OutFile $partial
    if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $expected) {
        throw "Downloaded cloudflared $version did not match its pinned SHA-256."
    }
    Move-Item -LiteralPath $partial -Destination $target
    Write-Output "Verified cloudflared $version and installed it for the ARM64 APK build."
}
finally {
    if (Test-Path -LiteralPath $partial) {
        Remove-Item -LiteralPath $partial
    }
}

