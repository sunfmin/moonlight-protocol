# 0010 · A running provider announces itself in a directory of files

Accepted 2026-12-15. Nothing on a host said which providers were running. To review eight apps, an agent started twelve providers by hand, read each port from its output and restarted Moonlight with twelve `--provider` flags, and did it all again after an upgrade.

Felix decided that providers register in a directory this protocol defines, which providers write and clients such as Moonlight read. A format inside [tide-xcode](https://github.com/sunfmin/tide-xcode) was not chosen, because more than one kind of provider will exist and a client must not learn each tool. Moonlight starting providers itself was not chosen, because it would then own builds and signing.

## Decision

The registry is `$XDG_STATE_HOME/moonlight-protocol/providers/`, or the same under `~/.local/state` when the variable is unset, empty or relative. Each running provider has one file there, a Registration: `profile/registration.schema.json`, generated from the profile source as the bindings are.

It names `runtimes`, as the provider's status does, rather than one platform, since one provider may serve several. `package` is the served project's root, so a tool finds a provider already running for its project. A reader ignores fields it does not know.

## The provider

- It listens first and registers second, so whoever reads the file can connect.
- It creates the directory with mode 0700 when it is missing.
- It names its file `<pid>-<port>.json`, so two providers never share a file.
- It writes the file whole under a name that starts with a dot, in the same directory, then renames it into place.
- It removes its file when it stops, by SIGTERM, SIGINT or its own way of stopping, before it closes its port.

## The reader

A crash leaves the file behind, so a file is a claim to check.

- It reads the names that end in `.json` and do not start with a dot, and ignores a file that does not fit the schema.
- It never connects to a `url` other than `http://127.0.0.1:PORT`, and follows no redirect from it.
- It takes a provider as running only when the `pid` is alive and the `url` answers a status with the file's `profile` and `provider`.
- It may remove a file whose `pid` is gone or whose port refuses connections. It leaves one that is slow or that it cannot read: a busy provider registers only once.

## Why a directory of files

One shared list would need a lock, and a merge on every start and stop, and a provider that crashed while writing would break it for all. With a file each, a provider writes only what it owns, and cleaning up is deleting a file. A daemon or a fixed port would be one more thing to keep running.

## Consequences

The profile version stays 1.5: nothing on the wire changes, and a provider of any version can register. A provider checks itself with `moonlight-conformance --start '<command>'`, which starts it with a registry of its own, sees its file valid, stops it with SIGTERM and sees the file gone. It starts the provider in its own session, so whoever ends the run ends the provider; when the run is done it ends every process the provider started, whatever group or session that process put itself in, and the provider's stdin stays open for it to take its end as the order to stop.
