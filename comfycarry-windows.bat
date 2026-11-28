@echo off
chcp 65001 >nul
set "CC_SELF=%~f0"
set "CC_DIR=%~dp0"
set "CC_ACTION=%~1"
powershell -NoProfile -Sta -ExecutionPolicy Bypass -Command "$raw = [IO.File]::ReadAllLines($env:CC_SELF, [Text.Encoding]::UTF8); $idx = [Array]::IndexOf($raw, '# --- PS1_START ---'); $code = [string]::Join([char]10, $raw[($idx+1)..($raw.Length-1)]); & ([scriptblock]::Create($code))"
set "CC_EXIT=%ERRORLEVEL%"
if not "%CC_EXIT%"=="0" pause
exit /b %CC_EXIT%
# --- PS1_START ---
param(
    [string]$Action = ""
)
if ([string]::IsNullOrWhiteSpace($Action) -and -not [string]::IsNullOrWhiteSpace($env:CC_ACTION)) {
    $Action = $env:CC_ACTION.Trim()
}

$ErrorActionPreference = "Stop"
# Windows PowerShell 5.1 默认按系统活动代码页解码外部进程输出，显式设为 UTF-8 避免中文和 wslc 输出乱码
$OutputEncoding          = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding  = [System.Text.Encoding]::UTF8

$ScriptDir = if ($env:CC_DIR) {
    $d = $env:CC_DIR.TrimEnd('\', '/')
    if ($d -match '^[A-Za-z]:$') { "$d\" } else { $d }
} else { $PSScriptRoot }
$ConfigPath = Join-Path $ScriptDir "comfycarry-windows.json"
$WslcSettingsPath = Join-Path $env:LOCALAPPDATA "wslc\settings.yaml"
$InternalNoProxy = "localhost,127.0.0.1,::1,host.wslc.internal"
$AppTitle = "ComfyCarry for Windows (wslc)"
$Host.UI.RawUI.WindowTitle = $AppTitle

$ImagePresets = @(
    @{
        Name = "南京大学镜像站（国内推荐）"
        Ref  = "ghcr.nju.edu.cn/vvb7456/comfycarry:latest"
    },
    @{
        Name = "GitHub 官方源"
        Ref  = "ghcr.io/vvb7456/comfycarry:latest"
    },
    @{
        Name = "Docker Hub 官方源"
        Ref  = "erocraft/comfycarry:latest"
    }
)

# wslc 会将普通权限与管理员权限分别路由到 wslc-cli-<user> 与 wslc-cli-admin-<user> 两个独立虚拟盘
$IsAdminSession = $false
try {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    $IsAdminSession = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch {}

$Script:CachedHostRamGb = 0
function Get-HostMemoryTotalGb {
    if ($Script:CachedHostRamGb -gt 0) { return $Script:CachedHostRamGb }
    try {
        $cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop
        if ($cs -and $cs.TotalPhysicalMemory -gt 0) {
            $Script:CachedHostRamGb = [int][math]::Round($cs.TotalPhysicalMemory / 1GB)
            if ($Script:CachedHostRamGb -ge 4) { return $Script:CachedHostRamGb }
        }
    } catch {}
    $Script:CachedHostRamGb = 16
    return $Script:CachedHostRamGb
}

function Get-DriveFreeGb([string]$DriveRoot = "C:\") {
    try {
        $letter = ($DriveRoot -split ':')[0] + ":\"
        $di = New-Object System.IO.DriveInfo($letter)
        if ($di.IsReady) {
            return [math]::Round($di.AvailableFreeSpace / 1GB, 1)
        }
    } catch {}
    return -1
}

function Normalize-ShmSize([string]$Val) {
    $s = ([string]$Val).Trim()
    if ([string]::IsNullOrWhiteSpace($s)) { return "" }
    # wslc 严格要求大写内存单位 (如 4G / 512M)，自动将小写后缀规范为大写
    if ($s -match '^(\d+)([kmgtKMGT])[bB]?$') {
        return "$($Matches[1])$($Matches[2].ToUpper())"
    }
    return $s
}

function Get-DefaultShmSize {
    $ramGb = Get-HostMemoryTotalGb
    if ($ramGb -le 20) { return "4G" }
    return "8G"
}

function Write-Header([string]$Section = "") {
    Clear-Host
    $banner = if ([string]::IsNullOrWhiteSpace($Section)) { $AppTitle } else { "$AppTitle  ·  $Section" }
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "  $banner" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan
    if ($IsAdminSession) {
        Write-Host "  [提示] 当前为管理员模式，数据与普通模式隔离，日常建议直接双击运行。" -ForegroundColor Yellow
    }
    Write-Host ""
}

function Read-Default([string]$Prompt, [string]$DefaultValue = "", [string]$EmptyHint = "", [string]$Desc = "") {
    Write-Host -NoNewline $Prompt
    if ($Desc -ne "") {
        Write-Host -NoNewline "  $Desc" -ForegroundColor DarkGray
    }
    if ($DefaultValue -ne "") {
        Write-Host -NoNewline "  默认 [$DefaultValue]" -ForegroundColor DarkGray
    } elseif ($EmptyHint -ne "") {
        Write-Host -NoNewline "  ($EmptyHint)" -ForegroundColor DarkGray
    }
    Write-Host -NoNewline ": "
    $val = Read-Host
    if ([string]::IsNullOrWhiteSpace($val)) { return $DefaultValue }
    return $val.Trim()
}

function Read-YesNo([string]$Prompt, [bool]$DefaultYes = $true) {
    $hint = if ($DefaultYes) { "[Y/n]" } else { "[y/N]" }
    $sep = if ($Prompt.EndsWith("？")) { "" } else { " " }
    Write-Host -NoNewline "$Prompt$sep"
    Write-Host -NoNewline $hint -ForegroundColor DarkGray
    Write-Host -NoNewline ": "
    $val = Read-Host
    if ([string]::IsNullOrWhiteSpace($val)) { return $DefaultYes }
    return $val.Trim() -match '^(y|yes|1|true|是)$'
}

function Test-ConsoleInteractive {
    try {
        return (-not [Console]::IsInputRedirected)
    } catch {
        return $false
    }
}

function Pause-Wait([string]$Message = "按回车键继续...") {
    if (-not (Test-ConsoleInteractive)) { return }
    Write-Host ""
    [void](Read-Host $Message)
}

function Format-MaskedUrl([string]$Url) {
    if ([string]::IsNullOrWhiteSpace($Url)) { return "" }
    return ($Url -replace '(://[^:/@\s]+:)[^@\s]+(@)', '$1***$2')
}

function New-DefaultConfig {
    return [ordered]@{
        containerName   = "comfycarry"
        image           = "ghcr.nju.edu.cn/vvb7456/comfycarry:latest"
        # /workspace 内含开启 WAL 模式的 SQLite 与大量插件文件，必须走原生命名卷以避免跨系统文件锁损坏
        workspaceVolume = "comfycarry-workspace"
        gpus            = "all"
        shmSize         = (Get-DefaultShmSize)
        autoOpenBrowser = $true
        proxy           = [ordered]@{
            bootstrap = ""
            runtime   = ""
        }
        ports           = [ordered]@{
            dashboard = 5000
            comfyui   = 8188
            jupyter   = 8888
            ssh       = 2222
            extra     = @()
        }
        mounts          = @()
        env             = [ordered]@{
            DASHBOARD_PASSWORD = ""
            CIVITAI_TOKEN      = ""
            PUBLIC_TUNNEL      = ""
            FORCE_UPDATE       = ""
            extra              = @()
        }
    }
}

# wslc 的挂载解析器将反斜杠视为转义符并拒绝挂载，必须统一转为正斜杠且去掉非盘符根的末尾斜杠
function Format-WslcHostPath([string]$RawPath) {
    $p = $RawPath.Trim().Trim('"', "'").Replace('\', '/')
    if ($p -match '^[A-Za-z]:/$') { return $p }
    return $p.TrimEnd('/')
}

function Format-ContainerPath([string]$RawPath) {
    $p = $RawPath.Trim().Trim('"', "'").Replace('\', '/')
    if (-not $p.StartsWith('/')) { $p = "/$p" }
    if ($p.Length -gt 1) { $p = $p.TrimEnd('/') }
    return $p
}

function ConvertTo-MountList($RawMounts) {
    $list = @()
    if ($null -eq $RawMounts) { return ,$list }
    foreach ($m in @($RawMounts)) {
        if ($null -eq $m) { continue }
        $h = [string]$m.host
        $c = [string]$m.container
        if (-not [string]::IsNullOrWhiteSpace($h) -and -not [string]::IsNullOrWhiteSpace($c)) {
            $cp = Format-ContainerPath $c
            if ($cp -eq "/workspace") { continue }
            $list += [ordered]@{
                host      = Format-WslcHostPath $h
                container = $cp
            }
        }
    }
    return ,$list
}

function ConvertTo-StringList($RawItems) {
    $list = @()
    if ($null -eq $RawItems) { return ,$list }
    foreach ($item in @($RawItems)) {
        $s = ([string]$item).Trim()
        if ($s -ne "") { $list += $s }
    }
    return ,$list
}

function Load-Config {
    $cfg = New-DefaultConfig
    if (-not (Test-Path -LiteralPath $ConfigPath)) {
        return $cfg
    }
    try {
        $raw = [System.IO.File]::ReadAllText($ConfigPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
        if ($raw.containerName) { $cfg.containerName = ([string]$raw.containerName).Trim() }
        if ($raw.image) { $cfg.image = ([string]$raw.image).Trim() }
        if ($null -ne $raw.workspaceVolume) {
            $wv = ([string]$raw.workspaceVolume).Trim()
            if ($wv -ne "" -and $wv -notmatch '^[A-Za-z]:[/\\]') { $cfg.workspaceVolume = $wv }
        }
        if ($null -ne $raw.gpus) {
            # wslc 仅接受 --gpus all 或不传该参数
            $g = ([string]$raw.gpus).Trim().ToLower()
            $cfg.gpus = if ($g -eq "" -or $g -eq "none" -or $g -eq "false" -or $g -eq "0") { "" } else { "all" }
        }
        if ($null -ne $raw.shmSize -and ([string]$raw.shmSize).Trim() -ne "") {
            $cfg.shmSize = Normalize-ShmSize ([string]$raw.shmSize)
        }
        if ($null -ne $raw.autoOpenBrowser) { $cfg.autoOpenBrowser = [bool]$raw.autoOpenBrowser }
        if ($raw.proxy) {
            if ($null -ne $raw.proxy.bootstrap) { $cfg.proxy.bootstrap = ([string]$raw.proxy.bootstrap).Trim() }
            if ($null -ne $raw.proxy.runtime)   { $cfg.proxy.runtime   = ([string]$raw.proxy.runtime).Trim() }
        }
        if ($raw.ports) {
            foreach ($k in @("dashboard", "comfyui", "jupyter", "ssh")) {
                if ($null -ne $raw.ports.$k) { $cfg.ports[$k] = [int]$raw.ports.$k }
            }
            $cfg.ports.extra = ConvertTo-StringList $raw.ports.extra
        }
        $cfg.mounts = ConvertTo-MountList $raw.mounts
        if ($raw.env) {
            foreach ($k in @("DASHBOARD_PASSWORD", "CIVITAI_TOKEN", "PUBLIC_TUNNEL", "FORCE_UPDATE")) {
                if ($null -ne $raw.env.$k) { $cfg.env[$k] = [string]$raw.env.$k }
            }
            $cfg.env.extra = ConvertTo-StringList $raw.env.extra
        }
    } catch {
        Write-Host "配置文件读取失败，已恢复默认设置。" -ForegroundColor Yellow
        Start-Sleep -Seconds 2
    }
    return $cfg
}

function Save-Config($Cfg) {
    # PowerShell 5.1 默认 Depth 仅为 2，显式展开深度避免嵌套结构被截断为类型名
    $json = $Cfg | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($ConfigPath, $json, (New-Object System.Text.UTF8Encoding($false)))
}

function Get-ConfigSignature($Cfg) {
    return ($Cfg | ConvertTo-Json -Depth 10 -Compress)
}

function Resolve-WslcBinary {
    foreach ($candidate in @("wslc.exe", "container.exe")) {
        $cmd = Get-Command $candidate -ErrorAction SilentlyContinue
        if ($cmd) { return $cmd.Source }
    }
    return $null
}

function Ensure-WslcReady {
    $bin = Resolve-WslcBinary
    if (-not $bin) {
        Write-Header "缺少运行环境"
        $wslCmd = Get-Command "wsl.exe" -ErrorAction SilentlyContinue
        if (-not $wslCmd) {
            Write-Host "当前系统未安装 WSL，请以管理员身份打开终端执行以下命令，完成后重启电脑：" -ForegroundColor Yellow
            Write-Host "  wsl --install" -ForegroundColor White
            Pause-Wait "按回车退出..."
            exit 1
        }
        Write-Host "需要先更新 Windows 子系统组件 (WSL) 才能运行。" -ForegroundColor Yellow
        Write-Host ""
        if (Read-YesNo "立即更新 WSL？" $true) {
            & wsl.exe --update
            $bin = Resolve-WslcBinary
            if ($bin) {
                Write-Host "更新完成。" -ForegroundColor Green
                Start-Sleep -Seconds 1
            }
        }
        if (-not $bin) {
            Write-Host "未检测到容器组件，请确认系统为最新 Windows 11 并重开窗口再试。" -ForegroundColor Red
            Pause-Wait "按回车退出..."
            exit 1
        }
    }

    $infoRes = Invoke-CapturedNative $bin @("info")
    if ($infoRes.ExitCode -ne 0) {
        Write-Header "环境检查未通过"
        Write-Host "容器引擎暂时无法启动，请检查：" -ForegroundColor Yellow
        Write-Host "  1. 主板 BIOS 已开启虚拟化"
        Write-Host "  2. Windows 已启用“虚拟机平台”功能并重启过电脑"
        Write-Host "  3. WSL 已更新到最新版本"
        if ($infoRes.Output) {
            $preview = (($infoRes.Output -split "`r?`n") | Select-Object -First 4) -join [Environment]::NewLine
            Write-Host ""
            Write-Host $preview -ForegroundColor DarkGray
        }
        Write-Host ""
        if ((Get-Command "wsl.exe" -ErrorAction SilentlyContinue) -and (Read-YesNo "尝试更新 WSL 并重试？" $false)) {
            & wsl.exe --update
            $infoRes = Invoke-CapturedNative $bin @("info")
            if ($infoRes.ExitCode -eq 0) {
                Write-Host "环境已就绪。" -ForegroundColor Green
                Start-Sleep -Seconds 1
                $Script:WslcInfoText = $infoRes.Output
                return $bin
            }
        }
        Write-Host "容器引擎仍不可用，请处理上述问题后再试。" -ForegroundColor Red
        Pause-Wait "按回车退出..."
        exit 1
    }

    $Script:WslcInfoText = $infoRes.Output
    return $bin
}

function Get-HostNvidiaDriverVersion {
    $smi = Get-Command "nvidia-smi.exe" -ErrorAction SilentlyContinue
    if (-not $smi) { return $null }
    $res = Invoke-CapturedNative $smi.Source @("--query-gpu=driver_version", "--format=csv,noheader")
    if ($res.ExitCode -ne 0 -or [string]::IsNullOrWhiteSpace($res.Output)) { return $null }
    $first = ($res.Output -split "`r?`n")[0].Trim()
    if ($first -match '^(\d+\.\d+)') { return $Matches[1] }
    return $null
}

function Show-PreFlightWarnings($Cfg) {
    $warnings = @()

    if ($Script:WslcInfoText -and $Script:WslcInfoText -match '(?im)\bWSL\b[^0-9\r\n]*(\d+\.\d+\.\d+)') {
        try {
            if ([version]$Matches[1] -lt [version]"3.0.5") {
                $warnings += "当前 WSL 版本 ($($Matches[1])) 偏旧，建议执行 wsl --update 升级至 3.0.5 及以上。"
            }
        } catch {}
    }

    if ($Cfg.gpus -eq "all") {
        $drv = Get-HostNvidiaDriverVersion
        if (-not $drv) {
            $warnings += "未检测到 NVIDIA 显卡驱动。如使用独显请先安装驱动，否则可在设置中关闭显卡加速。"
        } else {
            try {
                if ([version]$drv -lt [version]"580.65") {
                    $warnings += "当前 NVIDIA 驱动版本 ($drv) 偏旧，建议更新至 580.65 及以上（支持 CUDA 13.0）。"
                }
            } catch {}
        }
    }

    if ($warnings.Count -gt 0) {
        Write-Header "环境提醒"
        foreach ($w in $warnings) {
            Write-Host "  ! $w" -ForegroundColor Yellow
        }
        Pause-Wait "按回车继续..."
    }
}

# PowerShell 5.1 在 ErrorActionPreference=Stop 时重定向外部命令 stderr 会误抛 NativeCommandError
function Invoke-QuietNative([string]$Exe, [string[]]$Arguments) {
    $ErrorActionPreference = "Continue"
    & $Exe @Arguments 2>$null
}

function Invoke-CapturedNative([string]$Exe, [string[]]$Arguments) {
    $ErrorActionPreference = "Continue"
    $lines = & $Exe @Arguments 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
    return [pscustomobject]@{
        ExitCode = $code
        Output   = (($lines -join [Environment]::NewLine).Trim())
    }
}

function Test-LocalTcpPort([int]$Port) {
    if ($Port -le 0 -or $Port -gt 65535) { return $false }
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
        if (-not $iar.AsyncWaitHandle.WaitOne(800, $false)) { return $false }
        $client.EndConnect($iar)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

# 容器内 127.0.0.1 指向容器自身；本机代理需自动转换为 wslc 宿主机回环域名 host.wslc.internal
# 同时入口脚本 wget 与面板 aria2c 仅支持 HTTP 代理协议，必须拦截 socks5 误填
function Resolve-ContainerProxyInput([string]$RawInput) {
    $s = if ($null -eq $RawInput) { "" } else { $RawInput.Trim().Trim('"', "'") }
    if ($s -eq "" -or $s -eq "-" -or $s -match '^(none|off|false|0)$') {
        return [pscustomobject]@{ Ok = $true; Url = ""; ConvertedLoopback = $false; LocalPort = 0; Error = "" }
    }

    if ($s -match '^\d{1,5}$') {
        $p = [int]$s
        if ($p -lt 1 -or $p -gt 65535) {
            return [pscustomobject]@{ Ok = $false; Url = ""; ConvertedLoopback = $false; LocalPort = 0; Error = "端口需在 1~65535 之间。" }
        }
        return [pscustomobject]@{
            Ok                = $true
            Url               = "http://host.wslc.internal:$p"
            ConvertedLoopback = $true
            LocalPort         = $p
            Error             = ""
        }
    }

    if ($s -match '^(socks5h?|socks4a?|socks)://') {
        return [pscustomobject]@{
            Ok                = $false
            Url               = ""
            ConvertedLoopback = $false
            LocalPort         = 0
            Error             = "暂不支持 SOCKS 代理，请填 HTTP 或混合端口（如 Clash 默认 7890、v2rayN 默认 10809）。"
        }
    }

    if ($s -notmatch '^[a-zA-Z][a-zA-Z0-9+.-]*://') {
        $s = "http://$s"
    }

    $uri = $null
    if (-not [System.Uri]::TryCreate($s, [System.UriKind]::Absolute, [ref]$uri)) {
        return [pscustomobject]@{ Ok = $false; Url = ""; ConvertedLoopback = $false; LocalPort = 0; Error = "格式不对，请填端口号（如 7890）或完整 http:// 地址。" }
    }
    if ($uri.Scheme -notin @("http", "https")) {
        return [pscustomobject]@{ Ok = $false; Url = ""; ConvertedLoopback = $false; LocalPort = 0; Error = "仅支持 http:// 或 https:// 代理。" }
    }
    $hostPortPart = ($s -replace '^[a-zA-Z][a-zA-Z0-9+.-]*://([^/@]*@)?', '') -replace '/.*$', ''
    if ($hostPortPart -notmatch ':\d+$' -or $uri.Port -le 0 -or $uri.Port -gt 65535) {
        return [pscustomobject]@{ Ok = $false; Url = ""; ConvertedLoopback = $false; LocalPort = 0; Error = "请加上端口号（如 :7890）。" }
    }

    $converted = $false
    $finalUrl = $s.TrimEnd('/')
    $localPort = 0
    if ($uri.IsLoopback) {
        $builder = New-Object System.UriBuilder($uri)
        $builder.Host = "host.wslc.internal"
        $finalUrl = $builder.Uri.GetComponents([System.UriComponents]::AbsoluteUri, [System.UriFormat]::UriEscaped).TrimEnd('/')
        $converted = $true
        $localPort = $uri.Port
    } elseif ($uri.Host -eq "host.wslc.internal") {
        $localPort = $uri.Port
    }

    return [pscustomobject]@{
        Ok                = $true
        Url               = $finalUrl
        ConvertedLoopback = $converted
        LocalPort         = $localPort
        Error             = ""
    }
}

function Read-ProxySetting([string]$Prompt, [string]$DefaultValue, [bool]$AllowDashClear = $true) {
    $hint = if ($AllowDashClear) { "回车直连，- 清空" } else { "回车直连" }
    while ($true) {
        $raw = Read-Default $Prompt $DefaultValue $hint
        if ($AllowDashClear -and $raw -eq "-") {
            return ""
        }
        $res = Resolve-ContainerProxyInput $raw
        if (-not $res.Ok) {
            Write-Host "  ! $($res.Error)" -ForegroundColor Yellow
            continue
        }
        if ($res.ConvertedLoopback) {
            Write-Host "  -> 已设为: $(Format-MaskedUrl $res.Url)" -ForegroundColor Cyan
        }
        if ($res.LocalPort -gt 0) {
            if (Test-LocalTcpPort $res.LocalPort) {
                Write-Host "  -> 本机端口 $($res.LocalPort) 已就绪。" -ForegroundColor Green
            } else {
                Write-Host "  -> 提示：本机端口 $($res.LocalPort) 暂未开启，启动前请确认代理软件已运行。" -ForegroundColor Yellow
            }
        }
        return $res.Url
    }
}

# 解析与更新 %LOCALAPPDATA%\wslc\settings.yaml（wslc 忽略 .wslconfig，仅读取此文件）
function Unquote-YamlScalar([string]$Val) {
    $v = $Val.Trim()
    if ($v.Length -ge 2 -and $v.StartsWith("'") -and $v.EndsWith("'")) {
        return $v.Substring(1, $v.Length - 2).Replace("''", "'")
    }
    if ($v.Length -ge 2 -and $v.StartsWith('"') -and $v.EndsWith('"')) {
        return $v.Substring(1, $v.Length - 2).Replace('\\', '\')
    }
    $v = ($v -replace '\s+#.*$', '').Trim()
    return $v
}

function Get-WslcUserSettings {
    $info = [ordered]@{
        memorySize  = ""
        storagePath = ""
    }
    if (-not (Test-Path -LiteralPath $WslcSettingsPath)) {
        return $info
    }
    try {
        $lines = [System.IO.File]::ReadAllLines($WslcSettingsPath, [System.Text.Encoding]::UTF8)
        $inSession = $false
        foreach ($line in $lines) {
            if ($line -match '^\s*#' -or [string]::IsNullOrWhiteSpace($line)) { continue }
            if ($line -match '^([A-Za-z0-9_]+)\s*:') {
                $inSession = ($Matches[1] -eq "session")
                continue
            }
            if ($inSession) {
                if ($line -match '^\s+memorySize\s*:\s*(.+)$') {
                    $v = Unquote-YamlScalar $Matches[1]
                    $info.memorySize = if ($v -eq "default") { "" } else { $v }
                } elseif ($line -match '^\s+storagePath\s*:\s*(.+)$') {
                    $v = Unquote-YamlScalar $Matches[1]
                    $info.storagePath = if ($v -eq "default") { "" } else { $v }
                }
            }
        }
    } catch {}
    return $info
}

function Save-WslcUserSettings([string]$MemorySize, [string]$StoragePath) {
    $dir = Split-Path -Parent $WslcSettingsPath
    if (-not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }

    $memYaml = if ([string]::IsNullOrWhiteSpace($MemorySize)) { "default" } else { $MemorySize.Trim() }
    # yaml-cpp 在双引号中会把 Windows 路径反斜杠当作转义符报错，必须使用 YAML 单引号字面量
    $pathYaml = if ([string]::IsNullOrWhiteSpace($StoragePath)) {
        "default"
    } else {
        "'" + $StoragePath.Trim().Replace("'", "''") + "'"
    }

    if (-not (Test-Path -LiteralPath $WslcSettingsPath)) {
        $content = @(
            "# wslc user settings"
            "# https://aka.ms/wslc-settings"
            ""
            "session:"
            "  memorySize: $memYaml"
            "  storagePath: $pathYaml"
        ) -join [Environment]::NewLine
        [System.IO.File]::WriteAllText($WslcSettingsPath, $content + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false)))
        return
    }

    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($l in [System.IO.File]::ReadAllLines($WslcSettingsPath, [System.Text.Encoding]::UTF8)) {
        $lines.Add($l)
    }

    $sessionIdx = -1
    $sessionEnd = $lines.Count
    $memLineIdx = -1
    $pathLineIdx = -1

    for ($i = 0; $i -lt $lines.Count; $i++) {
        $line = $lines[$i]
        if ($line -match '^\s*#' -or [string]::IsNullOrWhiteSpace($line)) { continue }
        if ($line -match '^([A-Za-z0-9_]+)\s*:') {
            if ($Matches[1] -eq "session") {
                $sessionIdx = $i
            } elseif ($sessionIdx -ge 0 -and $sessionEnd -eq $lines.Count) {
                $sessionEnd = $i
            }
            continue
        }
        if ($sessionIdx -ge 0 -and $sessionEnd -eq $lines.Count) {
            if ($line -match '^\s+memorySize\s*:')  { $memLineIdx = $i }
            if ($line -match '^\s+storagePath\s*:') { $pathLineIdx = $i }
        }
    }

    if ($sessionIdx -lt 0) {
        if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -ne "") { $lines.Add("") }
        $lines.Add("session:")
        $lines.Add("  memorySize: $memYaml")
        $lines.Add("  storagePath: $pathYaml")
    } else {
        if ($pathLineIdx -ge 0) {
            $lines[$pathLineIdx] = "  storagePath: $pathYaml"
        } else {
            $lines.Insert($sessionIdx + 1, "  storagePath: $pathYaml")
            if ($memLineIdx -gt $sessionIdx) { $memLineIdx++ }
        }
        if ($memLineIdx -ge 0) {
            $lines[$memLineIdx] = "  memorySize: $memYaml"
        } else {
            $lines.Insert($sessionIdx + 1, "  memorySize: $memYaml")
        }
    }

    $outText = ($lines.ToArray() -join [Environment]::NewLine) + [Environment]::NewLine
    [System.IO.File]::WriteAllText($WslcSettingsPath, $outText, (New-Object System.Text.UTF8Encoding($false)))
}

function Test-WslcDefaultSessionStorageExists {
    $ws = Get-WslcUserSettings
    $baseDir = if ($ws.storagePath) { $ws.storagePath } else { $env:LOCALAPPDATA }
    $sessRoot = Join-Path $baseDir "wslc\sessions"
    if (-not (Test-Path -LiteralPath $sessRoot)) { return $false }
    $vhds = Get-ChildItem -LiteralPath $sessRoot -Filter "storage.vhdx" -Recurse -ErrorAction SilentlyContinue
    return (@($vhds).Count -gt 0)
}

# wslc ps 会将超过 20 字符的容器名截断为省略号，直接用 container inspect JSON 精确判断状态
function Get-ContainerState([string]$WslcBin, [string]$ContainerName) {
    $rawOut = Invoke-QuietNative $WslcBin @("container", "inspect", $ContainerName)
    if ($LASTEXITCODE -ne 0 -or -not $rawOut) {
        return "NotFound"
    }
    try {
        $jsonText = ($rawOut -join "`n")
        $items = @($jsonText | ConvertFrom-Json)
        foreach ($item in $items) {
            if ($null -eq $item) { continue }
            $n = [string]$item.Name
            if ($n -eq "/$ContainerName" -or $n -eq $ContainerName) {
                if ($item.State -and [bool]$item.State.Running) {
                    return "Running"
                }
                return "Stopped"
            }
        }
    } catch {}
    return "NotFound"
}

function Test-ImageExists([string]$WslcBin, [string]$ImageRef) {
    Invoke-QuietNative $WslcBin @("image", "inspect", $ImageRef) | Out-Null
    return ($LASTEXITCODE -eq 0)
}

function Ensure-NamedVolume([string]$WslcBin, [string]$VolumeName) {
    if ([string]::IsNullOrWhiteSpace($VolumeName)) { return }
    Invoke-QuietNative $WslcBin @("volume", "inspect", $VolumeName) | Out-Null
    if ($LASTEXITCODE -eq 0) { return }

    Write-Host "-> 准备数据空间: $VolumeName" -ForegroundColor Gray
    $res = Invoke-CapturedNative $WslcBin @("volume", "create", $VolumeName)
    if ($res.ExitCode -ne 0) {
        throw "创建数据空间失败: $($res.Output)"
    }
}

function Select-WindowsFolder([string]$Description) {
    try {
        $shell = New-Object -ComObject Shell.Application
        $folder = $shell.BrowseForFolder(0, $Description, 0, 0)
        if ($folder -and $folder.Self -and $folder.Self.Path) {
            return [string]$folder.Self.Path
        }
    } catch {
        Write-Host "无法弹出文件夹选择窗口: $($_.Exception.Message)" -ForegroundColor Yellow
    }
    return ""
}

function Build-BootstrapProxyWrapperArgs {
    # 当“拉取 dist 代理”与“容器运行期代理”不一致时，通过临时 /root/.wgetrc 仅控制启动阶段 wget 的代理行为，
    # 并在 bootstrap.sh 完成后立即清理，避免污染 /etc/environment 与 pm2 运行期进程环境
    $sh = @(
        '#!/bin/bash'
        'if [ -n "${CC_BOOT_PROXY:-}" ]; then'
        '    printf "use_proxy = on\nhttp_proxy = %s\nhttps_proxy = %s\nno_proxy = %s\n" "$CC_BOOT_PROXY" "$CC_BOOT_PROXY" "${CC_NO_PROXY:-localhost,127.0.0.1,::1,host.wslc.internal}" > /root/.wgetrc'
        'else'
        '    printf "use_proxy = off\n" > /root/.wgetrc'
        'fi'
        'unset CC_BOOT_PROXY CC_NO_PROXY'
        'if grep -q "^exec sleep infinity" /opt/entrypoint.sh 2>/dev/null; then'
        '    sed "/^exec sleep infinity/d" /opt/entrypoint.sh > /tmp/.cc_entry.sh'
        '    bash /tmp/.cc_entry.sh'
        '    rm -f /tmp/.cc_entry.sh /root/.wgetrc'
        '    exec sleep infinity'
        'else'
        '    exec /opt/entrypoint.sh'
        'fi'
    ) -join "`n"
    $b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($sh))
    return @("/bin/bash", "-c", "echo $b64 | base64 -d > /tmp/.cc_init.sh && exec bash /tmp/.cc_init.sh")
}

function Build-RunArguments($Cfg) {
    # 容器 1 号进程为 sleep infinity 不响应 SIGTERM，设置 --stop-timeout 2 避免每次停止/重启白等 10 秒
    $argsList = @("run", "-d", "--stop-timeout", "2", "--name", $Cfg.containerName)

    if ($Cfg.gpus -eq "all") {
        $argsList += @("--gpus", "all")
    }
    if (-not [string]::IsNullOrWhiteSpace($Cfg.shmSize)) {
        $argsList += "--shm-size=$(Normalize-ShmSize $Cfg.shmSize)"
    }

    $portMap = [ordered]@{
        dashboard = 5000
        comfyui   = 8188
        jupyter   = 8888
        ssh       = 22
    }
    foreach ($key in $portMap.Keys) {
        $hostPort = [int]$Cfg.ports[$key]
        if ($hostPort -gt 0) {
            $argsList += @("-p", "${hostPort}:$($portMap[$key])")
        }
    }
    foreach ($ep in @($Cfg.ports.extra)) {
        if (-not [string]::IsNullOrWhiteSpace($ep)) {
            $argsList += @("-p", $ep.Trim())
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($Cfg.workspaceVolume)) {
        $volSpec = Format-WslcHostPath $Cfg.workspaceVolume
        $argsList += @("-v", "${volSpec}:/workspace")
    }

    foreach ($m in @($Cfg.mounts)) {
        $h = Format-WslcHostPath $m.host
        $c = Format-ContainerPath $m.container
        $argsList += @("-v", "${h}:${c}")
    }

    $bootProxy = [string]$Cfg.proxy.bootstrap
    $runProxy  = [string]$Cfg.proxy.runtime

    # GNU wget 仅读取小写代理变量，Python/Git/aria2c 读取大小写变量；同时必须用 no_proxy 排除容器内本机互访 (127.0.0.1:8188)
    if (-not [string]::IsNullOrWhiteSpace($runProxy)) {
        $argsList += @(
            "-e", "http_proxy=$runProxy",
            "-e", "https_proxy=$runProxy",
            "-e", "all_proxy=$runProxy",
            "-e", "HTTP_PROXY=$runProxy",
            "-e", "HTTPS_PROXY=$runProxy",
            "-e", "ALL_PROXY=$runProxy",
            "-e", "no_proxy=$InternalNoProxy",
            "-e", "NO_PROXY=$InternalNoProxy"
        )
    }

    $needBootstrapWrapper = ($bootProxy -ne $runProxy)
    if ($needBootstrapWrapper) {
        $argsList += @("-e", "CC_BOOT_PROXY=$bootProxy", "-e", "CC_NO_PROXY=$InternalNoProxy")
    }

    foreach ($envKey in @("DASHBOARD_PASSWORD", "CIVITAI_TOKEN", "PUBLIC_TUNNEL", "FORCE_UPDATE")) {
        $val = [string]$Cfg.env[$envKey]
        if (-not [string]::IsNullOrWhiteSpace($val)) {
            $argsList += @("-e", "${envKey}=${val}")
        }
    }
    foreach ($extraEnv in @($Cfg.env.extra)) {
        if (-not [string]::IsNullOrWhiteSpace($extraEnv)) {
            $argsList += @("-e", $extraEnv.Trim())
        }
    }

    $argsList += $Cfg.image
    if ($needBootstrapWrapper) {
        $argsList += (Build-BootstrapProxyWrapperArgs)
    }
    return ,$argsList
}

function Format-RunArgsForDisplay([string[]]$RunArgs) {
    $safe = @()
    for ($i = 0; $i -lt $RunArgs.Count; $i++) {
        $a = $RunArgs[$i]
        if ($i -gt 0 -and $RunArgs[$i - 1] -eq "-e") {
            if ($a -match '^(DASHBOARD_PASSWORD|CIVITAI_TOKEN)=') {
                $safe += "$($Matches[1])=***"
                continue
            }
            if ($a -match '^([A-Za-z_]+)=(.+)$') {
                $safe += "$($Matches[1])=$(Format-MaskedUrl $Matches[2])"
                continue
            }
        }
        if ($a -match '^echo [A-Za-z0-9+/=]+ \| base64 -d') {
            $safe += '"<bootstrap-proxy-init>"'
            continue
        }
        $safe += $a
    }
    return ($safe -join ' ')
}

function Test-HttpAlive([int]$Port) {
    if ($Port -le 0) { return $false }
    try {
        # PowerShell 5.1 的 Invoke-WebRequest 默认依赖 IE 解析器，直接用 HttpWebRequest 无弹窗且将 302/401 均视为服务就绪
        $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/")
        $req.Method = "GET"
        $req.Timeout = 2000
        $req.AllowAutoRedirect = $false
        $resp = $req.GetResponse()
        $resp.Close()
        return $true
    } catch [System.Net.WebException] {
        if ($_.Exception.Response) {
            $_.Exception.Response.Close()
            return $true
        }
        return $false
    } catch {
        return $false
    }
}

# 拦截控制台级 Ctrl+C 信号并通过子进程跟踪日志，避免按 Ctrl+C 时连同 PowerShell 与批处理窗口一起被强杀
function Watch-ContainerLogs([string]$WslcBin, [string]$ContainerName, [bool]$Follow = $true) {
    if (-not $Follow) {
        Write-Host ""
        Write-Host "最近 100 行日志：" -ForegroundColor Cyan
        Write-Host "------------------------------------------------------------" -ForegroundColor DarkGray
        & $WslcBin logs --tail 100 $ContainerName
        Write-Host "------------------------------------------------------------" -ForegroundColor DarkGray
        return
    }

    Write-Host ""
    Write-Host "实时日志（按 Q / Esc / Ctrl+C 返回）：" -ForegroundColor Cyan
    Write-Host "------------------------------------------------------------" -ForegroundColor DarkGray
    $interactive = Test-ConsoleInteractive
    $prevTreat = $false
    $proc = $null
    try {
        if ($interactive) {
            $prevTreat = [Console]::TreatControlCAsInput
            [Console]::TreatControlCAsInput = $true
        }
        $quotedName = '"' + $ContainerName.Replace('"', '\"') + '"'
        $proc = Start-Process -FilePath $WslcBin -ArgumentList "logs -f --tail 80 $quotedName" -NoNewWindow -PassThru
        while (-not $proc.HasExited) {
            if ($interactive -and [Console]::KeyAvailable) {
                $key = [Console]::ReadKey($true)
                $isCtrlC = ($key.Key -eq [ConsoleKey]::C) -and (($key.Modifiers -band [ConsoleModifiers]::Control) -ne 0)
                if ($isCtrlC -or $key.Key -eq [ConsoleKey]::Q -or $key.Key -eq [ConsoleKey]::Escape) {
                    break
                }
            }
            Start-Sleep -Milliseconds 100
        }
    } finally {
        if ($proc -and -not $proc.HasExited) {
            try { $proc.Kill() } catch {}
            try { $proc.WaitForExit(1000) | Out-Null } catch {}
        }
        if ($interactive) {
            try { [Console]::TreatControlCAsInput = $prevTreat } catch {}
        }
    }
    Write-Host "------------------------------------------------------------" -ForegroundColor DarkGray
    Write-Host "已退出日志。" -ForegroundColor Gray
}

function Wait-AndOpenDashboard([string]$WslcBin, $Cfg) {
    $dashPort = [int]$Cfg.ports.dashboard
    if ($dashPort -le 0) {
        Write-Host "容器已在后台启动。" -ForegroundColor Green
        return
    }

    $url = "http://localhost:$dashPort"
    Write-Host ""
    Write-Host "正在启动面板 ($url) ..." -ForegroundColor Cyan
    Write-Host "首次启动需下载面板文件，请稍候 1~3 分钟（按 S 跳过，按 L 看日志）" -ForegroundColor DarkGray

    $interactive = Test-ConsoleInteractive
    for ($i = 0; $i -lt 180; $i++) {
        if ($interactive -and [Console]::KeyAvailable) {
            $key = [Console]::ReadKey($true)
            if ($key.Key -eq [ConsoleKey]::S) {
                Write-Host "已跳过等待，稍后打开: $url" -ForegroundColor Yellow
                return
            }
            if ($key.Key -eq [ConsoleKey]::L) {
                Watch-ContainerLogs $WslcBin $Cfg.containerName $true
                if (Test-HttpAlive $dashPort) {
                    Write-Host "面板已就绪: $url" -ForegroundColor Green
                    if ($Cfg.autoOpenBrowser) { Start-Process $url }
                    return
                }
                Write-Host "继续等待面板就绪...（按 S 跳过，按 L 看日志）" -ForegroundColor Cyan
            }
        }
        if (Test-HttpAlive $dashPort) {
            Write-Host "面板已就绪: $url" -ForegroundColor Green
            if ($Cfg.autoOpenBrowser) {
                Start-Process $url
            }
            return
        }
        if (($i % 3 -eq 2) -and (Get-ContainerState $WslcBin $Cfg.containerName) -ne "Running") {
            Write-Host "容器意外退出，最近日志：" -ForegroundColor Red
            & $WslcBin logs --tail 50 $Cfg.containerName
            return
        }
        Start-Sleep -Seconds 1
    }

    Write-Host "等待超时，可返回菜单查看日志，或配置代理后重试。" -ForegroundColor Yellow
}

function Validate-HostMounts($Cfg) {
    foreach ($m in @($Cfg.mounts)) {
        $winPath = $m.host.Replace('/', '\')
        if (-not (Test-Path -LiteralPath $winPath)) {
            Write-Host "文件夹不存在: $winPath" -ForegroundColor Yellow
            if (Read-YesNo "是否自动创建？" $true) {
                New-Item -ItemType Directory -Path $winPath -Force | Out-Null
            } else {
                throw "已取消启动：目录不存在 $winPath"
            }
        }
    }
}

function Invoke-PullImageWithProgress([string]$WslcBin, [string]$ImageRef) {
    Write-Host "-> 正在下载镜像: $ImageRef" -ForegroundColor Cyan
    Write-Host "   首次下载约 15 GB，请耐心等待..." -ForegroundColor DarkGray
    & $WslcBin pull $ImageRef
    if ($LASTEXITCODE -ne 0) {
        throw "镜像下载失败，建议在设置中切换为南京大学镜像站，或检查网络后重试。"
    }
}

function Start-ComfyCarry([string]$WslcBin, $Cfg, [switch]$ForceRecreate, [switch]$PullLatest) {
    Validate-HostMounts $Cfg

    if ($PullLatest) {
        Invoke-PullImageWithProgress $WslcBin $Cfg.image
    }

    $state = Get-ContainerState $WslcBin $Cfg.containerName
    if ($ForceRecreate -and $state -ne "NotFound") {
        Write-Host "-> 正在应用新配置（数据会保留）..." -ForegroundColor Cyan
        $rmRes = Invoke-CapturedNative $WslcBin @("rm", "-f", $Cfg.containerName)
        if ($rmRes.ExitCode -ne 0) {
            throw "移除旧容器失败: $($rmRes.Output)"
        }
        $state = "NotFound"
    }

    if ($state -eq "Running") {
        Write-Host "ComfyCarry 已在运行。" -ForegroundColor Green
        if ($Cfg.autoOpenBrowser -and [int]$Cfg.ports.dashboard -gt 0) {
            Start-Process "http://localhost:$($Cfg.ports.dashboard)"
        }
        return
    }

    if ($state -eq "Stopped") {
        Write-Host "-> 正在启动容器..." -ForegroundColor Cyan
        $startRes = Invoke-CapturedNative $WslcBin @("start", $Cfg.containerName)
        if ($startRes.ExitCode -ne 0) {
            throw "启动失败: $($startRes.Output)`n如刚更新过显卡驱动，可在菜单中修复显卡异常后再试。"
        }
        Wait-AndOpenDashboard $WslcBin $Cfg
        return
    }

    # 本地尚无该镜像时先显式执行 wslc pull 展示完整下载进度，避免 wslc run 捕获输出时黑框长时间无反应
    if (-not $PullLatest -and -not (Test-ImageExists $WslcBin $Cfg.image)) {
        Invoke-PullImageWithProgress $WslcBin $Cfg.image
    }

    if ($Cfg.workspaceVolume -and $Cfg.workspaceVolume -notmatch '^[A-Za-z]:[/\\]') {
        Ensure-NamedVolume $WslcBin $Cfg.workspaceVolume
    }

    $runArgs = Build-RunArguments $Cfg
    Write-Host "-> 正在创建并启动容器..." -ForegroundColor Cyan
    $runRes = Invoke-CapturedNative $WslcBin $runArgs
    if ($runRes.ExitCode -ne 0) {
        throw "启动失败: $($runRes.Output)`n请检查端口是否被占用、显卡驱动是否较新或挂载目录是否有效。"
    }
    Wait-AndOpenDashboard $WslcBin $Cfg
}

function Reset-WslcSession([string]$WslcBin, $Cfg, [switch]$RestartContainer) {
    $state = Get-ContainerState $WslcBin $Cfg.containerName
    if ($state -eq "Running") {
        Write-Host "-> 正在停止容器..." -ForegroundColor Cyan
        Invoke-CapturedNative $WslcBin @("stop", "-t", "2", $Cfg.containerName) | Out-Null
    }
    Write-Host "-> 正在重置容器环境..." -ForegroundColor Cyan
    # 若默认会话尚未创建或已空闲销毁，terminate 会返回非零码，属正常状态无需报错
    Invoke-QuietNative $WslcBin @("system", "session", "terminate") | Out-Null
    Start-Sleep -Seconds 1
    if ($RestartContainer) {
        Start-ComfyCarry $WslcBin $Cfg
    }
}

function Show-ConfigSummary($Cfg, [string]$State = "") {
    if ($State -ne "") {
        $stateMap = @{
            "Running"  = @{ Text = "运行中"; Color = "Green" }
            "Stopped"  = @{ Text = "已停止"; Color = "Yellow" }
            "NotFound" = @{ Text = "未创建"; Color = "DarkGray" }
        }
        $info = $stateMap[$State]
        Write-Host -NoNewline "  状态 : "
        Write-Host "$($Cfg.containerName) [$($info.Text)]" -ForegroundColor $info.Color
    }
    Write-Host "  镜像 : $($Cfg.image)"

    $bp = Format-MaskedUrl $Cfg.proxy.bootstrap
    $rp = Format-MaskedUrl $Cfg.proxy.runtime
    $proxyDesc = if (-not $bp -and -not $rp) {
        "直连"
    } elseif ($bp -eq $rp) {
        $bp
    } else {
        "启动: $(if ($bp) { $bp } else { '直连' }) | 运行: $(if ($rp) { $rp } else { '直连' })"
    }
    Write-Host "  代理 : $proxyDesc"

    $ws = Get-WslcUserSettings
    $gpuLabel = if ($Cfg.gpus -eq "all") { "开启" } else { "关闭" }
    $vmMemLabel = if ($ws.memorySize) { $ws.memorySize } else { "默认" }
    $vmDiskLabel = if ($ws.storagePath) { $ws.storagePath } else { "默认" }
    Write-Host "  资源 : GPU $gpuLabel | 内存上限 $vmMemLabel | 存储 $vmDiskLabel"

    $pList = @()
    if ([int]$Cfg.ports.dashboard -gt 0) { $pList += "面板 $($Cfg.ports.dashboard)" }
    if ([int]$Cfg.ports.comfyui -gt 0)   { $pList += "ComfyUI $($Cfg.ports.comfyui)" }
    if ([int]$Cfg.ports.jupyter -gt 0)   { $pList += "Jupyter $($Cfg.ports.jupyter)" }
    if ([int]$Cfg.ports.ssh -gt 0)       { $pList += "SSH $($Cfg.ports.ssh)" }
    foreach ($ep in @($Cfg.ports.extra)) { $pList += $ep }
    Write-Host "  端口 : $(if ($pList.Count -gt 0) { $pList -join ' | ' } else { '无' })"

    if (@($Cfg.mounts).Count -gt 0) {
        Write-Host "  挂载 :"
        for ($i = 0; $i -lt @($Cfg.mounts).Count; $i++) {
            $m = $Cfg.mounts[$i]
            Write-Host "    [$($i+1)] $($m.host) -> $($m.container)"
        }
    }

    $envTags = @()
    if ($Cfg.env.DASHBOARD_PASSWORD) { $envTags += "已设密码" }
    if ($Cfg.env.CIVITAI_TOKEN)      { $envTags += "已设 CivitAI Key" }
    if ($Cfg.env.PUBLIC_TUNNEL)      { $envTags += "公共隧道" }
    if ($Cfg.env.FORCE_UPDATE)       { $envTags += "强制更新面板" }
    foreach ($ee in @($Cfg.env.extra)) {
        $k = ($ee -split '=', 2)[0]
        $envTags += $k
    }
    if ($envTags.Count -gt 0) {
        Write-Host "  其他 : $($envTags -join ', ')"
    }
}

function Select-ImageSourceInteractive($Cfg, [switch]$InlineMode) {
    if (-not $InlineMode) {
        Write-Header "镜像源"
        Write-Host "选择下载 ComfyCarry 镜像的地址，国内网络推荐南京大学镜像站。" -ForegroundColor DarkGray
        Write-Host ""
    }
    $defaultIdx = "1"
    for ($i = 0; $i -lt $ImagePresets.Count; $i++) {
        $p = $ImagePresets[$i]
        $num = [string]($i + 1)
        $curMark = ""
        if ($Cfg.image -eq $p.Ref) {
            $defaultIdx = $num
            if (-not $InlineMode) { $curMark = " [当前]" }
        }
        Write-Host "  [$num] $($p.Name)$curMark"
        Write-Host "      $($p.Ref)" -ForegroundColor DarkGray
    }
    $isCustom = (@($ImagePresets | Where-Object { $_.Ref -eq $Cfg.image }).Count -eq 0)
    if ($isCustom) {
        $defaultIdx = "4"
        Write-Host "  [4] 自定义地址 [当前: $($Cfg.image)]"
    } else {
        Write-Host "  [4] 自定义地址"
    }
    Write-Host ""

    $sel = Read-Default "选择序号" $defaultIdx
    $idx = 0
    if ([int]::TryParse($sel, [ref]$idx) -and $idx -ge 1 -and $idx -le $ImagePresets.Count) {
        $Cfg.image = $ImagePresets[$idx - 1].Ref
    } elseif ($sel -eq "4") {
        $customImg = Read-Default "输入完整镜像地址" $Cfg.image
        if (-not [string]::IsNullOrWhiteSpace($customImg)) {
            $Cfg.image = $customImg.Trim()
        }
    } else {
        Write-Host "输入无效，已保持原设置。" -ForegroundColor Yellow
    }

    if (-not $InlineMode) {
        Save-Config $Cfg
        Write-Host "已保存。" -ForegroundColor Green
        Start-Sleep -Seconds 1
    }
}

function Configure-ProxiesInteractive($Cfg, [switch]$InlineMode) {
    if (-not $InlineMode) {
        Write-Header "网络代理"
        Write-Host "直接填本机代理的 HTTP/混合端口（如 7890），直连或已开 TUN 模式直接回车。" -ForegroundColor DarkGray
        Write-Host ""
    }

    $prevBootstrap = [string]$Cfg.proxy.bootstrap
    Write-Host "1. 启动更新代理（首次启动下载面板用）" -ForegroundColor White
    $bootVal = Read-ProxySetting "  端口或地址" $prevBootstrap $true
    $Cfg.proxy.bootstrap = $bootVal

    Write-Host ""
    Write-Host "2. 运行期代理（下载模型和插件用）" -ForegroundColor White
    $wasFollowingBootstrap = ([string]$Cfg.proxy.runtime -eq $prevBootstrap)
    $defaultRuntime = if ($wasFollowingBootstrap) {
        $Cfg.proxy.bootstrap
    } else {
        [string]$Cfg.proxy.runtime
    }
    $runVal = Read-ProxySetting "  端口或地址" $defaultRuntime $true
    $Cfg.proxy.runtime = $runVal

    if (-not $InlineMode) {
        Save-Config $Cfg
        Write-Host ""
        Write-Host "代理设置已保存。" -ForegroundColor Green
        Start-Sleep -Seconds 1
    }
}

function Edit-WslcVmSettingsInteractive([string]$WslcBin, $Cfg, [switch]$InlineMode) {
    if (-not $InlineMode) {
        Write-Header "存储位置与内存上限"
        Write-Host "决定镜像和工作数据的存放盘，以及容器最多能用多少内存。" -ForegroundColor DarkGray
        Write-Host ""
    }
    $cur = Get-WslcUserSettings
    $ramGb = Get-HostMemoryTotalGb
    $recMemGb = [math]::Max(8, [int][math]::Floor($ramGb * 0.75))
    $cFree = Get-DriveFreeGb "C:\"
    $sessionExists = Test-WslcDefaultSessionStorageExists

    Write-Host "物理内存: ${ramGb} GB（默认分配一半，跑大模型建议调至 ${recMemGb}GB）" -ForegroundColor Gray
    if ($cFree -ge 0) {
        Write-Host "C 盘剩余: ${cFree} GB（建议预留 30GB 以上空间）" -ForegroundColor Gray
    }
    if ($sessionExists) {
        Write-Host "注意：修改存储位置后不会迁移旧数据，新目录将从头开始。" -ForegroundColor Yellow
    }
    Write-Host ""

    $curPathDisplay = if ($cur.storagePath) { $cur.storagePath } else { "default" }
    Write-Host "1. 存储位置（如 D:\wslc，输入 ? 选文件夹，输入 default 恢复默认）" -ForegroundColor White
    $newPath = $cur.storagePath
    while ($true) {
        $rawP = Read-Default "  存储目录" $curPathDisplay
        if ($rawP -eq "?") {
            $picked = Select-WindowsFolder "选择存储目录"
            if ([string]::IsNullOrWhiteSpace($picked)) { continue }
            $rawP = $picked
        }
        if ($rawP -eq "default" -or $rawP -eq "-") {
            $newPath = ""
            break
        }
        $cleanP = $rawP.Trim().Trim('"', "'").Replace('/', '\')
        if ($cleanP -notmatch '^[A-Za-z]:\\') {
            Write-Host "  ! 请输入带盘符的完整路径（如 D:\wslc），或输入 default。" -ForegroundColor Yellow
            continue
        }
        if ($cleanP -notmatch '^[A-Za-z]:\\$') {
            $cleanP = $cleanP.TrimEnd('\')
        }
        if (-not (Test-Path -LiteralPath $cleanP)) {
            if (Read-YesNo "  目录 '$cleanP' 不存在，是否创建？" $true) {
                New-Item -ItemType Directory -Path $cleanP -Force | Out-Null
            } else {
                continue
            }
        }
        $newPath = $cleanP
        break
    }

    Write-Host ""
    $curMemDisplay = if ($cur.memorySize) { $cur.memorySize } else { "${recMemGb}GB" }
    Write-Host "2. 内存上限（如 ${recMemGb}GB，输入 default 恢复默认）" -ForegroundColor White
    $newMem = $cur.memorySize
    while ($true) {
        $rawM = Read-Default "  内存上限" $curMemDisplay
        if ($rawM -eq "default" -or $rawM -eq "-") {
            $newMem = ""
            break
        }
        if ($rawM -match '^(\d+)\s*(G|GB|M|MB)$') {
            $num = [int]$Matches[1]
            $unit = if ($Matches[2].StartsWith("G", [System.StringComparison]::OrdinalIgnoreCase)) { "GB" } else { "MB" }
            if ($num -gt 0) {
                $newMem = "${num}${unit}"
                break
            }
        }
        Write-Host "  ! 格式不对，请输入如 16GB、24GB，或 default。" -ForegroundColor Yellow
    }

    $changed = ($newPath -ne $cur.storagePath) -or ($newMem -ne $cur.memorySize)
    if (-not $changed) {
        if (-not $InlineMode) {
            Write-Host "未作修改。" -ForegroundColor Gray
            Start-Sleep -Seconds 1
        }
        return
    }

    Save-WslcUserSettings $newMem $newPath
    Write-Host "设置已保存。" -ForegroundColor Green

    if (-not $InlineMode -and $WslcBin) {
        if (Read-YesNo "需重置容器环境才能生效，立即重置？" $true) {
            $wasRunning = ((Get-ContainerState $WslcBin $Cfg.containerName) -eq "Running")
            Reset-WslcSession $WslcBin $Cfg -RestartContainer:$wasRunning
            if ($wasRunning) { Pause-Wait }
        }
    } elseif ($InlineMode -and $WslcBin) {
        Invoke-QuietNative $WslcBin @("system", "session", "terminate") | Out-Null
    }
}

function Edit-PortsMenu($Cfg, [switch]$InlineMode) {
    if (-not $InlineMode) {
        Write-Header "端口设置"
        Write-Host "设置各服务的本地访问端口，输入 0 可关闭对应端口。" -ForegroundColor DarkGray
        Write-Host ""
    }
    foreach ($item in @(
        @{ Key = "dashboard"; Name = "管理面板端口"; Desc = "ComfyCarry 网页控制面板" },
        @{ Key = "comfyui";   Name = "ComfyUI 端口"; Desc = "AI 绘图主界面" },
        @{ Key = "jupyter";   Name = "Jupyter 端口"; Desc = "在线文件与终端" },
        @{ Key = "ssh";       Name = "SSH 端口    "; Desc = "远程命令行连接" }
    )) {
        $inputVal = Read-Default $item.Name ([string]$Cfg.ports[$item.Key]) "" $item.Desc
        $parsed = 0
        if ([int]::TryParse($inputVal, [ref]$parsed) -and $parsed -ge 0 -and $parsed -le 65535) {
            $Cfg.ports[$item.Key] = $parsed
        } else {
            Write-Host "端口 '$inputVal' 无效，已保留原值 $($Cfg.ports[$item.Key])" -ForegroundColor Yellow
        }
    }

    if (-not $InlineMode) {
        $currentExtra = (@($Cfg.ports.extra) -join ",")
        Write-Host ""
        $extraVal = Read-Default "其他端口映射" $currentExtra "如 8899:8899，逗号分隔，- 清空"
        if ($extraVal -eq "-") {
            $Cfg.ports.extra = @()
        } elseif ($extraVal -ne $currentExtra) {
            $Cfg.ports.extra = ConvertTo-StringList ($extraVal -split ',')
        }
        Save-Config $Cfg
        Write-Host "端口设置已保存。" -ForegroundColor Green
        Start-Sleep -Seconds 1
    }
}

function Add-MountInteractive($Cfg, [switch]$InlineMode) {
    Write-Host ""
    Write-Host "选择挂载目标：" -ForegroundColor Cyan
    Write-Host "  [1] 全部模型目录"
    Write-Host "  [2] 大模型目录 (checkpoints)"
    Write-Host "  [3] LoRA 目录 (loras)"
    Write-Host "  [4] 输出图片目录 (output)"
    Write-Host "  [5] 输入图片目录 (input)"
    Write-Host "  [6] 自定义容器路径"
    Write-Host "  [0] 取消"
    $choice = Read-Default "选择序号" "1"
    $targetMap = @{
        "1" = "/workspace/ComfyUI/models"
        "2" = "/workspace/ComfyUI/models/checkpoints"
        "3" = "/workspace/ComfyUI/models/loras"
        "4" = "/workspace/ComfyUI/output"
        "5" = "/workspace/ComfyUI/input"
    }
    if ($choice -eq "0") { return }
    $containerPath = ""
    if ($targetMap.ContainsKey($choice)) {
        $containerPath = $targetMap[$choice]
    } elseif ($choice -eq "6") {
        $containerPath = Read-Host "输入容器内路径（如 /mnt/shared，不可填 /workspace）"
        if ([string]::IsNullOrWhiteSpace($containerPath)) { return }
        $containerPath = Format-ContainerPath $containerPath
        if ($containerPath -eq "/workspace") {
            Write-Host "不能直接挂载到 /workspace；如需移出 C 盘，请在设置中修改存储位置。" -ForegroundColor Yellow
            Start-Sleep -Seconds 2
            return
        }
    } else {
        Write-Host "无效选项。" -ForegroundColor Yellow
        return
    }

    Write-Host ""
    $rawHost = Read-Host "输入本地文件夹路径（如 D:\models，输入 ? 选文件夹）"
    if ($rawHost.Trim() -eq "?") {
        $rawHost = Select-WindowsFolder "选择本地文件夹"
    }
    if ([string]::IsNullOrWhiteSpace($rawHost)) {
        Write-Host "已取消。" -ForegroundColor Yellow
        return
    }

    $hostFormatted = Format-WslcHostPath $rawHost
    $winCheck = $hostFormatted.Replace('/', '\')
    if (-not (Test-Path -LiteralPath $winCheck)) {
        if (Read-YesNo "文件夹 '$winCheck' 不存在，是否创建？" $true) {
            New-Item -ItemType Directory -Path $winCheck -Force | Out-Null
        }
    }

    $updated = @()
    foreach ($existing in @($Cfg.mounts)) {
        if ($existing.container -ne $containerPath) {
            $updated += $existing
        }
    }
    $updated += [ordered]@{
        host      = $hostFormatted
        container = $containerPath
    }
    $Cfg.mounts = @($updated)
    if (-not $InlineMode) {
        Save-Config $Cfg
    }
    Write-Host "已添加: $hostFormatted -> $containerPath" -ForegroundColor Green
    if (-not $InlineMode) {
        Start-Sleep -Seconds 1
    }
}

function Edit-MountsMenu($Cfg) {
    while ($true) {
        Write-Header "本地目录挂载"
        if (@($Cfg.mounts).Count -eq 0) {
            Write-Host "  暂无挂载目录。" -ForegroundColor DarkGray
        } else {
            for ($i = 0; $i -lt @($Cfg.mounts).Count; $i++) {
                $m = $Cfg.mounts[$i]
                Write-Host "  [$($i+1)] $($m.host) -> $($m.container)"
            }
        }
        Write-Host ""
        Write-Host "  [A] 添加挂载"
        if (@($Cfg.mounts).Count -gt 0) {
            Write-Host "  [D] 删除挂载"
            Write-Host "  [C] 清空全部"
        }
        Write-Host "  [0] 返回"
        Write-Host ""
        $op = (Read-Default "选择操作" "0").ToUpper()
        switch ($op) {
            "A" { Add-MountInteractive $Cfg }
            "D" {
                $idxStr = Read-Host "输入要删除的序号 (1~$(@($Cfg.mounts).Count))"
                $idx = 0
                if ([int]::TryParse($idxStr, [ref]$idx) -and $idx -ge 1 -and $idx -le @($Cfg.mounts).Count) {
                    $newList = @()
                    for ($j = 0; $j -lt @($Cfg.mounts).Count; $j++) {
                        if ($j -ne ($idx - 1)) { $newList += $Cfg.mounts[$j] }
                    }
                    $Cfg.mounts = @($newList)
                    Save-Config $Cfg
                }
            }
            "C" {
                if (Read-YesNo "确认清空所有挂载？" $false) {
                    $Cfg.mounts = @()
                    Save-Config $Cfg
                }
            }
            "0" { return }
        }
    }
}

function Edit-EnvAndRuntimeMenu($Cfg) {
    Write-Header "高级设置"
    Write-Host "直接回车保持不变，输入 - 清空" -ForegroundColor Gray
    Write-Host ""

    $newName = Read-Default "容器名称" $Cfg.containerName
    if (-not [string]::IsNullOrWhiteSpace($newName)) { $Cfg.containerName = $newName }

    $newVol = Read-Default "工作区数据卷名称" $Cfg.workspaceVolume
    if ($newVol -match '^[A-Za-z]:[/\\]') {
        Write-Host "数据卷不支持填本地路径，已保留原值；如需更换存储盘请在设置中修改存储位置。" -ForegroundColor Yellow
    } elseif ($newVol -eq "-" -or [string]::IsNullOrWhiteSpace($newVol)) {
        Write-Host "工作区数据卷不能为空，已保留原值（否则更新或重建容器时数据会丢失）。" -ForegroundColor Yellow
    } else {
        $Cfg.workspaceVolume = $newVol
    }

    $useGpu = Read-YesNo "开启显卡加速？" ($Cfg.gpus -eq "all")
    $Cfg.gpus = if ($useGpu) { "all" } else { "" }

    $newShm = Read-Default "共享内存大小（如 4G / 8G）" $Cfg.shmSize
    $Cfg.shmSize = if ($newShm -eq "-") { "" } else { Normalize-ShmSize $newShm }

    $Cfg.autoOpenBrowser = Read-YesNo "启动后自动打开浏览器？" ([bool]$Cfg.autoOpenBrowser)

    Write-Host ""
    foreach ($item in @(
        @{ Key = "DASHBOARD_PASSWORD"; Name = "面板登录密码" },
        @{ Key = "CIVITAI_TOKEN";      Name = "CivitAI API Key" },
        @{ Key = "PUBLIC_TUNNEL";      Name = "启用公共访问隧道（填 true 开启）" },
        @{ Key = "FORCE_UPDATE";       Name = "每次启动强制更新面板（填 true 开启）" }
    )) {
        $cur = [string]$Cfg.env[$item.Key]
        $val = Read-Default $item.Name $cur
        $Cfg.env[$item.Key] = if ($val -eq "-") { "" } else { $val }
    }

    $curExtra = (@($Cfg.env.extra) -join ";")
    Write-Host ""
    $extraInput = Read-Default "自定义环境变量（KEY=VALUE，分号分隔）" $curExtra
    if ($extraInput -eq "-") {
        $Cfg.env.extra = @()
    } elseif ($extraInput -ne $curExtra) {
        $Cfg.env.extra = ConvertTo-StringList ($extraInput -split ';')
    }

    Save-Config $Cfg
    Write-Host "设置已保存。" -ForegroundColor Green
    Start-Sleep -Seconds 1
}

function Run-FirstTimeWizard([string]$WslcBin, $Cfg) {
    while ($true) {
        Write-Header
        Write-Host "=== 1/6 镜像源 ===" -ForegroundColor Cyan
        Write-Host "选择下载 ComfyCarry 镜像的地址，国内网络推荐南京大学镜像站。" -ForegroundColor DarkGray
        Write-Host ""
        Select-ImageSourceInteractive $Cfg -InlineMode

        Write-Header
        Write-Host "=== 2/6 网络代理 ===" -ForegroundColor Cyan
        Write-Host "本机开有代理软件时直接填 HTTP/混合端口（如 7890），直连或 TUN 模式直接回车。" -ForegroundColor DarkGray
        Write-Host ""
        Configure-ProxiesInteractive $Cfg -InlineMode

        Write-Header
        Write-Host "=== 3/6 存储位置与内存 ===" -ForegroundColor Cyan
        Write-Host "决定镜像和数据的存放盘，以及容器最多能用多少内存。" -ForegroundColor DarkGray
        Write-Host ""
        $cFree = Get-DriveFreeGb "C:\"
        $ramGb = Get-HostMemoryTotalGb
        $lowCDrive = ($cFree -ge 0 -and $cFree -lt 60)
        if ($lowCDrive) {
            Write-Host "C 盘仅剩 ${cFree} GB，建议将存储位置改到其他盘。" -ForegroundColor Yellow
        } else {
            $cText = if ($cFree -ge 0) { "C 盘剩余 ${cFree} GB，" } else { "" }
            Write-Host "${cText}物理内存 ${ramGb} GB。" -ForegroundColor Gray
        }
        if (Read-YesNo "需要修改存储位置或内存上限？" $lowCDrive) {
            Write-Host ""
            Edit-WslcVmSettingsInteractive $WslcBin $Cfg -InlineMode
        }

        Write-Header
        Write-Host "=== 4/6 服务端口 ===" -ForegroundColor Cyan
        Write-Host "设置各服务的本地访问端口，输入 0 可关闭对应端口。" -ForegroundColor DarkGray
        Write-Host ""
        Edit-PortsMenu $Cfg -InlineMode

        Write-Header
        Write-Host "=== 5/6 本地目录挂载 ===" -ForegroundColor Cyan
        Write-Host "把本机的模型或图片文件夹共享给 ComfyUI，不需要可直接回车跳过。" -ForegroundColor DarkGray
        Write-Host ""
        if (Read-YesNo "挂载本地文件夹？" $false) {
            do {
                Add-MountInteractive $Cfg -InlineMode
                Write-Host ""
            } while (Read-YesNo "继续添加其他文件夹？" $false)
        }

        Write-Header
        Write-Host "=== 6/6 面板密码 ===" -ForegroundColor Cyan
        Write-Host "为管理面板设置初始登录密码，留空则稍后在网页中设置。" -ForegroundColor DarkGray
        Write-Host ""
        $pwd = Read-Default "面板登录密码" ([string]$Cfg.env.DASHBOARD_PASSWORD) "回车跳过"
        $Cfg.env.DASHBOARD_PASSWORD = if ($pwd -eq "-") { "" } else { $pwd.Trim() }

        Write-Header "确认配置"
        Show-ConfigSummary $Cfg
        Write-Host ""
        Write-Host "------------------------------------------------------------" -ForegroundColor DarkGray
        Write-Host "  [1] 确认并启动"
        Write-Host "  [2] 重新设置"
        Write-Host "  [0] 取消退出"
        Write-Host ""
        $confirm = Read-Default "请选择" "1"
        if ($confirm -eq "2") { continue }
        if ($confirm -eq "0") { exit 0 }

        Save-Config $Cfg
        Write-Host ""
        Write-Host "配置已保存，正在启动..." -ForegroundColor Green
        Start-Sleep -Seconds 1
        return
    }
}

function Edit-AllConfigMenu([string]$WslcBin, $Cfg) {
    $beforeSig = Get-ConfigSignature $Cfg
    while ($true) {
        Write-Header "设置"
        Show-ConfigSummary $Cfg
        Write-Host ""
        Write-Host "  [1] 镜像源"
        Write-Host "  [2] 网络代理"
        Write-Host "  [3] 端口"
        Write-Host "  [4] 本地目录挂载"
        Write-Host "  [5] 高级设置（密码 / 显卡 / 环境变量）"
        Write-Host "  [6] 存储位置与内存上限"
        Write-Host "  [7] 手动编辑配置文件"
        Write-Host "  [0] 返回"
        Write-Host ""
        $c = Read-Default "请选择" "0"
        switch ($c) {
            "1" { Select-ImageSourceInteractive $Cfg }
            "2" { Configure-ProxiesInteractive $Cfg }
            "3" { Edit-PortsMenu $Cfg }
            "4" { Edit-MountsMenu $Cfg }
            "5" { Edit-EnvAndRuntimeMenu $Cfg }
            "6" { Edit-WslcVmSettingsInteractive $WslcBin $Cfg }
            "7" {
                Save-Config $Cfg
                Start-Process "notepad.exe" -ArgumentList "`"$ConfigPath`"" -Wait
                $reloaded = Load-Config
                foreach ($k in @($reloaded.Keys)) { $Cfg[$k] = $reloaded[$k] }
            }
            "0" {
                $afterSig = Get-ConfigSignature $Cfg
                $state = Get-ContainerState $WslcBin $Cfg.containerName
                if ($beforeSig -ne $afterSig -and $state -ne "NotFound") {
                    Write-Host ""
                    Write-Host "配置已修改，需要重建容器才会生效（数据不会丢失）。" -ForegroundColor Yellow
                    if (Read-YesNo "立即应用并重启？" $true) {
                        Start-ComfyCarry $WslcBin $Cfg -ForceRecreate
                        Pause-Wait
                    }
                }
                return
            }
        }
    }
}

function Show-MainMenu([string]$WslcBin, $Cfg) {
    while ($true) {
        $state = Get-ContainerState $WslcBin $Cfg.containerName
        Write-Header
        Show-ConfigSummary $Cfg $state
        Write-Host ""
        Write-Host "------------------------------------------------------------" -ForegroundColor DarkGray
        if ($state -eq "Running") {
            Write-Host "  [1] 打开网页"
            Write-Host "  [2] 查看实时日志"
            Write-Host "  [3] 修改设置"
            Write-Host "  [4] 重启"
            Write-Host "  [5] 停止"
            Write-Host "  [6] 更新镜像并重启"
            Write-Host "  [7] 修复显卡识别异常"
        } else {
            Write-Host "  [1] 启动"
            Write-Host "  [2] 查看日志"
            Write-Host "  [3] 修改设置"
            if ($state -eq "Stopped") {
                Write-Host "  [4] 应用设置并重建启动"
            }
            Write-Host "  [6] 更新镜像并启动"
            Write-Host "  [7] 修复显卡识别异常"
        }
        Write-Host "  [0] 退出"
        Write-Host ""

        $sel = Read-Default "请选择" "1"
        try {
            switch ($sel) {
                "1" {
                    if ($state -eq "Running") {
                        Write-Host ""
                        Write-Host "  [1] 管理面板 (http://localhost:$($Cfg.ports.dashboard))"
                        Write-Host "  [2] ComfyUI  (http://localhost:$($Cfg.ports.comfyui))"
                        Write-Host "  [3] Jupyter  (http://localhost:$($Cfg.ports.jupyter))"
                        $target = Read-Default "打开哪个页面" "1"
                        $port = switch ($target) {
                            "2" { [int]$Cfg.ports.comfyui }
                            "3" { [int]$Cfg.ports.jupyter }
                            default { [int]$Cfg.ports.dashboard }
                        }
                        if ($port -gt 0) { Start-Process "http://localhost:$port" }
                        else { Write-Host "该端口已关闭。" -ForegroundColor Yellow; Start-Sleep -Seconds 1 }
                    } else {
                        Start-ComfyCarry $WslcBin $Cfg
                        Pause-Wait
                    }
                }
                "2" {
                    if ($state -eq "NotFound") {
                        Write-Host "容器尚未创建，暂无日志。" -ForegroundColor Yellow
                        Start-Sleep -Seconds 1
                    } else {
                        Watch-ContainerLogs $WslcBin $Cfg.containerName ($state -eq "Running")
                        Pause-Wait
                    }
                }
                "3" { Edit-AllConfigMenu $WslcBin $Cfg }
                "4" {
                    if ($state -eq "Running") {
                        Write-Host "-> 正在重启..." -ForegroundColor Cyan
                        $res = Invoke-CapturedNative $WslcBin @("restart", "-t", "2", $Cfg.containerName)
                        if ($res.ExitCode -ne 0) {
                            throw "重启失败: $($res.Output)"
                        }
                        Wait-AndOpenDashboard $WslcBin $Cfg
                        Pause-Wait
                    } elseif ($state -eq "Stopped") {
                        Start-ComfyCarry $WslcBin $Cfg -ForceRecreate
                        Pause-Wait
                    }
                }
                "5" {
                    if ($state -eq "Running") {
                        Write-Host "-> 正在停止..." -ForegroundColor Cyan
                        $res = Invoke-CapturedNative $WslcBin @("stop", "-t", "2", $Cfg.containerName)
                        if ($res.ExitCode -ne 0) {
                            throw "停止失败: $($res.Output)"
                        }
                        Write-Host "已停止。" -ForegroundColor Green
                        Start-Sleep -Seconds 1
                    }
                }
                "6" {
                    Start-ComfyCarry $WslcBin $Cfg -ForceRecreate -PullLatest
                    Pause-Wait
                }
                "7" {
                    Write-Host "将重置容器环境以重新加载显卡驱动。" -ForegroundColor Yellow
                    if (Read-YesNo "确认继续？" $true) {
                        Reset-WslcSession $WslcBin $Cfg -RestartContainer
                        Pause-Wait
                    }
                }
                "0" { return }
            }
        } catch {
            Write-Host ""
            Write-Host "操作失败: $($_.Exception.Message)" -ForegroundColor Red
            Pause-Wait
        }
    }
}

if ($Action.ToLower() -in @("help", "-h", "--help", "/?")) {
    Write-Host "可用命令: start | stop | restart | recreate | update | logs | proxy | config | menu" -ForegroundColor Cyan
    exit 0
}

$WslcBin = Ensure-WslcReady
$IsFirstRun = -not (Test-Path -LiteralPath $ConfigPath)
$Cfg = Load-Config

if (-not [string]::IsNullOrWhiteSpace($Action)) {
    switch ($Action.ToLower()) {
        "start"    { Show-PreFlightWarnings $Cfg; Start-ComfyCarry $WslcBin $Cfg; exit 0 }
        "stop"     { & $WslcBin stop -t 2 $Cfg.containerName; exit $LASTEXITCODE }
        "restart"  {
            & $WslcBin restart -t 2 $Cfg.containerName
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            Wait-AndOpenDashboard $WslcBin $Cfg
            exit 0
        }
        "recreate" { Show-PreFlightWarnings $Cfg; Start-ComfyCarry $WslcBin $Cfg -ForceRecreate; exit 0 }
        "update"   { Show-PreFlightWarnings $Cfg; Start-ComfyCarry $WslcBin $Cfg -ForceRecreate -PullLatest; exit 0 }
        "logs"     { & $WslcBin logs -f --tail 100 $Cfg.containerName; exit $LASTEXITCODE }
        "proxy"    { Configure-ProxiesInteractive $Cfg; exit 0 }
        "config"   { Edit-AllConfigMenu $WslcBin $Cfg; exit 0 }
        "menu"     { Show-MainMenu $WslcBin $Cfg; exit 0 }
        default    { Write-Host "未知命令 '$Action'，可用命令: start | stop | restart | recreate | update | logs | proxy | config | menu" -ForegroundColor Yellow; exit 1 }
    }
}

Show-PreFlightWarnings $Cfg

if ($IsFirstRun) {
    Run-FirstTimeWizard $WslcBin $Cfg
    try {
        Start-ComfyCarry $WslcBin $Cfg
        Start-Sleep -Seconds 1
    } catch {
        Write-Host ""
        Write-Host "启动失败: $($_.Exception.Message)" -ForegroundColor Red
        Pause-Wait "按回车进入菜单检查设置..."
    }
    Show-MainMenu $WslcBin $Cfg
    exit 0
}

$CurrentState = Get-ContainerState $WslcBin $Cfg.containerName
if ($CurrentState -eq "Running") {
    Show-MainMenu $WslcBin $Cfg
    exit 0
}

Write-Header
Show-ConfigSummary $Cfg $CurrentState
Write-Host ""
Write-Host "3 秒后自动启动... 按 Enter 立即启动，按 M 进入菜单" -ForegroundColor Cyan

$enterMenu = $false
if (Test-ConsoleInteractive) {
    for ($t = 30; $t -gt 0; $t--) {
        if ([Console]::KeyAvailable) {
            $k = [Console]::ReadKey($true)
            if ($k.Key -eq [ConsoleKey]::Enter) { break }
            if ($k.Key -eq [ConsoleKey]::M) { $enterMenu = $true; break }
        }
        Start-Sleep -Milliseconds 100
    }
}

if ($enterMenu) {
    Show-MainMenu $WslcBin $Cfg
    exit 0
}

Write-Host ""
try {
    Start-ComfyCarry $WslcBin $Cfg
    Start-Sleep -Seconds 1
} catch {
    Write-Host ""
    Write-Host "启动失败: $($_.Exception.Message)" -ForegroundColor Red
    Pause-Wait "按回车进入菜单..."
}
Show-MainMenu $WslcBin $Cfg
