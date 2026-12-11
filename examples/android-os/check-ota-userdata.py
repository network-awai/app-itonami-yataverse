"""Collect a conservative userdata configuration receipt from a 7735HS target-files ZIP."""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
from zipfile import ZipFile


def config_rows(archive, path):
    with archive.open(path) as content:
        for line in content:
            fields = line.decode().partition("#")[0].split()
            if fields:
                yield fields


MOUNT_CONFIGURATION_ROOTS = (
    "BOOT/RAMDISK/", "VENDOR_BOOT/RAMDISK/", "INIT_BOOT/RAMDISK/",
    "SYSTEM/", "SYSTEM_EXT/", "VENDOR/", "ODM/", "PRODUCT/",
)


def inspect(path, source_id):
    with path.open("rb") as package:
        digest = hashlib.file_digest(package, "sha256").hexdigest()
        package.seek(0)
        with ZipFile(package) as archive:
            props = dict(line.split("=", 1) for line in archive.read("SYSTEM/build.prop").decode().splitlines()
                         if line and not line.startswith("#") and "=" in line)
            build = props["ro.build.version.incremental"]
            if (props["ro.product.system.device"] != "Generic_x86_64"
                    or props["ro.product.system.name"] != "lineage_Generic_x86_64_awai_ab"):
                raise ValueError("Expected the 7735HS Mainline Generic A/B target")
            has_data = False
            has_direct_mount = False
            for name in archive.namelist():
                if not name.startswith(MOUNT_CONFIGURATION_ROOTS) or name.endswith("/"):
                    continue
                if PurePosixPath(name).name.startswith("fstab."):
                    has_data |= any(len(row) >= 2 and row[1] == "/data" for row in config_rows(archive, name))
                elif name.endswith(".rc"):
                    has_direct_mount |= any(row[0] == "mount" and "/data" in row for row in config_rows(archive, name))
    candidate = {"buildId": build, "targetFilesSha256": digest}
    if has_data or has_direct_mount:
        # A static row alone cannot prove which init action invokes it or that it resolves to the intended partition.
        return {"candidate": candidate, "evidence": []}
    return {"candidate": candidate, "evidence": [{
        **candidate, "scenarioId": "userdata-mount", "environment": "target-files", "outcome": "fail",
        "sourceId": source_id,
        "detail": "収録済み Android fstab と init に /data のマウント定義がない",
    }]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target_files", type=Path)
    parser.add_argument("--source-id", required=True)
    args = parser.parse_args()
    print(json.dumps(inspect(args.target_files, args.source_id), ensure_ascii=False, indent=2))
