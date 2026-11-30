// verdict-workspace-identity.mjs — 工作区文件身份（工具与声明输入）、全来源属性求值、pre-merge 输入快照与生成时状态
// （spec docs/specs/verdict-identity-freshness.md r9 §5.4 pre-merge、§5.8、§5.11–§5.12、§6–§9；
//   票 docs/tickets/premerge-workspace-input-pinning.md）
// 性质：内部模块，无 CLI。只允许被 templates/tools/pre-merge-check.mjs 与测试导入；不得形成第二套检查入口、第二份日志或独立门。
// 隐私边界（§8）：返回值只含 OID、仓内相对路径与封闭枚举，不含绝对路径、URL 或属性值；git 执行失败的消息不带 stderr。
// 入参 toolFile（实际执行的工具文件的绝对路径）只用来取字节与未过滤 OID：不进身份头、log、stdout 等任何序列化输出，也不进错误消息；
// 只在本模块内部随 beginPreMergeRun 的返回值里的 start 交给 endPreMergeRun（结束快照用同一文件）——start 是模块内部的交接对象
// （另带 repo 等路径入参；上一行的「返回值」指身份记录与诊断结果），不落盘。
// 诊断接缝：§7.2 行 3 的工具钉住与行 7 的四个 STALE-PREMERGE-* 经 verdict-identity-core.mjs 的 preMerge 钩子接线（见 preMergeHooks）。
// 两类仓库（docs/specs/external-consumer-harness-compatibility.md r3 §5.1–§5.3）：工具身份只在 Harness repository（H）里求值，业务输入只在 consumer
// repository（C，即各函数的入参 repo）里求值，两侧的 HEAD、blob、attributes 与工作区状态不进同一项相等比较。H 只能由实际被执行的工具文件
// （toolFile）发现：给了 toolFile 就在它的目录里问 git 顶层；H＝C 是自举形态（r9 行为不变，不读机器配置），否则 H 必须等于机器配置
// harness_repo 的 realpath。toolFile＝null／缺省只用于既有模块的缺省调用，语义是工具就在 <consumer>/templates/tools/ 下，H＝C。
// 发现、资格或 H 的 HEAD 任一环节不可判定都不抛带路径的异常：工具侧给封闭的原因，工具记录是 r3 §5.3 的封闭记录。
// 导出 API：
//   常量：
//     TOOL_PATH                              'templates/tools/pre-merge-check.mjs'（§5.12 工具路径，§6 tool-path 的封闭取值）
//     CONFIG_PATH                            'harness.config.md'
//   字节比较（§5.12 逐字定义；W、B 都是原始 Buffer）：
//     compareWorkspaceBytes(W, B)            → 'exact'（情形 a）| 'lf-to-crlf'（情形 b）| null（其余一律不成立）。
//                                            null 表示文件不存在：两侧都不存在记 exact，只有一侧不存在不成立
//   有效属性（§5.12 判据 3、4 与声明输入条件 2、3、5；按全部来源求值：仓内各级 .gitattributes、.git/info/attributes、
//   core.attributesFile——交给 git 自身的求值面 git check-attr，不自行解析属性文件）：
//     unsafeAttributes(repo, relPath)        → { filter, 'working-tree-encoding' }，true=该属性已设置（值既非 unspecified 也非
//                                            unset，空值也算）；求值不能完成时两者都按已设置处理（fail-closed）
//   工具身份（§5.12；七项即 §6 tool-identity 的形状，顺序同 §5.12 表）：
//     toolIdentity({ repo, toolPath? })      → { tool-path, tool-commit, tool-blob, tool-attributes, workspace-identity,
//                                              workspace-match, run-checkout-head }
//                                            tool-commit 取运行检出 HEAD（含该工具的 commit）；tool-blob 与 tool-attributes
//                                            （逐级 { path, blob }，仓库根 → 最深，没有则 []）取自该 commit；
//                                            workspace-identity 是 git hash-object --no-filters 的未过滤 OID，仅作审计；
//                                            workspace-match 是字节比较结果（不成立为 null）
//     toolPinning({ repo, tool, toolFile? }) → { pinned, failed }；§5.12 六项钉住判据，failed 为不成立判据的序号（升序）。
//                                            字节比较按当前工作区原始字节重算，不采信记录里的 workspace-match 与
//                                            workspace-identity；failed 只供内部诊断，不进身份块。toolFile（可选）＝实际执行
//                                            的工具文件的绝对路径：给了它，判据 5 对「运行检出里该路径的工作区文件」与
//                                            「实际执行的文件」都要求成立（两者是同一文件时与不给相同）；null／缺省＝只看前者。
//                                            给了 toolFile 时六项判据全部在 H 求值（r3 §5.3）；H 不可判定、不合资格、配置不可用或 H 的 HEAD
//                                            不可解析 → { pinned: false, failed: [1, 2, 3, 4, 5, 6] }；记录本身是封闭记录（tool-commit 与
//                                            run-checkout-head 都是 null）时同样是这个结局
//     toolTraceable({ repo, tool, toolFile? }) → boolean；诊断时按记录值核验的判据 1、6：记录的 tool-commit 在仓内可解析，
//                                            且是记录的 run-checkout-head 的祖先或等于它；给了 toolFile 时在 H 里核验（H 不可用 → false）
//     harnessRepository({ consumerRepo, toolFile? })
//                                            → { repo, reason }（r3 §5.1）；reason 只取 null、harness-repository-undeterminable、
//                                            harness-repository-unqualified、harness-config-unavailable；repo 是 realpath 后的 H 根
//                                            （不合资格或不可判定时 null）。consumer 根与发现的 Git 根都先 realpath：win32 比较不区分
//                                            大小写，其他平台逐字比较
//     machineHarnessRepo(home)              → string | null；机器配置里的 harness_repo 经 r3 §5.1 第 3–5 步（读表、展开开头的 ~、
//                                            须为绝对路径、realpath）后的绝对路径，任一环节不可判定 → null。八件运行时集合的发布目标根
//                                            （sync-harness.mjs）与 harnessRepository 共用这一个实现
//   pre-merge 输入全集（§5.11，按现行源码枚举；身份行只用仓内相对记法与 OID）：
//     takePreMergeInputSnapshot({ repo, slug, upstreams?, remoteNames?, toolFile? })
//                                            → { candidate: { ref, oid }, main: { ref, oid }, 'run-checkout-head',
//                                                'upstream-refs': [{ ref, oid|null }], 'declared-inputs': { ticket, config },
//                                                'remote-identities': [{ name, identities: [remote-identity] }],
//                                                'tool-identity', derived: { 'merge-base', 'main-latest-merge-commit' } }
//                                            ref 不存在记 null（上游 ref 的「存在性」）；清单一律去重并按名称排序；可 JSON 序列化，
//                                            同一状态重算逐项相等。声明输入身份 = { path, blob, attributes,
//                                            'workspace-identity', 'workspace-match' }。upstreams 是票文件声明的上游 slug，
//                                            remoteNames 是门 P 实际会解析的 remote 名——两者由调用方给出（本模块不复制门 D 的
//                                            解析器与门 P 的 URL 处理）。ref 状态不可判定（如 broken ref）时抛出，不当作不存在。
//                                            toolFile（可选）＝实际执行的工具文件的绝对路径（§5.12：W＝实际执行的工作区原始字节）：
//                                            快照里工具记录的 W 取它的原始字节，workspace-identity 是它的未过滤 OID（仓外文件同样可取），
//                                            workspace-match 是它与 tool-blob 的字节比较结果；null／缺省＝运行检出里该路径的工作区文件。
//                                            外部形态（H≠C）下工具记录取 H 的 HEAD、H 的树与 H 的对象格式；H 不可判定、不合资格、配置不可用
//                                            或 H 的 HEAD 不可解析时工具记录是 r3 §5.3 的封闭记录（tool-commit／tool-blob／run-checkout-head
//                                            为 null、tool-attributes 为 []、workspace-match 为 null），workspace-identity 借 consumer 仓的
//                                            对象格式计算、只作审计。声明输入始终只取 consumer。
//                                            返回值不含绝对路径
//     samePreMergeInputSnapshot(a, b)        → boolean；两份快照逐项相等（运行前后各取一次，相同才算完整）
//   声明输入（§5.12 声明输入文件：票文件 docs/tickets/<slug>.md、harness.config.md；与工具同一套字节与属性规则）：
//     declaredInputIdentity({ repo, path })  → { path, blob, attributes, 'workspace-identity', 'workspace-match' }
//                                            blob 与 attributes 取自运行检出 HEAD；两侧都不存在时 blob 为 null、match 为 exact
//     declaredInputState({ repo, identity }) → { ok, detail, failed }；§5.12 声明输入条件按顺序取首个不成立项。
//                                            ok 时 { ok: true, detail: null, failed: null }；否则 detail 为 declared-input-mismatch
//                                            （条件 1 字节比较）或 declared-input-unpinned（条件 2 filter、3 working-tree-encoding、
//                                            4 逐级 .gitattributes 钉住；条件 5 即条件 2、3 按全部来源求值，由 git check-attr
//                                            完成），failed 为条件序号（仅内部诊断，不进身份块）。字节比较按当前工作区原始字节重算
//   pre-merge 生成时状态（§5.4、§7.1 pre-merge 表；锚点只在运行检出内取；不看主检出的其他未跟踪文件）：
//     beginPreMergeRun({ repo, slug, upstreams?, remoteNames?, toolFile? })
//                                            → { state, detail, start }；顺序 1 声明输入不成立 → UNVERIFIABLE-DIRTY，否则
//                                            SANDWICH-OK。start 交给 endPreMergeRun（开始快照在 start.snapshot）；toolFile 经参数
//                                            校验透传给开始快照，并随 start 带到 endPreMergeRun（结束快照用同一文件）。
//                                            start.harnessReason 是开始快照工具侧的封闭原因（null＝合资格；内部交接成员，不落盘）
//     endPreMergeRun(begin)                  → { state, detail, snapshot }；顺序 1（结束时的声明输入）→ 顺序 2 运行检出 HEAD、
//                                            候选 ref、main ref 移动 → HEAD-MOVED-DURING-RUN → 顺序 3 结束快照与开始快照不同
//                                            → MUTATED-DURING-RUN → 顺序 4 SANDWICH-OK。snapshot 是参与比较的结束快照（开始时
//                                            已不完整则不再取，此时保持开始时的状态，snapshot 为 null）。
//                                            工具未钉住不进生成时状态，由 §7.2 行 3 记
//                                            harnessReason 是结束快照工具侧的封闭原因（开始时已不完整则沿用开始时的那一个；不落盘）
//   诊断接缝（§7.2 行 3 与行 7；交给核心模块 diagnoseIdentity / diagnoseVerdict 的 preMerge 参数）：
//     preMergeIdentitySections(snapshot)     → { 'tool-identity', 'input-identity' }：§6 pre-merge 身份的两节。
//                                            input-identity.upstream-refs 只收存在的上游 ref（不存在的没有 OID，§6 不收）；
//                                            声明输入在 HEAD 上不存在时 blob 为 null，§6 要求 OID——此种记录过不了 schema
//     firstChangedPreMergeInput({ repo, recorded, now, recordedConsumerHead })
//                                            → 'candidate' | 'main' | 'tool' | 'input' | null；§5.11 输入全集的变化按
//                                            candidate → main → tool → input 取首个命中。tool 类比较被执行工具的已提交内容身份
//                                            （tool-blob、tool-attributes）；只变 tool-commit 归 input。input 类的 HEAD 比较分两组
//                                            （r3 §5.3）：先比工具记录内的 run-checkout-head（两侧都是 H HEAD），再比
//                                            recordedConsumerHead 与当前顶层 run-checkout-head（两侧都是 consumer HEAD）。
//                                            recordedConsumerHead 必填：记录该身份时快照顶层的 run-checkout-head（OID 形状）；缺项或形状
//                                            非法即 TypeError，不得以记录的工具字段代替，也不得把工具字段直接与顶层字段比较。
//                                            main 前进一律算 main（没有不相交豁免）
//     preMergeHooks({ repo, identity, recordedConsumerHead, upstreams?, remoteNames? })
//                                            → { toolUnpinned(), firstChangedInput() }。toolUnpinned（行 3）：判据 1、6 按记录值
//                                            核验（记录的工具须有可追溯的 commit），判据 1–6 对当前检出里正在执行的工具求值
//                                            ——合法的工具变化因此落行 7 的 STALE-PREMERGE-TOOL，而不是行 3。
//                                            upstreams、remoteNames 可补充记录时还不存在的上游 slug 与 remote 名（否则「新出现」
//                                            无从发现）；不传则只看记录里有的。recordedConsumerHead 必填（同上），经钩子方法
//                                            firstChangedInput() 原样转发给 firstChangedPreMergeInput
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { parseLsTreeZ, remoteIdentity } from './verdict-identity-core.mjs';

export const TOOL_PATH = 'templates/tools/pre-merge-check.mjs';
export const CONFIG_PATH = 'harness.config.md';
const ATTRIBUTES_FILE = '.gitattributes';
const OID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/; // 同 pre-merge-check.mjs 的 slug 约束（长度上限 64）
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/; // remote 名：标识符形（同核心模块 remoteIdentity 对 name 的约束）
const isOid = v => typeof v === 'string' && OID_RE.test(v);
const isSlug = v => typeof v === 'string' && v.length <= 64 && SLUG_RE.test(v);

// ── git 通道：无 shell、数组传参；stdout 以 Buffer 接收 ──────────────────────
function gitResult(cwd, args) { // stderr 只用于判别，不透传到本进程 stderr，也不进任何消息
  const r = spawnSync('git', ['-C', cwd, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  return { status: r.status, stdout: r.stdout, stderrEmpty: r.stderr.length === 0 };
}
function gitBytes(cwd, args) {
  const r = gitResult(cwd, args);
  if (r.status !== 0) throw new Error(`git ${args[0]} 执行失败（status=${r.status === null ? 'null' : r.status}）`);
  return r.stdout;
}
const gitText = (cwd, args) => gitBytes(cwd, args).toString('utf8').trim();
function tryBytes(cwd, args) { // 仅用于「不存在即失败」的查询；执行失败返回 null
  try { return gitBytes(cwd, args); } catch { return null; }
}
const tryText = (cwd, args) => tryBytes(cwd, args)?.toString('utf8').trim() ?? null;
const objectTypeIs = (cwd, oid, kind) => isOid(oid) && tryText(cwd, ['cat-file', '-t', oid]) === kind; // kind：commit
const isAncestorOrEqual = (cwd, a, b) => isOid(a) && isOid(b) && gitResult(cwd, ['merge-base', '--is-ancestor', a, b]).status === 0;
function headOf(cwd) { // 运行检出 HEAD
  const head = gitText(cwd, ['rev-parse', 'HEAD']);
  if (!isOid(head)) throw new Error('运行检出 HEAD 不可解析');
  return head;
}
function refOid(cwd, ref) { // 不存在 → null；状态不可判定（如 broken ref：退出码非零且 stderr 非空）→ 抛出，不当作不存在
  const r = gitResult(cwd, ['rev-parse', '-q', '--verify', ref]);
  const oid = r.stdout.toString('utf8').trim();
  if (r.status === 0 && r.stderrEmpty && isOid(oid)) return oid;
  if (r.status === 1 && r.stderrEmpty) return null;
  throw new Error('ref 状态不可判定');
}
function readFileOrNull(file) {
  try { return readFileSync(file); } catch { return null; } // 不存在或不是普通文件
}
const blobBytesOrNull = (cwd, oid) => (isOid(oid) ? tryBytes(cwd, ['cat-file', 'blob', oid]) : null); // blob 的原始字节（不经文本转换）；不可解析或不是 blob → null
function treeBlobs(cwd, commit, relPaths) { // <commit> 树中各路径的 blob OID：只收文件条目（不存在或是目录就没有条目）
  const byPath = new Map();
  for (const e of parseLsTreeZ(gitBytes(cwd, ['ls-tree', '-z', commit, '--', ...relPaths]))) if (e.type === 'blob') byPath.set(e.path.toString('utf8'), e.oid);
  return byPath;
}

// ── Harness repository 的发现与资格（r3 §5.1；只对给了 toolFile 的调用生效）────────────────────────────
// 机器配置所在的 home：只认进程环境里本平台的那一个变量（win32 的 USERPROFILE、其余平台的 HOME）——r3 §8.1 与 R11 的注入面就是这两个变量；
// 变量缺席或为空即不可判定，不回落到别处（否则 TEMP home 注入拦不住对真实机器配置的读取）
const homeDir = () => { const home = process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME']; return typeof home === 'string' && home !== '' ? home : null; };
function canonicalPath(dir) { // realpath 后的绝对路径；不可 realpath → null
  try { return realpathSync(dir); } catch { return null; }
}
const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b); // win32 比较不区分大小写，其他平台逐字比较
const MACHINE_CONFIG = ['.agents', 'Harness-Configuration', 'common.config.md']; // 机器配置相对 home 的路径
function configuredHarnessRepo(home) { // 机器配置里的 harness_repo（展开开头的 ~）；配置缺失、不可读、表格不可解析、schema 或 harness_repo 缺失或为空 → null
  let text;
  try { text = readFileSync(join(home, ...MACHINE_CONFIG), 'utf8'); } catch { return null; }
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const cells = row => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
  const start = rows.findIndex(row => cells(row).join('/') === '键/值/说明'); // 以表头行「| 键 | 值 | 说明 |」识别键表（文件里其后的修订记录表不是键表）
  if (start === -1) return null;
  const table = new Map();
  for (const row of rows.slice(start + 1)) { // 只解析表格内的行：表格到第一行不以「|」起头的内容为止
    if (!row.trimStart().startsWith('|')) break;
    const cell = cells(row);
    if (cell.every(c => /^:?-+:?$/.test(c))) continue; // 表头下的分隔行
    if (cell.length !== 3 || cell[0] === '' || (table.has(cell[0]) && table.get(cell[0]) !== cell[1])) return null; // 不是「键｜值｜说明」三列，或同一个键有两个取值
    table.set(cell[0], cell[1]);
  }
  const [schema, value] = ['schema', 'harness_repo'].map(key => table.get(key));
  if (!schema || !value) return null; // schema 缺失、harness_repo 缺失或为空
  const expanded = value === '~' || value.startsWith('~/') || value.startsWith('~\\') ? join(home, value.slice(1)) : value;
  return isAbsolute(expanded) ? expanded : null; // 展开后必须是绝对路径：相对路径不按 cwd 解析（r3 §5.1：发现不读 cwd，不猜替代值）
}
export function machineHarnessRepo(home) { // 机器配置里的 harness_repo 经 r3 §5.1 第 3–5 步：读表、展开开头的 ~、须为绝对路径、realpath；任一环节不可判定 → null。
  // 八件运行时集合的发布目标根（sync-harness.mjs，r3 §5.6）与下面的资格判定共用这一个实现；home 由调用方给出
  const configured = typeof home === 'string' && home !== '' ? configuredHarnessRepo(home) : null;
  return configured === null ? null : canonicalPath(configured);
}
export function harnessRepository({ consumerRepo, toolFile = null } = {}) { // → { repo, reason }；reason 只取 null 与 r3 §5.1 的三个封闭原因
  if (typeof consumerRepo !== 'string' || consumerRepo === '') throw new TypeError('harnessRepository：须提供 consumerRepo（项目根路径）');
  if (toolFile !== null && (typeof toolFile !== 'string' || toolFile === '')) throw new TypeError('harnessRepository：toolFile 须为被执行工具文件的路径或 null');
  if (toolFile === null) return { repo: consumerRepo, reason: null }; // 既有模块的缺省调用：工具就在 <consumer>/templates/tools/ 下，H＝C
  const found = gitResult(dirname(toolFile), ['rev-parse', '--show-toplevel', '--is-inside-work-tree']); // 只在被执行文件的目录里问 git：不看 cwd、consumer 配置、环境或用户输入
  const [top, inside, rest] = found.stdout.toString('utf8').split(/\r?\n/);
  const gitRoot = found.status === 0 && found.stderrEmpty && rest === '' && inside === 'true' && top !== '' ? canonicalPath(top) : null;
  if (gitRoot === null) return { repo: null, reason: 'harness-repository-undeterminable' }; // Git 根发现失败
  const consumer = canonicalPath(consumerRepo);
  if (consumer !== null && samePath(consumer, gitRoot)) return { repo: gitRoot, reason: null }; // 自举形态：直接合资格，不读取机器配置
  const home = homeDir(), real = home === null ? null : machineHarnessRepo(home);
  if (real === null) return { repo: null, reason: 'harness-config-unavailable' }; // 配置缺失、不可解析、键缺失或路径不可 realpath：不试默认值，不猜替代值
  return samePath(real, gitRoot) ? { repo: gitRoot, reason: null } : { repo: null, reason: 'harness-repository-unqualified' }; // 相等才合资格
}
function harnessOf(consumerRepo, toolFile) { // harnessRepository 的结果，另记一项 bootstrap（H 就是 consumer 根：走 r9 的求值路径）
  const found = harnessRepository({ consumerRepo, toolFile });
  if (toolFile === null) return { ...found, bootstrap: true };
  const consumer = canonicalPath(consumerRepo);
  return { ...found, bootstrap: found.reason === null && consumer !== null && samePath(consumer, found.repo) };
}

// ── §5.12 字节比较 ───────────────────────────────────────────────────────────
const CR = 0x0d, LF = 0x0a;
export function compareWorkspaceBytes(W, B) {
  if (W === null || B === null) return W === B ? 'exact' : null;
  if (Buffer.compare(W, B) === 0) return 'exact'; // 情形 a
  if (!B.includes(CR)) { // 情形 b：B 不含任何 0x0D 字节
    let lfs = 0;
    for (const byte of B) if (byte === LF) lfs++;
    const B2 = Buffer.alloc(B.length + lfs);
    for (let i = 0, j = 0; i < B.length; i++) { // 把 B 中每个 0x0A 替换为 0x0D 0x0A 得到 B′
      if (B[i] === LF) B2[j++] = CR;
      B2[j++] = B[i];
    }
    if (Buffer.compare(W, B2) === 0) return 'lf-to-crlf';
  }
  return null;
}

// ── §5.12 属性：全部来源求值与逐级钉住 ───────────────────────────────────────
const UNSAFE_ATTRIBUTE_NAMES = ['filter', 'working-tree-encoding'];
const UNSAFE = Object.freeze({ filter: true, 'working-tree-encoding': true });
function checkAttrValues(repo, relPath) { // git check-attr 的原始值：unspecified、unset、set 或属性值；输出不符预期格式即抛出
  const recs = gitBytes(repo, ['check-attr', '-z', ...UNSAFE_ATTRIBUTE_NAMES, '--', relPath]).toString('utf8').split('\0');
  // -z 输出每个属性一组：<path> NUL <attr> NUL <value> NUL；路径原样回显
  if (recs.length !== 1 + UNSAFE_ATTRIBUTE_NAMES.length * 3 || recs[recs.length - 1] !== '' || recs[0] !== relPath) throw new Error('check-attr 输出格式异常');
  const values = {};
  UNSAFE_ATTRIBUTE_NAMES.forEach((name, i) => {
    if (recs[1 + i * 3] !== name) throw new Error('check-attr 输出顺序异常');
    values[name] = recs[2 + i * 3];
  });
  return values;
}
const isSet = value => value !== 'unspecified' && value !== 'unset'; // unspecified、unset = 未设置；其余（set、任意值、空值）= 已设置
export function unsafeAttributes(repo, relPath) {
  try {
    const values = checkAttrValues(repo, relPath);
    return { filter: isSet(values.filter), 'working-tree-encoding': isSet(values['working-tree-encoding']) };
  } catch { return { ...UNSAFE }; } // fail-closed：求值不能完成时按已设置处理
}
function attributeDirs(relPath) { // 沿路径各级目录：'templates/tools/x.mjs' → ['', 'templates', 'templates/tools']
  const segs = relPath.split('/');
  return segs.map((_, i) => segs.slice(0, i).join('/'));
}
const attributePaths = relPath => attributeDirs(relPath).map(d => (d === '' ? '' : d + '/') + ATTRIBUTES_FILE);
function attributesMatchWorkspace(cwd, relPath, recorded) { // 记录的逐级清单与工作区逐级相符（取法同 tool-attributes）
  if (!Array.isArray(recorded)) return false;
  let k = 0;
  for (const p of attributePaths(relPath)) {
    const entry = recorded[k];
    const hasRecorded = entry !== null && typeof entry === 'object' && entry.path === p; // 须按链序（仓库根 → 最深），各至多一项
    if (hasRecorded) k++;
    const W = readFileOrNull(join(cwd, p));
    if (hasRecorded) {
      const B = blobBytesOrNull(cwd, entry.blob);
      if (B === null || compareWorkspaceBytes(W, B) === null) return false; // 记录有而工作区没有，或字节比较不成立
    } else if (W !== null) return false; // 记录为空而工作区有该文件
  }
  return k === recorded.length; // 记录里的链外条目或重复条目都不成立
}

// ── §5.12 工作区文件身份：工具与声明输入共用同一套字节与属性规则 ─────────────
function fileRecords(cwd, head, relPaths, toolFile = null) { // 每个路径一条记录：HEAD 上的 blob、沿路径各级 .gitattributes（一次 ls-tree 取齐）、工作区原始字节
  // toolFile：实际执行的工具文件的绝对路径，只对工具路径生效（取字节与未过滤 OID 都用它）；null＝运行检出里该路径的工作区文件
  const chains = relPaths.map(attributePaths);
  const blobs = treeBlobs(cwd, head, [...new Set(relPaths.flatMap(p => [p, ...attributePaths(p)]))]);
  return chains.map((chain, i) => {
    const executed = toolFile !== null && relPaths[i] === TOOL_PATH, hashedAs = executed ? toolFile : relPaths[i]; // 取字节与 OID 的那个文件：仓内相对路径或被执行文件
    return { blob: blobs.get(relPaths[i]) ?? null, attributes: chain.filter(p => blobs.has(p)).map(p => ({ path: p, blob: blobs.get(p) })), W: readFileOrNull(executed ? toolFile : join(cwd, relPaths[i])), hashedAs };
  });
}
const auditFields = (cwd, { W, blob, hashedAs }) => ({ // 未过滤 OID（git hash-object --no-filters，仅审计，不参与判定）与字节比较结果
  'workspace-identity': W === null ? null : tryText(cwd, ['hash-object', '--no-filters', hashedAs]),
  'workspace-match': compareWorkspaceBytes(W, blobBytesOrNull(cwd, blob)),
});
function toolRecord(cwd, head, toolPath, files = fileRecords(cwd, head, [toolPath])) { // §5.12 表的七项，顺序同表；tool-commit = head
  const file = files[0];
  return { 'tool-path': toolPath, 'tool-commit': head, 'tool-blob': file.blob, 'tool-attributes': file.attributes, ...auditFields(cwd, file), 'run-checkout-head': head };
}
function declaredRecord(cwd, head, relPath, files = fileRecords(cwd, head, [relPath])) { // 声明输入身份：§6 的 { path, blob, attributes } 加审计用的两项
  const file = files[0];
  return { path: relPath, blob: file.blob, attributes: file.attributes, ...auditFields(cwd, file) };
}
const CLOSED_FAILED = [1, 2, 3, 4, 5, 6]; // H 不可判定、不合资格、配置不可用或 H 的 HEAD 不可解析：六项判据一律记不成立
function closedToolRecord(consumerRepo, toolFile) { // r3 §5.3 的封闭工具记录。workspace-identity 仍记被执行原始字节的未过滤 OID：无合资格 H 时
  // 借 consumer 仓的对象格式计算，只作审计，不参与任何判据
  return { 'tool-path': TOOL_PATH, 'tool-commit': null, 'tool-blob': null, 'tool-attributes': [], 'workspace-identity': tryText(consumerRepo, ['hash-object', '--no-filters', toolFile]), 'workspace-match': null, 'run-checkout-head': null };
}
function preMergeInputs(repo, head, ticketPath, toolFile) { // 一次快照里的工具记录与两个声明输入记录；reason 是工具侧当次的封闭原因（null＝合资格且可判定）
  const harness = harnessOf(repo, toolFile);
  if (harness.bootstrap) { // 自举形态（含 toolFile＝null 的既有缺省调用）：与 r9 同一次 ls-tree、同一条求值路径，输出逐字相同
    const [tool, ticket, config] = fileRecords(repo, head, [TOOL_PATH, ticketPath, CONFIG_PATH], toolFile);
    return { tool: toolRecord(repo, head, TOOL_PATH, [tool]), ticket: declaredRecord(repo, head, ticketPath, [ticket]), config: declaredRecord(repo, head, CONFIG_PATH, [config]), reason: null };
  }
  const [ticket, config] = fileRecords(repo, head, [ticketPath, CONFIG_PATH]); // 声明输入始终只取 consumer
  const declared = { ticket: declaredRecord(repo, head, ticketPath, [ticket]), config: declaredRecord(repo, head, CONFIG_PATH, [config]) };
  if (harness.reason !== null) return { ...declared, tool: closedToolRecord(repo, toolFile), reason: harness.reason };
  try { // 外部形态：工具记录的每一项都在 H 求值（H 的 HEAD、H 的树、H 的对象格式）；被执行文件的字节仍取 toolFile
    const harnessHead = headOf(harness.repo);
    return { ...declared, tool: toolRecord(harness.repo, harnessHead, TOOL_PATH, fileRecords(harness.repo, harnessHead, [TOOL_PATH], toolFile)), reason: null };
  } catch { return { ...declared, tool: closedToolRecord(repo, toolFile), reason: 'harness-repository-undeterminable' }; } // H 的 HEAD 不可解析或对象查询不可判定：同一封闭记录，不带出 git stderr
}
export function toolIdentity({ repo, toolPath = TOOL_PATH } = {}) {
  if (typeof repo !== 'string' || typeof toolPath !== 'string') throw new TypeError('toolIdentity：须提供 repo（运行检出路径）与 toolPath');
  return toolRecord(repo, headOf(repo), toolPath); // tool-commit（含该工具的 commit）与 run-checkout-head 都取运行检出 HEAD
}

export function toolPinning({ repo: consumerRepo, tool, toolFile = null } = {}) {
  if (typeof consumerRepo !== 'string' || tool === null || typeof tool !== 'object' || typeof tool['tool-path'] !== 'string') throw new TypeError('toolPinning：须提供 repo 与工具身份记录');
  if (toolFile !== null && (typeof toolFile !== 'string' || toolFile === '')) throw new TypeError('toolPinning：toolFile 须为被执行工具文件的路径或 null');
  const harness = harnessOf(consumerRepo, toolFile);
  if (harness.reason !== null || (tool['tool-commit'] === null && tool['run-checkout-head'] === null)) return { pinned: false, failed: [...CLOSED_FAILED] }; // H 不可判定、不合资格、配置不可用、H 的 HEAD 不可解析，或记录本身就是封闭记录：六项一律不成立
  const repo = harness.repo; // 以下六项判据全部在 H 求值（toolFile＝null 时 H＝C，与 r9 逐字相同）
  const path = tool['tool-path'];
  const failed = [];
  const resolvable = objectTypeIs(repo, tool['tool-commit'], 'commit');
  if (!resolvable) failed.push(1); // 1 tool-commit 在仓内可解析
  if (!attributesMatchWorkspace(repo, path, tool['tool-attributes'])) failed.push(2); // 2 记录并钉住影响该路径的 .gitattributes
  const unsafe = unsafeAttributes(repo, path);
  if (unsafe.filter) failed.push(3); // 3 filter 未设置
  if (unsafe['working-tree-encoding']) failed.push(4); // 4 working-tree-encoding 未设置
  const bytesHold = tool['tool-blob'] !== null && compareWorkspaceBytes(readFileOrNull(join(repo, path)), blobBytesOrNull(repo, tool['tool-blob'])) !== null; // 5
  if (!bytesHold) failed.push(5); // 字节比较成立（按原始字节重算）
  // 5（续）：给了 toolFile 时，被执行文件的原始字节与 tool-blob 的字节比较也须成立——判据 5 对运行检出里该路径的工作区文件与
  // 实际执行的文件都要求成立（两者是同一文件时与上面一项逐字相同）；两侧都不成立时 failed 仍只记一个 5
  const executedHold = toolFile === null || (tool['tool-blob'] !== null && compareWorkspaceBytes(readFileOrNull(toolFile), blobBytesOrNull(repo, tool['tool-blob'])) !== null);
  if (!executedHold && !failed.includes(5)) failed.push(5);
  if (!(resolvable && isAncestorOrEqual(repo, tool['tool-commit'], tool['run-checkout-head']))) failed.push(6); // 6 tool-commit 是 run-checkout-head 的祖先或等于它
  return { pinned: failed.length === 0, failed };
}

export function toolTraceable({ repo: consumerRepo, tool, toolFile = null } = {}) {
  if (typeof consumerRepo !== 'string' || tool === null || typeof tool !== 'object') throw new TypeError('toolTraceable：须提供 repo 与工具身份记录');
  if (toolFile !== null && (typeof toolFile !== 'string' || toolFile === '')) throw new TypeError('toolTraceable：toolFile 须为被执行工具文件的路径或 null');
  const harness = harnessOf(consumerRepo, toolFile);
  if (harness.reason !== null) return false; // 记录的 commit 只在 H 里核验，不跨到 consumer 查对象
  const repo = harness.repo;
  return objectTypeIs(repo, tool['tool-commit'], 'commit') && isAncestorOrEqual(repo, tool['tool-commit'], tool['run-checkout-head']);
}

// ── §5.12 声明输入：与工具同一套字节与属性规则，按顺序取首个不成立项 ───────────
export function declaredInputIdentity({ repo, path } = {}) {
  if (typeof repo !== 'string' || typeof path !== 'string') throw new TypeError('declaredInputIdentity：须提供 repo 与声明输入的仓内相对路径');
  return declaredRecord(repo, headOf(repo), path); // blob 与逐级 .gitattributes 取自运行检出 HEAD
}
export function declaredInputState({ repo, identity } = {}) {
  if (typeof repo !== 'string' || identity === null || typeof identity !== 'object' || typeof identity.path !== 'string') throw new TypeError('declaredInputState：须提供 repo 与声明输入身份记录');
  const path = identity.path;
  const fail = failed => ({ ok: false, detail: failed === 1 ? 'declared-input-mismatch' : 'declared-input-unpinned', failed }); // detail 的二分：条件 1 与条件 2–5
  if (compareWorkspaceBytes(readFileOrNull(join(repo, path)), blobBytesOrNull(repo, identity.blob)) === null) return fail(1); // 1 字节比较成立（按原始字节重算）
  const unsafe = unsafeAttributes(repo, identity.path); // 2、3：有效属性按全部来源求值（仓内各级 .gitattributes、.git/info/attributes、core.attributesFile）
  if (unsafe.filter) return fail(2); // 2 filter 未设置
  if (unsafe['working-tree-encoding']) return fail(3); // 3 working-tree-encoding 未设置
  if (!attributesMatchWorkspace(repo, path, identity.attributes)) return fail(4); // 4 记录并钉住沿路径各级的仓内 .gitattributes
  return { ok: true, detail: null, failed: null };
}

// ── §5.11 pre-merge 输入全集 ─────────────────────────────────────────────────
function mergeBase(cwd, a, b) { // 任一侧不存在或无共同祖先 → null
  if (a === null || b === null) return null;
  const r = gitResult(cwd, ['merge-base', '--all', a, b]);
  if (r.status === 1 && r.stderrEmpty) return null;
  if (r.status !== 0) throw new Error('git merge-base 执行失败');
  const oid = r.stdout.toString('utf8').trim().split('\n')[0];
  if (!isOid(oid)) throw new Error('merge-base 输出不可解析');
  return oid;
}
function latestMergeCommit(cwd, mainOid) { // main 最近 merge commit（门 B 的时间窗起点）；没有 → null
  const out = mainOid === null ? '' : gitText(cwd, ['log', mainOid, '--merges', '-1', '--format=%H']);
  if (out === '') return null;
  if (!isOid(out)) throw new Error('git log 输出不可解析');
  return out;
}
function remoteIdentities(cwd, names) { // 每个 remote 的全部 fetch URL 各一条 remote-identity（§5.14，经核心模块；不含原始 URL）；remote 不存在 → []
  return names.map(name => {
    const urls = tryText(cwd, ['remote', 'get-url', '--all', name]);
    return { name, identities: urls === null || urls === '' ? [] : urls.split('\n').map(url => remoteIdentity(name, url)) };
  });
}
function runParamsOf(fn, { repo, slug, upstreams = [], remoteNames = [], toolFile = null }) { // 参数校验；清单去重并按名称排序；toolFile 原样透传
  if (typeof repo !== 'string' || !isSlug(slug)) throw new TypeError(`${fn}：repo 须为路径字符串，slug 须为小写字母、数字或连字符`);
  if (!Array.isArray(upstreams) || !upstreams.every(isSlug)) throw new TypeError(`${fn}：upstreams 须为上游 slug 的数组`);
  if (!Array.isArray(remoteNames) || !remoteNames.every(n => typeof n === 'string' && NAME_RE.test(n))) throw new TypeError(`${fn}：remoteNames 须为 remote 名的数组`);
  if (toolFile !== null && (typeof toolFile !== 'string' || toolFile === '')) throw new TypeError(`${fn}：toolFile 须为被执行工具文件的路径或 null`);
  return { repo, slug, upstreams: [...new Set(upstreams)].sort(), remoteNames: [...new Set(remoteNames)].sort(), toolFile };
}
function preMergeSnapshot(params) { // → { snapshot, reason }：快照是 §5.11 的输入全集；reason 是工具侧当次的封闭原因（供阻断行加 detail，不进快照）
  const { repo, slug, upstreams, remoteNames, toolFile } = runParamsOf('takePreMergeInputSnapshot', params);
  const candidate = `refs/heads/feat/${slug}`, mainRef = 'refs/heads/main', ticketPath = `docs/tickets/${slug}.md`;
  const head = headOf(repo);
  const candidateOid = refOid(repo, candidate);
  const mainOid = refOid(repo, mainRef);
  const { tool, ticket, config, reason } = preMergeInputs(repo, head, ticketPath, toolFile); // 工具记录在 H 求值（工具路径的 W 与未过滤 OID 取被执行文件）；声明输入取 consumer
  return { reason, snapshot: {
    candidate: { ref: candidate, oid: candidateOid },
    main: { ref: mainRef, oid: mainOid },
    'run-checkout-head': head,
    'upstream-refs': upstreams.map(u => { const ref = `refs/heads/feat/${u}`; return { ref, oid: refOid(repo, ref) }; }),
    'declared-inputs': { ticket, config },
    'remote-identities': remoteIdentities(repo, remoteNames),
    'tool-identity': tool,
    derived: { 'merge-base': mergeBase(repo, candidateOid, mainOid), 'main-latest-merge-commit': latestMergeCommit(repo, mainOid) },
  } };
}
export function takePreMergeInputSnapshot(params = {}) {
  return preMergeSnapshot(params).snapshot;
}
export const samePreMergeInputSnapshot = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── §7.1 pre-merge 生成时状态：声明输入 → 运行检出 HEAD、候选 ref、main ref 移动 → 输入快照变化 ───────────────
const DECLARED_INPUT_KEYS = ['ticket', 'config']; // 声明输入文件的求值顺序
function firstDeclaredInputFailure(repo, snapshot) { // 首个不成立的声明输入的 detail；都成立 → null
  for (const key of DECLARED_INPUT_KEYS) {
    const state = declaredInputState({ repo, identity: snapshot['declared-inputs'][key] });
    if (!state.ok) return state.detail;
  }
  return null;
}
const headsMoved = (before, after) => before['run-checkout-head'] !== after['run-checkout-head'] || before.candidate.oid !== after.candidate.oid || before.main.oid !== after.main.oid;
export function beginPreMergeRun(params = {}) {
  const { repo, ...run } = runParamsOf('beginPreMergeRun', params);
  const { snapshot, reason } = preMergeSnapshot({ repo, ...run });
  const start = { repo, ...run, snapshot, harnessReason: reason }; // harnessReason：开始快照工具侧的封闭原因（内部交接成员，不落盘；阻断行据此加 detail）
  const dirtyDetail = firstDeclaredInputFailure(repo, snapshot); // 顺序 1：声明输入文件不满足 §5.12 的声明输入条件
  return dirtyDetail === null ? { state: 'SANDWICH-OK', detail: null, start } : { state: 'UNVERIFIABLE-DIRTY', detail: dirtyDetail, start };
}
export function endPreMergeRun(begin) {
  if (begin === null || typeof begin !== 'object' || typeof begin.state !== 'string' || begin.start === null || typeof begin.start !== 'object') throw new TypeError('endPreMergeRun：须提供 beginPreMergeRun 的返回值');
  if (begin.state !== 'SANDWICH-OK') return { state: begin.state, detail: begin.detail, snapshot: null, harnessReason: begin.start.harnessReason }; // 开始时已不完整：保持（封闭原因也沿用开始时的那一个）
  const { repo, snapshot: before, ...params } = begin.start;
  const { snapshot, reason } = preMergeSnapshot({ repo, ...params });
  const end = { harnessReason: reason }; // 结束快照工具侧的封闭原因（不落盘）
  const endDirtyDetail = firstDeclaredInputFailure(repo, snapshot);
  if (endDirtyDetail !== null) return { state: 'UNVERIFIABLE-DIRTY', detail: endDirtyDetail, snapshot, ...end }; // 顺序 1（结束时）
  if (headsMoved(before, snapshot)) return { state: 'HEAD-MOVED-DURING-RUN', detail: null, snapshot, ...end }; // 顺序 2
  if (!samePreMergeInputSnapshot(before, snapshot)) return { state: 'MUTATED-DURING-RUN', detail: null, snapshot, ...end }; // 顺序 3
  return { state: 'SANDWICH-OK', detail: null, snapshot, ...end }; // 顺序 4
}

// ── §7.2 诊断接缝：§6 投影、行 7 的输入变化归类、供核心模块使用的 preMerge 钩子对 ────────────────────────
const pickDeclared = ({ path, blob, attributes }) => ({ path, blob, attributes }); // §6 的 { path, blob, attributes }
export function preMergeIdentitySections(snapshot) {
  const { ticket, config } = snapshot['declared-inputs'];
  return {
    'tool-identity': { ...snapshot['tool-identity'] }, // §5.12 七项，即 §6 tool-identity
    'input-identity': {
      ticket: pickDeclared(ticket),
      config: pickDeclared(config),
      'upstream-refs': snapshot['upstream-refs'].filter(r => r.oid !== null), // 只收存在的：不存在的 ref 没有 OID，§6 不收
      'remote-identities': snapshot['remote-identities'].flatMap(r => r.identities),
    },
  };
}
const canonical = v => (Array.isArray(v) ? v.map(canonical) : v !== null && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v); // 对象键排序后的规范化：记录经序列化往返后键序可能不同，比较不计键序
const sameJson = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
function sameList(a, b, keyOf) { // 清单比较不计顺序：按键排序后逐项相等
  const sort = list => [...list].sort((x, y) => (keyOf(x) < keyOf(y) ? -1 : keyOf(x) > keyOf(y) ? 1 : 0));
  return sameJson(sort(a), sort(b));
}
export function firstChangedPreMergeInput({ repo, recorded, now, recordedConsumerHead } = {}) { // 记录的 pre-merge 身份对当前快照：首个变化的类别；都没变 → null
  if (typeof repo !== 'string' || recorded === null || typeof recorded !== 'object' || now === null || typeof now !== 'object') throw new TypeError('firstChangedPreMergeInput：须提供 repo、记录的 pre-merge 身份与当前快照');
  if (!isOid(recordedConsumerHead)) throw new TypeError('firstChangedPreMergeInput：须提供记录时的 consumer HEAD（recordedConsumerHead，OID）'); // 必填：不得以记录的工具字段代替
  const tool = recorded['tool-identity'], input = recorded['input-identity'];
  if (now.candidate.oid !== recorded.subject['candidate-head']) return 'candidate'; // 候选分支前进
  if (now.main.oid !== recorded.subject['main-tip']) return 'main'; // main 前进（pre-merge 没有不相交豁免）
  const toolNow = now['tool-identity'];
  if (tool['tool-blob'] !== toolNow['tool-blob'] || !sameJson(tool['tool-attributes'], toolNow['tool-attributes'])) return 'tool'; // 被执行工具的已提交内容身份变了
  if (tool['run-checkout-head'] !== toolNow['run-checkout-head']) return 'input'; // H HEAD（两侧都是工具记录内的 run-checkout-head）
  if (recordedConsumerHead !== now['run-checkout-head']) return 'input'; // consumer HEAD（记录时显式传入的顶层 run-checkout-head 对当前顶层 run-checkout-head）
  if (!sameList(input['upstream-refs'], now['upstream-refs'].filter(r => r.oid !== null), r => r.ref)) return 'input'; // 上游 ref 的存在性与 OID
  if (['ticket', 'config'].some(key => !sameJson(pickDeclared(input[key]), pickDeclared(now['declared-inputs'][key])))) return 'input'; // 票文件与 harness.config.md 的身份
  if (!sameList(input['remote-identities'], now['remote-identities'].flatMap(r => r.identities), r => r.name)) return 'input'; // remote-identity
  if (recorded.subject.base !== now.derived['merge-base']) return 'input'; // 推导项 merge-base（main 最近 merge commit 由 main 的 OID 决定，§6 无对应字段）
  return null;
}
const FEAT_PREFIX = 'refs/heads/feat/';
export function preMergeHooks({ repo, identity, recordedConsumerHead, upstreams = null, remoteNames = null } = {}) { // 交给核心模块 diagnoseIdentity(…, { preMerge })
  if (typeof repo !== 'string' || identity === null || typeof identity !== 'object') throw new TypeError('preMergeHooks：须提供 repo 与已解析的 pre-merge 身份');
  if (!isOid(recordedConsumerHead)) throw new TypeError('preMergeHooks：须提供记录时的 consumer HEAD（recordedConsumerHead，OID）'); // 必填：经 firstChangedInput() 原样转发
  const subject = identity.subject, tool = identity['tool-identity'], input = identity['input-identity'];
  const slug = subject != null && typeof subject.branch === 'string' && subject.branch.startsWith(FEAT_PREFIX) ? subject.branch.slice(FEAT_PREFIX.length) : null;
  if (slug === null || !isSlug(slug)) throw new TypeError('preMergeHooks：subject.branch 须为 refs/heads/feat/<slug>');
  if (tool == null || tool['tool-path'] !== TOOL_PATH) throw new TypeError(`preMergeHooks：tool-identity.tool-path 须为 ${TOOL_PATH}`);
  if (input == null || input.ticket == null || input.ticket.path !== `docs/tickets/${slug}.md` || input.config == null || input.config.path !== CONFIG_PATH) throw new TypeError('preMergeHooks：input-identity 的票文件与 harness.config.md 路径须与 slug 对应');
  const extraUpstreams = upstreams ?? [], extraRemotes = remoteNames ?? [];
  if (!Array.isArray(extraUpstreams) || !extraUpstreams.every(isSlug)) throw new TypeError('preMergeHooks：upstreams 须为上游 slug 的数组');
  if (!Array.isArray(extraRemotes) || !extraRemotes.every(n => typeof n === 'string' && NAME_RE.test(n))) throw new TypeError('preMergeHooks：remoteNames 须为 remote 名的数组');
  const recordedUpstreams = input['upstream-refs'], recordedRemotes = input['remote-identities'];
  if (!Array.isArray(recordedUpstreams) || !recordedUpstreams.every(r => r != null && typeof r.ref === 'string' && r.ref.startsWith(FEAT_PREFIX))) throw new TypeError('preMergeHooks：input-identity.upstream-refs 须为 [{ ref: refs/heads/feat/<上游>, oid }]');
  if (!Array.isArray(recordedRemotes) || !recordedRemotes.every(r => r != null && typeof r.name === 'string' && NAME_RE.test(r.name))) throw new TypeError('preMergeHooks：input-identity.remote-identities 须为 [remote-identity]');
  // 上游与 remote 取「记录里有的」并上「调用方补充的」：记录时不存在、之后才出现的上游 ref 或 remote 才能被发现
  const ups = [...new Set([...recordedUpstreams.map(r => r.ref.slice(FEAT_PREFIX.length)), ...extraUpstreams])];
  const names = [...new Set([...recordedRemotes.map(r => r.name), ...extraRemotes])];
  return {
    toolUnpinned() { // 行 3：判据 1、6 按记录值核验可追溯性；判据 1–6 对当前检出里正在执行的工具求值
      return !toolTraceable({ repo, tool }) || !toolPinning({ repo, tool: toolIdentity({ repo }) }).pinned;
    },
    firstChangedInput() { // 行 7：candidate、main、tool、input，取首个命中
      const now = takePreMergeInputSnapshot({ repo, slug, upstreams: ups, remoteNames: names });
      return firstChangedPreMergeInput({ repo, recorded: identity, now, recordedConsumerHead });
    },
  };
}
