"""Impression : petites photos des personnes, recadrées et allégées."""

from __future__ import annotations

from collections import OrderedDict
from io import BytesIO
from typing import Any

from gramps.gen.errors import HandleError
from PIL import Image, ImageOps
from werkzeug.exceptions import HTTPException

from ...api.image import exif_transpose, prevent_clipping

PIXELS = 160  # 9,5 mm à plus de 400 points par pouce
_CACHE_SIZE = 3000
_cache: OrderedDict[tuple, bytes] = OrderedDict()


class Photos:
    """La première photo de chaque personne ; ``images`` : clé → JPEG."""

    def __init__(self, db, tree: str, media_handler, include_private: bool):
        self.db = db
        self.tree = tree
        self.media_handler = media_handler
        self.include_private = include_private
        self.images: dict[str, bytes] = {}
        self._keys: dict[tuple, str] = {}

    def key(self, person) -> str:
        """La clé de la photo de la personne, ou « » si elle n'en a pas."""
        for ref in person.get_media_list():
            if ref.get_privacy() and not self.include_private:
                continue
            try:
                media = self.db.get_media_from_handle(ref.ref)
            except HandleError:
                continue
            if media is None or (media.get_privacy() and not self.include_private):
                continue
            if not (media.get_mime_type() or "").startswith("image/"):
                continue
            rect = tuple(ref.get_rectangle() or ())
            source = (self.tree, media.handle, media.change, media.checksum, rect)
            if source in self._keys:
                return self._keys[source]
            data = self._thumbnail(source, media.handle, rect)
            if data is None:
                continue  # fichier absent du PC : la photo suivante, sinon rien
            name = f"photo{len(self._keys) + 1}"
            self._keys[source] = name
            self.images[name] = data
            return name
        return ""

    def _thumbnail(self, source: tuple, handle: str, rect: tuple) -> bytes | None:
        if source in _cache:
            _cache.move_to_end(source)
            return _cache[source]
        try:
            handler = self.media_handler.get_file_handler(handle, db_handle=self.db)
            with handler.get_file_object() as file:
                data = make_thumbnail(file, rect)
        except (OSError, ValueError, HTTPException, Image.DecompressionBombError):
            return None
        _cache[source] = data
        while len(_cache) > _CACHE_SIZE:
            _cache.popitem(last=False)
        return data


def make_thumbnail(file: Any, rect: tuple = ()) -> bytes:
    """Un JPEG carré de la photo, ou de la zone ``rect`` (en pourcents)."""
    with Image.open(file) as image:
        if not rect:
            image.draft("RGB", (PIXELS * 2, PIXELS * 2))
        image = prevent_clipping(exif_transpose(image))
        if len(rect) == 4 and rect[0] < rect[2] and rect[1] < rect[3]:
            w, h = image.size
            image = image.crop(
                (
                    int(rect[0] * w / 100),
                    int(rect[1] * h / 100),
                    max(int(rect[2] * w / 100), int(rect[0] * w / 100) + 1),
                    max(int(rect[3] * h / 100), int(rect[1] * h / 100) + 1),
                )
            )
        if image.mode in ("RGBA", "LA", "P"):
            image = image.convert("RGBA")
            ground = Image.new("RGBA", image.size, "white")
            image = Image.alpha_composite(ground, image)
        # un portrait est cadré vers le haut, là où se trouve le visage
        image = ImageOps.fit(image.convert("RGB"), (PIXELS, PIXELS), centering=(0.5, 0.25))
        out = BytesIO()
        image.save(out, "JPEG", quality=85)
        return out.getvalue()
