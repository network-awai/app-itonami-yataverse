"""Sample the requested Linux build and its NBD volume over SSH."""
from datetime import datetime, timezone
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
family = re.sub(r"(?:-r\d+)?\.service$", "", unit)
records = subprocess.run(
    ["journalctl", "-u", family + "*.service", "-n", "120", "-o", "json", "--no-pager",
     "--grep", "AOSP output lock acquired|Build step failed|Failed with result|apksigner:|Packaging target files|Read back six exact product APKs"],
    capture_output=True, text=True
)
if records.returncode not in (0, 1) or records.stderr:
    raise RuntimeError("cannot read build run history")
records = [json.loads(line) for line in records.stdout.splitlines()]
failed_jobs = {
    record.get("UNIT") or record.get("_SYSTEMD_UNIT")
    for record in records if "Failed with result" in str(record.get("MESSAGE", ""))
}
events = {}
for record in sorted(records, key=lambda item: int(item.get("__REALTIME_TIMESTAMP", "0"))):
    message = record.get("MESSAGE")
    job = record.get("UNIT") or record.get("_SYSTEMD_UNIT")
    time_us = record.get("__REALTIME_TIMESTAMP")
    if not isinstance(message, str) or not isinstance(job, str) or not time_us:
        continue
    if not re.fullmatch(re.escape(family) + r"(?:-r\d+)?\.service", job):
        continue
    kind = ("succeeded" if "Read back six exact" in message else
            "failed" if any(value in message for value in ("Build step failed", "Failed with result", "apksigner:")) else
            "packaging" if "Packaging target files" in message else "running")
    if kind == "failed" and job not in failed_jobs:
        continue
    key = f"{job}-{kind}"
    # The failing inner step gives the cause. The wrapper and systemd lines repeat it.
    if key not in events:
        detail = message[:260]
        if kind == "failed" and ("tree/out_awai_release" in message and "MAJ:MIN" in message):
            detail = "ビルド出力の NBD デバイス照合で停止。マウント先の照合方法を修正して再実行。"
        if kind == "failed" and "can't find apksigner.jar" in message:
            detail = "APK 署名の検証に使う apksigner.jar が SDK の想定位置になく停止。確認済み JAR を配置して再実行。"
        events[key] = {
            "eventId": key, "attempt": job, "stageId": "build", "state": kind,
            "recordedAt": datetime.fromtimestamp(int(time_us) / 1e6, timezone.utc)
            .isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "detail": detail,
        }
        if kind == "succeeded":
            events[f"{job}-app-stage"] = {
                **events[key], "eventId": f"{job}-app-stage", "stageId": "app-stage",
                "state": "build-verified",
                "detail": "署名前の target-files から標準アプリ6本の一致と特権インストーラーの収録を確認。",
            }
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
    important = ("Build step failed", "Read back six exact product APKs", "Packaging target files",
                 "AOSP output lock",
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
    "events": list(events.values()),
}))
