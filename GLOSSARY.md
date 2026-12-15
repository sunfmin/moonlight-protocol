# Vocabulary

- A **provider** hosts application views and advertises the capabilities it supports.
- A **scene** is the interactive view hierarchy reachable inside one application window.
- An **app** is what a session shows, named by its **project**, the name its screenshots are ingested under, and its **source**, the Git origin URL and local root of its repository.
- A **session** is one client's isolated instance of a scene and its input, focus, navigation and transient state.
- A **scenario** is a named, reproducible starting point and expected behavior supplied by the application.
- A **variant** selects the environment of a rendering, including locale, size, appearance and, where the provider says it, **text category**: the text size, as the platform names it. An observation names the one drawn.
- A **semantic ID** is an application-defined identifier for the same logical control across renderings.
- A **target** is the platform and device family a session asks to be rendered for, such as iOS on an iPhone. It never changes during the session. It lists the environments it accepts: device alone unless its client opts in to compatibility mode.
- A **runtime** is the host that actually runs a session's scene, as the provider observes it: its platform, device family, environment and OS version. It **satisfies** a target when platform and family match and it runs on device, never in a simulator or a virtual machine, and in another family's compatibility mode only where the target **accepts** it.
- An **observation** is the provenance of a frame: its target, runtime, text category, bounds, scale and material limitations. A frame without one has **unknown provenance** and satisfies no target.
- A **capture** is one frame's image bound to the state and observation it was drawn at, with the image's digest.
- A **frame** is an observation of a session at a particular revision. Clients can discard it after display.
- A **generation** counts rebuilds of a session's scene: select, reset and reload start a new one, and handles of earlier generations are stale.
- A **scroll container** is a control whose content can extend past its rect. A wheel scroll moves that content, and a control inside it is in the scene only while it overlaps the container's rect.
- A **handle** is a web element reference to one control, valid in one session and one generation.
- The **conformance scenario** is the scenario every provider ships so that one suite runs against any of them.
- The **reference provider** is the executable fixture in this repository that implements the profile on loopback.
