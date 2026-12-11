// 跨年复核：缓存扩大到 2024-11 之后，确认 2026 区间结果未变，
// 并给出「两年合并」与「2026 独立」两个口径下三套策略文件的对比。
import { baseStrategy, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import { createStrategyRepository } from '../../storage/strategy-repository.mjs';
import { validateStrategy } from '../../strategy/backtest.mjs';
import fs from 'node:fs';

const pct = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const capitalOf = profileId => (profileId === '64' ? 157568 : 78784);
const load = name => validateStrategy(
  createStrategyRepository(new URL('../../strategy/config/' + name + '.json', import.meta.url)).read());

const STRATEGIES = { 基线: baseStrategy, 候选A: load('b7-high-tuned-a'), 候选B: load('b7-high-tuned-b') };

const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31', label: '2025 全年' },
  y2026: { from: '2026-01-05', to: '2026-12-09', label: '2026 全年' },
  both: { from: '2025-01-02', to: '2026-12-09', label: '两年合并' },
};

function summarize(strategy, window) {
  const rows = [];
  for (const symbol of SYMBOLS) {
    for (const profileId of PROFILES) {
      rows.push({ symbol, profileId, ...evaluate(strategy, symbol, profileId, window) });
    }
  }
  const capital = rows.reduce((sum, r) => sum + capitalOf(r.profileId), 0);
  const net = rows.reduce((sum, r) => sum + r.net, 0);
  return {
    rows, net, returnPct: net / capital * 100,
    worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
    minReturnPct: Math.min(...rows.map(r => r.returnPct)),
    trades: rows.reduce((sum, r) => sum + r.trades, 0),
    profitable: rows.filter(r => r.net > 0).length,
  };
}

const out = {};
for (const [key, window] of Object.entries(WINDOWS)) {
  console.log(`=== ${window.label}（${window.from} ~ ${window.to}）===`);
  const base = summarize(STRATEGIES.基线, window);
  out[key] = {};
  for (const [name, strategy] of Object.entries(STRATEGIES)) {
    const s = summarize(strategy, window);
    out[key][name] = {
      net: s.net, returnPct: s.returnPct, worstDDPct: s.worstDDPct,
      minReturnPct: s.minReturnPct, trades: s.trades, profitable: s.profitable,
      rows: s.rows.map(r => ({ symbol: r.symbol, profileId: r.profileId, net: r.net, returnPct: r.returnPct, maxDDPct: r.maxDDPct, trades: r.trades })),
    };
    const delta = s.net - base.net;
    console.log(`  ${name.padEnd(6)} 收益 ${pct(s.returnPct).padStart(8)}  净额 ${s.net.toFixed(0).padStart(7)}  ` +
      `最差回撤 ${s.worstDDPct.toFixed(2)}%  成交 ${String(s.trades).padStart(3)}  盈利 ${s.profitable}/4` +
      (name === '基线' ? '' : `  | 较基线 ${delta >= 0 ? '+' : ''}${delta.toFixed(0)}`));
  }
  console.log();
}

console.log('=== 2026 区间逐组合（复核是否与调优报告一致）===');
for (const [name] of Object.entries(STRATEGIES)) {
  console.log(name);
  for (const r of out.y2026[name].rows) {
    console.log(`  ${r.symbol} p${r.profileId}: 净额 ${r.net.toFixed(2)}  回撤 ${r.maxDDPct.toFixed(2)}%  成交 ${r.trades}`);
  }
}

console.log();
console.log('=== 两年合并逐组合不劣检验 ===');
for (const name of ['候选A', '候选B']) {
  let worse = 0, ddWorse = 0;
  const base = out.both.基线.rows, cand = out.both[name].rows;
  for (let i = 0; i < cand.length; i++) {
    const d = cand[i].net - base[i].net;
    const dd = cand[i].maxDDPct - base[i].maxDDPct;
    if (d < -1e-6) worse++;
    if (dd > 1e-6) ddWorse++;
    console.log(`  ${name} ${cand[i].symbol} p${cand[i].profileId}: ${base[i].net.toFixed(0)} -> ${cand[i].net.toFixed(0)} ` +
      `(${d >= 0 ? '+' : ''}${d.toFixed(0)}) ${d >= -1e-6 ? 'ok' : '变差'} | 回撤 ${base[i].maxDDPct.toFixed(2)}% -> ${cand[i].maxDDPct.toFixed(2)}%`);
  }
  console.log(`  ${name}: 收益变差 ${worse}/4，回撤恶化 ${ddWorse}/4`);
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/cross-year.json',
  JSON.stringify(out, null, 1));
console.log();
console.log('saved cross-year.json');
