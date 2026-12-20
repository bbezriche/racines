"""Détection des disques externes (clé USB, disque dur externe).

Windows : lettres de lecteur dont ``GetDriveTypeW`` renvoie « amovible »
(clés USB, cartes SD). Beaucoup de disques durs USB se déclarent « fixes » :
ils sont aussi listés, avec ``removable: false``, sauf le disque système.
Linux : sous-dossiers de ``/media``, ``/media/<utilisateur>`` et
``/run/media/<utilisateur>``.

Les fonctions reçoivent leurs dépendances (``kernel32``, racines Linux) en
paramètre pour être testables sur toutes les plateformes.
"""

from __future__ import annotations

import os
import shutil
import string
import sys
from typing import Any

DRIVE_REMOVABLE = 2
DRIVE_FIXED = 3
LINUX_ROOTS = ("/media", "/run/media")


def _usage(path: str) -> tuple[int | None, int | None]:
    try:
        usage = shutil.disk_usage(path)
    except OSError:
        return None, None
    return usage.free, usage.total


def _windows_label(kernel32: Any, root: str) -> str:
    import ctypes  # pylint: disable=import-outside-toplevel

    buffer = ctypes.create_unicode_buffer(261)
    ok = kernel32.GetVolumeInformationW(
        ctypes.c_wchar_p(root), buffer, 261, None, None, None, None, 0
    )
    return buffer.value if ok else ""


def list_windows_drives(
    kernel32: Any, system_drive: str = "C:", label_reader=None
) -> list[dict[str, Any]]:
    """Return the removable drives, and the fixed ones except the system's."""
    label_reader = label_reader or (lambda root: _windows_label(kernel32, root))
    mask = kernel32.GetLogicalDrives()
    system = system_drive.rstrip("\\/").upper()
    drives = []
    for index, letter in enumerate(string.ascii_uppercase):
        if not mask & (1 << index):
            continue
        root = f"{letter}:\\"
        drive_type = kernel32.GetDriveTypeW(root)
        if drive_type == DRIVE_FIXED and f"{letter}:" == system:
            continue
        if drive_type not in (DRIVE_REMOVABLE, DRIVE_FIXED):
            continue
        free, total = _usage(root)
        drives.append(
            {
                "path": root,
                "label": label_reader(root) or f"Disque {letter}:",
                "removable": drive_type == DRIVE_REMOVABLE,
                "free_bytes": free,
                "total_bytes": total,
            }
        )
    return drives


def _mount_points(root: str) -> list[str]:
    """Return the mount points under /media or /run/media (one or two levels)."""
    found = []
    try:
        entries = sorted(os.scandir(root), key=lambda e: e.name)
    except OSError:
        return []
    for entry in entries:
        if not entry.is_dir():
            continue
        if os.path.ismount(entry.path):
            found.append(entry.path)
            continue
        # /media/<utilisateur>/<disque>
        try:
            children = sorted(os.scandir(entry.path), key=lambda e: e.name)
        except OSError:
            continue
        found.extend(child.path for child in children if child.is_dir())
    return found


def list_linux_drives(roots: tuple[str, ...] = LINUX_ROOTS) -> list[dict[str, Any]]:
    """Return the drives mounted under the given roots."""
    drives = []
    for root in roots:
        for path in _mount_points(root):
            free, total = _usage(path)
            drives.append(
                {
                    "path": path,
                    "label": os.path.basename(path),
                    "removable": True,
                    "free_bytes": free,
                    "total_bytes": total,
                }
            )
    return drives


def list_drives(platform: str | None = None) -> list[dict[str, Any]]:
    """Return the external drives on this computer."""
    platform = platform or sys.platform
    if platform.startswith("win"):
        import ctypes  # pylint: disable=import-outside-toplevel

        kernel32 = getattr(ctypes, "windll").kernel32  # n'existe que sous Windows
        return list_windows_drives(
            kernel32, system_drive=os.environ.get("SystemDrive", "C:")
        )
    return list_linux_drives()


def is_available(path: str) -> bool:
    """Return whether the disk holding ``path`` is plugged in.

    The folder itself may not exist yet: it is created on the first backup.
    """
    if not path:
        return False
    if os.path.isdir(path):
        return True
    drive, _ = os.path.splitdrive(path)
    if drive:
        return os.path.isdir(drive + "\\")
    # Linux : le dossier parent doit exister sur un disque monté
    parent = os.path.dirname(os.path.abspath(path))
    return os.path.isdir(parent)
