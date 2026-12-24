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
- 同一设置页新增「显示加量包」：「存在时显示」（默认）、「永久显示」或「不显示」。旧版本已保存的「主套餐显示内容」保留，新选项默认「存在时显示」。加量包百分比只按加量包自身的 `quota_amount`、`used_amount` 计算；字段缺失或不适合计算时显示「—」，不会当成 0%。合法零余额显示 0.00 USD。
- 在「设置 → 额度 → 显示方式 → 百分比显示」选择已用或剩余。该偏好只影响窗口百分比；美元始终为剩余金额。月度窗口优先，只有订阅窗口时使用订阅窗口。
- 在「设置 → 额度」分别控制「Ark 套餐」和「Ark 加量包」的底栏可见性。例如，关闭加量包的底栏开关后，仍可在额度设置页查看它；宿主开关隐藏不停止查询。
- 当前已安装的 Antumi 0.23.4-beta.3 对插件额度的限制见[宿主兼容说明](docs/host-compatibility.md)：一项额度只能返回一个钱包且各自占用一个底栏条目，宿主也不能由插件动态收起已声明的额度。因此在本版宿主上，插件内选「不显示」会停止查询并以「—」占位（仍需用上面的宿主开关隐藏图标）；「永久显示」在无可用读数时显示「—」；主套餐选「仅百分比」时，加量包的钱包槽显示「—」而不泄露余额，但宿主尚不能显示加量包自身的百分比。主套餐与加量包的读取仍彼此独立，一项失败不会覆盖另一项的有效读数。
- 每项先查询本次登录的席位，再分别使用 `usage plan --mode plan` 或 `--mode booster` 查询并核对席位。主套餐缺少有效数据或查询失败时交由宿主标记失败，并保留同一配置上次成功的读数；加量包在「永久显示」下把缺少数据或查询失败显示为「—」，在「存在时显示」下把查询失败交由宿主标记失败。加量包没有虚构的进度条、时长或重置时间。
- 自动刷新、手动刷新和预警颜色沿用 Antumi。插件不记录席位标识、令牌及 CLI 原始响应。

## 本地构建

运行 `npm ci`、`npm test`、`npm run build`。产物为 `dist/antumi-bd-ark-plan-quota-<版本>.zip`，其中包含 manifest 和 JS 入口。图标使用 manifest 内的 Ark Connector 单色波形。单元测试使用合成数据。

版本说明使用 [Release Notes 模板](.github/RELEASE_TEMPLATE.md)，每个 Release 附上对应版本的插件 ZIP。[Antumi 额度插件接口](https://github.com/flyhero/antumi/blob/main/docs/PLUGINS.md#套餐额度)
