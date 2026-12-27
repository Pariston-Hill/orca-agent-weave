# Agent Weave · 协作织流 — Release notes / 更新记录

## 1.1.11 · 社区版 / Community release

- 新增「跟随当前聊天」。允许读取后，单屏只显示当前聊天，分屏时各自显示轨迹。新请求沿主线向下延伸，切换模型后仍保留原有节点。向上翻阅时暂停自动滚动。
- 子节点启动时按接收者标识匹配分派信息。若模型只提供角色或代号，插件可从本轮中文请求提炼简介，无需预先命名。更具体的分派信息可修正推断。
- 默认保留基础模式。跟随当前聊天、查看本轮步骤和查看本地记录分别授权。新模式按聊天在本机保存精简轨迹。Orca 插件权限保持不变。

- **Follow chat** gives each visible chat its own timeline after approval. New requests extend the same line across model changes. Scrolling up pauses automatic scrolling.
- Subagents show their assignments at launch when recipient IDs match. A role or code name can be combined with the current Chinese request to infer a brief locally. A more specific assignment can refine it.
- Basic mode remains the default. Follow chat, current steps and local history each require separate consent. Follow chat saves reduced timelines per chat locally. Orca plugin permissions are unchanged.

## 1.1.10 · 社区版 / Community release

从 v1.1.0 升级，本版包含下方各候选版的改动。新增并行和嵌套子智能体的细线分支、分阶段汇回、运行呼吸灯、动效开关和可选的 Windows 后台委派。保留工作区识别修复。插件权限没有增加。

This release includes the changes since v1.1.0 described in the candidate entries below. Follow parallel and nested subagents, keep completed stages on the timeline, and pause or resume motion. The optional Windows companion adds background delegation. The workspace ID fix is included. Plugin permissions are unchanged.

自动跟随会在收到 Orca 智能体状态变化时刷新。上次协作结束后，独立启动的 Codex 即使尚无标题，也可以接替旧主线。由 Antigravity 委派的后台工作仍画成分支。仅切换聊天框中的模型时，如果 Orca 尚未报告新的智能体活动，面板继续显示原轨迹。可在顶部选择已列出的会话。

Auto-follow refreshes on Orca agent status events. A new independent Codex task can replace a finished flow before its title arrives. Work delegated by Antigravity remains a branch. Selecting a model in the composer alone can leave the previous graph visible until Orca reports new agent activity. Use the top menu to select a listed session.

## 1.1.9 · 未发布 / Unpublished

分阶段协作时请同步更新技能和规则。首段开始时上报标题，执行完后通过 `--before` 保留。主线实际开始汇总时，用 `report.py --resume <flow>` 关联已完成的同一流程。可按委派顺序传入 `--subtask` 类别。只有真实创建的直属子节点才能显示计划标签。面板区分计划、Codex 上报和原生回执，优先采用原生状态。上报缺失时可能只显示通用标题或随父任务结束。

For multi-stage tasks, update the companion skill and rule together. Report the first lead title at the start. Pass the finished title with `--before` and report the final review with `report.py --resume <flow>` when it actually starts. Only matching completed calls can resume. For requested parallel work, optional ordered `--subtask` categories label observed direct launches. Planned labels and outcomes reported by Codex are marked separately. Native receipts take priority. A missing signal can leave a generic label or an unconfirmed return.

## 1.1.8 · Release candidate / 候选版（未发布）

- Draw each new curve before revealing its icon and fading in the task text. Stagger parallel branches, grow nested branches from their parents and skip entrance animations for existing nodes on refresh. Active lines, halos and status dots pulse together every 1.6 seconds. The button beside Refresh turns motion on or pauses it for the current panel.
- Update `scripts/run.py` in weave-codex 1.0.12 to recognize more subagent result formats. Preserve each reported completion, failure or cancellation.
- Return child branches to a confirmed finished parent even when a separate child result is missing, including in previously saved graphs. The panel labels these returns without claiming success. Heartbeat loss alone cannot close a branch.

- 新分支先延伸曲线，再显示图标，最后淡入文字。并行分支错开出现，嵌套分支从父节点展开，刷新时不重播已有节点。运行中的线条、光晕和状态点以 1.6 秒为周期同步呼吸。刷新按钮旁可临时开启动效或暂停动效。
- 更新配套技能 weave-codex 1.0.12 的 `scripts/run.py`，识别更多子智能体回执格式。子任务已上报的完成、失败和取消状态各自保留。
- 兼容旧版阶段图。父任务已确认结束而子任务缺少单独回执时，子分支仍会汇回，显示「随父任务结束」和「未单独上报结果」。面板不会把缺失的结果算作成功，也不会仅因失联而结束分支。

## 1.1.7 · Release candidate / 候选版（未发布）

- Show an ordinary task one node below the lead. The task title and status sit beside the pulsing node. Updates reuse that node and completion leaves it visible until the next independent task.
- Give running branches priority in Auto-follow. A new ordinary task can take over the display from a finished workflow. Manual selection remains available.
- Save one current task node per workspace in `~/.agent-weave/task-v1`. The optional Antigravity rule uses `scripts/report.py` to report a title of up to 72 characters in `main-v1` without starting Codex or reading conversation history. Missing titles cannot be recovered from prior chats.

- 单个 AI 执行任务时，主线向下延伸一个节点，右侧显示任务简述与状态。执行中节点亮起呼吸光，刷新时原地更新，完成后保留到下一条独立任务。
- 自动跟随优先显示运行中的分支。新的普通任务可接替已结束流程的显示，仍支持手动切换。
- 插件在 `~/.agent-weave/task-v1` 为每个工作区保留一个当前任务节点。可选的 Antigravity 规则通过 `scripts/report.py` 向 `main-v1` 写入最多 72 字的当前任务短标题，不启动 Codex，不读取会话历史，也不会从旧对话补回缺失标题。

## 1.1.6 · Release candidate / 候选版（未发布）

- Keep finished phases, including parallel and nested subagents reported by the updated Windows skill, across sidebar restarts. Each phase returns to the lead. The main line extends gently before the next branch opens.
- Reuse the same `--flow` through the final check. A new independent skill run with a different flow replaces the finished graph. The skill stores phase summaries in `~/.agent-weave/flows-v2`.
- Save one graph of observed Orca agent statuses per workspace in `~/.agent-weave/status-v2`. Keep previously seen branches when a detail refresh omits children from the same dispatch. Unreported calls and phases lost before this update cannot be reconstructed.

- 更新配套 Windows 技能后，关闭再打开右栏仍可看到已结束的阶段，以及已上报的并行和嵌套子智能体。每个阶段汇回主线，主线轻轻向下延伸后再分出下一条分支。
- 同一任务直到终检都沿用相同的 `--flow`。下一条独立后台指令使用新的流程标识，替换已结束的轨迹。技能将阶段摘要保存在 `~/.agent-weave/flows-v2`。
- 在 `~/.agent-weave/status-v2` 中为每个工作区保存一份已观察到的 Orca 状态轨迹。详情刷新暂时缺少同一分派的子任务时，保留此前已显示的分支。未上报的调用和升级前已丢失的阶段无法补回。

## 1.1.5 · Release candidate / 候选版（未发布）

- Follow direct Antigravity to Codex runs from the optional Windows companion. Show visible phases in sequence and draw native subagents only from explicit spawn events.
- Synchronize the active curve, halo and status dot on a 2.2 second cycle. Keep text and finished branches steady and honor reduced motion.

- 支持可选的 Windows 后台调用技能。按顺序展示右栏已观察到的阶段，根据真实创建事件绘制 Codex 子智能体。
- 执行中的曲线、节点光晕与状态点同步呼吸，周期为 2.2 秒。文字、结束分支保持静止，兼容减少动态效果。

## 1.1.4 · Release candidate / 候选版（未发布）

- Keep the running worker on a regular branch when the selected lead finishes its turn. A task title alone can identify the work to display. The branch keeps glowing until the worker stops running.
- Rebuild the two-session layout in basic mode on reopen. Auto-follow leaves ambiguous candidates separate. The display uses current host status only.

- 主线本轮结束后，正在执行的 Codex 仍显示为普通发光分支。接口仅提供标题时也能显示当前任务，收到结束状态后汇回主线。
- 重新打开基础模式时，可根据两个会话的当前状态恢复布局。多个主线候选保持分开显示，无需访问本地会话记录。

## 1.1.3 · Release candidate / 候选版（未发布）

- In basic mode, show an active worker such as Codex on a glowing regular branch under the selected lead. Label status-based grouping and let users link or separate agents without opening local history.
- Prefer the latest assigned task when a tab is reused. In detailed mode, match repeated dispatches to the same worker by dispatch and turn so earlier results stay with the right task.

- 基础模式可从选中的 Antigravity 主线引出执行中的 Codex 普通分支。面板标明归组依据，支持手动连接或分开显示，无需读取本地记录。
- 复用标签页时优先展示当前任务。详情模式按分派标识和轮次区分同一执行方的多次任务，避免把旧结果显示在新任务下。

## 1.1.2 · Release candidate / 候选版（未发布）

- Show native subagents as thin, numbered branches with the agent icon, task and status. Parallel and nested branches glow while running and return to their own parent when finished. Failed and cancelled tasks retain their labels.
- Use explicit Orca, Codex and Claude events to identify subagents. Command-line handoffs keep their original width even when both agents use the same provider.
- Show other agents separately in Basic mode. With local access, follow a verified dispatcher when no tab is focused. A direct `codex exec` call stays on the calling agent’s timeline.
- Keep the workspace ID fix from 1.1.1. Local records still require separate consent.

- 原生子智能体使用带编号的细线分支，显示 AI 图标、任务和状态。并行和嵌套分支运行时发光，结束后汇回各自的父分支。失败或取消的任务保留状态标记。
- 依据 Orca、Codex 和 Claude 的明确调用记录识别子智能体。命令行分派即使调用同一种 AI，也保持原有线宽。
- 基础模式单列同工作区的其他 AI。允许读取本地记录后，无焦点时可跟随已核实的分派发起方。直接调用 `codex exec` 会在发起方的轨迹中显示普通分支。
- 保留 1.1.1 的工作区 ID 修复。读取本地记录仍需单独授权。

## 1.1.1

- Resolve path-based workspaces in the worker when Orca omits the ID from the sidebar. Only an opaque key reaches the panel.
- Check focus before and after each request. A missed workspace event now triggers recovery. Switching workspaces clears the previous selection and local access.
- Use current Orca status only when neither surface receives a workspace ID. Remote and ambiguous workspaces still skip local files.

- 面板拿不到含路径的工作区 ID 时，后台确认当前工作区，只向面板返回临时标识。
- 请求前后核对工作区，漏收切换事件后自动恢复。工作区切换时清空原来的会话选择和详情授权。
- 两端都拿不到 ID 时仅显示当前状态。远端工作区或归属不明时不读取本机记录。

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
