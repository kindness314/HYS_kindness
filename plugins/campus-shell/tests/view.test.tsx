import type { ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { buildCatalog } from "../src/catalog"
import manifest from "../manifest.json"
import type { Screen } from "../src/navigation"
import { CampusView } from "../src/view"

const destinations = [
  { pluginId: "orahako.schedule", pageId: "index", label: "日程" },
  { pluginId: "kindness.epay", pageId: "index", label: "缴费查询" },
  { pluginId: "orahako.evaluation", pageId: "index", label: "教学评价" },
  { pluginId: "orahako.school-schedule", pageId: "index", label: "全校课表" },
  { pluginId: "orahako.profile", pageId: "me", label: "我的", route: "me" },
  { pluginId: "orahako.profile", pageId: "avatar", label: "自定义头像", route: "avatar" },
  { pluginId: "orahako.plugin-manager", pageId: "plugins", label: "插件", route: "plugins" },
  { pluginId: "orahako.labor", pageId: "index", label: "劳动实践课平台" },
  { pluginId: "orahako.settings", pageId: "index", label: "设置", route: "settings" },
  { pluginId: "orahako.shell", pageId: "theme", label: "界面主题", route: "theme" },
]
const noop = () => {}

function render(screen: Screen, options: Partial<ComponentProps<typeof CampusView>> = {}) {
  return renderToStaticMarkup(<CampusView
    screen={screen} move={noop} open={noop} back={noop} restore={noop} closeTeaching={noop}
    packageInfo={manifest}
    services={buildCatalog(destinations)} destinations={destinations} favorites={[]} toggleFavorite={noop}
    recordUse={noop}
    signedIn={false} quotePage={{ ready: false, loadQuotes: async () => [], chooseQuote: () => false }}
    openNotificationSettings={noop}
    {...options}
  />)
}

afterEach(() => vi.useRealTimers())

describe("campus shell entry points", () => {
  it("renders only local controls for recommendations and services", () => {
    const home = render("today")
    expect(home).toContain("现代视野")
    expect(home).toContain("<span>诗词</span>")
    expect(render("campus")).toContain("每日诗词")
    expect(render("modern-quote")).toContain("现代视野")
    expect(home).toContain('title="缴费查询">缴费查询</span>')
    expect(home).toContain('title="劳动实践课平台">劳动实践…</span>')
    expect(home).not.toContain("插件管理")
    expect(home).toContain("缴费查询")
    expect(home).not.toContain("综合支付平台")
    for (const screen of ["today", "messages", "notifications", "services", "search", "profile", "campus"] satisfies Screen[]) {
      expect(render(screen)).not.toMatch(/<a\b[^>]*\bhref=/)
    }
  })

  it("shows schedule notices with an internal settings entry", () => {
    const notices = render("messages")
    expect(notices).toContain("日程通知")
    expect(notices).toContain("近期安排")
    expect(notices.match(/通知设置/g)).toHaveLength(1)
    expect(notices).not.toContain("消息中心")
    expect(notices).toContain("原版日程")
    expect(render("timetable")).toContain("原版日程")
  })

  it("puts academic functions under the teaching entrance", () => {
    expect(render("today")).toContain("本科教务")
    expect(render("teaching")).toContain("我的评教")
    expect(render("teaching")).toContain("近期考试")
    expect(render("teaching")).toContain("今日课程")
    expect(render("teaching")).toContain("课表")
  })

  it("shows the school-wide timetable and sorts mixed course times chronologically", () => {
    vi.setSystemTime(new Date("2026-09-08T03:00:00Z"))
    const base = { category: "course" as const, sourceId: "test", sourcePluginId: "test", date: "2026-09-08", weekDay: 2 }
    const markup = render("teaching", { schedule: {
      entries: [], sources: [], calendar: { periods: [{ section: 8, startTime: "15:00", endTime: "15:45" }] },
      allEntries: [
        { ...base, id: "late", title: "下午课程", sections: { startSection: 8, endSection: 8 } },
        { ...base, id: "early", title: "早间课程", time: { startMinute: 480, endMinute: 525 } },
      ],
    } })
    expect(markup).toContain("全校课表查询")
    expect(markup).toContain("办理")
    expect(markup).toMatch(/早间课程.*下午课程/)
  })

  it("counts only ongoing or future exams and keeps timed-unknown exams for today", () => {
    vi.setSystemTime(new Date("2026-09-08T03:00:00Z"))
    const base = { category: "exam" as const, sourceId: "test", sourcePluginId: "test", date: "2026-09-08", weekDay: 2 }
    const markup = render("teaching", { schedule: {
      entries: [], sources: [], calendar: { timeZone: "Asia/Shanghai", periods: [] },
      allEntries: [
        { ...base, id: "ended", title: "刚结束", time: { startMinute: 600, endMinute: 660 } },
        { ...base, id: "ongoing", title: "进行中", time: { startMinute: 600, endMinute: 661 } },
        { ...base, id: "unknown", title: "待定时间" },
        { ...base, id: "tomorrow", title: "明天", date: "2026-09-09", weekDay: 3, time: { startMinute: 480, endMinute: 540 } },
      ],
    } })
    expect(markup).toContain("近期考试<sup>3</sup>")
  })

  it("renders exam date, time, room and seat from both exam entry points", () => {
    const exam = { id: "exam:1", sourceId: "exams", sourcePluginId: "orahako.exams", category: "exam" as const,
      title: "物理期末", date: "2026-09-08", weekDay: 2, location: "C204", time: { startMinute: 480, endMinute: 600 },
      metadata: { seatNumber: "A17" } }
    const schedule = { entries: [], sources: [], allEntries: [exam] }
    const markup = render("teaching-exam", { item: exam.id, schedule })
    expect(markup).toContain("物理期末")
    expect(markup).toContain("08:00–10:00")
    expect(markup).toContain("C204")
    expect(markup).toContain("A17")
    const notification = render("event", { item: exam.id, schedule })
    expect(notification).toContain("08:00–10:00")
    expect(notification).toContain("C204")
    expect(notification).toContain("A17")
    expect(markup).not.toContain("本科教务导航")
    expect(render("teaching-exam", { item: "gone", schedule })).toContain("考试详情暂不可用")
  })

  it("renders the chosen occurrence and time for a weekly personal event", () => {
    const entry = { id: "personal:1", sourceId: "personal", sourcePluginId: "orahako.schedule", category: "personal" as const,
      title: "社团活动", weekDay: 3, time: { startMinute: 1140, endMinute: 1200 } }
    const markup = render("event", { item: entry.id, occurrenceDate: "2026-09-09", schedule: { entries: [], sources: [], allEntries: [entry] } })
    expect(markup).toContain('dateTime="2026-09-09"')
    expect(markup).toContain("19:00–20:00")
  })

  it("includes the saved status in the edit button's accessible name", () => {
    expect(render("profile", { profileStatus: { value: "今天在图书馆", save: noop, ready: true } }))
      .toContain('aria-label="编辑状态 · 今天在图书馆"')
  })

  it("shows student data only in signed-in academic profiles", () => {
    const student = { name: "测试学员", studentId: "TEST-01", department: "测试学院" }
    const profile = render("teaching-profile", { signedIn: true, student, setLocale: noop })
    expect(profile).toContain("个人信息")
    expect(profile).toContain("语言设置")
    expect(profile).toContain(student.name)
    const details = render("teaching-personal-info", { signedIn: true, student })
    expect(details).toContain("所属学院")
    expect(details).toContain(student.department)
    expect(details).not.toContain("本科教务导航")
    expect(render("teaching-personal-info", { student })).not.toContain(student.studentId)
  })

  it("separates personal services from profile preferences", () => {
    expect(render("personal-services")).toContain("缴费查询")
    expect(render("profile")).toContain("个人服务")
    expect(render("services")).not.toContain("个人服务")
    expect(render("services")).toMatch(/<h2>酸橙盒扩展<\/h2><div class="kc-grid">.*<span>插件管理<\/span>/)
    expect(render("services").match(/插件管理/g)).toHaveLength(1)
    expect(render("profile")).toContain("插件管理")
    expect(render("profile")).toContain("自定义头像")
    expect(render("profile")).toContain('aria-label="切换主题"')
    expect(render("teaching-profile")).not.toContain("酸橙盒个人中心")
  })

  it("shows shell footer contributions in About without repeating the profile entry in My", () => {
    const footer = <><a href="/?route=me">酸橙盒个人中心</a><a href="/?route=about">宿主版本信息</a></>
    expect(render("about", { sidebarFooter: footer })).toContain("宿主版本信息")
    expect(render("profile", { sidebarFooter: footer })).not.toContain("酸橙盒个人中心")
  })

  it("adds the marketplace toolbar entry only when market access is available", () => {
    expect(render("services", { openMarketplace: noop })).toContain('aria-label="插件市场"')
    expect(render("services")).not.toContain('aria-label="插件市场"')
  })

  it("uses the host market tabs in place of the campus bottom bar", () => {
    const icon = () => <svg />
    const html = render("today", { hostContent: <p>Market content</p>, marketNavigation: [
      { id: "discover", label: "发现", icon, selected: false, onClick: noop },
      { id: "installed", label: "已安装", icon, selected: true, onClick: noop },
    ] })
    expect(html).toMatch(/aria-label="插件市场".*发现.*aria-current="page".*已安装/)
    expect(html).not.toContain('aria-label="底部导航"')
  })

  it.each(["search", "event", "about", "personal-services", "modern-quote", "course"] as const)("hides all bottom tabs on %s", (screen) => {
    expect(render(screen)).not.toContain("<nav")
  })

  it("keeps root navigation and hides it on host detail pages", () => {
    expect(render("today")).toContain('aria-label="底部导航"')
    expect(render("teaching")).toContain('aria-label="本科教务导航"')
    expect(render("today", { hostContent: <p>Plugin detail</p> })).not.toContain("<nav")
  })

  it("shows a favorite service only in My Services on the grouped service page", () => {
    const services = buildCatalog(destinations)
    const favorite = services.find(({ target }) => target.pluginId === "orahako.labor")!
    const markup = render("services", { services, favorites: [favorite.id] })
    expect(markup.match(/劳动实践课平台/g)).toHaveLength(1)
  })

  it("opens host settings from My and puts shell restoration in About", () => {
    const profile = render("profile")
    expect(profile).toContain("酸橙盒设置")
    expect(profile).not.toContain("通用设置")
    expect(profile).not.toContain("恢复默认界面")
    expect(render("about")).toMatch(/<button\b[^>]*aria-haspopup="dialog"[^>]*>恢复默认界面<\/button>/)
  })

  it("places public header contributions on campus and host pages", () => {
    for (const screen of ["services", "search", "timetable"] satisfies Screen[]) {
      const markup = render(screen, { headerActions: <button>Host action</button>, headerBelow: <p>Host status</p> })
      expect(markup).toMatch(/<header\b[^>]*>.*<button>Host action<\/button>.*<\/header><p>Host status<\/p>/)
    }
    const profile = render("profile", { headerActions: <button>Host action</button>, headerBelow: <p>Host status</p> })
    expect(profile).toMatch(/<header\b[^>]*>.*<button>Host action<\/button>.*<p>Host status<\/p>.*<\/header>/)
    const host = render("today", { hostContent: <p>Host settings</p>, headerBelow: <p>Host status</p> })
    expect(host).toMatch(/<p>Host status<\/p>.*<p>Host settings<\/p>/)
  })

  it.each(["search", "messages", "campus", "about", "personal-services"] as const)("places %s header outside its scroller", (screen) => {
    const markup = render(screen)
    expect(markup).toMatch(/<div class="kc-page-top"[^>]*><header\b.*<\/header><\/div><div class="kc-page"/)
  })

  it.each(["teaching-personal-info", "teaching-language", "teaching-exam"] as const)("keeps both %s headers outside its scroller", (screen) => {
    expect(render(screen)).toMatch(/class="kc-academic-top".*<\/header><div class="kc-academic-subheader">.*<\/div><\/div><div class="kc-page"/)
  })

  it("uses the active language for quote navigation, its date, and loading status", () => {
    vi.setSystemTime(new Date(2026, 8, 8, 12))
    const markup = render("campus", { locale: "en" })
    expect(markup).toContain("<h1>Daily Poetry</h1>")
    expect(markup).toMatch(/datetime="2026-09-08">September 8<\/time>/i)
    expect(markup).toContain('role="status">Preparing today')
    expect(markup).toContain('aria-label="Bottom navigation"')
  })

  it("keeps Today clean and auto-adapts Messages, Services, and Profile when campus extensions exist", () => {
    const standaloneToday = render("today")
    expect(standaloneToday).toContain("<span>日程通知</span>")
    expect(standaloneToday).toContain("现代视野")

    const extendedDestinations = [
      ...destinations,
      { pluginId: "ext.checkin", pageId: "index", label: "查寝签到", capability: "attendance" },
      { pluginId: "ext.leave", pageId: "index", label: "请销假" },
      { pluginId: "ext.inbox", pageId: "index", label: "校园通知" },
    ]
    const extendedServices = buildCatalog(extendedDestinations)
    const renderPage = (pluginId: string, pageId: string) => <div data-embedded={`${pluginId}/${pageId}`}>已嵌入消息流</div>

    const adaptedToday = render("today", { destinations: extendedDestinations, services: extendedServices, renderPage })
    expect(adaptedToday).toContain("<span>讯息</span>")
    expect(adaptedToday).toContain("现代视野")
    expect(adaptedToday).not.toContain("今日课程")

    const adaptedMessages = render("messages", { destinations: extendedDestinations, services: extendedServices, renderPage })
    expect(adaptedMessages).toContain('data-campus-messages-embed=""')
    expect(adaptedMessages).toContain('data-embedded="ext.inbox/index"')
    expect(adaptedMessages).toContain("校园消息")
    expect(adaptedMessages).toContain("日程通知")

    const adaptedProfile = render("profile", { destinations: extendedDestinations, services: extendedServices, renderPage })
    expect(adaptedProfile).toContain("查寝签到")
    expect(adaptedProfile).toContain("请销假")
  })
})
