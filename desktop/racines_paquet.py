"""Tous les modules du démarrage dans un seul fichier (ADR 0014).

Au démarrage, Racines charge environ 2 000 modules Python. Chacun coûtait
plusieurs recherches de fichiers puis l'ouverture d'un ``.pyc``, que
l'antivirus de Windows examine un par un : c'était l'essentiel des 15 secondes
du premier lancement de la journée. Ici, leur code compilé est réuni dans
``modules.paquet`` : une seule ouverture.

Les modules gardent leur vrai ``__file__`` et leur vrai ``__path__`` (données,
journaux d'erreur et sous-modules absents du paquet marchent comme avant) :
seule la lecture du code change. Un paquet absent, abîmé ou fait pour une autre
version de Python est ignoré, et Python lit ses fichiers comme d'habitude.

Construit par ``desktop/windows/faire_paquet.py`` ; ``RACINES_SANS_PAQUET=1``
le désactive (utile pour modifier un fichier à la main et l'essayer).
"""

from __future__ import annotations

import _imp
import importlib.util
import logging
import marshal
import mmap
import os
import sys
from importlib.machinery import SourceFileLoader
from pathlib import Path
from typing import Any

LOG = logging.getLogger("racines.paquet")

PACKAGE_FILE = "modules.paquet"
SIGNATURE = b"RACINES-PAQUET-1\n"


class PackedLoader(SourceFileLoader):
    """Chargeur habituel de Python, dont le code compilé vient du paquet."""

    def __init__(self, fullname: str, path: str, finder: "PackedFinder"):
        super().__init__(fullname, path)
        self._finder = finder

    def get_code(self, fullname: str) -> Any:
        code = self._finder.code(fullname)
        # le chemin inscrit dans le code est celui de la machine de
        # construction : on remet le vrai, comme le fait Python
        _imp._fix_co_filename(code, self.path)  # pylint: disable=protected-access
        return code


class PackedFinder:
    """Trouve dans le paquet les modules qu'il contient, et eux seuls."""

    def __init__(self, data: Any, prefix: Path):
        size = len(SIGNATURE)
        if data[:size] != SIGNATURE:
            raise ValueError("signature inconnue")
        magic = importlib.util.MAGIC_NUMBER
        if data[size : size + len(magic)] != magic:
            raise ValueError("fait pour une autre version de Python")
        size += len(magic)
        length = int.from_bytes(data[size : size + 8], "little")
        size += 8
        if size + length > len(data):
            raise ValueError("fichier incomplet")
        # {module: (chemin relatif, paquet ?, position, taille)}
        self.index: dict[str, tuple[str, bool, int, int]] = marshal.loads(
            data[size : size + length]
        )
        self._start = size + length
        end = max((pos + n for _, _, pos, n in self.index.values()), default=0)
        if self._start + end != len(data):
            raise ValueError("fichier incomplet")
        self._data = data
        self._prefix = str(prefix)

    def code(self, fullname: str) -> Any:
        _, _, position, size = self.index[fullname]
        start = self._start + position
        return marshal.loads(self._data[start : start + size])

    def find_spec(self, fullname: str, path: Any = None, target: Any = None) -> Any:
        entry = self.index.get(fullname)
        if entry is None:
            return None
        location = os.path.join(self._prefix, *entry[0].split("/"))
        return importlib.util.spec_from_file_location(
            fullname,
            location,
            loader=PackedLoader(fullname, location, self),
            submodule_search_locations=[os.path.dirname(location)] if entry[1] else None,
        )

    def invalidate_caches(self) -> None:
        """Rien à oublier : le paquet ne change pas pendant l'exécution."""


def write_package(target: Path, modules: dict[str, tuple[str, bool, bytes]]) -> int:
    """Écrit le paquet : {module: (chemin relatif, paquet ?, code compilé)}."""
    index, blobs, position = {}, [], 0
    for name, (relative, is_package, blob) in sorted(modules.items()):
        index[name] = (relative, is_package, position, len(blob))
        blobs.append(blob)
        position += len(blob)
    head = marshal.dumps(index)
    with open(target, "wb") as out:
        out.write(SIGNATURE + importlib.util.MAGIC_NUMBER)
        out.write(len(head).to_bytes(8, "little") + head)
        out.writelines(blobs)
    return target.stat().st_size


def install(path: Path, prefix: Path | None = None) -> PackedFinder | None:
    """Branche le paquet sur les imports de Python, s'il est utilisable."""
    if os.environ.get("RACINES_SANS_PAQUET") or not path.is_file():
        return None
    try:
        with open(path, "rb") as handle:
            data = mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ)
        finder = PackedFinder(data, prefix or Path(sys.prefix))
    except (OSError, ValueError, EOFError, TypeError) as exc:
        LOG.warning("Paquet de modules ignoré (%s) : %s", path, exc)
        return None
    # après les modules intégrés à Python, avant la recherche sur le disque
    from importlib.machinery import PathFinder

    position = next(
        (i for i, item in enumerate(sys.meta_path) if item is PathFinder), len(sys.meta_path)
    )
    sys.meta_path.insert(position, finder)
    return finder
