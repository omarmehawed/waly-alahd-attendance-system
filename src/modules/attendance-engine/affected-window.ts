import { addDaysYmd, resolveBusinessDate } from "@/shared/time/timezone";

// =============================================================================
// §09 Dynamic Affected-Window Computation (NEVER hardcoded to ±1 day!)
// -----------------------------------------------------------------------------
// Computes the exact business-date window `[dateFrom, dateTo]` affected by one
// or more newly arrived / modified punch timestamps for an employee, accounting
// for:
//  - Candidate shift windows (`earliestCheckInBeforeSec` .. `latestCheckOutAfterSec`)
//  - Maximum session duration (`maxSessionSeconds` — e.g. 24h–28h duty shifts)
//  - Organization/policy `businessDayBoundaryLocal`
//  - Neighboring open/incomplete sessions that a newly arrived late punch may
//    pair with and close!
// =============================================================================

export interface AffectedWindowContext {
  eventTimesUtc: Date[];
  timezone: string;
  businessDayBoundaryLocal: string;
  maxSessionSeconds: number;
  earliestCheckInBeforeSec: number;
  latestCheckOutAfterSec: number;
  candidateShiftDates?: string[];
  adjacentIncompleteDates?: string[];
}

export function computeAffectedBusinessDateRange(
  ctx: AffectedWindowContext,
): { dateFrom: string; dateTo: string } {
  if (ctx.eventTimesUtc.length === 0) {
    throw new Error("computeAffectedBusinessDateRange requires at least one event timestamp");
  }

  const maxSpanDays = Math.max(
    1,
    Math.ceil(
      (ctx.maxSessionSeconds +
        ctx.earliestCheckInBeforeSec +
        ctx.latestCheckOutAfterSec) /
        86_400,
    ),
  );

  let minDate: string | null = null;
  let maxDate: string | null = null;

  const consider = (ymd: string) => {
    if (!minDate || ymd < minDate) minDate = ymd;
    if (!maxDate || ymd > maxDate) maxDate = ymd;
  };

  for (const t of ctx.eventTimesUtc) {
    const bDate = resolveBusinessDate(
      t,
      ctx.timezone,
      ctx.businessDayBoundaryLocal,
    );
    consider(addDaysYmd(bDate, -maxSpanDays));
    consider(addDaysYmd(bDate, maxSpanDays));
  }

  for (const sd of ctx.candidateShiftDates ?? []) {
    consider(sd);
  }

  for (const inc of ctx.adjacentIncompleteDates ?? []) {
    consider(inc);
  }

  return {
    dateFrom: minDate!,
    dateTo: maxDate!,
  };
}
