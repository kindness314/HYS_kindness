# HYS_kindness

燕山大学一卡通与缴费查询的 Orahako 社区插件。两个插件独立安装，可分别启用或停用。

| 插件 | 功能 |
| --- | --- |
| `kindness.ecard` | 查询一卡通余额和卡片状态，在总览中添加余额卡片。 |
| `kindness.epay` | 查看缴费记录和待缴合计，在应用内接收未缴提醒。待缴以缴费系统「我的待付款」为准。 |

## 本地构建

使用 Node.js 24。在本目录执行：

```sh
npm ci
npm run typecheck
npm test
npm run build
```

两个安装包生成在 `artifacts/` 下。只打包其中一个时可执行 `npm run build:ecard` 或 `npm run build:epay`。

## 侧载验收

1. 在支持 API v1 的酸橙盒中打开「个人中心 → 插件」。若当前版本随应用附带「一卡通余额」和「缴费查询」，先停用对应的官方内置版，避免重复入口和提醒。
2. 通过「安装 ZIP」分别选择 `kindness.ecard.zip` 和 `kindness.epay.zip`。在插件列表确认两个外部插件均显示「运行中」，重启应用后再确认一次。
3. 使用燕山大学账号打开「一卡通余额」，刷新并核对金额、卡片状态。在总览的组件设置中启用余额卡片，再点击卡片进入详情。
4. 打开「缴费查询」，分别核对待缴和历史记录。已关闭、已过期记录应从待缴合计中排除。如果待缴列表还有下一页或有无法确认的状态，请到学校缴费平台核对完整账单。历史记录暂时无法加载时，仍可查看已取得的待缴结果。
5. 启用未缴提醒后，打开应用或从后台返回时，插件会检查待缴项目。同一账号成功取得完整待缴结果后有三小时冷却期。Android 在重启后保留冷却时间；网页版只在当前页面保留，重新加载后会再次检查。

## 源码来源

kindness314 开发了燕山大学缴费查询与未缴提醒，以及一卡通余额查询，并分别通过 [Orahako PR #15](https://github.com/Youwenqwq/orahako/pull/15) 和 [PR #16](https://github.com/Youwenqwq/orahako/pull/16) 将原始功能合入主仓。Orahako 维护者随后将两个功能整理为燕大功能包中的内置插件，见[整理提交 06ad4a4](https://github.com/Youwenqwq/orahako/commit/06ad4a49d7925ace080585655662faa096d11765)。本仓库由 kindness314 维护，将两个插件独立发布，沿用 GPL v3 许可证。
