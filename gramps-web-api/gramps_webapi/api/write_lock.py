"""RACINES: une seule requête à la fois écrit dans un arbre.

SQLite n'accepte qu'un écrivain. Deux clics rapprochés (colorier deux bulles)
donnaient deux requêtes en même temps, et l'une échouait avec « database is
locked ». Ici la seconde attend la première : elle lit donc aussi la fiche telle
que la première l'a laissée, et n'efface pas son changement.

Le verrou est pris quand la requête ouvre la base pour écrire, et rendu une fois
la base refermée, car Gramps y écrit encore à la fermeture. Il ne vaut que dans
un processus, ce qui suffit au mode local.
"""

from __future__ import annotations

import threading
from collections import defaultdict
from contextlib import contextmanager
from http import HTTPStatus
from typing import Iterator

from flask import g

# Au-delà, mieux vaut le dire que de laisser l'écran attendre
TIMEOUT = 60.0
BUSY = "Un autre enregistrement est en cours. Réessayez dans un instant."

_guard = threading.Lock()
# Réentrants : un même fil peut ouvrir deux contextes l'un dans l'autre
_locks: dict[str, threading.RLock] = defaultdict(threading.RLock)


def _wait(tree: str) -> threading.RLock:
    with _guard:
        lock = _locks[tree]
    if not lock.acquire(timeout=TIMEOUT):
        # util.py se sert de ce fichier
        from .util import abort_with_message

        abort_with_message(HTTPStatus.SERVICE_UNAVAILABLE, BUSY)
    return lock


def acquire(tree: str) -> None:
    """Attend son tour pour écrire dans l'arbre, jusqu'à la fin de la requête."""
    g.write_lock = _wait(tree)


@contextmanager
def writing(tree: str) -> Iterator[None]:
    """Attend son tour, pour un code qui ouvre et ferme lui-même la base.

    À prendre avant tout autre verrou, sinon deux requêtes s'attendraient.
    """
    lock = _wait(tree)
    try:
        yield
    finally:
        lock.release()


def release() -> None:
    """Laisse la place ; sans effet si la requête n'a rien écrit."""
    lock = g.pop("write_lock", None)
    if lock is not None:
        lock.release()
