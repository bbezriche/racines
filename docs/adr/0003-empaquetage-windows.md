# ADR 0003 — Empaquetage Windows : Python et GLib de MSYS2 UCRT64, installateur Inno Setup

Date : 20/12/2026. Statut : accepté. Échéance : installateur utilisable le 26/12/2026.

## Contexte

Racines doit s'installer en un double-clic sur un PC Windows 11 neuf, sans droits administrateur, et s'ouvrir dans sa propre fenêtre (ADR 0002). Le serveur est gramps-web-api (Flask) au-dessus du cœur Gramps 6.0.x.

Le point dur : le cœur Gramps importe `gi` (PyGObject + GLib) dès `gramps/gen/const.py`, et certains chemins (l'import GEDCOM, les vignettes) importent aussi `Gtk` et `GdkPixbuf` (constaté pendant le test de bout en bout sous Linux : `gtk_icon_theme_get_for_screen` est appelé pendant un import GEDCOM). Il faut donc livrer PyGObject, GLib, GTK 3 et GdkPixbuf qui fonctionnent sous Windows.

## Options étudiées (recherche du 20/12/2026)

**(a) MSYS2 UCRT64.** Les paquets `mingw-w64-ucrt-x86_64-python`, `-python-gobject`, `-gtk3`, `-gdk-pixbuf2` fournissent Python, PyGObject, GLib et GTK compilés ensemble pour Windows. C'est la voie de l'installateur Windows officiel de Gramps : `aio/build.sh` (branche `maintenance/gramps60`) installe Python, GTK et les dépendances par `pacman`, crée un environnement Python, puis gèle l'application avec cx_Freeze et produit l'installateur avec NSIS. La voie a eu des à-coups (discussion « Make the AIO installer work again », déc. 2024 : `pip` refusé par l'« externally-managed-environment », réglé par `--break-system-packages`), mais elle reste celle que l'équipe Gramps maintient.
Inconvénient : PyPI n'a pas de roues pour le Python de MSYS2. Les modules compilés (Pillow, orjson, cryptography, psycopg2, rpds-py…) doivent venir de `pacman`, et la contrainte amont `PyGObject<=3.50.0` de gramps-web-api ne peut pas être respectée telle quelle (MSYS2 fournit une version plus récente).

**(b) Roues PyGObject officielles pour Windows.** Il n'y en a toujours pas : PyGObject 3.58.1 (9 oct. 2026) n'est publié sur PyPI qu'en source ; `pip install` sous Windows exige un compilateur et GLib déjà installé.

**(c) Python officiel (python.org) + binaires gvsbuild.** gvsbuild publie des archives précompilées (GTK 4, GLib, PyGObject, pycairo en roues ; dernière release 2026.10.0 du 26/10/2026). Avantage : Python « normal », donc toutes les roues PyPI (et pywebview + pythonnet pour une vraie fenêtre WebView2). Mais : binaires « fournis tels quels, non testés », version de Python des roues non documentée, GTK 4 seulement alors que Gramps 6.0 importe GTK 3. Trop d'inconnues pour un premier jet à six jours de l'échéance.

**(d) Supprimer la dépendance à `gi`** (bouchon pur Python pour GLib) : modification profonde de l'amont, risque de régressions silencieuses ; écarté.

## Décision

1. **Option (a), MSYS2 UCRT64**, construite par GitHub Actions (`windows-latest`, action `msys2/setup-msys2`) avec `desktop/windows/build.sh` :
   - `pacman` installe Python, PyGObject, GTK 3, GdkPixbuf et tous les modules compilés disponibles ; les paquets facultatifs absents n'arrêtent pas la construction ;
   - `pip --break-system-packages` installe le reste (`desktop/windows/requirements-windows.txt`, en Python pur ; aiohttp, multidict, yarl… sont forcés en version pure) puis gramps-web-api avec `--no-deps` (contourne l'épinglage `PyGObject<=3.50.0`, sans effet pour nous : l'épinglage vise l'image Docker amont) ;
   - un compilateur (gcc, rust) est installé pour les rares modules à compiler, puis **retiré avant l'assemblage** ;
   - le préfixe `ucrt64` (bin, lib, share, etc) est copié dans `Racines/runtime`, allégé (en-têtes, `.a`, docs, tests de la bibliothèque standard, Tk, traductions non françaises sauf celles de Gramps), précompilé (`compileall`).
   - **Pas de gel (cx_Freeze/PyInstaller)** : le raccourci lance `runtime\bin\pythonw.exe app\racines_launcher.py`. Moins de pièges d'empaquetage (modules chargés dynamiquement par Gramps : greffons, importeurs GEDCOM), et les tracebacks restent lisibles dans le journal.
2. **Fenêtre : Microsoft Edge en mode application** (`msedge --app=http://127.0.0.1:<port>/ --user-data-dir=%LOCALAPPDATA%\Racines\cache\fenetre-edge`). pywebview n'est pas disponible dans MSYS2 (il lui faut pythonnet pour WebView2) ; le lanceur l'utilise s'il est présent (développement, option (c) plus tard). Edge est présent sur tout Windows 10/11 ; profil dédié = fenêtre sans barre d'adresse, réglages conservés, et le lanceur sait quand elle se ferme.
3. **Installateur Inno Setup 6** (`desktop/windows/racines.iss`) : installation par utilisatrice sans droits administrateur dans `%LOCALAPPDATA%\Programs\Racines`, raccourcis Bureau et menu Démarrer, en français, compression LZMA2. Données dans `%LOCALAPPDATA%\Racines`, **jamais touchées** par la mise à jour ni la désinstallation. AppId fixe pour les mises à jour en place ; en mode silencieux (mise à jour lancée par Racines avec `/SILENT` : fenêtre et barre visibles, aucune question ; `/VERYSILENT` jusqu'à la 0.3.1 n'affichait rien pendant plusieurs minutes), l'installateur attend 4 s que le lanceur se ferme, installe, relance Racines et annonce « Racines va se rouvrir tout seul » 3 s avant de se fermer.
4. **Tests sur le runner Windows** (bloquants avant publication) : imports (`gi`, `Gtk`, `GdkPixbuf`, `gramps.gen.const`, `gramps_webapi.app`) dans `build.sh` ; test de fumée du dossier assemblé avec un PATH réduit à `System32` (démarrage `--headless`, page avec secret, `local-login` bon/faux secret, `status`, import d'un petit GEDCOM accentué par `POST /api/importers/ged/file`, arrêt propre) ; puis installation silencieuse de l'`.exe`, présence du raccourci, même test de fumée sur le dossier installé, désinstallation silencieuse et vérification que les données restent.

## Exclusions (allègement) et conséquences

| Exclu | Pourquoi | Conséquence |
|---|---|---|
| `pydantic-ai` (extra `ai`) | IA désactivée en v0.1 (ADR 0002, M7), gros | assistant IA indisponible |
| `opencv-python-headless` (extra `face`) | ~100 Mo, pas de roue MSYS2 | détection des visages indisponible |
| Tesseract (binaire OCR) | non demandé en v0.1 | `pytesseract` installé mais l'OCR répond « indisponible » |
| `sentry-sdk`, `pytest` | vie privée / inutile en production | — |
| Celery + Redis | mode local mono-utilisatrice | les tâches longues (import, export) tournent dans la requête |
| ffmpeg, poppler | binaires lourds | pas de vignettes de vidéos ni de PDF (icône générique) |

`psycopg2` reste requis (importé au chargement par `object_query.py`) : il vient du paquet MSYS2 `python-psycopg2`.

## Risques et parades

- **Non vérifié ici** : aucun Windows disponible pour l'agent ; tout ce qui précède ne sera prouvé qu'au premier passage du workflow `build-windows`. Les noms de paquets MSYS2 n'ont pas pu être consultés (site inaccessible depuis l'environnement de développement) : un paquet manquant fait échouer `pacman` à l'étape 1 avec un message explicite ; le corriger dans `REQUIRED`/`OPTIONAL`.
- **Version de `cryptography`** : gramps-web-api et pywebpush exigent ≥ 47. Si MSYS2 est en retard, pip la compile avec rust (prévu, plus lent).
- **Relocalisation de GdkPixbuf/GObject** : MSYS2 est relocalisable (c'est ce qu'utilise Gramps AIO) ; le lanceur pose en plus `GI_TYPELIB_PATH`, `XDG_DATA_DIRS` et le dossier des DLL.
- **Repli si MSYS2 bloque** : option (c) (python.org + gvsbuild + pywebview) dans un second workflow ; ou ADR 0002 : la même application hébergée sur le NAS de l'aidant, ouverte dans Edge.
- **Taille** : de l'ordre de 150 à 250 Mo installés (estimation, à mesurer : `build.sh` affiche la taille).
- **Signature de code** : l'installateur n'est pas signé ; SmartScreen affichera « Windows a protégé votre ordinateur » au premier lancement (Brice : « Informations complémentaires » > « Exécuter quand même »). Les mises à jour silencieuses ne sont pas concernées.
