# Project Startup Template

Use this template when a project should adopt the engineering strategy from the beginning, or when an existing project needs to be normalized into the same structure.

## 1. Goal

Bootstrap a project so that:

1. the plan structure is stable
2. the execution contract is explicit
3. the acceptance and handoff evidence has a fixed home
4. schedule view and long-form documentation are separated
5. prototype images, source files, design basis, and review status have a fixed versioned home
6. document categories and naming stay consistent across projects

## 1A. Mother-model alignment

When a project adopts this strategy, align the working conventions to the same 12 mother strategies used by the canonical engineering strategy:

1. `本地文档治理`
2. `远端协作与工程跟踪治理（Tracker）`
3. `WBS 与计划治理`
4. `任务执行约定治理`
5. `状态机与关闭门`
6. `主目录与隔离工作区治理（Worktree）`
7. `事实源判定与同步治理`
8. `验证、验收与证据治理`
9. `会话交接与多轮协同`
10. `架构治理`
11. `改动边界与兼容风险`
12. `版本发布与对外交付`

Default rule:

1. sections `1-9` are expected to fit the standard six-part governance skeleton
2. `10-12` may use dedicated section structures when that produces cleaner guidance

## 2. Startup outputs

Create or align the following outputs under the project-local doc root.

### 2.1 Root stable docs

1. `README.md`
   - active WBS node
   - reading order
   - collaboration rules
   - roadmap location
2. `00-本地工程策略映射.md`
   - local doc root decision
   - documentation-governance basis
   - standard-boundary statement
   - tracker URL or tool location
   - issue contract policy
   - project-specific constraints
3. `01_需求分析/00-工程总体分析.md`
   - current structure
   - module decomposition
   - current gaps and risks

### 2.2 Numbered document taxonomy

Create or align:

1. `01_需求分析/`
2. `02_设计说明/`
3. `03_规范与流程/`
4. `04_研制计划/`
5. `05_节点合同/`
6. `06_测试文档/`
7. `07_过程文档/`

These are 七个核心文档域. Add `08_原型与附图/` only as a 可选视觉扩展 when prototypes, effect images, screenshots, diagrams, or other visual evidence are in scope.

Rules:

1. `02_设计说明/` stores design正文 directly by default; do not create a subdirectory when a theme has only one file.
2. `03_规范与流程/` stores shared specs, key flows, and mapping docs that cannot be reduced to a single node.
3. `04_研制计划/` stores WBS node docs flatly; one node keeps one file.
4. `04_研制计划/` files use: `NN-WBS-节点编号-主题-研制计划.md`.
5. `05_节点合同/` stores single-node execution contracts when the project adopts local node contracts.
6. `05_节点合同/` files use: `NN(.NN)-节点编号-主题-节点合同.md`.
7. If a category needs second-level folders, those folders also use stable numeric prefixes.
8. For Chinese-reading teams, new stable doc titles and major headings should default to Chinese-first wording.
9. If a title must contain an English technical term, acronym, or product word, add the Chinese counterpart in the same title or main heading at least once.
10. When the visual extension is enabled, current formal prototypes and effect images default to `08_原型与附图/`, not to `03_规范与流程/`.
11. If an existing project deliberately keeps prototypes under another path such as `03_规范与流程/04_原型与附图/`, record that exception in `00-本地工程策略映射.md`.

### 2.2A Documentation-governance basis

Every project that adopts this strategy must record its documentation-governance basis in `00-本地工程策略映射.md`.

At minimum, write:

1. which standard-control families inform the project
   - possible families include software lifecycle, documentation, project management, requirements, testing, and software design controls
   - when citing a specific standard such as `ISO/IEC/IEEE 12207`, `15289`, `16326`, `29148`, `29119`, or `IEEE 1016`, record the actual adopted edition and the mapped clauses or controls
2. whether the local doc root is:
   - the project's R&D-layer formal doc root
   - or a direct standard-delivery package
3. whether the project also maintains a standard-projection layer
   - for example an industry, customer, or defense-delivery projection layer
4. which local extension doc classes are enabled
   - for example `05_节点合同/`, `06_测试文档/01_验收大纲/`, `06_测试文档/02_验收入口/`, `08_原型与附图/`
5. why each local extension exists
   - explain the responsibility gap it fills instead of leaving the reason implicit
6. where formal prototypes, effect images, original source images, and historical prototype reviews are stored

Rules:

1. The seven-core-domain local taxonomy is `standard-informed`, not automatically standard-compatible or conformant. Claim compatibility or conformance only when the project retains edition-specific clause/control mapping and evidence.
2. If a project needs a more formal customer-facing or standard-facing package later, create a projection layer on top of the local formal doc root instead of deforming the local engineering taxonomy first.

### 2.3 Required second-level directories

Create or align:

1. `06_测试文档/01_验收大纲/`
2. `06_测试文档/02_验收入口/`
3. `06_测试文档/02_验收入口/99_历史归档/`
4. `06_测试文档/03_机测记录/`
5. `06_测试文档/04_人测记录/`
6. `06_测试文档/05_验收结论/`
7. `07_过程文档/01_会话交接/`
8. `07_过程文档/02_历史计划/`
9. `07_过程文档/05_历史原型与评审记录/` (only when the visual extension is enabled)
10. `08_原型与附图/` (only when the visual extension is enabled)

Optional:

1. `03_规范与流程/01_数据规范/`
2. `03_规范与流程/02_关键流程/`
3. `03_规范与流程/03_设计实现映射/`
4. `07_过程文档/03_验收意见处理/`

### 2.4 Prototype package bootstrap

When the project needs UI prototypes, effect images, page screenshots, Canvas mockups, or design images for user review, create versioned prototype packages under the formal prototype root.

Default current root:

`08_原型与附图/`

Default history root:

`07_过程文档/05_历史原型与评审记录/`

Each prototype version uses:

`YYYY-MM-DD-HHMMSS-<project-or-scope>-<prototype-theme>-vN/`

Each version package must contain:

1. `README.md`
   - image-text review entry
   - target artboard size and screenshot viewport
   - design basis for every image
   - review status
   - allowed and unacceptable deviations
   - regeneration commands
2. `source/`
   - editable HTML / CSS / JS / scripts / configuration or other reproducible source files
3. rendered review images in the package root
4. `original/` or `source/original/` when user-provided images, PDFs, upstream screenshots, or other raw materials exist
5. `REVIEW_RESPONSE.md` when the version is a response to review feedback

Do not ask the user to review image-only prototypes without a README design basis.

Default artboard rule:

1. full desktop page prototypes use a `1920 x 1080` `16:9` artboard unless the project records a different target device or container
2. screenshots must be captured at the declared artboard size
3. if a prototype uses Canvas, floating layouts, drawers, bottom rails, or relationship maps, reserve layout space for fixed panels and record the canvas safe area
4. before review, inspect the actual screenshot for overlap, clipping, wrong aspect ratio, text overflow, and hidden main objects; file dimensions alone are not enough

## 3. Tracker bootstrap

If the project has staged delivery, multiple contributors, or parallel tracks, create a tracker early.

Recommended tracker fields:

1. `Status`
2. `Phase`
3. `Contributes To`
4. `Work Type`
5. `Start Date`
6. `Target Date`

Before mutating remote tracker schema, decide:

1. whether GitHub Project, GitLab, or an equivalent remote board is the formal tracker layer for this project
2. whether the user allows remote-tool use for this project
3. whether the user allows schema changes such as new fields, status options, or views

If any of those answers is no or still unknown, keep detailed execution state in local execution contracts until approval is explicit.

WBS hierarchy authority:

1. name the hierarchy fact source in `00-本地工程策略映射.md`
2. if an adopted hierarchical task system exists, use its controlled parent-child relation
3. otherwise name a local WBS document or equivalent formal task graph as the hierarchy source
4. treat board, roadmap, spreadsheet, and status views as projections unless their hierarchy is explicitly adopted
5. GitHub Issues and sub-issues are one implementation, not a universal prerequisite

Tracker responsibility:

1. schedule
2. roadmap
3. status
4. WBS visibility

Tracker should not hold:

1. long design derivation
2. full acceptance scripts
3. self-test logs
4. handoff detail

## 4. Execution contract bootstrap

Each executable task should follow this minimum structure:

```md
工作目标：
- ...

工作内容：
- ...

潜在难点：
- ...

Depends On：
- ...

成果物：
- ...

验收方法：
- ...

当前状态：
- ...

上级节点：
- ...
```

## 5. WBS bootstrap rules

1. Use WBS tree decomposition as the stable plan axis.
2. Name stable plan files by WBS node, not by temporary labels.
3. Use milestones such as `M1 / M2 / M3` as validation gates, not as the top-level decomposition axis.
4. Record the active node in the plan README and tracker.

## 6. Collaboration bootstrap rules

### 6.1 Dual-gate model

Separate:

1. `研发推进门`
2. `阶段关闭门`

Meaning:

1. development can continue on low-coupling preparation
2. phase close still requires explicit human acceptance

### 6.2 Prep / Core

Classify downstream work as:

1. `Prep`
   - low-coupling preparation
2. `Core`
   - formal implementation depending on stable upstream output

If upstream is still `待人工验收`:

1. `Prep` may continue
2. `Core` should not be treated as formally started

### 6.3 Status layering

Tracker may use coarse status.

Execution contracts should use finer states such as:

1. `待开发`
2. `开发中`
3. `已自测`
4. `待人工验收`
5. `已验收`
6. `阻塞中`

If remote schema changes are allowed, prefer:

1. a coarse `Status` field for schedule and roadmap readability
2. a separate `Execution Status` or `当前状态` field for the fine-grained execution states above

Only use a single six-state `Status` model when:

1. the user explicitly wants a single-field model
2. the tool cannot support two status-like fields cleanly
3. the existing board already depends on that model and migration cost is not justified

### 6.4 Shared path convention

In adopted collaboration surfaces (for example GitHub, GitLab, Jira, or an equivalent system), use repository-relative paths by default.

Examples:

1. `DOC/CODEX_DOC/04_研制计划/01-WBS-0-<project>-研发总纲-研制计划.md`
2. `src/server/routes.js`

If collaborators need clickable links, add repository URLs:

1. `https://github.com/<owner>/<repo>/blob/<branch>/DOC/...`

Do not place workstation absolute paths such as `/home/...` in shared tracker artifacts.

## 7. Acceptance bootstrap

Select an evidence profile for each change:

1. `L0` editorial-only: targeted diff and relevant format/link check; no standalone machine-test, acceptance, or handoff package by default
2. `L1` low-risk local change: focused static/test evidence recorded in the active task or commit; standalone records only when project policy requires them
3. `L2` user-reviewable executable slice: machine-test evidence plus a concrete acceptance method; handoff at a material session boundary
4. `L3` phase close, integration, deployment, or release: full applicable evidence chain, human acceptance, and status synchronization

For UI/page work backed by an approved prototype, `L2` or `L3` evidence includes prototype-to-runtime screenshot comparison.

Acceptance assets should use mixed naming:

1. machine-test / human-test / acceptance conclusion files keep timestamp-first naming
2. the current active root entry file is `00-验收主入口.md`
3. current active executable docs use node-first `*-验收方法.md` naming
4. archived acceptance entry or method files may keep timestamp-first naming or preserved legacy naming

Recommended patterns:

1. `YYYY-MM-DD-HHMMSS-主题-机测记录.md`
2. `00-验收主入口.md`
3. `<WBS编码>-<主题>-验收方法.md`
4. `SETTING-<范围名>-验收方法.md`
6. `YYYY-MM-DD-HHMMSS-主题-人测记录.md`
7. `YYYY-MM-DD-HHMMSS-主题-验收结论.md`

Rules:

1. treat `02_验收入口/` as the acceptance access layer; the executable, annotatable doc for the current round is `验收方法`
2. an explicit authorized user statement in chat, an adopted tracker, or a formal document may be an acceptance event; normalize its source, time, scope, revision/artifact identity, and result without fabricating annotations
3. do not create extra current package-entry layers by default; the root-level current files are `00-验收主入口.md` plus `*-验收方法.md`
4. move replaced or closed entry rounds into `99_历史归档/`
5. preserve legacy directory shapes inside `99_历史归档/` only when that helps historical backtracking
6. if an implementation is backed by UI prototypes or effect images, the acceptance method must require source prototype screenshot, real runtime screenshot, and a written comparison conclusion
7. automated tests, builds, route availability, or verbal visual judgment cannot replace prototype-to-runtime screenshot comparison for prototype-backed pages
8. if the current round creates or revises prototypes, the machine-test and handoff records must cite the prototype package README, source files, rendered images, and current review status
9. if the current round creates or revises full-page desktop prototypes, the machine-test record must confirm the declared artboard size, actual screenshot dimensions, and visual self-check result

## 8. First-session bootstrap checklist

When adopting this template in a new project, perform this order:

1. inspect repo structure and current worktree
2. choose or create local doc root
3. create the seven-core-domain numbered directory skeleton
4. write the repository-root Codex/session startup guide, such as `CODEX_START_HERE.md`, when repeated Codex sessions or worktrees are expected
5. write `README.md`
6. write `00-本地工程策略映射.md`
7. write `01_需求分析/00-工程总体分析.md`
8. write the initial `04_研制计划/` node docs
9. seed the initial `05_节点合同/` node contracts when the project uses local node contracts
10. create test and process subdirectories under `06_测试文档/` and `07_过程文档/`
11. create `08_原型与附图/` and the historical prototype review directory if UI or visual review is in scope
12. create tracker if needed
13. link tracker and local docs together

## 9. Retrofit rule for existing projects

If the project already contains docs or task structures:

1. do not duplicate equivalent docs
2. normalize names and responsibilities gradually
3. flatten single-file topic directories when they add no classification value
4. archive obsolete detailed plans into `07_过程文档/02_历史计划/` instead of deleting history blindly
5. prefer alignment over large one-shot rewrites
