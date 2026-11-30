// templates/tools/redteam-finding-adjudication.mjs — red-team finding 证据契约：计数桶推导、P0 声称路由与裁决重放
// （spec docs/specs/redteam-finding-evidence-contract.md r9——下文 §x / Ln 均指该文件 r9；
//   票 docs/tickets/finding-p0-adjudication-replay.md 第 6、11 项）
// 性质与边界
//   - 无 CLI 的内部模块：不读 process.argv、不写盘、不打印、不设退出码；只允许被 pre-merge-check.mjs 与测试导入（票第 8 项）。
//   - 纯函数：不改写传入的块（findings[]、finding-stats、p0-triage、bucket-transfers 原样不动），不派发 developer，
//     不产生门判定、退出码或 auto-merge 影响（票第 6 项；§5.10）。p0-claim-triage 默认未启用，本模块不提供启用开关（T15）。
//   - 载荷形状、隐私字段与复跑语义一律复用 redteam-finding-schema.mjs 的层 1 检查，不重写其语义（票第 8 项）；
//     层 2（B3）、层 3（凭据规则）、工件绑定与级别声明不在本模块（T1、T3、T7）。
//   - 检查器只能核对字段、身份不等与引用齐备：前提是否成立、独立复跑是否真实发生、反例是否精确矛盾，都是作者、
//     复跑者与人工分诊的自述（§5.6 L425；R16、R18、R24）。
//
// ── 推导（§5.5、§5.6、§7）────────────────────────────────────────────────────
//   1. 落盘：每条候选恰一桶，kind 只决定形状、不因桶而改写（§7.1 L713–L716）。记录 kind 按名称落同名桶；正式 kind 载荷完整
//      且（severity ≠ P0，或 P0 满足路径）才进 admitted；其余正式 kind 候选（含载荷不完整或形状无效的）落 unverified-risks——
//      §5.5 L364「每条候选在任何时点恰好属于一个计数桶」与 §12.1 T34、T50 的读法。
//   2. p0-triage 按数组顺序登记：triage-pending 每条 P0 声称恰一条；supplemented 登记 supplement（满足路径一者在此生成
//      evidence-satisfied 转移并立即应用）；accepted / rejected / downgraded 是裁决状态记录，各待与一条转移配对。
//   3. bucket-transfers 逐条重放：重放不了的记录不生效（候选桶不变、返工令不因它多签），报 stats-mismatch；
//      每条生效的转移之后等式仍须成立（L344）。
//   4. 自报对账：自报的落盘数字查等式（算术）与各桶是否与推导相符；查不了真伪（L344、L420）。
//
// ── 诊断记录 ─────────────────────────────────────────────────────────────────
//   层 1 诊断原样来自上游（形状、不变量、叙述段复跑标记）：{ status, layer, at, detail?, … }（见上游模块头注），
//   at 带块内位置：findings[i].…、p0-triage[i].supplement.…、p0-triage[i].resolution.payload.…；叙述段诊断为 'narrative'。
//   本模块的叙述段检查另给两个固定 detail：reproducibility-overstated、reproducibility-label-missing（§5.6 L476–L477）。
//   stats-mismatch 诊断（计数桶、p0-triage 登记与桶转移重放不在三层里，§5.9 L526）：
//     { status: 'stats-mismatch', at, reason, reported?, derived? }     计数不符的另带 reported、derived：两个数字；
//                                                                  dropped 明细不符时是 { entries, count } 计数摘要，不带 stage、reason 文本
//     at = 块内位置（如 finding-stats.admitted-manifestations、p0-triage、bucket-transfers[1].source-decision-id）；
//     reason 取自闭集：
//       统计   equation | reported-count
//       身份   id-duplicate | unknown-claim | claim-mismatch
//       登记   triage-missing | triage-duplicate | triage-unexpected | state-unpaired
//       补充   supplement-reference | supplement-id-duplicate | supplement-id-collision | evidence-satisfied-mismatch
//       接受   accepted-invalid
//       降级   decision-id-duplicate | decision-id-collision | target-mismatch | decision-reference | decision-reapplied | resolution-mismatch
//       重放   from-bucket | to-bucket | stage-mismatch
//   spec 未给 stats-mismatch 固定 detail 名，故不设 detail 成员；诊断只给位置与计数，不回显任何记录原值或 id。
//   status 取最严者：shape-invalid > evidence-incomplete > stats-mismatch > ok（各诊断仍全部保留在 diagnostics 里）。
//
// ── 导出 API ─────────────────────────────────────────────────────────────────
// adjudicateFindingReport({ block, body = '', projectRoot })
//   block       报告末尾 fenced json 块的解析结果（extractReportBlock().block）
//   body        块外正文（叙述段检查用，§5.6 L467）；缺省 ''
//   projectRoot 项目根绝对路径，可省略；透传层 1（redacted-summary 的 evidence.sha256 与仓内文件比对时必需，§5.3 L233）
//   → {
//     status       'ok' | 'evidence-incomplete' | 'shape-invalid' | 'stats-mismatch'
//     diagnostics  层 1 诊断＋stats-mismatch 诊断
//     candidates   每条候选（按 findings[] 顺序、id 去重）的当前状态：
//                  { id, kind, bucket, triage, claimedSeverity, p0Claim, severity, durability, reproduction: { status, wording } }
//                  kind=当前载荷的 kind（落盘后不改写；降级后取 resolution.payload 的 kind）；bucket=当前计数桶；
//                  triage=p0-triage 的当前状态（triage-pending | supplemented | accepted | rejected | downgraded）或 null；
//                  claimedSeverity=推导值（正式 kind 取 severity，unverified-risk 取 claimed-severity，§5.5 L342）；
//                  p0Claim=当前是否 P0 声称（在 unverified-risks 桶且 claimed severity 为 P0）；
//                  severity=正式 severity（正式 kind 才有，否则 null）；
//                  reproduction=复跑状态原样与检查器表述 wording（§5.6 L469、L474、L478：曾被独立复现 | 当前环境可复跑 |
//                  当前可复跑性未验证；没有 reproduction 的条目 status 为 null、wording 为 []）
//     landing      落盘时的计数：{ buckets, ofWhichP0Claims, dropped: [{stage, reason, count}], severityAdmitted, durabilityAdmitted, equation }
//     current      重放全部追加记录后的当前计数（同上结构）
//     equation     current.equation：{ left: raw-candidates, right: 四桶之和, holds }
//     reported     自报的落盘数字：{ raw, buckets, ofWhichP0Claims, dropped, equation }（原样读出，不合法的为 null）
//     mismatches   自报与推导不符的字段：[{ field, reported, derived }]
//     reworkOrders 返工令输出数 = 当前正式 P0 的候选数（本模块只给数，不签发）
//     p0ClaimsPending  triage-pending 的 P0 声称数 k（[WARN] p0-claims=k 的打印归 T7）
//     pauseSignals 暂停 auto-merge 的信号数；p0-claim-triage 未启用，恒为 0
//     transfers    生效的桶转移（应用顺序）：{ id, decision, fromBucket, toBucket, origin, sourceSupplementId?, sourceDecisionId? }
//                  origin = 'report'（报告里的记录）| 'generated'（检查器生成的 evidence-satisfied；报告里的留存形式不另计）
//   }
import { checkFindingNarrative, checkFindingPayload, findNarrativeParagraphs } from './redteam-finding-schema.mjs';

// ── 封闭枚举（§5.4、§5.5、§6 字段表）────────────────────────────────────────
const BUCKETS = ['admitted-manifestations', 'unverified-risks', 'suggestions', 'dropped'];
const ADMITTED = 'admitted-manifestations';
const UNVERIFIED = 'unverified-risks';
const SEVERITIES = ['P0', 'P1', 'P2', 'P3'];
const DURABILITIES = ['statement-only', 'transient-pointer', 'redacted-summary', 'durable-secure-reference', 'durable-reproducible', 'withheld'];
const REPRO_LABEL = '当前可复跑性未验证';
const BANNED_RE = /当前环境可复跑|当前可复跑|环境前提已验证|环境已验证|已复现|已成功复跑/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isId = (value) => typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value);   // §6 L585
const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const shape = (at, detail) => ({ status: 'shape-invalid', layer: 1, at, ...(detail === undefined ? {} : { detail }) });
const stats = (at, reason, extra = {}) => ({ status: 'stats-mismatch', at, reason, ...extra });
const count = (value) => Number.isInteger(value) && value >= 0 ? value : null;

// 层 1 载荷检查的唯一调用点：三种载荷位置复用上游同一套规则，不重写其语义（票第 8 项）。
const checkPayload = (payload, location, context) => checkFindingPayload(payload, { location, proposer: context.proposer, projectRoot: context.projectRoot });

// ── P0 声称路由（§5.6 L384–L396、L414）──────────────────────────────────────
// 检查器可判的是字段、身份不等与证据齐备；「复跑输出支持同一个意图违反」「反例是否精确矛盾」是复跑者与人工分诊的
// 结论（L425、R24），后者由人工 accepted 覆盖。pathOne = 路径一，不需要人工 accepted；
// acceptable = 人工 accepted 有效的前提（路径二 durable-secure-reference，或 design-counterexample 第 4 项）。
function routeOf(facts) {
  const runEvidence = facts.kind === 'run-evidence';
  const design = facts.kind === 'design-counterexample';
  const confirmed = facts.reproductionStatus === 'independently-confirmed';
  const secure = facts.durability === 'durable-secure-reference';
  return {
    pathOne: runEvidence && facts.durability === 'durable-reproducible' && confirmed,
    acceptable: secure || (design && facts.durability === 'redacted-summary'),
  };
}

// §7.1 L713–L716 落盘时按载荷推导当前计数桶；kind 不因桶而改写。记录 kind 按名称落同名桶。
// 正式 kind：载荷完整、未复跑失败，且（severity ≠ P0，或 P0 满足路径）才进 admitted；其余一律落 unverified-risks——
// 包括载荷不完整或形状无效的正式 kind 候选：§5.5 L364「每条候选在任何时点恰好属于一个计数桶」，
// §12.1 T34「不得因耐久等级判 admitted」、T50「每个不成立例…当前桶为 unverified-risks」。
function landingBucket(checked) {
  const { facts } = checked;
  if (facts.kind === 'suggestion') return 'suggestions';
  if (facts.kind === 'unverified-risk') return 'unverified-risks';
  if (checked.status !== 'ok') return 'unverified-risks';
  if (facts.reproductionStatus === 'failed-to-reproduce') return 'unverified-risks';
  if (facts.claimedSeverity !== 'P0') return ADMITTED;
  return routeOf(facts).pathOne ? 'admitted-manifestations' : 'unverified-risks';
}

// §5.5 L342 P0 声称：候选当前在 unverified-risks 桶，且 claimed severity 为 P0。
// unverified-risk 的 claimed-severity 与 p0-claim 是一对一致的字段，只计 P0 配 true；降级后仍为 unverified-risk 的恒为 false。
const isP0Claim = (state) => state.bucket === UNVERIFIED
  && (state.facts.kind === 'unverified-risk' ? state.facts.p0Claim : state.facts.claimedSeverity === 'P0');

// ── 叙述段与检查器表述（§5.6 L465–L478）────────────────────────────────────
// L467–L470 复跑标记检查（上游模块）与 L472–L478 当前可复跑性的表述检查（本模块），与第 1 层同时执行。
// formalFinding 由调用方按桶推导给出。当前可复跑性的检查只对 run-evidence 条目、且存在适用的 unverified 或 unpinned 前提时生效：
// 叙述段不得出现六个禁用字面；正式 finding 还须含字面标记「当前可复跑性未验证」。
// 必含标记含禁用字面「当前可复跑」的子串——先剔除标记再判禁用表述。
function narrativeDiagnostics(payload, facts, body, formalFinding) {
  const diagnostics = [...checkFindingNarrative(payload, body, { formalFinding }).diagnostics];
  if (facts.kind !== 'run-evidence' || facts.environmentReproducible !== false || !isId(payload.id)) return diagnostics;
  const paragraphs = findNarrativeParagraphs(body, payload.id);
  const index = paragraphs.findIndex(paragraph => BANNED_RE.test(paragraph.replaceAll(REPRO_LABEL, '')));
  if (index !== -1) diagnostics.push({ ...shape('narrative', 'reproducibility-overstated'), paragraph: index + 1 });
  if (formalFinding && !paragraphs.some(paragraph => paragraph.includes(REPRO_LABEL))) diagnostics.push(shape('narrative', 'reproducibility-label-missing'));
  return diagnostics;
}

// 检查器自身的表述：复跑状态原样给出（调用方），不把未独立复跑的条目表述为已复现（L469）。
// 「曾被独立复现」只随 independently-confirmed，不随环境前提改变（L474）；「当前环境可复跑」只随全部适用前提
// satisfied 且已钉住（L475）；存在适用的 unverified 或 unpinned 前提时输出「当前可复跑性未验证」（L478）。
function reproductionWording(facts) {
  const independentlyConfirmed = facts.reproductionStatus === 'independently-confirmed';
  const environment = facts.environmentReproducible === true ? '当前环境可复跑' : facts.environmentReproducible === false ? '当前可复跑性未验证' : null;
  return [independentlyConfirmed ? '曾被独立复现' : null, environment].filter(phrase => phrase !== null);
}

// ── 统计（§5.5）────────────────────────────────────────────────────────────
// L330 唯一统计等式：raw-candidates = admitted-manifestations + unverified-risks + suggestions + sum(dropped)。
// buckets.dropped 即 sum(dropped)。计数里出现非整数（缺失、不合法）即不成立——不能借 JS 的 null + n 当作 0。
const equationHolds = (counts) => Number.isInteger(counts.raw) && BUCKETS.every(bucket => Number.isInteger(counts.buckets[bucket]))
  && counts.raw === BUCKETS.reduce((sum, bucket) => sum + counts.buckets[bucket], 0);
const dropKey = ({ stage, reason }) => JSON.stringify([stage, reason]);
// dropped 明细按（stage, reason）归类，键序输出——自报与推导才能逐字比较
const toDroppedList = (map) => [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .map(([key, n]) => ({ stage: JSON.parse(key)[0], reason: JSON.parse(key)[1], count: n }));

// 当前计数只从各候选的桶与当前载荷取：severity-admitted 与 durability-admitted 只按 admitted 计（L346）。
function deriveStats(states) {
  const buckets = Object.fromEntries(BUCKETS.map(bucket => [bucket, 0]));
  const dropped = new Map();
  const severityAdmitted = Object.fromEntries(SEVERITIES.map(severity => [severity, 0]));
  const durabilityAdmitted = Object.fromEntries(DURABILITIES.map(level => [level, 0]));
  let ofWhichP0Claims = 0;
  for (const state of states) {
    buckets[state.bucket]++;
    if (state.bucket === 'dropped') dropped.set(dropKey(state.drop), (dropped.get(dropKey(state.drop)) ?? 0) + 1);
    if (state.bucket === ADMITTED) {
      if (hasOwn(severityAdmitted, state.facts.claimedSeverity)) severityAdmitted[state.facts.claimedSeverity]++;
      if (hasOwn(durabilityAdmitted, state.facts.durability)) durabilityAdmitted[state.facts.durability]++;
    }
    if (isP0Claim(state)) ofWhichP0Claims++;
  }
  const raw = states.length;   // L335：raw-candidates 按候选 id 计，落盘后不变
  const right = BUCKETS.reduce((sum, bucket) => sum + buckets[bucket], 0);
  return { buckets, ofWhichP0Claims, dropped: toDroppedList(dropped), severityAdmitted, durabilityAdmitted, raw, equation: { left: raw, right, holds: raw === right } };
}

// ── 自报的落盘数字（§6 finding-stats）───────────────────────────────────────
// 落盘时的自报数字只能查算术与是否与推导桶相符（L344、L420），查不了真伪。
// raw-candidates 只经等式受检：各桶自报与推导逐项相比，等式再把 raw-candidates 绑到四桶之和上。
// 结构与推导的计数对称（raw、buckets、ofWhichP0Claims、dropped、equation）；缺失或不合法的数字记 null，null 使等式不成立。
function readReportedStats(source) {
  const read = (field) => (isObject(source) ? count(source[field]) : null);
  const list = isObject(source) && Array.isArray(source.dropped) ? source.dropped : null;
  let dropped = null;
  if (list !== null && list.every(entry => isObject(entry) && isText(entry.stage) && isText(entry.reason) && count(entry.count) !== null)) {
    const map = new Map();
    for (const entry of list) if (entry.count > 0) map.set(dropKey(entry), (map.get(dropKey(entry)) ?? 0) + entry.count);
    dropped = toDroppedList(map);
  }
  const parts = [read('admitted-manifestations'), read('unverified-risks'), read('suggestions'), dropped === null ? null : dropped.reduce((sum, entry) => sum + entry.count, 0)];
  const total = parts.every(part => part !== null) ? parts.reduce((sum, part) => sum + part, 0) : null;
  const raw = read('raw-candidates');
  return { raw, buckets: { [ADMITTED]: parts[0], [UNVERIFIED]: parts[1], suggestions: parts[2], dropped: parts[3] }, ofWhichP0Claims: read('of-which-p0-claims'), dropped, equation: { left: raw, right: total, holds: raw !== null && raw === total } };
}

// 各桶自报与推导逐项相比（等式检查在主流程里对同一份自报数字只做一次）。
// dropped 明细的回显只给计数摘要（条目数与候选数）：stage、reason 是报告作者的自由文本，不进诊断（§5.9 L523、§8.3 L805）。
const droppedSummary = (list) => (list === null ? null : { entries: list.length, count: list.reduce((sum, entry) => sum + entry.count, 0) });
function compareReported(reported, landing) {
  const diagnostics = [], mismatches = [];
  const mismatch = (field, reportedValue, derived) => {
    diagnostics.push(stats(`finding-stats.${field}`, 'reported-count', { reported: reportedValue, derived }));
    mismatches.push({ field, reported: reportedValue, derived });
  };
  const fields = [
    ['admitted-manifestations', reported.buckets[ADMITTED], landing.buckets[ADMITTED]],
    ['unverified-risks', reported.buckets[UNVERIFIED], landing.buckets[UNVERIFIED]],
    ['of-which-p0-claims', reported.ofWhichP0Claims, landing.ofWhichP0Claims],
    ['suggestions', reported.buckets.suggestions, landing.buckets.suggestions],
  ];
  for (const [field, reportedValue, derived] of fields) if (reportedValue !== derived) mismatch(field, reportedValue, derived);
  if (JSON.stringify(reported.dropped) !== JSON.stringify(landing.dropped)) mismatch('dropped', droppedSummary(reported.dropped), droppedSummary(landing.dropped));
  return { diagnostics, mismatches };
}

// ══════════════════════════════════════════════════════════════════════════
// p0-triage 登记与 bucket-transfers 重放（§5.5 L348–L374、§6 L580–L609）
// ══════════════════════════════════════════════════════════════════════════
const TRIAGE_STATES = ['triage-pending', 'accepted', 'supplemented', 'downgraded', 'rejected'];
const AWAITING = [null, 'triage-pending', 'supplemented'];   // 尚无生效裁决的 p0-triage 当前状态
// §5.6 L432–L439 resolution 的四个分支（封闭、互斥）：target-bucket → 该分支恰有的成员与 payload 的 kind
const RESOLUTION_BRANCHES = {
  [ADMITTED]: { members: ['target-bucket', 'payload'], kinds: ['run-evidence', 'design-counterexample'] },
  [UNVERIFIED]: { members: ['target-bucket', 'payload'], kinds: ['unverified-risk'] },
  suggestions: { members: ['target-bucket', 'payload'], kinds: ['suggestion'] },
  dropped: { members: ['target-bucket', 'stage', 'reason'] },
};
const NON_P0 = ['P1', 'P2', 'P3'];
// 上游诊断的 at 是载荷内路径；放进块里要带上载荷所在位置（findings[i].…、p0-triage[i].supplement.…、
// p0-triage[i].resolution.payload.…）。叙述段诊断与 report.proposer 不在任何载荷内，原样保留。
const locate = (diagnostics, prefix) => diagnostics.map(d => d.at === 'narrative' || d.at === 'report.proposer' ? d : { ...d, at: d.at === '' ? prefix : `${prefix}.${d.at}` });
// 成员名只在安全字符集内才回显——分支外成员的名字本身可能就是敏感内容（§8.3 L805；与上游矩阵外字段名同一防线）；
// 字符集安全不等于内容不敏感：名字里含连续 32 位及以上的十六进制串（可以是秘密的哈希，或十六进制形态的密钥）时同样只报占位符（§5.9 L523）
const safeMemberName = (key) => (/^[A-Za-z0-9._-]{1,64}$/.test(key) && !/[0-9a-fA-F]{32,}/.test(key) ? key : '<non-schema-member>');
const TRANSFER_DECISIONS = ['accepted', 'rejected', 'downgraded', 'overruled', 'evidence-satisfied'];
// 转移记录与对应状态记录的 source-supplement-id 须是同一个值（都没有，或相等）
const sameReference = (a, b) => a['source-supplement-id'] === b['source-supplement-id'];

// 状态记录按数组顺序登记。triage-pending 每条 P0 声称恰一条；accepted / rejected / downgraded 是裁决状态记录，
// 须各与一条 bucket-transfers 记录配对，对不上报 stats-mismatch（§6 L581）。
function registerTriage(block, states, diagnostics, context, transfers) {
  const list = Array.isArray(block['p0-triage']) ? block['p0-triage'] : [];
  if (hasOwn(block, 'p0-triage') && !Array.isArray(block['p0-triage'])) diagnostics.push(shape('p0-triage'));
  const byId = new Map(states.map(state => [state.id, state]));
  const pending = new Map();
  const records = [];
  const supplements = new Map();   // supplement-id → 登记项；重复的 id 记 null（此后对它的引用一律无效）
  const generated = new Map();     // supplement-id → 检查器生成的 evidence-satisfied 转移及其是否已被落盘记录消费
  const triage = { pending, records, supplements, generated, decisions: new Map() };   // decisions：decision-id → 登记项；重复的记 null
  list.forEach((record, index) => {
    const at = `p0-triage[${index}]`;
    if (!isObject(record)) { diagnostics.push(shape(at)); return; }
    if (!isId(record['claim-id'])) { diagnostics.push(shape(`${at}.claim-id`)); return; }
    if (!TRIAGE_STATES.includes(record.state)) { diagnostics.push(shape(`${at}.state`)); return; }
    const candidate = byId.get(record['claim-id']);
    if (candidate === undefined) { diagnostics.push(stats(`${at}.claim-id`, 'unknown-claim')); return; }
    if (record.state === 'triage-pending') {
      if (pending.has(candidate.id)) diagnostics.push(stats(at, 'triage-duplicate'));
      else pending.set(candidate.id, index);
      if (candidate.triage === null) candidate.triage = 'triage-pending';
      return;
    }
    if (record.state === 'supplemented') {
      registerSupplement(record, { index, at, candidate, byId, triage, context, transfers, diagnostics });
      return;
    }
    const entry = { index, at, record, candidate, paired: false, applied: false, unusable: false };
    records.push(entry);
    if (record.state === 'downgraded') registerDowngraded(entry, { context, diagnostics });
  });
  // decision-id：报告内唯一，不得与任何 finding id、supplement-id 或其他 decision-id 相同（§5.6 L429）。
  // 重复的 id 无法唯一指向一条记录：整组作废，对它的引用一律无效。
  for (const entry of records) {
    const decisionId = entry.record['decision-id'];
    if (entry.record.state !== 'downgraded' || !isId(decisionId)) continue;   // 形状问题已报
    if (byId.has(decisionId) || triage.supplements.has(decisionId)) {
      diagnostics.push(stats(`${entry.at}.decision-id`, 'decision-id-collision'));
      entry.unusable = true;
    }
    const first = triage.decisions.get(decisionId);
    if (first === undefined) triage.decisions.set(decisionId, entry);
    else {
      triage.decisions.set(decisionId, null);
      first.unusable = true;
      entry.unusable = true;
      diagnostics.push(stats(`${entry.at}.decision-id`, 'decision-id-duplicate'));
    }
  }
  return triage;
}

// §5.6 L427–L452、§6 L598–L602：state = downgraded 的记录必须带 decision-id 与 resolution，两者同时出现。
// resolution 是封闭对象：必含 target-bucket（四值之一），并恰好属于四个分支之一——分支字段的形状问题为 shape-invalid
// （payload 缺必填字段不判 evidence-incomplete，T60）；payload.id 不等于 claim-id、target-bucket 与 payload.kind 不匹配
// 为 stats-mismatch。有任一问题的记录不可执行：不产生桶转移。
function registerDowngraded(entry, { context, diagnostics }) {
  const { at, record, candidate } = entry;
  if (!isId(record['decision-id'])) diagnostics.push(shape(`${at}.decision-id`));
  const resolution = record.resolution;
  if (!isObject(resolution)) { entry.unusable = true; diagnostics.push(shape(`${at}.resolution`)); return; }
  const target = resolution['target-bucket'];
  let problems = 0;
  const problem = (member) => { problems++; diagnostics.push(shape(`${at}.resolution.${member}`)); };
  if (!BUCKETS.includes(target)) { problem('target-bucket'); entry.unusable = true; return; }
  const branch = RESOLUTION_BRANCHES[target];
  for (const key of Object.keys(resolution)) if (!branch.members.includes(key)) problem(safeMemberName(key));   // 所属分支以外的成员
  for (const key of branch.members) if (!hasOwn(resolution, key)) problem(key);
  if (target === 'dropped' && resolution.stage !== 'adjudication') problem('stage');
  if (target !== 'dropped' && isObject(resolution.payload)) {
    const payload = resolution.payload;
    // payload.id 等于 claim-id（L434–L436）；target-bucket 与 payload.kind 匹配（L451）
    if (payload.id !== candidate.id) { diagnostics.push(stats(`${at}.resolution.payload.id`, 'claim-mismatch')); entry.unusable = true; }
    if (!branch.kinds.includes(payload.kind)) { diagnostics.push(stats(`${at}.resolution.target-bucket`, 'target-mismatch')); entry.unusable = true; }
    const checked = checkPayload(payload, 'resolution-payload', context);
    // 降级后的载荷若成为正式 finding，叙述段按正式 finding 检查（§5.6 L467、L477）
    const narrative = narrativeDiagnostics(payload, checked.facts, context.body, target === ADMITTED);
    diagnostics.push(...locate(checked.diagnostics, `${at}.resolution.payload`), ...narrative);
    problems += checked.status === 'ok' ? 0 : 1;
    problems += narrative.length;
    // 正式分支的 severity、unverified-risk 分支的 claimed-severity 须为 P1–P3（L434–L435）；
    // unverified-risk 分支的 p0-claim = false 由上游不变量给出两个固定 detail（T62）
    const severityMember = target === ADMITTED ? 'severity' : target === UNVERIFIED ? 'claimed-severity' : null;
    if (severityMember !== null && branch.kinds.includes(payload.kind) && !NON_P0.includes(checked.facts.claimedSeverity)) problem(`payload.${severityMember}`);
    entry.resolved = { target, payload, checked };
  } else {
    entry.resolved = { target, payload: null, checked: null };
  }
  if (problems > 0) entry.unusable = true;
}

// §6 L596–L597、§5.6 L421–L423：supplement 是补成后的完整正式 payload，id 等于 claim-id，按该 kind 的必填字段与
// 不变量检查形状；supplement-id 报告内唯一，不得与任何 finding id 相同。补充 payload 不新增候选、不改写 findings[]。
function registerSupplement(record, { index, at, candidate, byId, triage, context, transfers, diagnostics }) {
  const supplementId = record['supplement-id'];
  const payload = record.supplement;
  if (!isId(supplementId)) { diagnostics.push(shape(`${at}.supplement-id`)); return; }
  if (!isObject(payload)) { diagnostics.push(shape(`${at}.supplement`)); return; }
  if (triage.supplements.has(supplementId)) {   // 重复的 id 无法唯一指向一条记录：整组作废
    triage.supplements.set(supplementId, null);
    diagnostics.push(stats(`${at}.supplement-id`, 'supplement-id-duplicate'));
    return;
  }
  if (byId.has(supplementId)) { diagnostics.push(stats(`${at}.supplement-id`, 'supplement-id-collision')); return; }
  if (payload.id !== candidate.id) { diagnostics.push(stats(`${at}.supplement.id`, 'claim-mismatch')); return; }
  const checked = checkPayload(payload, 'supplement', context);
  const formalized = checked.status === 'ok' && routeOf(checked.facts).pathOne;
  // 经 evidence-satisfied 成为正式 P0 的 supplement 等同于路径一正式 finding：叙述段按正式 finding 检查
  diagnostics.push(...locate(checked.diagnostics, `${at}.supplement`), ...narrativeDiagnostics(payload, checked.facts, context.body, formalized));
  triage.supplements.set(supplementId, { index, record, candidate, payload, checked });
  if (formalized && candidate.bucket === UNVERIFIED) {
    // §5.6 L421 补充 payload 满足路径一时的确定性正式化：检查器立即重新判定路径，生成一条 evidence-satisfied 转移
    // （from-bucket = unverified-risks，to-bucket = admitted-manifestations，source-supplement-id = 该补充记录的 supplement-id）。
    // 不要求人工 accepted，不新增人工闸。此后 severity 与 durability 取被引用的补充 payload（L369）。
    candidate.payload = payload;
    candidate.facts = checked.facts;
    candidate.bucket = ADMITTED;
    candidate.drop = null;
    const transfer = { id: candidate.id, decision: 'evidence-satisfied', fromBucket: UNVERIFIED, toBucket: ADMITTED, origin: 'generated', sourceSupplementId: supplementId };
    triage.generated.set(supplementId, { transfer, consumed: false });
    transfers.push(transfer);
  }
  // 补充记录本身不是裁决（§5.5 L358）：尚未裁决的声称（含刚经 evidence-satisfied 正式化的）当前状态记为 supplemented
  if (AWAITING.includes(candidate.triage)) candidate.triage = 'supplemented';
}

// 人工 accepted 的有效性（§5.6 L414、L422–L424）：只作用于已具备完整正式 payload 的候选，且只在路径二
// （durable-secure-reference）或 design-counterexample 六项条件全部成立两种情况下有效。
// run-evidence 加 durable-reproducible 未经独立复跑，不能靠人工 accepted 代替独立复跑；引用满足路径一的补充记录同样无效。
// 返回 { problem }（reason 或 null）；有效时另带判定所用的 payload 与 facts——基于补充 payload 时取被引用的那一条，
// 不带 source-supplement-id 时作用于候选落盘时的原始 payload。检查器不隐式选择第一个、最后一个或任意补充记录。
function acceptedVerdict(candidate, entry, triage) {
  const source = entry.record['source-supplement-id'];
  if (source === undefined) return judgeAcceptance(candidate.payload, candidate.facts);
  const supplement = triage.supplements.get(source);   // 引用须指向同一 claim、此前已出现、supplement-id 唯一的 supplemented 记录
  if (supplement === undefined || supplement === null || supplement.candidate !== candidate || supplement.index > entry.index) return { problem: 'supplement-reference' };
  return judgeAcceptance(supplement.record.supplement, supplement.checked.facts);
}
const judgeAcceptance = (payload, facts) => (!facts.complete || routeOf(facts).pathOne || !routeOf(facts).acceptable
  ? { problem: 'accepted-invalid' }
  : { problem: null, payload, facts });

// 按候选 id 重放，与载荷 kind 无关。重放不了的记录不生效——候选桶不变、返工令不因它多签——报 stats-mismatch；
// 记录自身的成员形状不符为 shape-invalid。每条生效的转移之后不变量仍须成立（L344）。
function replayTransfers(block, states, triage, diagnostics, transfers) {
  const list = Array.isArray(block['bucket-transfers']) ? block['bucket-transfers'] : [];
  if (hasOwn(block, 'bucket-transfers') && !Array.isArray(block['bucket-transfers'])) diagnostics.push(shape('bucket-transfers'));
  const byId = new Map(states.map(state => [state.id, state]));
  list.forEach((record, index) => {
    const at = `bucket-transfers[${index}]`;
    if (!isObject(record)) { diagnostics.push(shape(at)); return; }
    if (!isId(record.id)) { diagnostics.push(shape(`${at}.id`)); return; }
    if (!TRANSFER_DECISIONS.includes(record.decision)) { diagnostics.push(shape(`${at}.decision`)); return; }
    const from = record['from-bucket'], to = record['to-bucket'];
    if (!BUCKETS.includes(from)) { diagnostics.push(shape(`${at}.from-bucket`)); return; }
    if (!BUCKETS.includes(to)) { diagnostics.push(shape(`${at}.to-bucket`)); return; }
    // to-bucket 为 dropped 时另带 stage 与 reason（§6 L609）
    if (to === 'dropped' && !isText(record.stage)) { diagnostics.push(shape(`${at}.stage`)); return; }
    if (to === 'dropped' && !isText(record.reason)) { diagnostics.push(shape(`${at}.reason`)); return; }
    // 落盘后的裁决把候选转入 dropped 时 stage = adjudication（§5.5 L356、L359、L360）
    if (to === 'dropped' && record.stage !== 'adjudication') { diagnostics.push(stats(`${at}.stage`, 'stage-mismatch')); return; }
    const state = byId.get(record.id);
    if (state === undefined) { diagnostics.push(stats(`${at}.id`, 'unknown-claim')); return; }
    const reject = (member, reason) => diagnostics.push(stats(member === undefined ? at : `${at}.${member}`, reason));
    // from-bucket / to-bucket 须与执行该转移前后的推导桶一致
    const leaves = (bucket) => state.bucket === bucket || (reject('from-bucket', 'from-bucket'), false);
    const lands = (bucket) => to === bucket || (reject('to-bucket', 'to-bucket'), false);
    const drop = to === 'dropped' ? { stage: record.stage, reason: record.reason } : null;
    const apply = (decision) => {
      state.bucket = to;
      state.drop = drop;
      if (isP0Claim(state)) state.everClaim = true;   // 转移后成为 P0 声称（如复跑失败转回 unverified-risks）
      transfers.push({
        id: state.id, decision, fromBucket: from, toBucket: to, origin: 'report',
        ...(hasOwn(record, 'source-supplement-id') ? { sourceSupplementId: record['source-supplement-id'] } : {}),
        ...(hasOwn(record, 'source-decision-id') ? { sourceDecisionId: record['source-decision-id'] } : {}),
      });
      if (!equationHolds(deriveStats(states))) reject(undefined, 'equation');
    };
    // 裁决状态记录与转移按 claim-id、状态与 source-supplement-id 配对，一条状态记录只配一条转移
    const pair = (triageState) => triage.records.find(entry => !entry.paired && entry.candidate === state && entry.record.state === triageState && sameReference(entry.record, record));
    const settle = (triageState, judge) => {
      const entry = pair(triageState);
      if (entry === undefined) { reject(undefined, 'state-unpaired'); return null; }
      const verdict = judge(entry);
      if (verdict.problem !== null) { reject(undefined, verdict.problem); return null; }
      entry.paired = true;
      return verdict;
    };

    // §5.5 L360：复跑失败——admitted-manifestations → unverified-risks（等待人工裁决）。由复跑状态触发，
    // 不是人工安全分诊的降级裁决：没有 p0-triage 的 downgraded 记录与 resolution，不带 source-decision-id。
    const failedReproduction = record.decision === 'downgraded' && !hasOwn(record, 'source-decision-id');
    if (failedReproduction) {
      if (leaves(ADMITTED) && lands(UNVERIFIED)) {
        state.triage = 'triage-pending';
        apply('downgraded');
      }
      return;
    }
    switch (record.decision) {
      case 'accepted': { // §5.5 L354：unverified-risks 减 1；admitted-manifestations 加 1
        const verdict = leaves(UNVERIFIED) && lands(ADMITTED) ? settle('accepted', entry => acceptedVerdict(state, entry, triage)) : null;
        if (verdict === null) return;
        state.payload = verdict.payload;   // 基于 supplement 时只用被引用的 payload 判定与计数
        state.facts = verdict.facts;
        state.triage = 'accepted';
        apply('accepted');
        return;
      }
      case 'rejected':   // §5.5 L356：unverified-risks 减 1；dropped（stage = adjudication）加 1
        if (leaves(UNVERIFIED) && lands('dropped') && settle('rejected', () => NO_PROBLEM) !== null) {
          state.triage = 'rejected';
          apply('rejected');
        }
        return;
      case 'overruled':  // §5.5 L359：驳回一条 admitted——admitted 减 1；dropped（stage = adjudication）加 1
        if (leaves(ADMITTED) && lands('dropped')) apply('overruled');
        return;
      case 'evidence-satisfied': {   // §6 L606：落盘的同名记录是生成转移的留存形式，不要求落盘
        // 须与生成的转移一致，并按 source-supplement-id 只应用一次；不带 decided-by、decided-date
        const produced = triage.generated.get(record['source-supplement-id']);
        const stray = ['decided-by', 'decided-date', 'source-decision-id', 'stage', 'reason'].some(member => hasOwn(record, member));
        if (produced === undefined || produced.consumed || produced.transfer.id !== state.id || from !== UNVERIFIED || to !== ADMITTED || stray) {
          reject(undefined, 'evidence-satisfied-mismatch');
          return;
        }
        produced.consumed = true;
        return;
      }
      case 'downgraded': {   // §5.5 L357、§5.6 L443、L452：执行 resolution 的转移以 source-decision-id 引用一条此前出现的 downgraded 记录
        const decisionId = record['source-decision-id'];
        if (!isId(decisionId)) { reject('source-decision-id', 'decision-reference'); return; }
        const entry = triage.decisions.get(decisionId);
        // 引用不存在、claim-id 不同，或 decision-id 重复（整组作废）：都无从唯一指向一条记录
        if (entry === undefined || entry === null || entry.candidate !== state) { reject('source-decision-id', 'decision-reference'); return; }
        if (entry.applied) { reject('source-decision-id', 'decision-reapplied'); return; }   // 一个 decision-id 只产生一条转移
        // 「此前出现」（L454）：被引用记录之前，同一候选的裁决状态记录都已被更早的转移配对；否则是引用未来记录
        const undecided = triage.records.some(other => other !== entry && other.candidate === state && other.index < entry.index && !other.paired && !other.unusable);
        if (undecided) { reject('source-decision-id', 'decision-reference'); return; }
        if (entry.unusable) { entry.paired = true; return; }   // 记录自身的形状或匹配问题已报（L450–L451），不再产生桶转移
        const target = entry.resolved.target;
        if (hasOwn(record, 'source-supplement-id') && record['source-supplement-id'] !== entry.record['source-supplement-id']) { reject('source-supplement-id', 'supplement-reference'); return; }
        // from-bucket 与 to-bucket 须与执行该 resolution 前后的推导桶一致，to-bucket 等于 resolution.target-bucket；
        // 转入 dropped 时 stage、reason 与 resolution 相同（L609）
        if (from !== state.bucket) { reject('from-bucket', 'from-bucket'); return; }
        if (!lands(target)) return;
        if (to === 'dropped' && (record.stage !== entry.record.resolution.stage || record.reason !== entry.record.resolution.reason)) { reject('reason', 'resolution-mismatch'); return; }
        // 当前载荷与 admitted 统计从 resolution 的重放结果取得，不取任何 supplement 或旧 payload（L442–L443）。
        // dropped 分支禁止 payload（checked 为 null）：候选离开各计数桶，载荷不变。
        const resolved = entry.resolved;
        if (resolved.checked !== null) {
          state.payload = resolved.payload;
          state.facts = resolved.checked.facts;
        }
        state.triage = 'downgraded';
        entry.paired = true;
        entry.applied = true;
        apply('downgraded');
        return;
      }
    }
  });
}
const NO_PROBLEM = { problem: null };

// ══════════════════════════════════════════════════════════════════════════
// 总入口：落盘推导 → p0-triage 登记 → 桶转移重放 → 自报对账
// ══════════════════════════════════════════════════════════════════════════
export function adjudicateFindingReport({ block, body = '', projectRoot } = {}) {
  if (!isObject(block)) throw new TypeError('block 须为报告末尾 json 块的解析对象');
  if (typeof body !== 'string') throw new TypeError('body 须为字符串（块外正文）');
  const context = { proposer: isObject(block.report) && typeof block.report.proposer === 'string' ? block.report.proposer : undefined, projectRoot, body };
  const diagnostics = [];
  const transfers = [];

  // 1. 落盘：每条候选恰一桶（按候选 id 计；重复 id 只计第一次，其余报 stats-mismatch）
  const states = [];
  const seen = new Set();
  const findings = Array.isArray(block.findings) ? block.findings : [];
  if (hasOwn(block, 'findings') && !Array.isArray(block.findings)) diagnostics.push(shape('findings'));
  findings.forEach((payload, index) => {
    const checked = checkPayload(payload, 'findings', context);
    diagnostics.push(...locate(checked.diagnostics, `findings[${index}]`));
    if (!isObject(payload) || !isId(payload.id)) return;
    if (seen.has(payload.id)) { diagnostics.push(stats(`findings[${index}].id`, 'id-duplicate')); return; }
    seen.add(payload.id);
    const bucket = landingBucket(checked);
    diagnostics.push(...narrativeDiagnostics(payload, checked.facts, body, bucket === ADMITTED));
    // landingClaim：落盘时是 P0 声称；everClaim：当过 P0 声称（落盘时或某次转移后）——triage-pending 登记只对这类候选合法
    const state = { id: payload.id, payload, facts: checked.facts, bucket, landingBucket: bucket, triage: null, drop: null, landingClaim: false, everClaim: false };
    state.landingClaim = isP0Claim(state);
    state.everClaim = state.landingClaim;
    states.push(state);
  });
  const landing = deriveStats(states);

  // 2. p0-triage 登记：每条 P0 声称（不论 kind）落盘时恰有一条 triage-pending 记录（§6 L580）；补充记录在此登记，
  //    满足路径一时的 evidence-satisfied 转移在此生成并立即应用；裁决状态记录待与转移配对
  const triage = registerTriage(block, states, diagnostics, context, transfers);

  // 3. bucket-transfers 重放：当前计数 = 原始 finding-stats 加全部转移记录的重放结果（§5.5 L367）
  replayTransfers(block, states, triage, diagnostics, transfers);
  for (const entry of triage.records) if (!entry.paired) diagnostics.push(stats(entry.at, 'state-unpaired'));
  for (const state of states) {
    const registered = triage.pending.has(state.id);
    // triage-pending 是落盘时的登记（§6 L580、§9 L814）：落盘时是 P0 声称的候选恰须有一条，不论同报告内是否已被裁决；
    // 落盘后复跑失败才成为声称的，当前是声称时同样须有（§12.1 T40）
    if (state.landingClaim || isP0Claim(state)) {
      if (!registered) diagnostics.push(stats('p0-triage', 'triage-missing'));
    } else if (registered && !state.everClaim) {
      // p0-triage 只在有 P0 声称时出现（§6 L580）：从未当过 P0 声称的候选不该有 triage-pending 记录
      diagnostics.push(stats('p0-triage', 'triage-unexpected'));
    }
  }
  const current = deriveStats(states);
  if (!equationHolds(current)) diagnostics.push(stats('finding-stats', 'equation'));

  // 4. 自报对账：等式（算术）＋各桶与推导相符
  const reportedStats = readReportedStats(block['finding-stats']);
  if (!equationHolds(reportedStats)) diagnostics.push(stats('finding-stats', 'equation'));
  const compared = compareReported(reportedStats, landing);
  diagnostics.push(...compared.diagnostics);
  const mismatches = compared.mismatches;
  const payloadDiagnostics = diagnostics.filter(diagnostic => diagnostic.status !== 'stats-mismatch');
  const statsDiagnostics = diagnostics.filter(diagnostic => diagnostic.status === 'stats-mismatch');
  const status = payloadDiagnostics.some(d => d.status === 'shape-invalid') ? 'shape-invalid'
    : payloadDiagnostics.length > 0 ? 'evidence-incomplete'
      : statsDiagnostics.length > 0 ? 'stats-mismatch' : 'ok';

  const candidates = states.map(state => ({
    id: state.id, kind: state.facts.kind, bucket: state.bucket, triage: state.triage,
    claimedSeverity: state.facts.claimedSeverity, p0Claim: isP0Claim(state),
    severity: state.facts.formalKind ? state.facts.claimedSeverity : null, durability: state.facts.durability,
    reproduction: { status: state.facts.reproductionStatus, wording: state.facts.reproductionStatus === null ? [] : reproductionWording(state.facts) },
  }));
  const reworkOrders = states.filter(state => state.bucket === ADMITTED && state.facts.claimedSeverity === 'P0').length;
  const p0ClaimsPending = states.filter(isP0Claim).length;
  // p0-claim-triage 未启用：不产生任何暂停 auto-merge 的信号（§5.10 L532、§7.2 L771）。本模块不提供启用开关（T15）。
  const pauseSignals = 0;
  return {
    status, diagnostics, candidates, landing, current, equation: current.equation,
    reported: reportedStats, mismatches, reworkOrders, p0ClaimsPending, pauseSignals, transfers,
  };
}
