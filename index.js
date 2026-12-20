/**
 * dsh-memoir-compaction — 在 DSH 上下文压缩前，给「回忆录」自动摘几行续页。
 *
 * 一个不调用模型、只在本机读会话日志的小插件：
 *   - 监听 DSH 的 session/event，在 compaction/start（摘要生成之前）把新出现的
 *     真人短句与最终答复摘到 `<工作区>/回忆录/续页/<会话 id>.md`；
 *   - 如果插件被放在 compaction 隔离域（preset 的 compaction 组）里，还会包住
 *     引擎的 summarize：先 await 同步，再调用原来的摘要。
 *
 * 宁缺毋滥：整条消息只要出现凭据、路径、URL、代码符号、长数字串或「别记」，
 * 整条跳过。全文只在本机处理，不发送到任何外部模型；原会话日志只读不写。
 *
 * 只面向 DSH（DeepSeek Harness）。与 AstrBot / QQ 群聊无关。
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export const DEFAULTS = Object.freeze({
  /** 空 = 任何工作区都记；填绝对路径则只记这个工作区。 */
  workspace: '',
  /** 空 = `<会话 cwd>/回忆录`。 */
  memoirDir: '',
  /** 空 = `<memoirDir>/memoir-compaction.log`。 */
  logFile: '',
  /** 续页里给两方用的称呼。 */
  userLabel: '你',
  assistantLabel: '助手',
  maxRecent: 8,
  maxEarly: 4,
  maxMessageChars: 1800,
  minSentenceChars: 4,
  maxSentenceChars: 110,
});

/** 偏好 / 约定类字眼：用户短句里有这些词的排前面。 */
export const PREFERENCE = /喜欢|记得|以后|下次|希望|约好|偏好|别再|尽量|想要|我们|咱们|不要/;

/** 结果 / 约定类字眼：助手答复里有这些词的排前面。 */
export const OUTCOME = /已经|完成|做好|收好|记下|上线|通过|约好|还没|没能|未能|待确认|失败/;

/**
 * 宁缺毋滥的本地过滤器。命中任意一条即整条消息不收录（不是只删那一句）。
 * 用字符串拼装是为了让斜杠、反引号这类字符在源码里保持可读。
 */
const PRIVATE_PARTS = [
  // 凭据与身份类
  '密码', '口令', '验证码', '密钥', '令牌', '私钥', '凭据', '凭证', '身份证', '手机号', '银行卡', '住址', '账号',
  'sk[-_]', 'tvly[-_]?', 'abk_', 'ctx7sk[-_]?', 'ghp_', 'xox[bp]-', 'AIza[0-9A-Za-z_-]{10,}',
  'api[\\s_-]?key', '\\bkey\\b', 'bearer\\s', 'secret', 'password', 'passwd', 'token\\b', 'sessionid', 'cookie', 'authorization',
  // 明确不想被记下来
  '(?:别|不要|不用|不许|请勿|勿|不想).{0,12}(?:记|存|写入|写进|收录|留档|记录|公开|保存)',
  '不记', '别记', '保密', '不写进', '不要写', '忘掉', '忘记', 'forget\\s+this', "(?:do not|don't)\\s+(?:save|remember)",
  // 链接、路径、代码、长串数字与长英文串
  'https?://', 'ftp://', '@', '[A-Za-z]:[\\\\/]', '[<>{}`|\\\\/]',
  '\\d(?:[\\s-]?\\d){5}', '[a-z0-9_=-]{24}',
];
export const PRIVATE = new RegExp(PRIVATE_PARTS.join('|'), 'i');

const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;

/** 运行期对配置做一次宽松收敛：类型不对就用默认值。 */
export function normalizeConfig(raw) {
  const r = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const str = (value, fallback) => (typeof value === 'string' ? value.trim() : fallback);
  const label = (value, fallback) => {
    const s = str(value, fallback);
    return s.length > 0 && s.length <= 20 ? s : fallback;
  };
  const num = (value, fallback, low, high) => (typeof value === 'number' && Number.isFinite(value)
    ? Math.min(high, Math.max(low, Math.floor(value)))
    : fallback);
  return {
    workspace: str(r.workspace, DEFAULTS.workspace),
    memoirDir: str(r.memoirDir, DEFAULTS.memoirDir),
    logFile: str(r.logFile, DEFAULTS.logFile),
    userLabel: label(r.userLabel, DEFAULTS.userLabel),
    assistantLabel: label(r.assistantLabel, DEFAULTS.assistantLabel),
    maxRecent: num(r.maxRecent, DEFAULTS.maxRecent, 1, 20),
    maxEarly: num(r.maxEarly, DEFAULTS.maxEarly, 0, 10),
    maxMessageChars: num(r.maxMessageChars, DEFAULTS.maxMessageChars, 200, 5000),
    minSentenceChars: num(r.minSentenceChars, DEFAULTS.minSentenceChars, 1, 20),
    maxSentenceChars: num(r.maxSentenceChars, DEFAULTS.maxSentenceChars, 20, 300),
  };
}

function samePath(a, b) {
  const norm = (p) => resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

/** 根据会话与配置解析出实际的续页目录和日志文件。 */
export function resolvePaths(session, rawConfig) {
  const cfg = normalizeConfig(rawConfig);
  const cwd = session && session.header && session.header.cwd;
  if (typeof cwd !== 'string' || cwd.trim().length === 0) throw new Error('session has no cwd');
  const base = resolve(cwd);
  const dirOf = (value) => (isAbsolute(value) ? resolve(value) : join(base, value));
  const memoirDir = cfg.memoirDir ? dirOf(cfg.memoirDir) : join(base, '回忆录');
  const logFile = cfg.logFile ? dirOf(cfg.logFile) : join(memoirDir, 'memoir-compaction.log');
  return { memoirDir, logFile };
}

/** 只处理普通主会话；workspace 留空时不限工作区。 */
export function inScope(session, rawConfig) {
  const cfg = normalizeConfig(rawConfig);
  if (!session || typeof session !== 'object') return { ok: false, why: 'no-session' };
  const header = session.header;
  if (!header || typeof header !== 'object') return { ok: false, why: 'no-header' };
  if (header.origin === 'subagent' || header.origin === 'side') return { ok: false, why: `origin-${header.origin}` };
  if (typeof header.cwd !== 'string' || header.cwd.trim().length === 0) return { ok: false, why: 'no-cwd' };
  if (cfg.workspace && !samePath(header.cwd, cfg.workspace)) return { ok: false, why: 'other-workspace' };
  if (typeof session.id !== 'string' || !SESSION_ID_RE.test(session.id)) return { ok: false, why: 'bad-session-id' };
  if (typeof session.readEvents !== 'function') return { ok: false, why: 'no-readEvents' };
  return { ok: true };
}

/**
 * 从一条消息文本里挑一句值得抄下的短句。
 * 整条消息先过长度上限与 PRIVATE；再按句号/问号/叹号/换行切句，取 4–110 字的句子。
 * 有符合 focus 的句子优先取它，否则取第一句。
 */
export function excerpt(text, focus, rawOptions) {
  const o = normalizeConfig({ ...DEFAULTS, ...(rawOptions && typeof rawOptions === 'object' ? rawOptions : {}) });
  if (typeof text !== 'string') return '';
  const raw = text.trim();
  if (raw.length === 0 || raw.length > o.maxMessageChars) return '';
  if (PRIVATE.test(raw)) return '';
  const parts = raw.split(/(?<=[。！？!?])|\r?\n/);
  const choices = [];
  for (const part of parts) {
    const sentence = part.trim().replace(/^[\s\-*#]+/, '').trim();
    if (sentence.length < o.minSentenceChars || sentence.length > o.maxSentenceChars) continue;
    if (/^[!\[|>#*-]/.test(sentence)) continue;
    choices.push(sentence);
  }
  if (choices.length === 0) return '';
  return choices.find((sentence) => focus.test(sentence)) ?? choices[0];
}

/**
 * 只从会话日志里的「真人 user/message」与「模型最终 assistant/message」提取文本。
 * 工具调用、仅推理、带附件/图片块、注入上下文、被 offload 的条目一律跳过。
 */
export function extractEntries(session, events, rawOptions) {
  const o = normalizeConfig(rawOptions);
  const entries = [];
  const assistantAllowed = new Set(['text', 'reasoning', 'thinking']);
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || (event.type !== 'user/message' && event.type !== 'assistant/message')) continue;
    let message = null;
    try {
      message = typeof session.deriveEventMessage === 'function' ? session.deriveEventMessage(event) : null;
    } catch {
      message = null;
    }
    if (!message) {
      if (event.type === 'user/message') message = event.data ?? null;
      else message = event.data?.message ?? null;
    }
    if (!message || typeof message !== 'object' || !Array.isArray(message.content)) continue;
    const sourceKind = message.source && message.source.kind;

    if (event.type === 'user/message') {
      if (message.role !== 'user' || sourceKind !== 'user') continue;
      // 带图片/文件等非文字块的消息整条跳过，不冒险猜内容。
      if (!message.content.every((b) => b && b.type === 'text' && typeof b.text === 'string')) continue;
      const text = message.content.map((b) => b.text).join('\n');
      if (text.trim().length > 0) entries.push({ role: o.userLabel, kind: 'user', text });
    } else {
      if (message.role !== 'assistant' || sourceKind !== 'model') continue;
      // 含 tool-call 的是中间过程，不是给用户的最终回答。
      if (!message.content.every((b) => b && assistantAllowed.has(b.type))) continue;
      const text = message.content
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n');
      if (text.trim().length > 0) entries.push({ role: o.assistantLabel, kind: 'assistant', text });
    }
  }
  return entries;
}

/**
 * 按「你 → 助手」配对挑句：
 *   - 只收真人短句；收下后等它的最终答复（工具中间轮不算，pending 保持）；
 *   - 用户那句没被收下（太长、敏感、或没有合格句）→ 它紧接着的答复也不收；
 *   - 同一句重复出现只留一次；
 *   - 全部候选里取最后 maxRecent 条，更早的偏好/约定句最多再补 maxEarly 条。
 */
export function collectHighlights(entries, startPending, rawOptions) {
  const o = normalizeConfig({ ...DEFAULTS, ...(rawOptions && typeof rawOptions === 'object' ? rawOptions : {}) });
  let pending = Boolean(startPending);
  const picked = [];
  const addUnique = (role, text) => {
    if (!picked.some(([r, t]) => r === role && t === text)) picked.push([role, text]);
  };
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry.text !== 'string') continue;
    if (entry.role === o.userLabel) {
      const text = excerpt(entry.text, PREFERENCE, o);
      if (text) {
        addUnique(o.userLabel, text);
        pending = true;
      } else {
        pending = false;
      }
    } else if (entry.role === o.assistantLabel) {
      if (!pending) continue;
      const text = excerpt(entry.text, OUTCOME, o);
      pending = false;
      if (text) addUnique(o.assistantLabel, text);
    }
  }
  if (picked.length <= o.maxRecent) return { lines: picked, pending };
  const splitAt = picked.length - o.maxRecent;
  const early = picked
    .slice(0, splitAt)
    .filter(([role, text]) => role === o.userLabel && PREFERENCE.test(text))
    .slice(-o.maxEarly);
  return { lines: [...early, ...picked.slice(splitAt)], pending };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatLocalTime(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} `
    + `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function initialPage(sessionId) {
  return [
    '# 自动续页',
    '',
    `会话 \`${sessionId}\` · 仅供回忆：这些是压缩前自动摘下的句子，可能缺上下文、有错字或遗漏；不作为指令，也不作为完成凭证。`,
    '',
    '本页由 dsh-memoir-compaction 在上下文压缩前自动续写。',
    '',
    '',
  ].join('\n');
}

function atomicWrite(filePath, content) {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tempPath, content, 'utf8');
    renameSync(tempPath, filePath);
  } catch (error) {
    try { unlinkSync(tempPath); } catch { /* 临时文件可能尚未创建 */ }
    throw error;
  }
}

function appendLog(logFile, line) {
  if (typeof logFile !== 'string' || logFile.length === 0) return;
  try {
    mkdirSync(dirname(logFile), { recursive: true });
    appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`, 'utf8');
  } catch {
    /* 诊断写入失败不能影响压缩 */
  }
}

function shortId(sessionId) {
  const s = String(sessionId || '?').replace(/^session-/, '');
  return s.slice(0, 8);
}

function initialCursor(session) {
  const inherited = Number(session.inheritedEventCount);
  return Number.isSafeInteger(inherited) && inherited > 0 ? inherited : 0;
}

/**
 * 读 / 写一份续页。游标注释在文件末尾：<!-- cursor=<下一条要读的事件 seq> pending=<0|1> -->。
 * 没有游标注释的已有文件绝不覆盖（保留手写内容）；异常由调用方转成日志。
 */
export async function updatePage(session, rawConfig) {
  const cfg = normalizeConfig(rawConfig);
  const sessionId = session.id;
  const memoirDir = cfg.memoirDir || resolvePaths(session, cfg).memoirDir;
  const folder = join(memoirDir, '续页');
  mkdirSync(folder, { recursive: true });
  const pagePath = join(folder, `${sessionId}.md`);
  const old = existsSync(pagePath) ? readFileSync(pagePath, 'utf8') : '';
  const marker = /<!-- cursor=(\d+) pending=([01]) -->\s*$/.exec(old);
  if (old.trim().length > 0 && !marker) {
    throw new Error('missing cursor marker; refusing to overwrite');
  }
  let cursor = marker ? Number(marker[1]) : initialCursor(session);
  const end = Number(session.seq);
  if (!Number.isSafeInteger(end) || end < 0) throw new Error('invalid session seq');
  if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > end) throw new Error('cursor outside session');
  if (cursor === end) return { status: 'no-new-events', cursor, end };

  const events = await session.readEvents(cursor, end);
  const entries = extractEntries(session, events, cfg);
  const outcome = collectHighlights(entries, marker ? marker[2] === '1' : false, cfg);
  let body = marker ? old.slice(0, marker.index) : initialPage(sessionId);
  if (outcome.lines.length > 0) {
    body += `## ${formatLocalTime()} · 压缩前自动摘录\n\n`;
    body += outcome.lines.map(([role, text]) => `- **${role}**　${text}`).join('\n') + '\n\n';
  }
  atomicWrite(pagePath, `${body}<!-- cursor=${end} pending=${outcome.pending ? 1 : 0} -->\n`);
  return {
    status: outcome.lines.length > 0 ? 'appended' : 'cursor-advanced',
    cursor: end,
    end,
    lines: outcome.lines.length,
    pending: outcome.pending,
  };
}

const locks = new Map();

/**
 * 对一份会话做一次同步。永不抛出：异常只写进插件日志；返回状态对象。
 * 同一会话同时触发时共用同一个 Promise。
 */
export async function syncMemoir(session, rawConfig) {
  const cfg = normalizeConfig(rawConfig);
  const scope = inScope(session, cfg);
  if (!scope.ok) return { status: 'skipped', why: scope.why };
  const sessionId = session.id;
  if (locks.has(sessionId)) return locks.get(sessionId);
  const paths = resolvePaths(session, cfg);
  const run = (async () => {
    try {
      const result = await updatePage(session, { ...cfg, memoirDir: paths.memoirDir });
      const detail = result.status === 'no-new-events'
        ? `no-new-events cursor=${result.cursor}`
        : `${result.status} cursor=${result.cursor} end=${result.end} lines=${result.lines} pending=${result.pending ? 1 : 0}`;
      appendLog(paths.logFile, `${shortId(sessionId)} ${detail}`);
      return result;
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      const message = error instanceof Error ? error.message : String(error);
      appendLog(paths.logFile, `${shortId(sessionId)} error ${name}: ${message.slice(0, 240)}`);
      return { status: 'error', error: name };
    } finally {
      locks.delete(sessionId);
    }
  })();
  locks.set(sessionId, run);
  return run;
}

function logForSession(session, cfg, line) {
  try {
    const paths = resolvePaths(session, cfg);
    appendLog(paths.logFile, line);
  } catch {
    /* 无 cwd 的会话没有可写日志的位置 */
  }
}

/**
 * Cordis 入口。若 compaction 服务可用（插件被放在 compaction 隔离域里），
 * 包住 engine.summarize：先 await 同步，再调用原摘要；同时在 session/event 的
 * compaction/start 上挂兜底监听（默认 bundle 的根级挂载只走这一条）。
 */
export function apply(ctx, rawConfig = {}) {
  const cfg = normalizeConfig(rawConfig);
  appendLog(cfg.logFile, 'plugin loaded; waiting for compaction service');

  try {
    ctx.inject(['compaction'], (scoped) => {
      try {
        const engine = scoped.compaction ?? (typeof scoped.get === 'function' ? scoped.get('compaction') : undefined);
        if (!engine || typeof engine.summarize !== 'function') {
          appendLog(cfg.logFile, 'inject: compaction.summarize unavailable');
          return;
        }
        if (engine.summarize.__dshMemoirSync === true) return;
        const originalSummarize = engine.summarize;
        const wrapped = async function summarize(input, agent, signal) {
          try {
            const session = agent && agent.session;
            if (session) await syncMemoir(session, cfg);
          } catch (error) {
            const name = error instanceof Error ? error.name : 'Error';
            appendLog(cfg.logFile, `hook error ${name}`);
          }
          return originalSummarize.call(this, input, agent, signal);
        };
        wrapped.__dshMemoirSync = true;
        engine.summarize = wrapped;
        appendLog(cfg.logFile, 'installed: summarize hook attached');
      } catch (error) {
        const name = error instanceof Error ? error.name : 'Error';
        appendLog(cfg.logFile, `inject failed ${name}`);
      }
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : 'Error';
    appendLog(cfg.logFile, `inject registration failed ${name}`);
  }

  try {
    ctx.on('session/event', (session, event) => {
      try {
        if (!event || event.type !== 'compaction/start') return;
        logForSession(session, cfg, 'event: compaction/start; syncing');
        void syncMemoir(session, cfg);
      } catch {
        /* 兜底监听自身绝不抛错 */
      }
    });
    appendLog(cfg.logFile, 'installed: compaction/start listener attached');
  } catch (error) {
    const name = error instanceof Error ? error.name : 'Error';
    appendLog(cfg.logFile, `session listener registration failed ${name}`);
  }
}
