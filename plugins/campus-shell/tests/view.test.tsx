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
    expect(render("teaching")).toContain("教学评价")
    expect(render("teaching")).toContain("课表")
  })

  it("separates personal services from profile preferences", () => {
    expect(render("personal-services")).toContain("缴费查询")
    expect(render("profile")).toContain("个人服务")
    expect(render("services")).not.toContain("个人服务")
    expect(render("services")).toMatch(/<h2>酸橙盒扩展<\/h2><div class="kc-grid">.*<span>插件管理<\/span>/)
    expect(render("services")).toContain('aria-label="插件管理"')
    expect(render("profile")).toContain("插件管理")
    expect(render("profile")).toContain("自定义头像")
    expect(render("profile")).toContain('aria-label="切换主题"')
    expect(render("teaching-profile")).not.toContain("酸橙盒个人中心")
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

  it("uses the active language for quote navigation, its date, and loading status", () => {
    vi.setSystemTime(new Date(2026, 8, 8, 12))
    const markup = render("campus", { locale: "en" })
    expect(markup).toContain("<h1>Daily Poetry</h1>")
    expect(markup).toMatch(/datetime="2026-09-08">September 8<\/time>/i)
    expect(markup).toContain('role="status">Preparing today')
    expect(markup).toContain('aria-label="Bottom navigation"')
  })
})
