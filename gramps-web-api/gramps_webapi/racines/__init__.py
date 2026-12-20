"""Racines : fonctions ajoutées à Gramps Web pour une utilisation locale.

Toutes les routes sont sous ``/api/racines/`` dans le blueprint ``racines_bp``,
enregistré par ``gramps_webapi.app`` (modification marquée ``RACINES:``).
"""

from flask import Blueprint

racines_bp = Blueprint("racines", __name__, url_prefix="/api/racines")

# Les sous-paquets ajoutent leurs routes au blueprint lors de leur import ;
# ils doivent donc être importés après la création de ``racines_bp``.
from . import backup, coherence, duplicates  # pylint: disable=wrong-import-position

__all__ = ["racines_bp", "backup", "coherence", "duplicates"]
