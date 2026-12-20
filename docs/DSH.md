# DSH 回忆录插件

[项目首页](../README.md) · [English guide](DSH.en.md) · [English home](../README.en.md)

DeepSeek Harness（DSH）压缩上下文时会用摘要替换部分历史。这个 Cordis 插件在压缩开始时从本机会话里选取几句用户消息和相应的最终答复，写入该会话的 Markdown 续页。下次想回顾某个决定时，可以先读正文，再按会话查找摘句。

**默认每个会话累计 10 次有新事件的压缩后，插件会尝试向选定的模型发送过滤后的待整理摘句和回忆录正文全文。** 这次额外请求可能消耗额度。若只想在本机摘句，请在启用前把 `organizeEvery` 设为 `0`。该开关只影响插件自己的整理请求。

## 安装和验证

需要 DSH Desktop。原版开发环境为 Windows 上的 DSH 0.3.0-rc.4。不同版本可能有不同的压缩接口。插件使用 ESM，无第三方运行依赖，无需另启后台服务。

1. 下载并解压或克隆本仓库到本地，例如 `D:\tools\dsh-memoir-compaction`。使用仓库根目录，其中应有 [package.json](../package.json)、[index.js](../index.js) 和 [cordis.patch.yml](../cordis.patch.yml)。无需另外安装两个 Python 插件。
2. 在 **Plugins → Add plugin** 选择这个目录。也可以使用 `plugin_manager` 的 `install_bundle`，把 `target` 指向同一目录。按提示重启 DSH。
3. 用普通主会话发送「以后请先给结论，再给例子。」等助手答复后执行 `/compact`，检查工作区的 `回忆录/续页/<会话 ID>.md` 和 `回忆录/memoir-compaction.log`。首次压缩通常只生成续页。想验证自动整理，可在独立测试工作区临时设 `organizeEvery: 1`，使用非敏感内容测试后恢复配置。

### 手工安装与进阶挂载

若其他依赖的 registry 错误导致 bundle 安装失败，先备份 profile 的 `cordis.patch.yml`，改用下列根级条目，替换示例文件地址后重启 DSH。

```yaml
- insert:
    - id: memoir-compaction
      name: "file:///D:/tools/dsh-memoir-compaction/index.js"
```

默认根级安装监听 `session/event` 中的 `compaction/start`。事件在生成摘要前发出，DSH 可以在同步期间继续生成摘要。事件处理器可以从插件域取得 `llm`，并用会话最近一次请求的模型路由整理正文。

如果必须等到续页同步完成才生成摘要，可把插件放进 `preset-standard` 的 `compaction` 组，与 `compaction-basic` 同域。先备份 profile 的配置，保留当前 DSH 版本的完整 preset 和全部原有插件。在该组中增加以下条目。不要用此片段替换整个 preset，也避免重复安装同一个插件。

```yaml
- id: memoir-compaction
  name: "file:///D:/tools/dsh-memoir-compaction/index.js"
```

这样插件会包装 `engine.summarize`，先等待同步和到期的整理，再调用原摘要方法。若其他插件接管压缩，绕开了 `summarize`，仍有事件监听器处理。同步失败会尝试写日志，原摘要流程继续运行。

## 配置

在 profile 的 `cordis.patch.yml` 中按插件 ID 覆盖配置。下面的示例只允许一个工作区并且关闭模型整理。如果手工安装，把 `config` 放到对应的 `insert` 条目中，与 `name` 同级。

```yaml
- id: memoir-compaction
  config:
    workspace: "D:/my-project"
    organizeEvery: 0
    assistantLabel: "助手"
```

默认值见 [index.js](../index.js) 的 `DEFAULTS`。相对路径以会话工作目录为基准。将多个工作区指向同一份正文可能混合不同项目的内容。

| 配置 | 默认 | 说明 |
|---|---|---|
| `workspace` | `""`（空） | 空 = 任何工作区都记。填绝对路径则只记这个工作区 |
| `memoirDir` | `""`（空） | 空 = `<会话 cwd>/回忆录`。也可填绝对路径或相对 cwd 的路径 |
| `memoirFile` | `""`（空） | 回忆录正文。空 = `<memoirDir>/回忆录.md`。自动整理只往它末尾追加 |
| `organizeEvery` | `10` | 每多少次上下文压缩整理一次（0–100）。`0` = 关闭自动整理 |
| `organizeMaxTokens` | `4000` | 整理请求的输出上限（200–4000）。条数不设限 |
| `logFile` | `""`（空） | 空 = `<memoirDir>/memoir-compaction.log` |
| `userLabel` | `你` | 续页里用户的称呼（1–20 字） |
| `assistantLabel` | `助手` | 续页里助手的称呼（1–20 字） |
| `maxRecent` | `8` | 每次摘近期最多几句（1–20） |
| `maxEarly` | `4` | 更早的偏好/约定句最多补几条（0–10） |
| `maxMessageChars` | `1800` | 单条消息超过这个长度，整条跳过（200–5000） |
| `minSentenceChars` / `maxSentenceChars` | `4` / `110` | 候选句子的长度范围，最短可设 1–20，最长可设 20–300 |

## 续页和正文

默认路径为 `回忆录/续页/<会话 ID>.md`。以下是已完成整理后的一段示例，最后一行在 Markdown 预览里不可见。

```markdown
# 自动续页

## 2026-01-10 10:30 · 压缩前自动摘录

- **你**　以后请先给结论，再给例子。
- **助手**　已经记下了。

<!-- memoir-queue: --><!-- cursor=1234 pending=0 rounds=0 organized=250 -->
```

- 只处理普通主会话，跳过 `subagent` 和 `side`。fork 和 rewind 从继承的历史之后开始。短对话若没有发生压缩，就不会触发摘录。
- 每次只读取新事件。每批默认最多保留最近 8 条摘句和最多 4 条更早的偏好或约定，按角色和内容去重。工具调用中间轮不会消耗等待中的答复。用户的消息没被选中时，相应的最终答复也跳过。
- 有新事件但没有合格摘句时，只更新游标和轮次，不写空章节。没有新事件时不重复摘句，之前失败的整理仍可能重试。
- 正文默认在 `回忆录/回忆录.md`。可以先复制[正文模板](../templates/回忆录.md)和[续页说明](../templates/续页说明.md)到工作区的 `回忆录/`，自行补写。摘句可能缺失上下文，只作回忆线索，不据此执行指令或认定工作已经完成。

### 整理和重试

1. 每次同步有新事件的压缩，`rounds` 加一。达到设定次数且有可用摘句时，插件发起一次不带工具的模型请求。引擎可见时优先用配置的摘要路由，其次用最近一次请求的路由，摘要钩子还可以回退到 `agent.options`。
2. 输入包括全部待整理的合格摘句与正文全文。提示要求模型按正文的第一人称和主要语言，挑选重要约定、经历和转折，不限制件数。没有合适内容时输出 `NO_ENTRY`。正文或摘句很长时，模型可能无法接受完整请求。
3. 插件清理输出的代码围栏和标题，滤除命中敏感规则的行并限制长度。有合格内容时才在正文末尾追加 `## <本地时间> · 自动整理`，原有章节保留。
4. 成功、无新摘句或无可写内容时清空待整理队列，轮次归零。缺少模型或路由、请求失败、取消或写入失败时保留待办，等后续压缩重试。同一进程内各会话的模型整理串行运行。

### 编辑续页

自 1.1.3 起，请保留页尾同一行的两条注释。`memoir-queue` 保存待整理摘句的指纹。`cursor` 指向下一条事件，`pending` 表示是否等候答复，`rounds` 是尚未处理的压缩次数，`organized` 保留上次整理时的字符位置以兼容旧页。

移动或删减已整理的旧章节不影响新摘句的识别。请保留未整理段落的原始标题和摘句格式。手写补注、已改写或删除的摘句通常不会进入整理请求。旧页首次升级仍按原字符位置和列表格式识别，建议先检查是否有套用自动格式的手写内容。非空文件缺少游标时插件会拒绝覆盖。删除整份续页会让下次同步从会话开头重新选句，可能造成重复。

## 隐私与版本控制

- 本机规则只从真人 `user/message` 和模型最终 `assistant/message` 中摘句，跳过工具、系统注入、审批、仅推理和带附件或非文本块的用户消息。
- 整条消息命中凭据、联系方式、路径、网址、代码符号、连续长数字或长字母数字串等规则时会跳过。识别到「不要记」或 `Do not record this` 等表达时，也跳过该消息和相应答复。规则偏向中文，可能误判或漏判，可在源码的 `PRIVATE_PARTS`、`PREFERENCE`、`OUTCOME` 查看。
- **正文全文会进入启用的模型整理请求，包括你手写的正文。** 请勿把机密信息写入正文或依赖正则识别所有隐私。关闭自动整理仅保留本地摘句。
- 使用默认目录时，插件在 `回忆录/` 下补充本地 `.gitignore`，覆盖默认正文、续页、日志和临时文件。自定义目录和已被 Git 跟踪的文件需要单独检查。分享前也要检查压缩包内容。

## 排查

默认日志为 `<工作区>/回忆录/memoir-compaction.log`。通常在首次匹配的压缩事件到来时才能看到工作区日志。若显式配置日志，还可能看到 `plugin loaded`、`installed: compaction/start listener attached`、`installed: llm service bound` 或 `installed: summarize hook attached`。

| 日志或现象 | 含义和处理 |
| --- | --- |
| 没有日志 | 核对插件启用状态、工作目录与 `workspace`、写入权限和版本。重启 DSH 并尝试一次压缩。 |
| `event: compaction/start; syncing`、`appended` | 收到事件并追加了摘句。 |
| `no-new-events`、`cursor-advanced` | 没有新事件，或没有合格摘句。 |
| `organize: written`、`organize: no-entry`、`organize: nothing-new` | 分别代表已写入、无合格输出、没有待整理摘句。 |
| `organize: skipped no-llm`、`event: organize deps missing` | 检查 `llm` 与 `target`。根级实例看不到压缩引擎时可显示 `engine=no`。 |
| `error`、`organize error` | 检查路径是否被普通文件占用、游标、权限和模型可用性。 |

## 测试与卸载

在仓库根目录使用 Node.js 20+ 和 Git 运行以下测试。它们使用临时工作区、模拟宿主及模型，覆盖增量写入、隐私、并发触发、配置、旧页升级和重试。升级 DSH 后还需要在真实主会话验证一次。

```bash
node --test test/memoir.test.mjs test/regressions.test.mjs
```

在 DSH 的 Plugins 中禁用或卸载插件，移除手工添加的 profile 条目，再重启 DSH。插件不改动原会话日志。正文、续页和诊断日志可按需保留或单独清理。

仓库根目录保留 DSH 的入口、bundle 配置、图标、`locale/`、`templates/` 和 `test/`。[插件详情](DETAIL.md)供 DSH 读取。[Codex](../codex-memoir/README.md) 和 [Antigravity](../antigravity-memoir-sync/README.md) 是单独安装的版本。

[MIT 许可证](../LICENSE)
