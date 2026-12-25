# Agent Weave · 协作织流

[简体中文](README.zh-CN.md) · [Quick install](#install-directly-from-a-git-url) · [Privacy and access](PRIVACY.md) · [Changes](CHANGELOG.md) · [GitHub](https://github.com/Pariston-Hill/orca-agent-weave)

**Watch your AI agents branch, work, and merge.**

Agent Weave follows a task live in Orca’s right sidebar. When the lead agent delegates work, a colored branch shows the receiving agent’s icon and a short task description. Parallel branches glow while the agents work, then curve back to the parent as results arrive. Select any node to inspect its recorded steps, status and timing.

![Agent Weave in the Orca sidebar with a completed Gemini task and Claude still working](assets/cover.png)

## Install Agent Weave v1.1.0

Requires **Orca 1.4.318 or later**. The plugin ID is `agent-weave`.

### Install directly from a Git URL

1. Open **Settings → Plugins** in Orca and turn on plugins if needed.
2. Choose **Add plugin → From a Git URL…** and paste the following address.

   ```text
   https://github.com/Pariston-Hill/orca-agent-weave#v1.1.0
   ```

3. Choose **Continue**. Check that the version is `v1.1.0` and the commit starts with `4a20b87`, then choose **Install**.
4. The plugin runs a worker with full access to your computer. Review the [permissions](PRIVACY.md) and approve only if you trust the publisher and source. Under **Installed**, turn on **Agent Weave · 协作织流**.

### Community catalog

1. Open **Settings → Plugins** and enable plugins if needed.
2. If the community source is missing, add `https://github.com/stablyai/orca-community-plugins.git` and set the branch to `main`.
3. Refresh the catalog and search for **Agent Weave · 协作织流**. If listed, choose **Install**. If Orca asks for **Full Access**, review the publisher, code and [permissions](PRIVACY.md) before granting it. The plugin runs as a trusted worker under your OS account.

### Local install

If the catalog does not list Agent Weave, download or clone [Pariston-Hill/orca-agent-weave](https://github.com/Pariston-Hill/orca-agent-weave). Review the source, then run `orca plugin install . --json` from the repository root. Review any access prompt for the version you are installing. No build or dependency installation is required. Substitute your Orca CLI name if needed, usually `orca-ide` on Linux.

## Follow a task

1. Select the branch icon in the right sidebar to open **Agent Weave**. Start a task in Orca. Basic mode shows the agent states and titles Orca reports for the focused workspace.
2. For recorded handoffs and individual steps, select **Use local history → Allow access** in a local workspace. This choice is separate from installation permissions.
3. The panel follows the active chat when Orca provides enough information. Otherwise it shows recent activity. Use the session picker to choose a conversation or an earlier turn.
4. Choose **Back to basic** to stop reading local records. Switching workspaces, hiding or closing the panel resets access. Use **中文** or **EN** to change languages.

![Sample screens for local access, parallel assignments and an expanded result](assets/tour-en.png)

*The images show the real panel rendered with fictional tasks. No real conversation is included.*

## What you can see

| Source | Available information |
| --- | --- |
| Orca workspace and agent APIs, enabled by default | Current agent states and available titles. A generic agent label may appear if the provider is unknown. |
| Local Orca records, with consent | Open chats, up to 12 turns per selected session including the current one, explicit subagents, supported command handoffs and recorded returns. |
| Linked Codex and Claude transcripts, with consent | Additional recorded steps and parent-child links when local session identifiers match. |
| Remote or ambiguous workspace | API status only. Local records are skipped. |

A single agent produces a single line. Two agents running at the same time do not by themselves establish a handoff. A launch receipt may remain **Unknown** until an actual result is recorded. A completed command indicates that its process ended successfully. It does not verify the quality of the answer.

The panel refreshes about every two seconds while visible. English and Simplified Chinese are built in. It follows the system's reduced motion setting.

Icons follow the agent on each node. The main line, handoff and return show the parent agent. Each branch shows its own agent. Icons load offline and unknown agents use a robot symbol. See [icon credits](THIRD_PARTY_NOTICES.md).

## Access and compatibility

This is a **trusted worker**. Orca can run it with your OS user's privileges. It requests `workspace:read` and `agent:read`. Optional history uses direct, read-only file access in addition to those APIs. Review [the exact data sources and limits](PRIVACY.md) before enabling it. Agent Weave makes no network requests, runs no commands and never starts an AI task.

Windows is the live-record test platform. macOS and Linux have platform-specific paths and fixture coverage. Native desktop behavior on those two systems remains unverified. The optional adapters depend on local record formats that can change between Orca and agent releases. Missing, locked or incompatible data can leave a partial timeline. See [testing and troubleshooting](CONTRIBUTING.md).

## License

[MIT](LICENSE). Independent community project by Pariston-Hill. Product names identify integrations. The respective vendors do not sponsor or endorse this plugin.
