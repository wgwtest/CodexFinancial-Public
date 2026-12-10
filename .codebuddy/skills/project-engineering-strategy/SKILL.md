---
name: project-engineering-strategy
description: Use when a software project needs durable cross-session governance for formal documents, WBS or tracker coordination, worktree delivery boundaries, evidence and acceptance states, handoffs, or architecture and design-document control.
---

# Project Engineering Strategy

Use this skill as a governance router for long-lived engineering work. Keep the
project's formal facts in project-local documents and adopted task systems; do
not turn this file into a second copy of every standard.

## Authority and precedence

Apply rules in this order:

1. Host, system, safety, privacy, and permission rules.
2. The user's explicit instruction, within the authority actually granted.
3. The project's local strategy mapping, repository instructions, and adopted
   delivery policy.
4. [`references/ENGINEERING_WORK_STRATEGY.md`](references/ENGINEERING_WORK_STRATEGY.md)
   for cross-domain invariants.
5. The specialized reference for its own domain.
6. Startup templates and examples, which are derived guidance rather than an
   independent authority.

When two same-level rules conflict, prefer the narrower, more recent, and more
explicit rule. Record a material unresolved conflict instead of silently
choosing whichever rule is more convenient.

Visibility is not permission. A public repository, writable remote, existing
credential, prior push, or successful acceptance does not authorize a new
remote mutation. 验收不授予远端变更权限. Edit locally within scope; commit only
when explicitly requested or when a current project-local standing policy
grants that authority. Push, PR, release, tracker mutation, deployment, and
external messages require explicit or standing authorization.

## Start each task

Before changing files:

1. Inspect the actual repository, branch, worktree, status, and relevant local
   instructions. Preserve unrelated user work.
2. Locate the project mapping, current plan or WBS node, latest handoff, active
   acceptance entry, and recent evidence when they exist.
3. State the goal, non-goals, intended outputs, source of truth, and validation
   method at the smallest useful scale.
4. Select an evidence level:

   - `L0` — editorial-only change such as a typo, formatting correction, or
     link repair. Use a targeted diff plus the relevant format/link check.
   - `L1` — low-risk local documentation or code change. Run focused static or
     automated checks and record the result in the active task or commit.
   - `L2` — user-reviewable executable slice. Provide machine evidence and a
     concrete human acceptance method; create a handoff at a material session
     boundary.
   - `L3` — phase close, integration delivery, deployment, or release. Require
     the full applicable evidence chain, human acceptance, and status sync.

Escalate the level when risk, scope, irreversibility, or project policy demands
it. Do not inflate an `L0` correction into a release-sized evidence package.

## Resolve project facts

Use project-local mapping to name each actual source of truth.

- If the project has an 已采用的层级任务系统, that system is the WBS hierarchy
  fact source. GitHub Issues and sub-issues are one supported implementation,
  not a universal requirement.
- If no hierarchical tracker has been adopted, the project mapping must name a
  local WBS document or equivalent formal task graph as the hierarchy source.
- A board, roadmap, spreadsheet, or status page may be a projection. Do not
  silently promote a projection to the hierarchy authority.
- The accepted requirement, design, contract, test, and acceptance sources must
  likewise be named rather than inferred from whichever file was opened first.

## Keep requirement and design facts separate

需求规格定义必须实现什么: externally observable behavior, constraints,
quality attributes, domain rules, acceptance criteria, and required boundary
contracts. It may name logical capabilities and externally relevant states but
must not prescribe internal class, function, storage, concurrency, deployment,
or algorithm choices unless those are genuine constraints.

Software design defines how the approved requirements will be realized:
architecture, subsystem/module decomposition, internal interfaces, data and
state design, failure handling, deployment, operations, and requirement
traceability. Do not maintain two competing detailed designs in both documents.
Use
[`references/SOFTWARE_DESIGN_SPECIFICATION_STANDARD.md`](references/SOFTWARE_DESIGN_SPECIFICATION_STANDARD.md)
for the design artifact and tailoring rules.

## Software-design drafting gate

For any task that creates, audits, deepens, templates, or structurally resets a
software design description, read the software-design standard completely before drafting.
For As-Built or Delta work, inspect the declared implementation before
drafting or assessing design-to-code claims. When Chapter 6 is retained,
establish its object mapping first and apply the standard's baseline-specific
evidence rules. Mark To-Be
objects as targets, keep code form distinct from design role, and never invent
current symbols, paths, or behavior from names alone.

## Worktree and delivery boundary

An isolated worktree is a valid place to edit, test, and commit. It is not an
invalid shadow workspace, and the main checkout is not automatically the
delivery branch.

- Identify the designated delivery branch or checkout from project policy or
  the user's request.
- Preserve user changes in every checkout. Never reset, stash, overwrite, or
  absorb them merely to make integration easier.
- Integrate by a reviewable Git operation such as merge, rebase, cherry-pick,
  or a patch generated from a named committed revision. 不得复制未提交变更 into
  another checkout as an integration method.
- Reverify the integrated revision at the evidence level required for the
  delivery claim.
- A worktree preview may be shown when its location and non-integrated status
  are explicit. Do not call it integrated completion.

## Execute from stable boundaries

For non-trivial engineering changes:

1. Clarify the domain model, public contracts, states, invariants, and failure
   semantics before committing consumers to an unstable implementation.
2. Prefer a smallest end-to-end slice over broad simultaneous retrofits.
3. Keep replaceable adapters behind stable, versioned boundaries.
4. Validate against the real artifact or runtime identity when the claim is
   about executable behavior; a build, port, or HTTP status alone is not enough.
5. Use prototypes to answer design questions, not as substitutes for formal
   requirements, design, or acceptance.

## Record acceptance truthfully

An explicit authorized user statement in chat, an adopted tracker, or a formal
document can be an acceptance event. Normalize it into the project's formal
acceptance record with source, time, scope, revision or artifact identity, and
result. Preserve the user's words; do not fabricate bracketed annotations or
ask for a duplicate confirmation solely because the original statement came
through chat.

For `L0`, an existing document revision history or active task record can hold
that normalized event; do not create a standalone human-test or acceptance
conclusion file unless project policy requires it.

Acceptance is scoped. Acceptance of a typo, slice, prototype, or module does
not close a phase unless that was the declared acceptance scope. If status
cannot be synchronized because remote authority is absent, record the accepted
local state and list the pending remote sync without performing it.

## Finish with evidence-matched claims

Before reporting success:

1. Re-read the request and inspect the final diff or integrated revision.
2. Run fresh checks required by the selected `L0`–`L3` level and the repository.
3. Distinguish proven, unproven, pending human acceptance, and blocked external
   synchronization.
4. Report the actual review entry and remaining risks. Do not promote
   `implemented`, `machine-verified`, or `reviewable` to `accepted`.
5. Create standalone handoff, machine-test, human-test, and conclusion files
   only when the selected level or project policy calls for them.

## Document model

The canonical organization contains 七个核心文档域 (`01`–`07`) plus `00` local
strategy mapping. `08_原型与附图/` is a 可选视觉扩展 enabled when prototypes,
screenshots, diagrams, or other visual evidence are material. Do not describe
the same model elsewhere as an unconditional eight-domain skeleton.

Treat external standards as inputs, not automatic certification. Use the term
`standard-informed` unless the project names an actual edition, maps adopted
clauses or controls, and retains conformance evidence.

## Reference routing

- End-to-end workflow, task governance, evidence, acceptance, handoff,
  worktrees, and release boundaries:
  [`references/ENGINEERING_WORK_STRATEGY.md`](references/ENGINEERING_WORK_STRATEGY.md)
- New repository bootstrap and local strategy mapping:
  [`references/PROJECT_STARTUP_TEMPLATE.md`](references/PROJECT_STARTUP_TEMPLATE.md)
- Visual baseline and prototype package governance:
  [`references/PROTOTYPE_PACKAGE_STANDARD.md`](references/PROTOTYPE_PACKAGE_STANDARD.md)
- Coordination with planning, TDD, debugging, review, and other skills:
  [`references/SKILL_COORDINATION.md`](references/SKILL_COORDINATION.md)
- Software design content, traceability, review, and tailoring:
  [`references/SOFTWARE_DESIGN_SPECIFICATION_STANDARD.md`](references/SOFTWARE_DESIGN_SPECIFICATION_STANDARD.md)

Read only the references relevant to the current task, but read each selected
reference completely before acting on it. Keep reference links one level deep.
