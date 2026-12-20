"""Tests de la détection des disques externes (Windows simulé, Linux réel)."""

import os
from unittest.mock import patch

from gramps_webapi.racines.backup import drives


class FakeKernel32:
    """Simulate GetLogicalDrives / GetDriveTypeW."""

    def __init__(self, types):
        self.types = types  # lettre → type

    def GetLogicalDrives(self):  # noqa: N802 (nom de l'API Windows)
        mask = 0
        for letter in self.types:
            mask |= 1 << (ord(letter) - ord("A"))
        return mask

    def GetDriveTypeW(self, root):  # noqa: N802
        return self.types[root[0]]


def test_windows_drives():
    kernel32 = FakeKernel32(
        {"C": drives.DRIVE_FIXED, "D": 5, "E": drives.DRIVE_REMOVABLE, "F": drives.DRIVE_FIXED}
    )
    with patch.object(drives, "_usage", return_value=(10, 20)):
        found = drives.list_windows_drives(
            kernel32, system_drive="C:", label_reader=lambda root: "CLE" if root == "E:\\" else ""
        )
    assert found == [
        {"path": "E:\\", "label": "CLE", "removable": True, "free_bytes": 10, "total_bytes": 20},
        {"path": "F:\\", "label": "Disque F:", "removable": False, "free_bytes": 10, "total_bytes": 20},
    ]


def test_linux_drives(tmp_path):
    user_dir = tmp_path / "media" / "brigitte"
    (user_dir / "DISQUE").mkdir(parents=True)
    (user_dir / "CLE").mkdir()
    (tmp_path / "media" / "fichier").write_text("x")
    found = drives.list_linux_drives((str(tmp_path / "media"), str(tmp_path / "absent")))
    assert [d["label"] for d in found] == ["CLE", "DISQUE"]
    assert found[0]["path"] == str(user_dir / "CLE")
    assert found[0]["removable"] is True
    assert found[0]["total_bytes"] > 0


def test_linux_mount_point_directly_under_root(tmp_path):
    (tmp_path / "usb").mkdir()
    with patch.object(drives.os.path, "ismount", return_value=True):
        found = drives.list_linux_drives((str(tmp_path),))
    assert [d["label"] for d in found] == ["usb"]


def test_unreadable_folder_skipped(tmp_path):
    (tmp_path / "user").mkdir()
    real_scandir = os.scandir

    def scandir(path):
        if str(path).endswith("user"):
            raise PermissionError
        return real_scandir(path)

    with patch.object(drives.os, "scandir", side_effect=scandir):
        assert drives.list_linux_drives((str(tmp_path),)) == []


def test_usage_error():
    assert drives._usage("/chemin/qui/n/existe/pas") == (None, None)


def test_list_drives_dispatch():
    with patch.object(drives, "list_linux_drives", return_value=["linux"]):
        assert drives.list_drives("linux") == ["linux"]


def test_list_drives_windows_dispatch():
    kernel32 = FakeKernel32({})

    class FakeCtypes:
        class windll:  # noqa: N801
            pass

    FakeCtypes.windll.kernel32 = kernel32
    with patch.dict("sys.modules", {"ctypes": FakeCtypes}):
        assert drives.list_drives("win32") == []


def test_is_available(tmp_path):
    assert drives.is_available(str(tmp_path))
    assert drives.is_available(str(tmp_path / "Racines-sauvegardes"))
    assert not drives.is_available(str(tmp_path / "absent" / "Racines"))
    assert not drives.is_available("")
    with patch.object(drives.os.path, "splitdrive", return_value=("E:", "\\Racines")):
        with patch.object(drives.os.path, "isdir", side_effect=lambda p: p == "E:\\"):
            assert drives.is_available("E:\\Racines")


def test_windows_label_reads_volume_name():
    class Kernel32:
        def __init__(self, ok):
            self.ok = ok

        def GetVolumeInformationW(self, root, buffer, size, *rest):  # noqa: N802
            buffer.value = "MA CLE"
            return self.ok

    assert drives._windows_label(Kernel32(1), "E:\\") == "MA CLE"
    assert drives._windows_label(Kernel32(0), "E:\\") == ""
