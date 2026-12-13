# TradeLab

TradeLab 是一个本地运行的**短期交易策略工具**，用于查看历史行情、比较交易方法、回测策略、复盘买卖点，以及记录和评价短期交易预测。太极股份（002368.SZ）、海康威视（002415.SZ）和上证指数是内置示例标的，不代表工具专注于某一只股票。

[平台工程一期说明与验收](docs/02_设计说明/TradeLab-平台工程一期.md) · [平台二期与数据核对](docs/02_设计说明/TradeLab-平台工程二期.md) · [策略决策线和逐窗口核对](docs/02_设计说明/TradeLab-策略决策线.md) · [策略状态浮窗](docs/02_设计说明/TradeLab-策略状态浮窗.md) · [浮窗验收](docs/06_测试文档/02_验收入口/S4-策略状态浮窗-验收方法.md) · [历史研究代码归档](research/archive/15ca1b0/README.md)

## 代码、行情、个人记录

| 内容 | 位置 |
| --- | --- |
| 工程代码、策略文件、数据接口、策略文档 | 本仓库 |
| 示例证券和上证历史行情 | 本机应用数据目录下的 `TradeLab/market/`，由下载命令从 BaoStock 获取 |
| 两股固定验证区间、数据指纹与回测摘要 | [market/validation/](market/validation/) |
| 回测结果与行情快照 | 本机应用数据目录下的 `TradeLab/backtests/`，通过回测命令保存 |
| 交易预测和到期评价 | 本机应用数据目录下的 `TradeLab/personal/records.jsonl`，按证券查询与导出 |

Windows 的应用数据目录为 `%LOCALAPPDATA%`，Linux 和 macOS 默认使用 `~/.local/share`。可用 `TRADELAB_MARKET_DIR`、`TRADELAB_BACKTEST_DIR` 和 `TRADELAB_PERSONAL_DIR` 指定不同目录。

服务拒绝把个人记录放到 Git 仓库内或行情目录下。本机应用没有向远端同步个人记录的功能。

## 本地启动

需要 Node.js 22.2 或更高版本。

```sh
npm ci
npm start
```

打开 [TradeLab](http://127.0.0.1:8787/)。无需下载即可用合成数据试用界面。

```sh
npm run market:sync
# 也可以指定首尾日期，末日须早于北京时间当天
npm run market:sync -- 2026-01-01 2026-12-09
```

下载完成后刷新页面，用页头下拉框切换证券。可直接打开 [太极股份示例](http://127.0.0.1:8787/?symbol=002368.SZ)或[海康威视示例](http://127.0.0.1:8787/?symbol=002415.SZ)。行情为不复权历史数据，按北京时间标明最后一根 K 线的时刻。下载股票日线和 30 分钟线，小时线从相邻两根 30 分钟线聚合。上证对照目前提供日线。真实行情模式缺少的指数、板块或策略成交保留为空，合成示例独立显示。数据来源见 [BaoStock](https://pypi.org/project/baostock/)。

同步会为指定区间生成两份独立缓存，并多取 60 个自然日作预热。成功校验后才替换对应股票文件。[太极和海康的固定验证清单](market/validation/)随仓库发布。使用者从行情源下载后，可运行 `npm run market:verify` 核对与参考输入是否一致。公开版提供不变价、动量、均值回归三种基线的历史评分，成绩只描述所选区间。

## B7-High 回测

[正式策略文档（Word）](docs/B7-High.docx)记录了入场、加仓、止盈止损及历史回测口径。回测引擎使用 100 股交易单位、T+1、佣金税费及保守成交假设。网页在「走势」页输入模拟本金（默认 100,000 元），点击「运行回测」，结果自动保存到本机。命令行必须用 `--capital` 传入本金。

```sh
npm test
npm run replay -- --demo --capital 100000
npm run replay -- --symbol 002368.SZ --capital 100000 2026-01-05 2026-12-09 --save
npm run replay -- --symbol 002415.SZ --capital 100000 2026-01-05 2026-12-09 --save
npm run replay -- path/to/days.json --capital 200000 2026-01-05 2026-12-08
```

当前缓存提供日线及 30 分钟撮合数据。回测入口从已完成交易日计算 ATR，并核对除权参考价；遇到缺失分钟线、未同步的公司行为或预热不足时会停止并标明原因。自备输入可加五分钟数据，结果会注明实际撮合粒度。

使用 `--save` 将结果和该次的行情快照存到本机。切换到相应证券并刷新，可在「方案」选择任一版本，查看买卖点、扣费后收益、最大回撤与最高投入金额。页面仅在数据、区间、资金和撮合设置一致时标出同口径对照。

### 调参和版本对比

默认参数在 [strategy/config/b7-high.json](strategy/config/b7-high.json)。复制一份策略文件，改 `version` 并保存为新文件。同一套引擎即可重跑。策略文件可以放在项目目录外。

策略文件格式为 `StrategyConfig/v2`，参数按分组独立校验，不保留旧版扁平字段：

- `ruleSet`：规则集合标识，如 `ladder`。
- `rules`：入场、加仓、窗口结构与仓位规模。`betaWeights` 第一个数为首仓比例，后续数值依次对应各档补仓比例。
- `risk`：风险预算、退出方式、冷却与账户风控。
- `execution`：撮合延迟、滑点、最低佣金和历史税费口径。对比策略时保持这些设置一致。

模拟本金由每次回测独立传入。改动本金会按同一套仓位规则计算可成交手数。接口拒绝旧资金档位和策略内本金。请单独检出原版本用于复现历史回测。

```sh
npm run replay -- --config ./b7-v2.json --symbol 002368.SZ --capital 100000 2026-01-05 2026-12-09 --save
npm run replay -- --config ./b7-v2.json path/to/days.json --capital 200000 2026-01-05 2026-12-08
```

结果带策略 ID、版本、人民币本金、实际生效参数和数据指纹。规则集合只产生交易意图，撮合适配器只产生成交，账本唯一拥有现金、持仓与成本事实。新规则实现 `StrategyRuleSet/v2` 合同后，在 [strategy/rules/registry.mjs](strategy/rules/registry.mjs) 注册即可复用撮合与结果展示，无需修改引擎。

### 目录结构

| 目录 | 职责 |
| --- | --- |
| `contracts/` | 跨领域合同（StrategyConfig/v2） |
| `strategy/core/` | 回测引擎与组合账本，不依赖具体规则 |
| `strategy/rules/` | 规则集合实现与注册表 |
| `strategy/execution/` | 撮合适配器 |
| `market/` | 证券目录、行情标准化、行情仓储与数据源适配器 |
| `application/` | 应用服务与 DTO 映射，不访问文件系统 |
| `storage/` | 行情、回测结果、个人记录与策略文件的持久化 |
| `server/` | HTTP 路由、请求校验与静态资源适配器 |
| `public/api`、`public/state`、`public/controllers`、`public/views`、`public/charts` | 前端 API 客户端、状态、视图与图表 |

证券清单在 [market/config/instruments.json](market/config/instruments.json)，新增证券只需增加目录项。运行 `npm run check:deps` 可校验依赖方向。

自带回测数据应为按日期正序排列的 JSON 数组。可导出合成示例查看完整输入结构。

```sh
node --input-type=module -e "import {writeFileSync} from 'node:fs'; import {demoDays} from './market/adapters/synthetic-market.mjs'; writeFileSync('sample-input.json', JSON.stringify(demoDays))"
```

每个交易日包括 `date`、`open`、`close`、`reference`（前收或除权参考价）、`atrBefore`（基于已完成交易日的 ATR）和八根依次排列的 30 分钟 `b`。每根记录包括 `stamp`（北京时间结束时刻）、`o/h/l/c/v`（元、股），可在 `fine` 提供同口径五分钟记录。需要处理公司行为时，可传入 `dividend`、`splitRatio` 和停牌标识 `noTrade`。历史复算需要提供相同的行情、预热区间和公司行为数据。下载缓存会经过同一回测输入校验，再交给引擎。
