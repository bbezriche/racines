"""Mode local : connexion automatique et état de l'application.

En mode local, Racines tourne sur le PC de l'utilisatrice et n'écoute que sur
127.0.0.1. Le lanceur génère à chaque démarrage un secret aléatoire, le passe à
l'API (``RACINES_LOCAL_SECRET``) et l'injecte dans la page servie à la fenêtre
de l'application. La page l'échange contre des jetons via ``local-login`` :
l'utilisatrice n'a jamais d'écran de connexion.

Sécurité : ``local-login`` est refusé (403) si le mode local est désactivé, si
aucun secret n'est configuré, si la requête ne vient pas de la boucle locale
(adresse, en-tête Host et, s'il est présent, en-tête Origin, ``null`` étant
refusé) ou si le secret
est faux. La comparaison du secret se fait en temps constant.
"""

from __future__ import annotations

import hmac
import importlib
import ipaddress
import logging
import re
from typing import Any
from urllib.parse import urlsplit

from flask import Flask, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity

from ..api.auth import jwt_required
from ..api.resources.token import get_tokens, get_tree_id_and_permissions
from ..api.util import abort_with_message, get_db_handle, get_db_manager
from ..api.util import get_tree_from_jwt
from ..auth import User, user_db
from ..auth.const import ROLE_OWNER
from . import operations, racines_bp
from .version import __version__

_LOG = logging.getLogger(__name__)

# Valeurs par défaut, surchargées par le fichier de configuration ou les
# variables d'environnement GRAMPSWEB_RACINES_*.
DEFAULTS: dict[str, Any] = {
    "RACINES_LOCAL_MODE": False,
    "RACINES_LOCAL_SECRET": "",
    # nom de l'utilisatrice propriétaire créée par le lanceur
    "RACINES_LOCAL_USER": "racines",
    # renseignés par le lanceur (même processus) ; None si inconnu
    "RACINES_LAST_BACKUP": None,
    "RACINES_UPDATE_AVAILABLE": None,
    # appelé avec (identifiant, nom) quand un autre arbre est ouvert ou que
    # l'arbre ouvert est renommé : le lanceur le note dans ses réglages
    "RACINES_ON_TREE_CHANGE": None,
}

_LOOPBACK_HOSTNAMES = {"localhost", "127.0.0.1", "::1"}

MSG_REFUSED = "Connexion locale refusée."


def init_app(app: Flask) -> None:
    """Complète la configuration de l'application pour Racines."""
    for key, value in DEFAULTS.items():
        app.config.setdefault(key, value)
    if app.config["RACINES_LOCAL_MODE"]:
        # Vie privée : aucune télémétrie depuis le PC de l'utilisatrice.
        app.config["DISABLE_TELEMETRY"] = True
    # opérations en cours : le lanceur les attend avant de s'arrêter
    operations.init_app(app)
    app.before_request(_refuse_upstream_import)


# les imports de Gramps Web, sans sauvegarde avant ni conservation des balises
# inconnues (revue v0.1, M12), et qui mélangent le fichier à l'arbre ouvert
# sans prévenir (ADR 0011)
_UPSTREAM_IMPORT = re.compile(r"/api/importers/[^/]+/file/?")
MSG_USE_RACINES_IMPORT = (
    "Pour importer un fichier, passez par le menu « Fichier » : Racines "
    "sauvegarde votre arbre avant et garde toutes vos données."
)


def _refuse_upstream_import():
    """En mode local, les imports passent par les routes Racines seulement."""
    if (
        request.method == "POST"
        and _UPSTREAM_IMPORT.fullmatch(request.path)
        and current_app.config.get("RACINES_LOCAL_MODE")
    ):
        abort_with_message(409, MSG_USE_RACINES_IMPORT, error_type="use_racines_import")
    return None


def is_loopback_address(addr: str | None) -> bool:
    """Indique si une adresse IP est celle de la boucle locale."""
    if not addr:
        return False
    try:
        ip = ipaddress.ip_address(addr.split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip.is_loopback


def is_loopback_hostname(host: str | None) -> bool:
    """Indique si un nom d'hôte (avec ou sans port) désigne la boucle locale.

    Protège contre le « DNS rebinding » : une page web malveillante dont le nom
    de domaine pointerait vers 127.0.0.1 enverrait un autre en-tête Host.
    """
    if not host:
        return False
    hostname = urlsplit(f"//{host}").hostname
    return hostname in _LOOPBACK_HOSTNAMES


def _remote_addresses() -> list[str | None]:
    """Adresse du client, et l'adresse d'origine si ProxyFix l'a réécrite."""
    addrs = [request.remote_addr]
    orig = request.environ.get("werkzeug.proxy_fix.orig") or {}
    if "REMOTE_ADDR" in orig:
        addrs.append(orig["REMOTE_ADDR"])
    return addrs


def is_local_request() -> bool:
    """Vrai si la requête vient de la boucle locale, sous tous ses aspects."""
    if not all(is_loopback_address(addr) for addr in _remote_addresses()):
        return False
    if not is_loopback_hostname(request.host):
        return False
    origin = request.headers.get("Origin")
    if origin == "null":
        # iframe isolée, page file:// : jamais la fenêtre de Racines
        return False
    if origin:
        parts = urlsplit(origin)
        if parts.scheme not in ("http", "https") or not is_loopback_hostname(
            parts.netloc
        ):
            return False
    return True


def secret_matches(given: Any, expected: str) -> bool:
    """Compare le secret reçu au secret attendu, en temps constant."""
    if not expected or not isinstance(given, str) or not given:
        return False
    return hmac.compare_digest(given.encode("utf-8"), expected.encode("utf-8"))


def get_local_user() -> User | None:
    """Renvoie l'utilisatrice propriétaire du mode local.

    D'abord le compte nommé par ``RACINES_LOCAL_USER`` ; à défaut, l'unique
    compte propriétaire s'il n'y en a qu'un.
    """
    name = current_app.config.get("RACINES_LOCAL_USER")
    session = user_db.session  # pylint: disable=no-member
    if name:
        user = session.query(User).filter_by(name=name).scalar()
        if user is not None and user.role >= ROLE_OWNER:
            return user
    owners = session.query(User).filter(User.role >= ROLE_OWNER).limit(2).all()
    if len(owners) == 1:
        return owners[0]
    return None


@racines_bp.route("/local-login", methods=["POST"])
@racines_bp.doc(operationId="post_racines_local_login", security=[])
def local_login():
    """Échange le secret du lanceur contre des jetons (mode local seulement)."""
    if not current_app.config.get("RACINES_LOCAL_MODE"):
        abort_with_message(403, MSG_REFUSED, error_type="local_mode_off")
    if not is_local_request():
        _LOG.warning("Connexion locale refusée : requête hors boucle locale")
        abort_with_message(403, MSG_REFUSED, error_type="not_local")
    payload = request.get_json(silent=True)
    given = payload.get("secret") if isinstance(payload, dict) else None
    if not secret_matches(given, current_app.config.get("RACINES_LOCAL_SECRET", "")):
        _LOG.warning("Connexion locale refusée : secret incorrect")
        abort_with_message(403, MSG_REFUSED, error_type="bad_secret")
    user = get_local_user()
    if user is None:
        abort_with_message(
            403,
            "Aucune utilisatrice propriétaire n'est configurée.",
            error_type="no_owner",
        )
    user_id = str(user.id)
    tree_id, permissions = get_tree_id_and_permissions(
        user_id=user_id, username=user.name
    )
    tokens = get_tokens(
        user_id=user_id,
        permissions=permissions,
        tree_id=tree_id,
        include_refresh=True,
        fresh=True,
    )
    return jsonify(tokens), 200


def _last_backup(tree_id: str | None) -> str | None:
    """Date ISO de la dernière sauvegarde, si elle est connue.

    Le service de sauvegarde (``racines.backup.service.last_backup``) fait
    foi ; à défaut (aucune sauvegarde faite par lui, ou lecture impossible),
    on prend la valeur posée par le lanceur.
    """
    value = None
    if tree_id:
        try:
            service = importlib.import_module(f"{__package__}.backup.service")
            value = service.last_backup(tree_id)
        except Exception as exc:  # pylint: disable=broad-except
            # la page d'état ne doit jamais planter
            _LOG.warning("Lecture de la dernière sauvegarde impossible : %s", exc)
            value = None
    if value:
        return value if isinstance(value, str) else value.isoformat()
    value = current_app.config.get("RACINES_LAST_BACKUP")
    return str(value) if value else None


@racines_bp.route("/status", methods=["GET"])
@racines_bp.doc(operationId="get_racines_status")
@jwt_required
def status():
    """État de l'application pour l'accueil et le lanceur."""
    tree_id = get_tree_from_jwt()
    tree_name = None
    people_count = None
    if tree_id:
        tree_name = get_db_manager(tree_id).name
        db_handle = get_db_handle()
        people_count = db_handle.get_number_of_people()
    _LOG.debug("État demandé par %s", get_jwt_identity())
    # la requête d'état elle-même ne compte pas (GET)
    running = operations.active()
    return (
        jsonify(
            {
                "version": __version__,
                "local_mode": bool(current_app.config.get("RACINES_LOCAL_MODE")),
                "tree_id": tree_id,
                "tree_name": tree_name,
                "people_count": people_count,
                "last_backup": _last_backup(tree_id),
                "update_available": current_app.config.get("RACINES_UPDATE_AVAILABLE")
                or None,
                "busy": bool(running),
                "operations": running,
            }
        ),
        200,
    )
