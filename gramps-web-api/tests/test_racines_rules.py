"""Règle DegreesOfSeparation de Racines (racines/rules.py)."""

from gramps.gen.lib import ChildRef, Family, Person

from gramps_webapi.racines.rules import DegreesOfSeparation, register_rules


class FakeDb:
    def __init__(self):
        self.people = {}
        self.families = {}

    def add_person(self, handle, gid):
        p = Person()
        p.set_handle(handle)
        p.set_gramps_id(gid)
        self.people[handle] = p
        return p

    def add_family(self, handle, father=None, mother=None, children=()):
        f = Family()
        f.set_handle(handle)
        if father:
            f.set_father_handle(father)
            self.people[father].add_family_handle(handle)
        if mother:
            f.set_mother_handle(mother)
            self.people[mother].add_family_handle(handle)
        for c in children:
            ref = ChildRef()
            ref.ref = c
            f.add_child_ref(ref)
            self.people[c].add_parent_family_handle(handle)
        self.families[handle] = f

    def get_person_from_gramps_id(self, gid):
        return next((p for p in self.people.values() if p.gramps_id == gid), None)

    def get_person_from_handle(self, handle):
        return self.people.get(handle)

    def get_family_from_handle(self, handle):
        return self.families.get(handle)


def family_db():
    # grand-père GP + grand-mère GM -> père P ; P + mère M -> enfant E, sœur S
    db = FakeDb()
    for h in ["GP", "GM", "P", "M", "E", "S", "X"]:
        db.add_person(h, f"I{h}")
    db.add_family("F1", "GP", "GM", ["P"])
    db.add_family("F2", "P", "M", ["E", "S"])
    return db


def matches(db, gid, depth):
    rule = DegreesOfSeparation([gid, depth])
    rule.prepare(db, None)
    return {h for h, p in db.people.items() if rule.apply_to_one(db, p)}


def test_degrees():
    db = family_db()
    assert matches(db, "IE", 0) == {"E"}
    assert matches(db, "IE", 1) == {"E", "P", "M"}
    assert matches(db, "IE", 2) == {"E", "P", "M", "S", "GP", "GM"}
    # une personne sans lien n'est jamais reprise
    assert "X" not in matches(db, "IE", 10)


def test_spouse_is_one_link():
    db = family_db()
    assert matches(db, "IP", 1) == {"P", "M", "E", "S", "GP", "GM"}


def test_unknown_person_and_bad_depth():
    db = family_db()
    assert matches(db, "INCONNU", 3) == set()
    assert matches(db, "IE", "abc") == {"E", "P", "M"}


def test_registered_in_api():
    from gramps_webapi.api.resources.filters import get_rule_map

    register_rules()
    register_rules()
    assert get_rule_map("Person")["DegreesOfSeparation"] is DegreesOfSeparation
