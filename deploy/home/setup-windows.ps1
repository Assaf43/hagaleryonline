#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Windows side of NESTO home staging (decision 113): WSL2 distro `nesto`, the keepalive task, key-only SSH from the
    DELL (the dev laptop). Runs on the ASUS (the staging computer). Run once by the owner in an administrator PowerShell; safe to run again (idempotent). Each check
    prints OK (already right), SET (changed now), FIX (needs the owner, with what to do) or INFO (nothing to do).

.DESCRIPTION
    - Checks the Windows build, WSL 2.x and a power plan that never sleeps on AC power.
    - Writes %USERPROFILE%\.wslconfig: 6 GB memory, 4 processors, 2 GB swap, sparse virtual disks, no idle shutdown,
      NAT networking (never mirrored: mirrored would put the staging ports on the home network), no localhost
      forwarding from Windows into WSL.
    - Installs Ubuntu 24.04 as the distro `nesto` (its virtual disk stays under %LOCALAPPDATA% on C:) and caps the disk
      at 40 GB (the distro is stopped for that only when the disk is not capped yet; the keepalive task is started
      again at the end).
    - Registers the scheduled task "NESTO staging keepalive": at startup and every 5 minutes after (a WSL update or
      `wsl --shutdown` stops the distro and wsl.exe exits non-zero, which Task Scheduler does not restart on; a
      running instance makes the repeat a no-op), whether anyone is signed in or not, as the
      current user, it runs `wsl.exe -d nesto -u root --exec /bin/sh -c "..."`: /opt/nesto/bin/nesto-keepalive, or
      `sleep infinity` while setup-wsl.sh has not installed it yet. Windows itself asks for this
      user's password (schtasks prompt); the script never sees it.
    - Enables the OpenSSH Server, key-only (PasswordAuthentication no), with -AuthorizedKey in
      administrators_authorized_keys (ACL: Administrators and SYSTEM only). The built-in "any address" SSH rule is
      disabled; the rule "NESTO dev SSH" allows TCP 22 only from the dev computer's address, typed at a prompt, on the
      Private profile.
    - Sets Windows Update active hours to 08:00-23:00.
    It never touches Plex, the router or any other drive.

.PARAMETER AuthorizedKey
    The dev computer's SSH PUBLIC key line (the nesto_staging_admin key: "ssh-ed25519 AAAA... comment").

.PARAMETER ResetTaskPassword
    Register the keepalive task again so Windows asks for the password (after a Windows password change).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1 -AuthorizedKey 'ssh-ed25519 AAAA... nesto_staging_admin'
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^ssh-ed25519 [A-Za-z0-9+/]{68}(==)?( [A-Za-z0-9._@-]{1,64})?$')]
    [string] $AuthorizedKey,

    # Register the keepalive task again so Windows asks for the password (after a Windows password change).
    [switch] $ResetTaskPassword
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$DistroName = 'nesto'
$TaskName = 'NESTO staging keepalive'
$FirewallRuleName = 'NESTO dev SSH'
$Script:Fixes = 0
Write-Output "NESTO staging setup: run this on the ASUS (the staging computer), in an administrator PowerShell."

function Write-Check {
    param([ValidateSet('OK', 'SET', 'FIX', 'INFO')] [string] $State, [string] $Text)
    if ($State -eq 'FIX') { $Script:Fixes++ }
    Write-Output ('{0,-4} {1}' -f $State, $Text)
}

# wsl.exe prints UTF-16 unless WSL_UTF8 is set.
$env:WSL_UTF8 = '1'
function Invoke-Wsl {
    param([string[]] $Arguments)
    $output = & "$env:SystemRoot\System32\wsl.exe" @Arguments 2>&1
    [pscustomobject]@{ Code = $LASTEXITCODE; Text = (($output | ForEach-Object { "$_" }) -join "`n") }
}

# ---- 1. Windows build, WSL version, power plan ----
$build = [int](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').CurrentBuildNumber
if ($build -ge 19045) { Write-Check OK "Windows build $build" }
else { Write-Check FIX "Windows build $build is too old for WSL 2.x: install the Windows updates first" }

$wslVersion = Invoke-Wsl @('--version')
$wslMatch = [regex]::Match($wslVersion.Text, '(?m)^WSL[^:]*:\s*(\d+)\.(\d+)\.(\d+)')
if ($wslVersion.Code -ne 0 -or -not $wslMatch.Success) {
    Write-Check FIX 'WSL from the Microsoft Store is missing: run "wsl --install --no-distribution", reboot, run this again'
    exit 1
}
$wslMajor = [int]$wslMatch.Groups[1].Value
$wslMinor = [int]$wslMatch.Groups[2].Value
if ($wslMajor -ge 2 -and ($wslMajor -gt 2 -or $wslMinor -ge 4)) { Write-Check OK "WSL $wslMajor.$wslMinor" }
else {
    Write-Check FIX "WSL $wslMajor.$wslMinor is older than 2.4 (needed for --name and --manage): run 'wsl --update'"
    exit 1
}

# Standby and hibernate after "never" on AC power (the staging site must stay up).
foreach ($setting in @(@('STANDBYIDLE', 'standby-timeout-ac'), @('HIBERNATEIDLE', 'hibernate-timeout-ac'))) {
    $query = (& powercfg.exe /query SCHEME_CURRENT SUB_SLEEP $setting[0]) -join "`n"
    $ac = [regex]::Match($query, 'Current AC Power Setting Index:\s*0x([0-9a-fA-F]+)')
    if ($ac.Success -and [Convert]::ToInt32($ac.Groups[1].Value, 16) -eq 0) {
        Write-Check OK "power plan: $($setting[1]) is never"
    }
    else {
        & powercfg.exe /change $setting[1] 0 | Out-Null
        Write-Check SET "power plan: $($setting[1]) set to never"
    }
}

# ---- 2. .wslconfig ----
$wslConfigPath = Join-Path $env:USERPROFILE '.wslconfig'
$idleLines = @('vmIdleTimeout=-1')
$generalLines = @()
if ($wslMajor -gt 2 -or $wslMinor -ge 5) { $generalLines = @('[general]', 'instanceIdleTimeout=-1', '') }
$wslConfig = (@(
        '# NESTO home staging (deploy/home/setup-windows.ps1). Caps WSL so Plex and Windows keep the rest.'
    ) + $generalLines + @(
        '[wsl2]',
        'memory=6GB',
        'processors=4',
        'swap=2GB',
        '# NAT, never mirrored: nothing in WSL may listen on the home network, nor on Windows localhost.',
        'networkingMode=NAT',
        'localhostForwarding=false'
    ) + $idleLines + @(
        '',
        '[experimental]',
        'sparseVhd=true',
        'autoMemoryReclaim=gradual'
    )) -join "`r`n"
$current = if (Test-Path $wslConfigPath) { (Get-Content -Raw $wslConfigPath).TrimEnd() } else { $null }
if ($current -eq $wslConfig) { Write-Check OK "$wslConfigPath" }
else {
    if ($null -ne $current -and -not (Test-Path "$wslConfigPath.before-nesto")) {
        Copy-Item $wslConfigPath "$wslConfigPath.before-nesto"
    }
    Set-Content -Path $wslConfigPath -Value $wslConfig -Encoding ascii
    Write-Check SET "$wslConfigPath (memory 6GB, 4 processors, swap 2GB, sparse, NAT, no localhost forwarding); applies after 'wsl --shutdown'"
}

# ---- 3. The distro ----
$distros = (Invoke-Wsl @('--list', '--quiet')).Text -split "`n" | ForEach-Object { $_.Trim([char]0, ' ', "`r") }
if ($distros -contains $DistroName) { Write-Check OK "WSL distro $DistroName" }
else {
    Write-Output "Installing Ubuntu 24.04 as '$DistroName'. When it asks, create a Linux user name and password (any), then type exit."
    # Not captured: the first start asks for the Linux user in this window. Type `exit` at the Linux prompt after it.
    & "$env:SystemRoot\System32\wsl.exe" --install Ubuntu-24.04 --name $DistroName
    if ($LASTEXITCODE -ne 0) { Write-Check FIX "wsl --install failed (exit $LASTEXITCODE): see above"; exit 1 }
    Write-Check SET "WSL distro $DistroName installed"
}

$lxss = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss' |
    ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DistributionName -eq $DistroName }
if ($null -eq $lxss) { Write-Check FIX "cannot find $DistroName in the WSL registry"; exit 1 }
$vhd = Join-Path $lxss.BasePath 'ext4.vhdx'
if ($lxss.BasePath -like 'C:\*' -or $lxss.BasePath -like '\\?\C:\*') { Write-Check OK "virtual disk on C: ($vhd)" }
else { Write-Check FIX "the virtual disk of $DistroName is not on C: ($vhd): move it with 'wsl --manage $DistroName --move'" }

# 40 GB cap and sparse. Both need the distro stopped, which also stops the keepalive (and staging), so they run only
# when needed: the disk size is read inside the distro (lsblk of the root device; --exec, no shell quoting), the sparse
# flag from the file attributes (locale independent).
$sizeCheck = Invoke-Wsl @('-d', $DistroName, '-u', 'root', '--exec', 'sh', '-c', 'lsblk -bdno SIZE $(findmnt -no SOURCE /)')
$diskBytes = [long]0
$capped = ($sizeCheck.Code -eq 0 -and [long]::TryParse($sizeCheck.Text.Trim(), [ref]$diskBytes) -and
    $diskBytes -ge 40000000000 -and $diskBytes -le 42949672960)
$isSparse = ((Get-Item -LiteralPath $vhd).Attributes -band [System.IO.FileAttributes]::SparseFile) -ne 0
if ($capped) { Write-Check OK 'virtual disk capped at 40GB' }
if ($isSparse) { Write-Check OK 'virtual disk sparse' }
# Only the missing cap stops the distro. The sparse flag is tried in that same stop; a disk that is capped but not
# sparse (recent WSL refuses --set-sparse) is left as it is, so a re-run never stops staging for the flag alone.
$terminated = $false
if (-not $capped) {
    # The size check above started the WSL utility VM, and it keeps the VHD attached while it is up: --terminate of
    # the distro is not enough ("VHD is currently in use"). Stop the keepalive first (it would start the distro again
    # within 5 minutes), then shut WSL down whole; the task is started again at the end of this script.
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    }
    Invoke-Wsl @('--shutdown') | Out-Null
    $terminated = $true
}
if (-not $capped) {
    $resize = Invoke-Wsl @('--manage', $DistroName, '--resize', '40GB')
    if ($resize.Code -eq 0) { Write-Check SET 'virtual disk capped at 40GB' }
    else { Write-Check FIX "wsl --manage --resize failed: $($resize.Text)" }
}
if (-not $isSparse -and -not $terminated) {
    Write-Check INFO 'virtual disk not sparse (WSL refused it earlier, or it was never tried); not needed, the 40GB cap bounds it'
}
elseif (-not $isSparse) {
    $sparse = Invoke-Wsl @('--manage', $DistroName, '--set-sparse', 'true')
    if ($sparse.Code -eq 0) { Write-Check SET 'virtual disk sparse' }
    else {
        # Recent WSL may refuse this ("potential data corruption"). Not needed: the 40 GB cap bounds the disk anyway.
        Write-Check INFO 'WSL did not make the virtual disk sparse (it refuses on some versions); the 40GB cap still holds'
    }
}

# ---- 4. D1: keepalive task (at startup, signed in or not, as this user) ----
$user = "$env:USERDOMAIN\$env:USERNAME"
$wslExe = "$env:SystemRoot\System32\wsl.exe"
# Until setup-wsl.sh has installed nesto-keepalive (a fresh distro, or a restart before it ran) the task falls back to
# `sleep infinity`, so the distro still stays up instead of the action failing at once: Task Scheduler does not treat a
# non-zero exit code as a failure to restart on, so a failing action would leave the distro down until the next boot.
$taskArgs = "-d $DistroName -u root --exec /bin/sh -c `"if [ -x /opt/nesto/bin/nesto-keepalive ]; then exec /opt/nesto/bin/nesto-keepalive; fi; exec sleep infinity`""
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
$taskOk = $false
if ($null -ne $task) {
    $action = $task.Actions | Select-Object -First 1
    $taskOk = ($action.Execute -eq $wslExe -and $action.Arguments -eq $taskArgs -and
        $task.Principal.UserId -like "*$env:USERNAME" -and $task.Principal.LogonType -eq 'Password' -and
        ($task.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskBootTrigger' }) -and
        ($task.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskTimeTrigger' -and $_.Repetition.Interval -eq 'PT5M' }))
}
if ($taskOk -and $ResetTaskPassword) { $taskOk = $false }
if ($taskOk) { Write-Check OK "scheduled task '$TaskName' (at startup and every 5 minutes, as $user, signed in or not)" }
else {
    $xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>NESTO home staging: keeps the WSL distro nesto (Docker, staging) running without a signed-in user.</Description></RegistrationInfo>
  <Triggers>
    <BootTrigger><Enabled>true</Enabled><Delay>PT1M</Delay></BootTrigger>
    <TimeTrigger><StartBoundary>2026-01-01T00:00:00</StartBoundary><Enabled>true</Enabled><Repetition><Interval>PT5M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition></TimeTrigger>
  </Triggers>
  <Principals><Principal id="Author"><LogonType>Password</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author"><Exec><Command>$([System.Security.SecurityElement]::Escape($wslExe))</Command><Arguments>$([System.Security.SecurityElement]::Escape($taskArgs))</Arguments></Exec></Actions>
</Task>
"@
    $xmlPath = Join-Path $env:TEMP 'nesto-keepalive-task.xml'
    Set-Content -Path $xmlPath -Value $xml -Encoding Unicode
    Write-Output "Windows now asks for the Windows password of $user (needed to run the task while no one is signed in)."
    # /RP * : schtasks itself prompts for the password; it never passes through this script.
    & schtasks.exe /Create /TN $TaskName /XML $xmlPath /RU $user /RP * /F
    $created = $LASTEXITCODE
    Remove-Item $xmlPath -ErrorAction SilentlyContinue
    if ($created -ne 0) { Write-Check FIX "creating the task '$TaskName' failed (wrong password?): run this script again" }
    else { Write-Check SET "scheduled task '$TaskName' (at startup and every 5 minutes, as $user, signed in or not)" }
}

# ---- 5. D2: OpenSSH Server, key-only, from the dev computer only ----
$capability = Get-WindowsCapability -Online | Where-Object { $_.Name -like 'OpenSSH.Server*' } | Select-Object -First 1
if ($capability.State -eq 'Installed') { Write-Check OK 'OpenSSH Server installed' }
else {
    Add-WindowsCapability -Online -Name $capability.Name | Out-Null
    Write-Check SET 'OpenSSH Server installed'
}
$sshd = Get-Service sshd
if ($sshd.StartType -ne 'Automatic') { Set-Service sshd -StartupType Automatic; Write-Check SET 'sshd starts automatically' }
else { Write-Check OK 'sshd starts automatically' }
if ($sshd.Status -ne 'Running') { Start-Service sshd }

# Key-only: our two lines at the top, before the default "Match Group administrators" block; any other
# PasswordAuthentication / PubkeyAuthentication line is commented out.
$sshdConfig = Join-Path $env:ProgramData 'ssh\sshd_config'
$header = @('# NESTO: key-only (deploy/home/setup-windows.ps1)', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no',
    'PubkeyAuthentication yes')
$lines = @(Get-Content $sshdConfig)
$rest = if ($lines.Count -ge $header.Count -and (($lines[0..($header.Count - 1)] -join "`n") -eq ($header -join "`n"))) {
    @($lines | Select-Object -Skip $header.Count)
}
else { $lines }
$body = $rest | ForEach-Object {
    if ($_ -match '^\s*(PasswordAuthentication|PubkeyAuthentication|KbdInteractiveAuthentication)\s') { "#$_" } else { $_ }
}
$wanted = $header + @($body)
if (($lines -join "`n") -eq ($wanted -join "`n")) { Write-Check OK 'sshd: key-only (PasswordAuthentication no)' }
else {
    Set-Content -Path $sshdConfig -Value $wanted -Encoding ascii
    Restart-Service sshd
    Write-Check SET 'sshd: key-only (PasswordAuthentication no)'
}

$keysFile = Join-Path $env:ProgramData 'ssh\administrators_authorized_keys'
$keys = if (Test-Path $keysFile) { @(Get-Content $keysFile) } else { @() }
if ($keys -contains $AuthorizedKey) { Write-Check OK 'administrators_authorized_keys holds the key' }
else {
    Add-Content -Path $keysFile -Value $AuthorizedKey -Encoding ascii
    Write-Check SET 'administrators_authorized_keys holds the key'
}
# Windows' sshd ignores the file unless only Administrators and SYSTEM can touch it.
& icacls.exe $keysFile /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' | Out-Null
if ($LASTEXITCODE -eq 0) { Write-Check OK 'administrators_authorized_keys ACL: Administrators and SYSTEM only' }
else { Write-Check FIX "icacls failed (exit $LASTEXITCODE) on $keysFile`: sshd ignores the key until only Administrators and SYSTEM can touch it" }

$builtin = Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue
if ($null -ne $builtin -and $builtin.Enabled -eq 'True') {
    Disable-NetFirewallRule -Name 'OpenSSH-Server-In-TCP'
    Write-Check SET "built-in rule 'OpenSSH-Server-In-TCP' (any address) disabled"
}
else { Write-Check OK "built-in rule 'OpenSSH-Server-In-TCP' (any address) is off" }

$rule = Get-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue
$ruleAddress = if ($null -ne $rule) { ($rule | Get-NetFirewallAddressFilter).RemoteAddress } else { $null }
$prompt = if ($null -ne $ruleAddress) { "The DELL's LAN address (the dev laptop; Enter keeps the current one)" } else { "The DELL's LAN address (the dev laptop, e.g. 192.168.x.y)" }
$typed = (Read-Host $prompt).Trim()
if ($typed -eq '' -and $null -ne $ruleAddress) { $address = [string]$ruleAddress }
else { $address = $typed }
$parsed = $null
if (-not [System.Net.IPAddress]::TryParse($address, [ref]$parsed) -or
    $address -notmatch '^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$') {
    Write-Check FIX 'that is not a private IPv4 address of the home network: run this script again'
    exit 1
}
if ($null -ne $rule -and [string]$ruleAddress -eq $address -and ($rule | Get-NetFirewallPortFilter).LocalPort -eq '22' -and
    [string]$rule.Profile -eq 'Private' -and [string]$rule.Enabled -eq 'True') {
    Write-Check OK "firewall rule '$FirewallRuleName': TCP 22 from one address, Private profile"
}
else {
    if ($null -ne $rule) { Remove-NetFirewallRule -DisplayName $FirewallRuleName }
    New-NetFirewallRule -DisplayName $FirewallRuleName -Direction Inbound -Protocol TCP -LocalPort 22 `
        -RemoteAddress $address -Profile Private -Action Allow | Out-Null
    Write-Check SET "firewall rule '$FirewallRuleName': TCP 22 from one address, Private profile"
}
$publicNets = @(Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -ne 'Private' -and $_.NetworkCategory -ne 'DomainAuthenticated' })
if ($publicNets.Count -eq 0) { Write-Check OK 'the home network is Private' }
else { Write-Check FIX "network '$($publicNets[0].Name)' is Public: in Settings > Network, set the home network to Private (SSH stays closed until then)" }

# ---- 6. Windows Update active hours 08:00-23:00 (restarts happen at night) ----
$ux = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'
$uxValues = Get-ItemProperty $ux -ErrorAction SilentlyContinue
$uxStart = if ($null -ne $uxValues -and $uxValues.PSObject.Properties['ActiveHoursStart']) { $uxValues.ActiveHoursStart } else { $null }
$uxEnd = if ($null -ne $uxValues -and $uxValues.PSObject.Properties['ActiveHoursEnd']) { $uxValues.ActiveHoursEnd } else { $null }
if ($uxStart -eq 8 -and $uxEnd -eq 23) { Write-Check OK 'Windows Update active hours 08:00-23:00' }
else {
    if (-not (Test-Path $ux)) { New-Item -Path $ux -Force | Out-Null }
    Set-ItemProperty -Path $ux -Name SmartActiveHoursState -Value 0 -Type DWord
    Set-ItemProperty -Path $ux -Name ActiveHoursStart -Value 8 -Type DWord
    Set-ItemProperty -Path $ux -Name ActiveHoursEnd -Value 23 -Type DWord
    Write-Check SET 'Windows Update active hours 08:00-23:00'
}

# ---- 7. Keepalive running (a re-run may have stopped the distro above) ----
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($null -eq $task) { Write-Check FIX "scheduled task '$TaskName' is missing: run this script again" }
elseif ($task.State -eq 'Running' -and -not $terminated) { Write-Check OK "scheduled task '$TaskName' is running" }
else {
    Start-ScheduledTask -TaskName $TaskName
    Write-Check SET "scheduled task '$TaskName' started (staging is back up in a minute or two)"
}

Write-Output ''
if ($Script:Fixes -gt 0) { Write-Output "$($Script:Fixes) item(s) marked FIX need the owner (see above)." }
else { Write-Output 'Windows side done. Next: wsl -d nesto -u root, then deploy/home/setup-wsl.sh (deploy/home/checklist.md).' }
Write-Output 'Plex, the router and the other drives were not touched. Check that Plex still plays a file.'
