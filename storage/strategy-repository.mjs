// 策略文件仓储：只负责读取与解析 JSON，不校验业务合同，也不依赖策略领域。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function toPath(file) {
  return file instanceof URL ? fileURLToPath(file) : path.resolve(file);
}

/**
 * 创建策略文件仓储。
 * @param {string|URL} defaultFile 默认策略文件
 */
export function createStrategyRepository(defaultFile) {
  const defaultPath = toPath(defaultFile);

  function read(file = defaultFile) {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  }

  /**
   * 枚举默认策略文件所在目录下的全部策略文件。
   * 解析失败的文件保留在清单中并附带原因，由应用层决定如何呈现。
   * @returns {{file: string, path: string, config?: object, error?: string}[]}
   */
  function list() {
    const directory = path.dirname(defaultPath);
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
      .map(entry => entry.name)
      .sort()
      .map(name => {
        const file = path.join(directory, name);
        try {
          return { file: name, path: file, config: read(file) };
        } catch (error) {
          return { file: name, path: file, error: error.message };
        }
      });
  }

  return { read, list, defaultFile, defaultName: path.basename(defaultPath) };
}
