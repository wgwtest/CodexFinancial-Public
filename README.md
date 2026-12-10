# TradeLab

TradeLab 是一个本地运行的**短期交易策略工具**，用于查看历史行情、比较交易方法、回测策略、复盘买卖点，以及记录和评价短期交易预测。太极股份（002368.SZ）、海康威视（002415.SZ）和上证指数是内置示例标的，不代表工具专注于某一只股票。

## 代码、行情、个人记录

| 内容 | 位置 |
| --- | --- |
| 工程代码、配置、数据接口、策略文档 | 本仓库 |
| 示例证券和上证历史行情 | 本机应用数据目录下的 `TradeLab/market/`，由下载命令从 BaoStock 获取 |
| 回测结果与行情快照 | 本机应用数据目录下的 `TradeLab/backtests/`，通过回测命令保存 |
| 交易预测和到期评价 | 本机应用数据目录下的 `TradeLab/personal/records.jsonl`，按证券查询与导出 |

Windows 的应用数据目录为 `%LOCALAPPDATA%`，Linux 和 macOS 默认使用 `~/.local/share`。可用 `TRADELAB_MARKET_DIR`、`TRADELAB_BACKTEST_DIR` 和 `TRADELAB_PERSONAL_DIR` 指定不同目录。旧的 `CODEXFINANCIAL_*` 环境变量仍兼容，但新变量优先。

服务拒绝把个人记录放到 Git 仓库内或行情目录下。本机应用没有向远端同步个人记录的功能。若旧公开版的 `data/records.jsonl` 存在，首次启动会把它复制至新目录，保留原文件和已有新记录。原 `CodexFinancial/` 数据目录不会自动移动；升级后可将其中的 `market/`、`backtests/`、`personal/` 复制到 `TradeLab/`，或通过旧环境变量继续使用原目录。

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

同步会为指定区间生成两份独立缓存，并多取 60 个自然日作预热。成功校验后才替换对应股票文件。GitHub 提供下载工具与格式，行情由使用者自行获取。公开版提供不变价、动量、均值回归三种基线的历史评分，成绩只描述所选区间。

## B7-High 回测

[正式策略文档（Word）](docs/B7-High.docx)记录了入场、加仓、止盈止损和两个固定本金情景。回测引擎使用 100 股交易单位、T+1、佣金税费及保守成交假设。32 手、64 手指两组模拟本金的折算口径。

```sh
npm test
npm run replay -- --demo 32
npm run replay -- --symbol 002368.SZ 32 2026-01-05 2026-12-09 --save
npm run replay -- --symbol 002415.SZ 32 2026-01-05 2026-12-09 --save
npm run replay -- path/to/days.json 64 2026-01-05 2026-12-08
```

当前缓存提供日线及 30 分钟撮合数据。回测入口从已完成交易日计算 ATR，并核对除权参考价；遇到缺失分钟线、未同步的公司行为或预热不足时会停止并标明原因。自备输入可加五分钟数据，结果会注明实际撮合粒度。

使用 `--save` 将结果和该次的行情快照存到本机。切换到相应证券并刷新，可在「成交回放」选择任一版本，查看买卖点、扣费后收益、最大回撤与最高投入金额。页面仅在数据、区间、资金和撮合设置一致时标出同口径对照。

### 调参和版本对比

默认参数在 [strategy/b7-high.json](strategy/b7-high.json)。复制一份配置，改 `version` 并保存为新文件。同一套引擎即可重跑。配置可以放在项目目录外。

- `parameters`：入场、加仓、退出和风控规则。
- `profiles`：资金情景。各情景的 `capital` 是本金，`parameters.betaWeights` 第一个数是首仓比例，其余依次为补仓比例。情景参数可以覆盖通用策略参数，同名数组会整组替换。未知参数、错拼字段和不合法的值会在回测前报错。
- `execution`：撮合延迟、滑点、最低佣金和历史税费口径。对比策略时保持这些设置一致。

```sh
npm run replay -- --config ./b7-v2.json --symbol 002368.SZ 32 2026-01-05 2026-12-09 --save
npm run replay -- --config ./b7-v2.json path/to/days.json 64 2026-01-05 2026-12-08
```

结果带策略 ID、版本、资金情景、实际生效参数和数据指纹。规则模块负责入场、补仓和退出意图，撮合模块负责限价、滑点及税费，回测循环负责现金、持仓和交易记录。新规则实现相同接口后，在 [strategy/rules.mjs](strategy/rules.mjs) 注册即可复用撮合与结果展示。当前引擎仍沿用阶梯策略的持仓周期和冷却流程。

自带回测数据应为按日期正序排列的 JSON 数组。可导出合成示例查看完整输入结构。

```sh
node --input-type=module -e "import {writeFileSync} from 'node:fs'; import {demoDays} from './lib/demo.mjs'; writeFileSync('sample-input.json', JSON.stringify(demoDays))"
```

每个交易日包括 `date`、`open`、`close`、`reference`（前收或除权参考价）、`atrBefore`（基于已完成交易日的 ATR）和八根依次排列的 30 分钟 `b`。每根记录包括 `stamp`（北京时间结束时刻）、`o/h/l/c/v`（元、股），可在 `fine` 提供同口径五分钟记录。需要处理公司行为时，可传入 `dividend`、`splitRatio` 和停牌标识 `noTrade`。历史复算需要提供相同的行情、预热区间和公司行为数据。下载缓存会经过同一回测输入校验，再交给引擎。
