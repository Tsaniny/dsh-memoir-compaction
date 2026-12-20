# 回忆录续页 · dsh-memoir-compaction

在 DSH 每次上下文压缩前，把会话里新出现的、值得回忆的短句摘进 `<工作区>/回忆录/续页/<会话 id>.md`。不调用模型，不联网，不外发；只读本机会话事件，写 Markdown。

## 什么时候会记

- 监听 DSH 的 `session/event`：`compaction/start` 出现时（DSH 在调用摘要之前提交该事件）立即读该会话尚未看过的事件，先写续页。
- 若插件被放进 compaction 隔离域（preset 的 compaction 组），还会包住压缩引擎的 `summarize`：先 `await` 同步续页，再调用原摘要。
- 只处理普通主会话；跳过子代理（subagent）、侧对话（side）与 fork/rewind 的继承前缀。
- 同步失败只写本地日志，不会阻止或影响压缩。

## 输出

- 默认目录：`<会话 cwd>/回忆录/续页/<会话 id>.md`。每个主会话一份；配置 `memoirDir` 可改到别处。
- 每段最多摘近期 8 句，再加更早的偏好/约定句最多 4 条；按「你 → 最终答复」配对；没有合格新句时只前移游标。
- 末尾注释 `<!-- cursor=… pending=… -->` 记录已读事件 seq 与是否还在等最终答复。没有游标注释的已有文件会被拒绝覆盖。
- 默认日志：`<memoirDir>/memoir-compaction.log`。

## 不会收的内容

- 只取主会话里的真人 `user/message` 与模型最终 `assistant/message`；跳过工具调用过程/结果、仅推理、带图片/附件、系统或插件注入、审批提示、子代理与侧对话。
- 整条消息只要含凭据、密钥样式、联系方式、路径、URL、代码符号（反引号、尖括号、花括号、竖线、斜杠或反斜杠）、长数字串或长英文串，整条跳过；含「别记」「不要记」「不要写进」「忘掉」「保密」等的消息及其紧接着的答复跳过；超过 `maxMessageChars`（默认 1800）的整条消息跳过。
- 全文本机处理，不发往外部模型。筛选是保守的本地正则（面向中文短句调过），可能漏判或误伤；真正私密的内容不要依赖它自动识别。

## 配置（默认零配置即可用）

| 配置 | 默认 | 说明 |
|---|---|---|
| `workspace` | `""` | 空 = 任何工作区；填绝对路径则只记该工作区 |
| `memoirDir` | `""` | 空 = `<cwd>/回忆录`；相对路径相对 cwd |
| `logFile` | `""` | 空 = `<memoirDir>/memoir-compaction.log` |
| `userLabel` / `assistantLabel` | `你` / `助手` | 续页里的称呼（1–20 字） |
| `maxRecent` / `maxEarly` | `8` / `4` | 近期句数上限 / 更早偏好句上限 |
| `maxMessageChars` | `1800` | 整条消息长度上限 |
| `minSentenceChars` / `maxSentenceChars` | `4` / `110` | 候选句长度范围 |

在 profile 的 `cordis.patch.yml` 给 `memoir-compaction` 行加 `config` 即可覆盖。

## 安装与排查

- 用 `plugin_manager` 的 `install_bundle` 安装本目录，或 Plugins → Add plugin 选本地目录，按提示重启 DSH。默认 bundle 挂载在根级，靠 `session/event` 的 `compaction/start` 同步；想严格在摘要前 `await` 写入，可把插件行加进 `preset-standard` 的 `compaction` 组（覆盖 preset 时需保留全部原配置）。
- 日志里应有 `plugin loaded`、`installed: compaction/start listener attached`，每次压缩有 `event: compaction/start; syncing` 和 `appended …` / `cursor-advanced` / `no-new-events` / `error …`。
- 续页正文可手改；保留最后一行游标注释。删除某会话的整份续页后，下次会从会话开头重挑（fork / rewind 从继承前缀之后）。
- 停用：在 Plugins 里禁用/卸载，重启 DSH；或删除手工挂载的条目。插件不改原会话，已写续页可保留或删除。

## 限制

- 只在压缩发生时记；不总结、不理解、不判断事实；只摘句，可能漏。
- 规则面向中文短句；其他语言可改 `index.js` 中的 `PRIVATE_PARTS` / `PREFERENCE` / `OUTCOME`。
- 依赖 DSH 0.3.0-rc.4 的事件与钩子形态；DSH 升级后请重新核对并跑 `node --test test/memoir.test.mjs`。
