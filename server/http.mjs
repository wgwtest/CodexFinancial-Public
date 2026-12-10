// HTTP 适配器工具：安全响应头、JSON 响应、请求体读取与错误映射。
// 只处理协议细节，不包含用例编排和领域规则，也不写入任何业务数据。
import { ApplicationError } from '../application/errors.mjs';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'",
};

/** 写入 JSON 响应。 */
export function reply(res, status, data, extra = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extra,
  });
  res.end(JSON.stringify(data));
}

/** 固定安全响应头。 */
export function applySecurityHeaders(res) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
}

/**
 * 读取 JSON 对象请求体。
 * 内容类型不符、请求体超限、格式错误或不是对象时抛出带状态的错误。
 */
export async function readJsonObject(req, limit = 32768) {
  if (!req.headers['content-type']?.startsWith('application/json')) {
    throw new ApplicationError(415, '需要JSON请求');
  }
  const parts = [];
  let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    if (bytes > limit) throw new ApplicationError(413, '记录过长');
    parts.push(part);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(parts));
  } catch {
    throw new ApplicationError(400, 'JSON格式无效');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApplicationError(400, '需要JSON对象');
  }
  return body;
}

/** 把应用层错误映射为响应；未知错误统一为 500，不泄漏内部细节。 */
export function failure(res, error) {
  if (error instanceof ApplicationError) return reply(res, error.status, { error: error.message });
  console.error(error);
  return reply(res, 500, { error: '读取研究数据失败，请查看本地服务日志' });
}
