"""Épreuve de Racines sur un gros GEDCOM réel (par défaut royal92.ged).

royal92.ged (Denis R. Reid, 1992, PAF 2.2, encodage ANSEL) recense
3 010 membres des familles royales européennes, dont des personnes encore
vivantes. Son auteur en autorise la diffusion (« You may make this Royal
GEDCOM available to whomever »). Il sert ici à vérifier, avec le vrai
lanceur en mode sans fenêtre :

- l'import : aucune ligne perdue, peu de lignes mises en note, durée,
  refus d'un second import du même fichier ;
- les volumes : personnes, familles, événements ;
- les doublons et le contrôle de cohérence sur un gros arbre (durée) ;
- l'export GEDCOM : aller-retour fidèle (mêmes personnes, mêmes familles,
  mêmes noms et dates) ;
- la protection des personnes vivantes à l'export : avec l'option
  « vivants masqués », aucun nom ni date d'une personne vivante ne sort,
  et les personnes décédées sortent intactes.

    python gros_fichier.py [--gedcom royal92.ged] [--python EXE]
                           [--frontend-dir DIR] [--rapport rapport.json]

Code de sortie 0 si tout est conforme ; le rapport JSON garde les mesures.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT / "desktop"))
from smoke_test import call, check, multipart  # noqa: E402

DEFAULT_GEDCOM = HERE / "reel" / "royal92.ged"

# Limites de durée (secondes) sur un PC ordinaire ; larges pour la CI.
MAX_IMPORT_S = 120
MAX_DUPLICATES_S = 60
MAX_VERIFY_S = 120
MAX_EXPORT_S = 120

# Personnes de royal92.ged vivantes à coup sûr (nées au XXe s., sans décès
# dans le fichier) et décédées à coup sûr, repérées par leur prénom.
LIVING_GIVEN = ["Charles Philip Arthur", "Anne Elizabeth Alice", "Andrew Albert Christian"]
DEAD_GIVEN = ["Albert Augustus Charles", "Victoria Adelaide Mary"]


def gedcom_records(text: str) -> dict[str, list[str]]:
    """Enregistrements de niveau 0 : {"@I1@": [lignes]} (INDI et FAM)."""
    records: dict[str, list[str]] = {}
    current = None
    for line in text.splitlines():
        if line.startswith("0 "):
            m = re.match(r"0 (@[^@]+@) (INDI|FAM)\b", line)
            current = m.group(1) if m else None
            if current:
                records[current] = []
        elif current:
            records[current].append(line)
    return records


def norm_name(value: str) -> str:
    value = re.sub(r"\s+", " ", value.replace("/", " ")).strip()
    return value.replace("_", " ").lower()


def names_and_dates(text: str) -> tuple[list[str], list[str]]:
    names, dates = [], []
    for line in text.splitlines():
        m = re.match(r"1 NAME (.*)", line)
        if m:
            names.append(norm_name(m.group(1)))
        m = re.match(r"2 DATE (.*)", line)
        if m:
            dates.append(re.sub(r"\s+", " ", m.group(1)).strip().upper())
    return sorted(names), sorted(dates)


def export(base, token, living="IncludeAll", extra="") -> tuple[str, float]:
    url = f"{base}/api/exporters/ged/file?living={living}{extra}"
    t = time.monotonic()
    status, body = call("GET", url, token=token, timeout=600)
    took = time.monotonic() - t
    check(status == 200 and isinstance(body, str), f"export GEDCOM ({living}) en {took:.1f} s")
    return body, took


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--gedcom", default=str(DEFAULT_GEDCOM))
    parser.add_argument("--python", default=sys.executable)
    parser.add_argument("--launcher", default=str(ROOT / "desktop" / "racines_launcher.py"))
    parser.add_argument("--frontend-dir")
    parser.add_argument("--data-dir")
    parser.add_argument("--rapport")
    args = parser.parse_args()

    ged_path = Path(args.gedcom)
    original = ged_path.read_bytes()
    data_dir = Path(args.data_dir or tempfile.mkdtemp(prefix="racines-gros-"))
    cmd = [args.python, args.launcher, "--headless", "--no-update-check",
           "--data-dir", str(data_dir), "--port", "0"]
    if args.frontend_dir:
        cmd += ["--frontend-dir", args.frontend_dir]
    proc = subprocess.Popen(cmd)
    server_file = data_dir / "cache" / "run" / "serveur.json"
    stop_file = data_dir / "cache" / "run" / "arreter"
    mesures: dict = {"fichier": ged_path.name, "octets": len(original)}
    try:
        deadline = time.monotonic() + 180
        while not server_file.exists():
            if proc.poll() is not None or time.monotonic() > deadline:
                raise AssertionError("le lanceur n'a pas démarré")
            time.sleep(0.5)
        info = json.loads(server_file.read_text(encoding="utf-8"))
        base = info["url"].rstrip("/")
        _, tokens = call("POST", base + "/api/racines/local-login", body={"secret": info["secret"]})
        token = tokens["access_token"]
        auth = {"token": token}
        while call("GET", base + "/api/racines/backup/status", **auth)[1].get("running"):
            time.sleep(0.5)

        # --- import -------------------------------------------------------
        body, ctype = multipart({}, ged_path.name, original)
        t = time.monotonic()
        status, result = call("POST", base + "/api/racines/gedcom/import",
                              data=body, ctype=ctype, timeout=900, **auth)
        took = time.monotonic() - t
        check(status == 201, f"import de {ged_path.name} ({status})")
        summary = result["summary"]
        mesures["import"] = {"secondes": round(took, 1), **summary}
        check(took < MAX_IMPORT_S, f"import en {took:.1f} s (< {MAX_IMPORT_S} s)")
        check(summary["lost"] == 0, f"aucune ligne perdue sur {summary['lines_total']}")
        share = summary["kept_as_note"] / summary["lines_total"]
        check(share < 0.01, f"{summary['kept_as_note']} lignes mises en note ({share:.2%}, < 1 %)")
        status, again = call("POST", base + "/api/racines/gedcom/import",
                             data=body, ctype=ctype, timeout=900, **auth)
        check(status == 409, "second import du même fichier refusé")

        recs = gedcom_records(original.decode("latin-1"))
        n_indi = sum(1 for k, v in recs.items() if k.startswith("@I"))
        n_fam = len(recs) - n_indi
        status, state = call("GET", base + "/api/racines/status", **auth)
        check(state["people_count"] == n_indi, f"{n_indi} personnes importées")
        status, fams = call("GET", base + "/api/families/?keys=handle", timeout=300, **auth)
        check(len(fams) == n_fam, f"{n_fam} familles importées")
        mesures["volumes"] = {"personnes": n_indi, "familles": n_fam}

        # --- doublons et cohérence ----------------------------------------
        t = time.monotonic()
        status, dups = call("GET", base + "/api/racines/duplicates", timeout=600, **auth)
        took = time.monotonic() - t
        check(status == 200, f"doublons : {dups.get('total')} paires possibles en {took:.1f} s")
        check(took < MAX_DUPLICATES_S, f"recherche de doublons < {MAX_DUPLICATES_S} s")
        mesures["doublons"] = {"secondes": round(took, 1), "paires": dups["total"],
                               "exemples": [
                                   [*p["names"], p["score"], p["reasons_fr"]]
                                   for p in dups["pairs"][:10]]}
        t = time.monotonic()
        status, verify = call("POST", base + "/api/trees/-/verify?locale=fr", timeout=600, **auth)
        took = time.monotonic() - t
        items = verify.get("data", verify) if isinstance(verify, dict) else verify
        n_warn = len(items) if isinstance(items, list) else -1
        check(status in (200, 201) and n_warn >= 0, f"contrôle de cohérence : {n_warn} remarques en {took:.1f} s")
        check(took < MAX_VERIFY_S, f"contrôle de cohérence < {MAX_VERIFY_S} s")
        mesures["coherence"] = {"secondes": round(took, 1), "remarques": n_warn}

        # --- export aller-retour ------------------------------------------
        full, took = export(base, token)
        mesures["export_secondes"] = round(took, 1)
        exp = gedcom_records(full)
        check(sum(1 for k in exp if k.startswith("@I")) == n_indi, "export : toutes les personnes")
        check(sum(1 for k in exp if k.startswith("@F")) == n_fam, "export : toutes les familles")
        o_names, o_dates = names_and_dates(original.decode("latin-1"))
        e_names, e_dates = names_and_dates(full)
        check(o_names == e_names, f"export : les {len(o_names)} noms identiques à l'original")
        missing_dates = sorted(set(o_dates) - set(e_dates))
        check(not missing_dates, f"export : toutes les dates retrouvées ({len(o_dates)})"
              + (f" — manquantes : {missing_dates[:5]}" if missing_dates else ""))

        # --- protection des personnes vivantes ----------------------------
        for living in LIVING_GIVEN:
            check(living.lower() in full.lower(), f"export complet : {living} présent(e)")
        safe, _ = export(base, token, living="ReplaceCompleteName", extra="&locale=fr")
        for living in LIVING_GIVEN:
            check(living.lower() not in safe.lower(), f"export protégé : {living} masqué(e)")
        for dead in DEAD_GIVEN:
            check(dead.lower() in safe.lower(), f"export protégé : {dead} (décédé) intact")
        n_masked = len(re.findall(r"^1 NAME \[?(?:Vivant|Living)", safe, re.M | re.I))
        mesures["vivants_masques"] = n_masked
        check(n_masked > 0, f"export protégé : {n_masked} personnes vivantes masquées")
        # rien d'autre que les liens dans les familles d'un couple vivant
        safe_recs = gedcom_records(safe)
        masked = {k for k, v in safe_recs.items() if any("[Vivant]" in x for x in v)}
        leaks = []
        for key, lines in safe_recs.items():
            if not key.startswith("@F"):
                continue
            spouses = {ln.split()[-1] for ln in lines if ln.startswith(("1 HUSB", "1 WIFE"))}
            if spouses & masked:
                leaks += [ln for ln in lines if not ln.startswith(("1 HUSB", "1 WIFE", "1 CHIL", "2 "))]
        check(not leaks, f"export protégé : familles vivantes réduites aux liens {leaks[:5]}")
        # aucune date de vie d'un vivant (on tolère la date d'export, CHAN)
        dated = [ln for k in masked for ln in safe_recs[k] if ln.startswith("2 DATE")]
        stamp = time.strftime("%Y")
        check(all(stamp in ln for ln in dated), "export protégé : aucune date d'une personne vivante")
        excluded, _ = export(base, token, living="ExcludeAll")
        n_ex = sum(1 for k in gedcom_records(excluded) if k.startswith("@I"))
        check(n_ex < n_indi, f"export sans les vivants : {n_indi - n_ex} personnes retirées")
        mesures["vivants_retires"] = n_indi - n_ex
    finally:
        stop_file.parent.mkdir(parents=True, exist_ok=True)
        stop_file.write_text("1")
        try:
            proc.wait(timeout=60)
        except subprocess.TimeoutExpired:
            proc.kill()
        if args.rapport:
            Path(args.rapport).write_text(json.dumps(mesures, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(mesures, ensure_ascii=False, indent=2))
    print("Épreuve du gros fichier réussie.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
