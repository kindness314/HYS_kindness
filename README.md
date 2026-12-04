# HYS_kindness

kindness314 开发的燕山大学 Orahako 社区插件。

| 插件 | 功能 |
| --- | --- |
| 一卡通余额 | 查看校园卡卡面、余额和卡片状态，可在总览中添加余额卡片。 |
| 缴费查询 | 查看待缴费用和缴费记录，支持应用内未缴提醒。 |

## 安装

一卡通 `1.0.5` 和缴费 `1.0.4` 需要 Orahako `0.15.0-canary.8` 或更新的兼容版本。打开「个人中心 → 插件 → 安装 ZIP」，选择所需插件。如果已启用同名内置插件，请先停用。

升级缴费插件后，如需未缴提醒，请在通知设置中重新开启。

## 开发

使用 Node.js 24。在仓库根目录运行：

```sh
npm ci
npm run typecheck
npm test
npm run build
```

安装包生成在 `artifacts/<插件版本>/`。市场收录从包含两个插件及 `plugins/shared/` 的固定源码版本构建。

[一卡通原始 PR](https://github.com/Youwenqwq/orahako/pull/16) · [缴费原始 PR](https://github.com/Youwenqwq/orahako/pull/15) · [GPL v3 许可证](./LICENSE)
