#!/usr/bin/env bash
# Mot de passe de la clé d'importation perdu : crée une nouvelle clé, sans
# toucher à l'ancienne, et le certificat .pem à donner à la Play Console
# (Signature d'application → Demander la réinitialisation).
set -euo pipefail
cd "$(dirname "$0")"
CLE="$HOME/cles/clio-importation-2.jks"
PEM="$HOME/Documents/APK/clio-certificat-importation.pem"
CIBLE="src-tauri/gen/android/keystore.properties"
KEYTOOL="$(brew --prefix openjdk@17)/bin/keytool"
[[ ! -e "$CLE" ]] || { echo "✗ $CLE existe déjà, rien n'est modifié." >&2; exit 1; }

echo "Notez d'abord ce nouveau mot de passe dans votre gestionnaire de mots de passe."
read -r -s -p "Nouveau mot de passe (8 caractères au moins, symboles acceptés) : " MDP; echo
read -r -s -p "Confirmation : " MDP2; echo
[[ "$MDP" == "$MDP2" ]] || { echo "✗ Les deux saisies diffèrent, rien n'est créé." >&2; exit 1; }
(( ${#MDP} >= 8 )) || { echo "✗ Trop court : ${#MDP} caractères, il en faut 8 au moins." >&2; exit 1; }
if printf %s "$MDP" | LC_ALL=C grep -q '[^!-~]' || [[ "$MDP" == *\\* ]]; then
  echo "✗ Pas d'accent, d'espace ni de barre oblique inversée (\\)." >&2; exit 1
fi

umask 077
mkdir -p "$(dirname "$CLE")" "$(dirname "$PEM")"
export CLE_MDP="$MDP"
"$KEYTOOL" -genkeypair -keystore "$CLE" -storetype PKCS12 -alias clio -keyalg RSA -keysize 4096 \
  -validity 10000 -dname "CN=Yoann CRAMATTE, O=EuropaSoft, C=FR" -storepass:env CLE_MDP 2>/dev/null
"$KEYTOOL" -exportcert -rfc -keystore "$CLE" -alias clio -storepass:env CLE_MDP -file "$PEM" 2>/dev/null
printf 'storeFile=%s\nstorePassword=%s\nkeyAlias=clio\nkeyPassword=%s\n' "$CLE" "$MDP" "$MDP" > "$CIBLE"
echo "✓ Nouvelle clé créée : $CLE"
echo "✓ Certificat à envoyer à Google : $PEM"
