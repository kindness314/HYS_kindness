import type { PluginLocale, ScheduleEffectiveSnapshot, ScheduleEntry, SchedulePeriodSlot } from "@orahako/sdk"
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { academicFirstMonday, courseOccurrenceAllowed, dayMs, dayNumber, isoDate, scheduleClock, watchScheduleClock, weekday } from "./agenda"
import { campusTranslators, dateLocales, type CampusTranslator } from "./dictionary"
import "./timetable.css"

export interface TimetableSelection {
  weekChoice?: string
  dayChoice?: number
  view: "week" | "day"
}

interface Props {
  schedule: ScheduleEffectiveSnapshot | undefined
  screen: "timetable" | "course"
  item?: string
  occurrenceDate?: string
  move: (screen: "timetable" | "course", item?: string, occurrenceDate?: string) => void
  locale?: PluginLocale
  t?: CampusTranslator
  openOriginal?: () => void
  selection?: TimetableSelection
  onSelect?: (selection: TimetableSelection) => void
}

type Week = { key: string; number?: number; monday?: number }
type Course = { entry: ScheduleEntry; date?: number; day: number }
type Placement = { first: number; last: number; courses: Course[] }

const days = [0, 1, 2, 3, 4, 5, 6]
const firstMonday = Date.UTC(1970, 0, 5)

function shortDate(day: number, format: Intl.DateTimeFormat) {
  return format.format(day * dayMs)
}


function minutes(clock: string) {
  const [hour, minute] = clock.split(":").map(Number)
  return hour * 60 + minute
}

function clock(minute: number) {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
}

function sectionLabel(sections: ScheduleEntry["sections"], t: CampusTranslator) {
  if (!sections) return undefined
  const { startSection, endSection } = sections
  return t(startSection === endSection ? "timetable.section" : "timetable.sectionRange", { start: startSection, end: endSection })
}

function timeLabel(entry: ScheduleEntry, periods: ReadonlyMap<number, SchedulePeriodSlot>) {
  if (entry.time) return `${clock(entry.time.startMinute)}–${clock(entry.time.endMinute)}`
  if (!entry.sections) return undefined
  const start = periods.get(entry.sections.startSection)?.startTime
  const end = periods.get(entry.sections.endSection)?.endTime
  return start && end ? `${start}–${end}` : undefined
}

function startMinute(entry: ScheduleEntry, periods: ReadonlyMap<number, SchedulePeriodSlot>) {
  if (entry.time) return entry.time.startMinute
  const period = entry.sections && periods.get(entry.sections.startSection)
  return period ? minutes(period.startTime) : undefined
}

export function compareScheduleStart(periods: ReadonlyMap<number, SchedulePeriodSlot>, first: ScheduleEntry, second: ScheduleEntry) {
  const a = startMinute(first, periods)
  const b = startMinute(second, periods)
  const aSection = first.sections?.startSection
  const bSection = second.sections?.startSection
  if (a !== undefined) return b === undefined ? -1 : a - b
  if (b !== undefined) return 1
  if (aSection !== undefined) return bSection === undefined ? -1 : aSection - bSection
  return bSection === undefined ? 0 : 1
}

function buildCalendar(schedule: ScheduleEffectiveSnapshot | undefined, today: number) {
  const calendar = schedule?.calendar
  const monday = today - weekday(today)
  const currentWeek = calendar?.currentWeek ?? 0
  const firstMonday = academicFirstMonday(calendar)
  let lastWeek = calendar?.totalWeeks ?? currentWeek
  const courses: Course[] = []
  const periods = new Map(calendar?.periods.map((period) => [period.section, period] as const))
  const sections = new Set(periods.keys())

  for (const entry of schedule?.allEntries ?? []) {
    if (entry.category !== "course") continue
    const date = dayNumber(entry.date)
    const day = date === undefined ? entry.weekDay - 1 : weekday(date)
    courses.push({ entry, date, day })
    if (date === undefined) {
      for (const week of entry.weekList ?? []) lastWeek = Math.max(lastWeek, week)
    }
    if (entry.sections) {
      for (let section = entry.sections.startSection; section <= entry.sections.endSection; section++) sections.add(section)
    }
  }

  const weeks: Week[] = []
  const datedWeeks = new Set<number>()
  for (let number = 1; number <= lastWeek; number++) {
    const academicMonday = firstMonday === undefined ? undefined : firstMonday + (number - 1) * 7
    weeks.push({ key: `week-${number}`, number, monday: academicMonday })
    if (academicMonday !== undefined) datedWeeks.add(academicMonday)
  }
  for (const { date, day } of courses) {
    if (date === undefined || datedWeeks.has(date - day)) continue
    const courseMonday = date - day
    datedWeeks.add(courseMonday)
    weeks.push({ key: `date-${courseMonday}`, monday: courseMonday })
  }
  if (weeks.length === 0) weeks.push({ key: `date-${monday}`, monday })
  weeks.sort((a, b) => (a.monday ?? -Infinity) - (b.monday ?? -Infinity) || (a.number ?? 0) - (b.number ?? 0))
  const initialWeek = weeks.find(({ monday: date }) => date === monday)
    ?? weeks.find(({ number }) => number === currentWeek)
    ?? weeks.reduce((nearest, week) => {
      if (week.monday === undefined) return nearest
      return nearest.monday === undefined || Math.abs(week.monday - monday) < Math.abs(nearest.monday - monday) ? week : nearest
    })

  return { courses, periods, sections: [...sections].sort((a, b) => a - b), weeks, initialWeek, monday, firstAcademicMonday: firstMonday }
}

function occursInWeek({ entry, date }: Course, week: Week) {
  if (date !== undefined) return week.monday !== undefined && date >= week.monday && date < week.monday + 7
  if (entry.weekList?.length) return week.number !== undefined && entry.weekList.includes(week.number)
  return true
}

function weekLabel(week: Week, t: CampusTranslator, format: Intl.DateTimeFormat) {
  if (week.number !== undefined) return t("timetable.numberedWeek", { week: week.number })
  return week.monday === undefined ? t("timetable.thisWeek") : `${shortDate(week.monday, format)}–${shortDate(week.monday + 6, format)}`
}

function spanFor(entry: ScheduleEntry, sections: number[], periods: ReadonlyMap<number, SchedulePeriodSlot>) {
  if (entry.sections) {
    return { first: sections.indexOf(entry.sections.startSection), last: sections.indexOf(entry.sections.endSection) }
  }
  const time = entry.time
  if (!time) return undefined
  let first = -1
  let last = -1
  sections.forEach((section, index) => {
    const period = periods.get(section)
    if (!period || minutes(period.endTime) <= time.startMinute || minutes(period.startTime) >= time.endMinute) return
    if (first === -1) first = index
    last = index
  })
  return first === -1 ? undefined : { first, last }
}

function placeCourses(courses: Course[], sections: number[], periods: ReadonlyMap<number, SchedulePeriodSlot>) {
  const placed: Placement[] = []
  const other: Course[] = []
  for (const course of courses) {
    const span = spanFor(course.entry, sections, periods)
    if (span) placed.push({ ...span, courses: [course] })
    else other.push(course)
  }
  placed.sort((a, b) => a.first - b.first)
  const groups: Placement[] = []
  for (const placement of placed) {
    const previous = groups.at(-1)
    if (previous && placement.first <= previous.last) {
      previous.last = Math.max(previous.last, placement.last)
      previous.courses.push(placement.courses[0])
    } else groups.push(placement)
  }
  return { groups, other }
}

function colorFor(entry: ScheduleEntry) {
  const key = entry.colorKey ?? entry.seriesId ?? entry.title
  let hash = 0
  for (let index = 0; index < key.length; index++) hash = Math.imul(hash, 31) + key.charCodeAt(index) | 0
  return Math.abs(hash) % 6
}

function dotDate(day: number) {
  const iso = isoDate(day)
  return `${iso.slice(5, 7)}.${iso.slice(8, 10)}`
}

function EmptyTrayArt() {
  return (
    <svg className="kc-empty-tray" viewBox="0 0 88 64" fill="none" aria-hidden="true">
      <ellipse cx="44" cy="57" rx="32" ry="5" fill="#ECEFF5" />
      <path d="M18 20 26 10h36l8 10v28a4 4 0 0 1-4 4H22a4 4 0 0 1-4-4V20Z" fill="#E3E6EE" />
      <path d="M18 20h52l-5 12H55l-3 5H36l-3-5H23l-5-12Z" fill="#EEF0F6" />
      <path d="M23 32h10l3 5h16l3-5h10v16a3 3 0 0 1-3 3H26a3 3 0 0 1-3-3V32Z" fill="#D9DDE7" />
    </svg>
  )
}

function CourseCard({ entry, onOpen, time, daily = false, highlight = false, t }: {
  entry: ScheduleEntry
  onOpen: (entry: ScheduleEntry) => void
  time?: string
  daily?: boolean
  highlight?: boolean
  t?: CampusTranslator
}) {
  if (daily) {
    const modeLabel = entry.badge ?? (entry.deliveryMode && t ? t(entry.deliveryMode === "online" ? "timetable.online" : "timetable.inPerson") : undefined)
    return <button type="button" className="kc-tt-day-row"
      aria-label={[entry.title, time, entry.location].filter(Boolean).join(", ")} onClick={() => onOpen(entry)}>
      <div className="kc-tt-day-row-head">
        <strong>{entry.title}</strong>
        {time && <span className="kc-tt-day-row-time">{time}</span>}
      </div>
      <div className="kc-tt-day-row-body">
        <div className="kc-tt-day-row-meta">
          {entry.location && <p><span>{t ? `${t("timetable.location")}：` : ""}</span>{entry.location}</p>}
          {modeLabel && <p><span>{t ? `${t("timetable.courseCategory")}：` : ""}</span>{modeLabel}</p>}
          {!modeLabel && entry.subtitle && <p><span>{t ? `${t("timetable.courseInfo")}：` : ""}</span>{entry.subtitle}</p>}
        </div>
        <ChevronRight size={17} aria-hidden="true" />
      </div>
    </button>
  }
  return <button type="button" className={`kc-tt-card${highlight ? " kc-tt-card-today" : ""}`} data-color={colorFor(entry)}
    aria-label={[entry.title, time, entry.location].filter(Boolean).join(", ")} onClick={() => onOpen(entry)}>
    {time && <span className="kc-tt-card-time">{time}</span>}
    <strong>{entry.title}</strong>
    {entry.location && <span className="kc-tt-location">{entry.location}</span>}
  </button>
}

function CourseDetails({ course, date, periods, locale, t }: { course: Course; date?: number; periods: ReadonlyMap<number, SchedulePeriodSlot>; locale: PluginLocale; t: CampusTranslator }) {
  const { entry, day } = course
  const sections = sectionLabel(entry.sections, t)
  const time = timeLabel(entry, periods)
  const weekdayName = new Intl.DateTimeFormat(dateLocales[locale], { weekday: "long", timeZone: "UTC" }).format(firstMonday + day * dayMs)
  const dateLabel = date === undefined ? undefined : new Intl.DateTimeFormat(dateLocales[locale], { dateStyle: "medium", timeZone: "UTC" }).format(date * dayMs)
  return <section className="kc-timetable kc-tt-detail" aria-label={t("timetable.courseInfo")}>
    <div className="kc-tt-detail-hero">
      <div className="kc-tt-detail-banner"><span>{t("timetable.courseInfo")}</span></div>
      <div className="kc-tt-detail-glass">
        <div className="kc-tt-detail-head">
          <h2>{entry.title}</h2>
          {entry.deliveryMode && <span className="kc-tt-detail-mode">{t(entry.deliveryMode === "online" ? "timetable.online" : "timetable.inPerson")}</span>}
        </div>
        <dl>
          <dt>{t("timetable.courseDate")}</dt>
          <dd>{date !== undefined && <><time dateTime={isoDate(date)}>{dateLabel}</time> </>}{weekdayName}</dd>
          {(time || sections) && <><dt>{t("timetable.courseTime")}</dt><dd>{[time, sections].filter(Boolean).join(" · ")}</dd></>}
          {entry.location && <><dt>{t("timetable.location")}</dt><dd>{entry.location}</dd></>}
          {entry.subtitle && <><dt>{t("timetable.courseInfo")}</dt><dd>{entry.subtitle}</dd></>}
          {entry.weekList?.length && course.date === undefined ? <><dt>{t("timetable.courseWeeks")}</dt><dd>{entry.weekList.join(locale === "zh" ? "、" : ", ")}</dd></> : null}
          {entry.badge && <><dt>{t("timetable.badge")}</dt><dd>{entry.badge}</dd></>}
        </dl>
      </div>
    </div>
    {entry.note ? (
      <div className="kc-tt-detail-note">
        <h3>{t("timetable.note")}</h3>
        <p>{entry.note}</p>
      </div>
    ) : (
      <div className="kc-tt-detail-activity">
        <div className="kc-tt-detail-activity-head">
          <h3>{t("timetable.courseActivity")}</h3>
        </div>
        <div className="kc-tt-detail-activity-empty">
          <EmptyTrayArt />
          <p>{t("timetable.noCourseActivity")}</p>
        </div>
      </div>
    )}
  </section>
}

export function Timetable({ schedule, screen, item, occurrenceDate, move, locale = "zh", t = campusTranslators[locale], openOriginal, selection, onSelect }: Props) {
  const timeZone = schedule?.calendar?.timeZone ?? "Asia/Shanghai"
  const [now, setNow] = useState(() => new Date())
  useEffect(() => watchScheduleClock(timeZone, now, 24 * 60, () => setNow(new Date())), [timeZone, now])
  const today = dayNumber(scheduleClock(now, timeZone).date)!
  const calendar = useMemo(() => buildCalendar(schedule, today), [schedule, today])
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(dateLocales[locale], { month: "numeric", day: "numeric", timeZone: "UTC" }), [locale])
  const weekdays = useMemo(() => {
    const format = new Intl.DateTimeFormat(dateLocales[locale], { weekday: "short", timeZone: "UTC" })
    return days.map((index) => format.format(firstMonday + index * dayMs))
  }, [locale])
  const { courses, periods, sections, weeks, initialWeek, monday, firstAcademicMonday } = calendar
  const { weekChoice, dayChoice, view = "week" } = selection ?? {}
  const updateSelection = (change: Partial<TimetableSelection>) => onSelect?.({ weekChoice, dayChoice, view, ...change })
  const week = weeks.find(({ key, monday }) => key === weekChoice || (monday !== undefined && isoDate(monday) === weekChoice)) ?? initialWeek
  const weekIndex = weeks.indexOf(week)
  const day = dayChoice ?? (week.monday === monday ? weekday(today) : 0)
  const selectWeek = (key: string) => {
    const monday = weeks.find((week) => week.key === key)?.monday
    updateSelection({ weekChoice: monday === undefined ? key : isoDate(monday) })
  }
  const openCourse = (entry: ScheduleEntry) => {
    const date = entry.date ?? (week.monday === undefined ? undefined : isoDate(week.monday + entry.weekDay - 1))
    move("course", encodeURIComponent(entry.id), date)
  }

  if (screen === "course") {
    let selected: Course | undefined
    if (item) {
      let id = item
      try {
        id = decodeURIComponent(item)
      } catch (error) {
        if (!(error instanceof URIError)) throw error
      }
      selected = courses.find(({ entry }) => entry.id === id)
      if (!selected && id !== item) selected = courses.find(({ entry }) => entry.id === item)
    }
    if (selected) {
      if (occurrenceDate === undefined) {
        // A legacy link without an occurrence can identify the course, but not its date.
        return <CourseDetails course={selected} date={selected.date} periods={periods} locale={locale} t={t} />
      }
      const date = dayNumber(occurrenceDate)
      if (date !== undefined && isoDate(date) === occurrenceDate && courseOccurrenceAllowed(selected.entry, date, firstAcademicMonday)) {
        return <CourseDetails course={selected} date={date} periods={periods} locale={locale} t={t} />
      }
    }
    return <section className="kc-timetable kc-tt-empty"><p>{t("timetable.courseUnavailable")}</p></section>
  }

  const byDay = weekdays.map((): Course[] => [])
  for (const course of courses) {
    if (occursInWeek(course, week)) byDay[course.day].push(course)
  }
  const empty = byDay.every((entries) => entries.length === 0)
  const layout = view === "week" && !empty
    ? byDay.map((entries) => placeCourses(entries, sections, periods)) : undefined
  const dates = weekdays.map((_, index) => week.monday === undefined ? undefined : week.monday + index)

  return <section className="kc-timetable" aria-labelledby="kc-tt-heading">
    <div className="kc-tt-title-bar">
      <h2 id="kc-tt-heading" className="kc-tt-title">{t("timetable.title")}</h2>
      {openOriginal && <button type="button" className="kc-tt-original" onClick={openOriginal}>{t("timetable.original")}</button>}
    </div>
    {!schedule ? <div className="kc-tt-empty">
      <p>{t("timetable.unavailable")}</p>
    </div> : <>
      <div className="kc-tt-toolbar">
        <div className="kc-tt-week-box">
          <div className="kc-tt-week-switch">
            <button type="button" aria-label={t("timetable.previousWeek")} disabled={weekIndex === 0} onClick={() => selectWeek(weeks[weekIndex - 1].key)}>
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <label className="kc-tt-week-picker">
              <span aria-hidden="true">{weekLabel(week, t, dateFormat)} <ChevronDown size={12} /></span>
              <select aria-label={t("timetable.selectWeek")} value={week.key} onChange={(event) => selectWeek(event.currentTarget.value)}>
                {weeks.map((option) => <option key={option.key} value={option.key}>{weekLabel(option, t, dateFormat)}
                  {option.number !== undefined && option.monday !== undefined ? ` · ${shortDate(option.monday, dateFormat)}–${shortDate(option.monday + 6, dateFormat)}` : ""}
                </option>)}
              </select>
            </label>
            <button type="button" aria-label={t("timetable.nextWeek")} disabled={weekIndex >= weeks.length - 1} onClick={() => selectWeek(weeks[weekIndex + 1].key)}>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
          {schedule.calendar?.semester && <span className="kc-tt-semester">{schedule.calendar.semester}</span>}
        </div>
        <div className="kc-tt-segments" role="group" aria-label={t("timetable.view")}>
          <button type="button" aria-pressed={view === "week"} onClick={() => updateSelection({ view: "week" })}>{t("timetable.weekView")}</button>
          <button type="button" aria-pressed={view === "day"} onClick={() => updateSelection({ view: "day" })}>{t("timetable.dayView")}</button>
        </div>
      </div>
      <div className={`kc-tt-weekdays${view === "day" ? " kc-tt-weekdays-day" : ""}`}>
        {view === "week" && <span className="kc-tt-section-heading">{t("timetable.sectionHeading")}</span>}
        {weekdays.map((name, index) => {
          const date = dates[index]
          return <button key={name} type="button" aria-current={date === today ? "date" : undefined}
            aria-pressed={view === "day" ? day === index : undefined} onClick={() => updateSelection({ dayChoice: index, view: "day" })}>
            <span>{name}</span>
            {date !== undefined && <time dateTime={isoDate(date)}>{locale === "zh" ? dotDate(date) : shortDate(date, dateFormat)}</time>}
          </button>
        })}
      </div>
      {view === "day" ? <div className="kc-tt-day-list">
        {byDay[day].length ? byDay[day].sort((a, b) => compareScheduleStart(periods, a.entry, b.entry)).map(({ entry }) =>
          <CourseCard key={entry.id} entry={entry} daily t={t} onOpen={openCourse} time={sectionLabel(entry.sections, t) ?? timeLabel(entry, periods)} />)
          : <p className="kc-tt-empty">{t("timetable.noDayCourses")}</p>}
      </div> : <>
        {sections.length > 0 && <div className="kc-tt-grid" role="group" aria-label={t("timetable.weeklyGrid")}>
          {sections.map((section, index) => <div className="kc-tt-grid-line" key={section} style={{ gridRow: index + 1 }}>
            <span className="kc-tt-section-number">{section}<small>{periods.get(section)?.startTime}</small></span>
          </div>)}
          {layout?.flatMap(({ groups }, dayIndex) => groups.map(({ first, last, courses: scheduled }) =>
            <div className="kc-tt-slot" key={`${dayIndex}-${first}`} role="group" aria-label={weekdays[dayIndex]}
              style={{ gridColumn: dayIndex + 2, gridRow: `${first + 1} / ${last + 2}` }}>
              {scheduled.map(({ entry }) => <CourseCard key={entry.id} entry={entry} highlight={dates[dayIndex] === today} onOpen={openCourse} />)}
            </div>))}
          {empty && <p className="kc-tt-empty kc-tt-grid-empty">{t("timetable.noWeekCourses")}</p>}
        </div>}
        {layout?.some(({ other }) => other.length > 0) && <div className="kc-tt-other" role="group" aria-label={t("timetable.otherTimes")}>
          <span className="kc-tt-section-heading">{t("timetable.other")}</span>
          {layout.map(({ other }, index) => <div className="kc-tt-other-day" key={weekdays[index]}>
            {other.sort((a, b) => compareScheduleStart(periods, a.entry, b.entry)).map(({ entry }) =>
              <CourseCard key={entry.id} entry={entry} onOpen={openCourse} time={timeLabel(entry, periods)} />)}
          </div>)}
        </div>}
        {empty && sections.length === 0 && <p className="kc-tt-empty">{t("timetable.noWeekCourses")}</p>}
      </>}
    </>}
  </section>
}
