// =============================================================================
// Timezone, Business Date & Africa/Cairo DST Utilities (§05, §16, §33.62-63)
// -----------------------------------------------------------------------------
// Handles:
//  - Converting device/import local timestamps in any IANA timezone (default
//    Africa/Cairo) to UTC while detecting:
//      * NONEXISTENT_SPRING_FORWARD (e.g. Cairo 2026-04-24 00:15 when clocks
//        jump 00:00 -> 01:00)
//      * AMBIGUOUS_FALL_BACK (e.g. Cairo October last Thursday 23:30 repeated
//        across +03:00 and +02:00)
//  - Resolving business date given a configurable `businessDayBoundaryLocal`
//    (e.g. "04:00" for hospital night operations or "00:00" standard).
// =============================================================================

export interface ParsedLocalTimestamp {
  utc: Date;
  qualityFlags: string[];
  normalizedLocal: string;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function utcToLocalParts(utc: Date, timeZone: string): LocalParts {
  const parts = getPartsFormatter(timeZone).formatToParts(utc);
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = Number(p.value);
  }
  return {
    year: map.year!,
    month: map.month!,
    day: map.day!,
    hour: map.hour === 24 ? 0 : map.hour!,
    minute: map.minute!,
    second: map.second!,
  };
}

export function formatLocalDate(parts: Pick<LocalParts, "year" | "month" | "day">): string {
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function formatLocalDateTime(parts: LocalParts): string {
  return `${formatLocalDate(parts)}T${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}:${String(parts.second).padStart(2, "0")}`;
}

function getOffsetMsAtInstant(utcMs: number, timeZone: string): number {
  const p = utcToLocalParts(new Date(utcMs), timeZone);
  const asUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const roundedUtc = Math.floor(utcMs / 1000) * 1000;
  return asUtcMs - roundedUtc;
}

/**
 * Parses an ISO-like or biometric timestamp string (`YYYY-MM-DD HH:mm:ss`,
 * `YYYY/MM/DD HH:mm`, ISO with offset, etc.) in `timeZone` into UTC and flags
 * DST spring-forward gaps or fall-back ambiguities.
 */
export function parseSourceTimestamp(
  raw: string,
  timeZone: string,
): ParsedLocalTimestamp {
  const trimmed = raw.trim();
  // Explicit UTC or explicit numeric offset
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error(`Invalid timestamp: ${raw}`);
    }
    const lp = utcToLocalParts(parsed, timeZone);
    return {
      utc: parsed,
      qualityFlags: [],
      normalizedLocal: formatLocalDateTime(lp),
    };
  }

  const m =
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(
      trimmed,
    );
  if (!m) {
    throw new Error(`Unsupported timestamp format: ${raw}`);
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    throw new Error(`Out-of-range calendar components in timestamp: ${raw}`);
  }

  // Validate calendar day (e.g. reject 2026-02-30)
  const probeDate = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    probeDate.getUTCFullYear() !== year ||
    probeDate.getUTCMonth() !== month - 1 ||
    probeDate.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${raw}`);
  }

  const wallMs = probeDate.getTime();
  // Probe offsets 6 hours before and 6 hours after to detect DST transitions
  const offBefore = getOffsetMsAtInstant(wallMs - 6 * 3600_000, timeZone);
  const offAfter = getOffsetMsAtInstant(wallMs + 6 * 3600_000, timeZone);

  const candidateBefore = wallMs - offBefore;
  const candidateAfter = wallMs - offAfter;

  const partsBefore = utcToLocalParts(new Date(candidateBefore), timeZone);
  const partsAfter = utcToLocalParts(new Date(candidateAfter), timeZone);

  const matches = (p: LocalParts) =>
    p.year === year &&
    p.month === month &&
    p.day === day &&
    p.hour === hour &&
    p.minute === minute &&
    p.second === second;

  const matchBefore = matches(partsBefore);
  const matchAfter = matches(partsAfter);
  const qualityFlags: string[] = [];

  if (matchBefore && matchAfter && candidateBefore !== candidateAfter) {
    // Fall-back overlap: wall time occurred twice. Prefer first occurrence (DST)
    // and flag AMBIGUOUS_DST_FALLBACK so engine/reviewer has full visibility.
    qualityFlags.push("AMBIGUOUS_DST_FALLBACK");
    const chosen = Math.min(candidateBefore, candidateAfter);
    return {
      utc: new Date(chosen),
      qualityFlags,
      normalizedLocal: formatLocalDateTime(
        utcToLocalParts(new Date(chosen), timeZone),
      ),
    };
  }

  if (matchBefore) {
    return {
      utc: new Date(candidateBefore),
      qualityFlags,
      normalizedLocal: formatLocalDateTime(partsBefore),
    };
  }
  if (matchAfter) {
    return {
      utc: new Date(candidateAfter),
      qualityFlags,
      normalizedLocal: formatLocalDateTime(partsAfter),
    };
  }

  // Non-existent wall time during spring-forward gap: advance to post-transition
  // instant and flag NONEXISTENT_DST_GAP.
  qualityFlags.push("NONEXISTENT_DST_GAP");
  const shifted = new Date(candidateAfter);
  return {
    utc: shifted,
    qualityFlags,
    normalizedLocal: formatLocalDateTime(utcToLocalParts(shifted, timeZone)),
  };
}

export function parseHhMmToSeconds(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) throw new Error(`Invalid HH:mm time: ${hhmm}`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60;
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return formatLocalDate({
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  });
}

export function enumerateDatesInclusive(fromYmd: string, toYmd: string): string[] {
  const out: string[] = [];
  let cur = fromYmd;
  let guard = 0;
  while (cur <= toYmd && guard < 4000) {
    out.push(cur);
    cur = addDaysYmd(cur, 1);
    guard += 1;
  }
  return out;
}

export function dayOfWeekForYmd(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

/**
 * Resolves the business date (YYYY-MM-DD) for an occurrence instant given
 * `timeZone` and `businessDayBoundaryLocal` (e.g. "04:00" => 02:30 belongs to
 * previous business date).
 */
export function resolveBusinessDate(
  utc: Date,
  timeZone: string,
  businessDayBoundaryLocal = "00:00",
): string {
  const lp = utcToLocalParts(utc, timeZone);
  const dateYmd = formatLocalDate(lp);
  const boundarySec = parseHhMmToSeconds(businessDayBoundaryLocal);
  const localSec = lp.hour * 3600 + lp.minute * 60 + lp.second;
  if (boundarySec > 0 && localSec < boundarySec) {
    return addDaysYmd(dateYmd, -1);
  }
  return dateYmd;
}

/**
 * Resolves local `YYYY-MM-DD` + `HH:mm` into an exact UTC Date (DST-aware).
 */
export function localDateAndHhMmToUtc(
  ymd: string,
  hhmm: string,
  timeZone: string,
): Date {
  return parseSourceTimestamp(`${ymd} ${hhmm}:00`, timeZone).utc;
}

/**
 * §19 Half-open UTC interval `[startUtc, endUtc)` for a single local attendance
 * date `[local start of day, local start of following day)` in `timeZone`,
 * accurately handling 23h spring-forward and 25h fall-back DST transitions.
 */
export function localDateToHalfOpenUtc(
  ymd: string,
  timeZone: string,
  businessDayBoundaryLocal = "00:00",
): { startUtc: Date; endUtc: Date } {
  const startUtc = localDateAndHhMmToUtc(ymd, businessDayBoundaryLocal, timeZone);
  const nextYmd = addDaysYmd(ymd, 1);
  const endUtc = localDateAndHhMmToUtc(nextYmd, businessDayBoundaryLocal, timeZone);
  return { startUtc, endUtc };
}

/**
 * §19 Half-open UTC interval `[startUtc, endUtc)` for an inclusive local date
 * range `[fromYmd .. toYmd]` -> `[local start of fromYmd, local start of toYmd + 1 day)`.
 */
export function localDateRangeToHalfOpenUtc(
  fromYmd: string,
  toYmd: string,
  timeZone: string,
  businessDayBoundaryLocal = "00:00",
): { startUtc: Date; endUtc: Date } {
  const startUtc = localDateAndHhMmToUtc(
    fromYmd,
    businessDayBoundaryLocal,
    timeZone,
  );
  const afterToYmd = addDaysYmd(toYmd, 1);
  const endUtc = localDateAndHhMmToUtc(
    afterToYmd,
    businessDayBoundaryLocal,
    timeZone,
  );
  return { startUtc, endUtc };
}
