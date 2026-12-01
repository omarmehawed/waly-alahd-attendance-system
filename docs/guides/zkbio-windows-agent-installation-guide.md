# ZKTeco Devices, Local ZKBio Time & Windows Sync Agent Installation Guide
## Waly Al Ahd Hospital — Workforce & Attendance Management System

> **Hardware Compatibility Verification Notice**: End-to-end protocol compatibility with the hospital's physical ZKTeco terminals and local ZKBio Time build remains marked **`HARDWARE_UNVERIFIED`** until Steps 9–14 below are physically executed on the hospital LAN. Manual USB File Import (`استيراد ومزامنة البصمات`) is active at all times as an independent, zero-downtime method.

---

## Architecture Overview

```
[IN-01 Entrance] ──┐
                   ├──► Hospital LAN ──► Local ZKBio Time PC ──► Windows Local Sync Agent ──► HTTPS Attendance Server
[OUT-01 Exit]    ──┘
         │
         └──► (Anytime / Outage Fallback) USB Flash Drive ──► Attendance Import & Sync Page (/sources)
```

- **Method A — Automatic Synchronization**: Continuous incremental pull from local ZKBio Time REST API (`/iclock/api/transactions/`), buffered in WAL SQLite with separated `upstream_retrieved_cursor` and `cloud_acknowledged_cursor`.
- **Method B — Manual USB File Import**: Always available simultaneously without switching modes or pausing Automatic Synchronization.

---

## Step-by-Step Setup & Verification (14 Mandatory Steps)

### 1. Prepare the Two Hospital ZKTeco Devices (`IN-01` & `OUT-01`)
1. Power on both biometric terminals at the hospital entrance/exit gates.
2. Verify device clock timezone is set to **`Africa/Cairo` (`UTC+2`)** and matches NTP/server time within 60 seconds.
3. Record each terminal's exact **Serial Number (`SN`)** from *System Info → Device Info*.
4. In the Attendance Web Application (**Settings → Biometric Devices**), verify the two pre-seeded hospital devices:
   - **`IN-01`** — *Attendance Entrance* (`CHECK_IN_ONLY`) → enter its physical Serial Number.
   - **`OUT-01`** — *Attendance Exit* (`CHECK_OUT_ONLY`) → enter its physical Serial Number.

### 2. Configure Static Hospital LAN Network Settings
1. Assign static LAN IPv4 addresses on the hospital attendance VLAN (for example):
   - Local ZKBio Time PC: `192.168.10.50`
   - `IN-01` (Attendance Entrance): `192.168.10.201`
   - `OUT-01` (Attendance Exit): `192.168.10.202`
2. Verify `ping 192.168.10.201` and `ping 192.168.10.202` from the ZKBio Time PC with `0%` packet loss.
3. Ensure Direct Cloud ADMS pointing to public internet servers is **not** configured on the devices; point device push/LAN communication strictly to the local ZKBio Time PC (`192.168.10.50`).

### 3. Install & Verify Local ZKBio Time on the Hospital PC
1. Install ZKBio Time (8.x / 9.x) on the dedicated hospital Windows PC (`192.168.10.50`, default port `8090`).
2. Ensure ZKBio Time's own Windows services start automatically with Windows boot.
3. Log in to `http://127.0.0.1:8090` and confirm normal web console operation.

### 4. Connect `IN-01` and `OUT-01` to Local ZKBio Time
1. On each ZKTeco device: *Comm. → Cloud Server Setting*:
   - Server Address: `192.168.10.50`
   - Server Port: `8090` (or your local ZKBio Time ADMS port)
   - Enable Domain Name: `OFF`, HTTPS: `OFF` (local LAN).
2. In ZKBio Time → *Device → Device*, approve both terminals and assign them to the hospital area so employee templates and punches sync locally.

### 5. Map Employee Device PINs
1. If an employee uses the same badge/PIN across both devices, verify their `employeeCode` or namespace PIN mapping in **Employees → Employee Profile → Biometric PIN Mappings**.
2. If an employee has different PINs on `IN-01` vs `OUT-01`, add two device-scoped mappings (`Scope: Device IN-01` and `Scope: Device OUT-01`) with effective `validFrom` dates.

### 6. Generate Local ZKBio Time API Token
1. Obtain a read-capable API token from local ZKBio Time (`POST http://127.0.0.1:8090/jwt-api-token-auth/` or API Token settings in ZKBio Time).
2. Verify read-only access to `http://127.0.0.1:8090/iclock/api/transactions/?page_size=1` (the agent never accesses ZKBio Time's database directly).

### 7. Register the Agent in the Attendance Web Application
1. Open the Attendance System → **`استيراد ومزامنة البصمات` (`Attendance Import & Sync`)** → tab **`المزامنة التلقائية (ZKBio Time)`**.
2. Click **Enable Automatic Sync**.
3. Under **Local Sync Agents**, enter `Hospital-Main-PC` and click **Register Agent**.
4. Copy the one-time **Agent API Key** and **HMAC Secret** immediately.

### 8. Install the Windows Local Sync Agent Service
1. Copy the repository/agent package onto the hospital Windows PC (`C:\WalyAlAhd\AttendanceAgent`) with Node.js 20+ LTS installed.
2. Open **PowerShell as Administrator** and run:
   ```powershell
   cd C:\WalyAlAhd\AttendanceAgent\agents\zkbio-local-agent
   powershell -ExecutionPolicy Bypass -File .\scripts\install-windows-service.ps1
   ```
3. Confirm Windows Service `WalyZkbioSyncAgent` is `Running` and set to `Automatic` startup with automatic restart recovery.

### 9. Configure Credentials via the Localhost Admin UI
1. On the hospital Windows PC, open a browser to **`http://127.0.0.1:4790`**.
2. Enter:
   - **Local ZKBio Time URL**: `http://127.0.0.1:8090`
   - **ZKBio Time API Token**: *(token from Step 6)*
   - **Attendance Server Ingest URL**: `https://<your-attendance-domain>/api/v1/ingest/zkbio`
   - **Organization UUID**: *(shown in Organization Settings)*
   - **Agent API Key** & **Agent HMAC Secret**: *(from Step 7)*
   - **Sync Interval Seconds**: `300` (5 minutes recommended)
3. Click **Save Encrypted Config** (secrets are encrypted with AES-256-GCM under `C:\ProgramData\WalyAlAhd\ZkbioSyncAgent\agent-config.enc.json`).

### 10. Test Local & Cloud Connections
1. Click **Test Local Connection (`اختبار اتصال ZKBio المحلي`)** → verify HTTP 200.
2. Click **Test Server Connection (`اختبار اتصال خادم الحضور`)** → verify signed HMAC authentication HTTP 200.
3. Click **Start Synchronization (`بدء المزامنة`)**.

### 11. Verify Live Test Check-In and Check-Out Punches
1. Perform a physical test fingerprint check-in on **`IN-01`** (`Attendance Entrance`), then click **Synchronize Now** on `http://127.0.0.1:4790`.
2. Confirm `Retrieved Cursor` and `Cloud ACK Cursor` advance together and `Pending Events` returns to `0`.
3. Open **`الحضور والانصراف` (`Attendance`)** in the web system and verify the open session appears immediately with `IN-01` provenance.
4. Perform a physical test check-out on **`OUT-01`** (`Attendance Exit`), click **Synchronize Now**, and confirm the session closes with accurate worked duration.

### 12. Verify Hospital PC Reboot & Service Recovery
1. Reboot the hospital Windows PC.
2. Without logging in interactively, wait 2 minutes and check the Attendance Web App → `Attendance Import & Sync` → `Automatic Sync`: verify `Last Heartbeat` updates automatically.

### 13. Verify Internet Outage Buffering & Safe Recovery
1. Temporarily disconnect the hospital PC's internet uplink (keeping hospital LAN connected) and perform 2 punches on `IN-01` / `OUT-01`.
2. On `http://127.0.0.1:4790`, verify:
   - `Retrieved Cursor` advances (events safely persisted in WAL SQLite).
   - `Pending Events` = `2`, while `Cloud ACK Cursor` does **not** advance prematurely.
3. Restore internet connectivity and click **Synchronize Now** (or wait for the backoff timer): verify `Pending Events` drains to `0`, `Cloud ACK Cursor` catches up, and zero events are lost or duplicated.

### 14. Verify USB Fallback Coexistence During Extended PC Outage
1. If the hospital ZKBio Time PC is offline for several days:
   - Insert a FAT32 USB flash drive into **`IN-01`** (*Data Mgt → Download AttLog*) and save the `.dat` file.
   - Repeat on **`OUT-01`** and save its `.dat` file.
2. Open **`استيراد ومزامنة البصمات` (`Attendance Import & Sync`)**, select the period dates, attach the `IN-01` file and `OUT-01` file in their respective device cards, click **Analyze Files**, then **Confirm Import**.
3. Later, when the hospital ZKBio Time PC comes back online and automatically re-sends those same historical transactions, the Attendance Server automatically reconciles them (`CROSS_SOURCE` `CONFIRMED_DUPLICATE`), preserving both provenance records with **zero duplicate sessions or double-counted hours**.
