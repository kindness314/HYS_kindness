import type { PluginIcon } from "@orahako/sdk"

export interface HostDestination {
  readonly pluginId: string
  readonly pageId: string
  readonly label: string
  readonly route?: string
  readonly params?: Readonly<Record<string, string | number>>
  readonly icon?: PluginIcon
  readonly capability?: string
}

export interface Service {
  readonly id: string
  readonly category: string
  readonly label: string
  readonly target: HostDestination
}

export type ServiceUsage = Readonly<Record<string, number | undefined>>

const shortcutDefaults = ["orahako.schedule", "kindness.ecard", "orahako.ecard", "kindness.epay", "orahako.epay", "orahako.grades"]

export function rankShortcuts(services: readonly Service[], usage: ServiceUsage = {}): readonly Service[] {
  const priority = (service: Service) => {
    const position = shortcutDefaults.indexOf(service.target.pluginId)
    return position < 0 ? shortcutDefaults.length : position
  }
  return [...services].sort((a, b) => (usage[b.id] ?? 0) - (usage[a.id] ?? 0) || priority(a) - priority(b)).slice(0, 4)
}

const groups = {
  公共服务: ["综合支付平台"],
  教务服务: ["劳动实践课平台", "本科教务", "课表", "校历", "空教室", "考试", "补考", "成绩与 GPA", "培养方案", "评教", "学分统计"],
  学工服务: ["学生基本信息", "综合测评"],
  信息服务: ["我的校园卡"],
}

const mappings: Readonly<Partial<Record<string, readonly string[]>>> = {
  综合支付平台: ["kindness.epay", "orahako.epay"],
  我的校园卡: ["kindness.ecard", "orahako.ecard"],
  劳动实践课平台: ["orahako.labor"],
  本科教务: ["orahako.overview"],
  课表: ["orahako.schedule"],
  校历: ["orahako.school-schedule"],
  空教室: ["orahako.free-rooms"],
  考试: ["orahako.exams"],
  补考: ["orahako.makeup-exams"],
  "成绩与 GPA": ["orahako.grades"],
  培养方案: ["orahako.training-plan"],
  评教: ["orahako.evaluation"],
  学分统计: ["orahako.credits"],
  学生基本信息: ["orahako.student-info"],
  综合测评: ["orahako.comprehensive"],
}

const catalog = Object.entries(groups).flatMap(([category, labels]) =>
  labels.map((label) => ({ id: `${category}/${label}`, category, label, plugins: mappings[label] }))
)

const systemPlugins = ["orahako.settings", "orahako.profile", "orahako.plugin-manager", "orahako.notifications", "orahako.auth-ui", "orahako.onboarding", "kindness.campus-sleep"]

const campusMessagePattern = /通知|消息|讯息|notice|message|inbox/i
const campusStudentAffairsPattern = /查寝|签到|考勤|打卡|请销假|请假|leave|attendance|check[\s-]?in/i
const campusPublicPattern = /班车|校车|图书|座位|电费|水费|报修|失物|场馆|bus|library|seat|repair/i

function classifyExtension(target: HostDestination): string {
  const cap = target.capability?.toLowerCase() ?? ""
  const label = target.label
  if (cap.includes("attendance") || cap.includes("leave") || campusStudentAffairsPattern.test(label)) {
    return "学工服务"
  }
  if (cap.includes("notification") || cap.includes("message") || campusMessagePattern.test(label) || campusPublicPattern.test(label)) {
    return "公共服务"
  }
  return "酸橙盒扩展"
}

export function isCampusMessageDestination(target: HostDestination): boolean {
  if (systemPlugins.includes(target.pluginId) || target.pluginId.startsWith("orahako.")) return false
  const cap = target.capability?.toLowerCase() ?? ""
  return cap.includes("notification") || cap.includes("message") || campusMessagePattern.test(target.label)
}

export function findCampusMessageCenter(services: readonly Service[]): Service | undefined {
  return services.find(({ target }) => isCampusMessageDestination(target))
}

export function findCampusLifeServices(services: readonly Service[]): readonly Service[] {
  return services.filter(({ target }) => {
    if (target.pluginId.startsWith("orahako.") || target.pluginId.startsWith("kindness.")) return false
    const cap = target.capability?.toLowerCase() ?? ""
    return (
      cap.includes("attendance")
      || cap.includes("leave")
      || cap.includes("notification")
      || campusStudentAffairsPattern.test(target.label)
      || campusMessagePattern.test(target.label)
      || campusPublicPattern.test(target.label)
    )
  })
}

export function buildCatalog(destinations: readonly HostDestination[]): readonly Service[] {
  const mapped = new Set(catalog.flatMap(({ plugins }) => plugins ?? []))
  const services: Service[] = catalog.flatMap((service) => {
    let target: HostDestination | undefined
    for (const pluginId of service.plugins ?? []) {
      target = destinations.find((entry) => entry.pluginId === pluginId)
      if (target) break
    }
    return target ? [{ id: service.id, category: service.category, label: target.pluginId === "orahako.schedule" ? "本科教务" : target.label, target }] : []
  })
  const seen = new Set<string>()
  for (const target of destinations) {
    if (mapped.has(target.pluginId) || systemPlugins.includes(target.pluginId)) continue
    const id = `${target.pluginId}/${target.pageId}`
    if (seen.has(id)) continue
    seen.add(id)
    if (target.pluginId === "orahako.announcement" || target.pluginId === "orahako.updater" || target.pluginId === "orahako.shell") continue
    services.push({ id, category: classifyExtension(target), label: target.label, target })
  }
  return services
}

export function findServices(services: readonly Service[], query: string): readonly Service[] {
  const term = query.trim().toLocaleLowerCase()
  if (!term) return services
  return services.filter(({ label, category, target }) =>
    [label, category, target.label, target.pluginId === "orahako.schedule" ? "课表" : ""].some((text) => text.toLocaleLowerCase().includes(term))
  )
}
