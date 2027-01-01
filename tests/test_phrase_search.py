"""Public phrase matching runs on the device and only needs local fixtures."""

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def test_public_phrase_search():
    node = shutil.which("node")
    if not node:
        pytest.skip("node runtime not installed")
    subprocess.run([node, "tests/public_phrase.cjs"], cwd=ROOT, check=True)


def test_search_scripts_cached_without_archive_access():
    web = ROOT / "web"
    search = (web / "search.html").read_text()
    sw = (web / "sw.js").read_text()
    assert search.index("han.js") < search.index("local.js") < search.index("phrase.js") < search.index("search.js")
    for asset in ("han.js", "local.js", "phrase.js"):
        assert f'"./{asset}"' in sw
        code = (web / asset).read_text()
        assert all(key not in code for key in ("indexedDB", "fetch(", "localStorage", "innerHTML"))
    archive = (web / "index.html").read_text()
    assert archive.index("han.js") < archive.index("local.js") < archive.index("parser.js")
    assert "phrase.js" not in archive
