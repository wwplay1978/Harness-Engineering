// pre-merge-check.mjs — 自治流水线合并门控断言（spec 20 §3-4，v3 新增）
// 用法：node pre-merge-check.mjs <项目根> <slug> [--no-log] [--spec=<docs/specs/<spec>.md>] [--redteam-binding=<类>:<路径>@<sha256>]…
//   在合并 feat/<slug> 前运行：全部门绿 exit 0（并落盘 docs/reviews/<slug>-premerge.log），
//   任一红 exit 1（活合并场景下 log 同样落盘——失败证据也是审计工件）。
// 断言（全部机器可判定；自由文本依赖链为软门+机器辅助，见 §4 依赖项）：
//   A. spec/tickets 零偷改：git diff main...feat/<slug> -- docs/specs/ docs/tickets/ 为空
//   B. main 直提白名单：自上一 merge commit 起的 main 直提逐条对照
//      （chore: archive* / docs: spec* / docs: agents* / 尾注 committed on user authorization）
//   C. 分支唯一且未合并：feat/<slug> 存在、HEAD ≠ main、尚未在 main（--no-ff 单分支语义）
//   D. 上游依赖机器辅助：ticket 文件声明的依赖 slug——其 feat 分支已删（合并惯例）或已入 main
//      （解析软门/判定面物理分离：软门 catch 只含 ticket 解析；判定面 spawnSync 三态+stderr 告警检查
//      fail-closed——git 运行错误或 ref 状态不可靠（如 broken ref）=门红，不得降格软门 PASS）
//      （r5 parser-fix：逐物理行扫描+fence 状态机+封闭六 label 文法+canonical none+显式两形态+五态/
//       三前置 FAIL；输出按逐上游路径登记 branch-absent/ancestor/pending/operational-error——spec
//       docs/specs/premerge-gate-d-dependency-parser-fix.md r5 §4）
//   P. auto-push 双保险（spec 20 §4）：项目配置 auto_push_remote 缺省=不自动 push；配置时解析
//      其 remote URL 对照内置公开仓禁止列表——命中即红（公开仓/发布流程永不自动 push）
//   E. 输出落盘 docs/reviews/<slug>-premerge.log（archiver 归档复核的依据，spec 20 §3-6）
//      ——副作用面收口（spec 20 §3-6 r8）：落盘是条件副作用而非无条件副作用——
//        仅活合并场景（门 C 判定在位且未合并）才写目标仓；已合并/分支已删 slug 的回归验证
//        判定仅 stdout（防诊断性运行覆写 git 内已归档证据）；--no-log 任何场景零写盘；
//        项目根不存在/非 git 仓直接 exit 2（防手误路径就地建目录）。
//      ——身份头（票 premerge-identity-log-header；spec verdict-identity-freshness r9 §5.11、§7.1）：落盘的 log 在判定行之后、
//        门块之前多一个 ```yaml 块（运行前后输入快照、生成时状态、工具钉住结果、绑定工件清单）；头本身只记录，不改任何门的判定。
//        票 verdict-fail-closed-gate-contract 起：头绑定实际执行的工具文件（记被执行文件的字节与 OID），本轮的生成时状态与工具钉住
//        另由 V 块按 §7.2 求值并阻断（计入退出码）；结束时的那一半在门 E 取结束快照处求值
//   S. 红队门（见门 P 之后的注释块）：方案门（spec-redteam）与合并门（redteam）报告的 schema、隐私、统计、绑定与级别检查——
//      shape-invalid、evidence-incomplete、stats-mismatch、artifact-unbound 与检查器异常使该门 UNVERIFIABLE（[FAIL] 红队门 …，
//      计入退出码、进 log）；skip 声明、binding-by-convention、unbound-artifact 与 p0-claims=k 仍只输出 [WARN]，
//      不进任何门的判定与退出码，不进 log
//   V. verdict-shadow（见门 P 之后的注释块）：本 slug 现行 verdict 的新鲜度诊断按 §7.3、§9 fail-closed——不是 FRESH 的诊断各输出一行
//      [FAIL] verdict <类型> <status>[ detail=…] <处置>（UNVERIFIABLE-* 停链转人工；STALE-* 须重新生成 verdict；FRESH-FEATURE-SNAPSHOT
//      合并前须取得 merge-result verdict），计入退出码、进 log；只有上一轮 pre-merge 记录的比较仍是 [WARN]，不进任何门的判定与退出码。
//      红队门采用的 level full 合并门报告就是本 slug 现行的 red-team verdict（经级 1／级 2 绑定可以不在约定名上），按被采用的那条路径诊断
// 注意：本脚本只做判定，不执行合并、不 push——push 白名单见项目配置 auto_push_remote（无键=不自动 push）。
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync, readdirSync, existsSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const noLog = process.argv.includes('--no-log');
const [P, slug] = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (!P || !slug) { console.error('用法：node pre-merge-check.mjs <项目根> <slug> [--no-log] [--spec=<docs/specs/<spec>.md>] [--redteam-binding=<类>:<路径>@<sha256>]…'); process.exit(2); }
if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) { console.error(`slug 非法（仅小写字母/数字/连字符，防工件路径逃逸）：${slug}`); process.exit(2); }
if (slug.length > 64) { console.error(`slug 超长（${slug.length} 字符，上限 64）`); process.exit(2); }
try {
  if (execFileSync('git', ['-C', P, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).trim() !== 'true') throw new Error('not a work tree');
} catch (e) { console.error(`项目根不可用（不存在或非 git 仓，拒绝执行防就地建目录）：${P}`); process.exit(2); }
// 显式 spec（票 premerge-explicit-spec-static-anchor）：--spec=<consumer 仓内相对路径>。一份 spec 拆成多张票时 ticket slug 与 spec 文件名不同——
// 方案门（spec-redteam）按它读级别声明、按它的 slug（文件名去掉 .md）绑定工件并与报告自述的 report.slug 互校；未给出时回退约定路径
// docs/specs/<slug>.md，行为不变；合并门（redteam）始终按 ticket slug。形状非法、给出多次（含没有 = 的裸 --spec）、指向的不是项目根下的
// 普通文件 → 用法错误 exit 2：fail-closed，任何门都不运行，该路径不被读取。消息封闭，不回显原值（原值可能是绝对路径）。
const SPEC_ARG = '--spec=', SPEC_DIR = 'docs/specs/';
function explicitSpec(root, argv) { // → { path, slug }；未给出 → null
  const given = argv.filter(a => a === '--spec' || a.startsWith(SPEC_ARG));
  if (given.length === 0) return null;
  const path = given.length === 1 ? given[0].slice(SPEC_ARG.length) : ''; // 给出多次与裸 --spec 都按空值拒绝
  const name = path.startsWith(SPEC_DIR) ? path.slice(SPEC_DIR.length) : '', base = name.slice(name.lastIndexOf('/') + 1);
  const shaped = base.length > 3 && base.endsWith('.md') && /^[a-z0-9][a-z0-9-]*$/.test(base.slice(0, -3)) // 文件名＝<spec slug>.md；slug 文法同绑定模块
    && path === path.trim() && !/[\u0000-\u001f\u007f\\:]/.test(path) && path.split('/').every(seg => seg !== '' && seg !== '.' && seg !== '..');
  if (!shaped) { console.error('--spec 非法：须为项目根下 docs/specs/ 内的仓内相对 .md 路径（文件名即 spec slug），且只给出一次'); process.exit(2); }
  let file; try { file = statSync(join(root, ...path.split('/')), { throwIfNoEntry: false }); } catch { file = undefined; } // stat 自身出错（如 ENOTDIR）同样按不存在处理，不让异常带路径外溢
  if (!file?.isFile()) { console.error('--spec 指向的文件在项目根下不存在或不是普通文件'); process.exit(2); }
  return { path, slug: base.slice(0, -3) };
}
const spec = explicitSpec(P, process.argv.slice(2));
const git = (...a) => execFileSync('git', ['-C', P, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); // stderr 管道化（attempt=2）：execFileSync 默认把子进程 stderr 透传到本进程 stderr——census 独立通道以「stderr 非空=执行错误」；管道化后子进程 stderr 仅入 error 对象不入本进程 stderr，门消息首行（e.message.split('\n')[0]）与语义零变化
const lines = [];
const log = m => { lines.push(m); console.log(m); };
let fail = 0;
const gate = (name, ok, detail) => { log(`${ok ? '[PASS]' : (fail++, '[FAIL]')} 门${name} ${detail}`); };

// 门 D 解析面的文法表（原在门 D 段首；身份头须在各门之前解析上游清单，而 parseTicketDependency 是函数声明（提升）、这两个 const
// 不是——故在此初始化。内容零变化：门 D 的解析函数与判定面仍在原处）
const DEP_RE = {
  fenceOpen: /^ {0,3}(`{3,}|~{3,})/,
  wrap: /^[ \t]*(?:>[ \t]*)*(?:[-+*][ \t]+)?/,
  labelValue: /^(?<label>\*\*票依赖(?:（(?<q1>[^（）：:\r\n]*)）)?\*\*|\*\*依赖\*\*|票依赖(?:（(?<q2>[^（）：:\r\n]*)）)?|依赖)[ \t]*[：:](?<value>.*)$/,
  noneBoundary: /^无(?:$|[\s]|[(（，,。；;：:])/,
  backtick: /`([^`\n]+)`/g,
  bareFeat: /(?<![A-Za-z0-9_./-])feat\/([a-z0-9][a-z0-9-]{2,})(?![A-Za-z0-9_./-])/g,
  slugCharset: /^[a-z0-9][a-z0-9-]{2,}$/,
};
const RESERVED_UPSTREAMS = new Set(['main', 'master', 'develop']); // reserved 集精确三值（spec §3/§4.6——不得自行扩）

// 身份头（票 premerge-identity-log-header；spec verdict-identity-freshness r9 §5.11、§7.1、§8）：落盘的 log 在判定行之后、门块之前多一个
// ```yaml 块——运行前后两次输入快照（T5 模块 takePreMergeInputSnapshot 的完整形状）、生成时状态（§7.1 四值与 detail）、工具钉住结果
// （§5.12）与绑定工件清单；身份值只有 OID、仓内相对路径与封闭枚举（§6），不带绝对路径（§8）。头本身只记录：既有五门的判定、落盘条件与
// 覆盖规则不因身份头改变；本轮的生成时状态与工具钉住由 V 块按 §7.2 求值并阻断（计入退出码），结束时的那一半在门 E 取结束快照处求值。
//   - 何时取：--no-log 不写 log，也就不取快照、不加载同目录模块（工具被单独复制到别处运行时仍可用）。其余调用在各门之前取开始快照
//     （活合并要到门 C 才知道；死 slug 的运行在这里白取一次，门 E 照旧不写盘、不输出），门 E 写盘之前取结束快照。
//   - 同目录模块只能惰性 import()，且按工具文件自身的位置解析（import.meta.url），不看 cwd。
//   - 失败语义：模块加载不到或快照取不到时，活合并在门 E 如实 [FAIL]、非零退出、不落盘——不写没有身份头的 log；
//     模块加载失败的原始消息带文件绝对路径，不回显。
//   - 上游清单与 remote 名是 T5 的入参、由调用方给出：上游与门 D 用同一解析器各自读一次票文件——门 D 解析软门跳过（票文件读不到）、
//     或依赖声明本身不可判定（围栏未闭合／格式残缺／多个声明）时上游清单未知，头里记 unknown；门 D 的结果不因此改变。
//     remote 名与门 P 同一读法（正则与「是 remote 名」的判别条件逐字相同；门 P 的代码不动，各读一次）：auto_push_remote 配的是
//     remote 名而不是 URL 时才记。
//   - 工具身份与钉住按 §5.12 绑定实际执行的工具文件（票 verdict-fail-closed-gate-contract；QA 实证问题一：头必须证明实际执行的就是它
//     记录的那份字节）：被执行文件的绝对路径用 realpathSync 取得，入参是按 import.meta.url 构造的 URL 对象——按工具文件自身的位置解析、
//     不看 cwd，符号链接解到真实文件；把它作为 toolFile 交给 T5——快照里工具记录的 workspace-identity 是实际执行字节的未过滤 OID、
//     workspace-match 是实际执行字节与 tool-blob（运行检出 HEAD 上该路径的 blob）的字节比较结果；钉住判据 5 对「运行检出里该路径的
//     工作区文件」与「实际执行的文件」都要求成立，两者是同一文件时与 r9 逐字相同。工具身份在被执行文件的 Git 根（Harness repository）
//     里求值（票 external-consumer-harness-compatibility；spec r3 §5.1–§5.3）：Git 根就是项目根时是自举形态，与 r9 逐字相同；否则它必须
//     等于机器配置 harness_repo 的 realpath。被执行文件不是 Harness repository 里已提交的那一份时，头如实记 workspace-match: null、
//     tool-pinning: { pinned: false, failed: [5] }，并由 V 块阻断；Harness repository 不可判定、不合资格或配置不可用时，头记 r3 §5.3 的
//     封闭记录（tool-commit／tool-blob／工具记录内的 run-checkout-head 为 null、failed 六项），V 块的阻断行带 detail=<封闭原因>。
//     结束时的钉住同样在门 E 求值：开始时已钉住而取到结束快照后不再钉住（例如被执行文件在检出之外时，运行中有人改了检出里该路径的
//     工作区文件——结束快照只看被执行文件，看不到这一处）→ UNVERIFIABLE-PREMERGE-TOOL-UNPINNED，头里的 tool-pinning 与判定因此一致。
//     定位不到被执行文件（抛错）时身份头不可用：门 E 如实 FAIL、不落盘。绝对路径只用于取字节与 OID，不进头、不进任何输出。
const UPSTREAM_UNKNOWN_MODES = ['fence-unclosed', 'malformed', 'multi-declaration']; // 依赖声明不可判定的三种结局：上游清单未知
const firstLine = e => String(e && e.message || e).split('\n')[0]; // 消息卫生：只取首行（与各门一致）
async function identityBegin() { // 各门之前：加载模块、定上游清单与 remote 名、定位实际执行的工具文件、取开始快照；失败抛出（消息封闭），由调用点记为 error
  let ws;
  try { ws = await import(new URL('./verdict-workspace-identity.mjs', import.meta.url).href); }
  catch { throw new Error('身份模块不可加载'); }
  let toolFile; // 实际执行的工具文件（绝对路径）：只交给 T5 取字节与未过滤 OID，不进任何输出
  try { toolFile = realpathSync(new URL(import.meta.url)); } // import.meta.url 是字符串，须先构造 URL 对象再交给 fs
  catch { throw new Error('执行的工具文件不可定位'); }
  let dep;
  try { dep = parseTicketDependency(P, slug); } catch { dep = { ok: false }; } // 票文件读不到：与门 D 的解析软门同一结局
  let val = '';
  try {
    const cfgPath = join(P, 'harness.config.md');
    const m = existsSync(cfgPath) ? readFileSync(cfgPath, 'utf8').match(/^\|\s*auto_push_remote\s*\|\s*([^|]*?)\s*\|/m) : null;
    if (m) val = m[1].trim();
  } catch { val = ''; } // 配置读不到：门 P 自己会报，这里只当没有 remote 名
  const isName = val && !/:\/\//.test(val) && !val.startsWith('git@') && val !== '（无）' && val !== '无';
  return {
    error: null,
    ws,
    upstreamList: dep.ok && !UPSTREAM_UNKNOWN_MODES.includes(dep.mode) ? 'known' : 'unknown',
    begin: ws.beginPreMergeRun({ repo: P, slug, upstreams: dep.ok && Array.isArray(dep.ups) ? dep.ups : [], remoteNames: isName ? [val] : [], toolFile }),
    toolFile,
  };
}
let identity = null; // null：--no-log（不写 log，不取快照）；{ error: null, ws, upstreamList, begin, toolFile }：已取开始快照；{ error }：取不到，门 E 如实 FAIL
if (!noLog) {
  try { identity = await identityBegin(); } catch (e) { identity = { error: firstLine(e) }; }
}
const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v); // 块映射（红队门的身份互校与 verdict 的形状检查也用它）
// 身份头的 YAML 序列化（§6 身份块写法的子集）只有一份实现：核心模块导出的 emitYamlLines（票 external-consumer-harness-compatibility，
// spec r3 §5.7：序列化器自本文件原样上移，主工具与身份 CLI 共用）。核心模块只在使用点惰性 import 一次，身份头的序列化与报告诊断共用同一实例
let coreModule = null;
async function loadCore() {
  return (coreModule ??= await import(new URL('./verdict-identity-core.mjs', import.meta.url).href));
}
async function identityHead({ ws, upstreamList, begin, toolFile }) { // 门 E 写盘前：结束快照与生成时状态、工具钉住（头里的字段与结束时行 3 的判定共用同一次求值）、绑定工件清单 → ```yaml 块
  const end = ws.endPreMergeRun(begin);
  if (begin.state === 'SANDWICH-OK' && end.state !== 'SANDWICH-OK') verdictFail('pre-merge', { status: 'UNVERIFIABLE-RUN-INTEGRITY', detail: end.detail }); // 本轮结束时的生成时状态（§7.1 顺序 1–3；V 块行 1 的另一半）：只在活合并落盘路径求值，进本 log 的门块；开始时已不完整的运行已在 V 块记行 1，不重复
  const start = begin.start.snapshot, tool = start['tool-identity'], { ticket, config } = start['declared-inputs'];
  const pinning = ws.toolPinning({ repo: P, tool, toolFile }); // 只算一次：头的 tool-pinning 字段与结束时行 3 的判定共用（对开始快照记录的工具身份求 §5.12 六项判据，字节按当时工作区与被执行文件重算）
  if (begin.state === 'SANDWICH-OK' && end.state === 'SANDWICH-OK' && verdictPinnedAtStart && !pinning.pinned) verdictFail('pre-merge', { status: 'UNVERIFIABLE-PREMERGE-TOOL-UNPINNED', detail: end.harnessReason }); // 行 3 的另一半（detail 只在 Harness repository 不可判定、不合资格或配置不可用时出现，r3 §5.3；普通未钉住不带）：开始时已钉住（V 块求值成立后记下）而结束取快照后不再钉住——例如运行中改了运行检出里该路径的工作区文件，被执行文件在检出之外时结束快照看不到这一处；头的记录与判定因此一致。开始时已判未钉住（V 块已输出）或结束时不完整（上一行已输出）的运行不重复
  const core = await loadCore(); // 身份头用核心模块的那一份 YAML 序列化器
  return '```yaml\n' + core.emitYamlLines({
    'verdict-type': 'pre-merge',
    'generation-state': end.state,
    'generation-detail': end.detail,
    'tool-pinning': pinning,
    'upstream-list': upstreamList,
    'bound-artifacts': [ // 本次运行绑定的工件：执行的工具与门 D、门 P 读的两个声明输入（取开始快照；blob 取自运行检出 HEAD）
      { path: tool['tool-path'], blob: tool['tool-blob'] },
      { path: ticket.path, blob: ticket.blob },
      { path: config.path, blob: config.blob },
    ],
    'snapshot-start': start, // 运行前的完整输入快照（§5.11 输入全集）
    'snapshot-end': end.snapshot, // 运行后的完整输入快照；开始时已不完整则不再取（T5 语义），记 null
  }, '').join('\n') + '\n```';
}

// A. spec/tickets 零偷改
try {
  const d = git('diff', `main...feat/${slug}`, '--', 'docs/specs/', 'docs/tickets/');
  gate('A spec/tickets 零偷改', d === '', d === '' ? 'diff 为空' : `票内改动 spec/tickets（先行提交或还原）：\n${d.split('\n').slice(0, 8).join('\n')}`);
} catch (e) { gate('A', false, `git 不可用或分支不存在：${e.message.split('\n')[0]}`); }

// B. main 直提白名单（时间窗=自上一 merge commit 起）
try {
  const win = git('log', 'main', '--oneline', '--no-merges', 'HEAD..main').split('\n').filter(Boolean);
  // 时间窗取 main 上最近一次 merge 之后：用 ^.. 不可靠时回退 HEAD..main 全量对照
  let since = '';
  try { since = git('log', 'main', '--merges', '-1', '--format=%H'); } catch {}
  const scope = since ? git('log', `${since}..main`, '--oneline', '--no-merges') : win.join('\n');
  // 授权直提哈希集：--grep 同时搜 subject 与 body（死条款修复 2026-09-15：--oneline 行只含
  // hash+subject，正文尾注的原子串匹配恒不命中；改为按整条 commit message 匹配后收集哈希集判定）
  let authed = new Set();
  try {
    authed = new Set(git('log', `${since || 'HEAD'}..main`, '--no-merges', '-E',
      '--format=%h',
      '--grep=committed on user authorization [0-9]{4}-[0-9]{2}-[0-9]{2}'
    ).split('\n').filter(Boolean));
  } catch {}
  const bad = scope.split('\n').filter(Boolean).filter(l => {
    const s = l.replace(/^[0-9a-f]+ /, ''); // --oneline 行带短 hash 前缀；白名单正则锚定行首，须先剥离再判
    if (/^chore: archive/.test(s)) return false;
    if (/^docs: spec /.test(s)) return false;
    if (/^docs: agents/.test(s)) return false;
    if (authed.has(l.split(' ')[0])) return false;
    return true;
  });
  gate('B main 直提白名单', bad.length === 0, bad.length ? `非白名单直提：\n${bad.join('\n')}` : `${scope.split('\n').filter(Boolean).length} 条均在白名单（窗口自 ${since.slice(0, 7) || 'HEAD..main'}）`);
} catch (e) { gate('B', false, `时间窗读取失败：${e.message.split('\n')[0]}`); }

// C. 分支唯一且未合并
let live = false; // 活合并场景标记（门 E 落盘条件，spec 20 §3-6 r8）：分支在位且未合并=真实门禁运行
try {
  const br = git('branch', '--list', `feat/${slug}`);
  const merged = git('branch', '--merged', 'main', '--list', `feat/${slug}`);
  live = br !== '' && merged === '';
  gate('C 分支唯一未合并', live, br === '' ? `feat/${slug} 不存在` : merged !== '' ? '已在 main（重复合并）' : '在位且未合并');
} catch (e) { gate('C', false, e.message.split('\n')[0]); }

// D. 上游依赖机器辅助——解析面/判定面物理分离（premerge-gate-d-ancestor-status-fix；R2 复审 P1-R1/P1-R2 收口）：
//    软门唯一合法作用域=下方解析 try/catch（物理只含 ticket 读取/「依赖」行识别/token 解析）；
//    判定面（parsed.ok 且 ups 非空后的整块）物理位于解析 catch 之外——判定面异常只有两种结局：
//    落入判定兜底 FAIL，或兜底自身再抛→穿出为未捕获崩溃（非零退出）；控制流上不存在重入软门 PASS 的路径。
//    fail-closed 判据（git 2.55 实测）：退出形态（status/signal/error）之外还查 stderr 告警——
//    broken ref 实测形=branch-list status 0+stdout 空+stderr 非空告警（stdout 空≠「分支已删」可信证据），一律 errs。
// 门 D 解析面（premerge-gate-d-dependency-parser-fix，spec r5 §4.1~§4.10）：逐物理行扫描＋fence 状态机＋
// 封闭六 label 文法（票依赖／票依赖（限定）／**票依赖**／**票依赖（限定）**／依赖／**依赖**）＋数量规则＋
// canonical none 精确边界＋显式两形态（反引号形/裸 feat/ 形对称 token 边界）＋五态/三前置 FAIL 结局空间。
// 文法结局一律返回记录、从不抛（进软门 catch 仅剩票文件读取 I/O 异常与 parser 缺陷型 runtime 异常）。
// 文法表 DEP_RE、RESERVED_UPSTREAMS 已上移至各门之前（见文件前部「门 D 解析面的文法表」），内容零变化。
function labelTypeOf(label, qualified) { // M4 label 闭集字面量（限定内容以 … 省略）
  if (label === '依赖') return '依赖';
  if (label === '**依赖**') return '**依赖**';
  if (label.startsWith('**票依赖')) return qualified ? '**票依赖（…）**' : '**票依赖**';
  return qualified ? '票依赖（…）' : '票依赖';
}
function extractCandidates(value, slug) { // §4.5~§4.6：形态 1 反引号形（捕获→trim→剥仅开头一次 feat/→终验）；形态 2 裸 feat/ 形仅形态 1 命中区间之外（前后 [A-Za-z0-9_./-] 排除对称边界）
  const spans = [], cands = [];
  for (const m of value.matchAll(DEP_RE.backtick)) { spans.push([m.index, m.index + m[0].length]); cands.push({ form: 'backtick', char_offset: m.index, raw: m[1] }); }
  for (const m of value.matchAll(DEP_RE.bareFeat)) { if (spans.some(([s, e]) => m.index >= s && m.index < e)) continue; cands.push({ form: 'bare-feat', char_offset: m.index, raw: m[0] }); }
  cands.sort((a, b) => a.char_offset - b.char_offset); // declaration value 内位置升序
  const seen = new Set();
  for (const c of cands) { // 判定序确定性：charset→reserved→self→duplicate（首败即定类）
    const normalized = c.raw.trim().replace(/^feat\//, '');
    c.normalized = normalized;
    if (!DEP_RE.slugCharset.test(normalized)) { c.classification = 'charset-invalid'; continue; }
    if (RESERVED_UPSTREAMS.has(normalized)) { c.classification = 'reserved'; continue; }
    if (normalized === slug) { c.classification = 'self'; continue; }
    if (seen.has(normalized)) { c.classification = 'duplicate'; continue; }
    seen.add(normalized);
    c.classification = 'valid';
  }
  return cands;
}
function parseTicketDependency(P, slug) { // §4.10 总控：确定性优先序 fence-unclosed→malformed→multi-declaration→五态；解析产物经返回记录承载过界
  const tf = join(P, 'docs', 'tickets', `${slug}.md`);
  let content = existsSync(tf) ? readFileSync(tf, 'utf8') : '';
  if (content.charCodeAt(0) === 0xfeff) content = content.slice(1); // BOM 防御：首字符 U+FEFF 剥离一次（malformed Unicode 按 Node 默认 lossy 解码为 U+FFFD，落文法结局空间，非 catch 面）
  const lines = content.split('\n').map(l => (l.endsWith('\r') ? l.slice(0, -1) : l)); // CRLF 吸收；行号=1 起物理行号
  let fence = null; const outside = [];
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i], line = i + 1;
    if (!fence) {
      const m = text.match(DEP_RE.fenceOpen);
      if (m) { fence = { ch: m[1][0], n: m[1].length, line }; continue; } // 开 fence（记 ch/长度 n/行号；info string 不限）
      outside.push({ line, text }); // fence 外行才可成为 declaration（缩进代码块不视为 fence，按文法处理）
    } else if (new RegExp(`^ {0,3}${fence.ch}{${fence.n},}[ \\t]*$`).test(text)) fence = null; // 关 fence：整行 fence 字符 m≥n
  }
  if (fence) return { ok: true, mode: 'fence-unclosed', fenceLine: fence.line }; // EOF 仍处 fence 内→前置 FAIL（披露起始行号；位置无关不豁免）
  const legal = [], malformed = [];
  for (const { line, text } of outside) {
    const rest = text.replace(DEP_RE.wrap, ''); // 步 1 行首包装剥离（单个锚定正则，一次：空白→blockquote 组→可选恰一个 bullet；`**依赖**` 首字符 `*` 后随 `*` 非空白→bullet 分支不命中）
    const m = rest.match(DEP_RE.labelValue); // 步 2 label＋value（锚定剥离余串行首；value 同一物理行、`.` 无 s 标志永不跨行）
    if (m) {
      const q = m.groups.q1 ?? m.groups.q2 ?? null;
      if (q !== null && q.includes('票依赖')) { malformed.push({ line, kind: '限定内含 declaration label 字样' }); continue; } // 后检查（限定内禁字符已由字符类排除，子串后检查钉死）
      legal.push({ line, label: labelTypeOf(m.groups.label, q !== null), value: m.groups.value });
      continue;
    }
    const pm = rest.match(/^(?:\*\*)?(票依赖|依赖)/); // 步 3 malformed 探针（仅步 2 未命中）：可选恰 `**`（0/2 星闭集，spec §4.2「可选 `**`」——单星/三星不属文法→不可见）＋精确词干起始，且行内词干之后存在 ：/:（声明意图证据）
    if (pm) {
      const after = rest.slice(pm[0].length);
      const ci = after.search(/[：:]/);
      if (ci !== -1) {
        const before = after.slice(0, ci);
        if (after.startsWith('（') && !before.includes('）')) { malformed.push({ line, kind: '括号限定未闭合' }); continue; }
        if (rest.startsWith('**') && !before.includes('**')) { malformed.push({ line, kind: '粗体标记未闭合' }); continue; }
        // 其余（词干后随非冒号非括号字符；及 `依赖（x）：v` 非票依赖系全角括号形）→非 declaration 不可见（census 治理面）
      }
    }
  }
  if (malformed.length) return { ok: true, mode: 'malformed', items: malformed };
  if (legal.length === 0) return { ok: true, mode: 'nodep' }; // 零 declaration（票文件不存在与存在但无合法声明共用 nodep 消息）
  if (legal.length >= 2) return { ok: true, mode: 'multi-declaration', items: legal.map(l => ({ line: l.line, label: l.label })) }; // 不取首末行/不合并/不按 label 优先级裁决/不因内容相同去重
  const d = legal[0];
  const cands = extractCandidates(d.value, slug);
  const valids = cands.filter(c => c.classification === 'valid');
  if (DEP_RE.noneBoundary.test(d.value)) return { ok: true, mode: 'none', ignored: valids.length }; // canonical none：不运行任何 Git 判定；ignored=净候选数（若非 none 将进入判定的数量——非真实依赖数）
  if (d.value.trim() === '' || cands.length === 0) return { ok: true, mode: 'extracted-zero' }; // 空值视同零候选响判＋非空非无零显式形态 fail-closed
  if (valids.length === 0) return { ok: true, mode: 'filtered-empty', invalid: cands.filter(c => c.classification === 'charset-invalid').length, reserved: cands.filter(c => c.classification === 'reserved').length, self: cands.filter(c => c.classification === 'self').length }; // 附有界计数
  return { ok: true, mode: 'ups', ups: valids.map(c => c.normalized) }; // ≥1 有效 slug：位置升序、同 slug 去重保首次、排 self/reserved
}
let parsed; // 解析结果承载（物理分离：先解析、后判定——判定期不再被解析 catch 包围）
try {
  parsed = parseTicketDependency(P, slug);
} catch (e) { parsed = { ok: false, error: String(e && e.message || e).split('\n')[0] }; } // 解析软门 catch——物理作用域仅此 try 块（读取+解析）
if (!parsed.ok) {
  gate('D', true, `依赖解析跳过（${parsed.error}）——软门，main agent 会话内判定记入本工件`);
} else if (parsed.mode === 'nodep') {
  gate('D 上游依赖', true, 'ticket 未声明依赖（或为无）——INFO 跳过');
} else if (parsed.mode === 'none') {
  gate('D 上游依赖', true, `ticket 显式声明无依赖——INFO 跳过${parsed.ignored > 0 ? `（括注含 ${parsed.ignored} 个显式依赖形态，已按声明值忽略）` : ''}`);
} else if (parsed.mode === 'fence-unclosed') {
  gate('D 上游依赖', false, `ticket 代码围栏未闭合——fail-closed（fence 起始于第 ${parsed.fenceLine} 行）`);
} else if (parsed.mode === 'malformed') {
  gate('D 上游依赖', false, `ticket 依赖声明格式残缺——fail-closed（${parsed.items.map(it => `第 ${it.line} 行：${it.kind}`).join('；')}）`); // 多条并存枚举全部（M5）
} else if (parsed.mode === 'multi-declaration') {
  gate('D 上游依赖', false, `ticket 存在多个依赖声明——fail-closed（count=${parsed.items.length}；${parsed.items.map(it => `第 ${it.line} 行=${it.label}`).join('；')}）`); // 零自由文本回显（M4）
} else if (parsed.mode === 'extracted-zero') {
  gate('D 上游依赖', false, '依赖声明存在但未找到显式 slug——fail-closed（以反引号包裹或 feat/ 前缀显式声明依赖）');
} else if (parsed.mode === 'filtered-empty') {
  gate('D 上游依赖', false, `依赖声明的显式候选全部无效——fail-closed（invalid=${parsed.invalid} reserved=${parsed.reserved} self=${parsed.self}）`);
} else {
  const ups = parsed.ups; // 判定面输入=解析面产物（经 parsed 承载过界——解析块内 const 不再直接可见）
  const gsync = a => spawnSync('git', ['-C', P, ...a], { encoding: 'utf8' }); // 判定面唯一 git 通道：非抛出/数组传参/无 shell
  const recs = []; // 逐上游路径记录（§4.8：四路径 push 点＋reason 三值；PASS 仅 branch-absent/ancestor，FAIL 时 pending 与 operational-error 同枚并举）
  const noteBody = (cmd, r) => `${cmd} ${r.status ?? 'null'}${r.signal ? '/' + r.signal : ''}${r.error ? ' ' + String(r.error.message).split('\n')[0] : ''}`; // 消息卫生：仅 status/signal/error 首行（null 只入消息格式层，无死判据）——= round-11 note() 去 `${u}:` 前缀（slug 移入记录键；stderr 内容永不入 log）
  const enumStr = () => recs.map(r => `${r.u}: ${r.path}${r.reason ? `(${r.reason})` : ''}`).join('；');
  try {
    for (const u of ups) {                                   // 逐上游独立判定，禁一异常跳全
      const bl = gsync(['branch', '--list', `feat/${u}`]);   // branch-list 无「status 1=分支不存在」业务语义
      const blPureWarn = bl.status === 0 && !bl.signal && !bl.error && typeof bl.stderr === 'string' && bl.stderr.trim() !== ''; // 纯告警形：status 0/无 signal/无 error/stderr 非空——Git 无法可靠判定 ref 状态（broken ref 实测形），不得按「分支已删」放行
      if (bl.status !== 0 || bl.signal || bl.error || blPureWarn) { // 任何非零/null/signal/error/stderr 告警=机器检查执行异常
        recs.push({ u, path: 'operational-error', reason: blPureWarn ? 'branch-list stderr-warning' : noteBody('branch-list', bl) }); // 卫生纪律：纯告警形只登记稳定标记，stderr 内容不入 log
        continue;
      }
      if (bl.stdout.trim() === '') { recs.push({ u, path: 'branch-absent' }); continue; } // 分支已删=按合并惯例视为已合并（此形态下 stderr 必空）
      const mb = gsync(['merge-base', '--is-ancestor', `feat/${u}`, 'main']);
      const mbWarn = typeof mb.stderr === 'string' && mb.stderr.trim() !== ''; // 正常场景 stderr 恒空（git 2.55 实测）——非空=判定不可靠告警
      if (mb.status === 0 && !mbWarn) { recs.push({ u, path: 'ancestor' }); continue; } // 已入 main（分支保留态）
      if (mb.status === 1 && !mbWarn) { recs.push({ u, path: 'pending' }); continue; } // 判定=未入 main（挂起）
      recs.push({ u, path: 'operational-error', reason: mbWarn && (mb.status === 0 || mb.status === 1) ? 'merge-base stderr-warning' : noteBody('merge-base', mb) }); // 其余退出形态/告警在场=运行错误
    }
    gate('D 上游依赖', !recs.some(r => r.path === 'pending' || r.path === 'operational-error'), enumStr());
  } catch (e) {                                               // P3-E 兜底 fail-closed：①FAIL+fail++ ②③保留并输出已收集 recs 路径枚举 ④追加异常首行 ⑤不覆盖已有诊断；再抛则穿出为未捕获崩溃（非零退出）——物理上无软门 catch 可达
    gate('D 上游依赖', false, `上游依赖判定中断（fail-closed 兜底）：${String(e && e.message || e).split('\n')[0]}${recs.length ? `；${enumStr()}` : ''}`);
  }
}

// P. auto-push 双保险（spec 20 §4）：auto_push_remote 缺省=不自动 push；配置时解析 remote URL 对照公开仓禁止列表
const BLOCKED = ['github.com/wwplay1978/harness-engineering']; // 已知公开仓（Harness-Engineering 发布仓）——永不自动 push
try {
  const cfgPath = join(P, 'harness.config.md');
  const m = existsSync(cfgPath) ? readFileSync(cfgPath, 'utf8').match(/^\|\s*auto_push_remote\s*\|\s*([^|]*?)\s*\|/m) : null;
  const val = m ? m[1].trim() : '';
  if (!val || val === '（无）' || val === '无') gate('P auto-push 双保险', true, '项目未配置 auto_push_remote（默认不自动 push，spec 20 §4）');
  else {
    const url = /:\/\//.test(val) || val.startsWith('git@') ? val : git('remote', 'get-url', val); // remote 名不存在时 git 报错 → 下方 catch 红
    const norm = url.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^git@/, '').replace(/\.git\/?$/, '').replace(':', '/');
    const hit = BLOCKED.some(b => norm.includes(b));
    const shown = url.replace(/:\/\/[^@\/]+@/, '://***@'); // 凭据脱敏（对抗审查 P1-1）：userinfo 不得随 detail 入 premerge.log 归档进 git，val 同律
    const valShown = val.replace(/:\/\/[^@\/]+@/, '://***@');
    gate('P auto-push 双保险', !hit, hit ? `auto_push_remote（${valShown}）→ ${shown} 命中公开仓禁止列表（spec 20 §4：公开仓永不自动 push）` : `auto_push_remote（${valShown}）→ ${shown}，不在禁止列表`);
  }
} catch (e) { gate('P auto-push 双保险', false, `配置解析失败（remote 不存在或 git 异常）：${e.message.split('\n')[0]}`); }

// S. 红队门（票 finding-shape-shadow-integration、finding-fail-closed-gate-contract；spec redteam-finding-evidence-contract r9 §5.1、§5.7–§5.10、§9、§13）：
//    对至多各一份方案门（spec-redteam）与合并门（redteam）报告执行 schema、隐私、统计、绑定和级别检查，输出分两层：
//    - 阻断层（§9 fail-closed 后列）：shape-invalid（任一层）、evidence-incomplete、stats-mismatch（L812–L814）、artifact-unbound（L829）
//      与检查器异常（L831）使该红队门 UNVERIFIABLE——每条诊断一行 `[FAIL] 红队门 <类> UNVERIFIABLE <体>`，经既有的 lines/log 通道输出
//      （stdout 与落盘的 log 同步、计入失败数、进程非零退出；log 的判定行因此是 FAIL 停链），排在门 P 行之后、[E] 段之前；
//      不汇总、不截断，不新增 PASS 行。证据不足不是通过，也不是 finding 成立，而是不可判定。
//    - advisory 层（影子期的输出形态不变）：skip-declared、skip-reason-missing、binding-by-convention、unbound-artifact <路径> 与
//      p0-claims=k 只走 stdout（不进 log、不计入失败数、不改退出码），同样排在门 P 行之后、[E] 段之前。
//    不改门 A–E、身份头与落盘条件；不动 auto-merge、永久人闸与角色调用路径。P0 声称在 P0 分诊开关（§5.10 第二项能力）未启用时
//    只输出 p0-claims=k；本工具不提供该开关的任何启用入口，不输出返工令，也不输出暂停 auto-merge 的信号。
//    - 输出形态：advisory 行统一前缀 [WARN] finding-shape-shadow，按类的行是 `[WARN] finding-shape-shadow <类> <体>`（方案门在前）；
//      阻断行按类时带类名，整轮一条的结局不带类名（`[FAIL] 红队门 UNVERIFIABLE checker-unavailable`）。两种行里都不出现
//      「门＋大写字母」。体只有封闭的 status、detail、原因字面、计数与规则号：层 1 与统计诊断给字段位置，层 2 给 B3 的
//      退出码与命中数，层 3 给规则号与行列字节数；不回显报告原文、命中内容、哈希、绝对路径与模块的异常消息。
//    - 每个门的顺序（§5.7、§5.8、§5.9）：级别声明（方案门读 docs/specs/<slug>.md，文件不存在按零条声明；合并门读 ticket 全文）→
//      skip 没有工件，只输出 signals 与 diagnostics（advisory）→ 否则绑定：级 1 取 ticket 围栏外的记录行「红队报告绑定：<类> `<路径>` `<sha256>`」，
//      级 2 取命令行 --redteam-binding=<类>:<路径>@<sha256>（同一类恰一个不同的取值才采用），级 3 只属合并门 full 的规范路径加 FRESH
//      身份（repo＝项目根；身份块的 subject.branch 还须是本 slug 的 feat 分支，由绑定模块核对）→ 读已绑定的报告并提取机器可读块
//      （合并门 fast 取 review 文件里最后一个含 json 围栏的标题小节）→ 身份互校（json 块自述的 report.class、report.mode、report.slug
//      须与绑定一致，否则不采用该报告）→ 层 1 与统计 → 层 2、层 3 → p0-claims=k（k>0；advisory；任一层 shape-invalid 的报告不进
//      统计样本，不输出）。
//    - 显式 --spec=<docs/specs/<spec>.md>（票 premerge-explicit-spec-static-anchor）：方案门的声明来源改读这份 spec，绑定与 report.slug 互校按
//      spec slug（文件名去掉 .md）求值——规范路径、unbound-artifact 诊断与级 1／级 2 记录都按它；无信号短路径同样看这份 spec。
//      合并门不受影响，仍按 ticket slug；未给出 --spec 时一切照旧（docs/specs/<slug>.md）。
//    - 被采用的合并门报告交给 V 块（切片 B r9 §5.1：合并门 red-team 的 verdict；§7.2 行 1、§9）：合并门（类 redteam）的绑定被采用、且
//      json 块自述与绑定互校一致之后，把 { path, mode } 记给 V 块——level full 的报告经级 1／级 2 可以落在任意仓内路径，落在哪里不改变它
//      就是本 slug 现行的合并门 verdict；没有被采用的（skip、未绑定、互校不通过、块提取失败）不记，V 块照旧只看约定名。
//    - 读取来源：报告与证据从传给工具的项目根（consumer repository）的工作区读取——主检出里看不到的文件就是未绑定；传给上游模块的
//      projectRoot 是项目根的绝对路径（相对项目根按 cwd 解析，与各门同一读法）。B3 不从项目根取：它是与被执行的本工具文件同目录的
//      b3-redact-check.mjs（按 import.meta.url 定位并 realpath，即 Harness repository 的工具目录；票 external-consumer-harness-compatibility）。
//    - 失败语义（§9 L831）：检查器异常报 UNVERIFIABLE，不静默通过——同目录模块加载不到（整轮一条、不带类名）、工具目录下没有 B3
//      或它不是普通文件（到达层 2 的那一类 checker-unavailable）；ticket 或 spec 读不了（input-unreadable）；模块抛出（checker-error）；
//      已绑定的报告提取不出唯一的
//      机器可读块（UNVERIFIABLE 加上游的封闭原因）。异常只落在阻断行上，不改写既有门的判定。
//    - 短路径：本 slug 完全没有红队信号——两份声明来源里没有级别标签字样（red-team、redteam）也没有记录标签、没有绑定参数、
//      docs/reviews 下没有本 slug 前缀且带 redteam 信号的文件——时，结局是确定的（两门级别均未解析→full，零候选→artifact-unbound），
//      不加载同目录模块，直接输出两门的阻断行，与模块路径逐字节相同；工具被单文件复制到别处运行时也是这个结局。短路径只认
//      这一种确定情形，拿不准一律当有信号，交给模块路径。
//    - 同目录模块只能在使用点惰性 import()，按工具文件自身的位置解析（import.meta.url），不看 cwd。
const SHADOW_PREFIX = '[WARN] finding-shape-shadow '; // advisory 层的前缀：只走 stdout
const SHADOW_FAIL_PREFIX = '[FAIL] 红队门 '; // 阻断层的前缀：stdout 与落盘的 log 同步、计入失败数
const SHADOW_CLASSES = ['spec-redteam', 'redteam']; // 两类报告，输出顺序＝§5.1 表序
const SHADOW_ARG = '--redteam-binding=';
const B3_FILE_NAME = 'b3-redact-check.mjs'; // 层 2 的隐私检查器：与被执行的本工具文件同目录（Harness repository 的工具目录），不从项目根取
const SHADOW_RECORD_RE = /^(?:\*\*)?红队报告绑定(?:\*\*)?[ \t]*[：:][ \t]*(`[^`]+`|\S+)[ \t]+(`[^`]+`|\S+)[ \t]+(`[^`]+`|\S+)[ \t]*$/; // 三个空白分隔的记号，各自可带反引号
const SHADOW_UNAVAILABLE = 'checker-unavailable', SHADOW_INPUT = 'input-unreadable', SHADOW_ERROR = 'checker-error'; // 封闭原因字面
const SHADOW_BY_CONVENTION = '[WARN] binding-by-convention', SHADOW_UNBOUND = '[WARN] artifact-unbound'; // 绑定模块按类的两条诊断字面（其余是 unbound-artifact <路径>）
class ShadowStop extends Error {} // 只由本块抛出：message 是上面三个封闭原因之一；其余一切异常一律记 checker-error，不回显
let shadowMergeReport = null; // 被采用的合并门报告 { path, mode }：合并门（类 redteam）的绑定被采用且通过 json 身份互校之后记下（见上方「被采用的合并门报告交给 V 块」），V 块据此诊断 red-team verdict
const shadowWarn = (scope, body) => console.log(SHADOW_PREFIX + (scope === '' ? '' : `${scope} `) + body);
const shadowFail = (scope, body) => { fail++; log(`${SHADOW_FAIL_PREFIX}${scope === '' ? '' : `${scope} `}UNVERIFIABLE ${body}`); }; // 该红队门 UNVERIFIABLE：`[FAIL] 红队门 <类> UNVERIFIABLE <体>`；整轮一条的结局不带类名
const shadowStrip = text => text.replace(/^\[WARN\] /, ''); // 上游绑定模块的诊断字面自带 [WARN] 前缀
const shadowUnquote = token => (token.startsWith('`') ? token.slice(1, -1) : token);
function shadowText(root, rel) { // 项目根下的文本：文件不存在 → null；读不了 → ShadowStop（不带路径）
  const file = join(root, ...rel.split('/'));
  if (!existsSync(file)) return null;
  try { const text = readFileSync(file, 'utf8'); return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; }
  catch { throw new ShadowStop(SHADOW_INPUT); }
}
function toolDirFile(name) { // 与被执行的本工具文件同目录的文件（按 import.meta.url 定位并 realpath）的绝对路径；缺席或不是普通文件 → null。路径只交给上游模块去执行，不进任何输出
  try { const file = realpathSync(new URL(`./${name}`, import.meta.url)); return statSync(file).isFile() ? file : null; } catch { return null; }
}
function shadowSignalFree(root, slug) { // 「无任何红队信号」；拿不准（读不了、列不了目录）一律当有信号
  if (process.argv.some(a => a.startsWith(SHADOW_ARG))) return false;
  try {
    for (const rel of [`docs/tickets/${slug}.md`, spec === null ? `docs/specs/${slug}.md` : spec.path]) {
      const text = shadowText(root, rel);
      if (text !== null && /red-team|redteam|红队报告绑定/.test(text)) return false;
    }
    let names;
    try { names = readdirSync(join(root, 'docs', 'reviews')); } catch (error) { if (error.code !== 'ENOENT') return false; names = []; }
    return !names.some(name => name.startsWith(`${slug}-`) && name.includes('redteam'));
  } catch { return false; }
}
function shadowExplicit(cls) { // 级 2：--redteam-binding=<类>:<路径>@<sha256>；同一类恰一个不同的取值才采用（残缺的值交给绑定模块判「不算绑定」）
  const values = new Set(process.argv.filter(a => a.startsWith(SHADOW_ARG)).map(a => a.slice(SHADOW_ARG.length).match(/^(spec-redteam|redteam):(.+)$/))
    .filter(m => m !== null && m[1] === cls).map(m => m[2]));
  return values.size === 1 ? [...values][0] : null;
}
function shadowRecords(text) { // 级 1：ticket 围栏外的记录行 → [{ class, path, sha256 }]；记录是否完整由绑定模块判定
  const records = [];
  let fence = null;
  for (const line of (text ?? '').split(/\r\n|\n|\r/)) {
    if (fence !== null) { if (new RegExp(`^ {0,3}${fence.ch}{${fence.n},}[ \\t]*$`).test(line)) fence = null; continue; }
    const open = line.match(DEP_RE.fenceOpen);
    if (open !== null) { fence = { ch: open[1][0], n: open[1].length }; continue; }
    const m = line.replace(DEP_RE.wrap, '').match(SHADOW_RECORD_RE);
    if (m !== null) records.push({ class: shadowUnquote(m[1]), path: shadowUnquote(m[2]), sha256: shadowUnquote(m[3]) });
  }
  return records;
}
function shadowFastSection(text) { // 合并门 fast：攻击清单小节在已绑定的 review 文件里——取最后一个含 json 围栏的标题小节（围栏内的行不算标题）；没有 → ''
  const lines = text.split(/\r\n|\n|\r/);
  let fence = null, section = 0, found = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence !== null) { if (new RegExp(`^ {0,3}${fence.ch}{${fence.n},}[ \\t]*$`).test(line)) fence = null; continue; }
    const open = line.match(DEP_RE.fenceOpen);
    if (open !== null) {
      if (/^json$/i.test(line.replace(DEP_RE.fenceOpen, '').trim().split(/\s+/)[0] ?? '')) found = section;
      fence = { ch: open[1][0], n: open[1].length };
      continue;
    }
    if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)) section = i;
  }
  return found === null ? '' : lines.slice(found).join('\n');
}
function shadowDescribe(d) { // 上游的诊断记录 → 一行的体（封闭成员）；层 2、层 3 的 at 是报告路径，不输出，位置由行列与字节数给出
  const parts = [d.status];
  if (d.layer !== undefined) parts.push(`layer=${d.layer}`);
  if (d.layer === undefined || d.layer === 1) parts.push(`at=${d.at}`);
  for (const key of ['detail', 'rule', 'line', 'column', 'bytes', 'paragraph']) if (d[key] !== undefined) parts.push(`${key}=${d[key]}`);
  if (d.b3 !== undefined) parts.push(`b3-exit=${d.b3.exit}`, ...(Number.isInteger(d.b3.hits) ? [`b3-hits=${d.b3.hits}`] : []));
  if (d.reason !== undefined) parts.push(`reason=${d.reason}`);
  if (Number.isInteger(d.reported) && Number.isInteger(d.derived)) parts.push(`reported=${d.reported}`, `derived=${d.derived}`);
  return parts.join(' ');
}
async function shadowCheck(root, slug) { // 模块路径：加载同目录三个模块后逐类检查；每一类各自兜底
  let binding, schema, adjudication;
  try {
    binding = await import(new URL('./redteam-report-binding.mjs', import.meta.url).href);
    schema = await import(new URL('./redteam-finding-schema.mjs', import.meta.url).href);
    adjudication = await import(new URL('./redteam-finding-adjudication.mjs', import.meta.url).href);
  } catch { shadowFail('', SHADOW_UNAVAILABLE); return; }
  let ticket;
  try { ticket = shadowText(root, `docs/tickets/${slug}.md`); } // 级 1 记录与合并门的级别都来自 ticket：读不了则两门都无从判定
  catch { for (const cls of SHADOW_CLASSES) shadowFail(cls, SHADOW_INPUT); return; }
  const records = shadowRecords(ticket), specPath = spec === null ? `docs/specs/${slug}.md` : spec.path; // 方案门的声明来源：显式 --spec，未给出时约定路径
  for (const cls of SHADOW_CLASSES) {
    const gateSlug = cls === 'spec-redteam' && spec !== null ? spec.slug : slug; // 方案门按 spec slug 绑定与互校；合并门按 ticket slug
    try {
      const level = binding.parseLevelDeclaration({ class: cls, text: cls === 'redteam' ? ticket : (shadowText(root, specPath) ?? '') });
      if (level.level === 'skip') { // skip 没有工件：证明方式是声明本身，不绑定——advisory
        for (const signal of level.signals) shadowWarn(cls, signal);
        for (const d of level.diagnostics) shadowWarn(cls, shadowStrip(d));
        continue;
      }
      const bound = binding.bindArtifact({ projectRoot: root, class: cls, mode: level.level, slug: gateSlug, records, explicit: shadowExplicit(cls), repo: root, branch: `refs/heads/feat/${slug}` });
      const stray = bound.diagnostics.filter(d => d !== SHADOW_BY_CONVENTION && d !== SHADOW_UNBOUND); // unbound-artifact <路径>：仍是 advisory
      if (bound.binding === null) { // 级 4：该门 artifact-unbound——阻断
        shadowFail(cls, 'artifact-unbound');
        for (const d of stray) shadowWarn(cls, shadowStrip(d));
        continue;
      }
      const reportPath = bound.binding.path;
      const text = readFileSync(join(root, ...reportPath.split('/'))).toString('utf8');
      const extracted = schema.extractReportBlock(cls === 'redteam' && level.level === 'fast' ? shadowFastSection(text) : text);
      if (!extracted.ok) { // 上游只报告事实，映射归调用方：块提取不出即不可判定
        if (bound.level === 3) shadowWarn(cls, 'binding-by-convention');
        for (const d of stray) shadowWarn(cls, shadowStrip(d));
        shadowFail(cls, extracted.reason);
        continue;
      }
      const claimed = extracted.block.report; // json 块自述的身份（§6）：与绑定互校归调用方
      if (!isMap(claimed) || claimed.class !== cls || claimed.mode !== level.level || claimed.slug !== gateSlug) { // 不一致：不采用该报告，不再检查
        shadowFail(cls, 'artifact-unbound');
        for (const d of stray) shadowWarn(cls, shadowStrip(d));
        continue;
      }
      if (cls === 'redteam') shadowMergeReport = { path: reportPath, mode: level.level }; // 被采用：交给 V 块诊断它作为 red-team verdict 的新鲜度
      if (bound.level === 3) shadowWarn(cls, 'binding-by-convention');
      for (const d of stray) shadowWarn(cls, shadowStrip(d));
      const result = adjudication.adjudicateFindingReport({ block: extracted.block, body: extracted.body, projectRoot: root });
      for (const d of result.diagnostics) shadowFail(cls, shadowDescribe(d));
      const b3File = toolDirFile(B3_FILE_NAME); // B3 与被执行的本工具文件同目录：不从项目根取（外部消费项目里没有工具副本）
      if (b3File === null) throw new ShadowStop(SHADOW_UNAVAILABLE); // B3 缺席或不是普通文件：不是隐私命中
      const privacy = schema.checkReportPrivacy({ projectRoot: root, reportRelPath: reportPath, b3File }); // 报告路径仍是 consumer 仓内相对路径，cwd 仍是项目根
      for (const d of privacy.diagnostics) shadowFail(cls, shadowDescribe(d));
      if (result.status !== 'shape-invalid' && privacy.status !== 'shape-invalid' && result.p0ClaimsPending > 0) shadowWarn(cls, `p0-claims=${result.p0ClaimsPending}`);
    } catch (error) { shadowFail(cls, error instanceof ShadowStop ? error.message : SHADOW_ERROR); }
  }
}
try {
  shadowMergeReport = null; // 每次运行开头复位：只有本轮被采用的那一份才算
  const shadowRoot = resolve(P);
  if (shadowSignalFree(shadowRoot, slug, spec)) for (const cls of SHADOW_CLASSES) shadowFail(cls, 'artifact-unbound'); // 短路径：无任何红队信号时的确定结局——两门都阻断
  else await shadowCheck(shadowRoot, slug, spec);
} catch { shadowFail('', SHADOW_ERROR); } // 本块自身的缺陷也不外溢：只落在一行阻断行上

// V. verdict-shadow（票 verdict-shadow-integration 接入诊断；票 verdict-fail-closed-gate-contract 转 fail-closed；spec verdict-identity-freshness
//    r9 §5.11–§5.12、§5.15、§6–§7、§9–§10、§14-2）：对本 slug 现行的 verdict 求新鲜度诊断，按 §7.3、§9 fail-closed。不改任何门的判定与落盘
//    条件，不动 auto-merge、永久人闸与角色调用路径；不写第二份日志。
//    - 阻断层（§9 fail-closed 后列）：报告各类与 pre-merge 本轮的每一个不是 FRESH 的诊断各一行 `[FAIL] verdict <类型> <status>[ detail=…] <处置>`，
//      经既有的 lines/log 通道输出（stdout 与落盘的 log 同步）、计入失败数、进程非零退出，排在红队门的行之后、[E] 段之前；按 §5.1 表序，
//      pre-merge 在最后；行数随工件数线性，不汇总、不截断；FRESH 不输出，不新增 PASS 行。处置只有三种，按「是不是 FRESH」分类、不按名单匹配
//      （merge-result 的陈旧取值是不带后缀的字面量）：诊断 UNVERIFIABLE-*（含检查器异常）→ 停链转人工——不可判定，既不是通过也不是失败，
//      不得当作通过；其余不是 FRESH 的取值（STALE-*）→ 须重新生成 verdict 后才可继续；FRESH-FEATURE-SNAPSHOT（附 MERGE-RESULT-UNVERIFIED）
//      → 合并前须取得 merge-result verdict。
//    - merge-result：FRESH-FEATURE-SNAPSHOT 一律阻断，重新运行不会让它消失（main 不相交前进不能绕过）。本工具不读取、也不接受任何
//      merge-result 工件——§5.15 未定义其落盘位置，不发明约定名或参数；合并结果是否成立不由本工具下结论。
//    - 读哪些工件（archiver 卡的约定名，在项目根的 docs/reviews/ 下；纯 fs 判存在，不看内容）：code-review 取轮次最大的
//      <slug>-r<n>-review.md（现行报告；更早的轮次已被后一轮取代，不读），tests-review 取 <slug>-tests-review.md，qa 取 <slug>-qa.md，
//      red-team 取 <slug>-redteam.md——但红队门（S 块）采用的 level full 合并门报告就是本 slug 现行的 red-team verdict（§5.1），经级 1／级 2
//      绑定时可以不在约定名上：此时按被采用的那条路径诊断，替代约定名这一项（二者相同则只有一项）。其余约定名之外的文件一律不读：方案门
//      报告不是本 spec 的 verdict 类型；fast 工件不是 red-team verdict；merge-result 的落盘工件 spec 未定义。
//    - 类型以约定名为准（被采用的合并门报告以绑定的类为准）：身份块自述的 verdict-type 与之不一致时，该工件带不了本类的身份块，记 UNVERIFIABLE-SCHEMA。
//      slug 一致性（§6 subject.branch：refs/heads/feat/<slug>）：身份块自述的 branch 不是本 slug 的 feat 分支时同一读法——该工件带不了
//      本类的身份块，记 UNVERIFIABLE-SCHEMA。这一步排在类型核对之后、诊断之前。
//    - 报告各类的诊断：报告里第一个 yaml 围栏块经核心模块 findIdentityBlock → parseVerdictIdentity → diagnoseIdentity（§7.2 行序，首个
//      命中）。静态类的派发清单取身份块自述的 inputs-received（§5.13：审查报告自身的身份块就是耐久的 dispatch record）；liveMerge 取
//      门 C 的判定（§7.2 行 1 的 REF-MISSING 只在活合并消费时适用）。无身份块的旧报告记 UNVERIFIABLE-NO-IDENTITY，不追溯补写（§9、§10）。
//    - pre-merge 本轮（阻断）：身份头（门 E 写进 log 的那个块）不是 verdict-identity/v1 身份块，不能套 diagnoseIdentity——用 T5 的纯函数
//      按 §7.2 求值。行 1 本轮开始时的生成时状态（beginPreMergeRun 的 state；不是 SANDWICH-OK → UNVERIFIABLE-RUN-INTEGRITY，带它的 detail）；
//      行 3 本轮的工具钉住（toolPinning 对本轮开始快照里的工具身份，被执行文件一并核对；未钉住 → UNVERIFIABLE-PREMERGE-TOOL-UNPINNED）。
//      工具身份与六项判据都在被执行文件的 Git 根（Harness repository）里求值（票 external-consumer-harness-compatibility，r3 §5.2–§5.3）：
//      Harness repository 不可判定、不合资格或配置不可用时该行带 detail=<封闭原因>；普通的未钉住不带 detail。
//      行 1 与行 3 的另一半在门 E（取结束快照处）：开始时 SANDWICH-OK 而结束时不完整（MUTATED-DURING-RUN、HEAD-MOVED-DURING-RUN，或结束
//      时才出现的 UNVERIFIABLE-DIRTY）→ UNVERIFIABLE-RUN-INTEGRITY；开始时已钉住（本块求值成立后记下，门 E 不重算）而结束取快照后不再钉住
//      （头的 tool-pinning 与它共用同一次 toolPinning；例如运行中改了运行检出里该路径的工作区文件——被执行文件在检出之外时结束快照看不到
//      这一处）→ UNVERIFIABLE-PREMERGE-TOOL-UNPINNED，头的记录与判定因此一致。两行互斥，都只在活合并落盘路径求值，进落盘 log 的门块；
//      开始时已不完整或已判未钉住的运行（本块已输出）不重复输出。
//      快照取不到（identity.error）时本类记 checker-unavailable（门 E 另行如实 FAIL、不落盘）。
//    - pre-merge 上一轮记录的比较（不阻断；advisory 的行与退出码保持票 verdict-shadow-integration 的语义）：只有项目里已有一份带身份头的
//      <slug>-premerge.log 时，才用 firstChangedPreMergeInput 把它的 snapshot-start 与本轮开始快照比较，取四个 STALE-PREMERGE-* 之一
//      （没有不相交豁免，§5.11）；旧格式 log（没有身份头）记 UNVERIFIABLE-NO-IDENTITY；身份头读不出、或不是 pre-merge 工具写的形状，记
//      UNVERIFIABLE-SCHEMA；记录的生成时状态不是 SANDWICH-OK、记录的工具不可追溯，各记对应的 UNVERIFIABLE。这些都只输出 advisory 行，
//      只走 stdout、不计入失败数。理由（§5.11 对 pre-merge 的要求是「必须重新运行」）：活合并的本次运行就是对上一轮记录的重新生成
//      （新记录按既有覆盖规则落盘）；本轮自身的生成时状态与工具钉住才决定本轮 verdict 是否成立。记录的 consumer HEAD 取那份 log 快照
//      顶层的 run-checkout-head（recordedConsumerHead，r3 §5.3）；记录的工具 commit 在 Harness repository 里核验。
//    - 输出：阻断行 `[FAIL] verdict <类型> <status>[ detail=…][ 附加标记] <处置>`；advisory 行 `[WARN] verdict-shadow <类型> <status>[ detail=…]`。
//      两类行都排在门 P 行之后、[E] 段之前，行里只有封闭的 status、detail、类型名、附加标记与处置字样：不带路径、报告原文、OID、哈希与
//      模块的异常消息。
//    - 何时求值：报告各类在一切运行里都求值（--no-log、活合并、诊断性运行）。pre-merge 一类只在取到了开始快照的运行里求值——--no-log
//      不取快照（见文件前部「身份头」块），也就不输出 pre-merge 的任何行；运行中的变化要到门 E 取结束快照时才知道，本块只覆盖开始时的状态。
//    - 短路径：docs/reviews 下没有本 slug 的任何约定名报告、红队门也没有采用合并门报告、也不是 pre-merge 的求值范围时，不加载同目录模块、零输出——工具被单文件
//      复制到别处、对没有 verdict 工件的沙盒以 --no-log 运行时，输出与真实工具逐字节相同。拿不准（目录列不了）一律当有工件。
//    - 失败语义（§9）：检查器异常与不可判定同样阻断，不静默通过——同目录核心模块加载不到（checker-unavailable，整轮一条、不带类型名）；
//      工件读不了（input-unreadable）；模块抛出或本块自身的缺陷（checker-error）；docs/reviews 列不了且不是不存在（整轮一条 input-unreadable，
//      拿不准当有工件）。这些行是 `UNVERIFIABLE <封闭原因> 停链转人工`，不回显异常消息与路径。上一轮记录的比较里出现的异常只落在
//      advisory 行上（那部分不阻断）。
//    - 模块来源：核心模块只在使用点惰性 import()，按工具文件自身的位置解析（import.meta.url），不看 cwd；T5 身份模块不另加载——
//      复用身份头已加载的那个模块实例。
const VERDICT_PREFIX = '[WARN] verdict-shadow '; // advisory 行的前缀（只走 stdout、不计入失败数）：只有上一轮 pre-merge 记录的比较
const VERDICT_FAIL_PREFIX = '[FAIL] verdict '; // 阻断行的前缀：stdout 与落盘的 log 同步、计入失败数
const VERDICT_STATIC = new Set(['code-review', 'tests-review']); // 静态类：诊断须给派发清单（§5.13）
const VERDICT_UNAVAILABLE = 'checker-unavailable', VERDICT_INPUT = 'input-unreadable', VERDICT_ERROR = 'checker-error'; // 封闭原因字面
const VERDICT_STOP = '停链转人工', VERDICT_REGENERATE = '须重新生成 verdict', VERDICT_MERGE_RESULT = '合并前须取得 merge-result verdict'; // §7.3、§9 的三种处置字面
const VERDICT_GENERATION_STATES = ['SANDWICH-OK', 'UNVERIFIABLE-DIRTY', 'MUTATED-DURING-RUN', 'HEAD-MOVED-DURING-RUN']; // §7.1 封闭四值
const VERDICT_GENERATION_DETAILS = [null, 'declared-input-mismatch', 'declared-input-unpinned']; // §7.1 pre-merge 生成时 detail 的封闭取值（§5.12）：它会进 advisory 行，不放行身份头里的任意字符串
const VERDICT_PREMERGE_STALE = { candidate: 'STALE-CANDIDATE-ADVANCED', main: 'STALE-MAIN-ADVANCED', tool: 'STALE-PREMERGE-TOOL', input: 'STALE-PREMERGE-INPUT' }; // §5.11 取首个的次序
class VerdictStop extends Error {} // 只由本块抛出：message 是上面三个封闭原因之一；其余一切异常一律记 checker-error，不回显
const verdictWarn = (type, body) => console.log(VERDICT_PREFIX + (type === '' ? '' : `${type} `) + body);
const verdictBody = r => r.status + (r.detail == null ? '' : ` detail=${r.detail}`) + (r.flags ?? []).map(f => ` ${f}`).join(''); // 诊断记录的体：status、detail 与附加标记
function verdictLine(type, r) { // 上一轮记录的诊断记录 → 一条 advisory 行；FRESH 不输出（其余一切取值都输出——陈旧取值按「不是 FRESH」认，不枚举名单）
  if (r.status === 'FRESH') return;
  verdictWarn(type, verdictBody(r));
}
const verdictDisposition = status => (status === 'FRESH-FEATURE-SNAPSHOT' ? VERDICT_MERGE_RESULT : status.startsWith('UNVERIFIABLE') ? VERDICT_STOP : VERDICT_REGENERATE); // §7.3、§9：按「是不是 FRESH」分类，不按名单匹配
function verdictFail(type, r) { // 本轮的诊断记录 → 一条阻断行（stdout 与落盘的 log 同步、计入失败数）；FRESH 不输出，不新增 PASS 行
  if (r.status === 'FRESH') return;
  fail++;
  log(`${VERDICT_FAIL_PREFIX}${type === '' ? '' : `${type} `}${verdictBody(r)} ${verdictDisposition(r.status)}`);
}
const verdictFailReason = (type, reason) => { fail++; log(`${VERDICT_FAIL_PREFIX}${type === '' ? '' : `${type} `}UNVERIFIABLE ${reason} ${VERDICT_STOP}`); }; // 检查器异常与不可判定：`UNVERIFIABLE <封闭原因>`，不带 detail=
function verdictArtifacts(root, slug, adopted) { // 纯 fs：约定名报告 → [{ type, rel }]（§5.1 表序）；红队门采用的 level full 合并门报告替代 red-team 的约定名这一项；目录列不了且不是不存在 → null（拿不准，当有工件）
  let names;
  try { names = readdirSync(join(root, 'docs', 'reviews')); }
  catch (error) { if (error.code !== 'ENOENT') return null; names = []; } // 目录不存在＝没有约定名报告；被采用的合并门报告可以在 docs/reviews 之外，照常列入
  const round = new RegExp(`^${slug}-r([0-9]+)-review\\.md$`), found = [];
  let latest = null; // code-review 按轮次取最大的一份（数值比较）
  for (const name of names) {
    const m = round.exec(name);
    if (m !== null && (latest === null || BigInt(m[1]) > BigInt(latest[1]))) latest = m;
  }
  if (latest !== null) found.push({ type: 'code-review', rel: `docs/reviews/${latest[0]}` });
  for (const [type, name] of [['tests-review', `${slug}-tests-review.md`], ['qa', `${slug}-qa.md`]]) {
    if (names.includes(name)) found.push({ type, rel: `docs/reviews/${name}` });
  }
  const merge = adopted !== null && adopted.mode === 'full' ? adopted.path : names.includes(`${slug}-redteam.md`) ? `docs/reviews/${slug}-redteam.md` : null; // 被采用的合并门报告在哪个路径上，red-team verdict 就按哪一条诊断
  if (merge !== null) found.push({ type: 'red-team', rel: merge });
  return found;
}
function verdictText(file) { // 文本：文件不存在 → null；读不了 → VerdictStop（不带路径）
  if (!existsSync(file)) return null;
  try { const text = readFileSync(file, 'utf8'); return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; }
  catch { throw new VerdictStop(VERDICT_INPUT); }
}
async function verdictReports(root, slug, reports) { // 报告各类：有工件才加载核心模块（短路径：没有工件零 import、零输出）；逐类诊断，每一类各自兜底；不是 FRESH 即阻断
  if (reports.length === 0) return;
  let core;
  try { core = await loadCore(); } // 有工件才取核心模块（短路径：没有工件零 import、零输出）
  catch { verdictFailReason('', VERDICT_UNAVAILABLE); return; }
  for (const { type, rel } of reports) {
    try {
      const report = verdictText(join(root, ...rel.split('/')));
      if (report === null) throw new VerdictStop(VERDICT_INPUT); // 列目录时还在、读的时候已不在：拿不准
      const yaml = core.findIdentityBlock(report);
      if (yaml === null) { verdictFail(type, { status: 'UNVERIFIABLE-NO-IDENTITY' }); continue; } // 行 1：工件没有身份块
      const parsed = core.parseVerdictIdentity(yaml); // 行 1：不可解析、版本未知，以及按类型的读取记录与耐久 dispatch identity 规则
      if (!parsed.ok) { verdictFail(type, parsed); continue; }
      if (parsed.type !== type || parsed.identity.subject.branch !== `refs/heads/feat/${slug}`) { verdictFail(type, { status: 'UNVERIFIABLE-SCHEMA' }); continue; } // 自述的类型或 branch 与约定名不一致（§6 subject.branch：refs/heads/feat/<slug>）：带不了本类的身份块
      verdictFail(type, core.diagnoseIdentity({ repo: root, type, identity: parsed.identity, liveMerge: live, dispatchInputs: VERDICT_STATIC.has(type) ? parsed.identity['artifact-identity']['inputs-received'] : null }));
    } catch (error) { verdictFailReason(type, error instanceof VerdictStop ? error.message : VERDICT_ERROR); }
  }
}
function verdictYamlBlock(text) { // log 里第一个 yaml 围栏块的正文（身份头；CRLF 归一）；没有 → null
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})[ \t]*ya?ml[ \t]*$/i.exec(lines[i]);
    if (open === null) continue;
    const close = new RegExp(`^ {0,3}${open[1][0]}{${open[1].length},}[ \t]*$`), body = [];
    for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(lines[i]);
    return body.join('\n');
  }
  return null;
}
function verdictYaml(text) { // 身份头的封闭 YAML 子集（文件前部序列化的逆运算）：块映射、块序列（「-」独占一行或「- 标量」）、[]、
  // null／true／false／整数的 plain 标量与 JSON 双引号字符串；其余写法一律抛出（不默认任何值）
  if (/^[ \t]*\t/m.test(text)) throw new Error('YAML 缩进含 TAB');
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/[ \t]+$/, '')).map(l => ({ indent: l.length - l.trimStart().length, body: l.trimStart() })).filter(l => l.body !== '');
  const scalar = s => {
    if (s === '[]') return [];
    if (s[0] === '"') {
      const v = JSON.parse(s);
      if (typeof v !== 'string') throw new Error('YAML 标量不可解析');
      return v;
    }
    if (s === 'null') return null;
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^-?\d+$/.test(s)) return Number(s);
    throw new Error('YAML 标量不可解析');
  };
  const isSeq = l => l.body === '-' || l.body.startsWith('- ');
  function node(i, indent) { // 返回 [值, 下一个下标]
    const at = () => i < lines.length && lines[i].indent === indent;
    if (at() && isSeq(lines[i])) {
      const arr = [];
      while (at() && isSeq(lines[i])) {
        const rest = lines[i].body.slice(1).trimStart();
        i++;
        if (rest === '') { // 「-」独占一行：值在其后更深的缩进
          if (i >= lines.length || lines[i].indent <= indent) throw new Error('YAML 序列项没有值');
          let value;
          [value, i] = node(i, lines[i].indent);
          arr.push(value);
        } else arr.push(scalar(rest));
      }
      return [arr, i];
    }
    const obj = {};
    while (at() && !isSeq(lines[i])) {
      const m = /^([A-Za-z0-9_-]+):(?: (.*))?$/.exec(lines[i].body);
      if (m === null) throw new Error('YAML 映射行不可解析');
      if (Object.hasOwn(obj, m[1])) throw new Error('YAML 重复键');
      i++;
      if (m[2] === undefined) { // 值在其后更深的缩进；没有更深的行为 null
        if (i < lines.length && lines[i].indent > indent) [obj[m[1]], i] = node(i, lines[i].indent);
        else obj[m[1]] = null;
      } else obj[m[1]] = scalar(m[2]);
    }
    return [obj, i];
  }
  if (lines.length === 0) throw new Error('YAML 文档为空');
  const [value, used] = node(0, lines[0].indent);
  if (used !== lines.length) throw new Error('YAML 存在无法归位的行');
  return value;
}
const verdictNullableString = v => v === null || typeof v === 'string';
function verdictSnapshotShaped(s) { // 开始快照里本块与 T5 诊断（toolTraceable、preMergeIdentitySections、firstChangedPreMergeInput）读到的各项形状
  if (!isMap(s) || ![s.candidate, s.main, s.derived, s['tool-identity'], s['declared-inputs']].every(isMap)) return false;
  const tool = s['tool-identity'], { ticket, config } = s['declared-inputs'];
  return [ticket, config].every(d => isMap(d) && typeof d.path === 'string' && verdictNullableString(d.blob) && Array.isArray(d.attributes))
    && [s.candidate.oid, s.main.oid, s['run-checkout-head'], s.derived['merge-base'], tool['tool-commit'], tool['tool-blob'], tool['run-checkout-head']].every(verdictNullableString)
    && Array.isArray(tool['tool-attributes']) && Array.isArray(s['upstream-refs']) && Array.isArray(s['remote-identities'])
    && s['upstream-refs'].every(r => isMap(r) && typeof r.ref === 'string' && verdictNullableString(r.oid))
    && s['remote-identities'].every(r => isMap(r) && typeof r.name === 'string' && Array.isArray(r.identities) && r.identities.every(isMap));
}
function verdictRecorded(head) { // 身份头 → { state, detail, snapshot }；不是 pre-merge 工具写的身份头形状 → null
  if (!isMap(head) || head['verdict-type'] !== 'pre-merge' || !VERDICT_GENERATION_STATES.includes(head['generation-state']) || !VERDICT_GENERATION_DETAILS.includes(head['generation-detail']) || !verdictSnapshotShaped(head['snapshot-start'])) return null;
  return { state: head['generation-state'], detail: head['generation-detail'], snapshot: head['snapshot-start'] };
}
let verdictPinnedAtStart = false; // 本轮开始时的工具钉住：V 块行 3 求值成立后由 verdictPreMerge 记下。门 E 只在它成立时才判「结束时不钉住」（不再重算开始时的结果）；开始时已判未钉住的运行已在 V 块输出，不重复
function verdictPreMerge(root, slug) { // pre-merge 一类：调用点已判本轮取到了开始快照（identity 不是 --no-log 的 null）；本轮（阻断）行 1 → 行 3，其后才是上一轮记录的比较（不阻断）
  if (identity.error !== null) { verdictFailReason('pre-merge', VERDICT_UNAVAILABLE); return; } // 快照取不到：本轮没有 pre-merge 身份可言（门 E 另行如实 FAIL、不落盘）
  const { ws, begin, toolFile } = identity, start = begin.start.snapshot;
  try {
    if (begin.state !== 'SANDWICH-OK') return verdictFail('pre-merge', { status: 'UNVERIFIABLE-RUN-INTEGRITY', detail: begin.detail }); // 行 1：本轮开始时的生成时状态
    if (!ws.toolPinning({ repo: root, tool: start['tool-identity'], toolFile }).pinned) return verdictFail('pre-merge', { status: 'UNVERIFIABLE-PREMERGE-TOOL-UNPINNED', detail: begin.start.harnessReason }); // 行 3：本轮的工具（含实际执行的文件）须钉住；detail 只在 Harness repository 不可判定、不合资格或配置不可用时出现（r3 §5.3），普通未钉住不带
    verdictPinnedAtStart = true; // 行 3 成立：把开始时的钉住结果记下，供门 E 判结束时的钉住（行 3 的另一半）
  } catch (error) { verdictFailReason('pre-merge', error instanceof VerdictStop ? error.message : VERDICT_ERROR); return; } // 本轮求值不出结论：同样阻断
  verdictRecordedComparison(root, slug, ws, start, toolFile);
}
function verdictRecordedComparison(root, slug, ws, start, toolFile) { // 上一轮记录的比较（§7.2 行 7，连同记录的行 1、行 3）：只输出 advisory 行，异常也只落在 advisory 行上；记录的工具 commit 在 Harness repository 里核验（r3：不跨到 consumer 查对象）
  try {
    const previous = verdictText(join(root, 'docs', 'reviews', `${slug}-premerge.log`));
    if (previous === null) return; // 没有上一轮的记录：到此为 FRESH
    const text = verdictYamlBlock(previous);
    if (text === null) return verdictWarn('pre-merge', 'UNVERIFIABLE-NO-IDENTITY'); // 旧格式 log：没有身份头
    let recorded;
    try { recorded = verdictRecorded(verdictYaml(text)); } catch { recorded = null; }
    if (recorded === null) return verdictWarn('pre-merge', 'UNVERIFIABLE-SCHEMA'); // 身份头读不出，或不是 pre-merge 工具写的形状
    if (recorded.state !== 'SANDWICH-OK') return verdictLine('pre-merge', { status: 'UNVERIFIABLE-RUN-INTEGRITY', detail: recorded.detail, flags: [] }); // 行 1：记录的生成时状态
    const prev = recorded.snapshot;
    if (!ws.toolTraceable({ repo: root, tool: prev['tool-identity'], toolFile })) return verdictLine('pre-merge', { status: 'UNVERIFIABLE-PREMERGE-TOOL-UNPINNED', detail: null, flags: [] }); // 行 3：记录的工具须可追溯（commit 在 Harness repository 里核验）
    const changed = ws.firstChangedPreMergeInput({ repo: root, now: start, recordedConsumerHead: prev['run-checkout-head'], recorded: { // 行 7：记录的 snapshot-start 对本轮开始快照；recordedConsumerHead＝记录时快照顶层的 run-checkout-head（consumer HEAD，r3 §5.3）
      subject: { 'candidate-head': prev.candidate.oid, 'main-tip': prev.main.oid, base: prev.derived['merge-base'] },
      'tool-identity': prev['tool-identity'],
      'input-identity': ws.preMergeIdentitySections(prev)['input-identity'],
    } });
    if (changed !== null) {
      if (!Object.hasOwn(VERDICT_PREMERGE_STALE, changed)) throw new Error('firstChangedPreMergeInput 返回了未知类别');
      verdictWarn('pre-merge', VERDICT_PREMERGE_STALE[changed]);
    }
  } catch (error) { verdictWarn('pre-merge', `UNVERIFIABLE ${error instanceof VerdictStop ? error.message : VERDICT_ERROR}`); }
}
try {
  const verdictRoot = resolve(P);
  const verdictFound = verdictArtifacts(verdictRoot, slug, shadowMergeReport);
  if (verdictFound === null) verdictFailReason('', VERDICT_INPUT); // docs/reviews 列不了且不是不存在：拿不准，当有工件——同样阻断
  else {
    await verdictReports(verdictRoot, slug, verdictFound);
    if (identity !== null) verdictPreMerge(verdictRoot, slug);
  }
} catch { verdictFailReason('', VERDICT_ERROR); } // 本块自身的缺陷也不外溢：只落在一行阻断行上

// E. 落盘工件（archiver 复核依据）——条件副作用（spec 20 §3-6 r8）：
//    仅活合并场景（门 C 判定在位且未合并）且未指定 --no-log 时才写目标仓；
//    诊断性运行（已合并/分支已删 slug 回归、--no-log）判定仅 stdout，不覆写已归档证据。
//    落盘的 log 带身份头（见文件前部「身份头」块）：取不到身份头就不落盘——不写没有身份头的 log。
//    取结束快照时（identityHead）顺带求值本轮结束时的生成时状态与工具钉住（V 块行 1、行 3 的另一半，只有活合并落盘路径取得到结束快照）：
//    开始时 SANDWICH-OK 而结束时不完整，或开始时已钉住而此时不再钉住（toolPinning 只算一次，头的 tool-pinning 字段与它共用）→ pre-merge 的
//    阻断行进本 log 的门块、判定因此是 FAIL——失败证据照常落盘，落盘条件不变。
const skip = noLog ? '--no-log 指定' : !live ? '门 C 未确认活合并场景（分支不存在/已在 main/判定失败）——防覆写已归档证据' : '';
if (skip) {
  console.log(`\n[E] 工件不落盘（${skip}）：判定仅 stdout`);
} else {
  try {
    if (identity.error !== null) throw new Error(`身份头不可用，拒绝落盘无身份头的工件：${identity.error}`); // 模块加载不到或快照取不到：如实 FAIL、不落盘
    const head = await identityHead(identity); // 结束快照在写盘之前取（写盘本身不是输入）；本轮结束时的生成时状态与工具钉住在此求值；失败走下方同一兜底
    const outDir = join(P, 'docs', 'reviews');
    mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const body = `# pre-merge 断言 · ${slug}\n- 时间：${stamp}\n- 项目：${P}\n- 分支：feat/${slug}\n- 判定：${fail === 0 ? 'PASS（gates green——可 auto-merge，commit 尾注引用本工件）' : 'FAIL（停链报告，不得合并）'}\n\n${head}\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`;
    writeFileSync(join(outDir, `${slug}-premerge.log`), body);
    console.log(`\n[E] 工件落盘：docs/reviews/${slug}-premerge.log（archiver 归档复核依据）`);
  } catch (e) { gate('E 工件落盘', false, `写盘失败（${e.message.split('\n')[0]}）`); } // P3 受控呈现：写失败改 [FAIL] 行不裸崩；fail++ 保 exit 仍非 0
}
process.exit(fail === 0 ? 0 : 1);
