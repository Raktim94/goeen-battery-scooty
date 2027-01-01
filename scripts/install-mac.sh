#!/usr/bin/env bash
# One-command setup for macOS: installs dependencies, builds, and adds a `scooter-bms` command.
# No Docker. Runs a tiny local server on 127.0.0.1 only; data never leaves your Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v node >/dev/null || { echo "Node.js is required: https://nodejs.org"; exit 1; }
npm install --no-audit --no-fund
npm run build
mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/scooter-bms" <<LAUNCH
#!/usr/bin/env bash
exec node "$(pwd)/scripts/serve.mjs" "\$@"
LAUNCH
chmod +x "$HOME/.local/bin/scooter-bms"
echo
echo "Installed. Start it with:  scooter-bms"
echo "(If the command is not found, add  export PATH=\"\$HOME/.local/bin:\$PATH\"  to ~/.zshrc)"
