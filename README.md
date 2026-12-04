# Aster

Aster 是一个以 Markdown 文件为存储的个人 LLM Wiki。浏览器用来阅读、就地编辑和探索双链，个人助手可以直接在同一知识库目录中维护笔记。示例库参考 [Andrej Karpathy 的 LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)。

## 下载和运行

从 [GitHub Releases](https://github.com/a3318375/aster/releases/latest) 下载适合电脑的压缩包并解压。普通 Intel 或 AMD 电脑选 x64，Apple 芯片的 Mac 选 macos-arm64。

- **Windows** 双击解压后的 `aster.exe`，保持控制台窗口打开。
- **macOS / Linux** 在解压出的 `aster` 目录内运行 `./aster`。

用浏览器打开 <http://127.0.0.1:8787>。第一次运行会在用户主目录下创建 `Aster/vault`，放入知识索引、维护日志和助手说明。升级时替换可执行文件即可。每个发行包包含编译好的网页、字体和 Go 后端。

## 安装到 Linux 内网服务器

在解压目录中执行下面的命令。把最后一行示例中的 IP 换成服务器自己的局域网地址。

```sh
sudo install -m 0755 aster /usr/local/bin/aster
sudo install -d -m 0750 -o "$(id -u)" -g "$(id -g)" /srv/aster
aster -vault /srv/aster/vault -addr 192.168.1.10:8787
```

在同一局域网的电脑上打开该地址。服务默认监听本机，绑定局域网地址后，同网段可访问此服务的设备都可以读写可编辑笔记。退出可按 Ctrl+C。

`-vault` 可指向已有知识库，Aster 会直接打开里面的文章。自己的文章可以放在单独的私有 Git 仓库中，仓库根目录就是 `-vault` 指向的目录。Pi 和 Codex 也使用这个路径。

## 开发与发布

修改源码时需要 Node.js 22.12+、npm 和 Go 1.25+。`make build` 生成 `bin/aster`，`make run` 使用项目下的 `vault/` 作为开发库。开发前端时运行 `npm ci`，分别启动 `go run . -vault ./vault` 和 `npm run dev`。Vite 将 API 请求代理到本机 8787 端口。

推送 `v1.2.3` 形式的 Git 标签会触发 Release 工作流，生成 Windows、macOS、Linux 的 x64 和 arm64 压缩包及 SHA256SUMS。维护者也可以在安装了 Python 3.11+ 的构建机上运行 `make release VERSION=v1.2.3`，成品在 `releases/v1.2.3/`。发行包只包含程序、说明和许可证，首次运行的通用内容来自 `internal/wiki/starter/`。

## 知识库约定

| 路径 | 用途 |
| --- | --- |
| `raw/` | 原始资料和来源。网页可阅读其中的 Markdown，写 API 会拒绝修改 |
| `wiki/` | 可读写的概念、方法和实践笔记 |
| `wiki/index.md` | 内容索引。新增主题时由维护者补上一行摘要和双链 |
| `wiki/log.md` | 按时间追加摄入、查询和巡检记录 |
| `AGENTS.md` | 给本地助手的维护约定，包括跨页更新和来源引用 |

将个人助手的工作目录指向知识库，让它按库内的 AGENTS.md 摄入资料、回答问题或巡检。首版提供共享文件和维护约定，模型执行由用户选择的本地助手负责。

支持 `[[笔记名]]`、`[[路径|别名]]` 和 `[[笔记名#小节]]`。重名笔记建议使用相对库根的路径。图谱和反向链接来自实际文件内容。聚焦浏览器窗口时和打开期间每 12 秒会刷新索引。点击可写笔记的标题或正文即可编辑，停笔或切换笔记时自动保存。在空行输入 `##` 加空格创建二级标题，输入 `/` 插入内容，选中文字可打开格式工具栏。保存使用文件版本校验，遇到冲突时保留页面草稿。按 Ctrl/Cmd + K 搜索标题或路径，按 Ctrl/Cmd + S 保存当前编辑。

在文件树中右键目录或笔记可新建笔记和子目录，触屏可长按。删除前会显示目标路径和影响范围。确认后，文件或整个目录按原路径移入知识库的 `.trash/<批次>/`。需要恢复时，把对应条目移回原位置即可。

## 代码入口

- `main.go` 提供 HTTP API 和嵌入的静态页面。
- `internal/wiki/` 读取 Markdown、解析标题和双链、处理版本校验与原子替换。
- `web/src/` 实现工作区、Milkdown 编辑器、CodeMirror 源码兼容视图、react-markdown 阅读器、react-force-graph-3d 完整星图及 Cytoscape.js 局部星图。界面使用 shadcn/ui、Tailwind CSS 和 Lucide 图标。

星空背景使用 NASA/Goddard Space Flight Center Scientific Visualization Studio 的全天星图，经调色与压缩后随程序提供。[Deep Star Maps](https://science.nasa.gov/svs/deep-star-maps/)
