# dsh-run-chain-mindmap

把两条链条生成为一张可交互的网页思维导图，作为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）插件运行：

1. **运行链条**：这套 Agent 每次运行的过程 —— 会话 → 轮次 → 步骤 → 工具调用与结果。
2. **工作流**：你的工单 → 改动 → PR → 合并 —— 读取已安装的 dsh-superagent 状态。

页面由 dsh 自带的 Web 服务器在 `/run-chain-mindmap/` 提供，与 GUI 同源同端口，不启动任何额外服务。

![运行链条思维导图总览](docs/mindmap-overview.png)

点击节点展开或收起，右侧面板显示完整详情；支持拖拽平移、滚轮缩放、搜索与深链接。顶部可以只看一条分支，例如「工作流」：

![工作流分支：工单 → 改动 → PR → 合并](docs/mindmap-workflow.png)

![工具调用详情](docs/mindmap-detail.png)

## 安装

要求 dsh `0.2.x`（Node 22.19+ 或 24+）。插件没有任何第三方运行时依赖。

```sh
git clone https://github.com/6245-wq/New-repository.git dsh-run-chain-mindmap
cd dsh-run-chain-mindmap
dsh plugin --profile desktop add .
```

重启 dsh 后打开：

```text
http://127.0.0.1:<dsh web 端口>/run-chain-mindmap/
```

端口就是 GUI 的端口（桌面版默认由启动器分配，可在 GUI 地址栏看到）。从 npm 安装时把 `.` 换成包名 `dsh-run-chain-mindmap`。

### 本地开发

不安装，直接用覆盖层加载源码（插件路径必须是绝对路径）：

```yaml
# dev.cordis.yml
- insert:
    - id: run-chain-mindmap-dev
      name: '/absolute/path/to/dsh-run-chain-mindmap/src/index.js'
      config:
        home: '~/.dsh'
```

```sh
dsh --profile web --patch ./dev.cordis.yml --no-open --port 3080
```

## 配置

全部字段都有默认值；在 profile 的 `cordis.patch.yml` 里按 `id: run-chain-mindmap` 覆盖：

```yaml
- id: run-chain-mindmap
  config:
    maxSessions: 12
    home: '~/.dsh'
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `home` | `$DSH_HOME`，否则 `~/.dsh` | dsh 数据根目录；会话和 superagent 状态都从这里读取 |
| `maxSessions` | `12` | 运行分支保留的最近会话数，更早的显示为一条省略说明 |
| `maxTurns` | `12` | 每个会话保留的最近轮次 |
| `maxSteps` | `24` | 每轮保留的最近步骤 |
| `maxTools` | `30` | 每步保留的最近工具调用 |
| `cacheMs` | `4000` | 服务端复用已构建图的时间 |
| `refreshMs` | `10000` | 页面自动刷新间隔 |

列表类字段会被限制在 1–500，间隔类字段会被限制在 0–300000 毫秒。被省略的内容始终以「更早的 N 项已省略」节点显式标出，不会静默丢弃。

## 数据来源与隐私

- **会话**：只读 `~/.dsh/sessions/<workspace>/<session>/session.v4.jsonl.zstd`。这是多个 zstd frame 拼接的 JSONL；插件先扫描帧边界，再逐帧解压，并把已解析的帧缓存在内存里，文件只是追加时只解码新增帧。
- **工作流**：只读 `~/.dsh/state/superagent/orchestrator.sqlite` 的 `ticket` 和 `thread` 表。未安装或未启用 dsh-superagent 时，工作流分支显示「未检测到 dsh-superagent 的工作流状态」。
- 服务端不发起任何网络请求，不上传数据，不写任何文件；页面只从同源 `/run-chain-mindmap/api/graph` 读取 JSON。
- 页面沿用 dsh Web 服务器的监听范围。默认只绑定本机回环地址；如果把 dsh 绑定到非回环地址，这个页面（和 GUI 的其它路由一样）会暴露给该网络，请自行控制。

## 交互

| 操作 | 效果 |
|---|---|
| 拖拽空白处 / 滚轮 | 平移 / 以光标为中心缩放 |
| 点击节点 | 选中并在右侧显示详情，同时展开或收起 |
| 双击节点 | 把该节点定位到视野中央 |
| `/`、`0`、`+`、`-` | 搜索、适应窗口、放大、缩小 |
| 顶部「运行链条 / 工作流」 | 只看一条分支 |
| 「自动刷新」 | 每 `refreshMs` 拉取一次新数据；保持展开状态 |

深链接便于分享和截图。节点 `id` 由数据源决定（会话是 `session:<id>`，轮次是 `turn:<id>:<n>`，步骤是 `step:<id>:<n>:<n>`，工具是 `tool:<id>:<callId>`）：

```text
/run-chain-mindmap/?filter=workflow
/run-chain-mindmap/?select=session:session-abc
/run-chain-mindmap/?expand=turn:session-abc:1

# 打开仓库里的演示快照时，可以用演示数据的 id：
preview/index.html?select=tool:demo-1:call_1_2_1
```

## 开发

```sh
node --test test/*.test.mjs        # 29 个测试
node scripts/preview.mjs --demo --out preview/index.html   # 演示数据快照
node scripts/preview.mjs --live --out preview/live.html    # 本机数据快照
```

`preview/index.html` 是一个自包含页面（内联 CSS/JS 与数据），可直接双击打开。`--demo` 使用 `demo/demo-graph.js` 里无隐私的合成数据；`--live` 读取本机真实数据，只写到本地文件，**不要提交**。

用无头浏览器截图：

```sh
msedge --headless=new --disable-gpu --hide-scrollbars \
  --window-size=1440,900 --virtual-time-budget=4000 \
  --screenshot=docs/mindmap-overview.png preview/index.html
```

### 目录

```text
src/index.js         插件入口：注册 ctx.webServer 路由
src/server.js        页面、静态资源与 /api/graph
src/graph.js         两条链的组装与缓存
src/sessions.js      会话事件 → 运行链条节点
src/session-log.js   拼接 zstd 帧的会话日志读取
src/workflow.js      superagent 工单 → 工作流节点
web/                 交互式思维导图页面（无构建步骤）
demo/demo-graph.js   合成演示数据
scripts/preview.mjs  生成自包含快照
test/                node:test 测试
```

### 节点模型

服务端返回一个树：

```jsonc
{
  "id": "session:session-abc",
  "label": "会话标题",
  "kind": "session",              // root/branch/session/turn/step/tool/ticket/change/assignment/pr/merge/note
  "detail": {
    "title": "完整标题",
    "lines": ["工作目录：D:\\work", "规模：3 轮 · 8 步 · 14 次工具调用"],
    "badges": [{ "text": "3 轮", "tone": "muted" }],
    "link": { "url": "https://…", "label": "打开 PR" }
  },
  "children": []
}
```

`id` 在刷新之间保持稳定，页面据此保留展开状态。工具名称与参数来自 `tool/call`，状态、耗时与结果来自配对的 `tool/result`；只有 `source.kind === "user"` 的 `user/message` 会作为人类提示词，系统注入的上下文不会混进轮次标题。

## 已知限制

- 只读取当前的会话格式 `session.v4.jsonl.zstd`；更早的格式或未来的新格式不会自动迁移。
- 工作流依赖 dsh-superagent 的存储布局；该插件改表后会退化为一条提示节点，而不是报错。
- 默认只展示最近 12 个会话、每会话最近 12 轮；这是为了让首屏保持可读，可用配置调大。
- 单页最多渲染 900 个可见节点；超出时提示使用搜索或收起分支，避免大日志把浏览器拖慢。
- 页面没有独立鉴权，信任边界与 dsh Web 服务器相同。

## License

MIT
