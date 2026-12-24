# Ark Agent Plan 额度

私用 Antumi 桌面插件。通过本机已登录的 `byted-arkcli` 查询本人的 Ark 主套餐和加量包，在底栏及「设置 → 额度」共用一个 Ark 套餐条目显示。主套餐保留原生百分比窗口与重置时间，加量包以同一段紧凑标签文本展示在同一图标下。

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

- 在「设置 → 插件 → Ark Agent Plan 额度 → … → 设置」选择主套餐的「百分比和余额」（默认）、「仅百分比」或「仅余额」。仅余额时不返回原生窗口和重置时间；限额为零、不能计算比例时，回退显示 CLI 给出的主套餐余额。
- 同一设置页的「显示加量包」提供「存在时显示」（默认）、「永久显示」和「不显示」。旧版本已保存的「主套餐显示内容」会保留，未保存的新选项按「存在时显示」处理。加量包与主套餐共用底栏唯一一个 Ark 套餐图标和额度条目，不再声明第二个额度。
  - 「存在时显示」：只按明确的存在证据显示。CLI 的 `booster.package_count` 大于 0 才视为有加量包；`package_count` 为 0（或成功响应中无 `booster`）表示确认无包，彻底省略加量包标签。读数失败、响应格式异常或缺少有效 `package_count` 时不会当作无包或零余额，而是显示「加量包 —」占位。
  - 「永久显示」：始终显示加量包标签；确认无包、字段缺失或读取失败时对应内容显示「—」。有效的零余额仍显示 `0.00 USD`，不会被替换成「—」。
  - 「不显示」：彻底省略加量包标签，并且不再调用加量包的 CLI 查询。
- 加量包沿用主套餐的显示模式：「百分比和余额」显示「已用 X%」与美元余额；「仅百分比」只显示加量包的「已用 X%」文本，不出现余额；「仅余额」只显示加量包美元余额。加量包百分比只使用其自身的 `total_amount`、`used_amount` 计算；余额只使用其自身的 `remaining_amount`。任一字段缺失、格式错误或不适合计算时，仅该字段显示「—」，不会变成 0，也不会因为余额格式坏掉而吞掉独立的有效百分比。
- 在「设置 → 额度 → 显示方式 → 百分比显示」选择已用或剩余。该偏好由宿主作用于主套餐的原生窗口百分比；插件处理函数无法读取该全局偏好，因此加量包文本中的百分比始终明确标注为「已用」。美元始终是 CLI 报告的剩余金额。月度窗口优先，只有订阅窗口时使用订阅窗口。
- 底栏只读取一个 `plan` 额度，因此「设置 → 额度」也只有「Ark 套餐」一项；如果把它整项关闭，主套餐和加量包会一起从底栏隐藏，仍可在设置页查看读数。加量包不再需要单独的底栏开关。
- 一次读取只查询一次当前席位，再用同一席位并行查询 `usage plan --mode plan` 和 `usage plan --mode booster`，并分别核对返回的 `seat_id`。任一侧失败或格式异常都不会丢掉另一侧的有效读数：主套餐读取成功时保留主套餐；主套餐失败但加量包有可用读数时仍显示加量包；两侧都失败时交由宿主标记失败并保留同一配置上次成功的读数。宿主取消或超时时会中止在途 CLI 调用。
- 宿主将 `wallet.balance` 限制为 trim 后 1–60 个字符。插件用紧凑标签组合文本；如果合法读数仍超过 60 字符，会按读取失败处理，而不是截断数字或输出超过宿主上限的文本。
- 加量包没有虚构的进度条、时长或重置时间；也不会拿主套餐额度计算加量包百分比或把两份额度求和。
- 自动刷新、手动刷新和预警颜色沿用 Antumi。插件不记录席位标识、令牌及 CLI 原始响应；错误信息只使用固定的脱敏提示。

关于已确认的 CLI 字段、宿主渲染方式与原生 UI 的精确限制，见[宿主兼容说明](docs/host-compatibility.md)。

## 本地构建

运行 `npm ci`、`npm test`、`npm run build`。产物为 `dist/antumi-bd-ark-plan-quota-<版本>.zip`，其中包含 manifest 和 JS 入口。测试全部使用合成数据与合成 `byted-arkcli`，其中包含打包入口的闭环校验；不会调用真实 CLI 或读取真实账户。图标使用 manifest 内的 Ark Connector 单色波形。

版本说明使用 [Release Notes 模板](.github/RELEASE_TEMPLATE.md)，每个 Release 附上对应版本的插件 ZIP。[Antumi 额度插件接口](https://github.com/flyhero/antumi/blob/main/docs/PLUGINS.md#套餐额度)
