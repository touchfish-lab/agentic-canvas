import type { SequenceMessage, SequenceSpec } from '../../canvas/layout/types'

/** V2 场景 13 的五个角色、八步登录与二轮刷新锁竞争。 */
const browser = 'Browser 浏览器'
const authenticator = 'WebAuthn 认证器'
const server = 'App Server'
const redis = 'Redis Session'
const idp = 'IdP 身份中心'
export const login = {
  template: 'sequence',
  title: 'OAuth2 与 Passkey 登录',
  participants: [browser, authenticator, server, redis, idp],
  messages: [
    { from: browser, to: server, text: '发起无密码登录' },
    { from: server, to: redis, text: '存储一次性挑战' },
    { from: server, to: browser, text: '返回挑战', reply: true },
    { from: browser, to: authenticator, text: '请求签名' },
    { from: authenticator, to: browser, text: '返回断言', reply: true },
    { from: browser, to: server, text: '提交签名断言' },
    { from: server, to: idp, text: '验证并请求令牌' },
    { from: idp, to: server, text: '签发 Token', reply: true },
  ],
} satisfies SequenceSpec

export const refresh: SequenceMessage[] = [
  { from: browser, to: server, text: '并发请求遇到令牌过期' },
  { from: server, to: redis, text: '竞争单飞刷新锁' },
  { from: redis, to: server, text: '未获锁者等待结果', reply: true },
  { from: server, to: idp, text: '持锁者请求刷新' },
  { from: idp, to: server, text: '返回新令牌', reply: true },
  { from: server, to: redis, text: '共享结果并释放锁' },
]
