// 策略方案目录：枚举策略文件目录、逐个校验并标注当前加载的策略文件。
// 只依赖注入的仓储端口与校验端口，不访问文件系统，也不依赖 HTTP。
import { legacyReplayPresets } from '../strategy/legacy-replay-presets.mjs';
/**
 * @param {object} options
 * @param {{list: () => object[], defaultName: string}} options.repository 策略文件仓储端口
 * @param {(config: object) => object} options.validate 策略文件校验端口
 * @returns {{active: string, strategies: object[]}} 方案清单 DTO
 */
export function strategyCatalog({ repository, validate }) {
  const strategies = repository.list().map(entry => {
    const base = { file: entry.file, active: entry.file === repository.defaultName };
    if (entry.error) {
      return { ...base, id: null, version: null, ruleSet: null, profiles: [], valid: false, error: entry.error };
    }
    try {
      const config = validate(entry.config);
      return {
        ...base,
        id: config.id,
        version: config.version,
        ruleSet: config.ruleSet,
        profiles: Object.entries(legacyReplayPresets(config)).map(([id, profile]) => ({ id, capital: profile.capital })),
        valid: true,
        error: null,
      };
    } catch (error) {
      return {
        ...base,
        id: typeof entry.config?.id === 'string' ? entry.config.id : null,
        version: typeof entry.config?.version === 'string' ? entry.config.version : null,
        ruleSet: typeof entry.config?.ruleSet === 'string' ? entry.config.ruleSet : null,
        profiles: [],
        valid: false,
        error: error.message,
      };
    }
  });
  return { active: repository.defaultName, strategies };
}
