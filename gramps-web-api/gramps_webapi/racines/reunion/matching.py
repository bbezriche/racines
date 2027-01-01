"""Personnes communes à deux arbres : qui, dans l'un, est aussi dans l'autre ?

On part de la recherche des doublons (``duplicates.engine`` : noms à la
française, dates avec tolérance, lieux, parents, conjoints) appliquée entre les
deux arbres, puis on se sert de la famille : si Marie est reconnue des deux
côtés, son père dans un arbre et son père dans l'autre sont sans doute le même
homme, même si l'une des deux fiches est presque vide.

Chaque proposition est « sûre » ou « à vérifier ». Rien n'est réuni sans que
l'utilisatrice ait vu les propositions : une réunion de trop est pénible à
défaire, une personne en double se corrige en deux clics.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from typing import Any, Iterator

from gramps.gen.lib import Person

from ..duplicates.engine import (
    Comparator,
    PersonRecord,
    PlaceNames,
    Veto,
    _blocks,
    _first_keys,
    date_value,
    first_names_value,
    load_records,
    name_value,
)
from ..duplicates.phonetic import normalize

SURE = 0.8  # au-dessus : réunies d'office, l'utilisatrice peut décocher
SUGGESTED = 0.6  # au-dessus : proposées, à elle de décider
RELATIVE_SURE = 0.45  # parent ou conjoint d'une personne déjà reconnue
AMBIGUOUS_GAP = 0.1  # deux candidats presque à égalité : à vérifier
SECOND = "2:"  # préfixe des fiches du second arbre dans les comparaisons

OTHER_PARENTS = "mais parents différents"

_RELATIONS = {
    "father": "père {} dans les deux arbres",
    "mother": "mère {} dans les deux arbres",
    "spouse": "en couple avec {} dans les deux arbres",
    "child": "enfant {} dans les deux arbres",
}


def de(name: str) -> str:
    """« de Marie », « d'Émile »."""
    vowel = normalize(name)[:1] in tuple("AEIOU")
    return f"d'{name}" if vowel else f"de {name}"


@dataclass
class Match:
    """Une personne présente dans les deux arbres (peut-être)."""

    first: str
    second: str
    score: float
    sure: bool
    reasons: list[str] = field(default_factory=list)

    @property
    def key(self) -> tuple[str, str]:
        return self.first, self.second


class _BothPlaces(PlaceNames):
    """Noms de lieux des deux arbres."""

    def __init__(self, first: Any, second: Any):
        self._first, self._second = PlaceNames(first), PlaceNames(second)

    def get(self, handle: str) -> tuple[str, frozenset[str]]:
        if handle.startswith(SECOND):
            return self._second.get(handle[len(SECOND) :])
        return self._first.get(handle)


def _prefixed(record: PersonRecord) -> PersonRecord:
    def mark(handle: str | None) -> str | None:
        return SECOND + handle if handle else None

    return PersonRecord(
        handle=SECOND + record.handle,
        gramps_id=record.gramps_id,
        gender=record.gender,
        name=record.name,
        birth=record.birth,
        birth_place=mark(record.birth_place),
        death=record.death,
        death_place=mark(record.death_place),
        father=mark(record.father),
        mother=mark(record.mother),
        spouses=[SECOND + h for h in record.spouses],
        other_parents=[(mark(f), mark(m)) for f, m in record.other_parents],
    )


def _with_each_parents(record: PersonRecord) -> Iterator[PersonRecord]:
    """La fiche, puis la même avec chacun de ses autres couples de parents."""
    yield record
    for father, mother in record.other_parents:
        yield replace(record, father=father, mother=mother)


class Matcher:
    """Compare les personnes de deux arbres."""

    def __init__(self, first: Any, second: Any):
        self.first = load_records(first)
        self.second = {
            SECOND + handle: _prefixed(record)
            for handle, record in load_records(second).items()
        }
        self.records = {**self.first, **self.second}
        self.comparator = Comparator(self.records, _BothPlaces(first, second))
        self.children: dict[str, list[str]] = {}
        for record in self.records.values():
            couples = [(record.father, record.mother), *record.other_parents]
            for parent in dict.fromkeys(p for couple in couples for p in couple):
                if parent:
                    self.children.setdefault(parent, []).append(record.handle)

    # -- propositions directes ----------------------------------------------

    def _direct(self) -> list[Match]:
        found = []
        blocks = _blocks(self.first.values())
        letters = {handle: _first_keys(record) for handle, record in self.first.items()}
        for p2 in self.second.values():
            candidates = []
            namesakes = {
                p1.handle: p1 for key in p2.name.keys for p1 in blocks.get(key, [])
            }
            initials = _first_keys(p2)
            for p1 in namesakes.values():
                # un prénom commun commence forcément par la même lettre
                if initials and letters[p1.handle] and not initials & letters[p1.handle]:
                    continue
                compared = self._compare(p1, p2)
                if compared is not None and compared[0] >= SUGGESTED:
                    candidates.append((compared[0], p1.handle, compared[1]))
            same = self.first.get(p2.handle[len(SECOND) :])
            if same is not None and self._same_first_name(same, p2):
                # les deux arbres viennent d'un même fichier : même fiche
                candidates = [(1.0, same.handle, ["même fiche dans les deux arbres"])]
            exact = {c[1]: self._same_birthday(self.first[c[1]], p2) for c in candidates}
            candidates.sort(key=lambda c: (not exact[c[1]], -c[0], c[1]))
            for rank, (score, handle, reasons) in enumerate(candidates):
                ambiguous = rank > 0 or (
                    len(candidates) > 1
                    and score - candidates[1][0] < AMBIGUOUS_GAP
                    and exact[handle] == exact[candidates[1][1]]
                )
                found.append(
                    Match(
                        handle,
                        p2.handle,
                        score,
                        score >= SURE and not ambiguous and OTHER_PARENTS not in reasons,
                        list(reasons),
                    )
                )
        self._flag_rivals(found)
        return found

    def _compare(
        self, p1: PersonRecord, p2: PersonRecord
    ) -> tuple[float, list[str]] | None:
        """Note et raisons, None si ce ne peut pas être la même personne."""
        for one in _with_each_parents(p1):
            for two in _with_each_parents(p2):
                try:
                    return self.comparator.compare(one, two)
                except Veto:
                    pass
        # même nom et même date de naissance, mais des parents écrits
        # autrement (nom d'épouse au lieu du nom de jeune fille) : à montrer
        if not (p1.birth and p2.birth) or p1.birth != p2.birth or not p1.birth.day:
            return None
        try:
            score, reasons = self.comparator.compare(
                replace(p1, father=None, mother=None),
                replace(p2, father=None, mother=None),
            )
        except Veto:
            return None
        return score, [*reasons, OTHER_PARENTS]

    @staticmethod
    def _same_birthday(p1: PersonRecord, p2: PersonRecord) -> bool:
        """Nés le même jour, écrit en entier : cela départage deux homonymes."""
        return bool(p1.birth and p1.birth.precise and p1.birth.day) and p1.birth == p2.birth

    def _flag_rivals(self, found: list[Match]) -> None:
        """Deux fiches du second arbre pour une seule du premier : à vérifier."""
        best: dict[str, list[Match]] = {}
        for match in found:
            best.setdefault(match.first, []).append(match)
        for rivals in best.values():
            exact = {
                m.second: self._same_birthday(self.records[m.first], self.records[m.second])
                for m in rivals
            }
            rivals.sort(key=lambda m: (not exact[m.second], -m.score))
            if len(rivals) > 1 and rivals[0].score - rivals[1].score < AMBIGUOUS_GAP:
                alone = exact[rivals[0].second] and not exact[rivals[1].second]
                for match in rivals[1:] if alone else rivals:
                    match.sure = False

    @staticmethod
    def _same_first_name(p1: PersonRecord, p2: PersonRecord) -> bool:
        return first_names_value(p1.name.first_tokens, p2.name.first_tokens) >= 0

    # -- propositions par la famille ----------------------------------------

    def _relatives(self, match: Match) -> Iterator[tuple[str, str, str]]:
        """Paires de proches de même place autour d'une personne reconnue."""
        p1, p2 = self.records[match.first], self.records[match.second]
        for one in _with_each_parents(p1):
            for two in _with_each_parents(p2):
                for relation in ("father", "mother"):
                    h1, h2 = getattr(one, relation), getattr(two, relation)
                    if h1 and h2:
                        yield relation, h1, h2
        for h1 in p1.spouses:
            for h2 in p2.spouses:
                yield "spouse", h1, h2
        for h1 in self.children.get(p1.handle, []):
            for h2 in self.children.get(p2.handle, []):
                yield "child", h1, h2

    def _relative(self, relation: str, h1: str, h2: str, of: str) -> Match | None:
        """Le proche d'une personne reconnue est-il aussi dans les deux arbres ?"""
        p1, p2 = self.records[h1], self.records[h2]
        reason = _RELATIONS[relation].format(of if relation == "spouse" else de(of))
        nameless = [p for p in (p1, p2) if p.name.unknown]
        if nameless and any(len(p.spouses) > 1 for p in nameless):
            # une seule fiche « ? ? » sert à plusieurs couples : elle ne
            # désigne personne en particulier
            return None
        if len(nameless) == 1:
            # on n'a qu'un père : « ? ? » est celui que l'autre arbre nomme
            if (
                relation not in ("father", "mother")
                or not self._same_sex(p1, p2)
                or not self._says_nothing(nameless[0])
            ):
                return None
            return Match(h1, h2, 0.8, True, [reason, "sans nom dans un des deux arbres"])
        first = first_names_value(p1.name.first_tokens, p2.name.first_tokens)
        try:
            compared = self._compare(p1, p2)
            if compared is None or OTHER_PARENTS in compared[1]:
                raise Veto
            score, reasons = compared
        except Veto:
            # même prénom et même place dans la famille, mais quelque chose
            # diffère (nom de jeune fille, date) : à elle de dire
            if first < 0.5 or not self._same_sex(p1, p2):
                return None
            return Match(h1, h2, 0.5, False, [reason, self._difference(p1, p2)])
        # un enfant doit avoir le même prénom que l'autre : des frères se
        # ressemblent en tout le reste
        sure = score >= RELATIVE_SURE and (relation != "child" or first >= 0.9)
        if first == 0.0:
            sure = False
        if relation == "child":
            sure = sure and self._only_namesakes(p1, p2)
        elif self._same_written_name(p1, p2) and (relation != "spouse" or first == 1):
            # on n'a qu'un père et qu'une mère : écrits pareil, c'est le même,
            # même si la fiche ne dit rien d'autre
            sure = True
        boosted = min(1.0, score + (1 - score) / 2)
        return Match(h1, h2, boosted, sure, [reason, *reasons])

    @staticmethod
    def _same_written_name(p1: PersonRecord, p2: PersonRecord) -> bool:
        return (p1.name.surname_norm, p1.name.first_norm, p1.name.suffix) == (
            p2.name.surname_norm,
            p2.name.first_norm,
            p2.name.suffix,
        )

    def _only_namesakes(self, p1: PersonRecord, p2: PersonRecord) -> bool:
        """Un enfant mort jeune donnait souvent son prénom au suivant."""
        for person in (p1, p2):
            siblings = {
                handle
                for parent in (person.father, person.mother)
                if parent
                for handle in self.children.get(parent, [])
            }
            namesakes = [
                h
                for h in siblings
                if self.records[h].name.first_norm == person.name.first_norm
            ]
            if len(namesakes) > 1 and not (p1.birth and p2.birth):
                return False
        return True

    @staticmethod
    def _same_sex(p1: PersonRecord, p2: PersonRecord) -> bool:
        return p1.gender == p2.gender or Person.UNKNOWN in (p1.gender, p2.gender)

    @staticmethod
    def _says_nothing(person: PersonRecord) -> bool:
        """Ni date, ni lieu, ni parents : rien ne contredit un nom."""
        return not any(
            (
                person.birth,
                person.birth_place,
                person.death,
                person.death_place,
                person.father,
                person.mother,
            )
        )

    def _difference(self, p1: PersonRecord, p2: PersonRecord) -> str:
        try:
            name_value(p1.name, p2.name)
        except Veto:
            return (
                f"mais noms différents ({p1.name.surname or '?'} / "
                f"{p2.name.surname or '?'})"
            )
        for event, label in (("birth", "naissance"), ("death", "décès")):
            d1, d2 = getattr(p1, event), getattr(p2, event)
            try:
                if d1 and d2:
                    date_value(d1, d2)
            except Veto:
                return f"mais dates de {label} différentes ({d1.year} / {d2.year})"
        for parent in ("father", "mother"):
            h1, h2 = getattr(p1, parent), getattr(p2, parent)
            try:
                if h1 and h2:
                    name_value(self.records[h1].name, self.records[h2].name)
            except Veto:
                return OTHER_PARENTS
        return "mais des informations différentes"

    # -- résultat -----------------------------------------------------------

    def find(self) -> list[Match]:
        """Propositions, chaque personne au plus une fois, les sûres d'abord."""
        pool: dict[tuple[str, str], Match] = {m.key: m for m in self._direct()}
        chosen: dict[tuple[str, str], Match] = {}
        while True:
            chosen = self._assign(pool.values())
            added = False
            for match in list(chosen.values()):
                if not match.sure:
                    continue
                name = self.records[match.first].display_name
                for relation, h1, h2 in self._relatives(match):
                    known = pool.get((h1, h2))
                    if known is not None and known.sure:
                        continue
                    found = self._relative(relation, h1, h2, name)
                    if found is None or (known is not None and not found.sure):
                        continue
                    pool[found.key] = found
                    added = True
            if not added:
                break
        self._drop_loops(chosen)
        matches = [
            Match(m.first, m.second[len(SECOND) :], round(m.score, 2), m.sure, m.reasons)
            for m in chosen.values()
        ]
        matches.sort(key=lambda m: (not m.sure, -m.score, m.first))
        return matches

    @staticmethod
    def _assign(pool: Any) -> dict[tuple[str, str], Match]:
        """Une fiche ne va qu'avec une seule autre : la meilleure d'abord."""
        used: set[str] = set()
        chosen = {}
        for match in sorted(pool, key=lambda m: (not m.sure, -m.score, m.key)):
            if match.first in used or match.second in used:
                continue
            used.update(match.key)
            chosen[match.key] = match
        return chosen

    def _drop_loops(self, chosen: dict[tuple[str, str], Match]) -> None:
        """Une personne ne peut pas être son propre ancêtre : à vérifier."""
        parents = {
            handle: [h for h in (r.father, r.mother) if h]
            for handle, r in self.records.items()
        }
        while True:
            sure = {m.second: m.first for m in chosen.values() if m.sure}
            loop = find_loop(parents, sure)
            if not loop:
                return
            in_loop = [m for m in chosen.values() if m.sure and m.first in loop]
            if not in_loop:
                return
            min(in_loop, key=lambda m: m.score).sure = False


def find_loop(parents: dict[str, list[str]], same: dict[str, str]) -> list[str]:
    """Une boucle « ancêtre de soi-même », une fois ``same`` réuni ; [] sinon.

    ``same`` : fiche du second arbre → fiche du premier.
    """
    graph: dict[str, set[str]] = {}
    for handle, found in parents.items():
        graph.setdefault(same.get(handle, handle), set()).update(
            same.get(h, h) for h in found
        )
    done: set[str] = set()
    for start in graph:
        if start in done:
            continue
        path: list[str] = []
        on_path: set[str] = set()
        stack: list[tuple[str, Iterator[str]]] = [(start, iter(sorted(graph[start])))]
        path.append(start)
        on_path.add(start)
        while stack:
            handle, todo = stack[-1]
            following = next(todo, None)
            if following is None:
                stack.pop()
                path.pop()
                on_path.discard(handle)
                done.add(handle)
            elif following in on_path:
                return path[path.index(following) :]
            elif following not in done:
                stack.append((following, iter(sorted(graph.get(following, ())))))
                path.append(following)
                on_path.add(following)
    return []


__all__ = ["Match", "Matcher", "find_loop"]
