// 回测结果仓储：只负责结果与行情快照的持久化，不生成对外 DTO，也不计算业务标识。
import fs from 'node:fs';
import path from 'node:path';
import { digest, isDigest } from '../shared/digest.mjs';
import { writeJsonAtomic } from '../shared/atomic-write.mjs';

export const BACKTEST_RESULT_SCHEMA = 'BacktestResult/v3';

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

/**
 * 创建回测仓储。
 * @param {string} directory 回测结果目录
 */
export function createBacktestRepository(directory) {
  const runs = path.join(directory, 'v3', 'runs');
  const snapshots = path.join(directory, 'v3', 'snapshots');

  function get(id, symbol) {
    if (!isDigest(id)) return null;
    const result = readJson(path.join(runs, id + '.json'));
    if (!result || result.schema !== BACKTEST_RESULT_SCHEMA || result.meta?.id !== id ||
        result.meta.symbol !== symbol || !Array.isArray(result.facts?.priceWindows) ||
        !Array.isArray(result.sessions)) return null;
    const { checksum, ...body } = result;
    if (checksum !== digest(body) || digest(result.sessions) !== result.provenance?.digest ||
        digest(result.facts) !== result.meta.factsHash) return null;
    return result;
  }

  function list(symbol) {
    if (!fs.existsSync(runs)) return [];
    return fs.readdirSync(runs, { withFileTypes: true })
      .filter(entry => entry.isFile() && /^[a-f0-9]{64}\.json$/.test(entry.name))
      .flatMap(entry => {
        const result = get(entry.name.slice(0, -5), symbol);
        return result ? [result.meta] : [];
      }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  }

  function candles(id, symbol, frame) {
    const stored = get(id, symbol);
    if (!stored || !isDigest(stored.meta.snapshot)) return null;
    const frames = readJson(path.join(snapshots, stored.meta.snapshot + '.json'));
    if (!frames || digest(frames) !== stored.meta.snapshot) return null;
    return frames[frame] ?? null;
  }

  function has(id) {
    return isDigest(id) && fs.existsSync(path.join(runs, id + '.json'));
  }

  function hasSnapshot(snapshot) {
    return isDigest(snapshot) && fs.existsSync(path.join(snapshots, snapshot + '.json'));
  }

  /** 持久化一次回测结果；标识、快照与 DTO 都由应用层准备好。 */
  function save({ id, meta, result, snapshot, frames }) {
    fs.mkdirSync(runs, { recursive: true });
    fs.mkdirSync(snapshots, { recursive: true });
    if (id !== meta.id || snapshot !== meta.snapshot || digest(frames) !== snapshot) throw new Error('快照与运行标识不匹配');
    const file = path.join(snapshots, snapshot + '.json');
    if (!hasSnapshot(snapshot)) writeJsonAtomic(file, frames);
    else if (digest(readJson(file)) !== snapshot) throw new Error('快照损坏，拒绝覆盖');
    const body = { schema: BACKTEST_RESULT_SCHEMA, meta, ...result };
    writeJsonAtomic(path.join(runs, id + '.json'), { ...body, checksum: digest(body) });
    return meta;
  }

  return { list, get, candles, save, has, hasSnapshot };
}
