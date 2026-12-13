# 0002 · Isolate each session and address controls by meaning

Accepted 2026-12-13. Felix, control design session on remote use, “我想让它能支持远程访问。” He accepted the isolation and replay design with “全部按推荐。”

## Interaction

One session owns its scene. Input, focus, screenshots, inspection and subscriptions are scoped to that session. Reject foreign or expired element references and commands outside the scene. Sessions close independently. A stale generation after reload requires fresh handles. No desktop input, global capture or arbitrary command execution is part of this profile.

Find controls by semantic ID. Derive a repeated row's ID from the item's stable identity. Labels may be translated, list order may change and an element handle may expire. Hit testing can resolve a point to a control for a human. Preserve semantic intent for replay and report ambiguous or missing targets explicitly.

## Evidence

Associate each observation with provider and session identity, revision, scenario, variant and a monotonic frame identity. Make a consistent capture possible even while frames arrive. Disclose stale or mismatched state. Record stable actions and observable outcomes without exposing credentials or sensitive field contents.

The provider emits observations. [Moonlight](https://github.com/sunfmin/moonlight) owns durable versions, comments and human decisions. [trot-cli](https://github.com/sunfmin/trot-cli) owns the long-lived flow ledger. A client cannot create an approval through the scene interface. Verify two concurrent clients with independent focus, events, actions, reset and teardown.
