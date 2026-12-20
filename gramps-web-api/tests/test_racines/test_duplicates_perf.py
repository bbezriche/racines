"""Performance de la recherche des doublons : 20 000 personnes en moins de 10 s.

Les personnes sont générées directement en mémoire (noms français fréquents,
répartis comme dans la réalité : quelques noms très courants, beaucoup de
noms rares), avec 200 doublons volontaires écrits autrement.
"""

import random
import time

from gramps.gen.lib import Name, Person, Surname

from gramps_webapi.racines.duplicates.engine import (
    DateInfo,
    PersonRecord,
    find_duplicates,
    name_info,
    pair_key,
)

SURNAMES = (
    "Martin Bernard Dubois Thomas Robert Richard Petit Durand Leroy Moreau Simon "
    "Laurent Lefebvre Michel Garcia David Bertrand Roux Vincent Fournier Morel "
    "Girard Andre Lefevre Mercier Dupont Lambert Bonnet Francois Martinez Legrand "
    "Garnier Faure Rousseau Blanc Guerin Muller Henry Roussel Nicolas Perrin "
    "Morin Mathieu Clement Gauthier Dumont Lopez Fontaine Chevalier Robin Masson "
    "Sanchez Gerard Nguyen Boyer Denis Lemaire Duval Joly Gautier Roger Roche Roy "
    "Noel Meyer Lucas Meunier Jean Perez Marchand Dufour Blanchard Marie Barbier "
    "Brun Dumas Brunet Schmitt Leroux Colin Fernandez Pierre Renard Arnaud Rolland "
    "Caron Aubert Giraud Leclerc Vidal Bourgeois Renaud Lemoine Picard Gaillard "
    "Philippe Leclercq Lacroix Fabre Dupuis Olivier Rodriguez Da Hubert Louis "
    "Charles Guillot Riviere Le Guillaume Adam Rey Moulin Gonzalez Berger Lecomte "
    "Menard Fleury Deschamps Carpentier Julien Benoit Paris Maillard Marchal Aubry "
    "Vasseur Le Renault Jacquet Collet Prevost Poirier Charpentier Royer Huet "
    "Baron Dupuy Pons Paul Laine Carre Breton Remy Schneider Perrot Guyot Barre "
    "Marty Cousin"
).split()
FIRST_M = "Jean Pierre Louis Joseph François Antoine Jacques Claude Nicolas Etienne Charles Michel Mathieu Guillaume Paul Benoît André Philippe".split()
FIRST_F = "Marie Anne Jeanne Catherine Marguerite Françoise Louise Madeleine Claudine Elisabeth Antoinette Benoîte Pierrette Jeanne-Marie Agathe Suzanne".split()
VARIANTS = {"Lefebvre": "Lefèvre", "Dupont": "Dupond", "Mathieu": "Matthieu", "Bourgeois": "Bourjois"}
PEOPLE = 20_000
PLANTED = 200


def _record(rng, index, first, surname, gender, birth, place):
    name = Name()
    name.set_first_name(first)
    sur = Surname()
    sur.set_surname(surname)
    name.add_surname(sur)
    year, month, day = birth
    return PersonRecord(
        handle=f"H{index:06d}",
        gramps_id=f"I{index:05d}",
        gender=gender,
        name=name_info(name),
        birth=DateInfo(year, month, day, year, year, False),
        birth_place=place,
    )


def _population(seed=1):
    rng = random.Random(seed)
    weights = [1 / (rank + 1) for rank in range(len(SURNAMES))]
    records = {}
    for index in range(PEOPLE - PLANTED):
        gender = rng.choice((Person.MALE, Person.FEMALE))
        first = rng.choice(FIRST_M if gender == Person.MALE else FIRST_F)
        if rng.random() < 0.3:
            first += " " + rng.choice(FIRST_M if gender == Person.MALE else FIRST_F)
        surname = rng.choices(SURNAMES, weights)[0]
        if rng.random() < 0.6:  # beaucoup de noms rares
            surname += rng.choice(("", "-")) + rng.choice(SURNAMES)
        birth = (rng.randint(1550, 1900), rng.randint(1, 12), rng.randint(1, 28))
        record = _record(rng, index, first, surname, gender, birth, f"P{rng.randint(1, 500)}")
        records[record.handle] = record
    originals = rng.sample(list(records.values()), PLANTED)
    planted = []
    for offset, original in enumerate(originals):
        surname = VARIANTS.get(original.name.surname, original.name.surname)
        index = PEOPLE - PLANTED + offset
        birth = original.birth
        copy = _record(
            rng,
            index,
            original.name.first,
            surname,
            original.gender,
            (birth.year, birth.month, birth.day),
            original.birth_place,
        )
        records[copy.handle] = copy
        planted.append(pair_key(original.handle, copy.handle))
    return records, planted


class _NoPlaces:
    """Places as plain handles: same handle = same place."""

    def get(self, handle):
        return handle, frozenset([handle])


def test_twenty_thousand_people_under_ten_seconds():
    records, planted = _population()
    assert len(records) == PEOPLE
    start = time.perf_counter()
    pairs = find_duplicates(records, _NoPlaces(), threshold=0.7)
    elapsed = time.perf_counter() - start
    found = {(pair["handle1"], pair["handle2"]) for pair in pairs}
    assert elapsed < 10, f"{elapsed:.1f} s"
    assert set(planted) <= found
    print(f"\n{PEOPLE} personnes : {elapsed:.2f} s, {len(pairs)} paires")
