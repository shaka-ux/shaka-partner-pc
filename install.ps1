# ─────────────────────────────────────────────────────────────────────────────
# 샤카 파트너즈 PC 자동 올리기 — 설치 (Windows PowerShell)
#   1줄: irm https://raw.githubusercontent.com/shaka-ux/shaka-partner-pc/main/install.ps1 -OutFile "$env:TEMP\shaka-pc.ps1"; powershell -ExecutionPolicy Bypass -File "$env:TEMP\shaka-pc.ps1" -Code SHAKA-XXXX -Engine chatgpt
#
#   · Node 20 이상이 없으면 %LOCALAPPDATA%\ShakaPartnerPC\node 에 LTS 를 내려받는다(관리자 권한 0).
#   · 이어서 pair -Code … -Engine … 로 계정을 연결한다(열쇠는 config.json · 내 계정만 읽기).
#   · 비밀번호를 묻지 않는다. 로그인은 다음 단계(login)에서 열리는 크롬 창에서 직접 한다.
# ─────────────────────────────────────────────────────────────────────────────
param(
  [string]$Code = "",
  [string]$Engine = "chatgpt",
  [string]$Server = "https://partner.shaka.kr",
  [string]$Ref = "main"
)
$ErrorActionPreference = "Stop"
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

function Fail([string]$Message) { Write-Host "✗ $Message" -ForegroundColor Red; exit 1 }

if ($Engine -notin @("chatgpt", "claude", "manus", "grok")) {
  Fail "-Engine 은 chatgpt · claude · manus · grok 중 하나여야 해요."
}
if ($Code -ne "" -and $Code -notmatch '^SHAKA-[0-9A-Za-z]{4}$') {
  Fail "코드 모양이 달라요(예: SHAKA-7K2M). PC 화면에서 [설치 명령 1줄 복사]를 다시 눌러 주세요."
}

$Repo = "shaka-ux/shaka-partner-pc"
$NodeLts = "v22.11.0"
$BaseDir = Join-Path $env:LOCALAPPDATA "ShakaPartnerPC"
$AppDir = Join-Path $BaseDir "app"
$NodeDir = Join-Path $BaseDir "node"
New-Item -ItemType Directory -Force -Path $BaseDir | Out-Null

function Get-NodeMajor([string]$Path) {
  try { return [int](& $Path -p 'process.versions.node.split(".")[0]') } catch { return 0 }
}

$NodeExe = $null
$cmd = Get-Command node -ErrorAction SilentlyContinue
if ($cmd -and (Get-NodeMajor $cmd.Source) -ge 20) { $NodeExe = $cmd.Source }
$localNode = Join-Path $NodeDir "node.exe"
if (-not $NodeExe -and (Test-Path $localNode) -and (Get-NodeMajor $localNode) -ge 20) { $NodeExe = $localNode }

if (-not $NodeExe) {
  Write-Host "· Node 20 이상이 없어서 $NodeDir 에 준비할게요 (관리자 권한 필요 없음)…"
  $pkg = "node-$NodeLts-win-x64.zip"
  $url = "https://nodejs.org/dist/$NodeLts/$pkg"
  $tmp = Join-Path $env:TEMP ("shaka-pc-node-" + [Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    Invoke-WebRequest -Uri $url -OutFile (Join-Path $tmp $pkg) -UseBasicParsing
    Expand-Archive -Path (Join-Path $tmp $pkg) -DestinationPath $tmp -Force
    $inner = Get-ChildItem -Path $tmp -Directory | Select-Object -First 1
    if (Test-Path $NodeDir) { Remove-Item -Recurse -Force $NodeDir }
    Move-Item -Path $inner.FullName -Destination $NodeDir
  } catch {
    Fail "Node 를 내려받지 못했어요. nodejs.org 에서 Node 20+ 를 설치한 뒤 다시 실행해 주세요."
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
  $NodeExe = $localNode
  if ((Get-NodeMajor $NodeExe) -lt 20) { Fail "Node 준비에 실패했어요. nodejs.org 에서 설치해 주세요." }
}
Write-Host "· Node $(& $NodeExe -v) 사용"

Write-Host "· 샤카 파트너즈 PC 자동 올리기 코드를 받는 중…"
$tmpApp = Join-Path $env:TEMP ("shaka-pc-app-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $tmpApp | Out-Null
try {
  $zip = Join-Path $tmpApp "app.zip"
  Invoke-WebRequest -Uri "https://github.com/$Repo/archive/refs/heads/$Ref.zip" -OutFile $zip -UseBasicParsing
  Expand-Archive -Path $zip -DestinationPath $tmpApp -Force
  $src = Get-ChildItem -Path $tmpApp -Directory | Select-Object -First 1
  if (Test-Path $AppDir) { Remove-Item -Recurse -Force $AppDir }
  New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
  Copy-Item -Path (Join-Path $src.FullName "*") -Destination $AppDir -Recurse -Force
} catch {
  Fail "코드를 내려받지 못했어요. https://github.com/$Repo 에서 직접 받아 주세요."
} finally {
  Remove-Item -Recurse -Force $tmpApp -ErrorAction SilentlyContinue
}

# 브라우저 도구(playwright-core)는 선택 — 없어도 pair/status/schedule 은 된다.
$npm = Get-Command npm -ErrorAction SilentlyContinue
if ($npm) {
  Write-Host "· 의존성 확인 중…"
  Push-Location $AppDir
  try { & npm install --omit=dev --no-audit --no-fund --loglevel=error 2>$null | Out-Null } catch { Write-Host "  (브라우저 도구 설치를 건너뛰었어요 — login 전에 npm install 을 한 번 실행해 주세요)" }
  Pop-Location
}

$cli = Join-Path $AppDir "bin\shaka-pc.mjs"
if ($Code -ne "") {
  Write-Host "· 계정 연결 중…"
  & $NodeExe $cli pair --code $Code --engine $Engine --server $Server
  if ($LASTEXITCODE -ne 0) {
    Fail "계정 연결에 실패했어요. 코드는 10분·1회용이에요 — PC 화면에서 [설치 명령 1줄 복사]를 다시 눌러 주세요."
  }
}

Write-Host ""
Write-Host "다음 순서:"
Write-Host "  1) `"$NodeExe`" `"$cli`" login --channel blog       ← 열린 크롬 창에서 직접 로그인"
Write-Host "  2) `"$NodeExe`" `"$cli`" run --dry-run               ← 오늘 할 일 미리 보기(올리지 않음)"
Write-Host "  3) `"$NodeExe`" `"$cli`" schedule install --at 08:30 ← 매일 자동 실행 등록"
Write-Host ""
Write-Host "비밀번호는 샤카로 보내지 않아요. 로그인은 언제나 열린 크롬 창에서 직접 합니다."
