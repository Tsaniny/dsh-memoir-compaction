import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DEFAULTS,
  OUTCOME,
  PREFERENCE,
  apply,
  cleanOrganizeOutput,
  collectHighlights,
  excerpt,
  excerptSections,
  extractEntries,
  inScope,
  memoirStatus,
  normalizeConfig,
  resolveOrganizeTarget,
  resolvePaths,
  searchMemoir,
  syncMemoir,
} from '../index.js';

const WORKSPACE = 'C:\\work\\demo';
let uidCounter = 0;
function nextId() {
  uidCounter += 1;
  return `msg-${uidCounter}`;
}

function userMsg(text) {
  return {
    type: 'user/message',
    data: { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' }, id: nextId() },
  };
}

function userRaw(content, sourceKind = 'user') {
  return {
    type: 'user/message',
    data: { role: 'user', content, source: { kind: sourceKind }, id: nextId() },
  };
}

function toolCallMsg() {
  return {
    type: 'assistant/message',
    data: {
      message: {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: '先查一下文件。' },
          { type: 'tool-call', id: 'call-1', name: 'read', arguments: '{}' },
        ],
        source: { kind: 'model', provider: 'p', model: 'm' },
        id: nextId(),
      },
    },
  };
}

function assistantFinal(text, extraBlocks = []) {
  return {
    type: 'assistant/message',
    data: {
      message: {
        role: 'assistant',
        content: [{ type: 'reasoning', text: '想一想。' }, { type: 'text', text }, ...extraBlocks],
        source: { kind: 'model', provider: 'p', model: 'm' },
        id: nextId(),
      },
    },
  };
}

class FakeSession {
  constructor(events, options = {}) {
    this.id = options.id ?? 'session-test-0001';
    this.header = { cwd: options.cwd ?? WORKSPACE, ...(options.origin ? { origin: options.origin } : {}) };
    this.inheritedEventCount = options.inheritedEventCount ?? 0;
    this.events = [];
    this.seq = 0;
    for (const ev of events) this.push(ev);
  }

  push(ev) {
    const full = { ...ev, seq: this.events.length };
    this.events.push(full);
    this.seq = this.events.length;
    return full;
  }

  async readEvents(from = 0, to = this.events.length) {
    return this.events.filter((ev) => ev.seq >= from && ev.seq < to);
  }

  deriveEventMessage(ev) {
    if (ev.type === 'user/message') return ev.data;
    if (ev.type === 'assistant/message') return ev.data.message;
    return null;
  }
}

function makeTemp() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memoir-test-'));
  return {
    dir,
    cfg: {
      workspace: WORKSPACE,
      memoirDir: join(dir, '回忆录'),
      logFile: join(dir, 'logs', 'memoir.log'),
    },
  };
}

function pagePath(cfg, id = 'session-test-0001') {
  return join(cfg.memoirDir, '续页', `${id}.md`);
}

test('excerpt: 取合格短句、偏好句优先、过滤敏感与过长消息', () => {
  assert.equal(
    excerpt('那你记得以后在压缩前同步一下回忆录哦。', PREFERENCE),
    '那你记得以后在压缩前同步一下回忆录哦。',
  );
  assert.equal(excerpt('今天天气不错。记得以后别再熬太晚了。', PREFERENCE), '记得以后别再熬太晚了。');
  assert.equal(excerpt('唉。已经弄好了。', OUTCOME), '已经弄好了。');
  // 敏感 / 代码 / 路径整条丢
  for (const bad of [
    '路径在 C:\\work\\demo 里。',
    '去 https://example.com 看看。',
    '看 `foo()` 这个。',
    '我的 sk-abcdefghijklmnopqrstuvwxyz 用这个。',
    '这里填 tvly-dev-abc 就行。',
    '电话是 13800138000。',
    '直接写进 <script> 里。',
    '把 abcdefghijklmnopqrstuvwxyz 改掉。',
    '这句别记。',
    '不要写进回忆录。',
    '我不想忘记这件事。',
    '这件事要保密。',
  ]) {
    assert.equal(excerpt(bad, PREFERENCE), '', `应过滤：${bad}`);
  }
  // 太短或太长的句子
  assert.equal(excerpt('短。', PREFERENCE), '');
  assert.equal(excerpt(`${'今'.repeat(120)}。`, PREFERENCE), '');
  // 超长整条消息
  assert.equal(excerpt(`${'好'.repeat(1801)}。`, PREFERENCE), '');
  // 非字符串
  assert.equal(excerpt(null, PREFERENCE), '');
  assert.equal(excerpt('', PREFERENCE), '');
});

test('extractEntries: 只取真人 user/message 与纯文本最终 assistant/message', () => {
  const session = new FakeSession([]);
  const events = [
    userMsg('以后记得提醒我喝水。'),
    toolCallMsg(),
    assistantFinal('已经记下了，下次给你倒一杯。'),
    userRaw([{ type: 'text', text: '带图片的消息。' }, { type: 'image', source: 'x' }]),
    userRaw([{ type: 'text', text: '这是插件注入的。' }], 'plugin'),
    userRaw([{ type: 'text', text: '这是审批提示。' }], 'user-approval'),
    assistantFinal('最终答复里带图也不行。', [{ type: 'image', source: 'x' }]),
    assistantFinal('已经做好了。'),
  ];
  const entries = extractEntries(session, events);
  assert.deepEqual(
    entries.map((e) => [e.role, e.kind]),
    [
      ['你', 'user'],
      ['助手', 'assistant'],
      ['助手', 'assistant'],
    ],
  );
  assert.equal(entries[0].text, '以后记得提醒我喝水。');
  assert.equal(entries[1].text, '已经记下了，下次给你倒一杯。');
  assert.equal(entries[2].text, '已经做好了。');
});

test('collectHighlights: 你→最终答复配对、拒记跳过、去重、待答状态', () => {
  const entries1 = [
    { role: '你', kind: 'user', text: '以后别再熬夜了哦。' },
    { role: '助手', kind: 'assistant', text: '行吧，已经记下了。' },
    { role: '你', kind: 'user', text: '那下次提醒我。' },
  ];
  const first = collectHighlights(entries1, false);
  assert.deepEqual(first.lines, [
    ['你', '以后别再熬夜了哦。'],
    ['助手', '行吧，已经记下了。'],
    ['你', '那下次提醒我。'],
  ]);
  assert.equal(first.pending, true);

  const second = collectHighlights([{ role: '助手', kind: 'assistant', text: '已经提醒过了。' }], first.pending);
  assert.deepEqual(second.lines, [['助手', '已经提醒过了。']]);
  assert.equal(second.pending, false);

  // 用户说别记：该条与紧接着的答复都不收
  const refused = collectHighlights([
    { role: '你', kind: 'user', text: '这句别记。' },
    { role: '助手', kind: 'assistant', text: '好的，已经忘了。' },
  ], false);
  assert.deepEqual(refused.lines, []);
  assert.equal(refused.pending, false);

  // 用户那条不合格（含路径）→ 紧接着的答复也不收
  const blocked = collectHighlights([
    { role: '你', kind: 'user', text: '看看 C:\\x 吧。' },
    { role: '助手', kind: 'assistant', text: '已经看过了。' },
  ], false);
  assert.deepEqual(blocked.lines, []);
  assert.equal(blocked.pending, false);

  // 重复句只留一次
  const repeated = collectHighlights([
    { role: '你', kind: 'user', text: '你好呀，在吗？' },
    { role: '助手', kind: 'assistant', text: '已经在了。' },
    { role: '你', kind: 'user', text: '你好呀，在吗？' },
  ], false);
  assert.equal(repeated.lines.filter(([, t]) => t === '你好呀，在吗？').length, 1);
});

test('collectHighlights: 近期 8 句 + 更早偏好句最多 4 条', () => {
  const entries = [
    { role: '你', kind: 'user', text: '以后记得提醒我喝水。' },
    { role: '助手', kind: 'assistant', text: '已经记下了。' },
    { role: '你', kind: 'user', text: '今天天气真不错。' },
    { role: '助手', kind: 'assistant', text: '已经看到了。' },
    { role: '你', kind: 'user', text: '再说一点别的吧。' },
    { role: '助手', kind: 'assistant', text: '已经完成了。' },
  ];
  const result = collectHighlights(entries, false, { maxRecent: 2, maxEarly: 1 });
  assert.deepEqual(result.lines, [
    ['你', '以后记得提醒我喝水。'],
    ['你', '再说一点别的吧。'],
    ['助手', '已经完成了。'],
  ]);
  assert.equal(result.pending, false);
});

test('同步续页：写入、游标推进、无新事件不重复、中途压缩等答复', async () => {
  const { cfg } = makeTemp();
  const session = new FakeSession([
    userMsg('以后记得提醒我喝水。'),
    assistantFinal('已经记下了。'),
  ]);

  const first = await syncMemoir(session, cfg);
  assert.equal(first.status, 'appended');
  assert.equal(first.lines, 2);
  const page = pagePath(cfg);
  assert.equal(existsSync(page), true);
  const text1 = readFileSync(page, 'utf8');
  assert.match(text1, /^# 自动续页/);
  assert.match(text1, /- \*\*你\*\*　以后记得提醒我喝水。/);
  assert.match(text1, /- \*\*助手\*\*　已经记下了。/);
  assert.match(text1, /<!-- cursor=2 pending=0 rounds=1 organized=0 -->\n$/);

  // 无新事件：完全不动文件
  const mtimeBefore = statSync(page).mtimeMs;
  const again = await syncMemoir(session, cfg);
  assert.equal(again.status, 'no-new-events');
  assert.equal(readFileSync(page, 'utf8'), text1);
  assert.equal(statSync(page).mtimeMs, mtimeBefore);

  // 新 user 句，还没有最终答复 → pending=1
  session.push(userMsg('下次我们去看海吧。'));
  const second = await syncMemoir(session, cfg);
  assert.equal(second.status, 'appended');
  assert.equal(second.pending, true);
  const text2 = readFileSync(page, 'utf8');
  assert.match(text2, /下次我们去看海吧。/);
  assert.match(text2, /cursor=3 pending=1/);

  // 工具中间轮不算最终答复，pending 保持；只有游标前移，没有新段落
  session.push(toolCallMsg());
  const mid = await syncMemoir(session, cfg);
  assert.equal(mid.status, 'cursor-advanced');
  assert.equal(mid.lines, 0);
  assert.equal(mid.pending, true);
  const text3 = readFileSync(page, 'utf8');
  assert.match(text3, /cursor=4 pending=1/);

  // 最终答复出现 → 接上，不重复抄 user 句
  session.push(assistantFinal('已经想好了，到时候提醒你。'));
  const third = await syncMemoir(session, cfg);
  assert.equal(third.pending, false);
  const text4 = readFileSync(page, 'utf8');
  assert.match(text4, /- \*\*助手\*\*　已经想好了，到时候提醒你。/);
  assert.match(text4, /cursor=5 pending=0/);
  assert.equal((text4.match(/下次我们去看海吧。/g) || []).length, 1);

  const log = readFileSync(cfg.logFile, 'utf8');
  assert.match(log, /appended cursor=2 end=2 lines=2 pending=0/);
  assert.match(log, /no-new-events cursor=2/);
});

test('作用域：只认配置工作区的普通主会话；跳过其他工作区、子代理、侧对话与继承前缀', async () => {
  const { cfg } = makeTemp();
  const sample = [userMsg('以后记得提醒我。'), assistantFinal('已经记下了。')];

  const other = new FakeSession(sample, { id: 'session-other-1', cwd: 'C:\\work\\elsewhere' });
  assert.deepEqual(await syncMemoir(other, cfg), { status: 'skipped', why: 'other-workspace' });
  assert.equal(existsSync(join(cfg.memoirDir, '续页')), false);

  const sub = new FakeSession(sample, { id: 'session-sub-1', origin: 'subagent' });
  assert.equal((await syncMemoir(sub, cfg)).why, 'origin-subagent');

  const side = new FakeSession(sample, { id: 'session-side-1', origin: 'side' });
  assert.equal((await syncMemoir(side, cfg)).why, 'origin-side');

  const badId = new FakeSession(sample, { id: '../evil' });
  assert.equal((await syncMemoir(badId, cfg)).why, 'bad-session-id');

  const rewind = new FakeSession(sample, { id: 'session-rewind-1', origin: 'rewind' });
  assert.equal((await syncMemoir(rewind, cfg)).status, 'appended');
  assert.equal(existsSync(pagePath(cfg, 'session-rewind-1')), true);

  // 普通 fork：继承前缀不重抄，从 inheritedEventCount 之后开始
  const fork = new FakeSession([
    userMsg('旧会话里的话以后记得。'),
    assistantFinal('已经记下了。'),
    userMsg('新会话里的第一句。'),
    assistantFinal('已经完成了。'),
  ], { id: 'session-fork-1', inheritedEventCount: 2 });
  await syncMemoir(fork, cfg);
  const forkText = readFileSync(pagePath(cfg, 'session-fork-1'), 'utf8');
  assert.equal(forkText.includes('旧会话里的话'), false);
  assert.match(forkText, /新会话里的第一句。/);
  assert.match(forkText, /已经完成了。/);
  assert.match(forkText, /cursor=4 pending=0/);
});

test('默认设置：不写任何配置也能用（写到 cwd/回忆录，称呼默认为 你 / 助手）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memoir-default-'));
  const cwd = join(dir, 'proj');
  const session = new FakeSession(
    [userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')],
    { id: 'session-default-1', cwd },
  );
  assert.deepEqual(normalizeConfig({}), {
    ...DEFAULTS,
    workspace: '',
    memoirDir: '',
    logFile: '',
    userLabel: '你',
    assistantLabel: '助手',
  });
  assert.deepEqual(resolvePaths(session, {}), {
    memoirDir: join(cwd, '回忆录'),
    memoirFile: join(cwd, '回忆录', '回忆录.md'),
    logFile: join(cwd, '回忆录', 'memoir-compaction.log'),
  });

  const result = await syncMemoir(session, {});
  assert.equal(result.status, 'appended');
  const page = join(cwd, '回忆录', '续页', 'session-default-1.md');
  assert.equal(existsSync(page), true);
  const text = readFileSync(page, 'utf8');
  assert.match(text, /- \*\*你\*\*　以后记得提醒我喝水。/);
  assert.match(text, /- \*\*助手\*\*　已经记下了。/);
  assert.match(text, /<!-- cursor=2 pending=0 rounds=1 organized=0 -->\n$/);
  assert.match(readFileSync(join(cwd, '回忆录', 'memoir-compaction.log'), 'utf8'), /appended cursor=2/);

  // 自定义称呼 / 相对 memoirDir 也生效
  const custom = await syncMemoir(new FakeSession([
    userMsg('以后记得提醒我喝水。'),
    assistantFinal('已经记下了。'),
  ], { id: 'session-custom-1', cwd }), { memoirDir: 'notes', userLabel: '主人', assistantLabel: '小助手' });
  assert.equal(custom.status, 'appended');
  const customText = readFileSync(join(cwd, 'notes', '续页', 'session-custom-1.md'), 'utf8');
  assert.match(customText, /- \*\*主人\*\*　以后记得提醒我喝水。/);
  assert.match(customText, /- \*\*小助手\*\*　已经记下了。/);
});

test('保护手写续页：缺少游标注释时不覆盖', async () => {
  const { cfg } = makeTemp();
  mkdirSync(join(cfg.memoirDir, '续页'), { recursive: true });
  const page = pagePath(cfg);
  writeFileSync(page, '# 我手写的\n\n这一页没有游标，插件不要动它。\n', 'utf8');
  const session = new FakeSession([userMsg('以后记得提醒我。'), assistantFinal('已经记下了。')]);
  const result = await syncMemoir(session, cfg);
  assert.equal(result.status, 'error');
  assert.match(readFileSync(page, 'utf8'), /这一页没有游标，插件不要动它。/);
  assert.match(readFileSync(cfg.logFile, 'utf8'), /missing cursor marker/);
});

test('summarize 钩子：先同步再调用原方法；重装不重复包；失败不阻断压缩；事件兜底', async () => {
  const { cfg } = makeTemp();
  const calls = [];
  const engine = {
    async summarize(input, agent, signal) {
      calls.push({ input, agent, signal });
      return 'original-summary';
    },
  };
  const handlers = new Map();
  const ctx = {
    inject(deps, cb) {
      if (deps[0] === 'llm') return; // 这个测试只走 summarize 钩子
      if (deps[0] === 'tools') return;
      assert.deepEqual(deps, ['compaction']);
      cb({ compaction: engine });
    },
    on(name, fn) {
      handlers.set(name, fn);
    },
  };

  apply(ctx, cfg);
  assert.equal(engine.summarize.__dshMemoirSync, true);
  const wrappedOnce = engine.summarize;

  // 重装同一个 engine：不再叠一层
  apply(ctx, cfg);
  assert.equal(engine.summarize, wrappedOnce);

  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  const ret = await engine.summarize({ messages: [] }, { session }, undefined);
  assert.equal(ret, 'original-summary');
  assert.equal(calls.length, 1);
  assert.match(readFileSync(pagePath(cfg), 'utf8'), /以后记得提醒我喝水。/);

  // compaction/start 兜底：即使 summarize 被其他插件抢先包走也能同步
  session.push(userMsg('下次我们去看海吧。'));
  session.push(assistantFinal('已经想好了，到时候提醒你。'));
  const handler = handlers.get('session/event');
  assert.equal(typeof handler, 'function');
  handler(session, { type: 'compaction/start' });
  await new Promise((resolve) => setTimeout(resolve, 40));
  const fallbackText = readFileSync(pagePath(cfg), 'utf8');
  assert.match(fallbackText, /下次我们去看海吧。/);
  assert.match(fallbackText, /已经想好了，到时候提醒你。/);
  assert.match(fallbackText, /cursor=4 pending=0/);

  // 无关事件不触发
  session.push(userMsg('这轮不想写进去。'));
  handler(session, { type: 'turn/end' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(readFileSync(pagePath(cfg), 'utf8'), fallbackText);

  // 同步失败（这里把回忆录目录指到一个普通文件上）：原 summarize 照样返回
  const { dir } = makeTemp();
  const blockedPath = join(dir, 'blocked-file');
  writeFileSync(blockedPath, 'not a directory', 'utf8');
  const sadCfg = { ...cfg, memoirDir: blockedPath };
  const engine2 = {
    async summarize() {
      return 'still-works';
    },
  };
  const ctx2 = {
    inject(deps, cb) { if (deps[0] === 'llm') return; cb({ compaction: engine2 }); },
    on() {},
  };
  apply(ctx2, sadCfg);
  const s2 = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  assert.equal(await engine2.summarize({ messages: [] }, { session: s2 }, undefined), 'still-works');
  assert.match(readFileSync(cfg.logFile, 'utf8'), /hook error|error/);
});

test('裸引擎（没有 compaction 服务 / 没有 summarize）不会抛错', () => {
  const { cfg } = makeTemp();
  assert.doesNotThrow(() => apply({ inject() {}, on() {} }, cfg));
  assert.doesNotThrow(() => apply({
    inject(deps, cb) { cb({}); },
    on() {},
  }, cfg));
});

test('inScope / normalizeConfig / resolvePaths 基本形状', () => {
  const cfg = normalizeConfig({});
  assert.equal(cfg.workspace, '');
  assert.equal(cfg.maxRecent, 8);
  assert.equal(cfg.maxEarly, 4);
  assert.equal(cfg.userLabel, '你');
  assert.equal(cfg.assistantLabel, '助手');
  assert.equal(normalizeConfig({ maxRecent: 0, maxEarly: -1, maxMessageChars: 1 }).maxRecent, 1);
  assert.equal(normalizeConfig({ maxRecent: 0, maxEarly: -1, maxMessageChars: 1 }).maxEarly, 0);
  assert.equal(normalizeConfig({ maxRecent: 0, maxEarly: -1, maxMessageChars: 1 }).maxMessageChars, 200);
  assert.equal(normalizeConfig({ userLabel: '', assistantLabel: 'x'.repeat(30) }).assistantLabel, '助手');

  assert.equal(inScope({ id: 'session-a', header: { cwd: 'C:/work/demo' }, readEvents() {} }, cfg).ok, true);
  assert.equal(inScope({ id: 'session-a', header: { cwd: 'C:\\work\\demo' }, readEvents() {} }, { workspace: 'c:/work/demo/' }).ok, true);
  assert.equal(inScope({ id: 'session-a', header: { cwd: 'C:\\work\\other' }, readEvents() {} }, { workspace: WORKSPACE }).why, 'other-workspace');
  assert.equal(inScope({ id: 'session-a', header: {}, readEvents() {} }, cfg).why, 'no-cwd');
  assert.equal(inScope(null, cfg).ok, false);
});

test('整理：每 N 次压缩把新摘录写进回忆录正文，rounds 归零，未到不调模型', async () => {
  const { cfg } = makeTemp();
  const memoirFile = join(cfg.memoirDir, '回忆录.md');
  mkdirSync(cfg.memoirDir, { recursive: true });
  writeFileSync(memoirFile, '# 我的回忆录\n\n## 续写约定\n\n- 只往后追加。\n', 'utf8');
  const localCfg = { ...cfg, organizeEvery: 2 };
  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  const seen = [];
  const llm = {
    async *stream(options) {
      seen.push(options);
      yield { type: 'text-delta', text: '那天你让我提醒你喝水，' };
      yield { type: 'text-delta', text: '我把这件事记在了心里。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  const deps = { llm, target: { provider: 'p', model: 'm' } };

  const first = await syncMemoir(session, localCfg, deps);
  assert.equal(first.rounds, 1);
  assert.equal(seen.length, 0);
  assert.match(readFileSync(pagePath(cfg), 'utf8'), /rounds=1 organized=0/);

  session.push(userMsg('下次我们去看海吧。'));
  session.push(assistantFinal('已经想好了。'));
  const second = await syncMemoir(session, localCfg, deps);
  assert.equal(second.rounds, 2);
  assert.equal(seen.length, 1);
  const options = seen[0];
  assert.equal(options.provider, 'p');
  assert.equal(options.model, 'm');
  assert.equal(options.purpose, 'compaction');
  assert.equal(options.messages.length, 1);
  assert.match(options.messages[0].content[0].text, /以后记得提醒我喝水/);
  assert.match(options.messages[0].content[0].text, /下次我们去看海吧/);
  const text = readFileSync(memoirFile, 'utf8');
  assert.match(text, /只往后追加。/);
  assert.match(text, /## .* · 自动整理/);
  assert.match(text, /那天你让我提醒你喝水，我把这件事记在了心里。/);
  const pageText = readFileSync(pagePath(cfg), 'utf8');
  const marker = /<!-- cursor=(\d+) pending=0 rounds=(\d+) organized=(\d+) -->/.exec(pageText);
  assert.ok(marker);
  assert.equal(marker[2], '0');
  assert.equal(Number(marker[3]), pageText.indexOf('<!--'));

  // 整理后重新计数：下一次还没到 2，不再调模型
  session.push(userMsg('以后记得早点睡。'));
  session.push(assistantFinal('已经记下了。'));
  await syncMemoir(session, localCfg, deps);
  assert.equal(seen.length, 1);
  assert.match(readFileSync(pagePath(cfg), 'utf8'), /rounds=1 organized=\d+/);
});

test('整理：NO_ENTRY/敏感输出不写正文；失败保留 rounds 下次重试；organizeEvery=0 关闭', async () => {
  const { cfg } = makeTemp();
  const memoirFile = join(cfg.memoirDir, '回忆录.md');
  mkdirSync(cfg.memoirDir, { recursive: true });
  writeFileSync(memoirFile, '# 回忆录\n\n旧章。\n', 'utf8');
  const localCfg = { ...cfg, organizeEvery: 1 };
  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  const reply = (text) => ({
    async *stream() {
      yield { type: 'text-delta', text };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  });
  const deps = (llm) => ({ llm, target: { provider: 'p', model: 'm' } });

  // NO_ENTRY：不写正文，rounds 归零
  await syncMemoir(session, localCfg, deps(reply('NO_ENTRY')));
  assert.equal(readFileSync(memoirFile, 'utf8'), '# 回忆录\n\n旧章。\n');
  assert.match(readFileSync(pagePath(cfg), 'utf8'), /rounds=0 /);

  // 失败：保留 rounds，下次再试
  const failing = {
    async *stream() {
      yield { type: 'finish', reason: { kind: 'error' } };
    },
  };
  session.push(userMsg('下次我们去看海吧。'));
  session.push(assistantFinal('已经想好了。'));
  await syncMemoir(session, localCfg, deps(failing));
  assert.match(readFileSync(pagePath(cfg), 'utf8'), /rounds=1 /);
  assert.equal(readFileSync(memoirFile, 'utf8'), '# 回忆录\n\n旧章。\n');

  // 重试成功
  session.push(userMsg('以后记得早点睡。'));
  session.push(assistantFinal('已经记下了。'));
  await syncMemoir(session, localCfg, deps(reply('我们把看海和早睡都记下了。')));
  assert.match(readFileSync(memoirFile, 'utf8'), /我们把看海和早睡都记下了。/);
  assert.match(readFileSync(pagePath(cfg), 'utf8'), /rounds=0 /);

  // 输出带路径：整行被滤掉，不写正文，rounds 归零
  session.push(userMsg('以后记得好好吃饭。'));
  session.push(assistantFinal('已经记下了。'));
  const before = readFileSync(memoirFile, 'utf8');
  await syncMemoir(session, localCfg, deps(reply('我记住了 E:\\x 里的秘密。')));
  assert.equal(readFileSync(memoirFile, 'utf8'), before);
  assert.match(readFileSync(pagePath(cfg), 'utf8'), /rounds=0 /);

  // organizeEvery=0：只同步续页，不调模型，也不建正文
  const { cfg: offCfg } = makeTemp();
  const off = { ...offCfg, organizeEvery: 0 };
  const offSession = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  let called = 0;
  const spy = {
    async *stream() {
      called += 1;
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  await syncMemoir(offSession, off, deps(spy));
  assert.equal(called, 0);
  assert.equal(existsSync(join(off.memoirDir, '回忆录.md')), false);
});

test('cleanOrganizeOutput / excerptSections：清代码块与标题行、丢敏感行、只取摘录段', () => {
  assert.equal(cleanOrganizeOutput('NO_ENTRY'), '');
  assert.equal(cleanOrganizeOutput('no_entry'), '');
  assert.equal(cleanOrganizeOutput('```\n你好呀。\n```'), '你好呀。');
  assert.equal(cleanOrganizeOutput('# 标题\n\n正文。'), '正文。');
  assert.equal(cleanOrganizeOutput('我记住了 E:\\x 里的秘密。'), '');
  assert.equal(cleanOrganizeOutput('第一行。\n我记住了 E:\\x 里的秘密。\n第二行。'), '第一行。\n第二行。');
  assert.equal(cleanOrganizeOutput(null), '');

  const page = '# 续页\n\n开卷的话。\n\n## 2026-12-20 21:04 · 压缩前自动摘录\n\n- **你**　好。\n\n## 2026-12-20 22:04 · 压缩前自动摘录\n\n- **你**　也好。\n\n手写补注。\n';
  const picked = excerptSections(page);
  assert.match(picked, /21:04/);
  assert.match(picked, /22:04/);
  assert.equal(picked.includes('开卷的话'), false);
  assert.equal(picked.includes('手写补注'), false);
  assert.equal(excerptSections('只有手写。'), '');
});

test('旧版游标注释（没有 rounds/organized）照常读，并从 0 起算', async () => {
  const { cfg } = makeTemp();
  mkdirSync(join(cfg.memoirDir, '续页'), { recursive: true });
  writeFileSync(pagePath(cfg), '# 手写过的续页\n\n<!-- cursor=0 pending=0 -->\n', 'utf8');
  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  const result = await syncMemoir(session, cfg);
  assert.equal(result.status, 'appended');
  assert.equal(result.rounds, 1);
  const text = readFileSync(pagePath(cfg), 'utf8');
  assert.match(text, /# 手写过的续页/);
  assert.match(text, /rounds=1 organized=0/);
});
test('整理：十轮摘录与正文全文都进 prompt，不截断；件数不设上限', async () => {
  const { cfg } = makeTemp();
  const memoirFile = join(cfg.memoirDir, '回忆录.md');
  mkdirSync(cfg.memoirDir, { recursive: true });
  writeFileSync(memoirFile, `# 回忆录\n\n## 很旧的章节\n\n正文开头标记。\n\n${'记'.repeat(3000)}\n`, 'utf8');
  const localCfg = { ...cfg, organizeEvery: 1 };
  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  const seen = [];
  const llm = {
    async *stream(options) {
      seen.push(options);
      yield { type: 'text-delta', text: '正文。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  await syncMemoir(session, localCfg, { llm, target: { provider: 'p', model: 'm' } });
  assert.equal(seen.length, 1);
  const prompt = seen[0].messages[0].content[0].text;
  assert.match(prompt, /以后记得提醒我喝水/);
  assert.match(prompt, /正文开头标记/);
  assert.match(prompt, /记{3000}/);
  assert.match(prompt, /不设件数上限/);
  assert.equal(prompt.includes('0–3'), false);
});

test('整理：新攒下的摘录全部进 prompt，不按字数截断，成功后 rounds 归零', async () => {
  const { cfg } = makeTemp();
  mkdirSync(join(cfg.memoirDir, '续页'), { recursive: true });
  const page = [
    '# 自动续页', '',
    '## 2026-12-20 21:04 · 压缩前自动摘录', '',
    '- **你**　第一轮的话。', '',
    '## 2026-12-20 21:14 · 压缩前自动摘录', '',
    `- **你**　${'我'.repeat(7000)}`, '',
    '<!-- cursor=0 pending=0 rounds=1 organized=0 -->', '',
  ].join('\n');
  writeFileSync(pagePath(cfg), page, 'utf8');
  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  const localCfg = { ...cfg, organizeEvery: 2 };
  const seen = [];
  const llm = {
    async *stream(options) {
      seen.push(options);
      yield { type: 'text-delta', text: '正文。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  await syncMemoir(session, localCfg, { llm, target: { provider: 'p', model: 'm' } });
  assert.equal(seen.length, 1);
  const prompt = seen[0].messages[0].content[0].text;
  assert.match(prompt, /第一轮的话/);
  assert.match(prompt, /我{7000}/);
  assert.match(readFileSync(pagePath(cfg), 'utf8'), /rounds=0 organized=\d+/);
});

test('事件兜底带 llm 与路由：手动 /compact 绕过 summarize 钩子时也能整理', async () => {
  const { cfg } = makeTemp();
  const memoirFile = join(cfg.memoirDir, '回忆录.md');
  mkdirSync(cfg.memoirDir, { recursive: true });
  writeFileSync(memoirFile, '# 回忆录\n\n旧章。\n', 'utf8');
  const localCfg = { ...cfg, organizeEvery: 1 };
  const seen = [];
  const llm = {
    async *stream(options) {
      seen.push(options);
      yield { type: 'text-delta', text: '这次压缩值得记。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  const engine = { config: {}, summarize: async () => 'original' };
  const handlers = new Map();
  const ctx = {
    get(name) { return name === 'llm' ? llm : undefined; },
    inject(deps, cb) { cb({ compaction: engine, get: (n) => (n === 'llm' ? llm : undefined), llm }); },
    on(name, fn) { handlers.set(name, fn); },
  };
  apply(ctx, localCfg);
  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  session.requestHeader = () => ({ config: { provider: 'p2', model: 'm2' } });
  assert.deepEqual(resolveOrganizeTarget(engine, session), { provider: 'p2', model: 'm2' });
  handlers.get('session/event')(session, { type: 'compaction/start' });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].provider, 'p2');
  assert.equal(seen[0].model, 'm2');
  assert.match(readFileSync(memoirFile, 'utf8'), /这次压缩值得记/);
  assert.match(readFileSync(pagePath(cfg), 'utf8'), /rounds=0 organized=\d+/);
  assert.equal(readFileSync(cfg.logFile, 'utf8').includes('deps missing'), false);
});

test('根级实例：apply 时 llm 还没就绪、inject 也不回调，事件到来时实时取 llm 仍能整理', async () => {
  const { cfg } = makeTemp();
  const memoirFile = join(cfg.memoirDir, '回忆录.md');
  mkdirSync(cfg.memoirDir, { recursive: true });
  writeFileSync(memoirFile, '# 回忆录\n\n旧章。\n', 'utf8');
  const localCfg = { ...cfg, organizeEvery: 1 };
  const seen = [];
  const llm = {
    async *stream(options) {
      seen.push(options);
      yield { type: 'text-delta', text: '根级兜底也值得记。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  const engine = { config: {}, summarize: async () => 'original' };
  const handlers = new Map();
  let ready = false;
  const ctx = {
    get(name) { return ready && name === 'llm' ? llm : undefined; },
    inject(deps, cb) {
      // 根域看不到 compaction；llm 的 inject 在 apply 时也没就绪，之后不会自动回调。
      if (deps[0] === 'compaction' || !ready) return;
      cb({ get: (n) => (n === 'llm' ? llm : undefined), llm });
    },
    on(name, fn) { handlers.set(name, fn); },
  };
  apply(ctx, localCfg);
  ready = true;
  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  session.requestHeader = () => ({ config: { provider: 'p', model: 'm' } });
  handlers.get('session/event')(session, { type: 'compaction/start' });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(seen.length, 1);
  assert.match(readFileSync(memoirFile, 'utf8'), /根级兜底也值得记/);
  assert.match(readFileSync(pagePath(cfg), 'utf8'), /rounds=0 organized=\d+/);
  assert.equal(readFileSync(cfg.logFile, 'utf8').includes('deps missing'), false);
});
test('memoir_status 读取游标与 rounds，并拒绝 out-of-scope 会话', async () => {
  const { cfg } = makeTemp();
  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  await syncMemoir(session, cfg);
  writeFileSync(cfg.memoirFile ?? join(cfg.memoirDir, '回忆录.md'), '# 回忆录\n\n## 2026-12-29 19:00 · 自动整理\n\n旧正文。\n', 'utf8');
  const status = memoirStatus(session, cfg);
  assert.equal(status.ok, true);
  assert.equal(status.page_exists, true);
  assert.equal(status.cursor, 2);
  assert.equal(status.rounds, 1);
  assert.equal(status.organize_every, 10);
  assert.equal(status.organize_due, false);
  assert.equal(status.last_organized_at, '2026-12-29 19:00');
  assert.equal(status.backup_before_organize, true);
  const other = new FakeSession([], { cwd: 'C:\\work\\other' });
  assert.equal(memoirStatus(other, cfg).ok, false);
});

test('memoir_search 在正文与续页里查找关键词并限制条数', async () => {
  const { cfg } = makeTemp();
  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  await syncMemoir(session, cfg);
  mkdirSync(cfg.memoirDir, { recursive: true });
  writeFileSync(cfg.memoirFile ?? join(cfg.memoirDir, '回忆录.md'), '# 回忆录\n\n前言。\n记得那年看海。\n后记。\n', 'utf8');
  const r = searchMemoir(session, cfg, '记得');
  assert.equal(r.ok, true);
  assert.equal(r.total, 2);
  assert.deepEqual(r.matches.map((m) => m.source).sort(), ['memoir', 'page']);
  assert.equal(r.matches[0].before, '前言。');
  assert.equal(r.matches[0].after, '后记。');
  const limited = searchMemoir(session, cfg, '记得', 1);
  assert.equal(limited.matches.length, 1);
  assert.equal(limited.truncated, true);
  assert.equal(searchMemoir(session, cfg, '   ').ok, false);
});

test('memoir tools：注册三个工具；memoir_organize 手动整理不等 rounds；status/search 可调用', async () => {
  const { cfg } = makeTemp();
  const llmCalls = [];
  const llm = {
    async *stream(options) {
      llmCalls.push(options);
      yield { type: 'text-delta', text: '那天你说要一起看海。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  const engine = {
    config: { summarizationProvider: 'p', summarizationModel: 'm' },
    async summarize() { return 's'; },
  };
  const tools = [];
  const ctx = {
    inject(deps, cb) {
      if (deps[0] === 'llm') return cb({ get: (n) => (n === 'llm' ? llm : undefined), llm });
      if (deps[0] === 'tools') return cb({ tools: { register(def) { tools.push(def); return () => {}; } } });
      return cb({ compaction: engine });
    },
    on() {},
    effect() {},
  };
  apply(ctx, { ...cfg, organizeEvery: 10 });
  assert.deepEqual(tools.map((t) => t.name).sort(), ['memoir_organize', 'memoir_search', 'memoir_status']);
  const session = new FakeSession([userMsg('以后记得提醒我喝水。'), assistantFinal('已经记下了。')]);
  await syncMemoir(session, cfg);
  mkdirSync(cfg.memoirDir, { recursive: true });
  const memoirFile = cfg.memoirFile ?? join(cfg.memoirDir, '回忆录.md');
  const oldMemoir = '# 回忆录\n\n旧正文。\n';
  writeFileSync(memoirFile, oldMemoir, 'utf8');
  const exec = { agent: { session }, signal: new AbortController().signal };
  const organize = tools.find((t) => t.name === 'memoir_organize');
  const res = JSON.parse(await organize.execute({}, exec));
  assert.equal(res.ok, true);
  assert.equal(res.status, 'written');
  assert.match(readFileSync(cfg.memoirFile ?? join(cfg.memoirDir, '回忆录.md'), 'utf8'), /一起看海/);
  assert.equal(existsSync(`${memoirFile}.bak`), true);
  assert.equal(readFileSync(`${memoirFile}.bak`, 'utf8'), oldMemoir);
  assert.equal(llmCalls.length, 1);
  const res2 = JSON.parse(await organize.execute({}, exec));
  assert.equal(res2.status, 'nothing-new');
  const status = JSON.parse(await tools.find((t) => t.name === 'memoir_status').execute({}, exec));
  assert.equal(status.rounds, 0);
  const search = JSON.parse(await tools.find((t) => t.name === 'memoir_search').execute({ query: '看海' }, exec));
  assert.equal(search.ok, true);
  assert.ok(search.total >= 1);
});
