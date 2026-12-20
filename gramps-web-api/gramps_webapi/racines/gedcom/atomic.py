"""Une seule transaction SQLite pour tout un import (voir ADR 0007).

Le lecteur GEDCOM de Gramps, puis la conservation des balises inconnues,
ouvrent chacun leurs propres transactions Gramps (``DbTxn``), validées l'une
après l'autre. Si l'import échoue entre les deux, ou si le programme est
arrêté, l'arbre reste à moitié importé.

``atomic(db)`` ouvre une transaction de la base sous-jacente et rend
inopérants, le temps du bloc, les ``BEGIN``/``COMMIT``/``ROLLBACK`` que
Gramps envoie lui-même : toutes les écritures du bloc forment une seule
transaction, validée à la fin du bloc s'il se termine normalement, annulée
sinon. Un arrêt brutal (coupure de courant, processus tué) est annulé par
SQLite lui-même à l'ouverture suivante (journal de transaction).

La connexion reste la même : les lectures faites dans le bloc (exports de
contrôle) voient les écritures en cours.
"""

from __future__ import annotations

import logging
from contextlib import contextmanager
from typing import Any, Iterator

_LOG = logging.getLogger(__name__)


class AtomicImportUnavailable(RuntimeError):
    """La base ne permet pas une transaction unique (pas de connexion DB-API)."""


def _connection(db: Any) -> Any:
    base = getattr(db, "basedb", db)
    conn = getattr(base, "dbapi", None)
    if conn is None or not all(
        callable(getattr(conn, name, None)) for name in ("begin", "commit", "rollback")
    ):
        raise AtomicImportUnavailable(
            "Cette base ne permet pas un import en une seule transaction."
        )
    return conn


def _noop() -> None:
    return None


@contextmanager
def atomic(db: Any) -> Iterator[None]:
    """Toutes les écritures du bloc dans une seule transaction de la base."""
    conn = _connection(db)
    begin, commit, rollback = conn.begin, conn.commit, conn.rollback
    begin()
    conn.begin = conn.commit = conn.rollback = _noop
    try:
        yield
    except BaseException:
        _restore(conn)
        _LOG.warning("Import annulé : la base revient à son état d'avant")
        rollback()
        raise
    _restore(conn)
    commit()


def _restore(conn: Any) -> None:
    for name in ("begin", "commit", "rollback"):
        # attributs posés sur l'instance : on les retire pour retrouver les
        # méthodes de la classe
        conn.__dict__.pop(name, None)
