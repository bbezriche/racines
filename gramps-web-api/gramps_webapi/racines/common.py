"""Outils communs aux fonctions Racines : dossier de données et fichiers JSON."""

from __future__ import annotations

import json
import os
import tempfile
from functools import wraps
from typing import Any, Callable, Iterable

from flask import current_app
from gramps.gen.const import USER_DATA

from ..api.auth import has_permissions, jwt_required
from ..api.util import abort_with_message

CONFIG_DATA_DIR = "RACINES_DATA_DIR"
MSG_FORBIDDEN = "Vous n'avez pas le droit de faire cette action."


def known_name(text: str | None) -> str:
    """A part of a name, empty when it only says that it is unknown.

    ELIE writes ``; /,/``, ``? /?/`` or ``.. /../`` for a person nobody knows
    the name of (see ``docs/gedcom-elie.md``).
    """
    text = (text or "").strip()
    return text if any(c.isalnum() for c in text) else ""


def get_data_dir() -> str:
    """Return the Racines data directory, created if needed.

    Set with the ``RACINES_DATA_DIR`` config option (environment variable
    ``GRAMPSWEB_RACINES_DATA_DIR``); defaults to ``racines`` in the Gramps
    user data directory. Requires the app context.
    """
    directory = current_app.config.get(CONFIG_DATA_DIR) or os.path.join(
        USER_DATA, "racines"
    )
    os.makedirs(directory, exist_ok=True)
    return directory


def get_tree_data_dir(tree: str) -> str:
    """Return the data directory of one tree, created if needed."""
    if not tree or os.sep in tree or (os.altsep and os.altsep in tree) or tree in (
        ".",
        "..",
    ):
        raise ValueError("Invalid tree ID")
    directory = os.path.join(get_data_dir(), "trees", tree)
    os.makedirs(directory, exist_ok=True)
    return directory


def read_json(path: str, default: Any) -> Any:
    """Read a JSON file, or return ``default`` if it is missing or unreadable."""
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json_atomic(path: str, data: Any) -> None:
    """Write a JSON file atomically: temporary file, then rename."""
    directory = os.path.dirname(path) or "."
    os.makedirs(directory, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp-", suffix=".json", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, path)
    except BaseException:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        raise


def require(permissions: Iterable[str]) -> Callable:
    """Decorate a view: valid JWT required, and all the given permissions."""
    scope = set(permissions)

    def decorator(func: Callable) -> Callable:
        @wraps(func)
        def wrapper(*args, **kwargs):
            if not has_permissions(scope):
                abort_with_message(403, MSG_FORBIDDEN)
            return func(*args, **kwargs)

        return jwt_required(wrapper)

    return decorator
