# TradeLab 解耦优化设计说明 v0.1

> 文档编号：TL-DESIGN-DECOUPLE-001
>
> 文档状态：已实施（M0–M7 全部完成，机器验证通过，待人工验收）
>
> 设计粒度：系统
>
> 设计基线：设计变更 Delta
>
> 基线对象：本地实现提交 `9e0ce1d`
>
> 实施结果：见第 15 章「实施结果与验证记录」
>
> 责任边界：TradeLab 策略核心、行情适配、应用服务、HTTP 接口、前端状态与展示之间的边界优化
>
> 裁剪说明：保留系统级设计视角；不涉及交易策略收益优化、实盘交易、数据库替换、UI 视觉重设计、TypeScript 迁移和完整工程文档体系初始化

## 1. 文档目的、设计对象与范围

### 1.1 目的与读者

本文用于把当前 TradeLab 的解耦差距转化为可实施、可验证、可停止的 Delta 设计。读者包括：

- 后续负责策略引擎、规则和撮合实现的开发者；
- 负责行情、存储、HTTP 和前端改造的开发者；
- 评审架构边界、迁移风险和验收条件的用户。

本文是设计候选，不是实施排期、测试报告或人工验收结论。当前项目尚无稳定的需求规格说明，因此本文使用设计驱动 `DRV-*` 承接已知问题，不虚构需求 ID，也不把内部模块选择写成业务需求。

### 1.2 设计对象、粒度与范围

设计对象是 TradeLab 本地研究台及其回测链路，重点覆盖：

1. 策略规则、回测引擎和撮合执行之间的边界；
2. 策略、风险与撮合参数的归属；
3. 行情输入、领域模型、持久化结果和 API DTO 的契约；
4. 证券目录和行情来源的扩展边界；
5. HTTP 路由、应用服务、存储和领域逻辑的职责；
6. 前端 API、状态、视图和图表的依赖方向；
7. 分阶段迁移、兼容范围、停止线和验证条件。

### 1.3 非目标、术语与治理来源

本文不负责：

- 改变 B7-High 的交易逻辑或参数效果；
- 引入在线模型推理、实盘下单或券商接口；
- 重写图表视觉、交互或页面信息架构；
- 更换 Node.js、引入数据库或迁移到 TypeScript；
- 一次性搬移全部目录或重写全部模块；
- 建立完整 WBS、Tracker、验收和交接文档体系。

术语：

| 术语 | 含义 |
|---|---|
| 规则 | 根据市场与账户上下文产生交易意图，不直接修改现金、持仓或成交事实 |
| 引擎 | 编排时间、规则、撮合、账户账本和结果汇总 |
| 撮合 | 根据订单意图、行情和交易约束产生成交事实 |
| 账本 | 唯一拥有现金、持仓、成本、已实现收益和交易周期事实的模块 |
| DTO | 面向 HTTP 或前端的数据传输对象，不等同于领域模型 |
| 端口 | 应用层对行情、存储、时钟等外部能力声明的稳定接口 |
| 适配器 | 对端口的具体实现，如 BaoStock、文件系统或 HTTP |

治理来源：

- [Project Engineering Strategy 主规则](../../.codebuddy/skills/project-engineering-strategy/SKILL.md)
- [Engineering Work Strategy](../../.codebuddy/skills/project-engineering-strategy/references/ENGINEERING_WORK_STRATEGY.md)
- [软件设计说明规范](../../.codebuddy/skills/project-engineering-strategy/references/SOFTWARE_DESIGN_SPECIFICATION_STANDARD.md)

## 2. 设计驱动、约束与关键决策

### 2.1 功能与质量属性驱动

| ID | 当前问题或设计驱动 | 目标结果 |
|---|---|---|
| DRV-01 | 新规则需要理解引擎内部 `cycle`、`pending`、`cash`、`cost`、索引和冷却状态 | 规则只读取稳定上下文并产生意图，不直接修改账户事实 |
| DRV-02 | 策略参数与撮合参数合并到扁平 `cfg`，依赖前缀和冲突检查 | 参数按规则、风险和撮合分组并独立校验；本金不进入策略文件 |
| DRV-03 | 行情、回测输入、引擎结果、存储格式、图表和 API 存在多套隐式数据形状 | 建立版本化领域契约和独立 DTO 映射 |
| DRV-04 | 证券目录和 BaoStock 访问被写死，只支持两只示例股票 | 通过证券目录和行情 Provider 端口支持新增标的与数据源 |
| DRV-05 | `server.mjs` 同时承担路由、校验、持久化、装配和静态资源 | HTTP 只做协议适配，应用服务承接用例，仓储承接持久化 |
| DRV-06 | 前端依赖单一全局 `state` 和超长模板函数 | API client、状态、视图和图表组件分离并可独立验证 |
| DRV-07 | 现有规则注册表尚不能证明“新增规则无需修改引擎” | 用第二个规则夹具和禁止依赖检查证明可插拔性 |
| DRV-08 | 解耦重构可能改变回测结果、策略文件或已保存回放 | 以黄金结果、契约快照和迁移停止线控制行为漂移 |

### 2.2 平台、合同与组织约束

- 继续使用 Node.js 22 和原生 ES Modules，不在本次引入运行时框架。
- 回测必须继续满足 100 股交易单位、T+1、现金约束、税费和保守成交假设。
- 现有本机行情、回测结果和个人记录必须保持隔离。
- 已保存的回测结果和外部策略文件可能仍被使用，兼容范围必须明确。
- 本地设计、测试和文档修改不自动授予 commit、push、PR 或发布权限。

### 2.3 关键设计决策

| ID | 设计问题 | 决策 | 理由 | 被拒绝方案 | 影响 |
|---|---|---|---|---|---|
| DD-01 | 如何避免规则继续依赖引擎内部状态 | 引入版本化 `StrategyRuleSet` 合同，规则只产生 `OrderIntent` 和状态更新建议 | 将变化轴限制在规则实现，引擎保持稳定 | 继续扩充现有 hooks 参数；复制引擎实现新策略 | 需迁移 ladder hooks 和引擎调用顺序 |
| DD-02 | 谁拥有现金、持仓和交易周期事实 | 提取独立 `PortfolioLedger`，引擎只编排 | 防止规则、撮合和统计分别修改账户状态 | 在规则中维护账户副本；保留引擎内联账本 | 需要账本契约、行为测试和结果映射 |
| DD-03 | 如何拆分扁平参数 | 使用 `StrategyConfig/v2`，分为 `rules`、`risk`、`execution` | 参数归属明确，降低覆盖和命名冲突 | 继续使用 `beta*` 前缀；一次性重命名全部旧字段 | 策略文件不携带本金，本金由每次回测显式传入；不再有资金情景 |
| DD-04 | 如何稳定跨层数据 | 领域契约、持久化格式和 API DTO 分层；机器合同只有一个权威来源 | 避免 UI、存储和引擎共享隐式字段 | 让前端直接消费引擎结果；所有层共用一个对象 | 增加映射代码，但降低连锁修改 |
| DD-05 | 如何扩展证券和行情来源 | 建立 `InstrumentCatalog` 与 `MarketProvider` 端口，BaoStock 成为适配器 | 新增标的或来源无需修改回测和 HTTP 核心 | 在 `lib/market.mjs` 继续增加白名单和分支 | 需迁移同步脚本、目录和缓存读取 |
| DD-06 | 如何拆解服务端 | 建立 application services、repositories 和 HTTP adapters | 用例可脱离 HTTP 测试，持久化可替换 | 仅把 `server.mjs` 按路由拆文件但保留业务逻辑 | 路由和存储调用方式会变化 |
| DD-07 | 如何拆解前端 | 建立 API client、状态 store、视图和图表组件四层 | 降低全局状态和 API 字段变化带来的连锁影响 | 仅格式化超长行；继续使用单一 `state` | 需要状态迁移和页面回归验证 |
| DD-08 | 如何控制重构风险 | 先建立特征测试和契约快照，再逐层迁移；每阶段有停止线 | 保证持续可运行并能识别行为漂移 | 一次性目录重写；边改边补测试 | 迁移周期更长，但风险可控 |

## 3. 系统上下文与外部依赖

### 3.1 系统边界、责任方与信任边界

TradeLab 是本机运行的研究与回测工具，不拥有远端交易、发布或任务系统事实。当前外部依赖包括：

| 外部对象 | 责任 | 当前接入 | 目标接入 |
|---|---|---|---|
| BaoStock | 提供历史日线、30 分钟线和公司行为 | `scripts/sync-market.mjs` 直接访问 | `BaoStockMarketProvider` |
| 本机文件系统 | 保存行情、回测结果和个人记录 | 多个模块直接调用 `node:fs` | 仓储端口与文件系统适配器 |
| 浏览器 | 展示行情、预测、成交回放并提交记录 | `public/app.js` 直接请求 API | API client 与 DTO |
| GitHub | 代码托管和协作 | 独立于运行时 | 不作为回测或 WBS 的隐式事实源 |

信任边界：

- 外部行情在进入领域模型前必须校验来源、证券、复权口径、时间顺序和 OHLCV。
- HTTP 请求只能来自本机界面，并继续执行同源、JSON 类型和请求大小限制。
- 个人记录不能写入行情目录、回测目录或 Git 仓库。
- 行情 Provider、文件系统和 HTTP 都是适配器，不拥有领域生命周期权限。

### 3.2 上下游、外部系统与版本化合同

目标合同至少包括：

| 合同 | 消费者 | 版本策略 |
|---|---|---|
| `MarketSnapshot/v1` | 行情目录、回测输入适配器、API | 字段只增不删；破坏性变化升级主版本 |
| `BacktestInput/v1` | 引擎 | 保持现有八根 30 分钟窗口；五分钟数据作为可选细粒度 |
| `StrategyConfig/v2` | 策略文件读取、规则、风险、撮合 | v1 只读适配，明确弃用停止线 |
| `OrderIntent/v1` | 撮合与账本 | 规则不得直接产生成交 |
| `Fill/v1` | 账本、结果汇总、追踪 | 成交事实不可由规则覆盖 |
| `BacktestResult/v2` | 存储、比较、API 映射 | 不直接作为前端对象 |
| `BacktestReplayDTO/v1` | 前端成交回放 | 由应用层从领域结果映射 |
| `ForecastRecord/v1` | 个人记录仓储、API | 保留现有追加式事实 |

## 4. 总体架构与模块分解

### 4.1 当前依赖现状

```mermaid
flowchart TD
  UI[public/app.js + layout/chart] -->|HTTP JSON| SERVER[server.mjs]
  SERVER --> MARKET[lib/market.mjs]
  SERVER --> STORE[lib/storage.mjs]
  SERVER --> RESULTS[lib/backtest-results.mjs]
  SERVER --> DEMO[lib/demo-strategy.mjs]
  DEMO --> REPLAY[strategy/replay.mjs]
  REPLAY --> ENGINE[strategy/engine.mjs]
  REPLAY --> DATA[lib/backtest-data.mjs]
  REPLAY --> MARKET
  REPLAY --> STORE
  ENGINE --> LADDER[strategy/ladder-rules.mjs]
  ENGINE --> EXEC[strategy/execution.mjs]
  LADDER --> EXEC
  DATA --> PRICING[strategy/pricing.mjs]
  RESULTS -->|隐式读取引擎字段| ENGINE
  SYNC[scripts/sync-market.mjs] --> MARKET
  SYNC --> STORE
```

当前主要反向或过宽依赖：

1. `lib/backtest-data.mjs` 反向依赖 `strategy/pricing.mjs`；
2. `strategy/engine.mjs` 默认直接依赖 `ladder-rules.mjs`；
3. `ladder-rules.mjs` 依赖 `execution.mjs` 的交易单位函数；
4. `lib/backtest-results.mjs` 同时读取引擎内部结果和 `market.candles()` 行为；
5. `strategy/replay.mjs` 同时承担策略文件读取、校验、引擎装配、报告、CLI、行情和存储；
6. `server.mjs` 同时承担协议、安全、业务、持久化和静态资源；
7. 前端直接依赖多个 API 响应的组合形状。

### 4.2 目标架构与依赖方向

```mermaid
flowchart TD
  UI[Web UI] --> API[HTTP Adapters]
  API --> APP[Application Services]
  APP --> PORTS[Ports / Contracts]
  APP --> CORE[Strategy Core]
  CORE --> LEDGER[Portfolio Ledger]
  CORE --> RULEPORT[StrategyRuleSet Contract]
  CORE --> EXECPORT[Execution Contract]
  RULEPORT --> LADDER[Ladder Rule Adapter]
  EXECPORT --> EXEC[Conservative Execution Adapter]
  APP --> MARKETPORT[Market Provider Port]
  MARKETPORT --> BAOSTOCK[BaoStock Adapter]
  MARKETPORT --> FILESYSTEM[Market File Repository]
  APP --> STOREPORT[Backtest / Personal Repositories]
  STOREPORT --> FS[File System Adapters]
  APP --> MAPPER[DTO Mappers]
  MAPPER --> UI
```

依赖规则：

- `contracts` 和 `core` 不依赖 HTTP、文件系统、BaoStock、前端或具体规则实现；
- 规则实现依赖规则合同，不依赖引擎、撮合、应用服务或 HTTP；
- 撮合实现依赖执行合同，不修改账本；
- 应用服务依赖端口和领域模块，不直接调用 `node:fs` 或网络；
- HTTP adapter 只做协议转换、认证边界和错误映射，不直接修改领域状态；
- 前端只消费 DTO，不读取领域对象或持久化格式；
- DTO mapper 是领域结果到外部合同的唯一转换层。

### 4.3 模块职责、非职责与物理实现映射

| 设计元素 ID | 模块 | 职责 | 非职责 | 目标物理实现 |
|---|---|---|---|---|
| MOD-01 | 领域合同 | 定义版本化数据、规则、执行和仓储端口 | 不包含具体策略、IO 或 HTTP | `strategy/contracts/`、`contracts/` |
| MOD-02 | 回测引擎 | 编排时钟、规则、撮合、账本和事件 | 不包含 ladder 规则、文件 IO 或 CLI | `strategy/core/` |
| MOD-03 | 组合账本 | 唯一维护现金、持仓、成本、周期和收益事实 | 不判断交易信号、不决定成交 | `strategy/core/portfolio-ledger.mjs` |
| MOD-04 | 规则适配器 | 将稳定上下文转换为交易意图 | 不直接改账本、不访问外部系统 | `strategy/rules/ladder/` |
| MOD-05 | 撮合适配器 | 依据订单意图和行情产生成交 | 不决定策略意图、不修改持仓 | `strategy/execution/` |
| MOD-06 | 行情领域 | 证券目录、行情快照、公司行为和回测输入转换 | 不绑定 BaoStock 协议 | `market/` |
| MOD-07 | 应用服务 | 回测、预测、回放、导出等用例编排 | 不处理 HTTP 细节、不直接写文件 | `application/` |
| MOD-08 | 仓储适配器 | 行情、回测、个人记录的持久化 | 不包含业务判定 | `storage/` |
| MOD-09 | HTTP 适配器 | 路由、请求校验、响应和错误映射 | 不承载用例和领域规则 | `server/` |
| MOD-10 | 前端状态层 | 页面状态、异步请求状态和 DTO 缓存 | 不包含交易规则和 DOM 模板 | `public/state/` |
| MOD-11 | 前端视图与图表 | 渲染 DTO、交互和图表 | 不直接拼接 API URL 或业务判定 | `public/views/`、`public/charts/` |

## 5. 外部接口设计

### 5.1 规则合同

目标 `StrategyRuleSet/v1` 只暴露稳定生命周期：

```js
{
  id,
  version,
  schema,
  createState(config, context),
  onBar(context),
  onFill(fill, context),
  onCorporateAction(action, context),
  finalize(context)
}
```

`onBar()` 只能返回：

- `OrderIntent[]`；
- 规则自有状态更新；
- 可追踪的阻断或诊断事件。

规则不得返回现金、持仓、成本或成交事实的最终值，也不得直接调用撮合或账本。

### 5.2 执行合同

目标执行合同至少包含：

```js
{
  schema,
  feeModel(config, date),
  accepts(intent, marketContext),
  tryFill(intent, marketContext),
  describe()
}
```

`tryFill()` 只返回 `Fill` 或未成交原因。成交价格、成交窗口、手续费和成交类型由执行适配器负责；成交后账户变化由账本负责。

### 5.3 应用服务合同

应用服务按用例暴露稳定函数，不暴露 HTTP 对象：

- `runBacktest(input, strategy, profile, range)`；
- `saveBacktest(result, marketSnapshot)`；
- `listBacktestRuns(symbol)`；
- `getBacktestReplay(symbol, runId)`；
- `listStrategySchemes()`：只读枚举策略文件目录、逐个校验并标注当前加载项，不提供设为默认；
- `createForecast(command)`；
- `evaluateForecast(command)`；
- `exportRecords(symbol)`。

每个服务必须声明输入、输出、错误、权限、资源限制和版本合同。HTTP 路由只能调用这些服务。

### 5.4 错误、权限、顺序、超时、资源与版本语义

| 关注点 | 设计要求 |
|---|---|
| 错误 | 区分输入无效、合同不兼容、资源不存在、领域拒绝、外部依赖失败和内部错误 |
| 权限 | 本机 HTTP 限制、同源检查和记录写入范围继续保留；应用服务不依赖 HTTP 头推导权限 |
| 顺序 | 行情必须严格递增；预测与评价保持追加式事实；回测按事件顺序执行 |
| 幂等 | 相同策略、输入、配置和快照生成相同结果 ID；预测记录不做覆盖 |
| 超时 | 外部行情 Provider 必须声明连接和请求超时 |
| 资源 | 请求体、行情文件、回测快照和记录文件应有明确大小或数量边界 |
| 版本 | 合同使用显式 schema；破坏性变化升级主版本并提供迁移或停止线 |

## 6. 内部模块、接口、类与函数的代码设计

### 6.1 内部代码对象的项目可读名称与代码对照

| 设计元素 ID | 项目可读设计名称 | 精确代码符号 | 代码形态（对象类型） | 设计角色 | 所属模块 / 可见性 | 仓库相对路径 / target package | 实现状态 | 命名与职责一致性 | 驱动 / 决策 / 验证引用 |
|---|---|---|---|---|---|---|---|---|---|
| DE-01 | 回测编排入口 | `runCandidate` | 函数 | Controller | strategy / public | `strategy/engine.mjs` | 已实现 | 名称偏候选筛选，实际承担完整回测编排，存在职责过宽 | DRV-01, DRV-07; DD-01, DD-02; VER-01 |
| DE-02 | 回测编排核心 | `BacktestEngine.run` | 目标函数 | Controller | strategy core / public | `strategy/core/backtest-engine.mjs` | 目标设计 | 目标名称与职责一致 | DRV-01; DD-01, DD-02; VER-01, VER-02 |
| DE-03 | 组合账本 | `PortfolioLedger` | 目标数据结构 | Store | strategy core / public | `strategy/core/portfolio-ledger.mjs` | 目标设计 | 目标名称与职责一致 | DRV-01; DD-02; VER-03 |
| DE-04 | 阶梯规则集合 | `ladderRules` | 数据结构 | Policy | strategy rules / public | `strategy/ladder-rules.mjs` | 已实现 | 名称一致，但接口暴露引擎内部状态 | DRV-01; DD-01; VER-02 |
| DE-05 | 阶梯规则适配器 | `ladderRuleSet` | 目标数据结构 | Adapter | strategy rules / public | `strategy/rules/ladder/ladder-rule-set.mjs` | 目标设计 | 目标名称与职责一致 | DRV-01, DRV-07; DD-01; VER-02 |
| DE-06 | 保守撮合适配器 | `execution` module | 模块 | Adapter | strategy execution / public | `strategy/execution.mjs` | 已实现 | 模块名一致，但规则反向依赖其交易单位函数 | DRV-01; DD-01, DD-02; VER-04 |
| DE-07 | 策略文件读取与回测入口 | `validateStrategy`, `readStrategy`, `replay`, `runReport` | 函数 | Validator / Controller | strategy / public | `strategy/replay.mjs` | 已实现 | 文件同时包含策略文件读取、引擎装配、报告和 CLI，职责过宽 | DRV-02, DRV-03; DD-03, DD-08; VER-05 |
| DE-08 | 策略文件 v2 | `StrategyConfig/v2` | 目标数据结构 | Contract | contracts / public | `contracts/strategy-config.schema.json` | 目标设计 | 目标名称与职责一致 | DRV-02; DD-03; VER-05 |
| DE-09 | 回测输入转换 | `prepareBacktestDays` | 函数 | Adapter | market / public | `lib/backtest-data.mjs` | 已实现 | 名称基本一致，但依赖 `strategy/pricing.mjs` | DRV-03; DD-04, DD-05; VER-06 |
| DE-10 | 行情目录 | `marketCatalog`, `instruments` | 函数 / 数据结构 | Store / Catalog | market / public | `lib/market.mjs` | 已实现 | 目录、数据源和证券白名单混合 | DRV-04; DD-05; VER-07 |
| DE-11 | 证券目录端口 | `InstrumentCatalog` | 目标接口 | Catalog | market / public | `market/contracts/instrument-catalog.mjs` | 目标设计 | 目标名称与职责一致 | DRV-04; DD-05; VER-07 |
| DE-12 | 行情 Provider 端口 | `MarketProvider` | 目标接口 | Adapter contract | market / public | `market/contracts/market-provider.mjs` | 目标设计 | 目标名称与职责一致 | DRV-04; DD-05; VER-07 |
| DE-13 | 回测结果存储 | `backtestStore`, `chartBook` | 函数 / 数据结构 | Store / Mapper | storage / public | `lib/backtest-results.mjs` | 已实现 | 存储、领域映射和图表 DTO 混合 | DRV-03; DD-04; VER-08 |
| DE-14 | 回测回放 DTO 映射 | `mapBacktestReplay` | 目标函数 | Mapper | application / public | `application/mappers/backtest-replay.mjs` | 目标设计 | 目标名称与职责一致 | DRV-03; DD-04; VER-08 |
| DE-15 | HTTP 服务装配 | `createServer` | 函数 | Controller / Adapter | server / public | `server.mjs` | 已实现 | 名称只表达创建服务器，实际包含路由和业务逻辑 | DRV-05; DD-06; VER-09 |
| DE-16 | 前端应用状态 | `state` | 数据结构 | Store | public / module-internal | `public/app.js` | 已实现 | 名称过宽，包含页面、请求、图表和弹窗状态 | DRV-06; DD-07; VER-10 |
| DE-17 | 前端状态 Store | `appStore` | 目标数据结构 | Store | public state / public | `public/state/app-store.mjs` | 目标设计 | 目标名称与职责一致 | DRV-06; DD-07; VER-10 |
| DE-18 | 前端 API 客户端 | `api` | 函数 | Adapter | public / module-internal | `public/app.js` | 已实现 | 名称过宽，包含 URL 拼接、错误和 DTO 消费 | DRV-06; DD-07; VER-11 |
| DE-19 | 前端 API 客户端模块 | `requestJson`, `bootstrap`, `loadCandles` | 目标函数 | Adapter | public api / public | `public/api/client.mjs` | 目标设计 | 目标名称与职责一致 | DRV-06; DD-07; VER-11 |

### 6.2 现有到目标的迁移关系

| 设计元素 ID | 现有符号 / 路径 | 目标符号 / 路径 | 替换关系 | 迁移停止线 |
|---|---|---|---|---|
| DE-01 / DE-02 | `runCandidate` / `strategy/engine.mjs` | `BacktestEngine.run` / `strategy/core/backtest-engine.mjs` | split | 引擎不再导入 ladder；旧入口仅保留为薄适配并在停止线删除 |
| DE-04 / DE-05 | `ladderRules` / `strategy/ladder-rules.mjs` | `ladderRuleSet` / `strategy/rules/ladder/ladder-rule-set.mjs` | modify + move | ladder 不再接收 `cycle`、`pending`、`cash`、`cost` 等引擎内部对象 |
| DE-06 | `execution` / `strategy/execution.mjs` | 执行合同与 `strategy/execution/` 适配器 | split | 规则不再导入执行模块；执行不再修改或推导账户状态 |
| DE-07 / DE-08 | 扁平格式与 `strategy/replay.mjs` | `StrategyConfig/v2` 与独立配置、回测、报告模块 | split | v2 成为默认；v1 适配器达到声明的弃用停止线后删除 |
| DE-09 | `prepareBacktestDays` / `lib/backtest-data.mjs` | 市场到回测输入适配器 / `market/adapters/` | move | `market` 不再依赖 `strategy`；输入合同由市场域拥有 |
| DE-10 / DE-11 / DE-12 | `marketCatalog`, `instruments` / `lib/market.mjs` | Catalog、Provider、Repository 分离 / `market/` | split | 新增一个证券只需配置目录项，不修改同步、HTTP、回测核心 |
| DE-13 / DE-14 | `backtestStore`, `chartBook` / `lib/backtest-results.mjs` | 仓储与 DTO mapper 分离 | split | 存储不再读取 `market.candles()` 行为；前端不直接消费持久化对象 |
| DE-15 | `createServer` / `server.mjs` | `server/` adapters + `application/` services | split | 路由文件不再直接调用 `node:fs` 写业务数据或构造领域结果 |
| DE-16 / DE-17 | `state` / `public/app.js` | `appStore` / `public/state/app-store.mjs` | modify + move | 页面组件不直接修改全局对象；状态变化通过 store action |
| DE-18 / DE-19 | `api` / `public/app.js` | API client / `public/api/client.mjs` | move | 视图和图表不拼接 URL；所有响应经过 DTO 校验或映射 |

### 6.3 内部对象的可见性、替换方式和依赖停止线

- 规则实现只能依赖 `strategy/contracts` 和纯计算工具；
- 引擎只能依赖合同、账本和注入的规则/执行实现；
- 应用服务通过端口选择具体适配器，不导入具体文件系统或 BaoStock 协议代码；
- 目标模块未落地前不得在文档、注释或代码中写成已存在；
- 兼容适配器必须有调用方清单、移除条件和验证入口。

## 7. 数据设计

### 7.1 数据模型、身份、版本与摘要

目标领域数据分为：

| 数据 | 身份与版本 | 所有者 |
|---|---|---|
| `Instrument` | `symbol` + 市场 | 证券目录 |
| `MarketSnapshot` | `symbol` + 来源 + 复权口径 + 快照摘要 | 行情领域 |
| `MarketDay` / `MarketBar` | 时间戳 + OHLCV | 行情领域 |
| `CorporateAction` | 日期 + 证券 + 行为 | 行情领域 |
| `BacktestInput` | 输入摘要 + schema 版本 | 回测输入适配器 |
| `StrategyConfig` | 策略 ID + 版本 + schema 版本 | 策略文件 |
| `OrderIntent` | 规则事件序号 + 意图类型 | 规则 |
| `Fill` | 成交时间 + 订单身份 + 成交事实 | 撮合 |
| `PortfolioSnapshot` | 事件序号 + 现金、持仓、成本 | 账本 |
| `BacktestResult` | 结果 ID + 输入/配置/引擎摘要 | 回测引擎 |
| `BacktestRun` | 运行 ID + 快照身份 + 比较键 | 回测仓储 |
| `ForecastRecord` | 记录 ID + 实际记录时间 | 个人记录仓储 |

### 7.2 机器合同、持久化、一致性、保留与敏感性

- 机器合同以 `contracts/*.schema.json` 或等价单一权威定义为准，正文不复制完整字段表；
- 领域对象不得直接持久化为 API DTO；
- 回测结果 ID 继续由策略、输入、配置、快照和摘要共同决定；
- `comparisonKey` 只表达可比较口径，不表达策略优劣：撮合口径（费用、滑点、参与率、价格笼子、成交严格性）计入比较键；下单时点（`delay`）属于策略选择，由撮合适配器以 `timingParameters` 声明，不计入比较键，但结果 ID 仍覆盖完整配置；
- 个人记录继续采用追加式 JSONL，不覆盖原预测；
- 行情、回测和个人记录继续分目录保存；
- 记录中的来源、时间和实际价格属于敏感业务事实，不向远端同步。

## 8. 行为、状态与并发设计

### 8.1 关键时序、生命周期与状态机

目标回测时序：

```mermaid
sequenceDiagram
  participant App as BacktestService
  participant Engine as BacktestEngine
  participant Rule as StrategyRuleSet
  participant Exec as ExecutionAdapter
  participant Ledger as PortfolioLedger
  App->>Engine: run(input, config, profile)
  Engine->>Rule: createState(context)
  loop 每个市场事件
    Engine->>Rule: onBar(context)
    Rule-->>Engine: OrderIntent[] + diagnostics
    Engine->>Exec: tryFill(intent, marketContext)
    Exec-->>Engine: Fill | Rejection
    Engine->>Ledger: apply(fill)
    Ledger-->>Engine: PortfolioSnapshot
    Engine->>Rule: onFill(fill, context)
  end
  Engine->>Ledger: finalize(marketClose)
  Engine-->>App: BacktestResult
```

订单意图状态：

```mermaid
stateDiagram-v2
  [*] --> Created
  Created --> Accepted
  Created --> Rejected
  Accepted --> Filled
  Accepted --> Expired
  Accepted --> Cancelled
  Rejected --> [*]
  Filled --> [*]
  Expired --> [*]
  Cancelled --> [*]
```

非法状态：

- `Created` 不得直接修改账本；
- `Filled` 不得由规则回退；
- `Rejected`、`Expired`、`Cancelled` 不得产生成交；
- 同一订单不得重复应用两次。

### 8.2 原子性、并发、幂等、超时、取消、失败与恢复

- 单次回测是确定性的顺序事件处理，不引入并发撮合；
- 账本应用成交必须原子更新现金、持仓、成本和周期；
- 同一 `Fill` 重复应用必须被拒绝或幂等；
- 外部行情 Provider 的超时和中断不得产生半写入缓存；
- 文件仓储继续使用临时文件加原子替换；
- HTTP 请求失败不得改变领域状态；
- 取消回测只停止后续事件，不回滚已产生的诊断记录。

## 9. 集成与适配器设计

### 9.1 输入准入、执行与输出发布接缝

- `MarketProvider` 负责获取和标准化外部数据，不负责回测；
- `MarketRepository` 负责缓存读写和替换，不负责策略判断；
- `BacktestInputAdapter` 负责把 `MarketSnapshot` 转换为 `BacktestInput`；
- `ExecutionAdapter` 负责成交，不负责账户记账；
- `BacktestRepository` 负责结果和快照，不负责生成 DTO；
- `DTO mapper` 负责对外形状，不修改领域结果。

### 9.2 适配器发现、选择、歧义与外部故障隔离

- Provider 选择由显式配置决定，不根据文件存在或网络可达性隐式切换；
- 同一证券存在多个来源时，必须显式声明主来源和冲突策略；
- 外部 Provider 失败只影响同步用例，不改变已有有效缓存；
- 同步成功必须经过完整校验后才能原子替换缓存；
- 应用服务不得把“文件存在”视为“数据有效”。

## 10. 部署、配置与运行时设计

### 10.1 产物、进程、实例、配置与组合

- 继续使用单 Node.js 进程和本机浏览器，不引入独立数据库进程；
- 配置组合由应用服务完成，领域核心不读取环境变量；
- 环境变量只由组合根读取并注入仓储、Provider 和 HTTP 适配器；
- 目标目录调整不改变本机数据目录隔离规则；
- CLI 和 HTTP 共享应用服务，不复制回测装配逻辑。

### 10.2 启动、就绪、关闭、清理与运行失败模型

- 组合根按配置创建目录、仓储、Provider、应用服务和 HTTP server；
- 启动失败必须指出具体配置、目录或合同错误；
- HTTP 就绪只表示本地服务可接受请求，不表示行情已同步或回测结果有效；
- 关闭时不得删除用户记录、行情或回测结果；
- 临时文件在成功和失败路径都必须清理。

## 11. 安全与审计设计

### 11.1 身份认证、授权、威胁与敏感数据保护

- 当前本机研究台不提供多用户身份模型；
- API 继续限制本机 Host，POST 继续执行同源和 JSON 类型检查；
- 远端 push、PR、release 和 tracker 写入不属于运行时授权；
- 个人记录、行情缓存和回测结果继续分目录保存；
- 日志不得输出凭据、完整个人记录或外部 Provider 认证信息。

### 11.2 审计事件与失败关闭

- 预测记录和评价继续保存实际记录时间，不覆盖历史；
- 回测结果继续保存策略、配置、输入、引擎和规则摘要；
- 合同校验失败、越权目录、未知 Provider 和非法状态必须失败关闭；
- 诊断事件可以记录阻断原因，但不得伪造成交或验收结论。

## 12. 质量属性与资源边界

### 12.1 性能、容量、可用性与恢复

| 属性 | 可验证约束 |
|---|---|
| 确定性 | 相同输入、配置和代码基线产生相同结果摘要 |
| 性能 | 不在本轮设定吞吐目标；迁移不得使现有测试基线出现数量级退化 |
| 容量 | 单次回测内存占用应与输入区间和 trace 级别线性相关 |
| 可用性 | 单个 Provider 失败不影响已有本机缓存读取 |
| 恢复 | 原子写入失败后保留原有效文件，并清理临时文件 |

### 12.2 可观测性、可维护性、可测试性与兼容性

| 属性 | 可验证约束 |
|---|---|
| 可观测性 | 订单意图、成交、阻断和账本变化均可追踪到事件序号 |
| 可维护性 | 禁止规则导入引擎/执行，禁止领域核心导入 IO/HTTP |
| 可测试性 | 规则、撮合、账本、应用服务和 HTTP 可分别通过稳定接口测试 |
| 兼容性 | v1 策略文件和已保存回放只在声明的兼容范围内可读取 |
| 命名 | 目标代码符号必须与实际职责一致，名称不能代替行为证据 |

## 13. 演进、迁移与停止线

### 13.1 分阶段迁移

| 阶段 | 目标 | 主要产物 | 停止线 | 状态 |
|---|---|---|---|---|
| M0 特征基线 | 固定当前可观察行为 | 黄金结果、配置快照、API DTO 快照、依赖图检查 | 当前行为变化可被定位；未建立基线前不移动核心模块 | 已实现，机器验证 |
| M1 合同与账本 | 提取领域合同和 `PortfolioLedger` | 合同模块、账本、账本行为测试 | 引擎不再内联唯一账本；黄金结果保持一致 | 已实现，机器验证 |
| M2 规则与执行 | 迁移 ladder 到意图合同，隔离执行 | 规则适配器、执行合同、第二个规则夹具 | 新规则无需修改引擎；ladder 黄金结果保持一致 | 已实现，机器验证 |
| M3 策略文件 v2 | 拆分参数命名空间 | schema、分组校验、迁移测试 | v2 成为默认；兼容范围和移除版本明确 | 已实现，机器验证 |
| M4 行情边界 | 分离 Catalog、Provider、Repository 和输入适配器 | 行情端口、BaoStock 适配器、文件仓储 | 新增证券无需修改同步、HTTP 和回测核心 | 已实现，机器验证 |
| M5 应用与 HTTP | 提取应用服务、仓储和路由适配器 | application、storage、server 模块 | 路由不再直接写文件或构造领域结果 | 已实现，机器验证 |
| M6 前端 | 分离 API、状态、视图和图表 | API client、store、views、charts | 视图不拼接 URL、不直接修改全局状态 | 已实现，机器验证 |
| M7 清理 | 删除达到停止线的旧入口和兼容层 | 依赖清理、文档回写、最终回归 | 仓库无旧入口引用，兼容清单为空，验证通过 | 已实现，机器验证 |

每个阶段必须独立可运行，不要求后续阶段先完成。阶段状态只能描述为已实现、机器验证、待人工验收或阻塞，不因文件存在自动视为完成。

### 13.2 兼容边界与明确停止线

用户已确认**不保留任何兼容层**：`StrategyConfig` 直接升级到 v2，旧扁平格式、旧环境变量、旧入口和旧目录一律移除，不提供只读适配器。因此本文不设兼容清单，兼容层记录要求不再适用。

仍然生效的停止线：

- 兼容代码开始包含新的业务判断；
- 同一字段在领域、存储和 API 中出现不同语义；
- 迁移后仍需要双写才能保持正确性。

## 14. 追溯关系与设计验证条件

### 14.1 设计驱动到设计元素与验证的映射

| 驱动 | 决策 | 主要设计元素 | 验证条件 |
|---|---|---|---|
| DRV-01 | DD-01, DD-02 | DE-01 至 DE-06 | VER-01, VER-02, VER-03, VER-04 |
| DRV-02 | DD-03 | DE-07, DE-08 | VER-05 |
| DRV-03 | DD-04 | DE-09, DE-13, DE-14 | VER-06, VER-08 |
| DRV-04 | DD-05 | DE-10 至 DE-12 | VER-07 |
| DRV-05 | DD-06 | DE-15 | VER-09 |
| DRV-06 | DD-07 | DE-16 至 DE-19 | VER-10, VER-11 |
| DRV-07 | DD-01 | DE-02, DE-05 | VER-02 |
| DRV-08 | DD-08 | M0 至 M7 | VER-12 |

### 14.2 可验证条件

| ID | 验证条件 |
|---|---|
| VER-01 | 引擎核心不导入具体 ladder 规则，依赖检查通过 |
| VER-02 | 使用一个不产生订单的规则和一个固定意图规则，无需修改引擎即可运行 |
| VER-03 | 账本对买入、卖出、分红、拆股、部分卖出和清仓保持现金、持仓和成本不变量 |
| VER-04 | 执行适配器只返回成交或拒绝原因，不修改账本；规则不导入执行模块 |
| VER-05 | v2 策略文件按分组校验；未知字段、非法值和跨命名空间冲突继续被拒绝；旧扁平格式一律拒绝 |
| VER-06 | 行情到回测输入的转换不依赖 `strategy/`，并继续校验公司行为和窗口完整性 |
| VER-07 | 通过目录配置新增第三个证券夹具时，同步、HTTP 和回测核心无需修改 |
| VER-08 | 领域结果、持久化格式和回放 DTO 可独立版本化；mapper 不修改输入 |
| VER-09 | HTTP 路由不直接调用 `node:fs` 写业务数据，应用服务可脱离 HTTP 测试 |
| VER-10 | 前端状态变化通过 store action，视图不直接修改共享状态 |
| VER-11 | API client 统一处理 URL、错误和 DTO；视图与图表不拼接接口地址 |
| VER-12 | 每个迁移阶段都有黄金结果、契约快照、依赖检查和明确停止线 |

验证条件定义“如何证明设计得到实现”，不预填未来测试通过数、日志、截图或人工验收结果。

## 附录 A. 基线代码证据索引（重构前，均已移除）

| 观察 | 基线证据（提交 `9e0ce1d`） |
|---|---|
| 引擎默认导入 ladder 并合并扁平配置 | `strategy/engine.mjs` |
| ladder 读取大量引擎内部状态 | `strategy/ladder-rules.mjs` |
| 规则注册表存在但引擎仍默认绑定 ladder | `strategy/rules.mjs`、`strategy/engine.mjs` |
| 规则依赖执行模块的交易单位函数 | `strategy/ladder-rules.mjs`、`strategy/execution.mjs` |
| 配置、引擎装配、报告和 CLI 混合 | `strategy/replay.mjs` |
| 回测输入适配器反向依赖策略价格工具 | `lib/backtest-data.mjs`、`strategy/pricing.mjs` |
| 证券白名单、标准化、缓存和图表行为混合 | `lib/market.mjs` |
| 回测存储、领域结果和图表 DTO 混合 | `lib/backtest-results.mjs` |
| 路由、校验、持久化和静态资源混合 | `server.mjs`（旧版） |
| 前端 API、全局状态、模板和交互混合 | `public/app.js`、`public/desk-layout.js` |
| 现有回测和 API 验证入口 | `test/backtest.test.mjs`、`test/public.test.mjs`、`test/storage-market.test.mjs` |

## 附录 B. 用户确认结论

| 待确认项 | 结论 |
|---|---|
| 是否接受「规则只产生意图、账本唯一拥有账户事实」的核心边界 | 接受 |
| `StrategyConfig/v2` 的参数分组与兼容策略 | 直接升级到 v2，不保留 v1 兼容，旧配置完全移除 |
| 证券目录改为配置文件或数据库记录 | 改为配置文件 `market/config/instruments.json` |
| 是否允许调整 `lib/`、`strategy/`、`server.mjs` 和 `public/` 的物理目录 | 允许新增并搬移 |
| 本轮实施覆盖范围 | 全量 M0 至 M7 |
| 是否建立正式 WBS、节点合同和验收入口 | 未建立，本轮以测试与依赖检查作为机器验证入口 |

## 15. 实施结果与验证记录

### 15.1 目标结构

| 目录 | 职责 |
|---|---|
| `contracts/` | 跨领域合同 `StrategyConfig/v2` |
| `shared/` | 跨领域纯函数与原子写入、摘要工具 |
| `strategy/contracts/` | `StrategyRuleSet/v1`、`Execution/v1` 合同 |
| `strategy/core/` | 回测引擎与 `PortfolioLedger` |
| `strategy/rules/` | 规则实现、参数合同与注册表 |
| `strategy/execution/` | 保守撮合适配器 |
| `market/` | 证券目录、行情标准化、行情仓储、BaoStock Provider、回测输入适配器 |
| `application/` | 回测、试验、预测、研究台应用服务与 DTO 映射 |
| `storage/` | 行情路径、回测结果、个人记录、策略文件与源码指纹 |
| `server/` | HTTP 路由、协议工具与静态资源适配器 |
| `public/api`、`public/state`、`public/views`、`public/charts` | 前端 API 客户端、状态、视图与图表 |
| `scripts/` | 依赖检查、行情同步与回测命令行组合根 |

### 15.2 验证结果

| 验证项 | 结果 | 证据 |
|---|---|---|
| 黄金结果零漂移 | 8 项摘要全部一致（summary、trades、cycles、orders、blocks、daily、marks、book），按显式本金 100,000 元采集 | `test/baseline.test.mjs` |
| 契约快照 | 回测报告与 HTTP DTO 字段形状不变 | `test/baseline.test.mjs` |
| VER-01 / VER-09 依赖方向 | 8 条规则、34 个文件无违规 | `scripts/check-dependencies.mjs` |
| VER-02 规则可插拔 | `hold` 规则无需改引擎即可运行且不产生成交 | `test/backtest.test.mjs` |
| VER-03 账本不变量 | 买入、分红、拆股、部分卖出、清仓与只读快照均通过 | `test/architecture.test.mjs` |
| VER-04 撮合隔离 | 撮合只返回成交或 `null`，账本快照前后一致 | `test/architecture.test.mjs` |
| VER-05 策略文件 v2 | 未知参数、非法值、跨分组冲突与旧扁平字段均被拒绝 | `test/backtest.test.mjs` |
| VER-06 行情边界 | 回测输入转换不依赖 `strategy/`，公司行为与窗口完整性继续校验 | `test/backtest.test.mjs` |
| VER-07 目录扩展 | 目录配置新增第三个证券，回测核心与 HTTP 适配器均无需修改 | `test/architecture.test.mjs` |
| VER-08 DTO 分层 | 回放 DTO 由应用层 mapper 生成，仓储只负责持久化 | `application/mappers/backtest-replay.mjs` |
| VER-10 / VER-11 前端分层 | 视图与图表不拼接接口地址，状态变化统一经 store action | `public/` 四层结构 |
| 方案目录与同口径判定 | 目录枚举与校验清单、不同 `delay` 同比较键、不同费用参数不同比较键、方案清单接口与方案页只读渲染均通过 | `test/schemes.test.mjs` |
| 分档样本 | 20 只证券覆盖暴涨至大跌 8 个档位，市值 281 亿至 19,276 亿；既有两份行情校验清单指纹不变 | `scripts/tuning/bucket-review.mjs` |
| 信号质量 | 上涨单元 +1.48%、下跌单元 −1.37%；证券级相关系数 0.095；买入信号后 5/10/20 日收益均劣于无条件基准 | `scripts/tuning/signal-quality.mjs` |
| 前端渲染 | 走势、成交回放、预测台账、方案、方法实验室与弹窗均正常渲染，无页面错误与失败请求；方案页点击回放可切到对应成交回放并列出全部同口径方案 | 无头浏览器实测 |
| 全量测试 | 21 项全部通过 | `npm test` |

### 15.3 已知限制

- 真实行情同步依赖 BaoStock 匿名接口，本轮未做联网同步验证。
- `StrategyConfig/v2` 不提供 v1 转换，旧策略文件需要按分组手工迁移。
- 已保存的旧版回测结果格式为 `BacktestResult/v1`，新版仓储只写入 `BacktestResult/v2`，旧结果文件不会自动迁移。
- 方案清单只读：界面不提供「设为默认」，当前加载项由服务启动时加载的策略文件决定；候选方案要产生可对照的回放，需用 `npm run replay -- --config … --save` 生成结果。
- 策略不区分市况：上涨单元 +1.48%、下跌单元 −1.37%，证券级相关系数仅 0.095。上涨时几乎不参与（平均投入 4.8%~7.2%），下跌时同样亏损，只是幅度小于标的。
- 入场信号没有方向预测力：`priorBand` 买入信号出现后，标的 5/10/20 日收益系统性低于同期无条件基准（−0.40% / −0.51% / −0.48%），逐证券 10/19 只劣于基准。盈利来自低仓位而不是判断准确。
- 趋势过滤不能兼顾追高与避跌：`betaRegime: trend` 把上涨单元从 +1.63% 提到 +2.05%，下跌单元同时从 −1.04% 恶化到 −2.80%；`regimeSwitch` 两头都缩（上涨 +0.34%、下跌 +0.10%，平均投入 2.1%）。
- 追高机制未激活：`breakout` 与 `breakoutRetest` 在 20 只样本上零成交，特征参数走默认值，与 `betaSlots [0,1]` + `delay 2` 的窗口组合不匹配，尚未实测其捕获率。
