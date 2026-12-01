// verdict-identity.mjs — Verdict 身份块的最小生产 CLI（票 external-consumer-harness-compatibility；spec external-consumer-harness-compatibility r3 §5.7、§5.8）
// 用法（命令形状固定；未知选项、重复单值选项或缺项＝用法错误）：
//   node verdict-identity.mjs static --type code-review|tests-review --slug <slug> [--repo <consumer>] --artifact <rel> --spec <rel>
//        --base <oid> --head <oid> --anchor-source artifact-header|report-identity-block --received <rel>… [声明选项…]
//   node verdict-identity.mjs begin --type qa|red-team --slug <slug> [--repo <consumer>] [--spec <rel>] --state <TEMP-file> [声明选项…]
//   node verdict-identity.mjs end --type qa|red-team --slug <slug> [--repo <consumer>] --state <TEMP-file>
//   声明选项（可重复）：--data <rel>、--generated <rel>、--evidence-only <rel>、--delivered-output <rel>；begin 另收 --generated-output <rel-or-prefix/>。
//   static 必须至少给出一个 --received；end 不接受声明选项，全部从 begin 快照恢复。
// 性质与边界：
//   - 只包装既有纯函数，不重写任何算法：摘要与路径归类、动态状态机、身份 schema 与 YAML 序列化取自 verdict-identity-core.mjs，
//     声明输入身份取自 verdict-workspace-identity.mjs（T5）。
//   - 所有 git 对象与文件输入都来自 consumer repository（--repo，缺省 cwd 的 git 顶层）；不读取或记录 Harness repository 的状态；
//     不写项目仓、不改报告。--state 必须是 realpath(os.tmpdir()) 下的显式新文件路径，父目录已存在，不在 consumer 任一工作树内。
//   - 除 --repo 与 --state 外，路径入参都须通过核心模块身份 schema 的仓内相对路径校验；不读取被判非法的路径。
//   - static：报告自身（artifact）可以尚未提交；实际读取的耐久输入（--data，连同必列的 spec、docs/tickets/<slug>.md、harness.config.md）
//     必须在候选提交树上有 blob 且声明输入条件全过。begin：先跑动态状态机，再按 r3 §5.8 顺序校验声明输入；都成立才写状态文件。
//   - end：成功读取快照后立即删除（单次消费），先回填快照记录的 begin state，再调 endDynamicRun。
//   - 输出：static 与 state 为 SANDWICH-OK 的 end 成功时 stdout 恰为一个 ```yaml 围栏身份块（输出前经 parseVerdictIdentity 自检）；
//     begin 成功只写状态文件，stdout 为空。
// 退出码（非 0 时 stdout 为空、stderr 为单行 verdict-identity: <封闭原因>，不附带异常原文或路径）：
//   0 出块成功或 begin 状态保存成功；1 封闭否定结论；2 用法、类型／路径形状、--received 缺项、状态路径不合法或目标已存在；3 检查器自身异常。
// 封闭原因词表（不得追加）：input-unavailable、declared-input-unpinned、artifact-unavailable、artifact-anchor-mismatch、subject-unresolvable、
//   base-ambiguous、branch-head-mismatch、received-input-missing、snapshot-unavailable、snapshot-invalid、snapshot-binding-mismatch、run-location、
//   dirty-at-start、head-moved-during-run、mutated-during-run、usage、invalid-path、state-path-outside-temp、state-inside-consumer、state-exists、checker-error。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import * as core from './verdict-identity-core.mjs';
import { declaredInputIdentity, declaredInputState } from './verdict-workspace-identity.mjs';

const SCHEMA_ID = 'verdict-identity/v1', START_SCHEMA_ID = 'verdict-identity-dynamic-start/v1';
const MAIN_REF = 'refs/heads/main';
const OID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, SHA256_RE = /^[0-9a-f]{64}$/, HEX_RE = /^[0-9a-f]+$/;
const GENERATION_STATES = ['SANDWICH-OK', 'UNVERIFIABLE-DIRTY', 'MUTATED-DURING-RUN', 'HEAD-MOVED-DURING-RUN'];
const START_DETAILS = ['run-location', 'dirty-at-start'];
const COMMON = ['type', 'slug', 'repo'];
const SINGLE = ['type', 'slug', 'repo', 'artifact', 'spec', 'base', 'head', 'anchor-source', 'state'];
const REPEAT = ['received', 'data', 'generated', 'evidence-only', 'delivered-output', 'generated-output'];
const MODES = { // 每个模式接受的单值与可重复选项、必填的单值选项、允许的 verdict 类型
  static: { types: ['code-review', 'tests-review'], single: ['artifact', 'spec', 'base', 'head', 'anchor-source'], required: ['artifact', 'spec', 'base', 'head', 'anchor-source'], repeat: ['received', 'data', 'generated', 'evidence-only', 'delivered-output'] },
  begin: { types: ['qa', 'red-team'], single: ['state', 'spec'], required: ['state'], repeat: ['data', 'generated', 'evidence-only', 'delivered-output', 'generated-output'] },
  end: { types: ['qa', 'red-team'], single: ['state'], required: ['state'], repeat: [] },
};

class Closed extends Error { // 封闭结论：message 就是词表里的一个原因，code 是退出码
  constructor(reason, code) { super(reason); this.code = code; }
}
const usage = () => new Closed('usage', 2);
const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex');

// ── git 通道（只读查询；无 shell、数组传参；git 的 stderr 不进任何输出）──────────────────────────
function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  return { status: r.status, out: r.stdout.toString('utf8').trim(), warned: r.stderr.length > 0 };
}
const refOid = (repo, ref) => { const r = git(repo, ['rev-parse', '-q', '--verify', ref]); return r.status === 0 && !r.warned && OID_RE.test(r.out) ? r.out : null; }; // 不存在或 broken → null
const blobAt = (repo, rev, path) => { const r = git(repo, ['rev-parse', '-q', '--verify', `${rev}:${path}`]); return r.status === 0 && !r.warned && OID_RE.test(r.out) ? r.out : null; };
function uniqueBase(repo, head, mainTip) { // 声明／开始的 head 与 main tip 的唯一 merge-base；零个或多个都拒绝
  const bases = core.mergeBases(repo, head, mainTip);
  if (bases.length !== 1) throw new Closed('base-ambiguous', 1);
  return bases[0];
}
function consumerRoot(repo) { // --repo 缺省 cwd；再取 git 顶层。不是 git 工作树 → input-unavailable
  const r = git(repo ?? process.cwd(), ['rev-parse', '--show-toplevel']);
  if (r.status !== 0 || r.warned || r.out === '') throw new Closed('input-unavailable', 1);
  return r.out;
}

// ── 仓内相对路径：判据只有一份——核心模块身份 schema 的 path 规格 ─────────────────────────────────
// r3 §5.7 的封闭导出清单不含该判据本身，所以这里把待判路径放进一份其余字段都合法的最小静态身份块，交给 parseVerdictIdentity 判定，
// 不复制规则文本。块由核心模块的 emitYamlLines 序列化，任何字符串都能安全落入。
const ZERO40 = '0'.repeat(40), ZERO64 = '0'.repeat(64);
const DIGEST_ZEROS = { code: ZERO64, test: ZERO64, 'input-data': ZERO64, 'delivered-output': ZERO64 };
const dataZero = path => ({ path, blob: ZERO40, attributes: [] });
function pathProbe(path) {
  return core.emitYamlLines({
    schema: SCHEMA_ID, 'verdict-type': 'code-review', scope: 'FEATURE-SNAPSHOT',
    subject: { 'candidate-head': ZERO40, branch: 'refs/heads/feat/probe', base: ZERO40, 'main-tip': ZERO40 },
    'artifact-identity': { 'artifact-path': path, 'artifact-sha256': ZERO64, base: ZERO40, head: ZERO40, 'spec-path': 'docs/specs/probe.md', 'spec-blob': ZERO40, 'anchor-source': 'report-identity-block', 'inputs-received': [path] },
    inputs: { data: [dataZero('docs/specs/probe.md'), dataZero('docs/tickets/probe.md'), dataZero('harness.config.md')], generated: [], 'evidence-only': [], 'delivered-output': [] },
    digests: { 'path-set': DIGEST_ZEROS, tree: DIGEST_ZEROS, patch: DIGEST_ZEROS },
  }, '').join('\n');
}
const isConsumerPath = path => typeof path === 'string' && core.parseVerdictIdentity(pathProbe(path)).ok;
const isRule = rule => rule !== '/' && isConsumerPath(rule.endsWith('/') ? rule.slice(0, -1) : rule); // 规则＝精确路径或以 / 结尾的目录前缀
function selfCheck() { // 判据探针自检：连合法路径都拒绝（或连非法路径都接受）时是检查器自身异常，不得继续
  if (!isConsumerPath('docs/specs/probe.md') || isConsumerPath('../escape.md') || isConsumerPath('/abs.md') || isConsumerPath('C:/abs.md')) throw new Closed('checker-error', 3);
}

// ── 声明输入（r3 §5.8 拒绝顺序 2–4；判定全部来自 T5 的 declaredInputIdentity／declaredInputState）──────────
function declaredEntry(repo, path) { // → { path, blob, attributes }；不成立时抛封闭否定
  const identity = declaredInputIdentity({ repo, path }); // blob 与逐级 .gitattributes 取自候选提交树（运行检出 HEAD）
  if (identity.blob === null) throw new Closed('declared-input-unpinned', 1); // 2 不在候选提交树，或没有 blob
  try { readFileSync(join(repo, ...path.split('/'))); } catch (e) { if (e.code !== 'ENOENT') throw new Closed('input-unavailable', 1); } // 4 路径不可读（文件不存在不算：归 3）
  if (!declaredInputState({ repo, identity }).ok) throw new Closed('declared-input-unpinned', 1); // 3 工作区字节与记录的 blob 不符，或 filter／working-tree-encoding／逐级 .gitattributes 条件不成立
  return { path, blob: identity.blob, attributes: identity.attributes };
}
function generatedEntry(repo, tip, path) { // 其他 generated：已提交记候选 blob，未提交记落盘字节的 SHA-256；读不到即拒绝
  const bytes = core.readArtifact(repo, tip, path);
  if (bytes === null) throw new Closed('input-unavailable', 1);
  const blob = blobAt(repo, tip, path);
  return { path, sha256: sha256Hex(bytes), ...(blob === null ? {} : { blob }) };
}
function committedEntries(repo, tip, paths) { // evidence-only／delivered-output：每项须存在于候选 tip，记 { path, blob }
  return paths.map(path => { const blob = blobAt(repo, tip, path); if (blob === null) throw new Closed('input-unavailable', 1); return { path, blob }; });
}
/** 必列的 spec、docs/tickets/<slug>.md、harness.config.md 与声明的 --data 合成 inputs.data：按去重后的声明顺序，必列项不在声明里时补在末尾。
 *  static 的 spec 取必填的 --spec；begin 的 spec 取可选的 --spec，未给出时回退约定路径 docs/specs/<slug>.md。 */
const dataPathsOf = ({ slug, single, lists }) => [...new Set([...lists.data, single.spec ?? `docs/specs/${slug}.md`, `docs/tickets/${slug}.md`, 'harness.config.md'])];

// ── 参数解析与用法校验 ────────────────────────────────────────────────────────────────────────────
function parse(argv) { // → { mode, type, slug, repo, single: {名: 值}, lists: {名: [值]} }
  const [mode, ...rest] = argv, spec = Object.hasOwn(MODES, mode) ? MODES[mode] : null;
  if (spec === null) throw usage();
  const common = { type: null, slug: null, repo: null }, single = {}, lists = Object.fromEntries(spec.repeat.map(name => [name, []]));
  for (let i = 0; i < rest.length; i++) {
    const m = /^--([a-z-]+)$/.exec(rest[i]);
    if (m === null || rest[i + 1] === undefined) throw usage(); // 未知形态、非选项记号，或选项缺值
    const name = m[1], value = rest[++i];
    if (COMMON.includes(name)) { if (common[name] !== null) throw usage(); common[name] = value; } // 重复单值选项
    else if (SINGLE.includes(name)) { if (!spec.single.includes(name) || Object.hasOwn(single, name)) throw usage(); single[name] = value; } // 本模式不接受的选项，或重复
    else if (REPEAT.includes(name)) { if (!spec.repeat.includes(name)) throw usage(); lists[name].push(value); }
    else throw usage(); // 未知选项
  }
  return { mode, spec, ...common, single, lists };
}
function checked(argv) { // 用法层面的全部校验：类型、slug、必填项、OID 形状、锚点来源
  const o = parse(argv);
  if (o.spec.types.includes(o.type) === false || o.slug === null || !/^[a-z0-9][a-z0-9-]*$/.test(o.slug) || o.slug.length > 64) throw usage();
  if (o.spec.required.some(name => o.single[name] === undefined)) throw usage();
  if (o.mode === 'static' && (!OID_RE.test(o.single.base) || !OID_RE.test(o.single.head) || !['artifact-header', 'report-identity-block'].includes(o.single['anchor-source']))) throw usage();
  return o;
}

// ── 状态文件路径（--state）：realpath(os.tmpdir()) 下的显式新文件路径，父目录已存在，不在 consumer 任一工作树内 ──────
const fold = p => (process.platform === 'win32' ? p.toLowerCase() : p);
const within = (base, child) => { const rel = relative(fold(base), fold(child)); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); };
function consumerWorktrees(repo) { // git worktree list --porcelain 的全部工作树路径（realpath；目录已不在的跳过）
  const r = git(repo, ['worktree', 'list', '--porcelain']);
  if (r.status !== 0) throw new Closed('state-inside-consumer', 2); // 判定不了是否在 consumer 内：按在 consumer 内处理
  return r.out.split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice('worktree '.length)).map(p => { try { return realpathSync(p); } catch { return null; } }).filter(p => p !== null);
}
function stateFile(repo, state, { mustNotExist }) {
  if (typeof state !== 'string' || state === '' || !isAbsolute(state)) throw new Closed('state-path-outside-temp', 2);
  const abs = resolve(state), parent = dirname(abs);
  let realParent, realTemp;
  try { realParent = realpathSync(parent); realTemp = realpathSync(tmpdir()); } catch { throw new Closed('state-path-outside-temp', 2); } // 父目录须已存在
  if (!within(realTemp, realParent)) throw new Closed('state-path-outside-temp', 2);
  if (consumerWorktrees(repo).some(worktree => within(worktree, realParent))) throw new Closed('state-inside-consumer', 2);
  const file = join(realParent, basename(abs));
  if (mustNotExist && existsSync(file)) throw new Closed('state-exists', 2);
  return file;
}

// ── 三种模式 ─────────────────────────────────────────────────────────────────────────────────────
function checkPaths(paths) { for (const p of paths) if (!isConsumerPath(p)) throw new Closed('invalid-path', 2); }
function inputsOf(repo, tip, o, generatedExtra) { // 声明输入三组：data（r3 §5.8 顺序 2–4）、generated、evidence-only／delivered-output
  const data = dataPathsOf(o).map(path => declaredEntry(repo, path));
  return { data, generated: [...generatedExtra, ...o.lists.generated.map(path => generatedEntry(repo, tip, path))], 'evidence-only': committedEntries(repo, tip, o.lists['evidence-only']), 'delivered-output': committedEntries(repo, tip, o.lists['delivered-output']) };
}
function digestsOf(repo, base, head, o, inputs, extra) {
  return core.computeVerdictDigests({ repo, base, head, classifier: core.makePathClassifier({ read: [...inputs.data.map(d => d.path), ...extra.read], generatedInput: inputs.generated.map(g => g.path), deliveredOutput: o.lists['delivered-output'], evidenceOnly: o.lists['evidence-only'], generatedOutputRules: extra.rules, artifactPath: extra.artifact }) }).sets;
}
function emit(identity, type) { // → ```yaml 围栏块；输出前经 parseVerdictIdentity 自检，未接受则不输出
  const body = core.emitYamlLines(identity, '').join('\n'), parsed = core.parseVerdictIdentity(body);
  if (!parsed.ok || parsed.type !== type) throw new Closed('checker-error', 3);
  return '```yaml\n' + body + '\n```\n';
}
function staticBlock(o, repo) {
  const { single, lists } = o, branch = `refs/heads/feat/${o.slug}`;
  checkPaths([single.artifact, single.spec, ...lists.received, ...lists.data, ...lists.generated, ...lists['evidence-only'], ...lists['delivered-output']]);
  const received = [...new Set(lists.received)].sort(); // static 的 inputs-received 只取显式 --received：去重、排序；不从 --data 或其他声明推导
  if (!received.includes(single.artifact)) throw new Closed('received-input-missing', 2); // 没给 --received，或清单不含 artifact
  const candidate = refOid(repo, branch), mainTip = refOid(repo, MAIN_REF);
  if (candidate === null || mainTip === null) throw new Closed('subject-unresolvable', 1);
  const base = uniqueBase(repo, candidate, mainTip);
  const bytes = core.readArtifact(repo, candidate, single.artifact); // 已提交 blob 或落盘字节：报告自身可以尚未提交
  if (bytes === null) throw new Closed('artifact-unavailable', 1);
  if (single['anchor-source'] === 'artifact-header') { // 只在 artifact-header 时用头部锚点校验显式 base/head
    const anchor = core.artifactHeaderAnchor(bytes);
    if (anchor === null || anchor.base !== single.base || anchor.head !== single.head) throw new Closed('artifact-anchor-mismatch', 1);
  }
  const specBlob = blobAt(repo, single.head, single.spec);
  if (specBlob === null) throw new Closed('input-unavailable', 1);
  const inputs = inputsOf(repo, candidate, o, [{ path: single.artifact, sha256: sha256Hex(bytes) }]); // artifact 必列 { path, sha256 }
  const digests = digestsOf(repo, base, candidate, o, inputs, { read: received, rules: [], artifact: single.artifact });
  return emit({
    schema: SCHEMA_ID, 'verdict-type': o.type, scope: 'FEATURE-SNAPSHOT',
    subject: { 'candidate-head': candidate, branch, base, 'main-tip': mainTip },
    'artifact-identity': { 'artifact-path': single.artifact, 'artifact-sha256': sha256Hex(bytes), base: single.base, head: single.head, 'spec-path': single.spec, 'spec-blob': specBlob, 'anchor-source': single['anchor-source'], 'inputs-received': received },
    inputs, digests,
  }, o.type);
}
function beginRun(o, repo) { // 顺序：动态状态机（r3 §5.8 顺序 1）→ subject 与 base → 声明输入（顺序 2–4）→ 只有都成立才写状态文件
  const { single, lists } = o, branch = `refs/heads/feat/${o.slug}`;
  if (lists['generated-output'].some(rule => !isRule(rule))) throw new Closed('invalid-path', 2);
  checkPaths([...(single.spec === undefined ? [] : [single.spec]), ...lists.data, ...lists.generated, ...lists['evidence-only'], ...lists['delivered-output']]); // 显式 --spec 同样先过仓内相对路径校验
  const file = stateFile(repo, single.state, { mustNotExist: true });
  const run = core.beginDynamicRun({ repo, branch, declaredGeneratedOutput: lists['generated-output'] });
  if (run.state !== 'SANDWICH-OK') throw new Closed(run.detail, 1); // run-location 或 dirty-at-start：不建状态文件
  const { head, branchOid } = run.start;
  if (head !== branchOid) throw new Closed('branch-head-mismatch', 1);
  const mainTip = refOid(repo, MAIN_REF);
  if (mainTip === null) throw new Closed('subject-unresolvable', 1);
  const base = uniqueBase(repo, head, mainTip);
  const inputs = inputsOf(repo, head, o, []);
  const digests = digestsOf(repo, base, head, o, inputs, { read: [], rules: lists['generated-output'], artifact: null });
  const snapshot = { // 不含 repo、绝对路径、原始命令或环境值；状态条目以 hex 保存 path/orig，rules 不序列化函数
    schema: START_SCHEMA_ID, type: o.type, slug: o.slug, branch, head, branchOid, state: run.state, detail: run.detail,
    subject: { 'main-tip': mainTip, base }, inputs, digests, rules: lists['generated-output'],
    start: run.start.start.map(e => ({ xy: e.xy, path: e.path.toString('hex'), orig: e.orig === null ? null : e.orig.toString('hex') })),
  };
  try { writeFileSync(file, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' }); } // 独占创建：目标已存在即失败
  catch { throw new Closed('state-exists', 2); }
  return null;
}
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isOid = v => typeof v === 'string' && OID_RE.test(v), isSha = v => typeof v === 'string' && SHA256_RE.test(v);
function readSnapshot(text, o) { // → 校验过形状与绑定的快照；不是合法的 begin 快照 → snapshot-invalid，与命令行不符 → snapshot-binding-mismatch
  let doc;
  try { doc = JSON.parse(text); } catch { throw new Closed('snapshot-invalid', 1); }
  const bad = cond => { if (!cond) throw new Closed('snapshot-invalid', 1); };
  bad(isPlainObject(doc) && doc.schema === START_SCHEMA_ID && typeof doc.type === 'string' && typeof doc.slug === 'string');
  bad(doc.branch === `refs/heads/feat/${doc.slug}` && isOid(doc.head) && isOid(doc.branchOid) && GENERATION_STATES.includes(doc.state));
  bad(doc.state === 'SANDWICH-OK' ? doc.detail === null : doc.state === 'UNVERIFIABLE-DIRTY' ? START_DETAILS.includes(doc.detail) : doc.detail === null); // 开始时不完整带 run-location／dirty-at-start；运行中移动或变化不带 detail
  bad(isPlainObject(doc.subject) && isOid(doc.subject['main-tip']) && isOid(doc.subject.base));
  const inp = doc.inputs, digestOk = d => isPlainObject(d) && ['path-set', 'tree', 'patch'].every(kind => isPlainObject(d[kind]) && ['code', 'test', 'input-data', 'delivered-output'].every(set => isSha(d[kind][set])));
  bad(digestOk(doc.digests) && isPlainObject(inp) && Array.isArray(inp.data) && Array.isArray(inp.generated) && Array.isArray(inp['evidence-only']) && Array.isArray(inp['delivered-output']));
  const entryOk = (e, keys) => isPlainObject(e) && isConsumerPath(e.path) && keys.every(k => isOid(e[k]));
  bad(inp.data.every(e => entryOk(e, ['blob']) && Array.isArray(e.attributes) && e.attributes.every(a => entryOk(a, ['blob']))));
  bad(inp.generated.every(e => isPlainObject(e) && isConsumerPath(e.path) && isSha(e.sha256) && (e.blob === undefined || isOid(e.blob))));
  bad([...inp['evidence-only'], ...inp['delivered-output']].every(e => entryOk(e, ['blob'])));
  bad(Array.isArray(doc.rules) && doc.rules.every(isRule));
  bad(Array.isArray(doc.start) && doc.start.every(e => isPlainObject(e) && typeof e.xy === 'string' && e.xy.length === 2 && typeof e.path === 'string' && HEX_RE.test(e.path) && (e.orig === null || (typeof e.orig === 'string' && HEX_RE.test(e.orig)))));
  if (doc.type !== o.type || doc.slug !== o.slug) throw new Closed('snapshot-binding-mismatch', 1);
  return doc;
}
function endRun(o, repo) { // 成功读取即删除 → 校验形状与绑定 → 回填 begin 的原 state 再调 endDynamicRun → 只有 SANDWICH-OK 才出块
  const file = stateFile(repo, o.single.state, { mustNotExist: false });
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { throw new Closed('snapshot-unavailable', 1); }
  try { unlinkSync(file); } catch { throw new Closed('snapshot-unavailable', 1); }
  const saved = readSnapshot(text, o);
  const run = core.endDynamicRun({ state: saved.state, detail: saved.detail, start: { repo, branch: saved.branch, rules: core.ruleMatcher(saved.rules), head: saved.head, branchOid: saved.branchOid,
    start: saved.start.map(e => ({ xy: e.xy, path: Buffer.from(e.path, 'hex'), orig: e.orig === null ? null : Buffer.from(e.orig, 'hex') })) } });
  if (run.state === 'HEAD-MOVED-DURING-RUN') throw new Closed('head-moved-during-run', 1);
  if (run.state === 'MUTATED-DURING-RUN') throw new Closed('mutated-during-run', 1);
  if (run.state !== 'SANDWICH-OK') throw new Closed(run.detail, 1); // 回填的不是 SANDWICH-OK：保持原状态（run-location 或 dirty-at-start），不得合成 SANDWICH-OK
  return emit({
    schema: SCHEMA_ID, 'verdict-type': o.type, scope: 'FEATURE-SNAPSHOT',
    subject: { 'candidate-head': saved.head, branch: saved.branch, base: saved.subject.base, 'main-tip': saved.subject['main-tip'] },
    'run-integrity': { worktree: `feat/${o.slug}`, 'generation-state': run.state, 'declared-generated-output': saved.rules }, // 状态只由 endDynamicRun 给出
    inputs: saved.inputs, digests: saved.digests,
  }, o.type);
}

try {
  const o = checked(process.argv.slice(2));
  selfCheck();
  const repo = consumerRoot(o.repo);
  const out = o.mode === 'static' ? staticBlock(o, repo) : o.mode === 'begin' ? beginRun(o, repo) : endRun(o, repo);
  if (out !== null) process.stdout.write(out);
} catch (e) {
  if (e instanceof Closed) { process.stderr.write(`verdict-identity: ${e.message}\n`); process.exitCode = e.code; } // 封闭结论：只有词表里的原因
  else { process.stderr.write('verdict-identity: checker-error\n'); process.exitCode = 3; } // 检查器自身异常：不回显异常原文
}
