// 静态资源适配器：只读取白名单内的前端文件与图表库，不写入任何数据。
import fs from 'node:fs';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/**
 * 创建静态资源处理器。
 * @param {object} options
 * @param {string} options.publicDirectory 前端目录
 * @param {string} options.vendorFile 图表库独立构建文件
 * @param {string[]} options.files 允许直接访问的前端文件清单
 */
export function createAssetHandler({ publicDirectory, vendorFile, files }) {
  const routes = new Map([['/', 'index.html'], ...files.map(file => ['/' + file, file])]);

  routes.set('/contracts/run-request.mjs', '../contracts/run-request.mjs');

  return function handleAsset(req, res, pathname) {
    if (req.method !== 'GET') return false;
    if (pathname === '/vendor/charts.mjs') {
      res.writeHead(200, { 'Content-Type': TYPES['.mjs'], 'Cache-Control': 'public, max-age=3600' });
      res.end(fs.readFileSync(vendorFile));
      return true;
    }
    const file = routes.get(pathname);
    if (!file) return false;
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(fs.readFileSync(path.join(publicDirectory, file)));
    return true;
  };
}
