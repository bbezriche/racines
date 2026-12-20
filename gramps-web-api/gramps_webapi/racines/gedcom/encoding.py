"""Détection du jeu de caractères d'un fichier GEDCOM avant import.

Le lecteur de Gramps fait confiance à la ligne ``1 CHAR`` : ``ANSI`` est lu en
Latin-1 (les « œ », « ’ » et « € » de Windows-1252 sont alors perdus),
``ANSEL`` déclaré sur un fichier réellement en Windows-1252 donne des lettres
fausses, ``IBMPC`` est lu en Latin-1 et un fichier sans ``CHAR`` aussi.

Ici on regarde les octets eux-mêmes : marque d'ordre (BOM), UTF-8 valide,
puis on départage Windows-1252, ANSEL et IBM 850 par un score de
vraisemblance sur des textes français. Le texte décodé est réécrit en UTF-8
avec BOM, ce qui force Gramps à le lire en UTF-8 sans changer la numérotation
des lignes (le rapport et la conservation des balises s'appuient dessus).
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

from gramps.plugins.lib.libgedcom import AnselReader

from .tokenizer import LINE_SPLIT_RE

_CHAR_RE = re.compile(rb"^[ \t]*1[ \t]+CHAR[ \t]+([^\r\n]*)", re.MULTILINE)

# Lettres attendues dans un arbre français.
_FRENCH = set("éèêëàâäîïôöùûüÿçÉÈÊËÀÂÄÎÏÔÖÙÛÜŸÇœŒæÆ«»’°")
# Caractères rarissimes en français : leur présence trahit un mauvais décodage.
_SUSPECT = set(
    "áãåìíòóõúýþðñÁÃÅÌÍÒÓÕÚÝÞÐÑ"
    "‚ƒ„†‡ˆ‰Š‹Ž˜™šžŸ¡¢¤¥¦¨©ª¬®¯±²³´µ¶·¸¹º¼½¾¿×ØßøÞ"
    "\ufffd"
)

LABELS = {
    "ascii": "ASCII (sans accents)",
    "utf-8": "UTF-8",
    "utf-8-sig": "UTF-8 avec marque BOM",
    "utf-16": "UTF-16 (Unicode)",
    "cp1252": "Windows-1252 (ANSI)",
    "ansel": "ANSEL",
    "cp850": "IBM PC (DOS, page 850)",
    "mac_roman": "Macintosh",
}

# Valeurs de CHAR et encodage qu'elles annoncent.
_DECLARED = {
    "ANSI": "cp1252",
    "WINDOWS": "cp1252",
    "WINDOWS-1252": "cp1252",
    "CP1252": "cp1252",
    "ISO-8859-1": "cp1252",
    "ISO8859-1": "cp1252",
    "LATIN1": "cp1252",
    "ANSEL": "ansel",
    "UTF-8": "utf-8",
    "UTF8": "utf-8",
    "UNICODE": "utf-16",
    "UTF-16": "utf-16",
    "ASCII": "ascii",
    "IBMPC": "cp850",
    "IBM": "cp850",
    "IBM WINDOWS": "cp1252",
    "DOS": "cp850",
    "MACINTOSH": "mac_roman",
}


@dataclass
class DecodedGedcom:
    """Résultat de la détection."""

    declared: str | None
    encoding: str
    bom: bool
    lines: list[str]
    warnings: list[str] = field(default_factory=list)
    replaced_chars: int = 0

    @property
    def label(self) -> str:
        """Nom lisible du jeu de caractères détecté."""
        return LABELS.get(self.encoding, self.encoding)

    def to_utf8_bytes(self) -> bytes:
        """Texte en UTF-8 avec BOM, une ligne par ligne d'origine."""
        return ("\ufeff" + "\n".join(self.lines) + "\n").encode("utf-8")


def _decode_ansel(data: bytes) -> tuple[str, int]:
    """Décode de l'ANSEL ; renvoie le texte et le nombre d'octets invalides."""
    onebyte = AnselReader._AnselReader__onebyte
    twobyte = AnselReader._AnselReader__twobyte
    combiners = AnselReader._AnselReader__acombiners
    out: list[str] = []
    errors = 0
    i = 0
    size = len(data)
    while i < size:
        byte = data[i]
        if byte < 128:
            out.append(chr(byte))
            i += 1
            continue
        if data[i : i + 2] in twobyte:
            out.append(twobyte[data[i : i + 2]])
            i += 2
            continue
        single = bytes([byte])
        if single in onebyte:
            out.append(onebyte[single])
            i += 1
            continue
        if single in combiners:
            # en ANSEL le diacritique précède la lettre ; en Unicode il la suit
            marks = []
            while i < size and bytes([data[i]]) in combiners:
                marks.append(combiners[bytes([data[i]])])
                i += 1
            if i < size and 32 <= data[i] < 127:
                out.append(chr(data[i]) + "".join(marks))
                i += 1
            else:
                errors += 1
            continue
        errors += 1
        out.append("\ufffd")
        i += 1
    return unicodedata.normalize("NFC", "".join(out)), errors


def _decode(data: bytes, encoding: str) -> tuple[str, int]:
    if encoding == "ansel":
        return _decode_ansel(data)
    text = data.decode(encoding, errors="replace")
    return text, text.count("\ufffd")


def _score(text: str, errors: int) -> int:
    score = 0
    for char in text:
        if ord(char) < 128:
            continue
        if char in _FRENCH:
            score += 2
        elif char in _SUSPECT or 0x80 <= ord(char) <= 0x9F:
            score -= 5
        elif 0x2500 <= ord(char) <= 0x259F:  # traits de cadre DOS
            score -= 5
    return score - 10 * errors


def declared_charset(data: bytes) -> str | None:
    """Valeur de ``1 CHAR`` dans l'en-tête, telle qu'écrite."""
    head = data[:20000]
    if head.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            head = head.decode("utf-16").encode("utf-8", errors="replace")
        except UnicodeDecodeError:
            return None
    match = _CHAR_RE.search(head)
    if not match:
        return None
    return match.group(1).decode("ascii", errors="replace").strip() or None


def detect(data: bytes) -> DecodedGedcom:
    """Détecte le jeu de caractères réel et décode le fichier."""
    declared = declared_charset(data)
    declared_enc = _DECLARED.get((declared or "").upper())
    warnings: list[str] = []
    bom = False
    if data.startswith(b"\xef\xbb\xbf"):
        bom = True
        text, errors = _decode(data[3:], "utf-8")
        encoding = "utf-8-sig"
    elif data.startswith((b"\xff\xfe", b"\xfe\xff")):
        bom = True
        text, errors = _decode(data, "utf-16")
        if text.startswith("\ufeff"):
            text = text[1:]
        encoding = "utf-16"
    else:
        try:
            text = data.decode("utf-8")
            errors = 0
            encoding = "ascii" if text.isascii() else "utf-8"
        except UnicodeDecodeError:
            candidates = ["cp1252", "ansel", "cp850", "mac_roman"]
            if declared_enc in candidates:
                candidates.remove(declared_enc)
                candidates.insert(0, declared_enc)
            best = None
            for cand in candidates:
                cand_text, cand_errors = _decode(data, cand)
                score = _score(cand_text, cand_errors)
                # à égalité, on garde l'encodage annoncé (premier de la liste)
                if best is None or score > best[0]:
                    best = (score, cand, cand_text, cand_errors)
            assert best is not None
            _, encoding, text, errors = best
    lines = LINE_SPLIT_RE.split(text)
    if lines and lines[-1] == "":
        lines.pop()
    result = DecodedGedcom(
        declared=declared,
        encoding=encoding,
        bom=bom,
        lines=lines,
        replaced_chars=errors,
    )
    real = {"utf-8-sig": "utf-8", "ascii": declared_enc or "ascii"}.get(
        encoding, encoding
    )
    if declared is None:
        warnings.append(
            "Le fichier n'indique pas son jeu de caractères ; Racines a reconnu "
            f"« {result.label} »."
        )
    elif declared_enc is None:
        warnings.append(
            f"Le fichier annonce un jeu de caractères inconnu (« {declared} ») ; "
            f"Racines a reconnu « {result.label} »."
        )
    elif real != declared_enc and not (encoding == "ascii"):
        warnings.append(
            f"Le fichier annonce « {declared} » mais il est en réalité écrit en "
            f"« {result.label} ». Racines a corrigé la lecture pour garder "
            "tous les accents."
        )
    if errors:
        warnings.append(
            f"{errors} caractère(s) illisible(s) remplacé(s) par « \ufffd ». "
            "Vérifiez les noms concernés après l'import."
        )
    result.warnings = warnings
    return result
