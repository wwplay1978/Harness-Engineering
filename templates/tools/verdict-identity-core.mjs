// verdict-identity-core.mjs — Verdict 身份、二进制摘要与通用新鲜度核心
// （spec docs/specs/verdict-identity-freshness.md r9 §5.1–§5.3、§5.4 动态类、§5.5–§5.10、§5.13–§5.15、§6–§9；
//   票 docs/tickets/verdict-digest-freshness-core.md）
// 性质：内部模块，无 CLI。只允许被 templates/tools/pre-merge-check.mjs、
//   templates/tools/verdict-workspace-identity.mjs（T5）、templates/tools/verdict-identity.mjs（身份 CLI）与测试导入；
//   不得形成第二套检查入口、第二份日志或独立门。
// 隐私边界（§8）：诊断输出只有封闭的状态、detail 与附加标记，不回显路径、URL 或原值；git 执行失败的消息不带 stderr。
// 不做（归后续票）：pre-merge 专用诊断行（§7.2 行 3 工具钉住、行 7 四个 STALE-PREMERGE-*，T5 经 preMerge 钩子接线）、
//   pre-merge 生成时状态（§7.1 pre-merge 表，T5）、log 头（T6）、advisory 接线（T10）、fail-closed（T14）。
// merge-result 的「身份四项变化」：返回字面量 STALE（不带后缀）——spec §7.2 L539 与 §12.2 S49 两处字面取值；
//   封闭状态清单（L545）未列该 merge-result 专用的族级取值，不映射到任何 STALE-* 具名状态。
// 导出 API：
//   摘要（§5.3；git stdout 全程 Buffer，NUL/TAB 解析，原始字节排序，不做 Unicode 归一化，不读不设 core.quotePath）：
//     parseLsTreeZ(stdout)                 git ls-tree -r -z 的原始 stdout → [{ mode, type, oid, path: Buffer }]
//     parseDiffTreeZ(stdout)               git diff-tree -r -z 的原始 stdout → [{ status, oldMode, oldOid, newMode, newOid, path: Buffer }]
//     digestsFromEntries({ tree, patch, classify })
//                                          → { frames, digests, sets }。classify(path: Buffer) 返回集合名（input-data、test、
//                                            delivered-output、evidence-only、generated-output、code 之一）。
//                                            frames：{ 'path-set', tree, patch }，各该种类四集合（code、test、input-data、
//                                              delivered-output）的帧按固定顺序拼接后的字节（逐字节比对的依据）；
//                                            digests：{ 'path-set', tree, patch }，§5.3 的三个总摘要＝frames 各字节的 SHA-256；
//                                            sets：§6 身份块 digests 的形状，逐集合各一个 SHA-256（该集合帧的哈希）。
//     computeVerdictDigests({ repo, base, head, classifier })
//                                          在 repo 上执行 §5.3 的两条取数命令；返回值同 digestsFromEntries
//     displayPath(path)                    显示层：非法 UTF-8 路径记 <non-utf8 hex=…>，不影响摘要
//   路径归类（§5.2，首命中互斥，一个路径只归一个集合）：
//     makePathClassifier({ read, generatedInput, deliveredOutput, evidenceOnly, generatedOutputRules, artifactPath })
//                                          → classify(path: Buffer | string)，返回 input-data、test、delivered-output、
//                                            evidence-only、generated-output、code 之一。read=读取记录路径；
//                                            generatedOutputRules 的每条规则=精确路径或以 / 结尾的目录前缀
//   隐私（§5.10、§5.14）：
//     transientEvidence({ class, raw, sensitive?, redactedSummary?, secureReference? })
//                                          → { class, identity }；identity 为原始字节的 sha256，敏感时为 withheld
//                                            （不保存原始 SHA-256），此时可附 redacted-summary-sha256 与 secure-reference
//     remoteIdentity(name, url)            → { name, protocol, normalized-host, repository-path, credentials-present }；
//                                            repository-path 命中禁录规则时为 redacted。绝不返回原 URL 或其任何哈希
//   身份块（§6）：
//     findIdentityBlock(report)            报告里第一个 fenced yaml 块的正文；没有则 null
//     parseVerdictIdentity(yaml)           → { ok: true, type, identity } 或 { ok: false, status, detail }
//                                            （结构不合法、版本未知 → UNVERIFIABLE-SCHEMA；读取记录缺失或不一致与
//                                            缺耐久 dispatch identity 按类型给固定 status/detail，见 §5.2、§5.13）
//   动态类生成时状态（§5.4、§7.1；锚点只在专用 feat worktree 内取）：
//     beginDynamicRun({ repo, branch, declaredGeneratedOutput })  → { state, detail, start }；顺序 1 运行点 → 2 开始时未声明变化
//     endDynamicRun(begin)                  → { state, detail }；顺序 3 HEAD/ref 移动 → 4 结束快照不同 → 5 SANDWICH-OK。
//                                            state ∈ SANDWICH-OK、UNVERIFIABLE-DIRTY、MUTATED-DURING-RUN、HEAD-MOVED-DURING-RUN
//   诊断（§7.2 行序，首个不通过项决定；输出只有封闭的 status、detail 与 flags）：
//     diagnoseVerdict({ repo, report, dispatchInputs?, liveMerge?, mergeCommit?, preMerge? })
//     diagnoseIdentity({ repo, type, identity, …同上 })           已解析身份的诊断
//                                            dispatchInputs：静态类的派发清单（必填）；liveMerge：活合并消费（缺省 true）；
//                                            mergeCommit：merge-result 的试合并提交或实际合并提交（必填）；
//                                            preMerge：{ toolUnpinned(), firstChangedInput() }，pre-merge 必填（§7.2 行 3 工具钉住
//                                            与行 7 四个 STALE-PREMERGE-* 由 T5 接线），非 pre-merge 不得传入
//   封闭导出与共用序列化（票 external-consumer-harness-compatibility；spec external-consumer-harness-compatibility r3 §5.7）：
//     ruleMatcher(rules)                  → classify(path: Buffer)。declared-generated-output 的规则匹配（精确路径或以 / 结尾的目录前缀），原样导出
//     readArtifact(cwd, tip, relPath)     → Buffer | null。已提交取候选 tip 上的入库 blob，未提交取落盘字节，原样导出
//     artifactHeaderAnchor(bytes)         → { base, head } | null。artifact 头部注释行里的锚点，原样导出
//     mergeBases(cwd, a, b)               → [oid, …]。git merge-base --all 的结果，原样导出
//     emitYamlLines(v, pad)               → string[]。§6 身份块 YAML 子集的序列化（自 pre-merge-check.mjs 原样上移）：值 → 行数组
//                                            （每行自带缩进）；主工具的身份头与身份 CLI 共用这一份实现
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// ── git 通道：无 shell、数组传参；stdout 一律以 Buffer 接收 ──────────────────
function gitBytes(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); // stderr 管道化，不透传到本进程 stderr
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]} 执行失败（status=${r.status === null ? 'null' : r.status}）`);
  return r.stdout;
}
const gitText = (cwd, args) => gitBytes(cwd, args).toString('utf8').trim();
function tryText(cwd, args) { // 仅用于「不存在即失败」的查询；执行失败返回 null
  try { return gitText(cwd, args); } catch { return null; }
}
const objectIs = (cwd, oid, kind) => tryText(cwd, ['cat-file', '-t', oid]) === kind; // kind：commit、tree、blob
function mergeBases(cwd, a, b) { // merge-base --all；无共同祖先时 git 退出非零 → []
  const out = tryText(cwd, ['merge-base', '--all', a, b]);
  return out === null || out === '' ? [] : out.split('\n');
}
const isAncestorOrEqual = (cwd, a, b) => tryText(cwd, ['merge-base', '--is-ancestor', a, b]) === '';
function readFileOrNull(file) {
  try { return readFileSync(file); } catch { return null; } // 不存在或不是普通文件
}

// ── 摘要原语（§5.3）：三个摘要共用 MAGIC、SEP、u32be 与长度前缀 framing ───────
const MAGIC = Buffer.from('zcode-verdict-digest/1', 'ascii');
const SEP = 0x00;
const SP = Buffer.from([0x20]);
const LF = Buffer.from([0x0a]);
const ascii = s => Buffer.from(s, 'ascii');
const SET_ORDER = ['code', 'test', 'input-data', 'delivered-output']; // 参与摘要的四个集合，帧的固定顺序
function u32be(n) { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }
function frameHead(tag, n) { return Buffer.concat([MAGIC, Buffer.from([SEP]), ascii(tag), Buffer.from([SEP]), u32be(n)]); } // frame(tag, n) = MAGIC SEP tag SEP u32be(n)
function pathField(path) { return Buffer.concat([u32be(path.length), path]); } // P(path) = u32be(len(pathBytes)) pathBytes
function sha256Hex(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

function sortByPathBytes(list) { // 条目按路径原始字节升序：归并排序＋Buffer.compare，不用 Array.prototype.sort（§5.3）
  if (list.length < 2) return list;
  const mid = list.length >> 1;
  return mergeSorted(sortByPathBytes(list.slice(0, mid)), sortByPathBytes(list.slice(mid)));
}
function mergeSorted(left, right) {
  const out = [];
  let i = 0, j = 0;
  while (i < left.length || j < right.length) {
    if (j >= right.length || (i < left.length && Buffer.compare(left[i].path, right[j].path) <= 0)) out.push(left[i++]);
    else out.push(right[j++]);
  }
  return out;
}

// ── 原始输出解析（§5.3）：按 0x00 切记录，不先转字符串；路径全程是 Buffer ──────
function splitNulRecords(stdout) {
  const buf = stdout; // stdout 全程按字节处理；先转字符串会破坏非法 UTF-8 路径（§5.3；变异锚点 M4）
  const out = [];
  let start = -1;
  for (let i = 0; i <= buf.length; i++) {
    if (i < buf.length && buf[i] !== SEP) { if (start < 0) start = i; continue; }
    if (start >= 0) out.push(buf.subarray(start, i));
    start = -1;
  }
  return out;
}
const TREE_META_RE = /^([0-7]{6}) (blob|tree|commit) ([0-9a-f]+)$/; // ls-tree 记录头：<mode> SP <type> SP <oid>
const RAW_CHANGE_RE = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]+) ([0-9a-f]+) ([AMDT])$/; // diff-tree 原始格式：:oldMode newMode oldOid newOid status

export function parseLsTreeZ(stdout) { // 记录：<mode> SP <type> SP <oid> TAB <path>；第一个 0x09 之后到 NUL 是路径字节
  return splitNulRecords(stdout).map(rec => {
    const tab = rec.indexOf(0x09);
    const m = tab < 0 ? null : TREE_META_RE.exec(rec.subarray(0, tab).toString('ascii'));
    if (!m || tab + 1 >= rec.length) throw new Error('ls-tree 记录格式异常（§5.3）');
    return { mode: m[1], type: m[2], oid: m[3], path: rec.subarray(tab + 1) };
  });
}

export function parseDiffTreeZ(stdout) { // 记录：:<oldMode> <newMode> <oldOid> <newOid> <status> NUL <path>；第一个 NUL 之后到下一个 NUL 是路径字节
  const recs = splitNulRecords(stdout);
  const out = [];
  for (let i = 0; i < recs.length; i += 2) {
    const m = RAW_CHANGE_RE.exec(recs[i].toString('ascii'));
    const path = recs[i + 1];
    if (!m || path === undefined || path.length === 0) throw new Error('diff-tree 记录格式异常（§5.3）');
    const [, oldMode, newMode, oldOid, newOid, status] = m;
    // 零值规则（§5.3）：新增条目 oldMode = 000000、oldOid = 全零 OID；删除条目 newMode = 000000、newOid = 全零 OID
    const zeroed = (mode, oid) => mode === '000000' && /^0+$/.test(oid);
    if ((status === 'A' && !zeroed(oldMode, oldOid)) || (status === 'D' && !zeroed(newMode, newOid))) throw new Error('diff-tree 新增/删除条目的零值规则不成立（§5.3）');
    out.push({ status, oldMode, oldOid, newMode, newOid, path });
  }
  return out;
}

// ── 帧与摘要（§5.3）：三个摘要的路径来源不同 ─────────────────────────────────
function framePathSet(S, entries) {
  const parts = [frameHead('path-set/' + S, entries.length)];
  for (const e of sortByPathBytes(entries)) parts.push(pathField(e.path));
  return Buffer.concat(parts);
}
function frameTree(S, entries) { // P(path) 0x20 mode 0x20 oid 0x0A；mode 与 oid 按 git 输出的 ASCII
  const parts = [frameHead('tree/' + S, entries.length)];
  for (const e of sortByPathBytes(entries)) parts.push(pathField(e.path), SP, ascii(e.mode), SP, ascii(e.oid), LF);
  return Buffer.concat(parts);
}
function framePatch(S, entries) { // P(path) 0x0A status 0x20 oldMode 0x20 oldOid 0x20 newMode 0x20 newOid 0x0A
  const parts = [frameHead('patch/' + S, entries.length)];
  for (const e of sortByPathBytes(entries)) parts.push(pathField(e.path), LF, ascii(`${e.status} ${e.oldMode} ${e.oldOid} ${e.newMode} ${e.newOid}`), LF);
  return Buffer.concat(parts);
}
const KINDS = ['path-set', 'tree', 'patch'];

function setFrames({ tree, patch, classify }) { // 逐集合的帧，按 SET_ORDER 排列
  return SET_ORDER.map(S => {
    const treeEntries = tree.filter(e => classify(e.path) === S);
    const patchEntries = patch.filter(e => classify(e.path) === S);
    // pathSet 集合 = head 树中归入 S 的路径，并上 base..head 增量中归入 S 的已删除路径；
    // tree 集合只含 head 树中真实存在的路径（已删除路径不得进入 head treeDigest）；patch 集合含已删除路径
    const pathSetEntries = treeEntries.map(e => ({ path: e.path })).concat(patchEntries.filter(e => e.status === 'D').map(e => ({ path: e.path })));
    return { S, 'path-set': framePathSet(S, pathSetEntries), tree: frameTree(S, treeEntries), patch: framePatch(S, patchEntries) };
  });
}

export function digestsFromEntries(entries) {
  const perSet = setFrames(entries);
  const frames = Object.fromEntries(KINDS.map(kind => [kind, Buffer.concat(perSet.map(s => s[kind]))])); // 对应集合帧按固定顺序拼接
  return {
    frames,
    digests: Object.fromEntries(KINDS.map(kind => [kind, sha256Hex(frames[kind])])), // §5.3：pathSetDigest、treeDigest、patchDigest
    sets: Object.fromEntries(KINDS.map(kind => [kind, Object.fromEntries(perSet.map(s => [s.S, sha256Hex(s[kind])]))])), // §6 身份块 digests 的形状
  };
}

function readTreeRaw(cwd, head) { // tree ：git ls-tree -r -z --full-tree <commit>
  return gitBytes(cwd, ['ls-tree', '-r', '-z', '--full-tree', head]);
}
function readPatchRaw(cwd, base, head) { // patch ：git diff-tree -r -z --no-renames --full-index --no-ext-diff --no-textconv <base> <head>
  return gitBytes(cwd, ['diff-tree', '-r', '-z', '--no-renames', '--full-index', '--no-ext-diff', '--no-textconv', base, head]);
}
function diffEntries(cwd, from, to) { // 两个 commit 之间的变更表（与 §5.3 的 patch 取数同一条命令）
  return parseDiffTreeZ(readPatchRaw(cwd, from, to));
}

export function computeVerdictDigests({ repo, base, head, classifier }) {
  return digestsFromEntries({ tree: parseLsTreeZ(readTreeRaw(repo, head)), patch: diffEntries(repo, base, head), classify: classifier });
}

export function displayPath(path) { // 非法 UTF-8 路径在显示层记 <non-utf8 hex=…>，不影响摘要
  const text = path.toString('utf8');
  return Buffer.from(text, 'utf8').equals(path) ? text : `<non-utf8 hex=${path.toString('hex')}>`;
}

// ── 路径归类（§5.2）：一个路径只归入一个集合，按顺序求值，首个命中即止 ───────────
const TEST_FILE_RE = /^.+\.test\.[^.]+$/; // 文件名匹配 *.test.<ext>
const bytesOf = p => (Buffer.isBuffer(p) ? p : Buffer.from(p, 'utf8'));
const pathKey = p => bytesOf(p).toString('latin1'); // 字节与 latin1 字符一一对应：作精确字节比较的键
function ruleMatcher(rules) { // declared-generated-output 的规则=精确路径，或以 / 结尾的目录前缀
  const list = rules.map(rule => Buffer.from(rule, 'utf8'));
  return p => list.some(r => r.equals(p) || (r[r.length - 1] === 0x2f && p.subarray(0, r.length).equals(r)));
}
export function makePathClassifier({ read = [], generatedInput = [], deliveredOutput = [], evidenceOnly = [], generatedOutputRules = [], artifactPath = null } = {}) {
  const readSet = new Set(read.map(pathKey)), generatedInputSet = new Set(generatedInput.map(pathKey));
  const deliveredSet = new Set(deliveredOutput.map(pathKey)), evidenceSet = new Set(evidenceOnly.map(pathKey));
  const matchesRule = ruleMatcher(generatedOutputRules);
  const artifactKey = artifactPath === null ? null : pathKey(artifactPath);
  // 不被读取的证明：不出现在任何读取记录、inputs.generated、artifact-path 之中
  const notRead = p => { const k = pathKey(p); return !readSet.has(k) && !generatedInputSet.has(k) && k !== artifactKey; };
  return function classify(path) {
    const p = bytesOf(path);
    const k = p.toString('latin1');
    const base = k.slice(k.lastIndexOf('/') + 1);
    if (readSet.has(k) && !generatedInputSet.has(k)) return 'input-data'; // 1 读取记录中，且不是生成输入
    if (k.startsWith('tests/') || TEST_FILE_RE.test(base)) return 'test'; // 2 tests/ 下，或文件名匹配 *.test.<ext>
    if (deliveredSet.has(k)) return 'delivered-output';                   // 3 声明的 delivered-output 清单
    if (evidenceSet.has(k) && notRead(p)) return 'evidence-only';         // 4 声明的 evidence-only，且可证明不被读取
    if (matchesRule(p) && notRead(p)) return 'generated-output';          // 5 命中 declared-generated-output 规则，且可证明不被读取
    return 'code';                                                        // 6 其余全部（默认落在相关集合）
  };
}

// ── 隐私（§5.10、§5.14、§8）──────────────────────────────────────────────────
const TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/; // 标识符形：remote 名称、协议、transient evidence 类别
const SECRET_RE = /(?:token|secret|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie|credential|conn(?:ection)?[_-]?str(?:ing)?|sig(?:nature)?)\s*[=:]/i; // §8 禁录清单里机器可判定的键名形态
const PRIVATE_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const BANNED_IN_PATH_RE = /(?:token|secret|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|private[_-]?key|sig(?:nature)?|credential|cookie|authorization)=/i;
const USER_HOME_RE = /(?:^|\/)(?:Users|home)\/[^/]+\//i; // 含用户名的绝对路径

export function transientEvidence({ class: category, raw, sensitive = false, redactedSummary = null, secureReference = null } = {}) {
  if (raw === undefined || raw === null) throw new TypeError('transientEvidence：须提供 raw（原始字节或文本）');
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8');
  const text = bytes.toString('latin1');
  // 存在低熵或可猜测的秘密、凭据形态（机器可判定的部分），或调用方明示敏感（个人数据、受控证据等机器无法识别的类别）
  const withhold = sensitive === true || SECRET_RE.test(text) || PRIVATE_KEY_RE.test(text);
  const record = { class: category };
  if (!withhold) {
    record.identity = sha256Hex(bytes);
    return record;
  }
  record.identity = 'withheld'; // 敏感：不得保存原始 SHA-256；只保存脱敏摘要的身份，必要时转受控证据引用
  if (redactedSummary !== null) record['redacted-summary-sha256'] = sha256Hex(Buffer.isBuffer(redactedSummary) ? redactedSummary : Buffer.from(String(redactedSummary), 'utf8'));
  if (secureReference !== null) record['secure-reference'] = secureReference;
  return record;
}

export function remoteIdentity(name, url) { // §5.14：只记录清理后的非敏感五项；不含原始凭据 URL，也不对它做任何哈希
  if (typeof name !== 'string' || !TOKEN_RE.test(name)) throw new TypeError('remoteIdentity：name 须为标识符形');
  const s = String(url);
  let protocol, userinfo = null, host, pathRaw;
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([\s\S]*)$/.exec(s);
  const scp = !scheme && /^([^@/:]+)@([^/:]+):([\s\S]*)$/.exec(s); // scp 形：[user@]host:path
  if (scheme) {
    protocol = scheme[1].toLowerCase();
    const rest = scheme[2];
    const cut = rest.search(/[/?#]/); // authority 在首个 / ? # 之前
    const authority = cut < 0 ? rest : rest.slice(0, cut);
    pathRaw = cut < 0 ? '' : rest.slice(cut);
    const at = authority.lastIndexOf('@');
    const hostPort = at < 0 ? authority : authority.slice(at + 1);
    if (at >= 0) userinfo = authority.slice(0, at);
    host = hostPort.startsWith('[') ? hostPort.slice(0, hostPort.indexOf(']') + 1) : hostPort.replace(/:\d+$/, ''); // 主机名不含端口
  } else if (scp) {
    protocol = 'ssh';
    userinfo = scp[1];
    host = scp[2];
    pathRaw = scp[3];
  } else {
    protocol = 'file';
    host = '';
    pathRaw = s;
  }
  let repositoryPath = pathRaw.replace(/^\//, '').replace(/\/+$/, '').replace(/\.git$/, '');
  // 命中禁录规则（§8：签名 URL、capability URL、含用户名绝对路径等）时记 redacted。两项路径规则先把反斜杠视为正斜杠再判：
  // 盘符用户目录路径与 UNC 路径可以全用反斜杠分隔，不归一就绕过含用户名路径的禁录（§5.14 repository-path 命中禁录规则时记 redacted）
  const slashed = repositoryPath.replaceAll('\\', '/');
  if (/[?#]/.test(pathRaw) || BANNED_IN_PATH_RE.test(slashed) || USER_HOME_RE.test(slashed)) repositoryPath = 'redacted';
  // http(s) 的 userinfo 本身可以是令牌；ssh 的 userinfo 只有带密码分量才算凭据（git@host 是惯例用户名，不是凭据）
  const credentialsPresent = userinfo !== null && userinfo !== '' && (protocol !== 'ssh' || userinfo.includes(':'));
  return { name, protocol, 'normalized-host': host.toLowerCase(), 'repository-path': repositoryPath, 'credentials-present': credentialsPresent };
}

// ── 身份块（§6）：fenced yaml 提取 → 封闭子集解析 → 按 verdict 类型封闭校验 ─────
export function findIdentityBlock(report) { // 身份块=报告里第一个 fenced yaml 块；没有则 null
  if (typeof report !== 'string') throw new TypeError('findIdentityBlock：report 须为字符串');
  const lines = report.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})[ \t]*ya?ml[ \t]*$/i.exec(lines[i]);
    if (!open) continue;
    const close = new RegExp(`^ {0,3}${open[1][0]}{${open[1].length},}[ \t]*$`);
    const body = [];
    for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(lines[i]);
    return body.join('\n');
  }
  return null;
}

class YamlError extends Error {}
class SchemaError extends Error {}
const YAML_KEY_RE = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/; // 本 schema 的键全是裸标识符；键后须有空白再接值
function stripYamlComment(line) { // 去掉引号外的注释：# 在行首或空白之后
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === '\\' && quote === '"') i++; else if (c === quote) quote = null; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) return line.slice(0, i);
  }
  return line;
}
function yamlLines(text) {
  const out = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = stripYamlComment(raw).replace(/[ \t]+$/, '');
    if (line.trim() === '') continue;
    if (/^\t/.test(line)) throw new YamlError('YAML 缩进含 TAB');
    out.push({ indent: line.length - line.trimStart().length, text: line.trimStart() });
  }
  return out;
}
const isSeqLine = l => l.text === '-' || l.text.startsWith('- ');
function parseYamlBlock(lines, i, indent) { // 返回 [值, 下一个下标]
  return isSeqLine(lines[i]) ? parseYamlSeq(lines, i, indent) : parseYamlMap(lines, i, indent);
}
function parseYamlMap(lines, i, indent) {
  const obj = {};
  while (i < lines.length && lines[i].indent === indent && !isSeqLine(lines[i])) {
    const m = YAML_KEY_RE.exec(lines[i].text);
    if (!m) throw new YamlError('YAML 映射行不可解析');
    const [, key, inline] = m;
    if (Object.hasOwn(obj, key)) throw new YamlError('YAML 重复键');
    i++;
    if (inline !== undefined) { obj[key] = parseYamlScalar(inline); continue; }
    const next = lines[i];
    if (next !== undefined && next.indent > indent) [obj[key], i] = parseYamlBlock(lines, i, next.indent);
    else if (next !== undefined && next.indent === indent && isSeqLine(next)) [obj[key], i] = parseYamlSeq(lines, i, indent); // 序列可与键同缩进
    else obj[key] = null;
  }
  return [obj, i];
}
function parseYamlSeq(lines, i, indent) {
  const arr = [];
  while (i < lines.length && lines[i].indent === indent && isSeqLine(lines[i])) {
    const rest = lines[i].text.slice(1).trimStart();
    const inner = indent + (lines[i].text.length - rest.length); // 序列项内首个非空白字符的列
    i++;
    if (rest === '') { // 纯 '-'：值在其后更深的缩进
      let value = null;
      if (i < lines.length && lines[i].indent > indent) [value, i] = parseYamlBlock(lines, i, lines[i].indent);
      arr.push(value);
      continue;
    }
    if (YAML_KEY_RE.test(rest) && !/^[[{"']/.test(rest)) { // 「- key: value」行内映射：后续行与首键同列
      const [obj, used] = parseYamlMap([{ indent: inner, text: rest }, ...lines.slice(i)], 0, inner);
      i += used - 1;
      arr.push(obj);
    } else arr.push(parseYamlScalar(rest));
  }
  return [arr, i];
}
function parseYamlScalar(text) { // 行内值：流式节点、引号标量或 plain 标量（plain 一律按字符串，不做类型转换）
  const [value, rest] = flowValue(text.trim(), 0);
  if (rest.trim() !== '') throw new YamlError('YAML 标量后有多余内容');
  return value;
}
const flowWs = (s, i) => { while (s[i] === ' ' || s[i] === '\t') i++; return i; };
function flowValue(s, i) { // 返回 [值, 余下字符串]
  const [value, next] = flowAt(s, i);
  return [value, s.slice(next)];
}
function flowAt(s, i) { // 返回 [值, 下一个下标]；支持 [a, b] 与 {k: v}（可嵌套，须单行）、引号与 plain 标量
  i = flowWs(s, i);
  const open = s[i];
  if (open === '[' || open === '{') {
    const close = open === '[' ? ']' : '}';
    const out = open === '[' ? [] : {};
    i = flowWs(s, i + 1);
    if (s[i] === close) return [out, i + 1];
    for (;;) {
      if (open === '{') {
        const km = /^([A-Za-z0-9_-]+)\s*:/.exec(s.slice(i));
        if (!km) throw new YamlError('YAML 流式映射键不可解析');
        i = flowWs(s, i + km[0].length);
        const [v, j] = flowAt(s, i);
        if (Object.hasOwn(out, km[1])) throw new YamlError('YAML 重复键');
        out[km[1]] = v;
        i = j;
      } else {
        const [v, j] = flowAt(s, i);
        out.push(v);
        i = j;
      }
      i = flowWs(s, i);
      if (s[i] === ',') { i = flowWs(s, i + 1); continue; }
      if (s[i] === close) return [out, i + 1];
      throw new YamlError('YAML 流式节点未闭合');
    }
  }
  if (open === '"' || open === "'") {
    const [v, rest] = flowQuoted(s, i);
    return [v, s.length - rest.length];
  }
  let j = i;
  while (j < s.length && s[j] !== ',' && s[j] !== ']' && s[j] !== '}') j++;
  return [s.slice(i, j).trim(), j];
}
function flowQuoted(s, i) { // '…'（'' 转义）或 "…"（支持 \\ \" \/ \n \t \r \uXXXX）
  const q = s[i];
  let out = '';
  for (i++; i < s.length; i++) {
    const c = s[i];
    if (c === q) {
      if (q === "'" && s[i + 1] === "'") { out += "'"; i++; continue; }
      return [out, s.slice(i + 1)];
    }
    if (q === '"' && c === '\\') {
      const e = s[++i];
      if (e === 'n') out += '\n';
      else if (e === 't') out += '\t';
      else if (e === 'r') out += '\r';
      else if (e === 'u') {
        const hex = s.slice(i + 1, i + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new YamlError('YAML 转义不合法');
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      } else if (e !== undefined && '\\"/'.includes(e)) out += e;
      else throw new YamlError('YAML 转义不合法');
      continue;
    }
    out += c;
  }
  throw new YamlError('YAML 引号未闭合');
}
function parseYamlDocument(text) { // 封闭子集：块映射、块序列、单行流式节点、引号与 plain 标量；其余写法一律拒绝
  const lines = yamlLines(text);
  if (lines.length === 0) throw new YamlError('YAML 文档为空');
  const [doc, used] = parseYamlBlock(lines, 0, lines[0].indent);
  if (used !== lines.length) throw new YamlError('YAML 存在无法归位的行');
  return doc;
}

// ── 身份块 YAML 子集的序列化（票 external-consumer-harness-compatibility：自 pre-merge-check.mjs 原样上移，主工具与身份 CLI 共用）──
// §6 身份块写法的子集：块映射、块序列、单行流式节点。序列里的映射项用独占一行的「-」起行；字符串一律 JSON 双引号转义，
// null／true／false／整数用 plain 标量，空清单用 []；其余类型一律抛出（不静默丢字段）。
function yamlScalar(v) {
  if (v === null || typeof v === 'boolean') return String(v);
  if (typeof v === 'number' && Number.isInteger(v)) return String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  throw new Error('身份块的值类型不受支持');
}
export function emitYamlLines(v, pad) { // 值 → 行数组（每行自带缩进）
  if (Array.isArray(v)) return v.length === 0 ? [`${pad}[]`] : v.flatMap(x => (isPlainObject(x) ? [`${pad}-`, ...emitYamlLines(x, pad + '  ')] : [`${pad}- ${yamlScalar(x)}`]));
  if (isPlainObject(v)) return Object.entries(v).flatMap(([k, x]) => (isPlainObject(x) || (Array.isArray(x) && x.length > 0) ? [`${pad}${k}:`, ...emitYamlLines(x, pad + '  ')] : [`${pad}${k}: ${Array.isArray(x) ? '[]' : yamlScalar(x)}`]));
  return [yamlScalar(v)];
}

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const VERDICT_TYPES = ['code-review', 'tests-review', 'qa', 'red-team', 'pre-merge', 'merge-result'];
const SCOPE_OF = { 'code-review': 'FEATURE-SNAPSHOT', 'tests-review': 'FEATURE-SNAPSHOT', qa: 'FEATURE-SNAPSHOT', 'red-team': 'FEATURE-SNAPSHOT', 'pre-merge': 'PRE-MERGE', 'merge-result': 'MERGE-RESULT' };
const GENERATION_STATES = ['SANDWICH-OK', 'UNVERIFIABLE-DIRTY', 'MUTATED-DURING-RUN', 'HEAD-MOVED-DURING-RUN'];
const familyOf = type => (type === 'code-review' || type === 'tests-review' ? 'static' : type === 'qa' || type === 'red-team' ? 'dynamic' : type);
const OID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const BRANCH_RE = /^refs\/heads\/feat\/[a-z0-9][a-z0-9-]*$/;
const isOid = v => typeof v === 'string' && OID_RE.test(v);
function isRepoRelativePath(v) { // 仓内相对路径：非空；无控制字符、反斜杠、冒号；不以 / 或 ~ 开头；无空段与 . / .. 段；首尾无空白
  if (typeof v !== 'string' || v === '' || v !== v.trim() || /[\u0000-\u001f\u007f\\:]/.test(v)) return false;
  if (v.startsWith('/') || v.startsWith('~')) return false;
  return v.split('/').every(seg => seg !== '' && seg !== '.' && seg !== '..');
}

const F = { // 字段规格
  oid: { k: 'oid' }, sha256: { k: 'sha256' }, path: { k: 'path' }, specPath: { k: 'specPath' }, ticketPath: { k: 'ticketPath' },
  rule: { k: 'rule' }, label: { k: 'label' }, token: { k: 'token' }, host: { k: 'host' }, repoPath: { k: 'repoPath' },
  bool: { k: 'bool' }, evidence: { k: 'evidence' }, ref: { k: 'ref' },
  enum: (...values) => ({ k: 'enum', values }),
  list: item => ({ k: 'list', item }),
  obj: (props, opt = []) => ({ k: 'obj', props, opt }),
};
const OID_ENTRY = F.obj({ path: F.path, blob: F.oid });
const DATA_ENTRY = F.obj({ path: F.path, blob: F.oid, attributes: F.list(OID_ENTRY) }, ['attributes']);
const REMOTE_IDENTITY = F.obj({ name: F.token, protocol: F.token, 'normalized-host': F.host, 'repository-path': F.repoPath, 'credentials-present': F.bool });
const TRANSIENT_ENTRY = F.obj({ class: F.token, identity: F.evidence, 'redacted-summary-sha256': F.sha256, 'secure-reference': F.path }, ['redacted-summary-sha256', 'secure-reference']);
const RUN_INTEGRITY = F.obj({ worktree: F.label, 'generation-state': F.enum(...GENERATION_STATES), 'declared-generated-output': F.list(F.rule) });
const DIGEST_MAP = F.obj(Object.fromEntries(SET_ORDER.map(S => [S, F.sha256])));
const INPUTS = F.obj({
  data: F.list(DATA_ENTRY),
  generated: F.list(F.obj({ path: F.path, sha256: F.sha256, blob: F.oid }, ['sha256', 'blob'])), // 两个身份键都可缺：缺了由诊断行 3 报 GENERATED-UNPINNED
  'evidence-only': F.list(OID_ENTRY),
  'delivered-output': F.list(OID_ENTRY),
}, ['data']); // data 的缺失由读取记录规则按类型给出固定 detail

function identitySpec(type) { // §6：按 verdict 类型给出必填与禁止出现的节（标「仅 …」者对其它类型禁止）
  const isStatic = familyOf(type) === 'static';
  const subject = { 'candidate-head': F.oid, branch: F.ref, base: F.oid, 'main-tip': F.oid };
  if (type === 'merge-result') Object.assign(subject, { 'merge-tree': F.oid, parents: F.list(F.oid) });
  const props = {
    schema: F.enum('verdict-identity/v1'),
    'verdict-type': F.enum(...VERDICT_TYPES),
    scope: F.enum(SCOPE_OF[type]),
    subject: F.obj(subject),
    inputs: INPUTS,
    digests: F.obj({ 'path-set': DIGEST_MAP, tree: DIGEST_MAP, patch: DIGEST_MAP }),
    'transient-evidence': F.list(TRANSIENT_ENTRY),
  };
  if (!isStatic) props['run-integrity'] = RUN_INTEGRITY;
  if (isStatic) {
    props['artifact-identity'] = F.obj({
      'artifact-path': F.path, 'artifact-sha256': F.sha256, base: F.oid, head: F.oid, 'spec-path': F.specPath, 'spec-blob': F.oid,
      'anchor-source': F.enum('artifact-header', 'report-identity-block'), 'inputs-received': F.list(F.path),
    }, ['base', 'head', 'inputs-received']); // 这三项的缺失不是结构错误：由 §5.13 的耐久 dispatch identity 与读取记录规则给出固定 detail
  }
  if (type === 'pre-merge') {
    props['tool-identity'] = F.obj({
      'tool-path': F.enum('templates/tools/pre-merge-check.mjs'), 'tool-commit': F.oid, 'tool-blob': F.oid, 'tool-attributes': F.list(OID_ENTRY),
      'workspace-identity': F.oid, 'workspace-match': F.enum('exact', 'lf-to-crlf'), 'run-checkout-head': F.oid,
    });
    props['input-identity'] = F.obj({
      ticket: F.obj({ path: F.ticketPath, blob: F.oid, attributes: F.list(OID_ENTRY) }),
      config: F.obj({ path: F.enum('harness.config.md'), blob: F.oid, attributes: F.list(OID_ENTRY) }),
      'upstream-refs': F.list(F.obj({ ref: F.ref, oid: F.oid })),
      'remote-identities': F.list(REMOTE_IDENTITY),
    });
  }
  return F.obj(props, ['transient-evidence']);
}

function makeValidator() {
  let oidLen = 0; // 一个身份块内所有 OID 的十六进制长度须一致（即仓库对象格式的长度）
  const check = cond => { if (!cond) throw new SchemaError('verdict-identity/v1 结构不合法'); };
  const str = v => typeof v === 'string';
  const isRule = v => isRepoRelativePath(v.endsWith('/') ? v.slice(0, -1) : v); // 规则=精确路径或以 / 结尾的目录前缀
  const isLabel = v => !/\s/.test(v) && isRepoRelativePath(v); // worktree 标签：目录名或分支名，不写绝对路径
  return function validate(spec, v) {
    switch (spec.k) {
      case 'oid': check(str(v) && OID_RE.test(v)); oidLen = oidLen || v.length; check(v.length === oidLen); return;
      case 'sha256': check(str(v) && SHA256_RE.test(v)); return;
      case 'evidence': check(str(v) && (v === 'withheld' || SHA256_RE.test(v))); return; // transient evidence 的身份只在 sha256 与 withheld 之间取值
      case 'enum': check(spec.values.includes(v)); return;
      case 'bool': check(v === 'true' || v === 'false'); return;
      case 'path': check(str(v) && isRepoRelativePath(v)); return;
      case 'specPath': check(str(v) && isRepoRelativePath(v) && v.startsWith('docs/specs/')); return;
      case 'ticketPath': check(str(v) && isRepoRelativePath(v) && v.startsWith('docs/tickets/')); return;
      case 'rule': check(str(v) && v !== '/' && isRule(v)); return;
      case 'label': check(str(v) && isLabel(v)); return;
      case 'token': check(str(v) && TOKEN_RE.test(v)); return;
      case 'host': check(str(v) && /^[a-z0-9.[\]-]*$/.test(v)); return;
      case 'repoPath': check(str(v) && (v === 'redacted' || isRepoRelativePath(v))); return;
      case 'ref': check(str(v) && BRANCH_RE.test(v)); return;
      case 'list': check(Array.isArray(v)); for (const item of v) validate(spec.item, item); return;
      case 'obj':
        check(isPlainObject(v));
        for (const k of Object.keys(v)) { check(Object.hasOwn(spec.props, k)); validate(spec.props[k], v[k]); }
        for (const k of Object.keys(spec.props)) if (!spec.opt.includes(k)) check(Object.hasOwn(v, k));
        return;
      default: throw new Error(`未知字段规格 ${spec.k}`);
    }
  };
}

const readSetFailure = type => (familyOf(type) === 'static' ? ['UNVERIFIABLE-ARTIFACT-MISMATCH', 'inputs-inconsistent'] : ['UNVERIFIABLE-SCHEMA', 'read-set-unknown']);
function fixedInputsListed(type, doc) { // spec、ticket、harness.config.md 是每类 verdict 的固定输入，必须列入 inputs.data（§5.2）
  const listed = new Set(doc.inputs.data.map(d => d.path));
  if (![...listed].some(p => p.startsWith('docs/specs/')) || ![...listed].some(p => p.startsWith('docs/tickets/')) || !listed.has('harness.config.md')) return false;
  if (familyOf(type) === 'static') return listed.has(doc['artifact-identity']['spec-path']);
  if (type === 'pre-merge') return listed.has(doc['input-identity'].ticket.path) && listed.has(doc['input-identity'].config.path);
  return true;
}

export function parseVerdictIdentity(yaml) { // 身份块 yaml → { ok: true, type, identity } 或 { ok: false, status, detail }
  if (typeof yaml !== 'string') throw new TypeError('parseVerdictIdentity：yaml 须为字符串');
  const fail = (status, detail = null) => ({ ok: false, status, detail });
  let doc;
  try { doc = parseYamlDocument(yaml); } catch (e) { if (e instanceof YamlError) return fail('UNVERIFIABLE-SCHEMA'); throw e; }
  if (!isPlainObject(doc) || doc.schema !== 'verdict-identity/v1') return fail('UNVERIFIABLE-SCHEMA'); // 版本未知
  const type = doc['verdict-type'];
  if (!VERDICT_TYPES.includes(type)) return fail('UNVERIFIABLE-SCHEMA');
  try { makeValidator()(identitySpec(type), doc); } catch (e) { if (e instanceof SchemaError) return fail('UNVERIFIABLE-SCHEMA'); throw e; }
  const shape = cond => { if (!cond) throw new SchemaError('verdict-identity/v1 字段不变量不成立'); };
  try {
    if (type === 'merge-result') shape(doc.subject.parents.length === 2);
    for (const e of doc['transient-evidence'] ?? []) { // 脱敏摘要与受控引用只在 identity 为 withheld 时可选
      shape(e.identity === 'withheld' || (!Object.hasOwn(e, 'redacted-summary-sha256') && !Object.hasOwn(e, 'secure-reference')));
    }
  } catch (e) { if (e instanceof SchemaError) return fail('UNVERIFIABLE-SCHEMA'); throw e; }
  const art = familyOf(type) === 'static' ? doc['artifact-identity'] : null;
  if (art) {
    if (!isOid(art.base) || !isOid(art.head)) return fail('UNVERIFIABLE-ARTIFACT-MISMATCH', 'dispatch-identity-not-durable'); // 不推测 base 或 head
    if (art['inputs-received'] === undefined) return fail(...readSetFailure(type));
  }
  if (doc.inputs.data === undefined || !fixedInputsListed(type, doc)) return fail(...readSetFailure(type));
  return { ok: true, type, identity: doc };
}

// ── 动态类生成时状态（§5.4、§7.1）：锚点只在专用 feat worktree 内取；不看、不豁免任何其它检出的状态 ─────
const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const sameBytes = (a, b) => (a === null || b === null ? a === b : a.equals(b));
function statusEntries(cwd) { // git --no-optional-locks status --porcelain=v1 -z --untracked-files=all，按原始字节解析
  const recs = splitNulRecords(gitBytes(cwd, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all']));
  const out = [];
  for (let i = 0; i < recs.length; i++) {
    const xy = recs[i].subarray(0, 2).toString('ascii');
    const renamed = xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C';
    out.push({ xy, path: recs[i].subarray(3), orig: renamed ? recs[++i] : null }); // 改名/复制条目的下一个 NUL 记录是原路径
  }
  return out;
}
const undeclared = (entries, rules) => entries.filter(e => !rules(e.path)); // 未声明的 tracked 或 untracked 变化

export function beginDynamicRun({ repo, branch, declaredGeneratedOutput = [] } = {}) { // 验证开始前调用；返回值交给 endDynamicRun
  if (typeof repo !== 'string' || typeof branch !== 'string' || !BRANCH_RE.test(branch)) throw new TypeError('beginDynamicRun：repo 须为路径字符串，branch 须为 refs/heads/feat/<slug>');
  const rules = ruleMatcher(declaredGeneratedOutput);
  const head = gitText(repo, ['rev-parse', 'HEAD']);
  const branchOid = tryText(repo, ['rev-parse', '-q', '--verify', branch]);
  const start = statusEntries(repo);
  const anchors = { repo, branch, rules, head, branchOid, start };
  // 顺序 1：运行点不合规——须在链接 worktree（git-dir 与 common-dir 不同）内，且 HEAD 附着于身份记录的 feat 分支
  const linked = !samePath(gitText(repo, ['rev-parse', '--path-format=absolute', '--git-dir']), gitText(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']));
  if (!linked || tryText(repo, ['symbolic-ref', '-q', 'HEAD']) !== branch) return { state: 'UNVERIFIABLE-DIRTY', detail: 'run-location', start: anchors };
  // 顺序 2：开始时有未声明的 tracked 或 untracked 变化
  if (undeclared(start, rules).length > 0) return { state: 'UNVERIFIABLE-DIRTY', detail: 'dirty-at-start', start: anchors };
  return { state: 'SANDWICH-OK', detail: null, start: anchors };
}

export function endDynamicRun(begin) { // 验证结束后调用；顺序 3–5
  if (begin.state !== 'SANDWICH-OK') return { state: begin.state, detail: begin.detail }; // 开始时已不完整：保持
  const { repo, branch, rules, head, branchOid, start } = begin.start;
  // 顺序 3：运行中 HEAD 或分支 ref 移动
  if (gitText(repo, ['rev-parse', 'HEAD']) !== head || tryText(repo, ['rev-parse', '-q', '--verify', branch]) !== branchOid) return { state: 'HEAD-MOVED-DURING-RUN', detail: null };
  // 顺序 4：结束快照与开始快照不同（已声明的 generated-output 清理或登记后仍不同）
  const before = undeclared(start, rules), after = undeclared(statusEntries(repo), rules);
  if (after.length !== before.length || after.some((e, i) => e.xy !== before[i].xy || !sameBytes(e.path, before[i].path) || !sameBytes(e.orig, before[i].orig))) return { state: 'MUTATED-DURING-RUN', detail: null };
  return { state: 'SANDWICH-OK', detail: null }; // 顺序 5
}

// ── artifact 四步（§5.13）────────────────────────────────────────────────────
function readArtifact(cwd, tip, relPath) { // 已提交：当前候选 tip 上的入库 blob；未提交：落盘字节；都没有 → null
  const blob = tryText(cwd, ['rev-parse', '-q', '--verify', `${tip}:${relPath}`]);
  if (blob !== null) return gitBytes(cwd, ['cat-file', 'blob', blob]);
  return readFileOrNull(join(cwd, relPath));
}
function splitLines(bytes) {
  const out = [];
  let start = 0;
  for (let i = 0; i <= bytes.length; i++) {
    if (i === bytes.length || bytes[i] === LF[0]) { out.push(bytes.subarray(start, i)); start = i + 1; }
  }
  return out;
}
function artifactHeaderAnchor(bytes) { // artifact 头部注释行里的锚点：# base: <oid> 与 # head: <oid>（须在首个非注释行之前）
  let base = null, head = null;
  for (const line of splitLines(bytes)) {
    const m = /^# (base|head): ([0-9a-f]{40}|[0-9a-f]{64})(?:\s|$)/.exec(line.toString('utf8'));
    if (m) { if (m[1] === 'base') base = m[2]; else head = m[2]; continue; }
    if (!line.subarray(0, 1).equals(ascii('#'))) break;
  }
  return base !== null && head !== null ? { base, head } : null;
}
function readQuoted(buf) { // 以 " 开头的 C-quote 路径 → [路径字节, 闭合引号之后的字节]
  const out = [];
  for (let i = 1; i < buf.length; i++) {
    const c = buf[i];
    if (c === 0x22) return [Buffer.from(out), buf.subarray(i + 1)];
    if (c !== 0x5c) { out.push(c); continue; }
    const e = buf[++i];
    if (e === undefined) break;
    if (e >= 0x30 && e <= 0x37) { // 最多三位八进制
      let v = 0, n = 0;
      for (i--; n < 3 && buf[i + 1] >= 0x30 && buf[i + 1] <= 0x37; n++) v = v * 8 + (buf[++i] - 0x30);
      out.push(v & 0xff);
    } else if (e === 0x6e) out.push(0x0a);
    else if (e === 0x74) out.push(0x09);
    else if (e === 0x72) out.push(0x0d);
    else if (e === 0x61) out.push(0x07);
    else if (e === 0x62) out.push(0x08);
    else if (e === 0x66) out.push(0x0c);
    else if (e === 0x76) out.push(0x0b);
    else if (e === 0x5c || e === 0x22) out.push(e);
    else throw new Error('patch 头的 C-quote 转义不可解析');
  }
  throw new Error('patch 头的引号未闭合');
}
const unquotePath = buf => (buf.length > 0 && buf[0] === 0x22 ? readQuoted(buf)[0] : buf);
const B_SEP = Buffer.from(' b/');
const A_PREFIX = Buffer.from('a/'), B_PREFIX = Buffer.from('b/');
function diffGitPaths(rest) { // 「diff --git 」之后的路径对（已去掉 a/ 与 b/ 前缀）
  if (rest[0] === 0x22) { // 两个加引号的路径："a/X" "b/Y"（非 ASCII、引号、控制字符等）
    const [a, afterA] = readQuoted(rest);
    const [b] = readQuoted(afterA.subarray(1));
    return [a.subarray(2), b.subarray(2)];
  }
  for (let k = rest.indexOf(B_SEP); k >= 0; k = rest.indexOf(B_SEP, k + 1)) { // 未改名：两侧路径相同（含空格时唯一可靠的切分）
    const left = rest.subarray(0, k), right = rest.subarray(k + 1);
    if (left.subarray(0, 2).equals(A_PREFIX) && right.subarray(0, 2).equals(B_PREFIX) && left.subarray(2).equals(right.subarray(2))) return [left.subarray(2), right.subarray(2)];
  }
  const k = rest.lastIndexOf(B_SEP); // 改名且未加引号：以最后一个 " b/" 为界
  return k < 0 ? [rest.subarray(2)] : [rest.subarray(2, k), rest.subarray(k + 3)];
}
function artifactChangeTable(bytes) { // patch 正文的文件级变更表：路径 → 'A' | 'D' | 'other'
  const table = new Map();
  const put = (path, cls) => table.set(path.toString('latin1'), cls);
  let current = null; // 当前文件节涉及的路径
  for (const line of splitLines(bytes)) {
    const head = line.toString('latin1');
    if (head.startsWith('diff --git ')) { current = diffGitPaths(line.subarray(11)); current.forEach(p => put(p, 'other')); continue; }
    if (current === null) continue; // 正文行都以空格、+、- 或 \ 开头，不会与这些头部行混淆
    if (head.startsWith('new file mode ')) put(current[0], 'A');
    else if (head.startsWith('deleted file mode ')) put(current[0], 'D');
    else if (head.startsWith('rename from ')) put(unquotePath(line.subarray(12)), 'other');
    else if (head.startsWith('rename to ')) put(unquotePath(line.subarray(10)), 'other');
  }
  return table;
}
const changeClass = status => (status === 'A' ? 'A' : status === 'D' ? 'D' : 'other');
function sameChangeTable(bodyTable, entries) { // 由锚点重算的变更表与 artifact 正文一致
  const recomputed = new Map(entries.map(e => [e.path.toString('latin1'), changeClass(e.status)]));
  return recomputed.size === bodyTable.size && [...recomputed].every(([path, cls]) => bodyTable.get(path) === cls);
}

function artifactSteps(cwd, identity, dispatchInputs, candidateTip) { // 第 1–4 步；返回首个不成立项的 detail（null=四步全成立）
  const art = identity['artifact-identity'];
  let detail = null;
  const bytes = readArtifact(cwd, candidateTip, art['artifact-path']); // 第 1 步：artifact 自身未变
  if (bytes === null) detail = 'missing';
  else if (sha256Hex(bytes) !== art['artifact-sha256']) detail = 'sha256-changed';
  if (detail === null) { // 第 2 步：声明的 base、head 可解析；anchor-source=artifact-header 时锚点须能从 artifact 头部解析
    let anchor = { base: art.base, head: art.head }; // report-identity-block：锚点=身份块自述的 base、head
    if (art['anchor-source'] === 'artifact-header') {
      anchor = artifactHeaderAnchor(bytes);
      if (anchor === null) detail = 'anchor-unresolvable';
      else if (anchor.base !== art.base || anchor.head !== art.head) detail = 'content-mismatch'; // 头部锚点与声明不是同一对 base、head
    }
    if (detail === null && !(objectIs(cwd, anchor.base, 'commit') && objectIs(cwd, anchor.head, 'commit'))) detail = 'anchor-unresolvable';
  }
  if (detail === null) { // 第 3 步：由锚点重算的变更表与 artifact 正文一致
    try { detail = sameChangeTable(artifactChangeTable(bytes), diffEntries(cwd, art.base, art.head)) ? null : 'content-mismatch'; } catch { detail = 'content-mismatch'; }
  }
  if (detail === null && tryText(cwd, ['rev-parse', '-q', '--verify', `${art.head}:${art['spec-path']}`]) !== art['spec-blob']) detail = 'inputs-inconsistent'; // 第 4 步：spec blob 可解析且等于声明 head 上的 spec blob
  if (detail === null && !dispatchInputs.every(path => art['inputs-received'].includes(path))) detail = 'inputs-inconsistent'; // 第 4 步：inputs-received 取派发清单与报告自述的并集，须覆盖派发清单
  return detail; // 诊断只有这四步（§5.13；r3 裁决一删除了第 5 步）
}

// ── 诊断（§7.2）：按行序求值，首个不通过项决定状态；不适用的行跳过 ───────────────
const result = (status, detail = null, flags = []) => ({ status, detail, flags });
const RELEVANT_SETS = new Set(SET_ORDER); // 相关集合=参与摘要的四个；evidence-only 与已声明的 generated-output 不改判
const RELEVANT_STALE = [['code', 'STALE-CODE'], ['test', 'STALE-TESTS'], ['input-data', 'STALE-INPUT-DATA'], ['delivered-output', 'STALE-DELIVERED-OUTPUT']];
const PREMERGE_STALE = new Map([['candidate', 'STALE-CANDIDATE-ADVANCED'], ['main', 'STALE-MAIN-ADVANCED'], ['tool', 'STALE-PREMERGE-TOOL'], ['input', 'STALE-PREMERGE-INPUT']]);
const MERGE_RESULT_ITEMS = ['main-tip', 'candidate-head', 'merge-tree', 'parents'];
const sameDigests = (a, b) => KINDS.every(kind => SET_ORDER.every(S => a[kind][S] === b[kind][S]));

function classifierOf(type, identity) { // 由身份块的清单构造 §5.2 的归类器
  const isStatic = familyOf(type) === 'static';
  const inp = identity.inputs;
  return makePathClassifier({
    read: inp.data.map(d => d.path).concat(isStatic ? identity['artifact-identity']['inputs-received'] : []), // 读取记录因类型而异
    generatedInput: inp.generated.map(g => g.path),
    deliveredOutput: inp['delivered-output'].map(d => d.path),
    evidenceOnly: inp['evidence-only'].map(d => d.path),
    generatedOutputRules: isStatic ? [] : identity['run-integrity']['declared-generated-output'],
    artifactPath: isStatic ? identity['artifact-identity']['artifact-path'] : null,
  });
}
function generatedInputChanged(cwd, tip, entry) { // 已入仓的按当前候选 tip 上的 blob 比；未入仓的按落盘字节的 sha256 比；消失同样算变了
  const blob = tryText(cwd, ['rev-parse', '-q', '--verify', `${tip}:${entry.path}`]);
  if (entry.blob !== undefined && blob !== entry.blob) return true;
  if (entry.sha256 === undefined) return false;
  const bytes = blob !== null ? gitBytes(cwd, ['cat-file', 'blob', blob]) : readFileOrNull(join(cwd, entry.path));
  return bytes === null || sha256Hex(bytes) !== entry.sha256;
}
function mergeResultItems(cwd, mergeCommit) { // 当前的 merge-result 身份四项：由合并提交与 refs/heads/main 推出
  const parents = gitText(cwd, ['rev-list', '--parents', '-n', '1', mergeCommit]).split(' ').slice(1);
  if (parents.length !== 2) throw new TypeError('mergeCommit 须是双 parent 的合并提交');
  const mainTip = tryText(cwd, ['rev-parse', '-q', '--verify', 'refs/heads/main']);
  const mainSide = parents.includes(mainTip) ? mainTip : parents[0]; // 试合并：main 尚未前进，main tip 是其中一个 parent；已落地：第一 parent 为主干侧
  return { 'main-tip': mainSide, 'candidate-head': parents.find(p => p !== mainSide) ?? parents[1], 'merge-tree': gitText(cwd, ['rev-parse', `${mergeCommit}^{tree}`]), parents };
}

export function diagnoseIdentity({ repo, type, identity, dispatchInputs = null, liveMerge = true, mergeCommit = null, preMerge = null } = {}) {
  if (typeof repo !== 'string' || !VERDICT_TYPES.includes(type) || !isPlainObject(identity)) throw new TypeError('diagnoseIdentity：须提供 repo、type 与已解析的 identity');
  const family = familyOf(type);
  if (type === 'pre-merge') { // §7.2 行 3 的工具钉住与行 7 的四个 STALE-PREMERGE-* 由 T5 接线；核心不得在缺钩子时给出结论
    if (preMerge === null || typeof preMerge.toolUnpinned !== 'function' || typeof preMerge.firstChangedInput !== 'function') throw new TypeError('diagnoseIdentity：pre-merge 须经 preMerge = { toolUnpinned(), firstChangedInput() } 接线 §7.2 行 3 与行 7');
  } else if (preMerge !== null) throw new TypeError('diagnoseIdentity：preMerge 钩子只用于 pre-merge');
  if (family === 'static' && !Array.isArray(dispatchInputs)) throw new TypeError('diagnoseIdentity：静态类须提供 dispatchInputs（派发清单）');
  if (family === 'merge-result' && !isOid(mergeCommit)) throw new TypeError('diagnoseIdentity：merge-result 须提供 mergeCommit（试合并提交或实际合并提交）');

  const subj = identity.subject;
  const art = family === 'static' ? identity['artifact-identity'] : null;
  const recordedHead = subj['candidate-head']; // 记录的 head＝派发时的候选 tip；静态类同样如此（票 premerge-explicit-spec-static-anchor）：声明 head（artifact-identity.head）只用于行 4 的 artifact 四步
  // 行 1：生成时状态不是 SANDWICH-OK（动态类、pre-merge）
  if (family !== 'static' && identity['run-integrity']['generation-state'] !== 'SANDWICH-OK') return result('UNVERIFIABLE-RUN-INTEGRITY');
  // 行 1：记录的 head、main tip、合并树、parent 任一不可解析
  const mustResolve = [[recordedHead, 'commit'], [subj['main-tip'], 'commit']];
  if (art) mustResolve.push([art.head, 'commit']); // 静态类的声明 head 仍须可解析（fail-closed）
  if (family === 'merge-result') mustResolve.push([subj['merge-tree'], 'tree'], ...subj.parents.map(p => [p, 'commit']));
  if (mustResolve.some(([oid, kind]) => !objectIs(repo, oid, kind))) return result('UNVERIFIABLE-COMMIT-MISSING');
  // 行 1：活合并消费时，记录的分支 ref 不存在
  const branchOid = tryText(repo, ['rev-parse', '-q', '--verify', subj.branch]);
  if (liveMerge && branchOid === null) return result('UNVERIFIABLE-REF-MISSING');
  const candidateTip = branchOid ?? recordedHead; // 非活合并消费而分支已不在：视为候选未前进
  const classify = classifierOf(type, identity);
  if (family === 'dynamic') { // 行 1：由记录的 base、head 重算的摘要与记录不符
    try {
      if (!sameDigests(computeVerdictDigests({ repo, base: subj.base, head: recordedHead, classifier: classify }).sets, identity.digests)) return result('UNVERIFIABLE-IDENTITY-MISMATCH');
    } catch { /* 记录的 base 不可解析时无法重算：由行 2 的 BASE-MISSING 报告 */ }
  }
  // 行 2：§5.5 对记录值的核验
  if (!objectIs(repo, subj.base, 'commit')) return result('UNVERIFIABLE-BASE-MISSING');
  const recordedBases = mergeBases(repo, recordedHead, subj['main-tip']);
  if (recordedBases.length !== 1 || recordedBases[0] !== subj.base) return result('UNVERIFIABLE-BASE-AMBIGUOUS');
  // 行 3：消费了没有耐久身份的生成输入；pre-merge 工具钉住（T5 接线）
  if (identity.inputs.generated.some(g => g.sha256 === undefined && g.blob === undefined)) return result('UNVERIFIABLE-GENERATED-UNPINNED');
  if (type === 'pre-merge' && preMerge.toolUnpinned()) return result('UNVERIFIABLE-PREMERGE-TOOL-UNPINNED');
  // 行 4：静态类 artifact 第 1–4 步
  if (art) {
    const detail = artifactSteps(repo, identity, dispatchInputs, candidateTip);
    if (detail !== null) return result('UNVERIFIABLE-ARTIFACT-MISMATCH', detail);
  }
  if (family === 'merge-result') { // merge-result 只走行 1–3 与行 11（§7.2 L539）：身份四项不变为 FRESH，否则为 STALE
    const current = mergeResultItems(repo, mergeCommit);
    const unchanged = MERGE_RESULT_ITEMS.every(k => JSON.stringify(current[k]) === JSON.stringify(subj[k]));
    // 四项（main tip、候选 head、合并树 OID、双 parent）任一与记录不符 → 字面量 STALE，不带后缀（§12.2 S49）。
    // 封闭状态清单（§7.2 L545）未列该 merge-result 专用的族级取值，按 spec 两处字面取值实现：
    // 不映射到任何既有 STALE-* 具名状态，也不新增具名状态
    return unchanged ? result('FRESH') : result('STALE');
  }
  const mainTip = tryText(repo, ['rev-parse', '-q', '--verify', 'refs/heads/main']);
  if (mainTip === null) throw new Error('refs/heads/main 不存在');
  // 行 5：记录的 head 不是当前候选 tip 的祖先或等于它（活候选）
  if (liveMerge && !isAncestorOrEqual(repo, recordedHead, candidateTip)) return result('STALE-HEAD-REWRITTEN');
  // 行 6：当前候选 tip 与当前 main tip 的 merge-base 不等于记录的 base（非 pre-merge）
  if (type !== 'pre-merge') {
    const current = mergeBases(repo, candidateTip, mainTip);
    if (current.length !== 1 || current[0] !== subj.base) return result('STALE-BASE-CHANGED');
  }
  if (type === 'pre-merge') { // 行 7：§5.11 输入全集任一变化（T5 接线）。安全网：钩子未报而 ref 已变时，核心也不让 pre-merge 落 FRESH
    const first = preMerge.firstChangedInput();
    if (first !== null && !PREMERGE_STALE.has(first)) throw new TypeError('firstChangedInput 须返回 null 或 candidate、main、tool、input 之一');
    const stale = PREMERGE_STALE.get(first) ?? (candidateTip !== recordedHead ? 'STALE-CANDIDATE-ADVANCED' : mainTip !== subj['main-tip'] ? 'STALE-MAIN-ADVANCED' : null);
    return stale ? result(stale) : result('FRESH'); // pre-merge 的终态只有 FRESH 或某个 STALE-*：没有行 12，没有不相交豁免
  }
  // 行 8：候选 tip 前进，增量触及相关集合，按此顺序取首个
  if (candidateTip !== recordedHead) {
    const touched = new Set(diffEntries(repo, recordedHead, candidateTip).map(e => classify(e.path)));
    for (const [S, status] of RELEVANT_STALE) if (touched.has(S)) return result(status);
  }
  // 行 9：生成输入的身份变了
  if (identity.inputs.generated.some(g => generatedInputChanged(repo, candidateTip, g))) return result('STALE-GENERATED-INPUT');
  // 行 11：候选未前进（或只有不相关增量），且 main tip 等于记录值
  if (mainTip === subj['main-tip']) return result('FRESH');
  // 行 10：main 前进且相关范围相交或无法逐路径枚举（按相交处理）
  const mainIncrement = (() => { try { return diffEntries(repo, subj['main-tip'], mainTip); } catch { return null; } })();
  const relevant = new Set(identity.inputs.data.map(d => d.path).filter(path => classify(Buffer.from(path, 'utf8')) === 'input-data')); // input-data 路径
  for (const e of diffEntries(repo, subj.base, recordedHead)) if (RELEVANT_SETS.has(classify(e.path))) relevant.add(e.path.toString('latin1')); // 候选增量中的相关路径
  if (mainIncrement === null || mainIncrement.some(e => relevant.has(e.path.toString('latin1')))) return result('STALE-MAIN-OVERLAP');
  // 行 12：候选同上；main 前进且不相交
  return result('FRESH-FEATURE-SNAPSHOT', null, ['MERGE-RESULT-UNVERIFIED']);
}

export function diagnoseVerdict({ repo, report, dispatchInputs = null, liveMerge = true, mergeCommit = null, preMerge = null } = {}) {
  if (typeof repo !== 'string' || typeof report !== 'string') throw new TypeError('diagnoseVerdict：repo 与 report 须为字符串');
  const yaml = findIdentityBlock(report); // 行 1：工件没有身份块
  if (yaml === null) return result('UNVERIFIABLE-NO-IDENTITY');
  const parsed = parseVerdictIdentity(yaml); // 行 1：身份块不可解析或版本未知，以及按类型的读取记录与耐久 dispatch identity 规则
  if (!parsed.ok) return result(parsed.status, parsed.detail);
  return diagnoseIdentity({ repo, type: parsed.type, identity: parsed.identity, dispatchInputs, liveMerge, mergeCommit, preMerge });
}

// ── 封闭导出（票 external-consumer-harness-compatibility；spec external-consumer-harness-compatibility r3 §5.7）：身份 CLI 只包装这四个既有助手——全部原样导出，零逻辑变更 ──
// （只加一条 export 声明，四个函数的定义一字未动）
export { ruleMatcher, readArtifact, artifactHeaderAnchor, mergeBases };

