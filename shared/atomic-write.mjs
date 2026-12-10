// 原子写入：先写临时文件再替换，失败时保留原有效文件并清理临时文件。
// 行情缓存与回测结果共用，不属于任何单一领域。
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

/**
 * @param {string} file 目标文件绝对路径
 * @param {unknown} payload 可 JSON 序列化的内容
 */
export function writeJsonAtomic(file, payload) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(payload) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
