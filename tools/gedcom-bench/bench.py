"""Banc de fidélité GEDCOM de Racines.

Pour chaque fichier du corpus : import (Racines) → export GEDCOM (Racines) →
comparaison ligne à ligne normalisée avec le fichier d'origine → tableau.

Colonnes :

- ``lignes`` : lignes non vides du fichier ;
- ``repris`` / ``convertis`` / ``bruts`` / ``perdus`` : classement du rapport
  de migration (``bruts`` = conservées telles quelles dans une note
  « GEDCOM d'origine ») ;
- ``absents`` : lignes introuvables telles quelles dans l'export final ;
- ``silencieux`` : lignes absentes de l'export alors que le rapport les dit
  reprises ou conservées : **doit valoir 0** ;
- ``_xxx`` : balises propriétaires réexportées à l'identique / présentes ;
- ``2e tour`` : lignes perdues quand on réimporte l'export final.

Usage : ``python tools/gedcom-bench/bench.py [fichiers…]`` (par défaut tout
``corpus/``). Code de sortie 1 si une perte silencieuse est détectée.
"""

from __future__ import annotations

import sys
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
API = HERE.parent.parent / "gramps-web-api"
if str(API) not in sys.path:
    sys.path.insert(0, str(API))

from gramps.gen.db.utils import make_database  # noqa: E402

from gramps_webapi.racines.gedcom import compare  # noqa: E402
from gramps_webapi.racines.gedcom.exporter import export_gedcom_text  # noqa: E402
from gramps_webapi.racines.gedcom.importer import (  # noqa: E402
    build_report,
    import_gedcom,
)
from gramps_webapi.racines.gedcom.tokenizer import (  # noqa: E402
    CONT_TAGS,
    LINE_SPLIT_RE,
    parse,
)

CORPUS = HERE / "corpus"


@dataclass
class BenchRow:
    """Résultat pour un fichier."""

    name: str
    lines: int
    kept: int
    converted: int
    kept_as_note: int
    lost: int
    absent: int
    silent: list[str]
    custom_total: int
    custom_reexported: int
    custom_missing: list[str]
    second_lost: int
    charset: str
    report: dict

    @property
    def ok(self) -> bool:
        """Aucune perte silencieuse, aucune perte, balises _xxx réexportées."""
        return (
            not self.silent
            and self.lost == 0
            and self.custom_reexported == self.custom_total
            and self.second_lost == 0
        )


def corpus_files() -> list[Path]:
    """Fichiers .ged du corpus, triés."""
    return sorted(CORPUS.rglob("*.ged"))


def _new_db():
    db = make_database("sqlite")
    db.load(":memory:")
    return db


def _parse_text(text: str):
    lines = LINE_SPLIT_RE.split(text.lstrip("\ufeff"))
    if lines and lines[-1] == "":
        lines.pop()
    return parse(lines)


def bench_bytes(name: str, data: bytes, second_round: bool = True) -> BenchRow:
    """Passe un fichier au banc."""
    db = _new_db()
    try:
        result = import_gedcom(db, data)
        report = build_report(result, "banc", name)
        final_text = export_gedcom_text(db)
    finally:
        db.close()
    final = _parse_text(final_text)
    check = compare.classify(
        result.original, final, result.xref_map, set(), result.record_map
    )
    absent = 0
    silent: list[str] = []
    custom_total = custom_ok = 0
    custom_missing: list[str] = []
    for node in result.original.nodes():
        if node.tag in CONT_TAGS or node.record.tag == "HEAD":
            continue
        first = result.fates[node.lineno].status
        now = check[node.lineno].status
        if now == compare.RAW:
            absent += 1
            reported_present = first == compare.KEPT or (
                first == compare.RAW and node.lineno not in result.lost_lines
            )
            if reported_present:
                silent.append(f"l.{node.lineno}: {node.text()}")
        if node.tag.startswith("_"):
            custom_total += 1
            if now == compare.KEPT:
                custom_ok += 1
            else:
                custom_missing.append(f"l.{node.lineno}: {node.text()}")
    second_lost = 0
    if second_round:
        db2 = _new_db()
        try:
            second = import_gedcom(db2, final_text.encode("utf-8"))
        finally:
            db2.close()
        second_lost = len(second.lost_lines) + len(second.original.malformed)
    summary = report["summary"]
    return BenchRow(
        name=name,
        lines=summary["lines_total"],
        kept=summary["kept"],
        converted=summary["converted"],
        kept_as_note=summary["kept_as_note"],
        lost=summary["lost"],
        absent=absent,
        silent=silent,
        custom_total=custom_total,
        custom_reexported=custom_ok,
        custom_missing=custom_missing,
        second_lost=second_lost,
        charset=report["charset_detected"],
        report=report,
    )


def bench_file(path: Path, second_round: bool = True) -> BenchRow:
    """Passe un fichier du disque au banc."""
    name = str(path.relative_to(CORPUS)) if CORPUS in path.parents else path.name
    return bench_bytes(name, path.read_bytes(), second_round=second_round)


def format_table(rows: list[BenchRow]) -> str:
    """Tableau Markdown des résultats."""
    head = (
        "| Fichier | Encodage détecté | Lignes | Repris | Convertis | Bruts "
        "| Perdus | Absents export | Silencieux | _xxx réexportées | 2e tour perdus |"
    )
    sep = "|" + "---|" * 11
    out = [head, sep]
    total = BenchRow("TOTAL", 0, 0, 0, 0, 0, 0, [], 0, 0, [], 0, "", {})
    for row in rows:
        out.append(
            f"| {row.name} | {row.charset} | {row.lines} | {row.kept} | "
            f"{row.converted} | {row.kept_as_note} | {row.lost} | {row.absent} | "
            f"{len(row.silent)} | {row.custom_reexported}/{row.custom_total} | "
            f"{row.second_lost} |"
        )
        total.lines += row.lines
        total.kept += row.kept
        total.converted += row.converted
        total.kept_as_note += row.kept_as_note
        total.lost += row.lost
        total.absent += row.absent
        total.silent += row.silent
        total.custom_total += row.custom_total
        total.custom_reexported += row.custom_reexported
        total.second_lost += row.second_lost
    out.append(
        f"| **TOTAL** | | {total.lines} | {total.kept} | {total.converted} | "
        f"{total.kept_as_note} | {total.lost} | {total.absent} | "
        f"{len(total.silent)} | {total.custom_reexported}/{total.custom_total} | "
        f"{total.second_lost} |"
    )
    return "\n".join(out)


def main(argv: list[str]) -> int:
    """Point d'entrée en ligne de commande."""
    paths = [Path(a) for a in argv] or corpus_files()
    rows = [bench_file(p) for p in paths]
    print(format_table(rows))
    bad = [r for r in rows if not r.ok]
    for row in bad:
        print(f"\n{row.name} :")
        for line in row.silent:
            print(f"  perte silencieuse  {line}")
        for line in row.custom_missing:
            print(f"  _xxx non réexportée {line}")
        if row.lost:
            print(f"  {row.lost} ligne(s) perdue(s) (signalées dans le rapport)")
        if row.second_lost:
            print(f"  {row.second_lost} ligne(s) perdue(s) au 2e tour")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
