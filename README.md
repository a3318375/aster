# YoyoWiki

YoyoWiki 是一个以 Markdown 文件为存储的个人 LLM Wiki。浏览器用来阅读、就地编辑和探索双链，个人助手可以直接在同一知识库目录中维护笔记。维护方式参考 [Andrej Karpathy 的 LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)。

## 从 Aster 升级

先停止旧程序。新版本优先使用 `~/YoyoWiki/` 下的 `vault` 和 `projects.sqlite3`。如果其中一项不存在，会继续使用 `~/Aster/` 下对应的旧数据。要统一目录名，可在新目录尚不存在时将旧目录重命名为 `YoyoWiki`。自定义的 `-vault` 和 `-archive-db` 参数仍然有效。请同步更新启动命令和备份任务，并在知识库的 `.gitignore` 中加入 `.yoyowiki-*`。

## 下载和运行

从 [GitHub Releases](https://github.com/a3318375/yoyowiki/releases/latest) 下载适合电脑的压缩包并解压。普通 Intel 或 AMD 电脑选 x64，Apple 芯片的 Mac 选 macos-arm64。

- **Windows** 双击解压后的 `yoyowiki.exe`，保持控制台窗口打开。
- **macOS / Linux** 在解压出的 `yoyowiki` 目录内运行 `./yoyowiki`。

用浏览器打开 <http://127.0.0.1:8787>。第一次运行会在用户主目录下创建 `YoyoWiki/vault`，其中 `灵感/` 放个人手稿，`wiki/` 放助手维护的文章。升级时替换可执行文件即可。每个发行包包含编译好的网页、字体和 Go 后端。

## 安装到 Linux 内网服务器

用平时管理笔记的账号，在解压目录中启动 YoyoWiki。把示例 IP 换成服务器自己的局域网地址。

```sh
./yoyowiki -addr 192.168.1.10:8787
```

在同一局域网的电脑上打开该地址。服务默认监听本机，绑定局域网地址后，同网段可访问此服务的设备都可以读写可编辑笔记。退出可按 Ctrl+C。

服务器上的默认知识库同样是 `~/YoyoWiki/vault`。可以把这个目录作为私有 Git 仓库，让 Pi 和 Codex 在里面维护文章。如果文章已经放在别处，启动时用 `-vault` 指向已有目录即可。

## 项目档案

在侧栏打开「项目档案」（直达地址为服务地址加 `/#projects`）。每个项目文件夹登记一次，可以填写项目简介和关联的 Wiki 路径，例如 `wiki/projects/my-app.md`。关联也可以只填目录名，例如 `wiki/projects/my-app`。档案只保存这个引用，填写时无需打开知识库。在 Wiki 中引用档案时可直接复制该项目的网页地址。

首页列出项目简介、会话数、消息数和最近归档时间。打开项目可查看会话，点进会话可按顺序阅读，或切换到「原始记录」查看工具调用、分支信息和其余事件。用户消息靠右、助手回复靠左；工具和系统记录可展开。阅读会话时向下滚动会继续加载，每批最多 40 条。默认统计有助手正文的主会话。审查、子会话和未完成记录可以在项目页展开，主会话内也可以直接打开关联的子会话。首次打开旧档案会根据原始记录建立分类和 SQLite FTS5 索引，之后随手动导入更新。

按 Ctrl/Cmd + K 搜笔记正文、标题、项目资料和历史对话。搜索按字面匹配，支持一两个汉字的短词。对话结果直达消息，点击气泡旁的序号可复制浏览器地址作为引用。项目详情页底部可将项目并入另一项目，单条主会话也可连同子会话移动，原链接保留。只有没有会话和历史引用的空项目可删除。

数据库默认位于 `~/YoyoWiki/projects.sqlite3`，独立于 Markdown 知识库。用 `-archive-db` 可指定其他位置。可选的 `-projects-dir /path/to/projects` 启用「从目录登记」，点击时把直接子目录登记为项目，跳过隐藏目录和符号链接。也可以只登记自己选定的项目路径。

### 手动归档

在网页打开项目，点击「归档会话」，选择 Pi 或 Codex 原生 JSONL 文件。网页单个文件最大 128 MiB。服务器上的文件可用同一个可执行程序直接归档，包括超过网页上传上限的文件。下面的两个路径分别换成实际的项目目录和会话文件。

```sh
yoyowiki archive -project /path/to/projects/my-app /path/to/session.jsonl
```

命令首次导入时按文件夹登记项目。服务使用自定义数据库时，给命令传入相同的 `-archive-db`。命令与网页都从文件头读取 Agent 和会话 ID。重复导入同一份快照可安全重试，追加后的会话只补新增记录。遇到内容分叉、较短的快照或无效 JSON，整次导入回滚。所有导入都由人或 Agent 显式发起。

其他 Agent 可使用通用 JSONL 格式，每行一个 JSON 对象。旧文件头 `aster_session` 仍可导入，续传时保留原文件头。未知事件和消息的扩展字段也随原始记录保存。

```jsonl
{"type":"yoyowiki_session","agent":"my-agent","id":"session-001","title":"项目交接","timestamp":"2026-01-01T09:00:00Z"}
{"type":"message","role":"user","content":"这次改了什么？"}
{"type":"message","role":"assistant","content":"已将导入改为事务写入。"}
```

交接时也可以直接用 SQLite 查询，绑定 `:folder`、`:agent` 和 `:session_id` 即可逐条取得这次会话的完整 JSON。

```sql
SELECT r.seq, r.raw
FROM projects AS p
LEFT JOIN project_merges AS m ON m.former_id = p.id
JOIN sessions AS s ON s.project_id = coalesce(m.project_id, p.id)
JOIN records AS r ON r.session_key = s.id
WHERE p.folder = :folder AND s.agent = :agent AND s.session_id = :session_id
ORDER BY r.seq;
```

### 档案快照与知识库巡检

使用 `yoyowiki backup ~/backups/projects.sqlite3` 保存独立快照。可在目标路径前用 `-archive-db` 指定源库。程序在写出后检查 SQLite 完整性和外键，再替换目标快照。恢复前先用 `yoyowiki -archive-db ~/backups/projects.sqlite3 -vault ~/YoyoWiki/vault -check` 检查关联，停服后再用已验证的快照替换数据库。快照包含原始会话，保存在受限目录中。

`yoyowiki -check` 检查断链、Wiki 无入链页面、项目关联和档案引用并退出。使用自定义位置时和启动服务一样传入 `-vault` 和 `-archive-db`。检查结果供人工或 Agent 复核。

## 开发与发布

修改源码时需要 Node.js 22.12+、npm 和 Go 1.26+。`make build` 生成 `bin/yoyowiki`，`make run` 使用项目下的 `vault/` 和 `bin/dev-projects.sqlite3` 作为开发数据。开发前端时运行 `npm ci`，分别启动 `go run . -vault ./vault -archive-db ./bin/dev-projects.sqlite3` 和 `npm run dev`。Vite 将 API 请求代理到本机 8787 端口。

推送 `v1.2.3` 形式的 Git 标签会触发 Release 工作流，生成 Windows、macOS、Linux 的 x64 和 arm64 压缩包及 SHA256SUMS。维护者也可以在安装了 Python 3.11+ 的构建机上运行 `make release VERSION=v1.2.3`，成品在 `releases/v1.2.3/`。发行包只包含程序、说明和许可证，首次运行的通用内容来自 `internal/wiki/starter/`。

## 知识库约定

| 路径 | 用途 |
| --- | --- |
| `灵感/` | 个人手稿。助手按用户点名的范围协助 |
| `wiki/` | 助手维护的主题文章，直接存放在此目录，以双链组织。来源在正文中引用原文链接或来源标识 |
| `wiki/index.md` | 内容索引。新增主题时由维护者补上一行摘要和双链 |
| `wiki/log.md` | 按时间记录已完成的内容修订 |
| `AGENTS.md` | 给本地助手的维护约定，包括跨页更新和来源引用 |

将个人助手的工作目录指向知识库，让它按库内的 AGENTS.md 摄入资料、回答问题或巡检。首版提供共享文件和维护约定，模型执行由用户选择的本地助手负责。

支持 `[[笔记名]]`、`[[路径|别名]]` 和 `[[笔记名#小节]]`。在 Markdown 表格里用 `[[路径\|别名]]`，让表格保留链接的分隔符。重名笔记建议使用相对库根的路径。图谱和反向链接来自实际文件内容。聚焦浏览器窗口时和打开期间每 12 秒会刷新索引。点击可写笔记的标题或正文即可编辑，停笔或切换笔记时自动保存。在空行输入 `##` 加空格创建二级标题，输入 `/` 插入内容，选中文字可打开格式工具栏。保存使用文件版本校验，遇到冲突时保留页面草稿。编辑中的文件被移走时，可直接下载未保存的 Markdown。按 Ctrl/Cmd + K 全局搜索，按 Ctrl/Cmd + S 保存当前编辑。

在文件树中右键目录或笔记可新建笔记和子目录，触屏可长按。删除前会显示目标路径和影响范围。确认后，文件或整个目录按原路径移入知识库的 `.trash/<批次>/`。需要恢复时，把对应条目移回原位置即可。

## 代码入口

- `main.go` 提供 HTTP API 和嵌入的静态页面。
- `internal/archive/` 管理 SQLite 项目、会话和原始记录，处理手动导入与分页查询。
- `internal/wiki/` 读取 Markdown、解析标题和双链、处理版本校验与原子替换。
- `web/src/` 实现工作区、Milkdown 编辑器、CodeMirror 源码兼容视图、react-markdown 阅读器、react-force-graph-3d 完整星图及 Cytoscape.js 局部星图。界面使用 shadcn/ui、Tailwind CSS 和 Lucide 图标。

星空背景使用 NASA/Goddard Space Flight Center Scientific Visualization Studio 的全天星图，经调色与压缩后随程序提供。[Deep Star Maps](https://science.nasa.gov/svs/deep-star-maps/)
