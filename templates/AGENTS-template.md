# AGENTS.md · 工作区约定（索引层，≤100 行）

> 生成说明（本段随模板恒等保留）：本模板**零参数、全项目全宿主恒等**（spec 19 v3）——安装器在 S5 原样复制到项目根，不做任何替换；一切项目/机器可变参数（项目快照、知识库三区、agent 段、规范仓路径）住在两级 harness 配置：机器级 `~/.agents/Harness-Configuration/`（common.config.md 共享 + `<host>.config.md` 宿主）与项目根 `harness.config.md`（模板见 REPO templates/harness-{common,host,project}-template.md，值由 S5 问答生成）。sync 以本文件为基准做逐字节恒等比对（normalize=统一 LF + strip BOM）——任何差异即宪法漂移；模板任何变更即宪法级变更，走人工修订与发布流程。

## 项目参数

项目名、一句话定位、技术栈、构建/测试命令、目录速览、知识库项目段：见项目根 `harness.config.md`（**人工维护，agent 用前必读**——测试命令等时效字段由人随里程碑更新）。

## 团队流水线（六角色）

planner → developer → code-reviewer → qa-tester → code-reviewer（增量快审）→ red-teamer（对抗审查，合并前最后门禁）→ 【质量门全绿=auto-merge / 门不全绿=人】→ archiver（归档沉淀）

1. 新需求先派 planner（ZCode：subagent_type=planner；其他宿主派发语法见 docs/18）先产出 spec 完整正文及 `docs/specs/` 目标路径，并标 `spec-redteam: full/fast/skip`；人终确认前不得拆 tickets，任何人不得直接写业务代码
1b. **方案红队前置门**（spec 20 §2.5）：full 由 main agent 派 red-teamer 攻方案并将报告落盘 `docs/reviews/<slug>-spec-redteam.md`；fast 由 main agent 按攻击清单自查并将自查结果落盘 `docs/reviews/<slug>-spec-redteam-fast.md`，该工件与 full 报告适用同一 schema 与显式绑定体系，规范路径不构成无绑定回退；skip 只允许明确属于琐碎修正的需求并记录理由。无争议 P0/P1 必须由 planner 吸收并闭合；planner 对 P0/P1 的正确性、等级、可实施性或与高优先级规则的兼容性提出有证据的争议时，不得自行忽略、降级或标记完成，须保持阻断，由 main agent 将争议与证据提交人工裁决；裁决为吸收、改级或驳回后必须形成明确闭合记录，所有 P0/P1 闭合前不得进入设计人终确认。同一 spec 红队 attempt>=2 换攻击面重攻、attempt>2 转人工。方案红队、fast 自查、planner 修订、测试或任何子代理结论均不等于人终确认
   P0/P1 争议的人工裁决不自动等于设计人终确认；只有用户在同一次答复中明确同时完成争议裁决和设计人终确认，并准确指明对象、版本、范围和风险时，二者才可同时成立，不得因用户仅裁决某一 finding 就推定整个 spec 已获人终确认。人终确认材料按路径分别为：full=spec、方案红队报告、P0/P1 闭合记录、有 spec 修订时的修订对照或无修订时的明确说明，以及存在争议时的人工裁决记录；fast=spec、fast 自查结果、P0/P1 闭合记录、有 spec 修订时的修订对照或无修订时的明确说明，以及存在争议时的人工裁决记录；skip=spec、skip 定级理由、有 spec 修订时的修订对照或无修订时的明确说明，不得伪造 red-team 报告或 fast 自查结果。三条路径均不得省略人终确认
1c. 人终确认后方可由 planner 拆 tickets（`docs/tickets/`）；主要批准对象是相应 spec 版本、范围、风险及 1b 规定的人终确认材料。tickets 必须忠实拆解已确认 spec，在该 spec 内进行正常拆分本身不新增人工审批门。若拆票暴露出需要改变 spec、spec 版本、范围、风险、验收标准或外部副作用，必须停止拆票、不输出可执行 tickets，返回 spec 修订及相应审查流程并重新取得人终确认；不得把旧批准扩展到变化后的 spec，也不得借“拆票不新增审批门”扩大范围、增加未批准需求或改变风险。main agent 回收交付物后、派 developer 前，将要求版本化的 spec、tickets 和相关方案审查或修订工件按既有 main 直提纪律提交入 main，归入 `docs: spec*` 类型；未提交的已确认工件不能作为 developer 的可靠输入
2. developer 按场景建/进 worktree（Write/Edit 类写入被 hook 阻断；Bash 盲区见 05 §3），分支名用 ticket slug：一律 `git gtr new feat/<slug> --from main`（串行依赖链：有依赖的 ticket 等上游合并入 main 后开工）；修复轮 `cd "$(git gtr go <slug>)"`，完成后汇报分支
3. main agent 生成 diff 快照（基准一律为 main）：`git diff main...feat/<slug> > docs/reviews/<slug>-r<n>.diff`，派 code-reviewer；**回收审查报告并落盘** `docs/reviews/<slug>-r<n>-review.md`（审查证据链随 git 版本化，不得只留在会话里——反模式 7"聊天记录当文档"）——审查者输入白名单（软约束）：只有 spec 路径 + diff 快照，禁止转述实现过程；**落盘的报告末尾带 Verdict 身份块**（写法见角色卡 `code-reviewer.md` 的“Verdict 身份块”）：`artifact-identity` 八项齐全——`artifact-path`、`artifact-sha256`、`base`、`head`、`spec-path`、`spec-blob`、`anchor-source`、`inputs-received`；本步命令不写快照头，只存在于派发消息里的 base、head 不是耐久身份，须落进报告自身身份块（`anchor-source: report-identity-block`），否则即记 `dispatch-identity-not-durable`，不推测 base 或 head；派发清单须列出给出的输入（spec 路径、diff 快照），并给出 reviewer 无 Bash 不能自算的值（`artifact-sha256`、`spec-blob`、候选 head/base/main tip 等 `subject` OID、`inputs.data` 各 blob、`digests`），否则身份块长期缺项——派发清单只是随派发给出的身份值，不扩大输入白名单
3a. **耐久输入先提交后派发**（spec external-consumer-harness-compatibility §5.8）：code-review、tests-review、qa、red-team 实际读取的耐久输入（spec、ticket、diff 快照、测试增量快照、前序审查报告、QA 报告及其他声明输入）必须在对应角色开始运行前已提交进候选分支——main agent 先生成派发输入，再把它们提交到候选分支，然后以提交后的候选 HEAD 作为本次角色运行的 subject head 与动态 begin 起点；报告自身是本次运行的输出，不要求 begin 前存在，完成身份块并通过检查后再提交；角色没有实际读取的 TEMP 输出、控制台输出与瞬时证据不得记为 `inputs.data`（适用时按 Verdict 身份块的 transient evidence 规则处理）。本步不新增审批门，派发输入的提交沿用现行提交授权规则
4. request changes → developer 修复轮 → 重新生成快照（r<n+1>）→ 复审；pass → qa-tester 验收（默认与 developer 同分支，测试提交到 feat/<slug>）
4a. 修复轮/复审（r>=2）/QA 复测：先由机器级 harness 配置的 `harness_repo` 解析 Harness 规范仓根，再按该规范仓 `templates/models.config.json` 的模型路由规则及 `docs/18` 的当前宿主适配规则执行重跑；支持 `*-rerun` 变体的宿主使用对应变体，不支持物化变体的宿主按 docs/18 使用会话级模型选择或同模型重跑。首跑派原角色；attempt 记入 ticket 运行记录（main agent 代录；行补执行会话标识——宿主提供派发级会话标识则必录：ZCode=childSessionId，获取=派发回收 agentId 经 `agents/*/agent_*/metadata.json` 内 agentId 字段反查（免疫目录命名/会话段缺失/并发错配）；不提供的宿主记 `host:n/a`（语义=该行归因上限 DIRECT）），attempts>4 转人工；宿主不支持变体不得成为跳过计数或无限重试的理由；运行记录行列集：角色/变体、attempt、结果、日期、备注、执行会话标识（末位列，值禁含 `|` 与换行）
5. QA 提交测试后生成增量快审：`git diff <reviewer通过时commit>...feat/<slug> > docs/reviews/<slug>-tests.diff`，生成后由 main agent 在快照文件头写入锚点行：`# base: <oid>` 与 `# head: <oid>` 各占一个注释行、位于首个非注释行之前（锚点链：base 是上一轮 code-review 通过时的 head，head 是候选 head 的祖先或等于它）；派 code-reviewer 只审测试质量，派发清单同第 3 步；报告落盘 `<slug>-tests-review.md`，末尾同样带 Verdict 身份块（八项齐全，`anchor-source: artifact-header`，base、head 照抄快照头部锚点行），锚点与身份块随报告一并进入交付证据
5a. 合并前对抗性审查：planner 定级 red-team: full / fast / skip。full=派 red-teamer（大票可两路并行：实证+安全，模型可异构）；fast=code-reviewer 追加攻击清单 pass；skip=琐碎票。安全/数据 P0 强制返工阻断（人可覆写留痕）；报告落盘 docs/reviews/<slug>-redteam.md。与 1b 方案红队分工：1b 攻方案可靠性，本步攻实现与方案偏差+实现层风险（边界/并发/安全/性能）
6. **合并：质量门全绿自动执行、门不全绿必须人**（spec 20 §2，2026-09-10 修订；宪法修订/hooks/发布类票永不入自治链，强制人工链）。自动合并前置断言脚本全绿（REPO `templates/tools/pre-merge-check.mjs`：spec/tickets 零偷改、自上一 merge commit 起 main 直提白名单对照、--no-ff 单分支、上游依赖已入 main、auto-push 双保险（门 P）），输出在活合并场景落盘 `docs/reviews/<slug>-premerge.log`（死 slug 诊断/`--no-log`/门 C 判定失败三态不落盘，判定仅 stdout——spec 20 §3-6 r8），merge commit 尾注 `auto-merge: gates green <摘要>`；push 仅当项目配置含 `auto_push_remote`（无人配置=不自动 push）；archiver 归档时复核 premerge 工件与 auto-merge 痕迹一致，不一致=流程事故。人执行合并时跑同款断言（--no-ff，只合 feat/<slug> 一个分支）；合并后检查 `git diff main...feat/<slug> -- docs/specs/ docs/tickets/` 应为空；本单时间窗内 `git log main --oneline --no-merges` 逐条对照 main 直提白名单（chore: archive* / docs: spec* / docs: agents*（宪法修订，须注明人授权）三类；例外=人在场明确授权的一次性直提，尾注 `committed on user authorization <日期>`，无此留痕即越权——Bash 盲区补偿）。合并后派 archiver（subagent_type=archiver）执行归档 SOP（见角色文件；铁律：结论笔记先于归档提交）
7. 依赖链：合并严格按 tickets 依赖顺序；并行场景只读调研可多派，写代码一任务一 worktree
8. 命名约定：分支、diff 快照、QA 报告、记忆条目、Obsidian 工作区草稿一律锚定 ticket 英文 slug；hindsight bank 例外——按项目自动派生（见 03 §2.4），勿手工建 bank，条目内容注明来源 slug
9. spec 修订：文件头部维护修订号（r1/r2…）。spec-gap 变更三段链：QA/reviewer 发现 → 落 `docs/changes/<slug>.md`（QA 自己写；reviewer 无 Write，由 main agent 代写）→ 归档后 planner 产出升版正文，main agent 代为落盘提交（docs: spec <slug> r<n+1>）并删对应 changes 条目（planner 禁 Bash/Edit，物理上不能提交）；升版提交先于下游 ticket 的 --from main。changes/ 长期滞留 = 流程缺陷

## 执行状态与继续边界

- **连续执行**：设计门人终确认后，只在已确认 spec、已有 tickets、既定 ticket 范围、依赖顺序和自治链规则内连续执行；角色、阶段、checkpoint、单票或技能完成只报告相应层级状态，正常 checkpoint 不新增审批门，也不得因此等待用户说“继续”。仅在既有人闸、必要用户决定、适用停止条件、真实 blocker 或用户叫停时暂停；不得新增 tickets、修改已确认 spec、扩大 ticket 范围、重排依赖或改变风险定级来避开门禁
- **批准与证据**：人工批准必须由用户明确给出；用户沉默、工具不可用、`--auto`、`--all`、自治链运行、checkpoint、方案红队、code review、QA、测试或子代理结论均不构成人工批准。按第 6 步生成并落盘的 code review、QA、测试增量快审、red-team 与 pre-merge 断言仍是质量门证据，不得因其非人工批准而否定效力。仅在当前任务内，原批准可准确定位且对象、版本、范围和风险全部未变时方可复用；引用时说明批准及四项不变量为何未变。任一要素变化、新增外部副作用、无法准确定位、批准来自其他任务或只能从摘要、模糊记忆或推测恢复时，必须重新批准；不得扩展到相似事项、后续版本、相邻文件或其他任务，任何更严格的审批规则优先
- **完成状态**：规划、审阅、QA、角色、技能或单票完成只代表对应层级完成；若用户请求本身就是一个 ticket，且该 ticket 的范围、质量门和成功标准均已验证，才可宣称该任务完成；不得由单一阶段或单票完成推导整条 ticket 链或整个用户请求完成。到达人闸时报告“等待用户”，不报告完成
- **受阻与停点**：错误、环境限制、外部服务、凭据缺失或重试上限阻止推进时，报告“受阻未完成”，列明未完成项、已尝试内容、具体原因和恢复条件；工作流停止条件按适用规则处理，不自动归为等待用户。不得通过重启角色、重置 attempt、切换工作流或改写请求绕过重试上限或停止条件

## 记忆与知识库

- 团队记忆（basic-memory）：决策（decisions/）、实现备注、QA 结论（qa/）、合并结论；所有调用显式 `--project <project_name 小写>`
- 个体记忆（hindsight）：跨会话经验自动 retain/recall；bank 按项目自动隔离，勿手工建 bank
- 知识库（Obsidian）：**vault 根与三区以机器级 harness 配置为准**（common.config.md：vault_root / zone_final_project / zone_final_common / zone_workspace；agent 段=<host>.config.md 的 agent_segment；项目段=项目配置 project_segment，缺省派生式）——定稿知识在通用定稿区与项目定稿区（**只能人写，AI 永不直接写**），进行中未整理知识一律在工作区（按类型：工单沉淀/决策速记/环境怪癖/调研笔记）。planner 开工前必检定稿项目页与工作区两处；**信任分级：定稿区可直接引用，工作区（folder 标签以 zone_workspace 值前缀）为未整理草稿、结论须验证**；archiver 只写工作区
- **fail-loud**：harness 配置缺失或字段非法时，停止一切依赖该配置值的操作并报告；仅可继续收集和报告不依赖缺失值的本地只读证据，不访问网络，不尝试读取、构造、猜测或替代缺失值，不生成默认值，不写任何文件或配置，不启动安装，不执行依赖该配置的操作，不触发 merge、push、发布或其他外部副作用；下一步一旦需要缺失值立即停止，不能推进则按“受阻未完成”报告
- 边界：可审查决策 → git/basic-memory；个体经验 → hindsight；人类知识 → Obsidian
- 平行记忆树禁令（D6）：本项目为 harness 管辖项目，禁用 codex-memory 家族（bootstrap/sync/task-init/compress/promote-global）的任何执行——不创建或更新 `.codex-memory/` 目录树与 AGENTS.md 的 CODEX-MEMORY 管理块，记忆一律走上列三通道（该家族 2026-09-14 已修补为仅用户显式触发；本条为 harness 项目的进一步禁用）

## 红线（违反即流程事故）

先 Spec 后 Code ｜ 合并须质量门全绿（全绿可自动执行留 auto-merge 痕迹、不全绿必须人）｜ 一 ticket 一 worktree ｜ AGENTS.md 与 harness.config.md（两级）只能人改 ｜ 密钥不入库（git/记忆/spec 均否）｜ 验证清单不勾不宣称完成 ｜ Bash 写主检出非白名单路径/两级配置/宪法与 Write/Edit 面同罪（盲区补偿见 05 §3）

## 语言约定

自然语言层中文（spec、审查报告、QA 结论、记忆）；机器标识层英文（代码、路径、分支、技能名、commit message）。

## 文档地图（渐进披露，按需读取）

- 规范总纲与记忆/评估/约束设计：harness 规范仓库 `docs/`——标准位 `~/.agents/Harness-Engineering/docs`（默认；实际路径以机器配置 harness_repo 为准）
- 机器参数：`~/.agents/Harness-Configuration/`（common.config.md 共享 + `<host>.config.md` 宿主）
- 本项目工件：`docs/specs/`（规格） `docs/tickets/`（票据） `docs/reviews/`（diff 快照与审查） `docs/changes/`（变更隔离） `docs/audits/`（harness-audit 报告） `docs/metrics.md`（度量）
- `CONTEXT.md`（项目根，planner 的 grill-with-docs 产出，存在时；guard 白名单放行该文件）
