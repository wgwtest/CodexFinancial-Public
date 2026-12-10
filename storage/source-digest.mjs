// 源码指纹：按仓库相对路径读取源码并生成摘要，用于回测结果的引擎与规则溯源。
import fs from 'node:fs';
import { digest } from '../shared/digest.mjs';

/**
 * @param {string|URL} root 仓库根目录
 * @returns {(files: string[]) => string} 接收仓库相对路径列表的指纹函数
 */
export function createSourceDigest(root) {
  return files => digest(files.map(file =>
    fs.readFileSync(new URL(file, root), 'utf8').replace(/\r\n/g, '\n')));
}
