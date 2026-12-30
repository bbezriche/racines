"""Tests de l'algorithme de recherche des doublons."""

import pytest
from gramps.gen.db import DbTxn
from gramps.gen.db.utils import make_database
from gramps.gen.lib import (
    ChildRef,
    Date,
    Event,
    EventRef,
    EventType,
    Family,
    Name,
    Person,
    Place,
    PlaceName,
    Surname,
)

from gramps_webapi.racines.duplicates.engine import (
    Comparator,
    DateInfo,
    PlaceNames,
    Veto,
    date_info,
    date_value,
    find_duplicates,
    first_names_value,
    load_records,
    pair_key,
)


class TreeBuilder:
    """Build a small Gramps tree in memory."""

    def __init__(self):
        self.db = make_database("sqlite")
        self.db.load(":memory:")
        self.places = {}

    def place(self, title, trans):
        if title not in self.places:
            place = Place()
            place.set_name(PlaceName(value=title))
            self.db.add_place(place, trans)
            self.places[title] = place.handle
        return self.places[title]

    def _event(self, trans, event_type, date, place):
        event = Event()
        event.set_type(event_type)
        if isinstance(date, Date):
            event.set_date_object(date)
        elif date:
            d = Date()
            d.set_yr_mon_day(*date)
            event.set_date_object(d)
        if place:
            event.set_place_handle(self.place(place, trans))
        self.db.add_event(event, trans)
        ref = EventRef()
        ref.ref = event.handle
        return ref

    def person(
        self,
        first,
        surname,
        gender=Person.MALE,
        birth=None,
        birth_place=None,
        death=None,
        death_place=None,
        suffix="",
    ):
        with DbTxn("add", self.db) as trans:
            person = Person()
            name = Name()
            name.set_first_name(first)
            name.set_suffix(suffix)
            sur = Surname()
            sur.set_surname(surname)
            name.add_surname(sur)
            person.set_primary_name(name)
            person.set_gender(gender)
            if birth or birth_place:
                ref = self._event(trans, EventType.BIRTH, birth, birth_place)
                person.add_event_ref(ref)
                person.set_birth_ref(ref)
            if death or death_place:
                ref = self._event(trans, EventType.DEATH, death, death_place)
                person.add_event_ref(ref)
                person.set_death_ref(ref)
            self.db.add_person(person, trans)
        return person.handle

    def family(self, father=None, mother=None, children=()):
        with DbTxn("family", self.db) as trans:
            family = Family()
            if father:
                family.set_father_handle(father)
            if mother:
                family.set_mother_handle(mother)
            for child in children:
                ref = ChildRef()
                ref.ref = child
                family.add_child_ref(ref)
            self.db.add_family(family, trans)
            for handle in (father, mother):
                if handle:
                    person = self.db.get_person_from_handle(handle)
                    person.add_family_handle(family.handle)
                    self.db.commit_person(person, trans)
            for child in children:
                person = self.db.get_person_from_handle(child)
                person.add_parent_family_handle(family.handle)
                self.db.commit_person(person, trans)
        return family.handle

    def find(self, threshold=0.7, ignored=None):
        records = load_records(self.db)
        return find_duplicates(records, PlaceNames(self.db), threshold, ignored)


def _date(year, month=0, day=0, modifier=Date.MOD_NONE, quality=Date.QUAL_NONE):
    date = Date()
    date.set(quality=quality, modifier=modifier, value=(day, month, year, False))
    return date


def _pair(pairs, h1, h2):
    key = pair_key(h1, h2)
    for pair in pairs:
        if (pair["handle1"], pair["handle2"]) == key:
            return pair
    return None


@pytest.fixture
def tree():
    builder = TreeBuilder()
    yield builder
    builder.db.close()


def test_date_reasons_read_well():
    from gramps_webapi.racines.duplicates.engine import date_reason

    assert date_reason("même année", "décès") == "même année de décès"
    assert (
        date_reason("dates proches (1 an d'écart)", "naissance")
        == "dates de naissance proches (1 an d'écart)"
    )


def test_same_person_found_with_reasons(tree):
    a = tree.person("Jean", "Dupont", birth=(1750, 3, 2), birth_place="Lyon")
    b = tree.person("Jean", "Dupond", birth=(1750, 3, 2), birth_place="Lyon")
    pairs = tree.find()
    pair = _pair(pairs, a, b)
    assert pair is not None
    assert pair["score"] >= 0.8
    assert "noms qui se prononcent pareil (Dupont / Dupond)" in pair["reasons_fr"]
    assert "même prénom" in pair["reasons_fr"]
    assert "même date de naissance" in pair["reasons_fr"]
    assert "même lieu de naissance" in pair["reasons_fr"]
    assert sorted(pair["names"]) == ["Jean Dupond", "Jean Dupont"]
    assert len(pair["gramps_ids"]) == 2


def test_name_only_is_below_threshold(tree):
    a = tree.person("Jean", "Dupont")
    b = tree.person("Jean", "Dupont")
    assert tree.find() == []
    pair = _pair(tree.find(threshold=0.4), a, b)
    assert pair["score"] == 0.5
    assert pair["reasons_fr"] == ["même nom de famille", "même prénom"]


def test_different_people_not_paired(tree):
    tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    tree.person("Jean", "Dupont", birth=(1790, 1, 1))  # date trop éloignée
    tree.person("Pierre", "Dupont", birth=(1750, 1, 1))  # autre prénom
    tree.person("Jeanne", "Dupont", gender=Person.FEMALE, birth=(1750, 1, 1))
    tree.person("Jean", "Martin", birth=(1750, 1, 1))  # autre nom
    assert tree.find(threshold=0.0) == []


def test_unknown_gender_compared(tree):
    a = tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    b = tree.person("Jean", "Dupont", gender=Person.UNKNOWN, birth=(1750, 1, 1))
    assert _pair(tree.find(), a, b) is not None


def test_year_only_and_place_and_death(tree):
    a = tree.person(
        "Marie Anne",
        "Lefèvre",
        gender=Person.FEMALE,
        birth=_date(1802),
        birth_place="Saint-Jean, Rhône",
        death=(1870, 5, 1),
        death_place="Paris",
    )
    b = tree.person(
        "Marie",
        "Lefebvre",
        gender=Person.FEMALE,
        birth=(1802, 4, 3),
        birth_place="Jean (Saint), Rhône",
        death=(1870, 5, 1),
        death_place="Lyon",
    )
    pair = _pair(tree.find(threshold=0.3), a, b)
    reasons = pair["reasons_fr"]
    assert "prénoms proches (Marie Anne / Marie)" in reasons
    assert "même année de naissance" in reasons
    assert "lieux proches de naissance" in reasons
    assert "même date de décès" in reasons
    assert "lieux différents de décès" in reasons


def test_parents_and_spouses(tree):
    father = tree.person("Pierre", "Dupont", birth=(1720, 1, 1))
    mother = tree.person("Anne", "Martin", gender=Person.FEMALE)
    a = tree.person("Jean", "Dupont")
    b = tree.person("Jean", "Dupont")
    tree.family(father, mother, [a, b])
    wife1 = tree.person("Claudine", "Morel", gender=Person.FEMALE)
    wife2 = tree.person("Claudine", "Morel", gender=Person.FEMALE)
    tree.family(a, wife1)
    tree.family(b, wife2)
    pairs = tree.find()
    pair = _pair(pairs, a, b)
    assert "même père" in pair["reasons_fr"]
    assert "même mère" in pair["reasons_fr"]
    assert "conjoints qui portent le même nom" in pair["reasons_fr"]
    # the two wives have the same name and the same kind of husband
    wives = _pair(tree.find(threshold=0.5), wife1, wife2)
    assert "conjoints qui portent le même nom" in wives["reasons_fr"]


def test_parents_with_same_names_and_same_spouse(tree):
    f1 = tree.person("Pierre", "Dupont")
    f2 = tree.person("Pierre", "Dupond")
    a = tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    b = tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    tree.family(f1, None, [a])
    tree.family(f2, None, [b])
    wife = tree.person("Claudine", "Morel", gender=Person.FEMALE)
    tree.family(a, wife)
    tree.family(b, wife)
    pair = _pair(tree.find(), a, b)
    assert "pères qui portent le même nom" in pair["reasons_fr"]
    assert "même conjoint" in pair["reasons_fr"]


def test_different_father_names_veto(tree):
    f1 = tree.person("Pierre", "Dupont")
    f2 = tree.person("Pierre", "Martin")
    a = tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    b = tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    tree.family(f1, None, [a])
    tree.family(f2, None, [b])
    assert _pair(tree.find(threshold=0.0), a, b) is None


def test_ancestor_and_spouse_never_duplicates(tree):
    father = tree.person("Jean", "Dupont")
    son = tree.person("Jean", "Dupont")
    tree.family(father, None, [son])
    grandson = tree.person("Jean", "Dupont")
    tree.family(son, None, [grandson])
    pairs = tree.find(threshold=0.0)
    assert _pair(pairs, father, son) is None
    assert _pair(pairs, father, grandson) is None
    a = tree.person("Camille", "Morel", gender=Person.UNKNOWN)
    b = tree.person("Camille", "Morel", gender=Person.UNKNOWN)
    tree.family(a, b)
    assert _pair(tree.find(threshold=0.0), a, b) is None


def test_ignored_pairs_and_suffix(tree):
    a = tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    b = tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    assert tree.find(ignored={pair_key(b, a)}) == []
    tree.person("Jean", "Dupont", birth=(1750, 1, 1), suffix="fils")
    c = tree.person("Jean", "Dupont", birth=(1750, 1, 1), suffix="père")
    d = tree.person("Jean", "Dupont", birth=(1750, 1, 1), suffix="père")
    assert _pair(tree.find(ignored={pair_key(a, b)}), c, d) is not None


def test_people_without_names_skipped(tree):
    tree.person("", "")
    tree.person("", "")
    assert tree.find(threshold=0.0) == []
    a = tree.person("Jean", "")
    b = tree.person("Jean", "")
    assert _pair(tree.find(threshold=0.0), a, b)["score"] == 0.25


def test_sorted_by_score(tree):
    tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    tree.person("Paul", "Morel", birth=(1700, 1, 1), birth_place="Lyon")
    tree.person("Paul", "Morel", birth=(1700, 1, 1), birth_place="Lyon")
    scores = [pair["score"] for pair in tree.find()]
    assert scores == sorted(scores, reverse=True) and len(scores) == 2


def test_dangling_references_are_ignored(tree):
    a = tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    b = tree.person("Jean", "Dupont", birth=(1750, 1, 1))
    records = load_records(tree.db)
    records[a].father = "absent1"
    records[b].father = "absent2"
    records[a].spouses = ["absent3"]
    records[b].spouses = ["absent4"]
    places = PlaceNames(tree.db)
    assert places.get("absent") == ("", frozenset())
    assert find_duplicates(records, places, 0.5)


# --- comparaisons élémentaires ---------------------------------------------


def test_first_names_value():
    assert first_names_value(("JEAN",), ("JEAN",)) == 1.0
    assert first_names_value(("JEAN", "BAPTISTE"), ("JEAN",)) == 0.5
    assert first_names_value(("J",), ("JEAN",)) == 0.25
    assert first_names_value(("MATHIEU",), ("MATTHIEU",)) == 0.25
    assert first_names_value(("JEAN",), ("PIERRE",)) == -1.0
    assert first_names_value((), ("PIERRE",)) == 0.0


def _info(year, month=0, day=0, low=None, high=None, approx=False):
    return DateInfo(year, month, day, low or year, high or year, approx)


def test_date_value_rules():
    assert date_value(_info(1750, 3, 2), _info(1750, 3, 2)) == (1.0, "même date")
    assert date_value(_info(1750, 3, 2), _info(1750, 3, 9))[0] == 0.75
    assert date_value(_info(1750), _info(1750, 3, 9))[0] == 0.75
    assert date_value(_info(1750, 3), _info(1750, 4)) == (0.5, "même année")
    assert date_value(_info(1750), _info(1751)) == (0.4, "dates proches (1 an d'écart)")
    with pytest.raises(Veto):
        date_value(_info(1750), _info(1753))
    approx = _info(1750, approx=True)
    assert date_value(approx, _info(1754)) == (0.5, "dates compatibles")
    with pytest.raises(Veto):
        date_value(approx, _info(1760))
    span = _info(1740, low=1740, high=1750)
    assert date_value(span, _info(1751))[0] == 0.5


def test_date_info_modifiers():
    assert date_info(None) is None
    assert date_info(Date()) is None
    text = Date()
    text.set_as_text("vers la Saint-Jean")
    assert date_info(text) is None
    about = date_info(_date(1750, modifier=Date.MOD_ABOUT))
    assert about.approx and about.low == about.high == 1750
    estimated = date_info(_date(1750, quality=Date.QUAL_ESTIMATED))
    assert estimated.approx
    before = date_info(_date(1750, modifier=Date.MOD_BEFORE))
    assert (before.low, before.high) == (1700, 1750)
    after = date_info(_date(1750, modifier=Date.MOD_AFTER))
    assert (after.low, after.high) == (1750, 1800)
    span = Date()
    span.set(modifier=Date.MOD_RANGE, value=(0, 0, 1740, False, 0, 0, 1745, False))
    info = date_info(span)
    assert (info.low, info.high) == (1740, 1745)
    no_year = Date()
    no_year.set(value=(1, 3, 0, False))
    assert date_info(no_year) is None


def test_comparator_gender_veto(tree):
    a = tree.person("Camille", "Dupont", gender=Person.MALE)
    b = tree.person("Camille", "Dupont", gender=Person.FEMALE)
    records = load_records(tree.db)
    comparator = Comparator(records, PlaceNames(tree.db))
    with pytest.raises(Veto):
        comparator.compare(records[a], records[b])


# --------------------------------------------------------------------------
# Cas trouvés sur royal92.ged (PAF, 3 010 personnes)
# --------------------------------------------------------------------------


def test_ordinals_distinguish_people():
    assert first_names_value(("LOUIS", "XIV"), ("LOUIS", "XV")) == -1.0
    assert first_names_value(("SON",), ("SON", "2")) == -1.0
    assert first_names_value(("TWIN", "BOY", "1"), ("TWIN", "BOY", "2")) == -1.0
    assert first_names_value(("LOUIS", "XIV"), ("LOUIS", "XIV")) == 1.0
    # « I » seul peut être une initiale : pas un numéro d'ordre
    assert first_names_value(("JEAN", "I"), ("JEAN", "IGNACE")) > 0


def test_partial_names_are_never_same_first_name():
    assert first_names_value(("JEAN", "PIERRE"), ("JEAN", "PIERRE", "MARIE")) < 1.0


def test_territorial_designation_is_not_a_first_name():
    from gramps_webapi.racines.duplicates.engine import given_tokens

    assert given_tokens("PHILIP OF YUGOSLAVIA") == ("PHILIP",)
    assert given_tokens("ALEXANDRA OF DENMARK ALIX") == ("ALEXANDRA",)
    assert given_tokens("LOUIS DE FRANCE") == ("LOUIS",)
    assert given_tokens("DE WITT") == ("DE", "WITT")


def test_royal_names_with_designation_not_paired(tree):
    father = tree.person("Peter", "Karadjordjevic")
    mother = tree.person("Alexandra", "Glucksburg", gender=Person.FEMALE)
    a = tree.person("Philip of_Yugoslavia", "", birth=(1982, 1, 15), birth_place="London")
    b = tree.person("Alexander of_Yugoslavia", "", birth=(1982, 1, 15), birth_place="London")
    tree.family(father, mother, [a, b])
    assert _pair(tree.find(threshold=0.3), a, b) is None


def test_siblings_with_different_names_not_paired(tree):
    father = tree.person("Peter", "Romanov", birth=(1672, 6, 9))
    mother = tree.person("Catherine", "Skavronskaya", gender=Person.FEMALE)
    anna = tree.person("Anna Petrovna", "Romanov", gender=Person.FEMALE, birth=(1708, 1, 27))
    eliz = tree.person("Elizabeth Petrovna", "Romanov", gender=Person.FEMALE, birth=(1709, 12, 29))
    twin1 = tree.person("Twin-Boy_1", "Romanov", birth=(1710, 3, 1))
    twin2 = tree.person("Twin-Boy_2", "Romanov", birth=(1710, 3, 1))
    tree.family(father, mother, [anna, eliz, twin1, twin2])
    pairs = tree.find(threshold=0.3)
    assert _pair(pairs, anna, eliz) is None
    assert _pair(pairs, twin1, twin2) is None


def test_child_entered_twice_still_found(tree):
    """Un enfant saisi deux fois sous les mêmes parents reste un doublon."""
    father = tree.person("Pierre", "Dupont", birth=(1720, 1, 1))
    mother = tree.person("Anne", "Martin", gender=Person.FEMALE)
    a = tree.person("Jean", "Dupont", birth=(1750, 3, 2))
    b = tree.person("Jean Baptiste", "Dupont", birth=(1750, 3, 2))
    tree.family(father, mother, [a, b])
    pair = _pair(tree.find(threshold=0.5), a, b)
    assert pair is not None
    assert "même père" in pair["reasons_fr"]
