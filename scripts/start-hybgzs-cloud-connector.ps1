param(
    [Parameter(Mandatory=$true)][string]$Worker,
    [string]$CredentialFile,
    [string]$PairingFile,
    [string]$NodePath,
    [string]$LogPath
)

$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot 'hybgzs-cloud-connector.mjs'
if (!$NodePath) { $NodePath = (Get-Command node.exe).Source }
if ($LogPath) {
    Start-Transcript -LiteralPath $LogPath -Force | Out-Null
    if (!$CredentialFile) { throw 'Background startup requires the Windows-encrypted credential file.' }
    Write-Output ('Credential file available: {0}' -f (Test-Path -LiteralPath $CredentialFile -PathType Leaf))
    try { $credentials = Import-Clixml -LiteralPath $CredentialFile }
    catch { throw "Cannot load the scheduled user's encrypted credential file. $($_.Exception.Message)" }
}
elseif ($CredentialFile -and (Test-Path -LiteralPath $CredentialFile)) {
    $credentials = Import-Clixml -LiteralPath $CredentialFile
} else {
    $pairing = if ($PairingFile) { Import-Clixml -LiteralPath $PairingFile }
    $credentials = @{
        ConnectorToken = if ($pairing) { $pairing.ConnectorToken } else { Read-Host 'Computer pairing token (hidden)' -AsSecureString }
        UpstreamKey = Read-Host 'Black & White Claude Lite key (hidden)' -AsSecureString
    }
    if ($CredentialFile) {
        $credentials | Export-Clixml -LiteralPath $CredentialFile
    }
}

function Read-ProtectedValue([securestring]$Value) {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

# Keep the configured proxy for the Cloudflare connection. The upstream API
# rejects some proxy exits, so send only this exact host directly.
$proxyExceptions = ($env:NO_PROXY -split '[,\s]+') | Where-Object { $_ }
if ($proxyExceptions -notcontains 'ai.hybgzs.com') {
    $env:NO_PROXY = (@($proxyExceptions) + 'ai.hybgzs.com') -join ','
}

@((Read-ProtectedValue $credentials.ConnectorToken), (Read-ProtectedValue $credentials.UpstreamKey)) |
    & $NodePath --use-env-proxy $scriptPath $Worker
if ($LASTEXITCODE) { exit $LASTEXITCODE }
