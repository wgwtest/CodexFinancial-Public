// 说明与撮合解耦。仅对登记版本和相同生效配置显示历史评估。
import { digest } from '../shared/digest.mjs';
import { buildEngineConfig } from './backtest.mjs';

const studies = new Map([
  ['B7-High@1', ['0aa3e69ce02856729cd965ee636b02514499427c5a843d22eaa6540bf02ca89d', '原始对照', '阶梯买入，盈利达标即跟踪，并设置远端限价单。']],
  ['B7-High-TunedA@2', ['749e3b23c1a18e91aa3e86bb48058c6d3581ed5c37aa3ecc5f7ddcdd6e75a412', 'B7-High v1', '同时调整波动预算、补仓距离与盈利门槛。']],
  ['B7-High-TunedB@2', ['b9e98b0e1eec72fbe61baff064556bb0497d9c0a5a913ba708e3e7ebb50de586', 'B7-High v1', '同时调整急跌判定、盈利门槛和目标衰减速度。']],
  ['B7-High-Window@2', ['421a822e5045aee24cab7876298e260661e5e3d7900b5d52541b816114502a89', 'B7-High v1', '同时改变信号时段、报单延迟与远端卖出距离。']],
  ['Rebound-High@1', ['05b09c2703ccd3353cc26a22aa768047b83a0205ea1724d56fb4b66c8cb1e97d', 'B7-High v1', '取消独立补仓期限和远端卖单，先判断延续性，再决定兑现或保护利润。']],
  ['Rebound-075@1', ['fd30f4d59ebe9ad4455f963fce9992afcc42c7f3624304c296c42e51da371679', 'Rebound-High v1', '仅首买回落系数从 0.95 改为 0.75。检验更早入场能否减少踏空，同时控制回撤。']],
]);
// 固定版本首次登记时间。克隆仓库、重新运行或更换标的均不改变顺序。
const registered = new Map([
  ['B7-High@1', ['2026-12-10T18:43:41+08:00', '首次提交 15dc8f0']],
  ['B7-High-TunedA@2', ['2026-12-11T14:37:58+08:00', '首次提交 fb3313d']],
  ['B7-High-TunedB@2', ['2026-12-11T14:37:58+08:00', '首次提交 fb3313d']],
  ['B7-High-Window@2', ['2026-12-11T15:37:14+08:00', '首次提交 392b431']],
  ['Rebound-High@1', ['2026-12-13T11:57:08+08:00', '首次创建策略配置']],
  ['Rebound-075@1', ['2026-12-13T12:34:43+08:00', '首次创建策略配置']],
]);

const pct = n => Number((n * 100).toFixed(4)) + '%';
const origins = [
  ['首买与补仓', 'betaEntry betaBandType betaRegime betaAddMode betaAddUnlimited', '方案设计', '结构对照'],
  ['首买距离', 'betaDepthATR', '实验值', '单因素检验'],
  ['信号与挂单', 'betaSlots delay betaRestBars betaRestIntrabar betaExecutionPriority', '实验值', '联动检验'],
  ['历史与报价', 'betaLookback betaEntryBufferATR', '程序默认', '独立检验'],
  ['补仓与急跌', 'betaAddPct betaAddATR betaAddSpacing betaAddDeadline betaShockATR', '实验值', '分项检验'],
  ['仓位与波动', 'betaWeights betaVolTarget', '实验值', '预算内检验'],
  ['账户预算', 'betaMaxExposure betaCycleBudget betaStressDrop', '风控假设', '固定后压力测试'],
  ['风险退出与重入', 'betaStopPct betaDamageMinAge betaMaxHold betaCooldown betaReentry betaRiskMode', '风控假设', '另组验证'],
  ['盈利目标', 'betaExit betaTakeATR betaTakePct betaTargetFadeDays', '实验值', '分项检验'],
  ['延续与退出', 'betaExtension betaHighTolerance betaTrailATR betaTailDays betaTailCapATR betaProtectTail', '实验值', '分项检验'],
  ['非当前分支', 'betaReboundATR betaLiftATR betaSlowLen betaTrendTolerance betaLockedFrac', '其他分支', '未启用'],
  ['模拟成本', 'commissionMin commissionRate historicalStampTax historicalTransferFee roundFees', '费用假设', '按费率校准'],
  ['模拟成交', 'betaPriceCage strictFill betaMaxParticipation slip penetration fineExecution fixedExitFill', '撮合假设', '校准及压力测试'],
];

export function strategyProfile(config) {
  const key = config.id + '@' + config.version;
  const record = studies.get(key);
  const [registeredAt, timeSource] = registered.get(key) ?? [];
  if (!record || config.ruleSet !== 'ladder') return null;
  const resolved = buildEngineConfig(config);
  const [fingerprint, parent, change] = record;
  const {rules:r, risk:s, execution:e} = resolved;
  const values = {...r, ...s, ...e};
  if (digest(resolved) !== fingerprint) return null;
  const off = new Set(['betaReboundATR','betaLiftATR','betaSlowLen','betaTrendTolerance','betaLockedFrac']);
  if (r.betaAddUnlimited) off.add('betaAddDeadline');
  if (!s.betaTailCapATR) off.add('fixedExitFill');
  const fields = origins.flatMap(([section, keys, source, tuning]) => keys.split(' ')
    .filter(key => Object.hasOwn(values,key)).map(key => {
      const group = Object.hasOwn(r,key) ? 'rules' : Object.hasOwn(s,key) ? 'risk' : 'execution';
      const declared = Object.hasOwn(config[group],key);
      return {key, group, section, value:values[key], declared, source, tuning:off.has(key) ? '未启用' : tuning};
    }));
  const times = ['09:30','10:00','10:30','11:00','13:00','13:30','14:00','14:30'];
  const end = ['10:00','10:30','11:00','11:30','13:30','14:00','14:30','15:00'];
  const slots = r.betaSlots.map(n => n + e.delay);
  const gate = s.betaExtension === 'sessionHigh';
  return {
    family:'均值回归假设 · 阶梯补仓 · 波动率跟踪退出',
    parent,change,fingerprint,fields,registeredAt,timeSource,
    status:'研究候选 · 已做历史回测，未通过独立前瞻验证',
    standard:'按 30 分钟决策，单账户扣费后期末清算净收益为主指标，同时比较最大回撤、成交周期与空仓。对照须统一证券、行情、起止日、本金及成交假设。没有预设实盘合格线。',
    evidence:'太极股份、海康威视 · 2020-01-02 至 2026-12-09。样本参与选型，不能证明跨标的稳定获利。',
    steps:[
      ['首买', '当日参考价 − '+r.betaDepthATR+' × 前一交易日 ATR，向下取分。按 '+slots.map(n=>times[n]).join('、')+' 评估，首单至 '+end[Math.min(7,slots[0]+r.betaRestBars)]+'，有未结买单就跳过后续时点。卖出当天不重买。'],
      ['分批补仓','较上次买价下跌至少 '+pct(r.betaAddPct)+' 与 '+r.betaAddATR+' ATR 中较大者。间隔至少 '+r.betaAddSpacing+' 个交易日，急跌达到 '+r.betaShockATR+' ATR 时暂停。'+(r.betaAddUnlimited?'无单独补仓期限。':'首仓日计 0，至第 '+r.betaAddDeadline+' 个交易日。')],
      ['仓位','各档权重 '+r.betaWeights.map(pct).join(' / ')+'。按波动率缩放，向下取整手，受现金、敞口和压力损失预算约束。'],
      ['盈利目标','含费保本价加上 '+s.betaTakeATR+' ATR 与保本价的 '+pct(s.betaTakePct)+' 中较大者乘衰减系数。系数从 1 按持有交易日数 ÷ '+s.betaTargetFadeDays+' 递减，最低 0.25。'],
      ['达标处理',gate?'可评估窗口收盘达标，与截至当时日高相差不超过 '+s.betaHighTolerance+' 元才跟踪，否则下一可卖窗口申请兑现。跟踪时保护线不低于首次目标，除权息另调整。':'可评估窗口收盘达标即跟踪。另以激活时收盘与保本价较大者加 '+s.betaTailCapATR+' 倍激活时 ATR 计划限价卖出。回落线可能低于激活价。'],
      ['跟踪退出','以跟踪期收盘峰值减 '+s.betaTrailATR+' ATR，并考虑保本保护。收盘触及回落线或跟踪满 '+s.betaTailDays+' 个交易日后申请退出，触发不保证成交价。'],
      ['风控与重入','持仓已过 '+s.betaDamageMinAge+' 个交易日后检查成本损失是否超过 '+pct(s.betaStopPct)+'，持仓满 '+s.betaMaxHold+' 个交易日触发时间退出。亏损等特定退出后冷却 '+s.betaCooldown+' 个交易日，恢复还要通过反弹检查。'],
    ],
  };
}
