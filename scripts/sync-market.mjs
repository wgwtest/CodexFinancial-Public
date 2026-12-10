import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { crc32, inflateSync } from 'node:zlib';
import { instruments, normalizeMarket } from '../lib/market.mjs';
import { marketDirectory } from '../lib/storage.mjs';

const host = 'public-api.baostock.com';
const separator = String.fromCharCode(1);
const terminator = Buffer.from('<![CDATA[]]>\n');
const dayFields = 'date,code,open,high,low,close,preclose,volume,tradestatus';
const barFields = 'date,time,code,open,high,low,close,volume';

function request(socket, type, fields) {
  const body = fields.join(separator);
  const packet = ['00.9.10', type, String(Buffer.byteLength(body)).padStart(10, '0')].join(separator) + body;
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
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
      if (buffer.length < end || (kind === '96' ? !buffer.subarray(-terminator.length).equals(terminator) : buffer.at(-1) !== 10)) return;
      cleanup();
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

async function records(type, query) {
  const socket = net.createConnection({ host, port: 10030 });
  socket.setTimeout(15000);
  try {
    // BaoStock's documented anonymous access parameters, never a local account.
    await request(socket, '00', ['login', 'anonymous', '123456', '0']);
    const parts = await request(socket, type, [query[0], 'anonymous', '1', '10000', ...query.slice(1)]);
    const payload = parts.find(part => part.startsWith('{'));
    // 成功但无分红时，BaoStock 返回空记录字段和字段说明。
    if (!payload && type === '13' && parts[2] === query[0] && parts[6] === '') return [];
    assert(payload, 'BaoStock 响应缺少行情数据');
    const entries = JSON.parse(payload).record;
    assert(Array.isArray(entries) && entries.length < 10000, '行情返回可能被截断');
    return entries;
  } finally {
    socket.destroy();
  }
}

function historical(ticker, fields, from, to, frequency) {
  return records('95', ['query_history_k_data_plus', ticker, fields, from, to, frequency, '3']);
}

async function corporateActions(ticker, from, to) {
  const actions = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    const rows = await records('13', ['query_dividend_data', ticker, String(year), 'operate']);
    for (const row of rows) {
      const date = row[6];
      if (!date || date < from || date > to) continue;
      const cash = Number(row[9] || 0), bonusShares = Number(row[11] || 0), reserveShares = Number(row[13] || 0);
      assert.equal(row[0], ticker);
      assert([cash, bonusShares, reserveShares].every(x => Number.isFinite(x) && x >= 0), '分红送转字段无效');
      if (cash || bonusShares || reserveShares) actions.push({ date, dividend: cash, splitRatio: 1 + bonusShares + reserveShares });
    }
  }
  return actions;
}

const date = value => value.toISOString().slice(0, 10);
const isoDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && date(new Date(value)) === value;
const oneDay = 86400000;
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const [from = today.slice(0, 4) + '-01-01', to = date(new Date(Date.parse(today) - oneDay))] = process.argv.slice(2);
assert(isoDate(from) && isoDate(to) && from <= to && to < today,
  '用法: npm run market:sync -- YYYY-MM-DD YYYY-MM-DD（北京时间，仅已结束日期）');

fs.mkdirSync(marketDirectory, { recursive: true });
const warmupFrom = date(new Date(Date.parse(from) - 60 * oneDay));
const benchmark = await historical('sh.000001', 'date,close', warmupFrom, to, 'd');
for (const instrument of instruments) {
  const daily = await historical(instrument.ticker, dayFields, warmupFrom, to, 'd');
  const actions = await corporateActions(instrument.ticker, warmupFrom, to);
  const intraday = [];
  const end = Date.parse(to);
  for (let start = Date.parse(warmupFrom); start <= end; start += 90 * oneDay) {
    const bound = Math.min(end, start + 89 * oneDay);
    intraday.push(...await historical(instrument.ticker, barFields, date(new Date(start)), date(new Date(bound)), '30'));
  }
  assert(intraday.length, instrument.symbol + ' 无30分钟数据');
  const payload = {
    symbol: instrument.symbol, source: 'BaoStock', adjustment: 'unadjusted',
    retrievedAt: new Date().toISOString(), requestedFrom: from, requestedTo: to, daily, intraday, benchmark, actions,
  };
  const market = normalizeMarket(instrument, payload);
  assert(market.candles('30m', from, to).rows.length, instrument.symbol + ' 无与日线对齐的分钟数据');
  const target = path.join(marketDirectory, instrument.symbol + '.json');
  const temporary = target + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(payload) + '\n', { flag: 'wx' });
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  console.log(instrument.name, market.firstDate, market.snapshotDate, daily.length + ' 根日线', intraday.length + ' 根30分钟线', actions.length + ' 项公司行为');
}
