import type { ScheduleEffectiveSnapshot, ScheduleEntry } from "@orahako/sdk"
import { describe, expect, it, vi } from "vitest"
import { scheduleEntryOccurrence, upcomingScheduleEntries, nextScheduleRefreshMinute, watchScheduleClock } from "../src/agenda"
import { announcementText } from "../src/announcement-text"
import { formatScheduleEntryTime } from "../src/teaching"
import { campusTranslators } from "../src/dictionary"

const personal: ScheduleEntry = {
  id: "custom:practice", sourceId: "personal", sourcePluginId: "schedule",
  category: "personal", title: "练琴", weekDay: 2,
  time: { startMinute: 600, endMinute: 660 }, location: "琴房",
}
const now = new Date("2026-09-08T03:00:00Z")
function schedule(...allEntries: ScheduleEntry[]): ScheduleEffectiveSnapshot {
  return { allEntries, entries: [], sources: [], calendar: {
    termStartDate: "2026-09-01", currentWeek: 2, timeZone: "Asia/Shanghai",
    periods: [{ section: 1, startTime: "09:00", endTime: "09:45" }],
  } }
}

describe("campus upcoming agenda", () => {
  it("skips an ended weekly occurrence and fills only the upcoming list limit", () => {
    const upcoming = upcomingScheduleEntries(schedule({ ...personal, weekList: [] }), now)
    expect(upcoming).toHaveLength(12)
    expect(upcoming[0]?.date).toBe("2026-09-15")
    expect(upcoming.at(-1)?.date).toBe("2026-12-01")
  })

  it("expands only the scheduled academic weeks and interleaves dated events", () => {
    const restricted = { ...personal, weekList: [5, 2, 3, 3] }
    const exam = { ...personal, id: "exam", category: "exam", date: "2026-09-10" } as const
    const expired = { ...personal, id: "past", date: "2026-09-08", time: undefined,
      sections: { startSection: 1, endSection: 1 } }
    const upcoming = upcomingScheduleEntries(schedule(restricted, exam, expired), now)
    expect(upcoming.map(({ id, date }) => [id, date])).toEqual([
      ["exam", "2026-09-10"], ["custom:practice", "2026-09-15"], ["custom:practice", "2026-09-29"],
    ])
  })

  it("rebuilds the clicked date from the series while preserving the underlying event details", () => {
    const snapshot = schedule(personal)
    expect(scheduleEntryOccurrence(snapshot, personal.id, "2026-09-15")).toEqual({ ...personal, date: "2026-09-15" })
    expect(scheduleEntryOccurrence(snapshot, personal.id, "2026-09-22")).toEqual({ ...personal, date: "2026-09-22" })
    expect(scheduleEntryOccurrence(snapshot, personal.id, "2026-09-16")).toBeUndefined()
    expect(scheduleEntryOccurrence(snapshot, personal.id)).toBe(personal)
  })

  it("validates the clicked academic week using the same calendar as the list", () => {
    const snapshot = schedule({ ...personal, weekList: [2, 4] })
    expect(scheduleEntryOccurrence(snapshot, personal.id, "2026-09-15")).toBeUndefined()
    expect(scheduleEntryOccurrence(snapshot, personal.id, "2026-09-22")?.date).toBe("2026-09-22")
    const currentWeekOnly = { ...snapshot, calendar: { ...snapshot.calendar!, termStartDate: undefined } }
    expect(scheduleEntryOccurrence(currentWeekOnly, personal.id, "2026-09-22")).toBeUndefined()
    expect(upcomingScheduleEntries(currentWeekOnly, now)).toEqual([])
    expect(scheduleEntryOccurrence({ ...snapshot, calendar: undefined }, personal.id, "2026-09-22")).toBeUndefined()
  })

  it("keeps cached teaching weeks anchored as the clock crosses into another week", () => {
    const snapshot = schedule({ ...personal, weekList: [2, 4] })
    const calendar = { ...snapshot.calendar!, termStartDate: undefined, currentWeekStartDate: "2026-09-07" }
    const cached = { ...snapshot, calendar }
    const nextWeek = new Date("2026-09-14T02:00:00Z")
    expect(upcomingScheduleEntries(cached, nextWeek).map(({ date }) => date)).toEqual(["2026-09-22"])
    const invalid = { ...cached, calendar: { ...calendar, currentWeekStartDate: "2026-09-08" } }
    expect(upcomingScheduleEntries(invalid, nextWeek)).toEqual([])
    expect(scheduleEntryOccurrence(cached, personal.id, "2026-09-15")).toBeUndefined()
    const explicitTerm = { ...snapshot, calendar: { ...calendar, termStartDate: "2026-09-08" } }
    expect(upcomingScheduleEntries(explicitTerm, nextWeek).map(({ date }) => date)).toEqual(["2026-09-15", "2026-09-29"])
  })

  it("rejects rollover and unrelated weekdays for date-bound course details", () => {
    const course = { ...personal, category: "course", weekList: [2] } as const
    const snapshot = schedule(course)
    expect(scheduleEntryOccurrence(snapshot, course.id, "2026-09-08")?.date).toBe("2026-09-08")
    expect(scheduleEntryOccurrence(snapshot, course.id, "2026-09-15")).toBeUndefined()
    expect(scheduleEntryOccurrence(snapshot, course.id, "2026-09-09")).toBeUndefined()
    const moved = schedule({ ...course, date: "2026-09-09" })
    expect(scheduleEntryOccurrence(moved, course.id, "2026-09-09")?.date).toBe("2026-09-09")
    expect(scheduleEntryOccurrence(moved, course.id, "2026-09-08")).toBeUndefined()
  })

  it("makes host announcement lists, emphasis, and links readable as text", () => {
    expect(announcementText("## 选课通知\n\n- **本周截止**\n- [查看说明](https://example.test/schedule_(fall))\n1. __核对时间__"))
      .toBe("选课通知\n\n• 本周截止\n• 查看说明 (https://example.test/schedule_(fall))\n1. 核对时间")
    expect(announcementText("[内部标题](#label) ![附件](https://example.test/image.png)")).toBe("内部标题 附件")
  })

  it("uses the first and last section clocks in notification details", () => {
    const snapshot = schedule()
    const calendar = { ...snapshot.calendar!, periods: [...snapshot.calendar!.periods,
      { section: 2, startTime: "10:00", endTime: "10:45" }] }
    const entry = { ...personal, time: undefined, sections: { startSection: 1, endSection: 2 } }
    const t = campusTranslators.zh
    expect(formatScheduleEntryTime(entry, t, calendar)).toBe("09:00–10:45")
    expect(formatScheduleEntryTime(entry, t, snapshot.calendar)).toBe(formatScheduleEntryTime(entry, t))
  })

  it("keeps an overnight exam until its actual next-day end", () => {
    const exam = { ...personal, category: "exam" as const, date: "2026-09-08", time: undefined,
      metadata: { startMinute: 1380, endDate: "2026-09-09", endMinute: 75 } }
    const snapshot = schedule(exam)
    const before = new Date("2026-09-08T17:14:59Z")
    const cutoff = new Date("2026-09-08T17:15:00Z")
    expect(upcomingScheduleEntries(snapshot, before)).toEqual([exam])
    expect(nextScheduleRefreshMinute([exam], snapshot.calendar, "2026-09-09")).toBe(75)
    expect(upcomingScheduleEntries(snapshot, cutoff)).toEqual([])
    expect(formatScheduleEntryTime(exam, campusTranslators.zh, snapshot.calendar)).toBe("23:00–2026-09-09 01:15")
    expect(formatScheduleEntryTime({ ...exam, metadata: { endDate: exam.date, endMinute: 600 } }, campusTranslators.zh))
      .toBe("开始时间待定 · 10:00 结束")
  })

  it("removes an ended section-based notice and schedules the next expiry or local midnight", () => {
    const sectionEvent = { ...personal, id: "section", date: "2026-09-08", time: undefined,
      sections: { startSection: 1, endSection: 1 } }
    const snapshot = schedule(sectionEvent, personal)
    const before = new Date("2026-09-08T01:44:59.999Z")
    const end = new Date("2026-09-08T01:45:00Z")
    expect(nextScheduleRefreshMinute(upcomingScheduleEntries(snapshot, before), snapshot.calendar, "2026-09-08")).toBe(585)
    const remaining = upcomingScheduleEntries(snapshot, end)
    expect(remaining.some(({ id }) => id === "section")).toBe(false)
    expect(nextScheduleRefreshMinute(remaining, snapshot.calendar, "2026-09-08")).toBe(660)
    expect(nextScheduleRefreshMinute(remaining, snapshot.calendar, "2026-09-09")).toBe(1440)
  })

  it("refreshes at notice expiry, campus midnight, and foreground recovery", () => {
    vi.useFakeTimers()
    const windowTarget = new EventTarget()
    const documentTarget = Object.assign(new EventTarget(), { visibilityState: "hidden" })
    vi.stubGlobal("window", windowTarget)
    vi.stubGlobal("document", documentTarget)
    try {
      const snapshot = schedule(personal)
      const beforeExpiry = new Date("2026-09-08T02:58:00.000Z")
      vi.setSystemTime(beforeExpiry)
      let entries = upcomingScheduleEntries(snapshot, beforeExpiry)
      const stopAtExpiry = watchScheduleClock("Asia/Shanghai", beforeExpiry, 660, () => {
        entries = upcomingScheduleEntries(snapshot)
      })
      vi.advanceTimersByTime(119_999)
      expect(entries[0]?.date).toBe("2026-09-08")
      vi.advanceTimersByTime(1)
      expect(entries[0]?.date).toBe("2026-09-15")
      stopAtExpiry()

      const beforeMidnight = new Date("2026-09-08T15:59:59.900Z")
      vi.setSystemTime(beforeMidnight)
      const refresh = vi.fn()
      const stop = watchScheduleClock("Asia/Shanghai", beforeMidnight, 1440, refresh)
      vi.advanceTimersByTime(99)
      expect(refresh).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(refresh).toHaveBeenCalledTimes(1)
      stop()

      const stopAfterResume = watchScheduleClock("Asia/Shanghai", new Date(), 1440, refresh)
      vi.setSystemTime(new Date("2026-09-10T02:00:00Z"))
      documentTarget.dispatchEvent(new Event("visibilitychange"))
      expect(refresh).toHaveBeenCalledTimes(1)
      documentTarget.visibilityState = "visible"
      documentTarget.dispatchEvent(new Event("visibilitychange"))
      expect(refresh).toHaveBeenCalledTimes(2)
      stopAfterResume()
      windowTarget.dispatchEvent(new Event("focus"))
      expect(refresh).toHaveBeenCalledTimes(2)
      const clockChange = vi.fn()
      const stopAtAdjustment = watchScheduleClock("Asia/Shanghai", new Date(), 1440, clockChange)
      vi.setSystemTime(new Date("2026-09-10T03:00:00Z"))
      vi.advanceTimersByTime(60_000)
      expect(clockChange).toHaveBeenCalledTimes(1)
      stopAtAdjustment()
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
})
