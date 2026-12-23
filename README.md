# Ark Agent Plan 额度

私用 Antumi 桌面插件。通过本机已登录的 `byted-arkcli` 查询本人的 Ark 主套餐和加量包，把它们作为两条独立额度显示在底栏及「设置 → 额度」。

## 安装与升级

本仓库是私有仓库。Antumi 的「GitHub Release」入口目前只读取无需登录的 Release，即使已在浏览器或 GitHub CLI 登录，在该入口填写本仓库地址也可能看到「没有可安装的 Release」或 404。

1. 使用有仓库读取权限的 GitHub 账号打开 [最新 Release](https://github.com/kyalpha313/antumi-bd-ark-plan-quota/releases/latest)，在 Assets 中下载 `antumi-bd-ark-plan-quota-<版本>.zip`。
2. 在 Antumi 打开「设置 → 插件 → 从其他位置安装」，将安装来源切换为「本地目录或 ZIP」，选中下载的 ZIP 并确认。已从本地 ZIP 安装的用户可直接用新版 ZIP 升级，已有插件设置保留。

也可以在已登录且有仓库权限的 GitHub CLI 中下载：

```bash
gh release download --repo kyalpha313/antumi-bd-ark-plan-quota \
  --pattern 'antumi-bd-ark-plan-quota-*.zip' --dir "$HOME/Downloads"
```

宿主需支持 `contributes.quotas`，最低版本为 `0.23.4-beta.2.main.00479c16`，也适用于后续兼容 beta 和 1.0 之前的正式版。官方 `0.23.4-beta.2` 安装包尚无额度接口。

插件从 PATH 或 `~/.local/bin/byted-arkcli` 查找命令，使用 CLI 自己的登录状态，无需模型 API Key。开发与实测平台为 macOS。

## 如何选择读数

- 在「设置 → 插件 → Ark Agent Plan 额度 → … → 设置」选择主套餐的「百分比和余额」（默认）、「仅百分比」或「仅余额」。仅余额时也不显示窗口重置时间；限额为零、不能计算比例时，回退显示 CLI 给出的余额。
- 在「设置 → 额度 → 显示方式 → 百分比显示」选择已用或剩余。该偏好只影响窗口百分比；美元始终为剩余金额。月度窗口优先，只有订阅窗口时使用订阅窗口。
- 在「设置 → 额度」分别控制「Ark 套餐」和「Ark 加量包」的底栏可见性。例如，关闭加量包的底栏开关后，仍可在额度设置页查看它。隐藏不停止查询。
- 每项先查询本次登录的席位，再分别使用 `usage plan --mode plan` 或 `--mode booster` 查询并核对席位。返回合法零余额时显示 0.00 USD；缺少有效数据或查询失败时交由宿主标记失败，并保留同一配置上次成功的读数。加量包没有虚构的进度条或重置时间。
- 自动刷新、手动刷新和预警颜色沿用 Antumi。插件不记录席位标识、令牌及 CLI 原始响应。

## 本地构建

运行 `npm ci`、`npm test`、`npm run build`。产物为 `dist/antumi-bd-ark-plan-quota-<版本>.zip`，其中包含 manifest 和 JS 入口。图标使用 manifest 内的 Ark Connector 单色波形。单元测试使用合成数据。

版本说明使用 [Release Notes 模板](.github/RELEASE_TEMPLATE.md)，每个 Release 附上对应版本的插件 ZIP。[Antumi 额度插件接口](https://github.com/flyhero/antumi/blob/main/docs/PLUGINS.md#套餐额度)
