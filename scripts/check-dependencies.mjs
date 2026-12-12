// 依赖方向检查：把设计说明中的禁止依赖写成可执行规则。
// 退出码非 0 表示存在违规依赖；迁移阶段应逐步清零，M7 之后必须为空。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceExtensions = new Set(['.mjs', '.js']);

// 每条规则：目录前缀 -> 禁止出现的导入匹配。
const rules = [
  { name: '策略核心不得依赖具体规则、IO、HTTP 或行情适配器', dir: 'strategy/core', deny: [/^strategy\/rules\//, /node:fs/, /node:http/, /node:net/, /^market\//, /^application\//, /^server\//, /^storage\//] },
  { name: '规则实现不得依赖引擎、撮合、应用服务、HTTP 或 IO', dir: 'strategy/rules', deny: [/^strategy\/core\//, /^strategy\/execution\//, /^application\//, /^server\//, /^storage\//, /^market\//, /node:fs/, /node:http/, /node:net/] },
  { name: '撮合适配器不得依赖规则、应用服务、HTTP 或 IO', dir: 'strategy/execution', deny: [/^strategy\/rules\//, /^strategy\/core\/backtest-engine/, /^application\//, /^server\//, /^storage\//, /^market\//, /node:fs/, /node:http/, /node:net/] },
  { name: '领域合同不得依赖任何实现', dir: 'contracts', deny: [/^strategy\//, /^market\//, /^application\//, /^server\//, /^storage\//, /^public\//, /node:fs/, /node:http/, /node:net/] },
  { name: '行情域不得依赖策略、应用服务或 HTTP', dir: 'market', deny: [/^strategy\//, /^application\//, /^server\//, /node:http/] },
  { name: '应用层不直接访问存储、网络或界面', dir: 'application', deny: [/^(server|storage|public)\//, /^node:(http|fs|net)/] },
  { name: '规则合同不依赖实现', dir: 'strategy/contracts', deny: [/^(application|server|storage|market|public)\//, /^strategy\/(?!contracts)/, /^node:/] },
  { name: '视图不装配服务或控制器', dir: 'public/views', deny: [/^public\/(api|controllers|app\.mjs)/, /^node:/] },
  { name: '状态与控制器分离', dir: 'public/state', deny: [/^public\/(api|controllers|views|charts)/, /^node:/] },
  { name: '前端不依赖服务端实现', dir: 'public', deny: [/^(application|strategy|market|storage|server|research)\//] },
  { name: '仓储适配器不得依赖策略、规则或 HTTP', dir: 'storage', deny: [/^strategy\//, /^application\//, /^server\//, /node:http/] },
  // 允许读取前端静态资源；禁止任何写入业务数据的调用，也禁止绕过应用服务直连仓储。
  { name: 'HTTP 适配器不得直接写入业务数据', dir: 'server', deny: [/^storage\//, /^market\/adapters\//] },
];

function listFiles(directory) {
  const absolute = path.join(root, directory);
  if (!fs.existsSync(absolute)) return [];
  const found = [];
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (sourceExtensions.has(path.extname(entry.name))) found.push(full);
    }
  };
  walk(absolute);
  return found;
}

function importsOf(file) {
  const text = fs.readFileSync(file, 'utf8');
  const found = [];
  for (const match of text.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) found.push(match[1]);
  for (const match of text.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push(match[1]);
  return found;
}

function resolveImport(fromFile, specifier) {
  if (!specifier.startsWith('.')) return specifier;
  const resolved = path.resolve(path.dirname(fromFile), specifier);
  return path.relative(root, resolved).split(path.sep).join('/');
}

const violations = [];
for (const rule of rules) {
  for (const file of listFiles(rule.dir)) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    const source = fs.readFileSync(file, 'utf8');
    if (rule.dir === 'server' && /\b(appendFile|writeFile|createWriteStream|rename|mkdir|unlink|rm)(Sync)?\s*\(/.test(source)) {
      violations.push({ rule: rule.name, file: relative, specifier: '写入调用' });
    }
    if (rule.dir === 'public/views' && /\b(fetch|api\.\w+|actions\.\w+)\s*\(/.test(source)) {
      violations.push({ rule: rule.name, file: relative, specifier: '视图直接发出请求或操作状态' });
    }
    for (const specifier of importsOf(file)) {
      const resolved = resolveImport(file, specifier);
      if (resolved.startsWith('research/')) violations.push({ rule: '平台禁止反向依赖研究脚本', file: relative, specifier: resolved });
      for (const pattern of rule.deny) {
        if (pattern.test(resolved)) {
          violations.push({ rule: rule.name, file: path.relative(root, file), specifier: resolved });
        }
      }
    }
  }
}

const checked = new Set(rules.flatMap(rule => listFiles(rule.dir))).size;
if (violations.length) {
  console.error(`依赖检查未通过：${violations.length} 处违规（已检查 ${checked} 个文件）`);
  for (const violation of violations) {
    console.error(`  [${violation.rule}] ${violation.file} -> ${violation.specifier}`);
  }
  process.exitCode = 1;
} else {
  console.log(`依赖检查通过：${rules.length} 条规则，${checked} 个文件无违规`);
}
