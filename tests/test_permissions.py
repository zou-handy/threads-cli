"""Owner-only file/directory permission and symlink-defense tests."""

from __future__ import annotations

import os
import stat
from pathlib import Path

import pytest

from threads_cli.auth import parse_session_payload, save_session_file
from threads_cli.exceptions import AuthenticationError


@pytest.mark.skipif(os.name != "posix", reason="POSIX file modes only")
def test_save_session_enforces_0700_dir_and_0600_file(tmp_path: Path) -> None:
    target_dir = tmp_path / "private-cfg"
    target_file = target_dir / "session.json"
    parsed = parse_session_payload("Cookie: sessionid=DUMMY_PERM_1; csrftoken=DUMMY_PERM_2")

    mode_str = save_session_file(parsed, target_file)
    assert mode_str == "0o600"
    assert stat.S_IMODE(target_dir.stat().st_mode) == 0o700
    assert stat.S_IMODE(target_file.stat().st_mode) == 0o600


@pytest.mark.skipif(os.name != "posix", reason="POSIX file modes only")
def test_save_session_tightens_preexisting_world_readable_file(tmp_path: Path) -> None:
    target_dir = tmp_path / "loose-cfg"
    target_dir.mkdir(mode=0o755)
    os.chmod(target_dir, 0o755)
    target_file = target_dir / "session.json"
    target_file.write_text("{}", encoding="utf-8")
    os.chmod(target_file, 0o644)

    parsed = parse_session_payload("Cookie: sessionid=DUMMY_TIGHT_1; csrftoken=DUMMY_TIGHT_2")
    save_session_file(parsed, target_file)

    assert stat.S_IMODE(target_dir.stat().st_mode) == 0o700
    assert stat.S_IMODE(target_file.stat().st_mode) == 0o600


@pytest.mark.skipif(os.name != "posix", reason="POSIX symlinks only")
def test_save_session_refuses_symlink_target(tmp_path: Path) -> None:
    decoy = tmp_path / "decoy.txt"
    decoy.write_text("untouched", encoding="utf-8")
    link = tmp_path / "session.json"
    link.symlink_to(decoy)

    parsed = parse_session_payload("Cookie: sessionid=DUMMY_LINK_1; csrftoken=DUMMY_LINK_2")
    with pytest.raises(AuthenticationError, match="symbolic link"):
        save_session_file(parsed, link)

    assert decoy.read_text(encoding="utf-8") == "untouched"
