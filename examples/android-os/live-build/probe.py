"""Sample the requested Linux build and its NBD volume over SSH."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

unit, workspace, device = sys.argv[1:4]
known_ninja_invocation = sys.argv[4] if len(sys.argv) > 4 else ""


def log_tail(name, since_ns=0):
    try:
        with (Path(workspace) / name).open("rb") as stream:
            if os.fstat(stream.fileno()).st_mtime_ns < since_ns:
                return []
            size = stream.seek(0, os.SEEK_END)
            stream.seek(max(0, size - 65536))
            return stream.read(65536).decode("utf-8", errors="replace").splitlines()
    except FileNotFoundError:
        return []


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
status = dict(line.split("=", 1) for line in subprocess.run(
    ["systemctl", "show", unit, "-p",
     "ActiveState,InvocationID,ExecMainStartTimestampMonotonic,Result,ExecMainStatus"],
    capture_output=True, text=True,
).stdout.splitlines())
state = status.get("ActiveState", "")
invocation = status.get("InvocationID", "")
started_us = int(status.get("ExecMainStartTimestampMonotonic", "0"))
started_ns = time.time_ns() - time.monotonic_ns() + started_us * 1000 if started_us else 0
target_log = log_tail("target-files.log", started_ns)
runner_log = log_tail("runner.log", started_ns)
os_only = unit.startswith("awai-3064-os-only-")
os_verified = "New OS-only build number and unchanged preinstalled Store verified."
journal = subprocess.run(
    ["journalctl", "-u", unit, "-n", "100", "-o", "cat", "--no-pager"],
    capture_output=True, text=True, check=True,
).stdout.replace("\r", "\n").splitlines()
family = re.sub(r"(?:-r\d+)?\.service$", "", unit)
records = subprocess.run(
    ["journalctl", "-u", family + "*.service", "-n", "120", "-o", "json", "--no-pager",
     "--grep", "AOSP output lock acquired|Build step failed|Failed with result|apksigner:|Packaging target files|Read back six exact product APKs"
     + ("|^Started awai-3064-os-only-|Deactivated successfully" if os_only else "")],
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
latest_terminal = None
for record in sorted(records, key=lambda item: int(item.get("__REALTIME_TIMESTAMP", "0"))):
    message = record.get("MESSAGE")
    job = record.get("UNIT") or record.get("_SYSTEMD_UNIT")
    time_us = record.get("__REALTIME_TIMESTAMP")
    if not isinstance(message, str) or not isinstance(job, str) or not time_us:
        continue
    if not re.fullmatch(re.escape(family) + r"(?:-r\d+)?\.service", job):
        continue
    if os_only and "Deactivated successfully" in message and os_verified not in runner_log:
        continue
    kind = ("succeeded" if "Read back six exact" in message or "Deactivated successfully" in message else
            "failed" if any(value in message for value in ("Build step failed", "Failed with result", "apksigner:")) else
            "packaging" if "Packaging target files" in message else "running")
    if kind == "failed" and job not in failed_jobs:
        continue
    if job == unit and kind in ("failed", "succeeded"):
        latest_terminal = kind
    key = f"{job}-{kind}"
    # The failing inner step gives the cause. The wrapper and systemd lines repeat it.
    if key not in events:
        detail = message[:260]
        if os_only and kind == "succeeded":
            detail = "OS 本体の target-files 生成が完了。ビルド番号と組み込み Store の一致を確認。"
        if os_only and kind == "running":
            detail = "OS 本体の後続ビルドを開始。既存出力を再利用。"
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
        if kind == "succeeded" and not os_only:
            events[f"{job}-app-stage"] = {
                **events[key], "eventId": f"{job}-app-stage", "stageId": "app-stage",
                "state": "build-verified",
                "detail": "署名前の target-files から標準アプリ6本の一致と特権インストーラーの収録を確認。",
            }
def build_progress(lines, ninja_started):
    progress = None
    step = ""
    for line in lines:
        if line.strip() == "Starting ninja...":
            ninja_started = True
            progress = None
            step = line
            continue
        match = re.match(r"^\[\s*(?:\d+%\s+)?(\d+)/(\d+)(?:\s+[^\]]+)?\]\s+(.+)$", line)
        if not match:
            continue
        done, total = int(match[1]), int(match[2])
        step = match[3][:220]
        if ninja_started and total > 0 and 0 <= done <= total:
            progress = {"done": done, "total": total}
    return ninja_started, progress, step


active_log = target_log
if not active_log and invocation:
    # The unit log also contains earlier attempts. Match the current invocation for progress.
    active_log = subprocess.run(
        ["journalctl", f"_SYSTEMD_INVOCATION_ID={invocation}", "-n", "100", "-o", "cat", "--no-pager"],
        capture_output=True, text=True, check=True,
    ).stdout.splitlines()
ninja_started, progress, step = build_progress(active_log, bool(invocation and invocation == known_ninja_invocation))
if state == "inactive":
    if os_only and status.get("Result") == "success" and status.get("ExecMainStatus") == "0" and os_verified in runner_log:
        state = "succeeded"
    elif latest_terminal:
        state = latest_terminal
if state != "active" or not step:
    important = ("Build step failed", "Read back six exact product APKs", "Packaging target files",
                 "AOSP output lock",
                 "Waiting for", "bootstrap blueprint", "Running globs",
                 "Running product configuration", "phase=target-files", os_verified)
    log = runner_log or target_log or journal
    step = next((line[:220] for line in reversed(log) if any(word in line for word in important)), "")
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
    "ninjaInvocation": invocation if ninja_started and state == "active" else "",
    "done": progress["done"] if progress else -1,
    "total": progress["total"] if progress else -1,
    "events": list(events.values()),
}))
