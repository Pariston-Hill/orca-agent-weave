# Agent Weave · 协作织流

[简体中文](README.zh-CN.md) · [Install this build](#local-install) · [Privacy and access](PRIVACY.md) · [Changes](CHANGELOG.md) · [GitHub](https://github.com/Pariston-Hill/orca-agent-weave)

**Watch your AI agents branch, work, and merge.**

Agent Weave follows a task live in Orca’s right sidebar. When the lead agent delegates work, a colored branch shows the receiving agent’s icon and a short task description. Parallel branches glow while the agents work, then curve back to the parent as results arrive. Select any node to inspect its recorded steps, status and timing.

![Agent Weave in the Orca sidebar with a completed Gemini task and Claude still working](assets/cover.png)

**New in 1.1.11.** Choose **Follow chat → Allow access** to see each visible chat on its own timeline. For requests in Chinese, Agent Weave can show a Chinese summary as soon as the subagent starts, even when the model supplies only a role or code name.

## Install Agent Weave

**Version 1.1.11** · [Download the plugin](https://github.com/Pariston-Hill/orca-agent-weave/releases/download/v1.1.11/orca-agent-weave-v1.1.11.zip) · [Release notes](CHANGELOG.md)

Requires **Orca 1.4.318 or later**. The plugin ID is `agent-weave`.

### Install directly from a Git URL

1. Open **Settings → Plugins** in Orca and turn on plugins if needed.
2. Choose **Add plugin → From a Git URL…** and paste the following address.

   ```text
   https://github.com/Pariston-Hill/orca-agent-weave#v1.1.11
   ```

3. Choose **Continue**. Check that the version is `v1.1.11`, then choose **Install**.
4. The plugin runs a worker with full access to your computer. Review the [permissions](PRIVACY.md) and approve only if you trust the publisher and source. Under **Installed**, turn on **Agent Weave · 协作织流**.

### Community catalog

1. Open **Settings → Plugins** and enable plugins if needed.
2. If the community source is missing, add `https://github.com/stablyai/orca-community-plugins.git` and set the branch to `main`.
3. Refresh the catalog and search for **Agent Weave · 协作织流**. Choose **Install** or **Update**. New tags appear automatically after the next catalog sync. If you need this version sooner, use the Git URL above. If Orca asks for **Full Access**, review the publisher, code and [permissions](PRIVACY.md) before granting it. The plugin runs as a trusted worker under your OS account.

### Local install

Extract the 1.1.11 archive. Review the source, then run `orca plugin install . --json` from the directory containing `orca-plugin.json`. Review any access prompt for the version you are installing. No build or dependency installation is required. Substitute your Orca CLI name if needed, usually `orca-ide` on Linux.

## Follow a task

Open **Agent Weave** from the branch icon in Orca’s right sidebar. Use **中文** or **EN** to switch languages.

- **Basic** is the default. It shows the states and titles Orca reports for the workspace. The session picker and Auto-follow are available here.
- **Follow chat → Allow access** reads the current request and assignments for visible local chats. The timeline follows the selected tab. Split views have independent timelines. New requests extend the same line across model changes. Scrolling up pauses automatic scrolling until you return to the bottom. Choose **Show steps → Allow access** separately for steps and replies from the current turn.
- **Use local history → Allow access** lets you pick a session or earlier turn and inspect linked local records. This is a separate choice from Follow chat.

Choose **Back to basic** to stop local conversation access. Switching workspaces, hiding or closing the panel also resets access. See [privacy and access](PRIVACY.md) for the data each mode uses.

### How subagents get a description in Follow chat

You can ask a subagent to double-check a result without giving it a name. Agent Weave uses the recipient ID to match the subagent to its assignment. If only a role or code name is available, the plugin can infer a description locally from the current request. This summary may be imprecise and can change when the assignment arrives. Missing or filtered information may leave only a status or role.

![Sample screens for local access, parallel assignments and an expanded result](assets/tour-en.png)

*The images show the real panel rendered with fictional tasks. No real conversation is included.*

## Read the branches

![Offline example showing native subagents at work and returning to their parent](assets/subagents-en.png)

- **Regular branches** show handoffs between agents. A command that starts another instance of the same AI keeps the regular line width.
- **Thin branches** show native subagents. Each one starts at its parent and carries an AI icon, a number, a short task description and a status. Parallel subagents have separate branches. If a subagent delegates again, the next branch starts there.
- **A soft glow** marks work in progress. Each completed branch curves back to its own parent. Failed and cancelled tasks keep their status at the return point.

Agent Weave looks for explicit parent-child records, including Orca subagent blocks, Codex `spawn_agent` events and Claude `Task` or `Agent` calls. Matching agent names or start times alone cannot establish a relationship.

### How branches appear and return

Each new curve grows from its parent. When the line reaches the next node, its icon appears and the task text fades in. Parallel branches appear in staggered order. Nested branches grow from their own parents. Refreshing the panel leaves existing nodes in place without replaying their entrance.

The active line, node halo and status dot brighten and dim together every 1.6 seconds. When the task ends, the pulse stops and the branch returns to its parent. By default the panel respects the system’s reduced motion setting. Use the button beside Refresh to turn motion on or pause it. Closing the panel resets that choice.

## Follow a single agent in Basic mode

When one agent handles the task, the main line extends one node below its icon. The task title and status appear to the right. For example, asking “What remains to be done?” can put that question beside the new node. The node pulses while active, updates in place and stays visible after completion until the next independent task.

Auto-follow gives running branches priority. A newly identified independent task takes over the display from a finished workflow. You can still choose a session or flow in the picker.

Basic mode uses the status and task title Orca supplies. If Orca supplies only an agent name, the optional rule below lets Antigravity report a short title for the current task. The sidebar receives it only when Antigravity executes the rule. If no title is available, the plugin neither guesses the question nor searches conversation history.

### Install the optional Antigravity rule and skill on Windows

1. Extract the `weave-codex` folder from [weave-codex-v1.0.13.zip](https://github.com/Pariston-Hill/orca-agent-weave/releases/download/v1.1.10/weave-codex-v1.0.13.zip) to `~/.gemini/config/skills/weave-codex`. Include `SKILL.md`, `scripts/report.py` and `scripts/run.py`.
2. For automatic title reporting, place `rules/weave-codex.md` from the archive at `~/.gemini/config/rules/weave-codex.md`. If a rule of that name exists, compare the files and merge only the changes you need. Preserve your existing settings.

For ordinary tasks, Antigravity runs `scripts/report.py` with Python 3.14 from the workspace root. It reports one title of up to 72 characters without starting Codex or opening a window. A short question may appear verbatim. Keep sensitive information out of titles.

## Run Codex in the background from Antigravity

For Codex delegation, the skill uses `scripts/run.py` and per-user installations of Python 3.14 and Codex CLI. Include `scripts/run.py` when upgrading the skill so it recognizes more subagent result formats. The plugin itself never launches agents or manages tabs.

With the rule enabled, ask Antigravity to “Have Codex check the references, then prepare the figures. Show each phase separately.” You can also specify `/weave-codex` explicitly. The skill runs `codex exec --ephemeral --json` without opening an Orca worker tab. Choose Auto-follow in basic mode to watch the active curve, halo and status dot pulse together. Pausing motion keeps the glow static.

### Follow a multi-phase task

Use one random `--flow` and the same `--lead` for the entire instruction, including its final check. Give each call a distinct `--title` such as “Phase 2 · Check references” or “Phase 3 · Prepare figures”. Keep both labels short and free of sensitive information.

For multi-stage tasks, update the companion skill and rule together. Report the first lead title at the start. Pass the finished title with `--before` and report the final review with `report.py --resume <flow>` when it actually starts. Only matching completed calls can resume. For requested parallel work, optional ordered `--subtask` categories label observed direct launches. Planned labels and outcomes reported by Codex are marked separately. Native receipts take priority. A missing signal can leave a generic label or an unconfirmed return.

- Each finished phase curves back to Antigravity. As the next phase starts, the main line gently extends downward and a new branch opens. Earlier phases and their reported subagents stay in place.
- A thin subagent branch requires an explicit creation event. A child keeps its own reported outcome, including failure or cancellation.
- If the parent has a confirmed end but the child has no separate result, the line still returns to its parent. The label explains that the child ended with its parent and no individual result was reported. This does not establish success. A lost heartbeat alone cannot close a branch.
- The same rules apply to saved graphs from earlier versions. For example, two subagent branches return to Codex before the Codex branch returns to Antigravity.
- After the final return, the graph stays available in this workspace, even after reopening the sidebar. The next independent background instruction uses a new `--flow` and replaces the finished flow. Omitting `--flow` starts a new flow on every call. Concurrent work remains available while running. A new ordinary task can take over the display without deleting the saved background flow.

### What the sidebar can retain

The skill saves each finished phase even when the sidebar is closed. Ordinary Orca workers provide less information. In basic mode the sidebar can retain only stages it observed while open. Restoring them requires stable agent identifiers and an identifiable assignment or numbered phase. The panel infers a new task from changes in the reported status and labels, so it may group stages incorrectly. A phase change without a final status appears as **Switched**. The API cannot reconstruct subagents it never reported. Missing stages from earlier versions cannot be recovered.

The skill and plugin keep their graphs under `~/.agent-weave`.

- `rails-v1` keeps up to 128 reduced turns per chat in Follow chat mode. It stores short titles, agent identities, times, states and branch links. Expanded steps and replies are omitted.
- `task-v1` holds one current task node per workspace, including its title, time, state and opaque identifiers.
- `main-v1/<key>.json` holds the latest title, source, time and opaque identifiers from `report.py`. The file name uses a hash of the workspace path. Each new report replaces the previous one for that workspace.
- `status-v2` holds one basic-mode graph per workspace, including stage labels, agent names, times, states and opaque identifiers.
- `live-v1` holds temporary background status. `flows-v2` keeps finished phases, including brief titles, times, states, step categories and subagent links.

Titles can contain private information. Apart from task titles, the graphs exclude conversation text, command bodies, tool output and replies. If a write fails, some stages may be missing when you reopen the sidebar. To clear them across workspaces, wait for all background jobs to finish, disable the automatic reporting rule and plugin, then remove only the listed subfolders. This also affects any other edition using the same folders.

## How to show Codex under Antigravity

In basic mode, select **Antigravity** at the top. If Codex is the only other agent running a named task, a regular branch curves from Antigravity to Codex. The blue branch keeps glowing after Antigravity ends its turn. It curves back when the host reports that Codex has finished. A reused tab shows the current task first.

Auto-follow can rebuild this layout when you reopen the panel. With only two sessions, one finished and labeled only by its agent name and one running a named task, the running agent appears on the branch. Two active agents can also be grouped if exactly one has an assigned task. The basic API does not identify the sender. This grouping is a display choice and never counts as a native subagent call. Choose **Show separately** to undo it. If several agents are active and their IDs are stable, choose **Link as branch** beside the worker. Switching workspaces clears the selection.

In local history mode, your selection and the focused tab take priority. When no tab is identifiable, the panel follows the sender if a unique direct dispatch matches both current turns.

For example, when Antigravity runs `codex exec` directly, a recorded command can appear as a regular Codex branch. With Orca Orchestration, Orca may open a separate tab for a managed worker. The panel does not open or close worker tabs.

## What you can see

| Source | Available information |
| --- | --- |
| Orca workspace and agent APIs, enabled by default | Agent states, available titles and identifiable stages observed in basic mode. Unknown providers may have a generic label. |
| Optional Antigravity rule and Windows skill | The current task title, live background events and saved phase graphs for the matching local workspace, including reported subagents. |
| Follow chat, with consent | Current visible tabs and requests, subagent cards, dispatches and saved timeline summaries. Current steps and replies require separate consent. |
| Local history, with consent | Open chats, up to 12 turns per selected session including the current one, explicit subagents, supported command handoffs and recorded returns. |
| Linked Codex and Claude transcripts, with consent | Additional recorded steps and parent-child links when local session identifiers match. |
| Remote or ambiguous workspace | Only API-based status is available. The panel skips conversation records and skill data. |

A launch receipt alone cannot confirm an outcome. The panel waits for a child result or a confirmed end of the parent task. A completed command indicates that its process ended successfully. It does not verify the quality of the answer.

The visible panel refreshes automatically, with more frequent checks while following a chat. English and Simplified Chinese are built in. It follows the system's reduced motion setting.

Icons follow the agent on each node. The main line, handoff and return show the parent agent. Each branch shows its own agent. Icons load offline and unknown agents use a robot symbol. See [icon credits](THIRD_PARTY_NOTICES.md).

## Access and compatibility

This is a **trusted worker**. Orca can run it with your OS user's privileges. It requests `workspace:read` and `agent:read`. Basic mode saves the current task node and phase summaries locally. Follow chat and local history open their respective conversation sources read-only after consent. Review [the exact data sources and limits](PRIVACY.md) before enabling it. Agent Weave makes no network requests, runs no commands and never starts an AI task.

Earlier builds were tested with live records on Windows. The branch and subagent screenshots use offline fixtures. macOS and Linux have platform-specific paths and fixture coverage. Native desktop behavior on those two systems remains unverified. The optional adapters depend on local record formats that can change between Orca and agent releases. Missing, locked or incompatible data can leave a partial timeline. See [testing and troubleshooting](CONTRIBUTING.md).

## License

[MIT](LICENSE). Independent community project by Pariston-Hill. Product names identify integrations. The respective vendors do not sponsor or endorse this plugin.
