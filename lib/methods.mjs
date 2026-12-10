import { modelMetadata } from './models.mjs';

export const methods = [
  ...modelMetadata.map(({ id, name }) => ({
    id, name, version: '示例 v1', state: 'replay', label: '可复算基线',
    description: '在同一组行情和目标窗口上计算预测与评分。', source: 'lib/demo.mjs',
  })),
  { id: 'manual', name: '人工记录', version: 'Forecast/v1', state: 'record', label: '本地记录',
    description: '保存判断后可在目标时刻到期后追加实际结果。', source: '本地记录文件' },
];
export const forecastContract = {
  schema: 'Forecast/v1',
  fields: ['id', 'method', 'origin', 'target', 'baseline', 'direction', 'point', 'low', 'high', 'basis', 'recordedAt'],
  rules: ['价格缺失用 null', '由服务器写入记录时间', '原始预测和到期评价分开保存', '历史补录单独标注'],
};
