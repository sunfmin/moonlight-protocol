# 0008 · A session names the app it shows by its project and source repository

Accepted 2026-12-14. A session's capabilities named its provider's software (`moonlight:provider`, such as `moonlight-reference/1.3`) and where it renders (`moonlight:runtime`), but not which app it shows. [Moonlight](https://github.com/sunfmin/moonlight/blob/main/docs/adr/0002-annotation-delivery.md) files an annotation under a project and delivers it to the checkout it finds from the project's source Git repository, so an annotation made on a live session could be neither filed nor delivered. Felix wants live annotation matched to its project strictly, with no user choice.

Felix decided that the profile carries the app's project and source repository, not a Factorium checkout name: Moonlight already finds and registers the checkout from the source, the checkout's name lives only in Factorium, and the profile stays free of Factorium.

## Decision

A provider answers `moonlight:app` in every session's capabilities: the app's `project`, the name its screenshots are ingested under, such as TodoTide; its source repository's Git `origin` URL; and that repository's local `root` path. The project and the origin are never empty. A provider that knows no local root answers the root empty. The app never changes during the session. A provider never names where a client delivers its work, such as a Factorium checkout: the client finds that from the source.

Profile 1.4 adds the capability, and a 1.4 provider always answers it; a provider older than 1.4 never does.

## Consumers

Pin the commit that brings profile 1.4 and ask for `moonlight:profile` 1.4, so a provider that cannot name its app answers version skew rather than a session without one. Read `moonlight:app` as the bindings' `App`, and file what the session yields under its project.

Each real provider adds, to answer it: the project its app's screenshots are ingested under, the Git `origin` URL of the app's repository, and its local root where it runs from a checkout (empty otherwise), all answered in New Session's capabilities as `moonlight:app`; and it moves its served version to 1.4, then passes this repository's conformance suite (`moonlight-conformance --provider <url>`), whose case "names the app a session shows by its project and source repository" checks the answer.
