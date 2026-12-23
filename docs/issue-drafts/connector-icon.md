# 用 Ark Connector 侧栏原始波形替换 macOS 应用图标

## 使用场景与现状

插件 0.1.1 使用从 macOS 应用图标 `icon.icns` 提取的 PNG。缩到 14 px 底栏时，图标底板和留白占去空间，波形难以辨认。希望使用 Ark Connector 界面上名称左边的五笔波形。

## 期望效果

插件列表、额度设置和底栏都使用独立波形，不带字标、macOS 底板或阴影。浅色界面用深色，深色界面用浅色，轮廓和比例保持一致。

## 插件与 Antumi 的分工

已从本机 Ark Connector 0.2.53 的内嵌静态资源中提取浅色侧栏字标 `/static/svg/ark-connector-sidebar-light.ee67083f55.svg`。前五条路径组成完整波形，第六条是文字；深色资源也使用同一造型。候选稿只保留前五条路径，等比缩放居中，转换成宿主支持的 24 单位实心路径。截图仅用于对照形状。

插件可在顶层 manifest 使用 `icon: { path, fill: true }`，各额度继承它。宿主负责按文字色渲染和缩放。现有打包脚本始终读取 `manifest.icon.file`，落地时需同时调整，避免内联图标包构建失败。

## 验收条件

- 在浅色和深色界面分别检查插件列表 24 px、底栏 14 px 的实际大小；图形可辨，无文字、底板、阴影或白底。
- 与用户截图左侧对照，保留五笔波形的排列和长短比例。使用从侧栏矢量资源提取的图形，无需放大截图裁片。
- 新 ZIP 通过 SDK manifest 校验并可本地安装；顶层图标和各额度条目一致。安装验证同时覆盖旧版升级和新装，插件及现有额度 ID 保持稳定。
- 图标候选先经用户审阅，再替换发布包中的现有图标。

## 参考与附件

审阅附件位于本仓库 `docs/issue-drafts/assets/`，包括 `ark-connector-wave.svg` 和可用于 manifest 的 `ark-connector-wave-icon.json`。[宿主图标渲染](https://github.com/flyhero/antumi/blob/00479c16/packages/desktop/src/renderer/src/components/PluginIconMark.tsx) · [图标协议](https://github.com/flyhero/antumi/blob/00479c16/packages/protocol/src/plugin-icon.ts)
