import { describe, expect, it } from "vitest"
import { buildCatalog, findServices, rankShortcuts } from "../src/catalog"

describe("campus services", () => {
  it("uses the host label for payments and removes website-only shortcuts", () => {
    const services = buildCatalog([
      { pluginId: "kindness.epay", pageId: "index", label: "缴费查询" },
      { pluginId: "extension.extra", pageId: "home", label: "额外服务" },
    ])
    expect(services.find(({ label }) => label === "缴费查询")?.target).toEqual({
      pluginId: "kindness.epay", pageId: "index", label: "缴费查询",
    })
    expect(services.some(({ label }) => label === "请销假" || label === "课表")).toBe(false)
    expect(services.some(({ label }) => label === "燕山大学通知公告" || label === "校园活动")).toBe(false)
    expect(services.some(({ label }) => label === "额外服务")).toBe(true)
  })

  it("finds a service by its host name after trimming the search query", () => {
    const services = buildCatalog([{ pluginId: "kindness.ecard", pageId: "index", label: "一卡通余额" }])
    expect(findServices(services, "  一卡通  ").map(({ label }) => label)).toEqual(["一卡通余额"])
  })

  it("fills four shortcut slots and prioritizes usage over the default order", () => {
    const services = buildCatalog([
      { pluginId: "kindness.epay", pageId: "index", label: "缴费查询" },
      { pluginId: "orahako.schedule", pageId: "index", label: "日程" },
      { pluginId: "orahako.grades", pageId: "index", label: "成绩" },
      { pluginId: "orahako.evaluation", pageId: "index", label: "教学评价" },
      { pluginId: "orahako.exams", pageId: "index", label: "考试安排" },
    ])
    const shortcuts = rankShortcuts(services, { "教务服务/评教": 7, "教务服务/考试": 2, "removed-service": 99 })
    expect(shortcuts.map(({ label }) => label)).toEqual(["教学评价", "考试安排", "本科教务", "缴费查询"])
  })
})
