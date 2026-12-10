// HTTP 应用装配：把 API 路由与静态资源组合成一台服务器。
// 只做协议层编排，不写业务数据，也不构造领域结果。
import http from 'node:http';
import { applySecurityHeaders, failure, reply } from './http.mjs';

/**
 * @param {object} handlers
 * @param {(req, res, url) => Promise<boolean>} handlers.handleApi
 * @param {(req, res, pathname) => boolean} handlers.handleAsset
 */
export function createApp({ handleApi, handleAsset }) {
  return http.createServer(async (req, res) => {
    applySecurityHeaders(res);
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/') && await handleApi(req, res, url)) return;
      if (handleAsset(req, res, url.pathname)) return;
      reply(res, 404, { error: '未找到资源' });
    } catch (error) {
      failure(res, error);
    }
  });
}
