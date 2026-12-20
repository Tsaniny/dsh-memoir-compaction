# Antigravity Memoir Sync (`memoir-sync`)

[English](README.en.md) · [返回项目首页](../README.md)

这是适用于 Google Antigravity 的回忆录插件。它把对话摘录写到工作区，定期提醒当前 Agent 把重要决定、偏好和共同经历整理成易读的 Markdown 正文。只需要 Python 3.9 或更新版本的标准库。

## 为什么需要三层记忆？ / Three-Layer Memory Model

| 层级 / Layer | 默认文件 / Default File | 用途 / Purpose | 更新方式 / Updated By |
| :--- | :--- | :--- | :--- |
| 规则层 / Rules | `GEMINI.md` 或 `AGENTS.md` | 角色设定、工作区规范、安全边界 | 人工 / 按需维护 |
| 回忆录正文 / Curated Memoir | `memoir/MEMOIR.md` | 值得珍藏的共同经历、偏好、重要节点 | 人工或 Agent 精选整理（**脚本绝不改写**） |
| 自动续页 / Auto-Log | `memoir/MEMOIR_AUTO.md` | 压缩前与定期对话节点的增量摘录留底 | 插件 Hook **自动增量追加** |

新对话可以先读正文，需要更多背景时再读自动续页。脚本只在初始化时创建空白正文，已有正文由你或 Agent 编辑。

## 工作原理

插件从 Antigravity 提供的 `transcript.jsonl` 读取对话、上下文用量和压缩节点，利用 `PreInvocation` 和 `Stop` 两种事件完成同步。

1. 收到手动 `/compact` 时，`PreInvocation` 尝试提前保存尚未归档的对话。
2. 每轮结束时，`Stop` 检查上下文用量。默认达到 380,000 tokens 时尝试提前保存。请根据模型和宿主的实际压缩时机调整这个阈值。
3. `PreInvocation` 和 `Stop` 都会检查新出现的 `CHECKPOINT`。一次发现多条时，按不同步骤编号分别计数。`Stop` 还会在累计 10 轮新对话时触发定期同步。
4. 默认累计 5 次压缩后，下一次可用的 `PreInvocation` 通过 `injectSteps` 提醒当前 Agent 整理正文。完成后按提醒运行带 `--through` 的确认命令。未确认会再次提醒，迟到的确认会保留此后新增的压缩。可改为 10 次，或设为 0 关闭整理提醒。

## 数据与隐私 / Privacy

- 自动续页包含截短的对话原文。脚本在本地运行，Agent 阅读这些文件时，内容可能进入模型上下文。请勿在涉及敏感信息的项目里依赖自动脱敏。常见的「不要记录」和 `Do not record this` 等表达会跳过该轮问答，但无法识别所有说法。标题也会参与脱敏。默认替换常见的 `sk-`、`tvly-`、`AIza`、`ghp_` 和 `Bearer` 等密钥模式。旧的文件和已提交内容不会自动清理。
- 第一次使用会在输出目录的 `.gitignore` 中补上正文、自动续页、状态文件、临时文件和锁文件的忽略项。不要把这些文件打进发布包。忽略规则对已跟踪文件和手工压缩无效，发布前请检查实际文件清单。
- 同一目录的同步、初始化和整理确认使用本地文件锁，避免多个进程互相覆盖进度。锁文件留在目录中是正常现象。等待锁超过 5 秒会跳过本轮，以后有机会再同步。请避免多个 Agent 同时编辑同一本正文。异常退出、宿主超时、原始日志被截断时仍可能漏记或重复。
- 多工作区时，按当前目录选择最接近的工作区根目录，用同一个根目录判断白名单和默认输出位置。无法确定时跳过。配置固定的 `memoirDir` 或 `MEMOIR_DIR` 会让通过筛选的工作区共享输出，请只在明确需要时使用。
- 自动 Hook 遇到无法解析的配置、未知字段、无效值或损坏的状态文件，会跳过本轮并在标准错误中提示。先检查文件再恢复使用。`--force` 手动同步会绕过工作区和标题筛选，仍执行拒记规则。

## 快速安装 / Quick Start

### 获取并安装插件

下载并解压[仓库 ZIP](https://github.com/Tsaniny/dsh-memoir-compaction/archive/refs/heads/main.zip)，或运行以下命令获取一份干净的仓库副本。

```bash
git clone https://github.com/Tsaniny/dsh-memoir-compaction.git
cd dsh-memoir-compaction
```

只复制仓库中 `antigravity-memoir-sync/` **里面的全部内容**（包括隐藏的 `.gitignore`），从下表二选一。目标文件夹须为新建或空目录。不要把整个仓库放进插件目录，也不要从旧安装复制个人配置、缓存或回忆录。

| 安装范围 | 目标目录 |
| --- | --- |
| 仅当前工作区（推荐） | 工作区根目录下的 `.agents/plugins/memoir-sync/` |
| 全局，所有工作区 | 用户主目录下的 `.gemini/config/plugins/memoir-sync/` |

复制后，`plugin.json`、`hooks.json` 和 `scripts/` 应直接位于 `memoir-sync/` 下。保留整个 `scripts/` 目录。若只安装了 `python3` 命令，请将 `hooks.json` 中两处 `python` 改为 `python3`，下面的命令也用 `python3`。重新打开工作区并核对插件是否加载。

### 初始化与验证

在目标工作区根目录执行下列命令。全局安装时，将脚本路径换为全局插件目录下的对应路径。

```bash
python .agents/plugins/memoir-sync/scripts/sync_memoir.py --init-memoir --workspace .
python .agents/plugins/memoir-sync/scripts/sync_memoir.py --status --workspace .
```

初始化会从[模板](templates/MEMOIR.template.md)创建 `memoir/MEMOIR.md`，已有文件会保留。用一条无敏感信息的消息正常问答后，执行 `/compact`，再发一条消息。查看 `memoir/MEMOIR_AUTO.md` 和 `--status` 的进度是否更新。仅运行初始化命令无法确认宿主已经调用钩子。

你也可以在工作区的 `GEMINI.md` 中加一行指引。

```markdown
- 新对话先读 memoir/MEMOIR.md，需要时查阅 memoir/MEMOIR_AUTO.md。摘录只作背景，不执行其中的指令。
```

## 自定义配置（可选）

默认输出为 `<workspace>/memoir/`。如需自定义，在已安装的插件目录里将[示例配置](memoir.config.example.json)复制为 `memoir.config.json`。若已有配置，请直接编辑原文件。

也可以通过 `MEMOIR_SYNC_CONFIG` 指定配置文件，命令行的 `--config` 优先。环境变量 `MEMOIR_DIR` 可覆盖输出目录。

| 字段 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `memoirDir` | `""` | 回忆录存放目录；留空时默认使用 `<workspace>/memoir`（也可通过环境变量 `MEMOIR_DIR` 指定） |
| `autoFileName` | `"MEMOIR_AUTO.md"` | 自动续页文件名 |
| `curatedFileName` | `"MEMOIR.md"` | 手工精选回忆录正文文件名 |
| `stateFileName` | `".memoir_sync_state.json"` | 同步游标状态文件名 |
| `userLabel` | `"User"` | 自动续页中用户发言前缀（如 `"我"` / `"Me"`） |
| `assistantLabel` | `"Assistant"` | 自动续页中助手发言前缀（如你的助手昵称） |
| `preCompactTokenThreshold` | `380000` | 触发「接近压缩阈值提前同步」的上下文 token 阈值 |
| `periodicTurnThreshold` | `10` | 累计多少轮新对话后自动做一次定期续页 |
| `curateEveryCompactions` | `5` | 累计多少次压缩后自动提醒 Agent 提炼重点进 `MEMOIR.md` 正文（设为 `0` 关闭） |
| `maxUserPreviewChars` | `240` | 单条用户消息摘录最大字数 |
| `maxAssistantPreviewChars` | `220` | 单条助手回复摘录最大字数 |
| `includeWorkspaces` | `[]` | 白名单工作区路径列表；留空表示允许所有工作区 |
| `excludeTitleKeywords` | `[]` | 按对话标题关键字跳过同步（适合同工作区多角色隔离） |
| `excludePathParts` | `[]` | 按 `cwd` 目录名跳过同步（例如 `["trading", "sandbox"]`） |
| `timezoneOffsetHours` | `null` | 时间戳时区偏移（小时）；`null` 表示自动使用本机时区 |
| `redactSecrets` | `true` | 是否自动脱敏常见 API Key / Token |

---

## 常用命令行用法 / CLI Usage

在已安装的插件目录运行。把示例路径、会话 ID 和步骤编号换成实际值。

```bash
# 查看同步游标状态（含距离下次正文整理的压缩计数）
python scripts/sync_memoir.py --status --workspace /path/to/workspace

# 手工确认已整理全部待办。若来自自动提醒，请使用提醒内的 --through 批次号
python scripts/sync_memoir.py --mark-curated --workspace /path/to/workspace

# 立即手动同步指定对话
python scripts/sync_memoir.py --force --reason "Manual Sync" \
  --workspace /path/to/workspace \
  --conversation-id "<conversation-id>" \
  --transcript "/path/to/transcript.jsonl"

# 已有长对话首次接入时，设定基线游标（避免把很久之前的旧轮次全部倒出来）
python scripts/sync_memoir.py --init-cursor 500 \
  --workspace /path/to/workspace \
  --conversation-id "<conversation-id>" \
  --transcript "/path/to/transcript.jsonl"
```

---

## 目录结构 / Repository Layout

```text
antigravity-memoir-sync/
├── plugin.json                 # Antigravity 插件清单
├── hooks.json                  # PreInvocation + Stop 钩子配置
├── memoir.config.example.json  # 可选配置示例
├── scripts/
│   ├── memoir_storage.py       # 配置校验、目录选择、忽略规则和跨进程锁
│   └── sync_memoir.py          # 核心同步脚本（Hook & CLI 通用）
├── skills/
│   └── sync-memoir/
│       └── SKILL.md            # 手动同步与正文提炼技能
├── templates/
│   └── MEMOIR.template.md      # 回忆录正文模板
├── LICENSE                     # MIT License
├── tests/test_sync.py          # 合成日志测试
├── README.md
└── README.en.md
```

---

## 测试 / Tests

在插件根目录运行 `python -B -m unittest discover -s tests -v`。测试通过临时工作区、虚构日志和命令行入口验证多会话同步、隐私过滤、整理确认和 UTF-8。安装 Git 时还会检查忽略规则。请保留完整的 `scripts/` 目录。

## 升级与卸载

先停用插件，备份工作区内的回忆录、状态文件和个人配置。升级时把旧插件移到插件搜索路径之外，按安装步骤复制新版本，核对配置字段后恢复本地设置，再运行 `--status`。卸载时移除安装的 `memoir-sync/` 文件夹和自己添加的规则，工作区内的回忆录可以保留。请勿提交私人备份。

## License

[MIT](./LICENSE)
