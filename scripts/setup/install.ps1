$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$catalog = Get-Content -Raw -Encoding UTF8 -LiteralPath "$PSScriptRoot\manifest.json" | ConvertFrom-Json
$work = Join-Path $root 'user\setup'
$video = @('ref','pika','text','video','audio','any','base','fl')
$assist = @('plamo','gemma','qwen')
$upscale = @('seed','relay2','relay4')
$defaultModels = 'user\tela-data\models'
$configPath = Join-Path $root 'user\launcher.config.json'

function Get-CudaVersion {
    try {
        $info = (& nvidia-smi.exe 2>$null) -join ' '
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

function Test-Package($key) {
    $file = Get-PackagePath $key
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { return $false }
    if ($key -eq 'ff' -and !(Test-Path -LiteralPath "$root\runtime\tools\ffprobe.exe")) { return $false }
    if ($key -eq 'node' -and !(Test-Path -LiteralPath "$root\runtime\node\npm.cmd")) { return $false }
    if ($key -in 'cu128','cu134' -and !(Test-Path -LiteralPath "$root\runtime\tela\bin\tela.dll")) { return $false }
    if ($catalog.$key.entry) { return (Get-Item -LiteralPath $file).Length -gt 0 }
    return (Get-Item -LiteralPath $file).Length -eq $catalog.$key.size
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

function Get-Plan($keys, $cuda) {
    [long]$bytes = 0
    [long]$space = 1GB
    $packages = @(Get-Selection $keys $cuda)
    $pending = @(foreach ($key in $packages) {
        if (Test-Package $key) { continue }
        $pkg = $catalog.$key
        $partial = "$work\$($pkg.hash).part"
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
    $file = "$work\$($pkg.hash).part"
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
        $proc = New-Object Diagnostics.Process
        $proc.StartInfo.FileName = $curl
        $proc.StartInfo.UseShellExecute = $false
        $proc.StartInfo.CreateNoWindow = $true
        $proc.StartInfo.RedirectStandardError = $true
        $proc.StartInfo.Arguments = '-q -fLsS --proto "=https" --proto-redir "=https" --connect-timeout 30 --speed-time 90 --speed-limit 1024 -C - -o "' + $file + '" "' + $pkg.url + '"'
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
    try {
        [IO.Compression.ZipFile]::ExtractToDirectory($archive,$tempDir)
        $leaf = [IO.Path]::GetFileName($pkg.entry)
        $matchesFound = @(Get-ChildItem -LiteralPath $tempDir -Recurse -File -Filter $leaf)
        if ($matchesFound.Count -ne 1) { throw "ZIP layout: $leaf" }
        $source = $matchesFound[0].Directory.FullName
        if ($pkg.entry -eq 'bin/tela.exe') { $source = Split-Path $source }
        if (!(Test-Path -LiteralPath "$source\$($pkg.entry)")) { throw "ZIP layout: $($pkg.entry)" }
        Assert-SetupActive
        [void][IO.Directory]::CreateDirectory((Split-Path $dest))
        if ($key -ne 'ff' -and !(Test-Path -LiteralPath $dest)) {
            [IO.Directory]::Move($source,$dest)
        } else {
            # Never replace an existing executable or DLL, including shared CUDA files.
            $files = Get-ChildItem -LiteralPath $source -Recurse -File | Where-Object {
                $key -ne 'ff' -or $_.Name -in @('ffmpeg.exe','ffprobe.exe')
            } | Sort-Object { $_.Name -eq $leaf }
            foreach ($item in $files) {
                $target = Join-Path $dest $item.FullName.Substring($source.Length+1)
                if (Test-Path -LiteralPath $target) { continue }
                [void][IO.Directory]::CreateDirectory((Split-Path $target))
                [IO.File]::Move($item.FullName,$target)
            }
        }
        if (!(Test-Package $key)) { throw "Incomplete package: $key" }
        [IO.File]::Delete($archive)
    } finally {
        if ([IO.Directory]::Exists($tempDir)) { [IO.Directory]::Delete($tempDir,$true) }
    }
}

function Invoke-Setup($keys, $cuda, $folder, $state, $guide=$false) {
    [void][IO.Directory]::CreateDirectory($work)
    $lock = [IO.File]::Open("$work\install.lock",'OpenOrCreate','ReadWrite','None')
    try {
        $plan = Get-Plan $keys $cuda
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
                [void][IO.Directory]::CreateDirectory((Split-Path $target))
                [IO.File]::Move($file,$target)
            }
        }
        Assert-SetupActive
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
                & "$root\runtime\node\npm.cmd" @npmArgs *> "$work\$task.log"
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
        $state.stage = 'finished'
        $state.item = ''
    } finally { $lock.Dispose() }
}
