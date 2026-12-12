// BaoStock 行情 Provider：按 MarketProvider/v1 端口返回原始载荷。
// 只负责协议通信与字段整形，不写缓存、不做标准化，也不依赖策略核心。
import assert from 'node:assert/strict';
import net from 'node:net';
import { crc32, inflateSync } from 'node:zlib';
import { assertMarketProvider } from '../contracts/market-provider.mjs';

const host = 'public-api.baostock.com';
const separator = String.fromCharCode(1);
const terminator = Buffer.from('<![CDATA[]]>\n');
const dayFields = 'date,code,open,high,low,close,preclose,volume,tradestatus,isST';
const barFields = 'date,time,code,open,high,low,close,volume';
const oneDay = 86400000;
const isoDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const dateOf = value => new Date(value).toISOString().slice(0, 10);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
// 匿名登录被限流（10001011）或连接中断时，等待后可以安全重试。
const retryable = error =>
  /10001011/.test(error?.message ?? '') ||
  ['ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(error?.code) ||
  /连接提前结束|请求超时|连接已关闭/.test(error?.message ?? '');

/** 建立连接并记录会话级故障，避免空闲期异常无人接管。 */
function openSocket() {
  const socket = net.createConnection({ host, port: 10030 });
  socket.setTimeout(60000);
  const session = { socket, pending: Buffer.alloc(0), failure: null };
  const note = error => { session.failure ??= error; };
  socket.on('error', note);
  socket.on('end', () => note(new Error('BaoStock 连接提前结束')));
  socket.on('close', () => note(new Error('BaoStock 连接已关闭')));
  return session;
}

/** 在同一条连接上发送一个请求；上一帧的残留字节留给下一次请求。 */
function request(session, type, fields) {
  const { socket } = session;
  const body = fields.join(separator);
  const packet = ['00.9.10', type, String(Buffer.byteLength(body)).padStart(10, '0')].join(separator) + body;
  return new Promise((resolve, reject) => {
    if (session.failure || socket.destroyed) {
      reject(session.failure ?? new Error('BaoStock 连接已关闭'));
      return;
    }
    let buffer = session.pending;
    session.pending = Buffer.alloc(0);
    const onEnd = () => fail(new Error('BaoStock 连接提前结束'));
    const onTimeout = () => fail(new Error('BaoStock 请求超时'));
    function cleanup() {
      socket.off('data', receive);
      socket.off('error', fail);
      socket.off('end', onEnd);
      socket.off('timeout', onTimeout);
    }
    function fail(error) {
      cleanup();
      reject(error);
    }
    function receive(bytes) {
      buffer = Buffer.concat([buffer, bytes]);
      if (buffer.length < 21) return;
      const [, kind, size] = buffer.subarray(0, 21).toString().split(separator);
      const end = 21 + Number(size);
      // 声明长度只覆盖响应体；其后还有 CRC 与 <![CDATA[]]> 终止符。
      if (buffer.length < end) return;
      if (!(kind === '96' ? buffer.subarray(-terminator.length).equals(terminator) : buffer.at(-1) === 10)) return;
      cleanup();
      session.pending = Buffer.alloc(0);
      try {
        const data = buffer.subarray(21, end);
        const parts = (kind === '96' ? inflateSync(data) : data).toString().split(separator);
        assert.equal(parts[0], '0', parts.slice(0, 2).join(' '));
        resolve(parts);
      } catch (error) {
        reject(error);
      }
    }
    socket.on('data', receive);
    socket.once('error', fail);
    socket.once('end', onEnd);
    socket.once('timeout', onTimeout);
    socket.write(packet + separator + crc32(Buffer.from(packet)) + '\n');
  });
}

/** 登录一次并复用会话；被限流时退避重试。 */
async function openSession({ attempts = 6, baseWait = 3000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    const session = openSocket();
    try {
      // BaoStock 文档提供的匿名访问参数，不使用任何本机账户。
      await request(session, '00', ['login', 'anonymous', '123456', '0']);
      return session;
    } catch (error) {
      session.socket.destroy();
      if (attempt >= attempts || !retryable(error)) throw error;
      await pause(baseWait * attempt);
    }
  }
}

async function records(session, type, query) {
  const parts = await request(session, type, [query[0], 'anonymous', '1', '10000', ...query.slice(1)]);
  const payload = parts.find(part => part.startsWith('{'));
  // 成功但无分红时，BaoStock 返回空记录字段和字段说明。
  if (!payload && type === '13' && parts[2] === query[0] && parts[6] === '') return [];
  assert(payload, 'BaoStock 响应缺少行情数据');
  const entries = JSON.parse(payload).record;
  assert(Array.isArray(entries) && entries.length < 10000, '行情返回可能被截断');
  return entries;
}

function historical(session, ticker, fields, from, to, frequency) {
  return records(session, '95', ['query_history_k_data_plus', ticker, fields, from, to, frequency, '3']);
}
async function corporateActions(session, ticker, from, to) {
  const actions = new Map();
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    const rows = await records(session, '13', ['query_dividend_data', ticker, String(year), 'operate']);
    for (const row of rows) {
      const date = row[6];
      if (!date || date < from || date > to) continue;
      const cash = Number(row[9] || 0), bonusShares = Number(row[11] || 0), reserveShares = Number(row[13] || 0);
      assert.equal(row[0], ticker);
      assert([cash, bonusShares, reserveShares].every(x => Number.isFinite(x) && x >= 0), '分红送转字段无效');
      if (!cash && !bonusShares && !reserveShares) continue;
      const action = { date, dividend: cash, splitRatio: 1 + bonusShares + reserveShares };
      // 数据源偶尔把同一笔分红返回多次（公告日期字段不同，除权日与金额相同）；相同则合并，冲突则拒绝。
      const previous = actions.get(date);
      if (previous) {
        assert.equal(previous.dividend, action.dividend, date + ' 的分红金额互相冲突');
        assert.equal(previous.splitRatio, action.splitRatio, date + ' 的送转比例互相冲突');
        continue;
      }
      actions.set(date, action);
    }
    await pause(150);
  }
  return [...actions.values()];
}

/** 会话中途断开时整体重试一次，避免拉取到一半就放弃。 */
async function withSession(run, { attempts = 2 } = {}) {
  for (let attempt = 1; ; attempt++) {
    const session = await openSession();
    try {
      return await run(session);
    } catch (error) {
      if (attempt >= attempts || !retryable(error)) throw error;
      await pause(5000 * attempt);
    } finally {
      // 无论成功或失败都释放连接，避免进程因残留句柄无法退出。
      session.socket.destroy();
    }
  }
}

/**
 * 创建 BaoStock Provider。
 * @param {object} [options]
 * @param {number} [options.warmupDays] ATR 与基准预热天数
 */
export function createBaoStockProvider({ warmupDays = 60 } = {}) {
  return assertMarketProvider({
    describe: () => ({ id: 'baostock', name: 'BaoStock', adjustment: 'unadjusted' }),

    /**
     * 拉取单个证券的原始载荷。
     * @param {object} request
     * @param {object} request.instrument 证券目录项
     * @param {object} request.benchmark 基准指数定义
     * @param {string} request.from 请求起始日期
     * @param {string} request.to 请求结束日期
     */
    async fetchInstrument({ instrument, benchmark, from, to }) {
      assert(isoDate(from) && isoDate(to) && from <= to, '同步区间需要有效起止日期');
      const warmupFrom = dateOf(Date.parse(from) - warmupDays * oneDay);
      return withSession(async session => {
        const index = await historical(session, benchmark.ticker, 'date,close', warmupFrom, to, 'd');
        await pause(150);
        const daily = await historical(session, instrument.ticker, dayFields, warmupFrom, to, 'd');
        await pause(150);
        const actions = await corporateActions(session, instrument.ticker, warmupFrom, to);
        const intraday = [];
        const end = Date.parse(to);
        for (let start = Date.parse(warmupFrom); start <= end; start += 90 * oneDay) {
          const bound = Math.min(end, start + 89 * oneDay);
          intraday.push(...await historical(session, instrument.ticker, barFields, dateOf(start), dateOf(bound), '30'));
          await pause(150);
        }
        assert(intraday.length, instrument.symbol + ' 无30分钟数据');
        return {
          symbol: instrument.symbol, source: 'BaoStock', adjustment: 'unadjusted',
          retrievedAt: new Date().toISOString(), requestedFrom: from, requestedTo: to,
          daily, intraday, benchmark: index, actions,
        };
      });
    },
  });
}
