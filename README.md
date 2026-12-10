# CodexFinancial 公开版

太极股份研究台的独立公开版。页面提供 K 线、大盘和板块对照、模型切换与评分，以及 B7-High 阶梯补仓策略的买卖点回放。

## 本地启动

需要 Node.js 22 或更高版本。

```sh
npm ci
npm start
```

打开 [研究台](http://127.0.0.1:8787/) 或 [B7-High 32 手资金情景](http://127.0.0.1:8787/?strategy=32)。页面使用程序生成的虚构行情，可离线生成数据。它用同一组合成行情展示不变价、动量、均值回归三种方法的方向准确率和价格误差。页面的预测成绩和回测收益仅说明演示流程。

手工录入的预测与到期评价写在本机的 `data/records.jsonl`，可从预测详情导出。

## B7-High 回测

[正式策略文档（Word）](docs/B7-High.docx)记录了入场、加仓、止盈止损和两个固定本金情景。回测引擎使用 100 股交易单位、T+1、佣金税费及保守成交假设。32 手、64 手指两组模拟本金的折算口径。

```sh
npm test
npm run replay -- --demo 32
npm run replay -- path/to/days.json 64 2026-01-05 2026-12-08
```

自带数据应为按日期正序排列的 JSON 数组。可先用下列命令导出示例，查看完整输入结构。

```sh
node --input-type=module -e "import {writeFileSync} from 'node:fs'; import {demoDays} from './lib/demo.mjs'; writeFileSync('sample-input.json', JSON.stringify(demoDays))"
```

每个交易日有 `date`、`open`、`close`、`reference`（前收或除权参考价）、`atrBefore`（基于已完成交易日的 ATR）和八根依次排列的 30 分钟 `b`。每根记录包括 `stamp`（北京时间结束时刻）、`o/h/l/c/v`（元、股），可在 `fine` 提供同口径的五分钟记录。需要处理公司行为时，可传入 `dividend`、`splitRatio`，以及停牌标识 `noTrade`。历史复算需要自行提供相同的行情、预热区间和公司行为数据。

公开快照包含应用代码、演示生成器、策略文档和回测引擎。历史行情档案、私有预测及实盘账户资料留在原工作区。
