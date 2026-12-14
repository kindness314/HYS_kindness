import type { StudentInfo } from "@orahako/academic-sdk"
import type { PluginLocale, ScheduleCalendarContext, ScheduleEffectiveSnapshot, ScheduleEntry } from "@orahako/sdk"
import { ChevronRight, MapPin, UserRound } from "lucide-react"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@orahako/ui-primitives"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { academicFirstMonday, courseOccurrenceAllowed, dayNumber, examEndClock, examSeatNumber, examStartMinute, isUpcomingDatedEntry, nextScheduleRefreshMinute, scheduleClock, scheduleSectionClock, upcomingScheduleEntries, watchScheduleClock } from "./agenda"
import { announcementText } from "./announcement-text"
import type { Service } from "./catalog"
import { dateLocales, type CampusTranslator } from "./dictionary"
import { TeachingInfoIcon, TeachingLanguageIcon, TeachingMoreIcon } from "./icons"
import { useListFocus } from "./list-focus"
import { compareScheduleStart } from "./timetable"

type TeachingCopy = { locale: PluginLocale; t: CampusTranslator }
type Filter = "all" | "queries" | "actions"
type CampusAnnouncement = { readonly title: string; readonly content: string }
export type LoadCampusAnnouncement = (signal: AbortSignal) => Promise<CampusAnnouncement | null>

const serviceLabels = {
  "orahako.grades": "teaching.grades",
  "orahako.evaluation": "teaching.evaluation",
  "orahako.training-plan": "teaching.training",
  "orahako.school-schedule": "teaching.schoolSchedule",
  "orahako.exams": "teaching.exams",
} as const
const serviceOrder = ["orahako.grades", "orahako.evaluation", "orahako.training-plan", "orahako.school-schedule", "orahako.credits", "orahako.exams"]


function Avatar({ src }: { src?: string | null }) {
  return <span className="kc-academic-avatar">{src ? <img src={src} alt="" /> : <UserRound aria-hidden size="55%" />}</span>
}

function clock(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
}

export function formatScheduleEntryTime(entry: ScheduleEntry, t: CampusTranslator, calendar?: ScheduleCalendarContext) {
  if (entry.time) return `${clock(entry.time.startMinute)}–${clock(entry.time.endMinute)}`
  const end = examEndClock(entry)
  if (end) {
    const start = examStartMinute(entry)
    const endTime = end.date === entry.date ? clock(end.minute) : `${end.date} ${clock(end.minute)}`
    return start === undefined ? `${t("teaching.examStartUnknown")} · ${t("teaching.examEndsAt", { time: endTime })}`
      : `${clock(start)}–${endTime}`
  }
  if (entry.category === "exam" && entry.metadata?.endTimeUnknown === true) {
    const start = examStartMinute(entry)
    return start === undefined ? t("teaching.examEndUnknown") : `${clock(start)} · ${t("teaching.examEndUnknown")}`
  }
  const sectionClock = scheduleSectionClock(entry, calendar)
  if (sectionClock?.start && sectionClock.end) return `${sectionClock.start}–${sectionClock.end}`
  if (entry.sections) {
    const { startSection: start, endSection: end } = entry.sections
    return start === end ? t("timetable.section", { start }) : t("teaching.periods", { start, end })
  }
}

export function useUpcomingScheduleEntries(schedule: ScheduleEffectiveSnapshot | undefined, enabled: boolean) {
  const [revision, refresh] = useState(0)
  const agenda = useMemo(() => {
    if (!enabled || !schedule) return undefined
    const now = new Date()
    const timeZone = schedule.calendar?.timeZone ?? "Asia/Shanghai"
    const { date } = scheduleClock(now, timeZone)
    const entries = upcomingScheduleEntries(schedule, now)
    const refreshMinute = nextScheduleRefreshMinute(entries, schedule.calendar, date)
    return { now, timeZone, entries, refreshMinute }
  }, [enabled, schedule, revision])
  useEffect(() => {
    if (!agenda) return
    return watchScheduleClock(agenda.timeZone, agenda.now, agenda.refreshMinute, () => refresh((value) => value + 1))
  }, [agenda])
  return agenda?.entries ?? []
}

function AnnouncementBar({ t, load }: { t: CampusTranslator; load?: LoadCampusAnnouncement }) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<CampusAnnouncement | null>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!open || !load) return
    const controller = new AbortController()
    void load(controller.signal).then((item) => {
      if (!controller.signal.aborted) setResult(item)
    }, () => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [open, load])
  if (!load) return null
  return <Dialog open={open} onOpenChange={(next) => {
    if (next) { setResult(undefined); setFailed(false) }
    setOpen(next)
  }}>
    <DialogTrigger asChild><button type="button" className="kc-academic-announcement">
      {t("teaching.announcement")}<ChevronRight size={18} aria-hidden="true" />
    </button></DialogTrigger>
    <DialogContent className="kc-campus-dialog" showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>{t("teaching.announcement")}</DialogTitle>
        <DialogDescription className="kc-announcement-message" aria-live="polite">
          {result ? <><strong>{result.title}</strong>{"\n"}{announcementText(result.content)}</>
            : t(failed ? "teaching.announcementError" : result === null ? "teaching.noAnnouncements" : "teaching.announcementLoading")}
        </DialogDescription>
      </DialogHeader>
      <DialogFooter><DialogClose asChild><button type="button" className="kc-action">{t("shell.done")}</button></DialogClose></DialogFooter>
    </DialogContent>
  </Dialog>
}

export function TeachingHome({ locale, t, avatar, student, schedule, services, openService, renderIcon, loadAnnouncement, examView, setExamView, openEntry }: TeachingCopy & {
  avatar?: string | null; student?: StudentInfo; schedule?: ScheduleEffectiveSnapshot; services: readonly Service[]
  openService: (service: Service) => void; renderIcon: (service: Service) => ReactNode
  loadAnnouncement?: LoadCampusAnnouncement; examView: boolean; setExamView: (value: boolean) => void
  openEntry: (entry: ScheduleEntry, occurrenceDate?: string) => void
}) {
  const [filter, setFilter] = useState<Filter>("all")
  const [expanded, setExpanded] = useState(false)
  const entries = schedule?.allEntries ?? []
  const [clockRevision, refreshClock] = useState(0)
  const timeZone = schedule?.calendar?.timeZone ?? "Asia/Shanghai"
  const now = useMemo(() => new Date(), [clockRevision, schedule])
  const { date: today, minute: currentMinute } = scheduleClock(now, timeZone)
  const day = dayNumber(today)!
  const firstMonday = academicFirstMonday(schedule?.calendar)
  const academicWeek = firstMonday === undefined ? undefined : Math.floor((day - firstMonday) / 7) + 1
  const totalWeeks = schedule?.calendar?.totalWeeks
  const week = academicWeek !== undefined && academicWeek > 0 && (!totalWeeks || academicWeek <= totalWeeks) ? academicWeek : undefined
  const weekday = new Intl.DateTimeFormat(dateLocales[locale], { weekday: "long", timeZone }).format(now)
  const calendar = schedule?.calendar
  const periods = new Map(calendar?.periods.map((period) => [period.section, period] as const))
  const courses = entries.filter((entry) => courseOccurrenceAllowed(entry, day, week === undefined ? undefined : firstMonday))
    .sort((first, second) => compareScheduleStart(periods, first, second))
  const exams = entries.filter((entry) => entry.category === "exam" && entry.date && isUpcomingDatedEntry(entry, today, currentMinute, calendar))
    .sort((first, second) => (first.date ?? "").localeCompare(second.date ?? "")
      || (first.time?.startMinute ?? examStartMinute(first) ?? 0) - (second.time?.startMinute ?? examStartMinute(second) ?? 0))
  const refreshMinute = nextScheduleRefreshMinute(exams, calendar, today)
  useEffect(() => watchScheduleClock(timeZone, now, refreshMinute, () => refreshClock((tick) => tick + 1)),
    [timeZone, now, refreshMinute])
  const tiles = services.map((service) => {
    const id = service.target.pluginId
    const label = Object.hasOwn(serviceLabels, id) ? t(serviceLabels[id as keyof typeof serviceLabels]) : service.label
    return { id: service.id, pluginId: id, label, icon: renderIcon(service), open: () => openService(service) }
  })
  const priority = (id: string) => serviceOrder.includes(id) ? serviceOrder.indexOf(id) : serviceOrder.length
  tiles.sort((a, b) => priority(a.pluginId) - priority(b.pluginId))
  const actions = tiles.filter(({ pluginId }) => pluginId === "orahako.evaluation")
  const queries = tiles.filter(({ pluginId }) => pluginId !== "orahako.evaluation")
  const shown = filter === "queries" ? queries : filter === "actions" ? actions : tiles
  const hasMore = shown.length > 7
  const scheduleDate = new Intl.DateTimeFormat(dateLocales[locale], { month: "short", day: "numeric", timeZone: "UTC" })
  const agendaFocus = useListFocus(".kc-academic-timeline button", ".kc-academic-agenda-tabs button[aria-pressed=true]")

  return <div className="kc-academic-home">
    <div className="kc-academic-hero">
      <div className="kc-academic-greeting"><Avatar src={avatar} /><div>
        <strong>{student?.name ? t("teaching.greetingName", { name: student.name }) : t("teaching.greeting")}</strong>
        <p>{week ? t("teaching.currentWeek", { week, weekday }) : weekday}</p>
      </div></div>
      <div className="kc-academic-filters" role="group" aria-label={t("teaching.services")}>
        {(["all", "queries", "actions"] as const).map((key) => <button type="button" key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setExpanded(false) }}>
          <strong>{key === "all" ? tiles.length : key === "queries" ? queries.length : actions.length}</strong><span>{t(`teaching.${key}`)}</span>
        </button>)}
      </div>
    </div>
    <div className="kc-academic-body">
      <section className="kc-academic-services" data-filter={filter} aria-label={t("teaching.services")}>
        {(hasMore && !expanded ? shown.slice(0, 7) : shown).map((tile) => <button type="button" key={tile.id} onClick={tile.open}>
          <span className="kc-academic-tile-icon">{tile.icon}</span><span>{tile.label}</span>
        </button>)}
        {hasMore && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <span className="kc-academic-tile-icon"><TeachingMoreIcon /></span><span>{t(expanded ? "teaching.less" : "teaching.more")}</span>
        </button>}
        {!shown.length && <p>{t("teaching.noServices")}</p>}
      </section>
      <AnnouncementBar t={t} load={loadAnnouncement} />
      <section className="kc-academic-agenda" {...agendaFocus}>
        <div className="kc-academic-agenda-tabs" role="group" aria-label={t("teaching.agenda")}>
          <button type="button" aria-pressed={!examView} onClick={() => setExamView(false)}>{t("shell.todayCourses")}</button>
          <button type="button" aria-pressed={examView} onClick={() => setExamView(true)}>{t("teaching.upcomingExams")}{exams.length > 0 && <sup>{exams.length}</sup>}</button>
        </div>
        {(examView ? exams : courses).length ? <ul className="kc-academic-timeline">
          {(examView ? exams : courses).map((entry) => {
            const time = formatScheduleEntryTime(entry, t, calendar)
            const seat = examSeatNumber(entry)
            return <li key={entry.id}><button type="button" onClick={() => examView ? openEntry(entry) : openEntry(entry, today)}>
              <small>{examView && entry.date ? scheduleDate.format(new Date(`${entry.date}T00:00:00Z`)) : null}{examView && time ? " · " : null}{time}</small>
              <strong>{entry.title}</strong>
              {entry.location && <span className="kc-academic-location"><span><MapPin size={9} aria-hidden /></span>{entry.location}</span>}
              {seat !== undefined && <small>{t("teaching.examSeat")} {seat}</small>}
            </button></li>
          })}
        </ul> : <p className="kc-academic-empty">{t(examView ? "teaching.noExams" : "shell.noTodayCourses")}</p>}
      </section>
    </div>
  </div>
}

export function TeachingExamDetails({ t, locale, exam, calendar }: TeachingCopy & { exam?: ScheduleEntry; calendar?: ScheduleCalendarContext }) {
  if (!exam) return <p className="kc-empty">{t("teaching.examUnavailable")}</p>
  const date = exam.date && new Intl.DateTimeFormat(dateLocales[locale], { dateStyle: "medium", timeZone: "UTC" }).format(new Date(exam.date + "T00:00:00Z"))
  const rows = [
    [t("teaching.examDate"), date], [t("teaching.examTime"), formatScheduleEntryTime(exam, t, calendar)],
    [t("timetable.location"), exam.location], [t("teaching.examSeat"), examSeatNumber(exam)],
    [t("timetable.note"), exam.note],
  ] as const
  return <section className="kc-academic-personal kc-academic-exam">
    <h3>{exam.title}</h3>
    {exam.subtitle && exam.subtitle !== exam.title && <p>{exam.subtitle}</p>}
    <dl>{rows.map(([label, value]) => value != null && value !== "" && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </section>
}

function ProfileRow({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: () => void }) {
  return <button type="button" className="kc-academic-profile-row" onClick={onClick}>{icon}<span>{label}</span><ChevronRight size={19} aria-hidden /></button>
}

export function TeachingProfile({ t, avatar, student, openInfo, openLanguage }: Pick<TeachingCopy, "t"> & {
  avatar?: string | null; student?: StudentInfo; openInfo: () => void; openLanguage?: () => void
}) {
  return <section className="kc-academic-profile">
    <div className="kc-academic-profile-hero"><h2>{t("shell.profile")}</h2>
      <div className="kc-academic-id-card"><Avatar src={avatar} /><div><strong>{student?.name || t("shell.university")}</strong>
        {student?.studentId && <p>{student.studentId}</p>}
        {(student?.department || student?.major) && <p>{[student.department, student.major].filter(Boolean).join(" · ")}</p>}
      </div></div>
    </div>
    <ProfileRow label={t("teaching.personalInfo")} icon={<TeachingInfoIcon />} onClick={openInfo} />
    {openLanguage && <ProfileRow label={t("teaching.language")} icon={<TeachingLanguageIcon />} onClick={openLanguage} />}
  </section>
}

export function TeachingPersonalInfo({ t, avatar, student, loading, error, retry, openAvatar }: Pick<TeachingCopy, "t"> & {
  avatar?: string | null; student?: StudentInfo; loading?: boolean; error?: boolean; retry?: () => void; openAvatar?: () => void
}) {
  const fields = [
    ["name", student?.name], ["studentId", student?.studentId], ["gradeLevel", student?.gradeLevel],
    ["department", student?.department], ["major", student?.major],
  ] as const
  const picture = <Avatar src={avatar} />
  return <section className="kc-academic-personal">
    <dl>
      <div className="kc-academic-avatar-row"><dt>{t("teaching.avatar")}</dt><dd>{openAvatar
        ? <button type="button" aria-label={t("shell.avatar")} onClick={openAvatar}>{picture}<ChevronRight size={19} aria-hidden /></button>
        : picture}</dd></div>
      {fields.map(([key, value]) => <div key={key}><dt>{t(`teaching.${key}`)}</dt><dd>{value || "—"}</dd></div>)}
    </dl>
    {loading && <p role="status">{t("teaching.loadingStudent")}</p>}
    {error && <p role="status">{t("teaching.studentUnavailable")} {retry && <button type="button" className="kc-action kc-action-link" onClick={retry}>{t("quotes.retry")}</button>}</p>}
  </section>
}
