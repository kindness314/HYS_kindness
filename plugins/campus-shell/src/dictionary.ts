import { createTranslator, defineDictionary, type PluginLocale, type Translator } from "@orahako/sdk"

export const campusDictionary = defineDictionary({
  zh: {
    shell: {
      name: "今日校园界面", university: "燕山大学", host: "酸橙盒", back: "返回", search: "搜索", more: "更多",
      today: "今日", messages: "日程通知", services: "服务", campus: "诗词", profile: "我的", navigation: "底部导航",
      notificationSettings: "通知设置", upcoming: "近期安排", noUpcoming: "暂无即将到来的考试或个人日程",
      openExams: "打开考试安排", event: "日程详情", eventUnavailable: "此日程已不可用",
      serviceCenter: "服务中心", manager: "插件管理", servicesNotice: "学校服务与酸橙盒应用", dismissNotice: "关闭提示",
      myServices: "我的服务", filter: "分类筛选", filterTitle: "全部服务-分类筛选", closeFilter: "关闭分类筛选",
      useCategories: "切换至分类服务", useAll: "切换至全部服务", done: "完成", edit: "编辑",
      addFavorite: "点击右上角「编辑」进行添加", personalServices: "个人服务", noPersonalServices: "暂无可用的个人服务",
      hostAccount: "酸橙盒账号", signedIn: "酸橙盒账号 · 已登录", changeTheme: "切换主题", apps: "应用",
      settings: "设置", avatar: "自定义头像", student: "个人资料", hostSettings: "酸橙盒设置", account: "账号",
      about: "关于界面", restore: "恢复默认界面", confirmRestore: "恢复默认界面？", restoreDescription: "确认后将立即切回酸橙盒默认界面。",
      cancel: "取消", confirm: "是", noResults: "未找到相关服务",
      teaching: "本科教务", closeTeaching: "关闭本科教务", teachingHome: "首页", teachingNavigation: "本科教务导航",
      todayCourses: "今日课程", noTodayCourses: "今日暂无课程",
    },
    categories: { 公共服务: "公共服务", 教务服务: "教务服务", 学工服务: "学工服务", 信息服务: "信息服务", 酸橙盒扩展: "酸橙盒扩展" },
    quotes: {
      modern: "现代视野", poems: "每日诗词", modernKeywords: "现代视野 现代文学 好词好句", poemKeywords: "每日诗词 古诗",
      error: "暂时无法读取离线好句库。", exhausted: "最近 30 天的可用好句已看完。", loading: "正在准备今日好句…",
      open: "阅读全文", retry: "重新加载", next: "换一句",
    },
    timetable: {
      title: "课表", original: "原版日程", unavailable: "课表暂不可用", courseUnavailable: "课程详情暂不可用",
      courseInfo: "课程信息", courseDate: "上课日期", courseTime: "上课时间", location: "上课地点", delivery: "授课方式",
      online: "线上", inPerson: "线下", courseWeeks: "上课周次", badge: "课程标记", note: "备注",
      section: "第 {start} 节", sectionRange: "第 {start}–{end} 节", sectionHeading: "节次",
      thisWeek: "本周", numberedWeek: "第 {week} 周", previousWeek: "上一周", nextWeek: "下一周", selectWeek: "选择周次",
      view: "课表视图", weekView: "周", dayView: "日", weeklyGrid: "周课程表", otherTimes: "其他时段", other: "其他",
      noDayCourses: "当天没有课程", noWeekCourses: "本周没有课程",
    },
  },
  en: {
    shell: {
      name: "Campus Shell", university: "Yanshan University", host: "Orahako", back: "Back", search: "Search", more: "More",
      today: "Today", messages: "Schedule", services: "Services", campus: "Poetry", profile: "Profile", navigation: "Bottom navigation",
      notificationSettings: "Notification settings", upcoming: "Coming up", noUpcoming: "No upcoming exams or personal events",
      openExams: "Open exam schedule", event: "Event details", eventUnavailable: "This event is no longer available",
      serviceCenter: "Services", manager: "Plugin manager", servicesNotice: "University services and Orahako apps", dismissNotice: "Dismiss notice",
      myServices: "My services", filter: "Filter by category", filterTitle: "Service categories", closeFilter: "Close category filter",
      useCategories: "Group by category", useAll: "Show all services", done: "Done", edit: "Edit",
      addFavorite: "Select Edit to add services", personalServices: "Personal services", noPersonalServices: "No personal services available",
      hostAccount: "Orahako account", signedIn: "Orahako account · Signed in", changeTheme: "Change theme", apps: "Apps",
      settings: "Settings", avatar: "Customize avatar", student: "Student profile", hostSettings: "Orahako settings", account: "Account",
      about: "About this shell", restore: "Restore default shell", confirmRestore: "Restore the default shell?", restoreDescription: "This switches to the default Orahako shell immediately.",
      cancel: "Cancel", confirm: "Restore", noResults: "No matching services",
      teaching: "Academic services", closeTeaching: "Close academic services", teachingHome: "Home", teachingNavigation: "Academic services navigation",
      todayCourses: "Today's classes", noTodayCourses: "No classes today",
    },
    categories: { 公共服务: "Campus services", 教务服务: "Academic services", 学工服务: "Student services", 信息服务: "Information services", 酸橙盒扩展: "Orahako extensions" },
    quotes: {
      modern: "Modern Literature", poems: "Daily Poetry", modernKeywords: "Modern Literature quotes", poemKeywords: "Daily Poetry poems",
      error: "The offline quote library is unavailable.", exhausted: "You’ve read all available quotes for the past 30 days.", loading: "Preparing today’s quote…",
      open: "Read full quote", retry: "Reload", next: "Next quote",
    },
    timetable: {
      title: "Timetable", original: "Original schedule", unavailable: "Timetable unavailable", courseUnavailable: "Class details unavailable",
      courseInfo: "Class information", courseDate: "Class date", courseTime: "Class time", location: "Location", delivery: "Delivery",
      online: "Online", inPerson: "In person", courseWeeks: "Class weeks", badge: "Class label", note: "Notes",
      section: "Period {start}", sectionRange: "Periods {start}–{end}", sectionHeading: "Period",
      thisWeek: "This week", numberedWeek: "Week {week}", previousWeek: "Previous week", nextWeek: "Next week", selectWeek: "Choose week",
      view: "Timetable view", weekView: "Week", dayView: "Day", weeklyGrid: "Weekly timetable", otherTimes: "Other times", other: "Other",
      noDayCourses: "No classes today", noWeekCourses: "No classes this week",
    },
  },
})

export type CampusTranslator = Translator<typeof campusDictionary>
export const campusTranslators = {
  zh: createTranslator(campusDictionary, () => "zh"),
  en: createTranslator(campusDictionary, () => "en"),
}

export const dateLocales: Record<PluginLocale, string> = { zh: "zh-CN", en: "en-US" }
