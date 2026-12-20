#!/usr/bin/env sh
set -eu

# GameJoy.AI CLI 一键安装脚本（macOS / Linux）
# 默认优先复用本机 Node.js >= 18（仅下载 ~30KB，秒装且无系统签名拦截）；
# 若未安装 Node.js 或显式传入 --binary，则自动下载对应架构的单文件可执行程序。

DIST_URL="${GAMEJOY_CLI_DIST_URL:-https://gamejoy.ai/cli}"
GITHUB_REPO="${GAMEJOY_CLI_GITHUB_REPO:-GameJoy-AI/gamejoy-cli}"
INSTALL_ROOT="${GAMEJOY_CLI_HOME:-$HOME/.gamejoy}"
BIN_DIR="${GAMEJOY_CLI_BIN_DIR:-$HOME/.local/bin}"
FORCE_BINARY="0"
WITH_SKILL="0"

for arg in "$@"; do
  case "$arg" in
    --binary) FORCE_BINARY="1" ;;
    --with-skill) WITH_SKILL="1" ;;
    --help|-h)
      cat <<'EOF'
GameJoy.AI CLI 安装脚本

用法：
  curl -fsSL https://gamejoy.ai/cli/install.sh | sh
  curl -fsSL https://gamejoy.ai/cli/install.sh | sh -s -- --binary
  curl -fsSL https://gamejoy.ai/cli/install.sh | sh -s -- --with-skill

选项：
  --binary      强制安装免 Node.js 单文件可执行程序
  --with-skill  安装完成后自动执行 gamejoy skill install
EOF
      exit 0
      ;;
  esac
done

say() {
  printf "[GameJoy CLI] %s\n" "$1"
}

fail() {
  printf "[GameJoy CLI] 错误：%s\n" "$1" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "缺少必要命令：$1"
}

need_cmd curl
need_cmd tar

detect_node_ok() {
  if ! command -v node >/dev/null 2>&1; then
    return 1
  fi
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  [ "${NODE_MAJOR:-0}" -ge 18 ]
}

detect_target() {
  OS="$(uname -s)"
  ARCH="$(uname -m)"
  case "$OS" in
    Darwin) OS_KEY="darwin" ;;
    Linux) OS_KEY="linux" ;;
    *) fail "暂不支持当前操作系统：$OS" ;;
  esac
  case "$ARCH" in
    arm64|aarch64) ARCH_KEY="arm64" ;;
    x86_64|amd64) ARCH_KEY="x64" ;;
    *) fail "暂不支持当前 CPU 架构：$ARCH" ;;
  esac
  if [ "$OS_KEY" = "linux" ] && [ "$ARCH_KEY" != "x64" ]; then
    fail "Linux 单文件包当前仅提供 x64；Linux ARM64 请安装 Node.js >= 18 后重新运行安装脚本。"
  fi
  printf "%s-%s" "$OS_KEY" "$ARCH_KEY"
}

mkdir -p "$INSTALL_ROOT" "$BIN_DIR"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT INT TERM

if [ "$FORCE_BINARY" != "1" ] && detect_node_ok; then
  say "检测到 Node.js $(node -v)，正在下载轻量安装包（~30KB）..."
  TGZ_URL="${DIST_URL%/}/latest.tgz"
  curl -fsSL "$TGZ_URL" -o "$TMP_DIR/latest.tgz" || fail "下载失败：$TGZ_URL"

  CLI_APP_DIR="$INSTALL_ROOT/cli"
  rm -rf "$CLI_APP_DIR"
  mkdir -p "$CLI_APP_DIR"
  tar -xzf "$TMP_DIR/latest.tgz" --strip-components=1 -C "$CLI_APP_DIR"
  chmod +x "$CLI_APP_DIR/dist/cli.js"

  cat > "$BIN_DIR/gamejoy" <<EOF
#!/usr/bin/env sh
exec node "$CLI_APP_DIR/dist/cli.js" "\$@"
EOF
  chmod +x "$BIN_DIR/gamejoy"
  ln -sf "$BIN_DIR/gamejoy" "$BIN_DIR/gj"
  say "安装完成（轻量 Node 模式）：$BIN_DIR/gamejoy & gj"
else
  TARGET="$(detect_target)"
  ARCHIVE="gamejoy-${TARGET}.tar.gz"
  PRIMARY_URL="${DIST_URL%/}/releases/${ARCHIVE}"
  FALLBACK_URL="https://github.com/${GITHUB_REPO}/releases/latest/download/${ARCHIVE}"
  say "正在下载免 Node.js 单文件包（${TARGET}）..."
  if ! curl -fsSL "$PRIMARY_URL" -o "$TMP_DIR/$ARCHIVE"; then
    say "主站镜像暂不可用，尝试回退到 GitHub Releases..."
    curl -fsSL "$FALLBACK_URL" -o "$TMP_DIR/$ARCHIVE" || fail "下载失败：$PRIMARY_URL"
  fi

  BIN_HOME="$INSTALL_ROOT/bin"
  mkdir -p "$BIN_HOME"
  tar -xzf "$TMP_DIR/$ARCHIVE" -C "$BIN_HOME"
  chmod +x "$BIN_HOME/gamejoy"
  ln -sf "$BIN_HOME/gamejoy" "$BIN_DIR/gamejoy"
  ln -sf "$BIN_HOME/gamejoy" "$BIN_DIR/gj"
  say "安装完成（独立单文件模式）：$BIN_DIR/gamejoy & gj"
fi

case ":${PATH}:" in
  *":${BIN_DIR}:"*) ;;
  *)
    LOGIN_SHELL="$(basename "${SHELL:-}")"
    say "注意：${BIN_DIR} 尚未加入当前 PATH，请执行以下命令后重启终端："
    case "$LOGIN_SHELL" in
      zsh)
        printf '  echo '\''export PATH="%s:$PATH"'\'' >> "%s/.zshrc" && source "%s/.zshrc"\n' "$BIN_DIR" "$HOME" "$HOME"
        ;;
      bash)
        printf '  echo '\''export PATH="%s:$PATH"'\'' >> "%s/.bashrc" && source "%s/.bashrc"\n' "$BIN_DIR" "$HOME" "$HOME"
        ;;
      fish)
        printf '  fish_add_path "%s"\n' "$BIN_DIR"
        ;;
      *)
        if [ "$(uname -s)" = "Darwin" ]; then
          printf '  echo '\''export PATH="%s:$PATH"'\'' >> "%s/.zshrc" && source "%s/.zshrc"\n' "$BIN_DIR" "$HOME" "$HOME"
        else
          printf '  echo '\''export PATH="%s:$PATH"'\'' >> "%s/.profile" && source "%s/.profile"\n' "$BIN_DIR" "$HOME" "$HOME"
        fi
        ;;
    esac
    ;;
esac

if [ "$WITH_SKILL" = "1" ]; then
  "$BIN_DIR/gamejoy" skill install || true
fi

printf "\n快速开始：\n"
printf "  1. 浏览器一键登录：  gamejoy auth login\n"
printf "  2. 安装智能体 Skill：gamejoy skill install\n"
printf "  3. 查看可用命令：    gamejoy --help\n"
