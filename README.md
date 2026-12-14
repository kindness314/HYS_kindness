# HYS_kindness

kindness314 开发的燕山大学 Orahako 社区插件。

| 插件 | 功能 |
| --- | --- |
| 一卡通余额 | 查看余额和卡片状态，可在总览中添加余额卡片。 |
| 缴费查询 | 查看待缴费用和缴费记录，支持应用内未缴提醒。 |
| 今日校园界面 | 替换手机端首页和五栏导航，接入酸橙盒现有服务，提供离线每日好句。 |
| Q弹朋友的酒 | 跨主题让课表、卡片盒子、顶栏与文字随节拍 Q 弹摇摆；声音与 3D 立体旋转默认关闭，支持自适应其他歌曲与本地/直链导入。 |

## 安装

一卡通余额和缴费查询需要 Orahako `0.15.0-canary.8` 或更新的兼容版本。打开「我的 → 插件 → 安装 ZIP」，选择所需插件。如果已启用同名内置插件，请先停用。

升级缴费插件后，如需未缴提醒，请在通知设置中重新开启。

安装界面 ZIP 后，在插件列表点「使用此界面」。通过「我的 → 关于界面 → 恢复默认界面」并点「是」，可切回酸橙盒默认界面。

- `artifacts/release/campus-shell/1.3.0/kindness.campus-shell.zip` 单装校园界面。
- `artifacts/release/campus-sleep/1.0.1/kindness.campus-sleep.zip` 单装「今日校园sleep」。进入页面前随机显示 10–90 秒的「加载中」。右上角「跳过」立即打开当前页面，左上角返回箭头直接回到上一页。
- `artifacts/release/friends-wine/1.0.0/kindness.friends-wine.zip` 单装「Q弹朋友的酒」。声音与 3D 立体旋转默认关闭，可在顶栏小喇叭或「设置 → Q弹朋友的酒」里开启声音、调节 3D 倾角/速度/同步模式，或导入/下载自定义歌曲实现自适应节拍 Q 弹。
- 酸橙盒市场组合包「今日校园界面 + Sleep」由界面与 Sleep 两个插件组成。市场收录时，将 [组合清单](./registry/bundles.json) 的条目合入社区市场的 `bundles.json`。两项安装后，在插件管理选择「使用此界面」。

首页快捷服务按本机打开次数排序。「现代视野」提供 10,409 条有早期出版记录的中国现代文学选句，首页卡片可查看全文。「诗词」提供 30,000 条《全唐诗》选句。两个句库各自记住当天选句，并排除最近 30 个自然日内展示过的选句。卸载插件或清除插件数据会清空历史。

现代选句节选自老舍、鲁迅、郁达夫和许地山在 1930 年及以前发表的原作。[出版时间和来源记录](./plugins/campus-shell/assets/quotes-sources.json)

唐诗来源为 chinese-poetry 的《全唐诗》。 [数据版本](https://github.com/chinese-poetry/chinese-poetry/tree/b8594f81a89752241442f2ce267d6f66f96704ee/%E5%85%A8%E5%94%90%E8%AF%97) · [MIT 许可证](./plugins/campus-shell/assets/LICENSE.chinese-poetry)

「本科教务」包含课表、评教、成绩等已启用的教务功能，课表支持周／日视图和课程详情。缴费、一卡通等业务集中在「个人服务」，账号、资料、头像和设置在「我的」。「日程通知」接入酸橙盒的近期安排和通知设置。

「日程通知」和「本科教务 → 课表」均可直达「原版日程」。「我的」右上角可切换酸橙盒界面主题。

「服务」右上角、「酸橙盒扩展」和「我的」均可打开酸橙盒插件管理。宿主启用市场时，可在管理页切换到「插件市场」。可用的非主题插件功能显示在服务分类里。

## 开发

使用 Node.js 24。在仓库根目录运行：

```sh
npm ci
npm run typecheck
npm test
npm run build
```

一卡通 `1.0.7` 和缴费查询 `1.0.6` 的安装包分别输出到 `artifacts/1.0.7/` 和 `artifacts/1.0.6/`。市场从固定公开源码版本直接打包 `plugins/` 下对应的插件目录。

[一卡通原始 PR](https://github.com/Youwenqwq/orahako/pull/16) · [缴费原始 PR](https://github.com/Youwenqwq/orahako/pull/15) · [GPL v3 许可证](./LICENSE)
