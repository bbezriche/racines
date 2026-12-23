"""Noms français des balises personnalisées d'ELIE (racines/i18n.py)."""

import gettext

from gramps_webapi.racines.i18n import (
    CUSTOM_TYPE_NAMES,
    YES_NO,
    _CustomNames,
    install_custom_names,
)


class Catalog(gettext.NullTranslations):
    """Un catalogue de Gramps réduit : ce qu'il connaît, sinon le secours."""

    def __init__(self, catalog):
        super().__init__()
        self.catalog = catalog

    def gettext(self, message):
        if message in self.catalog:
            return self.catalog[message]
        if self._fallback:
            return self._fallback.gettext(message)
        return message


class FakeLocale:
    def __init__(self, lang, catalog=None):
        self.lang = lang
        self.translation = Catalog(catalog or {})


def test_elie_tags_get_french_names():
    locale = install_custom_names(FakeLocale("fr_FR.UTF-8", {"Birth": "Naissance"}))
    assert locale.translation.gettext("_SIGN") == "Sait signer"
    assert locale.translation.gettext("_SOSA") == "Numéro Sosa"
    # le catalogue de Gramps garde la main sur ce qu'il connaît
    assert locale.translation.gettext("Birth") == "Naissance"
    # un texte inconnu reste tel quel
    assert locale.translation.gettext("_ZZZ") == "_ZZZ"


def test_installed_once():
    locale = FakeLocale("fr_FR.UTF-8")
    install_custom_names(locale)
    install_custom_names(locale)
    fallbacks = 0
    t = locale.translation
    while getattr(t, "_fallback", None) is not None:
        fallbacks += 1
        t = t._fallback
    assert fallbacks == 1


def test_other_languages_untouched():
    locale = install_custom_names(FakeLocale("en_US.UTF-8"))
    assert locale.translation.gettext("_SIGN") == "_SIGN"


def test_catalog_is_french_and_complete():
    names = _CustomNames()
    for tag, name in CUSTOM_TYPE_NAMES.items():
        assert names.gettext(tag) == name
        assert names.pgettext("ctx", tag) == name
        assert not name.startswith("_")
    assert YES_NO["YES"] == "Oui" and YES_NO["NO"] == "Non"


def test_real_gramps_locale_in_french():
    from gramps_webapi.api.util import get_locale_for_language

    locale = get_locale_for_language("fr")
    assert locale.translation.sgettext("_SIGN") == "Sait signer"
    assert locale.translation.sgettext("Birth") == "Naissance"
