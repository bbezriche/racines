"""Règles de filtre qui manquent à Gramps sans ses modules complémentaires.

L'écran Arbre > « Graphique relationnel » (et la roue « dans les deux
sens ») demande la règle ``DegreesOfSeparation``, qui vient du module
complémentaire « FilterRules » de Gramps : Racines n'embarque pas les modules
complémentaires, l'API répondait donc « Not Found » et l'écran restait vide.
Cette version la remplace, avec le même nom et les mêmes valeurs.
"""

from __future__ import annotations

from collections import deque

from gramps.gen.filters.rules import Rule


def _neighbours(db, person) -> set[str]:
    """Parents, enfants et conjoints d'une personne (poignées)."""
    found: set[str] = set()
    for family_handle in person.get_parent_family_handle_list():
        family = db.get_family_from_handle(family_handle)
        if family is None:
            continue
        for handle in (family.get_father_handle(), family.get_mother_handle()):
            if handle:
                found.add(handle)
    for family_handle in person.get_family_handle_list():
        family = db.get_family_from_handle(family_handle)
        if family is None:
            continue
        for handle in (family.get_father_handle(), family.get_mother_handle()):
            if handle and handle != person.handle:
                found.add(handle)
        for child_ref in family.get_child_ref_list():
            found.add(child_ref.ref)
    return found


class DegreesOfSeparation(Rule):
    """Les personnes à au plus N liens (parent, enfant, conjoint) d'une personne."""

    labels = ["Identifiant :", "Nombre de liens :"]
    name = "Personnes à moins de <N> liens de <personne>"
    category = "Filtres de parenté"
    description = (
        "Les personnes reliées à une personne par au plus N liens de famille "
        "(parent, enfant ou conjoint), elle comprise"
    )

    def prepare(self, db, user) -> None:
        self.selected: set[str] = set()
        start = db.get_person_from_gramps_id(self.list[0])
        if start is None:
            return
        try:
            depth = max(0, int(self.list[1]))
        except (TypeError, ValueError, IndexError):
            depth = 1
        self.selected.add(start.handle)
        queue = deque([(start.handle, 0)])
        while queue:
            handle, level = queue.popleft()
            if level >= depth:
                continue
            person = db.get_person_from_handle(handle)
            if person is None:
                continue
            for other in _neighbours(db, person):
                if other not in self.selected:
                    self.selected.add(other)
                    queue.append((other, level + 1))

    def apply_to_one(self, db, person) -> bool:
        return person.handle in self.selected

    # nom de la méthode dans le cœur de Gramps 6.0
    apply = apply_to_one

    def reset(self) -> None:
        self.selected = set()


def register_rules() -> None:
    """Ajoute les règles à celles de l'API (avant tout premier filtre)."""
    from ..api.resources import filters as api_filters

    person_rules = api_filters._ADDITIONAL_RULES.setdefault("Person", [])
    if DegreesOfSeparation not in person_rules:
        person_rules.append(DegreesOfSeparation)
    module = api_filters._NAMESPACE_MODULES["Person"]
    if not hasattr(module, "DegreesOfSeparation"):
        setattr(module, "DegreesOfSeparation", DegreesOfSeparation)
    api_filters._RULE_CLASS_CACHE.pop("Person", None)
