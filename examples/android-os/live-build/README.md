# 7735HS live build monitor

The monitor reads the Awai shipment model and records fresh Linux measurements as
an `AndroidBuildPulse` through an OSDK action on a temporary local instance.
The browser reads the pulse through the local monitor server. The monitor does
not send telemetry to the production OTA host.

The monitor reads historical shipment attempts through the same generated SDK
and records state changes from the selected systemd unit family as
`AndroidBuildRunEvent` objects. It shows previous candidates separately.
Failed unit runs and subsequent retries remain visible after recovery.
The operator can pass a local JSON Lines file as `AWAI_MONITOR_EVENTS` to record
verified stages outside the gad build. Use stable event IDs with
`eventId`, `attempt`, `stageId`, `state`, `recordedAt` and `detail` fields.

Run from the Yataverse checkout with its dependencies installed:

```sh
node --import ./scripts/osdk/deps-fallback.mts examples/android-os/live-build/server.mts \
  SSH_HOST BUILD.service /absolute/path/on/build-volume nbd13 8765
```

Open [the local monitor](http://127.0.0.1:8765/). The SSH identity must already
authenticate without a prompt and allow reading the selected systemd journal.
The program samples the host every five seconds. It reads CPU counters and
MemAvailable from Linux, filesystem capacity from the specified workspace,
and I/O counters from that workspace's NBD device. It rejects measurements if
the workspace's backing device changes.

The gauge represents the most recent Ninja phase. The fleet's OS and standard
app shipment status stays in the separate OSDK stages. If data stops arriving,
the dashboard labels the last sample and leaves its timestamp visible. Stop
the monitor with Ctrl+C. Its sampled objects remain in the task's
`.agent-output/live-build-*/` directory.
