param([switch]$SelfTest, [switch]$Fork)
. "$PSScriptRoot\install.ps1"
Add-Type -AssemblyName PresentationFramework, System.Windows.Forms
[xml]$markup = Get-Content -Raw -Encoding UTF8 -LiteralPath "$PSScriptRoot\window.xaml"
$win = [Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($markup))
$webVersion = (Get-Content -Raw -Encoding UTF8 -LiteralPath "$root\webui\package.json" | ConvertFrom-Json).version
$win.Title = "telaWebUI v$webVersion Setup"
if ($Fork) {
    . "$PSScriptRoot\fork.ps1"
    $win.Title += " - palealloy2999-prog/tela " + $forkPackage.url.Split('/')[-1].Substring(0,7)
}
$win.MaxHeight = [Windows.SystemParameters]::WorkArea.Height
$ui = @{}
foreach ($element in $markup.SelectNodes('//*[@Name]')) { $ui[$element.Name] = $win.FindName($element.Name) }
$displayCache = $true
$conflicts = @{}
$lang = switch -Regex ([Globalization.CultureInfo]::CurrentUICulture.Name) {
    '^ja' { 'ja'; break }
    '^zh-(TW|HK|MO|Hant|CHT)' { 'zh-TW'; break }
    '^zh' { 'zh-CN'; break }
    default { 'en' }
}
$cuda = Get-CudaVersion
$mode = 'download'
$busy = $false
$complete = $false
$locked = (Test-Path -LiteralPath $configPath) -or (Test-Path -LiteralPath "$root\launcher.config.json")
$checks = @{}
$labels = @{}
$amounts = @{}
$green = '#92d7ac'
$soft = '#a1b3a7'
$drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($root))
$guideUrl = 'https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE'

function Format-GB($bytes) { return ('{0:N2} GB' -f ($bytes/1e9)) }
function Get-Keys {
    foreach ($key in $checks.Keys) {
        if ($checks[$key].IsChecked -and ($mode -eq 'download' -or $key -notin $modelKeys)) { $key }
    }
}
function Get-RowPackages($key) {
    if ($key -eq 'llama') { return Get-Selection @('llama') $cuda | Select-Object -Skip 3 }
    $key
    if ($key -in $upscale) { $key+'Vae' }
}
function Update-Plan {
    $plan = Get-Plan @(Get-Keys) $cuda ($Fork -and !$forkInstalled)
    $ui.SizeValue.Text = Format-GB $plan.bytes
    $ui.FreeValue.Text = Format-GB $drive.AvailableFreeSpace
    $invalid = @($plan.keys | Where-Object { $conflicts.ContainsKey($_) })
    $ui.Start.IsEnabled = !$invalid.Count -and $drive.AvailableFreeSpace -ge $plan.space -and
        ($mode -ne 'existing' -or ($ui.Folder.Text -match '^[A-Za-z]:[\\/]' -and (Test-Path -LiteralPath $ui.Folder.Text -PathType Container)))
    $ui.Status.Text = if ($invalid.Count) { $tr.mismatch + " " + $conflicts[$invalid[0]] }
        elseif ($drive.AvailableFreeSpace -lt $plan.space) { $tr.space }
        elseif ($cuda -lt [version]'12.8') { $tr.warning }
        elseif ($locked) { $tr.locked }
        elseif ($mode -eq 'skip') { $tr.modelNote }
        else { $tr.dest }
    if ($complete) {
        $script:complete = $false
        $ui.Start.Content = $tr.start
        $ui.Progress.Value = 0
    }
}
function Set-Mode($value) {
    $script:mode = $value
    foreach ($name in 'download','existing','skip') {
        $ui[$name].Background = if ($name -eq $mode) {'#304b3a'} else {'#111b15'}
    }
    $ui.Existing.IsEnabled = !$locked
    $ui.ModelChoices.Visibility = if ($mode -eq 'download') {'Visible'} else {'Collapsed'}
    $ui.FolderRow.Visibility = if ($mode -eq 'existing') {'Visible'} else {'Collapsed'}
    $ui.VideoHint.Visibility = if ($mode -eq 'download') { 'Collapsed' } else { 'Visible' }
    $ui.VideoHint.Text = switch ($mode) {
        'existing' { $tr.folderHelp }
        'download' { '' }
        'skip' { if ($locked) {$tr.locked} else {$tr.modelNote} }
    }
    Update-Plan
}
function Set-Language($code) {
    $wasComplete = $complete
    $script:lang = $code
    $script:tr = Get-Content -Raw -Encoding UTF8 -LiteralPath "$PSScriptRoot\locales\$code.json" | ConvertFrom-Json
    $ui.Language.SelectedValue = $code
    foreach ($name in 'runtime','video','assist','upscale') { $ui[$name].Text = $tr.$name }
    foreach ($name in 'recommended','download','existing','skip','browse','start','reset','guide') { $ui[$name].Content = $tr.$name }
    $ui.EncoderTitle.Text = if ($tr.encoder) { $tr.encoder } else { 'Text Encoder' }
    $ui.LightImage.Content = if ($tr.lightImage) { $tr.lightImage } else { 'Image INT8 + INT4' }
    $imageLabel = if ($tr.imageOnly) { $tr.imageOnly } else { 'Image' }
    $videoLabel = if ($tr.videoOnly) { $tr.videoOnly } else { 'Video' }
    $bothLabel = if ($tr.both) { $tr.both } else { 'Image/Video' }
    $ui.SizeLabel.Text = $tr.size
    $ui.FreeLabel.Text = $tr.free
    $ui.Sources.Content = $tr.selection
    $ui.Optional1.Text = $ui.Optional2.Text = $tr.optional
    if ($Fork) {
        $ui.runtime.Text += ' + palealloy2999-prog/tela'
        $forkKey = if ($cuda -ge [version]'13.0') {'cu134'} else {'cu128'}
        $script:forkInstalled = Test-ForkInstall "$root\runtime\tela-fork" $forkKey
    }
    $ui.Packages.Children.Clear()
    foreach ($key in Get-Selection @() $cuda) {
        $entry = New-Object Windows.Controls.TextBlock
        $title = switch ($key) { 'node' {'Node.js v24.16.0'} 'ff' {'FFmpeg / ffprobe'} default {"tela v$(Get-TelaVersion $key) ($key)"} }
        $entry.Text = $title + [Environment]::NewLine
        if (Test-Package $key) {
            $entry.Text += $tr.installed
            $entry.Foreground = $green
        } elseif ($telaUpdates.ContainsKey($key)) {
            $entry.Text += $tr.update + '  ' + (Format-GB $catalog.$key.size)
        } else { $entry.Text += $tr.add + '  ' + (Format-GB $catalog.$key.size) }
        [void]$ui.Packages.Children.Add($entry)
    }
    foreach ($key in $checks.Keys) {
        $label = if ($key -eq 'llama') {
            if ($cuda -ge [version]'13.0') {'llama.cpp (CPU + CUDA)'} else {'llama.cpp (CPU)'}
        } else { $catalog.$key.label }
        if ($key -in $modelKeys) {
            $usage = if ($key -in 'image','imageVae') { $imageLabel }
                elseif ($key -in $adapters -or $key -in 'audio','taeh3') { $videoLabel }
                else { $bothLabel }
            $label += " ($usage)"
        }
        if ($key -in $assist) { $label += [Environment]::NewLine + $tr.$key }
        $labels[$key].Text = $label
        [long]$size = 0
        foreach ($part in Get-RowPackages $key) {
            if (!(Test-Package $part)) { $size += $catalog.$part.size }
        }
        $amounts[$key].Text = if ($size) { Format-GB $size } else { $tr.installed }
        $amounts[$key].Foreground = if ($size) { $soft } else { $green }
    }
    Set-Mode $mode
    if ($wasComplete) { Show-Complete }
}
function Show-Complete {
    $script:complete = $true
    $ui.Start.Content = $tr.launch
    $ui.Start.IsEnabled = $true
    $ui.Progress.Value = 100
    $ui.Status.Text = "$($tr.finished)   $($tr.finishHint)"
}
function Get-ModelPage($key) {
    $url = $catalog.$key.url
    if ($url -notmatch '^https://huggingface\.co/[\w.-]+/[\w.-]+/resolve/[a-f0-9]{40}/[\w./-]+$') {
        throw "Invalid model URL: $key"
    }
    return $url.Substring(0, $url.IndexOf('/resolve/'))
}
function Open-ModelPage($key) {
    Start-Process -FilePath (Get-ModelPage $key)
}
function Add-Option($panel,$key) {
    $row = New-Object Windows.Controls.DockPanel
    if ($key -ne 'llama') {
        $link = New-Object Windows.Controls.Button
        $link.Tag = $key
        $link.Content = [string][char]0x2197
        $link.ToolTip = Get-ModelPage $key
        $link.Foreground = $green
        $link.Cursor = 'Hand'
        $link.Padding = '4,0'
        $link.Margin = '7,1,0,1'
        $link.Width = 24
        $link.Height = 22
        [Windows.Automation.AutomationProperties]::SetName($link, "Hugging Face: $($catalog.$key.label)")
        $link.Add_Click({ Open-ModelPage $this.Tag })
        [Windows.Controls.DockPanel]::SetDock($link,'Right')
        [void]$row.Children.Add($link)
    }
    $amount = New-Object Windows.Controls.TextBlock
    $amount.FontSize = 12
    [Windows.Controls.DockPanel]::SetDock($amount,'Right')
    [void]$row.Children.Add($amount)
    $check = New-Object Windows.Controls.CheckBox
    $check.Tag = $key
    $check.FontSize = 13
    $label = New-Object Windows.Controls.TextBlock
    $label.MaxWidth = 310
    $check.Content = $label
    $check.ToolTip = ((Get-RowPackages $key | ForEach-Object { $catalog.$_.url }) -join [Environment]::NewLine)
    $check.Add_Click({
        if ($this.Tag -in $assist -and $this.IsChecked) { $checks.llama.IsChecked = $true }
        if ($this.Tag -eq 'llama' -and !$this.IsChecked) {
            foreach ($id in $assist) { $checks[$id].IsChecked = $false }
        }
        Update-Plan
    })
    [void]$row.Children.Add($check)
    [void]$panel.Children.Add($row)
    $checks[$key] = $check
    $labels[$key] = $label
    $amounts[$key] = $amount
}
foreach ($key in $generators) { Add-Option $ui.VideoList $key }
foreach ($key in $adapters) { Add-Option $ui.AdapterList $key }
foreach ($key in $vaes) { Add-Option $ui.VaeList $key }
foreach ($key in $encoders) { Add-Option $ui.EncoderList $key }
foreach ($key in (@('llama') + $assist)) { Add-Option $ui.AssistList $key }
foreach ($key in $upscale) { Add-Option $ui.UpscaleList $key }
function Reset-Options {
    foreach ($key in $checks.Keys) { $checks[$key].IsChecked = !$locked -and $key -in $videoSet }
    $ui.Guide.IsChecked = $false
    $ui.Folder.Text = ''
    if ($locked) { Set-Mode 'skip' } else { Set-Mode 'download' }
}
$ui.Language.Add_SelectionChanged({
    $selection = $this.SelectedItem.Tag
    if ($selection -and $selection -ne $script:lang) {
        Set-Language $selection
    }
})
$ui.Sources.Add_Click({
    $files = @('manifest.json')
    if ($Fork) { $files += 'fork.json' }
    foreach ($file in $files) {
        Start-Process -FilePath "$env:SystemRoot\System32\notepad.exe" -ArgumentList (Join-WindowsArguments @("$PSScriptRoot\$file"))
    }
})
$ui.Browse.Add_Click({
    $picker = New-Object Windows.Forms.FolderBrowserDialog
    try {
        if ($picker.ShowDialog() -eq 'OK') { $ui.Folder.Text = $picker.SelectedPath }
    } finally { $picker.Dispose() }
})
$ui.Folder.Add_TextChanged({ Update-Plan })
foreach ($key in 'download','existing','skip') {
    $ui[$key].Add_Click({ Set-Mode ($this.Name.ToLowerInvariant()) })
}
function Set-ModelSelection($selection) {
    foreach ($id in $modelKeys) { $checks[$id].IsChecked = $id -in $selection }
    Update-Plan
}
$ui.Recommended.Add_Click({ Set-ModelSelection $videoSet })
$ui.LightImage.Add_Click({ Set-ModelSelection $imageSet })
$ui.Guide.Add_Click({
    if ($this.IsChecked) {
        Start-Process $guideUrl
        $this.IsChecked = [Windows.MessageBox]::Show($win,$tr.terms,'MiniMax H3','YesNo','Question','No') -eq 'Yes'
    }
    Update-Plan
})
$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(250)
function Stop-Setup {
    $state.cancel = $true
    $ui.Reset.IsEnabled = $false
    $ui.Status.Text = $tr.canceling
}
$ui.Reset.Add_Click({ if ($busy) { Stop-Setup } else { Reset-Options } })
$win.Add_Closing({ if ($busy) { $_.Cancel = $true; Stop-Setup } })
function Start-Worker($upgrade) {
    $script:busy = $true
    $ui.Start.IsEnabled = $ui.Options.IsEnabled = $ui.Language.IsEnabled = $false
    $ui.Reset.Content = $tr.cancel
    $script:state = [hashtable]::Synchronized(@{cancel=$false;stage='verify';item='';rate=0;total=0;done=0;upgrade=$upgrade})
    $script:worker = [PowerShell]::Create()
    $folder = if ($mode -eq 'existing') { $ui.Folder.Text } else { '' }
    [void]$worker.AddScript({
        param($file,$selection,$version,$directory,$shared,$guide,$useFork)
        . $file
        Invoke-Setup $selection $version $directory $shared $guide $useFork
    }).AddArgument("$PSScriptRoot\install.ps1").AddArgument(@(Get-Keys)).AddArgument($cuda).AddArgument($folder).AddArgument($state).AddArgument($ui.Guide.IsChecked).AddArgument([bool]$Fork)
    $script:job = $worker.BeginInvoke()
    $timer.Start()
}
$ui.Start.Add_Click({
    if ($complete) {
        if (!(Test-RuntimeFiles 'node' "$root\runtime\node")) { throw 'Node.js missing' }
        $env:NODE_USE_SYSTEM_CA = '1'
        $env:Path = "$root\runtime\node;$root\runtime\tools;$env:Path"
        $launch = @('launcher/server.mjs','--open-browser')
        if ($Fork) { $launch += '--tela-fork' }
        Start-Process -FilePath "$root\runtime\node\node.exe" -WorkingDirectory $root -ArgumentList (Join-WindowsArguments $launch)
        $win.Close()
        return
    }
    $message = $tr.confirm + [Environment]::NewLine + $ui.SizeValue.Text
    if ($Fork -and !$forkInstalled) { $message += [Environment]::NewLine + $tr.forkTools }
    $upgrade = $telaUpdates.Keys | Select-Object -First 1
    if ($upgrade) {
        $message += [Environment]::NewLine + ($tr.updateConfirm -f $telaUpdates[$upgrade],(Get-TelaVersion $upgrade))
    }
    if ([Windows.MessageBox]::Show($win,$message,$win.Title,'YesNo','Question','No') -eq 'Yes') { Start-Worker $upgrade }
})
$timer.Add_Tick({
    if (!$job.IsCompleted) {
        if ($state.cancel) { return }
        $stage = $state.stage
        $ui.Progress.IsIndeterminate = $stage -ne 'download'
        if ($state.total) { $ui.Progress.Value = [Math]::Min(100.0,100.0*$state.done/$state.total) }
        $msg = "$($tr.$stage)  $($state.item)"
        if ($stage -eq 'download' -and $state.rate -gt 0) {
            $eta = [TimeSpan]::FromSeconds([Math]::Max(0,($state.total-$state.done)/$state.rate))
            $msg += ('  {0:N1}%   {1:N1} MB/s   {2} {3:hh\:mm\:ss}' -f $ui.Progress.Value,($state.rate/1e6),$tr.remaining,$eta)
        }
        $ui.Status.Text = $msg
        return
    }
    $timer.Stop()
    $catalogCache.Clear()
    $telaUpdates.Clear()
    $conflicts.Clear()
    $failure = $null
    try {
        [void]$worker.EndInvoke($job)
        if ($state.stage -ne 'finished') { $failure = $worker.Streams.Error -join [Environment]::NewLine }
    } catch { $failure = $_.Exception.Message }
    finally { $worker.Dispose() }
    $script:busy = $false
    $ui.Options.IsEnabled = $ui.Language.IsEnabled = $ui.Reset.IsEnabled = $true
    $ui.Progress.IsIndeterminate = $false
    $script:locked = (Test-Path -LiteralPath $configPath) -or (Test-Path -LiteralPath "$root\launcher.config.json")
    if ($locked -and $mode -eq 'existing') { $script:mode = 'skip' }
    Set-Language $lang
    if ($state.stage -eq 'finished') {
        Show-Complete
    } elseif ($state.cancel) { $ui.Status.Text = $tr.canceled }
    else {
        $ui.Status.Text = $tr.error
        [void][Windows.MessageBox]::Show($win,"$($state.item)  $failure",$tr.error,'OK','Error')
    }
})
try {
    Set-Language $lang
    Reset-Options
} catch {
    if ($SelfTest) { throw }
    [void][Windows.MessageBox]::Show($win,$_.Exception.Message,$win.Title,'OK','Error')
    exit 1
}
if ($SelfTest) {
    foreach ($code in 'en','ja','zh-CN','zh-TW') {
        $ui.Language.SelectedValue = $code
        if ($lang -ne $code -or !$ui.Start.Content -or !$tr.video -or $ui.Video.Text -ne $tr.video) {
            throw "Language binding: expected $code, got $lang"
        }
        Set-Mode 'skip'
        $checks.gemma.IsChecked = $true
        $checks.gemma.RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent))
        if (!$checks.llama.IsChecked) { throw 'LLM dependency' }
        Reset-Options
        $win.Measure([Windows.Size]::new(990,810))
        $win.Arrange([Windows.Rect]::new(0,0,990,810))
        $win.UpdateLayout()
        Write-Output "$code $($ui.Start.Content) $($ui.SizeValue.Text)"
    }
} else { [void]$win.ShowDialog() }
