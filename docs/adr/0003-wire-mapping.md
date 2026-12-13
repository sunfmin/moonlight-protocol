# 0003 · Map scene outcomes onto standard WebDriver errors and events

Accepted 2026-12-13. Felix, control design session, asked to implement ADR 0001 and ADR 0002 as an interoperable profile that matches WebDriver transport, BiDi subscription and extension conventions, “全部按推荐。”

## Decision

Errors use the WebDriver codes and HTTP statuses, never new codes. The cause goes in the error's `data.reason`. A handle of another session is `no such element` (`foreign-handle`), as WebDriver treats an unknown reference. A handle of an earlier generation is `stale element reference` (`stale-generation`). A semantic ID matching several controls is `invalid selector` (`ambiguous-target`) on Find Element, while Find Elements returns every match.

A Classic command outside the profile is `unsupported operation`; a BiDi method outside it is `unknown command`, and an event name outside it is `invalid argument`, as BiDi requires.

Select, reset and reload each start a new generation. Reload keeps control state; select and reset restore the scenario's start. Frame numbers rise by one per frame of a session, so a gap tells a client it missed events; Get State is the resynchronization point. Extension events form the `moonlight:scene` module, which a client may subscribe to whole.

Get Window Handle and Get Window Handles answer the handle of the session's one scene. WebdriverIO 10.2.0 asks for it while starting every session and fails without it, and it names no desktop window.

## Consequences

WebdriverIO resolves a `no such element` response with the error value instead of throwing, and drops `data` from errors it throws. Clients read the reason from the response, as the conformance suite does over raw HTTP.

Every provider ships the conformance scenario the profile source defines, so one suite runs against any of them.
