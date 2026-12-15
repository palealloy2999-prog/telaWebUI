# Offline Windows PowerShell checks. Run with -STA, no model or runtime required.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\..\scripts\setup\setup.ps1" -SelfTest
$images = @(Get-Selection @('image','text') ([version]'13.0'))
foreach ($part in 'image','imageVae','text','video') {
    if (@($images | Where-Object { $_ -eq $part }).Count -ne 1) { throw "Image dependency: $part" }
}
foreach ($prop in $catalog.PSObject.Properties) {
    $p = $prop.Value
    if ($p.url -notmatch '^https://(nodejs\.org|github\.com|huggingface\.co)/[A-Za-z0-9._/-]+$' -or
        $p.hash -notmatch '^[0-9a-f]{64}$' -or $p.size -le 0 -or
        $p.to -match '\.\.|:|^[/\\]') { throw "Invalid manifest entry: $($prop.Name)" }
}
$displayCache=$false
$root = Join-Path ([IO.Path]::GetTempPath()) ('tela setup '+[char]0x65e5+[char]0x672c+' '+[guid]::NewGuid())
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
    try { Test-Package node; throw 'Accepted unknown Node' } catch { if ($_.Exception.Message -notlike '*mismatch*') {throw} }
    [IO.File]::Delete($path)
    [IO.File]::Delete((Join-Path (Split-Path $path) 'npm.cmd'))
    $part = "$work\$($catalog.qwen.hash).part"
    [IO.File]::WriteAllText($part,'partial')
    $writer = [IO.File]::Open($part,'Open','Write','ReadWrite')
    try {
        $writer.SetLength(8192)
        if ((Get-DownloadLength $part) -ne 8192) { throw 'Live download size' }
        $writer.SetLength(7)
    } finally { $writer.Dispose() }
    $next = Get-Plan @('qwen') ([version]'12.8')
    if ($next.bytes -ne $b.bytes-7) { throw 'Resume accounting' }
    $state.cancel = $true
    try { Receive-Package $catalog.qwen; throw 'Did not cancel' } catch { if ($_.Exception.Message -ne 'Canceled') { throw } }
    $state.cancel = $false
    $bad = @{hash=$catalog.qwen.hash;size=7;url='https://github.com/test'}
    try { Receive-Package $bad; throw 'Accepted invalid hash' } catch { if ($_.Exception.Message -notlike 'SHA-256*') { throw } }
    [void][IO.Directory]::CreateDirectory("$root\defaults")
    [IO.File]::WriteAllText("$root\defaults\launcher.config.example.json",'{"comfyModels":"","folderSources":{}}')
    [void][IO.Directory]::CreateDirectory("$root\models\DiffusionModels")
    Save-ModelRoot "$root\models"
    $initial = [IO.File]::ReadAllText($configPath)
    if (($initial|ConvertFrom-Json).folderSources.diffusion_models -ne 'DiffusionModels') { throw 'Mapping' }
    try { Save-ModelRoot $root; throw 'Replaced existing settings' } catch [IO.IOException] {}
    if ($initial -ne [IO.File]::ReadAllText($configPath)) { throw 'Config changed' }
    # Validate argument boundaries using a real argv receiver in a path containing spaces.
    $node = Join-Path $PSScriptRoot '..\runtime\node\node.exe'
    if (Test-Path -LiteralPath $node) {
        $values = @($root,'','one "quoted"','end\','a&b|c%PATH%')
        $info = New-Object Diagnostics.ProcessStartInfo
        $info.FileName = $node
        $info.UseShellExecute = $false
        $info.CreateNoWindow = $true
        $info.RedirectStandardOutput = $true
        $info.StandardOutputEncoding = [Text.Encoding]::UTF8
        $info.Arguments = Join-WindowsArguments (@('-e','console.log(JSON.stringify(process.argv.slice(1)))','--')+$values)
        $proc = [Diagnostics.Process]::Start($info)
        $actual = $proc.StandardOutput.ReadToEnd() | ConvertFrom-Json
        $proc.WaitForExit()
        $proc.Dispose()
        if (($actual -join '|') -cne ($values -join '|') -or $actual.Count -ne $values.Count) { throw 'Argument boundaries' }
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $source = "$work\fixture"
    [void][IO.Directory]::CreateDirectory($source)
    [IO.File]::WriteAllText("$source\dummy.exe",'fixture')
    [IO.File]::WriteAllText("$source\shared.dll",'library')
    $zip = "$work\fixture.zip"
    [IO.Compression.ZipFile]::CreateFromDirectory($source,$zip)
    $digest = (Get-FileHash -LiteralPath $zip).Hash
    $pkg = @{entry='dummy.exe';to='packages/dummy';size=(Get-Item $zip).Length;hash=$digest}
    $catalog | Add-Member NoteProperty fixture $pkg
    $hashes = [pscustomobject]@{'dummy.exe'=(Get-FileHash "$source\dummy.exe").Hash;'shared.dll'=(Get-FileHash "$source\shared.dll").Hash}
    $runtimeHashes | Add-Member NoteProperty fixture @{archive=$digest;files=$hashes}
    $copy = "$work\copy.zip"
    [IO.File]::Copy($zip,$copy)
    $pkg.hash = '0'*64
    try { Install-Zip fixture $copy; throw 'Accepted bad ZIP' } catch { if ($_.Exception.Message -notlike 'Unverified archive*') {throw} }
    $pkg.hash = $digest
    $link = "$root\runtime\packages"
    [void](New-Item -ItemType Junction -Path $link -Target $source)
    try {
        try { Install-Zip fixture $copy; throw 'Accepted runtime junction' } catch { if ($_.Exception.Message -notlike 'Setup refuses*') {throw} }
    } finally { [IO.Directory]::Delete($link) }
    Install-Zip fixture $copy
    if (!(Test-Package fixture)) { throw 'Missing verified package' }
    $dll = "$root\runtime\packages\dummy\shared.dll"
    [IO.File]::Delete($dll)
    if (Test-Package fixture) { throw 'Partial package' }
    Install-Zip fixture $zip
    [IO.File]::WriteAllText($dll,'changed')
    try { Test-Package fixture; throw 'Reused damaged DLL' } catch { if ($_.Exception.Message -notlike '*mismatch*') { throw } }
    if ([IO.File]::ReadAllText($dll) -ne 'changed') { throw 'Overwrote DLL' }
    'Setup checks passed'
} finally {
    if ([IO.Directory]::Exists($root)) { [IO.Directory]::Delete($root,$true) }
}
