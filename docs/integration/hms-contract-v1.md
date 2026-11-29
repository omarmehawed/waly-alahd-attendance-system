# Hospital Management System (HMS) Integration Contract — v1.1

> **Status**: Production Versioned REST API, Signed Export Package & Webhook Contract (`v1.1`)  
> **Architecture Boundary**: The Waly Al Ahd Workforce & Biometric System never connects to the Laravel HMS database, never touches the HMS filesystem, and never polls HMS continuously. All communication uses HTTPS JSON payloads authenticated via Bearer API Key + HMAC-SHA256 signatures.

---

## 1. Authority Boundaries

| Domain | Authoritative System |
|---|---|
| Employee master identity (`hospital_staff_id`, `employee_code`), Arabic/English names, employment status, branches, departments, job titles, financial salary calculation | **Laravel Hospital Management System (HMS)** |
| Biometric devices, PIN mappings, attendance policies, rules, work arrangements, shifts/rosters, calendars, holidays, attendance-affecting leaves, work sessions, exceptions, approvals, and approved payroll attendance summaries | **Waly Al Ahd Workforce & Biometric System** |

**Forbidden PII & Financial Fields (never transmitted in either direction):** `national_id`, `ssn`, `salary`, `basic_salary`, `net_salary`, `patient_id`, `medical_record`, `fingerprint_template`. Any accidental inclusion is automatically stripped before persistence.

---

## 2. Authentication, Request Signing & Replay Protection

1. **Outbound Workforce → HMS Pull Requests (On-Demand Initial Sync & Health Test)**:
   - `Authorization: Bearer <HMS_BRIDGE_API_KEY>` (or custom header configured in the Integration Center)
   - `X-Timestamp`: Unix epoch seconds
   - `X-Signature`: `hex(HMAC_SHA256(SHARED_SECRET, "${timestamp}.${rawBody}"))`
2. **Inbound HMS → Workforce Webhooks & Signed Export Packages**:
   - `X-Timestamp`: Unix epoch seconds (accepted skew: ±300 seconds)
   - `X-Signature`: `hex(HMAC_SHA256(SHARED_SECRET, "${timestamp}.${rawJsonBody}"))`
   - `Idempotency-Key` / `event_id`: Globally unique identifier per event

---

## 3. Laravel HMS Pull Endpoints Required for Initial Synchronization

Implement the following read-only routes in Laravel (`routes/api.php` under prefix `/api/attendance-bridge/v1`):

### 3.1 Health & Authentication Check
- `GET /api/attendance-bridge/v1/health`
- Response `200 OK`: `{ "ok": true, "service": "waly-hms-bridge", "contract_version": "v1.1" }`

### 3.2 Organizational Catalogs
- `GET /api/attendance-bridge/v1/branches` → `{ "data": [{ "branch_id": "1", "code": "MAIN", "name_en": "Main Campus", "name_ar": "المقر الرئيسي" }] }`
- `GET /api/attendance-bridge/v1/departments` → `{ "data": [{ "department_id": "10", "branch_id": "1", "code": "ICU", "name_en": "Intensive Care", "name_ar": "العناية المركزة" }] }`
- `GET /api/attendance-bridge/v1/job-titles` → `{ "data": [{ "hr_job_title_id": "5", "code": "RN", "name_en": "Registered Nurse", "name_ar": "ممرض قانوني" }] }`

### 3.3 Paginated Employee Directory
- `GET /api/attendance-bridge/v1/employees?cursor=<id>&limit=500`
- Response `200 OK`:
```json
{
  "data": [
    {
      "hospital_staff_id": "4021",
      "employee_code": "EMP-4021",
      "full_name": "Dr. Mohamed Ali",
      "full_name_ar": "د. محمد علي",
      "branch_id": "1",
      "department_id": "10",
      "hr_job_title_id": "5",
      "staff_type": "MEDICAL",
      "status": "active",
      "employment_status": "ACTIVE",
      "hire_date": "2023-05-01",
      "work_schedule_mode": "SCHEDULED_ROSTER",
      "expected_hours_per_month": 176,
      "schedule_effective_from": "2026-01-01",
      "updated_at": "2026-11-28T10:15:00Z",
      "event_version": 14
    }
  ],
  "next_cursor": null
}
```

### 3.4 Controlled Signed Export Package (Alternative When Networks Are Air-Gapped)
If direct HTTPS pull is restricted by hospital firewall policy, Laravel may export a JSON bundle (`php artisan attendance:export-hr-directory`) matching `{ "contract_version": "v1.1", "branches": [...], "departments": [...], "job_titles": [...], "employees": [...] }`, optionally accompanied by `X-Timestamp` and `X-Signature`.

---

## 4. Inbound HMS → Workforce Real-Time Signed Webhooks

- **Endpoint**: `POST /api/v1/webhooks/hospital-hr`
- **Supported `event_type` values**:
  - `employee.created`
  - `employee.updated`
  - `employee.deactivated`
  - `employee.reactivated`
  - `employee.transferred` (records effective-dated `EmployeeOrgAssignment` department/branch transfer history)
  - `branch.created`, `branch.updated`
  - `department.created`, `department.updated`
  - `job_title.created`, `job_title.updated`
- **Ordering & Conflict Handling**:
  - Events with `event_version <= employee.hrEventVersion` return `IGNORED_STALE`.
  - If `employee_code` collides with a pre-existing standalone employee lacking `hospital_staff_id`, an actionable `HrSyncConflict` (`CODE_COLLISION`) is queued in the Integration Center for administrator review (`LINK_EXISTING` or `IGNORE`).

---

## 5. Outbound Workforce → HMS Approved Payroll Summary Batch

- **Target**: `POST ${HOSPITAL_PAYROLL_API_URL}`
- **Idempotency**: One batch per `(periodId, periodVersion)` with `Idempotency-Key: payroll:<periodId>:v<periodVersion>`.
