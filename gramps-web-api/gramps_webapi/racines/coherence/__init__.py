"""Cohérence : libellés français simples des règles de vérification.

La vérification elle-même est celle de Gramps Web
(``POST /api/trees/-/verify``, ``gramps_webapi/verify_lib.py``). Ses messages
sont courts et techniques (« Unborn father ») ; ce module fournit, pour chaque
règle (``rule_id``), un libellé et une explication en français simple, servis
par ``GET /api/racines/coherence/labels``. Voir ``docs/coherence.md``.
"""

from __future__ import annotations

from flask import jsonify

from .. import racines_bp
from ..common import require

# rule_id → (libellé, explication)
RULES_FR: dict[int, tuple[str, str]] = {
    1: ("Baptême avant la naissance", "La date du baptême est avant la date de naissance."),
    2: ("Décès avant le baptême", "La date du décès est avant la date du baptême."),
    3: ("Inhumation avant la naissance", "La date de l'inhumation est avant la date de naissance."),
    4: ("Inhumation avant le décès", "La date de l'inhumation est avant la date du décès."),
    5: ("Décès avant la naissance", "La date du décès est avant la date de naissance."),
    6: ("Inhumation avant le baptême", "La date de l'inhumation est avant la date du baptême."),
    7: ("Décès à un âge très avancé", "La personne serait morte à un âge très élevé : vérifiez les dates."),
    8: ("Sexe inconnu", "On ne sait pas si c'est un homme ou une femme."),
    9: ("Plusieurs couples de parents", "La personne est rattachée à plusieurs familles comme enfant."),
    10: ("Beaucoup de mariages", "La personne a plus de conjoints que d'habitude : vérifiez qu'il n'y a pas de doublon."),
    11: ("Célibataire très âgé", "La personne a vécu très longtemps sans être mariée : vérifiez."),
    12: ("Très nombreux enfants", "La personne a plus d'enfants que d'habitude : vérifiez qu'il n'y a pas de doublon."),
    13: ("Couple de même sexe", "Les deux conjoints ont le même sexe : vérifiez le sexe de chacun."),
    14: ("Le mari est indiqué comme femme", "Le conjoint à la place du mari est une femme : vérifiez son sexe."),
    15: ("L'épouse est indiquée comme homme", "La conjointe à la place de l'épouse est un homme : vérifiez son sexe."),
    16: ("Époux avec le même nom de famille", "Le mari et la femme ont le même nom : c'est possible, mais vérifiez le nom de jeune fille."),
    17: ("Grande différence d'âge dans le couple", "Les deux conjoints ont un grand écart d'âge : vérifiez les dates."),
    18: ("Mariage avant la naissance", "Le mariage a lieu avant la naissance d'un des conjoints."),
    19: ("Mariage après le décès", "Le mariage a lieu après le décès d'un des conjoints."),
    20: ("Mariage très jeune", "Un des conjoints était très jeune au mariage : vérifiez les dates."),
    21: ("Mariage tardif", "Un des conjoints était très âgé au mariage : vérifiez les dates."),
    22: ("Parent âgé", "Un parent était très âgé à la naissance de l'enfant : vérifiez les dates."),
    23: ("Parent très jeune", "Un parent était très jeune à la naissance de l'enfant : vérifiez les dates."),
    24: ("Parent né après l'enfant", "Un parent serait né après son enfant : les dates sont impossibles."),
    25: ("Parent mort avant la naissance", "Un parent serait mort bien avant la naissance de l'enfant."),
    26: ("Enfants nés sur une très longue période", "Entre le premier et le dernier enfant, il y a beaucoup d'années."),
    27: ("Grand écart entre deux enfants", "Il y a beaucoup d'années entre deux enfants qui se suivent."),
    28: ("Personne isolée", "Cette personne n'est reliée à personne d'autre dans l'arbre."),
    29: ("Date de naissance mal écrite", "La date de naissance n'a pas été comprise : corrigez-la."),
    30: ("Date de décès mal écrite", "La date de décès n'a pas été comprise : corrigez-la."),
    31: ("Mariage daté mais couple non marié", "Il y a une date de mariage mais le couple n'est pas indiqué comme marié."),
    32: ("Très âgé mais pas de décès", "La personne aurait aujourd'hui un âge très élevé et aucun décès n'est noté."),
    33: ("Naissance et décès le même jour", "La date de naissance est la même que la date du décès : c'est possible, mais vérifiez."),
    34: ("Naissance et mariage le même jour", "La date de naissance est la même que celle du mariage : c'est une erreur."),
    35: ("Décès et mariage le même jour", "La date du décès est la même que celle du mariage : vérifiez."),
    36: ("Baptême tardif", "Le baptême a lieu longtemps après la naissance par rapport aux habitudes de la famille."),
    37: ("Inhumation tardive", "L'inhumation a lieu longtemps après le décès : vérifiez les dates."),
    38: ("Enfants dans le désordre", "Les enfants ne sont pas rangés du plus âgé au plus jeune."),
    39: ("Mariages dans le désordre", "Les familles de la personne ne sont pas rangées par date."),
    40: ("Événement de la famille au rôle inconnu", "Un événement de la famille a un rôle « inconnu » : précisez-le."),
    41: ("Événement au rôle inconnu", "Un événement de la personne a un rôle « inconnu » : précisez-le."),
    42: ("Événements de la famille dans le désordre", "Les événements de la famille ne sont pas rangés par date."),
    43: ("Événements dans le désordre", "Les événements de la personne ne sont pas rangés par date."),
}

# messages qui précisent une règle (père ou mère) : message anglais → libellé
MESSAGES_FR: dict[str, str] = {
    "Old father": "Père âgé",
    "Old mother": "Mère âgée",
    "Young father": "Père très jeune",
    "Young mother": "Mère très jeune",
    "Unborn father": "Père né après l'enfant",
    "Unborn mother": "Mère née après l'enfant",
    "Dead father": "Père mort avant la naissance",
    "Dead mother": "Mère morte avant la naissance",
}

# réglages de la vérification (paramètres de l'endpoint amont)
OPTIONS_FR: dict[str, str] = {
    "oldage": "Âge maximal au décès (ans)",
    "hwdif": "Écart d'âge maximal entre époux (ans)",
    "cspace": "Écart maximal entre deux enfants (ans)",
    "cbspan": "Écart maximal entre le premier et le dernier enfant (ans)",
    "yngmar": "Âge minimal au mariage (ans)",
    "oldmar": "Âge maximal au mariage (ans)",
    "oldmom": "Âge maximal d'une mère à la naissance (ans)",
    "yngmom": "Âge minimal d'une mère à la naissance (ans)",
    "yngdad": "Âge minimal d'un père à la naissance (ans)",
    "olddad": "Âge maximal d'un père à la naissance (ans)",
    "wedder": "Nombre maximal de conjoints",
    "mxchildmom": "Nombre maximal d'enfants pour une femme",
    "mxchilddad": "Nombre maximal d'enfants pour un homme",
    "lngwdw": "Durée maximale de veuvage avant remariage (ans)",
    "oldunm": "Âge maximal d'un célibataire (ans)",
    "estimate_age": "Estimer les dates manquantes ou imprécises",
    "invdate": "Signaler les dates mal écrites",
}

SEVERITY_FR = {"error": "Erreur", "warning": "À vérifier"}


def get_labels() -> dict:
    """Return all the French labels for the verification results."""
    return {
        "rules": {
            str(rule_id): {"label_fr": label, "explanation_fr": explanation}
            for rule_id, (label, explanation) in sorted(RULES_FR.items())
        },
        "messages": MESSAGES_FR,
        "options": OPTIONS_FR,
        "severities": SEVERITY_FR,
    }


@racines_bp.route("/coherence/labels", methods=["GET"])
@racines_bp.doc(operationId="get_racines_coherence_labels")
@require([])
def coherence_labels():
    """Return the French labels of the coherence rules."""
    return jsonify(get_labels())
