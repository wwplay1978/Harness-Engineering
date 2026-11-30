// templates/tools/redteam-report-binding.mjs — 红队报告的工件绑定（§5.7）与 full / fast / skip 级别声明的机器定位（§5.8）
// （spec docs/specs/redteam-finding-evidence-contract.md r9——下文 §x / Ln 均指该文件 r9；
//   票 docs/tickets/finding-artifact-binding-declarations.md 第 11 项）
// 性质与边界
//   - 无 CLI 的内部模块：不读命令行参数、不写盘、不打印、不设退出码；只允许被 pre-merge-check.mjs 与测试导入（票第 8 项）。
//   - 本模块不接线任何门：只返回绑定记录、级别与诊断字面。影子期只输出 [WARN]、fail-closed 后判 UNVERIFIABLE 停链，
//     都由调用方决定（§5.10 L534、§9 L829）。
//   - 级 3 的 FRESH 只经 verdict-identity-core.mjs（T4）判定：本模块不重算摘要、不重写诊断。方案门没有级 3，
//     本模块也不为方案门定义任何身份模型（§5.7 L496；票第 6 项）。
//   - 对 projectRoot 只做只读查询：readdirSync 列 docs/reviews 的直接子项，readFileSync 读报告字节。级 3 候选是否存在、
//     是否唯一只由规范路径的精确匹配决定——不按文件修改时间或文件名里的 r 数字选工件（§5.7 L491）。
//   - 只依赖 node: 内置模块与上游 verdict-identity-core.mjs。
//
// ── 导出 API ─────────────────────────────────────────────────────────────────
// bindArtifact({ projectRoot, class, mode, slug, records, explicit, repo, branch })
//   工件绑定（§5.7 L482–L497）。调用前提：该门已定级为 full 或 fast——skip 没有工件，证明方式是声明本身（§5.1 L143）。
//   projectRoot  绝对路径：从其下 docs/reviews 读报告字节。读哪个检出由调用方决定。
//   class        'spec-redteam'（方案门）| 'redteam'（合并门）。
//   mode         'full' | 'fast'：写入绑定记录，并决定规范路径与级 3 是否适用。
//   slug         [a-z0-9][a-z0-9-]*。
//   records      级 1 的来源：ticket 或显式 manifest 记录的 [{ class, path, sha256 }]。path 为仓内相对路径；
//                sha256 为 64 位小写十六进制（§6 L626）。其余成员忽略。
//   explicit     级 2 的来源：formal pre-merge 显式传入的 '路径@sha256'；没有则 null。
//   repo         级 3 判 FRESH 时执行 T4 诊断的仓（绝对路径）。其余情形可以不给；级 3 须判 FRESH 而没有 repo 时抛 TypeError。
//   branch       级 3 的采用条件之一（spec docs/specs/verdict-identity-freshness.md r9 §6）：报告身份块的 subject.branch 须等于它，
//                形如 'refs/heads/feat/<slug>'——防别的 slug 的 FRESH 报告被本 slug 的规范路径采用。null（缺省）＝不核对，T3 的既有
//                调用方与测试不变；传入时不在该形状内抛 TypeError。方案门与合并门 fast 没有级 3，给了也不起作用。
//   → { binding, level, gate, diagnostics }
//     binding      绑定记录 { class, mode, path, sha256 }（§5.7 L482），sha256 是所采用文件字节的完整 SHA-256；未绑定为 null。
//     level        产生绑定的级：1 | 2 | 3；未绑定为 4。
//     gate         未绑定（级 4）为 'UNVERIFIABLE'（§5.7 L489、§9 L829）；已绑定为 null——本模块不判门的通过与否。
//     diagnostics  [WARN] 诊断字面，顺序固定：'[WARN] binding-by-convention'（级 3）或 '[WARN] artifact-unbound'（级 4）
//                  在前；其后每个未绑定工件一行 '[WARN] unbound-artifact <仓内相对路径>'，按路径升序。
//   顺序固定，前一级命中即止：
//     级 1  records 中 class 等于本类、路径与完整 sha256 齐备的记录，按（路径, sha256）去重后恰一个，
//          且文件字节的 SHA-256 与之相符。
//     级 2  explicit 是 路径@完整sha256，且文件字节的 SHA-256 与之相符。
//     级 3  仅合并门 redteam 的 full（合并门 fast 没有专用路径，L495）：docs/reviews/<slug>-redteam.md 存在，
//          且其身份块是 red-team verdict、经 T4 诊断 FRESH（给了 branch 时，身份块的 subject.branch 还须等于 branch）。
//     级 4  以上都不命中。
//   读法（票与 spec 未逐字覆盖处，待人终确认）：
//     (1) 「命中」按「路径与完整 SHA-256 齐备才算绑定」（L496）取：级 1、级 2 给出了完整绑定即命中——相符则采用；
//         不相符（含文件不存在）即 UNVERIFIABLE，不再落到下一级，规范路径不顶替显式绑定。不完整的记录或参数不算绑定，
//         照常落到下一级（方案门因此 UNVERIFIABLE）。
//     (2) 「多个适用候选」（L492）在级 1 指去重后不止一条完整记录；同一条被 ticket 与 manifest 各记一次仍是一个候选。
//         级 3 的规范路径是单一精确路径，真实文件系统上候选只能是 0 或 1 个。
//     (3) 「带 redteam 信号」的同类文件（L494）按文件名判：含 spec-redteam 的属方案门，其余含 redteam 的属合并门；
//         「slug 前缀文件」指 docs/reviews 下以 <slug>- 开头的直接子文件；「不在规范路径」指不是该类的任一规范路径
//         （§5.1 L139–L140）。
//     (4) 所采用的报告不与它自身的 json 块（report.class、report.mode，§6）互校：形状检查归 T1 模块与调用方。
// parseLevelDeclaration({ class, text })
//   级别声明（§5.8 L501–L512）。方案门的声明在 spec 内，合并门的在 ticket 内：text 是对应文件的全文，读哪个文件由调用方决定。
//   class  'spec-redteam'（标签闭集 spec-redteam）| 'redteam'（标签闭集 实现 red-team、red-team）。
//   → { level, parsed, signals, diagnostics }
//     level        'full' | 'fast' | 'skip'；未解析时为 'full'（最严，L510）。
//     parsed       恰一条可解析声明、且没有残缺的标签行才为 true（零条、多条、残缺都是 false）。
//     signals      机器输出：声明为 skip 时恰为 ['skip-declared']（L511），其余为 []。机器只证明「已声明 skip」，
//                  不证明 skip 已获批准。
//     diagnostics  skip 且行尾没有理由文本时为 ['[WARN] skip-reason-missing']（L512），其余为 []。
//   文法（L503–L509，自左向右；fence 内的行忽略）：
//     1 行首允许空白与列表符。
//     2 标签可包在反引号或粗体标记内；标签后允许空白，然后是半角冒号 : 或全角冒号 ：；标签整体等于标签闭集之一。
//     3 冒号后允许空白、反引号与粗体标记。
//     4 值 token 到下一个分隔符为止：行尾（含紧邻行尾的 CR）、一个空白字符、闭合的反引号或粗体标记。
//     5 值 token 逐字节等于 full、fast、skip 之一，区分大小写；值后紧贴任何其它字符（含全角标点）即残缺。
//       因此值与行尾自由文本之间必须隔着空白或一个闭合的包装标记。
//     6 值之后是行尾自由文本；声明为 skip 而该文本去掉首尾空白后为空，即 skip-reason-missing。
//   读法（spec 未逐字覆盖处，待人终确认）：
//     (5) 「空白字符」全篇取第 4 步的封闭六个（U+0009、U+000B、U+000C、U+0020、U+00A0、U+3000）。
//     (6) 列表符后须跟空白才算列表符：否则 `**标签**` 的首个 * 会被当成列表符，使合法声明不可解析。
//     (7) 「闭合的」包装标记只指与此前打开的包装配对的那一个。标签处打开的可以在冒号后闭合（粗体包住标签与值，
//         或包到冒号为止），也可以在值后闭合；值后没有配对的 ` 或 ** 属于「其它字符」，使 token 残缺。不支持嵌套包装。
//     (8) 围栏按 CommonMark 的开头形态识别（行首至多 3 个空格，3 个及以上同种反引号或波浪线），未闭合的围栏延伸到文末；
//         缩进代码块不是围栏。
//     (9) 「标签行」指标签与冒号都匹配的行：残缺只发生在这种行上。标签之后不是冒号的行不算声明，也不算残缺。
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { diagnoseIdentity, findIdentityBlock, parseVerdictIdentity } from './verdict-identity-core.mjs';

// ── 封闭枚举与规范路径（§5.1 L139–L140）──────────────────────────────────────
const REPORT_CLASSES = ['spec-redteam', 'redteam'];
const MODES = ['full', 'fast'];
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const SHA256_RE = /^[0-9a-f]{64}$/; // 完整 sha256：64 位小写十六进制（§6 L626）
const BRANCH_RE = /^refs\/heads\/feat\/[a-z0-9][a-z0-9-]*$/; // 级 3 核对的身份块 subject.branch（verdict-identity-freshness §6）
const REVIEWS_DIR = 'docs/reviews';
const canonicalNames = (reportClass, slug) => (reportClass === 'spec-redteam'
  ? [`${slug}-spec-redteam.md`, `${slug}-spec-redteam-fast.md`]
  : [`${slug}-redteam.md`]);

// 仓内相对路径：非空；无控制字符、反斜杠与冒号；不以 / 开头；没有空段与 . / .. 段；首尾无空白
function isRepoRelativePath(value) {
  if (typeof value !== 'string' || value === '' || value !== value.trim() || /[\u0000-\u001f\u007f\\:]/.test(value) || value.startsWith('/')) return false;
  return value.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..');
}
// 「带 redteam 信号」的同类文件（§5.7 L494）：含 spec-redteam 的属方案门，其余含 redteam 的属合并门
const carriesClassSignal = (name, reportClass) => (reportClass === 'spec-redteam' ? name.includes('spec-redteam') : name.includes('redteam') && !name.includes('spec-redteam'));
const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex');

// ── 只读文件查询：fs 的错误消息带绝对路径，转抛时只保留 code ──────────────────
const MISSING = new Set(['ENOENT', 'ENOTDIR', 'EISDIR']);
const readError = (what, error) => new Error(`${what}无法读取（code=${error.code ?? 'unknown'}）——检查器自身异常不得静默通过`);
const fileOf = (projectRoot, relPath) => join(projectRoot, ...relPath.split('/'));

function readArtifact(projectRoot, relPath) { // 报告字节；该路径上没有普通文件 → null
  try { return readFileSync(fileOf(projectRoot, relPath)); }
  catch (error) { if (MISSING.has(error.code)) return null; throw readError('报告文件', error); }
}
function listSlugFiles(projectRoot, slug) { // docs/reviews 下以 <slug>- 开头的普通文件（直接子项），仓内相对路径升序
  let entries;
  try { entries = readdirSync(join(projectRoot, REVIEWS_DIR), { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw readError('docs/reviews 目录', error); }
  return entries.filter(entry => entry.isFile() && entry.name.startsWith(`${slug}-`)).map(entry => `${REVIEWS_DIR}/${entry.name}`).sort();
}

// ── 显式绑定（级 1、级 2）────────────────────────────────────────────────────
function recordedBinding(record, reportClass) { // 级 1 的完整记录：类名、路径、完整 sha256 齐备 → { path, sha256 }；否则 null（不算绑定）
  if (record === null || typeof record !== 'object' || record.class !== reportClass) return null;
  if (typeof record.sha256 !== 'string' || !SHA256_RE.test(record.sha256) || !isRepoRelativePath(record.path)) return null;
  return { path: record.path, sha256: record.sha256 };
}
function parseExplicit(explicit) { // 级 2：'路径@sha256'；没有传入，或路径与完整 sha256 不齐备 → null（不算绑定）
  if (typeof explicit !== 'string') return null;
  const at = explicit.lastIndexOf('@');
  if (at <= 0) return null;
  const path = explicit.slice(0, at), sha256 = explicit.slice(at + 1);
  return SHA256_RE.test(sha256) && isRepoRelativePath(path) ? { path, sha256 } : null;
}
function sha256Matches(projectRoot, candidate) { // 采用条件「sha256 相符」（§5.7 L486–L487）：文件不存在或字节哈希不符都是 false
  const bytes = readArtifact(projectRoot, candidate.path);
  return bytes !== null && sha256Hex(bytes) === candidate.sha256;
}

// ── 规范路径加 FRESH（级 3）──────────────────────────────────────────────────
function isFreshRedTeam(repo, report, branch) { // 身份块须是 red-team verdict，经 T4 诊断 FRESH，且（给了 branch 时）其 subject.branch 与之相符——摘要与诊断都只在 T4
  const yaml = findIdentityBlock(report);
  const parsed = yaml === null ? null : parseVerdictIdentity(yaml);
  return parsed !== null && parsed.ok === true && parsed.type === 'red-team'
    && (branch === null || parsed.identity.subject.branch === branch)
    && diagnoseIdentity({ repo, type: parsed.type, identity: parsed.identity }).status === 'FRESH';
}

export function bindArtifact({ projectRoot, class: reportClass, mode, slug, records = [], explicit = null, repo = null, branch = null } = {}) {
  if (typeof projectRoot !== 'string' || projectRoot === '' || !isAbsolute(projectRoot)) throw new TypeError('bindArtifact：projectRoot 须为非空的绝对路径');
  if (!REPORT_CLASSES.includes(reportClass) || !MODES.includes(mode)) throw new TypeError(`bindArtifact：class 须为 ${REPORT_CLASSES.join(' | ')} 之一，mode 须为 ${MODES.join(' | ')} 之一`);
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) throw new TypeError('bindArtifact：slug 须为 [a-z0-9][a-z0-9-]*');
  if (!Array.isArray(records)) throw new TypeError('bindArtifact：records 须为数组');
  if (explicit !== null && typeof explicit !== 'string') throw new TypeError('bindArtifact：explicit 须为 路径@sha256 字符串或 null');
  if (repo !== null && (typeof repo !== 'string' || !isAbsolute(repo))) throw new TypeError('bindArtifact：repo 须为绝对路径或 null');
  if (branch !== null && (typeof branch !== 'string' || !BRANCH_RE.test(branch))) throw new TypeError('bindArtifact：branch 须为 refs/heads/feat/<slug> 或 null');

  const result = { binding: null, level: 4, gate: null, diagnostics: [] };
  const adopt = (level, path, sha256) => { result.binding = { class: reportClass, mode, path, sha256 }; result.level = level; };
  const files = listSlugFiles(projectRoot, slug);

  // 级 1：ticket 或显式 manifest 中记录的路径与 SHA-256
  const recorded = new Map(); // （路径, sha256）去重后的完整记录
  for (const record of records) {
    const candidate = recordedBinding(record, reportClass);
    if (candidate !== null) recorded.set(`${candidate.path}@${candidate.sha256}`, candidate);
  }
  let hit = recorded.size > 0; // 命中＝给出了完整绑定。恰一个候选且 sha256 相符才采用；否则（多个候选、sha256 不符、文件不存在）UNVERIFIABLE
  if (hit && recorded.size === 1) {
    const [candidate] = recorded.values();
    if (sha256Matches(projectRoot, candidate)) adopt(1, candidate.path, candidate.sha256);
  }
  if (!hit) { // 级 2：formal pre-merge 显式传入的绑定
    const candidate = parseExplicit(explicit);
    hit = candidate !== null;
    if (hit && sha256Matches(projectRoot, candidate)) adopt(2, candidate.path, candidate.sha256);
  }
  if (!hit) { // 级 3：规范路径加 FRESH 身份——仅合并门 redteam 的 full；方案门（含 fast 工件）没有级 3（§5.7 L496）
    const conventionPath = reportClass === 'redteam' && mode === 'full' ? `${REVIEWS_DIR}/${slug}-redteam.md` : null;
    if (conventionPath !== null) {
      const canonical = files.filter(path => path === conventionPath);
      if (canonical.length === 1) { // 该类在规范路径下恰有一个候选：采用的就是这个候选
        if (repo === null) throw new TypeError('bindArtifact：级 3 须判 FRESH，需要 repo');
        const bytes = readArtifact(projectRoot, canonical[0]);
        if (bytes !== null && isFreshRedTeam(repo, bytes.toString('utf8'), branch)) {
          adopt(3, canonical[0], sha256Hex(bytes));
          result.diagnostics.push('[WARN] binding-by-convention');
        }
      }
    }
  }
  if (result.binding === null) { // 级 4：都不命中
    result.gate = 'UNVERIFIABLE';
    result.diagnostics.push('[WARN] artifact-unbound');
  }
  // 文件名不规范：带 redteam 信号、既未绑定又不在规范路径的同类文件，列 unbound-artifact，不采用（§5.7 L494）
  const boundPath = result.binding === null ? null : result.binding.path;
  const canonicalSet = new Set(canonicalNames(reportClass, slug).map(name => `${REVIEWS_DIR}/${name}`));
  for (const path of files) {
    if (path !== boundPath && !canonicalSet.has(path) && carriesClassSignal(path.slice(REVIEWS_DIR.length + 1), reportClass)) result.diagnostics.push(`[WARN] unbound-artifact ${path}`);
  }
  return result;
}

// ── 级别声明（§5.8）──────────────────────────────────────────────────────────
const LEVEL_VALUES = ['full', 'fast', 'skip']; // 取值闭集（L502）
const LEVEL_LABELS = { 'spec-redteam': ['spec-redteam'], redteam: ['实现 red-team', 'red-team'] }; // 标签闭集（L502）
const BLANK = new Set(['\t', '\u000b', '\u000c', ' ', '\u00a0', '\u3000']); // 空白字符（L507）：封闭六个，不含 CR、LF
const LIST_MARKERS = new Set(['-', '*', '+']); // 列表符（L505）
const COLONS = new Set([':', '：']); // 半角冒号与全角冒号（L505）
const BOLD = '**', CODE = '`'; // 粗体标记与反引号
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/; // 围栏的开头：至多 3 个空格后接 3 个及以上同种反引号或波浪线

function parseDeclarationLine(line, labels) { // 一行 → null（不是标签行）| { value: null }（残缺）| { value, rest }
  let i = 0, wrapper = null; // wrapper：待闭合的包装标记；没有则 null
  for (;;) { // 1 行首空白与列表符；列表符后须跟空白
    if (BLANK.has(line[i])) { i++; continue; }
    if (LIST_MARKERS.has(line[i]) && BLANK.has(line[i + 1])) { i += 2; continue; }
    break;
  }
  if (line.startsWith(BOLD, i)) { wrapper = BOLD; i += 2; } else if (line[i] === CODE) { wrapper = CODE; i++; } // 2 标签可包在反引号或粗体标记内
  const label = labels.find(candidate => line.startsWith(candidate, i)); // 标签整体等于标签闭集之一
  if (label === undefined) return null;
  i += label.length;
  if (wrapper !== null && line.startsWith(wrapper, i)) { i += wrapper.length; wrapper = null; } // 标签处的包装已闭合
  while (BLANK.has(line[i])) i++; // 标签后允许空白
  if (!COLONS.has(line[i])) return null; // 然后是半角冒号或全角冒号
  i++;
  for (;;) { // 3 冒号后允许空白、反引号与粗体标记：没有待闭合的包装就开一个，有待闭合的同种包装就闭掉
    if (BLANK.has(line[i])) { i++; continue; }
    const mark = line.startsWith(BOLD, i) ? BOLD : line[i] === CODE ? CODE : null;
    if (mark === null || (wrapper !== null && wrapper !== mark)) break;
    wrapper = wrapper === null ? mark : null;
    i += mark.length;
  }
  const start = i; // 4 值 token 到下一个分隔符为止：行尾、一个空白字符、闭合的反引号或粗体标记
  while (i < line.length && !BLANK.has(line[i]) && !(wrapper !== null && line.startsWith(wrapper, i))) i++;
  const token = line.slice(start, i);
  if (!LEVEL_VALUES.includes(token)) return { value: null }; // 5 逐字节等于闭集之一，区分大小写；否则残缺
  if (wrapper !== null && line.startsWith(wrapper, i)) i += wrapper.length;
  return { value: token, rest: line.slice(i) }; // 6 值之后的剩余文本是行尾自由文本
}

export function parseLevelDeclaration({ class: reportClass, text } = {}) {
  if (!REPORT_CLASSES.includes(reportClass)) throw new TypeError(`parseLevelDeclaration：class 须为 ${REPORT_CLASSES.join(' | ')} 之一`);
  if (typeof text !== 'string') throw new TypeError('parseLevelDeclaration：text 须为字符串');
  const labels = LEVEL_LABELS[reportClass];
  let fence = null; // 未闭合的围栏：{ char, length }
  let parsed = 0, incomplete = 0, value = null, rest = '';
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw; // 行尾含紧邻行尾的 CR
    if (fence === null) {
      const open = FENCE_OPEN_RE.exec(line);
      if (open !== null) { fence = { char: open[1][0], length: open[1].length }; continue; }
    } else { // fence 内的行忽略；闭合围栏：至多 3 个空格后接同种字符，个数不少于开围栏
      if (new RegExp(`^ {0,3}${fence.char}{${fence.length},}[ \\t]*$`).test(line)) fence = null;
      continue;
    }
    const attempt = parseDeclarationLine(line, labels);
    if (attempt === null) continue;
    if (attempt.value === null) incomplete++;
    else { parsed++; value = attempt.value; rest = attempt.rest; }
  }
  const ok = parsed === 1 && incomplete === 0; // 恰一条可解析声明才算解析成功；零条、多条或残缺都算未解析
  const skipDeclared = ok && value === 'skip';
  return {
    level: ok ? value : 'full', // 未解析按 full 处理（最严）
    parsed: ok,
    signals: skipDeclared ? ['skip-declared'] : [], // 机器只证明「已声明 skip」
    diagnostics: skipDeclared && rest.trim() === '' ? ['[WARN] skip-reason-missing'] : [],
  };
}
