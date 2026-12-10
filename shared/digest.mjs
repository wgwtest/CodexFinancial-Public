// 内容摘要：跨领域共享的纯函数，用于结果标识、输入指纹和源码指纹。
import { createHash } from 'node:crypto';

/** @param {unknown} value 可 JSON 序列化的内容 */
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** 判断字符串是否为 64 位十六进制摘要。 */
export const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
