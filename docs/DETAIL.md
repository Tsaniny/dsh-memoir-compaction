# 回忆录续页 · dsh-memoir-compaction

在 DSH 每次上下文压缩前，把会话里新出现的、值得回忆的短句摘进 `<工作区>/回忆录/续页/<会话 id>.md`；每 `organizeEvery` 次压缩（默认 10）再整理一次，把这几轮里重要的事写进回忆录正文 `<memoirDir>/回忆录.md` 末尾。摘句不调用模型、不联网；自动整理会把过滤后的摘录与回忆录正文全文发给当前模型做一次整理请求。

## 什么时候会记

- 监听 DSH 的 `session/event`：`compaction/start` 出现时（DSH 在调用摘要之前提交该事件）立即读该会话尚未看过的事件，先写续页。
- 若插件被放进 compaction 隔离域（preset 的 compaction 组），还会包住压缩引擎的 `summarize`：先 `await` 同步续页，再调用原摘要。
- 只处理普通主会话；跳过子代理（subagent）、侧对话（side）与 fork/rewind 的继承前缀。
- 同步失败只写本地日志，不会阻止或影响压缩。

## 输出

- 默认目录：`<会话 cwd>/回忆录/续页/<会话 id>.md`。每个主会话一份；配置 `memoirDir` 可改到别处。
- 每段最多摘近期 8 句，再加更早的偏好/约定句最多 4 条；按「你 → 最终答复」配对；没有合格新句时只前移游标。
- 末尾注释 `<!-- cursor=… pending=… rounds=… organized=… -->` 记录已读事件 seq、是否还在等最终答复、距上次整理过了几次压缩、上次整理到的续页位置。没有游标注释的已有文件会被拒绝覆盖。
- 默认日志：`<memoirDir>/memoir-compaction.log`。

## 自动整理（每 N 次压缩写一次正文）

- 每次压缩同步续页时 `rounds` 加 1；攒到 `organizeEvery`（默认 **10**，可设 5，0–100，0 = 关闭）时，在这次压缩生成摘要之前先整理。
- 整理取「上次整理之后」新追加的 `## … · 压缩前自动摘录` 段落（**全部、不截断**），连同回忆录正文全文（供参考语气与避免重复），组成一条 user 消息；用和压缩摘要相同的路由解析（引擎可见时优先使用配置的摘要路由，否则使用会话最近的请求路由，摘要钩子还可回退到 `agent.options`）发一次不带工具的整理请求。提示词让模型自己判断什么算重要、写几件（**不设件数上限**：重要的约定、共同经历、关系里的转折、值得记住的话），用正文第一人称与相近语气写，用摘录/正文主要语言输出；没有值得记的就输出 `NO_ENTRY`。
- 输出先过 `cleanOrganizeOutput`：去代码块与标题行，丢掉命中 `PRIVATE` 的行，限制长度；空串或 `NO_ENTRY` 不写正文。通过后追加到正文末尾 `## <本地时间> · 自动整理` 一节，不改写旧章。
- 成功后 `rounds` 归零、`organized` 记到当前续页正文长度；失败只记日志、保留 `rounds`，下次压缩再试，绝不阻断压缩。同一进程里多个会话的整理串行执行。
- 整理需要模型路由可用：优先 `summarize` 钩子（插件在 compaction 隔离域）；若压缩被别的插件接管、没走到这个钩子（例如手动 `/compact` 走两遍巡逻压缩），`session/event` 的 `compaction/start` 兜底也会带上插件域里的 llm 服务与 `session.requestHeader()` 的路由做整理。两处都拿不到 llm 或路由时才记 `organize: skipped no-llm`，保留 `rounds` 下次再试。

## 不会收的内容

- 只取主会话里的真人 `user/message` 与模型最终 `assistant/message`；跳过工具调用过程/结果、仅推理、带图片/附件、系统或插件注入、审批提示、子代理与侧对话。
- 整条消息只要含凭据、密钥样式、联系方式、路径、URL、代码符号（反引号、尖括号、花括号、竖线、斜杠或反斜杠）、长数字串或长英文串，整条跳过；含「别记」「不要记」「不要写进」「忘掉」「保密」等的消息及其紧接着的答复跳过；超过 `maxMessageChars`（默认 1800）的整条消息跳过。
- 摘句全在本机处理；只有每 `organizeEvery` 次压缩的自动整理会把过滤后的摘录与回忆录正文全文发给当前模型。筛选是保守的本地正则（面向中文短句调过），可能漏判或误伤；真正私密的内容不要依赖它自动识别。不想发就设 `organizeEvery: 0`。

## 配置（默认零配置即可用）

| 配置 | 默认 | 说明 |
|---|---|---|
| `workspace` | `""` | 空 = 任何工作区；填绝对路径则只记该工作区 |
| `memoirDir` | `""` | 空 = `<cwd>/回忆录`；相对路径相对 cwd |
| `memoirFile` | `""` | 回忆录正文；空 = `<memoirDir>/回忆录.md` |
| `organizeEvery` | `10` | 每多少次压缩整理一次（0–100）；0 = 关闭 |
| `organizeMaxTokens` | `4000` | 整理调用的输出上限（200–4000）；条数不设限 |
| `logFile` | `""` | 空 = `<memoirDir>/memoir-compaction.log` |
| `userLabel` / `assistantLabel` | `你` / `助手` | 续页里的称呼（1–20 字） |
| `maxRecent` / `maxEarly` | `8` / `4` | 近期句数上限 / 更早偏好句上限 |
| `maxMessageChars` | `1800` | 整条消息长度上限 |
| `minSentenceChars` / `maxSentenceChars` | `4` / `110` | 候选句长度范围 |

在 profile 的 `cordis.patch.yml` 给 `memoir-compaction` 行加 `config` 即可覆盖。

## 安装与排查

- 用 `plugin_manager` 的 `install_bundle` 安装本目录，或 Plugins → Add plugin 选本地目录，按提示重启 DSH。默认 bundle 挂载在根级，靠 `session/event` 的 `compaction/start` 同步；想严格在摘要前 `await` 写入，可把插件行加进 `preset-standard` 的 `compaction` 组（覆盖 preset 时需保留全部原配置）。
- 日志里应有 `plugin loaded`、`installed: compaction/start listener attached`，每次压缩有 `event: compaction/start; syncing` 和 `appended … rounds=…` / `cursor-advanced` / `no-new-events` / `error …`；到点整理还有 `organize: written rounds=N chars=N` / `organize: no-entry` / `organize: nothing-new` / `organize: skipped no-llm` / `organize error …`；事件兜底缺 llm 或路由时会记一行 `event: organize deps missing llm=yes/no target=yes/no engine=yes/no`（`engine=no` 是没有 compaction 服务的根级实例）。
- 1.1.2（根级 llm 就绪时机）：根级实例 apply 时 `llm` 服务往往还没 ACTIVE（Cordis 的 `ctx.get('llm')` 默认只认已激活的服务），而根域里看不到 `compaction`、`inject(['compaction'])` 不会回调，所以它缓存下来的 `serviceLlm` 一直是 undefined（日志 `deps missing llm=no target=yes engine=no`）；compaction 隔离域里的实例则能通过 `inject(['compaction'])` 拿到 llm，收到同一个 `compaction/start` 后等前一次同步结束，再用带 llm 的 deps 补做整理。现在根级实例另等 `ctx.inject(['llm'])`（成功记 `installed: llm service bound`），并在 `compaction/start` 到来时实时 `ctx.get('llm')` 兜底。
- 续页正文可手改；保留最后一行游标注释。删除某会话的整份续页后，下次会从会话开头重挑（fork / rewind 从继承前缀之后）。
- 停用：在 Plugins 里禁用/卸载，重启 DSH；或删除手工挂载的条目。插件不改原会话，已写续页可保留或删除。

## 限制

- 摘句只在压缩发生时记，不总结、不理解、不判断事实，可能漏；每 `organizeEvery` 次压缩的自动整理由模型从摘录里挑事写进正文，输出受本地过滤，可能漏掉你觉得重要的内容。
- 规则面向中文短句；其他语言可改 `index.js` 中的 `PRIVATE_PARTS` / `PREFERENCE` / `OUTCOME`。
- 依赖 DSH 0.3.0-rc.4 的事件与钩子形态；DSH 升级后请重新核对并跑 `node --test test/memoir.test.mjs test/regressions.test.mjs`。

## 编辑与发布前检查

1.1.3 起，请保留续页末尾同一行的 `memoir-queue` 和 `cursor` 两条注释。前者记录待整理摘句的指纹，后者记录进度。移动或删减旧章节不会改变新摘句的识别。手写补注和改写过的摘句会跳过，删除的摘句也不会再整理。首次升级旧页时仍需根据 `organized` 字符位置和原列表格式识别未整理内容，请先检查旧页，避免手写内容套用自动摘句的格式。

插件会在默认 `回忆录/` 目录里补充局部 `.gitignore` 规则，覆盖默认正文、续页和日志。Git 已跟踪的文件以及自定义位置仍需自行检查。整理请求会包含正文全文，私密内容请勿写入正文。若不希望插件调用模型，把 `organizeEvery` 设为 `0`。
