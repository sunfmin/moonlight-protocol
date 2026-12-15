# Moonlight Protocol

An open WebDriver profile for independent tools that render, review and replay application scenes. A client can address one application scene on another machine without taking over that machine's desktop.

[Transport and compatibility](docs/adr/0001-webdriver-profile.md) · [Session isolation and evidence](docs/adr/0002-scene-boundary.md) · [Wire mapping](docs/adr/0003-wire-mapping.md) · [Source and conformance](docs/adr/0004-one-source-and-conformance.md) · [Scrolling](docs/adr/0005-scrolling.md) · [Target and runtime](docs/adr/0006-target-and-runtime.md) · [Compatibility opt-in](docs/adr/0007-compatibility-opt-in.md) · [App project and source](docs/adr/0008-app-project-and-source.md) · [Text size of a variant](docs/adr/0009-variant-text-category.md)

[Vocabulary](GLOSSARY.md) · [Support matrix](profile/SUPPORT.md)

## What is where

- `profile/moonlight.profile.json`: the profile, the one source of everything below.
- `tools/generate.mjs`: writes the bindings, the shared vectors and `profile/SUPPORT.md` from it; `--check` reports drift.
- MoonBit bindings at the top (`moon.pkg`), Swift bindings under `swift/` (`Package.swift`); beside the generated files, `binding.mbt` and `swift/Sources/MoonlightProtocol/Binding.swift` hold the binding rule, held to the profile's verifications.
- `conformance/`: the reference provider, the WebdriverIO suite and `conformance/interop-trace.jsonl`, a recorded run.

## Build and check

Needs MoonBit, Swift, Node, slimfit, docfit and truefit. `tools/deps.sh`, then `./gate.sh`. After editing the profile, run `node tools/generate.mjs` with `~/.moon/bin` on `PATH` and commit what it writes.

## Run the suite against a provider

```sh
npx --yes --package=github:sunfmin/moonlight-protocol#<commit> moonlight-conformance --provider http://127.0.0.1:<port>
```

Without `--provider` it starts the reference provider and runs against that; `--serve <port>` runs the reference provider alone, for a client under development. The provider must serve the conformance scenario.

## Use the bindings

Pin a commit of this repository, never a branch.

- Swift: `.package(url: "https://github.com/sunfmin/moonlight-protocol", revision: "<commit>")`, product `MoonlightProtocol`.
- MoonBit: add this repository as a git submodule checked out at the commit, import `sunfmin/moonlight_protocol@0.1.0` in `moon.mod`, and join both with `moon work init <app> <submodule>`.
- JavaScript: `profile/moonlight.profile.json` and `conformance/profile.mjs` from the npm package at the commit.
