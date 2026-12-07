import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
  defineOntology,
} from "@osdk/maker";

type DefinedObject = ReturnType<typeof defineObject>;

const NAMESPACE = "kanji.macresource.";

function createAction(objectType: DefinedObject, apiName: string, displayName: string) {
  return defineCreateObjectAction({
    objectType,
    apiName,
    displayName,
  });
}

function modifyAction(
  objectType: DefinedObject,
  apiName: string,
  displayName: string,
  excludedProperties: string[] = [],
) {
  return defineModifyObjectAction({
    objectType,
    apiName,
    displayName,
    excludedProperties,
  });
}

await defineOntology(NAMESPACE, async () => {
  const ResourceControlSnapshot = defineObject({
    apiName: "ResourceControlSnapshot",
    displayName: "Resource Control Snapshot",
    pluralDisplayName: "Resource Control Snapshots",
    description:
      "100% full-process macOS host telemetry and Theory of Constraints (TOC) Drum diagnosis for 21mbp (AWAI/KOTOBA/JUN scope only).",
    primaryKeyPropertyApiName: "snapshotId",
    titlePropertyApiName: "snapshotId",
    properties: {
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      hostId: { type: "string", displayName: "Host ID" },
      scope: { type: "string", displayName: "Governance Scope" },
      capturedAt: { type: "string", displayName: "Captured At" },
      cpuCores: { type: "integer", displayName: "CPU Cores" },
      load1m: { type: "double", displayName: "Load 1m" },
      load5m: { type: "double", displayName: "Load 5m" },
      load15m: { type: "double", displayName: "Load 15m" },
      loadPerCore: { type: "double", displayName: "Load Per Core" },
      memFreePct: { type: "double", displayName: "Memory Free %" },
      compressedGib: { type: "double", displayName: "Compressed RAM (GiB)" },
      swapUsedGib: { type: "double", displayName: "Swap Used (GiB)" },
      pageouts: { type: "integer", displayName: "VM Pageouts" },
      rootFreeGib: { type: "double", displayName: "Root Volume Free (GiB)" },
      rootUsedPct: { type: "double", displayName: "Root Volume Used %" },
      extremeSsdFreeGib: { type: "double", displayName: "Extreme SSD Free (GiB)" },
      diskVolumeCount: { type: "integer", displayName: "Mounted Volume Count" },
      apfsSnapshotCount: { type: "integer", displayName: "APFS Local Snapshot Count" },
      l2ReclaimableGib: { type: "double", displayName: "L2 Safe-Cache Reclaimable (GiB)" },
      l4ProtectedStorageGib: { type: "double", displayName: "L4 Protected Storage (GiB)" },
      totalProcessCount: { type: "integer", displayName: "Total Process Count" },
      observedProcessCount: { type: "integer", displayName: "Observed Process Count" },
      coveragePct: { type: "double", displayName: "Process Coverage %" },
      protectedProcessCount: { type: "integer", displayName: "Protected Process Count" },
      controllableProcessCount: { type: "integer", displayName: "Controllable Process Count" },
      zombieCount: { type: "integer", displayName: "Zombie Process Count" },
      anomalyCount: { type: "integer", displayName: "Process Anomaly Count" },
      mcpCount: { type: "integer", displayName: "MCP Server Process Count" },
      mcpCap: { type: "integer", displayName: "MCP Server Cap" },
      primaryDrumKind: { type: "string", displayName: "Primary TOC Drum Kind" },
      primaryDrumReason: { type: "string", displayName: "Primary TOC Drum Reason" },
      overallHealth: { type: "string", displayName: "Overall Health" },
      readbackVerified: { type: "boolean", displayName: "Readback Verified" },
      summaryNote: { type: "string", displayName: "Summary Note" },
    },
  });

  const ProcessCategoryBudget = defineObject({
    apiName: "ProcessCategoryBudget",
    displayName: "Process Category Budget",
    pluralDisplayName: "Process Category Budgets",
    description: "Exhaustive 12-category process count, cap, RSS, CPU, anomaly count, and DBR buffer status.",
    primaryKeyPropertyApiName: "budgetId",
    titlePropertyApiName: "category",
    properties: {
      budgetId: { type: "string", displayName: "Budget ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      hostId: { type: "string", displayName: "Host ID" },
      category: { type: "string", displayName: "Process Category" },
      processCount: { type: "integer", displayName: "Process Count" },
      maxCount: { type: "integer", displayName: "Max Allowed Count" },
      utilizationPct: { type: "double", displayName: "Utilization %" },
      totalRssMib: { type: "double", displayName: "Total RSS (MiB)" },
      maxRssMib: { type: "double", displayName: "Max RSS Cap (MiB)" },
      totalCpuPct: { type: "double", displayName: "Total CPU %" },
      anomalyCount: { type: "integer", displayName: "Anomaly Count" },
      bufferZone: { type: "string", displayName: "DBR Buffer Zone" },
      drumCandidate: { type: "boolean", displayName: "TOC Drum Candidate" },
    },
  });

  const ProcessTreeGroup = defineObject({
    apiName: "ProcessTreeGroup",
    displayName: "Process Tree Group",
    pluralDisplayName: "Process Tree Groups",
    description:
      "Application/runtime family rollup covering 100% of host processes with RSS share, CPU, protection counts, and TOC role.",
    primaryKeyPropertyApiName: "groupId",
    titlePropertyApiName: "groupName",
    properties: {
      groupId: { type: "string", displayName: "Group ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      groupName: { type: "string", displayName: "Process Group Name" },
      category: { type: "string", displayName: "Primary Category" },
      processCount: { type: "integer", displayName: "Process Count" },
      protectedCount: { type: "integer", displayName: "Protected Count" },
      controllableCount: { type: "integer", displayName: "Controllable Count" },
      zombieCount: { type: "integer", displayName: "Zombie Count" },
      sigtermCandidateCount: { type: "integer", displayName: "SIGTERM Candidate Count" },
      throttleCandidateCount: { type: "integer", displayName: "Throttle/Renice Candidate Count" },
      totalCpuPct: { type: "double", displayName: "Total CPU %" },
      totalRssMib: { type: "double", displayName: "Total RSS (MiB)" },
      rssSharePct: { type: "double", displayName: "Host RSS Share %" },
      maxRssMib: { type: "double", displayName: "Max Single Process RSS (MiB)" },
      tocRole: { type: "string", displayName: "TOC Role" },
      bufferZone: { type: "string", displayName: "DBR Buffer Zone" },
      recommendedAction: { type: "string", displayName: "Recommended TOC Control Action" },
    },
  });

  const OsProcessInstance = defineObject({
    apiName: "OsProcessInstance",
    displayName: "OS Process Instance",
    pluralDisplayName: "OS Process Instances",
    description:
      "Every live macOS process (100% host coverage) with user, state, nice priority, group, protection guard, and TOC disposition.",
    primaryKeyPropertyApiName: "processKey",
    titlePropertyApiName: "command",
    properties: {
      processKey: { type: "string", displayName: "Process Key" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      pid: { type: "integer", displayName: "PID" },
      ppid: { type: "integer", displayName: "PPID" },
      userName: { type: "string", displayName: "User" },
      stateCode: { type: "string", displayName: "OS State" },
      nicePriority: { type: "integer", displayName: "Nice Priority" },
      processGroup: { type: "string", displayName: "Process Group" },
      category: { type: "string", displayName: "Category" },
      command: { type: "string", displayName: "Command" },
      argsPreview: { type: "string", displayName: "Args Preview" },
      cpuPct: { type: "double", displayName: "CPU %" },
      memPct: { type: "double", displayName: "Memory %" },
      rssMib: { type: "double", displayName: "RSS (MiB)" },
      vszMib: { type: "double", displayName: "VSZ (MiB)" },
      elapsedSec: { type: "integer", displayName: "Elapsed Seconds" },
      isProtected: { type: "boolean", displayName: "Protected Process" },
      protectedReason: { type: "string", displayName: "Protected Reason" },
      controlActionsAllowed: { type: "string", displayName: "Allowed Control Actions" },
      anomalyCode: { type: "string", displayName: "Anomaly Code" },
      respawnLoopRisk: { type: "boolean", displayName: "Respawn Loop Risk" },
      tocDisposition: { type: "string", displayName: "TOC Disposition" },
    },
  });

  const McpServerRegistration = defineObject({
    apiName: "McpServerRegistration",
    displayName: "MCP Server Registration",
    pluralDisplayName: "MCP Server Registrations",
    description:
      "Discovered MCP server configuration across Codex, Claude, Cursor, and plugin manifests with SHA-256 backup lineage.",
    primaryKeyPropertyApiName: "registrationId",
    titlePropertyApiName: "serverName",
    properties: {
      registrationId: { type: "string", displayName: "Registration ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      serverName: { type: "string", displayName: "Server Name" },
      sourceType: { type: "string", displayName: "Config Source Type" },
      configPath: { type: "string", displayName: "Config File Path" },
      commandPreview: { type: "string", displayName: "Command Preview" },
      enabled: { type: "boolean", displayName: "Enabled" },
      activePidCount: { type: "integer", displayName: "Active PID Count" },
      activeRssMib: { type: "double", displayName: "Active RSS (MiB)" },
      respawnLoopDetected: { type: "boolean", displayName: "Respawn Loop Detected" },
      essentialTier: { type: "string", displayName: "Essential Tier" },
      backupPath: { type: "string", displayName: "Backup Path" },
      backupSha256: { type: "string", displayName: "Backup SHA-256" },
      restoreCommand: { type: "string", displayName: "Restore Command" },
    },
  });

  const DiskVolumePressure = defineObject({
    apiName: "DiskVolumePressure",
    displayName: "Disk Volume Pressure",
    pluralDisplayName: "Disk Volume Pressures",
    description: "Mounted volume free space, build floor compliance, APFS snapshot count, and placement policy.",
    primaryKeyPropertyApiName: "volumeRecordId",
    titlePropertyApiName: "mountPoint",
    properties: {
      volumeRecordId: { type: "string", displayName: "Volume Record ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      mountPoint: { type: "string", displayName: "Mount Point" },
      device: { type: "string", displayName: "Device" },
      totalGib: { type: "double", displayName: "Total (GiB)" },
      usedGib: { type: "double", displayName: "Used (GiB)" },
      freeGib: { type: "double", displayName: "Free (GiB)" },
      usedPct: { type: "double", displayName: "Used %" },
      apfsSnapshotCount: { type: "integer", displayName: "APFS Local Snapshot Count" },
      floorGib: { type: "double", displayName: "Required Free Floor (GiB)" },
      bufferZone: { type: "string", displayName: "DBR Buffer Zone" },
      placementPolicy: { type: "string", displayName: "Placement Policy" },
    },
  });

  const StorageHotspot = defineObject({
    apiName: "StorageHotspot",
    displayName: "Storage Hotspot",
    pluralDisplayName: "Storage Hotspots",
    description: "Exhaustive internal/external storage directory census classified by TOC reclaim safety tier.",
    primaryKeyPropertyApiName: "hotspotId",
    titlePropertyApiName: "path",
    properties: {
      hotspotId: { type: "string", displayName: "Hotspot ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      path: { type: "string", displayName: "Directory Path" },
      sizeGib: { type: "double", displayName: "Size (GiB)" },
      reclaimableKind: { type: "string", displayName: "Reclaimable Kind" },
      reclaimSafetyTier: { type: "string", displayName: "Reclaim Safety Tier" },
      ownerApprovalRequired: { type: "boolean", displayName: "Owner Approval Required" },
      notes: { type: "string", displayName: "Notes" },
    },
  });

  const DiskSnapshotRecord = defineObject({
    apiName: "DiskSnapshotRecord",
    displayName: "Disk Snapshot Record",
    pluralDisplayName: "Disk Snapshot Records",
    description: "APFS local snapshot tracked for internal disk pressure and L4 owner-approval governance.",
    primaryKeyPropertyApiName: "diskSnapId",
    titlePropertyApiName: "snapshotName",
    properties: {
      diskSnapId: { type: "string", displayName: "Disk Snapshot Record ID" },
      snapshotId: { type: "string", displayName: "Control Snapshot ID" },
      mountPoint: { type: "string", displayName: "Mount Point" },
      snapshotName: { type: "string", displayName: "APFS Snapshot Name" },
      snapshotKind: { type: "string", displayName: "Snapshot Kind" },
      ownerApprovalRequired: { type: "boolean", displayName: "Owner Approval Required" },
      blocksReclaimRisk: { type: "boolean", displayName: "Pins Freed APFS Blocks" },
      safeInspectCommand: { type: "string", displayName: "Safe Inspect Command" },
    },
  });

  const DiskReclaimPlan = defineObject({
    apiName: "DiskReclaimPlan",
    displayName: "Disk Reclaim Plan",
    pluralDisplayName: "Disk Reclaim Plans",
    description: "TOC Exploit/Elevate disk reclaim candidate with strict safety-tier gate (L2 auto-cache vs L4 owner-only).",
    primaryKeyPropertyApiName: "planId",
    titlePropertyApiName: "targetPath",
    properties: {
      planId: { type: "string", displayName: "Plan ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      targetPath: { type: "string", displayName: "Target Path" },
      category: { type: "string", displayName: "Storage Category" },
      sizeGib: { type: "double", displayName: "Measured Size (GiB)" },
      reclaimSafetyTier: { type: "string", displayName: "Reclaim Safety Tier" },
      actionKind: { type: "string", displayName: "Control Action Kind" },
      executeAllowed: { type: "boolean", displayName: "Autonomous Execution Allowed" },
      reclaimedGib: { type: "double", displayName: "Reclaimed (GiB)" },
      status: { type: "string", displayName: "Status" },
      notes: { type: "string", displayName: "Notes" },
    },
  });

  const TocResourceConstraint = defineObject({
    apiName: "TocResourceConstraint",
    displayName: "TOC Resource Constraint",
    pluralDisplayName: "TOC Resource Constraints",
    description: "Theory of Constraints 5 Focusing Steps diagnosis and control plan for host resource bottlenecks.",
    primaryKeyPropertyApiName: "constraintId",
    titlePropertyApiName: "drumKind",
    properties: {
      constraintId: { type: "string", displayName: "Constraint ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      rank: { type: "integer", displayName: "Priority Rank" },
      drumKind: { type: "string", displayName: "TOC Drum Kind" },
      step1Identify: { type: "string", displayName: "Step 1: Identify" },
      step2Exploit: { type: "string", displayName: "Step 2: Exploit" },
      step3SubordinateRope: { type: "string", displayName: "Step 3: Subordinate (Rope)" },
      step4Elevate: { type: "string", displayName: "Step 4: Elevate" },
      step5InertiaGuard: { type: "string", displayName: "Step 5: Prevent Inertia" },
      authorityTier: { type: "string", displayName: "Authority Tier" },
      status: { type: "string", displayName: "Status" },
    },
  });

  const DbrResourceBuffer = defineObject({
    apiName: "DbrResourceBuffer",
    displayName: "DBR Resource Buffer",
    pluralDisplayName: "DBR Resource Buffers",
    description: "Drum-Buffer-Rope buffer penetration gauge (Green / Yellow / Red) for each host resource pool.",
    primaryKeyPropertyApiName: "bufferId",
    titlePropertyApiName: "bufferKind",
    properties: {
      bufferId: { type: "string", displayName: "Buffer ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      bufferKind: { type: "string", displayName: "Buffer Kind" },
      unit: { type: "string", displayName: "Unit" },
      currentValue: { type: "double", displayName: "Current Value" },
      greenLimit: { type: "double", displayName: "Green Limit" },
      redLimit: { type: "double", displayName: "Red Limit" },
      penetrationPct: { type: "double", displayName: "Buffer Penetration %" },
      zone: { type: "string", displayName: "Zone" },
      ropeAction: { type: "string", displayName: "Rope Action" },
    },
  });

  const TocRopePolicy = defineObject({
    apiName: "TocRopePolicy",
    displayName: "TOC Rope Policy",
    pluralDisplayName: "TOC Rope Policies",
    description: "Work-in-process (WIP) subordination rule gating non-bottleneck processes to protect the Drum.",
    primaryKeyPropertyApiName: "ropeId",
    titlePropertyApiName: "targetPool",
    properties: {
      ropeId: { type: "string", displayName: "Rope ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      targetPool: { type: "string", displayName: "Target Pool" },
      maxConcurrency: { type: "integer", displayName: "Max Concurrency" },
      releaseTrigger: { type: "string", displayName: "Release Trigger" },
      holdCondition: { type: "string", displayName: "Hold Condition" },
      priorityQueueOrder: { type: "string", displayName: "Priority Queue Order" },
      active: { type: "boolean", displayName: "Active" },
    },
  });

  const ResourceAndonSignal = defineObject({
    apiName: "ResourceAndonSignal",
    displayName: "Resource Andon Signal",
    pluralDisplayName: "Resource Andon Signals",
    description: "Real-time Andon stop/warn/ok signal triggered by DBR buffer breaches or runaway process loops.",
    primaryKeyPropertyApiName: "andonId",
    titlePropertyApiName: "signalCode",
    properties: {
      andonId: { type: "string", displayName: "Andon ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      severity: { type: "string", displayName: "Severity" },
      signalCode: { type: "string", displayName: "Signal Code" },
      metricValue: { type: "string", displayName: "Metric Value" },
      threshold: { type: "string", displayName: "Threshold" },
      autoRemediable: { type: "boolean", displayName: "Auto-Remediable (L2/L3)" },
      recommendedAction: { type: "string", displayName: "Recommended Action" },
      resolved: { type: "boolean", displayName: "Resolved" },
    },
  });

  const ControlExecutionReceipt = defineObject({
    apiName: "ControlExecutionReceipt",
    displayName: "Control Execution Receipt",
    pluralDisplayName: "Control Execution Receipts",
    description: "Immutable kinetic execution receipt linking process signals, renice throttling, and config disables to gate.mts audits.",
    primaryKeyPropertyApiName: "receiptId",
    titlePropertyApiName: "actionKind",
    properties: {
      receiptId: { type: "string", displayName: "Receipt ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      constraintId: { type: "string", displayName: "Constraint ID" },
      actionKind: { type: "string", displayName: "Action Kind" },
      dryRun: { type: "boolean", displayName: "Dry Run" },
      executed: { type: "boolean", displayName: "Executed" },
      targetCount: { type: "integer", displayName: "Target Count" },
      terminatedCount: { type: "integer", displayName: "Terminated Or Throttled Count" },
      protectedSkipped: { type: "integer", displayName: "Protected PIDs Skipped" },
      reclaimedRssMib: { type: "double", displayName: "Reclaimed RSS (MiB)" },
      gateControlActionId: { type: "string", displayName: "Gate Control Action ID" },
      gateAdmissionId: { type: "string", displayName: "Gate Admission ID" },
      backupSha256: { type: "string", displayName: "Backup SHA-256" },
      outcome: { type: "string", displayName: "Outcome" },
      summary: { type: "string", displayName: "Summary" },
      executedAt: { type: "string", displayName: "Executed At" },
    },
  });

  const ControlLoopPolicy = defineObject({
    apiName: "ControlLoopPolicy",
    displayName: "Control Loop Policy",
    pluralDisplayName: "Control Loop Policies",
    description: "Closed-loop PID gains, anti-windup limits, hysteresis deadband, I/O rate ceiling, and self-overhead budget.",
    primaryKeyPropertyApiName: "policyId",
    titlePropertyApiName: "targetLoop",
    properties: {
      policyId: { type: "string", displayName: "Policy ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      targetLoop: { type: "string", displayName: "Target Control Loop" },
      samplingPeriodSec: { type: "double", displayName: "Sampling Period Ts (s)" },
      cpuSetpoint: { type: "double", displayName: "CPU Setpoint r(t) (load/core)" },
      kp: { type: "double", displayName: "Proportional Gain Kp" },
      ki: { type: "double", displayName: "Integral Gain Ki" },
      kd: { type: "double", displayName: "Derivative Gain Kd" },
      antiWindupMin: { type: "double", displayName: "Anti-Windup Min" },
      antiWindupMax: { type: "double", displayName: "Anti-Windup Max" },
      hysteresisEnter: { type: "double", displayName: "Hysteresis Enter u(t)" },
      hysteresisExit: { type: "double", displayName: "Hysteresis Exit u(t)" },
      cooldownSec: { type: "integer", displayName: "Action Cooldown (s)" },
      maxIoTps: { type: "double", displayName: "Max Disk I/O Rate Ceiling (tps)" },
      maxDeletesPerBatch: { type: "integer", displayName: "Max Disk Deletes Per Batch" },
      batchSleepMs: { type: "integer", displayName: "Inter-Batch Backoff (ms)" },
      maxSelfOverheadPct: { type: "double", displayName: "Max Controller Self-Overhead %" },
      active: { type: "boolean", displayName: "Active" },
    },
  });

  const ControlLoopTelemetry = defineObject({
    apiName: "ControlLoopTelemetry",
    displayName: "Control Loop Telemetry",
    pluralDisplayName: "Control Loop Telemetries",
    description:
      "Real-time closed-loop state vector: setpoint r(t), plant y(t), error e(t), PID effort u(t), I/O tps, loop latency, and Nyquist disturbance check.",
    primaryKeyPropertyApiName: "loopTickId",
    titlePropertyApiName: "controllerMode",
    properties: {
      loopTickId: { type: "string", displayName: "Loop Tick ID" },
      snapshotId: { type: "string", displayName: "Snapshot ID" },
      tickAt: { type: "string", displayName: "Tick Timestamp" },
      samplingPeriodSec: { type: "double", displayName: "Sampling Period Ts (s)" },
      loopExecutionMs: { type: "integer", displayName: "Loop Execution Latency (ms)" },
      selfOverheadPct: { type: "double", displayName: "Controller Self-Overhead %" },
      cpuSetpoint: { type: "double", displayName: "CPU Setpoint r(t)" },
      cpuLoadPerCore: { type: "double", displayName: "Measured CPU y(t)" },
      cpuError: { type: "double", displayName: "CPU Error e(t)" },
      diskIoTps: { type: "double", displayName: "Disk0 I/O TPS" },
      diskIoMbPerSec: { type: "double", displayName: "Disk0 Throughput (MB/s)" },
      swapUsedGib: { type: "double", displayName: "Swap Used (GiB)" },
      compressedGib: { type: "double", displayName: "Compressed RAM (GiB)" },
      rootFreeGib: { type: "double", displayName: "Root Free (GiB)" },
      runawayPidCount: { type: "integer", displayName: "Runaway PID Count" },
      throttlePidCount: { type: "integer", displayName: "Throttle PID Count" },
      pTerm: { type: "double", displayName: "PID P-Term" },
      iTerm: { type: "double", displayName: "PID I-Term (Anti-Windup)" },
      dTerm: { type: "double", displayName: "PID D-Term" },
      controlEffortU: { type: "double", displayName: "Control Effort u(t) (0-100)" },
      hysteresisState: { type: "string", displayName: "Hysteresis State" },
      controllerMode: { type: "string", displayName: "Controller Mode" },
      disturbancePeriodEstSec: { type: "double", displayName: "Est. Disturbance Period Td (s)" },
      nyquistSatisfied: { type: "boolean", displayName: "Nyquist Condition Met" },
      dominantDisturbancePid: { type: "integer", displayName: "Dominant Disturbance PID" },
      dominantDisturbanceCmd: { type: "string", displayName: "Dominant Disturbance Command" },
      sigtermCount: { type: "integer", displayName: "SIGTERM Actuated" },
      reniceCount: { type: "integer", displayName: "Renice Actuated" },
      ioBackoffTriggered: { type: "boolean", displayName: "I/O Backoff Triggered" },
      summary: { type: "string", displayName: "Tick Summary" },
    },
  });

  // Links: Snapshot -> 11 Children + Constraint -> Receipts = 12 Link Types
  const snapshotLinks: Array<{ apiName: string; manyApiName: string; target: DefinedObject; fk: string }> = [
    { apiName: "snapshotCategoryBudgets", manyApiName: "categoryBudgets", target: ProcessCategoryBudget, fk: "snapshotId" },
    { apiName: "snapshotProcessGroups", manyApiName: "processGroups", target: ProcessTreeGroup, fk: "snapshotId" },
    { apiName: "snapshotProcesses", manyApiName: "processes", target: OsProcessInstance, fk: "snapshotId" },
    { apiName: "snapshotMcpRegistrations", manyApiName: "mcpRegistrations", target: McpServerRegistration, fk: "snapshotId" },
    { apiName: "snapshotDiskVolumes", manyApiName: "diskVolumes", target: DiskVolumePressure, fk: "snapshotId" },
    { apiName: "snapshotStorageHotspots", manyApiName: "storageHotspots", target: StorageHotspot, fk: "snapshotId" },
    { apiName: "snapshotDiskSnapshots", manyApiName: "diskSnapshots", target: DiskSnapshotRecord, fk: "snapshotId" },
    { apiName: "snapshotDiskReclaimPlans", manyApiName: "diskReclaimPlans", target: DiskReclaimPlan, fk: "snapshotId" },
    { apiName: "snapshotTocConstraints", manyApiName: "tocConstraints", target: TocResourceConstraint, fk: "snapshotId" },
    { apiName: "snapshotDbrBuffers", manyApiName: "dbrBuffers", target: DbrResourceBuffer, fk: "snapshotId" },
    { apiName: "snapshotRopePolicies", manyApiName: "ropePolicies", target: TocRopePolicy, fk: "snapshotId" },
    { apiName: "snapshotAndonSignals", manyApiName: "andonSignals", target: ResourceAndonSignal, fk: "snapshotId" },
    { apiName: "snapshotControlReceipts", manyApiName: "controlReceipts", target: ControlExecutionReceipt, fk: "snapshotId" },
    { apiName: "snapshotControlLoopPolicies", manyApiName: "controlLoopPolicies", target: ControlLoopPolicy, fk: "snapshotId" },
    { apiName: "snapshotControlLoopTelemetries", manyApiName: "controlLoopTelemetries", target: ControlLoopTelemetry, fk: "snapshotId" },
  ];

  for (const spec of snapshotLinks) {
    defineLink({
      apiName: spec.apiName,
      one: {
        object: ResourceControlSnapshot,
        metadata: {
          apiName: spec.manyApiName,
          displayName: spec.manyApiName,
          pluralDisplayName: spec.manyApiName,
          visibility: "NORMAL",
        },
      },
      toMany: {
        object: spec.target,
        metadata: {
          apiName: "snapshot",
          displayName: "Snapshot",
          pluralDisplayName: "Snapshots",
          visibility: "NORMAL",
        },
      },
      manyForeignKeyProperty: spec.fk,
    });
  }

  defineLink({
    apiName: "constraintControlReceipts",
    one: {
      object: TocResourceConstraint,
      metadata: {
        apiName: "receipts",
        displayName: "Receipts",
        pluralDisplayName: "Receipts",
        visibility: "NORMAL",
      },
    },
    toMany: {
      object: ControlExecutionReceipt,
      metadata: {
        apiName: "constraint",
        displayName: "Constraint",
        pluralDisplayName: "Constraints",
        visibility: "NORMAL",
      },
    },
    manyForeignKeyProperty: "constraintId",
  });

  // Actions (15): Create for all 12 objects + Modify for Snapshot, Constraint, Andon
  defineCreateObjectAction({
    objectType: ResourceControlSnapshot,
    apiName: "create-resource-control-snapshot",
    displayName: "Create Resource Control Snapshot",
    actionLevelValidation: [
      {
        condition: {
          type: "comparison",
          comparison: {
            operator: "EQUALS",
            left: { type: "parameterId", parameterId: "scope" },
            right: {
              type: "staticValue",
              staticValue: { type: "string", string: "awai-kotoba-jun" },
            },
          },
        } as never,
        displayMetadata: {
          failureMessage: "Governance scope must be awai-kotoba-jun (AWAI/KOTOBA/JUN only).",
          typeClasses: [],
        },
      } as never,
    ],
  });
  modifyAction(ResourceControlSnapshot, "update-resource-control-snapshot", "Update Resource Control Snapshot", [
    "hostId",
    "scope",
    "capturedAt",
  ]);
  createAction(ProcessCategoryBudget, "create-process-category-budget", "Create Process Category Budget");
  createAction(ProcessTreeGroup, "create-process-tree-group", "Create Process Tree Group");
  createAction(OsProcessInstance, "create-os-process-instance", "Create OS Process Instance");
  createAction(McpServerRegistration, "create-mcp-server-registration", "Create MCP Server Registration");
  createAction(DiskVolumePressure, "create-disk-volume-pressure", "Create Disk Volume Pressure");
  createAction(StorageHotspot, "create-storage-hotspot", "Create Storage Hotspot");
  createAction(DiskSnapshotRecord, "create-disk-snapshot-record", "Create Disk Snapshot Record");
  createAction(DiskReclaimPlan, "create-disk-reclaim-plan", "Create Disk Reclaim Plan");
  modifyAction(DiskReclaimPlan, "update-disk-reclaim-plan", "Update Disk Reclaim Plan", [
    "snapshotId",
    "targetPath",
    "reclaimSafetyTier",
  ]);
  createAction(TocResourceConstraint, "create-toc-resource-constraint", "Create TOC Resource Constraint");
  modifyAction(TocResourceConstraint, "update-toc-resource-constraint", "Update TOC Resource Constraint", [
    "snapshotId",
    "drumKind",
  ]);
  createAction(DbrResourceBuffer, "create-dbr-resource-buffer", "Create DBR Resource Buffer");
  createAction(TocRopePolicy, "create-toc-rope-policy", "Create TOC Rope Policy");
  createAction(ResourceAndonSignal, "create-resource-andon-signal", "Create Resource Andon Signal");
  modifyAction(ResourceAndonSignal, "update-resource-andon-signal", "Update Resource Andon Signal", [
    "snapshotId",
    "signalCode",
  ]);
  createAction(ControlExecutionReceipt, "create-control-execution-receipt", "Create Control Execution Receipt");
  createAction(ControlLoopPolicy, "create-control-loop-policy", "Create Control Loop Policy");
  createAction(ControlLoopTelemetry, "create-control-loop-telemetry", "Create Control Loop Telemetry");
}, ".");
