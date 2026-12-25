# Agent Weave · 协作织流 — Privacy and access / 隐私与权限

## English

Agent Weave has no server, analytics, advertising or update client. The shipped code has no network requests, subprocesses, model calls or plugin-managed data files. Orca manages installation and updates separately.

**What you approve at installation.** The sidebar asks Orca for `workspace:read` and `agent:read`. These expose workspace and project information, paths, terminal identifiers, agent state and available task metadata. The plugin uses a `trusted-worker` Node process under your account. The two API permissions do **not** sandbox its filesystem access. Inspect the code and publisher before installation.

**Basic mode.** While the panel is visible, it requests the focused workspace and the list of agents for that workspace. Titles and task labels may already contain private text. Basic mode does not open conversation files or databases.

**Optional details.** Select **Use local history** and then **Allow access**. The worker matches the current workspace against Orca's workspace list, which can include names and paths for other workspaces. It skips local files for unknown, ambiguous or remote hosts. It reads the sources listed below for the selected workspace, session and linked tasks, including session titles and the recent turns offered in the picker. Records can include prompts, assistant replies, tool arguments, metadata, branch summaries and launch receipts. The reader parses local files that can also contain unrelated records, private tool output or internal content. It selects limited fields for display. Shell commands are parsed as text and are never run.

**On screen.** The panel can display short excerpts, file names, times and task descriptions. It filters common credential patterns and skips raw reasoning blocks and raw tool output. Filtering is imperfect. Keep the panel closed when sharing sensitive screens and check screenshots before posting. The plugin does not forward records to an AI service or store them in a separate index.

**Stop access.** Select **Back to basic**, leave the workspace or hide or close the panel. The panel resets the local-read choice. The worker clears reduced caches on its next basic request, when the workspace or language changes, or after about 30 seconds without a detail request. No plugin setting preserves the choice. Disabling the plugin stops its worker. Existing Orca and provider records remain under their own retention policies.

## Local data sources · 本地数据来源

| Location | Use / 用途 |
| --- | --- |
| Windows `%APPDATA%/Orca` · macOS `~/Library/Application Support/Orca` · Linux `$XDG_CONFIG_HOME/Orca` or `~/.config/Orca` | Orca desktop data root / Orca 桌面版数据目录 |
| `orca-profile-index.json`, `profiles/<profile>/profile-state.db` | Active tab / 当前标签页 |
| `agent-session-domain.db`, `orchestration.db` | Chat turns, tools, assignments, linked tasks / 会话、工具、分派和关联任务 |
| `codex-runtime-home/home/sessions` under the Orca root, `$CODEX_HOME/sessions`, `~/.codex/sessions` | Matching Codex JSONL session / 标识匹配的 Codex 记录 |
| `$CLAUDE_CONFIG_DIR/projects`, `~/.claude/projects` | Matching Claude project, session and child JSONL / 项目、会话和子任务标识匹配的 Claude 记录 |

SQLite is opened read-only with query-only mode. Logged sessions are matched by identifier, never by searching for a keyword. Missing data can yield incomplete results. Explicit network paths are rejected. The OS may still present a mounted or synchronized drive as a local directory. Only enable details on storage you trust.

## 简体中文

协作织流不提供服务器、统计、广告或独立更新服务。发布版代码不联网，不运行外部命令，不调用模型，也不自行创建数据文件。安装与更新由 Orca 管理。

**安装权限。** 插件向 Orca 请求 `workspace:read` 和 `agent:read`，可获得工作区与项目资料、路径、终端标识、代理状态及已有的任务信息。后台进程采用 `trusted-worker`，以系统用户身份运行。这两项 API 权限不构成文件系统沙箱，安装前请核对发布者和代码。

**基础模式。** 面板可见时，通过 Orca 查询当前工作区和代理列表。标题与任务名可能已包含私人信息。此模式不打开会话文件或数据库。

**本地详情。** 点击「查看本地记录」并选择「允许读取」后，插件通过工作区列表核对当前工作区。列表可能包含其他工作区的名称和路径。远程、未知或不能唯一确认的工作区会跳过本地文件。上表所列文件可包含输入、回复、工具参数与输出、内部记录、分派回执和其他会话。插件仅提取所选工作区的会话标题、最近任务和关联步骤等有限信息。命令仅作为文本解析。

**屏幕隐私。** 面板可能显示文本片段、文件名、时间和任务描述。插件会过滤常见凭据格式，跳过原始推理块和原始工具输出。过滤不能保证隐藏所有敏感内容。共享屏幕或发布截图前请检查面板。插件不会把记录发给其他 AI，也不另建索引。

**停止读取。** 返回基础模式、离开工作区、隐藏或关闭面板都会重置授权。后台会在下次收到基础模式请求、切换工作区或语言时清空摘要缓存。约 30 秒没有详情请求也会清空缓存。停用插件会停止后台进程。原始记录仍由 Orca 和相应 AI 客户端管理。

数据库以只读模式打开，日志靠会话标识关联。记录缺失可能导致部分信息不可见。显式网络路径会被跳过，但操作系统可能将网络挂载或同步目录呈现为本地路径。请仅在可信存储环境中启用详情。
