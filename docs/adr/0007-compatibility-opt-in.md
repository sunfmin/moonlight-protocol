# 0007 · A target may accept another family's compatibility mode, where its client opts in

Accepted 2026-12-13. Amends [0006](0006-target-and-runtime.md). tide-xcode's iOS host runs its iOS app on an Apple silicon Mac, measured as `{"iOSAppOnMac":true,"idiom":"pad","system":"iPadOS 27.2","textScales":false}`, so under 0006 no capture of it could satisfy `ios/iphone` or `ipados/ipad`, and its owner review of iPhone and iPad targets could never open.

Felix, control session: tide-xcode is a demo project and is not tested on physical devices; asked “不用真机后 … 怎么改？”, he chose “Mac 上的 iOS host 算数”: in tide-xcode, the iOS host's app on the Mac counts as iPhone and iPad evidence. Claude, for Felix, chose an opt-in per target over relaxing the rule for everyone, so every other consumer keeps the device-only rule.

## Decision

A target may list the environments its client accepts, `accept`. Absent, it accepts device alone, as in 1.2. A target that lists compatibility is satisfied by a runtime of its platform in another family's compatibility mode, such as an iOS app on an Apple silicon Mac; the runtime's device family is then its hardware's, not the target's. A simulator or a virtual machine never satisfies a target, listed or not.

A capture from such a runtime keeps its environment and its limitations, such as no safe area, no software keyboard, text that does not grow and the iPad idiom under an iPhone trait override. Verification answers a satisfied capture with its runtime's environment, device or compatibility, so compatibility evidence is never shown as device. The provider names the platform the app runs as, so a target of another platform is not served by it.

## Consumers

Profile 1.3 adds `accept`; ask for `moonlight:profile` 1.3 to rely on it, since an older provider ignores it and answers the target without it. `verify` now answers the environment on success: `Result[Environment, Reason]` in MoonBit, `Result<Environment, Reason>` in Swift, `{ environment }` or `{ reason }` in JavaScript. A client passes the opt-in through only where its owner chose it, and shows the environment with each capture it keeps.
