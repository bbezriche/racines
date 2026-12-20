"""Tests des fonctions Racines (``gramps_webapi/racines``)."""

import io
import os
import tempfile
from unittest.mock import patch

from gramps.cli.clidbman import CLIDbManager
from gramps.gen.dbstate import DbState
from gramps.gen.utils.resourcepath import ResourcePath

from gramps_webapi.app import create_app
from gramps_webapi.auth import add_user, user_db
from gramps_webapi.auth.const import (
    ROLE_CONTRIBUTOR,
    ROLE_EDITOR,
    ROLE_MEMBER,
    ROLE_OWNER,
)
from gramps_webapi.const import ENV_CONFIG_FILE, TEST_EMPTY_GRAMPS_AUTH_CONFIG

EXAMPLE_DIR = os.path.join(ResourcePath().doc_dir, "example", "gramps")
EXAMPLE_TREE = os.path.join(EXAMPLE_DIR, "data.gramps")
EXAMPLE_PEOPLE = 60

USERS = {
    ROLE_OWNER: ("owner", "123"),
    ROLE_EDITOR: ("editor", "abc"),
    ROLE_CONTRIBUTOR: ("contributor", "xyz"),
    ROLE_MEMBER: ("member", "456"),
}


class RacinesApp:
    """A writable tree with the Gramps example data, served by a test app."""

    def __init__(self, name: str, import_example: bool = True, media: bool = True):
        """Create the tree, the app and the users."""
        self.name = name
        self.dbman = CLIDbManager(DbState())
        dbpath, _ = self.dbman.create_new_db_cli(name, dbid="sqlite")
        self.tree = os.path.basename(dbpath)
        self.data_dir = tempfile.TemporaryDirectory()
        config = {
            "TREE": self.tree,
            "TESTING": True,
            "RATELIMIT_ENABLED": False,
            "RACINES_DATA_DIR": self.data_dir.name,
        }
        if media:
            config["MEDIA_BASE_DIR"] = EXAMPLE_DIR
        with patch.dict("os.environ", {ENV_CONFIG_FILE: TEST_EMPTY_GRAMPS_AUTH_CONFIG}):
            self.app = create_app(config_from_env=False, config=config)
        self.client = self.app.test_client()
        self._tokens = {}
        with self.app.app_context():
            user_db.create_all()
            for role, (user, password) in USERS.items():
                add_user(name=user, password=password, role=role)
        if import_example:
            path = EXAMPLE_TREE if os.path.isfile(EXAMPLE_TREE) else EXAMPLE_TREE + ".gz"
            with open(path, "rb") as f:
                rv = self.client.post(
                    "/api/importers/gramps/file",
                    data=io.BytesIO(f.read()),
                    headers=self.headers(ROLE_OWNER),
                )
            assert rv.status_code == 201, rv.json

    def headers(self, role=ROLE_OWNER) -> dict:
        """Return the authorization header of a user with this role."""
        if role not in self._tokens:
            user, password = USERS[role]
            rv = self.client.post(
                "/api/token/", json={"username": user, "password": password}
            )
            self._tokens[role] = rv.json["access_token"]
        return {"Authorization": f"Bearer {self._tokens[role]}"}

    @property
    def tree_id(self) -> str:
        """Return the tree ID that the tokens carry (not the folder name)."""
        rv = self.client.get("/api/trees/-", headers=self.headers())
        return rv.json["id"]

    def count_people(self) -> int:
        """Return the number of people in the tree."""
        rv = self.client.get("/api/metadata/", headers=self.headers())
        return rv.json["object_counts"]["people"]

    def close(self):
        """Remove the tree and the data folder."""
        self.dbman.remove_database(self.name)
        self.data_dir.cleanup()


def person_json(first: str, surname: str, gender: int = 1, handle=None) -> dict:
    """Return a minimal person for POST /api/people/."""
    data = {
        "_class": "Person",
        "gender": gender,
        "primary_name": {
            "_class": "Name",
            "first_name": first,
            "surname_list": [{"_class": "Surname", "surname": surname}],
        },
    }
    if handle:
        data["handle"] = handle
    return data
