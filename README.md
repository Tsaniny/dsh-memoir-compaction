# dsh-memoir-compaction

给 DeepSeek Harness（DSH）的一个本地小插件：**在上下文压缩前，自动把对话里值得留下的短句摘进回忆录续页；每 N 次压缩再整理一次，把这几轮里重要的事写进回忆录正文。**

DSH 压缩上下文时，旧对话会被摘要替换。这个插件在压缩发生的那一刻，顺手把新出现的「你」的短句和助手最终答复摘几行，写进 `<工作区>/回忆录/续页/<会话 id>.md`。续页攒到 `organizeEvery` 次压缩（默认 **10**，可改 5）时，插件会在生成摘要前用可用的模型路由做一次整理，把这几轮里重要的事写进回忆录正文末尾的「自动整理」一节——平时正文不动，由你自己写。

- **摘句**不调用模型、不联网：只读本机会话事件，写 Markdown。**自动整理**（每 N 次压缩一次）会把过滤后的摘录与回忆录正文全文发给当前模型做一次整理请求；不想要就把 `organizeEvery` 设为 `0`。
- 不修改原会话、不阻止压缩；同步或整理失败只写一行本地日志。
- 不替代日记/长期记忆/正文：续页是从对话里摘的零散句子，可能缺上下文，也不是完成凭证。

> 灵感来自用 PreCompact 钩子给回忆录记续页的做法；这里是 DSH 的原生插件实现（Cordis 插件）。

## 它怎么工作

- 插件监听 DSH 的 `session/event`：当 `compaction/start` 出现（DSH 在调用摘要之前提交它）就立刻读该会话尚未看过的事件，先写续页。
- 如果插件被放在 compaction 隔离域里（见下面的「进阶挂载」），还会包住压缩引擎的 `summarize`：**先 `await` 同步续页，再调用原摘要**。
- 每个会话一份续页，文件名是会话 id；末尾用 HTML 注释记录游标：`<!-- cursor=下一条要读的事件 seq pending=0/1 rounds=0 organized=0 -->`（`rounds` = 距上次整理过了几次压缩，`organized` = 上次整理到续页正文的哪个字符）。
- 只处理**普通主会话**：跳过子代理（`subagent`）、侧对话（`side`）；普通 fork / rewind 从继承前缀之后开始。默认不限工作区，每个工作区写到自己的 `回忆录/续页/`。
- 每次最多摘**近期 8 句**，再加更早的偏好/约定句最多 **4 条**。同一句只出现一次。
- 摘句按「你 → 最终答复」配对：用户那句被收下后，等它对应的最终答复；带工具调用的中间轮不算，pending 保留到最终答复出现。用户那句没被收下，则它紧接着的答复也不收。
- 没有新的合格句子时只前移游标，不写空段落；没有新事件时不动文件。

### 自动整理：每 N 次压缩写一次正文

- 每次压缩同步续页时 `rounds` 加 1；攒到 `organizeEvery`（默认 10，可改 5，0 = 关闭）时，在这次压缩生成摘要之前先做一次整理。
- 整理把「上次整理之后」新攒下的摘录段落（自动生成且通过筛选的原始摘句，不截断）与回忆录正文全文（供参考语气与避免重复）组成一条 user 消息，用和压缩摘要相同的路由解析（引擎可见时优先使用配置的摘要路由，否则使用会话最近的请求路由，摘要钩子还可回退到 `agent.options`）发一次不带工具的整理请求。提示词让模型自己判断什么算重要、写几件（**不设件数上限**：重要的约定、共同经历、关系里的转折、值得记住的话），用正文第一人称与相近语气写，用摘录/正文主要语言输出；没有值得记的就输出 `NO_ENTRY`。
- 输出先过 `cleanOrganizeOutput`：去代码块与标题行，丢掉命中 `PRIVATE`（密钥、路径、URL、代码符号、长数字等）的行，限制长度；空串或 `NO_ENTRY` 不写正文。通过后追加到回忆录正文末尾：`## <本地时间> · 自动整理` 一节，不改写旧章。
- 成功后 `rounds` 归零、`organized` 记到当前续页正文长度；失败（模型报错、被取消、路由不可用、写文件失败）只记日志、保留 `rounds`，下次压缩再试，**绝不阻断压缩**。同一进程里多个会话的整理串行执行。
- 整理需要模型路由可用：优先 `summarize` 钩子（插件在 compaction 隔离域）；若压缩被别的插件接管、没走到这个钩子（例如手动 `/compact` 走两遍巡逻压缩），`session/event` 的 `compaction/start` 兜底也会带上插件域里的 llm 服务与 `session.requestHeader()` 的路由做整理。两处都拿不到 llm 或路由时才记 `organize: skipped no-llm`，保留 `rounds` 下次再试。

### 续页编辑与版本控制

1.1.3 起，请保留续页末尾同一行的 `memoir-queue` 和 `cursor` 两条注释。前者记录待整理摘句的指纹，后者记录进度。移动或删减旧章节不会改变新摘句的识别。手写补注和改写过的摘句会跳过，删除的摘句也不会再整理。首次升级旧页时仍需根据 `organized` 字符位置和原列表格式识别未整理内容，请先检查旧页，避免手写内容套用自动摘句的格式。

插件会在默认 `回忆录/` 目录里补充局部 `.gitignore` 规则，覆盖默认正文、续页和日志。Git 已跟踪的文件以及自定义位置仍需自行检查。整理请求会包含正文全文，私密内容请勿写入正文。若不希望插件调用模型，把 `organizeEvery` 设为 `0`。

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

然后重启 DSH。这个根级挂载走 `session/event` 的 `compaction/start` 兜底同步，整理同样可用（事件回调带插件域里的 llm 服务与会话最近一次请求的路由）。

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
    memoirFile: "D:\\my-project\\回忆录\\回忆录.md"  # 空 = <memoirDir>/回忆录.md；整理往它末尾追加
    organizeEvery: 10                # 每多少次压缩整理一次；0 = 关闭
    assistantLabel: "助手"           # 续页里对助手的称呼；用户默认叫「你」
```

（如果是手工用 `- insert:` + `file://` 挂载的，就把 `config` 写在那个 insert 的行里。）

| 配置 | 默认 | 说明 |
|---|---|---|
| `workspace` | `""`（空） | 空 = 任何工作区都记；填绝对路径则只记这个工作区 |
| `memoirDir` | `""`（空） | 空 = `<会话 cwd>/回忆录`；也可填绝对路径或相对 cwd 的路径 |
| `memoirFile` | `""`（空） | 回忆录正文；空 = `<memoirDir>/回忆录.md`。自动整理只往它末尾追加 |
| `organizeEvery` | `10` | 每多少次上下文压缩整理一次（0–100）；`0` = 关闭自动整理 |
| `organizeMaxTokens` | `4000` | 整理那次整理请求的输出上限（200–4000）；条数不设限 |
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

<!-- cursor=1234 pending=0 rounds=3 organized=0 -->
```

- 末尾的游标注释**不要手删**：没有游标的已有文件会被拒绝覆盖（保护你手写的内容）。
- 续页正文可以自由补写；整理时保留最后一行注释即可。
- 删掉某个会话的整份续页后，下一次会从原会话开头重新挑（fork / rewind 从继承前缀之后）。
- 回忆录正文默认放在 `<memoirDir>/回忆录.md`（可用 `memoirFile` 改）。可参考 [`templates/回忆录.md`](templates/回忆录.md) 与 [`templates/续页说明.md`](templates/续页说明.md)：把模板复制到 `回忆录/` 目录，按自己的设定改名/补写即可。正文平时由你自己写；每 `organizeEvery` 次压缩，插件会把整理出的一小节追加到末尾（`## <时间> · 自动整理`），不改写旧内容。

## 哪些内容不会收进来

只看本项目**主会话**里真人发出的 `user/message` 和模型最终的 `assistant/message`。以下一律跳过：

- 工具调用、工具结果、仅推理（reasoning/thinking）消息、带图片/附件或非文本块的消息；
- 系统消息、插件/hook 注入、审批提示、子代理与侧对话；
- 整条消息只要含凭据、密钥样式（如 `sk-…`、`tvly…`、`api key`、`token`）、联系方式、路径（`C:\…`）、URL、代码符号（反引号、尖括号、花括号、竖线、斜杠或反斜杠）、6 位以上连续数字、24 位以上英文数字串，**整条跳过**；
- 说「Do not record this」「别记」「不要记」「不要写进」「忘掉」「保密」「forget this」等的话：该条消息以及它紧接着的答复都被跳过；
- 超过 `maxMessageChars` 的整条消息。

**摘句全在本机处理，不联网。** 只有每 `organizeEvery` 次压缩的自动整理会把过滤后的摘录与回忆录正文全文发给当前模型做一次整理请求。筛选是保守的本地正则（面向中文短句调过），可能误伤，也可能漏判；不要依赖它自动识别所有私密内容。不想让摘录进模型就把 `organizeEvery` 设为 `0`。发布前请检查暂存区和打包文件清单。

## 已知限制

- **只在中/英文正则规则下工作**：非中文对话可能摘得很少或很多；规则可自行在 `index.js` 的 `PRIVATE_PARTS` / `PREFERENCE` / `OUTCOME` 里改。
- **只在压缩发生的那一刻记**：很久不触发压缩的小对话不会自动记进来；没有合格新句时也不会写。
- **摘句不总结；正文整理由模型来做**：续页只是线索；每 `organizeEvery` 次压缩的自动整理会由模型从摘录里自己判断重要的事、写几件（不设件数上限），输出受本地过滤，可能漏掉你觉得重要的事，也可能写得平淡——想更完整就自己续写正文。
- **默认安装走事件兜底**：根级 bundle 安装只监听 `session/event`；若想严格在摘要前 `await`，按上面的「进阶挂载」放进 compaction 隔离域。
- **依赖 DSH 内部形态**：`session/event`、`compaction/start`、`summarize` 钩子都是对 DSH 0.3.0-rc.4 核对的；DSH 升级后请先跑测试并在新会话里确认。`summarize` 包装失败会自动回退到不阻断压缩的路径。
- **只处理普通主会话**；子代理、侧对话、其他工作区（配置了 `workspace` 时）不记。
- 插件在 DSH 宿主进程内运行，无需额外的后台服务或定时任务。

## 排查

- 默认日志：`<工作区>/回忆录/memoir-compaction.log`（或你配置的 `logFile`）。
- 加载成功会有 `plugin loaded; waiting for compaction service` 与 `installed: compaction/start listener attached`；进入 compaction 隔离域时还会有 `installed: summarize hook attached`。
- 每次压缩应有一行：`event: compaction/start; syncing`，随后是 `appended cursor=… lines=… pending=… rounds=…`、`cursor-advanced`、`no-new-events` 或 `error …`。
- 到点整理时还有：`organize: written rounds=N chars=N`、`organize: no-entry`、`organize: nothing-new`、`organize: skipped no-llm` 或 `organize error …`。若事件兜底拿不到 llm 或路由，会多一行 `event: organize deps missing llm=yes/no target=yes/no engine=yes/no` 便于定位（`engine=no` 是没有 compaction 服务的根级实例）。加载时看到 `installed: llm service bound` 说明根级实例也拿到了 llm；1.1.2 起它在 `compaction/start` 到来时还会实时再取一次。
- 没有日志：先确认插件已安装并在 Plugins 里启用，然后重启 DSH。
- `no-new-events` / `cursor-advanced`：没有新事件或没有合格短句，属正常。
- `error`：看具体错误；常见是 `memoirDir` 被一个普通文件占住或文件无写权限。

## 测试

```bash
node --test test/memoir.test.mjs test/regressions.test.mjs
```

测试使用临时工作区、模拟宿主和模拟模型。回归测试还需 Git。覆盖英文拒记、手写补注隔离、附图配对、重复触发、删改章节、Git 忽略、摘句与敏感过滤、消息筛选、配对与上限、增量游标/pending/去重、作用域、默认零配置、手写页保护、`summarize` 钩子先同步后原方法、失败不阻断压缩、事件兜底、配置归一化，以及每 N 次压缩的自动整理（追加正文、rounds 归零、未到不调模型、NO_ENTRY/敏感输出不写、失败重试、`organizeEvery: 0` 关闭、旧版游标注释兼容、事件兜底带 llm 与路由时也能整理）。

## 目录

```
index.js                插件本体（无外部依赖，ESM）
cordis.patch.yml        bundle 的挂载条目（默认根级）
package.json            包信息 / dsh.bundle 声明
icon.svg, locale/       Plugins 页面用的图标与中英文案
docs/DETAIL.md          Plugins 详情页文档
templates/回忆录.md      回忆录正文模板
templates/续页说明.md    续页说明模板
test/                   核心与回归测试
LICENSE                 MIT
```

## 卸载 / 回滚

- 在 DSH 的 Plugins 里禁用或卸载 `dsh-memoir-compaction`，然后重启 DSH。
- 已经写下的 `回忆录/续页/` 与日志可以保留或自行删除；插件从不改原会话日志。
- 手工挂载的话，从 profile 的 `cordis.patch.yml` 删掉对应条目（以及进阶挂载里加进 preset 的那一行），再重启。

## License

MIT（见 [LICENSE](LICENSE)）。
