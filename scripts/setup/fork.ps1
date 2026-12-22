$forkPackage = Get-Content -Raw -Encoding UTF8 -LiteralPath "$PSScriptRoot\fork.json" | ConvertFrom-Json

function Get-ForkTools($cuda) {
    $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
    if (Test-Path -LiteralPath $vswhere) {
        $vs = & $vswhere -latest -products * -version '[17.0,18.0)' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    }
    if (!$vs) { throw 'Install Visual Studio 2022 C++ Build Tools' }
    $cmake = (Get-Command cmake.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (!$cmake) { $cmake = "$vs\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe" }
    if (![IO.File]::Exists($cmake)) { throw 'Install CMake' }
    if (![IO.File]::Exists("$vs\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja\ninja.exe") -and !(Get-Command ninja.exe -ErrorAction SilentlyContinue)) { throw 'Install Ninja' }
    $major = if ($cuda -ge [version]'13.0') {13} else {12}
    $nvcc = "$env:CUDA_PATH\bin\nvcc.exe"
    if (![IO.File]::Exists($nvcc) -or ((& $nvcc --version) -join ' ') -notmatch "release $major\.(\d+)") { throw "CUDA_PATH must point to CUDA Toolkit $major.x" }
    if ($major -eq 12 -and [int]$Matches[1] -lt 8) { throw 'CUDA Toolkit 12.8+ required' }
    $caps = @(& "$env:SystemRoot\System32\nvidia-smi.exe" --query-gpu=compute_cap --format=csv,noheader)
    if (!$caps.Count -or @($caps | Where-Object { $_ -notmatch '^\d+\.\d$' }).Count) { throw 'Cannot detect GPU compute capability' }
    return @{vs=$vs;cmake=$cmake;arch=(($caps.ForEach({ $_.Replace('.','') }) | Sort-Object -Unique) -join ';')}
}

function Build-TelaFork($archive,$stage,$tools) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    Assert-SetupPath $archive
    Assert-SetupPath $stage
    $guard = [IO.File]::OpenRead($archive)
    try {
        if ($guard.Length -ne $forkPackage.size -or (Get-FileHash -InputStream $guard -Algorithm SHA256).Hash -ne $forkPackage.hash) { throw 'Unverified fork source' }
        [IO.Compression.ZipFile]::ExtractToDirectory($archive,$stage)
    } finally { $guard.Dispose() }
    $revision = $forkPackage.url.Split('/')[-1]
    [IO.Directory]::Move("$stage\tela-$revision","$stage\src")
    Assert-SetupActive
    $state.stage = 'forkBuild'
    $log = "$work\fork-build.log"
    Assert-SetupPath $log
    $proc = New-Object Diagnostics.Process
    try {
        $proc.StartInfo.FileName = "$env:SystemRoot\System32\cmd.exe"
        $proc.StartInfo.WorkingDirectory = $stage
        $proc.StartInfo.UseShellExecute = $false
        $proc.StartInfo.CreateNoWindow = $true
        $proc.StartInfo.EnvironmentVariables['FORK_BUILD'] = "$PSScriptRoot\build-fork.cmd"
        $params = Join-WindowsArguments @($tools.vs,$tools.cmake,$tools.arch)
        $proc.StartInfo.Arguments = '/d /v:off /s /c ""%FORK_BUILD%" ' + $params + ' > "..\fork-build.log" 2>&1"'
        [void]$proc.Start()
        while (!$proc.WaitForExit(500)) {
            if ($state.cancel) {
                & "$env:SystemRoot\System32\taskkill.exe" /PID $proc.Id /T /F | Out-Null
                $proc.WaitForExit()
                Assert-SetupActive
            }
        }
        if ($proc.ExitCode -or ![IO.File]::Exists("$stage\build\tela.exe")) { throw "tela build failed. See $log" }
    } finally { $proc.Dispose() }
}

function Test-ForkInstall($dir,$key) {
    Assert-SetupPath $dir
    if (![IO.Directory]::Exists($dir)) { return $false }
    $stamp = "$dir\build.json"
    $exe = "$dir\bin\tela.exe"
    Assert-SetupPath $stamp
    Assert-SetupPath $exe
    $record = Get-Content -Raw -LiteralPath $stamp | ConvertFrom-Json
    if ($record.source -ne $forkPackage.hash -or $record.runtime -ne $catalog.$key.hash -or
        $record.exe -ne (Get-FileHash -LiteralPath $exe).Hash) { throw "Unexpected fork build. Move aside: $dir" }
    foreach ($entry in Get-ForkFiles $key) {
        $target = "$dir\$($entry.Name)"
        Assert-SetupPath $target
        if ((Get-FileHash -LiteralPath $target).Hash -ne $entry.Value) { throw "Runtime SHA-256 mismatch: $target" }
    }
    return $true
}

function Get-ForkFiles($key) {
    $runtimeHashes.$key.files.PSObject.Properties | Where-Object { $_.Name -match '^(assets/|presets/|bin/(av|cu).+\.dll$)' }
}

function Publish-TelaFork($stage,$key,$dest) {
    $out = "$stage\out"
    Assert-SetupPath $out
    [void][IO.Directory]::CreateDirectory("$out\bin")
    [IO.File]::Move("$stage\build\tela.exe","$out\bin\tela.exe")
    foreach ($entry in Get-ForkFiles $key) {
        $file = $entry.Name
        Assert-SetupPath "$root\runtime\tela\$file"
        Assert-SetupPath "$out\$file"
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName("$out\$file"))
        [IO.File]::Copy("$root\runtime\tela\$file","$out\$file")
    }
    @{source=$forkPackage.hash;runtime=$catalog.$key.hash;exe=(Get-FileHash -LiteralPath "$out\bin\tela.exe").Hash} |
        ConvertTo-Json | Set-Content -LiteralPath "$out\build.json" -Encoding ASCII
    if (!(Test-ForkInstall $out $key)) { throw 'Incomplete fork build' }
    Assert-SetupActive
    Assert-SetupPath $dest
    [IO.Directory]::Move($out,$dest)
}

function Install-TelaFork($key,$tools) {
    $state.item = 'palealloy2999-prog/tela'
    $archive = Receive-Package $forkPackage
    $state.done = $state.total
    # Keep the initial ZIP path short for Windows PowerShell's MAX_PATH limit.
    $stage = Join-Path $work ([guid]::NewGuid().ToString('N').Substring(0,12))
    Assert-SetupPath $stage
    if (Test-Path -LiteralPath $stage) { throw "Existing build directory: $stage" }
    try {
        Build-TelaFork $archive $stage $tools
        Publish-TelaFork $stage $key "$root\runtime\tela-fork"
    } finally {
        Assert-SetupPath $stage
        if ([IO.Directory]::Exists($stage)) { [IO.Directory]::Delete($stage,$true) }
    }
    [IO.File]::Delete($archive)
}
