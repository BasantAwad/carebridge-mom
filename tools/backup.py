"""Safe SQLite backup (works while the server is running). Keeps the newest N copies.
Usage: python tools/backup.py data/carebridge.sqlite3 backups/ [keep=14]
Cron (nightly 03:00):  0 3 * * * cd /path/to/carebridge-mom && python3 tools/backup.py data/carebridge.sqlite3 backups/
Encrypt (optional): set CBM_BACKUP_KEY (generate: python3 -c "from cryptography.fernet import Fernet;print(Fernet.generate_key().decode())")
and pass --encrypt -> writes .sqlite3.enc. Decrypt: python tools/backup.py --decrypt file.enc out.sqlite3. KEEP THE KEY SAFE: no key = no restore.
Restore: stop the server, copy a backup file over data/carebridge.sqlite3, start the server."""
import sqlite3
import sys
from datetime import datetime
from pathlib import Path


def backup(db: str, dest_dir: str, keep: int = 14, encrypt: bool = False) -> Path:
    dest = Path(dest_dir)
    dest.mkdir(parents=True, exist_ok=True)
    out = dest / f"carebridge-{datetime.now():%Y%m%d-%H%M%S-%f}.sqlite3"
    src = sqlite3.connect(db)
    dst = sqlite3.connect(out)
    with dst:
        src.backup(dst)
    src.close(); dst.close()
    if encrypt:
        out = _encrypt(out)
    for old in sorted(dest.glob("carebridge-*"))[:-keep]:
        old.unlink()
    return out


def _fernet():
    import os
    from cryptography.fernet import Fernet
    key = os.getenv("CBM_BACKUP_KEY")
    if not key:
        raise SystemExit("CBM_BACKUP_KEY is not set")
    return Fernet(key.encode())


def _encrypt(path: Path) -> Path:
    enc = path.with_suffix(path.suffix + ".enc")
    enc.write_bytes(_fernet().encrypt(path.read_bytes()))
    path.unlink()  # never leave the plaintext copy next to the encrypted one
    return enc


def decrypt(enc_path: str, out_path: str) -> Path:
    out = Path(out_path)
    out.write_bytes(_fernet().decrypt(Path(enc_path).read_bytes()))
    return out


if __name__ == "__main__":
    a = [x for x in sys.argv[1:] if x != "--encrypt"]
    if a and a[0] == "--decrypt":
        print(decrypt(a[1], a[2]))
    else:
        print(backup(a[0], a[1], int(a[2]) if len(a) > 2 else 14, encrypt="--encrypt" in sys.argv))
