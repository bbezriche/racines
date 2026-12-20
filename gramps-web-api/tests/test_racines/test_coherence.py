"""Tests des libellés français de la vérification de cohérence."""

import inspect

import pytest

from gramps_webapi import verify_lib
from gramps_webapi.auth.const import ROLE_MEMBER
from gramps_webapi.racines.coherence import MESSAGES_FR, OPTIONS_FR, RULES_FR

from . import RacinesApp


def _rule_classes():
    return [
        cls
        for _, cls in inspect.getmembers(verify_lib, inspect.isclass)
        if issubclass(cls, verify_lib.Rule) and cls.ID
    ]


def test_every_rule_has_a_label():
    ids = {cls.ID for cls in _rule_classes()}
    assert ids == set(RULES_FR)


def test_every_option_has_a_label():
    assert set(OPTIONS_FR) == set(verify_lib.VerifyOptions.defaults)


def test_variant_messages_have_labels():
    source = inspect.getsource(verify_lib)
    for message in MESSAGES_FR:
        assert f'_("{message}")' in source


@pytest.fixture(scope="module")
def racines():
    app = RacinesApp("Racines coherence", import_example=False)
    yield app
    app.close()


def test_labels_endpoint(racines):
    rv = racines.client.get("/api/racines/coherence/labels", headers=racines.headers(ROLE_MEMBER))
    assert rv.status_code == 200
    labels = rv.json
    assert labels["rules"]["24"]["label_fr"] == "Parent né après l'enfant"
    assert labels["messages"]["Dead mother"] == "Mère morte avant la naissance"
    assert labels["options"]["oldage"].startswith("Âge maximal")
    assert labels["severities"] == {"error": "Erreur", "warning": "À vérifier"}
    assert racines.client.get("/api/racines/coherence/labels").status_code == 401


def test_upstream_verify_results_map_to_labels(racines):
    rv = racines.client.post("/api/trees/-/verify", headers=racines.headers())
    assert rv.status_code == 201
    labels = racines.client.get("/api/racines/coherence/labels", headers=racines.headers()).json
    for finding in rv.json:
        assert str(finding["rule_id"]) in labels["rules"]
