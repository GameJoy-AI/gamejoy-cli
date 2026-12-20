# GameJoy.AI CLI 一键安装脚本（Windows PowerShell）
# 用法：irm https://gamejoy.ai/cli/install.ps1 | iex

$ErrorActionPreference = "Stop"

$DistUrl = if ($env:GAMEJOY_CLI_DIST_URL) { $env:GAMEJOY_CLI_DIST_URL.TrimEnd("/") } else { "https://gamejoy.ai/cli" }
$GithubRepo = if ($env:GAMEJOY_CLI_GITHUB_REPO) { $env:GAMEJOY_CLI_GITHUB_REPO } else { "GameJoy-AI/gamejoy-cli" }
$InstallRoot = if ($env:GAMEJOY_CLI_HOME) { $env:GAMEJOY_CLI_HOME } else { Join-Path $env:LOCALAPPDATA "GameJoy" }
$BinDir = Join-Path $InstallRoot "bin"
$ForceBinary = ($env:GAMEJOY_CLI_INSTALL_MODE -eq "binary")

New-Item -ItemType Directory -Force -Path $InstallRoot | Out-Null
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

function Test-NodeReady {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) { return $false }
  try {
    $major = [int](& node -p 'process.versions.node.split(".")[0]')
    return ($major -ge 18)
  } catch {
    return $false
  }
}

$TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("gamejoy-cli-" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $TmpDir | Out-Null

try {
  if ((-not $ForceBinary) -and (Test-NodeReady)) {
    Write-Host "[GameJoy CLI] 检测到本机 Node.js >= 18，正在下载轻量安装包（~30KB）..."
    $TgzPath = Join-Path $TmpDir "latest.tgz"
    Invoke-WebRequest -UseBasicParsing -Uri "$DistUrl/latest.tgz" -OutFile $TgzPath

    $CliAppDir = Join-Path $InstallRoot "cli"
    if (Test-Path $CliAppDir) { Remove-Item -Recurse -Force $CliAppDir }
    New-Item -ItemType Directory -Force -Path $CliAppDir | Out-Null
    tar -xzf $TgzPath --strip-components=1 -C $CliAppDir

    $EntryJs = Join-Path $CliAppDir "dist\cli.js"
    $CmdContent = "@echo off`r`nnode `"$EntryJs`" %*`r`n"
    Set-Content -Path (Join-Path $BinDir "gamejoy.cmd") -Value $CmdContent -Encoding ASCII
    Set-Content -Path (Join-Path $BinDir "gj.cmd") -Value $CmdContent -Encoding ASCII
    Write-Host "[GameJoy CLI] 安装完成（轻量 Node 模式）：$BinDir"
  } else {
    Write-Host "[GameJoy CLI] 正在下载 Windows 免 Node.js 单文件程序..."
    $ZipPath = Join-Path $TmpDir "gamejoy-windows-x64.zip"
    $PrimaryUrl = "$DistUrl/releases/gamejoy-windows-x64.zip"
    $FallbackUrl = "https://github.com/$GithubRepo/releases/latest/download/gamejoy-windows-x64.zip"
    try {
      Invoke-WebRequest -UseBasicParsing -Uri $PrimaryUrl -OutFile $ZipPath
    } catch {
      Write-Host "[GameJoy CLI] 主站镜像暂不可用，尝试回退到 GitHub Releases..."
      Invoke-WebRequest -UseBasicParsing -Uri $FallbackUrl -OutFile $ZipPath
    }
    Expand-Archive -Force -Path $ZipPath -DestinationPath $BinDir
    Copy-Item -Force -Path (Join-Path $BinDir "gamejoy.exe") -Destination (Join-Path $BinDir "gj.exe")
    Write-Host "[GameJoy CLI] 安装完成（独立单文件模式）：$BinDir\gamejoy.exe"
  }

  $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not $UserPath) { $UserPath = "" }
  if ($UserPath -notlike "*$BinDir*") {
    $NewPath = if ($UserPath) { "$UserPath;$BinDir" } else { $BinDir }
    [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
    $env:Path = "$env:Path;$BinDir"
    Write-Host "[GameJoy CLI] 已自动将 $BinDir 加入当前用户 PATH（如新终端未生效请重开窗口）。"
  }

  Write-Host ""
  Write-Host "快速开始："
  Write-Host "  1. 浏览器一键登录：  gamejoy auth login"
  Write-Host "  2. 安装智能体 Skill：gamejoy skill install"
  Write-Host "  3. 查看可用命令：    gamejoy --help"
} finally {
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $TmpDir
}
