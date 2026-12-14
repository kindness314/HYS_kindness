import {
  ArrowLeftRight, Bell, BookOpenText, Building2, CalendarClock,
  ChevronLeft, ChevronRight, ExternalLink, FileCheck2, FileClock, GraduationCap,
  Filter, Info, LayoutGrid, Palette, Puzzle, Search, Settings, Store, UserRound, X,
} from "lucide-react"
import type { StudentInfo } from "@orahako/academic-sdk"
import teachingHomeArt from "./icon-art/teaching-home.png"
import type { PluginIcon, PluginLocale, PluginManifest, ScheduleEffectiveSnapshot, ShellOwnerProps } from "@orahako/sdk"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@orahako/ui-primitives"
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode, type RefObject } from "react"
import { examSeatNumber, scheduleEntryOccurrence } from "./agenda"
import { findCampusLifeServices, findCampusMessageCenter, findServices, rankShortcuts, type HostDestination, type Service, type ServiceUsage } from "./catalog"
import { campusDictionary, campusTranslators, dateLocales, type CampusTranslator } from "./dictionary"
import { AssessmentIcon, CampusCardIcon, EvaluationIcon, ExamsIcon, GradesIcon, LaborIcon, LibrarySeatIcon, MessageGroupsIcon, MoreIcon, PaymentIcon, SchoolScheduleIcon, StudentRecordIcon, TeachingIcon, TeachingProfileIcon, TimetableIcon, TrainingPlanIcon, tabArtwork } from "./icons"
import { useListFocus } from "./list-focus"
import { isTeaching, type Screen } from "./navigation"
import { ProfileStatus } from "./profile-status"
import { QuotePage, type QuotePageProps } from "./quote-page"
import { formatScheduleEntryTime, TeachingExamDetails, TeachingHome, TeachingPersonalInfo, TeachingProfile, useUpcomingScheduleEntries, type LoadCampusAnnouncement } from "./teaching"
import { Timetable, type TimetableSelection } from "./timetable"

const tabs = ["today", "messages", "services", "campus", "profile"] as const

const serviceIcons = {
  "orahako.schedule": TeachingIcon,
  "orahako.overview": GraduationCap,
  "orahako.grades": GradesIcon,
  "orahako.exams": ExamsIcon,
  "orahako.makeup-exams": FileClock,
  "orahako.school-schedule": SchoolScheduleIcon,
  "orahako.free-rooms": Building2,
  "orahako.labor": LaborIcon,
  "orahako.training-plan": TrainingPlanIcon,
  "orahako.credits": FileCheck2,
  "orahako.evaluation": EvaluationIcon,
  "orahako.student-info": StudentRecordIcon,
  "orahako.comprehensive": AssessmentIcon,
  "kindness.ecard": CampusCardIcon,
  "orahako.ecard": CampusCardIcon,
  "kindness.epay": PaymentIcon,
  "orahako.epay": PaymentIcon,
  "ysu.library-seat": LibrarySeatIcon,
}

const academicIconTones: Readonly<Record<string, string>> = {
  "orahako.overview": "indigo",
  "orahako.credits": "amber",
  "orahako.makeup-exams": "violet",
  "orahako.free-rooms": "teal",
}

export interface CampusViewState {
  filter?: string
  all: boolean
  notice: boolean
  examView: boolean
}

interface Props {
  screen: Screen
  locale?: PluginLocale
  t?: CampusTranslator
  packageInfo: Pick<PluginManifest, "name" | "version">
  item?: string
  occurrenceDate?: string
  move: (screen: Screen, item?: string, occurrenceDate?: string) => void
  open: (target: HostDestination) => void
  back: () => void
  restore: () => void
  renderPage?: ShellOwnerProps["renderPage"]
  banner?: ReactNode
  services: readonly Service[]
  destinations: readonly HostDestination[]
  favorites: readonly string[]
  toggleFavorite: (id: string) => void
  usage?: ServiceUsage
  recordUse: (id: string) => void
  onPresented?: () => void
  viewStateRef?: RefObject<CampusViewState | undefined>
  quotePage: QuotePageProps
  schedule?: ScheduleEffectiveSnapshot
  timetableSelection?: TimetableSelection
  selectTimetable?: (selection: TimetableSelection) => void
  refreshSchedule?: () => Promise<void>
  openNotificationSettings?: () => void
  openMarketplace?: () => void
  marketNavigation?: readonly { id: string; label: string; icon: PluginIcon; badge?: ComponentType; selected: boolean; onClick: () => void }[]
  loadAnnouncement?: LoadCampusAnnouncement
  avatar?: string | null
  student?: StudentInfo
  studentLoading?: boolean
  studentError?: boolean
  retryStudent?: () => void
  setLocale?: (locale: PluginLocale) => void
  profileStatus?: { value: string; save: (value: string) => void; ready: boolean }
  closeTeaching: () => void
  signedIn: boolean
  hostContent?: ReactNode
  hostTitle?: string
  hostPageKey?: string
  headerActions?: ReactNode
  headerBelow?: ReactNode
  accountActions?: ReactNode
  sidebarFooter?: ReactNode
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="kc-icon-button" aria-label={label} onClick={onClick}>{children}</button>
}

function Row({ label, onClick, icon }: { label: string; onClick: () => void; icon?: ReactNode }) {
  return <button type="button" className="kc-row" onClick={onClick}>{icon}<span>{label}</span><ChevronRight size={15} /></button>
}

function Header({ title, left, right }: { title: string; left?: ReactNode; right?: ReactNode }) {
  return <header className="kc-header"><div>{left}</div><h1>{title}</h1><div>{right}</div></header>
}

function SearchButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="kc-search" onClick={onClick}><Search size={17} />{label}</button>
}

function ServiceIcon({ service }: { service: Service }) {
  const id = service.target.pluginId
  const Icon = Object.hasOwn(serviceIcons, id) ? serviceIcons[id as keyof typeof serviceIcons] : service.target.icon ?? LayoutGrid
  const tone = academicIconTones[id] ?? (!Object.hasOwn(serviceIcons, id) ? "indigo" : undefined)
  return tone ? <span className="kc-colored-service-icon" data-tone={tone}><Icon className="kc-service-glyph" /></span>
    : <Icon className="kc-service-glyph" />
}

function formatScheduleDate(value: string | undefined, format: Intl.DateTimeFormat) {
  if (!value) return ""
  const date = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(date) ? format.format(date) : value
}

function revealServiceCategory(chips: HTMLElement) {
  const selected = chips.querySelector("button[aria-pressed=true]")
  if (!selected) return
  const frame = chips.getBoundingClientRect()
  const item = selected.getBoundingClientRect()
  if (item.right > frame.right) chips.scrollLeft += Math.ceil(item.right - frame.right)
  else if (item.left < frame.left) chips.scrollLeft -= Math.ceil(frame.left - item.left)
}

export function CampusView({
  screen, locale = "zh", t = campusTranslators[locale], packageInfo, item, occurrenceDate, move, open, back, restore, renderPage, banner,
  services, destinations, favorites, toggleFavorite, usage, recordUse, onPresented, viewStateRef, quotePage, schedule, timetableSelection, selectTimetable,
  refreshSchedule, openNotificationSettings, openMarketplace,
  marketNavigation, loadAnnouncement, avatar, student, studentLoading, studentError, retryStudent,
  setLocale, profileStatus, closeTeaching, signedIn, hostContent, hostPageKey, hostTitle, headerActions, headerBelow, accountActions, sidebarFooter,
}: Props) {
  const [viewState, setViewState] = useState<CampusViewState>(() => viewStateRef?.current ?? {
    all: false, notice: true, examView: screen === "teaching-exam",
  })
  const { filter, all, notice, examView } = viewState
  const updateView = (patch: Partial<CampusViewState>) => {
    const next = { ...viewState, ...patch }
    if (viewStateRef) viewStateRef.current = next
    setViewState(next)
  }
  const [editing, setEditing] = useState(false)
  const [query, setQuery] = useState("")
  const [messagesPane, setMessagesPane] = useState<"campus" | "schedule">("campus")
  const [messageGroupsOpen, setMessageGroupsOpen] = useState(false)
  const campusMessageCenter = useMemo(() => findCampusMessageCenter(services), [services])
  const campusLifeServices = useMemo(() => findCampusLifeServices(services), [services])
  const hasLiveMessages = Boolean(campusMessageCenter && renderPage)
  const scroll = useRef<HTMLDivElement>(null)
  const favoriteFocus = useRef<{ id: string; top: number } | undefined>(undefined)
  const filterTrigger = useRef<HTMLButtonElement>(null)
  const notificationFocus = useListFocus(".kc-notification-entries button")
  const showServices = hostContent === undefined && screen === "services"
  const teaching = hostContent === undefined && isTeaching(screen)
  const teachingDetails = screen === "teaching-personal-info" || screen === "teaching-language" || screen === "teaching-exam"
  const notifications = hostContent === undefined && (screen === "messages" || screen === "notifications" || screen === "event")
  const upcoming = useUpcomingScheduleEntries(schedule, notifications && screen !== "event")
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [screen, item, hostPageKey, hostContent !== undefined])
  useLayoutEffect(() => { onPresented?.() }, [onPresented])
  useEffect(() => {
    if (screen !== "search") setQuery("")
  }, [screen, item, hostContent !== undefined])
  useEffect(() => {
    if (!showServices) setEditing(false)
  }, [showServices])
  useLayoutEffect(() => {
    const origin = favoriteFocus.current
    favoriteFocus.current = undefined
    const page = scroll.current
    if (!origin || !page || !showServices || !editing) return
    const viewport = page.getBoundingClientRect()
    let closest: HTMLButtonElement | undefined
    let distance = Infinity
    for (const button of page.querySelectorAll<HTMLButtonElement>("button[data-favorite-id]")) {
      const bounds = button.getBoundingClientRect()
      if (bounds.bottom <= viewport.top || bounds.top >= viewport.bottom) continue
      if (button.dataset.favoriteId === origin.id) { closest = button; break }
      const nextDistance = Math.abs(bounds.top - origin.top)
      if (nextDistance < distance) { closest = button; distance = nextDistance }
    }
    const next = closest ?? page.querySelector<HTMLButtonElement>(".kc-service-section header button")
    next?.focus({ preventScroll: Boolean(closest) })
  }, [favorites, showServices, editing])
  useLayoutEffect(() => {
    if (!showServices) return
    const chips = scroll.current?.querySelector<HTMLElement>(".kc-categories .kc-chips")
    if (!chips) return
    const revealSelected = () => revealServiceCategory(chips)
    revealSelected()
    const observer = new ResizeObserver(revealSelected)
    observer.observe(chips)
    return () => observer.disconnect()
  }, [all, filter, showServices])
  useEffect(() => {
    if (teaching || notifications) void refreshSchedule?.().catch(() => {})
  }, [teaching, notifications, refreshSchedule])
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(dateLocales[locale], {
    dateStyle: "medium", timeZone: "UTC",
  }), [locale])

  const host = (plugin: string) => destinations.find(({ pluginId }) => pluginId === `orahako.${plugin}`)
  const plugins = destinations.find(({ pluginId, pageId }) => pluginId === "orahako.plugin-manager" && pageId === "plugins")
  const openPluginManager = () => {
    if (plugins) open({ ...plugins, params: { ...plugins.params, tab: "installed" } })
  }
  const categoryLabel = (category: string) => Object.hasOwn(campusDictionary.zh.categories, category)
    ? t(`categories.${category as keyof typeof campusDictionary.zh.categories}`) : category
  const labelFor = (service: Service) => service.target.pluginId === "orahako.schedule" ? t("shell.teaching") : service.label
  const openService = (service: Service) => {
    if (service.target.pluginId === "orahako.schedule") move("teaching")
    else open(service.target)
    recordUse(service.id)
  }
  const extensionCategory = "酸橙盒扩展"
  const categories = [...new Set([...services.map(({ category }) => category), ...(plugins ? [extensionCategory] : [])])]
  const displayed = filter ? categories.filter((name) => name === filter) : categories
  const favoritesList = favorites.map((key) => services.find(({ id }) => key === id)).filter((service) => service !== undefined)
  const backButton = <IconButton label={t("shell.back")} onClick={back}><ChevronLeft size={28} /></IconButton>
  const header = (title: string, left?: ReactNode, right?: ReactNode) => <>
    <Header title={title} left={left} right={<>{headerActions}{right}</>} />{headerBelow}
  </>

  const tiles = (items: readonly Service[], edit = false, trailing?: ReactNode) => <div className="kc-grid">
    {items.map((service) => <button type="button" key={service.id} className="kc-service" data-favorite-id={edit ? service.id : undefined}
      onClick={(event) => {
        if (!edit) { openService(service); return }
        if (event.currentTarget === document.activeElement) {
          favoriteFocus.current = { id: service.id, top: event.currentTarget.getBoundingClientRect().top }
        }
        toggleFavorite(service.id)
      }} aria-pressed={edit ? favorites.includes(service.id) : undefined}>
      <span className="kc-tile"><ServiceIcon service={service} />{edit && <i>{favorites.includes(service.id) ? "−" : "+"}</i>}</span>
      <span>{labelFor(service)}</span>
    </button>)}
    {trailing}
  </div>

  let pageHeader: ReactNode
  let content: ReactNode
  if (hostContent !== undefined) {
    content = <div className="kc-host-page">{hostContent}</div>
  } else if (screen === "today") {
    const shortcuts = rankShortcuts(services, usage)
    content = <>
      <section className="kc-today">
        <header><h1>{t("shell.university")}</h1><div>{headerActions}<IconButton label={t("shell.messages")} onClick={() => move("messages")}><Bell size={22} /></IconButton></div></header>
        {headerBelow}
        <SearchButton label={t("shell.search")} onClick={() => move("search")} />
        <div className="kc-shortcuts" style={{ gridTemplateColumns: `repeat(${shortcuts.length + 1}, minmax(0, 1fr))` }}>
          {shortcuts.map((service) => {
            const fullLabel = labelFor(service)
            const characters = locale === "zh" ? Array.from(fullLabel) : undefined
            const label = characters && characters.length > 4 ? `${characters.slice(0, 4).join("")}…` : fullLabel
            return <button type="button" className="kc-service" key={service.id} aria-label={fullLabel} onClick={() => openService(service)}><span className="kc-tile"><ServiceIcon service={service} /></span><span title={fullLabel}>{label}</span></button>
          })}
          <button type="button" className="kc-service" onClick={() => move("services")}><span className="kc-tile"><MoreIcon /></span><span>{t("shell.more")}</span></button>
        </div>
      </section>
      <section className="kc-feed">
        <div className="kc-banner-slot kc-banner-inline">{banner}</div>
        <h2>{t("quotes.modern")}</h2>
        <QuotePage {...quotePage} locale={locale} t={t} compact openFull={() => move("modern-quote")} />
      </section>
    </>
  } else if (screen === "modern-quote") {
    pageHeader = header(t("quotes.modern"), backButton)
    content = <QuotePage {...quotePage} key="modern" locale={locale} t={t} />
  } else if (screen === "messages" || screen === "notifications") {
    const calendar = host("schedule")
    const exams = host("exams")
    const showEmbeddedCampusMessages = hasLiveMessages && messagesPane === "campus" && campusMessageCenter
    pageHeader = header(
      t(hasLiveMessages ? "shell.liveMessagesTitle" : "shell.messages"),
      screen === "notifications" ? backButton : hasLiveMessages ? (
        <Dialog open={messageGroupsOpen} onOpenChange={setMessageGroupsOpen}>
          <DialogTrigger asChild>
            <button type="button" className="kc-icon-button" aria-label={t("shell.messageGroups")}>
              <MessageGroupsIcon />
            </button>
          </DialogTrigger>
          <DialogContent className="kc-msg-drawer" showCloseButton={false} aria-describedby={undefined}>
            <header>
              <DialogTitle>{t("shell.messageGroups")}</DialogTitle>
              <DialogClose asChild>
                <button type="button" className="kc-icon-button" aria-label={t("shell.cancel")}><X size={18} /></button>
              </DialogClose>
            </header>
            <div className="kc-msg-drawer-list">
              <DialogClose asChild>
                <button type="button" aria-pressed={messagesPane === "campus"} onClick={() => setMessagesPane("campus")}>
                  {t("shell.campusMessagesTab")}
                </button>
              </DialogClose>
              <DialogClose asChild>
                <button type="button" aria-pressed={messagesPane === "schedule"} onClick={() => setMessagesPane("schedule")}>
                  {t("shell.scheduleNoticesTab")}
                </button>
              </DialogClose>
              {campusMessageCenter && (
                <DialogClose asChild>
                  <button type="button" onClick={() => openService(campusMessageCenter)}>
                    {t("shell.openFullMessages")}
                  </button>
                </DialogClose>
              )}
            </div>
          </DialogContent>
        </Dialog>
      ) : undefined,
      <>
        {hasLiveMessages && campusMessageCenter && (
          <IconButton label={t("shell.openFullMessages")} onClick={() => openService(campusMessageCenter)}>
            <ExternalLink size={20} />
          </IconButton>
        )}
        {openNotificationSettings && (
          <IconButton label={t("shell.notificationSettings")} onClick={openNotificationSettings}>
            <Settings size={22} />
          </IconButton>
        )}
      </>,
    )
    const calendarIcon = <span className="kc-tile"><span className="kc-colored-service-icon" data-tone="indigo"><CalendarClock className="kc-service-glyph" aria-hidden="true" /></span></span>
    content = <>
      <div className="kc-inset kc-msg-search">
        <SearchButton label={t("shell.search")} onClick={() => move("search")} />
      </div>
      {hasLiveMessages && (
        <div className="kc-msg-switch" role="tablist">
          <button type="button" role="tab" aria-selected={messagesPane === "campus"} onClick={() => setMessagesPane("campus")}>
            {t("shell.campusMessagesTab")}
          </button>
          <button type="button" role="tab" aria-selected={messagesPane === "schedule"} onClick={() => setMessagesPane("schedule")}>
            {t("shell.scheduleNoticesTab")}
          </button>
        </div>
      )}
      {showEmbeddedCampusMessages ? (
        <div className="kc-embedded-page" data-campus-messages-embed="">
          {renderPage?.(campusMessageCenter.target.pluginId, campusMessageCenter.target.pageId)}
        </div>
      ) : (
        <section className="kc-notifications kc-notification-list" {...notificationFocus} tabIndex={-1} aria-label={t("shell.upcoming")}><h2>{t("shell.upcoming")}</h2>
          <div className="kc-notification-entries">
            {upcoming.length ? upcoming.map((entry) => {
              const date = formatScheduleDate(entry.date, dateFormat)
              const time = entry.category === "exam" && formatScheduleEntryTime(entry, t, schedule?.calendar)
              const seat = examSeatNumber(entry)
              const label = [date, time, entry.title, seat === undefined ? undefined : `${t("teaching.examSeat")} ${seat}`].filter(Boolean).join(" ")
              return <Row key={`${entry.id}:${entry.date}`} label={label} icon={calendarIcon} onClick={() => move("event", entry.id, entry.date)} />
            }) : <p className="kc-empty">{t("shell.noUpcoming")}</p>}
          </div>
          {calendar && <Row label={t("shell.teaching")} icon={<span className="kc-tile"><TeachingIcon /></span>} onClick={() => move("teaching")} />}
          {calendar && <Row label={t("timetable.original")} icon={calendarIcon} onClick={() => open(calendar)} />}
          {exams && <Row label={t("shell.openExams")} icon={<span className="kc-tile"><ExamsIcon /></span>} onClick={() => open(exams)} />}
        </section>
      )}
    </>
  } else if (screen === "event") {
    const event = item ? scheduleEntryOccurrence(schedule, item, occurrenceDate) : undefined
    const eventTime = event && event.category !== "exam" ? formatScheduleEntryTime(event, t, schedule?.calendar) : undefined
    pageHeader = header(t("shell.event"), backButton)
    content = event?.category === "exam" ? <TeachingExamDetails t={t} locale={locale} exam={event} calendar={schedule?.calendar} /> : event ? <section className="kc-notifications"><h2>{event.title}</h2>
      {event.date && <p><time dateTime={event.date}>{formatScheduleDate(event.date, dateFormat)}</time></p>}
      {eventTime && <p>{eventTime}</p>}
      {event.location && <p>{event.location}</p>}{event.note && <p>{event.note}</p>}
    </section> : <p className="kc-empty">{t("shell.eventUnavailable")}</p>
  } else if (screen === "services") {
    const pluginTile = plugins && <button type="button" className="kc-service" onClick={openPluginManager}>
      <span className="kc-tile"><span className="kc-colored-service-icon" data-tone="violet"><Puzzle className="kc-service-glyph" /></span></span><span>{t("shell.manager")}</span>
    </button>
    const showFavorites = !all && !filter
    const editServices = showFavorites && editing
    const selectCategory = (category?: string) => {
      setEditing(false)
      updateView({ filter: category, all: false })
    }
    const catalogServices = showFavorites ? services.filter(({ id }) => !favorites.includes(id)) : services
    content = <><div className="kc-inset"><SearchButton label={t("shell.search")} onClick={() => move("search", "服务")} /></div>
      {notice && <div className="kc-notice"><Info size={16} /><span>{t("shell.servicesNotice")}</span><IconButton label={t("shell.dismissNotice")} onClick={() => updateView({ notice: false })}><X size={15} /></IconButton></div>}
      <div className="kc-categories">
        <div className="kc-chips"><button type="button" aria-pressed={showFavorites} onClick={() => selectCategory()}>{t("shell.myServices")}</button>{categories.map((category) => <button type="button" key={category} aria-pressed={filter === category} onClick={() => selectCategory(category)}>{categoryLabel(category)}</button>)}</div>
        <Dialog modal>
          <DialogTrigger asChild><button type="button" ref={filterTrigger} className="kc-icon-button" aria-label={t("shell.filter")}><Filter size={18} /></button></DialogTrigger>
          <DialogContent className="kc-drawer" showCloseButton={false} aria-describedby={undefined} onCloseAutoFocus={(event) => {
            event.preventDefault()
            filterTrigger.current?.focus({ preventScroll: true })
            const chips = scroll.current?.querySelector<HTMLElement>(".kc-categories .kc-chips")
            if (chips) revealServiceCategory(chips)
          }}>
            <header><DialogTitle>{t("shell.filterTitle")}</DialogTitle><DialogClose asChild><button type="button" className="kc-icon-button" aria-label={t("shell.closeFilter")}><X size={18} /></button></DialogClose></header>
            <div className="kc-chips">
              <DialogClose asChild><button type="button" aria-pressed={showFavorites} onClick={() => selectCategory()}>{t("shell.myServices")}</button></DialogClose>
              {categories.map((category) => <DialogClose asChild key={category}><button type="button" aria-pressed={filter === category} onClick={() => selectCategory(category)}>{categoryLabel(category)}</button></DialogClose>)}
            </div>
          </DialogContent>
        </Dialog>
      </div>
      <button type="button" className="kc-action kc-action-link kc-mode" onClick={() => { setEditing(false); updateView({ filter: undefined, all: !all }) }}><ArrowLeftRight size={15} />{t(all ? "shell.useCategories" : "shell.useAll")}</button>
      {showFavorites && <section className="kc-service-section"><header><h2>{t("shell.myServices")}</h2><button type="button" className="kc-action kc-action-link" onClick={() => setEditing(!editing)}>{t(editing ? "shell.done" : "shell.edit")}</button></header>
        {favoritesList.length ? tiles(favoritesList, editServices) : <p className="kc-empty">{t("shell.addFavorite")}</p>}
      </section>}
      {all && !filter ? tiles(services, false, pluginTile) : displayed.map((category) => {
        const categoryServices = catalogServices.filter((service) => service.category === category)
        const extra = category === extensionCategory ? pluginTile : undefined
        return (categoryServices.length > 0 || extra) && <section key={category} className="kc-service-section">
          <h2>{categoryLabel(category)}</h2>{tiles(categoryServices, editServices, extra)}
        </section>
      })}
    </>
  } else if (screen === "personal-services") {
    const personal = services.filter(({ category }) => category !== "教务服务")
    pageHeader = header(t("shell.personalServices"), backButton)
    content = <section className="kc-service-section">
      {personal.length ? tiles(personal) : <p className="kc-empty">{t("shell.noPersonalServices")}</p>}
    </section>
  } else if (screen === "campus") {
    pageHeader = header(t("quotes.poems"))
    content = <QuotePage {...quotePage} key="poems" locale={locale} t={t} />
  } else if (screen === "profile") {
    const avatarPage = destinations.find(({ route }) => route === "avatar")
    const student = host("student-info")
    const settings = destinations.find(({ route }) => route === "settings")
    const theme = destinations.find(({ route }) => route === "theme")
    const accountLabel = t(signedIn ? "shell.signedIn" : "shell.hostAccount")
    content = <div className="kc-profile"><header className="kc-profile-hero">
      <div className="kc-profile-top">
        <div className="kc-profile-name"><span>{avatar ? <img src={avatar} alt="" /> : <UserRound size={30} />}</span><strong>{t("shell.university")}<small>{accountLabel}</small></strong></div>
        <div className="kc-profile-actions">{headerActions}{theme && <IconButton label={t("shell.changeTheme")} onClick={() => open(theme)}><Palette size={22} /></IconButton>}</div>
      </div>
      {headerBelow}
      {profileStatus && <ProfileStatus {...profileStatus} t={t} />}
    </header>
      <section className="kc-profile-group"><h2>{t("shell.apps")}</h2><div>
        <Row label={t("shell.personalServices")} onClick={() => move("personal-services")} />
        <Row label={t("quotes.poems")} onClick={() => move("campus")} />
        <Row label={t(hasLiveMessages ? "shell.liveMessagesTitle" : "shell.messages")} onClick={() => move("messages")} />
        {campusLifeServices.filter((s) => s !== campusMessageCenter).map((service) => (
          <Row key={service.id} label={labelFor(service)} onClick={() => openService(service)} />
        ))}
        {plugins && <Row label={t("shell.manager")} onClick={openPluginManager} />}
      </div></section>
      <section className="kc-profile-group"><h2>{t("shell.settings")}</h2><div>
        {avatarPage && <Row label={t("shell.avatar")} onClick={() => open(avatarPage)} />}
        {student && <Row label={t("shell.student")} onClick={() => open(student)} />}
        {openNotificationSettings && <Row label={t("shell.notificationSettings")} onClick={openNotificationSettings} />}
        {settings && <Row label={t("shell.hostSettings")} onClick={() => open(settings)} />}
        <Row label={t("shell.about")} onClick={() => move("about")} />
      </div></section>
      {accountActions && <section className="kc-profile-group"><h2>{t("shell.account")}</h2><div className="kc-inset">{accountActions}</div></section>}
    </div>
  } else if (screen === "about") {
    pageHeader = header(t("shell.about"), backButton)
    content = <section className="kc-inset kc-about"><h2>{packageInfo.name}</h2><p>v{packageInfo.version}</p>
        <Dialog>
          <DialogTrigger asChild><button type="button" className="kc-action">{t("shell.restore")}</button></DialogTrigger>
          <DialogContent className="kc-campus-dialog" showCloseButton={false} role="alertdialog">
            <DialogHeader>
              <DialogTitle>{t("shell.confirmRestore")}</DialogTitle>
              <DialogDescription>{t("shell.restoreDescription")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild><button type="button" className="kc-action">{t("shell.cancel")}</button></DialogClose>
              <DialogClose asChild><button type="button" className="kc-action kc-action-primary" onClick={restore}>{t("shell.confirm")}</button></DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {sidebarFooter}
      </section>
  } else if (screen === "search") {
    const term = query.trim().toLocaleLowerCase(locale)
    const matchingServices = term ? findServices(services, term) : []
    const matchingModern = t("quotes.modernKeywords").toLocaleLowerCase(locale).includes(term)
    const matchingPoetry = t("quotes.poemKeywords").toLocaleLowerCase(locale).includes(term)
    const searchLabel = t("shell.search")
    pageHeader = <><header className="kc-search-header"><label className="kc-search"><Search size={17} /><input aria-label={searchLabel} placeholder={searchLabel} value={query} onChange={(event) => setQuery(event.target.value)} autoFocus /></label>{headerActions}<button type="button" className="kc-action kc-action-link" onClick={back}>{t("shell.cancel")}</button></header>{headerBelow}</>
    content = <>
      {!term && <div className="kc-search-types">
        <button type="button" className="kc-service" onClick={() => move("services")}><span className="kc-tile"><MoreIcon size={21} /></span>{t("shell.apps")}</button>
        <button type="button" className="kc-service" onClick={() => move("messages")}><span className="kc-tile"><img alt="" src={tabArtwork.messages.idle} width={24} height={22} /></span>{t("shell.messages")}</button>
        <button type="button" className="kc-service" onClick={() => move("campus")}><span className="kc-tile"><img alt="" src={tabArtwork.campus.idle} width={24} height={22} /></span>{t("quotes.poems")}</button>
      </div>}
      {term && matchingServices.map((service) => <Row key={service.id} label={labelFor(service)} icon={<span className="kc-tile"><ServiceIcon service={service} /></span>} onClick={() => openService(service)} />)}
      {term && matchingModern && <Row label={t("quotes.modern")} icon={<span className="kc-tile"><span className="kc-colored-service-icon" data-tone="indigo"><BookOpenText className="kc-service-glyph" /></span></span>} onClick={() => move("modern-quote")} />}
      {term && matchingPoetry && <Row label={t("quotes.poems")} icon={<span className="kc-tile"><img alt="" src={tabArtwork.campus.idle} width={24} height={22} /></span>} onClick={() => move("campus")} />}
      {term && !matchingServices.length && !matchingModern && !matchingPoetry && <p className="kc-empty">{t("shell.noResults")}</p>}
    </>
  } else {
    const original = host("schedule")
    const avatarPage = destinations.find(({ route }) => route === "avatar")
    const academic = services.filter(({ category, target }) => category === "教务服务" && target.pluginId !== "orahako.schedule" && target.pluginId !== "orahako.overview")
    const academicStudent = signedIn ? student : undefined
    const academicAvatar = signedIn ? avatar : undefined
    content = <>
      {screen === "teaching" && <TeachingHome locale={locale} t={t} avatar={academicAvatar} student={academicStudent} schedule={schedule}
        services={academic} renderIcon={(service) => <ServiceIcon service={service} />} openService={openService}
        loadAnnouncement={loadAnnouncement} examView={examView} setExamView={(value) => updateView({ examView: value })}
        openEntry={(entry, date) => move(entry.category === "exam" ? "teaching-exam" : "course", entry.category === "exam" ? entry.id : encodeURIComponent(entry.id), date)} />}
      {screen === "teaching-profile" && <TeachingProfile t={t} avatar={academicAvatar} student={academicStudent}
        openInfo={() => move("teaching-personal-info")} openLanguage={setLocale && (() => move("teaching-language"))} />}
      {screen === "teaching-personal-info" && <TeachingPersonalInfo t={t} avatar={academicAvatar} student={academicStudent}
        loading={signedIn && studentLoading} error={signedIn && studentError} retry={retryStudent}
        openAvatar={signedIn && avatarPage ? () => open(avatarPage) : undefined} />}
      {screen === "teaching-exam" && <TeachingExamDetails t={t} locale={locale} calendar={schedule?.calendar}
        exam={schedule?.allEntries.find(({ id, category }) => id === item && category === "exam")} />}
      {screen === "teaching-language" && <div className="kc-academic-language">
        {(["zh", "en"] as const).map((language) => <label key={language}><span>{language === "zh" ? "中文" : "English"}</span>
          <input type="radio" name="kc-academic-language" checked={locale === language} onChange={() => setLocale?.(language)} />
        </label>)}
      </div>}
      {(screen === "timetable" || screen === "course") && <Timetable schedule={schedule} screen={screen} item={item} occurrenceDate={occurrenceDate} move={move} locale={locale} t={t} openOriginal={original && (() => open(original))}
        selection={timetableSelection} onSelect={selectTimetable} />}
    </>
  }

  const detailTitle = teachingDetails ? t(screen === "teaching-language" ? "teaching.language" : screen === "teaching-exam" ? "teaching.examDetails" : "teaching.personalInfo") : undefined
  const active = hostContent === undefined && tabs.find((id) => id === screen)
  return <>
    {showServices && <div className="kc-services-top">{header(t("shell.serviceCenter"), undefined,
      openMarketplace && <IconButton label={t("shell.marketplace")} onClick={openMarketplace}><Store size={22} /></IconButton>)}</div>}
    {hostContent !== undefined && <div className="kc-host-top">{header(hostTitle ?? t("shell.host"), backButton)}</div>}
    {teaching && <div className="kc-academic-top">{header(t("shell.teaching"),
      <IconButton label={t(screen === "course" ? "shell.back" : "shell.closeTeaching")} onClick={screen === "course" ? back : closeTeaching}><ChevronLeft size={28} /></IconButton>)}
      {detailTitle && <div className="kc-academic-subheader">
        <IconButton label={t("shell.back")} onClick={back}><ChevronLeft size={27} /></IconButton><h2>{detailTitle}</h2>
      </div>}
    </div>}
    {pageHeader && <div className="kc-page-top" data-top-screen={screen}>{pageHeader}</div>}
    <div className={hostContent === undefined ? "kc-page" : "kc-page kc-host-scroll"} data-shell-main={hostContent === undefined ? undefined : ""} ref={scroll} data-screen={screen}>
      {!(hostContent === undefined && screen === "today") && <div className="kc-banner-slot">{banner}</div>}
      {content}
    </div>
    {marketNavigation ? <nav className="kc-nav" aria-label={t("shell.marketplace")}>
      {marketNavigation.map(({ id, label, icon: Icon, badge: Badge, selected, onClick }) => <button key={id} type="button" aria-current={selected ? "page" : undefined} onClick={onClick}>
        <span className="kc-market-tab-icon" aria-hidden="true"><Icon className="kc-market-glyph" />{Badge && <Badge />}</span><span>{label}</span>
      </button>)}
    </nav> : teaching ? !teachingDetails && screen !== "course" && <nav className="kc-teaching-nav" aria-label={t("shell.teachingNavigation")}>
      <button type="button" aria-current={screen === "teaching" ? "page" : undefined} onClick={() => { if (screen !== "teaching") move("teaching") }}><img src={teachingHomeArt} width={24} height={24} alt="" />{t("shell.teachingHome")}</button>
      <button type="button" aria-current={screen === "timetable" ? "page" : undefined} onClick={() => { if (screen !== "timetable") move("timetable") }}><TimetableIcon />{t("timetable.title")}</button>
      <button type="button" aria-current={screen === "teaching-profile" ? "page" : undefined} onClick={() => { if (screen !== "teaching-profile") move("teaching-profile") }}><TeachingProfileIcon />{t("shell.profile")}</button>
    </nav> : active && <nav className="kc-nav" aria-label={t("shell.navigation")}>{tabs.map((id) => <button type="button" key={id} aria-current={active === id ? "page" : undefined} onClick={() => { if (active !== id) move(id) }}><img alt="" src={tabArtwork[id][active === id ? "active" : "idle"]} width={25} height={23} /><span>{id === "messages" && hasLiveMessages ? t("shell.liveMessagesTab") : t(`shell.${id}`)}</span></button>)}</nav>}
  </>
}
