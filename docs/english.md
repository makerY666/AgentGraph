<p align="center">
  <img src="../plugins/agentgraph/assets/icon.svg" width="64" height="64" alt="">
</p>
<h1 align="center">AgentGraph</h1>
<p align="center"><strong>Track delivery in Codex, Antigravity and DeepSeek Harness</strong></p>
<p align="center">
  <a href="../README.md">简体中文</a> · <strong>English</strong> · <a href="japanese.md">日本語</a>
</p>
<p align="center">
  <a href="https://makery666.github.io/AgentGraph/?lang=en#demo">Live demo</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="https://github.com/makerY666/AgentGraph/releases/latest">Downloads</a> ·
  <a href="../VALIDATION.md">Test coverage</a> ·
  <a href="../LICENSE">MIT</a>
</p>

**The next session starts with 28 of 64 deliverables complete. Where should it pick up?** Two work packages show 2/4. Expand the branches and you’ll see that calibration can continue, while replay needs timestamps from two stations. Forecast evaluation depends on both.

AgentGraph keeps the target, acceptance criteria, blockers and next steps together in a local task tree. Open a task by ID across conversations within the same host. Each host has its own store.

[![Expand the replay branch, inspect the handoff and follow both dependencies until evaluation unlocks](images/handoff-en.gif)](https://makery666.github.io/AgentGraph/?lang=en#demo)

*Recorded in the plugin with a fictional project. The UI is in Chinese with English captions.*

[Task tree](#task-tree) · [Dependency graph](#dependency-graph) · [Codex CLI](#codex-cli)

**Project acceptance is a separate decision.** Once all tasks are marked done, open the project and select 核对交付 to record an independent test result or a manual check. A failure can reopen a specific leaf and put dependent work on hold. Editing task records after acceptance calls for another review. Git activity alone does not change this decision. The dashboard does not run external tests.

## What survives a handoff?

**95.1% fewer input tokens for GPT-6.2 Sol across 64 scheduling decisions.** With full 120–2,400-job tables, Sol used 807,658 input tokens and returned 62 correct dispatch lists. Filtering to ready tasks in AgentGraph and attaching their resource needs in the test driver took 39,655 input tokens with 63 correct lists. The test assumes an existing graph and excludes setup, upkeep and host overhead.

We combined public PSPLIB and WfCommons dependencies into four graphs of 343–550 jobs. Each ran for 48 handoffs with simulated retests, revoked evidence and changing prerequisites. The model returned its edits and its own release list in one response. AgentGraph checked those same edits locally. A single wrong ID among the 24 requested jobs failed the round.

| Exact rounds | Model calculation | AgentGraph preview |
| --- | ---: | ---: |
| GPT-6.2 Sol | 190/192 | 192/192 |
| GPT-6 Luna | 78/192 | 191/192 |
| HY4 Flash (thinking off) | 17/192 | 169/192 |

In DeepSeek Harness, DeepSeek V4.1 Flash via OpenCode Go got 1 of 32 release lists exactly right. The test driver applied the edits from those same answers through the installed plugin. The preview got 23 right. This measures dependency checking under forced tool use. Nine lists still contained errors.

Sol already performed well. In a separate 8-round test, DeepSeek V4.1 Flash scored 118/120 and 120/120 respectively after retries. Missing records can still propagate. On a 310-job workflow Luna omitted job 289. If you have an independent count, pass `expectedCount` to catch incomplete batches. These adapted tests measure specific decisions. They do not establish end-to-end coding gains. [Scoring, retries and offline replay](../VALIDATION.md) (Chinese).

## Review the right change

Open the repository review in a project. Mark a README typo as unrelated and an earlier code change stays pending. Undo the mark without changing any task’s timestamp, evidence or delivery count. If a runbook referenced in a task changes, open the linked task to decide whether the evidence still holds.

Record exact repository-relative paths in `files`, `acceptance` or `evidence`. Matching paths suggest a review. Unknown changes get a project-level cue. The plugin does not interpret document contents.

## Quick start

Choose one host. Download the package below and verify it against its matching `.sha256` file on the [release page](https://github.com/makerY666/AgentGraph/releases/latest). Each package includes the built interface. Each host keeps a separate local graph, even for the same workspace.

| Host | Download | Where to open it |
| :--- | :--- | :--- |
| Codex Desktop | [Portable archive](https://github.com/makerY666/AgentGraph/releases/latest/download/AgentGraph-Codex.tar.gz) | Open the pinned dashboard conversation and choose a project. |
| Codex CLI | [Install from GitHub](#codex-cli) | Use `$agentgraph:progress` in your project. |
| Antigravity 2.34+ | [Plugin archive](https://github.com/makerY666/AgentGraph/releases/latest/download/AgentGraph-Antigravity.tar.gz) | Open the side panel or expand a progress card in chat. |
| DeepSeek Harness 0.3 | [Plugin bundle](https://github.com/makerY666/AgentGraph/releases/latest/download/AgentGraph-DeepSeek.tgz) | Use the sidebar or click below the composer in an existing project chat. |

<details>
<summary><strong>Codex · Install and pin the dashboard</strong></summary>

With Git, Node.js 24+ and a plugin-capable Codex CLI, run the following commands.

```sh
codex plugin marketplace add makerY666/AgentGraph
codex plugin add agentgraph@agentgraph-local
```

Alternatively, extract the portable archive including the hidden `.agents` folder, run `node install.mjs` at the root and keep the folder in place. Use only one installation method.

In Codex Desktop, ask once to “Create and pin the AgentGraph project dashboard.” Use the link in that conversation to reopen the panel. Pinning requires the desktop conversation tools.

</details>

<details>
<summary><strong>Antigravity · Install the desktop plugin</strong></summary>

Extract the archive. With Node.js 24+, run `node install.mjs` in the folder containing `plugin.json`. Restart the plugin MCP server if needed. The side panel stays visible as you scroll. Cards move with chat messages. The CLI and IDE offer text tools only.

</details>

<details>
<summary><strong>DeepSeek Harness · Desktop and Web</strong></summary>

Open **Plugins → Add plugin → Install third-party plugin** in the desktop app. Paste the full local path to the downloaded `.tgz` file, install and enable it. If version 1.5.3 showed an empty object, remove the old plugin before installing 1.5.6. Blank drafts may have no progress indicator.

For the separate Web profile, run this command in your downloads folder.

```sh
dsh plugin --profile web add ./AgentGraph-DeepSeek.tgz
```

For headless sessions, run `dsh plugin --profile headless add ./AgentGraph-DeepSeek.tgz`. If an upgrade reuses a cached package, give the verified archive a versioned filename and install from the new path.

</details>

### Codex CLI

Use the same Codex plugin in the terminal and on desktop. With Node.js 24+, Git and a plugin-capable CLI, install once per Codex profile.

```sh
codex plugin marketplace add makerY666/AgentGraph
codex plugin add agentgraph@agentgraph-local
```

Start Codex in the project. Choose **agentgraph:progress** from [the skills list](https://learn.chatgpt.com/docs/build-skills) using `/skills` or the dollar key. Send the skill alone for a summary, or add a task ID to inspect its blockers and acceptance criteria.

```text
$agentgraph:progress B4
```

In the example below, this reports **28/64** delivered. B4 needs both B2 (calibration in progress) and B3 (replay blocked). The skill uses one Codex turn to read a local snapshot through MCP. It leaves the graph unchanged and opens no window. Use version 1.5.5 or later and start a fresh session after upgrading.

### Create your first graph

Send this to your assistant in a project conversation, or add tasks directly in the panel.

```text
Use AgentGraph to map the project plan. Reuse existing task IDs. Identify work that can run in parallel and tasks that must wait. Record test evidence, blockers and next steps at each milestone.
```

On DeepSeek Harness, the `agentgraph` tool description prompts the assistant to read progress proactively for substantial multi-step work. When the workspace has no tasks yet, it also prompts the assistant to build a concise task tree from the goal you explicitly state. That guidance is not proof that a model acted, and the plugin does not infer tasks from directory or file names.

The DSH integration stays **lightweight and follows only work that is actually running**; the assistant does not have to call `agentgraph` first:

- Only top-level sessions with an open turn are monitored. Historical sessions that the Host merely has loaded stay out of AgentGraph. The session title becomes the root task: an open turn is active; DSH must report a completed turn and every current plan item must be complete before the root becomes done. A completed turn with an unfinished plan is paused; errors and output ceilings are blocked, and interruption is paused. A terminal root is not refreshed again; a new turn reopens it automatically.
- Only the **current** DSH native `todo_write` plan is kept. Each item is a child of that root: `pending → todo`, `in_progress → active`, `completed → done`. When a new plan replaces it, automatic tasks omitted from that plan are removed from the graph together with their monitor records, so old plans and cancelled clutter do not accumulate. Items edited, deleted, or referenced by another manual task are preserved instead of being removed.
- Evidence on automatically completed items says it is DSH model-reported plan/execution status, not independent acceptance. AgentGraph acceptance still needs a separate decision. On the first live scan, untouched automatic records left by earlier broad-mirror builds are cleaned up; manually edited tasks are retained as user-owned tasks.
- The bridge only reads committed DSH title, turn-boundary and native `todo_write` events. It does not inspect files or tool arguments to guess tasks, and never writes back to DSH. Subagent sessions are not mirrored separately. When a session leaves the live process, its root and unfinished mirrored items pause while completed history remains.

## Trace a blocked delivery

In the [interactive demo](https://makery666.github.io/AgentGraph/?lang=en#demo), click **Simulate commit**. The count stays at **1/4**. Calibrate the tide stations first, then open forecast evaluation. It still needs a historical replay because two stations lack timestamps. Restore them to unlock evaluation.

The three screenshots show the same fictional project in the plugin’s Chinese interface. The full graph has **4 phases, 16 work packages and 64 deliverables**. The interactive demo isolates four tasks from this example.

![The delivery map across four phases](images/coast.png)

### Task tree

Use **+ / −** on a graph node or the arrow beside a tree row to expand one branch at a time. Keyboard users can focus a toggle with Tab and press Enter or Space.

Calibration and replay both show **2/4**. Expand them and the difference becomes clear. The modeling team can continue calibration, while the data team needs missing timestamps from two stations. Selecting B3-3 reveals who owns it, the ten stations already checked and the exact criteria for the next run.

![Two equally complete work packages with different blockers and a selected task's acceptance criteria](images/tasks.png)

### Dependency graph

Follow the two arrows into B4. Even if calibration finishes today, the replay still blocks forecast evaluation, cross-platform integration and the load test. Subscription notifications have a separate prerequisite, so the team can schedule them independently.

![Calibration and historical replay converge on evaluation before integration and load testing](images/dependencies.png)

### Read the counts

- **Counting.** Each active or completed leaf deliverable counts once. Parent phases, cancelled tasks and archived planning work stay out of the total.
- **Evidence.** Open a completed task to inspect the recorded test result or commit. You decide whether the evidence meets the acceptance criteria.
- **Conflicting edits.** A stale edit cannot overwrite a newer version. Inspect the history or reopen a task when needed.

## Updates and privacy

The dashboard checks for task writes about every two seconds. Activity review covers up to 100 recent commits and modification times for up to 80 tracked changes. Linked activity is compared with each referenced task. Unmatched activity uses the latest project task update. Scans can miss changes. No commit closes a task.

The default read returns a compact handoff. Use `view: "handoff"` for a page of dependencies or `view: "check"` with candidate leaf IDs for a read-only preview. The preview cannot validate test results or accept work.

Long sessions can lose track of a checkpoint after a handoff. Review the optional [Codex hooks](https://learn.chatgpt.com/docs/hooks) to enable reminders during tool use. After about 150 seconds without a checkpoint, the plugin can prompt that session to report progress. Child updates count separately. Delivery depends on the host and the assistant. No scheduled model calls are added. If an older conversation has neither the tools nor the hooks, reopen it or record a checkpoint manually.

Closing a panel hides it. Disable the entire plugin in the host’s plugin manager to stop updates. Re-enabling restores your records. DeepSeek Harness lists the plugin as `dsh-agentgraph`.

Local SQLite files and exports contain plaintext. Model-visible tool results follow the host’s data handling rules. Keep secrets out of the graph.

[Report an issue](https://github.com/makerY666/AgentGraph/issues) · [Report a sensitive problem privately](../SECURITY.md) · [MIT license](../LICENSE)