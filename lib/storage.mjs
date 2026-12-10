import { constants, copyFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const localBase = process.platform === 'win32'
  ? process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local')
  : process.env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share');
const base = path.join(localBase, 'TradeLab');

// 保留旧环境变量兼容，已有用户无需立即修改启动配置。
export const marketDirectory = process.env.TRADELAB_MARKET_DIR || process.env.CODEXFINANCIAL_MARKET_DIR || path.join(base, 'market');
export const backtestDirectory = process.env.TRADELAB_BACKTEST_DIR || process.env.CODEXFINANCIAL_BACKTEST_DIR || path.join(base, 'backtests');
export const personalDirectory = process.env.TRADELAB_PERSONAL_DIR || process.env.CODEXFINANCIAL_PERSONAL_DIR || path.join(base, 'personal');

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

export function openPersonalStore(directory, marketDir, legacyFile) {
  const folder = verifyWorkspace(directory, [marketDir], '个人记录目录和公共行情目录应分别存放');
  mkdirSync(folder, { recursive: true });

  const store = path.join(folder, 'records.jsonl');
  if (legacyFile && existsSync(legacyFile)) {
    try {
      copyFileSync(legacyFile, store, constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  return store;
}
