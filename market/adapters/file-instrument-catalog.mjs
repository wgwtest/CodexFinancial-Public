// 证券目录文件适配器：读取目录配置并生成目录端口。
// 新增证券只需修改配置文件，同步、HTTP 与回测核心都不需要改动。
import fs from 'node:fs';
import { createInstrumentCatalog } from '../contracts/instrument-catalog.mjs';

/**
 * @param {string|URL} file InstrumentCatalog/v1 配置文件
 */
export function readInstrumentCatalog(file) {
  return createInstrumentCatalog(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
}
