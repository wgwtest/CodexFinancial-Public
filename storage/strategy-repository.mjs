// 策略配置仓储：只负责读取与解析 JSON，不校验业务合同，也不依赖策略领域。
import fs from 'node:fs';

/**
 * 创建策略配置仓储。
 * @param {string|URL} defaultFile 默认策略配置文件
 */
export function createStrategyRepository(defaultFile) {
  function read(file = defaultFile) {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  }
  return { read, defaultFile };
}
