"""Read counters for the physical store of the selected APFS volume."""
import json
import plistlib
import re
import subprocess
import sys
import time

volume = plistlib.loads(subprocess.check_output(["/usr/sbin/diskutil", "info", "-plist", sys.argv[1]]))
physical = volume.get("APFSPhysicalStores", [])
if len(physical) != 1:
    raise SystemExit("expected one physical APFS store")
device = re.sub(r"s\d+$", "", physical[0]["APFSPhysicalStore"])
media = plistlib.loads(subprocess.check_output(["/usr/sbin/diskutil", "info", "-plist", device]))["MediaName"]
drivers = plistlib.loads(subprocess.check_output(["/usr/sbin/ioreg", "-r", "-c", "IOBlockStorageDriver", "-a"]))


def contains(node):
    return node.get("BSD Name") == device or any(contains(child)
                                                  for child in node.get("IORegistryEntryChildren", []))


matches = [driver["Statistics"] for driver in drivers if contains(driver) or any(
    child.get("IORegistryEntryName", "").endswith(f"{media} Media")
    for child in driver.get("IORegistryEntryChildren", [])
)]
if len(matches) != 1:
    raise SystemExit("physical APFS disk counters unavailable")
print(json.dumps(dict(device=device, timeNs=str(time.monotonic_ns()),
                      readBytes=matches[0]["Bytes (Read)"], writeBytes=matches[0]["Bytes (Write)"])))
