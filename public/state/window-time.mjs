// 市场时钟与周期归属在界面只有一个定义。缺席的 K 线不借用后面的时刻。
export const closes = ['10:00', '10:30', '11:00', '11:30', '13:30', '14:00', '14:30', '15:00'];
export const windowCount = timeframe => timeframe === '1d' ? 8 : timeframe === '1h' ? 2 : 1;

export function candleFor(time, size, stamp) {
  const slot = closes.indexOf(time.slice(11, 16));
  if (slot < 0) return null;
  const end = closes[slot - slot % size + size - 1];
  return { time: stamp(time.slice(0, 10) + ' ' + end + ':00'), slot };
}
