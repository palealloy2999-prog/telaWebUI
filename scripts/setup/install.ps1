$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$catalog = Get-Content -Raw -Encoding UTF8 -LiteralPath "$PSScriptRoot\manifest.json" | ConvertFrom-Json
$work = Join-Path $root 'user\setup'
$generators = @('ref','base','fl','image')
$adapters = @('pika','any')
$vaes = @('video','imageVae','audio','taeh3')
$encoders = @('text','text4')
$modelKeys = $generators + $adapters + $vaes + $encoders
$videoSet = @('ref','pika','text','video','audio','taeh3')
$imageSet = @('image','text4','video')
$assist = @('plamo','gemma','qwen')
$upscale = @('seed','relay2','relay4')
$defaultModels = 'user\tela-data\models'
$configPath = Join-Path $root 'user\launcher.config.json'

function Get-CudaVersion {
    try {
        $info = (& "$env:SystemRoot\System32\nvidia-smi.exe" 2>$null) -join ' '
        if ($info -match 'CUDA (?:UMD )?Version:\s*(\d+\.\d+)') { return [version]$Matches[1] }
    } catch {}
    return [version]'0.0'
}

function Get-PackagePath($key) {
    $pkg = $catalog.$key
    if (!$pkg) { throw "Unknown package: $key" }
    if ($pkg.entry) { return Join-Path $root "runtime\$($pkg.to)\$($pkg.entry)" }
    return Join-Path $root "$defaultModels\$($pkg.to)"
}


$runtimeHashes = Get-Content -Raw -Encoding UTF8 -LiteralPath "$PSScriptRoot\runtime-hashes.json" | ConvertFrom-Json
$catalogCache = @{}
$telaUpdates = @{}

function Get-TelaVersion($key) {
    if ($catalog.$key.url -notmatch '/releases/download/v([0-9.]+)/') { throw "Invalid tela URL: $key" }
    return $Matches[1]
}

function Get-PreviousTelaVersion($key, $dir) {
    if ($key -notin 'cu128','cu134') { return }
    foreach ($old in $runtimeHashes.$key.previous) {
        if (!$old.version -or !$old.files.'bin/tela.exe') { continue }
        $valid = $true
        foreach ($item in $old.files.PSObject.Properties) {
            $path = Join-Path $dir $item.Name
            Assert-SetupPath $path
            if (![IO.File]::Exists($path) -or (Get-FileHash -LiteralPath $path).Hash -ne $item.Value) {
                $valid = $false
                break
            }
        }
        if ($valid) { return $old.version }
    }
}

function Install-TelaUpdate($key, $source, $dest) {
    Assert-SetupPath $source
    Assert-SetupPath $dest
    $previous = Get-PreviousTelaVersion $key $dest
    if ($state.upgrade -ne $key -or !$previous -or $previous -ne $telaUpdates[$key]) { throw 'Unconfirmed or changed tela installation' }
    $backup = "${dest}-v$previous-$([guid]::NewGuid())"
    Assert-SetupPath $backup
    Assert-SetupActive
    $placed = $false
    [IO.Directory]::Move($dest,$backup)
    try {
        [IO.Directory]::Move($source,$dest)
        $placed = $true
        if (!(Test-RuntimeFiles $key $dest)) { throw "Incomplete package: $key" }
    } catch {
        Assert-SetupPath $dest
        if ($placed) {
            [IO.Directory]::Move($dest,$source)
        }
        [IO.Directory]::Move($backup,$dest)
        throw
    }
}

# ProcessStartInfo.ArgumentList is unavailable on Windows PowerShell 5.1.
function Join-WindowsArguments([string[]]$Values) {
    $quoted = foreach ($value in $Values) {
        if ($value.Contains([char]0)) { throw 'Invalid argument' }
        '"' + (($value -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
    }
    return $quoted -join ' '
}

function Assert-SetupPath([string]$Path) {
    $base = [IO.Path]::GetFullPath($root).TrimEnd('\')
    $full = [IO.Path]::GetFullPath($Path)
    if (!$full.StartsWith($base+'\',[StringComparison]::OrdinalIgnoreCase)) { throw "Outside setup root: $Path" }
    $here = $base
    foreach ($part in $full.Substring($base.Length+1).Split('\')) {
        $here = [IO.Path]::Combine($here,$part)
        try { $attributes = [IO.File]::GetAttributes($here) }
        catch [IO.FileNotFoundException] { break }
        catch [IO.DirectoryNotFoundException] { break }
        if ($attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Setup refuses junction or symlink: $here" }
    }
}

function Get-NpmDigest($dir) {
    $base = "$dir\node_modules\npm"
    Assert-SetupPath $base
    $dirs = [Collections.Generic.Stack[string]]::new()
    $dirs.Push($base)
    $lines = [Collections.Generic.List[string]]::new()
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        while ($dirs.Count) {
            foreach ($item in [IO.DirectoryInfo]::new($dirs.Pop()).EnumerateFileSystemInfos()) {
                if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link: $item" }
                if ($item.Attributes -band [IO.FileAttributes]::Directory) { $dirs.Push($item.FullName); continue }
                $rel = $item.FullName.Substring($dir.Length+1).Replace('\','/')
                $stream = $item.OpenRead()
                try { $digest = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') }
                finally { $stream.Dispose() }
                $lines.Add("$rel $digest")
            }
        }
        $lines.Sort([StringComparer]::Ordinal)
        return [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($lines -join "`n")))).Replace('-','')
    } finally { $sha.Dispose() }
}

function Test-RuntimeFiles($key, $dir, [switch]$Installed) {
    $record = $runtimeHashes.$key
    if (!$record -or $record.archive -ne $catalog.$key.hash -or !$record.files.($catalog.$key.entry)) {
        throw "No verified archive record for $key"
    }
    $ok = $true
    $actual = @{}
    $mismatch = $null
    foreach ($p in $record.files.PSObject.Properties) {
        $target = [IO.Path]::Combine($dir,$p.Name)
        Assert-SetupPath $target
        if (![IO.File]::Exists($target)) { $ok = $false; continue }
        $actual[$p.Name] = (Get-FileHash -LiteralPath $target).Hash
        if (!$mismatch -and $actual[$p.Name] -ne $p.Value) { $mismatch = $target }
    }
    if ($mismatch) {
        # Only reuse complete, matched pairs. Extracted archives must match the current manifest.
        if ($Installed -and $ok -and $key -eq 'ff') {
            foreach ($build in $record.compatible) {
                if ($actual['ffmpeg.exe'] -eq $build.files.'ffmpeg.exe' -and
                    $actual['ffprobe.exe'] -eq $build.files.'ffprobe.exe') { return $true }
            }
        }
        throw "Runtime SHA-256 mismatch. Existing file preserved: $mismatch"
    }
    if ($ok -and $record.npm -and (Get-NpmDigest $dir) -ne $record.npm) {
        throw "npm SHA-256 mismatch. Existing installation preserved: $dir"
    }
    return $ok
}

function Test-Package($key) {
    $file = Get-PackagePath $key
    Assert-SetupPath $file
    if ($catalog.$key.entry) {
        # Only the GUI caches status. The installer uses a separate runspace.
        if ($displayCache -and $catalogCache.ContainsKey($key)) { return $catalogCache[$key] }
        $telaUpdates.Remove($key)
        $dir = Join-Path $root "runtime\$($catalog.$key.to)"
        try { $valid = Test-RuntimeFiles $key $dir -Installed }
        catch {
            $valid = $false
            $previous = if ($_.Exception.Message -like 'Runtime SHA-256 mismatch*') {
                Get-PreviousTelaVersion $key $dir
            }
            if ($previous) {
                $telaUpdates[$key] = $previous
            } elseif ($displayCache) {
                $conflicts[$key] = $_.Exception.Message
            } else { throw }
        }
        if ($displayCache) { $catalogCache[$key] = $valid }
        return $valid
    }
    return [IO.File]::Exists($file) -and (Get-Item -LiteralPath $file).Length -eq $catalog.$key.size
}
function Save-ModelRoot($folder) {
    if (Test-Path -LiteralPath "$root\launcher.config.json") { throw 'Legacy settings exist' }
    $cfg = Get-Content -Raw -Encoding UTF8 -LiteralPath "$root\defaults\launcher.config.example.json" | ConvertFrom-Json
    $cfg.comfyModels = [IO.Path]::GetFullPath($folder)
    $aliases = @{
        diffusion_models = @('DiffusionModels')
        text_encoders = @('TextEncoders','TextEncoder')
        loras = @('LoRA')
    }
    foreach ($key in $aliases.Keys) {
        if (Test-Path -LiteralPath (Join-Path $folder $key) -PathType Container) { continue }
        foreach ($alias in $aliases[$key]) {
            if (Test-Path -LiteralPath (Join-Path $folder $alias) -PathType Container) {
                $cfg.folderSources | Add-Member NoteProperty $key $alias
                break
            }
        }
    }
    $tmp = "$work\$([guid]::NewGuid()).json"
    [IO.File]::WriteAllText($tmp, ($cfg|ConvertTo-Json -Depth 10))
    try { [IO.File]::Move($tmp,$configPath) } finally { [IO.File]::Delete($tmp) }
}

function Add-ImagePreset($keys) {
    if ('image' -notin $keys -or 'text4' -notin $keys) { return }
    $dir = "$root\user\presets"
    $source = "$root\defaults\presets"
    Assert-SetupPath $dir
    Assert-SetupPath $source
    $name = 'minimax-h3-image-int8-int4'
    $destination = "$dir\$name.json"
    Assert-SetupPath $destination
    if (Test-Path -LiteralPath $destination) { return }
    $template = "$source\minimax-h3-image-int8.json"
    Assert-SetupPath $template
    $preset = Get-Content -Raw -Encoding UTF8 -LiteralPath $template | ConvertFrom-Json
    $preset.name = $name
    $preset.label = $name
    $preset.checkpoint = [IO.Path]::GetFileName($catalog.image.to)
    $preset.textEncoder = [IO.Path]::GetFileName($catalog.text4.to)
    # The launcher seeds video defaults only when the preset directory is empty.
    [void][IO.Directory]::CreateDirectory($dir)
    if (!(Get-ChildItem -LiteralPath $dir -Force) -and !(Test-Path -LiteralPath "$root\presets")) {
        Assert-SetupPath "$source\ref2va-int8.json"
        [IO.File]::Copy("$source\ref2va-int8.json","$dir\ref2va-int8.json")
    }
    $tmp = "$work\$([guid]::NewGuid()).json"
    [IO.File]::WriteAllText($tmp, ($preset | ConvertTo-Json -Depth 10))
    try { Assert-SetupPath $destination; [IO.File]::Move($tmp,$destination) }
    finally { [IO.File]::Delete($tmp) }
}

function Get-Selection($keys, $cuda) {
    $build = if ($cuda -ge [version]'13.0') {'cu134'} else {'cu128'}
    $all = @('node','ff',$build)
    if (@($keys | Where-Object {$_ -in $assist -or $_ -eq 'llama'}).Count) {
        $all += 'cpu'
        if ($cuda -ge [version]'13.0') { $all += @('cudart','cuda') }
    }
    foreach ($key in $keys) {
        if ($key -eq 'llama') { continue }
        $all += $key
        if ($key -in $upscale) { $all += ($key+'Vae') }
    }
    $all | Select-Object -Unique
}

function Get-Plan($keys, $cuda, $buildFork=$false) {
    [long]$bytes = 0
    [long]$space = 1GB
    if ($buildFork) {
        $space += 6GB
        $partial = "$work\$($forkPackage.hash).part"
        Assert-SetupPath $partial
        $bytes += $forkPackage.size
        if ([IO.File]::Exists($partial)) { $bytes -= [Math]::Min([long]$forkPackage.size,(Get-DownloadLength $partial)) }
    }
    $packages = @(Get-Selection $keys $cuda)
    $pending = @(foreach ($key in $packages) {
        if (Test-Package $key) { continue }
        $pkg = $catalog.$key
        $partial = "$work\$($pkg.hash).part"
        Assert-SetupPath $partial
        $left = [long]$pkg.size
        if (Test-Path -LiteralPath $partial) {
            $length = (Get-Item -LiteralPath $partial).Length
            if ($length -le $left) { $left -= $length }
        }
        $bytes += $left
        $space += $left
        if ($pkg.entry) { $space += 4 * [long]$pkg.size }
        $key
    })
    [pscustomobject]@{keys=$packages;pending=$pending;bytes=$bytes;space=$space}
}

function Assert-SetupActive {
    if ($state.cancel) { throw 'Canceled' }
}

function Get-DownloadLength($file) {
    # Windows can cache the directory entry size until curl closes its write handle.
    $stream = [IO.File]::Open($file, 'Open', 'Read', 'ReadWrite')
    try { return $stream.Length } finally { $stream.Dispose() }
}

function Receive-Package($pkg) {
    if ($pkg.url -notmatch '^https://(nodejs\.org|github\.com|codeload\.github\.com|huggingface\.co)/[A-Za-z0-9._/-]+$' -or $pkg.hash -notmatch '^[0-9a-f]{64}$' -or $pkg.size -le 0) { throw 'Invalid package metadata' }
    $file = "$work\$($pkg.hash).part"
    Assert-SetupPath $file
    $curl = "$env:SystemRoot\System32\curl.exe"
    if (!(Test-Path -LiteralPath $curl)) { throw "Missing Windows curl.exe" }
    for ($attempt=0; $attempt -lt 4; $attempt++) {
        Assert-SetupActive
        $start = if (Test-Path -LiteralPath $file) { (Get-Item -LiteralPath $file).Length } else { 0 }
        if ($start -gt $pkg.size) {
            [IO.File]::Move($file, "$file.invalid-$([guid]::NewGuid())")
            throw "Invalid partial file: $file"
        }
        if ($start -eq $pkg.size) { break }
        $state.stage = 'download'
        $state.rate = 0
        $watch = [Diagnostics.Stopwatch]::StartNew()
        Assert-SetupPath $file
        $proc = New-Object Diagnostics.Process
        $proc.StartInfo.FileName = $curl
        $proc.StartInfo.UseShellExecute = $false
        $proc.StartInfo.CreateNoWindow = $true
        $proc.StartInfo.RedirectStandardError = $true
        $proc.StartInfo.Arguments = Join-WindowsArguments @('-q','-fLsS','--proto','=https','--proto-redir','=https','--connect-timeout','30','--speed-time','90','--speed-limit','1024','-C','-','-o',$file,$pkg.url)
        [void]$proc.Start()
        try {
            $err = $proc.StandardError.ReadToEndAsync()
            while (!$proc.WaitForExit(250)) {
                if ($state.cancel) { $proc.Kill(); $proc.WaitForExit(); Assert-SetupActive }
                if (Test-Path -LiteralPath $file) {
                    $length = Get-DownloadLength $file
                    $state.rate = ($length-$start)/$watch.Elapsed.TotalSeconds
                    $state.done = $completed + $length - $original
                }
            }
            if (!$proc.ExitCode) { break }
            if ($proc.ExitCode -eq 33 -and $start) {
                [IO.File]::Move($file, "$file.no-range-$([guid]::NewGuid())")
                throw 'Server does not support resume. Restart setup to download from the beginning.'
            }
            if ($attempt -eq 3) { throw $err.Result }
        } finally { $proc.Dispose() }
        Start-Sleep -Seconds 2
    }
    $state.stage = 'verify'
    if ((Get-Item -LiteralPath $file).Length -ne $pkg.size -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $pkg.hash) {
        [IO.File]::Move($file, "$file.invalid-$([guid]::NewGuid())")
        throw "SHA-256 / size mismatch: $($pkg.url)"
    }
    Assert-SetupActive
    return $file
}


function Install-Zip($key, $archive) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $pkg = $catalog.$key
    $tempDir = Join-Path $work ([guid]::NewGuid().ToString())
    $dest = Join-Path $root "runtime\$($pkg.to)"
    Assert-SetupPath $tempDir
    Assert-SetupPath $dest
    Assert-SetupPath $archive
    # Deny writes and replacement between authentication and extraction.
    $guard = [IO.File]::OpenRead($archive)
    try {
        if ($guard.Length -ne $pkg.size -or (Get-FileHash -InputStream $guard -Algorithm SHA256).Hash -ne $pkg.hash) {
            throw "Unverified archive: $archive"
        }
        [IO.Compression.ZipFile]::ExtractToDirectory($archive,$tempDir)
        $leaf = [IO.Path]::GetFileName($pkg.entry)
        $matchesFound = @(Get-ChildItem -LiteralPath $tempDir -Recurse -File -Filter $leaf)
        if ($matchesFound.Count -ne 1) { throw "ZIP layout: $leaf" }
        $source = $matchesFound[0].Directory.FullName
        if ($pkg.entry -eq 'bin/tela.exe') { $source = Split-Path $source }
        if (!(Test-RuntimeFiles $key $source)) { throw "Missing runtime files: $key" }
        Assert-SetupActive
        Assert-SetupPath $dest
        [void][IO.Directory]::CreateDirectory((Split-Path $dest))
        if ($telaUpdates.ContainsKey($key)) {
            Install-TelaUpdate $key $source $dest
            $telaUpdates.Remove($key)
        } elseif ($key -ne 'ff' -and !(Test-Path -LiteralPath $dest)) {
            [IO.Directory]::Move($source,$dest)
        } else {
            # Preflight all shared files before adding anything. Never overwrite.
            $pending = foreach ($item in Get-ChildItem -LiteralPath $source -Recurse -File) {
                if ($key -eq 'ff' -and $item.Name -notin 'ffmpeg.exe','ffprobe.exe') { continue }
                $target = Join-Path $dest $item.FullName.Substring($source.Length+1)
                Assert-SetupPath $target
                if (Test-Path -LiteralPath $target) {
                    if ((Get-FileHash -LiteralPath $target).Hash -ne (Get-FileHash -LiteralPath $item.FullName).Hash) {
                        throw "Existing file differs: $target"
                    }
                } else {
                    [pscustomobject]@{source=$item.FullName;target=$target;last=($item.Name -eq $leaf)}
                }
            }
            foreach ($entry in ($pending | Sort-Object last)) {
                Assert-SetupPath $entry.target
                [void][IO.Directory]::CreateDirectory((Split-Path $entry.target))
                Assert-SetupPath $entry.target
                [IO.File]::Move($entry.source,$entry.target)
            }
        }
        if (!(Test-RuntimeFiles $key $dest)) { throw "Incomplete package: $key" }
    } finally {
        $guard.Dispose()
        Assert-SetupPath $tempDir
        if ([IO.Directory]::Exists($tempDir)) { [IO.Directory]::Delete($tempDir,$true) }
    }
    [IO.File]::Delete($archive)
}
function Invoke-Setup($keys, $cuda, $folder, $state, $guide=$false, $useFork=$false) {
    $displayCache = $false
    foreach ($item in @($work,"$work\install.lock","$work\ci.log","$work\build.log","$work\prompts.log","$root\user\npm-cache","$root\webui","$root\webui\node_modules","$root\dist")) { Assert-SetupPath $item }
    [void][IO.Directory]::CreateDirectory($work)
    $lock = [IO.File]::Open("$work\install.lock",'OpenOrCreate','ReadWrite','None')
    try {
        $buildFork = $false
        if ($useFork) {
            . "$PSScriptRoot\fork.ps1"
            $forkKey = if ($cuda -ge [version]'13.0') {'cu134'} else {'cu128'}
            $buildFork = !(Test-ForkInstall "$root\runtime\tela-fork" $forkKey)
            if ($buildFork) { $tools = Get-ForkTools $cuda }
        }
        $plan = Get-Plan $keys $cuda $buildFork
        foreach ($key in $plan.pending) {
            if ($telaUpdates.ContainsKey($key) -and $state.upgrade -ne $key) { throw 'Confirm tela update first' }
        }
        $state.total = $plan.bytes
        if (([IO.DriveInfo]::new([IO.Path]::GetPathRoot($root))).AvailableFreeSpace -lt $plan.space) { throw 'Insufficient space' }
        if ($folder -and !(Test-Path -LiteralPath $folder -PathType Container)) { throw "Missing folder: $folder" }
        [long]$completed = 0
        foreach ($key in $plan.keys) {
            Assert-SetupActive
            $pkg = $catalog.$key
            $target = Get-PackagePath $key
            $state.item = [IO.Path]::GetFileName($pkg.url)
            if ($key -notin $plan.pending) {
                if (!$pkg.entry) {
                    $state.stage = 'verify'
                    if ((Get-FileHash -LiteralPath $target).Hash -ne $pkg.hash) { throw "SHA-256 mismatch: $target" }
                }
                continue
            }
            if (!$pkg.entry -and (Test-Path -LiteralPath $target)) { throw "Existing file differs: $target" }
            $partial = "$work\$($pkg.hash).part"
            $original = if (Test-Path -LiteralPath $partial) { (Get-Item -LiteralPath $partial).Length } else { 0 }
            $file = Receive-Package $pkg
            $completed += $pkg.size - $original
            $state.done = $completed
            $state.stage = 'install'
            if ($pkg.entry) { Install-Zip $key $file }
            else {
                Assert-SetupPath $target
                [void][IO.Directory]::CreateDirectory((Split-Path $target))
                Assert-SetupPath $target
                [IO.File]::Move($file,$target)
            }
        }
        Assert-SetupActive
        if ($buildFork) {
            $partial = "$work\$($forkPackage.hash).part"
            $original = if ([IO.File]::Exists($partial)) { Get-DownloadLength $partial } else { 0 }
            Install-TelaFork $forkKey $tools
        }
        $state.stage = 'build'
        $oldPath = $env:Path
        $oldCA = $env:NODE_USE_SYSTEM_CA
        Push-Location -LiteralPath "$root\webui"
        try {
            $env:Path = "$root\runtime\node;$root\runtime\tools;$oldPath"
            $env:NODE_USE_SYSTEM_CA = '1'
            foreach ($task in @('ci','build')) {
                Assert-SetupActive
                $state.item = "npm $task"
                $npmArgs = if ($task -eq 'ci') { @('ci','--no-audit','--no-fund','--cache',"$root\user\npm-cache") } else { @('run','build') }
                $ErrorActionPreference = 'Continue'
                & "$root\runtime\node\node.exe" "$root\runtime\node\node_modules\npm\bin\npm-cli.js" @npmArgs *> "$work\$task.log"
                $ErrorActionPreference = 'Stop'
                if ($LASTEXITCODE) { throw "npm $task - $work\$task.log" }
            }
            if ($guide) {
                $state.item = 'MiniMax H3'
                & "$root\runtime\node\node.exe" ..\scripts\setup-h3-prompts.mjs --accept-h3-license *> "$work\prompts.log"
                if ($LASTEXITCODE) { throw "MiniMax H3 - $work\prompts.log" }
            }
        } finally { Pop-Location; $env:Path = $oldPath; $env:NODE_USE_SYSTEM_CA = $oldCA }
        Assert-SetupActive
        if ($folder) {
            $state.item = $folder
            Save-ModelRoot $folder
        }
        Add-ImagePreset $keys
        $state.stage = 'finished'
        $state.item = ''
    } finally { $lock.Dispose() }
}
