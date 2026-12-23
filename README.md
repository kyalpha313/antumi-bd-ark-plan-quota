# Ark Agent Plan 额度

私用 Antumi 插件。通过本机已经登录的 `byted-arkcli` 查询本人 Ark 套餐，在桌面底栏及「设置 → 额度」显示窗口读数。插件以本地 ZIP 安装，无需上架市场。

## 安装

在支持 `contributes.quotas` 的 Antumi 桌面版中，打开「设置 → 插件 → 从其他位置安装」，选择本地 ZIP，核对访问清单后确认安装。最低版本为私用 main 构建 `0.23.4-beta.2.main.00479c16`，也兼容包含额度接口的后续 beta 和 1.0 之前的正式版。官方 `0.23.4-beta.2` 安装包尚无额度接口。

本机需要可用的 `byted-arkcli` 及其登录状态。插件在 PATH 中查找此命令，找不到时使用 `~/.local/bin/byted-arkcli`。此版在 macOS 上开发，实测 CLI 版本为 1.0.102。无需填写模型 API Key。

## 读数

- 每次查询先用 `plans get-seat-info` 获取本次登录用户的席位，再用 `usage plan --seat-id … --format json` 查询该席位。席位标识只在内存中使用，不落盘、不回显，也不接受外部指定的席位。
- 优先显示 CLI 的月度主套餐。只有订阅窗口时改用该窗口，按返回的时长和重置时间显示。月度和订阅窗口可能覆盖同一笔额度，因此不相加。用量是已用金额占限额的比例；限额为零时只显示余额。
- 余额取 CLI 报告的 `remaining_amount`，以 USD 显示至小数点后两位；CLI 返回加量包余额时另行标明。服务未返回的加量包不会被当成零。
- 首次启用后立刻读取，之后由 Antumi 每 15 分钟自动刷新，也可以在底栏额度卡片上手动刷新（30 秒内合并）。读取或格式校验失败时，宿主保留上次读数并标记刷新失败。
- 插件只调用上述两个只读 CLI 子命令，由 CLI 使用自己的登录态访问服务。插件不读取 Antumi 凭据，不打包或记录席位标识、令牌及 CLI 原始响应。额度在桌面上单独显示。

## 本地构建

在本目录运行 `npm ci`、`npm test` 和 `npm run build`。可安装文件为 `dist/antumi-bd-ark-plan-quota-0.1.1.zip`，内含根目录的 manifest、已打包的 JS 入口和 Ark Connector 的原色图标。单元测试均使用合成数据。

[Antumi 套餐额度插件文档](https://github.com/flyhero/antumi/blob/main/docs/PLUGINS.md#套餐额度)
