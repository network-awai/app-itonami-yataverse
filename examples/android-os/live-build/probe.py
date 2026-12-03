"""Sample the requested Linux build and its NBD volume over SSH."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

unit, workspace, device = sys.argv[1:]
mem = {}
for line in Path("/proc/meminfo").read_text().splitlines():
    key, value = line.split(":", 1)
    if key in ("MemAvailable", "MemTotal"):
        mem[key] = int(value.split()[0]) // 1024
cpu = [int(value) for value in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]]
backing = os.stat(workspace).st_dev
mount = f"{os.major(backing)}:{os.minor(backing)}"
if mount != Path(f"/sys/class/block/{device}/dev").read_text().strip():
    raise RuntimeError("build volume mount changed")
disk = os.statvfs(workspace)
stats = [int(value) for value in Path(f"/sys/class/block/{device}/stat").read_text().split()]
state = subprocess.run(
    ["systemctl", "show", unit, "-p", "ActiveState", "--value"], capture_output=True, text=True
).stdout.strip()
journal = subprocess.run(
    ["journalctl", "-u", unit, "-n", "100", "-o", "cat", "--no-pager"],
    capture_output=True, text=True, check=True,
).stdout.replace("\r", "\n").splitlines()
progress = None
for line in reversed(journal):
    match = re.match(r"^\[\s*(?:\d+%\s+)?(\d+)/(\d+)(?:\s+[^\]]+)?\]\s+(.+)$", line)
    if match and int(match[2]) > 1 and 0 <= int(match[1]) <= int(match[2]):
        progress = {"done": int(match[1]), "total": int(match[2]), "step": match[3][:220]}
        break
if state == "inactive":
    if any("Failed with result" in line for line in journal):
        state = "failed"
    elif any("Read back six exact product APKs" in line for line in journal):
        state = "succeeded"
if state != "active" or progress is None:
    important = ("Build step failed", "Read back six exact product APKs", "AOSP output lock",
                 "Waiting for", "bootstrap blueprint", "Running globs")
    step = next((line[:220] for line in reversed(journal) if any(word in line for word in important)), "")
else:
    step = progress["step"]
print(json.dumps({
    "timeNs": str(time.monotonic_ns()),
    "cpuTicks": sum(cpu),
    "idleTicks": cpu[3] + cpu[4],
    "ramUsedMiB": mem["MemTotal"] - mem["MemAvailable"],
    "ramTotalMiB": mem["MemTotal"],
    "diskUsedMiB": (disk.f_blocks - disk.f_bfree) * disk.f_frsize // (1024 * 1024),
    "diskTotalMiB": disk.f_blocks * disk.f_frsize // (1024 * 1024),
    "readSectors": stats[2],
    "writeSectors": stats[6],
    "state": state or "unknown",
    "step": step or "—",
    "done": progress["done"] if progress else -1,
    "total": progress["total"] if progress else -1,
}))
