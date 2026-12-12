import { normalizeDocumentLimits } from '../document/limits.mjs';
import { normalizeRequestLimits } from './request-queue.mjs';

const DEFAULTS = Object.freeze({
  provider: 'deepseek', model: 'deepseek-flash', effort: 'high',
  theme: 'system', baseUrl: 'https://api.deepseek.com', rememberKey: false,
});

export function apiOrigin(baseUrl) {
  const url = new URL(baseUrl);
  if (url.username || url.password || url.search || url.hash) throw new Error('API 地址不能包含密码、查询参数或锚点。');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('API 地址需要 HTTPS；本机服务可以使用 HTTP。');
  return url.origin + '/*';
}

const keys = new Map();
const storageKey = 'paperdesk.ai.settings.v1';
export function loadAiSettings() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch {}
  delete stored.apiKey;
  return { ...DEFAULTS, ...stored, documentLimits: normalizeDocumentLimits(stored.documentLimits), requestLimits: normalizeRequestLimits(stored.requestLimits) };
}
export async function loadApiKey(provider) {
  if (keys.has(provider)) return keys.get(provider);
  if (globalThis.__TAURI_INTERNALS__) {
    const { invoke } = await import('@tauri-apps/api/core');
    const key = await invoke('get_credential', { provider });
    if (key) keys.set(provider, key);
    return key || '';
  }
  return '';
}
export async function saveAiSettings(settings, apiKey) {
  const clean = { ...settings, documentLimits: normalizeDocumentLimits(settings.documentLimits), requestLimits: normalizeRequestLimits(settings.requestLimits) };
  delete clean.apiKey;
  keys.set(clean.provider, apiKey || '');
  if (globalThis.__TAURI_INTERNALS__ && clean.provider !== 'codex' && clean.provider !== 'antigravity') {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_credential', { provider: clean.provider, key: clean.rememberKey ? apiKey || '' : '' });
  }
  localStorage.setItem(storageKey, JSON.stringify(clean));
}
// The composer's quick picker changes only the model and effort. Credentials
// and every other field keep their stored values.
export function saveModelChoice(model, effort, fast, tier) {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch {}
  delete stored.apiKey;
  localStorage.setItem(storageKey, JSON.stringify({ ...stored, model, effort, ...(fast === undefined ? {} : { fast: Boolean(fast) }), ...(tier === undefined ? {} : { tier: String(tier) }) }));
}
/** 支持 Fast（优先通道）的服务商：Codex 本机登录与 OpenAI API。 */
export const supportsFast = provider => provider === 'codex' || provider === 'openai';
/**
 * 翻译用的 AI：默认与阅读助手共用服务商（连接、密钥都一样），模型、思考强度、Fast 各自选；
 * 也可以换成另一家服务商。model 留空时用该服务商的小模型。
 */
export const TRANSLATION_DEFAULTS = Object.freeze({ share: true, provider: 'deepseek', baseUrl: 'https://api.deepseek.com', protocol: 'chat', model: '', effort: '', fast: false });
export function translationSettings(main = loadAiSettings()) {
  const own = { ...TRANSLATION_DEFAULTS, ...(main.translation || {}) };
  const connection = own.share ? { provider: main.provider, baseUrl: main.baseUrl, protocol: main.protocol } : { provider: own.provider, baseUrl: own.baseUrl, protocol: own.protocol };
  return { ...main, ...connection, model: own.model, effort: own.effort, fast: Boolean(own.fast) && supportsFast(connection.provider), tier: own.tier || '', translation: own };
}
/**
 * 快速解释用的 AI：服务商可以跟阅读助手一样（assistant）、跟翻译一样（translation），或者自己单独一家（own）；
 * 模型、思考强度、Fast 始终自己选。
 */
export const EXPLAIN_DEFAULTS = Object.freeze({ share: 'assistant', provider: 'deepseek', baseUrl: 'https://api.deepseek.com', protocol: 'chat', model: '', effort: '', fast: false });
export function explainSettings(main = loadAiSettings()) {
  const own = { ...EXPLAIN_DEFAULTS, ...(main.explain || {}) };
  const from = own.share === 'own' ? own : own.share === 'translation' ? translationSettings(main) : main;
  const connection = { provider: from.provider, baseUrl: from.baseUrl, protocol: from.protocol };
  return { ...main, ...connection, model: own.model, effort: own.effort, fast: Boolean(own.fast) && supportsFast(connection.provider), tier: own.tier || '', explain: own };
}
/**
 * 快速解释里的「可视化讲解」（Intelligent UI）用的 AI：默认跟阅读助手一样（服务、模型、强度都跟着走），也可以单独选一家。
 */
export const VISUAL_DEFAULTS = Object.freeze({ share: 'assistant', provider: 'deepseek', baseUrl: 'https://api.deepseek.com', protocol: 'chat', model: '', effort: '', fast: false });
export function visualSettings(main = loadAiSettings()) {
  const own = { ...VISUAL_DEFAULTS, ...(main.visual || {}) };
  if (own.share !== 'own') return { ...main, visual: own };
  return { ...main, provider: own.provider, baseUrl: own.baseUrl, protocol: own.protocol, model: own.model, effort: own.effort, fast: Boolean(own.fast) && supportsFast(own.provider), tier: own.tier || '', visual: own };
}
/**
 * 解释卡片上「自由提问」（双击标题）用的 AI：默认跟阅读助手一样，也可以单独选一家。
 */
export const ASK_DEFAULTS = Object.freeze({ share: 'assistant', provider: 'deepseek', baseUrl: 'https://api.deepseek.com', protocol: 'chat', model: '', effort: '', fast: false });
export function askSettings(main = loadAiSettings()) {
  const own = { ...ASK_DEFAULTS, ...(main.ask || {}) };
  if (own.share !== 'own') return { ...main, ask: own };
  return { ...main, provider: own.provider, baseUrl: own.baseUrl, protocol: own.protocol, model: own.model, effort: own.effort, fast: Boolean(own.fast) && supportsFast(own.provider), tier: own.tier || '', ask: own };
}
/**
 * 「猜你想问」用的 AI：默认跟阅读助手一样（用它那家的小模型），也可以单独选一家。
 * 阅读助手用 Antigravity 时每次预判都要走一整轮本机登录，所以跟着它时不预判；想要预判就在这里换一家。
 */
export const PREDICT_DEFAULTS = Object.freeze({ share: 'assistant', provider: 'deepseek', baseUrl: 'https://api.deepseek.com', protocol: 'chat', model: '', effort: '', fast: false });
export function predictSettings(main = loadAiSettings()) {
  const own = { ...PREDICT_DEFAULTS, ...(main.predict || {}) };
  if (own.share !== 'own') return { ...main, predict: own };
  return { ...main, provider: own.provider, baseUrl: own.baseUrl, protocol: own.protocol, model: own.model, effort: own.effort, fast: false, tier: '', predict: own };
}
/**
 * 引用识别用的 AI：一本书要发几百个请求，只用填 API Key 的服务（本机登录的账号可能因此被封）；concurrency 是同时发几个请求。
 * 没选过服务时：阅读助手用的是 API Key 服务就跟它（自定义接口连模型一起跟），不然取第一家填了 Key 的，都没有就 DeepSeek。
 * 强度留空时取模型最低的一档（见 concreteChoice）；自定义接口没有强度列表，发 low。
 */
export const REFSCAN_DEFAULTS = Object.freeze({ provider: '', baseUrl: '', protocol: 'chat', model: '', effort: '', concurrency: 4 });
export async function refscanSettings(main = loadAiSettings()) {
  const { PROVIDERS, getProvider } = await import('./providers.mjs');
  const api = PROVIDERS.map(item => item.id).filter(id => id !== 'codex' && id !== 'antigravity');
  const own = { ...REFSCAN_DEFAULTS, ...(main.refscan || {}) };
  let provider = api.includes(own.provider) ? own.provider : api.includes(main.provider) ? main.provider : '';
  if (!provider) for (const id of api) if (await loadApiKey(id)) { provider = id; break; }
  provider ||= 'deepseek';
  const info = getProvider(provider), chosen = provider === own.provider, assistant = !chosen && provider === main.provider;
  const connection = chosen ? own : assistant ? main : main.connections?.[provider] || {};
  const model = chosen ? own.model : assistant && info.custom ? main.model : '';
  const effort = (chosen ? own.effort : '') || (info.custom ? 'low' : '');
  const refscan = { ...own, provider, baseUrl: connection.baseUrl || info.baseUrl, protocol: connection.protocol || info.protocol || 'chat', model, effort };
  return { ...main, provider, baseUrl: refscan.baseUrl, protocol: refscan.protocol, model, effort, fast: false, tier: '', refscan };
}
/** 翻译窗口里改模型 / 强度 / Fast：只动 translation 这一块。 */
export function saveTranslationChoice(patch) {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch {}
  delete stored.apiKey;
  localStorage.setItem(storageKey, JSON.stringify({ ...stored, translation: { ...TRANSLATION_DEFAULTS, ...(stored.translation || {}), ...patch } }));
}
// 其他服务的凭据（例如有道翻译的应用 ID 与密钥）：桌面版加密保存在本机，浏览器预览只留在内存里。
export async function saveCredential(provider, key) {
  keys.set(provider, key || '');
  if (globalThis.__TAURI_INTERNALS__) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_credential', { provider, key: key || '' });
  }
}
