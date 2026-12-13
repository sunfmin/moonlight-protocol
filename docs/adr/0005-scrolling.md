# 0005 · Scroll with the standard wheel input source

Accepted 2026-12-13. Felix's goal for remote review says the owner can “远程点、打字、滚动”. Moonlight's live review page could only pan the frame, so rows below the fold of an app's list stayed out of reach.

## Decision

Scrolling is the `wheel` input source of Perform Actions, as ADR 0001 prefers a standard command for ordinary input. A `scroll` action scrolls the scroll container under its point, or under the centre of its origin element moved by its offset, by `deltaX` and `deltaY`, held to the container's content. It needs no extension command, so WebdriverIO and other WebDriver clients scroll without Moonlight code.

A control inside a scroll container is in the scene only while it overlaps the container's rect: Inspect, Find and hit testing see what a person sees, and the rect moves with the offset. A scroll starts no new generation: handles stay valid, and the revision and frame rise.

The scroll is recorded as an action of kind `scroll`, naming the container's semantic ID and the deltas asked for, so a replay repeats it; the outcome names the container when its offset moved. A point on no control is `no such element` (`missing-target`), as for a press; a point on controls outside every scroll container is `element not interactable` (`not-scrollable`).

Adding a feature, an action kind and a reason is a minor version: the profile is 1.1, and a client asking for 1.0 is served.

## Measured

`node conformance/run.mjs` passed 18 of 18 cases against the reference provider on 2026-12-13, the scroll case among them.
