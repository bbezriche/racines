"""Racines comme sur le PC de l'utilisatrice : mode local, un dossier à elle."""

import io
import os
import shutil
import tempfile
from pathlib import Path
from unittest.mock import patch

from gramps.gen.config import config as gramps_config

from gramps_webapi import dbmanager
from gramps_webapi.app import create_app
from gramps_webapi.auth import add_user, user_db
from gramps_webapi.auth.const import ROLE_EDITOR, ROLE_OWNER
from gramps_webapi.const import ENV_CONFIG_FILE
from gramps_webapi.racines import backup

CORPUS = Path(__file__).resolve().parents[3] / "tools" / "gedcom-bench" / "corpus"
ELIE = CORPUS / "elie-6.2-ansi-cp1252.ged"
SECRET = "secret-de-test-0123456789"


def gedcom(*records: str) -> bytes:
    """Un petit fichier GEDCOM 5.5.1 ; chaque enregistrement est un texte."""
    head = "0 HEAD\n1 SOUR Test\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n"
    return (head + "\n".join(r.strip() for r in records) + "\n0 TRLR\n").encode()


class LocalApp:
    """L'API en mode local avec son propre dossier de données."""

    def __init__(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="racines-test-"))
        self._saved = {
            key: gramps_config.get(key)
            for key in ("database.path", "preferences.date-format")
        }
        self._env = os.environ.get("GRAMPS_DATABASE_PATH")
        self.trees_dir = self.tmp / "arbre"
        self.trees_dir.mkdir()
        os.environ["GRAMPS_DATABASE_PATH"] = str(self.trees_dir)
        gramps_config.set("database.path", str(self.trees_dir))
        self.media = self.tmp / "medias"
        self.media.mkdir()
        self.backups = self.tmp / "sauvegardes"
        self.documents = self.tmp / "Documents"
        self.documents.mkdir()
        self.changes: list[tuple[str, str]] = []
        first = dbmanager.WebDbManager(name="Mon arbre", create_if_missing=True)
        self.first = first.dirname
        env = {k: v for k, v in os.environ.items() if k != ENV_CONFIG_FILE}
        with patch.dict("os.environ", env, clear=True):
            self.app = create_app(
                config_from_env=False,
                config={
                    "TREE": "Mon arbre",
                    "TREE_ID": self.first,
                    "TESTING": True,
                    "RATELIMIT_ENABLED": False,
                    "SECRET_KEY": "cle-de-test-pour-les-jetons-jwt-0123456789",
                    "USER_DB_URI": f"sqlite:///{self.tmp / 'comptes.sqlite'}",
                    "SEARCH_INDEX_DB_URI": f"sqlite:///{self.tmp / 'recherche.sqlite'}",
                    "MEDIA_BASE_DIR": str(self.media),
                    "IGNORE_DB_LOCK": True,
                    "RACINES_LOCAL_MODE": True,
                    "RACINES_LOCAL_SECRET": SECRET,
                    "RACINES_DATA_DIR": str(self.tmp),
                    "RACINES_BACKUP_DIR": str(self.backups),
                    "RACINES_MEDIA_SEARCH_DIRS": [str(self.documents)],
                    "RACINES_ON_TREE_CHANGE": lambda t, n: self.changes.append((t, n)),
                },
            )
        with self.app.app_context():
            user_db.create_all()
            add_user(name="racines", password="x", role=ROLE_OWNER)
            add_user(name="cousin", password="y", role=ROLE_EDITOR)
        self.client = self.app.test_client()
        self.token = ""
        self.login()

    def login(self) -> None:
        """Comme à l'ouverture de la fenêtre."""
        rv = self.client.post("/api/racines/local-login", json={"secret": SECRET})
        assert rv.status_code == 200, rv.json
        self.token = rv.json["access_token"]

    def use(self, response) -> None:
        """Prend les jetons renvoyés par une route, comme la page."""
        self.token = response.json["tokens"]["access_token"]

    def call(self, method: str, path: str, token: str | None = None, **kwargs):
        headers = {"Authorization": f"Bearer {token or self.token}"}
        return self.client.open(path, method=method, headers=headers, **kwargs)

    def get(self, path: str, **kwargs):
        rv = self.call("GET", path, **kwargs)
        assert rv.status_code == 200, (path, rv.status_code, rv.json)
        return rv.json

    def upload(self, path: str, data: bytes, file_name: str = "arbre.ged", **form):
        return self.call(
            "POST",
            path,
            data={"file": (io.BytesIO(data), file_name), **form},
            content_type="multipart/form-data",
        )

    def open_file(self, data: bytes, file_name: str = "arbre.ged", **form):
        rv = self.upload("/api/racines/trees/open-file", data, file_name, **form)
        self.wait()
        if rv.status_code == 201:
            self.use(rv)
        return rv

    def open(self, tree: str):
        rv = self.call("POST", f"/api/racines/trees/{tree}/open")
        assert rv.status_code == 200, rv.json
        self.use(rv)
        return rv

    def wait(self) -> None:
        """Attend la sauvegarde de fond."""
        assert backup.wait_background(60)

    @property
    def current(self) -> str:
        return self.get("/api/racines/status")["tree_id"]

    def trees(self) -> dict[str, dict]:
        """Les arbres par nom."""
        return {t["name"]: t for t in self.get("/api/racines/trees")}

    def names(self) -> set[str]:
        """Les noms (« Prénom Nom ») des personnes de l'arbre ouvert."""
        return {
            f"{p['primary_name']['first_name']} "
            + " ".join(s["surname"] for s in p["primary_name"]["surname_list"])
            for p in self.get("/api/people/")
        }

    def close(self) -> None:
        self.wait()
        with self.app.app_context():
            user_db.session.remove()
            user_db.engine.dispose()
        for key, value in self._saved.items():
            gramps_config.set(key, value)
        if self._env is None:
            os.environ.pop("GRAMPS_DATABASE_PATH", None)
        else:
            os.environ["GRAMPS_DATABASE_PATH"] = self._env
        dbmanager.clear_caches()
        shutil.rmtree(self.tmp, ignore_errors=True)
