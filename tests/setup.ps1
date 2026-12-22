# Offline Windows PowerShell checks. Run with -STA, no model or runtime required.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\..\scripts\setup\setup.ps1" -SelfTest
Set-Language 'ja'
Set-Mode 'download'
Set-ModelSelection $imageSet
if ($ui.VideoHint.Visibility -ne 'Collapsed') { throw 'Unexpected model hint' }
function Open-ModelPage($key) { $script:openedPage = Get-ModelPage $key }
foreach ($key in ($modelKeys + $assist + $upscale)) {
    $link = $checks[$key].Parent.Children[0]
    $script:openedPage = $null
    $selected = $checks[$key].IsChecked
    $link.RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent))
    $card = ($catalog.$key.url.Split('/')[0..4] -join '/')
    if ($openedPage -ne $card -or $link.ToolTip -ne $card -or
        $selected -ne $checks[$key].IsChecked) { throw "Model link: $key" }
}
$images = @(Get-Selection @(Get-Keys) ([version]'13.0'))
if (($images | Sort-Object) -join ',' -ne 'cu134,ff,image,node,text4,video') { throw "Image selection: $images" }
if ($labels.video.Text -notlike "*($($tr.both))" -or $labels.audio.Text -notlike "*($($tr.videoOnly))") { throw 'Usage labels' }
if (($vaes -join ',') -ne 'video,imageVae,audio,taeh3') { throw 'VAE choices' }
if (($encoders -join ',') -ne 'text,text4') { throw 'Encoder choices' }
foreach ($key in 'image4','videoFp','sol','solFp','textNv','textBf') {
    if ($checks[$key] -or $catalog.$key) { throw "Removed model still available: $key" }
}
$checks.video.IsChecked = $false
$checks.imageVae.IsChecked = $true
$custom = @(Get-Selection @(Get-Keys) ([version]'13.0'))
if ('imageVae' -notin $custom -or 'video' -in $custom -or 'text' -in $custom) { throw 'Implicit downloads' }
Set-Mode 'skip'
if (@(Get-Keys | Where-Object { $_ -in $modelKeys }).Count) { throw 'Skipped models selected' }
Set-Mode 'download'
Set-ModelSelection $videoSet
if ((@(Get-Keys) | Sort-Object) -join ',' -ne 'audio,pika,ref,taeh3,text,video') { throw 'Video selection' }
foreach ($prop in $catalog.PSObject.Properties) {
    $p = $prop.Value
    if ($p.url -notmatch '^https://(nodejs\.org|github\.com|huggingface\.co)/[A-Za-z0-9._/-]+$' -or
        $p.hash -notmatch '^[0-9a-f]{64}$' -or $p.size -le 0 -or
        $p.to -match '\.\.|:|^[/\\]') { throw "Invalid manifest entry: $($prop.Name)" }
}
$displayCache=$false
$telaUpdates.Clear()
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
    # Simulate a verified previous release without touching the installed engine.
    $dest = "$root\runtime\tela"
    $stage = "$work\new-tela"
    foreach ($dir in $dest,$stage) { [void][IO.Directory]::CreateDirectory("$dir\bin") }
    [IO.File]::WriteAllText("$dest\bin\tela.exe",'old')
    [IO.File]::WriteAllText("$dest\custom.txt",'preserved')
    [IO.File]::WriteAllText("$stage\bin\tela.exe",'new')
    $runtimeHashes.cu134.previous[1].files = [pscustomobject]@{'bin/tela.exe'=(Get-FileHash "$dest\bin\tela.exe").Hash}
    if ((Test-Package cu134) -or $telaUpdates.cu134 -ne '0.5.19') { throw 'Missed older upgrade' }
    [IO.File]::WriteAllText("$dest\bin\tela.exe",'old24')
    $runtimeHashes.cu134.previous[0].files = [pscustomobject]@{'bin/tela.exe'=(Get-FileHash "$dest\bin\tela.exe").Hash}
    $runtimeHashes.cu134.files = [pscustomobject]@{'bin/tela.exe'=(Get-FileHash "$stage\bin\tela.exe").Hash}
    if ((Test-Package cu134) -or $telaUpdates.cu134 -ne '0.5.24') { throw 'Missed upgrade' }
    try { Install-TelaUpdate cu134 $stage $dest; throw 'Missing confirmation' }
    catch { if ($_.Exception.Message -notlike 'Unconfirmed*') { throw } }
    $state.upgrade = 'cu134'
    [IO.File]::WriteAllText("$dest\bin\tela.exe",'changed')
    try { Install-TelaUpdate cu134 $stage $dest; throw 'Changed runtime accepted' }
    catch { if ($_.Exception.Message -notlike 'Unconfirmed*') { throw } }
    [IO.File]::WriteAllText("$dest\bin\tela.exe",'old24')
    [IO.File]::WriteAllText("$stage\bin\tela.exe",'damaged')
    try { Install-TelaUpdate cu134 $stage $dest; throw 'Missing rollback' }
    catch { if ($_.Exception.Message -notlike '*mismatch*') { throw } }
    if (!(Get-PreviousTelaVersion cu134 $dest)) { throw 'Old runtime not restored' }
    [IO.File]::WriteAllText("$stage\bin\tela.exe",'new')
    Install-TelaUpdate cu134 $stage $dest
    $backups = @(Get-ChildItem "$root\runtime" -Directory -Filter 'tela-v*')
    if ($backups.Count -ne 1 -or !(Get-PreviousTelaVersion cu134 $backups[0].FullName) -or
        !(Test-Path (Join-Path $backups[0].FullName 'custom.txt')) -or
        (Test-Path "$dest\custom.txt") -or !(Test-Package cu134)) { throw 'Unsafe update' }
    Copy-Item -LiteralPath "$PSScriptRoot\..\defaults\presets" -Destination "$root\defaults\presets" -Recurse
    Add-ImagePreset $imageSet
    $lightFile = "$root\user\presets\minimax-h3-image-int8-int4.json"
    $light = [IO.File]::ReadAllText($lightFile) | ConvertFrom-Json
    if ($light.textEncoder -ne 'qwen3vl_32b_minimax_h3_int4.safetensors' -or
        $light.checkpoint -ne 'minimax_h3_image_pruned_int8_convrot.safetensors' -or
        !(Test-Path "$root\user\presets\ref2va-int8.json")) { throw 'Light preset' }
    [IO.File]::WriteAllText($lightFile,'local edits')
    Add-ImagePreset $imageSet
    if ([IO.File]::ReadAllText($lightFile) -ne 'local edits') { throw 'Overwrote local preset' }
    $tools = Join-Path $root 'runtime\tools'
    [void][IO.Directory]::CreateDirectory($tools)
    foreach ($exe in 'ffmpeg.exe','ffprobe.exe') {
        [IO.File]::WriteAllText("$tools\$exe","old $exe")
        $runtimeHashes.ff.compatible[0].files.$exe = (Get-FileHash "$tools\$exe").Hash
    }
    if (!(Test-Package ff)) { throw 'Rejected compatible FFmpeg pair' }
    try { Test-RuntimeFiles ff $tools; throw 'Accepted legacy files in new ZIP' }
    catch { if ($_.Exception.Message -notlike '*mismatch*') { throw } }
    [IO.File]::WriteAllText("$tools\ffprobe.exe",'new probe')
    $runtimeHashes.ff.files.'ffprobe.exe' = (Get-FileHash "$tools\ffprobe.exe").Hash
    try { Test-Package ff; throw 'Accepted mixed FFmpeg versions' }
    catch { if ($_.Exception.Message -notlike '*mismatch*') { throw } }
    . "$PSScriptRoot\..\scripts\setup\fork.ps1"
    $state = @{}
    $stage = "$root\fork-test"
    $dest = "$root\runtime\tela-fork"
    [void][IO.Directory]::CreateDirectory("$stage\build")
    $badSource = "$root\invalid-source.zip"
    [IO.File]::WriteAllText($badSource,'wrong archive')
    try { Build-TelaFork $badSource "$root\unverified" @{}; throw 'Accepted wrong source' }
    catch { if ($_.Exception.Message -notlike '*Unverified fork source*') { throw } }
    if (Test-Path -LiteralPath "$root\unverified") { throw 'Extracted unverified archive' }
    [IO.File]::WriteAllText("$stage\build\tela.exe",'dummy fork')
    $dll = "$root\runtime\tela\bin\cudart64_13.dll"
    [void][IO.Directory]::CreateDirectory((Split-Path $dll))
    [IO.File]::WriteAllText($dll,'dummy DLL')
    $runtimeHashes.cu134.files = [pscustomobject]@{'bin/cudart64_13.dll'=(Get-FileHash -LiteralPath $dll).Hash}
    if (Test-ForkInstall $dest cu134) { throw 'Unexpected fork' }
    Publish-TelaFork $stage cu134 $dest
    if (!(Test-ForkInstall $dest cu134)) { throw 'Missing fork' }
    [IO.File]::WriteAllText("$dest\bin\tela.exe",'changed')
    try { Test-ForkInstall $dest cu134; throw 'Accepted changed fork' }
    catch { if ($_.Exception.Message -notlike '*Unexpected fork build*') { throw } }
    'Setup checks passed'
} finally {
    if ([IO.Directory]::Exists($root)) { [IO.Directory]::Delete($root,$true) }
}
