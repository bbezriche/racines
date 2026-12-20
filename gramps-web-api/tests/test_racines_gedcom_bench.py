"""Banc de fidélité GEDCOM (tools/gedcom-bench) intégré à pytest.

Échoue si une ligne du corpus disparaît de l'export sans que le rapport de
migration le dise, si une balise propriétaire (_xxx) n'est pas réexportée à
l'identique, ou si le réimport de l'export perd quelque chose.
"""

import importlib.util
import sys
from pathlib import Path

import pytest

BENCH_DIR = Path(__file__).resolve().parents[2] / "tools" / "gedcom-bench"
_spec = importlib.util.spec_from_file_location(
    "racines_gedcom_bench", BENCH_DIR / "bench.py"
)
assert _spec is not None and _spec.loader is not None
bench = importlib.util.module_from_spec(_spec)
sys.modules["racines_gedcom_bench"] = bench
_spec.loader.exec_module(bench)

FILES = bench.corpus_files()


def test_corpus_is_present():
    names = {p.name for p in FILES}
    assert "elie-6.2-ansi-cp1252.ged" in names
    assert "TGC551.ged" in names
    assert len(FILES) >= 10


@pytest.mark.parametrize("path", FILES, ids=[p.name for p in FILES])
def test_no_silent_loss(path):
    row = bench.bench_file(path)
    assert row.silent == [], "\n".join(row.silent)
    assert row.lost == 0
    assert row.custom_reexported == row.custom_total, "\n".join(row.custom_missing)
    assert row.second_lost == 0
    summary = row.report["summary"]
    assert summary["lines_total"] == (
        summary["kept"]
        + summary["converted"]
        + summary["kept_as_note"]
        + summary["lost"]
    )


def test_elie_specifics():
    """Ce qu'on sait d'ELIE 6.2 est repris ou conservé, accents compris."""
    row = bench.bench_file(bench.CORPUS / "elie-6.2-ansi-cp1252.ged")
    report = row.report
    assert report["charset_declared"] == "ANSI"
    assert report["charset_detected"] == "Windows-1252 (ANSI)"
    by_tag = {t["tag"]: t for t in report["by_tag"]}
    # témoins ELIE (ASSO sous un événement) conservés tels quels
    assert by_tag["ASSO"]["kept_as_note"] == by_tag["ASSO"]["total"]
    # balises propriétaires documentées par MCS
    for tag in ("_UGVN", "_SOSA", "_FLAG", "_SIGN", "_CRE", "_GED", "_MODI", "_BUBL"):
        assert by_tag[tag]["lost"] == 0
    # « ANSI » avec des « œ » : sans la détection, Gramps lirait du Latin-1
    assert not any("illisible" in w["message_fr"] for w in report["warnings"])


def test_table_format():
    rows = [bench.bench_file(bench.CORPUS / "unions-adoptions.ged", second_round=False)]
    table = bench.format_table(rows)
    assert "unions-adoptions.ged" in table
    assert "**TOTAL**" in table
