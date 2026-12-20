<p align="center">
  <img src="plugins/agentgraph/assets/icon.svg" width="64" height="64" alt="">
</p>
<h1 align="center">AgentGraph</h1>

<p align="center"><strong>跨对话追踪交付，沿任务分支找到阻塞和验收证据</strong></p>
<p align="center">
  <strong>简体中文</strong> · <a href="docs/english.md">English</a> · <a href="docs/japanese.md">日本語</a>
</p>
<p align="center">
  <a href="https://makery666.github.io/AgentGraph/?lang=zh#demo">交互演示</a> ·
  <a href="#快速安装">快速安装</a> ·
  <a href="https://github.com/makerY666/AgentGraph/releases/latest">下载插件</a> ·
  <a href="VALIDATION.md">验收记录</a> ·
  <a href="LICENSE">MIT</a>
</p>

**开发到第十个对话，下一位助手怎么知道还差哪一步？** 例如，海岸预报项目有 28 项任务标记为完成。校准和回放都显示 2/4，展开分支后就能看到，回放一直等着两个站点的原始时间戳。即使校准完成，下游评估也得继续等。

AgentGraph 在 **Codex、Antigravity 和 DeepSeek Harness** 中保留本地任务树。把目标、依赖、验收条件和下一步放在同一项任务里，切换对话后可以按编号接着查。各平台独立保存进度。

[![展开历史回放分支，查看阻塞记录和验收条件，跟随依赖解锁预报评估](docs/images/handoff-zh.gif)](https://makery666.github.io/AgentGraph/?lang=zh#demo)

*真实插件界面，虚构项目。展开分支 → 查看交接 → 跟踪依赖。两组验证先后通过，任务完成数从 28/64 变为 32/64。*

[查看任务树](#任务树) · [查看依赖图](#依赖图) · [在终端查看](#codex-cli) · [复制安装提示词](#复制给你的助手)

## 任务都勾完了，项目能交付吗？

**任务树记的是工作进度，项目验收单独确认。** 比如 20 项回归检查通过了 19 项，最后一项发现订单日期错位。即使助手勾完了所有任务，看板也会显示「待验收」。打开项目里的「核对交付」，写下测试结果或人工核对依据。

- 选择「未通过」可保留项目级结论，也可以指定一个已完成的末级任务重新打开。原来的证据进入历史记录，依赖它的下游任务重新等待。
- 选择「确认通过」后，再修改任务会提示「待复验」。心跳、重复写入相同内容和标记无关提交不会使验收失效。
- 旧项目不会自动获得通过结论。看板不会自行运行外部验收器。验收绑定任务变更，尚未同步进任务树的代码变动仍需核对仓库活动。

## 换了对话，交付清单还能对上吗？

前置测试被撤回时，已经通过的下游任务也可能暂时无法交付。AgentGraph 让助手只记下这次变更，再沿依赖向下核对。比如只关心 24 个上线项，就能只取这 24 项的结果，不用重新抄完整张图。

**GPT-6.2 Sol 在 64 次开工决策中，模型输入减少了 95.1%。** 把 120 至 2,400 项的项目表全部交给模型时，它用 807,658 个输入 token，排对了 62 份清单。先用 AgentGraph 筛出就绪任务，再由脚本附上资源需求，输入降到 39,655 个 token，排对 63 份。这个对照假设任务已入库，未计建图、日常维护和宿主开销。

**连续 48 轮，最多 550 项任务。** 我们用 PSPLIB 和 WfCommons 的公开依赖结构构造了四个项目。任务编号和表格顺序在开局打乱，此后保持不变，测试结果和依赖会变。模型读同一份交接，同时写下变更和自己的交付清单。插件用它写下的变更独立计算。24 项中多报或漏报一项，整轮都算错。

| 模型 | 模型直接核对 | AgentGraph 预检 |
| --- | ---: | ---: |
| GPT-6.2 Sol | 190/192 | **192/192** |
| GPT-6 Luna | 78/192 | **191/192** |
| HY4 Flash（非思考） | 17/192 | **169/192** |

**在 DeepSeek Harness 内也做了同题验证。** 通过 OpenCode Go 调用 DeepSeek V4.1 Flash，32 轮里模型直接列对了 1 次。测试程序把同一回答中的变更交给已安装的 AgentGraph，预检列对了 **23 次**。剩下 9 次仍有误。插件能沿着依赖关系重算，无法替模型补回遗漏的事实。[五组同题、失败记录与公开编程题校准](VALIDATION.md)

另一次 16 轮独立交接中，Sol 从 47/48 到 48/48，Luna 从 43/48 到 48/48。两者都减少了生成交接笔记的输出，读取任务表的输入有所增加。DeepSeek V4.1 Flash 在单图 8 轮实验里，补齐超长或格式不完整的回答后，从 118/120 到 120/120。

**记录也会出错。** 一次 310 项测试里，Luna 漏记了第 289 项，后面的预检也跟着漏报。现在有独立清单时，可以让插件在写入前核对批量变更的数量。

这些结果衡量的是交接、依赖和调度决策，无法推断完整软件项目的交付率。已有依赖计算工具的团队也能获得类似收益。[查看失败案例、重试和免费复算步骤](VALIDATION.md) · [查看预检用法](docs/reference.md#交接与依赖预检)

## 哪些变更需要重新核对？

在项目页点 **核对仓库活动**。举例来说，同一上午有三次提交。

| 变更 | 看板上的操作 | 对交付的影响 |
| --- | --- | --- |
| 回放程序改了时间窗口 | 点关联任务，查上次回放证据 | 仍待核对 |
| README 修了错别字 | 点「标为无关」，也可撤销 | 只消除这一次提醒，上一条仍保留 |
| 任务引用的接口文档改了时区约定 | 回到对应任务，判断是否需要复测或重新打开 | 补充证据之后再验收 |

助手可以在任务的 `files`、`acceptance` 或 `evidence` 写下仓库相对路径，如 `docs/replay.md`。路径匹配只表示可能有关，插件不解读文档语义。找不到关联时，只提示项目有活动。标为无关不会改任务时间、版本、证据或完成数。

## 快速安装

选用一个平台即可。安装包已包含编译好的界面，请用发行页的同名 `.sha256` 文件核对下载。三个平台各自保存项目，同一平台内的多个对话可以共用同一项目的任务树。

| 平台 | 下载 | 从哪里打开 |
| :--- | :--- | :--- |
| Codex 桌面版 | [通用包](https://github.com/makerY666/AgentGraph/releases/latest/download/AgentGraph-Codex.tar.gz) | 点击左栏置顶的「AgentGraph · 项目进度」，再选择项目 |
| Codex CLI | [从 GitHub 安装](#codex-cli) | 在项目目录启动 Codex，输入 `$agentgraph:progress` 查看当前项目 |
| Antigravity 2.34+ | [插件包](https://github.com/makerY666/AgentGraph/releases/latest/download/AgentGraph-Antigravity.tar.gz) | 从左栏插件或侧面板打开，也可以展开消息里的实时卡片 |
| DeepSeek Harness 0.3 系列 | [组合包](https://github.com/makerY666/AgentGraph/releases/latest/download/AgentGraph-DeepSeek.tgz) | 点击左栏总览，或点击已有对话输入框下方的进度栏 |

### 复制给你的助手

展开对应平台，复制整段提示词发给能操作本机的助手。也可以直接跳到[手动安装](#手动安装)。

<details>
<summary><strong>Codex · 安装并置顶看板</strong></summary>

复制这一段，在桌面端发送一次。安装和创建置顶对话会使用 Codex，今后点击入口本身不调用模型。

```text
请从 https://github.com/makerY666/AgentGraph 安装 AgentGraph 到当前用户的 Codex。先检查现有同名插件、Node.js 24+ 和 Codex CLI，保留其他配置。使用 codex plugin marketplace add makerY666/AgentGraph 和 codex plugin add agentgraph@agentgraph-local，已有插件源则复用。确认两个工具可用后，请创建并置顶「AgentGraph · 项目进度」看板，已有入口则复用。用本机 graph_read 的 overview 打开右侧总览。验证置顶和连接状态。不要代我信任 Hooks，也不要发布或上传项目数据。
```

</details>

<details>
<summary><strong>Antigravity · 交给 Gemini 安装</strong></summary>

将这一段发给能访问本机的 Antigravity 助手。

```text
请从 https://github.com/makerY666/AgentGraph 的最新 Release 下载 AgentGraph-Antigravity.tar.gz 和对应 .sha256，核对后解压，检查 Node.js 24+。在解压后的 agentgraph 目录运行 node install.mjs。核对当前用户的 Antigravity 全局插件目录、MCP 连接和 AgentGraph 项目总览入口。只使用本机 Antigravity 工作区，不要导入 Codex 数据或修改其他插件。若缺少界面操作权限，请说明尚未验证的部分。
```

</details>

<details>
<summary><strong>DeepSeek Harness · 安装并启用</strong></summary>

安装时选与日常使用相同的配置。桌面端的配置由桌面应用管理。

```text
请下载 https://github.com/makerY666/AgentGraph/releases/latest/download/AgentGraph-DeepSeek.tgz 和同名 .sha256 文件，验证校验值。桌面版进入「插件 → 添加插件旁的下拉菜单 → 安装第三方插件」，将下载的 .tgz 绝对路径填入「包名或地址」，安装后点「立即启用」。已有 1.5.3 时先移除旧插件，保留任务数据库。若只使用 DSH Web，则运行 dsh plugin --profile web add ./AgentGraph-DeepSeek.tgz 并重新加载 Web 配置。确认左栏和已有项目对话下的进度入口。不要修改其他配置或发起收费模型调用。
```

</details>

### 手动安装

<details>
<summary><strong>Codex · 命令行、通用包与 Windows 安装包</strong></summary>

**Codex** 需要 [支持插件的 Codex](https://developers.openai.com/plugins/build/plugins)、Git 和 Node.js 24+。在终端中运行下面两行。

```sh
codex plugin marketplace add makerY666/AgentGraph
codex plugin add agentgraph@agentgraph-local
```

也可以解压通用包，保留隐藏的 `.agents` 目录，在该目录运行 `node install.mjs`。这种方式请保留插件源目录。首次在 Codex 发送「创建并置顶 AgentGraph 项目进度看板」。这是置顶对话，切换后手动选项目，左上角返回键回到原对话。客户端未提供对话管理工具时，可以直接使用总览链接。

Windows 用户还可下载 [自带 Node 的 x64 包](https://github.com/makerY666/AgentGraph/releases/latest/download/AgentGraph-Codex-Windows-x64.zip) 或 [Lite 包](https://github.com/makerY666/AgentGraph/releases/latest/download/AgentGraph-Codex-Lite.zip)，完整解压后双击 **一键接入 Codex.cmd**。两者都要求可执行 `codex` 命令。不要与 Git 插件源重复安装。兼容包会增加本地快捷方式与 PowerShell 终端入口 `~\agp`。发行包未签名，请核对校验文件。

</details>

<details>
<summary><strong>Antigravity · 桌面插件</strong></summary>

**Antigravity** 解压专用包后，在含有 `plugin.json` 的目录执行 `node install.mjs`。也可从源码根目录执行 `node antigravity/install.mjs`。按需重启插件 MCP 服务或重新打开客户端。使用 [官方 MCP Apps](https://antigravity.google/docs/mcp-apps/)，无须 Powertools。卡片跟随消息滚动，持续监控请用侧面板。CLI 和 IDE 仅提供文本工具。[详细说明](antigravity/README.md)

</details>

<details>
<summary><strong>DeepSeek Harness · 桌面版与网页版</strong></summary>

**DeepSeek Harness 桌面版**（已在 Windows 0.3.0-rc.3 实测）

1. 下载 [AgentGraph-DeepSeek.tgz](https://github.com/makerY666/AgentGraph/releases/latest/download/AgentGraph-DeepSeek.tgz)，无需解压。打开左栏「插件」，点「添加插件」旁的下拉箭头，选择「安装第三方插件」。
2. 把压缩包的完整本地路径粘贴到「包名或地址」，点「安装」，确认版本为 **1.6.3** 或更新版本，再点「立即启用」。如果旧版 1.5.3 点开只显示 `{}`，请在插件详情中先卸载旧插件，保留任务数据库，再装新版。
3. 点左栏 **AgentGraph** 看总览。已有项目会话的输入框下方约每 3 秒检查一次进度，点击进入对应项目。空白新会话可能还没有进度栏。同一工作区的多个会话共用任务树。想分别追踪不同项目，请在 DSH 里为每个项目选择自己的工作区。
4. 在「插件 → 已安装插件」里切换 **dsh-agentgraph**。停用后侧栏入口、进度栏和工具一起卸载，重新启用保留进度。

**DeepSeek Harness Web** 在下载目录执行下面的[组合包安装命令](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)，保留下载文件以备重装。桌面版和 Web 版需要分别启用，工具名为 `agentgraph`。

```sh
dsh plugin --profile web add ./AgentGraph-DeepSeek.tgz
```

**无界面模式** 单独运行 `dsh plugin --profile headless add ./AgentGraph-DeepSeek.tgz`，在新会话里使用 `agentgraph`。切换模式不需要安装其他界面。升级时，如果显示已是最新版却仍加载旧代码，先核验下载包，再给本地压缩包加上版本号，用新文件名重新安装。

</details>

### Codex CLI

桌面端和 CLI 使用同一个 Codex 插件。同一用户配置下安装一次即可。初次安装需要 Git、Node.js 24+ 和支持插件的 Codex CLI。在终端执行以下两行，然后进入你的项目目录启动 `codex`。

```sh
codex plugin marketplace add makerY666/AgentGraph
codex plugin add agentgraph@agentgraph-local
```

在 Codex 输入框键入 `$` 选择 **agentgraph:progress**，也可以在 [`/skills` 列表](https://learn.chatgpt.com/docs/build-skills)中查找。直接发送可查看总览，后面加任务编号则展开该任务的前置条件和验收记录。

```text
$agentgraph:progress B4
```

以下是本页示例项目的实际工具输出。

```text
潮汐 · 海岸观测平台  ·  交付 28/64
等待依赖  [B4] 误差评估
  下一步 · 校准与回放都通过后，生成分站误差报告。
  验收条件 · 回放覆盖全部站点，报告包含各站点的平均绝对误差。
  ← 执行中 [B2] 潮汐模型校准
  ← 已阻塞 [B3] 历史数据回放
```

技能通过本地 `graph_read` 读取当前项目，不会修改进度或弹出窗口。每次调用会使用一轮 Codex，结果是当时的快照。要持续观察变化，请用桌面看板。已有旧版的用户请先更新插件到 1.5.5 或更高版本，重新进入 CLI 会话。

### 创建第一张任务图

安装后，在项目对话中发送下面这段话。也可以直接在看板上创建或编辑任务。

```text
用 AgentGraph 按现有计划建立任务树，复用已有任务编号。列出哪些工作可以并行、哪些需要等待。完成里程碑时记录测试证据、阻塞和下一步。
```

在 DeepSeek Harness 中，`agentgraph` 的工具说明会提示助手对较大多阶段工作主动读取进度；当前工作区还没有任务时，也会提示助手根据你明确说出的目标建立简洁的任务树。提示本身不等于模型已经行动，插件也不会仅凭目录名或文件名猜测任务。

DSH 集成采用**轻量、只跟正在执行的工作**的自动同步，不需要助手先调用 `agentgraph`：

- 只监控当前 Host 中正在进行回合的顶层会话，不把仅被加载的历史会话搬进 AgentGraph。会话标题作为根任务：回合进行中为进行中；DSH 报告回合完成且当前计划全部完成时才显示完成；回合完成但还有未完成计划时暂停，出错或达到输出上限时受阻，中断时暂停。根任务进入终态后不再重复刷新，下一次新回合开始会自动重新打开。
- 只保留该会话**当前这一份** DSH 原生 `todo_write` 清单：每个条目是根任务的子任务，`pending → todo`、`in_progress → active`、`completed → done`。清单被替换时，不在新清单中的自动任务连同其同步记录会从图谱移除，不累积已取消条目或旧计划；手工修改、删除或被其他手工任务引用的条目不会被清理。
- 自动完成的证据明确写着“DSH 模型清单状态／执行报告，非独立验收”。AgentGraph 的验收仍需要单独确认。早先全量版本留下的未改动自动记录会在启动扫描时清理；有手工改动的任务会保留为用户任务。
- 同步只读 DSH 已提交的标题、回合边界和原生 `todo_write` 事件，不扫描文件或工具参数来猜任务，也不回写 DSH。子 Agent 会话不单独镜像。会话离开活跃进程时，根任务和未完成的同步条目暂停，已完成记录保留。

## 从一项阻塞追到整条依赖

在虚构的「潮汐」海岸观测平台里，12 个站点已经接入，其中两个站点的历史数据缺少时间戳。**潮位校准可以先做，预报误差评估仍要等历史回放通过。**

在[交互演示](https://makery666.github.io/AgentGraph/?lang=zh#demo)中点「模拟提交」，完成数仍是 **1/4**。先做潮位校准，点开预报误差评估，就能看到还缺哪项结果。补齐时间戳后，评估才会解锁。刷新页面可重置演示。

### 进度图

下面三张图来自同一个虚构项目的真实插件界面。四项交互演示只演示其中一条依赖，完整示例则包含 **4 个阶段、16 个工作包和 64 项交付**。先看阶段分布，再决定该去哪里查细节。

![潮汐项目的完整任务图，包含 4 个阶段、16 个工作包和 64 项交付](docs/images/coast.png)

### 任务树

在进度图点节点边缘的 **＋ / −** 可以展开或折叠一条分支。在任务树点行首箭头，只展开关心的工作包。也可以用 Tab 聚焦按钮，再按 Enter 或空格切换。

**同样是 2/4，为什么一项还在做，另一项已经卡住？** 展开「潮位预报引擎」，可以看到建模组仍在校准潮位，数据组的历史回放却缺少两个站点的时间戳。选中 `B3-3` 后，右侧给出负责人、已核对的 10 个站点、补齐数据后的重跑步骤和验收标准。

![展开工作包，对比两项 2/4 的工作并查看 B3-3 的阻塞原因和验收标准](docs/images/tasks.png)

### 依赖图

**先解决哪个问题，才能让下游继续？** `B4` 误差评估需要 `B2` 校准和 `B3` 回放同时通过。即使校准今天完成，缺失时间戳仍会挡住评估，进而影响跨端联调、压力测试和分批上线。另一个分支上的订阅通知有自己的前置任务，可以单独安排。

跨层依赖会绕开中间卡片。进入同一任务的箭头分开排列，点击卡片可沿高亮连线核对上下游。密集依赖仍可能交叉。

![误差评估等待校准和历史回放，两条输入汇合后才进入跨端联调](docs/images/dependencies.png)

### 怎么判断交付是否可信

| 想确认什么 | 在图里怎么看 |
| :--- | :--- |
| 28 / 64 是怎么算的？ | 只统计未取消的末级交付。父阶段不重复计数，已归档的规划单独显示。 |
| 哪些任务真的通过了验收？ | 点开完成项查看填写的测试结果、提交或其他证据。插件要求填写证据，仍需你判断它是否满足验收条件。 |
| 两个助手同时更新会怎样？ | 过期版本无法覆盖新记录。可以查看历史、编辑任务或重新打开已完成项。 |

[查看窄面板示例](docs/images/card.png)

## 刷新与停用

**谁来更新进度？** 任务由你或助手写入，总览与任务图约每 2 秒检查一次。比如改完了导入器，还有两条兼容性测试待跑，助手可以写下这个检查点，交付数保持不变。下个会话接着做时，能看到已经验证到哪一步。

**怎么接手长任务？** 默认读取一小段交接摘要，保留当前目标、验收条件、阻塞与下一步。助手需要核对多项任务时可以分页读取依赖，在写入前预检哪些末级任务仍受阻。预检不运行测试，也不会修改交付数。[查看接口示例](docs/reference.md#交接与依赖预检) · [对照实验与局限](VALIDATION.md)

**长对话怎么跟进？** 在 Codex 的 [Hooks 设置](https://learn.chatgpt.com/docs/hooks) 中审核并启用插件提醒。持续使用工具时，约 150 秒没有新检查点会触发提醒。子任务单独记录，主会话仍需回报自己的进展。提醒依赖宿主投递和助手响应，不会另开定时模型任务。

<details>
<summary><strong>查看检查频率与可选提醒</strong></summary>

最多检查最近 100 条 Git 提交和 80 个有改动的已跟踪文件的修改时间。项目页约每 4.5 秒读取活动，工作区文件列表会短暂缓存。已关联的变更对照各任务的更新时间，未关联的变更对照项目最后一次任务更新。部分进度文档也会单独检查。Git 时间精度、未跟踪文件、重写历史和扫描上限都可能导致遗漏。提醒不保存提示词或会话原文。

升级前就已打开的对话可能缺少工具。插件已启用、项目已登记且宿主提供会话标识时，助手可用[内置会话入口](docs/reference.md#会话恢复)继续记录。权限被拒绝、停用插件或缺少会话标识时不会走这个入口。若旧会话没有加载提醒和工具，请重新打开会话，或手动记录检查点。

</details>

**如何停止更新？** 关闭面板只隐藏视图。在对应平台的插件管理页停用整个插件即可停止该平台的更新，重新启用后保留进度。

<details>
<summary><strong>查看停用与卸载步骤</strong></summary>

Antigravity 在「插件 → 已安装 → AgentGraph → ⋯ → 禁用」操作，恢复时在详情页点「启用」。Codex 请切换整个插件。卸载时移除对应插件，DSH Web 可运行 `dsh plugin --profile web remove dsh-agentgraph`。Windows 兼容包可双击「移除 AgentGraph.cmd」。

</details>

## 数据与隐私

| 宿主 | 默认数据库 | 登记来源 |
| --- | --- | --- |
| Codex | `~/.agentgraph/graph.sqlite` | 使用工具登记的项目和手动创建的项目 |
| Antigravity | `~/.agentgraph/hosts/antigravity/graph.sqlite` | 本机 `~/.gemini/config/projects` 中可用的本地项目目录、工具和手动创建 |
| DeepSeek Harness | `~/.agentgraph/hosts/deepseek/graph.sqlite` | DSH 工作区、工具和手动创建 |

SQLite 文件、备份和导出包含明文。插件不自行上传数据，助手调用工具时的输入和返回值会进入相应宿主的模型上下文。请勿录入密钥。Codex 使用本机回环端口 47321，Antigravity 使用本地 MCP，DSH 使用宿主本地路由。仅建议在可信单用户环境使用。卸载插件保留数据库。删除数据前请单独备份，避免影响其他平台。

## 开发与验证

<details>
<summary><strong>本地构建与测试命令</strong></summary>

使用 Node.js 24+、Git 和系统 tar。浏览器测试使用 Chrome。提交界面修改时一并提交 `plugins/agentgraph/dist`。

```sh
npm ci
npm run build
npx tsc --noEmit
npm test
node native/package.mjs
node antigravity/install.mjs --package
node deepseek/package.mjs
node test/host-isolation.mjs
node test/antigravity.mjs
node test/deepseek.mjs
node test/overview-browser.mjs
node test/site.mjs
```

</details>

[命令与数据格式](docs/reference.md) · [验收范围](VALIDATION.md) · [生成虚构示例图](test/demo.mjs) · [反馈问题](https://github.com/makerY666/AgentGraph/issues)

反馈问题时请注明宿主版本、操作系统、复现步骤和预期结果，截图请遮盖真实项目名与个人信息。

## 许可与反馈

[![HOL Guard](https://hol.org/api/registry/badges/plugin?slug=makery666%2Fagentgraph&metric=release&format=svg)](https://hol.org/registry/plugins/makery666%2Fagentgraph?utm_source=hol_marketplace&utm_medium=plugins_badge&utm_campaign=plugins&utm_content=makery666%2Fagentgraph&ref=plugin-author-17eea9bb)

AgentGraph 自有代码采用 [MIT 许可](LICENSE)。第三方依赖保留各自的许可声明。涉及敏感数据的问题请按[私下报告说明](SECURITY.md)反馈。