# 7735HS live build monitor

The monitor reads the Awai shipment model and records fresh Linux measurements as
an `AndroidBuildPulse` through an OSDK action on a temporary local instance.
The browser reads the pulse through the local monitor server. The monitor does
not send telemetry to the production OTA host.

The monitor reads historical shipment attempts through the same generated SDK
and records state changes from the selected systemd unit family as
`AndroidBuildRunEvent` objects. It shows previous candidates separately.
Failed unit runs and subsequent retries remain visible after recovery.
The EFI and TPM section reads its requirements, product acceptance records,
and evidence links through the same SDK.
The operator can pass a local JSON Lines file as `AWAI_MONITOR_EVENTS` to record
verified stages outside the gad build. Use stable event IDs with
`eventId`, `attempt`, `stageId`, `state`, `recordedAt` and `detail` fields.
When switching units, export the existing API's `.events[]` as JSON Lines and
pass the path through `AWAI_MONITOR_PREVIOUS_EVENTS` to keep earlier run events.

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

For build wrappers that redirect output, the probe reads bounded tails of
`target-files.log` and `runner.log` in the selected workspace. The gauge
reads task counts after the product build's `Starting ninja...` marker, scoped
to the current systemd invocation. Configuration and packaging rule generation
can display the current step before the gauge has a task total. The fleet's OS and standard
app shipment status stays in the separate OSDK stages. If data stops arriving,
the dashboard labels the last sample and leaves its timestamp visible. Stop
the monitor with Ctrl+C. Its sampled objects remain in the task's
`.agent-output/live-build-*/` directory.

The companion cards are also OSDK pulses. The 21mbp card reads macOS CPU and
memory counters plus the selected APFS SSD's capacity and physical I/O.
`AWAI_MAC_BUILD_VOLUME` selects the volume. The Comet card checks management
API reachability at `AWAI_COMET_URL` (default `http://glkvm.local`); an HTTP
response does not establish video or target OS health. For the 7735HS card,
set `AWAI_ADB` to the local ADB binary and `AWAI_7735HS_ADB_SERIAL` to the
known, authorized device serial. The monitor never pairs, connects, or issues
input. It samples Android only after checking the selected product and ABI.
