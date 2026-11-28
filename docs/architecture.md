# System Architecture & Runtime Process Model

## 1. Architectural Style: Modular Monolith with Independent Runtime Processes

The Waly Al Ahd Workforce & Biometric Management System is implemented as a strict **Modular Monolith** backed by a single authoritative **PostgreSQL** database, avoiding Redis, Kafka, or premature microservices while cleanly separating runtime responsibilities across four independently executable processes:

```mermaid
flowchart LR
  subgraph HospitalLAN["Hospital LAN / Biometric Layer"]
    ZKT["ZKTeco Biometric Terminals"]
    ZKB["ZKBio Time Server (Optional)"]
    AGT["ZKBio Local Agent (SQLite Buffer)"]
  end

  subgraph WorkforcePlatform["Waly Al Ahd Workforce Platform"]
    ADMS["ADMS Push Gateway (:8081 or /iclock/*)"]
    WEB["Next.js Web & REST API (:3000)"]
    WRK["Background Worker (pg-boss LISTEN/NOTIFY)"]
    PG[("PostgreSQL 18\n(Immutable Raw Events, GiST, Advisory Locks)")]
  end

  HMS["External Laravel Hospital System\n(HR Master & Financial Payroll)"]

  ZKT -->|"ADMS Push (when ADMS_PUSH active)"| ADMS
  ZKB -->|"Incremental Poll"| AGT
  AGT -->|"HMAC Batch Upload (when ZKBIO_TIME active)"| WEB
  HMS <-->|"Signed Webhooks & Batched Payroll API (v1)"| WEB
  ADMS --> PG
  WEB --> PG
  WRK <--> PG
```

### Runtime Processes
1. **`web` (`npm run start`)**: Next.js App Router UI (Arabic RTL / English LTR), versioned `/api/v1/*` REST endpoints, Better Auth session endpoints, signed webhook receivers, and bounded optional SSE (`/api/v1/events/stream`).
2. **`worker` (`npm run worker`)**: Executes `pg-boss` queues (`proc.*` and `acq.*`), crash-recovery sweeper, scheduled jobs, report generation, outbox delivery, and periodic telemetry rollups.
3. **`adms-gateway` (`npm run adms`)**: Ultra-lightweight Node HTTP server dedicated to ZKTeco `/iclock/*` traffic so high-frequency device handshakes/heartbeats never contend with Next.js rendering.
4. **`zkbio-local-agent` (`npm run agent`)**: Standalone hospital-LAN agent using local `better-sqlite3` buffering to pull incremental transactions from ZKBio Time and push compressed HMAC-signed batches to `/api/v1/ingest/zkbio`.

---

## 2. End-to-End Processing Pipeline

1. **Source Authorization & Exclusive Guard**: PostgreSQL shared/exclusive advisory locks (`src/modules/source-manager/lock.ts`) plus database trigger `trg_enforce_source_mode_on_raw_events` guarantee only the active source (`configVersion`-matched) can insert acquisition events.
2. **Atomic Raw Event Storage + Job Enqueue**: `ingestRawPunchBatch` writes immutable `raw_punch_events` and enqueues `proc.ingest` inside **one PostgreSQL transaction** (`boss.send(..., { db: fromPrisma(tx) })`). Devices/agents never receive `OK` before transaction commit.
3. **4-Category Deduplication**:
   - Authoritative `externalEventId` / `importRowIdentity` redelivery -> idempotent skip.
   - Repeated physical punches within `duplicateIntervalSeconds` -> both stored; duplicate marked `EXCLUDED_DUPLICATE` in `interpreted_punches`.
   - Cross-source / cross-batch identical instant -> stored and linked in `event_duplicate_links` (`SUSPECTED`).
   - Same instant, conflicting status -> stored and linked as `IDENTICAL_TIMESTAMP_CONFLICT`.
4. **Canonical Deterministic Attendance Engine (`evaluateAttendanceWindow`)**:
   - Evaluates 10 configurable rule stages (`EVENT_VALIDATION` -> `IDENTITY_RESOLUTION` -> `DEVICE_DIRECTION` -> `DUPLICATE_HANDLING` -> `SHIFT_RESOLUTION` -> `SESSION_CREATION` -> `BREAK_PROCESSING` -> `ATTENDANCE_CLASSIFICATION` -> `OVERTIME_CALCULATION` -> `APPROVAL_REQUIREMENTS`).
   - Resolves 7-level policy precedence (`TEMPORARY_OVERRIDE` > `EMPLOYEE` > `EMPLOYEE_GROUP` > `DEPARTMENT` > `BRANCH` > `ORGANIZATION` > `SYSTEM_DEFAULT`).
   - Enforces the **Data Coverage Gate**: final `ABSENT` status requires both a closed evaluation window AND `VERIFIED_COMPLETE` coverage (`RECEIVED` / `PARTIAL` / `NOT_RECEIVED` produce `PENDING_DATA` / `PROVISIONAL`).
   - Writes full `AttendanceResultProvenance` links and `RuleTraceEntry[]` explanations.

---

## 3. Scaling & Future Partitioning Strategy

Per Continuation §23.5, tables are **not** prematurely partitioned in v1. Composite B-tree, partial, and GiST indexes cover all active query paths:
- `raw_punch_events (resolvedEmployeeId, occurredAt)`
- `raw_punch_events (receivedAt) WHERE processingStatus IN ('PENDING', 'FAILED')`
- `attendance_results (organizationId, businessDate)` and `(employeeId, businessDate, resultKey)`

**Measured Partitioning Trigger Threshold**: Introduce declarative monthly PostgreSQL range partitioning on `raw_punch_events (occurredAt)` and `audit_logs (createdAt)` only when single-instance table volume exceeds **25,000,000 rows** or index maintenance windows exceed **30 GB**. Because `RawPunchEvent` queries always include bounded `occurredAt` windows, future range partitioning requires zero application logic changes.
