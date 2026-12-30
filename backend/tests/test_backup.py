import importlib.util
import sqlite3
from pathlib import Path

spec = importlib.util.spec_from_file_location("backup", Path(__file__).resolve().parents[2] / "tools" / "backup.py")
backup = importlib.util.module_from_spec(spec); spec.loader.exec_module(backup)


def test_backup_roundtrip_and_rotation(tmp_path):
    db = tmp_path / "a.sqlite3"
    c = sqlite3.connect(db); c.execute("CREATE TABLE t(x)"); c.execute("INSERT INTO t VALUES (42)"); c.commit(); c.close()
    for i in range(4):
        out = backup.backup(str(db), str(tmp_path / "b"), keep=2)
    assert len(list((tmp_path / "b").glob("*.sqlite3"))) == 2
    assert sqlite3.connect(out).execute("SELECT x FROM t").fetchone()[0] == 42


def test_encrypted_backup_roundtrip_and_no_plaintext_left(tmp_path, monkeypatch):
    from cryptography.fernet import Fernet
    monkeypatch.setenv("CBM_BACKUP_KEY", Fernet.generate_key().decode())
    db = tmp_path / "a.sqlite3"
    c = sqlite3.connect(db); c.execute("CREATE TABLE t(x)"); c.execute("INSERT INTO t VALUES (7)"); c.commit(); c.close()
    enc = backup.backup(str(db), str(tmp_path / "b"), keep=5, encrypt=True)
    assert enc.suffix == ".enc" and b"SQLite format" not in enc.read_bytes()
    assert not list((tmp_path / "b").glob("*.sqlite3"))  # plaintext removed
    out = backup.decrypt(str(enc), str(tmp_path / "restored.sqlite3"))
    assert sqlite3.connect(out).execute("SELECT x FROM t").fetchone()[0] == 7
