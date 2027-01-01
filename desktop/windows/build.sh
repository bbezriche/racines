#!/usr/bin/env bash
# Construit le dossier de Racines pour Windows : Python + GLib/GTK (MSYS2
# UCRT64) + gramps + gramps-web-api + lanceur + interface construite.
#
# À lancer dans un shell MSYS2 UCRT64 (en CI : msys2/setup-msys2), depuis la
# racine du dépôt, APRÈS avoir construit l'interface (gramps-web/dist) :
#
#     bash desktop/windows/build.sh [dossier_de_sortie]
#
# Résultat : <sortie>/Racines/{runtime,app,racines.ico}, prêt pour
# racines.iss (Inno Setup). Choix et exclusions : docs/adr/0003.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="${1:-$REPO_ROOT/desktop/windows/build}"
DEST="$OUT/Racines"
PREFIX="${MINGW_PREFIX:-/ucrt64}"
PKG="${MINGW_PACKAGE_PREFIX:-mingw-w64-ucrt-x86_64}"

if [[ "${MSYSTEM:-}" != "UCRT64" ]]; then
  echo "Ce script doit tourner dans un shell MSYS2 UCRT64 (MSYSTEM=$MSYSTEM)." >&2
  exit 1
fi
if [[ ! -f "$REPO_ROOT/gramps-web/dist/index.html" ]]; then
  echo "Interface absente : lancez d'abord npm ci && npm run build dans gramps-web." >&2
  exit 1
fi

log() { printf '\n=== %s ===\n' "$*"; }

# --- 1. Paquets MSYS2 ----------------------------------------------------------
# Indispensables : Python, GLib/GObject (importé par le cœur de Gramps dès
# gramps/gen/const.py), GTK 3 (importé par certains chemins de Gramps, p. ex.
# l'import GEDCOM), et les modules Python compilés dont PyPI n'a pas de roue
# pour le Python de MSYS2.
REQUIRED=(
  python python-pip python-setuptools python-wheel
  python-gobject python-cairo gtk3 gdk-pixbuf2 librsvg
)
# Modules Python compilés : pris dans MSYS2 s'ils y sont (plus rapide),
# sinon pip les compile avec la chaîne d'outils (gcc, rust) installée plus bas.
PREFERRED=(
  python-pillow python-orjson python-cryptography python-cffi
  python-psycopg2 python-rpds-py python-markupsafe python-sqlalchemy
  python-greenlet python-yaml python-charset-normalizer python-brotli
)
# Utiles mais facultatifs : un paquet absent du dépôt MSYS2 n'arrête pas la
# construction (pip prend le relais en Python pur, ou la fonction est perdue,
# voir l'ADR).
OPTIONAL=(
  python-icu gexiv2 osm-gps-map
  python-aiohttp python-multidict python-yarl python-frozenlist
  python-propcache python-wrapt python-regex python-msgpack
)
# Compilateurs pour les rares modules pip à compiler ; retirés avant
# l'assemblage.
TOOLCHAIN=(gcc pkgconf rust)

log "Paquets MSYS2"
pacman -S --needed --noconfirm "${REQUIRED[@]/#/$PKG-}"
for p in "${PREFERRED[@]}" "${OPTIONAL[@]}"; do
  pacman -S --needed --noconfirm "$PKG-$p" || echo "AVERTISSEMENT : $PKG-$p indisponible"
done
pacman -S --needed --noconfirm "${TOOLCHAIN[@]/#/$PKG-}"

PY="$PREFIX/bin/python.exe"
"$PY" --version

# --- 2. Dépendances Python ----------------------------------------------------
log "Dépendances pip"
# Versions en Python pur des modules qui en ont une (pas de compilateur C
# requis, pas de DLL en plus).
export AIOHTTP_NO_EXTENSIONS=1 MULTIDICT_NO_EXTENSIONS=1 YARL_NO_EXTENSIONS=1 \
  FROZENLIST_NO_EXTENSIONS=1 PROPCACHE_NO_EXTENSIONS=1 \
  WRAPT_INSTALL_EXTENSIONS=false DISABLE_SQLALCHEMY_CEXT=1
PIP=("$PY" -m pip --disable-pip-version-check --no-input)
# Modules compilés absents de MSYS2 : pip les construit (gcc/rust/libpq).
if ! "$PY" -c "import psycopg2" 2>/dev/null; then
  pacman -S --needed --noconfirm "$PKG-postgresql" || true
  "${PIP[@]}" install --break-system-packages psycopg2
fi
"${PIP[@]}" install --break-system-packages --prefer-binary \
  -r "$REPO_ROOT/desktop/windows/requirements-windows.txt"
"${PIP[@]}" install --break-system-packages --no-deps \
  "$REPO_ROOT/gramps-web-api"

log "Vérification des imports"
"$PY" - <<'EOF'
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import GLib, GdkPixbuf, Gtk
import gramps.gen.const  # importe GLib
import psycopg2, PIL, orjson, cryptography
import gramps_webapi.app
from gramps_webapi.racines.lieux.annuaire import DATA_FILE
from gramps_webapi.racines.version import __version__
assert DATA_FILE.is_file(), "liste des communes absente"
print("Imports OK, Racines", __version__, "GLib", GLib.MAJOR_VERSION, GLib.MINOR_VERSION)
EOF

log "Retrait des compilateurs"
pacman -Rns --noconfirm "${TOOLCHAIN[@]/#/$PKG-}" || echo "AVERTISSEMENT : retrait partiel"

# --- 3. Assemblage --------------------------------------------------------------
log "Assemblage dans $DEST"
rm -rf "$DEST"
mkdir -p "$DEST/runtime" "$DEST/app"
for d in bin lib share etc; do
  cp -a "$PREFIX/$d" "$DEST/runtime/"
done

RT="$DEST/runtime"
PYLIB="$(ls -d "$RT"/lib/python3.*)"
# Allègement : en-têtes et bibliothèques statiques, documentation, outils de
# développement, tests de la bibliothèque standard, interfaces Tk.
rm -rf "$RT"/lib/pkgconfig "$RT"/lib/cmake "$RT"/share/doc "$RT"/share/man \
  "$RT"/share/info "$RT"/share/gtk-doc "$RT"/share/aclocal "$RT"/share/gettext \
  "$RT"/share/vala "$RT"/share/gir-1.0 "$RT"/share/bash-completion \
  "$PYLIB"/test "$PYLIB"/idlelib "$PYLIB"/tkinter "$PYLIB"/turtledemo \
  "$PYLIB"/ensurepip
find "$RT/lib" -name '*.a' -delete
# Fichiers jamais lus par Racines, qui ralentissaient l'installation (plus de
# 10 000 fichiers ; mise à jour de 4 min 20 chez Brice le 31/12/2026) :
# descriptions de terminaux (pas de console), fuseaux horaires en double
# (« right », « posix »), serveur PostgreSQL (seule libpq.dll sert), Tcl/Tk
# (tkinter est déjà retiré), pip (rien ne s'installe après coup).
rm -rf "$RT"/share/terminfo "$RT"/lib/terminfo \
  "$RT"/share/zoneinfo/right "$RT"/share/zoneinfo/posix \
  "$RT"/share/postgresql "$RT"/lib/postgresql \
  "$RT"/lib/tcl8* "$RT"/lib/tk8* "$RT"/lib/tcl9* "$RT"/lib/tk9* \
  "$PYLIB"/site-packages/pip "$PYLIB"/site-packages/pip-*.dist-info
find "$PYLIB" -type d -name tests -path '*site-packages/*' -prune -exec rm -rf {} + || true
# Traductions : toutes celles de Gramps, les autres seulement en français.
find "$RT/share/locale" -name '*.mo' ! -name 'gramps.mo' \
  ! -path '*/locale/fr/*' ! -path '*/locale/fr_*' -delete 2>/dev/null || true

# Précompilation, sans contrôle de date (ADR 0014) : l'installateur écrit les
# fichiers en heure locale, et Python, qui compare la date de chaque .py à celle
# notée dans son .pyc, recompilait tout au premier lancement chez quelqu'un qui
# n'est pas à l'heure UTC.
COMPILE=("$PY" -m compileall -q -j 0 -f --invalidation-mode unchecked-hash)
"${COMPILE[@]}" "$PYLIB" >/dev/null || true

# Application
cp "$REPO_ROOT/desktop/racines_launcher.py" "$REPO_ROOT/desktop/racines_demarrage.py" \
  "$REPO_ROOT/desktop/racines_paquet.py" "$REPO_ROOT/desktop/chargement.html" \
  "$REPO_ROOT/desktop/fenetre.html" \
  "$REPO_ROOT/desktop/smoke_test.py" "$DEST/app/"
mkdir -p "$DEST/app/tests/data"
cp "$REPO_ROOT/desktop/tests/data/petit.ged" "$DEST/app/tests/data/"
# corpus ELIE : le test de fumée de l'installation l'importe (revue v0.1, I11)
cp "$REPO_ROOT/tools/gedcom-bench/corpus/elie-6.2-ansi-cp1252.ged" "$DEST/app/tests/data/"
# clé publique des mises à jour (ADR 0008) : sans elle, le lanceur ne
# propose aucune mise à jour automatique
if [[ -f "$REPO_ROOT/desktop/cle-mise-a-jour.pub" ]]; then
  cp "$REPO_ROOT/desktop/cle-mise-a-jour.pub" "$DEST/app/"
else
  echo "AVERTISSEMENT : desktop/cle-mise-a-jour.pub absente, mises à jour automatiques désactivées" >&2
fi
# outils de Brice (clé de signature des mises à jour) : rien dans le menu
mkdir -p "$DEST/outils"
cp "$REPO_ROOT/desktop/windows/signer_mise_a_jour.py" \
  "$REPO_ROOT/desktop/windows/creer_cle_mise_a_jour.py" \
  "$REPO_ROOT/desktop/windows/Créer la clé de mise à jour.cmd" "$DEST/outils/"
cp -a "$REPO_ROOT/gramps-web/dist" "$DEST/app/frontend"
mkdir -p "$DEST/app/alembic"
cp "$REPO_ROOT/gramps-web-api/alembic.ini" "$DEST/app/alembic/"
cp -a "$REPO_ROOT/gramps-web-api/alembic_users" "$DEST/app/alembic/"
cp "$REPO_ROOT/desktop/windows/racines.ico" "$DEST/"
cp "$REPO_ROOT/gramps-web-api/LICENSE" "$DEST/LICENCE-AGPL.txt"

# Les modules du démarrage dans un seul fichier (ADR 0014) : Windows analyse
# chaque fichier ouvert, et le démarrage en ouvrait plusieurs milliers.
log "Paquet de modules"
"${COMPILE[@]}" "$DEST/app" >/dev/null
"$RT/bin/python.exe" "$REPO_ROOT/desktop/windows/faire_paquet.py" "$DEST/app"

log "Taille"
du -sh "$DEST" "$RT" "$DEST/app"
echo "Fichiers : $(find "$DEST" -type f | wc -l)"
echo "Construction terminée : $DEST"
