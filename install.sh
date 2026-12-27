#!/usr/bin/env bash
set -euo pipefail

REPO="pheonix14/vs-pokecode"
BRANCH="master"
INSTALL_DIR="${POKECODE_INSTALL_DIR:-$HOME/.pokecode/app}"
BIN_DIR="${POKECODE_BIN_DIR:-$HOME/.local/bin}"
ENABLE_PLUGIN=1
INSTALL_VSCODE=1
TARGET_FILTER="all"

for arg in "$@"; do
  case "$arg" in
    --no-plugin) ENABLE_PLUGIN=0 ;;
    --no-vscode) INSTALL_VSCODE=0 ;;
    --target=*) TARGET_FILTER="${arg#--target=}" ;;
    --help|-h)
      cat <<'EOF'
VS POKECODE Installer (Linux / macOS / WSL / Git Bash)

Usage:
  curl -fsSL https://raw.githubusercontent.com/pheonix14/vs-pokecode/master/install.sh | bash
  curl -fsSL https://raw.githubusercontent.com/pheonix14/vs-pokecode/master/install.sh | bash -s -- [options]

Options:
  --target=<list>  Set initial filter target (all, terminals, bash, zsh, fish, vscode, etc.)
  --no-plugin      Do not add shell hooks
  --no-vscode      Skip installing the VS Code extension (.vsix)
EOF
      exit 0
      ;;
  esac
done

echo "==> Installing VS POKECODE..."

# 1. Verify Node.js >= 18
if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 18) is required but was not found in PATH." >&2
  echo "Install Node.js from https://nodejs.org/ and re-run this script." >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "Error: Node.js >= 18 is required (found $(node -v))." >&2
  exit 1
fi
echo "    Node.js $(node -v) detected."

# 2. Fetch or update repository (no sudo required)
mkdir -p "$(dirname "$INSTALL_DIR")" "$BIN_DIR"

if command -v git >/dev/null 2>&1; then
  if [ -d "$INSTALL_DIR/.git" ]; then
    echo "    Updating existing install in $INSTALL_DIR..."
    git -C "$INSTALL_DIR" fetch --depth 1 origin "$BRANCH"
    git -C "$INSTALL_DIR" reset --hard "origin/$BRANCH"
  else
    rm -rf "$INSTALL_DIR"
    echo "    Cloning $REPO into $INSTALL_DIR..."
    git clone --depth 1 --branch "$BRANCH" "https://github.com/$REPO.git" "$INSTALL_DIR"
  fi
elif command -v curl >/dev/null 2>&1 && command -v tar >/dev/null 2>&1; then
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  echo "    Downloading $REPO archive..."
  curl -fsSL "https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz" -o "$TMP_DIR/src.tar.gz"
  tar -xzf "$TMP_DIR/src.tar.gz" -C "$TMP_DIR"
  EXTRACTED="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  rm -rf "$INSTALL_DIR"
  mv "$EXTRACTED" "$INSTALL_DIR"
else
  echo "Error: Either git or curl+tar is required." >&2
  exit 1
fi

# 3. Link CLI executable
chmod +x "$INSTALL_DIR/bin/pokecode.js"
ln -sf "$INSTALL_DIR/bin/pokecode.js" "$BIN_DIR/pokecode"
echo "    Linked $BIN_DIR/pokecode -> $INSTALL_DIR/bin/pokecode.js"

# 4. Enable shell hooks and initial target filter
if [ "$ENABLE_PLUGIN" -eq 1 ]; then
  "$BIN_DIR/pokecode" on "--target=$TARGET_FILTER" || echo "Warning: Could not auto-enable shell plugin; run 'pokecode on' later."
fi

# 5. Optionally install VS Code extension (.vsix) from latest GitHub release
if [ "$INSTALL_VSCODE" -eq 1 ] && command -v code >/dev/null 2>&1 && command -v curl >/dev/null 2>&1; then
  echo "    VS Code detected; checking latest .vsix release..."
  VSIX_URL="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null \
    | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{const j=JSON.parse(d);const a=(j.assets||[]).find(x=>x.name.endsWith(".vsix"));if(a)console.log(a.browser_download_url);}catch(_){}});' || true)"
  if [ -n "$VSIX_URL" ]; then
    TMP_VSIX="$(mktemp --suffix=.vsix 2>/dev/null || mktemp)"
    if curl -fsSL "$VSIX_URL" -o "$TMP_VSIX"; then
      code --install-extension "$TMP_VSIX" --force >/dev/null 2>&1 \
        && echo "    VS Code extension installed." \
        || echo "    Warning: Could not install VS Code extension automatically."
    fi
    rm -f "$TMP_VSIX"
  fi
fi

# 6. Check PATH
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo ""
    echo "Note: $BIN_DIR is not currently in your PATH."
    echo "Add this line to your shell profile (~/.bashrc or ~/.zshrc):"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
    ;;
esac

echo ""
echo "==> VS POKECODE installed successfully!"
echo "    Try: pokecode filter"
echo "    Or:  pokecode help"
echo "    Or:  pokecode doctor"
