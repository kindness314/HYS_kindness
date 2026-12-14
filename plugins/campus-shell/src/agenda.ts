import type { ScheduleCalendarContext, ScheduleEffectiveSnapshot, ScheduleEntry } from "@orahako/sdk"

export const dayMs = 86_400_000
const upcomingLimit = 12

export function dayNumber(date: string | undefined) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined
  const timestamp = Date.parse(`${date}T00:00:00Z`)
  const day = timestamp / dayMs
  return Number.isFinite(day) && isoDate(day) === date ? day : undefined
}

export function isoDate(day: number) {
  return new Date(day * dayMs).toISOString().slice(0, 10)
}

export function weekday(day: number) {
  return ((day + 3) % 7 + 7) % 7
}

export function academicFirstMonday(
  calendar: (ScheduleCalendarContext & { readonly currentWeekStartDate?: string }) | undefined,
) {
  const start = dayNumber(calendar?.termStartDate)
  if (start !== undefined) return start - weekday(start)
  const week = calendar?.currentWeek ?? 0
  const anchor = dayNumber(calendar?.currentWeekStartDate)
  if (anchor !== undefined && weekday(anchor) === 0 && Number.isSafeInteger(week) && week > 0) {
    return anchor - (week - 1) * 7
  }
}

export function scheduleClock(now: Date, timeZone: string) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(now)
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now)
  return { date, minute: clockMinute(clock) }
}

function clockMinute(clock: string) {
  const [hour, minute] = clock.split(":").map(Number)
  return hour * 60 + minute
}

export function scheduleSectionClock(entry: ScheduleEntry, calendar: ScheduleCalendarContext | undefined) {
  if (!entry.sections || !calendar) return undefined
  const { startSection, endSection } = entry.sections
  const start = calendar.periods.find(({ section }) => section === startSection)
  const end = startSection === endSection ? start : calendar.periods.find(({ section }) => section === endSection)
  return { start: start?.startTime, end: end?.endTime }
}

export function examSeatNumber(entry: ScheduleEntry) {
  const seat = entry.metadata?.seatNumber
  return entry.category === "exam" && (typeof seat === "number" || (typeof seat === "string" && seat.trim())) ? seat : undefined
}

function examMetadataMinute(entry: ScheduleEntry, field: "startMinute" | "endMinute") {
  const minute = entry.metadata?.[field]
  return entry.category === "exam" && !entry.time && typeof minute === "number"
    && Number.isInteger(minute) && minute >= 0 && minute < 24 * 60 ? minute : undefined
}

export function examStartMinute(entry: ScheduleEntry) {
  return examMetadataMinute(entry, "startMinute")
}

export function examEndClock(entry: ScheduleEntry) {
  const minute = examMetadataMinute(entry, "endMinute")
  const date = entry.metadata?.endDate
  if (minute !== undefined && typeof date === "string" && dayNumber(date) !== undefined) return { date, minute }
}

export function isUpcomingDatedEntry(entry: ScheduleEntry, date: string, minute: number, calendar: ScheduleCalendarContext | undefined) {
  const end = examEndClock(entry)
  const endDate = end?.date ?? entry.date
  return endDate !== undefined && (endDate > date || (endDate === date && (end?.minute ?? scheduleEntryEndMinute(entry, calendar)) > minute))
}

export function scheduleEntryEndMinute(entry: ScheduleEntry, calendar: ScheduleCalendarContext | undefined) {
  if (entry.time) return entry.time.endMinute
  const examEnd = examEndClock(entry)
  if (examEnd) return examEnd.minute
  const end = scheduleSectionClock(entry, calendar)?.end
  return end ? clockMinute(end) : 24 * 60
}

function isRecurringEvent(entry: ScheduleEntry): entry is ScheduleEntry & { category: "personal" | "custom" } {
  return entry.category === "personal" || entry.category === "custom"
}

function weeklyOccurrenceAllowed(entry: ScheduleEntry, day: number, firstMonday: number | undefined) {
  if (weekday(day) + 1 !== entry.weekDay) return false
  if (!entry.weekList?.length) return true
  if (firstMonday === undefined) return false
  const week = Math.floor((day - firstMonday) / 7) + 1
  return week >= 1 && entry.weekList.includes(week)
}

export function courseOccurrenceAllowed(entry: ScheduleEntry, day: number, firstMonday: number | undefined) {
  if (entry.category !== "course") return false
  return entry.date ? dayNumber(entry.date) === day : weeklyOccurrenceAllowed(entry, day, firstMonday)
}

export function scheduleEntryOccurrence(schedule: ScheduleEffectiveSnapshot | undefined, id: string | undefined, date?: string) {
  const entry = schedule?.allEntries.find((candidate) => candidate.id === id)
  if (!entry || !date) return entry
  const day = dayNumber(date)
  if (day === undefined) return undefined
  if (entry.date) return entry.date === date ? entry : undefined
  const firstMonday = academicFirstMonday(schedule?.calendar)
  const allowed = entry.category === "course" ? courseOccurrenceAllowed(entry, day, firstMonday)
    : isRecurringEvent(entry) && weeklyOccurrenceAllowed(entry, day, firstMonday)
  return allowed ? { ...entry, date } : undefined
}

export function upcomingScheduleEntries(schedule: ScheduleEffectiveSnapshot | undefined, now = new Date()): ScheduleEntry[] {
  if (!schedule) return []
  const { calendar } = schedule
  const { date, minute } = scheduleClock(now, calendar?.timeZone ?? "Asia/Shanghai")
  const today = dayNumber(date)!
  const monday = today - weekday(today)
  const firstMonday = academicFirstMonday(calendar)
  const upcoming: { entry: ScheduleEntry; day: number; start: number }[] = []

  for (const entry of schedule.allEntries) {
    if (entry.category === "course") continue
    const sectionClock = entry.time ? undefined : scheduleSectionClock(entry, calendar)
    const start = entry.time?.startMinute ?? examStartMinute(entry) ?? (sectionClock?.start ? clockMinute(sectionClock.start) : 0)
    const end = entry.time?.endMinute ?? (sectionClock?.end ? clockMinute(sectionClock.end) : 24 * 60)
    const firstUpcomingDay = end <= minute ? today + 1 : today
    if (entry.date) {
      const day = dayNumber(entry.date)
      if (day !== undefined && isUpcomingDatedEntry(entry, date, minute, calendar)) upcoming.push({ entry, day, start })
      continue
    }
    if (!isRecurringEvent(entry) || !Number.isInteger(entry.weekDay) || entry.weekDay < 1 || entry.weekDay > 7) continue
    if (entry.weekList?.length) {
      if (firstMonday === undefined) continue
      const weeks = [...new Set(entry.weekList)].sort((a, b) => a - b)
      let count = 0
      for (const week of weeks) {
        if (!Number.isInteger(week) || week < 1) continue
        const day = firstMonday + (week - 1) * 7 + entry.weekDay - 1
        if (day < firstUpcomingDay) continue
        upcoming.push({ entry, day, start })
        if (++count === upcomingLimit) break
      }
    } else {
      const thisWeekDay = monday + entry.weekDay - 1
      const first = thisWeekDay >= firstUpcomingDay ? thisWeekDay : thisWeekDay + 7
      for (let index = 0; index < upcomingLimit; index++) {
        upcoming.push({ entry, day: first + index * 7, start })
      }
    }
  }

  return upcoming.sort((a, b) => a.day - b.day || a.start - b.start)
    .slice(0, upcomingLimit).map(({ entry, day }) => entry.date ? entry : { ...entry, date: isoDate(day) })
}

export function nextScheduleRefreshMinute(entries: readonly ScheduleEntry[], calendar: ScheduleCalendarContext | undefined, today: string) {
  let next = 24 * 60
  for (const entry of entries) {
    const end = examEndClock(entry)
    if ((end?.date ?? entry.date) !== today) continue
    next = Math.min(next, end?.minute ?? scheduleEntryEndMinute(entry, calendar))
  }
  return next
}

export function watchScheduleClock(timeZone: string, asOf: Date, refreshMinute: number, refresh: () => void) {
  const initial = scheduleClock(asOf, timeZone)
  let previousMinute = initial.minute
  let previousWallTime = asOf.getTime()
  let previousMonotonicTime = performance.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  function check() {
    const now = new Date()
    const current = scheduleClock(now, timeZone)
    const wallTime = now.getTime()
    const monotonicTime = performance.now()
    const clockAdjusted = Math.abs((wallTime - previousWallTime) - (monotonicTime - previousMonotonicTime)) >= 1_000
    if (current.date !== initial.date || current.minute < previousMinute || current.minute >= refreshMinute || clockAdjusted) {
      refresh()
      return
    }
    previousMinute = current.minute
    previousWallTime = wallTime
    previousMonotonicTime = monotonicTime
    // Recheck the clock at each minute boundary to catch offset and clock changes.
    timer = setTimeout(check, 60_000 - (wallTime % 60_000))
  }
  function onVisibilityChange() {
    if (document.visibilityState === "visible") refresh()
  }
  window.addEventListener("focus", refresh)
  window.addEventListener("pageshow", refresh)
  document.addEventListener("visibilitychange", onVisibilityChange)
  check()
  return () => {
    clearTimeout(timer)
    window.removeEventListener("focus", refresh)
    window.removeEventListener("pageshow", refresh)
    document.removeEventListener("visibilitychange", onVisibilityChange)
  }
}
