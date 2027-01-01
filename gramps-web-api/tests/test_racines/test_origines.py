"""De quel arbre vient chaque personne d'un arbre réuni (« Tout l'arbre »)."""

import json
import os
import sqlite3
from contextlib import closing

from gramps_webapi.racines.reunion import origins
from gramps_webapi.racines.trees import store

from .local_app import gedcom
from .test_reunion import MERE, PERE, ReunionCase, born, family, person

BOTH = ["Claire Durand", "Jeanne LEFÈVRE", "Paul Durand"]


class OriginsCase(ReunionCase):
    def later(self, tree: str, days: int, where: str = "1") -> None:
        """Décale la date de modification de personnes d'un arbre."""
        with self.app.app.app_context():
            path = store.tree_path(tree) / store.DB_FILE
        with closing(sqlite3.connect(path)) as con, con:
            con.execute(f"UPDATE person SET change = change + {days * 86400} WHERE {where}")

    def union(self, first=PERE, second=MERE, **more) -> str:
        self.sources = self.two(first, second)
        for tree in self.sources:
            self.later(tree, -1)  # ouverts la veille de la réunion
        rv = self.merge(*self.sources, **more)
        assert rv.status_code == 201, rv.json
        return rv.json["tree"]["id"]

    def full_tree(self) -> dict:
        return self.app.get("/api/racines/full-tree")

    def origins(self) -> tuple[list[str], dict[str, list[str]]]:
        """Les arbres de départ, et les personnes de l'arbre ouvert par origine."""
        data = self.full_tree()
        names = [tree["name"] for tree in data.get("trees", [])]
        found: dict[str, list[str]] = {}
        for p in data["people"]:
            key = " + ".join(names[i] for i in p.get("trees", [])) or "?"
            found.setdefault(key, []).append(f"{p['name_given']} {p['name_surname']}")
        return names, {key: sorted(people) for key, people in found.items()}

    def path(self, tree: str) -> str:
        with self.app.app.app_context():
            return origins.origins_path(tree)

    def forget_origins(self, tree: str) -> None:
        """Comme si l'arbre venait d'une version qui ne notait rien."""
        os.remove(self.path(tree))

    def add(self, name: str, surname: str) -> str:
        rv = self.app.call(
            "POST",
            "/api/people/",
            json={
                "_class": "Person",
                "gender": 1,
                "primary_name": {
                    "_class": "Name",
                    "first_name": name,
                    "surname_list": [{"_class": "Surname", "surname": surname}],
                },
            },
        )
        assert rv.status_code == 201, rv.json
        return next(o["new"]["handle"] for o in rv.json if o["_class"] == "Person")

    def add_family(self, father: str | None, *children: str) -> None:
        rv = self.app.call(
            "POST",
            "/api/families/",
            json={
                "_class": "Family",
                "father_handle": father,
                "child_ref_list": [{"_class": "ChildRef", "ref": c} for c in children],
            },
        )
        assert rv.status_code == 201, rv.json

    def handle(self, name: str) -> str:
        return next(
            p["handle"]
            for p in self.full_tree()["people"]
            if f"{p['name_given']} {p['name_surname']}" == name
        )


EXPECTED = {
    "Côté père + Côté mère": BOTH,
    "Côté père": ["Henri Durand"],
    "Côté mère": ["Louis LEFÈVRE", "Marc DURAND"],
}


class TestUnion(OriginsCase):
    def test_an_ordinary_tree_says_nothing(self):
        self.two()
        data = self.full_tree()
        self.assertNotIn("trees", data)
        self.assertFalse(any("trees" in p for p in data["people"]))

    def test_each_person_comes_from_a_tree_or_both(self):
        self.union()
        names, people = self.origins()
        self.assertEqual(names, ["Côté père", "Côté mère"])
        self.assertEqual(people, EXPECTED)

    def test_a_tree_renamed_since_has_its_new_name(self):
        self.union()
        rv = self.app.call(
            "PUT", f"/api/racines/trees/{self.sources[0]}", json={"name": "Les Durand"}
        )
        self.assertEqual(rv.status_code, 200, rv.json)
        self.assertEqual(self.origins()[0], ["Les Durand", "Côté mère"])

    def test_works_without_the_first_trees(self):
        self.union()
        for tree in self.sources:
            rv = self.app.call("DELETE", f"/api/racines/trees/{tree}")
            self.assertEqual(rv.status_code, 200, rv.json)
        self.assertEqual(self.origins(), (["Côté père", "Côté mère"], EXPECTED))

    def test_an_unknown_card_replaced_by_a_name_is_gone(self):
        def tree(mother: str) -> bytes:
            return gedcom(
                person(1, "Paul /Morel/", "M", born("7 JAN 1801", "Blois"), "1 FAMC @F1@"),
                person(2, "Luc /Morel/", "M", "1 FAMS @F1@"),
                person(3, mother, "F", "1 FAMS @F1@"),
                family(1, 2, 3, 1),
            )

        first, second = self.two(tree("Rose /Petit/"), tree("? /?/"))
        mine, other = self.people(first), self.people(second)
        self.merge(
            first,
            second,
            [[mine[n][0].handle, other[n][0].handle] for n in ("Paul MOREL", "Luc MOREL")],
        )
        self.assertEqual(
            self.origins()[1],
            {
                "Côté père + Côté mère": ["Luc Morel", "Paul Morel"],
                "Côté père": ["Rose Petit"],
            },
        )

    def test_three_trees_stay_apart(self):
        union = self.union()
        third = self.app.open_file(
            gedcom(
                person(1, "Marc /Durand/", "M", born("1973")),
                person(2, "Zoé /Roche/", "F"),
            ),
            "3.ged",
            name="Troisième",
        ).json["tree"]["id"]
        marc = [
            self.people(tree)["Marc DURAND"][0].handle for tree in (union, third)
        ]
        for first, second, pair in (
            (union, third, marc),
            (third, union, marc[::-1]),
        ):
            self.merge(first, second, [pair])
            names, people = self.origins()
            self.assertEqual(set(names), {"Côté père", "Côté mère", "Troisième"})
            self.assertEqual(people["Troisième"], ["Zoé Roche"])
            self.assertEqual(people["Côté père + Côté mère"], BOTH)
            [both] = [k for k in people if "Troisième +" in k or "+ Troisième" in k]
            self.assertIn("Côté mère", both)

    def test_same_tree_on_both_sides_is_named_once(self):
        union = self.union()
        self.merge(self.sources[0], union)
        self.assertEqual(self.origins(), (["Côté père", "Côté mère"], EXPECTED))


class TestAfterwards(OriginsCase):
    def test_someone_added_follows_their_relatives(self):
        self.union()
        father, grandfather = self.add("Jules", "Durand"), self.add("Léon", "Durand")
        self.add("Inconnu", "Seul")
        # de proche en proche : Léon, père de Jules, lui-même père d'Henri
        self.add_family(father, self.handle("Henri Durand"))
        self.add_family(grandfather, father)
        people = self.origins()[1]
        self.assertEqual(
            people["Côté père"], ["Henri Durand", "Jules Durand", "Léon Durand"]
        )
        self.assertEqual(people["?"], ["Inconnu Seul"])

    def test_merged_duplicates_come_from_both_trees(self):
        # personne n'est reconnu à la réunion : tout est à réunir à la main
        tree = self.union(pairs=[])
        kept, removed = (
            p.handle for p in self.people(tree)["Claire DURAND"]
        )
        rv = self.app.call("POST", f"/api/people/{kept}/merge/{removed}", json={})
        self.assertEqual(rv.status_code, 200, rv.json)
        people = self.origins()[1]
        self.assertEqual(len(people["Côté père + Côté mère"]), 1)
        self.assertIn("Claire", people["Côté père + Côté mère"][0])
        # la fiche revient si la fusion est annulée : rien n'est perdu
        with open(self.path(tree), encoding="utf-8") as f:
            data = json.load(f)
        self.assertEqual(data["merged"], {removed: kept})
        self.assertTrue(any(removed in t["people"] for t in data["trees"]))

    def test_parents_merged_with_their_families(self):
        tree = self.union(pairs=[])
        families = []
        with self.db(tree) as db:
            for f in db.iter_families():
                if f.get_father_handle() and f.get_mother_handle():
                    families.append(f.handle)
        rv = self.app.call(
            "POST", f"/api/families/{families[0]}/merge/{families[1]}", json={}
        )
        self.assertEqual(rv.status_code, 200, rv.json)
        both = " ".join(self.origins()[1]["Côté père + Côté mère"])
        self.assertIn("Paul", both)
        self.assertIn("Jeanne", both)

    def test_merging_in_an_ordinary_tree_notes_nothing(self):
        tree, _ = self.two()
        self.app.open(tree)
        a, b = self.add("Luc", "Petit"), self.add("Luc", "Petit")
        rv = self.app.call("POST", f"/api/people/{a}/merge/{b}", json={})
        self.assertEqual(rv.status_code, 200, rv.json)
        self.assertFalse(os.path.exists(self.path(tree)))

    def test_backup_keeps_the_origins(self):
        """Restaurée à part, comme sur un nouvel ordinateur."""
        self.union()
        backup = self.app.call("POST", "/api/racines/backup/run").json["file"]
        rv = self.app.call(
            "POST",
            "/api/racines/backup/restore",
            json={"file": backup, "as_new_tree": True},
        )
        self.assertEqual(rv.status_code, 200, rv.json)
        self.app.use(rv)
        self.assertEqual(self.origins(), (["Côté père", "Côté mère"], EXPECTED))

    def test_unreadable_file_is_not_a_failure(self):
        tree = self.union()
        for content in (
            "{",
            "[]",
            '{"trees": [{"name": "Seul", "people": []}]}',
            '{"trees": [1, {"name": 2}]}',
        ):
            with open(self.path(tree), "w", encoding="utf-8") as f:
                f.write(content)
            # retrouvées grâce aux deux arbres de départ
            self.assertEqual(self.origins()[1], EXPECTED)

    def test_cards_that_replace_each_other_do_not_loop(self):
        merged = {"a": "b", "b": "a", "c": "d"}
        self.assertIsNone(origins._follow(merged, "a", {"z"}))
        self.assertEqual(origins._follow(merged, "c", {"d"}), "d")


class TestOlderUnions(OriginsCase):
    """Arbres réunis par une version de Racines qui ne notait pas les origines."""

    def test_found_again_from_the_two_trees(self):
        tree = self.union()
        self.forget_origins(tree)
        self.assertEqual(self.origins(), (["Côté père", "Côté mère"], EXPECTED))
        # noté une fois pour toutes
        self.assertTrue(os.path.exists(self.path(tree)))

    def test_smaller_tree_entirely_in_the_other(self):
        small = gedcom(person(1, "Claire /Durand/", "F", born("3 MAR 1970", "Lyon")))
        tree = self.union(PERE, small)
        self.forget_origins(tree)
        self.assertEqual(
            self.origins()[1],
            {
                "Côté père + Côté mère": ["Claire Durand"],
                "Côté père": ["Henri Durand", "Jeanne Lefevre", "Paul Durand"],
            },
        )

    def test_trees_renamed_since(self):
        tree = self.union()
        self.forget_origins(tree)
        for source, name in zip(self.sources, ("Les Durand", "Les Lefèvre")):
            self.app.call("PUT", f"/api/racines/trees/{source}", json={"name": name})
        names, people = self.origins()
        self.assertEqual(names, ["Les Durand", "Les Lefèvre"])
        self.assertEqual(sorted(map(len, people.values())), [1, 2, 3])

    def test_common_person_changed_since(self):
        tree = self.union()
        self.forget_origins(tree)
        # la fiche de Claire, modifiée le lendemain de la réunion
        self.later(tree, 1, "given_name = 'Claire'")
        self.assertEqual(self.origins()[1], EXPECTED)

    def test_nothing_to_say_without_the_two_trees(self):
        tree = self.union()
        self.forget_origins(tree)
        self.app.call("DELETE", f"/api/racines/trees/{self.sources[1]}")
        self.assertEqual(self.origins()[0], [])
        self.assertFalse(os.path.exists(self.path(tree)))
