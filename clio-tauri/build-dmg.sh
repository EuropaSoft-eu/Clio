#!/usr/bin/env bash
# Installateur macOS de Clio, déposé dans ~/Documents/APK.
#   ./build-dmg.sh           → usage personnel, avec la clé Google
#   ./build-dmg.sh --public  → à diffuser : sans aucune clé, donc sans Google Drive
# Le DMG de Tauri perd la mise en page validée (fond et place des icônes) : on
# écrit donc le .DS_Store ici. Demande : pip3 install ds_store mac_alias.
set -euo pipefail
cd "$(dirname "$0")"
export V="/Volumes/Installer Clio"
[[ ! -e "$V" ]] || { echo "✗ « $V » est déjà monté : l'éjecter d'abord." >&2; exit 1; }

PUBLIC=""
if [[ "${1:-}" == "--public" ]]; then PUBLIC="_public"; export CLIO_SANS_CLE=1; fi
. "$HOME/.cargo/env"   # Rust n'est pas dans le PATH par défaut
./sync-version.sh
# Une seule app pour les Mac Apple Silicon et Intel.
rustup target add x86_64-apple-darwin aarch64-apple-darwin
npx tauri build --target universal-apple-darwin --bundles app
APP=src-tauri/target/universal-apple-darwin/release/bundle/macos/Clio.app
# Signature locale complète : sans elle, macOS déclare l'app téléchargée « endommagée ».
codesign --force --sign - "$APP"
codesign --verify --strict "$APP"
CLE=src-tauri/secrets/google-bureau.txt
if [[ -n "$PUBLIC" && -f "$CLE" ]] && grep -aqFf "$CLE" "$APP/Contents/MacOS/clio"; then
  echo "✗ La clé Google est dans l'application : rien n'est produit." >&2; exit 1
fi

VERSION="$(sed -n 's/.*"version": "\([^"]*\)".*/\1/p' src/AppInfo.json | head -1)"
SORTIE="$HOME/Documents/APK/Clio_${VERSION}_universal${PUBLIC}.dmg"
T="$(mktemp -d)"
trap 'hdiutil detach "$V" >/dev/null 2>&1 || true; rm -rf "$T"' EXIT
hdiutil create -quiet -size 60m -fs HFS+ -volname "Installer Clio" -layout NONE "$T/rw.dmg"
hdiutil attach -quiet "$T/rw.dmg" -nobrowse -noautoopen
ditto "$APP" "$V/Clio.app"
ln -s /Applications "$V/Applications"
mkdir "$V/.background" && cp src-tauri/dmg/fond-dmg.png "$V/.background/"
python3 - <<'PY'
import os
from ds_store import DSStore
from mac_alias import Alias
v = os.environ['V']
with DSStore.open(v + '/.DS_Store', 'w+') as d:
    d['.']['bwsp'] = {'WindowBounds': '{{120, 120}, {660, 498}}', 'ShowStatusBar': False,
        'ShowToolbar': False, 'ShowTabView': False, 'ShowPathbar': False, 'ShowSidebar': False}
    d['.']['icvp'] = {'viewOptionsVersion': 1, 'backgroundType': 2,
        'backgroundImageAlias': Alias.for_file(v + '/.background/fond-dmg.png').to_bytes(),
        'backgroundColorRed': 1.0, 'backgroundColorGreen': 1.0, 'backgroundColorBlue': 1.0,
        'gridOffsetX': 0.0, 'gridOffsetY': 0.0, 'gridSpacing': 100.0, 'arrangeBy': 'none',
        'showIconPreview': True, 'showItemInfo': False, 'labelOnBottom': True,
        'textSize': 12.0, 'iconSize': 96.0, 'scrollPositionX': 0.0, 'scrollPositionY': 0.0}
    d['.']['vSrn'] = ('long', 1)
    d['Clio.app']['Iloc'] = (130, 118)
    d['Applications']['Iloc'] = (462, 246)
PY
sync
hdiutil detach -quiet "$V"
hdiutil convert -quiet "$T/rw.dmg" -format UDZO -imagekey zlib-level=9 -ov -o "$SORTIE"
hdiutil verify -quiet "$SORTIE"
ls -lh "$SORTIE"
