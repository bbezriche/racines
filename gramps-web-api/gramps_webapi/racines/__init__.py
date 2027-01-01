"""Racines : extensions de Gramps Web API pour l'usage local et familial.

Toutes les routes Racines vivent sous ``/api/racines`` dans le blueprint
``racines_bp``. Chaque module de ce paquet ajoute ses routes au blueprint ;
il suffit de l'importer ci-dessous.
"""

from __future__ import annotations

from typing import Any

from flask import Flask
from flask_smorest import Blueprint

from .version import __version__

racines_bp = Blueprint(
    "racines",
    __name__,
    url_prefix="/api/racines",
    description="Fonctions propres à Racines",
)

# Les modules s'enregistrent sur racines_bp à l'import.
from . import arbre_complet, bulles, certification, formats, local  # noqa: E402
from .gedcom import routes as gedcom_routes  # noqa: E402
from . import backup, coherence, duplicates, printing, suppression  # noqa: E402
from .trees import routes as trees_routes  # noqa: E402
from .reunion import routes as reunion_routes  # noqa: E402
from .lieux import routes as lieux_routes  # noqa: E402

__all__ = ["racines_bp", "init_racines", "__version__"]


def init_racines(app: Flask, api: Any) -> None:
    """Applique la configuration Racines et enregistre le blueprint."""
    from .rules import register_rules

    # règles de filtre des modules complémentaires absents (Graphique relationnel)
    register_rules()
    local.init_app(app)
    formats.init_app(app)
    gedcom_routes.init_app(app)
    api.register_blueprint(racines_bp)
