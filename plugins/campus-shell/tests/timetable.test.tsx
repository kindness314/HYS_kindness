import type { ScheduleEffectiveSnapshot, ScheduleEntry } from "@orahako/sdk"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Timetable } from "../src/timetable"

const recurring: ScheduleEntry = {
  id: "course/日期?%#", sourceId: "schedule", sourcePluginId: "test",
  category: "course", title: "第二周课程", weekDay: 2, weekList: [2],
  sections: { startSection: 3, endSection: 4 }, location: "教学地点",
}
const dated: ScheduleEntry = {
  ...recurring, id: "dated", title: "下一学期课程", date: "2027-03-01",
}
const schedule: ScheduleEffectiveSnapshot = {
  entries: [], allEntries: [recurring, dated], sources: [],
  calendar: {
    semester: "2026-2027-1", currentWeek: 2, totalWeeks: 20,
    termStartDate: "2026-09-01", timeZone: "Asia/Shanghai",
    periods: [
      { section: 3, startTime: "09:50", endTime: "10:35" },
      { section: 4, startTime: "10:45", endTime: "11:30" },
    ],
  },
}
const move = () => {}

afterEach(() => vi.useRealTimers())

describe("campus timetable", () => {
  it("keeps a concretely dated course out of a matching relative week in another term", () => {
    vi.setSystemTime(new Date("2026-09-07T16:30:00Z"))
    const markup = renderToStaticMarkup(<Timetable schedule={schedule} screen="timetable" move={move} />)
    expect(markup).toContain(recurring.title)
    expect(markup).toMatch(/aria-current="date"[^>]*><span>周二<\/span><time datetime="2026-09-08"/i)
    expect(markup).not.toContain(dated.title)
    expect(markup).toContain("3/1–3/7")
  })

  it("opens encoded course ids and derives clock time from the supplied sections", () => {
    const markup = renderToStaticMarkup(<Timetable schedule={schedule} screen="course" item={encodeURIComponent(recurring.id)} move={move} />)
    expect(markup).toContain(recurring.title)
    expect(markup).toContain(recurring.location)
    expect(markup).toContain("09:50–11:30")
    expect(markup).toContain("星期二")
  })

  it("uses the date's actual weekday when a dated occurrence also has relative fields", () => {
    const markup = renderToStaticMarkup(<Timetable schedule={schedule} screen="course" item={dated.id} move={move} />)
    expect(markup).toMatch(/datetime="2027-03-01"/i)
    expect(markup).toContain("星期一")
    expect(markup).not.toContain("星期二")
  })

  it("shows an unrestricted recurring course with an empty week list", () => {
    vi.setSystemTime(new Date("2026-09-07T16:30:00Z"))
    const unrestricted = { ...recurring, weekList: [] }
    const markup = renderToStaticMarkup(<Timetable schedule={{ ...schedule, allEntries: [unrestricted] }} screen="timetable" move={move} />)
    expect(markup).toContain(recurring.title)
  })

  it("uses the course occurrence supplied by the teaching agenda despite the selected timetable week", () => {
    vi.setSystemTime(new Date("2026-09-07T16:30:00Z"))
    const markup = renderToStaticMarkup(<Timetable schedule={schedule} screen="course" item={recurring.id}
      occurrenceDate="2026-09-08" selection={{ weekChoice: "week-3", view: "week" }} move={move} />)
    expect(markup).toMatch(/datetime="2026-09-08"/i)
    expect(markup).toContain("星期二")
  })

  it.each(["2026-09-01", "2026-09-09", "2026-09-31"])("rejects an occurrence outside the declared class dates: %s", (occurrenceDate) => {
    const markup = renderToStaticMarkup(<Timetable schedule={schedule} screen="course" item={recurring.id} occurrenceDate={occurrenceDate} move={move} />)
    expect(markup).toContain("课程详情暂不可用")
    expect(markup).not.toContain(recurring.title)
  })

  it("opens legacy route-decoded IDs without assigning a guessed date to recurring classes", () => {
    vi.setSystemTime(new Date("2026-09-07T16:30:00Z"))
    const markup = renderToStaticMarkup(<Timetable schedule={schedule} screen="course" item={recurring.id} move={move} />)
    expect(markup).toContain(recurring.title)
    expect(markup).not.toContain("<time")
  })

  it("formats a dated course for English while preserving its machine-readable date", () => {
    const markup = renderToStaticMarkup(<Timetable schedule={schedule} screen="course" item={dated.id} move={move} locale="en" />)
    expect(markup).toContain("<dt>Class date</dt>")
    expect(markup).toMatch(/datetime="2027-03-01">Mar 1, 2027<\/time> Monday/i)
    expect(markup).toContain("Periods 3–4")
  })
})
