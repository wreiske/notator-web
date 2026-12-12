"""Read .SON provenance from .ST images for scripts/catalog-archive.cjs.

python3 scripts/disk-timestamps.py /path/to/floppy_archive > private-disk-records.json
"""
import argparse
from contextlib import redirect_stdout
import hashlib
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "notator-floppy"))
from atari_fat import AtariFATParser


def disk_records(root: Path) -> dict:
    records = {}
    for image in sorted(root.iterdir()):
        if image.suffix.lower() != ".st" or not image.is_file():
            continue
        disk = AtariFATParser(image.read_bytes())
        for entry in disk.list_all_files():
            if entry.is_directory or entry.extension.lower() != "son":
                continue
            source = image.stem + entry.path
            if source in records:
                raise ValueError(f"Ambiguous disk entry: {source}")
            record = {
                "size": entry.file_size,
                "hash": hashlib.sha256(disk.extract_file(entry)).hexdigest(),
            }
            if entry.modified_date:
                record["date"] = entry.modified_date.isoformat()
            if entry.modified_at:
                record["diskModified"] = entry.modified_at.isoformat()
            if entry.created_at:
                record["diskCreated"] = entry.created_at.isoformat()
            records[source] = record
    return records


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    # Parser warnings from damaged disks must stay out of the JSON stream.
    with redirect_stdout(sys.stderr):
        result = disk_records(parser.parse_args().archive)
    print(json.dumps(result, sort_keys=True))
