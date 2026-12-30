"""Opérations en cours dans l'API (import, sauvegarde, restauration…).

Le lanceur et l'API tournent dans le même processus. Quand l'utilisatrice
ferme la fenêtre, le lanceur demande ici s'il reste des opérations qui
écrivent (``active()``) et attend qu'elles se terminent (``wait_idle``) avant
d'arrêter le serveur : une sauvegarde ou un import n'est jamais coupé net.

Chaque requête qui modifie quelque chose (POST, PUT, PATCH, DELETE) est
comptée de son début à sa fin, quelle que soit la route : les routes Racines
et celles de Gramps Web. La page d'état (``/api/racines/status``) expose le
résultat (``busy`` et ``operations``).
"""

from __future__ import annotations

import itertools
import logging
import re
import threading
import time
from contextlib import contextmanager
from typing import Callable, Iterator

from flask import Flask, g, request

_LOG = logging.getLogger(__name__)

_lock = threading.Lock()
_active: dict[int, tuple[str, float]] = {}
_ids = itertools.count(1)

# libellé lisible (pour le journal et la page d'état) des opérations longues
_LABELS: list[tuple[re.Pattern, str]] = [
    (re.compile(r"^/api/racines/gedcom/import/?$"), "un import"),
    (re.compile(r"^/api/importers/"), "un import"),
    (re.compile(r"^/api/racines/backup/restore/?$"), "une restauration"),
    (re.compile(r"^/api/racines/backup/run/?$"), "une sauvegarde"),
    (re.compile(r"^/api/racines/duplicates/"), "une fusion"),
    (re.compile(r"^/api/racines/trees/open-file/?$"), "un import"),
    (re.compile(r"^/api/racines/trees/merge/?$"), "une réunion d'arbres"),
    (re.compile(r"^/api/racines/trees(/|$)"), "un changement d'arbre"),
]
DEFAULT_LABEL = "un enregistrement"
_WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


def label_for(method: str, path: str) -> str | None:
    """Libellé de l'opération d'une requête, ou None si elle ne modifie rien."""
    if method.upper() not in _WRITE_METHODS:
        return None
    for pattern, label in _LABELS:
        if pattern.match(path):
            return label
    return DEFAULT_LABEL


def begin(label: str) -> int:
    """Déclare le début d'une opération ; renvoie son numéro."""
    op_id = next(_ids)
    with _lock:
        _active[op_id] = (label, time.monotonic())
    return op_id


def end(op_id: int) -> None:
    """Déclare la fin d'une opération (sans effet si elle est inconnue)."""
    with _lock:
        _active.pop(op_id, None)


@contextmanager
def track(label: str) -> Iterator[int]:
    """Compte une opération pendant la durée du bloc ``with``."""
    op_id = begin(label)
    try:
        yield op_id
    finally:
        end(op_id)


def active() -> list[str]:
    """Libellés des opérations en cours, de la plus ancienne à la plus récente."""
    with _lock:
        items = sorted(_active.values(), key=lambda item: item[1])
    return [label for label, _start in items]


def wait_idle(
    timeout: float,
    poll: float = 0.5,
    log_every: float = 10.0,
    on_wait: Callable[[list[str]], None] | None = None,
    extra: Callable[[], list[str]] | None = None,
) -> bool:
    """Attend la fin des opérations en cours, au plus ``timeout`` secondes.

    Renvoie True si plus rien n'est en cours. ``on_wait`` est appelé une fois,
    au début de l'attente, avec les libellés (pour prévenir l'utilisatrice).
    ``extra`` donne d'autres opérations en cours, hors requêtes (sauvegarde
    en tâche de fond).
    """
    deadline = time.monotonic() + timeout
    next_log = 0.0
    warned = False
    while True:
        running = active() + (extra() if extra is not None else [])
        if not running:
            return True
        now = time.monotonic()
        if not warned:
            warned = True
            if on_wait is not None:
                on_wait(running)
        if now >= next_log:
            _LOG.info("En attente de la fin de : %s", ", ".join(running))
            next_log = now + log_every
        if now >= deadline:
            _LOG.error(
                "Arrêt malgré des opérations en cours après %.0f s : %s",
                timeout,
                ", ".join(running),
            )
            return False
        time.sleep(poll)


def _before_request() -> None:
    label = label_for(request.method, request.path)
    if label is not None:
        g.racines_operation = begin(label)


def _teardown_request(_exc: BaseException | None) -> None:
    op_id = g.pop("racines_operation", None)
    if op_id is not None:
        end(op_id)


def init_app(app: Flask) -> None:
    """Compte les requêtes qui écrivent, du début à la fin."""
    app.before_request(_before_request)
    app.teardown_request(_teardown_request)
