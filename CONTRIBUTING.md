# Agent Weave · 协作织流 — Checks and troubleshooting / 测试与故障排查

## Run locally

Use Node.js 24 and the Orca CLI from the root of [Pariston-Hill/orca-agent-weave](https://github.com/Pariston-Hill/orca-agent-weave). There is no dependency installation, build or model invocation. Replace `orca` with your installed CLI where necessary.

```sh
node --test
orca plugin validate . --json
orca plugin check . --json
```

Tests use temporary fixture databases and synthetic transcripts. The panel tests simulate host messages and DOM changes. Orca's validator checks the manifest and package files. An HTML sidebar has no components-panel screenshot in `plugin check`. Inspect the UI separately in a disposable Orca profile. A folder install uses the key `local.agent-weave` and may replace another local version with that key. Use a separate environment if you already use a local version.

**Before submitting changes**, exercise one agent, a child return, parallel work, a failed task, a language switch and a workspace switch. Check narrow widths, light and dark themes, and reduced motion. Confirm that declining access does not read local history and no stale result appears after changing workspaces.

For **Follow chat**, use a disposable workspace and fictional requests. Check that a child with only a role gets a useful caption while running, then keeps its caption after completion. Switch models in the same chat and check for duplicate nodes. Switch tabs, open a split and scroll up in one pane. Check that current steps require separate consent and that hiding the panel clears both choices.

## Why is a branch missing?

- In **Follow chat**, open the relevant tab and confirm access. A hidden tab has no separate timeline. A missing recipient ID or filtered title may limit the description. Use **Show steps** for the current turn. The optional history picker has its own permission.
- A handoff needs a recorded subagent, a direct dispatch relation or a recognized literal CLI invocation. Model names embedded in a normal message do not start a branch. Complex shell wrappers, detached runs and unidentified providers can produce incomplete links.
- Local history mode limits the picker to 12 recent turns. The provider adapter reads a bounded tail of local transcripts. The display budget is 64 nodes and 240 recent steps per snapshot, with per-agent limits. Very large trees are partial.
- If the host or format is unsupported, expect only the status and titles Orca makes available. Keep the basic view if the workspace runs elsewhere. A mapped drive may look local.
- Report the Orca version, platform, provider, mode and a sanitized reproduction. Never post your profile, transcripts, credentials or real database.

## 简体中文

使用 Node.js 24 和本机 Orca CLI，在仓库根目录运行上面的检查。无需安装依赖或调用模型。测试使用临时数据库和虚构记录。HTML 面板需要另行在隔离环境中核对界面。本地文件夹安装会使用 `local.agent-weave`，可能覆盖同名本地版本。

提交前请检查单任务、子任务返回、并行、失败、语言和工作区切换，以及窄屏、深浅主题和减少动画设置。拒绝授权后不可继续读取本地会话，切换工作区后不可显示旧请求的结果。

测试「跟随当前聊天」时，在临时工作区使用虚构任务。检查只有角色名的子节点能否在运行中显示简介并在完成后保留，切换模型是否出现重复节点，切换标签和分屏后能否分别滚动。查看本轮步骤应单独授权，隐藏面板后两项授权都应失效。

看不到分支时，先确认对应标签页可见且已允许跟随。接收者标识缺失或标题被过滤时，简介可能不完整。插件需识别明确的子任务、直接分派关系或受支持的命令调用。普通聊天里提到其他 AI 不会产生分支。复杂脚本、后台任务和不支持的数据格式可能缺少详情。「查看本地记录」模式最多展示最近 12 轮，每次最多 64 个节点和 240 条步骤，各数据源另有上限。反馈问题时仅附版本、平台、提供方、模式和脱敏后的复现步骤。
