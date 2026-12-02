# Harness Engineering

English | [中文](README.zh.md)

**Agent = Model + Harness.** Models churn every quarter; your engineering standards shouldn't. Harness Engineering turns "good code" from a property of the model into a property of the system: a versioned, measurable, self-improving harness around any AI coding agent.

This repository is a host-agnostic harness specification + installer toolkit: a six-role agent pipeline (planner → developer → code-reviewer → qa-tester → red-teamer → archiver), physical write-isolation guardrails, three-layer memory (basic-memory / hindsight / Obsidian), an executable audit spec, and a three-phase installer (detect → install → adapt) that an AI agent can drive end-to-end. A human handles elevation, GUI installs, credentials, and decisions.

> **Core philosophy: humans steer, agents execute.**

> Validated in a real pilot: 6 tickets end-to-end, 0 implementation defects found in QA, red-team hits with zero overlap vs. review+QA, independent harness audit baseline 93/100 (A).

---

## Why Harness Engineering?

AI coding works great for an individual. It breaks the moment a team, a second machine, or a new quarter enters the picture:

- Everyone maintains their own prompts and project rules; nothing is inherited, nothing is auditable. When a person leaves, their "AI experience" leaves with them.
- Quality is whatever the model happens to produce that day. Model upgrades silently change behavior, and no gate defines what counts as done.
- The same trap repeats: chat transcripts become the documentation, "looks right" becomes the review, and the loudest prompt wins.

Harness Engineering's answer, echoing OpenAI's agent-first field report (see [References](#references)), is to treat the AI as an engineering unit that rules can constrain and measurement can improve. Wrap it in a harness you own:

- you can't control the model, but you can control the harness;
- rules, skills and tool access live in a versioned repo, not in someone's chat window;
- every change flows Spec → Code → Review → QA → adversarial check → human merge → Archive, with evidence on disk.

## What is Harness Engineering?

The harness is the engineering layer between an LLM and productive, governable coding work. Six pillars:

| Pillar | What it governs here |
|---|---|
| Context | Index-style constitution (AGENTS.md ≤100 lines), spec-first docs tree (`specs/tickets/reviews/changes`) |
| Tools | Three-layer capability stack: Rules → Skills → MCP; per-role tool allowlists (reviewer read-only, planner no-Write) |
| Orchestration | Six-role pipeline with model routing and rerun variants for repair rounds |
| Memory | Team memory (basic-memory, git-tracked) · individual memory (hindsight) · human knowledge base (Obsidian) |
| Evaluation | L1–L4 quality gates, metrics ledger, `harness-audit` 7-dimension executable spec |
| Guardrails | Physical write-isolation hooks, main-branch direct-commit whitelist, human-only constitution |

Work flows through Plan → Code → Deliver → Archive (+ knowledge retention). The "+1" Archive phase is where process assets become searchable team knowledge.

## How to do it

Six roles, one ticket, from spec to archive (full detail in [`docs/02`](docs/02-team-core.md)):

[![Six-role pipeline](docs/diagrams/pipeline-light.png)](https://pages.20081005.xyz/pipeline.html)

The animated diagram is [live-hosted here](https://pages.20081005.xyz/pipeline.html); click the image above to open it. It plays a live trace of one ticket's journey through all six roles, with Light/Dark toggle, pan/zoom, search, and guided chapters. The same self-contained files ship in this repo under [`docs/diagrams/`](docs/diagrams/) if you prefer to open them locally.

Core disciplines:

1. **Spec before code.** No ticket, no worktree. Spec gaps flow through a three-stage `changes/` chain and are folded back by the planner (r1→rN).
2. **Physical isolation.** Developer work happens in one worktree per ticket; a PreToolUse hook blocks writes to the main checkout outside whitelisted doc paths (`exit 2`). The constitution (AGENTS.md) is human-only by design.
3. **Adversarial gate.** Before merge, a red-teamer attacks what review+QA both missed (boundaries, concurrency, data, failure cascades, hidden assumptions, security, performance), graded full/fast/skip per ticket; the report carries a machine-checkable finding evidence block.
4. **Repair routing.** From attempt ≥2, rerun variants dispatch with a stronger pinned model; >4 attempts escalate to a human.
5. **Archive as a first-class phase.** Every ticket ends with consolidated memory, an Obsidian knowledge draft, metrics (including ±lines), and branch cleanup, all feeding the next ticket.
6. **Evidence contracts.** Every passing gate report carries a verdict identity block (main tip, candidate head and content digests at generation time). Before merge, `pre-merge-check` diagnoses each report's freshness: `STALE` must be regenerated, `UNVERIFIABLE` stops the chain for a human — neither counts as a pass.

### Getting started

The full install fits in one sentence. Open an AI coding agent session (ZCode, Claude Code, Kimi Code, or any host with file and terminal access) in any directory, and paste:

```text
Install Harness Engineering for me: clone https://github.com/wwplay1978/Harness-Engineering.git into the standard user-domain location ~/.agents/Harness-Engineering (create the directory if needed; if that location already holds an older clone, update it first with git -C ~/.agents/Harness-Engineering pull --ff-only; on Windows expand to %USERPROFILE%\.agents\Harness-Engineering — the spec repo is maintained as a single copy shared by all AI agents on this machine; if git is missing, install git first, or download and extract the ZIP via the GitHub page's Code → Download ZIP button into that location instead), then ask me for the target project path (I will answer with the project's absolute path, or "none yet — install global components only"), and formally start the installation from S0, strictly following the kickoff prompt in docs/17-agent-assisted-install.md inside the cloned repo (§3; REPO = ~/.agents/Harness-Engineering, target project = my answer). Division of labor and safety rules are governed by that document.
```

The agent clones this repo into the standard user-domain location `~/.agents/Harness-Engineering` (one copy shared by all AI agents on the machine, alongside `~/.agents/skills`), asks for your target project, then drives the whole install ([`docs/17`](docs/17-agent-assisted-install.md)), including rendering the project constitution AGENTS.md from a short Q&A with sensible defaults. You handle elevation, GUI installs, credentials, and decisions.

For the agent-driven install, first do the 10–20 min human prep ([`docs/17 §2.5`](docs/17-agent-assisted-install.md): optionally pre-install basics and get credentials; the repo clone itself is agent-runnable into the standard location), then paste the full kickoff prompt ([`docs/17 §3`](docs/17-agent-assisted-install.md)) in any directory. The prompt has had zero placeholders since 2026-09-08: REPO defaults to the standard location, and the target project is asked at kickoff.

Manual path: environment probe → parameterized installers → adaptation, per [`docs/16`](docs/16-host-agnostic-installer.md) and [`docs/07`](docs/07-migration-playbook.md):

```bash
git clone https://github.com/wwplay1978/Harness-Engineering.git ~/.agents/Harness-Engineering
node templates/installer/check-env.mjs          # read-only probe: profile + adaptation plan
templates/installer/install-hindsight-service.cmd --rehearse   # dry-run before any real install
```

## v3 upgrade note (2026-09-10): config center + zero-parameter constitution + autonomous merge

What changed: all per-project and per-machine parameters moved out of the AGENTS.md constitution into a cascading config center (machine-level `~/.agents/Harness-Configuration/` = shared `common.config.md` + per-host `<host>.config.md`; project-level `harness.config.md` at project root) ([`docs/19`](docs/19-constitution-config-split.md)). The constitution is now zero-parameter and byte-identical across all projects and hosts: installed by plain copy, drift-checked byte-for-byte by `sync-harness`. Zone defaults are unified to `50-Projects / 60-Knowledge / 70-Workspace` with agent segment `10-<AGENT>`.

The merge gate was revised (user-ratified): quality gates green means auto-merge with trace (`pre-merge-check.mjs` assertions + an `auto-merge: gates green` footnote); any red goes to a human ([`docs/20`](docs/20-autonomous-merge.md)). A spec-level red-team gate now runs between planner and development, with the planner working staged A→B→C: spec + red-team grading (A), P0/P1 closure with disputed findings kept blocked for human adjudication (B), tickets only after human final confirmation (C). The archiver fires on both auto-merge and human merges. Amendment 2026-09-14 (D6): the constitution template gained a parallel-memory prohibition. Memory flows only through the three sanctioned channels (git/basic-memory · hindsight · Obsidian); private per-agent memory trees are banned in harness-governed projects.

Upgrading an existing clone: `git pull`, then per installed project freeze in-flight tickets; create the machine config and vault zones (pure additions); extract params from the old rendered AGENTS.md into `harness.config.md`; replace AGENTS.md with the zero-parameter template; finally run `sync-harness.mjs --apply` to recast role files. Order matters: the constitution is the first reader of config, the roles are the last.

## 2026-09-28 note: host-agnostic identity + memory-system analysis (doc 21)

Identity clarified after an adversarial review: this harness is host-agnostic by design — **ZCode is the first fully verified host, not the core of the system**; the five other host adapters (claude-code / kimi-code / codex / opencode / pi-agent) are produced but not yet install-verified ([`docs/16`](docs/16-host-agnostic-installer.md), [`docs/18`](docs/18-host-adapters.md)). New [`docs/21`](docs/21-memory-system-analysis.md) analyzes how the mechanism manages memory across three classes — long-term / short-term / parameter memory × extraction, management, storage, retrieval — with a per-host memory-surface matrix and a two-dimensional classification (statement target × maturity) for telling mechanism-layer rules from host adapters and per-machine instances; ZCode's built-in project memory is explicitly reclassified as a host-additive layer, not a mechanism component.

Also in this sync: docs/16 §4 degradation matrix restated for v3 (component loss never edits the constitution body — degradation lands in the assembly layer); install-entry scope banners in docs/07 and docs/17; docs/00 gains document identity classes and docs/19–20 are marked implemented; role-card hardening (planner Write ban, planner/red-teamer credential-read prohibition); the missed pre-merge-check six-fix publication plus its sync-managed consumption-identity entry; and templates layering — models.config.json now splits host-agnostic `routing` from per-host `model_bindings` (zcode registered first), while inject-memory.mjs is explicitly labeled host-bound with its behavior contract kept at the mechanism layer (doc 21 §0.3).

## 2026-12 note: evidence contracts + fail-closed merge gate + two-repo separation

Release rounds r11–r15 turn "pass" from a word in a report into a machine-verifiable fact ([`docs/20`](docs/20-autonomous-merge.md)):

- **Verdict identity and freshness.** Passing reports from code-review, tests-review, QA and red-team carry a `verdict-identity/v1` identity block recording the main tip, candidate head and content digests at generation time. `pre-merge-check` diagnoses every report before merge: only `FRESH` proceeds; `STALE-*` must be regenerated; `UNVERIFIABLE-*` stops the chain for a human; `FRESH-FEATURE-SNAPSHOT` requires a merge-result verdict first. The identity CLI is `templates/tools/verdict-identity.mjs`: `static` for review reports, `begin`/`end` bracketing QA and red-team runs.
- **Red-team finding evidence contract.** Spec-gate and merge-gate red-team reports carry a finding evidence block, and pre-merge machine-checks it (level declaration, artifact binding, shape and statistics). All four failure classes and any checker exception resolve to `UNVERIFIABLE` with a non-zero exit — insufficient evidence is neither a pass nor a finding.
- **Fail-closed gate D.** The upstream-dependency check distinguishes "not merged" from "the check itself failed"; any Git run error is a red gate, never downgraded to a pass.
- **Two-repo separation.** The Harness spec repo and the consumer project repo are separate: `pre-merge-check` resolves and pins the tools it executes from the machine config `harness_repo` (a mismatch is unverifiable). The eight-file runtime set (pre-merge, five sibling modules, the B3 detector and the identity CLI) is released there atomically by `sync-harness.mjs`; a missing or invalid machine config refuses the release instead of falling back to a default path.
- **Shared specs.** When one spec is split into several tickets, the ticket slug differs from the spec filename: `pre-merge-check.mjs <project-root> <ticket-slug> --spec=docs/specs/<spec>.md` and `verdict-identity.mjs begin … --spec=<path>`; without `--spec` nothing changes. Static verdict freshness is anchored at the dispatch-time candidate head, so a snapshot committed to the candidate branch still reads `FRESH`.
- Unchanged: `p0-claim-triage` stays disabled, and the controlled-distribution ticket for the two contracts (T16) has not been run.

## Architecture & design highlights

[![System architecture](docs/diagrams/architecture-light.png)](https://pages.20081005.xyz/architecture.html)

Interactive version: [live-hosted here](https://pages.20081005.xyz/architecture.html). It covers the human contract, host layer, six-role pipeline, physical write isolation, four-layer memory, and the spec feedback loop, with theme toggle, focus/search, and guided chapters.

```
Harness-Engineering/
├── docs/        reusable spec layer (concepts, six roles, memory, eval, guardrails,
│                host adapters, constitution–config split, autonomous merge,
│                migration playbook, toolchain portability, host-agnostic installer,
│                agent-assisted install) — docs/06/08–14 are internal engineering
│                archives and intentionally not published
├── templates/
│   ├── agents/            6 role files (+3 rerun variants generated by tooling)
│   ├── adapters/          ready-to-use packages for the 5 adapted hosts (docs/18)
│   ├── hooks/             guard / inject-memory / report-worktrees (payload-dual-read)
│   ├── installer/         check-env probe · parameterized NSSM service installer
│   │                      (v5, --rehearse) · pg0 junction fix (v3)
│   ├── tools/             sync-harness v2 distributor (byte-identity + config
│   │                      schema) · pre-merge-check merge gate (assertions +
│   │                      report machine checks + verdict freshness) ·
│   │                      verdict-identity CLI · red-team report modules ·
│   │                      role-variant generator
│   ├── skills/            harness-audit executable spec
│   ├── AGENTS-template.md zero-parameter constitution skeleton (incl. commit whitelist)
│   ├── harness-*-template.md  cascading config center templates (machine-level
│   │                      common/host + project-level harness.config.md)
│   ├── models.config.json per-role model routing table
│   └── *.json             user-level hooks template · project MCP template
```

Design decisions worth stealing:

- **Host-agnostic by contract.** The governance core is conventions + artifacts (constitution, role discipline, docs tree, git flow); any agent host providing dispatch, subagents, blocking hooks, MCP and skills can carry it. ZCode is the first fully validated adapter. The mainstream hosts (Claude Code, Kimi Code, Codex, OpenCode, Pi Agent) follow a documented 4-step adaptation discipline ([`docs/16 §2`](docs/16-host-agnostic-installer.md)); ready-to-use adapter packages for all five ship in [`templates/adapters/`](templates/adapters/) ([`docs/18`](docs/18-host-adapters.md)), with on-machine installation checks left as the first-install step.
- **Single source of truth + one-command distribution.** `templates/` is canonical; `sync-harness.mjs --apply` deploys to the user domain and reports drift (it deliberately never writes the executed hook copies; an AI must not be able to swap the running guard). The merge gate's eight-file runtime set is released atomically into the location named by the machine config `harness_repo`.
- **Graceful degradation.** Every component is optional with a documented workflow adaptation: full / core-plus / minimal profiles; the probe classifies your machine and emits an `adaptation-plan.md`.
- **Security rails baked in.** API keys never touch disk or agent transcripts; elevated scripts require a `--rehearse` dry-run first; hooks registration stays in human hands; the constitution (AGENTS.md) is agent-rendered exactly once at install via a Q&A with defaults (human reviews the rendered file before it is committed) and human-only afterwards; installer outputs auto-redirect out of git work trees.
- **Ops-hardened on Windows.** ASCII-only batch files (ANSI codepage quirk), `chcp 65001` for non-ASCII usernames, UTF-8 service env (GBK crash lesson), process-name-whitelist kills, model `config.json` sentinels.

## How this compares

Several strong frameworks already live in the "agent harness / spec-driven development" space. Facts below come from each project's official README/docs and the GitHub API, checked 2026-09; star counts are approximate. "—" means "not documented in that project's README/docs as of the check".

| | This repo | [spec-kit](https://github.com/github/spec-kit) | [BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD) | [GSD](https://github.com/open-gsd/gsd-core) | [SuperClaude](https://github.com/SuperClaude-Org/SuperClaude_Framework) | [Task Master](https://github.com/eyaltoledano/claude-task-master) |
|---|---|---|---|---|---|---|
| Positioning | harness spec + installer toolkit | spec-driven development toolkit | agentic agile framework | lightweight spec-driven system | Claude Code enhancement | AI task management |
| Host scope | host-agnostic; 5 adapter packages; ZCode fully validated | 30+ agents | skills-based, multi-host | multi-runtime (9+ hosts) | Claude Code only (+ sibling ports) | MCP + CLI, many IDEs |
| Enforcement | physical: blocking hooks (`exit 2`), human-only constitution | prompt-only | prompt-only | prompt-only | prompt-only | — |
| Adversarial gate | red-teamer, 7 attack surfaces, full/fast/skip per ticket | — | — | — | — | — |
| Archive phase | archiver role, 7-step SOP, knowledge flywheel | — | retros (separate module) | partial (ship phase) | — | — |
| Memory | 3 layers: basic-memory · hindsight · Obsidian | — | artifact-based durable context | STATE.md / CONTEXT.md files | built-in multi-layer | — |
| Audit & metrics | 100-point executable audit + per-ticket metrics ledger | — | — | — | — | complexity report only |
| ≈ stars | young | ~134k | ~53k | ~9k (legacy repo ~65k) | ~24k | ~28k (slowing since 2026-04) |

Where others genuinely win:

- **Community & adoption.** spec-kit and BMAD have orders of magnitude more users and cross-team battle-testing. This repo's evidence is one real pilot (6 tickets, 0 implementation defects in QA) plus an independent 93/100 audit baseline.
- **Onboarding ergonomics.** An `npx`-style installer and polished CLI beat a spec + templates repo that assumes install discipline. Our one-sentence agent-assisted install helps, but the entry cost is real.
- **Host verification.** Only ZCode is fully on-machine verified today; the other five adapters ship as ready packages with on-machine checks deliberately left as the first install step.
- **Platform breadth.** Ops hardening is Windows-first (NSSM, codepage, service lessons); Unix equivalents are less exercised.
- **Language.** Full docs are Chinese; this English README is a partial mirror, not a complete translation.

Choose by need: for planning discipline with a huge community, spec-kit; for a full agile process, BMAD; for Claude Code superpowers, SuperClaude; for task graphs, Task Master. What this repo adds on top: enforcement that is physical rather than advisory, an adversarial gate before merge, archive as a first-class knowledge flywheel, and a measurable audit loop, all host-agnostic by contract.

## Measurement & continuous improvement

- **Effectiveness statistics system** (`docs/22` + `templates/stats/` + `harness-stats.mjs`): dual-source collection (dispatch metrics + per-host native adapters) into a local event store; M1–M4 indicator layers, a versioned attempt classifier (frozen dictionary + acceptance gates + held-out protocol), and `report`/`verify` consumers — every number reproducible from the store.
- **Metrics ledger per ticket** (`docs/04`): attempts, review rounds, QA rounds, QA defects, first-pass rate, test count, ±lines, recorded by the archiver and reviewed on a rolling cadence.
- **`harness-audit`**: an executable 7-dimension, 100-point audit spec (constitution quality, rules & enforcement, skills layering, tools, SDD process, engineering gates, memory & archive) producing S/A/B/C/D with P0–P3 remediation, run quarterly and after major spec changes. Pilot baseline: 93/A.
- **Quality gates that bite**: first-pass ≠ 100% in early tickets is healthy. It means reviewer/QA gates catch real issues; severity trends should decay over time (P1 → P2/P3 in the pilot).
- **Feedback loops**: spec-gap `changes/` chain (same-day upgrades), audit findings back-fed into specs, adversarial-review overlap-rate tracking (pilot: red-team hits had zero overlap with review+QA).
- **Knowledge flywheel**: ticket → workspace draft (instantly searchable via vault→bank reconcile) → human curation into the final zone → next ticket's recall. The three memory layers close the loop.

## References

- [Harness Engineering: Leveraging Codex in an Agent-First World](https://openai.com/index/harness-engineering/) (OpenAI) — the agent-first field report: a five-month experiment where humans worked as harness engineers and the agent wrote the code
- [hindsight (vectorize.io)](https://github.com/vectorize-io/hindsight) · [basic-memory](https://github.com/basicmachines-co/basic-memory) · [git-worktree-runner](https://github.com/coderabbitai/git-worktree-runner) — key open-source components

## License

[MIT](LICENSE)
