// 本机数据目录：行情、回测结果和个人记录继续分目录隔离。
// 环境变量只由组合根读取，领域核心不直接读取配置。
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const localBase = process.platform === 'win32'
  ? process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local')
  : process.env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share');
const base = path.join(localBase, 'TradeLab');

export const marketDirectory = process.env.TRADELAB_MARKET_DIR || path.join(base, 'market');
export const backtestDirectory = process.env.TRADELAB_BACKTEST_DIR || path.join(base, 'backtests');
export const personalDirectory = process.env.TRADELAB_PERSONAL_DIR || path.join(base, 'personal');

function inside(directory, parent) {
  const relative = path.relative(parent, directory);
  return !relative || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..');
}

function canonical(directory) {
  if (existsSync(directory)) return realpathSync(directory);
  const parent = path.dirname(path.resolve(directory));
  return parent === path.resolve(directory) ? parent : path.join(canonical(parent), path.basename(directory));
}

function verifyWorkspace(directory, others, error) {
  const folder = canonical(directory);
  for (const other of others.map(canonical)) {
    if (inside(folder, other) || inside(other, folder)) throw new Error(error);
  }
  for (let parent = folder; ; parent = path.dirname(parent)) {
    if (existsSync(path.join(parent, '.git'))) throw new Error('数据目录须位于 Git 仓库外');
    if (parent === path.dirname(parent)) return folder;
  }
}

export function openBacktestDirectory(directory, marketDir, personalDir) {
  return verifyWorkspace(directory, [marketDir, personalDir], '回测结果、公共行情、个人记录应分别存放');
}

export function openPersonalStore(directory, marketDir) {
  const folder = verifyWorkspace(directory, [marketDir], '个人记录目录和公共行情目录应分别存放');
  mkdirSync(folder, { recursive: true });
  return path.join(folder, 'records.jsonl');
}
