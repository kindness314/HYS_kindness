import {
  ArrowLeft, ArrowLeftRight, Bell, BookOpen, BookOpenText, Building2, CalendarClock, CalendarDays,
  ChartNoAxesColumnIncreasing, ChevronRight, ClipboardCheck, ClipboardList, CreditCard, FileText,
  Filter, GraduationCap, Grid2X2, House, Info, LayoutGrid, Palette, Puzzle, Search, Settings, Store, UserRound, Wallet, X,
} from "lucide-react"
import type { PluginLocale, PluginManifest, ScheduleEffectiveSnapshot } from "@orahako/sdk"
import { Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger, useBackLayer } from "@orahako/ui-primitives"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { findServices, rankShortcuts, type HostDestination, type Service, type ServiceUsage } from "./catalog"
import { campusDictionary, campusTranslators, dateLocales, type CampusTranslator } from "./dictionary"
import { isTeaching, type Screen } from "./navigation"
import { QuotePage, type QuotePageProps } from "./quote-page"
import { Timetable } from "./timetable"

const tabs = [
  { id: "today", Icon: House },
  { id: "messages", Icon: CalendarClock },
  { id: "services", Icon: Grid2X2 },
  { id: "campus", Icon: BookOpen },
  { id: "profile", Icon: UserRound },
] as const

const serviceIcons = {
  "orahako.schedule": GraduationCap,
  "orahako.overview": GraduationCap,
  "orahako.grades": ChartNoAxesColumnIncreasing,
  "orahako.exams": ClipboardList,
  "orahako.makeup-exams": ClipboardCheck,
  "orahako.school-schedule": CalendarClock,
  "orahako.free-rooms": Building2,
  "orahako.labor": ClipboardCheck,
  "orahako.training-plan": BookOpenText,
  "orahako.credits": FileText,
  "orahako.evaluation": ClipboardCheck,
  "orahako.student-info": UserRound,
  "orahako.comprehensive": ChartNoAxesColumnIncreasing,
  "kindness.ecard": CreditCard,
  "orahako.ecard": CreditCard,
  "kindness.epay": Wallet,
  "orahako.epay": Wallet,
}

interface Props {
  screen: Screen
  locale?: PluginLocale
  t?: CampusTranslator
  packageInfo: Pick<PluginManifest, "name" | "version">
  item?: string
  move: (screen: Screen, item?: string) => void
  open: (target: HostDestination) => void
  back: () => void
  restore: () => void
  services: readonly Service[]
  destinations: readonly HostDestination[]
  favorites: readonly string[]
  toggleFavorite: (id: string) => void
  usage?: ServiceUsage
  recordUse: (id: string) => void
  quotePage: QuotePageProps
  schedule?: ScheduleEffectiveSnapshot
  refreshSchedule?: () => Promise<void>
  openNotificationSettings?: () => void
  avatar?: string | null
  closeTeaching: () => void
  signedIn: boolean
  hostContent?: ReactNode
  hostTitle?: string
  headerActions?: ReactNode
  headerBelow?: ReactNode
  accountActions?: ReactNode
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
  return <Icon className="kc-service-glyph" />
}

function formatScheduleDate(value: string | undefined, format: Intl.DateTimeFormat) {
  if (!value) return ""
  const date = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(date) ? format.format(date) : value
}

export function CampusView({ screen, locale = "zh", t = campusTranslators[locale], packageInfo, item, move, open, back, restore, services, destinations, favorites, toggleFavorite, usage, recordUse, quotePage, schedule, refreshSchedule, openNotificationSettings, avatar, closeTeaching, signedIn, hostContent, hostTitle, headerActions, headerBelow, accountActions }: Props) {
  const [filter, setFilter] = useState<string>()
  const [drawer, setDrawer] = useState(false)
  const [editing, setEditing] = useState(false)
  const [all, setAll] = useState(false)
  const [notice, setNotice] = useState(true)
  const [query, setQuery] = useState("")
  const scroll = useRef<HTMLDivElement>(null)
  const showServices = hostContent === undefined && screen === "services"
  const teaching = hostContent === undefined && isTeaching(screen)
  const notifications = hostContent === undefined && (screen === "messages" || screen === "notifications" || screen === "event")
  const closeDrawer = () => setDrawer(false)
  useBackLayer(closeDrawer, showServices && drawer)
  useEffect(() => {
    scroll.current?.scrollTo(0, 0)
    if (screen !== "search") setQuery("")
    setDrawer(false)
  }, [screen, item, hostContent !== undefined])
  useEffect(() => {
    if (teaching || notifications) void refreshSchedule?.().catch(() => {})
  }, [teaching, notifications, refreshSchedule])
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(dateLocales[locale], {
    dateStyle: "medium", timeZone: "UTC",
  }), [locale])

  const host = (plugin: string) => destinations.find(({ pluginId }) => pluginId === `orahako.${plugin}`)
  const plugins = destinations.find(({ pluginId, pageId }) => pluginId === "orahako.plugin-manager" && pageId === "plugins")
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
  const backButton = <IconButton label={t("shell.back")} onClick={back}><ArrowLeft size={23} /></IconButton>
  const header = (title: string, left?: ReactNode, right?: ReactNode) => <>
    <Header title={title} left={left} right={<>{headerActions}{right}</>} />{headerBelow}
  </>

  const tiles = (items: readonly Service[], edit = false, trailing?: ReactNode) => <div className="kc-grid">
    {items.map((service) => <button type="button" key={service.id} className="kc-service" onClick={() => edit ? toggleFavorite(service.id) : openService(service)} aria-pressed={edit ? favorites.includes(service.id) : undefined}>
      <span className="kc-tile" data-tone={service.category}><ServiceIcon service={service} />{edit && <i>{favorites.includes(service.id) ? "−" : "+"}</i>}</span>
      <span>{labelFor(service)}</span>
    </button>)}
    {trailing}
  </div>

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
            return <button type="button" className="kc-service" key={service.id} aria-label={fullLabel} onClick={() => openService(service)}><span className="kc-tile" data-tone={service.category}><ServiceIcon service={service} /></span><span title={fullLabel}>{label}</span></button>
          })}
          <button type="button" className="kc-service" onClick={() => move("services")}><span className="kc-tile"><Grid2X2 size={23} /></span><span>{t("shell.more")}</span></button>
        </div>
      </section>
      <section className="kc-feed"><h2>{t("quotes.modern")}</h2><QuotePage {...quotePage} locale={locale} t={t} compact openFull={() => move("modern-quote")} /></section>
    </>
  } else if (screen === "modern-quote") {
    content = <>{header(t("quotes.modern"), backButton)}<QuotePage {...quotePage} key="modern" locale={locale} t={t} /></>
  } else if (screen === "messages" || screen === "notifications") {
    const calendar = host("schedule")
    const exams = host("exams")
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: schedule?.calendar?.timeZone ?? "Asia/Shanghai" }).format(new Date())
    const upcoming = (schedule?.allEntries ?? []).filter((entry) => entry.category !== "course" && entry.date && entry.date >= today)
      .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || (a.time?.startMinute ?? 0) - (b.time?.startMinute ?? 0)).slice(0, 12)
    content = <>{header(t("shell.messages"), screen === "notifications" ? backButton : undefined,
      openNotificationSettings && <IconButton label={t("shell.notificationSettings")} onClick={openNotificationSettings}><Settings size={22} /></IconButton>)}
      <section className="kc-notifications"><h2>{t("shell.upcoming")}</h2>
        {upcoming.length ? upcoming.map((entry) => <Row key={entry.id} label={`${formatScheduleDate(entry.date, dateFormat)} ${entry.title}`} icon={<CalendarClock size={20} />} onClick={() => move("event", entry.id)} />) : <p className="kc-empty">{t("shell.noUpcoming")}</p>}
      </section>
      {calendar && <Row label={t("shell.teaching")} icon={<CalendarDays size={21} />} onClick={() => move("teaching")} />}
      {calendar && <Row label={t("timetable.original")} icon={<CalendarClock size={21} />} onClick={() => open(calendar)} />}
      {exams && <Row label={t("shell.openExams")} icon={<ClipboardList size={21} />} onClick={() => open(exams)} />}
    </>
  } else if (screen === "event") {
    const event = schedule?.allEntries.find(({ id }) => id === item)
    content = <>{header(t("shell.event"), backButton)}{event ? <section className="kc-notifications"><h2>{event.title}</h2>
      {event.date && <p><time dateTime={event.date}>{formatScheduleDate(event.date, dateFormat)}</time></p>}{event.location && <p>{event.location}</p>}{event.note && <p>{event.note}</p>}
    </section> : <p className="kc-empty">{t("shell.eventUnavailable")}</p>}</>
  } else if (screen === "services") {
    const pluginTile = plugins && <button type="button" className="kc-service" onClick={() => open(plugins)}>
      <span className="kc-tile"><Puzzle className="kc-service-glyph" /></span><span>{t("shell.manager")}</span>
    </button>
    content = <><div className="kc-inset"><SearchButton label={t("shell.search")} onClick={() => move("search", "服务")} /></div>
      {notice && <div className="kc-notice"><Info size={16} /><span>{t("shell.servicesNotice")}</span><IconButton label={t("shell.dismissNotice")} onClick={() => setNotice(false)}><X size={15} /></IconButton></div>}
      <div className="kc-categories">
        <div className="kc-chips"><button type="button" aria-pressed={!filter} onClick={() => setFilter(undefined)}>{t("shell.myServices")}</button>{categories.map((category) => <button type="button" key={category} aria-pressed={filter === category} onClick={() => setFilter(category)}>{categoryLabel(category)}</button>)}</div>
        <IconButton label={t("shell.filter")} onClick={() => setDrawer(true)}><Filter size={18} /></IconButton>
      </div>
      <button type="button" className="kc-mode" onClick={() => { setFilter(undefined); setAll(!all) }}><ArrowLeftRight size={15} />{t(all ? "shell.useCategories" : "shell.useAll")}</button>
      {!all && !filter && <section className="kc-service-section"><header><h2>{t("shell.myServices")}</h2><button type="button" onClick={() => setEditing(!editing)}>{t(editing ? "shell.done" : "shell.edit")}</button></header>
        {favoritesList.length ? tiles(favoritesList, editing) : <button type="button" className="kc-empty" onClick={() => setEditing(true)}>{t("shell.addFavorite")}</button>}
      </section>}
      {all && !filter ? tiles(services, editing, pluginTile) : displayed.map((category) => <section key={category} className="kc-service-section">
        <h2>{categoryLabel(category)}</h2>{tiles(services.filter((service) => service.category === category), editing, category === extensionCategory ? pluginTile : undefined)}
      </section>)}
      {drawer && <div className="kc-scrim" onClick={closeDrawer}><section className="kc-drawer" role="dialog" aria-modal="true" aria-label={t("shell.filterTitle")} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") closeDrawer() }}>
        <header><h2>{t("shell.filterTitle")}</h2><IconButton label={t("shell.closeFilter")} onClick={closeDrawer}><X size={18} /></IconButton></header>
        <div className="kc-chips"><button type="button" autoFocus aria-pressed={!filter} onClick={() => { setFilter(undefined); closeDrawer() }}>{t("shell.myServices")}</button>{categories.map((category) => <button type="button" key={category} aria-pressed={filter === category} onClick={() => { setFilter(category); closeDrawer() }}>{categoryLabel(category)}</button>)}</div>
      </section></div>}
    </>
  } else if (screen === "personal-services") {
    const personal = services.filter(({ category }) => category !== "教务服务")
    content = <>{header(t("shell.personalServices"), backButton)}<section className="kc-service-section">
      {personal.length ? tiles(personal) : <p className="kc-empty">{t("shell.noPersonalServices")}</p>}
    </section></>
  } else if (screen === "campus") {
    content = <>{header(t("quotes.poems"))}<QuotePage {...quotePage} key="poems" locale={locale} t={t} /></>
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
      <div className="kc-profile-cards">
        <button type="button" onClick={() => move("personal-services")}><span className="kc-tile"><UserRound size={21} /></span><strong>{t("shell.personalServices")}</strong><ChevronRight size={15} /></button>
        <button type="button" onClick={() => move("campus")}><span className="kc-tile"><BookOpen size={21} /></span><strong>{t("quotes.poems")}</strong><ChevronRight size={15} /></button>
      </div>
    </header>
      <section className="kc-profile-group"><h2>{t("shell.apps")}</h2><div>
        <Row label={t("shell.messages")} onClick={() => move("messages")} />
        {plugins && <Row label={t("shell.manager")} onClick={() => open(plugins)} />}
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
    content = <>{header(t("shell.about"), backButton)}
      <section className="kc-inset kc-about"><h2>{packageInfo.name}</h2><p>v{packageInfo.version}</p>
        <Dialog>
          <DialogTrigger asChild><Button type="button" variant="outline">{t("shell.restore")}</Button></DialogTrigger>
          <DialogContent showCloseButton={false} role="alertdialog">
            <DialogHeader>
              <DialogTitle>{t("shell.confirmRestore")}</DialogTitle>
              <DialogDescription>{t("shell.restoreDescription")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild><Button type="button" variant="outline">{t("shell.cancel")}</Button></DialogClose>
              <DialogClose asChild><Button type="button" onClick={restore}>{t("shell.confirm")}</Button></DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </section>
    </>
  } else if (screen === "search") {
    const term = query.trim().toLocaleLowerCase(locale)
    const matchingServices = term ? findServices(services, term) : []
    const matchingModern = t("quotes.modernKeywords").toLocaleLowerCase(locale).includes(term)
    const matchingPoetry = t("quotes.poemKeywords").toLocaleLowerCase(locale).includes(term)
    const searchLabel = t("shell.search")
    content = <><header className="kc-search-header"><label className="kc-search"><Search size={17} /><input aria-label={searchLabel} placeholder={searchLabel} value={query} onChange={(event) => setQuery(event.target.value)} autoFocus /></label>{headerActions}<button type="button" onClick={back}>{t("shell.cancel")}</button></header>{headerBelow}
      {!term && <div className="kc-search-types">
        <button type="button" className="kc-service" onClick={() => move("services")}><span className="kc-tile"><Grid2X2 size={21} /></span>{t("shell.apps")}</button>
        <button type="button" className="kc-service" onClick={() => move("messages")}><span className="kc-tile"><Bell size={21} /></span>{t("shell.messages")}</button>
        <button type="button" className="kc-service" onClick={() => move("campus")}><span className="kc-tile"><BookOpen size={21} /></span>{t("quotes.poems")}</button>
      </div>}
      {term && matchingServices.map((service) => <Row key={service.id} label={labelFor(service)} icon={<ServiceIcon service={service} />} onClick={() => openService(service)} />)}
      {term && matchingModern && <Row label={t("quotes.modern")} icon={<BookOpen size={21} />} onClick={() => move("modern-quote")} />}
      {term && matchingPoetry && <Row label={t("quotes.poems")} icon={<BookOpen size={21} />} onClick={() => move("campus")} />}
      {term && !matchingServices.length && !matchingModern && !matchingPoetry && <p className="kc-empty">{t("shell.noResults")}</p>}
    </>
  } else {
    const original = host("schedule")
    const academic = services.filter(({ category, target }) => category === "教务服务" && target.pluginId !== "orahako.schedule")
    const student = host("student-info")
    const date = new Intl.DateTimeFormat("sv-SE", { timeZone: schedule?.calendar?.timeZone ?? "Asia/Shanghai" }).format(new Date())
    const coursesToday = screen === "teaching" ? (schedule?.allEntries ?? []).filter((entry) => entry.category === "course" && entry.date === date)
      .sort((a, b) => (a.sections?.startSection ?? a.time?.startMinute ?? 0) - (b.sections?.startSection ?? b.time?.startMinute ?? 0)) : []
    content = <>{header(t("shell.teaching"), <div className="kc-teaching-toolbar">{backButton}<IconButton label={t("shell.closeTeaching")} onClick={closeTeaching}><X size={23} /></IconButton></div>)}
      {screen === "teaching" && <div className="kc-teaching-home"><h2>{categoryLabel("教务服务")}</h2><div className="kc-grid">
        {original && <button type="button" className="kc-service" onClick={() => move("timetable")}><span className="kc-tile"><CalendarDays size={23} /></span>{t("timetable.title")}</button>}
        {academic.map((service) => <button type="button" className="kc-service" key={service.id} onClick={() => openService(service)}><span className="kc-tile" data-tone={service.category}><ServiceIcon service={service} /></span>{service.label}</button>)}
      </div><section className="kc-teaching-today"><h2>{t("shell.todayCourses")}</h2>
        {coursesToday.length ? coursesToday.map((entry) => <Row key={entry.id} label={entry.title} onClick={() => move("course", encodeURIComponent(entry.id))} />) : <p className="kc-empty">{t("shell.noTodayCourses")}</p>}
      </section></div>}
      {screen === "teaching-profile" && <section className="kc-profile-group"><h2>{t("shell.profile")}</h2><div>
        {student && <Row label={student.label} onClick={() => open(student)} />}
      </div></section>}
      {(screen === "timetable" || screen === "course") && <Timetable schedule={schedule} screen={screen} item={item} move={move} locale={locale} t={t} openOriginal={original && (() => open(original))} />}
    </>
  }

  const active = hostContent === undefined && (tabs.find(({ id }) => id === screen)?.id ?? (screen === "about" || screen === "personal-services" ? "profile" : screen === "modern-quote" ? "today" : notifications ? "messages" : undefined))
  return <>
    {showServices && <div className="kc-services-top">{header(t("shell.serviceCenter"), undefined, plugins && <IconButton label={t("shell.manager")} onClick={() => open(plugins)}><Store size={23} /></IconButton>)}</div>}
    {hostContent !== undefined && <div className="kc-host-top">{header(hostTitle ?? t("shell.host"), backButton)}</div>}
    <div className={hostContent === undefined ? "kc-page" : "kc-page kc-host-scroll"} data-shell-main={hostContent === undefined ? undefined : ""} ref={scroll} data-screen={screen}>{content}</div>
    {teaching ? <nav className="kc-teaching-nav" aria-label={t("shell.teachingNavigation")}>
      <button type="button" aria-current={screen === "teaching" ? "page" : undefined} onClick={() => { if (screen !== "teaching") move("teaching") }}><House size={21} />{t("shell.teachingHome")}</button>
      <button type="button" aria-current={screen === "timetable" || screen === "course" ? "page" : undefined} onClick={() => { if (screen !== "timetable") move("timetable") }}><CalendarDays size={21} />{t("timetable.title")}</button>
      <button type="button" aria-current={screen === "teaching-profile" ? "page" : undefined} onClick={() => { if (screen !== "teaching-profile") move("teaching-profile") }}><UserRound size={21} />{t("shell.profile")}</button>
    </nav> : <nav className="kc-nav" aria-label={t("shell.navigation")}>{tabs.map(({ id, Icon }) => <button type="button" key={id} aria-current={active === id ? "page" : undefined} onClick={() => { if (active !== id || screen !== id) move(id) }}><Icon size={22} /><span>{t(`shell.${id}`)}</span></button>)}</nav>}
  </>
}
