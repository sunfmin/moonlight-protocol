// The conformance cases. Each drives a provider through the pinned WebdriverIO
// client; error data, which WebdriverIO does not surface, is read over raw HTTP.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { remote, attach } from 'webdriverio'
import { profile, ELEMENT_KEY, addExtensionCommands, satisfies, verify, expected } from './profile.mjs'
import { MAC_ONLY_HOSTS, LARGEST_TEXT } from './provider.mjs'
import { fileName, isRegistration, processTree, register, registered, registryDirectory, runningProviders, startRegistered } from './registry.mjs'

const SEMANTIC = profile.locatorStrategies[0].name
const scenario = profile.conformanceScenario
const [en, zh] = scenario.variants

// Opens a session through WebdriverIO, with the profile's extension commands added.
async function open(ctx, capabilities = {}) {
  const u = new URL(ctx.url)
  const browser = await remote({
    protocol: u.protocol.slice(0, -1), hostname: u.hostname, port: Number(u.port), path: u.pathname,
    logLevel: 'silent', connectionRetryCount: 0,
    capabilities: { webSocketUrl: true, 'moonlight:profile': profile.version, 'moonlight:scenario': scenario.id, ...capabilities },
  })
  ctx.opened.push(browser)
  const events = []
  for (const e of profile.bidi.events) browser.on(e.name, (params) => events.push({ method: e.name, params }))
  browser.events = events
  return addExtensionCommands(browser)
}

// One Classic command over raw HTTP: { status, value }.
async function wire(ctx, method, path, body) {
  const res = await fetch(new URL(path.replace(/^\//, ''), ctx.url.endsWith('/') ? ctx.url : `${ctx.url}/`), {
    method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: res.status, value: (await res.json()).value }
}

// The error code a command ended with. WebdriverIO throws a Classic error named by
// its code, throws a BiDi error with the code in its message, and resolves a
// Classic no such element with the error value itself.
async function rejects(promise, code) {
  const out = await promise.then((value) => ({ value }), (error) => ({ error }))
  const got = out.error
    ? /failed with error: ([a-z ]+) - /.exec(out.error.message)?.[1] ?? out.error.name
    : out.value?.error
  assert.equal(got, code, out.error?.message ?? `resolved ${JSON.stringify(out.value)}`)
}

async function until(what, cond, ms = 3000) {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

const IOS = { platform: 'ios', deviceFamily: 'iphone' }
const IPADOS = { platform: 'ipados', deviceFamily: 'ipad' }
const MACOS = { platform: 'macos', deviceFamily: 'mac' }

const skip = (message) => { throw Object.assign(new Error(message), { skip: true }) }

// Another reference provider beside the one under test; the case is skipped against --provider.
function reference(ctx, options) {
  if (!ctx.start) skip('needs a second reference provider')
  return ctx.start(options)
}

// Runs a case with a registry of its own, and start(), which starts the provider's command,
// or another shell command, registered there; ends what it started, whatever the case did.
async function withRegistry(ctx, run) {
  if (!ctx.command) skip('needs --start, the command that starts the provider')
  const stateHome = mkdtempSync(join(tmpdir(), 'moonlight-registry-'))
  const started = []
  const start = async (command = ctx.command) => { const p = await startRegistered(command, stateHome); started.push(p); return p }
  try { await run(registryDirectory({ XDG_STATE_HOME: stateHome }), start) } finally {
    for (const p of started) await p.end()
    rmSync(stateHome, { recursive: true, force: true })
  }
}

// A variant as a client on the generated bindings holds it: the profile's fields alone.
const bound = (variant) => Object.fromEntries(profile.types.Variant.fields.filter((f) => f.name in variant).map((f) => [f.name, variant[f.name]]))

// The first listed variants that differ only in textCategory, one per text size; empty when there are none.
function textSizes(variants) {
  const groups = new Map()
  for (const variant of variants.map(bound)) {
    const { textCategory, ...rest } = variant
    const key = JSON.stringify(rest)
    groups.set(key, (groups.get(key) ?? new Map()).set(textCategory, variant))
  }
  return [...([...groups.values()].find((g) => g.size > 1)?.values() ?? [])]
}

// A capture's image checked against its own record: digest and pixel size.
function checkImage(capture) {
  const png = Buffer.from(capture.image, 'base64')
  assert.equal(capture.digest, `sha256:${createHash('sha256').update(png).digest('hex')}`)
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [capture.pixelWidth, capture.pixelHeight])
}

// New Session with a target over raw HTTP, expected to fail with target-unavailable.
async function refusesTarget(ctx, target) {
  const { value: status } = await wire(ctx, 'GET', '/status')
  const { status: code, value } = await wire(ctx, 'POST', '/session', { capabilities: { alwaysMatch: { 'moonlight:profile': profile.version, 'moonlight:target': target } } })
  assert.deepEqual([code, value.error, value.data?.reason], [500, 'session not created', 'target-unavailable'], value.message)
  assert.deepEqual(value.data.runtimes, status['moonlight:runtimes'])
  assert.ok(value.message.includes(target.deviceFamily), `the remedy names the host to connect: ${value.message}`)
  await assert.rejects(open(ctx, { 'moonlight:target': target }))
}

// Binds a session to the target when the provider has a runtime that serves it, and
// holds the target and runtime through select, reload and reset, in every state,
// inspection, frame event and capture; a provider without one refuses the target.
async function bindsTarget(ctx, target) {
  const { value: status } = await wire(ctx, 'GET', '/status')
  if (!(status['moonlight:runtimes'] ?? []).some((r) => satisfies(r, target))) return refusesTarget(ctx, target)
  const b = await open(ctx, { 'moonlight:target': target })
  assert.deepEqual(b.capabilities['moonlight:target'], target)
  const runtime = b.capabilities['moonlight:runtime']
  assert.ok(satisfies(runtime, target), `${JSON.stringify(runtime)} serves ${JSON.stringify(target)}`)
  await b.sessionSubscribe({ events: ['moonlight:scene.frame'] })
  const first = await b.moonlightCapture()
  checkImage(first)
  assert.deepEqual(verify(target, first, await b.moonlightGetState()), { environment: runtime.environment })

  const states = [first.state, await b.moonlightSelect(scenario.id, zh), await b.moonlightReload(), await b.moonlightReset()]
  await b.elementClick(ref(await find(b, 'row:42')))
  await until('the frame events', () => frames(b).length >= 4)
  const latest = await b.moonlightGetState()
  states.push(latest, (await b.moonlightInspect()).state, ...b.events.map((e) => e.params))
  for (const s of states) assert.deepEqual([s.observation.target, s.observation.runtime], [target, runtime], 'target and runtime hold for the whole session')
  assert.deepEqual(verify(target, first, latest), { reason: 'stale-observation' })
  const now = await b.moonlightCapture()
  checkImage(now)
  assert.deepEqual(now.state.variant, zh)
  assert.deepEqual(verify(target, now, latest), { environment: runtime.environment })

  await b.moonlightSelect(scenario.id, en, target)
  const other = target.platform === MACOS.platform ? IOS : MACOS
  const sw = await wire(ctx, 'POST', `/session/${b.sessionId}/moonlight/select`, { scenario: scenario.id, target: other })
  assert.deepEqual([sw.status, sw.value.error, sw.value.data?.reason], [400, 'invalid argument', 'target-switch'])
  assert.deepEqual((await b.moonlightGetState()).observation.target, target)
}

const find = (b, id) => b.findElement(SEMANTIC, id)
const ref = (el) => el[ELEMENT_KEY]
const frames = (b) => b.events.filter((e) => e.method === 'moonlight:scene.frame').map((e) => e.params.frame)

export const cases = [
  ['judges captures as the profile\'s shared verifications say', async () => {
    for (const v of profile.verifications) assert.deepEqual(verify(v.target, v.capture, v.latest), expected(v), v.name)
  }],

  ['status advertises the profile before any session', async (ctx) => {
    const { status, value } = await wire(ctx, 'GET', '/status')
    assert.equal(status, 200)
    assert.equal(value.ready, true)
    assert.ok(value['moonlight:profiles'].includes(profile.version))
    assert.equal(typeof value['moonlight:provider'], 'string')
  }],

  ['negotiates MAJOR or MAJOR.MINOR or no version to the version in force', async (ctx) => {
    const major = profile.version.split('.')[0]
    for (const asked of [major, profile.version, undefined]) {
      const b = await open(ctx, { 'moonlight:profile': asked })
      assert.equal(b.capabilities['moonlight:profile'], profile.version)
      await b.deleteSession()
    }
  }],

  ['refuses version skew with the versions it serves', async (ctx) => {
    const [major, minor] = profile.version.split('.').map(Number)
    for (const asked of [`${major + 1}`, `${major}.${minor + 1}`, `${major - 1}.0`]) {
      await assert.rejects(open(ctx, { 'moonlight:profile': asked }))
      const { status, value } = await wire(ctx, 'POST', '/session', { capabilities: { alwaysMatch: { 'moonlight:profile': asked } } })
      assert.equal(status, 500)
      assert.equal(value.data.reason, 'version-skew')
      assert.ok(value.data.supported.includes(profile.version))
    }
  }],

  ['names the app a session shows by its project and source repository', async (ctx) => {
    const b = await open(ctx)
    const app = b.capabilities['moonlight:app']
    assert.ok(app, `a ${profile.version} session answers moonlight:app`)
    const fields = profile.types.App.fields.map((f) => f.name)
    assert.deepEqual(Object.keys(app).sort(), [...fields].sort(), 'the app names its project and source, nothing a client delivers to')
    for (const f of fields) assert.equal(typeof app[f], 'string', `moonlight:app.${f} is a string`)
    assert.notEqual(app.project, '', 'the project is never empty')
    assert.notEqual(app.origin, '', 'the origin is never empty')
  }],

  ['ignores unknown optional features and answers what it supports', async (ctx) => {
    const b = await open(ctx, { 'moonlight:features': ['frames', 'teleport'], 'moonlight:teleport': true })
    const features = b.capabilities['moonlight:features']
    assert.ok(!features.includes('teleport'))
    for (const f of features) assert.ok(profile.features.includes(f), `unknown feature ${f}`)
    for (const f of profile.features) assert.ok(features.includes(f), `conformance needs ${f}`)
  }],

  ['discovers and selects and resets scenarios while semantic IDs survive translation', async (ctx) => {
    const b = await open(ctx)
    const { scenarios } = await b.moonlightListScenarios()
    const listed = scenarios.find((s) => s.id === scenario.id)
    assert.ok(listed, 'the conformance scenario is listed')
    for (const v of scenario.variants) assert.ok(listed.variants.some((x) => JSON.stringify(x) === JSON.stringify(v)))
    const before = await b.moonlightGetState()
    assert.deepEqual(before.variant, en)
    assert.equal(await b.getElementComputedLabel(ref(await find(b, 'submit'))), scenario.controls.find((c) => c.semanticId === 'submit').labels.en)

    const after = await b.moonlightSelect(scenario.id, zh)
    assert.deepEqual(after.variant, zh)
    assert.ok(after.generation > before.generation)
    assert.equal(await b.getElementComputedLabel(ref(await find(b, 'submit'))), scenario.controls.find((c) => c.semanticId === 'submit').labels['zh-Hans'])
    await rejects(b.moonlightSelect('no.such.scenario'), 'invalid argument')

    await b.elementSendKeys(ref(await find(b, 'name')), 'alice')
    const reset = await b.moonlightReset()
    assert.ok(reset.generation > after.generation)
    assert.deepEqual(reset.variant, zh)
    assert.equal(await b.getElementText(ref(await find(b, 'name'))), '')
  }],

  ['selects each of the variants that differ only in text size and reads it back in the state', async (ctx) => {
    const b = await open(ctx)
    const { scenarios } = await b.moonlightListScenarios()
    const listed = scenarios.map((s) => ({ id: s.id, sizes: textSizes(s.variants) })).find((s) => s.sizes.length)
    if (!listed) {
      assert.ok(!ctx.start, 'the reference provider lists variants that differ only in text size')
      skip('the provider lists no two variants that differ only in text size')
    }
    for (const variant of listed.sizes) {
      for (const state of [await b.moonlightSelect(listed.id, variant), await b.moonlightGetState(), await b.moonlightReset()]) {
        assert.deepEqual(bound(state.variant), variant)
        if (ctx.start && variant.textCategory) assert.equal(state.observation.textCategory, variant.textCategory, 'the reference provider draws the text size asked for')
      }
    }
  }],

  ['interacts by semantic ID and reports actions and outcomes', async (ctx) => {
    const b = await open(ctx)
    await b.sessionSubscribe({ events: ['moonlight:scene.action'] })
    await b.elementSendKeys(ref(await find(b, 'name')), 'alice')
    await b.elementSendKeys(ref(await find(b, 'secret')), 'hunter2')
    const submit = ref(await find(b, 'submit'))
    assert.equal(await b.isElementSelected(submit), false)
    await b.elementClick(submit)
    assert.equal(await b.getElementText(ref(await find(b, 'status'))), 'Signed in as alice')
    assert.equal(await b.isElementSelected(submit), true)
    assert.equal(await b.getElementComputedRole(submit), 'button')
    assert.equal(await b.isElementEnabled(ref(await find(b, 'archived'))), false)
    await rejects(b.elementClick(ref(await find(b, 'archived'))), 'element not interactable')

    await until('three actions', () => b.events.filter((e) => e.method === 'moonlight:scene.action').length >= 3)
    const actions = b.events.filter((e) => e.method === 'moonlight:scene.action').map((e) => e.params)
    assert.deepEqual(actions[0].action, { kind: 'type', semanticId: 'name', text: 'alice', redacted: false })
    assert.deepEqual(actions[1].action, { kind: 'type', semanticId: 'secret', redacted: true })
    assert.deepEqual(actions[2].action, { kind: 'click', semanticId: 'submit', redacted: false })
    assert.deepEqual(actions[2].outcome.changed, ['status', 'submit'])
    assert.ok(!JSON.stringify(b.events).includes('hunter2'), 'sensitive text never leaves the provider')

    const { controls, state } = await b.moonlightInspect()
    assert.equal(state.frame, actions[2].state.frame)
    const secret = controls.find((c) => c.semanticId === 'secret')
    assert.equal(secret.value, undefined)
    assert.ok(secret.traits.includes('secure'))
    assert.equal(await b.getElementText(secret.element), '')
    assert.equal(controls.find((c) => c.semanticId === 'name').value, 'alice')
  }],

  ['resolves a pointer press to the semantic target under it', async (ctx) => {
    const b = await open(ctx)
    await b.sessionSubscribe({ events: ['moonlight:scene.action'] })
    const r = scenario.controls.find((c) => c.semanticId === 'row:7').rect
    await b.performActions([{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: [
      { type: 'pointerMove', duration: 0, x: r.x + 10, y: r.y + 10 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 },
    ] }])
    await b.releaseActions()
    await until('the press', () => b.events.some((e) => e.method === 'moonlight:scene.action'))
    assert.deepEqual(b.events.find((e) => e.method === 'moonlight:scene.action').params.action, { kind: 'press', semanticId: 'row:7', redacted: false })
    assert.equal(await b.isElementSelected(ref(await find(b, 'row:7'))), true)
  }],

  ['scrolls a container with a wheel and brings off-screen rows into inspection', async (ctx) => {
    const b = await open(ctx)
    await b.sessionSubscribe({ events: ['moonlight:scene'] })
    const feed = scenario.controls.find((c) => c.semanticId === 'feed').rect
    const content = scenario.controls.filter((c) => c.container === 'feed').map((c) => c.rect)
    const end = Math.max(...content.map((r) => r.y + r.height)) - (feed.y + feed.height)
    const shown = (controls) => controls.filter((c) => c.semanticId.startsWith('message:')).map((c) => c.semanticId)
    const wheel = (scroll) => [{ type: 'wheel', id: 'wheel', actions: [{ type: 'scroll', duration: 0, ...scroll }] }]

    const before = await b.moonlightInspect()
    const shotBefore = await b.takeScreenshot()
    assert.deepEqual(shown(before.controls), ['message:1', 'message:2', 'message:3'])
    assert.deepEqual(await b.findElements(SEMANTIC, 'message:5'), [])

    await b.performActions(wheel({ x: feed.x + 20, y: feed.y + 20, deltaX: 0, deltaY: end }))
    await b.releaseActions()
    const after = await b.moonlightInspect()
    assert.ok(after.state.frame > before.state.frame, 'scrolling makes a new frame')
    assert.notEqual(await b.takeScreenshot(), shotBefore)
    assert.deepEqual(shown(after.controls), ['message:3', 'message:4', 'message:5'])
    const last = scenario.controls.find((c) => c.semanticId === 'message:5').rect
    assert.deepEqual(after.controls.find((c) => c.semanticId === 'message:5').rect, { ...last, y: last.y - end })
    await until('the scroll action', () => b.events.some((e) => e.method === 'moonlight:scene.action'))
    const record = b.events.find((e) => e.method === 'moonlight:scene.action').params
    assert.deepEqual(record.action, { kind: 'scroll', semanticId: 'feed', deltaX: 0, deltaY: end, redacted: false })
    assert.deepEqual(record.outcome.changed, ['feed'])
    const message5 = ref(await find(b, 'message:5'))
    await b.elementClick(message5)
    assert.equal(await b.isElementSelected(message5), true)

    await b.performActions(wheel({ origin: await find(b, 'feed'), x: 0, y: 0, deltaX: 0, deltaY: -10 * end }))
    assert.deepEqual(shown((await b.moonlightInspect()).controls), ['message:1', 'message:2', 'message:3'])

    const submit = scenario.controls.find((c) => c.semanticId === 'submit').rect
    const outside = await wire(ctx, 'POST', `/session/${b.sessionId}/actions`, { actions: wheel({ x: submit.x + 10, y: submit.y + 10, deltaX: 0, deltaY: 50 }) })
    assert.deepEqual([outside.status, outside.value.error, outside.value.data.reason], [400, 'element not interactable', 'not-scrollable'])
    const nothing = await wire(ctx, 'POST', `/session/${b.sessionId}/actions`, { actions: wheel({ x: 5, y: 5, deltaX: 0, deltaY: 50 }) })
    assert.deepEqual([nothing.status, nothing.value.error, nothing.value.data.reason], [404, 'no such element', 'missing-target'])
    const malformed = await wire(ctx, 'POST', `/session/${b.sessionId}/actions`, { actions: wheel({ x: feed.x + 20, y: feed.y + 20, deltaX: 0, deltaY: 0.5 }) })
    assert.deepEqual([malformed.status, malformed.value.error], [400, 'invalid argument'])
  }],

  ['takes screenshots of the scene and of one control', async (ctx) => {
    const b = await open(ctx)
    const png = Buffer.from(await b.takeScreenshot(), 'base64')
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    const el = Buffer.from(await b.takeElementScreenshot(ref(await find(b, 'submit'))), 'base64')
    assert.equal(el.subarray(1, 4).toString(), 'PNG')
    assert.ok(png.readUInt32BE(16) * png.readUInt32BE(20) > el.readUInt32BE(16) * el.readUInt32BE(20), 'a control is smaller than its scene')
  }],

  ['subscribes to frames of its own session by event or by module', async (ctx) => {
    const b = await open(ctx)
    const { subscription } = await b.sessionSubscribe({ events: ['moonlight:scene.frame'] })
    const start = (await b.moonlightGetState()).frame
    await b.elementClick(ref(await find(b, 'row:42')))
    await b.elementClick(ref(await find(b, 'row:42')))
    await until('two frames', () => frames(b).length >= 2)
    assert.deepEqual(frames(b), [start + 1, start + 2])
    await b.sessionUnsubscribe({ subscriptions: [subscription] })
    await b.sessionSubscribe({ events: ['moonlight:scene'] })
    await b.elementClick(ref(await find(b, 'row:42')))
    await until('the module frame', () => frames(b).length >= 3)
    assert.equal(frames(b)[2], start + 3)
  }],

  ['detects lost events by a frame gap and resynchronizes', async (ctx) => {
    const b = await open(ctx)
    const { subscription } = await b.sessionSubscribe({ events: ['moonlight:scene.frame'] })
    await b.elementClick(ref(await find(b, 'row:42')))
    await until('a frame', () => frames(b).length === 1)
    await b.sessionUnsubscribe({ subscriptions: [subscription] })
    await b.elementClick(ref(await find(b, 'row:7')))
    await b.sessionSubscribe({ events: ['moonlight:scene.frame'] })
    await b.elementClick(ref(await find(b, 'row:7')))
    await until('a second frame', () => frames(b).length === 2)
    const [seen, next] = frames(b)
    assert.ok(next > seen + 1, `a gap shows the lost frame: ${seen} then ${next}`)
    const state = await b.moonlightGetState()
    assert.equal(state.frame, next)
    const { state: inspected } = await b.moonlightInspect()
    assert.deepEqual(inspected, state)
  }],

  ['makes handles stale after reload and announces the new generation', async (ctx) => {
    const b = await open(ctx)
    await b.sessionSubscribe({ events: ['moonlight:scene.reloaded'] })
    const name = ref(await find(b, 'name'))
    await b.elementSendKeys(name, 'bob')
    const before = await b.moonlightGetState()
    const after = await b.moonlightReload()
    assert.equal(after.generation, before.generation + 1)
    await rejects(b.elementClick(name), 'stale element reference')
    const { status, value } = await wire(ctx, 'POST', `/session/${b.sessionId}/element/${name}/click`, {})
    assert.equal(status, 404)
    assert.equal(value.data.reason, 'stale-generation')
    await until('the reload event', () => b.events.some((e) => e.method === 'moonlight:scene.reloaded'))
    const event = b.events.find((e) => e.method === 'moonlight:scene.reloaded').params
    assert.equal(event.previousGeneration, before.generation)
    assert.equal(event.state.generation, after.generation)
    assert.equal(await b.getElementText(ref(await find(b, 'name'))), 'bob')
  }],

  ['refuses foreign handles from another session', async (ctx) => {
    const a = await open(ctx)
    const b = await open(ctx)
    const theirs = ref(await find(a, 'submit'))
    await rejects(b.elementClick(theirs), 'no such element')
    const { status, value } = await wire(ctx, 'POST', `/session/${b.sessionId}/element/${theirs}/click`, {})
    assert.equal(status, 404)
    assert.equal(value.data.reason, 'foreign-handle')
    assert.equal(await a.isElementSelected(theirs), false)
  }],

  ['reports duplicate and missing semantic targets explicitly', async (ctx) => {
    const b = await open(ctx)
    await rejects(find(b, 'twin'), 'invalid selector')
    const twins = await b.findElements(SEMANTIC, 'twin')
    assert.equal(twins.length, 2)
    assert.notEqual(ref(twins[0]), ref(twins[1]))
    const dup = await wire(ctx, 'POST', `/session/${b.sessionId}/element`, { using: SEMANTIC, value: 'twin' })
    assert.deepEqual([dup.status, dup.value.data], [400, { reason: 'ambiguous-target', matches: 2 }])
    const missing = await wire(ctx, 'POST', `/session/${b.sessionId}/element`, { using: SEMANTIC, value: 'nothing' })
    assert.deepEqual([missing.status, missing.value.error, missing.value.data.reason], [404, 'no such element', 'missing-target'])
    assert.deepEqual(await b.findElements(SEMANTIC, 'nothing'), [])
  }],

  ['keeps focus and input and events isolated between simultaneous sessions', async (ctx) => {
    const [a, b] = await Promise.all([open(ctx), open(ctx)])
    await Promise.all([a.sessionSubscribe({ events: ['moonlight:scene'] }), b.sessionSubscribe({ events: ['moonlight:scene'] })])
    await Promise.all([
      (async () => { await a.elementSendKeys(ref(await find(a, 'name')), 'ann') })(),
      (async () => { await b.elementSendKeys(ref(await find(b, 'secret')), 'pw') })(),
    ])
    const [fa, fb] = await Promise.all([a.getActiveElement(), b.getActiveElement()])
    assert.equal(await a.getElementComputedLabel(ref(fa)), 'Name')
    assert.equal(await b.getElementComputedLabel(ref(fb)), 'Password')
    assert.equal(await b.getElementText(ref(await find(b, 'name'))), '')
    await until('both actions', () => [a, b].every((x) => x.events.some((e) => e.method === 'moonlight:scene.action')))
    for (const [x, other] of [[a, b], [b, a]]) {
      const session = (e) => e.params.state?.session ?? e.params.session
      assert.ok(x.events.every((e) => session(e) === x.sessionId), 'events of this session only')
      assert.ok(!x.events.some((e) => session(e) === other.sessionId))
    }
    await a.moonlightReset()
    assert.equal((await b.moonlightInspect()).controls.find((c) => c.semanticId === 'secret').traits.includes('focused'), true)
  }],

  ['attaches a second WebdriverIO client to a running session', async (ctx) => {
    const a = await open(ctx)
    const u = new URL(ctx.url)
    const attached = addExtensionCommands(await attach({
      sessionId: a.sessionId, capabilities: a.capabilities, logLevel: 'silent', connectionRetryCount: 0,
      options: { protocol: u.protocol.slice(0, -1), hostname: u.hostname, port: Number(u.port), path: u.pathname },
    }))
    await attached.elementSendKeys(ref(await find(attached, 'name')), 'via-attach')
    assert.equal(await a.getElementText(ref(await find(a, 'name'))), 'via-attach')
    assert.deepEqual(await attached.moonlightGetState(), await a.moonlightGetState())
  }],

  ['refuses features outside the profile with defined errors', async (ctx) => {
    const b = await open(ctx)
    await rejects(b.navigateTo('https://example.com'), 'unsupported operation')
    await rejects(b.getPageSource(), 'unsupported operation')
    await rejects(b.executeScript('return 1', []), 'unsupported operation')
    await rejects(b.findElement('css selector', 'button'), 'invalid argument')
    await rejects(b.browsingContextGetTree({}), 'unknown command')
    await rejects(b.sessionSubscribe({ events: ['browsingContext.load'] }), 'invalid argument')
    const unsupported = await wire(ctx, 'GET', `/session/${b.sessionId}/source`)
    assert.deepEqual([unsupported.status, unsupported.value.error, unsupported.value.data.reason], [500, 'unsupported operation', 'unsupported-feature'])
    const unknown = await wire(ctx, 'GET', `/session/${b.sessionId}/moonlight/teleport`)
    assert.deepEqual([unknown.status, unknown.value.error], [404, 'unknown command'])
  }],

  ['binds an iOS target only to an iPhone running on device', (ctx) => bindsTarget(ctx, IOS)],
  ['binds an iPadOS target only to an iPad running on device', (ctx) => bindsTarget(ctx, IPADOS)],
  ['binds a macOS target only to a Mac running on device', (ctx) => bindsTarget(ctx, MACOS)],

  ['refuses a target no runtime serves and names the runtimes it has', async (ctx) => {
    const { value: status } = await wire(ctx, 'GET', '/status')
    const absent = [{ platform: 'android', deviceFamily: 'phone' }, { platform: 'moonlight-absent', deviceFamily: 'none' }]
      .find((t) => !status['moonlight:runtimes'].some((r) => satisfies(r, t)))
    await refusesTarget(ctx, absent)
    const malformed = await wire(ctx, 'POST', '/session', { capabilities: { alwaysMatch: { 'moonlight:target': { platform: 'ios' } } } })
    assert.deepEqual([malformed.status, malformed.value.error], [400, 'invalid argument'])
  }],

  ['never serves an iOS or iPadOS target from a Mac or its compatibility mode or a simulator', async (ctx) => {
    const mac = await reference(ctx, { hosts: MAC_ONLY_HOSTS })
    const at = { ...ctx, url: mac.url }
    for (const target of [IOS, IPADOS]) await refusesTarget(at, target)
    const b = await open(at, { 'moonlight:target': MACOS })
    assert.deepEqual(b.capabilities['moonlight:runtime'], MAC_ONLY_HOSTS[0].runtime)
  }],

  ['serves an iOS target from a Mac\'s compatibility mode only where the client accepts it, and names it so', async (ctx) => {
    const mac = await reference(ctx, { hosts: MAC_ONLY_HOSTS })
    const at = { ...ctx, url: mac.url }
    const compat = MAC_ONLY_HOSTS.find((h) => h.runtime.environment === 'compatibility')
    const OPT_IN = ['device', 'compatibility']
    for (const refused of [IOS, { ...IOS, accept: ['device', 'simulator'] }, { ...IPADOS, accept: OPT_IN }]) await refusesTarget(at, refused)
    const target = { ...IOS, accept: OPT_IN }
    const b = await open(at, { 'moonlight:target': target })
    assert.deepEqual([b.capabilities['moonlight:target'], b.capabilities['moonlight:runtime']], [target, compat.runtime])
    const capture = await b.moonlightCapture()
    checkImage(capture)
    assert.deepEqual(capture.state.observation.limitations, compat.limitations, 'the capture keeps what compatibility mode renders differently')
    assert.deepEqual(verify(target, capture, await b.moonlightGetState()), { environment: 'compatibility' })
    assert.deepEqual(verify(IOS, capture), { reason: 'target-mismatch' }, 'a client that did not opt in never takes it')
    const { variant, observation } = await b.moonlightSelect(scenario.id, LARGEST_TEXT)
    assert.deepEqual([variant, observation.textCategory], [LARGEST_TEXT, compat.textCategory], 'the variant says the text size asked for, the observation the one drawn')
    const malformed = await wire(at, 'POST', '/session', { capabilities: { alwaysMatch: { 'moonlight:target': { ...IOS, accept: ['emulated-somehow'] } } } })
    assert.deepEqual([malformed.status, malformed.value.error], [400, 'invalid argument'])
  }],

  ['tells a Mac capture from an iPhone capture with identical pixels', async (ctx) => {
    const mac = await reference(ctx, { hosts: MAC_ONLY_HOSTS })
    const phone = await open(ctx, { 'moonlight:target': IOS })
    const desk = await open({ ...ctx, url: mac.url }, { 'moonlight:target': MACOS })
    const [a, b] = [await phone.moonlightCapture(), await desk.moonlightCapture()]
    for (const c of [a, b]) checkImage(c)
    assert.deepEqual([b.image, b.digest, b.pixelWidth, b.pixelHeight], [a.image, a.digest, a.pixelWidth, a.pixelHeight], 'the pixels are identical')
    assert.deepEqual(verify(IOS, a), { environment: 'device' })
    assert.deepEqual(verify(IOS, b), { reason: 'target-mismatch' })
    assert.deepEqual(verify(MACOS, b), { environment: 'device' })
  }],

  ['binds no target to a session started without one', async (ctx) => {
    const b = await open(ctx)
    const runtime = b.capabilities['moonlight:runtime']
    assert.equal(b.capabilities['moonlight:target'], undefined)
    const capture = await b.moonlightCapture()
    checkImage(capture)
    assert.deepEqual(capture.state.observation.runtime, runtime)
    assert.equal(capture.state.observation.target, undefined)
    const own = { platform: runtime.platform, deviceFamily: runtime.deviceFamily }
    assert.deepEqual(verify(own, capture), { reason: 'target-mismatch' }, 'an unbound capture satisfies no target, not even its own runtime\'s')
    const sw = await wire(ctx, 'POST', `/session/${b.sessionId}/moonlight/select`, { scenario: scenario.id, target: own })
    assert.deepEqual([sw.status, sw.value.error, sw.value.data?.reason], [400, 'invalid argument', 'target-switch'])
  }],

  ['reads an older provider\'s observations as unknown provenance', async (ctx) => {
    const old = await reference(ctx, { legacy: true })
    const at = { ...ctx, url: old.url }
    const { value: status } = await wire(at, 'GET', '/status')
    assert.deepEqual([status['moonlight:profiles'], status['moonlight:runtimes']], [['1.1'], undefined])
    const skew = await wire(at, 'POST', '/session', { capabilities: { alwaysMatch: { 'moonlight:profile': profile.version, 'moonlight:target': IOS } } })
    assert.deepEqual([skew.status, skew.value.data.reason], [500, 'version-skew'])
    const b = await open(at, { 'moonlight:profile': '1', 'moonlight:target': IOS })
    assert.equal(b.capabilities['moonlight:profile'], '1.1')
    assert.equal(b.capabilities['moonlight:runtime'], undefined, 'an older provider ignores the target')
    assert.equal(b.capabilities['moonlight:app'], undefined, 'an older provider names no app')
    const { scenarios: [{ variants }] } = await b.moonlightListScenarios()
    assert.ok(variants.every((v) => v.textCategory === undefined), 'an older provider says nothing of text size')
    await b.elementClick(ref(await find(b, 'row:42')))
    const state = await b.moonlightGetState()
    assert.equal(state.observation, undefined)
    await rejects(b.moonlightCapture(), 'unknown command')
    const png = Buffer.from(await b.takeScreenshot(), 'base64')
    const legacy = { state, image: png.toString('base64'), digest: `sha256:${createHash('sha256').update(png).digest('hex')}`, pixelWidth: png.readUInt32BE(16), pixelHeight: png.readUInt32BE(20) }
    assert.deepEqual(verify(IOS, legacy, state), { reason: 'unknown-provenance' })
  }],

  ['registers itself in a file of its own while it runs and removes it when it stops', (ctx) => withRegistry(ctx, async (directory, start) => {
    const { name, registration, stop } = await start()
    assert.ok(isRegistration(registration), JSON.stringify(isRegistration.errors))
    assert.equal(name, fileName(registration))
    assert.equal(statSync(directory).mode & 0o777, 0o700, 'the registry is its user\'s alone')
    assert.deepEqual(await runningProviders(directory), [registration], 'a reader finds it running')
    const { value: status } = await wire({ url: registration.url }, 'GET', '/status')
    assert.deepEqual(registration.runtimes, status['moonlight:runtimes'] ?? [])
    const { value: session } = await wire({ url: registration.url }, 'POST', '/session', { capabilities: {} })
    assert.deepEqual(registration.app, session.capabilities['moonlight:app'])
    await stop()
    assert.deepEqual(readdirSync(directory), [], 'it leaves nothing behind')
  })],

  ['registers two providers apart, and one that stops leaves the other\'s file', (ctx) => withRegistry(ctx, async (directory, start) => {
    if (!ctx.start) skip('needs a second reference provider')
    const [a, b] = [await start(), await start()]
    assert.equal((await runningProviders(directory)).length, 2)
    await a.stop()
    assert.deepEqual(await runningProviders(directory), [b.registration])
  })],

  ['finds only running providers on loopback, and clears the file of one that crashed', (ctx) => withRegistry(ctx, async (directory, start) => {
    if (!ctx.start) skip('needs a second reference provider')
    const crashed = await start()
    process.kill(crashed.registration.pid, 'SIGKILL')
    await until('the crash', () => { try { process.kill(crashed.registration.pid, 0); return false } catch { return true } })
    assert.deepEqual(registered(directory), [crashed.name], 'a crash leaves the file')
    assert.deepEqual([await runningProviders(directory), registered(directory)], [[], []])

    // Beside one that runs: a pid another process has now, whose port nobody listens on,
    // and a pid that is gone, whose port another provider has now.
    const { registration } = await start()
    const own = { ...registration, pid: process.pid }
    const gone = [{ ...own, url: crashed.registration.url }, { ...registration, pid: crashed.registration.pid }]
    for (const r of gone) register(r, directory)
    // A server that only redirects to a provider, and another provider than the file says.
    const other = http.createServer((_, res) => res.writeHead(302, { location: `${registration.url}/status` }).end()).listen(0, '127.0.0.1')
    await until('another server', () => other.listening)
    register({ ...own, url: `http://127.0.0.1:${other.address().port}` }, directory)
    register({ ...own, provider: 'another/1' }, directory)
    // Urls off loopback by the letter, though this one reaches the provider; and no JSON.
    writeFileSync(join(directory, 'elsewhere.json'), JSON.stringify({ ...registration, url: registration.url.replace('127.0.0.1', 'localhost') }))
    writeFileSync(join(directory, 'broken.json'), '{')
    try { assert.deepEqual(await runningProviders(directory), [registration]) } finally { other.close(); other.closeAllConnections() }
    for (const r of gone) assert.ok(!existsSync(join(directory, fileName(r))), `cleared: ${fileName(r)}`)
    assert.equal(registered(directory).length, 5, 'what it cannot judge it leaves')
  })],

  ['ends a provider it started with every process that provider started, in a session of its own too', (ctx) => withRegistry(ctx, async (directory, start) => {
    // Beside the provider, a process that starts one in a session and group of its own, as a build's compilers are.
    const own = `"${process.execPath}" -e 'require("node:child_process").spawn("sleep", ["600"], { detached: true, stdio: "ignore" }); setInterval(() => {}, 1e9)'`
    const { end, processes } = await start(`${own} & ${ctx.command}`)
    await until('the process in a session of its own', () => processes().length >= 4)
    const pids = processes()
    await end()
    assert.deepEqual(pids.flatMap(processTree), [], `none of ${pids.join(', ')} runs once end() returns`)
  })],

  ['tears one session down without touching another', async (ctx) => {
    const [a, b] = await Promise.all([open(ctx), open(ctx)])
    await b.sessionSubscribe({ events: ['moonlight:scene.frame'] })
    const id = a.sessionId
    await a.deleteSession()
    const gone = await wire(ctx, 'GET', `/session/${id}/moonlight/state`)
    assert.deepEqual([gone.status, gone.value.error], [404, 'invalid session id'])
    await b.elementClick(ref(await find(b, 'row:42')))
    await until('a frame after teardown', () => frames(b).length === 1)
    assert.equal((await b.moonlightGetState()).session, b.sessionId)
  }],
]
