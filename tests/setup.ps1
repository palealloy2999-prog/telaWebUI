# Offline Windows PowerShell checks. Run with -STA, no model or runtime required.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\..\scripts\setup\setup.ps1" -SelfTest
foreach ($prop in $catalog.PSObject.Properties) {
    $p = $prop.Value
    if ($p.url -notmatch '^https://(nodejs\.org|github\.com|huggingface\.co)/[A-Za-z0-9._/-]+$' -or
        $p.hash -notmatch '^[0-9a-f]{64}$' -or $p.size -le 0 -or
        $p.to -match '\.\.|:|^[/\\]') { throw "Invalid manifest entry: $($prop.Name)" }
}
$root = Join-Path ([IO.Path]::GetTempPath()) ('tela-setup-'+[guid]::NewGuid())
$work = Join-Path $root 'user\setup'
$configPath = Join-Path $root 'user\launcher.config.json'
$state = @{cancel=$false}
try {
    [void][IO.Directory]::CreateDirectory($work)
    $a = Get-Plan @('seed','relay2','relay4','gemma','plamo','qwen','llama') ([version]'13.5')
    foreach ($id in 'cu134','seedVae','relay2Vae','relay4Vae','cpu','cuda','cudart') {
        if (@($a.keys | Where-Object {$_ -eq $id}).Count -ne 1) { throw "Dependency: $id" }
    }
    $b = Get-Plan @('qwen') ([version]'12.8')
    if ('cu128' -notin $b.keys -or 'cpu' -notin $b.keys -or 'cuda' -in $b.keys) { throw 'CUDA selection' }
    $path = Get-PackagePath 'node'
    [void][IO.Directory]::CreateDirectory((Split-Path $path))
    [IO.File]::WriteAllText($path,'installed')
    [IO.File]::WriteAllText((Join-Path (Split-Path $path) 'npm.cmd'),'installed')
    $part = "$work\$($catalog.qwen.hash).part"
    [IO.File]::WriteAllText($part,'partial')
    $writer = [IO.File]::Open($part,'Open','Write','ReadWrite')
    try {
        $writer.SetLength(8192)
        if ((Get-DownloadLength $part) -ne 8192) { throw 'Live download size' }
        $writer.SetLength(7)
    } finally { $writer.Dispose() }
    $next = Get-Plan @('qwen') ([version]'12.8')
    if ($next.bytes -ne $b.bytes-$catalog.node.size-7) { throw 'Resume accounting' }
    $state.cancel = $true
    try { Receive-Package $catalog.qwen; throw 'Did not cancel' } catch { if ($_.Exception.Message -ne 'Canceled') { throw } }
    $state.cancel = $false
    $bad = @{hash=$catalog.qwen.hash;size=7;url='test'}
    try { Receive-Package $bad; throw 'Accepted invalid hash' } catch { if ($_.Exception.Message -notlike 'SHA-256*') { throw } }
    [void][IO.Directory]::CreateDirectory("$root\defaults")
    [IO.File]::WriteAllText("$root\defaults\launcher.config.example.json",'{"comfyModels":"","folderSources":{}}')
    [void][IO.Directory]::CreateDirectory("$root\models\DiffusionModels")
    Save-ModelRoot "$root\models"
    $initial = [IO.File]::ReadAllText($configPath)
    if (($initial|ConvertFrom-Json).folderSources.diffusion_models -ne 'DiffusionModels') { throw 'Mapping' }
    try { Save-ModelRoot $root; throw 'Replaced existing settings' } catch [IO.IOException] {}
    if ($initial -ne [IO.File]::ReadAllText($configPath)) { throw 'Config changed' }
    'Setup checks passed'
} finally {
    if ([IO.Directory]::Exists($root)) { [IO.Directory]::Delete($root,$true) }
}
