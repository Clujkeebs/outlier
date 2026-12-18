#!/bin/sh
# Outlier installer for macOS and Linux. No Node or npm needed: if Node 18+ is missing,
# a private copy goes in ~/.outlier/node. The game goes in ~/.outlier/app and a launcher
# in ~/.local/bin/outlier. Run it again any time to reinstall; your save is kept.
#   curl -fsSL outlier-world-production.up.railway.app/install | sh
#   wget -qO- outlier-world-production.up.railway.app/install | sh   (no curl)
# download to stdout with curl, or wget when curl is missing
fetch() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$1"
  elif command -v wget >/dev/null 2>&1; then wget -qO- "$1"
  else echo "Outlier needs curl or wget to download. Install one (e.g. sudo apt install curl) and run this again." >&2; exit 1
  fi
}
set -e
HOME_DIR="${OUTLIER_HOME:-$HOME/.outlier}"
APP="$HOME_DIR/app"
BIN="$HOME/.local/bin"
mkdir -p "$HOME_DIR" "$BIN"

need_node=1
if command -v node >/dev/null 2>&1; then
  major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  [ "$major" -ge 18 ] && need_node=0 && NODE="$(command -v node)"
fi
if [ "$need_node" = 1 ]; then
  case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) echo "Unsupported system: $(uname -s)"; exit 1 ;; esac
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; arm64|aarch64) arch=arm64 ;; *) echo "Unsupported CPU: $(uname -m)"; exit 1 ;; esac
  echo "Node.js not found, downloading a private copy (about 30 MB)..."
  base="https://nodejs.org/dist/latest-v22.x"
  file=$(fetch "$base/SHASUMS256.txt" | grep -o "node-v[0-9.]*-$os-$arch.tar.gz" | head -1)
  [ -n "$file" ] || { echo "Could not find a Node.js download for $os-$arch"; exit 1; }
  rm -rf "$HOME_DIR/node" && mkdir -p "$HOME_DIR/node"
  fetch "$base/$file" | tar -xz -C "$HOME_DIR/node" --strip-components=1
  NODE="$HOME_DIR/node/bin/node"
fi

echo "Downloading Outlier..."
tmp=$(mktemp -d)
fetch "https://codeload.github.com/Clujkeebs/outlier/tar.gz/refs/heads/main" | tar -xz -C "$tmp" --strip-components=1
rm -rf "$APP" && mv "$tmp" "$APP"

cat > "$BIN/outlier" <<LAUNCH
#!/bin/sh
exec "$NODE" "$APP/bin/outlier.js" "\$@"
LAUNCH
chmod +x "$BIN/outlier"

case ":$PATH:" in *":$BIN:"*) ;; *)
  for rc in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.profile"; do
    [ -f "$rc" ] || [ "$rc" = "$HOME/.profile" ] || continue
    grep -q '.local/bin' "$rc" 2>/dev/null || echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$rc"
  done
  echo "Added ~/.local/bin to your PATH. Open a new terminal, or run: export PATH=\"\$HOME/.local/bin:\$PATH\""
;; esac
echo ""
echo "Installed! Type: outlier"
echo "(It updates itself. To force an update: outlier update)"
