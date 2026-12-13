# Vocabulary

- A **provider** hosts application views and advertises the capabilities it supports.
- A **scene** is the interactive view hierarchy reachable inside one application window.
- A **session** is one client's isolated instance of a scene and its input, focus, navigation and transient state.
- A **scenario** is a named, reproducible starting point and expected behavior supplied by the application.
- A **variant** selects the environment of a rendering, including locale, size and appearance.
- A **semantic ID** is an application-defined identifier for the same logical control across renderings.
- A **frame** is an observation of a session at a particular revision. Clients can discard it after display.
- A **generation** counts rebuilds of a session's scene: select, reset and reload start a new one, and handles of earlier generations are stale.
- A **scroll container** is a control whose content can extend past its rect. A wheel scroll moves that content, and a control inside it is in the scene only while it overlaps the container's rect.
- A **handle** is a web element reference to one control, valid in one session and one generation.
- The **conformance scenario** is the scenario every provider ships so that one suite runs against any of them.
- The **reference provider** is the executable fixture in this repository that implements the profile on loopback.
