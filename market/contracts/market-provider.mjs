// 行情 Provider 端口：外部数据源只负责按证券定义返回原始载荷。
// 标准化与缓存写入由行情仓储负责，Provider 不接触文件系统。
export const MARKET_PROVIDER_SCHEMA = 'MarketProvider/v1';

/**
 * 校验 Provider 是否满足端口形状。
 * @param {object} provider
 * @param {() => {id: string, name: string, adjustment: string}} provider.describe
 * @param {(request: object) => Promise<object>} provider.fetchInstrument
 */
export function assertMarketProvider(provider) {
  if (typeof provider?.describe !== 'function' || typeof provider?.fetchInstrument !== 'function') {
    throw new Error('行情 Provider 需要 describe 与 fetchInstrument');
  }
  return provider;
}
