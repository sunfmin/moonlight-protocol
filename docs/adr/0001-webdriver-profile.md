# 0001 · A versioned WebDriver profile

Accepted 2026-12-13. Felix asked in the control design session, “交付接口设计成公共协议这一块，你调研一下有没有现成的协议。” After reviewing existing interfaces he chose “都安推荐。”

## Decision

Start with [WebDriver Classic](https://www.w3.org/TR/webdriver2/) sessions, negotiated capabilities, element location and state, actions, screenshots and errors. Use [WebDriver BiDi](https://w3c.github.io/webdriver-bidi/) for subscribed events such as frame availability, navigation and reload. Publish an explicit subset and a version for each interoperable profile. Unsupported features return a defined error and clients negotiate support before use.

Reserve `moonlight:` for capabilities, commands and events that have no standard equivalent. Cover screen and scenario discovery, select/reset, environment variants, reload and unified inspection. Prefer standard commands for ordinary input. Document how to reconnect or resynchronize when events are missed.

The machine-readable definitions live here once. Generate MoonBit and Swift bindings from them and run shared positive and negative examples, including a real [WebdriverIO](https://webdriver.io/) client. A breaking change needs a new major profile version. Test older peers and unknown optional features explicitly.

## Boundaries

[tide-xcode](https://github.com/sunfmin/tide-xcode) provides a direct endpoint. [Moonlight](https://github.com/sunfmin/moonlight) consumes it for interactive review. [trot-cli](https://github.com/sunfmin/trot-cli) consumes it for recording and replay. Other providers can implement this profile independently. An Appium adapter for device testing remains optional.

A desktop driver would couple clients to the host's active window. A private RPC would also require custom test clients. The profile keeps existing clients useful while isolating application state.
