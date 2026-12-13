# 0004 · Generate bindings from one source; pin consumers to a commit

Accepted 2026-12-13. Felix, control design session, asked for one machine-readable source, generated MoonBit and Swift types checked for drift, a consumption path pinned to an immutable revision for the three clients, and a real WebdriverIO suite, “全部按推荐。” He chose an independent package so non-Apple providers need no CLI.

## Decision

`profile/moonlight.profile.json` holds the profile: version, negotiation rule, capabilities, the support matrix with W3C links, extension commands, events, errors, types, the conformance scenario and shared vectors. `tools/generate.mjs` writes the MoonBit and Swift bindings, the vectors of both languages and `profile/SUPPORT.md` from it; `--check` fails the gate on drift. The generator is Node because the conformance suite already needs Node for WebdriverIO, and it formats MoonBit with `moonfmt` so `moon fmt --check` holds generated code too.

The reference provider and suite are JavaScript in `conformance/`, reading the same source. WebdriverIO is pinned exactly with a lockfile. The reference provider listens on 127.0.0.1, and the suite reaches it over loopback.

Consumers pin a commit, never a branch: Swift with `.package(url:revision:)`, MoonBit with a git submodule at the commit joined by `moon work`, because a MoonBit module imports only registry versions, and the conformance runner with `npx --package=github:sunfmin/moonlight-protocol#<commit>`. A registry release can follow without changing the source.

## Measured

`node conformance/run.mjs` passed 17 of 17 cases in 114 ms against the reference provider on 2026-12-13. Sabotaging the provider's stale, foreign, isolation, duplicate, redaction, frame or version checks failed exactly the matching case.
