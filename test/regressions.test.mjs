import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, syncMemoir } from '../index.js';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'memoir demo 中文-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const events = [];
  const prompts = [];
  const deps = {
    llm: { async *stream(options) {
      prompts.push(options.messages[0].content[0].text);
      yield { type: 'text-delta', text: '我们约好周末去散步。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    } },
    target: { provider: 'fake', model: 'example' },
  };
  const session = {
    header: { cwd: root }, id: 'test-thread',
    get seq() { return events.length; },
    readEvents: async (start, end) => events.slice(start, end),
    requestHeader: () => ({config: deps.target}),
  };
  const page = join(root, '回忆录', '续页', 'test-thread.md');
  const read = () => readFileSync(page, 'utf8');
  const add = (text, image = false, role = 'user') => {
    const content = [{type: 'text', text}, ...(image ? [{type: 'image'}] : [])];
    const data = {role, source: {kind: role === 'user' ? 'user' : 'model'}, content};
    events.push({type: role + '/message', data: role === 'user' ? data : {message: data}});
  };
  return { root, session, deps, prompts, add, page, read };
}

test('拒记和带附件的真人消息都清除待答状态', async t => {
  const {session, add, read} = fixture(t);
  add('先记下第一件事。');
  await syncMemoir(session);
  add('请不要记录照片。', true);
  add('照片里有锦鲤。', false, 'assistant');
  for (const words of ['Do not record this.', 'Don’t log this.', "Never store this.", "Do not write this down.", "Don't write down.", "Keep this private."]) {
    add(words+' I prefer apricots.');
    add('已记住杏子。', false, 'assistant');
  }
  await syncMemoir(session);
  assert.doesNotMatch(read(), /锦鲤|杏子|apricots|照片|record|store|log this/);
  assert.match(read(), /pending=0/);
});

test('maxEarly 为零只含近期句子', async t => {
  const {session, add, read} = fixture(t);
  for (let i=0;i<12;i++) add('我喜欢颜色 '+i+'。');
  await syncMemoir(session, {maxEarly:0,maxRecent:2});
  assert.equal(read().match(/我喜欢颜色/g).length,2);
});

test('默认目录隐私保护和作用域检查早于事件日志', async t => {
  const {session, add, root, deps} = fixture(t);
  const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8'});
  git('init','--quiet');
  let onEvent;
  apply({inject(){}, on(name,cb){onEvent=cb;}},{workspace:join(root,'other')});
  onEvent(session,{type:'compaction/start'});
  assert.equal(existsSync(join(root,'回忆录')),false);
  add('第一次去看大海。');
  await syncMemoir(session,{organizeEvery:1},deps);
  assert.equal(git('ls-files','--others','--exclude-standard'),'');
});

test('补写或改写的句子不会进入模型，缩短旧章节不会漏整理', async t => {
  const {session, add, prompts, deps, page, read} = fixture(t);
  const cfg = {organizeEvery:2};
  add('第一次去看大海。');
  add('我们当时见到了小鱼。');
  await syncMemoir(session,cfg,deps);
  writeFileSync(page,read().replace('我们当时见到了小鱼。','一段改写的私人内容。')
    .replace('第一次去看大海。','第一次去看大海。\n- 私人手写补注。\n- **你**　另一段私人手写补注。'));
  add('第二次去读书。');
  await syncMemoir(session,cfg,deps);
  assert.match(prompts[0],/第一次去看大海/);
  assert.doesNotMatch(prompts[0],/私人/);
  writeFileSync(page,'# 精简了旧故事\n\n'+read().slice(read().lastIndexOf('<!-- cursor=')));
  add('第三次去游泳。');
  await syncMemoir(session,cfg,deps);
  add('第四次去爬山。');
  await syncMemoir(session,cfg,deps);
  assert.equal(prompts.length,2);
  assert.match(prompts[1],/第三次去游泳/);
  assert.match(prompts[1],/第四次去爬山/);
});

test('摘要钩子和事件重合只发一次请求，模型路由异常时仍写续页', async t => {
  const {session, add, prompts, deps, read} = fixture(t);
  const engine = {summarize: async ()=>'ok'};
  let onEvent;
  apply({llm:deps.llm,inject(names,cb){cb({compaction:engine,llm:deps.llm});}, on(name,cb){onEvent=cb;}},{organizeEvery:1});
  add('今晚去看月亮。');
  onEvent(session,{type:'compaction/start'});
  await engine.summarize({}, {session});
  assert.equal(prompts.length,1);
  session.requestHeader=()=>{throw Error('missing session config');};
  add('明天去看星星。');
  await engine.summarize({}, {session});
  assert.match(read(),/明天去看星星/);
  assert.equal(prompts.length,1);
});

test('同一轮失败不立刻再调模型，下一轮重试且不漏掉新进度', async t => {
  const {session, add, deps, read, prompts} = fixture(t);
  const cfg = {organizeEvery:1};
  let n = 0;
  const failing = {...deps, llm:{async *stream(){ n++; yield {type:'finish', reason:{kind:'error'}}; }}};
  add('第一次去看天鹅。');
  await Promise.all([syncMemoir(session,cfg,failing), syncMemoir(session,cfg,failing)]);
  assert.equal(n,1);
  assert.match(read(), /rounds=1 /);
  add('第二次去看白鹭。');
  const first = syncMemoir(session,cfg,deps);
  add('第三次去看海鸥。');
  await Promise.all([first, syncMemoir(session,cfg,deps)]);
  assert.equal(prompts.length,2);
  assert.match(prompts[0], /天鹅/);
  assert.match(prompts[0], /白鹭/);
  assert.doesNotMatch(prompts[1], /白鹭/);
  assert.match(prompts[1], /海鸥/);
});

test('多个入口补足缺失的路由时只整理一次', async t => {
  const {session, add, deps, prompts} = fixture(t);
  const cfg = {organizeEvery:1};
  add('今天去公园散步。');
  await Promise.all([syncMemoir(session,cfg),syncMemoir(session,cfg,deps),syncMemoir(session,cfg,deps)]);
  assert.equal(prompts.length,1);
});
