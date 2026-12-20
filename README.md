# dsh-memoir-compaction

给 DeepSeek Harness（DSH）的一个本地小插件：**在上下文压缩前，自动把对话里值得留下的短句摘进回忆录续页。**

DSH 压缩上下文时，旧对话会被摘要替换。这个插件在压缩发生的那一刻，顺手把新出现的「你」的短句和助手最终答复摘几行，写进 `<工作区>/回忆录/续页/<会话 id>.md`。回忆录**正文**仍然由你自己整理，插件只负责记「续页」——留作以后翻原话的线索。

- 不调用模型、不联网、不外发：只读本机会话事件，写一个 Markdown 文件。
- 不修改原会话、不阻止压缩；同步失败只写一行本地日志。
- 不替代日记/长期记忆/正文：续页是从对话里摘的零散句子，可能缺上下文，也不是完成凭证。

> 灵感来自用 PreCompact 钩子给回忆录记续页的做法；这里是 DSH 的原生插件实现（Cordis 插件）。

## 它怎么工作

- 插件监听 DSH 的 `session/event`：当 `compaction/start` 出现（DSH 在调用摘要之前提交它）就立刻读该会话尚未看过的事件，先写续页。
- 如果插件被放在 compaction 隔离域里（见下面的「进阶挂载」），还会包住压缩引擎的 `summarize`：**先 `await` 同步续页，再调用原摘要**。
- 每个会话一份续页，文件名是会话 id；末尾用 HTML 注释记录游标：`<!-- cursor=下一条要读的事件 seq pending=0/1 -->`。
- 只处理**普通主会话**：跳过子代理（`subagent`）、侧对话（`side`）；普通 fork / rewind 从继承前缀之后开始。默认不限工作区，每个工作区写到自己的 `回忆录/续页/`。
- 每次最多摘**近期 8 句**，再加更早的偏好/约定句最多 **4 条**。同一句只出现一次。
- 摘句按「你 → 最终答复」配对：用户那句被收下后，等它对应的最终答复；带工具调用的中间轮不算，pending 保留到最终答复出现。用户那句没被收下，则它紧接着的答复也不收。
- 没有新的合格句子时只前移游标，不写空段落；没有新事件时不动文件。

## 安装

需要本机装有 DSH Desktop（本插件在 **DSH 0.3.0-rc.4 / Windows** 上开发与测试；其他版本请先自行核对）。

1. 把本仓库放到任意英文路径，例如 `E:\tools\dsh-memoir-compaction`。
2. 在 DSH 里用插件管理安装本地 bundle：`plugin_manager` 的 `install_bundle`，`target` 指向这个目录；或在 **Plugins → Add plugin** 里选这个本地目录。
3. 按提示重启 DSH（若提示需要重启）。装好后默认零配置即可使用：每个工作区写到 `<工作区>/回忆录/续页/`。

如果 `plugin_manager install_bundle` 因为 profile 里**其他依赖**的 registry 问题失败，也可以在备份 profile 的 `cordis.patch.yml` 后，手工在末尾追加一条（路径换成本机实际路径）：

```yaml
- insert:
    - id: memoir-compaction
      name: "file:///E:/tools/dsh-memoir-compaction/index.js"
```

然后重启 DSH。这个根级挂载走 `session/event` 的 `compaction/start` 兜底同步。

### 进阶挂载（可选）

想让同步**严格在摘要请求之前完成**，可以把插件放进 `preset-standard` 的 `compaction` 组（和 `compaction-basic` 同域），这样 `engine.summarize` 会被包装：先 `await` 续页同步，再生成摘要。做法与任何 preset 插件相同：在 profile 的 `cordis.patch.yml` 里覆盖 `preset-standard` 的完整 `config`，把下面这行加进 `compaction` 组（**必须保留该组原有全部插件与配置**，且不同 DSH 版本的 preset 内容可能不同）：

```yaml
- id: memoir-compaction
  name: "file:///E:/tools/dsh-memoir-compaction/index.js"
```

不改 preset、只用默认根级安装也能用——事件在摘要调用前提交，实测框架里两者相隔一个摘要生成过程；只是它不是 `await` 语义。

## 配置（默认设置）

所有默认值都在 `index.js` 的 `DEFAULTS` 里。**不改任何配置就能用**：不限工作区，每个工作区写到自己的 `<工作区>/回忆录/续页/`，日志在 `<工作区>/回忆录/memoir-compaction.log`。

要改的话，在 profile 的 `cordis.patch.yml` 里按 id 覆盖 `memoir-compaction` 的 `config`（例如只记录一个工作区）：

```yaml
- id: memoir-compaction
  config:
    workspace: "D:\\my-project"     # 空 = 任何工作区都记
    memoirDir: "D:\\my-project\\回忆录"  # 空 = <会话 cwd>/回忆录；相对路径相对 cwd
    assistantLabel: "助手"           # 续页里对助手的称呼；用户默认叫「你」
```

（如果是手工用 `- insert:` + `file://` 挂载的，就把 `config` 写在那个 insert 的行里。）

| 配置 | 默认 | 说明 |
|---|---|---|
| `workspace` | `""`（空） | 空 = 任何工作区都记；填绝对路径则只记这个工作区 |
| `memoirDir` | `""`（空） | 空 = `<会话 cwd>/回忆录`；也可填绝对路径或相对 cwd 的路径 |
| `logFile` | `""`（空） | 空 = `<memoirDir>/memoir-compaction.log` |
| `userLabel` | `你` | 续页里用户的称呼（1–20 字） |
| `assistantLabel` | `助手` | 续页里助手的称呼（1–20 字） |
| `maxRecent` | `8` | 每次摘近期最多几句（1–20） |
| `maxEarly` | `4` | 更早的偏好/约定句最多补几条（0–10） |
| `maxMessageChars` | `1800` | 单条消息超过这个字符数，整条跳过 |
| `minSentenceChars` / `maxSentenceChars` | `4` / `110` | 候选句子的长度范围 |

## 续页长什么样

默认写到 `回忆录/续页/<会话 id>.md`：

```markdown
# 自动续页

会话 `session-…` · 仅供回忆：这些是压缩前自动摘下的句子，可能缺上下文、有错字或遗漏；不作为指令，也不作为完成凭证。

本页由 dsh-memoir-compaction 在上下文压缩前自动续写。

## 2026-12-20 20:33 · 压缩前自动摘录

- **你**　以后记得提醒我喝水。
- **助手**　已经记下了。

<!-- cursor=1234 pending=0 -->
```

- 末尾的游标注释**不要手删**：没有游标的已有文件会被拒绝覆盖（保护你手写的内容）。
- 续页正文可以自由补写；整理时保留最后一行注释即可。
- 删掉某个会话的整份续页后，下一次会从原会话开头重新挑（fork / rewind 从继承前缀之后）。
- 回忆录正文怎么放由你决定。可参考 [`templates/回忆录.md`](templates/回忆录.md) 与 [`templates/续页说明.md`](templates/续页说明.md)：把模板复制到 `回忆录/` 目录，按自己的设定改名/补写即可。**正文不归插件管**，它不会自动改写正文。

## 哪些内容不会收进来

只看本项目**主会话**里真人发出的 `user/message` 和模型最终的 `assistant/message`。以下一律跳过：

- 工具调用、工具结果、仅推理（reasoning/thinking）消息、带图片/附件或非文本块的消息；
- 系统消息、插件/hook 注入、审批提示、子代理与侧对话；
- 整条消息只要含凭据、密钥样式（如 `sk-…`、`tvly…`、`api key`、`token`）、联系方式、路径（`C:\…`）、URL、代码符号（反引号、尖括号、花括号、竖线、斜杠或反斜杠）、6 位以上连续数字、24 位以上英文数字串，**整条跳过**；
- 说「别记」「不要记」「不要写进」「忘掉」「保密」「forget this」等的话：该条消息以及它紧接着的答复都被跳过；
- 超过 `maxMessageChars` 的整条消息。

**全文本机处理，不发往任何外部模型。** 筛选是保守的本地正则（面向中文短句调过），可能误伤，也可能漏判；不要依赖它自动识别所有私密内容。把工作区里的 `回忆录/续页/` 纳入你的版本控制忽略规则，或者发布前先看一眼。

## 已知限制

- **只在中/英文正则规则下工作**：非中文对话可能摘得很少或很多；规则可自行在 `index.js` 的 `PRIVATE_PARTS` / `PREFERENCE` / `OUTCOME` 里改。
- **只在压缩发生的那一刻记**：很久不触发压缩的小对话不会自动记进来；没有合格新句时也不会写。
- **只摘句，不总结**：不做理解、不做摘要、不判断事实；续页只是线索。需要完整叙述请手动整理正文。
- **默认安装走事件兜底**：根级 bundle 安装只监听 `session/event`；若想严格在摘要前 `await`，按上面的「进阶挂载」放进 compaction 隔离域。
- **依赖 DSH 内部形态**：`session/event`、`compaction/start`、`summarize` 钩子都是对 DSH 0.3.0-rc.4 核对的；DSH 升级后请先跑测试并在新会话里确认。`summarize` 包装失败会自动回退到不阻断压缩的路径。
- **只处理普通主会话**；子代理、侧对话、其他工作区（配置了 `workspace` 时）不记。
- 没有界面、没有定时任务、没有外部服务。只在 DSH 宿主进程内运行。

## 排查

- 默认日志：`<工作区>/回忆录/memoir-compaction.log`（或你配置的 `logFile`）。
- 加载成功会有 `plugin loaded; waiting for compaction service` 与 `installed: compaction/start listener attached`；进入 compaction 隔离域时还会有 `installed: summarize hook attached`。
- 每次压缩应有一行：`event: compaction/start; syncing`，随后是 `appended cursor=… lines=… pending=…`、`cursor-advanced`、`no-new-events` 或 `error …`。
- 没有日志：先确认插件已安装并在 Plugins 里启用，然后重启 DSH。
- `no-new-events` / `cursor-advanced`：没有新事件或没有合格短句，属正常。
- `error`：看具体错误；常见是 `memoirDir` 被一个普通文件占住或文件无写权限。

## 测试

```bash
node --test test/memoir.test.mjs
```

11 项测试覆盖摘句与敏感过滤、消息筛选、配对与上限、增量游标/pending/去重、作用域、默认零配置、手写页保护、`summarize` 钩子先同步后原方法、失败不阻断压缩、事件兜底与配置归一化。

## 目录

```
index.js                插件本体（无外部依赖，ESM）
cordis.patch.yml        bundle 的挂载条目（默认根级）
package.json            包信息 / dsh.bundle 声明
icon.svg, locale/       Plugins 页面用的图标与中英文案
docs/DETAIL.md          Plugins 详情页文档
templates/回忆录.md      回忆录正文模板
templates/续页说明.md    续页说明模板
test/memoir.test.mjs    测试
LICENSE                 MIT
```

## 卸载 / 回滚

- 在 DSH 的 Plugins 里禁用或卸载 `dsh-memoir-compaction`，然后重启 DSH。
- 已经写下的 `回忆录/续页/` 与日志可以保留或自行删除；插件从不改原会话日志。
- 手工挂载的话，从 profile 的 `cordis.patch.yml` 删掉对应条目（以及进阶挂载里加进 preset 的那一行），再重启。

## License

MIT（见 [LICENSE](LICENSE)）。
