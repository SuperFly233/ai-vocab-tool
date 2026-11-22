param([string]$PreviewOrigin, [switch]$ChatboxWeb)

$ErrorActionPreference = 'Stop'
$secret = Read-Host 'Paste your Black & White API key (hidden)' -AsSecureString
$buffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
    $nodeArguments = @('--use-env-proxy', (Join-Path $PSScriptRoot 'hybgzs-local-relay.mjs'))
    if ($PreviewOrigin) { $nodeArguments += $PreviewOrigin }
    if ($ChatboxWeb) { $nodeArguments += '--chatbox-web' }
    [Runtime.InteropServices.Marshal]::PtrToStringBSTR($buffer).Trim() | & node @nodeArguments
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($buffer)
    $secret.Dispose()
}
