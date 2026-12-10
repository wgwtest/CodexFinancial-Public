// 应用层错误：携带状态语义，但不依赖 HTTP 协议对象。
// 路由适配器只负责把状态与消息映射为响应。
export class ApplicationError extends Error {
  /**
   * @param {number} status 建议的 HTTP 状态码
   * @param {string} message 面向用户的错误说明
   */
  constructor(status, message) {
    super(message);
    this.name = 'ApplicationError';
    this.status = status;
  }
}

/** 输入无效。 */
export const invalidInput = message => new ApplicationError(400, message);
/** 资源不存在。 */
export const notFound = message => new ApplicationError(404, message);
/** 领域状态拒绝，例如尚未到期或已评价。 */
export const conflict = message => new ApplicationError(409, message);
