# Architecture

Fardesk has three parts: a daemon (`daemon/fardeskd`, TypeScript on Node), a Swift package shared by the app
and the command line tool (`packages/FardeskKit`), and the app itself (`apps/Fardesk`, SwiftUI for iOS 26 and
macOS 26). There is no server run by the project. The app talks to your daemons directly or through one of them
(the hub).

```text
 iPhone / Mac app  --- Tailscale (WireGuard), HTTP + WebSocket, bearer token --->  fardeskd (hub)
                                                                                      |
                                                              Tailscale               |   same machine
                                                        +-----------------------------+---------------+
                                                        v                                             v
                                                 fardeskd (peer)                          Claude Code sessions
                                                        |
                                                 Claude Code sessions
```

## Two kinds of sessions

| | Observed (started in a terminal) | Owned (started or taken over by the daemon) |
|---|---|---|
| How Fardesk finds it | Claude Code hooks and the session registry in `~/.claude/sessions` | the daemon started it |
| Live activity | the transcript file (JSONL) under `~/.claude/projects` | the Agent SDK message stream |
| Reply | typed into tmux or Ghostty | a real user message through the SDK |
| Approve or deny | the blocking `PermissionRequest` hook | the SDK permission callback |
| Interrupt, model, effort, slash commands | limited | yes |

"Take over" stops the terminal process and resumes the same session under the daemon. Only one process owns a
session at a time.

## The daemon

Modules under `daemon/fardeskd/src` (one responsibility each; the module boundaries and the HTTP API are
written down in [DAEMON.md](DAEMON.md)):

| Module | Job |
|---|---|
| `config`, `auth`, `pairing` | config file, tokens, password, device registry, one-time pairing codes |
| `server`, `contract` | HTTP and WebSocket routes; the zod schema that is the wire contract (JSON schema is generated from it) |
| `agents` | one folder per coding agent (`agents/claude`, `agents/codex`), each an `AgentAdapter`; the registry, the capability gate and the neutral runtime that starts them |
| `agents/claude` | everything that understands Claude Code: transcript lines, the session registry, hooks on a Unix socket (mode 0600), sessions started through the Agent SDK, terminals (tmux, Ghostty) |
| `sessions`, `feed` | the session store (one list over the sources of every agent, with the overlays the core owns), publishing, paging; helpers every agent shares |
| `permissions` | holds permission requests until a device answers |
| `hub` | proxies `/m/<machine>/...` to peers and merges their streams |
| `coordinator` | the one long chat with tools to read and steer all other chats, run in short pieces with one diary and a small memory: on the hub, or on a computer without a hub (on by default, with full tools, and it may answer permission requests; `coordinator.fullTools: false` and `coordinator.mayApprove: false` narrow it) |
| `standIn` | a member that takes the hub's place while the hub is away (off by default, `hub.standIns`) |
| `push` | optional Apple push; generic text by default |
| `attachments`, `folders` | files sent from the phone; folder search for "new session" |
| `audit`, `telemetry` | local audit log and local diagnostics; nothing leaves the machine |

Rules the code follows: no mutable module state, every outside dependency (paths, clock, sockets, child
processes) passed in, everything read from disk parsed with zod, errors are `FardeskError` with a contract
code, no mocks in tests (real temp folders, real sockets).

## Coding agents are plug-ins

The core (session store, feed, routes, hub, push, coordinator, app) never names a concrete agent. It works on a
normalised session model and on the capabilities an agent declares (`list`, `read`, `message`, `interrupt`, `start`,
...). A tracked test (`src/agents/coreNaming.test.ts`), an eslint rule (`no-restricted-imports`) and a Swift check
keep it that way.

How to add an agent (the full interface is `src/agents/types.ts`):

1. Make one folder `daemon/fardeskd/src/agents/<id>/` with an `AgentAdapter`: a descriptor (id, display name,
   capabilities, resume command, read only message), `createSource` (the read side: list, find, feed rows) and `create`
   (the runtime: the source plus whatever actions it supports).
2. Add one line to `AGENT_ADAPTERS` in `src/agents/registry.ts`.

The app needs no code: the name, the capabilities and the resume command reach it as data in `GET /v1/machine`
(`agents`) and in every session (`capabilities`). What an agent does not declare is refused with `unsupported` before
anything runs.

## The app and the Swift package

`FardeskModels` (wire types), `FardeskClient` (HTTP and WebSocket client), `FardeskStore` (state, ordering,
alert policy), `FardeskCLICore` and `fardesk` (the command line tool). The app is a thin SwiftUI layer over the
store. Colours and state names follow one table so a state looks the same everywhere.

## Boundaries and trust

- The wire contract is `daemon/fardeskd/src/contract/schema.ts`; Swift types are tested against the generated
  JSON schema fixtures.
- The daemon trusts a valid token completely. Everything that limits what a token can do (bind address, pairing,
  permission mode, Coordinator switch) is described in [SECURITY.md](../SECURITY.md).
- The only code that parses Claude Code's own files is in `agents/claude`; the only code that reads Codex's is in
  `agents/codex`. These files are not documented by their vendors; fixtures of real (anonymised) sessions pin the behaviour.
