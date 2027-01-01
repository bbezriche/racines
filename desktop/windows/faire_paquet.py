"""Réunit les modules du démarrage dans ``modules.paquet`` (ADR 0014).

À lancer avec le Python livré, une fois Racines assemblé (voir build.sh) :

    runtime/bin/python.exe desktop/windows/faire_paquet.py <dossier de l'application>

Un vrai démarrage est fait sur un dossier de données vide, puis les demandes du
premier écran ; tous les modules Python alors chargés vont dans le paquet, avec
ceux des chargements secondaires. Rien n'est à tenir à jour à la main.
"""

from __future__ import annotations

import importlib.machinery
import importlib.util
import marshal
import os
import sys
import tempfile
import threading
from pathlib import Path

# adresses demandées par l'accueil et l'arbre : leurs imports tardifs comptent
FIRST_SCREEN = (
    "/api/metadata/",
    "/api/trees/-/config",
    "/api/users/-/",
    "/api/tasks/?include_state=true",
    "/api/racines/status",
    "/api/racines/trees",
    "/api/racines/backup/status",
    "/api/racines/full-tree",
    "/api/transactions/history/?page=1&pagesize=1&sort=-id",
    "/api/people/?sort=-change&page=1&pagesize=5&keys=gramps_id,handle,profile,media_list&profile=self&locale=fr",
    "/api/events/?dates=*/1/1&profile=all&sort=date&page=1&pagesize=100&locale=fr",
)


def start_once(app_dir: Path) -> None:
    """Démarre l'API comme le lanceur, et joue le premier écran."""
    sys.path.insert(0, str(app_dir))
    os.environ["RACINES_SANS_PAQUET"] = "1"
    import racines_demarrage as demarrage
    import racines_launcher as launcher

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        paths = launcher.Paths(Path(folder))
        paths.ensure()
        launcher.setup_environment(paths)
        settings = launcher.Settings.load(paths.settings_file)
        deferred = demarrage.defer_date_languages()
        app = launcher.create_wsgi_app(
            paths, settings, "paquet", launcher.find_frontend_dir(), 0
        )
        client = app.test_client()
        token = client.post("/api/racines/local-login", json={"secret": "paquet"}).json
        headers = {"Authorization": f"Bearer {token['access_token']}"}
        for url in FIRST_SCREEN:
            response = client.get(url, headers=headers)
            if response.status_code >= 400:
                raise SystemExit(f"{url} : {response.status_code} {response.text[:300]}")
        demarrage.load_secondary(deferred, delay=0, pause=0).join()
        from gramps_webapi.auth import user_db

        with app.app_context():
            user_db.engine.dispose()
    for thread in threading.enumerate():
        if thread is not threading.main_thread() and not thread.daemon:
            thread.join(10)


def compiled(loader: importlib.machinery.SourceFileLoader, name: str, origin: Path) -> bytes:
    """Code compilé d'un module : celui du ``.pyc`` livré, sans son en-tête."""
    try:
        data = Path(importlib.util.cache_from_source(str(origin))).read_bytes()
    except OSError:
        data = b""
    if data[:4] == importlib.util.MAGIC_NUMBER and len(data) > 16:
        return data[16:]
    return marshal.dumps(loader.get_code(name))


def collect(prefix: Path) -> dict[str, tuple[str, bool, bytes]]:
    """Modules chargés depuis des fichiers .py livrés, avec leur code."""
    modules = {}
    for name, module in sorted(sys.modules.items()):
        spec = getattr(module, "__spec__", None)
        loader = getattr(spec, "loader", None)
        if type(loader) is not importlib.machinery.SourceFileLoader or spec.name != name:
            continue
        origin = Path(spec.origin)
        if not origin.is_relative_to(prefix):
            continue
        relative = origin.relative_to(prefix).as_posix()
        is_package = spec.submodule_search_locations is not None
        modules[name] = (relative, is_package, compiled(loader, name, origin))
    return modules


def main() -> int:
    app_dir = Path(sys.argv[1]).resolve()
    prefix = Path(sys.prefix)
    start_once(app_dir)
    import racines_paquet as paquet

    modules = collect(prefix)
    if len(modules) < 1000:
        raise SystemExit(f"Paquet anormal : {len(modules)} modules seulement")
    target = app_dir / paquet.PACKAGE_FILE
    size = paquet.write_package(target, modules)
    print(f"{target} : {len(modules)} modules, {size / 1e6:.1f} Mo")
    return 0


if __name__ == "__main__":
    sys.stdout.flush()
    code = main()
    sys.stdout.flush()
    # les fils de Gramps et de celery n'ont plus rien à faire
    os._exit(code)
