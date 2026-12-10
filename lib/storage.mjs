import { constants, copyFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const localBase = process.platform === 'win32'
  ? process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local')
  : process.env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share');
const base = path.join(localBase, 'CodexFinancial');

export const marketDirectory = process.env.CODEXFINANCIAL_MARKET_DIR || path.join(base, 'market');
export const personalDirectory = process.env.CODEXFINANCIAL_PERSONAL_DIR || path.join(base, 'personal');

function inside(directory, parent) {
  const relative = path.relative(parent, directory);
  return !relative || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..');
}

export function openPersonalStore(directory, marketDir, legacyFile) {
  mkdirSync(directory, { recursive: true });
  const folder = realpathSync(directory);
  const market = existsSync(marketDir) ? realpathSync(marketDir) : path.resolve(marketDir);
  if (inside(folder, market) || inside(market, folder)) {
    throw new Error('个人记录目录和公共行情目录应分别存放');
  }
  for (let parent = folder; ; parent = path.dirname(parent)) {
    if (existsSync(path.join(parent, '.git'))) throw new Error('个人记录目录须位于 Git 仓库外');
    if (parent === path.dirname(parent)) break;
  }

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
