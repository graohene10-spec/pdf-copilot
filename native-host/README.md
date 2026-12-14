# Windows helpers for 开智

The desktop reader ships with `native-host/PdfCopilotHost.exe` in both the installer and the portable package. Keep the portable app and its `native-host` folder together. The reader starts the helper on demand and manages its lifetime. The helper uses .NET Framework 4.x and needs no separate service, SDK or Node.js runtime on the user's machine.

Install and sign in to the CLI for the engine you want to use. Codex uses the existing CLI login. If `account/read` returns no account, run `codex login` with the same Windows user and executable that the helper selected. An open Codex desktop chat alone does not establish that the CLI can reuse that login. Antigravity uses its own `agy.exe` and login.

## Build and executable selection

Run `npm run build:host` from the repository root on Windows. The script compiles `bin/PdfCopilotHost.exe` and `bin/KaizhiPdfHost.exe` separately with the .NET Framework compiler and runs each with `--self-test`. Only `Frames.cs` is shared. Desktop asset preparation copies `native-host/bin/PdfCopilotHost.exe` into `desktop/src-tauri/resources/`. The reader looks first in its bundled `native-host` directory and falls back to that resources directory during development.

By default the helper discovers each CLI independently.

- For Codex it checks packaged Codex engines, common installation directories and `PATH`. It probes up to five candidates and prefers the newest recognized version.
- For Antigravity it looks for `agy.exe` on the process, user and machine paths, then in common per-user installation directories.

To override either choice, put an optional UTF-8 `host-config.json` beside the **running copy** of `PdfCopilotHost.exe`. Use absolute Windows executable paths. Omit either key to keep automatic discovery for that engine. Reconnect the helper after changing the file.

```json
{
  "codexPath": "C:\\Tools\\Codex\\codex.exe",
  "antigravityPath": "C:\\Tools\\AntigravityCLI\\agy.exe"
}
```

**Codex CLI 0.159.2 or newer** is the verified baseline. The helper compares the numeric part of versions such as `0.159.2-alpha.1` and `0.160.0+build.7` and still verifies permissions and ephemeral threads at runtime. The 0.149.1 schema lacked the verified `thread/unsubscribe` lifecycle. Check the path and version reported by the reader before updating a CLI, since another terminal may resolve a different executable.

## Browser PDF host

`KaizhiPdfHost.exe` is built from `browser/*.cs` and `Frames.cs`. It has no assistant commands or CLI configuration. The native messaging manifest `browser/com.phydog.reading.pdf.json` uses a relative executable path and must sit beside the host. Building the helpers does not register the manifest.

Chrome and Edge pass the exact extension origin from the manifest, optionally followed by `--parent-window=<digits>`. Each connection uses one UUID and the framing described below. All messages carry `v: 1`, `id` and `type`. A `ping` checks that the reader executable exists and returns `pong` without writing any files.

- `begin {name}` creates a new UUID directory beneath `%LOCALAPPDATA%\com.phydog.reading\browser-inbox` and returns `ready`. The sanitized name is display metadata only.
- `chunk {seq,data}` carries up to 192 KiB of PDF bytes in Base64. Wait for `ack {seq}` after each write. Sequences start at zero. The receiver checks the initial `%PDF-` across chunks and limits the file to 256 MiB.
- `end {count,bytes}` verifies both totals, renames `body.part` to `body.pdf` and publishes `request.json` with only `v`, `id` and `name`. The host starts `..\OpenIntelligence.exe --browser-pdf <uuid>` directly from its installation layout.
- Only a matching `result.json` with `ok: true` within 30 seconds yields `opened` and keeps the directory. A negative or missing receipt yields `failed`. Failed, cancelled and disconnected transfers release their files.

## Desktop protocol

The Tauri bridge starts the helper **without arguments**. Each frame on stdin and stdout contains a four-byte unsigned little-endian byte count followed by UTF-8 JSON. Input is limited to 12 MiB before allocation. Each output frame must be smaller than 1 MiB. Invalid framing, truncated input or malformed JSON closes the connection. An invalid request in a well-formed object receives an error.

The default engine is Codex. Set `engine` to `"codex"` or `"antigravity"` for status, models, warm-up or chat. The desktop bridge allows these request shapes.

```js
{ id, type: 'status', engine }
{ id, type: 'models', engine }
{ id, type: 'warm', engine, model }
{ id, type: 'chat', engine, model, effort, text,
  history: [{ role: 'user' | 'assistant', content: 'text' }],
  images: ['data:image/png;base64,...'] }
{ id, type: 'tool-result', targetId: 'running-chat-id', callId,
  text: 'JSON evidence', images: ['data:image/jpeg;base64,...'] }
{ id, type: 'cancel', targetId: 'running-chat-id' }
```

Metadata, warm-up, tool results and cancellation return `{ id, ok: true, result }` or `{ id, ok: false, error }`. A successful `warm` returns an empty object without submitting a prompt. Codex prepares a thread for the requested model and options. Antigravity prepares its metadata session.

Each connection handles one active chat. The helper streams `{ id, event: 'delta', text }` and optional `reasoning` summaries, then sends `done` with timing data or `error` with an explanation. A cancellation request has its own `result.cancelled` acknowledgement. A cancelled Codex chat ends with `done`. Antigravity reports cancellation with `event: 'error', cancelled: true`.

Chat input allows 512,000 characters of current text and up to 40 history messages totalling 512,000 characters. A frame can include up to 14 inline base64 PNG, JPEG or WebP images. Data URLs are limited to 4 MiB each and 8 MiB combined. Remote URLs and local image paths are rejected.

### Status and diagnostics

Codex `status.result` has exactly five fields. A diagnosable failure still returns `ok: true`.

| Field | Meaning |
| --- | --- |
| `path` | Selected executable path, or an empty string if none was found. |
| `version` | Recognized `codex --version` output, or `null` if unavailable or unrecognized. |
| `compatible` | `true` for a supported version, `false` for an older version, `null` if the version check failed or was inconclusive. |
| `loggedIn` | `true` when an account is present, `false` only when a successful check found no account, `null` when the check could not run or failed. |
| `diagnostic` | A safe explanation of a failed check, or `null` on success. |

The helper skips app-server startup for old or unknown Codex versions. Antigravity has a separate status shape, `{ installed, version, loggedIn, path }`. Model entries include the callable ID, name, effort choices and vision support. Codex also reports speed tiers. Keep executable paths in local diagnostics and out of model prompts. Codex status omits account identifiers, raw upstream errors and credentials.

### Document tools

For Codex, `warm` and `chat` accept `pdfTools` and `pdfVision`. A document chat can also supply `pdfLimits`. Quick explanations use `quickExplain` without PDF tools. Antigravity uses the reader's local retrieval plan and can resume a chat using `session: { key, base, next }`.

Codex can request only `pdf_info`, `pdf_search`, `pdf_read` and, with vision enabled, `pdf_view`. The helper emits `{ id: chatId, event: 'tool', callId, tool, arguments }`. The reader checks the active document and returns in-memory evidence via `tool-result`. Each single-use token belongs to one chat, thread and turn. Pending calls time out after 45 seconds without blocking stdout. Cancellation and disconnection release them.

The reader accounts for the initial evidence before forwarding remaining budgets. The defaults are `{ calls: 12, images: 5, characters: 24000 }`. The helper accepts 0–60 calls, 0–10 images and 1,000–120,000 body characters. It rejects unknown or invalid fields. Encoded tool text has a budget including metadata capped at 3 × 1024² characters. Combined image strings are limited to 768,000 characters times the allowed image count.

If Codex rejects dynamic tool registration as unsupported before inference, `PDF_TOOLS_UNAVAILABLE` tells the reader to request a bounded JSON reading plan and retrieve evidence locally. Authentication, permission and network failures do not trigger this fallback.

## Isolation and data lifetime

Both engines run in child processes managed by Windows job objects. Closing the client connection tears down the processes. Antigravity runs `agy acp` in a dedicated sandboxed workspace with a reader agent, a deny-tool hook and no MCP servers. The helper records session IDs for cleanup and can reuse matching idle sessions for up to 15 minutes. Antigravity may write its own session data.

Each Codex chat uses a fresh `ephemeral: true` thread, which may have been prepared by `warm`. The reader supplies previous text as quoted context. The helper does not retain images across turns. It verifies the ephemeral flag before inference and unsubscribes after the turn with `thread_unload_delay_secs=0`.

Both `thread/start` and `turn/start` send `environments: []`. In the verified protocol this disables access to executor environments. This is necessary because Codex 0.159.2 does **not** have a universal `toolsDisabled` field and the model catalog can still advertise `apply_patch`. The apply-patch handler resolves an executor environment before touching its filesystem. An empty environment list cannot supply one. As additional controls, the helper disables shell/code mode, plugins/apps, hooks, browsing/computer use, local image viewing, workspace dependencies, image generation, multi-agent features, tool suggestions, goals/worktrees, memories, web search, project instructions, and notifications. It disables every inherited MCP/plugin entry explicitly and applies a read-only sandbox with network access off. Only allowlisted dynamic PDF tool calls for the active chat are forwarded. Other server-initiated action/approval/credential requests are refused. Unexpected tool-item notifications stop the child process. Notification rejection is defense in depth. It is not claimed to be a general pre-execution permission boundary.

PDF tool mode enables `code_mode_host` as the communication transport for direct dynamic tools. `code_mode`, shell tools and executor environments stay disabled. Real Codex 0.160.0 successfully read synthetic page evidence and returned its citation using this configuration. Tool registration alone had succeeded with the host disabled but execution had failed. No personal PDF was sent. The dynamic tool surface is experimental and remains subject to version changes.

The Codex client uses an empty private temporary working directory and preserves the existing `CODEX_HOME` for Codex-owned authentication. Project instruction discovery is disabled. It does not write image files, chat logs, or prompts. Telemetry prompt/response logging and exporters are disabled. Subprocess diagnostics are drained without forwarding or writing them. Runtime memory, Windows paging/crash dumps, desktop storage, and the model provider's retention policies remain outside a literal “no byte can ever reach disk” guarantee.

### Codex protocol references

- [App-server protocol and initialization](https://learn.chatgpt.com/docs/app-server)
- [Codex tool registration](https://github.com/openai/codex/blob/main/codex-rs/core/src/tools/spec_plan.rs)
- [Apply-patch environment resolution](https://github.com/openai/codex/blob/main/codex-rs/core/src/tools/handlers/apply_patch.rs)
- The installed CLI-generated `ThreadStartParams`, `TurnStartParams`, model/account, and unsubscribe schemas were also checked against version 0.159.2 during development. The generated research schemas are not shipped.

## Offline tests

From the repository root on Windows, build first so the fixture suites run. They skip on other platforms or if the executable is missing.

```powershell
npm run build:host
npm test
```

The desktop suites check startup, framing, UTF-8, diagnostics, images, isolation, cancellation, process cleanup, PDF tool results and Antigravity notices. The fixture entry points `--test-server`, `--fake-app-server` and `--fake-agy` are command-line only. The browser host suite compiles a separate test entry point and a stand-in reader in a temporary directory. It checks the origin, transfer limits, file hash, cancellation, disconnects and receipts without opening the installed reader or its inbox. No accounts are needed.

## Optional checks with an installed CLI

The following manual Codex checks use the local installation and do not start inference. The metadata test is opt-in. The two handshake checks create and unsubscribe from ephemeral threads.

```powershell
$env:PDF_COPILOT_REAL_CODEX_SMOKE = '1'
node --test --test-name-pattern='installed Codex metadata smoke' tests/native-host.test.mjs
Remove-Item Env:PDF_COPILOT_REAL_CODEX_SMOKE
native-host\bin\PdfCopilotHost.exe --verify-isolation
native-host\bin\PdfCopilotHost.exe --verify-document-tools
```

For a separate **real inference** check, `node scripts/context-native-smoke.mjs` sends synthetic document evidence using a logged-in account and consumes quota.
