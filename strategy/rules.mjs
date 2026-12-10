import { ladderRules } from './ladder-rules.mjs';
import { ladderParameters } from './parameters.mjs';

// New rule implementations can register here. The engine only calls the hooks.
export const ruleSets = {
  ladder: { hooks: ladderRules, parameters: ladderParameters, files: ['ladder-rules.mjs'] },
};
