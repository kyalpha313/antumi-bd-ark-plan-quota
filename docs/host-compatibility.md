# Issue #3 宿主核对与兼容性说明

核对日期：2026-12-24。只读核对，未编辑、构建或运行宿主源码，也没有调用真实额度服务或读取凭据。

## 实际运行的宿主

- 已安装应用：`/Applications/Antumi.app`，`Info.plist` 的 `CFBundleShortVersionString` 为 `0.23.4-beta.3`。
- 已安装包内版本：`/Applications/Antumi.app/Contents/Resources/app.asar` 的 `package.json` 为 `@antumi/desktop` `0.23.4-beta.3`。
- 已安装后台在 `/Applications/Antumi.app/Contents/Resources/backend/core.mjs`：额度读数协议在 28237 行，`pluginSettingValues` 在 20969 行，`planUsage` 在 119784 行。已安装桌面渲染在 `/Applications/Antumi.app/Contents/Resources/renderer/assets/main-BSUEPGS9.js`：`shownPluginQuotas` 在 1356 行，`QuotaPluginRow` 在 53236 行，`PlanUsageSegment` 在 168129 行。
- 只读参考源码：`/Users/bytedance/Documents/AI Workspace/Side_Projects/antumi/source`，核对提交 `00479c16bbffabccd9e90d58d6874d808c1fca5a`（2026-12-23 09:49:55 +0800）。已安装后台和渲染包中的对应实现与该提交一致。
- 插件 `manifest.json` 声明 `engines.antumi` 为 `>=0.23.4-beta.2.main.00479c16 <1.0.0`，当前 `0.23.4-beta.3` 在范围内；`@antumi/plugin-sdk` 为 `0.18.0`，支持 `contributes.quotas` 与 `contributes.settings`。

## 宿主读取、设置与渲染链

1. 插件在 `manifest.json` 的 `contributes.quotas` 静态声明每一项额度，处理器必须与声明一一对应（`packages/plugin-sdk/src/plugin-runtime.ts:167-168`、`282-289`）；SDK 把 `settings` 原样交给处理器（同文件 `258-270`）。
2. `core` 按声明的每一项分别建立读取目标并单独调用 `quota`，传入当前设置值与密钥的 JSON 快照（`packages/core/src/plugin-calls.ts:300-314`）。设置一旦变化，`PluginQuotas.sync` 会替换对应槽位并立即重读（`packages/core/src/plugin-quotas.ts:98-123`）；失败时保留该项上次数字并标 `status: 'error'`（同文件 `141-165`）。每项读数被映射为独立的 `ProviderPlanUsage`，其中只有一个 `wallet`（同文件 `177-185`）。
3. 插件额度读数协议只有 `plan`、`windows[]` 和一个 `wallet: { balance }`；`wallet.balance` 是 1 到 60 个字符的原始文本（`packages/protocol/src/plugin-quotas.ts:5-6`、`25-45`）。`windows[]` 必须有正整数 `windowMinutes` 与 `usedPercent`，可选 `resetsAt`、`model`。
4. 桌面把每个声明项映射为带自身 `key`、图标和名称的条目（`packages/desktop/src/renderer/src/plugin-quotas.ts:19-23`）。在底栏，每个条目渲染为一个 `PlanUsageSegment`，含独立图标、窗口和至多一个钱包文本（`packages/desktop/src/renderer/src/components/UsageBar.tsx:665-691`、`714-764`）；`plan` 字符串只出现在悬停卡片标题（同文件 `672-676`），不在底栏。卡片与「设置 → 额度」也只显示一个钱包行和窗口行（同文件 `700-705`；`packages/desktop/src/renderer/src/components/SettingsQuotaReadout.tsx:9-53`）。底栏图标按 `PluginIconMark` 逐项渲染，同一插件的两项会显示两个 Ark 图标。
5. 宿主对已声明额度只能整项显隐：`hiddenUsagePluginQuotas` 以 `插件ID/额度ID` 保存，底栏按此过滤（`UsageBar.tsx:722,733`；`UsageSettings.tsx:49-67`）；插件没有让宿主移除或收起某一项的接口。失败项仍保留在 `shownPluginQuotas`/底栏中并带警示标记（`UsageBar.tsx:728-740`）。
6. 设置由宿主渲染和持久化：字段类型见 `packages/protocol/src/plugin-settings.ts:6-26`；`pluginSettingValues` 对未保存字段套用 manifest `default`（同文件 `45-54`）；`PluginSettingsStore` 读取、保存，并在版本更新时保留仍匹配字段的旧值、丢弃不再匹配的键（`packages/core/src/plugin-settings.ts:13-37,42-48,54-81`）。桌面设置表单初始值来自宿主值和默认值，只提交变化项（`packages/desktop/src/renderer/src/plugin-settings-form.ts:24-32,38-51`；`components/PluginSettingsDialog.tsx:32-38,51-71`）。因此旧版保存的 `planDisplay` 会保留，新增 `boosterDisplay` 未保存时取默认 `auto`；修改任一设置会触发额度重读。

## 本插件已实现的插件侧部分

- 新增 `boosterDisplay` 单选设置：`auto`「存在时显示」（默认）、`always`「永久显示」、`hidden`「不显示」；保留原 `planDisplay` 与原额度 ID `plan`、`booster`。
- 插件侧解析与展示模型（`src/reading.mjs`）：
  - 加量包百分比只用加量包自身的 `quota_amount`、`used_amount` 计算；任一缺失、非数字、限额非正或已用为负时百分比为空，界面文本为 `—`，不会变成 `0%`。
  - 余额为零的 `remaining_amount: "0"` 是有效读数，显示 `0.00 USD`；`booster` 缺失、字段缺失和格式错误分别建模，绝不伪造零余额。
  - 三种 `boosterDisplay` 与三种 `planDisplay` 的组合由 `boosterView` 计算；无可用读数的 `always` 显示 `—`；`hidden` 时加量包处理器不调用 CLI。
  - `auto` 下查询失败继续交给宿主标记失败；`always` 下查询失败或格式错误返回 `—` 占位，不影响主套餐处理器。主套餐与加量包始终分别读取、分别处理错误。
- 当前宿主适配层只输出宿主真正能渲染的字段：`planDisplay` 含余额时用加量包自己的余额；`hidden`、无加量包、缺少字段、读取失败或 `planDisplay=windows` 时返回合法的钱包占位 `—`，不在「仅百分比」下泄露加量包余额，也不编造窗口时长或重置时间。

## 未能由插件侧满足的验收点与最小宿主接口变化

当前宿主 schema 下以下验收点无法完整实现，插件不伪造：

| 需求 | 当前宿主限制 | 插件侧现状 |
| --- | --- | --- |
| 主套餐与加量包在一个 Ark 图标下可区分显示 | 每个声明额度各占一个底栏条目和图标；一项读数只有一个钱包 | 保留两个额度项，底栏仍是两个 Ark 图标；各自名称和余额可区分 |
| 「存在时显示」无加量包时隐藏；「不显示」隐藏 | 宿主不能由读数或插件设置动态收起已声明的额度；出错项也保留 | `auto` 无包、`hidden` 均返回 `—` 占位；`hidden` 停止查询；仍需用户在「设置 → 额度」关闭「Ark 加量包」 |
| 加量包百分比按自身数据渲染，缺字段显示 `—` | 没有加量包专用的百分比字段，也没有只显示百分比而不显示钱包的字段；窗口必须有真实时长 | 只计算 `usedPercent` 与缺失态，不写入宿主字段；`windows` 模式显示 `—` 且不泄露余额 |
| 加量包沿用三种 `planDisplay` 且与主套餐同栏 | 单读数只有一个钱包，无法同时承载两组可变标签的百分比/余额 | 余额模式生效；仅百分比模式下余额被抑制为 `—`，无法显示百分比 |
| 区分缺失/错误与真实零（宿主标记层面） | 只有整项 `status: 'error'` 与保留旧值；没有字段级缺失或错误标记 | 文本层面零为 `0.00 USD`、缺失/失败为 `—`；`always` 下的失败无法让宿主显示错误标记 |

建议的最小宿主接口变化（需另行授权实现与发布）：

1. 在 `PluginQuotaReading` 增加可选的命名子读数数组，例如
   `sections?: [{ id, title, usedPercent?: number | null, balance?: string | null, error?: boolean }]`：`usedPercent` 与 `balance` 各自缺失/`null` 时由宿主显示 `—`；`error` 只标记该子读数；`0` 与 `"0.00 USD"` 是真实零。
2. `core` 的 `planUsage` 与 `ProviderPlanUsage` 原样带出 `sections`，并保持整项失败时保留旧读数的现有行为；插件在一次 `plan` 读取中分别处理主套餐与加量包，加量包失败时只把子读数标为 `error`/缺失，主套餐数据仍有效。
3. 桌面在同一个 `PlanUsageSegment` 的底栏文本、悬停卡片和「设置 → 额度」行内渲染 `sections`，不增加底栏条目和图标；百分比继续由宿主按现有 `usageDisplay` 偏好翻转，`planDisplay` 仍由插件决定是否提供百分比/余额字段。插件按「存在时显示/永久显示/不显示」决定省略子读数、带空字段提供子读数或省略；省略即隐藏，无需宿主动态撤销额度项。
4. 该接口变化需要新的宿主版本与 `engines.antumi` 最低版本；迁移时可将插件的两个额度声明收拢为 `plan` 一项并携带 `sections`，旧版宿主则保留当前两个额度项的兼容输出。若坚持保留两项独立声明和宿主逐项开关，则还需为声明增加分组/父项并在底栏合并渲染，改动更大。

## 验证边界

- 已做：合成数据的单元测试与定向测试，覆盖 3×3 设置组合、有/无加量包、合法零、部分字段缺失、全部读取失败、主套餐/加量包失败隔离、清单设置默认值与新旧设置保留、构建产物打包。
- 未做：真实桌面端安装 0.3.0 后的手工界面与重启验证；真实 `byted-arkcli` 响应（未调用真实额度服务、未读取账号/凭据）；上述建议宿主接口的验证（宿主未改动）。
