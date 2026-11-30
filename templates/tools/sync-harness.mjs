// sync-harness.mjs — N11 规范分发自动化（REPO templates/ → 用户域部署位）
// 用法：
//   node templates/tools/sync-harness.mjs            默认 --check：只读报告（有漂移 exit 1）
//   node templates/tools/sync-harness.mjs --apply    同步【自动集】到用户域（写后回读校验）
// 设计要点（docs/14 缺口 A，2026-09-05；2026-09-07 落点修补）：
//   - 单一事实来源 = 本仓库 templates/；用户域文件均为部署副本
//   - hooks 脚本执行位 = 用户域 ~/.zcode/hooks/harness/（config.json 注册路径；2026-09-07 起
//     不再指向任何仓库目录）**只报告、永不代写**：AI 可改 templates 源（guard 白名单内），若
//     脚本自动传播即等于 AI 可换掉运行中的 guard 自毁防线——该路径必须过人手（docs/05 §3；
//     运行中的执行位另受 guard 自防御条款物理保护）
//   - rerun 变体（*-rerun.md）是 generate-role-variants.mjs 的编译产物：不入清单、不删除
//   - 目录族条目（dir:true，release-round-6 起）：SYNC 数组支持目录粒度——展开=遍历时该目录
//     全量文件（新增文件自动入集，免逐文件维护 ~百件清单）；目录缺失/为空=[MISS-SRC] fail-loud
//   - 用户级 config.json / 项目 AGENTS.md 同为只报告（前者混有 hindsight 等非本仓库内容，
//     后者是人工宪法）——v3 起项目宪法与零参数模板做逐字节恒等比对（normalize=LF+strip BOM），
//     日期基线（constitution-affecting-baseline）退役
//   - 项目盘点清单外置 ~/.zcode/harness-projects.json（机器本地数据不进模板）：缺失自动
//     建空清单并告警；损坏降级跳过并提示——均不计静默绿
//   - v3 机器配置检测（spec 19 §3.4）：在册项目非空而 ~/.agents/Harness-Configuration/
//     配置缺失=[FAIL]；hash 快照（~/.zcode/harness-config-state.json，含全文 base64 兼误删
//     恢复）检测"改而未补修订记录"=[WARN]；项目级 harness.config.md 做 schema 必填键校验
//   - 八件运行时集合（票 external-consumer-harness-compatibility；spec external-consumer-harness-compatibility r3 §5.6）：
//     pre-merge 主工具、五个同目录模块、B3 与身份 CLI 不再逐文件写——发布成员与顺序见 RUNTIME_FILES；
//     生产目标根取自机器配置 harness_repo（与 pre-merge 的 Harness repository 资格判定同一个解析实现
//     verdict-workspace-identity.mjs 的 machineHarnessRepo），八件落在其 templates/tools/ 下；机器配置缺失或
//     非法时该集合 harness-config-unavailable、总计 exit 1，不读取、不比较、不回退默认标准位。发布按
//     「预检 → SAME → 暂存 → 提交 → 提交后验证 → 失败恢复 → 报告」原子进行（publishRuntimeSet）；stats 工件族
//     等其余自动集成员照旧走逐文件 apply 与默认标准位
//   - import 零副作用：本文件可被 import（发布函数、清单与闭包判定只经 import 参数给出源根、home 与测试
//     故障注入点；没有新增 CLI 开关）；只有作为入口直接运行时才执行分发（文件末尾的 main 守卫）
//   - 尾段机器锚点扫描 = 投产消费面 tripwire（templates/ + docs/07/16/17/18；历史记录类
//     文档不入扫描面），命中即计入漂移由人判定
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { machineHarnessRepo } from './verdict-workspace-identity.mjs';

const repo = join(import.meta.dirname, '..', '..');   // templates/tools/ → 仓库根
const SELF = join(repo, 'templates', 'tools', 'sync-harness.mjs');

// ── 八件运行时集合（r3 §5.6 表序：依赖先行、入口最后）──────────────────────────
export const RUNTIME_DIR = 'templates/tools';
export const RUNTIME_FILES = Object.freeze([
  'verdict-identity-core.mjs', 'redteam-finding-schema.mjs', 'redteam-report-binding.mjs', 'redteam-finding-adjudication.mjs',
  'verdict-workspace-identity.mjs', 'b3-redact-check.mjs', 'verdict-identity.mjs', 'pre-merge-check.mjs',
]);
const B3_FILE = 'b3-redact-check.mjs';
const RUNTIME_WHY = '八件运行时集合';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const normalizedText = bytes => bytes.toString('utf8').replace(/\r\n/g, '\n'); // 既有归一文本（与自动集的 read() 同一口径）
const FAILURE_TAGS = { failed: 'FAILED', restored: 'RESTORED', 'restore-failed': 'RESTORE-FAILED', 'mixed-version': 'MIXED-VERSION' };

// 两种 import 形态：静态 from './x.mjs' 与动态 import(new URL('./x.mjs', import.meta.url).href)
const STATIC_IMPORT_RE = /\bfrom\s+['"](\.\/[^'"]+\.mjs)['"]/g;
const LAZY_IMPORT_RE = /\bimport\(\s*new\s+URL\(\s*['"](\.\/[^'"]+\.mjs)['"]\s*,\s*import\.meta\.url\s*\)/g;
/** 从入口 pre-merge-check.mjs 与身份 CLI 出发的同目录模块传递闭包（文件名相对 templates/tools/）。读不到的成员跳过，由清单判定报 unreadable。 */
export function importClosure(sourceDir, entries = ['pre-merge-check.mjs', 'verdict-identity.mjs']) {
  const seen = new Set(), queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    let text;
    try { text = readFileSync(join(sourceDir, file), 'utf8'); } catch { continue; }
    for (const m of text.matchAll(STATIC_IMPORT_RE)) queue.push(m[1].slice(2));
    for (const m of text.matchAll(LAZY_IMPORT_RE)) queue.push(m[1].slice(2));
  }
  return seen;
}
/** 发布清单判定：闭包成员与 B3 一个不少、没有闭包之外的条目、顺序同 RUNTIME_FILES、每个成员在源根可读。→ 封闭的问题描述数组（[]＝通过）。 */
export function manifestProblems({ files = RUNTIME_FILES, sourceDir } = {}) {
  const problems = [], closure = importClosure(sourceDir), required = new Set([...closure, B3_FILE]);
  if (!files.includes(B3_FILE)) problems.push(`missing:${B3_FILE}`);
  for (const name of required) if (!files.includes(name)) problems.push(`missing:${name}`);
  files.forEach((file, i) => {
    if (!required.has(file)) problems.push(`extra:${file}`);
    else if (RUNTIME_FILES.indexOf(file) !== i) problems.push(`order:${file}`);
  });
  for (const file of new Set(files)) { try { readFileSync(join(sourceDir, file)); } catch { problems.push(`unreadable:${file}`); } }
  return problems;
}

/** 八件运行时集合的原子发布（r3 §5.6 流程 1–7）。参数只经 import 给出：
 *    sourceDir  八件源文件所在目录（templates/tools/）
 *    home       机器配置所在的 home；目标根＝machineHarnessRepo(home) 下的 templates/tools/，解析不出 → harness-config-unavailable
 *    apply      false＝--check（只报告）；true＝写入
 *    log        报告行接收方（缺省打印）
 *    faults     测试故障注入点（stage／rename／readback／restore，各接收当前文件的计划项；可改写文件或抛出）；生产 CLI 不传
 *  → { ok, reason, drift, applied, files: [{ file, status }] }。失败时逐文件只报仓内相对文件名与封闭状态
 *    failed／restored／restore-failed／mixed-version，不输出该集合的 APPLIED／SAME 行。 */
export async function publishRuntimeSet({ sourceDir, home, apply = false, log = line => console.log(line), faults = {} } = {}) {
  const result = { ok: false, reason: null, drift: 0, applied: 0, files: [] };
  const harnessRepo = machineHarnessRepo(home);
  if (harnessRepo === null) { // 机器配置缺失、非法或 harness_repo 不可解析：不读取、不比较默认目标根，不回退默认路径
    result.reason = 'harness-config-unavailable'; result.drift = 1;
    log('[FAIL] 八件运行时集合 harness-config-unavailable（机器配置缺失、非法或 harness_repo 不可解析）——不读取、不比较默认目标根，不回退默认路径');
    return result;
  }
  const targetDir = join(harnessRepo, ...RUNTIME_DIR.split('/'));
  const report = (p, status) => { result.files.push({ file: p.rel, status }); log(`[${FAILURE_TAGS[status]}] ${p.rel} ${status}`); };
  // 1 预检：八件源全部可读并记 SHA-256；逐目标记录旧字节或 absent；发布清单完整。任一失败则目标零变更
  const plan = [];
  let preflight = null;
  for (const file of RUNTIME_FILES) {
    const p = { file, rel: `${RUNTIME_DIR}/${file}`, dst: join(targetDir, file), src: null, srcSha: null, old: null, oldSha: null, same: false, tmp: null, committed: false };
    try { p.src = readFileSync(join(sourceDir, file)); p.srcSha = sha256(p.src); } catch { preflight ??= '源文件不可读'; }
    if (p.src !== null) {
      try { p.old = readFileSync(p.dst); p.oldSha = sha256(p.old); } catch (e) { if (e.code !== 'ENOENT') preflight ??= '目标不可读'; }
    }
    plan.push(p);
  }
  const problems = manifestProblems({ sourceDir });
  if (problems.length > 0) preflight ??= `发布清单不完整（${problems.join('；')}）`;
  if (preflight !== null) {
    result.reason = 'failed'; result.drift = 1;
    for (const p of plan) report(p, 'failed');
    log(`[FAIL] 八件运行时集合预检失败（${preflight}）：目标零变更`);
    return result;
  }
  // 2 SAME：既有归一文本判定不变；只有本次待写的文件进入后续写入与哈希回读
  for (const p of plan) p.same = p.old !== null && normalizedText(p.src) === normalizedText(p.old);
  const toWrite = plan.filter(p => !p.same);
  if (!apply) { // --check 语义不变：只报告
    for (const p of plan) {
      if (p.same) log(`[SAME]    ${p.rel}`);
      else { result.drift++; log(`[DRIFT]   ${p.rel} → ${p.dst}（${RUNTIME_WHY}）`); }
    }
    result.ok = toWrite.length === 0;
    result.files = plan.map(p => ({ file: p.rel, status: p.same ? 'same' : 'drift' }));
    return result;
  }
  if (toWrite.length === 0) {
    for (const p of plan) log(`[SAME]    ${p.rel}`);
    result.ok = true; result.files = plan.map(p => ({ file: p.rel, status: 'same' }));
    return result;
  }
  const removeTemps = () => { for (const p of toWrite) if (p.tmp !== null) { try { rmSync(p.tmp, { force: true }); } catch { /* 尽力清理 */ } p.tmp = null; } };
  // 3 暂存：每个待写文件写到目标同目录的独占临时文件，逐文件回读比对源 SHA-256；任一失败即删除全部临时文件，目标零变更
  mkdirSync(targetDir, { recursive: true });
  let staged = true;
  try {
    for (const p of toWrite) {
      p.tmp = join(targetDir, `.${p.file}.${randomBytes(6).toString('hex')}.tmp`);
      writeFileSync(p.tmp, p.src, { flag: 'wx' });
      await faults.stage?.(p);
      if (sha256(readFileSync(p.tmp)) !== p.srcSha) throw new Error('staged bytes differ');
    }
  } catch { staged = false; }
  if (!staged) {
    removeTemps();
    result.reason = 'failed'; result.drift = 1;
    for (const p of toWrite) report(p, 'failed');
    log('[FAIL] 八件运行时集合暂存失败：已删除全部临时文件，目标零变更');
    return result;
  }
  // 4 提交：按表序 rename 覆盖（依赖先行、入口最后）；5 提交后验证：逐文件回读并比对源 SHA-256
  let committed = true;
  try {
    for (const p of toWrite) { await faults.rename?.(p); renameSync(p.tmp, p.dst); p.committed = true; p.tmp = null; }
    for (const p of toWrite) { await faults.readback?.(p); if (sha256(readFileSync(p.dst)) !== p.srcSha) throw new Error('committed bytes differ'); }
  } catch { committed = false; }
  if (!committed) {
    // 6 失败恢复：逆序把本次已覆盖的目标恢复为预检旧字节、新建目标删除；恢复后再逐文件核对旧 SHA-256 或 absent。
    //   某一件恢复或核对失败即停止：该件 restore-failed，尚未恢复的已覆盖件留在新字节记 mixed-version（集合处于混合版本），未触及的记 failed
    removeTemps();
    const statuses = new Map(toWrite.map(p => [p, 'failed']));
    let broken = false;
    for (const p of [...toWrite].filter(q => q.committed).reverse()) {
      if (broken) { statuses.set(p, 'mixed-version'); continue; }
      try {
        await faults.restore?.(p);
        if (p.old === null) rmSync(p.dst, { force: true }); else writeFileSync(p.dst, p.old);
        const back = p.old === null ? !existsSync(p.dst) : sha256(readFileSync(p.dst)) === p.oldSha;
        if (!back) throw new Error('restore verification failed');
        statuses.set(p, 'restored');
      } catch { statuses.set(p, 'restore-failed'); broken = true; }
    }
    result.reason = 'failed'; result.drift = 1;
    for (const p of toWrite) report(p, statuses.get(p));
    log('[FAIL] 八件运行时集合发布失败：各件状态见上（不输出成功行）');
    return result;
  }
  // 7 成功报告：与自动集同一行式
  for (const p of plan) {
    if (p.same) log(`[SAME]    ${p.rel}`);
    else { log(`[APPLIED] ${p.rel} → ${p.dst}`); result.applied++; result.drift++; }
  }
  result.ok = true; result.files = plan.map(p => ({ file: p.rel, status: p.same ? 'same' : 'applied' }));
  return result;
}

// 目录族条目展开为逐文件条目（清单=遍历时目录全量；排序稳定保证 --check 报告可 diff）
const walkFiles = (d, acc = []) => {
  for (const e of readdirSync(d).sort()) {
    const f = join(d, e);
    if (statSync(f).isDirectory()) walkFiles(f, acc);
    else acc.push(f);
  }
  return acc;
};

/** 既有分发流程（CLI 行为保持）：自动集 → 八件运行时集合 → hooks 执行位 → 用户级注册核对 → 项目盘点 → 机器锚点扫描 → 退出码。 */
async function main() {
  const HOME = homedir();
  const apply = process.argv.includes('--apply');
  const read = f => (existsSync(f) ? readFileSync(f, 'utf8').replace(/\r\n/g, '\n') : null);

  // ── 自动集（--apply 可写；八件运行时集合不在其中，见 publishRuntimeSet）────────────────────
  const BASE_ROLES = ['planner', 'developer', 'code-reviewer', 'qa-tester', 'archiver', 'red-teamer'];
  const SYNC = [
    ...BASE_ROLES.map(r => ({
      src: `templates/agents/${r}.md`, dst: join(HOME, '.zcode', 'agents', `${r}.md`), why: '角色定义',
    })),
    { src: 'templates/skills/harness-audit/SKILL.md', dst: join(HOME, '.agents', 'skills', 'harness-audit', 'SKILL.md'), why: '审计技能' },
    { src: 'templates/skills/delegate-kimi/SKILL.md', dst: join(HOME, '.agents', 'skills', 'delegate-kimi', 'SKILL.md'), why: 'Kimi 订阅委派技能（前置=kimi CLI+订阅登录；2026-09-23 实弹审查修订版）' },
    { src: 'templates/tools/generate-role-variants.mjs', dst: join(HOME, '.zcode', 'tools', 'generate-role-variants.mjs'), why: '变体生成器' },
    { src: 'templates/models.config.json', dst: join(HOME, '.zcode', 'models.config.json'), why: 'OPT-2 路由表' },
    // ── stats 工件族（release-round-6 SYNC 接线；消费位=标准位同构镜像）——不随八件运行时集合迁移，照旧写默认标准位 ──
    { src: 'templates/stats/', dst: join(HOME, '.agents', 'Harness-Engineering', 'templates', 'stats'), dir: true, why: 'stats 契约族全量含 fixtures（消费位 contract-validator.mjs 以 ../../stats 解析整树——整树在位=运行前提）' },
    { src: 'templates/tools/stats2/', dst: join(HOME, '.agents', 'Harness-Engineering', 'templates', 'tools', 'stats2'), dir: true, why: 'stats2 模块族全量（cli 总装+store/parser/classifier 等，stats 契约的执行面）' },
    { src: 'templates/tools/harness-stats.mjs', dst: join(HOME, '.agents', 'Harness-Engineering', 'templates', 'tools', 'harness-stats.mjs'), why: 'stats CLI 壳' },
  ];
  const SYNC_FILES = SYNC.flatMap(it => {
    if (!it.dir) return [it];
    const srcAbs = join(repo, it.src);
    const files = existsSync(srcAbs) && statSync(srcAbs).isDirectory() ? walkFiles(srcAbs) : [];
    if (files.length === 0) return [{ ...it, missSrc: true }];
    return files.map(f => ({
      src: relative(repo, f).split(sep).join('/'),
      dst: join(it.dst, relative(srcAbs, f)),
      why: it.why,
    }));
  });

  // ── hooks 执行位（只报告）+ 三正式注册（只报告）──────────────────
  const HOOKS = ['guard-worktree', 'inject-memory', 'report-worktrees'];

  let drift = 0, applied = 0, rolesOrModelsChanged = false;
  console.log(apply ? '== APPLY（写入用户域）==' : '== CHECK（默认只读；--apply 才写入）==');
  console.log(`repo = ${repo}\n`);

  // 1) 自动集
  console.log('-- 自动集（角色/技能/生成器/路由表/stats 工件族）--');
  for (const it of SYNC_FILES) {
    if (it.missSrc) { console.log(`[MISS-SRC] ${it.src} 目录缺失或为空——先补齐再同步`); drift++; continue; }
    const srcAbs = join(repo, it.src);
    const s = read(srcAbs);
    if (s === null) { console.log(`[MISS-SRC] ${it.src} 仓库缺源头——先补齐再同步`); drift++; continue; }
    if (s === read(it.dst)) { console.log(`[SAME]    ${it.src}`); continue; }
    if (!apply) { console.log(`[DRIFT]   ${it.src} → ${it.dst}（${it.why}）`); drift++; continue; }
    mkdirSync(dirname(it.dst), { recursive: true });
    writeFileSync(it.dst, readFileSync(srcAbs));                  // 原字节写入，保留源 EOL
    if (read(it.dst) !== s) { console.error(`[FAIL] 写后校验不一致：${it.dst}`); process.exit(1); }
    console.log(`[APPLIED] ${it.src} → ${it.dst}`);
    applied++; drift++;
    if (it.src.startsWith('templates/agents/') || it.src === 'templates/models.config.json') rolesOrModelsChanged = true;
  }

  // 1b) 八件运行时集合：目标根取自机器配置 harness_repo（r3 §5.6；原子发布，失败不报成功）
  console.log('-- 八件运行时集合（pre-merge 主工具／五个同目录模块／B3／身份 CLI；目标根＝机器配置 harness_repo）--');
  const runtime = await publishRuntimeSet({ sourceDir: join(repo, RUNTIME_DIR), home: HOME, apply });
  drift += runtime.drift; applied += runtime.applied;

  // 2) hooks 执行位（config.json 实际执行用户域部署位；仓库内执行位已于 2026-09-07 退役）
  console.log('\n-- hooks 执行位（用户域 ~/.zcode/hooks/harness/；只报告，人工同步）--');
  for (const h of HOOKS) {
    const srcAbs = join(repo, 'templates', 'hooks', `${h}.mjs`);   // 绝对路径——脚本可从任意 cwd 运行
    const dst = join(HOME, '.zcode', 'hooks', 'harness', `${h}.mjs`);
    if (read(srcAbs) === read(dst)) { console.log(`[SAME]  ${h}.mjs`); continue; }
    drift++;
    console.log(read(dst) === null
      ? `[MISS]  ${h}.mjs 执行位不存在：${dst}`
      : `[DRIFT] ${h}.mjs：templates 源 ≠ 执行位`);
    console.log(`        人工执行（勿让 AI 代跑）：cp "${srcAbs}" "${dst.replace(/\//g, '\\')}"`);
  }

  // 3) 用户级 config.json 三正式注册核对（模板 __HOME__ 按 homedir 展开后精确比对；
  //    hindsight 条目由其安装器管理，不入比对）
  console.log('\n-- 用户级 hooks 注册（~/.zcode/cli/config.json；只报告）--');
  try {
    const tplRaw = read(join(repo, 'templates/user-config-hooks-template.json'))
      .replace(/__HOME__/g, HOME.split('\\').join('/'));
    const tpl = JSON.parse(tplRaw);
    const live = JSON.parse(read(join(HOME, '.zcode', 'cli', 'config.json')));
    const liveCmds = new Set();
    for (const ev of Object.values(live?.hooks?.events ?? {}))
      for (const grp of ev) for (const hk of grp.hooks ?? []) liveCmds.add(hk.command);
    for (const ev of Object.values(tpl.hooks.events))
      for (const grp of ev) for (const hk of grp.hooks ?? []) {
        if (liveCmds.has(hk.command)) console.log(`[OK]   已注册 ${hk.statusMessage ?? hk.command}`);
        else { console.log(`[MISS] 注册缺失/路径不符：期望 ${hk.command}`); drift++; }
        const m = hk.command.match(/"([^"]+\.mjs)"/);              // 顺带断言脚本文件在位
        if (m && !existsSync(m[1])) { console.log(`[MISS] 脚本不存在：${m[1]}`); drift++; }
      }
  } catch (e) { console.log(`[WARN] config 比对失败：${e.message}`); drift++; }

  // 4) 项目盘点（v3：宪法恒等 + 两级配置校验；constitution-affecting-baseline 日期基线退役——
  //    零参数制下模板与项目宪法应逐字节恒等，内容比对零歧义；清单外置见文件头说明）
  const projFile = join(HOME, '.zcode', 'harness-projects.json');
  let PROJECTS = [];
  if (!existsSync(projFile)) {
    PROJECTS = [];                                                 // 机器本地数据不入模板——首跑建空清单，人自行补
    writeFileSync(projFile, JSON.stringify(PROJECTS, null, 2) + '\n');
    console.log(`\n[WARN] 项目清单缺失，已创建空清单 → ${projFile}（把项目根路径加入数组后重跑，如 ["C:/project/<name>"]）`);
  } else {
    try { PROJECTS = JSON.parse(readFileSync(projFile, 'utf8')); } catch { PROJECTS = null; }
    if (!Array.isArray(PROJECTS)) {
      console.log(`\n[WARN] ${projFile} 缺失或不是 JSON 数组——项目盘点本轮跳过（人工修复，不计静默绿）`);
      drift++; PROJECTS = [];
    }
  }
  const norm = s => (s ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const tplAgents = norm(readFileSync(join(repo, 'templates', 'AGENTS-template.md'), 'utf8'));
  const MC_DIR = join(HOME, '.agents', 'Harness-Configuration');
  const parseCfg = f => {  // 配置表格解析（spec 19 §3.1 解析约定：表头识别、仅表格内行、三列取二）
    const txt = read(f); if (txt === null) return null;
    const out = {}; let inTable = false;
    for (const ln of txt.split('\n')) {
      if (/^\|\s*键\s*\|\s*值\s*\|\s*说明\s*\|/.test(ln)) { inTable = true; continue; }
      if (!/^\|/.test(ln)) { inTable = false; continue; }
      if (!inTable) continue;
      const m = ln.match(/^\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|/); if (m) out[m[1].trim()] = m[2].trim();
    }
    return out;
  };
  // 4a) 机器配置：在册丢失 FAIL + hash 快照"改而未记"WARN（快照含全文 base64，兼误删恢复副本；spec 19 §3.4）
  const stateFile = join(HOME, '.zcode', 'harness-config-state.json');
  let state = {}; try { state = JSON.parse(readFileSync(stateFile, 'utf8')); } catch {}
  const hashOf = t => createHash('sha256').update(t).digest('hex').slice(0, 16);
  const lastRev = t => {  // 修订记录表（| 日期 | 变更 | 动机 |）末行首列
    const rows = t.split('\n').filter(l => /^\|\s*\d{4}-\d{2}-\d{2}/.test(l));
    return rows.length ? rows[rows.length - 1].slice(0, 40).trim() : '';
  };
  console.log('\n-- 机器配置（~/.agents/Harness-Configuration/）--');
  const commonPath = join(MC_DIR, 'common.config.md');
  const mcFiles = existsSync(MC_DIR) ? readdirSync(MC_DIR).filter(e => e.endsWith('.config.md')).map(e => join(MC_DIR, e)) : [];
  const fleetActive = PROJECTS.length > 0;
  if (fleetActive && !mcFiles.length) {
    console.log('[FAIL] 在册项目非空而机器配置全缺（common/host 均无）——按安装 S5 或升级手册阶段 1 生成；快照可恢复：见 ~/.zcode/harness-config-state.json');
    drift++;
  }
  for (const f of Object.keys(state)) if (state[f]?.tracked && !existsSync(f)) {
    console.log(`[FAIL] 曾在册机器配置缺失：${f}（快照含全文，人工解码恢复——工具只提示不自动写回）`); drift++;
  }
  if (!mcFiles.length && !fleetActive) console.log('[INFO] 机器配置目录为空（未装机/首装前——正常）');
  for (const f of mcFiles) {
    const t = read(f) ?? ''; const h = hashOf(t); const rev = lastRev(t); const prev = state[f];
    const snap = { hash: h, rev, tracked: true, content: Buffer.from(t, 'utf8').toString('base64') };
    if (!prev) console.log(`[INIT]   ${relative(MC_DIR, f)} 首入快照`);
    else if (prev.hash !== h && prev.rev === rev) { console.log(`[WARN]   ${relative(MC_DIR, f)} 内容已改而修订记录末行未变——补记一行（| 日期 | 变更 | 动机 |）`); drift++; }
    state[f] = snap;
  }
  writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n');
  for (const P of PROJECTS) {
    console.log(`\n-- 项目盘点：${P}（只报告）--`);
    for (const rel of ['AGENTS.md', '.zcode/config.json', '.zcode/memory-project', 'harness.config.md', 'docs/specs', 'docs/tickets', 'docs/reviews']) {
      const ok = existsSync(join(P, rel));
      console.log(`${ok ? '[OK]  ' : '[MISS]'} ${rel}`);
      if (!ok && rel !== 'harness.config.md') drift++;          // harness.config.md 缺失单独判定（旧制项目预期中）
      if (!ok && rel === 'harness.config.md') drift++;          // v3 起必备——计漂移，判级见下
    }
    console.log(`${existsSync(join(P, 'docs/changes')) ? '[OK]  ' : '[INFO]'} docs/changes（瞬态：三段链消费后清空，缺失不计漂移）`);
    const ag = read(join(P, 'AGENTS.md'));
    if (ag !== null) {
      if (norm(ag) === tplAgents) console.log('[OK]   宪法与零参数模板逐字节恒等（LF+BOM 归一后）');
      else if (norm(ag).split('\n')[0] === tplAgents.split('\n')[0]) { console.log('[DRIFT] 宪法首行同源但正文与模板不一致——零参数制下任何差异=宪法漂移，人工对照'); drift++; }
      else { console.log('[MIGRATE] 宪法仍为旧制（span 渲染版）——按 spec 19 §6 阶段 2 升级（先建 harness.config.md 再 cp 新模板）'); }
    }
    const pc = parseCfg(join(P, 'harness.config.md'));
    if (pc === null) console.log('[MISS] harness.config.md 缺失或不可解析（v3 必备，schema 见 spec 19 §3.1——人工生成，agent 勿臆造）');
    else {
      const miss = ['schema', 'project_name'].filter(k => !(k in pc));
      if (miss.length) { console.log(`[FAIL] harness.config.md 缺必填键：${miss.join(', ')}（fail-loud，人工补齐）`); drift++; }
      else console.log(`[OK]   项目配置 schema 在位（project_name=${pc.project_name}）`);
      const mc = parseCfg(commonPath); const vr = mc?.vault_root;
      if (vr) {
        const vp = vr.replace(/^~(?=\/|\\|$)/, HOME);
        if (existsSync(vp)) console.log(`[OK]   vault_root 可达：${vp}`);
        else { console.log(`[WARN] vault_root 不存在：${vp}（三区尚未建立属允许态，报告提示）`); drift++; }
      }
    }
  }

  // 5) 机器锚点扫描（投产消费面 tripwire；本文件自排除；命中计入漂移由人判定）
  //    模式经 new RegExp 拼接构造——正则字面量本身含个人串，会随公开仓外流（08 教训）
  console.log('\n-- 机器锚点扫描（templates/**（除 dist）+ docs/07/16/17/18；只报告）--');
  const ANCHORS = [
    new RegExp('mark' + 'liu', 'i'),
    /\/c\/users/i,
    new RegExp('c:/for' + 'ex', 'i'),
    new RegExp('c:\\\\for' + 'ex', 'i'),
    new RegExp('zcode' + '_t1', 'i'),
  ];
  const scanFiles = [];
  const walk = d => {
    for (const e of readdirSync(d)) {
      const f = join(d, e);
      if (statSync(f).isDirectory()) { if (e !== 'dist' && e !== 'node_modules') walk(f); }
      else if (f !== SELF) scanFiles.push(f);
    }
  };
  walk(join(repo, 'templates'));
  for (const d of ['docs/07-migration-playbook.md', 'docs/16-host-agnostic-installer.md', 'docs/17-agent-assisted-install.md', 'docs/18-host-adapters.md'])
    scanFiles.push(join(repo, d));
  let anchors = 0;
  for (const f of scanFiles) {
    readFileSync(f, 'utf8').split(/\r?\n/).forEach((ln, i) => {
      if (ANCHORS.some(re => re.test(ln))) {
        anchors++;
        console.log(`[ANCHOR] ${relative(repo, f)}:${i + 1}: ${ln.trim().slice(0, 110)}`);
      }
    });
  }
  if (anchors) { drift += anchors; console.log(`共 ${anchors} 处候选——逐条人工判定（历史示例合法提及可豁免）`); }
  else console.log('[OK]   消费面零机器锚点');

  // 尾声
  if (apply && rolesOrModelsChanged)
    console.log('\n⚠️ 角色/路由表已更新：node ~/.zcode/tools/generate-role-variants.mjs 重铸变体，然后新开会话生效（C1 快照）。');
  if (apply && applied) console.log(`已同步 ${applied} 项。`);
  console.log(drift === 0
    ? '\n✔ 全部一致（自动集 + hooks 执行位 + 注册 + 宪法恒等 + 配置校验 + 锚点扫描）'
    : `\n✘ 待处理 ${drift} 项${apply ? '（剩余均为人工项：hooks 执行位 / 注册 / 项目结构 / 配置 / 锚点）' : '（--apply 可同步自动集部分）'}`);
  process.exit(drift === 0 ? 0 : 1);
}

// main 守卫：只有作为入口直接运行（node sync-harness.mjs [--apply]）时才分发；被 import 时零副作用
const isMain = (() => {
  try { return process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; }
  catch { return false; }
})();
if (isMain) await main();
