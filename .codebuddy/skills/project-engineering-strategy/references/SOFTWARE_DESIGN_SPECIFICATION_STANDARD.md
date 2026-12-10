# 软件设计说明规范（Software Design Description Standard）

Use this reference when creating, auditing, deepening, templating, or structurally resetting a software design description.

## Contents

1. Purpose and document boundary
2. Baseline and supplement rules
3. Chapter organization rules
4. Standard chapter spine
5. Minimum design-element descriptions
6. Diagram rules
7. Copy-ready template
8. Review checklist and rejection conditions

## 1. Purpose and document boundary

A software design description records stable design facts and selected target design. It should let an implementer or reviewer determine:

- what system, subsystem, capability, or module is being designed;
- where its boundary lies and which external contracts it depends on;
- how it decomposes into implementable, replaceable, and verifiable design elements;
- how interfaces, data, behavior, state, failures, concurrency, deployment, security, and quality attributes work;
- how design decisions trace to requirements, contracts, code, and verification conditions.

### 1.1 Content that belongs in the design description

- design object, scope, and non-goals;
- architecture decomposition and responsibility allocation;
- external interfaces and internal collaboration;
- data, state, behavior, error, and concurrency models;
- algorithms, policies, invariants, and resource bounds;
- adapters, deployment, security, observability, and evolution design;
- traceability from requirements and decisions to design elements and verification conditions.

### 1.2 Content that belongs elsewhere

| Content | Primary artifact | Allowed treatment in the design description |
|---|---|---|
| Business goals and original requests | Requirement specification | Cite stable requirement IDs and summarize design drivers |
| Task schedule, owners, progress counts | Implementation plan or tracker | Link to the plan; do not copy volatile status |
| Whether a service is currently running | Runtime or handoff record | Describe target lifecycle and health semantics only |
| Test pass counts, logs, and screenshots | Test or acceptance record | Define verification conditions without execution results |
| Current branch, commit, port, or temporary path | Handoff or release record | Cite a stable implementation baseline only for As-Built design |
| Discussion history and raw Q&A | Decision note or meeting record | Convert accepted outcomes into numbered design decisions |
| Operator procedures and troubleshooting steps | Operations guide | Describe only the failure and recovery model relevant to design |

A design description may define contract duration, lifecycle, timeout, startup conditions, and stop conditions. It must not use a one-time observation such as “the service is running” as the design itself.

## 2. Baseline and supplement rules

### 2.1 Select one primary baseline

Declare exactly one primary baseline on the first page:

| Baseline | Meaning | Required discipline |
|---|---|---|
| Target design (To-Be) | Approved design not yet fully implemented | Mark target statements as target facts, not completed implementation |
| Implemented design (As-Built) | Design of a stable, verifiable implementation | Name the implementation version and keep the description code-verifiable |
| Design change (Delta) | Controlled change relative to a named design baseline | Identify affected sections, replacement semantics, and backfill conditions |

Do not blend target design, current implementation, experiments, and future ideas into a single unqualified description of “how the system works.”

### 2.2 Control supplements

A supplement is a review vehicle, not a permanent second main design. It must state:

- the exact main design and version it extends;
- the sections and design elements added, replaced, or retired;
- the temporary interpretation order when conflicts exist;
- the approval and backfill conditions.

After backfill, keep the supplement only as historical evidence.

## 3. Chapter organization rules

### 3.1 Use design viewpoints, not interview questions

Use this stable axis:

> scope and drivers → context → architecture → interfaces → internal structure → data → behavior → integration → deployment → security and quality → evolution → traceability

Do not organize peer chapters around different classification dimensions. For example, these titles mix actor, behavior, data type, orchestration form, and actor again:

- Who can provide input?
- Listening and triggering
- `ContextSnapshot`
- Linear and non-linear organization
- Who can receive output?

Place them under stable design viewpoints instead:

| Question-style or object-only title | Correct design viewpoint |
|---|---|
| Who can provide input? | External interface design / callers and input interfaces |
| Listening and triggering | Behavior design / observation and trigger policy |
| `ContextSnapshot` | Data design / context snapshot data model |
| Linear and non-linear organization | Behavior design / orchestration graph and scheduling semantics |
| Who can receive output? | External interface design / output interfaces and consumers |
| Core conclusion | Design overview or numbered design decisions; delete if it fits neither |

### 3.2 Keep peer headings on one classification axis

Within a module-decomposition section, peer headings may represent modules. Do not place one module beside a process, a data class, and a conclusion. Within a data section, peer headings may represent data entities or data concerns.

### 3.3 Name both the subject and the design aspect

Prefer titles such as:

- Context input interface
- Orchestration controller state machine
- Execution-adapter discovery and selection
- Runtime-profile composition
- Task failure and recovery semantics

Avoid titles such as “core conclusion,” “implementation details,” “other,” or “listening and triggering” when the subject cannot be identified independently.

For Chapter 6 subsections that expand an important internal code object, put the project-readable design name, exact code symbol, and current or explicitly targeted code form in the heading. Chinese-reading teams default the project-readable name to Chinese:

> `<项目可读设计名称>（<ExactCodeSymbol>，<接口 / 类 / 函数 / 函数类型 / 数据结构 / 其他实际代码形态>）`

The design name states the responsibility; the exact symbol locates the implementation. Neither substitutes for the other. Adapter, Validator, and Store are design roles rather than programming-language code forms, so record the role separately in the mapping table. Put the repository-relative code path immediately below the heading rather than forcing it into the heading. Secondary private objects may remain in the mapping table instead of receiving one subsection each.

### 3.4 Decompose before detailing classes

Present static module decomposition, responsibilities, and dependency direction before classes, functions, data, and sequences. A class list without module context does not show why classes exist or which external responsibility they implement.

### 3.5 Do not force every design into classes

Use class design when object identity, state, collaboration, inheritance, or lifecycle matters. Use functions, transformations, policy tables, state machines, or message contracts when those forms express the design more directly.

### 3.6 Map design objects to code according to the baseline

When Chapter 6 is retained, start it with a design-to-code table containing at least:

- stable 设计元素 ID;
- 项目可读设计名称 (Chinese by default for Chinese-reading teams);
- exact current or target code symbol;
- 对象类型 expressed as an open code-form vocabulary, plus the separate design role;
- owning module and visibility;
- 仓库相对路径 or target physical package;
- implementation state;
- whether the code name matches the actual responsibility;
- requirement, decision, contract, and Chapter 14 traceability references by stable ID.

Apply different evidence rules to each baseline:

- For As-Built design, every important symbol, code form, and repository-relative path must exist in the declared implementation baseline.
- For To-Be design, mark each non-existent object as a target interface, class, function, or other target object. A target package is allowed; pretending that target symbols already exist is not.
- For Delta design, add a transition table that shows the existing symbol/path, target symbol/path, replacement relationship, and migration stopping line. For an in-place semantic change, existing and target symbols or paths may be the same; record the relationship as `modify` or `retain` instead of inventing a rename. The ordinary object row cannot substitute for this transition record.

When a code symbol overstates or misstates the implementation, use the project-readable design name to state the real responsibility and record the naming mismatch as debt or migration work. Do not infer unimplemented behavior from a name such as `Router`, `Manager`, `Kernel`, or `Service`.

### 3.7 Tailor by design granularity

Do not create empty chapters merely to claim a 14-section document. Select one profile, keep only material viewpoints, and preserve the standard viewpoint order among the sections retained.

| Profile | Typical object | Normally required | Include when material |
|---|---|---|---|
| System | Product, platform, or whole runtime | 1–5, 7–10, 12–14 | 6 and 11 |
| Subsystem | Bounded capability or deployable service | 1–5, 7–9, 12–14 | 6, 10, and 11 |
| Module | Package, component, adapter, or library | 1–2, 4–8, 12, and 14 | 3 and 9–11, 13 |

The design owner may omit a normally required viewpoint only with a concrete reason. “Not applicable” is not useful unless it states why the concern is absent at this granularity and where it is governed instead. A small module design may be one concise document; it does not need fourteen empty headings.

## 4. Standard chapter spine

Projects tailor section inclusion and depth using the profiles above, while preserving viewpoint order. Record material omissions and their reasons in the front matter; do not list trivial absent concerns only to fill space.

### Chapter 1: Purpose, design object, and scope

State the purpose, design object, design granularity, readers, scope, non-goals, terms, and governing sources. Establish reading boundaries without expanding the solution.

### Chapter 2: Design drivers, constraints, and key decisions

Record functional drivers, quality attributes, platform and contract constraints, and numbered design decisions. Each decision should identify the problem, decision, rationale, rejected options, and impact.

“Core conclusion” is not a reviewable design category. Convert implementation-affecting conclusions into traceable design decisions.

### Chapter 3: System context and external dependencies

Show users, upstream and downstream systems, platform services, external engines, data sources, responsibility owners, dependency direction, trust boundaries, and versioned contracts.

### Chapter 4: Overall architecture and module decomposition

Show the static module view first. For every important module, document responsibility, interface, dependency, hidden implementation, non-responsibility, and mapping to a physical package, process, or artifact.

### Chapter 5: External interface design

Describe APIs, commands, events, files, UI actions, and machine contracts. For each public interface, include caller, input, output, preconditions, postconditions, invariants, errors, authorization, ordering or idempotency, timeout, resource limits, and versioning.

### Chapter 6: Internal module, class, and function design

Describe key internal interfaces, classes, functions, strategies, algorithms, and dependency direction. Prefer small interfaces and hidden implementation. Do not enumerate every private symbol.

When this chapter is retained, begin with the mapping “设计元素 ID — 项目可读设计名称 — exact code symbol — code form — design role — physical code location — implementation state — traceability IDs,” then expand important objects by responsibility, operations, state, dependencies, invariants, errors, and non-responsibilities. Ground As-Built statements in real code, mark To-Be objects explicitly, and add the required existing-to-target transition table for Delta. Keep static object design here; put cross-object call order, state transitions, retry, timeout, and cancellation in Chapter 8.

### Chapter 7: Data design

Describe entities, value objects, identities, versions, digests, relationships, persistence, indexing, consistency, retention, and sensitivity. Point public machine contracts to one authoritative schema rather than maintaining a second field definition in prose.

### Chapter 8: Behavior, state, and concurrency design

Use sequences, activities, state machines, or rule tables for key use cases. Define triggers, guards, transitions, atomic boundaries, concurrency conflicts, idempotency, retries, timeout, cancellation, failure, and recovery.

### Chapter 9: Integration and adapter design

Describe input, execution, output, and external-system seams; adapter discovery and selection; ambiguity handling; fallback; and failure isolation. External tools and AI executors are controlled adapters, not implicit owners of domain facts or lifecycle authority.

### Chapter 10: Deployment, configuration, and runtime design

Describe artifacts, processes, profiles, composition, instance assembly, startup and shutdown order, readiness semantics, configuration ownership, and failure cleanup. Describe the target runtime mechanism, not a live status report.

### Chapter 11: Security and audit design

Describe authentication, authorization, trust boundaries, sensitive data, audit events, threats, abuse cases, and fail-closed behavior. If the design has no material risk in an area, record the basis for that judgment.

### Chapter 12: Quality attributes and resource bounds

Express performance, capacity, availability, recovery, observability, maintainability, testability, and compatibility as verifiable constraints. Avoid unmeasurable claims such as “high performance” or “easy to extend.”

### Chapter 13: Evolution, migration, and stopping lines

Describe version evolution, data migration, contract replacement, deprecation, compatibility boundaries, open questions, and explicit stopping lines. Do not use temporary aliases or dual writes as a substitute for migration design.

### Chapter 14: Traceability and design-verification conditions

Map requirements and decisions to modules, interfaces, machine contracts, code locations, and verification conditions. Define how implementation will be proven without embedding the results of one test run.

## 5. Minimum design-element descriptions

### 5.1 Module

| Field | Required content |
|---|---|
| ID and name | Stable module identifier and human-readable name |
| Boundary | Owning system, subsystem, or package |
| Responsibility | What the module must accomplish |
| Non-responsibility | What must remain outside the module |
| Public interfaces | Stable interface IDs |
| Direct dependencies | Approved dependencies and direction |
| State ownership | Stateless or owned state and lifecycle |
| Invariants | Conditions every implementation must preserve |
| Failure semantics | Error expression, isolation, and recovery |
| Physical realization | Package, directory, process, or artifact |
| Verification seam | Stable interface through which behavior is tested |

### 5.2 Public interface

| Field | Required content |
|---|---|
| ID and name | Stable interface identifier |
| Provider and caller | Responsibility on both sides |
| Form | API, command, event, file, action, or other medium |
| Input and output | Authoritative schema or type reference |
| Preconditions and postconditions | Required state before and after success |
| Invariants | Conditions preserved across calls |
| Error semantics | Stable errors, retryability, and caller responsibility |
| Ordering and idempotency | Duplicate, out-of-order, and concurrent behavior |
| Security boundary | Authentication, authorization, and data protection |
| Resource boundary | Timeout, size, frequency, and capacity |
| Version strategy | Compatibility, replacement, and deprecation |

### 5.3 Class, function, or key internal object

| Field | Required content |
|---|---|
| Design element ID | Stable identifier used by Chapter 14 traceability |
| Project-readable design name | Human-readable responsibility name; Chinese by default for Chinese-reading teams |
| Exact code symbol | Exact existing symbol or explicitly marked target symbol in the implementation language |
| Code form (对象类型) | Interface, class, function, function type, data structure, or another actual code form |
| Design role | Controller, Adapter, Validator, Store, policy, or another responsibility role |
| Module and visibility | Owning module and public, module-internal, or private visibility |
| Physical location | Repository-relative code path or target physical package |
| Implementation state | Implemented, partially implemented, or target design |
| Single responsibility | One-sentence responsibility |
| Public operations | Operation semantics, not method names alone |
| State and lifecycle | Creation, transitions, and disposal |
| Invariants | Constraints the object preserves |
| Collaborators | Dependency interfaces rather than an unfiltered class list |
| Concurrency and errors | Async, reentrancy, thread, and error semantics |
| Non-responsibility | Boundary that prevents responsibility growth |
| Naming mismatch | Difference between the code name and actual responsibility, or none |
| Traceability references | Requirement, decision, contract, and Chapter 14 IDs; do not duplicate their full content |

### 5.4 Design decision

| Field | Required content |
|---|---|
| Decision ID | Stable identifier such as `DD-01` |
| Design problem | Choice that must be made |
| Decision | Selected design |
| Rationale | Evidence and trade-offs |
| Rejected options | Alternatives and reasons for rejection |
| Impact | Affected modules, interfaces, data, and migration |

A conclusion that cannot map to an interface, module, data model, behavior, deployment element, or quality attribute is usually a slogan or repeated requirement rather than a design decision.

## 6. Diagram rules

Use diagrams when they materially clarify relationships that prose cannot express precisely.

| Diagram | Use when | Must show |
|---|---|---|
| System context | External users, systems, or engines exist | Boundaries, directions, owners, and trust boundaries |
| Module view | Default except for trivial designs | Modules, interfaces, dependency direction, and forbidden reverse dependencies |
| Class or static structure | Object collaboration and identity relationships matter | Composition, dependencies, implementation, and state ownership |
| Sequence | A key use case crosses modules | Actors, order, async points, and failure branches |
| State machine | A lifecycle or state transition exists | Complete states, triggers, guards, terminal states, and illegal transitions |
| Deployment | Processes, artifacts, nodes, or external engines differ | Artifacts, processes, instances, networks, and configuration boundaries |

Diagram names must match the prose, contracts, and code mapping. Resolve conflicts instead of keeping a contradictory diagram “for reference.”

## 7. Copy-ready template

Replace angle-bracket placeholders and remove bracketed guidance before approval.

```markdown
# <设计对象>软件设计说明 <版本>

> 文档编号：<唯一编号>
> 文档状态：<草稿 / 候选 / 已批准 / 已退役>
> 设计粒度：<系统 / 子系统 / 模块>
> 设计基线：<目标设计 To-Be / 已实现设计 As-Built / 设计变更 Delta>
> 基线对象：<需求、设计或实现版本>
> 责任边界：<本文负责的设计范围>
> 裁剪说明：<保留章节；省略的实质性章节及原因>

<!-- 按设计粒度删除不适用章节，不保留空标题；保留章节仍按下列顺序排列。 -->

## 1. 文档目的、设计对象与范围
### 1.1 目的与读者
### 1.2 设计对象、粒度与范围
### 1.3 非目标、术语与治理来源

## 2. 设计驱动、约束与关键决策
### 2.1 功能与质量属性驱动
### 2.2 平台、合同与组织约束
### 2.3 关键设计决策

## 3. 系统上下文与外部依赖
### 3.1 系统边界、责任方与信任边界
### 3.2 上下游、外部系统与版本化合同

## 4. 总体架构与模块分解
### 4.1 架构总览与依赖方向
### 4.2 模块职责、非职责与物理实现映射

## 5. 外部接口设计
### 5.1 输入、输出、事件、命令与文件接口
### 5.2 错误、权限、顺序、超时、资源与版本语义

## 6. 内部模块、接口、类与函数的代码设计
### 6.1 内部代码对象的项目可读名称与代码对照

| 设计元素 ID | 项目可读设计名称 | 精确代码符号 | 代码形态（对象类型） | 设计角色 | 所属模块 / 可见性 | 仓库相对路径 / target package | 实现状态 | 命名与职责一致性 | 需求 / 决策 / 合同 / Chapter 14 引用 |
|---|---|---|---|---|---|---|---|---|---|
| `<DE-ID>` | `<中文团队默认中文>` | `<ExactCodeSymbol>` | `<接口 / 类 / 函数 / 函数类型 / 数据结构 / 其他实际代码形态>` | `<design role>` | `<module / visibility>` | `<repository-relative path or target package>` | `<implemented / partial / target>` | `<match or mismatch>` | `<stable IDs>` |

<!-- Delta 设计必须增加下表；To-Be / As-Built 可删除。 -->

| 设计元素 ID | 现有符号 / 路径 | 目标符号 / 路径 | 替换关系 | 迁移停止线 |
|---|---|---|---|---|
| `<DE-ID>` | `<existing symbol / path>` | `<target symbol / path>` | `<modify / retain / replace / split / merge / retire>` | `<measurable stopping line>` |

### 6.2 <项目可读设计名称>（`<精确代码符号>`，<代码形态>）

> 对应代码：`<仓库相对路径>`
>
> 实现状态：`<已实现 / 部分实现 / 目标设计>`

<!-- Repeat 6.x for each important object. Keep sequence and state-transition design in Chapter 8. -->

### 6.n 内部代码对象的可见性、替换方式和依赖停止线

## 7. 数据设计
### 7.1 数据模型、身份、版本与摘要
### 7.2 机器合同、持久化、一致性、保留与敏感性

## 8. 行为、状态与并发设计
### 8.1 关键时序、生命周期与状态机
### 8.2 原子性、并发、幂等、超时、取消、失败与恢复

## 9. 集成与适配器设计
### 9.1 输入准入、执行与输出发布接缝
### 9.2 适配器发现、选择、歧义与外部故障隔离

## 10. 部署、配置与运行时设计
### 10.1 产物、进程、实例、配置与组合
### 10.2 启动、就绪、关闭、清理与运行失败模型

## 11. 安全与审计设计
### 11.1 身份认证、授权、威胁与敏感数据保护
### 11.2 审计事件与失败关闭

## 12. 质量属性与资源边界
### 12.1 性能、容量、可用性与恢复
### 12.2 可观测性、可维护性、可测试性与兼容性

## 13. 演进、迁移与停止线
### 13.1 版本演进、数据 / 合同迁移与弃用
### 13.2 开放问题、兼容边界与明确停止线

## 14. 追溯关系与设计验证条件
### 14.1 需求到设计、合同与代码的映射
### 14.2 可验证条件

## 附录 A. 术语表
## 附录 B. 机器合同索引
## 附录 C. 设计到代码映射
```

Appendix C is optional. When retained, it is an index or generated projection of Chapters 6 and 14; it must not become a second manually maintained source of mapping facts.

## 8. Review checklist and rejection conditions

### 8.1 Baseline and document boundary

- [ ] The document has a unique ID and declares To-Be, As-Built, or Delta baseline.
- [ ] Requirements, plans, runtime status, test results, and handoff facts are not mixed into the design body.
- [ ] Supplements identify affected sections, interpretation order, and backfill conditions.
- [ ] Document status represents document governance, not whether the system is currently running.

### 8.2 Chapter structure

- [ ] Primary chapters follow stable design viewpoints.
- [ ] Peer headings use one classification dimension.
- [ ] Titles identify both the subject and design aspect.
- [ ] When Chapter 6 is retained, important object headings use “项目可读设计名称（精确代码符号，实际代码形态）”; Chinese-reading teams default the design name to Chinese.
- [ ] Architecture and module decomposition appear before class, data, and behavior detail.
- [ ] “Core conclusion,” “implementation details,” and “other” are not used as ambiguous primary chapters.

### 8.3 Design completeness

- [ ] Every important module has responsibilities, interfaces, dependencies, invariants, errors, and non-responsibilities.
- [ ] Every public interface has semantic, error, security, ordering, timeout, resource, and version rules.
- [ ] Key internal-object design expresses collaboration, state, and lifecycle rather than names alone.
- [ ] When retained, Chapter 6 maps stable design element IDs, project-readable names, exact code symbols, open code forms, design roles, physical locations, implementation states, and traceability IDs.
- [ ] Code-name and responsibility mismatches are explicit; names are not used to invent behavior.
- [ ] Data, behavior, state, concurrency, failure, and recovery semantics agree.
- [ ] Public machine contracts have one authoritative source.
- [ ] Deployment, configuration, security, and quality attributes match the design risk.
- [ ] Diagrams agree with prose, contracts, and code mapping.

### 8.4 Implementability and verification

- [ ] Design elements map to packages, modules, processes, or artifacts.
- [ ] As-Built symbols, code forms, and repository-relative paths exist in the declared baseline.
- [ ] To-Be objects are marked as targets and do not masquerade as current code.
- [ ] Delta objects show existing and target symbols/paths, replacement relationships, and measurable migration stopping lines.
- [ ] External and internal seams are explicit.
- [ ] Quality goals are measurable.
- [ ] Critical design elements have verification conditions without copied test-run results.
- [ ] Requirements, decisions, design, contracts, code, and verification are traceable.

Reject approval when any of these conditions exists:

1. The body follows Q&A or meeting order instead of design viewpoints.
2. Actors, modules, flows, data classes, and conclusions are mixed as peer chapters.
3. Current port access, service startup, or test counts are used as design proof.
4. Class, method, or directory lists lack responsibilities, interfaces, relationships, and invariants.
5. Target design and current implementation are not distinguished.
6. Critical interfaces omit error, idempotency, concurrency, timeout, security, or version semantics.
7. Main design and supplements conflict about current design facts.
8. Unverifiable adjectives such as “high performance,” “intelligent,” or “extensible” substitute for quality design.
9. An As-Built symbol, code form, or physical path cannot be found in the declared baseline.
10. A target interface, class, or function is presented as an existing implementation.
11. Responsibilities are inferred from a code symbol despite contradictory implementation behavior.
12. A Delta mapping omits the existing-to-target relationship or migration stopping line.
