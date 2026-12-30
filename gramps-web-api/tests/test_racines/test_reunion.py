"""Réunir deux arbres : celui du père et celui de la mère."""

import hashlib
import unittest
from contextlib import contextmanager
from unittest.mock import patch

import pytest

from gramps_webapi.api.util import close_db, get_db_outside_request
from gramps_webapi.racines.reunion.matching import find_loop
from gramps_webapi.racines.trees import store

from .local_app import LocalApp, gedcom

URL = "/api/racines/trees/merge"

# L'arbre côté père : Claire, ses parents, et les ascendants de son père
PERE = gedcom(
    """0 @I1@ INDI
1 NAME Claire /Durand/
1 SEX F
1 BIRT
2 DATE 3 MAR 1970
2 PLAC Lyon, Rhône, France
1 FAMC @F1@
1 NOTE Aime la généalogie""",
    """0 @I2@ INDI
1 NAME Paul /Durand/
1 SEX M
1 BIRT
2 DATE 1940
2 PLAC Lyon, Rhône, France
1 OCCU Menuisier
1 FAMC @F2@
1 FAMS @F1@""",
    """0 @I3@ INDI
1 NAME Jeanne /Lefevre/
1 SEX F
1 BIRT
2 DATE ABT 1943
1 FAMS @F1@""",
    """0 @I4@ INDI
1 NAME Henri /Durand/
1 SEX M
1 FAMS @F2@
1 _SOSA 4
1 _ELIE @I2@""",
    """0 @F1@ FAM
1 HUSB @I2@
1 WIFE @I3@
1 CHIL @I1@
1 MARR
2 DATE 1965""",
    """0 @F2@ FAM
1 HUSB @I4@
1 CHIL @I2@""",
    """0 @S1@ SOUR
1 TITL Archives du Rhône""",
)

# L'arbre côté mère : les mêmes numéros désignent d'autres personnes
MERE = gedcom(
    """0 @I1@ INDI
1 NAME Jeanne /LEFÈVRE/
1 SEX F
1 BIRT
2 DATE 12 JUN 1942
2 PLAC Dijon, Côte-d'Or, France
1 DEAT
2 DATE 2001
1 FAMC @F1@
1 FAMS @F2@""",
    """0 @I2@ INDI
1 NAME Louis /LEFÈVRE/
1 SEX M
1 _SOSA 6
1 _ELIE @I1@
1 FAMS @F1@""",
    """0 @I3@ INDI
1 NAME Paul /DURAND/
1 SEX M
1 BIRT
2 DATE 5 MAY 1940
2 PLAC Lyon, Rhône, France
1 OCCU Menuisier
1 FAMS @F2@""",
    """0 @I4@ INDI
1 NAME Claire /DURAND/
1 SEX F
1 BIRT
2 DATE 3 MAR 1970
2 PLAC Lyon, Rhône, France
1 FAMC @F2@
1 NOTE Aime la généalogie""",
    """0 @I5@ INDI
1 NAME Marc /DURAND/
1 SEX M
1 BIRT
2 DATE 1973
1 FAMC @F2@""",
    """0 @F1@ FAM
1 HUSB @I2@
1 CHIL @I1@""",
    """0 @F2@ FAM
1 HUSB @I3@
1 WIFE @I1@
1 CHIL @I4@
1 CHIL @I5@
1 MARR
2 DATE 4 SEP 1965""",
    """0 @S1@ SOUR
1 TITL Archives du Rhône""",
)


class ReunionCase(unittest.TestCase):
    """Deux arbres ouverts depuis deux fichiers."""

    def setUp(self):
        self.app = LocalApp()
        self.addCleanup(self.app.close)

    def two(self, first: bytes = PERE, second: bytes = MERE) -> tuple[str, str]:
        ids = []
        for data, name in ((first, "Côté père"), (second, "Côté mère")):
            rv = self.app.open_file(data, f"{name}.ged", name=name)
            assert rv.status_code == 201, rv.json
            ids.append(rv.json["tree"]["id"])
        return ids[0], ids[1]

    def preview(self, first: str, second: str) -> dict:
        rv = self.app.call(
            "POST", f"{URL}/preview", json={"first": first, "second": second}
        )
        assert rv.status_code == 200, rv.json
        return rv.json

    def merge(self, first: str, second: str, pairs=None, **more):
        if pairs is None:
            pairs = [
                [p["first"]["handle"], p["second"]["handle"]]
                for p in self.preview(first, second)["pairs"]
            ]
        rv = self.app.call(
            "POST", URL, json={"first": first, "second": second, "pairs": pairs, **more}
        )
        self.app.wait()
        if rv.status_code == 201:
            self.app.use(rv)
        return rv

    @contextmanager
    def db(self, tree: str):
        with self.app.app.app_context():
            db = get_db_outside_request(
                tree=tree, view_private=True, readonly=True, user_id="x"
            )
            try:
                yield db
            finally:
                close_db(db)

    def people(self, tree: str) -> dict:
        """Fiches de l'arbre, par « Prénom NOM » (listes : doublons visibles)."""
        found: dict[str, list] = {}
        with self.db(tree) as db:
            for person in db.iter_people():
                name = person.get_primary_name()
                found.setdefault(
                    f"{name.get_first_name()} {name.get_surname().upper()}", []
                ).append(person)
        return found

    def check_links(self, tree: str) -> None:
        """Chaque renvoi existe, et personnes et familles se citent mutuellement."""
        with self.db(tree) as db:
            handles = {
                cls: set(getattr(db, f"get_{cls}_handles")())
                for cls in (
                    "person family event place source citation repository media note tag"
                ).split()
            }
            ids = [p.gramps_id for p in db.iter_people()]
            assert len(ids) == len(set(ids))
            for plural in "people families events places sources citations media".split():
                for obj in getattr(db, f"iter_{plural}")():
                    for cls, ref in obj.get_referenced_handles_recursively():
                        assert ref in handles[cls.lower()], (plural, cls, ref)
            for family in db.iter_families():
                for parent in (family.get_father_handle(), family.get_mother_handle()):
                    if parent:
                        person = db.get_person_from_handle(parent)
                        assert person.get_family_handle_list().count(family.handle) == 1
                for ref in family.get_child_ref_list():
                    child = db.get_person_from_handle(ref.ref)
                    listed = child.get_parent_family_handle_list()
                    assert listed.count(family.handle) == 1
            for person in db.iter_people():
                for handle in person.get_family_handle_list():
                    family = db.get_family_from_handle(handle)
                    assert person.handle in (
                        family.get_father_handle(),
                        family.get_mother_handle(),
                    )

    def fingerprint(self, tree: str) -> str:
        with self.app.app.app_context():
            path = store.tree_path(tree) / store.DB_FILE
        import sqlite3

        with sqlite3.connect(path) as con:
            return hashlib.sha256("\n".join(con.iterdump()).encode()).hexdigest()


def person(number: int, name: str, sex: str = "M", *lines: str) -> str:
    return "\n".join([f"0 @I{number}@ INDI", f"1 NAME {name}", f"1 SEX {sex}", *lines])


def born(date: str = "", place: str = "") -> str:
    lines = ["1 BIRT", f"2 DATE {date}" if date else "", f"2 PLAC {place}" if place else ""]
    return "\n".join(line for line in lines if line)


def family(number: int, husband: int | None, wife: int | None, *children: int) -> str:
    lines = [f"0 @F{number}@ FAM"]
    lines += [f"1 HUSB @I{husband}@"] if husband else []
    lines += [f"1 WIFE @I{wife}@"] if wife else []
    return "\n".join(lines + [f"1 CHIL @I{child}@" for child in children])


class TestElieHabits(ReunionCase):
    """Ce qu'on trouve dans de vrais fichiers ELIE (personnes inventées)."""

    def pairs(self, first: str, second: str) -> dict:
        return {
            (p["first"]["name"], p["second"]["name"]): p
            for p in self.preview(first, second)["pairs"]
        }

    def test_ok_after_a_checked_name(self):
        """« MOREL OK » : elle a vérifié la fiche, le nom est MOREL."""

        def tree(father: str, child: str) -> bytes:
            return gedcom(
                person(1, f"Pierre /{father}/", "M", "1 FAMS @F1@"),
                person(2, f"Rose /{child}/", "F", born("7 JAN 1801", "Blois"), "1 FAMC @F1@"),
                family(1, 1, None, 2),
            )

        first, second = self.two(tree("Morel OK", "Morel"), tree("Morel", "Morel OK"))
        found = self.pairs(first, second)
        self.assertEqual(len(found), 2)
        self.assertTrue(all(p["sure"] for p in found.values()), found)
        rv = self.merge(first, second)
        self.assertEqual(rv.json["report"]["differences"], [])
        # la marque reste, sur les deux fiches
        people = self.people(rv.json["tree"]["id"])
        self.assertEqual(set(people), {"Pierre MOREL OK", "Rose MOREL OK"})
        self.assertEqual(people["Rose MOREL OK"][0].get_alternate_names(), [])

    def test_two_spellings_in_one_name(self):
        def tree(name: str) -> bytes:
            return gedcom(
                person(1, f"Jeanne /{name}/", "F", born("7 JAN 1701", "Blois"),
                       "1 DEAT", "2 DATE 4 MAR 1760")
            )

        first, second = self.two(tree("Galis ou Valis"), tree("Valis"))
        [pair] = self.pairs(first, second).values()
        self.assertTrue(pair["sure"], pair)

    def test_republican_date_is_the_same_day(self):
        def tree(date: str) -> bytes:
            return gedcom(person(1, "Rose /Morel/", "F", born(date, "Blois"),
                                 "1 DEAT", "2 DATE 4 MAR 1860"))

        first, second = self.two(tree("@#DFRENCH R@ 15 FLOR 8"), tree("5 MAY 1800"))
        [pair] = self.pairs(first, second).values()
        self.assertTrue(pair["sure"], pair)
        self.assertIn("même date de naissance", pair["reasons_fr"])
        self.assertEqual(self.merge(first, second).json["report"]["differences"], [])

    def test_a_namesake_born_another_day_is_no_doubt(self):
        def one(number: int, date: str) -> str:
            return person(number, "Jean, Baptiste /Morel/", "M", born(date, "Blois"),
                          "1 DEAT", "2 DATE 17 MAY 1813", "2 PLAC Blois")

        both = gedcom(one(1, "1 MAR 1745"), one(2, "3 OCT 1745"))
        first, second = self.two(both, gedcom(*reversed([one(3, "1 MAR 1745"), one(4, "3 OCT 1745")])))
        found = self.preview(first, second)["pairs"]
        self.assertEqual(len(found), 2)
        for pair in found:
            self.assertTrue(pair["sure"], pair)
            self.assertEqual(pair["first"]["birth"], pair["second"]["birth"])

    def test_town_written_with_another_letter(self):
        """Un seul baptême, et l'autre écriture du lieu dite une seule fois."""

        def tree(town: str) -> bytes:
            return gedcom(
                *(
                    person(n, f"{name} /Morel/", "M", born(f"{n} JAN 1701", f"{town}, , , ,"))
                    for n, name in enumerate(("Jean", "Luc", "Marc"), 1)
                )
            )

        first, second = self.two(tree("Villebrumier"), tree("Villebrumiez"))
        rv = self.merge(first, second)
        [difference] = rv.json["report"]["differences"]
        self.assertEqual(
            (difference["what"], difference["first"], difference["second"], difference["kept"]),
            ("lieu", "Villebrumier", "Villebrumiez", "Villebrumier"),
        )
        jean = self.people(rv.json["tree"]["id"])["Jean MOREL"][0]
        self.assertEqual(len(jean.get_event_ref_list()), 1)

    def test_unknown_mother_gets_her_name(self):
        """« ? ? » dans un arbre, Rose dans l'autre : c'est Rose, dans les deux sens."""

        def tree(mother: str) -> bytes:
            return gedcom(
                person(1, "Paul /Morel/", "M", born("7 JAN 1801", "Blois"), "1 FAMC @F1@"),
                person(2, "Luc /Morel/", "M", "1 FAMS @F1@"),
                person(3, mother, "F", "1 FAMS @F1@"),
                family(1, 2, 3, 1),
            )

        named, unknown = self.two(tree("Rose /Petit/"), tree("? /?/"))
        for first, second in ((named, unknown), (unknown, named)):
            rv = self.merge(first, second)
            self.assertEqual(rv.json["report"]["differences"], [])
            people = self.people(rv.json["tree"]["id"])
            self.assertEqual(set(people), {"Paul MOREL", "Luc MOREL", "Rose PETIT"})
            self.assertEqual(people["Rose PETIT"][0].get_alternate_names(), [])
            self.check_links(rv.json["tree"]["id"])

    def shared_unknown(self, named: bool) -> bytes:
        """Trois couples ; une seule fiche « ? ? » pour toutes les mères, ou leurs noms."""
        records = []
        for n, name in enumerate(("Morel", "Petit", "Roche")):
            records += [
                person(10 + n, f"Paul /{name}/", "M", born(f"{n + 1} JAN 1801", "Blois"),
                       f"1 FAMC @F{n + 1}@"),
                person(20 + n, f"Luc /{name}/", "M", f"1 FAMS @F{n + 1}@"),
                family(n + 1, 20 + n, 30 + n if named else 30, 10 + n),
            ]
        if named:
            records += [
                person(30 + n, f"{first} /Blanc/", "F", f"1 FAMS @F{n + 1}@")
                for n, first in enumerate(("Anne", "Rose", "Zoé"))
            ]
        else:
            records.append(person(30, "? /?/", "F", *(f"1 FAMS @F{n}@" for n in (1, 2, 3))))
        return gedcom(*records)

    def test_one_unknown_card_for_several_couples(self):
        """La fiche « ? ? » partagée ne devient pas la mère nommée de tous."""
        named, unknown = self.two(self.shared_unknown(True), self.shared_unknown(False))
        for first, second in ((named, unknown), (unknown, named)):
            preview = self.preview(first, second)["pairs"]
            names = " ".join(p[side]["name"] for p in preview for side in ("first", "second"))
            self.assertNotIn("BLANC", names)
            rv = self.merge(first, second)
            tree = rv.json["tree"]["id"]
            self.assertEqual(rv.json["report"]["differences"], [])
            self.check_links(tree)
            people = self.people(tree)
            with self.db(tree) as db:
                for child, mother in (("Paul MOREL", "Anne"), ("Paul PETIT", "Rose"), ("Paul ROCHE", "Zoé")):
                    [handle] = people[child][0].get_parent_family_handle_list()
                    found = db.get_family_from_handle(handle).get_mother_handle()
                    name = db.get_person_from_handle(found).get_primary_name()
                    self.assertEqual(name.get_first_name(), mother)

    def test_unknown_card_is_kept_where_nobody_is_named(self):
        """Un seul parent d'un côté, « ? ? » de l'autre : rien ne se perd."""
        base = (
            person(1, "Paul /Morel/", "M", born("7 JAN 1801", "Blois"), "1 FAMC @F1@"),
            person(2, "Luc /Morel/", "M", "1 FAMS @F1@"),
        )
        first, second = self.two(
            gedcom(*base, family(1, 2, None, 1)),
            gedcom(*base, person(3, "? /?/", "F", "1 FAMS @F1@"), family(1, 2, 3, 1)),
        )
        rv = self.merge(first, second)
        self.assertEqual(rv.json["report"]["people"], 3)
        self.check_links(rv.json["tree"]["id"])

    def test_unknown_relatives_are_not_shown(self):
        """« en couple avec ; , » n'aide personne à reconnaître Luc."""
        people = [
            person(1, "Paul /Morel/", "M", born("7 JAN 1801", "Blois"), "1 FAMC @F1@"),
            person(2, "Luc /Morel/", "M", born("1770", "Blois"), "1 FAMS @F1@"),
            person(3, ", /;/", "F", "1 FAMS @F1@"),
            family(1, 2, 3, 1),
        ]
        first, second = self.two(gedcom(*people), gedcom(*reversed(people)))
        pairs = {p["first"]["name"]: p for p in self.preview(first, second)["pairs"]}
        self.assertEqual(pairs["Luc MOREL"]["first"]["partners"], [])
        self.assertEqual(pairs["Paul MOREL"]["first"]["parents"], ["Luc MOREL"])

    def test_unknown_card_that_says_something_stays(self):
        """« ? ? » née en 1770 à Blois : une vraie personne, on n'y touche pas."""

        def tree(mother: str, *lines: str) -> bytes:
            return gedcom(
                person(1, "Paul /Morel/", "M", born("7 JAN 1801", "Blois"), "1 FAMC @F1@"),
                person(3, mother, "F", *lines, "1 FAMS @F1@"),
                family(1, None, 3, 1),
            )

        first, second = self.two(
            tree("? /?/", born("1770", "Blois")), tree("Rose /Petit/", born("1779", "Tours"))
        )
        rv = self.merge(first, second)
        people = self.people(rv.json["tree"]["id"])
        self.assertEqual(rv.json["report"]["people"], 3, people)
        [difference] = rv.json["report"]["differences"]
        self.assertEqual(difference["what"], "parents")

    def test_two_couples_of_parents_on_one_card(self):
        """Le second arbre suit l'autre couple déjà saisi dans le premier."""
        first = gedcom(
            person(1, "Paul /Morel/", "M", born("7 JAN 1801", "Blois"), "1 FAMC @F1@", "1 FAMC @F2@"),
            person(2, "Luc /Morel/", "M", "1 FAMS @F1@"),
            person(3, "Rose /Petit/", "F", "1 FAMS @F1@"),
            person(4, "Luc /Morel/", "M", "1 FAMS @F2@"),
            person(5, "Anne /Roche/", "F", "1 FAMS @F2@"),
            family(1, 2, 3, 1),
            family(2, 4, 5, 1),
        )
        second = gedcom(
            person(1, "Paul /Morel/", "M", born("7 JAN 1801", "Blois"), "1 FAMC @F1@"),
            person(4, "Luc /Morel/", "M", "1 FAMS @F1@"),
            person(5, "Anne /Roche/", "F", "1 FAMS @F1@"),
            family(1, 4, 5, 1),
        )
        rv = self.merge(*self.two(first, second))
        # les deux couples étaient déjà là : ce n'est pas la réunion
        self.assertEqual(rv.json["report"]["differences"], [])
        self.assertEqual(rv.json["report"]["people"], 5)


class TestPreview(ReunionCase):
    def test_finds_the_common_people(self):
        first, second = self.two()
        found = self.preview(first, second)
        names = {(p["first"]["name"], p["second"]["name"]) for p in found["pairs"]}
        self.assertEqual(
            names,
            {
                ("Claire DURAND", "Claire DURAND"),
                ("Paul DURAND", "Paul DURAND"),
                ("Jeanne LEFEVRE", "Jeanne LEFÈVRE"),
            },
        )
        self.assertTrue(all(p["sure"] for p in found["pairs"]), found["pairs"])
        self.assertEqual(found["suggested_name"], "Côté père et Côté mère")
        claire = next(p for p in found["pairs"] if "Claire" in p["first"]["name"])
        self.assertEqual(claire["first"]["parents"], ["Paul DURAND", "Jeanne LEFEVRE"])
        self.assertIn("3 mars 1970", claire["first"]["birth"])
        self.assertIn("Lyon", claire["first"]["birth"])
        self.assertTrue(claire["reasons_fr"])
        jeanne = next(p for p in found["pairs"] if "Jeanne" in p["first"]["name"])
        self.assertIn("vers 1943", jeanne["first"]["birth"])
        self.assertEqual(jeanne["second"]["partners"], ["Paul DURAND"])
        self.assertIn("2001", jeanne["second"]["death"])

    def test_nobody_in_common(self):
        other = gedcom("0 @I1@ INDI\n1 NAME Zoé /Quentin/\n1 SEX F")
        first, second = self.two(PERE, other)
        self.assertEqual(self.preview(first, second)["pairs"], [])
        rv = self.merge(first, second, [])
        self.assertEqual(rv.status_code, 201)
        self.assertEqual(rv.json["report"]["people"], 5)
        self.check_links(rv.json["tree"]["id"])

    def test_namesakes_are_to_be_checked(self):
        """Trois « Jean Martin » sans date : aucun n'est réuni d'office."""
        jean = "0 @I{}@ INDI\n1 NAME Jean /Martin/\n1 SEX M"
        first, second = self.two(
            gedcom(jean.format(1), jean.format(2)), gedcom(jean.format(1))
        )
        self.assertFalse(any(p["sure"] for p in self.preview(first, second)["pairs"]))

    def test_same_birth_but_other_parents_is_shown(self):
        """La mère sous son nom d'épouse ici, de jeune fille là : à vérifier."""

        def tree(mother: str) -> bytes:
            return gedcom(
                "0 @I1@ INDI\n1 NAME Anne /Petit/\n1 SEX F\n1 BIRT\n"
                "2 DATE 7 JAN 1901\n2 PLAC Blois\n1 FAMC @F1@",
                f"0 @I2@ INDI\n1 NAME Rose /{mother}/\n1 SEX F\n1 FAMS @F1@",
                "0 @F1@ FAM\n1 WIFE @I2@\n1 CHIL @I1@",
            )

        first, second = self.two(tree("Petit"), tree("Moreau"))
        pairs = self.preview(first, second)["pairs"]
        anne = next(p for p in pairs if p["first"]["name"].startswith("Anne"))
        self.assertFalse(anne["sure"])
        self.assertIn("mais parents différents", anne["reasons_fr"])

    def test_known_child_reveals_a_mother_with_another_name(self):
        """Claire est reconnue : sa mère, nommée autrement, est proposée."""

        def tree(mother: str, day: str) -> bytes:
            return gedcom(
                "0 @I1@ INDI\n1 NAME Paul /Petit/\n1 SEX M\n1 BIRT\n"
                "2 DATE 7 JAN 1901\n2 PLAC Blois\n1 DEAT\n2 DATE 8 FEB 1980\n1 FAMS @F1@",
                f"0 @I2@ INDI\n1 NAME Rose /{mother}/\n1 SEX F\n1 BIRT\n2 DATE {day}\n"
                "1 FAMS @F1@",
                "0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@",
            )

        first, second = self.two(tree("Petit", "1903"), tree("Moreau", "1903"))
        pairs = {p["first"]["name"]: p for p in self.preview(first, second)["pairs"]}
        self.assertTrue(pairs["Paul PETIT"]["sure"])
        rose = pairs["Rose PETIT"]
        self.assertFalse(rose["sure"])
        self.assertIn("mais noms différents (Petit / Moreau)", rose["reasons_fr"])
        self.assertIn("en couple avec Paul Petit dans les deux arbres", rose["reasons_fr"])

    def test_known_husband_but_other_birth_year(self):
        def tree(year: str) -> bytes:
            return gedcom(
                "0 @I1@ INDI\n1 NAME Paul /Petit/\n1 SEX M\n1 BIRT\n"
                "2 DATE 7 JAN 1901\n2 PLAC Blois\n1 DEAT\n2 DATE 8 FEB 1980\n1 FAMS @F1@",
                f"0 @I2@ INDI\n1 NAME Rose /Moreau/\n1 SEX F\n1 BIRT\n2 DATE {year}\n"
                "1 FAMS @F1@",
                "0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@",
            )

        first, second = self.two(tree("1903"), tree("1909"))
        pairs = {p["first"]["name"]: p for p in self.preview(first, second)["pairs"]}
        rose = pairs["Rose MOREAU"]
        self.assertFalse(rose["sure"])
        self.assertIn(
            "mais dates de naissance différentes (1903 / 1909)", rose["reasons_fr"]
        )

    def test_brothers_are_not_the_same(self):
        """Mêmes parents reconnus, prénoms différents : deux enfants."""

        def tree(child: str) -> bytes:
            return gedcom(
                "0 @I1@ INDI\n1 NAME Paul /Petit/\n1 SEX M\n1 BIRT\n"
                "2 DATE 7 JAN 1901\n2 PLAC Blois\n1 DEAT\n2 DATE 8 FEB 1980\n1 FAMS @F1@",
                f"0 @I2@ INDI\n1 NAME {child} /Petit/\n1 SEX M\n1 FAMC @F1@",
                "0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@",
            )

        first, second = self.two(tree("Luc"), tree("Marc"))
        names = [p["first"]["name"] for p in self.preview(first, second)["pairs"]]
        self.assertEqual(names, ["Paul PETIT"])

    def test_nearly_empty_parents_are_recognised_by_their_child(self):
        """Un père réduit à son nom, une mère sans nom : par leur enfant."""
        tree = gedcom(
            "0 @I1@ INDI\n1 NAME Anne /Petit/\n1 SEX F\n1 BIRT\n2 DATE 7 JAN 1901\n"
            "2 PLAC Blois\n1 DEAT\n2 DATE 8 FEB 1980\n1 FAMC @F1@",
            "0 @I2@ INDI\n1 NAME /Petit/\n1 SEX M\n1 FAMS @F1@",
            "0 @I3@ INDI\n1 SEX F\n1 FAMS @F1@",
            "0 @F1@ FAM\n1 HUSB @I2@\n1 WIFE @I3@\n1 CHIL @I1@",
        )
        first, second = self.two(tree, tree + b"\n")
        pairs = self.preview(first, second)["pairs"]
        self.assertEqual([p["sure"] for p in pairs], [True] * 3)
        self.assertEqual(self.merge(first, second).json["report"]["people"], 3)

    def test_two_children_with_the_same_name(self):
        """Louis mort jeune, puis un second Louis : à elle de dire lequel."""
        father = (
            "0 @I1@ INDI\n1 NAME Paul /Petit/\n1 SEX M\n1 BIRT\n2 DATE 7 JAN 1901\n"
            "2 PLAC Blois\n1 DEAT\n2 DATE 8 FEB 1980\n1 FAMS @F1@"
        )
        louis = "0 @I{}@ INDI\n1 NAME Louis /Petit/\n1 SEX M\n{}1 FAMC @F1@"
        first, second = self.two(
            gedcom(
                father,
                louis.format(2, "1 BIRT\n2 DATE 1925\n"),
                louis.format(3, "1 BIRT\n2 DATE 1928\n"),
                "0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n1 CHIL @I3@",
            ),
            gedcom(
                father,
                louis.format(2, ""),
                "0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@",
            ),
        )
        pairs = {p["first"]["name"]: p for p in self.preview(first, second)["pairs"]}
        self.assertTrue(pairs["Paul PETIT"]["sure"])
        self.assertFalse(pairs["Louis PETIT"]["sure"])

    def test_search_in_a_closed_tree(self):
        first, _second = self.two()
        found = self.app.get(f"/api/racines/trees/{first}/people?q=lefèv jea")
        self.assertEqual([p["name"] for p in found], ["Jeanne LEFEVRE"])
        self.assertEqual(self.app.get(f"/api/racines/trees/{first}/people?q="), [])
        self.assertEqual(self.app.get(f"/api/racines/trees/{first}/people?q=xyz"), [])


class TestMerge(ReunionCase):
    def test_two_sides_become_one_tree(self):
        first, second = self.two()
        before = self.fingerprint(first), self.fingerprint(second)
        rv = self.merge(first, second)
        self.assertEqual(rv.status_code, 201, rv.json)
        tree, report = rv.json["tree"]["id"], rv.json["report"]
        self.assertEqual(self.app.current, tree)
        self.assertEqual(rv.json["tree"]["name"], "Côté père et Côté mère")
        self.assertEqual(report["people"], 6)
        self.assertEqual(report["people_merged"], 3)
        self.assertEqual(report["people_added"], 2)
        self.assertEqual(report["families_merged"], 1)
        self.check_links(tree)

        people = self.people(tree)
        self.assertEqual(
            {name: len(found) for name, found in people.items()},
            {
                "Claire DURAND": 1,
                "Paul DURAND": 1,
                "Jeanne LEFÈVRE": 1,
                "Henri DURAND": 1,
                "Louis LEFÈVRE": 1,
                "Marc DURAND": 1,
            },
        )
        # les deux arbres de départ n'ont pas bougé et sont toujours là
        self.assertEqual(before, (self.fingerprint(first), self.fingerprint(second)))
        self.assertEqual(
            set(self.app.trees()), {"Côté père", "Côté mère", "Côté père et Côté mère"}
        )
        # Claire a ses quatre branches : c'est d'elle que part l'arbre
        self.assertEqual(report["home_person"], people["Claire DURAND"][0].gramps_id)

    def test_details_are_completed_not_repeated(self):
        first, second = self.two()
        tree = self.merge(first, second).json["tree"]["id"]
        people = self.people(tree)
        with self.db(tree) as db:

            def events(name: str) -> list[tuple[str, str]]:
                found = []
                for ref in people[name][0].get_event_ref_list():
                    event = db.get_event_from_handle(ref.ref)
                    date = event.get_date_object()
                    found.append((event.get_type().xml_str(), str(date)))
                return sorted(found)

            # « 1940 » + « 5 mai 1940 » : une seule naissance, la plus précise
            self.assertEqual(
                events("Paul DURAND"), [("Birth", "1940-05-05"), ("Occupation", "0000-00-00")]
            )
            self.assertEqual(
                events("Jeanne LEFÈVRE"), [("Birth", "1942-06-12"), ("Death", "2001-00-00")]
            )
            jeanne = people["Jeanne LEFÈVRE"][0]
            self.assertIsNotNone(jeanne.get_birth_ref())
            self.assertIsNotNone(jeanne.get_death_ref())
            self.assertEqual(jeanne.get_alternate_names(), [])
            self.assertEqual(jeanne.get_attribute_list(), [])
            claire = people["Claire DURAND"][0]
            notes = [db.get_note_from_handle(h).get() for h in claire.get_note_list()]
            self.assertEqual(notes.count("Aime la généalogie"), 1)
            family = db.get_family_from_handle(jeanne.get_family_handle_list()[0])
            self.assertEqual(len(family.get_child_ref_list()), 2)
            (marriage,) = family.get_event_ref_list()
            wedding = db.get_event_from_handle(marriage.ref)
            self.assertEqual(str(wedding.get_date_object()), "1965-09-04")
            titles = [s.get_title() for s in db.iter_sources()]
            self.assertEqual(titles.count("Archives du Rhône"), 1)
            lyon = [p for p in db.iter_places() if "Lyon" in p.get_title()]
            self.assertEqual(len(lyon), 1)

    def test_a_vague_date_gives_way_and_is_reported(self):
        first, second = self.two()
        report = self.merge(first, second).json["report"]
        births = [d for d in report["differences"] if d["what"] == "naissance"]
        self.assertEqual(len(births), 1, report["differences"])
        self.assertEqual(births[0]["name"], "Jeanne LEFEVRE")
        jeanne = self.people(self.app.current)["Jeanne LEFÈVRE"][0]
        self.assertEqual(births[0]["gramps_id"], jeanne.gramps_id)
        self.assertEqual(births[0]["first"], "vers 1943")
        self.assertEqual(births[0]["second"], "12 juin 1942")
        self.assertEqual(births[0]["kept"], "12 juin 1942")
        self.assertEqual(self.app.get(f"{URL}/report"), report)

    def test_contradictions_keep_both(self):
        anna = "0 @I1@ INDI\n1 NAME Anna /Roy/\n1 SEX F\n1 BIRT\n2 DATE {}\n2 PLAC {}"
        first, second = self.two(
            gedcom(anna.format("3 MAR 1901", "Blois")),
            gedcom(anna.format("4 APR 1901", "Tours")),
        )
        pairs = [
            [
                self.people(first)["Anna ROY"][0].handle,
                self.people(second)["Anna ROY"][0].handle,
            ]
        ]
        rv = self.merge(first, second, pairs)
        (difference,) = rv.json["report"]["differences"]
        self.assertEqual(difference["what"], "naissance")
        self.assertEqual(difference["first"], "3 mars 1901, Blois")
        self.assertEqual(difference["second"], "4 avril 1901, Tours")
        self.assertIsNone(difference["kept"])
        tree = rv.json["tree"]["id"]
        self.assertEqual(
            len(self.people(tree)["Anna ROY"][0].get_event_ref_list()), 2
        )

    def test_two_names_and_two_couples_of_parents(self):
        def tree(name: str, father: str) -> bytes:
            return gedcom(
                f"0 @I1@ INDI\n1 NAME Anna /{name}/\n1 FAMC @F1@",
                f"0 @I2@ INDI\n1 NAME {father} /{name}/\n1 SEX M\n1 FAMS @F1@",
                "0 @F1@ FAM\n1 HUSB @I2@\n1 CHIL @I1@",
            )

        first, second = self.two(tree("Roy", "Luc"), tree("Blanc", "Yves"))
        pair = [
            self.people(first)["Anna ROY"][0].handle,
            self.people(second)["Anna BLANC"][0].handle,
        ]
        rv = self.merge(first, second, [pair])
        found = {
            d["what"]: (d["first"], d["second"]) for d in rv.json["report"]["differences"]
        }
        self.assertEqual(found["nom"], ("Anna ROY", "Anna BLANC"))
        self.assertEqual(found["parents"], ("Luc ROY", "Yves BLANC"))
        self.check_links(rv.json["tree"]["id"])

    def test_numbers_and_original_lines_follow(self):
        """Les lignes propres à ELIE citent toujours la bonne personne."""
        first, second = self.two()
        tree = self.merge(first, second).json["tree"]["id"]
        people = self.people(tree)
        rv = self.app.call("GET", "/api/racines/gedcom/export")
        if rv.status_code == 404:
            rv = self.app.call("GET", "/api/exporters/ged/file")
        text = rv.get_data(as_text=True)
        louis = text.split(f"@{people['Louis LEFÈVRE'][0].gramps_id}@ INDI", 1)[1]
        louis = louis.split("\n0 ", 1)[0]
        self.assertIn("_SOSA 6", louis)
        jeanne = people["Jeanne LEFÈVRE"][0].gramps_id
        self.assertIn(f"_ELIE @{jeanne}@", louis)
        henri = text.split(f"@{people['Henri DURAND'][0].gramps_id}@ INDI", 1)[1]
        paul = people["Paul DURAND"][0].gramps_id
        self.assertIn(f"_ELIE @{paul}@", henri.split("\n0 ", 1)[0])

    def test_photos_are_copied_beside_each_other(self):
        """Deux photos différentes du même nom ; chacune garde la sienne."""
        photos = {"Paul": b"\x89PNG photo du pere", "Rose": b"\x89PNG photo de la mere"}
        ids = []
        for name, content in photos.items():
            (self.app.documents / "photo.png").write_bytes(content)
            rv = self.app.open_file(
                gedcom(
                    f"0 @I1@ INDI\n1 NAME {name} /Roy/\n1 OBJE @O1@",
                    f"0 @O1@ OBJE\n1 FILE {self.app.documents / 'photo.png'}\n2 FORM png\n2 TITL Portrait",
                ),
                f"{name}.ged",
                name=name,
            )
            self.assertEqual(rv.json["media"]["copied"], 1, rv.json["media"])
            ids.append(rv.json["tree"]["id"])
        rv = self.merge(*ids, [])
        self.assertEqual(rv.json["report"]["photos_missing"], 0)
        media = self.app.get("/api/media/")
        self.assertEqual(len({m["path"] for m in media}), 2)
        seen = {
            self.app.call("GET", f"/api/media/{m['handle']}/file").get_data()
            for m in media
        }
        self.assertEqual(seen, set(photos.values()))
        # supprimer un arbre de départ ne retire pas ses photos de la réunion
        self.app.call("DELETE", f"/api/racines/trees/{ids[1]}")
        for m in media:
            rv = self.app.call("GET", f"/api/media/{m['handle']}/file")
            self.assertEqual(rv.status_code, 200)

    def test_a_copy_of_the_same_tree(self):
        """Le même arbre deux fois : personne en double, rien de perdu."""
        first, second = self.two(PERE, PERE.replace(b"1 SOUR Test", b"1 SOUR Autre"))
        rv = self.merge(first, second)
        self.assertEqual(rv.json["report"]["people"], 4)
        self.assertEqual(rv.json["report"]["differences"], [])
        self.check_links(rv.json["tree"]["id"])

    def test_union_can_be_merged_with_a_third(self):
        first, second = self.two()
        union = self.merge(first, second).json["tree"]["id"]
        third = self.app.open_file(
            gedcom("0 @I1@ INDI\n1 NAME Marc /Durand/\n1 SEX M\n1 BIRT\n2 DATE 1973"),
            "3.ged",
            name="Troisième",
        ).json["tree"]["id"]
        marc = [
            self.people(union)["Marc DURAND"][0].handle,
            self.people(third)["Marc DURAND"][0].handle,
        ]
        rv = self.merge(union, third, [marc], name="Toute la famille")
        self.assertEqual(rv.json["tree"]["name"], "Toute la famille")
        self.assertEqual(rv.json["report"]["people"], 6)

    def test_two_unions_of_the_same_origin(self):
        """Mêmes fiches des deux côtés (copie d'un arbre) : reconnues sans hésiter."""
        first, second = self.two()
        union = self.merge(first, second).json["tree"]["id"]
        pairs = self.preview(first, union)["pairs"]
        self.assertEqual(len(pairs), 4)
        self.assertTrue(all(p["sure"] for p in pairs))
        rv = self.merge(first, union)
        self.assertEqual(rv.json["report"]["people"], 6)
        self.check_links(rv.json["tree"]["id"])

    def test_ignored_duplicates_follow(self):
        first, second = self.two()
        mine, theirs = self.people(first), self.people(second)
        for tree, a, b in (
            (first, mine["Henri DURAND"], mine["Paul DURAND"]),
            (second, theirs["Marc DURAND"], theirs["Paul DURAND"]),
        ):
            self.app.open(tree)
            rv = self.app.call(
                "POST",
                "/api/racines/duplicates/ignore",
                json={"handle1": a[0].handle, "handle2": b[0].handle},
            )
            self.assertLess(rv.status_code, 300, rv.json)
        tree = self.merge(first, second).json["tree"]["id"]
        from gramps_webapi.racines.duplicates import load_ignored

        with self.app.app.app_context():
            kept = {frozenset(p) for p in load_ignored(tree)}
        people = self.people(tree)
        self.assertEqual(
            kept,
            {
                frozenset({people[a][0].handle, people["Paul DURAND"][0].handle})
                for a in ("Henri DURAND", "Marc DURAND")
            },
        )


class TestRefusals(ReunionCase):
    def refused(self, first, second, pairs, *words):
        before = set(self.app.trees())
        rv = self.merge(first, second, pairs)
        self.assertEqual(rv.status_code, 422, rv.json)
        for word in words:
            self.assertIn(word, rv.json["error"]["message"])
        self.assertEqual(set(self.app.trees()), before)

    def test_same_tree_twice(self):
        first, _second = self.two()
        self.refused(first, first, [], "deux arbres différents")

    def test_unknown_tree(self):
        first, _second = self.two()
        rv = self.merge(first, "inconnu", [])
        self.assertEqual(rv.status_code, 404)

    def test_badly_written_pairs(self):
        first, second = self.two()
        self.refused(first, second, [["a"]], "personnes communes")
        self.refused(first, second, "a", "personnes communes")

    def test_impossible_choices(self):
        first, second = self.two()
        mine = {n: p[0].handle for n, p in self.people(first).items()}
        other = {n: p[0].handle for n, p in self.people(second).items()}
        claire, paul = mine["Claire DURAND"], mine["Paul DURAND"]
        self.refused(first, second, [["x", "y"]], "n'existe plus")
        self.refused(
            first,
            second,
            [[claire, other["Claire DURAND"]], [claire, other["Jeanne LEFÈVRE"]]],
            "Claire DURAND",
            "une seule",
        )
        self.refused(first, second, [[paul, other["Jeanne LEFÈVRE"]]], "même sexe")
        # Henri, père de Paul, ne peut pas être aussi Marc, fils de Paul
        self.refused(
            first,
            second,
            [
                [mine["Henri DURAND"], other["Marc DURAND"]],
                [paul, other["Paul DURAND"]],
            ],
            "son propre ancêtre",
            "Paul DURAND",
        )

    def test_a_failure_leaves_nothing_behind(self):
        first, second = self.two()
        before = set(self.app.trees())
        with patch(
            "gramps_webapi.racines.reunion.routes.Union.write", side_effect=OSError("x")
        ):
            rv = self.merge(first, second)
        self.assertEqual(rv.status_code, 500)
        self.assertIn("n'ont pas été modifiés", rv.json["error"]["message"])
        self.assertEqual(set(self.app.trees()), before)

    def test_name_already_taken(self):
        first, second = self.two()
        rv = self.merge(first, second, [], name="Côté père")
        self.assertIn(rv.status_code, (409, 422))

    def test_no_report_for_an_ordinary_tree(self):
        self.two()
        self.assertEqual(self.app.call("GET", f"{URL}/report").status_code, 404)


@pytest.mark.parametrize(
    "parents,same,expected",
    [
        ({"a": ["b"], "b": ["c"]}, {}, []),
        ({"a": ["b"], "c": ["d"]}, {"d": "a", "c": "b"}, ["a", "b"]),
        ({"a": ["b"], "b": ["a"]}, {}, ["a", "b"]),
    ],
)
def test_find_loop(parents, same, expected):
    assert sorted(find_loop(parents, same)) == expected


def test_names_after_de_are_elided():
    from gramps_webapi.racines.reunion.matching import de

    assert de("Marie Durand") == "de Marie Durand"
    assert de("Émile Petit") == "d'Émile Petit"
    assert de("") == "de "
