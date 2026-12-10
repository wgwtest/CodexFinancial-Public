// 个人记录仓储：追加式 JSONL，不覆盖原预测，也不写入行情或回测目录。
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

/**
 * 创建个人记录仓储。
 * @param {string} file records.jsonl 的绝对路径
 */
export function createPersonalRepository(file) {
  function readAll() {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
  }

  /** 按证券隔离事件：预测及其到期评价。 */
  function eventsFor(symbol) {
    const all = readAll();
    const ids = new Set(all.filter(e => e.type === 'forecast' && (e.symbol ?? 'DEMO') === symbol).map(e => e.id));
    return all.filter(e => e.type === 'forecast' ? ids.has(e.id) : e.type === 'evaluation' && ids.has(e.forecastId));
  }

  function append(entry) {
    fs.appendFileSync(file, JSON.stringify(entry) + '\n', { mode: 0o600 });
    return entry;
  }

  return { readAll, eventsFor, append, newId: () => randomUUID() };
}
