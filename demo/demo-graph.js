/**
 * Synthetic graph used by the committed preview screenshot and by the
 * `--demo` preview mode. It has no personal data and exercises every node
 * kind: session, turn, step, tool, ticket, change, assignment, PR and merge.
 *
 * @module dsh-run-chain-mindmap/demo
 */

const badge = (text, tone = 'muted') => ({ text, tone })
const node = (id, label, kind, detail = {}, children) => ({
  id, label, kind, detail, ...(children && children.length ? { children } : {}),
})

/**
 * Build the demo graph.
 *
 * @returns {object} A graph object with the same shape the server returns.
 */
export function createDemoGraph() {
  const sessionOne = node('session:demo-1', '插件：把运行链条生成网页思维导图', 'session', {
    title: '插件：把运行链条生成网页思维导图',
    lines: [
      '会话：session-4c1f9a2e-7b0d-4f31-9c6a-2d8e5f0a1b77',
      '工作目录：D:\\deepseek-harness\\workspaces\\run-chain-mindmap',
      '创建：2026-11-30 02:50',
      '模型：deepseek-account/deepseek-flash',
      '预设：standard',
      '规模：3 轮 · 8 步 · 14 次工具调用',
    ],
    badges: [badge('3 轮')],
  }, [
    node('turn:demo-1:1', '第 1 轮 · 按 issue #1 的需求做插件…', 'turn', {
      title: '按 issue #1 的需求，做一个把运行链条生成网页思维导图的插件。',
      lines: [
        '提示词：按 issue #1 的需求，做一个把运行链条生成网页思维导图的插件。',
        '开始：2026-11-30 02:50',
        '结束：2026-11-30 03:04',
        '结束原因：完成',
        '步骤：3 · 工具调用：7',
      ],
      badges: [badge('3 步'), badge('完成', 'ok')],
    }, [
      node('step:demo-1:1:1', '步骤 1 · 3 次工具调用', 'step', {
        title: '第 1 轮 · 步骤 1',
        lines: [
          '助手回复：先读一遍仓库结构和现有插件约定，再决定插件入口。',
          '思考：1,284 字',
          '开始：2026-11-30 02:50',
          '结束：2026-11-30 02:51',
          '耗时：44,310 ms',
          '工具调用：3',
        ],
        badges: [badge('回复'), badge('3 工具')],
      }, [
        node('tool:demo-1:call_1_1_1', 'read · package.json', 'tool', {
          title: 'read',
          lines: ['调用：read', '参数：{"file_path":"package.json"}', '状态：完成', '耗时：12 ms', '结果：{"name":"dsh-run-chain-mindmap","type":"module"}'],
          badges: [badge('完成', 'ok')],
        }),
        node('tool:demo-1:call_1_1_2', 'pwsh · Get-ChildItem -Recurse src, web', 'tool', {
          title: 'pwsh',
          lines: ['调用：pwsh', '参数：{"command":"Get-ChildItem -Recurse src, web"}', '状态：完成', '耗时：96 ms', '结果：src/index.js … web/app.js …'],
          badges: [badge('完成', 'ok')],
        }),
        node('tool:demo-1:call_1_1_3', 'read · src/index.js', 'tool', {
          title: 'read',
          lines: ['调用：read', '参数：{"file_path":"src/index.js"}', '状态：完成', '耗时：9 ms', '结果：export const inject = [\'webServer\']'],
          badges: [badge('完成', 'ok')],
        }),
      ]),
      node('step:demo-1:1:2', '步骤 2 · 2 次工具调用', 'step', {
        title: '第 1 轮 · 步骤 2',
        lines: [
          '助手回复：会话日志是多个 zstd frame 拼接的，先写一个帧扫描器再解析事件。',
          '思考：2,031 字',
          '开始：2026-11-30 02:51',
          '结束：2026-11-30 02:53',
          '耗时：118,402 ms',
          '工具调用：2',
        ],
        badges: [badge('回复'), badge('2 工具')],
      }, [
        node('tool:demo-1:call_1_2_1', 'write · src/session-log.js', 'tool', {
          title: 'write',
          lines: [
            '调用：write',
            '参数：{"file_path":"src/session-log.js"}',
            '状态：完成',
            '耗时：21 ms',
            '结果：已创建 src/session-log.js（8.0 KB）',
          ],
          badges: [badge('完成', 'ok')],
        }),
        node('tool:demo-1:call_1_2_2', 'pwsh · node --test test/session-log.test.mjs', 'tool', {
          title: 'pwsh',
          lines: ['调用：pwsh', '参数：{"command":"node --test test/session-log.test.mjs"}', '状态：完成', '耗时：1,204 ms', '结果：# pass 4  # fail 0'],
          badges: [badge('完成', 'ok')],
        }),
      ]),
      node('step:demo-1:1:3', '步骤 3 · 2 次工具调用', 'step', {
        title: '第 1 轮 · 步骤 3',
        lines: ['助手回复：把两条链拼成同一棵树，页面用纯 SVG + DOM 渲染，不引第三方库。', '思考：908 字', '工具调用：2'],
        badges: [badge('回复'), badge('2 工具')],
      }, [
        node('tool:demo-1:call_1_3_1', 'write · web/app.js', 'tool', {
          title: 'write',
          lines: ['调用：write', '参数：{"file_path":"web/app.js"}', '状态：完成', '结果：已创建 web/app.js（19.4 KB）'],
          badges: [badge('完成', 'ok')],
        }),
        node('tool:demo-1:call_1_3_2', 'pwsh · node scripts/preview.mjs --demo', 'tool', {
          title: 'pwsh',
          lines: ['调用：pwsh', '参数：{"command":"node scripts/preview.mjs --demo"}', '状态：完成', '耗时：842 ms', '结果：preview/index.html（演示数据，42 个节点）'],
          badges: [badge('完成', 'ok')],
        }),
      ]),
    ]),
    node('turn:demo-1:2', '第 2 轮 · 再加搜索、暗色主题和深链接', 'turn', {
      title: '再加搜索、暗色主题和深链接。',
      lines: ['提示词：再加搜索、暗色主题和深链接。', '结束原因：完成', '步骤：2 · 工具调用：3'],
      badges: [badge('2 步'), badge('完成', 'ok')],
    }, [
      node('step:demo-1:2:1', '步骤 1 · 1 次工具调用', 'step', {
        title: '第 2 轮 · 步骤 1',
        lines: ['助手回复：搜索命中时自动展开祖先节点；主题存 localStorage。', '工具调用：1'],
        badges: [badge('回复'), badge('1 工具')],
      }, [
        node('tool:demo-1:call_2_1_1', 'write · web/app.css', 'tool', {
          title: 'write',
          lines: ['调用：write', '参数：{"file_path":"web/app.css"}', '状态：完成', '结果：已更新 web/app.css（10.2 KB）'],
          badges: [badge('完成', 'ok')],
        }),
      ]),
      node('step:demo-1:2:2', '步骤 2 · 2 次工具调用', 'step', {
        title: '第 2 轮 · 步骤 2',
        lines: ['助手回复：预览页支持 ?expand= 与 ?select=，截图可以直接定位到节点。', '工具调用：2'],
        badges: [badge('回复'), badge('2 工具')],
      }, [
        node('tool:demo-1:call_2_2_1', 'read · web/index.html', 'tool', {
          title: 'read',
          lines: ['调用：read', '参数：{"file_path":"web/index.html"}', '状态：完成', '结果：<main id="stage"> …'],
          badges: [badge('完成', 'ok')],
        }),
        node('tool:demo-1:call_2_2_2', 'pwsh · node scripts/preview.mjs --demo --out docs/mindmap-detail.html', 'tool', {
          title: 'pwsh',
          lines: ['调用：pwsh', '参数：{"command":"node scripts/preview.mjs --demo --out docs/mindmap-detail.html"}', '状态：完成', '耗时：790 ms', '结果：docs/mindmap-detail.html'],
          badges: [badge('完成', 'ok')],
        }),
      ]),
    ]),
    node('turn:demo-1:3', '第 3 轮 · 提交分支并发 PR', 'turn', {
      title: '提交分支并发 PR。',
      lines: ['提示词：提交分支并发 PR。', '结束原因：完成', '步骤：1 · 工具调用：2'],
      badges: [badge('1 步'), badge('完成', 'ok')],
    }, [
      node('step:demo-1:3:1', '步骤 1 · 2 次工具调用', 'step', {
        title: '第 3 轮 · 步骤 1',
        lines: ['助手回复：分支 agent/run-chain-mindmap-pr 已推送，PR #12 打开。', '工具调用：2'],
        badges: [badge('回复'), badge('2 工具')],
      }, [
        node('tool:demo-1:call_3_1_1', 'pwsh · git push -u origin agent/run-chain-mindmap-pr', 'tool', {
          title: 'pwsh',
          lines: ['调用：pwsh', '参数：{"command":"git push -u origin agent/run-chain-mindmap-pr"}', '状态：完成', '结果：* [new branch] agent/run-chain-mindmap-pr'],
          badges: [badge('完成', 'ok')],
        }),
        node('tool:demo-1:call_3_1_2', 'pwsh · gh pr create --title "插件：运行链条思维导图"', 'tool', {
          title: 'pwsh',
          lines: ['调用：pwsh', '参数：{"command":"gh pr create --title \\"插件：运行链条思维导图\\""}', '状态：完成', '结果：https://github.com/example/repo/pull/12'],
          badges: [badge('完成', 'ok')],
        }),
      ]),
    ]),
  ])

  const sessionTwo = node('session:demo-2', '检查并安装 DSH 插件', 'session', {
    title: '检查并安装 DSH 插件',
    lines: [
      '会话：session-91b2c7d4-5e18-4421-8a3f-7c9e0d2b4a11',
      '工作目录：D:\\deepseek-harness\\workspaces\\plugins',
      '创建：2026-11-30 01:35',
      '模型：deepseek-account/deepseek-flash',
      '规模：2 轮 · 3 步 · 5 次工具调用',
    ],
    badges: [badge('2 轮'), badge('子代理')],
  }, [
    node('turn:demo-2:1', '第 1 轮 · 列出已安装插件并标出功能', 'turn', {
      title: '列出已安装插件并标出功能。',
      lines: ['提示词：列出已安装插件并标出功能。', '结束原因：完成', '步骤：2 · 工具调用：4'],
      badges: [badge('2 步'), badge('完成', 'ok')],
    }, [
      node('step:demo-2:1:1', '步骤 1 · 2 次工具调用', 'step', {
        title: '第 1 轮 · 步骤 1',
        lines: ['助手回复：逐个读取 profile 的 package.json 和 cordis.patch.yml。', '工具调用：2'],
        badges: [badge('回复'), badge('2 工具')],
      }, [
        node('tool:demo-2:call_1_1_1', 'pwsh · Get-Content cordis.patch.yml', 'tool', {
          title: 'pwsh',
          lines: ['调用：pwsh', '参数：{"command":"Get-Content cordis.patch.yml"}', '状态：完成', '结果：- id: ui-settings-account …'],
          badges: [badge('完成', 'ok')],
        }),
        node('tool:demo-2:call_1_1_2', 'read · package.json', 'tool', {
          title: 'read',
          lines: ['调用：read', '参数：{"file_path":"package.json"}', '状态：完成', '结果：dsh-pet 0.4.8 …'],
          badges: [badge('完成', 'ok')],
        }),
      ]),
      node('step:demo-2:1:2', '步骤 2 · 2 次工具调用', 'step', {
        title: '第 1 轮 · 步骤 2',
        lines: ['助手回复：整理成表格，并标注每个插件的入口和配置项。', '工具调用：2'],
        badges: [badge('回复'), badge('2 工具')],
      }, [
        node('tool:demo-2:call_1_2_1', 'todo_write · 4 项', 'tool', {
          title: 'todo_write',
          lines: ['调用：todo_write', '参数：{"todos":[{"content":"核对插件清单","status":"in_progress"}]}', '状态：完成'],
          badges: [badge('完成', 'ok')],
        }),
        node('tool:demo-2:call_1_2_2', 'write · plugin-report.md', 'tool', {
          title: 'write',
          lines: ['调用：write', '参数：{"file_path":"plugin-report.md"}', '状态：完成', '结果：已创建 plugin-report.md'],
          badges: [badge('完成', 'ok')],
        }),
      ]),
    ]),
    node('turn:demo-2:2', '第 2 轮 · 顺便检查有没有重复安装', 'turn', {
      title: '顺便检查有没有重复安装。',
      lines: ['提示词：顺便检查有没有重复安装。', '结束原因：完成', '步骤：1 · 工具调用：1'],
      badges: [badge('1 步'), badge('完成', 'ok')],
    }, [
      node('step:demo-2:2:1', '步骤 1 · 1 次工具调用', 'step', {
        title: '第 2 轮 · 步骤 1',
        lines: ['助手回复：没有重复；dsh-chain-shared 是依赖不是独立插件。', '工具调用：1'],
        badges: [badge('回复'), badge('1 工具')],
      }, [
        node('tool:demo-2:call_2_1_1', 'pwsh · pnpm list --depth 0', 'tool', {
          title: 'pwsh',
          lines: ['调用：pwsh', '参数：{"command":"pnpm list --depth 0"}', '状态：完成', '结果：dsh-superagent-desktop 0.1.3'],
          badges: [badge('完成', 'ok')],
        }),
      ]),
    ]),
  ])

  const sessionThree = node('session:demo-3', '整理本周工作会议记录', 'session', {
    title: '整理本周工作会议记录',
    lines: ['会话：session-2f0a8c13-9d84-4c52-b1e7-6a3d5f9c8b02', '工作目录：D:\\notes', '创建：2026-11-29 21:10', '规模：1 轮 · 1 步 · 1 次工具调用'],
    badges: [badge('1 轮')],
  }, [
    node('turn:demo-3:1', '第 1 轮 · 把三条会议录音转成行动项', 'turn', {
      title: '把三条会议录音转成行动项。',
      lines: ['提示词：把三条会议录音转成行动项。', '结束原因：完成', '步骤：1 · 工具调用：1'],
      badges: [badge('1 步'), badge('完成', 'ok')],
    }, [
      node('step:demo-3:1:1', '步骤 1 · 回复', 'step', {
        title: '第 1 轮 · 步骤 1',
        lines: ['助手回复：已按「负责人 / 截止日 / 依赖」整理出 7 条行动项。', '工具调用：0'],
        badges: [badge('回复')],
      }),
    ]),
  ])

  const runBranch = node('run-chains', '运行链条', 'branch', {
    title: '这套 Agent 每次运行的步骤与工具调用',
    lines: ['数据：~/.dsh/sessions（只读）', '显示最近 3 / 37 个会话', '合计 6 轮 · 12 步 · 20 次工具调用'],
    badges: [badge('3 个会话')],
  }, [
    node('run-chains:older-sessions', '更早的 34 个会话已省略', 'note', {
      title: '会话数量受限',
      lines: ['共 37 个会话，显示最近 3 个。', '可在插件配置里调大 maxSessions。'],
    }),
    sessionOne, sessionTwo, sessionThree,
  ])

  const workflowBranch = node('workflow', '我的工作流', 'branch', {
    title: '工单 → 改动 → PR → 合并',
    lines: ['数据：~/.dsh/state/superagent/orchestrator.sqlite', '3 个工单 · 2 个已结束'],
    badges: [badge('3 个工单')],
  }, [
    node('ticket:demo-1', '插件：把运行链条生成网页思维导图', 'ticket', {
      title: '插件：把运行链条生成网页思维导图',
      lines: ['工单：demo-ticket-1', '创建：2026-11-30 02:47', '来源：github', '状态：已合并'],
      badges: [badge('已合并', 'ok'), badge('github')],
      link: { url: 'https://github.com/example/repo/issues/1', label: '打开工单来源' },
    }, [
      node('ticket:demo-1:change', '改动', 'change', {
        title: '执行过程',
        lines: ['执行器：run-chain-mindmap-pr', '目录：D:\\deepseek-harness\\workspaces\\run-chain-mindmap', '分配次数：2'],
        badges: [badge('2 次分配')],
      }, [
        node('assignment:demo-a1', '执行 1 · 待审阅', 'assignment', {
          title: '第 1 次执行',
          lines: ['状态：已结束', '开始：2026-11-30 02:50', '结束：2026-11-30 03:06', '最近报告：待审阅（2026-11-30 03:06）', '报告内容：插件、测试与预览页已就绪，等待审阅。'],
          badges: [badge('待审阅', 'ok')],
        }),
        node('assignment:demo-a2', '执行 2 · 进行中', 'assignment', {
          title: '第 2 次执行',
          lines: ['状态：已结束', '开始：2026-11-30 03:12', '结束：2026-11-30 03:18', '最近报告：进行中（2026-11-30 03:18）', '报告内容：按 review 建议补充深链接与截图。'],
          badges: [badge('进行中')],
        }),
      ]),
      node('ticket:demo-1:pr:github:12', 'PR #12 · 插件：运行链条思维导图', 'pr', {
        title: '插件：运行链条思维导图',
        lines: ['线程：github:12', '状态：已合并', '链接：https://github.com/example/repo/pull/12', '关闭于：2026-11-30 03:26'],
        badges: [badge('已合并', 'ok')],
        link: { url: 'https://github.com/example/repo/pull/12', label: '打开 PR' },
      }),
      node('ticket:demo-1:merge', '已合并', 'merge', {
        title: '已合并',
        lines: ['结果：已合并', '时间：2026-11-30 03:26', '结束方：执行器'],
        badges: [badge('已合并', 'ok')],
      }),
    ]),
    node('ticket:demo-2', '修复设置页「保存」按钮文案', 'ticket', {
      title: '修复设置页「保存」按钮文案',
      lines: ['工单：demo-ticket-2', '创建：2026-11-30 03:02', '来源：feishu', '状态：执行中'],
      badges: [badge('执行中', 'accent'), badge('feishu')],
    }, [
      node('ticket:demo-2:change', '改动', 'change', {
        title: '执行过程',
        lines: ['执行器：settings-copy-fix', '目录：D:\\deepseek-harness\\workspaces\\settings-copy', '分配次数：1'],
        badges: [badge('1 次分配')],
      }, [
        node('assignment:demo-b1', '执行 1 · 进行中', 'assignment', {
          title: '第 1 次执行',
          lines: ['状态：执行中', '开始：2026-11-30 03:04', '最近报告：进行中（2026-11-30 03:09）', '报告内容：已定位 settings 面板的 i18n 键，正在补测试。'],
          badges: [badge('进行中')],
        }),
      ]),
      node('ticket:demo-2:no-pr', '尚未创建 PR', 'note'),
    ]),
    node('ticket:demo-3', '补充 CI 检查', 'ticket', {
      title: '补充 CI 检查',
      lines: ['工单：demo-ticket-3', '创建：2026-11-29 22:20', '来源：github', '状态：已停止'],
      badges: [badge('已停止'), badge('github')],
    }, [
      node('ticket:demo-3:change', '改动', 'change', {
        title: '执行过程',
        lines: ['执行器：ci-checks', '分配次数：1'],
        badges: [badge('1 次分配')],
      }, [
        node('assignment:demo-c1', '执行 1 · 失败', 'assignment', {
          title: '第 1 次执行',
          lines: ['状态：已结束', '最近报告：失败（2026-11-29 22:48）', '报告内容：CI 运行需要仓库管理员权限，无法继续。'],
          badges: [badge('失败', 'error')],
        }),
      ]),
      node('ticket:demo-3:pr:github:9', 'PR #9 · 补充 CI 检查', 'pr', {
        title: '补充 CI 检查',
        lines: ['线程：github:9', '状态：已关闭', '链接：https://github.com/example/repo/pull/9', '关闭于：2026-11-29 22:50'],
        badges: [badge('已关闭', 'error')],
        link: { url: 'https://github.com/example/repo/pull/9', label: '打开 PR' },
      }),
      node('ticket:demo-3:merge', '已停止', 'merge', {
        title: '已停止',
        lines: ['结果：已停止', '时间：2026-11-29 22:52', '结束方：人', '说明：需要管理员权限，先停掉。'],
        badges: [badge('已停止')],
      }),
    ]),
  ])

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    home: '~/.dsh',
    stats: { sessions: 3, totalSessions: 37, turns: 6, steps: 12, toolCalls: 20, tickets: 3 },
    config: { refreshMs: 10000, cacheMs: 4000, limits: { maxSessions: 12, maxTurns: 10, maxSteps: 24, maxTools: 30 } },
    warnings: [],
    root: node('root', '运行链条 × 工作流', 'root', {
      title: 'DeepSeek Harness 运行概览',
      lines: ['生成：2026-11-30 03:30', '会话：3/37', '轮次：6 · 步骤：12 · 工具调用：20', '工单：3'],
    }, [runBranch, workflowBranch]),
  }
}
