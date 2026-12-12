// 本机单写者。抢锁失败或日志损坏均中止，不能把读失败当作首次使用。
import fs from 'node:fs';
import path from 'node:path';
import { createBacktestRepository } from './backtest-repository.mjs';
import { digest } from '../shared/digest.mjs';
import { writeJsonAtomic } from '../shared/atomic-write.mjs';

const schema = 'ValidationAudit/v1';
export function createValidationRepository(directory) {
  const folder = path.join(directory, 'validation');
  const file = path.join(folder, 'audit.json');
  const lock = path.join(folder, 'writer.lock');
  function list() {
    let contents;
    try { contents = fs.readFileSync(file, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const data = JSON.parse(contents);
    if (data.schema !== schema || !Array.isArray(data.records) || data.hash !== digest(data.records)) {
      throw new Error('验证审计文件损坏，停止评估');
    }
    return data.records;
  }
  function append(record, validate) {
    fs.mkdirSync(folder, { recursive: true });
    try { fs.mkdirSync(lock); }
    catch (error) {
      if (error.code === 'EEXIST') throw new Error('验证审计写入锁已占用');
      throw error;
    }
    try {
      const records = list();
      validate(records);
      records.push({ ...record, at: new Date().toISOString() });
      writeJsonAtomic(file, { schema, records, hash: digest(records) });
    } finally { fs.rmdirSync(lock); }
  }
  return { list, append, savedRuns: createBacktestRepository(directory).list };
}
