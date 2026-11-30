// templates/tools/redteam-finding-schema.mjs — red-team finding 证据契约：载荷形状、三层隐私与复跑语义的检查原语
// （spec docs/specs/redteam-finding-evidence-contract.md r9——下文 §x / Ln 均指该文件 r9；
//   票 docs/tickets/finding-schema-privacy-core.md 第 11 项）
// 性质与边界
//   - 无 CLI 的内部模块：不读 process.argv、不写盘、不打印、不设退出码；只允许被 pre-merge-check.mjs 与测试导入（票第 8 项）。
//   - 本模块不接线任何门：不产生门判定、退出码、auto-merge、shadow 或 P0 暂停（票第 6 项；§5.10）。
//   - 不做：计数桶推导、p0-triage 登记、桶转移重放、返工令计数（归 T2，§5.5、§5.6）；
//     工件绑定与级别声明解析（归 T3，§5.7、§5.8）。
//   - 只依赖 node: 内置模块；B3 只按冻结 CLI 子进程调用，不可导入（§5.9 L519）。
//
// ── 诊断记录（封闭）──────────────────────────────────────────────────────────
//   { status, layer, at, detail?, … }
//   status  'evidence-incomplete' | 'shape-invalid'（§9）。detail 只在 spec 固定了 detail 名时出现，取值恒为 spec 固定名：
//           p0-claim-shape-invalid、p0-claim-severity-mismatch、incompatible-durability、
//           redacted-output-hash-present、evidence-hash-mismatch、unpinned-prerequisite-satisfied、
//           verification-not-independent、reproduction-label-missing、reproduction-overstated。
//   layer   1 字段级 / 2 B3 隐私族 / 3 凭据规则（§5.9）。
//   at      载荷内字段路径（如 actual.raw-output-sha256、argv[1].index、environment-prerequisites[0].status）、
//           'report.proposer'、'narrative'（叙述段）或仓内相对报告路径。
//   诊断只给字段或位置，不回显任何原值或其哈希（§5.9 L523、§8.3）；字段名不在安全字符集时只报 '<non-schema-member>'。
//   层 3 诊断另带 rule（S1–S6）、line、column、bytes（规则号、位置、命中字节数）；
//   层 2 诊断另带 b3（exit、hits、patterns——B3 的 excerpt_sha8 是命中片段的哈希前缀，不转发）；
//   叙述段诊断另带 paragraph（引用该 id 的第几个叙述段）。
//
// ── 导出 API ─────────────────────────────────────────────────────────────────
// SCHEMA_ID                        'redteam-finding-evidence/1'（§6 L553）
// ENV_SAFE_NAMES                   env-safe-names 封闭清单初值（§5.3 L205）；PREMERGE_TOOL_UNDER_TEST（勘误 1）与
//                                  B3_REDACT_PROBE_USERNAME（解读 2）不得列入
// extractReportBlock(text)
//   → { ok: true, block, body, line }：block=报告末尾唯一的 fenced json 块解析结果；body=块外全部文本（叙述段检查用）；
//     line=块起始物理行号（1 起）
//   → { ok: false, reason }：reason ∈ json-block-missing | json-block-not-unique | json-block-unparseable | schema-id-mismatch。
//     spec 未规定这些情形对应的状态，本模块只报告事实，映射交调用方。
// findNarrativeParagraphs(body, id) → string[]：空行分隔、且引用该 id 的叙述段（§5.6 L467）
// checkFindingPayload(payload, { location = 'findings', proposer, projectRoot })
//   层 1 检查一个 finding 载荷。location ∈ findings | supplement | resolution-payload（三种载荷位置，§5.2 L175）——
//   同一套规则；差别只有一处：resolution-payload 位置缺必填字段判 shape-invalid，其余位置判 evidence-incomplete（§9 L813）。
//   proposer = report.proposer（载荷带 reproduction 时必填，§6 L616）。
//   projectRoot = 项目根绝对路径；redacted-summary 且 evidence.sha256 为完整哈希时必须提供，用于与仓内文件比对（§5.3 L233）。
//   → { status: 'ok' | 'evidence-incomplete' | 'shape-invalid', diagnostics, facts }
//     facts（逐候选事实；桶推导不在其内）：{ id, kind, formalKind, complete, claimedSeverity, p0Claim, durability,
//       reproductionStatus, environmentReproducible }
//       complete = 载荷完整（§5.2 L171：正式 kind、必填齐、无禁用字段、层 1 全过）；claimedSeverity = 推导值（§5.5 L342）；
//       p0Claim = unverified-risk 且 claimed-severity=P0 且 p0-claim=true；environmentReproducible = 当前环境可复跑性（§5.3 L248），
//       没有该字段或其形状无效时为 null。
// checkFindingNarrative(payload, body, { formalFinding })
//   复跑表述检查（§5.6 L467–L468，与第 1 层同时执行）。formalFinding（布尔，必填）由调用方按桶推导给出——
//   本模块不判 admitted。→ { status: 'ok' | 'shape-invalid', diagnostics }
// checkUnverifiedRiskClaim(payload)      → diagnostic | null：claimed-severity 与 p0-claim 的封闭不变量（§5.2 L175–L185）
// checkDurabilityCompatibility(payload)   → diagnostic | null：design-counterexample 不得取 durable-reproducible（§5.4 L300）
// environmentReproducibility(prerequisites) → boolean | null：适用的项全部 satisfied 且已钉住才算当前环境可复跑（§5.3 L248）
// scanSecretPatterns(text)               → [{ rule, line, column, bytes }]：secret-patterns v1 的 S1–S6（§8.2 L798）
// checkReportPrivacy({ projectRoot, reportRelPath, b3File, env })
//   层 2＋层 3，顺序固定（§5.9）：先按冻结 CLI 调 B3（process.execPath，B3 文件的绝对路径，cwd=项目根），再做凭据规则扫描。
//   projectRoot 缺省=模块所在仓库根；env 缺省 process.env。
//   b3File（票 external-consumer-harness-compatibility，spec r3 §5.5）：B3 可执行文件，缺省=模块自身目录下的 b3-redact-check.mjs
//     （按 import.meta.url 解析并 realpath——外部消费项目里没有工具副本，B3 不从项目根取）；显式或缺省得到的 b3File 都必须是已 realpath
//     的绝对普通文件。报告仍从项目根读取：reportRelPath 必须是仓内相对路径。
//   → { status: 'ok' | 'shape-invalid', diagnostics }。只采用 B3 的退出码与 b3Summary 的命中数、标签。B3 退出码 1、2 均为 shape-invalid
//     （退出码 2 时不做第 3 层）；B3 无法启动、被信号终止、退出码异常或退出码 0 而 stdout 不是 B3 JSON 时抛 Error（检查器自身异常
//     不得静默通过，§9 L831）。b3File、项目根、报告绝对路径、原始 argv、子进程 stderr 与 spawn error.message 都不进诊断与异常消息
//     （B3 把 argv 原样回显到它的 stderr）：异常只保留 status／signal／code。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_ID = 'redteam-finding-evidence/1';
// §5.3 L205 封闭清单初值（重建）。PREMERGE_TOOL_UNDER_TEST（勘误 1）与 B3_REDACT_PROBE_USERNAME（解读 2）不得列入。
export const ENV_SAFE_NAMES = Object.freeze(['CI', 'NODE_ENV', 'NO_COLOR', 'FORCE_COLOR', 'TZ', 'LANG', 'LC_ALL']);
const ENV_SAFE_SET = new Set(ENV_SAFE_NAMES);

// ── 封闭枚举（§5.2、§5.3、§5.4、§6 字段表）──────────────────────────────────
const KINDS = ['run-evidence', 'design-counterexample', 'unverified-risk', 'suggestion'];
const FORMAL_KINDS = ['run-evidence', 'design-counterexample'];
const SEVERITIES = ['P0', 'P1', 'P2', 'P3'];
const DURABILITIES = ['statement-only', 'transient-pointer', 'redacted-summary', 'durable-secure-reference', 'durable-reproducible', 'withheld'];
const CWD_CLASSES = ['repo-root', 'worktree-root', 'temp-dir', 'other'];
const PATH_CLASSES = ['repo-tracked', 'worktree-tracked', 'temp-mutant-copy', 'installed-standard', 'other'];
const UNVERIFIED_REASONS = ['not-run', 'not-constructible', 'environment-limit', 'tool-unavailable', 'schema-invalid', 'failed-to-reproduce'];
const PREREQ_KINDS = ['runtime', 'operating-system', 'system-tool', 'network', 'external-service', 'external-data', 'time', 'randomness', 'configuration', 'other'];
const PREREQ_STATUSES = ['satisfied', 'unverified', 'not-applicable'];
const REPRO_STATUSES = ['initial-run', 'independently-confirmed', 'failed-to-reproduce', 'not-rerun'];
const SECRET_RULES = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
const PAYLOAD_LOCATIONS = ['findings', 'supplement', 'resolution-payload'];
const CLAIM_FIELDS = ['claimed-severity', 'p0-claim'];
const REMOTE_MEMBERS = ['name', 'protocol', 'normalized-host', 'repository-path', 'credentials-present'];

// §5.2 L151–L168 字段矩阵。四字符按 KINDS 顺序对应四种 kind；R=必填 O=可选 F=禁用。矩阵是封闭的：不在表内的字段不得出现。
// tool-identity 在 run-evidence 上是「涉及被测工具时必填」（L170）——触发条件不可机判，按可选处理，出现时查形状。
// remote-identity 在 §5.2 矩阵中未列，但 §5.3 L276 与 §6 L615 定义了它：这里按 tool-identity 同一格位处理
// （run-evidence 与 unverified-risk 可选，其余禁用）。此为实现方的读法，待 planner 在 spec 中补行。
const MATRIX = new Map([
  ['id', 'RRRR'],
  ['kind', 'RRRR'],
  ['title', 'RRRR'],
  ['severity', 'RRFF'],
  ['root-cause-id', 'RRFF'],
  ['durability', 'RRFF'],
  ['subject-identity', 'ROOF'],
  ['procedure', 'RFOF'],
  ['argv', 'RFOF'],
  ['env', 'RFOF'],
  ['cwd-class', 'RFOF'],
  ['tool-identity', 'OFOF'],
  ['expected', 'RROF'],
  ['actual', 'RFOF'],
  ['effect', 'FRFF'],
  ['evidence', 'ROOF'],
  ['environment-prerequisites', 'ROOO'],
  ['reproduction', 'RFOF'],
  ['violates', 'FRFF'],
  ['counterexample', 'FRFF'],
  ['claim', 'FFRF'],
  ['claimed-severity', 'FFRF'],
  ['p0-claim', 'FFRF'],
  ['unverified-reason', 'FFRF'],
  ['why-unverified', 'FFRF'],
  ['upgrade-path', 'FFRF'],
  ['suggestion', 'FFFR'],
  ['rationale', 'FFFR'],
  ['related-ids', 'FFFO'],
  ['remote-identity', 'OFOF'],
]);

// ── 基础判定 ─────────────────────────────────────────────────────────────────
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const isLine = (value) => isText(value) && !/[\r\n]/.test(value);
const isId = (value) => typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value);
const isHex = (value, length) => typeof value === 'string' && value.length === length && /^[0-9a-f]+$/.test(value);
const isOid = (value) => isHex(value, 40);
const isSha256 = (value) => isHex(value, 64) || value === 'withheld';
const isEnvName = (value) => typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
const isDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const month = Number(value.slice(5, 7)), day = Number(value.slice(8, 10));
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
};
const maybe = (diagnostic) => (diagnostic === null ? [] : [diagnostic]);

const shape = (at, detail) => ({ status: 'shape-invalid', layer: 1, at, ...(detail === undefined ? {} : { detail }) });
const incomplete = (at) => ({ status: 'evidence-incomplete', layer: 1, at });

// 字段名只在安全字符集内才回显——矩阵外字段的名字本身可能就是敏感内容（§8.3）；字符集安全不等于内容不敏感：
// 名字里含连续 32 位及以上的十六进制串（可以是秘密的哈希，或十六进制形态的密钥）时同样只报占位符（§5.9 L523、§8.3 L805）
function memberAt(at, key) {
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(key) || /[0-9a-fA-F]{32,}/.test(key)) return at ? `${at}.<non-schema-member>` : '<non-schema-member>';
  return at ? `${at}.${key}` : key;
}
const missingMembers = (object, at, required) => required.filter(key => !hasOwn(object, key)).map(key => shape(memberAt(at, key)));
const unknownMembers = (object, at, allowed) => Object.keys(object).filter(key => !allowed.includes(key)).map(key => shape(memberAt(at, key)));

// §5.3 L229 evidence.location 三种记法：仓内相对路径；<worktree>:<相对路径>；<证据库别名>/<证据编号>。
// 仓内路径与证据库引用在字面上无法区分，这里只查语法：不是绝对路径、没有 . 或 .. 段、没有空白，
// 也不含 : \ @ 等会出现在 URL 或凭据里的字符。<worktree> 名至少两个字符，盘符形 C:/… 因而不会被当成前缀。
function parseLocation(value, { allowWorktree }) {
  if (typeof value !== 'string' || value.length === 0) return null;
  const prefixed = value.match(/^([A-Za-z0-9._-]{2,}):(.+)$/);
  if (prefixed && !allowWorktree) return null;
  const path = prefixed ? prefixed[2] : value;
  if (path.startsWith('/') || !/^[\w.\-/\u0080-\uffff]+$/.test(path)) return null;
  const segments = path.split('/');
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) return null;
  return { worktree: prefixed ? prefixed[1] : null, path };
}
const isRepoPath = (value) => parseLocation(value, { allowWorktree: false }) !== null;
const ABSOLUTE_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/;

// ── 字段级检查（每个函数：值、载荷内路径、上下文 → 诊断数组；例外 checkPrerequisites 的前两个参数互换）──
const text = (value, at) => (isText(value) ? [] : [shape(at)]);
const line = (value, at) => (isLine(value) ? [] : [shape(at)]);
const oneOf = (values) => (value, at) => (values.includes(value) ? [] : [shape(at)]);

// §5.3 L193–L197 argv：位置完整——下标从 0 起连续，每个位置恰为 {index, value} 或 {index, param?, redacted}。
// param 是参数名，只随 redacted 形出现；redacted 的值是 §8.2 的规则号。诊断不回显 value。
function checkArgv(value, at) {
  if (!Array.isArray(value)) return [shape(at)];
  const diagnostics = [];
  value.forEach((position, i) => {
    const p = `${at}[${i}]`;
    if (!isObject(position)) { diagnostics.push(shape(p)); return; }
    const hasValue = hasOwn(position, 'value'), hasRedacted = hasOwn(position, 'redacted');
    if (hasValue === hasRedacted) diagnostics.push(shape(p));
    const members = hasValue ? ['index', 'value'] : ['index', 'redacted'];
    diagnostics.push(...unknownMembers(position, p, hasValue ? members : [...members, 'param']), ...missingMembers(position, p, members));
    if (!Number.isInteger(position.index) || position.index < 0) diagnostics.push(shape(`${p}.index`));
    else if (position.index !== i) diagnostics.push(shape(`${p}.index`)); // M3 锚：argv 下标连续
    if (hasValue && typeof position.value !== 'string') diagnostics.push(shape(`${p}.value`));
    if (hasRedacted && !SECRET_RULES.includes(position.redacted)) diagnostics.push(shape(`${p}.redacted`));
    if (hasOwn(position, 'param') && typeof position.param !== 'string') diagnostics.push(shape(`${p}.param`));
  });
  return diagnostics;
}

// §5.3 L199–L207 env：三字段加一条不变量。env-safe-values 与 secret-env 都是 {name, …} 记录数组（对称于 L203 的元素形状）。
// 诊断不回显任何 value。
function checkEnv(value, at) {
  if (!isObject(value)) return [shape(at)];
  const members = ['env-names', 'env-safe-values', 'secret-env'];
  const diagnostics = [...unknownMembers(value, at, members), ...missingMembers(value, at, members)];
  const names = value['env-names'], safe = value['env-safe-values'], secret = value['secret-env'];
  const safeNames = [], secretNames = [];

  if (!Array.isArray(names)) diagnostics.push(shape(`${at}.env-names`));
  else names.forEach((name, i) => { if (!isEnvName(name)) diagnostics.push(shape(`${at}.env-names[${i}]`)); });

  if (!Array.isArray(safe)) diagnostics.push(shape(`${at}.env-safe-values`));
  else safe.forEach((record, i) => {
    const p = `${at}.env-safe-values[${i}]`;
    if (!isObject(record)) { diagnostics.push(shape(p)); return; }
    diagnostics.push(...unknownMembers(record, p, ['name', 'value']), ...missingMembers(record, p, ['name', 'value']));
    safeNames.push(record.name);
    if (!ENV_SAFE_SET.has(record.name)) diagnostics.push(shape(`${p}.name`)); // M9 锚：清单外一律落 secret-env（闭集内的名称必是合法变量名）
    if (typeof record.value !== 'string' || record.value.length === 0 || ABSOLUTE_PATH_RE.test(record.value)) diagnostics.push(shape(`${p}.value`));
  });

  if (!Array.isArray(secret)) diagnostics.push(shape(`${at}.secret-env`));
  else secret.forEach((record, i) => {
    const p = `${at}.secret-env[${i}]`;
    if (!isObject(record)) { diagnostics.push(shape(p)); return; }
    const recordMembers = ['name', 'present', 'value', 'path-class'];
    diagnostics.push(...unknownMembers(record, p, recordMembers), ...missingMembers(record, p, recordMembers));
    secretNames.push(record.name);
    if (!isEnvName(record.name)) diagnostics.push(shape(`${p}.name`));
    if (record.present !== true) diagnostics.push(shape(`${p}.present`));
    if (record.value !== 'redacted') diagnostics.push(shape(`${p}.value`)); // M2 锚：只记名称与 present
    if (!PATH_CLASSES.includes(record['path-class'])) diagnostics.push(shape(`${p}.path-class`));
  });

  // 不变量：env-names 等于另两个字段名称的并集，且两者不相交（三处都不许重名）
  if (Array.isArray(names) && Array.isArray(safe) && Array.isArray(secret)) {
    const declared = new Set(names), union = new Set([...safeNames, ...secretNames]);
    const consistent = declared.size === names.length
      && union.size === safeNames.length + secretNames.length
      && [...declared].every(name => union.has(name)) && [...union].every(name => declared.has(name));
    if (!consistent) diagnostics.push(shape(`${at}.env-names`));
  }
  return diagnostics;
}

// §5.3 L209–L224 actual：脱敏后的决定性输出行（lines）与 exit，加三个脱敏元数据成员。
// lines 的元素是明文行，或 {redacted: 规则号} 形的脱敏处；redaction-applied 是 actual 内脱敏处的个数，须与 lines 一致。
// 诊断不回显任何输出行。
function checkActual(value, at) {
  if (!isObject(value)) return [shape(at)];
  const members = ['lines', 'exit', 'raw-output-sha256', 'redaction-applied', 'redaction-rule-version'];
  const diagnostics = [...unknownMembers(value, at, members), ...missingMembers(value, at, members)];
  if (hasOwn(value, 'exit') && !Number.isInteger(value.exit)) diagnostics.push(shape(`${at}.exit`));
  const applied = value['redaction-applied'];
  // 规则针对的是完整 SHA-256：成员缺失或不是 64 位小写十六进制时按 withheld 处理，形状问题由下一行单独报
  const raw = isHex(value['raw-output-sha256'], 64) ? value['raw-output-sha256'] : 'withheld';
  if (hasOwn(value, 'raw-output-sha256') && !isSha256(value['raw-output-sha256'])) diagnostics.push(shape(`${at}.raw-output-sha256`));
  if (applied !== 'none' && raw !== 'withheld') diagnostics.push(shape(`${at}.raw-output-sha256`, 'redacted-output-hash-present')); // M8 锚：L222——只要 actual 有一处脱敏，原始输出哈希一律 withheld
  if (hasOwn(value, 'redaction-rule-version') && !isText(value['redaction-rule-version'])) diagnostics.push(shape(`${at}.redaction-rule-version`));
  if (!hasOwn(value, 'lines') || !hasOwn(value, 'redaction-applied')) return diagnostics;

  let redactedCount = 0;
  if (!Array.isArray(value.lines)) diagnostics.push(shape(`${at}.lines`));
  else value.lines.forEach((entry, i) => {
    const p = `${at}.lines[${i}]`;
    if (isText(entry)) return;
    if (isObject(entry) && SECRET_RULES.includes(entry.redacted) && Object.keys(entry).length === 1) { redactedCount++; return; }
    diagnostics.push(shape(p));
  });
  const appliedCount = applied === 'none' ? 0 : Number.isInteger(applied) && applied > 0 ? applied : null;
  if (appliedCount === null) diagnostics.push(shape(`${at}.redaction-applied`));
  else if (appliedCount !== redactedCount) diagnostics.push(shape(`${at}.redaction-applied`));
  return diagnostics;
}

// evidence.sha256 比对用的字节来源：把仓内相对路径解析到项目根之下读出字节；文件不存在返回 null（不比对）。
// 仓内路径与证据库引用字面上无法区分，所以文件不存在不能判错（R10）。读错只报 code——fs 的消息带绝对路径。
function repoFileReader(projectRoot) {
  if (typeof projectRoot !== 'string' || projectRoot.length === 0 || !isAbsolute(projectRoot)) throw new TypeError('projectRoot 须为非空的绝对路径');
  return (location) => {
    const file = join(projectRoot, ...parseLocation(location, { allowWorktree: true }).path.split('/'));
    if (!existsSync(file)) return null;
    try { return readFileSync(file); }
    catch (error) { throw new Error(`evidence 文件无法读取（code=${error.code ?? 'unknown'}）——检查器自身异常不得静默通过`); }
  };
}
const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

// §5.3 L227–L233 evidence：{location, sha256}。sha256 省略只发生在 redacted-summary 的内联形（L232）。
// L233：durability = redacted-summary 且 location 是仓内路径时，比对 sha256 与该文件字节的 SHA-256。
function checkEvidence(value, at, { durability, allowWorktree = true, readLocation = null }) {
  if (!isObject(value)) return [shape(at)];
  const diagnostics = unknownMembers(value, at, ['location', 'sha256']);
  if (!hasOwn(value, 'location')) diagnostics.push(shape(`${at}.location`));
  else if (parseLocation(value.location, { allowWorktree }) === null) diagnostics.push(shape(`${at}.location`));
  if (!hasOwn(value, 'sha256')) {
    if (durability !== 'redacted-summary') diagnostics.push(shape(`${at}.sha256`));
    return diagnostics;
  }
  if (!isSha256(value.sha256)) {
    diagnostics.push(shape(`${at}.sha256`));
    return diagnostics;
  }
  if (durability !== 'redacted-summary' || value.sha256 === 'withheld') return diagnostics;
  const location = parseLocation(value.location, { allowWorktree });
  if (location === null || location.worktree !== null) return diagnostics;   // <worktree>: 前缀形无法由项目根解析：不比对（已登记的缺口）
  if (readLocation === null) throw new TypeError('比对 redacted-summary 的 evidence.sha256 需要 projectRoot（§5.3 L233）');
  const bytes = readLocation(value.location);
  if (bytes && sha256Hex(bytes) !== value.sha256) { // M16 锚：evidence.sha256 不得是原始敏感输出的哈希
    diagnostics.push(shape(`${at}.sha256`, 'evidence-hash-mismatch'));
  }
  return diagnostics;
}

// §5.3 L235–L249 environment-prerequisites：数组；每项 {kind, name, requirement, identity, status}，可带 evidence。
// （参数顺序为 路径、值、上下文——与调用点的变异锚点绑定，见 M18。）
function checkPrerequisites(at, value, ctx) {
  if (!Array.isArray(value)) return [shape(at)];
  const diagnostics = [];
  const members = ['kind', 'name', 'requirement', 'identity', 'status'];
  value.forEach((item, i) => {
    const p = `${at}[${i}]`;
    if (!isObject(item)) { diagnostics.push(shape(p)); return; }
    diagnostics.push(...unknownMembers(item, p, [...members, 'evidence']), ...missingMembers(item, p, members));
    if (!PREREQ_KINDS.includes(item.kind)) diagnostics.push(shape(`${p}.kind`));
    diagnostics.push(...line(item.name, `${p}.name`), ...line(item.requirement, `${p}.requirement`), ...line(item.identity, `${p}.identity`));
    if (!PREREQ_STATUSES.includes(item.status)) diagnostics.push(shape(`${p}.status`));
    // L247：identity=unpinned 的前提，status 只能为 unverified 或 not-applicable——钉不住身份，就无从声明它在某个身份下成立
    if (item.identity === 'unpinned' && item.status === 'satisfied') diagnostics.push(shape(`${p}.status`, 'unpinned-prerequisite-satisfied'));
    if (hasOwn(item, 'evidence')) diagnostics.push(...checkEvidence(item.evidence, `${p}.evidence`, ctx));
  });
  return diagnostics;
}

// §5.3 L251–L268 reproduction：{status, initial-executor, verification-executor?, verification-evidence?, verified-date?}
const REPRO_MEMBERS = ['status', 'initial-executor', 'verification-executor', 'verification-evidence', 'verified-date'];
const VERIFICATION_MEMBERS = ['verification-executor', 'verification-evidence', 'verified-date'];
function checkReproduction(value, at, ctx) {
  if (!isObject(value)) return [shape(at)];
  const diagnostics = [...unknownMembers(value, at, REPRO_MEMBERS), ...missingMembers(value, at, ['status', 'initial-executor'])];
  const status = value.status;
  if (!REPRO_STATUSES.includes(status)) diagnostics.push(shape(`${at}.status`));
  diagnostics.push(...line(value['initial-executor'], `${at}.initial-executor`));

  // L266–L268 不变量：两个复跑状态要求三个 verification 成员齐备；initial-run 与 not-rerun 要求三者都省略
  const present = VERIFICATION_MEMBERS.filter(member => hasOwn(value, member));
  if (status === 'independently-confirmed' || status === 'failed-to-reproduce') diagnostics.push(...missingMembers(value, at, VERIFICATION_MEMBERS));
  else if (status === 'initial-run' || status === 'not-rerun') for (const member of present) diagnostics.push(shape(memberAt(at, member)));

  // §6 L616：报告含带 reproduction 的条目时 report.proposer 必填
  if (!isText(ctx.proposer)) diagnostics.push(shape('report.proposer'));
  // L262、L266：independently-confirmed 的复跑者须与 report.proposer、initial-executor 都不同
  if (status === 'independently-confirmed' && isLine(value['verification-executor'])
    && (value['verification-executor'] === ctx.proposer || value['verification-executor'] === value['initial-executor'])) {
    diagnostics.push(shape(`${at}.verification-executor`, 'verification-not-independent'));
  }
  if (present.includes('verification-executor')) diagnostics.push(...line(value['verification-executor'], `${at}.verification-executor`));
  if (present.includes('verified-date') && !isDate(value['verified-date'])) diagnostics.push(shape(`${at}.verified-date`));
  if (present.includes('verification-evidence')) diagnostics.push(...checkVerificationEvidence(value['verification-evidence'], `${at}.verification-evidence`, ctx));
  return diagnostics;
}

// L257：verification-evidence 是 {command, actual, evidence}；command 同 argv，actual 同 actual，
// evidence 同 evidence 但 location 只允许仓内相对路径或证据库引用。
function checkVerificationEvidence(value, at, ctx) {
  if (!isObject(value)) return [shape(at)];
  const members = ['command', 'actual', 'evidence'];
  const diagnostics = [...unknownMembers(value, at, members), ...missingMembers(value, at, members)];
  if (hasOwn(value, 'command')) diagnostics.push(...checkArgv(value.command, `${at}.command`));
  if (hasOwn(value, 'actual')) diagnostics.push(...checkActual(value.actual, `${at}.actual`));
  if (hasOwn(value, 'evidence')) diagnostics.push(...checkEvidence(value.evidence, `${at}.evidence`, { ...ctx, allowWorktree: false }));
  return diagnostics;
}

// §6 L612 subject-identity：{base, head, paths: [{path, blob-oid}]}
function checkSubjectIdentity(value, at) {
  if (!isObject(value)) return [shape(at)];
  const diagnostics = [...unknownMembers(value, at, ['base', 'head', 'paths']), ...missingMembers(value, at, ['base', 'head', 'paths'])];
  if (hasOwn(value, 'base') && !isOid(value.base)) diagnostics.push(shape(`${at}.base`));
  if (hasOwn(value, 'head') && !isOid(value.head)) diagnostics.push(shape(`${at}.head`));
  if (!hasOwn(value, 'paths')) return diagnostics;
  if (!Array.isArray(value.paths)) { diagnostics.push(shape(`${at}.paths`)); return diagnostics; }
  value.paths.forEach((entry, i) => {
    const p = `${at}.paths[${i}]`;
    if (!isObject(entry)) { diagnostics.push(shape(p)); return; }
    diagnostics.push(...unknownMembers(entry, p, ['path', 'blob-oid']), ...missingMembers(entry, p, ['path', 'blob-oid']));
    if (!isRepoPath(entry.path)) diagnostics.push(shape(`${p}.path`));
    if (!isOid(entry['blob-oid'])) diagnostics.push(shape(`${p}.blob-oid`));
  });
  return diagnostics;
}

// §6 L613 tool-identity：{path-class, tool-blob, tool-commit}；tool-commit 可为 none
function checkToolIdentity(value, at) {
  if (!isObject(value)) return [shape(at)];
  const members = ['path-class', 'tool-blob', 'tool-commit'];
  const diagnostics = [...unknownMembers(value, at, members), ...missingMembers(value, at, members)];
  if (!PATH_CLASSES.includes(value['path-class'])) diagnostics.push(shape(`${at}.path-class`));
  if (!isOid(value['tool-blob'])) diagnostics.push(shape(`${at}.tool-blob`));
  if (!(isOid(value['tool-commit']) || value['tool-commit'] === 'none')) diagnostics.push(shape(`${at}.tool-commit`));
  return diagnostics;
}

// §5.4 L299、§6 L614 violates：{file, line, blob-oid}，允许记录时的 quote（引文命中禁录规则时省略）
function checkViolates(value, at) {
  if (!isObject(value)) return [shape(at)];
  const members = ['file', 'line', 'blob-oid'];
  const diagnostics = [...unknownMembers(value, at, [...members, 'quote']), ...missingMembers(value, at, members)];
  if (hasOwn(value, 'file') && !isRepoPath(value.file)) diagnostics.push(shape(`${at}.file`));
  if (!Number.isInteger(value.line) || value.line < 1) diagnostics.push(shape(`${at}.line`));
  if (!isOid(value['blob-oid'])) diagnostics.push(shape(`${at}.blob-oid`));
  if (hasOwn(value, 'quote') && !isText(value.quote)) diagnostics.push(shape(`${at}.quote`));
  return diagnostics;
}

// §6 L585 related-ids：id 形状的字符串数组
function checkRelatedIds(value, at) {
  if (!Array.isArray(value)) return [shape(at)];
  return value.flatMap((id, i) => (isId(id) ? [] : [shape(`${at}[${i}]`)]));
}

// §5.3 L274–L277 remote：只允许保存 remote-identity 五项。带凭据的 remote URL 原值及其哈希都没有可落的成员。
function checkRemoteIdentity(value, at) {
  if (!isObject(value)) return [shape(at)];
  const diagnostics = [...unknownMembers(value, at, REMOTE_MEMBERS), ...missingMembers(value, at, REMOTE_MEMBERS)];
  if (hasOwn(value, 'name') && !isLine(value.name)) diagnostics.push(shape(`${at}.name`));
  if (hasOwn(value, 'protocol') && !(typeof value.protocol === 'string' && /^[A-Za-z][A-Za-z0-9+.-]*$/.test(value.protocol))) diagnostics.push(shape(`${at}.protocol`));
  // 主机名不得夹带 userinfo
  if (hasOwn(value, 'normalized-host') && !(typeof value['normalized-host'] === 'string' && /^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(value['normalized-host']))) diagnostics.push(shape(`${at}.normalized-host`));
  // repository-path 非敏感；命中禁录规则时记 redacted
  if (hasOwn(value, 'repository-path') && !(value['repository-path'] === 'redacted' || isRepoPath(value['repository-path']))) diagnostics.push(shape(`${at}.repository-path`));
  if (hasOwn(value, 'credentials-present') && typeof value['credentials-present'] !== 'boolean') diagnostics.push(shape(`${at}.credentials-present`));
  return diagnostics;
}

const FIELD_CHECKS = new Map([
  ['id', (value, at) => (isId(value) ? [] : [shape(at)])],
  ['title', text],
  ['severity', oneOf(SEVERITIES)],
  ['root-cause-id', text],
  ['durability', oneOf(DURABILITIES)],
  ['subject-identity', checkSubjectIdentity],
  ['procedure', text],
  ['argv', checkArgv],
  ['env', checkEnv],
  ['cwd-class', oneOf(CWD_CLASSES)],
  ['tool-identity', checkToolIdentity],
  ['expected', text],
  ['actual', checkActual],
  ['effect', text],
  ['evidence', checkEvidence],
  ['reproduction', checkReproduction],
  ['violates', checkViolates],
  ['counterexample', text],
  ['claim', text],
  ['unverified-reason', oneOf(UNVERIFIED_REASONS)],
  ['why-unverified', text],
  ['upgrade-path', text],
  ['suggestion', text],
  ['rationale', text],
  ['related-ids', checkRelatedIds],
  ['remote-identity', checkRemoteIdentity],
]);

function summarize(diagnostics, facts) {
  const status = diagnostics.some(d => d.status === 'shape-invalid') ? 'shape-invalid' : diagnostics.length > 0 ? 'evidence-incomplete' : 'ok';
  return { status, diagnostics, facts: { ...facts, complete: facts.formalKind && status === 'ok' } };
}

// ── 导出的层 1 原语 ──────────────────────────────────────────────────────────

// §5.2 L175–L185 claimed-severity 与 p0-claim 的封闭不变量。对一切 kind = unverified-risk 的 payload 执行同一规则，
// 不因所在位置放宽（findings[] 原始 payload、supplement、resolution.payload）。判定次序：先类型（含缺失），再一致。
export function checkUnverifiedRiskClaim(payload) {
  if (!isObject(payload) || payload.kind !== 'unverified-risk') return null;
  if (typeof payload['p0-claim'] !== 'boolean') return shape('p0-claim', 'p0-claim-shape-invalid');
  const severity = payload['claimed-severity'];
  // 「一致」恰指 P0 配 true 与 P1–P3 配 false；claimed-severity 缺失或越界而 p0-claim 是布尔值时按不一致处理
  const consistent = SEVERITIES.includes(severity) && (severity === 'P0') === payload['p0-claim'];
  return consistent ? null : shape('p0-claim', 'p0-claim-severity-mismatch');
}

// §5.4 L300：design-counterexample 与 durable-reproducible 互斥，对一切 severity、一切载荷位置。
export function checkDurabilityCompatibility(payload) {
  return isObject(payload) && payload.kind === 'design-counterexample' && payload.durability === 'durable-reproducible'
    ? shape('durability', 'incompatible-durability')
    : null;
}

// §5.3 L248 当前可复跑性：适用的项是 status ≠ not-applicable 的项；全部适用项同时 satisfied 且已钉住才成立；
// 没有适用项时真空成立。这个判断只看前提，与是否复跑过无关。
export function environmentReproducibility(prerequisites) {
  if (!Array.isArray(prerequisites) || prerequisites.some(item => !isObject(item))) return null;
  return prerequisites
    .filter(item => item.status !== 'not-applicable')
    .every(item => item.status === 'satisfied' && item.identity !== 'unpinned');
}

// ── 报告末尾 json 块的提取（§6 L549）──────────────────────────────────────────
// 报告末尾放一个 fenced json 块，是唯一的机器可读块。机器可判定的性质是唯一性：info string 首词为 json 的围栏块恰有一个。
export function extractReportBlock(text) {
  if (typeof text !== 'string') throw new TypeError('text 须为字符串');
  const lines = text.split(/\r\n|\n|\r/);
  const candidates = [];
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(/^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/);
    if (!open) continue;
    const close = new RegExp(`^ {0,3}${open[1][0]}{${open[1].length},}[ \\t]*$`);
    let end = lines.length - 1;                                   // 未闭合的围栏：延伸到文末
    for (let j = i + 1; j < lines.length; j++) if (close.test(lines[j])) { end = j; break; }
    if (/^json$/i.test(open[2].trim().split(/\s+/)[0])) candidates.push({ start: i, end, content: lines.slice(i + 1, end) });
    i = end;
  }
  if (candidates.length === 0) return { ok: false, reason: 'json-block-missing' };
  if (candidates.length > 1) return { ok: false, reason: 'json-block-not-unique' };
  const [candidate] = candidates;
  let block;
  try { block = JSON.parse(candidate.content.join('\n')); }
  catch { return { ok: false, reason: 'json-block-unparseable' }; }
  if (!isObject(block) || block.schema !== SCHEMA_ID) return { ok: false, reason: 'schema-id-mismatch' };
  const body = [...lines.slice(0, candidate.start), '', ...lines.slice(candidate.end + 1)].join('\n');
  return { ok: true, block, body, line: candidate.start + 1 };
}

// ── 叙述段（§5.6 L467：正文引用其 id 的段落，空行分隔）────────────────────────
export function findNarrativeParagraphs(body, id) {
  if (typeof body !== 'string' || !isId(id)) return [];
  const reference = new RegExp(`(?<![A-Za-z0-9_])${id.replaceAll('.', '\\.')}(?![A-Za-z0-9_-])`);
  return body.split(/\r?\n[ \t]*\r?\n/).filter(paragraph => reference.test(paragraph));
}

// §5.6 L467–L468 复跑标记检查（与第 1 层同时执行）。verified / confirmed 按独立单词匹配，
// independently-confirmed 这类带连字的取值不算命中。只检查文本规则；「是否正式 finding」由调用方给出。
const OVERSTATED_RE = /(?<![A-Za-z0-9_-])(?:verified|confirmed)(?![A-Za-z0-9_-])|已复现/i;
export function checkFindingNarrative(payload, body, options) {
  const { formalFinding } = options ?? {};
  if (typeof formalFinding !== 'boolean') throw new TypeError('options.formalFinding 须为布尔值（正式 finding 的判定归调用方，§5.6）');
  const diagnostics = [];
  const reproduction = isObject(payload) ? payload.reproduction : undefined;
  const status = isObject(reproduction) && REPRO_STATUSES.includes(reproduction.status) ? reproduction.status : null;
  if (status === null || !isObject(payload) || !isId(payload.id)) return { status: 'ok', diagnostics };
  const paragraphs = findNarrativeParagraphs(body, payload.id);
  // P1–P3 正式 finding 的复跑状态为 initial-run 或 not-rerun 时，叙述段须含字面标记「未独立复跑」
  if (formalFinding && (status === 'initial-run' || status === 'not-rerun') && !paragraphs.some(paragraph => paragraph.includes('未独立复跑'))) {
    diagnostics.push(shape('narrative', 'reproduction-label-missing'));
  }
  // 复跑状态为 initial-run、not-rerun、failed-to-reproduce 的条目，叙述段不得出现 verified、confirmed、已复现
  if (status !== 'independently-confirmed') {
    const index = paragraphs.findIndex(paragraph => OVERSTATED_RE.test(paragraph));
    if (index !== -1) diagnostics.push({ ...shape('narrative', 'reproduction-overstated'), paragraph: index + 1 });
  }
  return { status: diagnostics.length > 0 ? 'shape-invalid' : 'ok', diagnostics };
}

// ── 层 1 总入口：一个 finding 载荷 ────────────────────────────────────────────
export function checkFindingPayload(payload, options = {}) {
  const { location = 'findings', proposer, projectRoot } = options ?? {};
  if (!PAYLOAD_LOCATIONS.includes(location)) throw new TypeError(`location 须为 ${PAYLOAD_LOCATIONS.join(' | ')} 之一`);
  if (proposer !== undefined && typeof proposer !== 'string') throw new TypeError('proposer 须为字符串或省略');
  const readLocation = projectRoot === undefined ? null : repoFileReader(projectRoot);

  const facts = { id: null, kind: null, formalKind: false, complete: false, claimedSeverity: null, p0Claim: false, durability: null, reproductionStatus: null, environmentReproducible: null };
  if (!isObject(payload)) return summarize([shape('')], facts);
  const kind = payload.kind;
  if (!KINDS.includes(kind)) return summarize([shape('kind')], facts);   // kind 不在闭集：套用不了矩阵

  const column = KINDS.indexOf(kind);
  facts.kind = kind;
  facts.formalKind = FORMAL_KINDS.includes(kind);
  if (isId(payload.id)) facts.id = payload.id;

  // 矩阵外的字段，以及该 kind 的禁用字段（§5.2 L171「禁用字段不出现」）。已按此判过的字段不再查内部形状。
  const notAllowed = (key) => { const rule = MATRIX.get(key); return rule === undefined || rule[column] === 'F'; };
  const diagnostics = Object.keys(payload).filter(notAllowed).map(key => shape(memberAt('', key)));
  diagnostics.push(...maybe(checkUnverifiedRiskClaim(payload)));

  // 必填字段。shape-invalid 压过 evidence-incomplete：形状已坏的载荷不只是证据不足。
  const missing = [];
  for (const [field, rule] of MATRIX) {
    if (rule[column] !== 'R' || CLAIM_FIELDS.includes(field)) continue;   // unverified-risk 的两个字段由不变量单独判定
    if (!hasOwn(payload, field)) missing.push(field); // M17 锚：必填缺失——耐久等级不替代任何必填字段（§12.1 T34）
  }
  for (const field of missing) diagnostics.push(location === 'resolution-payload' ? shape(field) : incomplete(field));

  // 出现的字段逐个查形状与不变量（可选字段出现时按与必填字段相同的规则检查，§5.2 L173）
  const ctx = { location, proposer, durability: payload.durability, readLocation };
  for (const key of Object.keys(payload)) {
    const checkField = FIELD_CHECKS.get(key);
    if (checkField && key !== 'environment-prerequisites' && !notAllowed(key)) diagnostics.push(...checkField(payload[key], key, ctx));
  }
  let prerequisiteDiagnostics = [];
  if (hasOwn(payload, 'environment-prerequisites')) {
    // §5.3 L235–L249：出现时查形状与不变量
    const before = diagnostics.length;
    diagnostics.push(...checkPrerequisites('environment-prerequisites', payload['environment-prerequisites'], ctx)); // M18 锚
    prerequisiteDiagnostics = diagnostics.slice(before);
  }
  diagnostics.push(...maybe(checkDurabilityCompatibility(payload)));

  // 逐候选事实（推导值，不是载荷字段；桶推导不在其内）
  if (DURABILITIES.includes(payload.durability)) facts.durability = payload.durability;
  const reproduction = payload.reproduction;
  if (isObject(reproduction) && REPRO_STATUSES.includes(reproduction.status)) facts.reproductionStatus = reproduction.status;
  const severity = kind === 'unverified-risk' ? payload['claimed-severity'] : payload.severity;
  if (SEVERITIES.includes(severity)) facts.claimedSeverity = severity;
  facts.p0Claim = kind === 'unverified-risk' && severity === 'P0' && payload['p0-claim'] === true;
  if (prerequisiteDiagnostics.length === 0) facts.environmentReproducible = environmentReproducibility(payload['environment-prerequisites']);
  return summarize(diagnostics, facts);
}

// ── 层 3：凭据规则扫描 secret-patterns v1（§8.2 L798）─────────────────────────
// 六族规则只认得出来的形态。编码、分片、非常规命名的秘密与 C10 的姓名、邮箱、电话、证件号不在检测面（已知缺口，R2、R4）。
// v1 无豁免机制。诊断只给规则号、位置、命中字节数，不回显命中内容（§5.9 L523）。
// 位置 = 报告文本的物理行号与列号（均从 1 起，列按码点计）；字节数 = 命中跨度的 UTF-8 字节数。

// S1 URL userinfo 与连接串凭据（C7）：scheme://userinfo@host。命中跨度到主机名为止。
const S1_RE = /[a-z][a-z0-9+.-]*:\/\/[^/\\\s@"'`<>]+@(?:\[[0-9a-f:.]+\]|[a-z0-9][a-z0-9.-]*)/gi;
// S2 私钥块（C4）：只匹配 PEM 头行，命中跨度不含密钥体。
const S2_RE = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g;
// S3 已知令牌前缀与 JWT（C1）。前缀清单是 v1 的封闭清单，各前缀之后的长度取公开格式的下界。
const S3_RES = [
  /(?<![A-Za-z0-9_-])gh[pousr]_[A-Za-z0-9]{36}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])github_pat_[A-Za-z0-9_]{22,}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])xox[abprs]-[A-Za-z0-9-]{10,}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])s[rk]_live_[A-Za-z0-9]{16,}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])sk-(?:ant-)?[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])glpat-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])shp(?:at|ca|ss|pa)_[A-Za-z0-9]{16,}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])[0-9]{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/g,
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?![A-Za-z0-9_-])/g,
];
// 赋值形与命令行参数的「值」：至少 4 个连续的 ASCII 秘密字符。反引号、引号、尖括号、空白与 CJK 都不在其中，
// 所以「`password=`」「token: 不需要」「--password=<redacted>」这类没有值的写法不会命中。
const SECRET_VALUE = '[A-Za-z0-9_./+=@%^~!#$&*?-]{4,}';
// S4 赋值形（C1、C2、C3、C5、C6）：键名后接 = 或 : 再接值。键名可带 access_、set-、x- 这类前缀词。
const S4_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9_-])(?:[a-z0-9]+[_-])*(?:token|password|passwd|pwd|secret|api[_-]?key|apikey|cookie|authorization)(?![A-Za-z0-9_-])[ \t]{0,4}[=:][ \t]{0,4}${SECRET_VALUE}`,
  'gi',
);
// S5 密钥型命令行参数（C1、C2、C3）：--<含关键词的选项名> 后接 = 或空白再接值。只有选项名而没有值时不算命中。
const S5_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9_-])--?[a-z0-9]*(?:token|password|passwd|pwd|secret|api[_-]?key|apikey|auth|cookie)(?![a-z])(?:=|[ \t]+)[ \t]{0,4}${SECRET_VALUE}`,
  'gi',
);
// S6 签名 URL 与 capability URL（C8、C9）。URL 取到空白、引号或反引号为止，再去掉句尾标点。
const URL_RE = /[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>()\[\]\\]+/gi;
const URL_TAIL_RE = /[.,;:!?'")\]]+$/;
const SIGNED_PARAMS = new Set([
  'signature', 'sig', 'sigt', 'sigp', 'token', 'access_token', 'id_token', 'auth_token', 'oauth_token', 'refresh_token',
  'session_token', 'jwt', 'sas', 'x-amz-signature', 'x-amz-credential', 'x-amz-security-token', 'x-goog-signature', 'x-goog-credential',
]);
const SHARE_HOSTS = [
  'drive.google.com', 'docs.google.com', '1drv.ms', 'onedrive.live.com', 'dropbox.com', 'box.com', 'wetransfer.com',
  'sendspace.com', 'mediafire.com', 'mega.nz', 'pastebin.com', 'gist.github.com', 'notion.site', 'notion.so', 'paste.ee',
  'rentry.co', '0x0.st', 'file.io', 'transfer.sh', 'anonfiles.com', 'catbox.moe', 'icloud.com', 'pcloud.link',
  'jumpshare.com', 'osf.io',
];
// 「高熵串」在 v1 的定义：长度 ≥ 20 的 [A-Za-z0-9_-] 连续串，且同时含字母与数字。
const HIGH_ENTROPY_RUN_RE = /[A-Za-z0-9_-]{20,}/g;

function isSignedOrCapabilityUrl(url) {
  const query = url.match(/\?([^#]*)/);
  if (query && query[1].split('&').some(pair => SIGNED_PARAMS.has(pair.split('=')[0].toLowerCase().replace(/\[\]$/, '')))) return true;
  const authority = url.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i)[1];
  const host = authority.replace(/^[^@]*@/, '').split(':')[0].toLowerCase();
  if (SHARE_HOSTS.some(known => host === known || host.endsWith(`.${known}`))) return true;
  for (const run of url.matchAll(HIGH_ENTROPY_RUN_RE)) if (/[A-Za-z]/.test(run[0]) && /[0-9]/.test(run[0])) return true;
  return false;
}

export function scanSecretPatterns(text) {
  if (typeof text !== 'string') throw new TypeError('text 须为字符串');
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  const hits = [];
  const record = (rule, index, length) => {
    let line = 0, low = 0, high = lineStarts.length - 1;
    while (low <= high) {                                   // 二分定位命中所在的行
      const middle = (low + high) >> 1;
      if (lineStarts[middle] <= index) { line = middle; low = middle + 1; } else high = middle - 1;
    }
    hits.push({
      rule,
      line: line + 1,
      column: Array.from(text.slice(lineStarts[line], index)).length + 1,
      bytes: Buffer.byteLength(text.slice(index, index + length), 'utf8'),
    });
  };
  for (const match of text.matchAll(S1_RE)) record('S1', match.index, match[0].length);
  for (const match of text.matchAll(S2_RE)) record('S2', match.index, match[0].length);
  for (const regex of S3_RES) for (const match of text.matchAll(regex)) record('S3', match.index, match[0].length);
  for (const match of text.matchAll(S4_RE)) record('S4', match.index, match[0].length);
  for (const match of text.matchAll(S5_RE)) record('S5', match.index, match[0].length);
  for (const match of text.matchAll(URL_RE)) {
    const url = match[0].replace(URL_TAIL_RE, '');
    if (isSignedOrCapabilityUrl(url)) record('S6', match.index, url.length);
  }
  return hits.sort((a, b) => a.line - b.line || a.column - b.column || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
}

// ── 层 2：整份报告调 B3（§5.9 L519）＋ 层 3，顺序固定 ────────────────────────
const B3_FILE_NAME = 'b3-redact-check.mjs';

// 仓内相对路径（报告路径）：不是绝对路径、没有上跳段、不用反斜杠。B3 把 argv 原样回显，绝对路径会带出用户目录成分。
function isRepoRelativePath(value) {
  return typeof value === 'string' && value.length > 0
    && !value.includes('\\') && !value.includes('\0') && !/^[A-Za-z]:/.test(value)
    && !win32.isAbsolute(value) && !posix.isAbsolute(value)
    && !value.split('/').includes('..');
}

// 生产默认：模块位于 <仓库根>/templates/tools/，上两级即仓库根。模块不是从文件加载时推不出来，显式报错。
function defaultProjectRoot() {
  try { return fileURLToPath(new URL('../../', import.meta.url)); }
  catch { throw new TypeError('无法由模块位置推出项目根：请显式传入 projectRoot'); }
}

// B3 可执行文件（票 external-consumer-harness-compatibility，spec r3 §5.5）：生产默认=模块自身目录下的 b3-redact-check.mjs，按
// import.meta.url 解析并 realpath——与实际执行的工具同目录，不从项目根取。模块不是从文件加载时推不出来，显式报错。
function defaultB3File() {
  let file;
  try { file = realpathSync(new URL(`./${B3_FILE_NAME}`, import.meta.url)); } catch { throw new TypeError('无法由模块位置推出 B3：请显式传入 b3File'); }
  if (!statSync(file).isFile()) throw new TypeError('无法由模块位置推出 B3：请显式传入 b3File');
  return file;
}
// 已 realpath 的绝对普通文件：显式传入的 b3File 须是这个形态（符号链接、.. 段、大小写与分隔符写法都不得遮蔽实际执行的是哪个文件）
function isCanonicalFile(file) {
  if (typeof file !== 'string' || !isAbsolute(file)) return false;
  try { return realpathSync(file) === file && statSync(file).isFile(); } catch { return false; }
}

// B3 的 stdout 是 {files:[{path,hits:[{pattern,excerpt_sha8}]}],total_hits}。这里只取命中数与隐私族标签：
// excerpt_sha8 是命中片段的哈希前缀，不进诊断；path 就是传入的相对路径，不必回显。
function b3Summary(stdout) {
  let parsed;
  try { parsed = JSON.parse(stdout); } catch { return null; }
  if (!isObject(parsed) || !Array.isArray(parsed.files) || !Number.isInteger(parsed.total_hits)) return null;
  const patterns = [...new Set(parsed.files.flatMap(file => (Array.isArray(file?.hits) ? file.hits.map(hit => hit?.pattern) : [])))]
    .filter(pattern => typeof pattern === 'string').sort();
  return { hits: parsed.total_hits, patterns };
}

const privacyResult = (diagnostics) => ({ status: diagnostics.length > 0 ? 'shape-invalid' : 'ok', diagnostics });

export function checkReportPrivacy({ projectRoot = defaultProjectRoot(), reportRelPath, b3File = defaultB3File(), env = process.env } = {}) {
  if (typeof projectRoot !== 'string' || projectRoot.length === 0) throw new TypeError('projectRoot 须为非空字符串');
  if (!isRepoRelativePath(reportRelPath)) throw new TypeError('reportRelPath 须为仓内相对路径');
  if (!isCanonicalFile(b3File)) throw new TypeError('b3File 须为已 realpath 的绝对普通文件');
  // 冻结调用契约：node <B3 文件的绝对路径> <仓内相对的报告路径>，cwd=项目根，不经 shell；只采用退出码与 B3 JSON 的命中数、标签
  const run = spawnSync(process.execPath, [b3File, reportRelPath], { cwd: projectRoot, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, windowsHide: true });
  const summary = b3Summary(run.stdout);
  if (run.status === 0 && summary === null) throw new Error('B3 退出码 0 但 stdout 不是 B3 JSON——检查器自身异常不得静默通过');
  const passed = run.status === 0; // M7 锚：仅退出码 0 通过；1=隐私族命中，2=无法读取（UTF-16 BOM / 非严格 UTF-8 / 含 NUL）
  const diagnostics = [];
  if (!passed) {
    if (run.status !== 1 && run.status !== 2) throw new Error(`B3 调用异常（status=${run.status} signal=${run.signal} code=${run.error?.code ?? 'none'}）——检查器自身异常不得静默通过`);
    diagnostics.push({ status: 'shape-invalid', layer: 2, at: reportRelPath, b3: { exit: run.status, ...(summary ?? {}) } });
  }
  if (run.status === 2) return privacyResult(diagnostics);   // 读不了的形态不做第 3 层
  let report;
  try { report = readFileSync(join(projectRoot, ...reportRelPath.split('/')), 'utf8'); }
  catch (error) { throw new Error(`报告无法读取（code=${error.code ?? 'unknown'}）——检查器自身异常不得静默通过`); }
  for (const hit of scanSecretPatterns(report)) diagnostics.push({ status: 'shape-invalid', layer: 3, at: reportRelPath, ...hit });
  return privacyResult(diagnostics);
}
