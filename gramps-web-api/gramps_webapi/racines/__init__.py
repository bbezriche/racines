"""Racines : fonctions ajoutées à Gramps Web pour une utilisation locale.

Toutes les routes sont sous ``/api/racines/`` dans le blueprint ``racines_bp``,
enregistré par ``gramps_webapi.app`` (modification marquée ``RACINES:``).
"""

from flask import Blueprint

racines_bp = Blueprint("racines", __name__, url_prefix="/api/racines")

__all__ = ["racines_bp"]
