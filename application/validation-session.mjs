// 一次验证会话只评估预先声明的配置。无收益排序，也不把最终留出期交给候选比较。
import { runBacktestReport, ENGINE_FILES } from './backtest-service.mjs';
import { assertCapital, checkFields } from '../contracts/run-request.mjs';
import { validDate } from '../market/contracts/instrument-catalog.mjs';
import { digest } from '../shared/digest.mjs';
import { validateStrategy } from '../strategy/backtest.mjs';
import { ruleSets } from '../strategy/rules/registry.mjs';

function register(repository, record) {
  repository.append(record, previous => {
    if (record.kind === 'completed' || record.kind === 'failed') return;
    if (record.kind === 'reserved') {
      const saved = repository.savedRuns(record.symbol);
      if (saved.some(run => run.from <= record.to && record.from <= run.to)) {
        throw new Error('留出区间与本机已保存回测重叠');
      }
    }
    for (const row of previous) {
      if (row.symbol !== record.symbol || !['explored', 'reserved'].includes(row.kind)) continue;
      if (record.kind === 'explored' && row.kind === 'explored') continue;
      if (row.from <= record.to && record.from <= row.to) {
        throw new Error('验证区间与已使用数据重叠 ' + row.kind + ' ' + row.from + ' 至 ' + row.to);
      }
    }
  });
}

const stages = ['train', 'validation', 'holdout'];

export function createValidationSession(input, request, sourceDigest, repository) {
  checkFields(request, ['capital', 'periods', 'strategies', 'windowSessions']);
  const { capital, periods, strategies, windowSessions } = structuredClone(request);
  assertCapital(capital);
  checkFields(periods, stages);
  const data = structuredClone(input);
  let previous;
  for (const stage of stages) {
    const { from, to } = periods[stage] ?? {};
    if (!validDate(from) || !validDate(to) || from > to || previous >= from ||
        from < data.days[0].date || to > data.days.at(-1).date ||
        !data.days.some(day => day.date >= from && day.date <= to)) {
      throw new Error('验证区间须按时间顺序互斥且有行情覆盖 ' + stage);
    }
    checkFields(periods[stage], ['from', 'to']);
    previous = to;
  }
  if (!Array.isArray(strategies) || !strategies.length) throw new Error('缺少待验证配置');
  const registered = new Map(strategies.map(strategy => [digest(strategy), validateStrategy(strategy)]));
  if (registered.size !== strategies.length) throw new Error('重复的验证配置');
  const slices = [];
  if (windowSessions !== undefined) {
    const dates = data.days.map(d => d.date).filter(d => d >= periods.validation.from && d <= periods.validation.to);
    if (!Number.isSafeInteger(windowSessions) || windowSessions < 1 || windowSessions > dates.length) {
      throw new Error('分段窗口须为验证期内的正整数交易日数');
    }
    for (let i = 0; i < dates.length; i += windowSessions) {
      const group = dates.slice(i, i + windowSessions);
      slices.push({ from: group[0], to: group.at(-1), sessions: group.length });
    }
  }
  if (!repository?.append || !repository?.savedRuns) throw new Error('验证流程必须使用持久审计仓储');
  if (!data.symbol || data.symbol === 'user-provided') throw new Error('验证需要明确证券代码');
  const codeHash = () => sourceDigest([...ENGINE_FILES, 'application/validation-session.mjs',
    'application/backtest-service.mjs', ...strategies.flatMap(s => ruleSets[s.ruleSet].files.map(f => 'strategy/' + f))]);
  const code = codeHash();
  const symbol = data.symbol;
  const manifest = { capital, periods, strategies, symbol, code, windowSessions,
    dataHash: digest(data.days.filter(day => day.date <= periods.holdout.to)) };
  const sessionId = digest(manifest);
  // 从首个预热日开始登记。先写入，再向调用方开放任何结果。
  register(repository, { kind: 'explored', sessionId, symbol, manifest,
    from: data.days[0].date, to: periods.validation.to });
  const evaluate = (stage, id, { from, to } = periods[stage]) => {
    const prefix = { ...data, days: data.days.filter(day => day.date <= to) };
    const { report } = runBacktestReport(prefix, {
      from, to, capital, strategy: registered.get(id), source: 'validation', sourceDigest,
    });
    return { sessionId, stage, id, input: report.input, summary: report.summary };
  };
  const results = [...registered.keys()].map(id => {
    const row = { id, train: evaluate('train', id), validation: evaluate('validation', id) };
    if (slices.length) {
      row.windows = slices.map(span => {
        const { summary, input } = evaluate('validation', id, span);
        return { ...span, inputHash: input.digest, summary };
      });
      row.worstWindowReturnPct = Math.min(...row.windows.map(w => w.summary.liquidationReturnPct));
    }
    return row;
  });
  let sealed = false;
  return {
    sessionId, results,
    finalize(id) {
      if (sealed || !registered.has(id)) throw new Error('只能锁定一个已登记方案进行一次最终评估');
      if (codeHash() !== code) throw new Error('源码已变更，须重新登记');
      const selection = { sessionId, symbol, id, ...periods.holdout };
      register(repository, { ...selection, kind: 'reserved' });
      sealed = true;
      let result;
      try { result = evaluate('holdout', id); }
      catch (error) {
        register(repository, { ...selection, kind: 'failed', reason: error.message });
        throw error;
      }
      register(repository, { ...selection, kind: 'completed', result });
      return result;
    },
  };
}
