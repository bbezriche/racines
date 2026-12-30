"""Particularités d'ELIE rendues lisibles avant l'import.

ELIE 6.3 écrit certaines notes et professions en RTF, le format de texte mis
en forme de Windows : sans conversion, l'utilisatrice lirait
« {\\rtf1\\ansi\\deff0… Meunier\\par } » au lieu de « Meunier ». Il écrit aussi
des dates révolutionnaires hors norme (« 29 FRIM An VI » au lieu de
« 29 FRIM 6 ») que Gramps ne garde que comme du texte.

Seules ces deux écritures sont touchées. Aucun mot n'est perdu ; la police, la
taille et la couleur le sont, et le rapport d'import le dit.
"""

from __future__ import annotations

import re

from dataclasses import dataclass, field

from .tokenizer import CONT_TAGS, parse_line

RTF_START = "{\\rtf"

# Groupes sans texte à lire : polices, couleurs, styles, images…
_SKIPPED = frozenset(
    "fonttbl colortbl stylesheet info pict object header headerl headerr "
    "headerf footer footerl footerr footerf listtable listoverridetable "
    "revtbl rsidtbl generator themedata xmlnstbl fldinst".split()
)
_WRITTEN = {
    "par": "\n",
    "line": "\n",
    "row": "\n",
    "sect": "\n",
    "page": "\n",
    "tab": " ",
    "cell": " ",
    "bullet": "•",
    "emdash": "—",
    "endash": "–",
    "lquote": "‘",
    "rquote": "’",
    "ldblquote": "“",
    "rdblquote": "”",
    "emspace": " ",
    "enspace": " ",
}
_SYMBOLS = {"~": "\u00a0", "_": "-", "-": "", "\n": "\n", "\r": "\n"}

_TOKEN_RE = re.compile(
    r"\\'(?P<hex>[0-9a-fA-F]{2})"
    r"|\\(?P<word>[a-zA-Z]+)(?P<number>-?\d+)? ?"
    r"|\\(?P<symbol>[\s\S])"
    r"|(?P<brace>[{}])"
    r"|(?P<text>[^\\{}\r\n]+)"
    r"|[\r\n\\]"
)
_LINK_RE = re.compile(r'HYPERLINK\s+"?(https?://[^"\s}]+)', re.IGNORECASE)

# Balises dont la valeur est un texte libre, sur plusieurs lignes si besoin
_LONG_TEXT = frozenset({"NOTE", "TEXT", "_NOTE", "_TEXT"})
_LINE_MAX = 200  # longueur d'un morceau de texte réécrit (GEDCOM : 255 au plus)

_REPUBLICAN_YEAR_RE = re.compile(r"\ban\.?\s+([ivxl]+|\d+)\b", re.IGNORECASE)
_ROMAN = {"I": 1, "V": 5, "X": 10, "L": 50}


@dataclass
class _Group:
    """État d'un groupe RTF entre accolades."""

    silent: bool = False
    fallback: int = 1  # caractères de remplacement après « \\uN »
    start: int | None = None  # champ (« field ») : où son texte commence
    address: str = ""  # champ : l'adresse du lien


def rtf_to_text(rtf: str) -> str:
    """Le texte d'un document RTF, sans sa mise en forme.

    Un document abîmé (accolade manquante, fin coupée) donne le texte qu'on
    peut y lire. L'adresse d'un vrai lien est gardée entre parenthèses.
    """
    out: list[str] = []
    codepage = "cp1252"
    stack = [_Group()]
    skip = 0  # caractères de remplacement encore à sauter
    pending = bytearray()  # octets \'xx à décoder ensemble

    def flush() -> None:
        if pending:
            out.append(bytes(pending).decode(codepage, "replace"))
            pending.clear()

    for token in _TOKEN_RE.finditer(rtf):
        state = stack[-1]
        kind = token.lastgroup
        if kind == "number":
            kind = "word"
        if kind == "hex":
            if skip:
                skip -= 1
            elif not state.silent:
                pending.append(int(token["hex"], 16))
            continue
        flush()
        if kind == "text":
            text = token["text"]
            if skip:
                text, skip = text[skip:], max(0, skip - len(text))
            if not state.silent:
                out.append(text)
            elif found := _LINK_RE.search(text):
                for group in reversed(stack):
                    if group.start is not None:
                        group.address = found[1]
                        break
        elif kind == "brace":
            skip = 0
            if token["brace"] == "{":
                stack.append(_Group(state.silent, state.fallback))
            elif len(stack) > 1:
                closed = stack.pop()
                shown = "".join(out[closed.start :])
                if closed.address and closed.address not in shown:
                    out.append(f" ({closed.address})")
        elif kind == "symbol":
            symbol = token["symbol"]
            if symbol == "*":
                state.silent = True
            elif not state.silent:
                out.append(_SYMBOLS.get(symbol, symbol))
        elif kind == "word":
            word, number = token["word"], token["number"]
            if word in _SKIPPED:
                state.silent = True
            elif word == "field":
                state.start = len(out)
            elif word == "ansicpg" and number:
                codepage = _codec(number)
            elif word == "uc" and number:
                state.fallback = max(0, int(number))
            elif word == "u" and number:
                if not state.silent:
                    out.append(chr(int(number) % 0x10000))
                skip = state.fallback
            elif word in _WRITTEN and not state.silent:
                out.append(_WRITTEN[word])
    flush()
    return _clean("".join(out))


def _codec(number: str) -> str:
    try:
        "".encode(f"cp{int(number)}")
    except LookupError:
        return "cp1252"
    return f"cp{int(number)}"


def _clean(text: str) -> str:
    # caractères hors du plan de base, écrits en deux moitiés (« \u-10179 »)
    text = text.encode("utf-16", "surrogatepass").decode("utf-16", "replace")
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def republican_date(value: str) -> str:
    """« @#DFRENCH R@ 29 FRIM An VI » → « @#DFRENCH R@ 29 FRIM 6 »."""

    def number(match: re.Match) -> str:
        digits = match[1].upper()
        if digits.isdigit():
            return digits
        values = [_ROMAN[c] for c in digits]
        following = values[1:] + [0]
        return str(sum(-v if v < n else v for v, n in zip(values, following)))

    if "@#DFRENCH R@" not in value.upper():
        return value
    return _REPUBLICAN_YEAR_RE.sub(number, value)


@dataclass
class Tidied:
    """Ce qui a été réécrit, avec les nouveaux numéros de ligne."""

    texts: int = 0
    dates: int = 0
    lines: set[int] = field(default_factory=set)  # lignes réécrites
    numbers: dict[int, int] = field(default_factory=dict)  # ancien → nouveau


def _written(level: int, head: str, text: str) -> list[str]:
    """La valeur ``text`` en lignes GEDCOM (CONT à la ligne, CONC à la suite)."""
    lines = []
    for index, paragraph in enumerate(text.replace("@", "@@").split("\n")):
        start = head if index == 0 else f"{level} CONT"
        while True:
            cut = len(paragraph)
            if cut > _LINE_MAX:
                # jamais à côté d'une espace (perdue par certains lecteurs),
                # ni au milieu de « @@ »
                cut = _LINE_MAX
                while cut > 1 and (
                    paragraph[cut - 1] in " @" or paragraph[cut] in " @"
                ):
                    cut -= 1
                if cut == 1:
                    cut = _LINE_MAX
            lines.append(f"{start} {paragraph[:cut]}".rstrip() if cut else start)
            paragraph = paragraph[cut:]
            if not paragraph:
                break
            start = f"{level} CONC"
    return lines


def tidy_lines(lines: list[str]) -> Tidied:
    """Réécrit en place les textes RTF et les dates révolutionnaires."""
    done = Tidied()
    out: list[str] = []
    index = 0
    while index < len(lines):
        parsed = parse_line(lines[index]) if lines[index].strip() else None
        done.numbers[index + 1] = len(out) + 1
        if parsed is None or parsed[2] in CONT_TAGS:
            out.append(lines[index])
            index += 1
            continue
        level, xref, tag, value = parsed
        if tag == "DATE":
            fixed = republican_date(value)
            if fixed != value:
                done.dates += 1
                done.lines.add(len(out) + 1)
            out.append(lines[index] if fixed == value else f"{level} DATE {fixed}")
            index += 1
            continue
        # la valeur et ses suites CONC/CONT, juste en dessous
        end = index + 1
        full = value
        while end < len(lines):
            more = parse_line(lines[end]) if lines[end].strip() else None
            if more is None or more[2] not in CONT_TAGS:
                break
            full += ("\n" if more[2] == "CONT" else "") + more[3]
            end += 1
        if not full.lstrip().startswith(RTF_START):
            out.append(lines[index])
            index += 1
            continue
        text = rtf_to_text(full.replace("@@", "@"))
        if tag not in _LONG_TEXT:
            text = ", ".join(line for line in text.split("\n") if line)
        head = " ".join(part for part in (str(level), xref, tag) if part)
        for old in range(index, end):
            done.numbers[old + 1] = len(out) + 1
        new = _written(level + 1, head, text)
        done.texts += 1
        done.lines.update(range(len(out) + 1, len(out) + len(new) + 1))
        out.extend(new)
        index = end
    lines[:] = out
    return done
