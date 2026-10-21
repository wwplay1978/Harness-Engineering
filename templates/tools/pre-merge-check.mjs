// pre-merge-check.mjs — 自治流水线合并门控断言（spec 20 §3-4，v3 新增）
// 用法：node pre-merge-check.mjs <项目根> <slug> [--no-log]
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
// 注意：本脚本只做判定，不执行合并、不 push——push 白名单见项目配置 auto_push_remote（无键=不自动 push）。
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const noLog = process.argv.includes('--no-log');
const [P, slug] = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (!P || !slug) { console.error('用法：node pre-merge-check.mjs <项目根> <slug> [--no-log]'); process.exit(2); }
if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) { console.error(`slug 非法（仅小写字母/数字/连字符，防工件路径逃逸）：${slug}`); process.exit(2); }
if (slug.length > 64) { console.error(`slug 超长（${slug.length} 字符，上限 64）`); process.exit(2); }
try {
  if (execFileSync('git', ['-C', P, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).trim() !== 'true') throw new Error('not a work tree');
} catch (e) { console.error(`项目根不可用（不存在或非 git 仓，拒绝执行防就地建目录）：${P}`); process.exit(2); }
const git = (...a) => execFileSync('git', ['-C', P, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); // stderr 管道化（attempt=2）：execFileSync 默认把子进程 stderr 透传到本进程 stderr——census 独立通道以「stderr 非空=执行错误」；管道化后子进程 stderr 仅入 error 对象不入本进程 stderr，门消息首行（e.message.split('\n')[0]）与语义零变化
const lines = [];
const log = m => { lines.push(m); console.log(m); };
let fail = 0;
const gate = (name, ok, detail) => { log(`${ok ? '[PASS]' : (fail++, '[FAIL]')} 门${name} ${detail}`); };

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

// E. 落盘工件（archiver 复核依据）——条件副作用（spec 20 §3-6 r8）：
//    仅活合并场景（门 C 判定在位且未合并）且未指定 --no-log 时才写目标仓；
//    诊断性运行（已合并/分支已删 slug 回归、--no-log）判定仅 stdout，不覆写已归档证据。
const skip = noLog ? '--no-log 指定' : !live ? '门 C 未确认活合并场景（分支不存在/已在 main/判定失败）——防覆写已归档证据' : '';
if (skip) {
  console.log(`\n[E] 工件不落盘（${skip}）：判定仅 stdout`);
} else {
  try {
    const outDir = join(P, 'docs', 'reviews');
    mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const body = `# pre-merge 断言 · ${slug}\n- 时间：${stamp}\n- 项目：${P}\n- 分支：feat/${slug}\n- 判定：${fail === 0 ? 'PASS（gates green——可 auto-merge，commit 尾注引用本工件）' : 'FAIL（停链报告，不得合并）'}\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`;
    writeFileSync(join(outDir, `${slug}-premerge.log`), body);
    console.log(`\n[E] 工件落盘：docs/reviews/${slug}-premerge.log（archiver 归档复核依据）`);
  } catch (e) { gate('E 工件落盘', false, `写盘失败（${e.message.split('\n')[0]}）`); } // P3 受控呈现：写失败改 [FAIL] 行不裸崩；fail++ 保 exit 仍非 0
}
process.exit(fail === 0 ? 0 : 1);
