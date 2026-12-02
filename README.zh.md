# Harness Engineering

[English](README.md) | 中文

**Agent = Model + Harness（智能体 = 模型 + 驾驭）。** 模型每季度都在换，你的工程标准不该跟着换。Harness Engineering 把"好代码"从模型的属性变成系统的属性：围绕任意 AI coding 智能体，构建一套可版本化、可度量、自我改进的 Harness（驾驭）。

> **核心哲学：人类掌舵，智能体执行。**

本仓库是一套经真实项目验证、宿主无关的 Harness Engineering 规范 + 安装器工具包：六角色智能体流水线（planner → developer → code-reviewer → qa-tester → red-teamer → archiver）、物理级写入隔离防线、三层记忆（basic-memory / hindsight / Obsidian）、可执行的审计规范，以及三段式安装器（检测 → 安装 → 适配）。全程可由 AI 智能体代跑；人只处理提权、GUI 安装、凭据与决策四类事项。

> 试点实证：6 张工单端到端闭环、QA 实现缺陷 0、红队对抗命中与 review+QA 零重叠、独立 harness-audit 审计基线 93/100（A）。

---

## 为什么 AI Coding 要做 Harness Engineering？

AI coding 对个人很好用，一旦到团队、第二台机器或下一个季度就崩：

- 每人自维护一套提示词与项目规则，不可继承、不可审计；人一走，"AI 经验"跟着走。
- 质量是模型当天的心情。模型升级会悄悄改变行为，没有任何一道门说"这算完成"。
- 同样的坑反复踩：聊天记录当文档、"看着对"当评审、嗓门大的提示词说了算。

Harness Engineering 的应对（呼应 OpenAI 的智能体优先实地报告，见[参考文献](#参考文献)）是把 AI 当成可被规则约束、可被度量反馈的工程单元，用你拥有的 Harness（驾驭）控制：

- 模型不可控，Harness 可控；
- 规则、技能与工具访问活在版本化仓库里，不在谁的聊天窗口里；
- 每个变更走 Spec → Code → Review → QA → 对抗审查 → 人合并 → 归档，证据全部落盘。

## 什么是 Harness Engineering？

Harness（驾驭）是 LLM 与"可治理的高效编码"之间的工程层，六大支柱：

| 支柱 | 本项目的落地 |
|---|---|
| 上下文 | 索引式宪法（AGENTS.md ≤100 行）、spec 先行的文档树（`specs/tickets/reviews/changes`） |
| 工具 | Rules → Skills → MCP 三层能力栈；按角色工具白名单（reviewer 只读、planner 禁写） |
| 编排 | 六角色流水线 + 修复轮的模型路由与 rerun 变体 |
| 记忆 | 团队记忆（basic-memory，随 git）· 个体记忆（hindsight）· 人主导知识库（Obsidian） |
| 评估 | L1–L4 质量门禁、度量台账、`harness-audit` 七维可执行审计规范 |
| 约束 | 物理写入隔离 hooks、main 直提白名单、宪法只能人改 |

工作流过 Plan → Code → Deliver → Archive（+ 知识沉淀）。"+1" 的归档阶段把过程资产变成可检索的团队知识。

## 如何做 Harness Engineering？

六角色、一张工单、从 spec 到归档（详见 [`docs/02`](docs/02-team-core.md)）：

[![六角色流水线](docs/diagrams/pipeline-light.png)](https://pages.20081005.xyz/pipeline.html)

动画版已[部署上线](https://pages.20081005.xyz/pipeline.html)，点击上图即可在浏览器打开交互版：播放 Live trace 动画，逐棒点亮一张工单的完整旅程，支持 Light/Dark 主题切换、缩放平移、搜索聚焦与引导章节。相同的零依赖单文件也随仓库发布在 [`docs/diagrams/`](docs/diagrams/)，clone 后本地打开亦可。

核心纪律：

1. **先 Spec 后代码**。无票不开工。spec 缺口走 `changes/` 三段链，由 planner 回灌升版（r1→rN）。
2. **物理隔离**。一票一 worktree；PreToolUse hook 阻断对主检出白名单外路径的写入（`exit 2`）。宪法（AGENTS.md）设计上只能人改。
3. **对抗门禁**。合并前 red-teamer 专攻 review+QA 双漏的问题（边界/并发/数据/失败级联/隐含假设/安全/性能），按票定级 full/fast/skip；报告带机器可检的 finding 证据块。
4. **修复路由**。attempt ≥2 起改派钉强模型的 rerun 变体；累计 >4 轮升级人工。
5. **归档为一等阶段**。每票收尾必做：合并结论入记忆、Obsidian 知识草稿、度量（含 ±行数）、分支清理，全部喂给下一票。
6. **证据契约**。门禁 pass 报告都带 verdict 身份块（记录生成时的 main tip、候选 head 与内容摘要）；合并前 `pre-merge-check` 逐份诊断新鲜度——过期（STALE）须重新生成，不可判定（UNVERIFIABLE）即停链转人，都不算通过。

### 快速开始

一句话就能启动完整安装。在任意目录下打开 AI coding 智能体会话（ZCode、Claude Code、Kimi Code，凡具备文件读写与终端执行能力的宿主均可），粘贴：

```text
请帮我安装 Harness Engineering：把 https://github.com/wwplay1978/Harness-Engineering.git clone 到用户域标准位 ~/.agents/Harness-Engineering（目录不存在则先创建；若该位置已有旧 clone 则先 git -C ~/.agents/Harness-Engineering pull --ff-only 更新；Windows 展开为 %USERPROFILE%\.agents\Harness-Engineering——该规范仓本机全部 AI agent 共用一份、单点维护；本机无 git 时先装 git，或改用 GitHub 页面 Code → Download ZIP 下载解压到该位置），完成后向我询问目标项目路径（我回答项目根目录绝对路径，或"暂无，先装全局件"），然后严格按 clone 下来的仓库中 docs/17-agent-assisted-install.md 的 kickoff 提示词（§3；REPO=~/.agents/Harness-Engineering，目标项目=我的回答）从 S0 正式启动安装；人机分工与安全铁律一律以该文档为准。
```

智能体会把本仓库 clone 到用户域标准位 `~/.agents/Harness-Engineering`（本机全部 AI agent 共用一份，与 `~/.agents/skills` 同域），向你询问目标项目路径，然后按 [`docs/17`](docs/17-agent-assisted-install.md) 代跑整个安装，包括按问答渲染项目宪法 AGENTS.md（未答项走默认值）。你只处理提权、GUI 安装、凭据与决策。

智能体代跑，逐条对照：先完成 10–20 分钟人工准备（[`docs/17 §2.5`](docs/17-agent-assisted-install.md)：可选预装、备凭据；仓库 clone 本身可由智能体代办到标准位），再在任意目录粘贴 §3 kickoff 提示词全文。2026-09-08 起该提示词零占位符：REPO 固定标准位，目标项目开场询问。

手动路径：环境探测 → 参数化安装 → 适配，见 [`docs/16`](docs/16-host-agnostic-installer.md) 与 [`docs/07`](docs/07-migration-playbook.md)：

```bash
git clone https://github.com/wwplay1978/Harness-Engineering.git ~/.agents/Harness-Engineering
node templates/installer/check-env.mjs          # 只读探测：profile + 适配清单
templates/installer/install-hindsight-service.cmd --rehearse   # 正式安装前先预演
```

## v3 升级说明（2026-09-10）：配置中心 + 零参数宪法 + 自治合并

变更内容：一切项目/机器可变参数从 AGENTS.md 宪法迁入级联配置中心（机器级 `~/.agents/Harness-Configuration/`：common.config.md 共享 + `<host>.config.md` 每宿主一份；项目级=项目根 `harness.config.md`）（[`docs/19`](docs/19-constitution-config-split.md)）。宪法零参数、全项目全宿主逐字节恒等：安装即原样复制，sync 按字节做漂移比对。三区默认统一为 `50-项目库 / 60-知识库 / 70-工作区`，agent 段=`10-<agent 名>`。

合并门修订（经人确认）：质量门全绿=自动执行并留痕（pre-merge-check.mjs 断言 + `auto-merge: gates green` 尾注）；有红=必须人（[`docs/20`](docs/20-autonomous-merge.md)）。planner 与开发之间新增方案层红队门，planner 改为分段工作 A→B→C：A=spec+红队定级、B=P0/P1 闭合（有争议发现保持阻断、交人工裁决）、C=人终确认后才拆 tickets。archiver 改为双路径触发（auto-merge 与人执行合并皆触发）。2026-09-14 增补（D6）：宪法模板新增平行记忆树禁令，记忆只走三条受辖通道（git/basic-memory · hindsight · Obsidian），harness 管辖项目内禁建智能体私有记忆树。

在装项目升级时，先 `git pull`，再逐项目依次执行以下步骤：冻结在飞工单；建机器配置与 vault 三区（纯新增）；从旧渲染版 AGENTS.md 抽参数生成 `harness.config.md`、AGENTS.md 换零参数模板；最后 `sync-harness.mjs --apply` 重铸角色文件。顺序有讲究：宪法是配置的第一个读者，角色是最后一个。

## 2026-09-28 说明：宿主无关身份定调 + 记忆机制分析（docs/21）

经一轮对抗审查定调：本 harness 设计上**宿主无关——ZCode 是首个完成实证的宿主，不是体系核心**；其余五宿主适配包（claude-code / kimi-code / codex / opencode / pi-agent）已产出、装机实测未做（[`docs/16`](docs/16-host-agnostic-installer.md)、[`docs/18`](docs/18-host-adapters.md)）。新增 [`docs/21`](docs/21-memory-system-analysis.md)：以「长期 / 短期 / 参数记忆 × 抽取、管理、存储、检索」分析机制的记忆管理，附逐宿主记忆面分级矩阵与「陈述对象 × 成熟度」双维判定原则（用于区分机制层规则、宿主适配与单机实例）；ZCode 内建项目记忆明确定为宿主附加层、非机制组成。

本批同步还包含：docs/16 §4 降级矩阵按 v3 重述（组件缺失不改宪法正文，降级落装配层）；docs/07、17 安装入口加适用范围声明；docs/00 增文档身份分类、docs/19–20 标注已实施；角色卡防线加固（planner 禁 Write、planner/red-teamer 凭据禁读）；补发此前漏发布的 pre-merge-check 六修版本及其 sync 消费位恒等条目；模板分层——models.config.json 拆出宿主无关 `routing` 与按宿主绑定的 `model_bindings`（先登记 zcode），inject-memory.mjs 明确标注 host-bound（行为契约留在机制层，见 docs/21 §0.3）。

## 2026-12 说明：证据契约 + fail-closed 合并门 + 两仓分离

发布轮 r11–r15 把「通过」从报告里的一个词变成可机器复核的事实（[`docs/20`](docs/20-autonomous-merge.md)）：

- **Verdict 身份与新鲜度**。code-review／tests-review／QA／红队的 pass 报告带 `verdict-identity/v1` 身份块，记录生成时的 main tip、候选 head 与内容摘要；合并前 `pre-merge-check` 逐份诊断：`FRESH` 才放行，`STALE-*` 须重新生成，`UNVERIFIABLE-*` 停链转人，`FRESH-FEATURE-SNAPSHOT` 须先取得 merge-result verdict。身份 CLI 是 `templates/tools/verdict-identity.mjs`：评审类报告用 `static`，QA 与红队用 `begin`／`end` 把运行夹在中间。
- **红队 finding 证据契约**。方案门与合并门的红队报告带 finding 证据块；pre-merge 做机器检查（级别声明、工件绑定、形状与统计）。四类失败与检查器异常都判 `UNVERIFIABLE`、非零退出——证据不足不是通过，也不是 finding 成立。
- **门 D fail-closed**。上游依赖检查区分「未合并」与「检查本身失败」；Git 运行错误一律判红，不降格为通过。
- **两仓分离**。Harness 规范仓与消费项目仓分开：`pre-merge-check` 从机器配置 `harness_repo` 解析并钉住所执行的工具（不匹配即不可验证）；八件运行时集合（pre-merge、五个同目录模块、B3 检测器与身份 CLI）由 `sync-harness.mjs` 原子发布到该处，机器配置缺失或非法即拒绝发布，不回退默认路径。
- **共享 spec**。一份 spec 拆成多张票时，ticket slug 与 spec 文件名不同：`pre-merge-check.mjs <项目根> <ticket-slug> --spec=docs/specs/<spec>.md`、`verdict-identity.mjs begin … --spec=<路径>`；不带 `--spec` 时行为不变。静态 verdict 的新鲜度以派发时的候选 head 为锚，快照提交进候选分支后仍可判 `FRESH`。
- 未变：`p0-claim-triage` 保持禁用，两份契约的受控分发票（T16）未执行。

## 架构与设计要点

[![体系总体架构](docs/diagrams/architecture-light.png)](https://pages.20081005.xyz/architecture.html)

交互版：[已部署上线](https://pages.20081005.xyz/architecture.html)，覆盖人机契约、宿主层、六角色流水线、物理写入隔离、四层记忆与规范反馈环，支持主题切换、聚焦搜索与引导章节。

```
Harness-Engineering/
├── docs/        可复用规范层（理念、六角色、记忆、评估、约束、宿主适配包、
│                宪法配置分离、自治合并、迁移手册、
│                工具链可移植性、宿主无关安装器、agent 辅助安装）——
│                docs/06/08–14 为内部工程档案，刻意不随发布
├── templates/
│   ├── agents/            六个角色文件（+3 个由工具物化的 rerun 变体）
│   ├── adapters/          五宿主即用适配包（docs/18）
│   ├── hooks/             guard / inject-memory / report-worktrees（payload 双读）
│   ├── installer/         check-env 探测 · 参数化 NSSM 服务安装器（v5，
│   │                      --rehearse）· pg0 junction 修复（v3）
│   ├── tools/             sync-harness v2 分发器（字节恒等+配置 schema）·
│   │                      pre-merge-check 合并门（断言 + 报告机器检查 + verdict
│   │                      新鲜度）· verdict-identity 身份 CLI · 红队报告模块 ·
│   │                      角色变体生成器
│   ├── skills/            harness-audit 可执行审计规范
│   ├── AGENTS-template.md 零参数宪法骨架（含 commit 白名单）
│   ├── harness-*-template.md  级联配置中心模板（机器级 common/host
│   │                      + 项目级 harness.config.md）
│   ├── models.config.json 分级模型路由表
│   └── *.json             用户级 hooks 模板 · 项目 MCP 模板
```

值得抄走的设计决策：

- **契约级宿主无关**。治理内核是"约定 + 工件"（宪法、角色纪律、文档树、git 流程），任何具备派发/子代理/可阻断 hooks/MCP/技能五项机制的宿主都能承载。ZCode 是首个完整实证的适配；主流宿主（Claude Code、Kimi Code、Codex、OpenCode、Pi Agent）按文档化的四步适配纪律接入（[`docs/16 §2`](docs/16-host-agnostic-installer.md)），五宿主适配包已就绪，见 [`templates/adapters/`](templates/adapters/)（[`docs/18`](docs/18-host-adapters.md)）；装机实测留作首装步骤。
- **单一事实来源 + 一条命令分发**。`templates/` 为权威源；`sync-harness.mjs --apply` 分发到用户域并体检漂移（它刻意不写 hooks 执行位；AI 不能换掉正在运行的 guard）。合并门的八件运行时集合按原子发布落到机器配置 `harness_repo` 指向的位置。
- **优雅降级**。每个组件都可选，缺失即按文档化矩阵降级：full / core-plus / minimal 三档 profile；探测脚本自动分级并产出 `adaptation-plan.md`。
- **安全护栏内建**。API key 永不落盘、不进智能体会话；提权脚本必须先 `--rehearse` 干跑；hooks 注册始终由人完成；宪法（AGENTS.md）仅在安装窗口由智能体按问答渲染一次（带默认值，人复核渲染全文后才提交），落位后只能人改；安装器产物自动重定向出 git 工作树。
- **Windows 运维加固**。批处理 ASCII-only（ANSI 代码页怪癖）、`chcp 65001` 兜非 ASCII 用户名、服务环境 UTF-8（GBK 崩溃教训）、进程名白名单杀进程、模型目录 `config.json` 哨兵。

## 与同类框架对比

"智能体 Harness / spec 驱动开发"领域已有不少成熟框架。下表事实取自各项目官方 README/文档与 GitHub API，核对时间 2026-09；star 数为约数；"—"表示截至核对时该项目文档未提及该能力。

| | 本仓库 | [spec-kit](https://github.com/github/spec-kit) | [BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD) | [GSD](https://github.com/open-gsd/gsd-core) | [SuperClaude](https://github.com/SuperClaude-Org/SuperClaude_Framework) | [Task Master](https://github.com/eyaltoledano/claude-task-master) |
|---|---|---|---|---|---|---|
| 定位 | Harness 规范 + 安装器工具包 | spec 驱动开发工具包 | 智能体敏捷框架 | 轻量 spec 驱动系统 | Claude Code 增强 | AI 任务管理 |
| 宿主范围 | 宿主无关；五宿主适配包；ZCode 全验证 | 30+ 智能体 | 技能制、多宿主 | 多运行时（9+ 宿主） | 仅 Claude Code（+ 姊妹移植） | MCP + CLI、多 IDE |
| 约束执行 | 物理级：阻断式 hooks（`exit 2`）、宪法只能人改 | 仅提示词 | 仅提示词 | 仅提示词 | 仅提示词 | — |
| 对抗门禁 | red-teamer，七攻击面、按票 full/fast/skip | — | — | — | — | — |
| 归档阶段 | archiver 角色、七步 SOP、知识飞轮 | — | 复盘（独立模块） | 部分（ship 阶段） | — | — |
| 记忆 | 三层：basic-memory · hindsight · Obsidian | — | 工件式持久上下文 | STATE.md / CONTEXT.md 文件 | 内建多层 | — |
| 审计与度量 | 百分制可执行审计 + 逐票度量台账 | — | — | — | — | 仅复杂度报告 |
| ≈ star | 初生 | ~134k | ~53k | ~9k（旧仓 ~65k） | ~24k | ~28k（2026-04 起放缓） |

别人确实更好的地方：

- **社区与采用规模**。spec-kit、BMAD 的用户量与跨团队实战检验高几个数量级。本仓库的实证是一个真实试点（6 票、QA 实现缺陷 0）加一次独立 93/100 审计基线。
- **上手体验**。`npx` 式安装器和打磨过的 CLI 优于一个假定安装纪律的"规范 + 模板"仓库。一句话智能体代跑安装能缓解，但门槛确实存在。
- **宿主验证**。目前仅 ZCode 完成装机实测；其余五宿主适配包已就绪，装机实测刻意留作首装步骤。
- **平台广度**。运维加固以 Windows 为主（NSSM、代码页、服务化教训）；Unix 侧等价验证较少。
- **语言**。完整文档是中文；英文 README 是节选镜像，并非全量翻译。

按需选择：要大社区的规划纪律，选 spec-kit；要完整敏捷流程，选 BMAD；要 Claude Code 超能力，选 SuperClaude；要任务图，选 Task Master。本仓库在其上补齐的是：物理级（非口头）的约束执行、合并前的对抗门禁、一等公民的归档知识飞轮、可度量的审计闭环，且契约级宿主无关。

## 度量与持续优化

- **效能统计系统**（`docs/22` + `templates/stats/` + `harness-stats.mjs`）：双面采集（派发计量+各宿主原生 adapter）入本地事件仓；M1–M4 指标层、版化 attempt 分类器（冻结词典+验收门+held-out 协议）与 `report`/`verify` 消费面——数字可从事件仓复算。
- **逐票度量台账**（`docs/04`）：attempts、审查轮次、QA 轮次、QA 缺陷、一次通过率、测试数、±行数，由 archiver 代录、滚动复盘。
- **`harness-audit`**：七维百分制可执行审计（宪法质量/规则与强制/技能分层/工具/SDD 流程/工程门禁/记忆与归档），S/A/B/C/D 评级 + P0–P3 整改，季度跑，重大规范变更后加跑。试点基线：93/A。
- **有约束力的质量门禁**：早期工单一次通过 ≠100% 是健康信号，说明 reviewer/QA 在真实拦截；严重度应随票次衰减（试点：P1 → P2/P3）。
- **反馈环**：spec-gap `changes/` 链（当日升版）、审计发现回灌规范、对抗审查重叠率追踪（试点：红队命中与 review+QA 零重叠）。
- **知识飞轮**：工单 → 工作区草稿（vault→bank reconcile 后即时可检索）→ 人工整理入定稿区 → 下一票 recall 注入。三层记忆就此闭环。

## 参考文献

- [Harness Engineering: Leveraging Codex in an Agent-First World](https://openai.com/index/harness-engineering/)（OpenAI）——智能体优先的实地报告：为期五个月的实验，人做 harness engineer（驾驭工程师）、智能体写代码
- [hindsight (vectorize.io)](https://github.com/vectorize-io/hindsight) · [basic-memory](https://github.com/basicmachines-co/basic-memory) · [git-worktree-runner](https://github.com/coderabbitai/git-worktree-runner)——关键开源组件

## 许可证

[MIT](LICENSE)
