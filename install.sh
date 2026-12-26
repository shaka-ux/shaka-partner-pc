#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# 샤카 파트너즈 PC 자동 올리기 — 설치 (macOS / Linux)
#   1줄: curl -fsSL https://raw.githubusercontent.com/shaka-ux/shaka-partner-pc/main/install.sh | bash -s -- --code SHAKA-XXXX --engine chatgpt
#
#   · Node 20 이상이 없으면 ~/.shaka-pc/node 에 LTS 를 내려받는다(관리자 권한 0 · PATH 안 건드림).
#   · 이어서 pair --code … --engine … 로 계정을 연결한다(열쇠는 ~/.shaka-pc/config.json · 0600).
#   · 비밀번호를 묻지 않는다. 로그인은 다음 단계(login)에서 열리는 크롬 창에서 직접 한다.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

CODE=""
ENGINE="chatgpt"
SERVER="https://partner.shaka.kr"
REF="${SHAKA_PC_REF:-main}"
REPO="shaka-ux/shaka-partner-pc"
NODE_LTS="v22.11.0"
BASE_DIR="$HOME/.shaka-pc"
APP_DIR="$BASE_DIR/app"
NODE_DIR="$BASE_DIR/node"

say() { printf '%s\n' "$*" >&2; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }
usage() {
  say "사용법: install.sh --code SHAKA-XXXX --engine <chatgpt|claude|manus|grok> [--server URL]"
  exit 0
}

while [ $# -gt 0 ]; do
  case "$1" in
    --code) [ $# -ge 2 ] || die "--code 값이 없어요"; CODE="$2"; shift 2 ;;
    --code=*) CODE="${1#*=}"; shift ;;
    --engine) [ $# -ge 2 ] || die "--engine 값이 없어요"; ENGINE="$2"; shift 2 ;;
    --engine=*) ENGINE="${1#*=}"; shift ;;
    --server) [ $# -ge 2 ] || die "--server 값이 없어요"; SERVER="$2"; shift 2 ;;
    --server=*) SERVER="${1#*=}"; shift ;;
    -h|--help) usage ;;
    *) die "모르는 옵션이에요: $1 (--code SHAKA-XXXX --engine chatgpt)" ;;
  esac
done

case "$ENGINE" in
  chatgpt|claude|manus|grok) ;;
  *) die "--engine 은 chatgpt · claude · manus · grok 중 하나예요." ;;
esac
if [ -z "$CODE" ]; then
  say "! --code 가 비어 있어 설치만 하고 연결은 건너뛸게요 (나중에: shaka-partner-pc pair --code SHAKA-XXXX --engine $ENGINE)"
fi
if [ -n "$CODE" ] && ! printf '%s' "$CODE" | grep -Eq '^SHAKA-[0-9A-Za-z]{4}$'; then
  die "코드 모양이 달라요(예: SHAKA-7K2M). PC 화면에서 [설치 명령 1줄 복사]를 다시 눌러 주세요."
fi

have_cmd() { command -v "$1" >/dev/null 2>&1; }
node_major() { "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

NODE_BIN=""
if have_cmd node; then
  if [ "$(node_major "$(command -v node)")" -ge 20 ]; then NODE_BIN="$(command -v node)"; fi
fi
if [ -z "$NODE_BIN" ] && [ -x "$NODE_DIR/bin/node" ]; then
  if [ "$(node_major "$NODE_DIR/bin/node")" -ge 20 ]; then NODE_BIN="$NODE_DIR/bin/node"; fi
fi

if [ -z "$NODE_BIN" ]; then
  say "· Node 20 이상이 없어서 ~/.shaka-pc/node 에 준비할게요 (관리자 권한 필요 없음)…"
  OS="$(uname -s)"
  ARCH="$(uname -m)"
  case "$OS" in
    Linux) NODE_OS="linux" ;;
    Darwin) NODE_OS="darwin" ;;
    *) die "이 운영체제($OS)는 자동 설치를 지원하지 않아요. nodejs.org 에서 Node 20+ 를 설치해 주세요." ;;
  esac
  case "$ARCH" in
    x86_64|amd64) NODE_ARCH="x64" ;;
    arm64|aarch64) NODE_ARCH="arm64" ;;
    *) die "이 CPU($ARCH)용 Node 를 자동으로 받을 수 없어요. nodejs.org 에서 설치해 주세요." ;;
  esac
  mkdir -p "$BASE_DIR"
  PKG="node-${NODE_LTS}-${NODE_OS}-${NODE_ARCH}.tar.xz"
  URL="https://nodejs.org/dist/${NODE_LTS}/${PKG}"
  TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/shaka-pc-node.XXXXXX")"
  if ! curl -fsSL "$URL" -o "$TMP_DIR/$PKG"; then
    rm -rf "$TMP_DIR"; die "Node 를 내려받지 못했어요. nodejs.org 에서 Node 20+ 를 설치한 뒤 다시 실행해 주세요."
  fi
  rm -rf "$NODE_DIR"; mkdir -p "$NODE_DIR"
  tar -xJf "$TMP_DIR/$PKG" -C "$NODE_DIR" --strip-components=1
  rm -rf "$TMP_DIR"
  NODE_BIN="$NODE_DIR/bin/node"
  [ "$(node_major "$NODE_BIN")" -ge 20 ] || die "Node 준비에 실패했어요. nodejs.org 에서 설치해 주세요."
fi
say "· Node $("$NODE_BIN" -v) 사용"

say "· 샤카 파트너즈 PC 자동 올리기 코드를 받는 중…"
mkdir -p "$BASE_DIR"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/shaka-pc-app.XXXXXX")"
TARBALL_URL="${SHAKA_PC_TARBALL_URL:-https://github.com/${REPO}/archive/refs/heads/${REF}.tar.gz}"
if curl -fsSL "$TARBALL_URL" -o "$TMP_DIR/app.tar.gz"; then
  tar -xzf "$TMP_DIR/app.tar.gz" -C "$TMP_DIR"
  SRC_DIR="$(find "$TMP_DIR" -maxdepth 1 -mindepth 1 -type d | head -n 1)"
  rm -rf "$APP_DIR"; mkdir -p "$APP_DIR"
  cp -R "$SRC_DIR/." "$APP_DIR/"
  rm -rf "$TMP_DIR"
else
  rm -rf "$TMP_DIR"
  die "코드를 내려받지 못했어요. https://github.com/${REPO} 에서 직접 받아 주세요."
fi

# 브라우저 도구(playwright-core)는 선택 — 없어도 status/pair/schedule 은 된다.
if have_cmd npm; then
  say "· 의존성 확인 중…"
  (cd "$APP_DIR" && npm install --omit=dev --no-audit --no-fund --loglevel=error >/dev/null 2>&1) || say "  (브라우저 도구 설치를 건너뛰었어요 — login 전에 npm install 을 한 번 실행해 주세요)"
fi

mkdir -p "$BASE_DIR/bin"
cat > "$BASE_DIR/bin/shaka-partner-pc" <<EOF
#!/bin/sh
exec "${NODE_BIN}" "${APP_DIR}/bin/shaka-pc.mjs" "\$@"
EOF
chmod 700 "$BASE_DIR/bin/shaka-partner-pc"
chmod 600 "$APP_DIR/bin/shaka-pc.mjs" 2>/dev/null || true

if [ -n "$CODE" ]; then
  say "· 계정 연결 중…"
  "$NODE_BIN" "$APP_DIR/bin/shaka-pc.mjs" pair --code "$CODE" --engine "$ENGINE" --server "$SERVER" || {
    die "계정 연결에 실패했어요. 코드는 10분·1회용이에요 — PC 화면에서 [설치 명령 1줄 복사]를 다시 눌러 주세요."
  }
fi

say ""
say "다음 순서:"
say "  1) ${BASE_DIR}/bin/shaka-partner-pc login --channel blog      ← 열린 크롬 창에서 직접 로그인"
say "  2) ${BASE_DIR}/bin/shaka-partner-pc run --dry-run              ← 오늘 할 일 미리 보기(올리지 않음)"
say "  3) ${BASE_DIR}/bin/shaka-partner-pc schedule install --at 08:30 ← 매일 자동 실행 등록"
say ""
say "비밀번호는 샤카로 보내지 않아요. 로그인은 언제나 열린 크롬 창에서 직접 합니다."
