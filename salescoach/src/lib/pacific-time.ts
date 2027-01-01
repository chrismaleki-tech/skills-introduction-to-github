/** Product clock. Stored instants stay UTC; people see and pick Pacific dates. */
export const PACIFIC_TIME_ZONE = "America/Los_Angeles";

type PacificParts = {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
};

function pacificParts(value: Date): PacificParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

/** YYYY-MM-DD for the Pacific calendar day that contains this instant. */
export function pacificCalendarDate(value: Date): string {
  const parts = pacificParts(value);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * UTC instant for a Pacific wall time. The offset is read back from the zone,
 * so PST and PDT, including the daylight-saving transitions, stay correct.
 */
export function pacificWallTime(ymd: string, hour: number, minute: number, second: number): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) throw new Error("Use a date in YYYY-MM-DD form.");
  const target = Date.UTC(
    Number(ymd.slice(0, 4)),
    Number(ymd.slice(5, 7)) - 1,
    Number(ymd.slice(8, 10)),
    hour,
    minute,
    second,
  );
  let utc = target + 8 * 60 * 60 * 1000;
  for (let i = 0; i < 4; i++) {
    const shown = pacificParts(new Date(utc));
    const shownMs = Date.UTC(
      Number(shown.year),
      Number(shown.month) - 1,
      Number(shown.day),
      Number(shown.hour),
      Number(shown.minute),
      Number(shown.second),
    );
    const delta = target - shownMs;
    if (delta === 0) return new Date(utc);
    utc += delta;
  }
  return new Date(utc);
}

export function startOfPacificDay(ymd: string): Date {
  return pacificWallTime(ymd, 0, 0, 0);
}

/** Last second of the Pacific calendar day. Access remains valid through that date. */
export function endOfPacificDay(ymd: string): Date {
  return pacificWallTime(ymd, 23, 59, 59);
}

function shiftCalendarDate(ymd: string, days: number): string {
  const shifted = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)) + days));
  return shifted.toISOString().slice(0, 10);
}

function pacificWeekday(value: Date): number {
  const label = new Intl.DateTimeFormat("en-US", { timeZone: PACIFIC_TIME_ZONE, weekday: "short" }).format(value);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(label);
}

/** Pacific midnight at the start of the calendar month containing `value`. */
export function pacificMonthStart(value: Date): Date {
  const ymd = pacificCalendarDate(value);
  return startOfPacificDay(`${ymd.slice(0, 7)}-01`);
}

export function pacificPrevMonthStart(value: Date): Date {
  const ymd = pacificCalendarDate(value);
  const year = Number(ymd.slice(0, 4));
  const month = Number(ymd.slice(5, 7));
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  return startOfPacificDay(`${prevYear}-${String(prevMonth).padStart(2, "0")}-01`);
}

/** Pacific midnight `days` calendar days after the Pacific date containing `value`. */
export function pacificCalendarDaysFrom(value: Date, days: number): Date {
  return startOfPacificDay(shiftCalendarDate(pacificCalendarDate(value), days));
}

/** Pacific midnight on the Monday of the week containing `value`. */
export function pacificWeekMonday(value: Date): Date {
  const offset = (pacificWeekday(value) + 6) % 7;
  return startOfPacificDay(shiftCalendarDate(pacificCalendarDate(value), -offset));
}

export function pacificDayOfMonth(value: Date): number {
  return Number(pacificCalendarDate(value).slice(8, 10));
}

export function pacificDaysInMonth(value: Date): number {
  return pacificDayOfMonth(new Date(pacificMonthWindow(value).end.getTime() - 1000));
}

/** Pacific calendar month containing `now`. End is the next month's Pacific midnight. */
export function pacificMonthWindow(now: Date): { start: Date; end: Date } {
  const ymd = pacificCalendarDate(now);
  const year = Number(ymd.slice(0, 4));
  const month = Number(ymd.slice(5, 7));
  const start = startOfPacificDay(`${year}-${String(month).padStart(2, "0")}-01`);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const end = startOfPacificDay(`${nextYear}-${String(nextMonth).padStart(2, "0")}-01`);
  return { start, end };
}

export function formatPacificDate(
  value: Date | string | number,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
): string {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: PACIFIC_TIME_ZONE }).format(new Date(value));
}

/**
 * Assignment due dates used to be stored as UTC midnight of the chosen day.
 * New due dates are the end of that Pacific day. Either way, the assignment
 * stays open through the Pacific date the manager picked.
 */
export function assignmentDueAt(value: Date): Date {
  if (
    value.getUTCHours() === 0 &&
    value.getUTCMinutes() === 0 &&
    value.getUTCSeconds() === 0 &&
    value.getUTCMilliseconds() === 0
  ) {
    return endOfPacificDay(value.toISOString().slice(0, 10));
  }
  return value;
}

export function formatPacificDateTime(
  value: Date | string | number,
  options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  },
): string {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: PACIFIC_TIME_ZONE }).format(new Date(value));
}
