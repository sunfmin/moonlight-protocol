# 0006 · Bind each observation to its target and the runtime that rendered it

Accepted 2026-12-13. Felix, control session: “这个不是快速开发反馈和高保真画面评审两个区别。如果做 iOS 的话，一定要用 iOS host.如果做 Mac 的话，用 Mac 的 host。” The target platform picks the host at every stage, development included, with no fallback. Codex, for Felix, chose one negotiated observation format over a private convention per client, since dimensions alone cannot establish platform identity.

## Decision

A session may name a target: a platform and a device family. Only a runtime of that platform and family running on device serves it, so iOS needs an iPhone, iPadOS an iPad and macOS a Mac. A simulator, a virtual machine, a compatibility mode or another family's host never stands in; a provider without such a runtime refuses the target and lists the runtimes it has. The target and runtime hold for the whole session, and a Select never changes them.

Every state carries the observation of its frame: the target, the runtime the provider observes, and the text category, bounds, scale and material limitations it rendered with. Capture answers a frame's PNG with its digest and that state together. Size, labels and User-Agent never stand in for the runtime, because a Mac and an iPhone can draw identical pixels.

A client judges a capture by the profile's verification rule. Observations from a peer or a recording older than 1.2 stay readable with unknown provenance, and they satisfy no target, as a session started without a target satisfies none. Platforms and device families are open sets, so the rule names no vendor. The profile grants no approval.

## Consumers

Pin the commit that brings profile 1.2 (ADR 0004). Ask for `moonlight:profile` 1.2 with `moonlight:target`, read `moonlight:runtime`, and judge captures with the bindings' `verify`. MoonBit struct literals of the extended types add the new optional fields as `None`; Swift initialisers default them. An older provider answers version skew, or ignores the target and leaves its captures unknown.

[tide-xcode](https://github.com/sunfmin/tide-xcode/blob/main/docs/adr/0007-native-host.md) renders on a native Mac host that records each capture's approximations; they become the observation's limitations. [Moonlight](https://github.com/sunfmin/moonlight/blob/main/docs/adr/0006-live-control.md) forwards a fixed set of the profile's commands and keeps captures as versions.

Amended by [0007](0007-compatibility-opt-in.md): a target whose client opts in also accepts another family's compatibility mode.
