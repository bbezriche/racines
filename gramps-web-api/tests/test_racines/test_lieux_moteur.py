"""Trouver la bonne commune : noms, homonymes, fautes de frappe, doutes."""

from collections import Counter

import pytest

from gramps_webapi.racines.lieux.annuaire import (
    DATA_FILE,
    directory,
    distance_km,
    edit_distance,
    key,
)
from gramps_webapi.racines.lieux.moteur import (
    AREA,
    ASK,
    PLACED,
    UNKNOWN,
    Locator,
    PlaceIn,
    read_name,
)


@pytest.fixture(scope="module")
def book():
    return directory()


def run(places, groups=()):
    """Les résultats par nom ; ``places`` : noms, ou PlaceIn."""
    places = [p if isinstance(p, PlaceIn) else PlaceIn(p, p) for p in places]
    return Locator(directory(), places, [Counter(g) for g in groups]).run()


def label(found):
    assert found.status == PLACED, (found.status, [s.name for s in found.options])
    return directory().label(found.spot)


def test_directory_is_small_and_complete(book):
    """Assez petit pour l'installateur, et toutes les communes de France."""
    assert DATA_FILE.stat().st_size < 3_000_000
    towns = [s for s in book.spots if s.kind == "C" and s.country == "FR"]
    assert 34_000 < len(towns) < 36_000
    assert all(-90 <= s.lat <= 90 and -180 <= s.lon <= 180 for s in book.spots)
    assert len({s.region for s in towns}) == 96
    assert sum(s.kind == "C" and s.country == "BE" for s in book.spots) == 565


@pytest.mark.parametrize(
    "written, same",
    [
        ("St-Omer", "Saint Omer"),
        ("STE MARIE CAPPEL", "Sainte-Marie-Cappel"),
        ("Boubers les Hesmond", "Boubers-lès-Hesmond"),
        ("Petiteforet", "Petite-Forêt"),
        ("Boeseghem", "Boëseghem"),
        ("Crouy s/ Ourcq", "Crouy-sur-Ourcq"),
        ("Œuilly", "Oeuilly"),
    ],
)
def test_same_name_written_differently(written, same):
    assert key(written) == key(same)


def test_les_at_the_start_is_part_of_the_name():
    assert key("Les Ardres") != key("Ardres")


def test_edit_distance():
    assert edit_distance("holque", "holque", 2) == 0
    assert edit_distance("holqeu", "holque", 2) == 1  # deux lettres échangées
    assert edit_distance("holke", "holque", 2) == 2
    assert edit_distance("holque", "dunkerque", 2) == 3


def test_reads_what_surrounds_the_name(book):
    def read(name, **more):
        return read_name(book, PlaceIn("x", name, **more))

    assert read("Lille (59)").hints == [("FR", "Nord")]
    assert read("Rouen, Seine-Inférieure, France").hints == [
        ("FR", "Seine-Maritime"),
        ("FR", ""),
    ]
    postal = read("59380 Bergues")
    assert (postal.names, postal.postal) == (["Bergues"], "59380")
    assert read("Lille Paroisse St Maurice").names == ["Lille"]
    assert read("Paris 12e arrondissement").names == ["Paris"]
    assert read("Commune d'Arques").names == ["Arques"]
    assert read("Bierne ou Bergues ?").names == ["Bierne", "Bergues"]
    assert read("Wulpen bij Veurne").near == "Veurne"
    assert read("Dohem", around=["62"]).hints == [("FR", "Pas-de-Calais")]
    assert read("Gand", around=["BELGIQUE"]).hints == [("BE", "")]
    assert read("?").names == []


def test_one_town_of_that_name():
    found = run(["Millam", "Malo les Bains", "Herbelles, 62"])
    assert label(found["Millam"]) == "Millam (Nord)"
    assert label(found["Malo les Bains"]) == "Malo-les-Bains, à Dunkerque (Nord)"
    assert label(found["Herbelles, 62"]) == "Herbelles, à Bellinghem (Pas-de-Calais)"


def test_family_decides_between_namesakes():
    """Un Bailleul dans le Nord, l'Orne et la Somme : la famille tranche."""
    north = run(
        ["Bailleul", "Hazebrouck", "Steenvoorde"],
        [["Bailleul", "Hazebrouck", "Steenvoorde"]],
    )
    assert label(north["Bailleul"]) == "Bailleul (Nord)"
    orne = run(["Bailleul", "Argentan", "Trun"], [["Bailleul", "Argentan", "Trun"]])
    assert label(orne["Bailleul"]) == "Bailleul (Orne)"


def test_namesakes_are_never_placed_at_random():
    alone = run(["Bailleul"])["Bailleul"]
    assert alone.status == ASK
    assert {s.region for s in alone.options} >= {"Nord", "Orne", "Somme"}


def test_what_is_written_wins_over_the_family():
    found = run(["Bailleul, Orne", "Hazebrouck"], [["Bailleul, Orne", "Hazebrouck"]])
    assert label(found["Bailleul, Orne"]) == "Bailleul (Orne)"


def test_famous_namesake_far_from_the_family():
    """Cassel, en Flandre, n'est pas la grande ville allemande."""
    places = ["Cassel", "Wormhout", "Arnèke", "Esquelbecq"]
    assert label(run(places, [places])["Cassel"]) == "Cassel (Nord)"


def test_big_city_without_context():
    found = run(["Paris", "Berlin", "Ypres"])
    assert label(found["Paris"]) == "Paris"
    assert label(found["Berlin"]) == "Berlin (Allemagne)"
    assert label(found["Ypres"]) == "Ypres (Flandre Occidentale, Belgique)"


def test_contradiction_is_asked():
    """Un code postal qui n'est pas celui de la commune : on demande."""
    found = run([PlaceIn("x", "Saint Martin", code="59190")])["x"]
    assert found.status == ASK and found.options


def test_country_excludes_namesakes():
    found = run(["Gand, BELGIQUE", "Oldenburg, Autriche"])
    assert label(found["Gand, BELGIQUE"]) == "Gand (Flandre Orientale, Belgique)"
    assert all(s.country == "AT" for s in found["Oldenburg, Autriche"].options)


def test_close_spelling_needs_the_neighbourhood():
    places = ["Ledrinhem", "Bollezeele", "Merckeghem", "Esqelbecq"]
    near = run(places, [places])
    assert label(near["Ledrinhem"]) == "Ledringhem (Nord)"
    assert near["Ledrinhem"].how == "spelling"
    assert label(near["Esqelbecq"]) == "Esquelbecq (Nord)"
    assert run(["Ledrinhem"])["Ledrinhem"].status == UNKNOWN


def test_doubt_is_asked_with_one_choice_for_each_name():
    found = run(["Holque ou Watten?"])["Holque ou Watten?"]
    assert found.status == ASK
    assert [s.name for s in found.options] == ["Holque", "Watten"]


def test_village_named_near_a_town():
    found = run(["Wulpen Bij Veurne"])["Wulpen Bij Veurne"]
    assert label(found) == "Wulpen, à Coxyde (Flandre Occidentale, Belgique)"


def test_short_name_offers_the_full_ones():
    found = run(["Boubers"])["Boubers"]
    assert found.status == ASK
    assert {s.name for s in found.options} == {
        "Boubers-lès-Hesmond",
        "Boubers-sur-Canche",
    }


def test_hamlet_does_not_take_the_place_of_a_town():
    """Saint-Nicolas, hameau voisin, contre la commune : à elle de dire."""
    places = ["Saint-Nicolas", "Bourbourg", "Saint-Folquin", "Gravelines"]
    found = run(places, [places])["Saint-Nicolas"]
    assert found.status == ASK
    assert found.options[0].parent == "Bourbourg"


def test_street_goes_with_its_town():
    town = PlaceIn("town", "Looberghe", kind="City")
    found = run(
        [
            PlaceIn("farm", "Ferme Delynck", ["Looberghe"], ["town"], "Street"),
            town,
        ]
    )
    assert found["farm"].how == "parent"
    assert label(found["farm"]) == "Looberghe (Nord)"
    found = run(
        [
            PlaceIn("lost", "Rue Haute", ["Bailleul"], ["which"], "Street"),
            PlaceIn("which", "Bailleul", kind="City"),
        ]
    )
    assert found["lost"].status == ASK and found["lost"].options


def test_street_of_a_town_placed_by_hand():
    found = run(
        [
            PlaceIn("town", "Chez nous", kind="City", point=(50.9, 2.3)),
            PlaceIn("farm", "La ferme", ["Chez nous"], ["town"], "Street"),
        ]
    )
    assert found["farm"].spot.point == (50.9, 2.3)
    assert "town" not in found  # sa position ne se cherche pas


def test_farm_written_before_its_town():
    places = ["Ferme du Bois, Hazebrouck, Nord"]
    found = run(places)[places[0]]
    assert (found.how, label(found)) == ("parent", "Hazebrouck (Nord)")


def test_areas_have_no_point():
    found = run(["BELGIQUE", "Pas-de-Calais", PlaceIn("d", "62", kind="County")])
    assert {f.status for f in found.values()} == {AREA}


def test_what_is_not_a_place():
    found = run([".", "*", "10", "Tisserand", "Zubrek"])
    assert {f.status for f in found.values()} == {UNKNOWN}


def test_search(book):
    first = book.search("st omer")[0]
    assert book.label(first) == "Saint-Omer (Pas-de-Calais)"
    assert [
        s.region for s in book.search("Bailleul (Orne)") if s.name == "Bailleul"
    ] == ["Orne"]
    assert book.search("x") == []
    assert len(book.search("saint", limit=5)) == 5


def test_distance():
    lille, paris = (50.63, 3.06), (48.85, 2.35)
    assert 195 < distance_km(lille, paris) < 215
