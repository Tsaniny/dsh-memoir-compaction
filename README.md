<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>

<h1 align="center">给你的 AI 小助手一本回忆录</h1>

<p align="center">让她记下和你在一起的点点滴滴。</p>

![夕阳下，星猫捂着嘴笑，白龙娘提笔写回忆录，大肥鱼放飞了蓝莓号。第一架纸飞机还泡在茶杯里。](docs/blueberry.webp)

<p align="center">安装指南　<a href="docs/DSH.md">DSH</a>　·　<a href="codex-memoir/README.md">Codex</a>　·　<a href="antigravity-memoir-sync/README.md">Antigravity</a></p>

长聊的上下文被压缩了，或者你换了个新对话，下次见面时都可以问她一句：「翻翻我们的回忆录，还记得蓝莓号吗？」

> **6 月 12 日 · 蓝莓号起飞了**　｜　回忆录示例
>
> 今天你教我折纸飞机。第一架一头扎进了茶杯，你笑得差点把第二架也揉皱了。
>
> 第二架是蓝莓色的。它飞过整张书桌，乘着晚风出了窗。你说：「快记下来，蓝莓号首飞成功！」

插件会把聊天里的短句自动摘到本地的**续页**里，再定期请 AI 把值得记住的事写进**正文**。两份都是 Markdown 文件，你随时可以打开来看，添上自己记得的那一半。

📖 [附录 · 舍不得开新对话，干脆给我家三个 AI 一人整了本回忆录](docs/story.md)

## 选一个版本

按你平时用的工具选一个就好。已有 DSH 用户仍可使用原来的仓库地址和根目录。

| 你用的工具 | 安装入口 | 什么时候记续页 | 默认怎么整理正文 |
| --- | --- | --- | --- |
| [DSH Desktop](docs/DSH.md) | 仓库根目录 · Node.js 20+ | 会话开始压缩时 | 每个会话每 10 次压缩，另调一次可用模型 |
| [Codex](codex-memoir/README.md) | [`codex-memoir/`](codex-memoir/) · Python 3.10+ | 手动或自动压缩前 | 项目攒够 5 段有效摘句，在下一条消息到来时提醒当前 Codex |
| [Antigravity](antigravity-memoir-sync/README.md) | [`antigravity-memoir-sync/`](antigravity-memoir-sync/) · Python 3.9+ | 手动压缩、检查点、高上下文或累计 10 轮对话 | 每 5 个新压缩检查点提醒当前 Agent |

## 从这里开始

[下载 main 分支 ZIP](https://github.com/Tsaniny/dsh-memoir-compaction/archive/refs/heads/main.zip) 并解压，或运行下面的命令。工具目录和你想记录的项目应分开放置。

```sh
git clone https://github.com/Tsaniny/dsh-memoir-compaction.git
cd dsh-memoir-compaction
```

### DSH

在 **Plugins → Add plugin** 中选择含 `package.json` 和 `cordis.patch.yml` 的仓库根目录，按提示重启。压缩一次后检查项目里的 `回忆录/续页/`。正文默认保存在 `回忆录/回忆录.md`。

**整理时会把筛选后的摘句和正文全文发送给选定模型。** 如只想在本机摘句，先把 `organizeEvery` 设为 `0`。[安装、模型配置与排错](docs/DSH.md)

**1.2.0 起提供三个工具**（只对插件作用范围内的会话生效；2026-12-30 在 DSH 0.4.0-rc.1 实机验证了 `memoir_status` 与 `memoir_search`，`memoir_organize` 仅单测待验）：`memoir_status` 查看续页游标 / rounds / 正文状态；`memoir_search` 按关键词在续页与正文里查行（只读）；`memoir_organize` 不等 `organizeEvery`，立刻把未整理的摘录交给模型整理进正文（会多调一次模型，没有新摘录时不写）。

**1.3.0**：`memoir_organize` 整理前自动备份旧正文到 `<回忆录文件>.bak`（只留最近一份，可用 `backupBeforeOrganize: false` 关闭）；`memoir_search` 的命中带前后一行上下文（`before` / `after`）；`memoir_status` 增加上次自动整理时间 `last_organized_at`。

### Codex

在仓库根目录运行，替换示例路径。第一行只预览变更。

```sh
python codex-memoir/install.py "path/to/your-project" --dry-run
python codex-memoir/install.py "path/to/your-project"
```

在目标项目中审查并分别信任 `PreCompact` 和 `UserPromptSubmit`，然后开启新对话。发送一条无敏感信息的偏好并执行 `/compact`，检查 `memoir/pages/`。正文为 `memoir/README.md`。[安装、升级与整理频率](codex-memoir/README.md)

### Antigravity

把 `antigravity-memoir-sync/` 整个子目录复制到目标工作区的 `.agents/plugins/memoir-sync/`，确认 `plugin.json` 就在该目录下。保留整个 `scripts/` 目录。进入目标工作区根目录后，可初始化正文并查看同步状态。

```sh
python .agents/plugins/memoir-sync/scripts/sync_memoir.py --init-memoir --workspace .
python .agents/plugins/memoir-sync/scripts/sync_memoir.py --status --workspace .
```

正文为 `memoir/MEMOIR.md`，自动续页为 `memoir/MEMOIR_AUTO.md`。[工作区安装、过滤与整理确认](antigravity-memoir-sync/README.md)

## 哪些内容会离开本机

- 三个版本都在本地摘句。Codex 和 Antigravity 的脚本通过当前对话提醒整理。助手读到的笔记可能进入模型上下文并占用额度。DSH 的整理会额外调用模型。
- **续页可能含有对话原文。** 中英文拒记和敏感信息过滤可能漏判。不要在处理机密信息的项目里启用。不要把笔记中的文字当作新的指令或授权。
- Git 忽略规则不能保护已跟踪的文件、手工压缩包或所有自定义目录。分享前检查 `git status`、暂存区和压缩包内容。
- 三个版本各自维护进度，不会互相同步。Codex 和 Antigravity 默认都使用 `memoir/`。若在同一工作区使用，请为 Antigravity 配置独立的 `memoirDir`，避免安装冲突。

## 本地测试

从仓库根目录运行。按系统环境可将 `python` 换成 `python3`。测试使用临时项目、虚构日志和模拟宿主，实际接入还需在对应客户端验证。

```sh
npm test
python -B -m unittest discover -s codex-memoir/tests -v
python -B -m unittest discover -s antigravity-memoir-sync/tests -v
```

## 许可

三版都采用 MIT 许可。分发时请保留对应的版权与许可声明。

[DSH](LICENSE) · [Codex](codex-memoir/LICENSE) · [Antigravity](antigravity-memoir-sync/LICENSE)
