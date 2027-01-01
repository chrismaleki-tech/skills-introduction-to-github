import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assignmentDueAt,
  endOfPacificDay,
  formatPacificDate,
  formatPacificDateTime,
  pacificCalendarDate,
  pacificCalendarDaysFrom,
  pacificDayOfMonth,
  pacificDaysInMonth,
  pacificMonthStart,
  pacificMonthWindow,
  pacificWeekMonday,
  startOfPacificDay,
} from "../pacific-time";

describe("Pacific time", () => {
  it("shows a UTC morning instant on the previous Pacific evening", () => {
    const created = new Date("2027-01-01T07:06:00.000Z");
    assert.equal(pacificCalendarDate(created), "2026-12-31");
    assert.equal(
      formatPacificDateTime(created, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      }),
      "Dec 31, 2026, 11:06 PM PST",
    );
  });

  it("uses PDT after daylight saving starts", () => {
    const summer = new Date("2026-07-01T07:06:00.000Z");
    assert.match(formatPacificDateTime(summer), /12:06 AM PDT/);
    assert.equal(pacificCalendarDate(summer), "2026-07-01");
  });

  it("ends a selected Pacific date at 11:59:59 PM Pacific", () => {
    assert.equal(endOfPacificDay("2026-12-01").toISOString(), "2026-12-02T07:59:59.000Z");
    assert.equal(endOfPacificDay("2026-07-01").toISOString(), "2026-07-02T06:59:59.000Z");
    assert.equal(startOfPacificDay("2026-03-08").toISOString(), "2026-03-08T08:00:00.000Z");
    assert.equal(startOfPacificDay("2026-11-01").toISOString(), "2026-11-01T07:00:00.000Z");
  });

  it("starts the usage month at Pacific midnight", () => {
    const window = pacificMonthWindow(new Date("2027-01-01T07:06:00.000Z"));
    assert.equal(window.start.toISOString(), "2026-12-01T08:00:00.000Z");
    assert.equal(window.end.toISOString(), "2027-01-01T08:00:00.000Z");
    assert.equal(formatPacificDate(window.start, { month: "short", day: "numeric", year: "numeric" }), "Dec 1, 2026");
    assert.equal(pacificMonthStart(new Date("2027-01-01T07:06:00.000Z")).toISOString(), "2026-12-01T08:00:00.000Z");
    assert.equal(pacificDayOfMonth(new Date("2027-01-01T07:06:00.000Z")), 31);
    assert.equal(pacificDaysInMonth(new Date("2027-01-01T07:06:00.000Z")), 31);
  });

  it("starts the dashboard week on Pacific Monday", () => {
    // 2027-01-01 07:06 UTC is Thursday evening, Dec 31, in Pacific.
    assert.equal(pacificWeekMonday(new Date("2027-01-01T07:06:00.000Z")).toISOString(), "2026-12-28T08:00:00.000Z");
  });

  it("keeps week boundaries on Pacific Monday across daylight saving", () => {
    const mondayAfterFallback = pacificWeekMonday(new Date("2026-11-04T20:00:00.000Z"));
    assert.equal(mondayAfterFallback.toISOString(), "2026-11-02T08:00:00.000Z");
    assert.equal(pacificCalendarDaysFrom(mondayAfterFallback, -7).toISOString(), "2026-10-26T07:00:00.000Z");
    assert.equal(formatPacificDate(pacificCalendarDaysFrom(mondayAfterFallback, -7), { month: "short", day: "numeric" }), "Oct 26");

    const mondayAfterSpring = pacificWeekMonday(new Date("2026-03-11T20:00:00.000Z"));
    assert.equal(mondayAfterSpring.toISOString(), "2026-03-09T07:00:00.000Z");
    assert.equal(pacificCalendarDaysFrom(mondayAfterSpring, -7).toISOString(), "2026-03-02T08:00:00.000Z");
    assert.equal(formatPacificDate(pacificCalendarDaysFrom(mondayAfterSpring, -7), { month: "short", day: "numeric" }), "Mar 2");
  });

  it("keeps a legacy UTC-midnight due date on the day the manager picked", () => {
    const legacy = new Date("2026-12-15T00:00:00.000Z");
    assert.equal(assignmentDueAt(legacy).toISOString(), "2026-12-16T07:59:59.000Z");
    assert.equal(formatPacificDate(assignmentDueAt(legacy), { month: "short", day: "numeric" }), "Dec 15");
    const laterLegacy = new Date("2026-12-16T00:00:00.000Z");
    const earlierNew = endOfPacificDay("2026-12-15");
    assert.ok(assignmentDueAt(earlierNew).getTime() < assignmentDueAt(laterLegacy).getTime());
    assert.ok(earlierNew.getTime() > laterLegacy.getTime());
  });
});
