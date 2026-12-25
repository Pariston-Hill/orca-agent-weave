# Agent Weave · 协作织流 — Release notes / 更新记录

## 1.1.0

First community edition of Agent Weave (`agent-weave`). Earlier 1.0.x versions were local prototypes.

- Follow assignments, parallel branches, nested tasks and returns in Orca’s right sidebar. Colors and icons identify each agent. Active paths glow. Expand a node for its available steps and timing.
- Switch between English and Simplified Chinese. Each node automatically shows the corresponding agent icon, with a robot symbol for unknown agents.
- Start with Orca status only. Enable local history for one workspace and panel session. Remote or uncertain workspaces stay in basic mode.
- Use the host's workspace identity to match the local journal. Direct file readers are optional. The former Windows-only CLI fallback has been removed.

协作织流（`agent-weave`）首个社区版本。1.0.x 为本地原型。

- 在 Orca 右侧栏用图标和颜色区分 AI，实时查看任务分派、并行、嵌套和结果汇合。运行中的分支带光晕，可展开节点查看步骤与耗时。
- 支持中英文切换，节点自动匹配 AI 图标，未匹配时使用通用机器人图标。
- 默认只显示 Orca 状态。可在当前工作区临时允许面板读取本地记录。远程或无法确定归属的工作区保留基础模式。
- 根据 Orca 提供的工作区标识匹配本地记录，移除依赖 Windows 安装路径的命令行调用。
