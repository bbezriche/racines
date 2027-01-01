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
from http import HTTPStatus

from flask import g

# Au-delà, mieux vaut le dire que de laisser l'écran attendre
TIMEOUT = 60.0
BUSY = "Un autre enregistrement est en cours. Réessayez dans un instant."

_guard = threading.Lock()
# Réentrants : un même fil peut ouvrir deux contextes l'un dans l'autre
_locks: dict[str, threading.RLock] = defaultdict(threading.RLock)


def acquire(tree: str) -> None:
    """Attend son tour pour écrire dans l'arbre, jusqu'à la fin de la requête."""
    with _guard:
        lock = _locks[tree]
    if not lock.acquire(timeout=TIMEOUT):
        # util.py se sert de ce fichier
        from .util import abort_with_message

        abort_with_message(HTTPStatus.SERVICE_UNAVAILABLE, BUSY)
    g.write_lock = lock


def release() -> None:
    """Laisse la place ; sans effet si la requête n'a rien écrit."""
    lock = g.pop("write_lock", None)
    if lock is not None:
        lock.release()
