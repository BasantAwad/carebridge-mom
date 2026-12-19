"""Safe SQLite backup (works while the server is running). Keeps the newest N copies.
Usage: python tools/backup.py data/carebridge.sqlite3 backups/ [keep=14]
Cron (nightly 03:00):  0 3 * * * cd /path/to/carebridge-mom && python3 tools/backup.py data/carebridge.sqlite3 backups/
Restore: stop the server, copy a backup file over data/carebridge.sqlite3, start the server."""
import sqlite3
import sys
from datetime import datetime
from pathlib import Path


def backup(db: str, dest_dir: str, keep: int = 14) -> Path:
    dest = Path(dest_dir)
    dest.mkdir(parents=True, exist_ok=True)
    out = dest / f"carebridge-{datetime.now():%Y%m%d-%H%M%S-%f}.sqlite3"
    src = sqlite3.connect(db)
    dst = sqlite3.connect(out)
    with dst:
        src.backup(dst)
    src.close(); dst.close()
    for old in sorted(dest.glob("carebridge-*.sqlite3"))[:-keep]:
        old.unlink()
    return out


if __name__ == "__main__":
    print(backup(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 14))
