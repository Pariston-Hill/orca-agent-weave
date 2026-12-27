# Agent Weave · 协作织流 — Privacy and access / 隐私与权限

## English

Agent Weave has no server, analytics, advertising or update client. The plugin makes no network requests, launches no subprocesses and calls no models. It stores a reduced graph of observed agent statuses on this computer. Orca manages installation and updates separately.

**What you approve at installation.** The sidebar asks Orca for `workspace:read` and `agent:read`. These expose workspace and project information, paths, terminal identifiers, agent state and available task metadata. The plugin uses a `trusted-worker` Node process under your account. The two API permissions do **not** sandbox its filesystem access. Inspect the code and publisher before installation.

**Basic mode.** While the panel is visible, it requests the focused workspace and the list of agents for that workspace. Titles and task labels may already contain private text. Basic mode saves the current task and identifiable phases without opening conversation files or databases. It can also read current titles and workflow graphs from the optional Windows integration.

**Follow chat.** Choose **Follow chat → Allow access** to read the visible tab layout, each visible chat’s current request, subagent cards, relevant tool calls and dispatch metadata from local Orca databases. The workspace list can include other workspace names and paths. The plugin matches assignments to recipients and can infer short labels locally. It reads saved timeline summaries for the matching chats and any matching launch labels from an optional hook. Choose **Show steps → Allow access** separately for current steps and replies. This mode never opens provider transcript directories or lists previous conversations.

**Local history.** Select **Use local history** and then **Allow access**. The worker matches the current workspace against Orca's workspace list, which can include names and paths for other workspaces. It skips these conversation sources for unknown, ambiguous or remote hosts. It reads the sources listed below for the selected workspace, session and linked tasks, including session titles and the recent turns offered in the picker. Records can include prompts, assistant replies, tool arguments, metadata, branch summaries and launch receipts. The reader parses local files that can also contain unrelated records, private tool output or internal content. It selects limited fields for display. Shell commands are parsed as text and are never run.

**On screen.** The panel can display short excerpts, file names, times and task descriptions. It filters common credential patterns and skips raw reasoning blocks and raw tool output. Filtering is imperfect. Keep the panel closed when sharing sensitive screens and check screenshots before posting. The plugin does not forward records to an AI service or store them in a separate index.

**Stop access.** Select **Back to basic**, leave the workspace or hide or close the panel. The panel resets the local-read choice. The worker clears in-memory detail caches on its next basic request, when the workspace or language changes, or after about 30 seconds without a detail request. No plugin setting preserves the choice. Disabling the plugin stops its worker. Resetting permission or closing the panel leaves the status graphs on disk. Existing Orca and provider records remain under their own retention policies.

## Optional conversation sources · 需单独授权的会话来源

| Location | Use / 用途 |
| --- | --- |
| Windows `%APPDATA%/Orca` · macOS `~/Library/Application Support/Orca` · Linux `$XDG_CONFIG_HOME/Orca` or `~/.config/Orca` | Orca desktop data root / Orca 桌面版数据目录 |
| `orca-profile-index.json`, `profiles/<profile>/profile-state.db` | Visible tabs / 可见标签页 |
| `agent-session-domain.db`, `orchestration.db` | Chat turns, tools, assignments, linked tasks / 会话、工具、分派和关联任务 |
| `codex-runtime-home/home/sessions` under the Orca root, `$CODEX_HOME/sessions`, `~/.codex/sessions` | Local history only. Matching Codex JSONL session / 仅限「查看本地记录」。标识匹配的 Codex 记录 |
| `$CLAUDE_CONFIG_DIR/projects`, `~/.claude/projects` | Local history only. Matching Claude project, session and child JSONL / 仅限「查看本地记录」。标识匹配的 Claude 项目、会话和子任务记录 |

SQLite is opened read-only with query-only mode. Logged sessions are matched by identifier, never by searching for a keyword. Missing data can yield incomplete results. Explicit network paths are rejected. The OS may still present a mounted or synchronized drive as a local directory. Only enable details on storage you trust.

## 简体中文

协作织流不提供服务器、统计、广告或独立更新服务。插件不联网，不运行外部命令，不调用模型。它会在本机保存从 AI 状态中提取的精简轨迹。安装与更新由 Orca 管理。

**安装权限。** 插件向 Orca 请求 `workspace:read` 和 `agent:read`，可获得工作区与项目资料、路径、终端标识、代理状态及已有的任务信息。后台进程采用 `trusted-worker`，以系统用户身份运行。这两项 API 权限不构成文件系统沙箱，安装前请核对发布者和代码。

**基础模式。** 面板可见时，通过 Orca 查询当前工作区和代理列表。标题与任务名可能已包含私人信息。此模式会保存当前任务节点和可识别的阶段，也可以读取可选 Windows 规则与技能提供的当前标题和轨迹，无需打开会话文件或数据库。

**跟随当前聊天。** 选择「跟随当前聊天 → 允许读取」后，插件从本机 Orca 数据库读取可见标签页布局、各可见聊天的当前请求、子任务卡片、相关工具调用和分派信息。核对工作区时可能收到其他工作区的名称和路径。插件按接收者标识关联分派指令，可在本机推断短标题，并读取匹配聊天的精简轨迹和可选钩子提供的启动标题。查看本轮步骤和回复需另选「查看本轮步骤 → 允许读取」。此模式不会扫描智能体客户端的会话目录或列出以往的会话。

**查看本地记录。** 点击「查看本地记录」并选择「允许读取」后，插件通过工作区列表核对当前工作区。列表可能包含其他工作区的名称和路径。远程、未知或不能唯一确认的工作区会跳过这些会话来源。上表所列文件可包含输入、回复、工具参数与输出、内部记录、分派回执和其他会话。插件仅提取所选工作区的会话标题、最近任务和关联步骤等有限信息。命令仅作为文本解析。

**屏幕隐私。** 面板可能显示文本片段、文件名、时间和任务描述。插件会过滤常见凭据格式，跳过原始推理块和原始工具输出。过滤不能保证隐藏所有敏感内容。共享屏幕或发布截图前请检查面板。插件不会把记录发给其他 AI，也不另建索引。

**停止读取。** 返回基础模式、离开工作区、隐藏或关闭面板都会重置授权。后台会在下次收到基础模式请求、切换工作区或语言时清空内存中的详情缓存。约 30 秒没有详情请求也会清空缓存。停用插件会停止后台进程。重置授权或关闭侧栏不会删除保存在磁盘上的状态轨迹。原始记录仍由 Orca 和相应 AI 客户端管理。

数据库以只读模式打开，日志靠会话标识关联。记录缺失可能导致部分信息不可见。显式网络路径会被跳过，但操作系统可能将网络挂载或同步目录呈现为本地路径。请仅在可信存储环境中启用详情。

## Local task titles and graphs · 本地任务标题和轨迹

The following folders are under `~/.agent-weave`, outside your project. They contain task metadata and can reveal what you worked on. A title can repeat a short question verbatim and may contain private information. Keep titles short and free of sensitive text. Apart from titles, these files omit prompts, replies, command bodies and tool output.

- **Follow chat.** `rails-v1` holds up to 128 observed turns per chat, about 4 MB per file at most. It stores short titles, agent names, timestamps, states, hashed identifiers and branch links. Expanded steps and replies are omitted. An optional, separately installed hook can supply short titles, times and link identifiers from `starts-v1`. The plugin reads matching hook records and does not install the hook.
- **Current task.** The plugin keeps one current task node per identified workspace in `task-v1`. It contains the title, time, state and opaque identifiers. A new independent task replaces the previous node. An active collaboration takes priority in Auto-follow. Displaying an ordinary task does not erase a saved flow.
- **Optional title reporting.** When Antigravity follows the installed `rules/weave-codex.md` rule for a new ordinary task, it runs `~/.gemini/config/skills/weave-codex/scripts/report.py` from the workspace root. This script writes a title of up to 72 characters, source, timestamp and opaque identifiers to `main-v1/<key>.json`. The key is a hash of the workspace path. Each new report replaces the previous one for that workspace. The script reads no conversation history and starts no agent. Disable title reporting in the rule to stop these writes. Closing the sidebar alone leaves the rule enabled.
- **Basic mode.** The plugin can save one graph per identified workspace in `status-v2`. It records the agent names, short task labels, status and timing for observed stages, with hashes or opaque IDs to match successive updates. The host does not identify the sender or distinguish every new instruction. The plugin infers task changes from observable assignments, stage numbers and state changes. A newly recognized task replaces the previous graph. If storage fails, the worker can retain the graph in memory only.
- **Optional Windows skill.** Installed separately, the skill starts Codex and passes it the delegated task. The plugin does not start the skill. When a title directory, current marker or saved workflow directory exists, the plugin checks Orca's workspace list and reads matching graph files only for a uniquely identified local directory. The list can include other workspace names and paths. The skill groups files by a hash of the workspace path. Both editions share these folders.
- **Live data.** In `live-v1` the skill emits a heartbeat and temporary status with up to 256 child nodes. The plugin ignores frames older than 14 seconds. Normal cleanup removes the run's temporary file about five seconds after exit. A crash can leave a stale file.
- **Finished phases.** In `flows-v2` the skill saves a graph per finished invocation with brief lead and phase titles, agent names, opaque identifiers, times, states, the last 64 step categories and reported subagent relationships and categories. For a child without a separate outcome, the panel can draw its return from a confirmed parent end using the existing graph. No extra conversation access is needed. The skill derives child categories from spawn prompts in memory. It saves no prompt text. The latest flow has no time limit. When a run starts or finishes, the skill attempts to remove older, finished flows in that workspace, retaining any still running. This depends on a distinct `--flow` per instruction. An omitted `--flow` starts a new flow. Missing events, failed writes or graphs over 16 MiB per phase can leave gaps.

**Clear saved graphs.** Wait for any background tasks to finish. Disable automatic title reporting and all editions that use these folders, then delete only `rails-v1`, `task-v1`, `main-v1`, `status-v2`, `live-v1` and `flows-v2` under `~/.agent-weave`. This clears these graphs for every workspace in that OS account. It leaves the original Orca and provider files untouched. If you also use a launch hook, disable it before clearing its separate `starts-v1` records.

以下目录都位于用户目录下的 `~/.agent-weave`，在项目目录之外。轨迹文件包含任务信息，可能透露工作内容。标题可能原样显示短问题，包含私人信息。请使用简短且不敏感的标题。除任务标题外，这些文件不保存提示词、命令正文、工具输出或答复。

- **跟随当前聊天。** `rails-v1` 为每个聊天保存最多 128 轮已观察到的精简轨迹，单个文件上限约 4 MB。内容包括短标题、智能体名称、时间、状态、哈希标识和分支关系。展开的步骤和回复不会保存。另行安装的可选钩子可以从 `starts-v1` 提供启动标题、时间和关联标识。插件只读取匹配的钩子记录，不安装钩子。
- **当前任务。** 插件在 `task-v1` 为每个已识别的工作区保留一个当前任务节点，包含标题、时间、状态和不透明标识。下一个独立任务覆盖前一个节点。自动跟随优先显示运行中的协作分支。显示普通任务不会删除已保存的后台流程。
- **可选的自动标题上报。** Antigravity 处理新的普通任务并执行已安装的 `rules/weave-codex.md` 规则时，会在当前工作区根目录运行 `~/.gemini/config/skills/weave-codex/scripts/report.py`。脚本向 `main-v1/<key>.json` 写入不超过 72 字的标题、来源、时间和不透明标识。文件名使用工作区路径的哈希值，每次上报覆盖该工作区前一条标题。脚本不读取会话历史，也不启动 AI。若要停止写入，请在规则中停用标题上报。关闭侧栏不会停用该规则。
- **基础模式。** 插件可在 `status-v2` 为每个能确认标识的工作区保存一份轨迹，包括已观察到的 AI 名称、任务短标题、阶段状态和时间，并用哈希值或不透明标识关联前后变化。基础接口未提供分派方，也无法标明每一条独立指令。插件根据可观察到的分派信息、阶段编号和状态变化判断何时切换任务。识别出新任务后覆盖上一份轨迹。写入失败时，后台进程只能在内存中保留轨迹。
- **可选 Windows 技能。** 单独安装的技能启动 Codex 并向它传递受派任务。插件本身不启动技能。检测到标题目录、有效的活动标记或已保存的流程目录时，插件会核对 Orca 工作区列表，只读取能唯一匹配到当前本地目录的轨迹文件。该列表可能包含其他工作区名称与路径。技能按工作区路径的哈希值隔离文件。本机版和社区版共用这些目录。
- **实时状态。** 技能在 `live-v1` 中更新心跳和临时状态，实时记录最多包含 256 个子节点。插件忽略超过 14 秒未更新的状态。正常退出后约 5 秒会删除本次调用的临时状态文件。异常中断可能留下失效文件。
- **已结束的阶段。** 技能在 `flows-v2` 为每次已结束的调用保存一份轨迹，包含主线和阶段短标题、AI 名称、不透明标识、时间、状态、最近 64 条步骤的类型，以及已上报的子智能体关系与任务类别。子任务缺少单独回执时，面板可使用现有轨迹中的父任务结束状态绘制回线，无需额外读取会话。技能在内存中根据创建子智能体的提示词判断类别，不保存提示词原文。最新流程不按时间过期。每次启动和结束时，技能尝试清理同一工作区较早且已结束的流程，仍在运行的流程继续保留。每条独立指令应使用不同的 `--flow`，省略时每次调用都会新建流程。事件缺失、写入失败或单阶段轨迹超过 16 MiB 都可能导致显示不全。

**清除已保存的轨迹。** 等待所有后台任务结束，停用标题上报规则和共用这些目录的插件版本，然后仅删除 `~/.agent-weave` 下的 `rails-v1`、`task-v1`、`main-v1`、`status-v2`、`live-v1` 和 `flows-v2` 子文件夹。这会清除当前系统账户下所有工作区的这些轨迹，保留 Orca 和 AI 客户端的原始文件。若还需清除单独存放在 `starts-v1` 的启动记录，请先停用对应钩子。

The optional stage labels and opaque continuation key use the same local files. For declared subtask categories the runner accepts only short, run-specific progress lines in the live Codex response for observed direct children. It keeps the category, source and state. It does not store the response text or the progress line in the graph.

可选阶段标题和不透明的续接标识沿用现有本机文件。对于已声明类别且实际启动的直属子任务，运行器会在当前 Codex 实时输出中识别本次专用的短回执。仅将类别、来源和状态写入轨迹，不保存回执原文或回复正文。
