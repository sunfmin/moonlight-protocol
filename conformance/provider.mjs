// The reference provider: an executable fixture of the Moonlight profile.
// It serves the conformance scenario over WebDriver Classic (HTTP) and BiDi
// (WebSocket) on loopback only, and records the wire exchange as a trace.
import http from 'node:http'
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { WebSocketServer } from 'ws'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { profile, ELEMENT_KEY, satisfies } from './profile.mjs'
import { register } from './registry.mjs'

const runtime = (platform, deviceFamily, environment = 'device') => ({ platform, deviceFamily, environment, osVersion: '26.2' })

// The hosts the reference provider renders on, each as a provider observes it.
// The Mac comes first: a session started without a target renders there.
export const REFERENCE_HOSTS = [
  { runtime: runtime('macos', 'mac'), scale: 2, textCategory: 'default', limitations: [] },
  { runtime: runtime('ios', 'iphone'), scale: 3, textCategory: 'large', limitations: [] },
  { runtime: runtime('ipados', 'ipad'), scale: 2, textCategory: 'large', limitations: [] },
]

// A Mac with no iPhone or iPad: iOS runs only in compatibility mode and a simulator,
// and the Mac draws at the iPhone's scale, so its pixels match an iPhone's. Its
// compatibility mode renders as an iOS app on a Mac does: no safe area, no software
// keyboard, text that does not grow, the iPad idiom under an iPhone trait override.
export const MAC_ONLY_HOSTS = [
  { runtime: runtime('macos', 'mac'), scale: 3, textCategory: 'default', limitations: ['glass'] },
  { runtime: runtime('ios', 'mac', 'compatibility'), scale: 3, textCategory: 'large', limitations: ['glass', 'no-safe-area', 'no-software-keyboard', 'fixed-text-size', 'ipad-idiom'] },
  { runtime: runtime('ios', 'iphone', 'simulator'), scale: 3, textCategory: 'large', limitations: [] },
]
// The app the reference provider shows: this repository, whose conformance scenario it
// renders. It runs from wherever npm put it, not a checkout, so it knows no local root.
export const REFERENCE_APP = { project: 'MoonlightConformance', origin: 'https://github.com/sunfmin/moonlight-protocol.git', root: '' }
const scenario = profile.conformanceScenario
// The variants the reference provider lists: the conformance scenario's, which say nothing of
// text size, and its first in two text sizes, so they differ only in textCategory.
const [first] = scenario.variants
export const LARGEST_TEXT = { ...first, textCategory: 'accessibility3' }
const REFERENCE_VARIANTS = [...scenario.variants, { ...first, textCategory: 'large' }, LARGEST_TEXT]
const errorStatus = Object.fromEntries(profile.errors.map((e) => [e.code, e.status]))
const eventNames = new Set(profile.bidi.events.map((e) => e.name))
const eventModules = new Set(profile.bidi.events.map((e) => e.name.slice(0, e.name.lastIndexOf('.'))))

class WireError extends Error {
  constructor(code, message, data) {
    super(message)
    this.code = code
    this.data = data
  }
}
const fail = (code, message, data) => { throw new WireError(code, message, data) }

// Accepts MAJOR or MAJOR.MINOR when MAJOR matches and MINOR is at most ours.
export function negotiate(asked, served = profile.version) {
  if (asked === undefined) return served
  const [major, minor] = served.split('.').map(Number)
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(asked))
  if (m && Number(m[1]) === major && Number(m[2] ?? 0) <= minor) return served
  fail('session not created', `profile ${asked} is not served`, { reason: 'version-skew', supported: [served] })
}

// A target capability or Select parameter, read as the profile's Target.
const environments = profile.types.Environment.enum
function targetOf(t) {
  if (t === undefined) return undefined
  if (typeof t?.platform !== 'string' || typeof t?.deviceFamily !== 'string') fail('invalid argument', 'a target needs platform and deviceFamily strings')
  if (t.accept !== undefined && !(Array.isArray(t.accept) && t.accept.every((e) => environments.includes(e)))) fail('invalid argument', `a target's accept lists environments: ${environments.join(', ')}`)
  return { platform: t.platform, deviceFamily: t.deviceFamily, ...(t.accept ? { accept: t.accept } : {}) }
}

function templateRoute(command) {
  const names = []
  const pattern = command.path.replace(/\{(\w+)\}/g, (_, n) => { names.push(n); return '([^/]+)' })
  return { ...command, names, regex: new RegExp(`^${pattern}$`) }
}
const routes = [...profile.classic, ...profile.extensions].map(templateRoute)

function png(width, height, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())])
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

class Session {
  // binding is { provider, host, target } of the provider's New Session; host is
  // undefined for a provider older than 1.2.
  constructor(id, variant, emit, binding) {
    this.id = id
    this.emit = emit
    this.binding = binding
    this.subscriptions = new Map()
    this.timeouts = { script: 30000, pageLoad: 300000, implicit: 0 }
    this.pointer = { x: 0, y: 0 }
    this.generation = 0
    this.revision = 0
    this.frame = 0
    this.select(variant)
  }

  select(variant) {
    this.variant = variant
    this.controls = scenario.controls.map((c) => ({ ...c, traits: [...c.traits], value: c.traits.includes('textField') ? '' : undefined }))
    this.status().value = ''
    this.focus = undefined
    this.offsets = new Map()
    this.generation++
    this.changed()
  }

  reload() {
    const previousGeneration = this.generation
    this.generation++
    this.changed()
    this.publish('moonlight:scene.reloaded', { state: this.state(), previousGeneration })
  }

  status() { return this.controls.find((c) => c.semanticId === 'status') }

  changed() {
    this.revision++
    this.frame++
    this.publish('moonlight:scene.frame', this.state())
  }

  state() {
    const { provider, host, target } = this.binding
    const textCategory = (!host?.limitations.includes('fixed-text-size') && this.variant.textCategory) || host?.textCategory
    const observation = host && {
      ...(target ? { target } : {}), runtime: host.runtime, textCategory,
      bounds: { x: 0, y: 0, width: this.variant.width, height: this.variant.height }, scale: host.scale, limitations: host.limitations,
    }
    return { provider, session: this.id, scenario: scenario.id, variant: this.variant, generation: this.generation, revision: this.revision, frame: this.frame, ...(host ? { observation } : {}) }
  }

  handle(index) { return `${this.id}.g${this.generation}.e${index}` }
  ref(index) { return { [ELEMENT_KEY]: this.handle(index) } }

  // A handle of another session is no such element; one of an earlier generation is stale.
  control(handle) {
    const m = /^(.+)\.g(\d+)\.e(\d+)$/.exec(handle)
    if (!m || m[1] !== this.id || !this.controls[Number(m[3])]) fail('no such element', `no element ${handle} in this session`, { reason: 'foreign-handle' })
    if (Number(m[2]) !== this.generation) fail('stale element reference', `element ${handle} is from generation ${m[2]}`, { reason: 'stale-generation', generation: this.generation })
    return Number(m[3])
  }

  label(c) { return c.labels[this.variant.locale] ?? c.labels.en }

  container(c) { return c.container === undefined ? undefined : this.controls.find((x) => x.semanticId === c.container) }

  // A control's rect in the scene, moved by its container's scroll offset.
  rect(c) {
    const box = this.container(c)
    const o = box ? this.offsets.get(box.semanticId) ?? { x: 0, y: 0 } : { x: 0, y: 0 }
    return { ...c.rect, x: c.rect.x - o.x, y: c.rect.y - o.y }
  }

  // A control is in the scene while it overlaps its container's rect.
  visible(c) {
    const box = this.container(c)
    if (!box) return true
    const r = this.rect(c)
    const v = this.rect(box)
    return r.x < v.x + v.width && v.x < r.x + r.width && r.y < v.y + v.height && v.y < r.y + r.height
  }

  find(using, value) {
    if (using !== 'moonlight:semantic-id') fail('invalid argument', `locator strategy ${using} is not in the profile`, { reason: 'unsupported-feature' })
    return this.controls.flatMap((c, i) => (c.semanticId === value && this.visible(c) ? [i] : []))
  }

  inspect() {
    return {
      state: this.state(),
      controls: this.controls.flatMap((c, i) => (this.visible(c) ? [{
        element: this.handle(i), semanticId: c.semanticId, role: c.role, label: this.label(c),
        traits: i === this.focus ? [...c.traits, 'focused'] : c.traits, rect: this.rect(c),
        ...(c.value !== undefined && !c.traits.includes('secure') ? { value: c.value } : {}),
      }] : [])),
    }
  }

  // Runs one input on a control and publishes the action with its outcome.
  input(index, kind, text) {
    const c = this.controls[index]
    if (c.traits.includes('disabled')) fail('element not interactable', `${c.semanticId} is disabled`)
    const changed = new Set()
    if (kind === 'type' || kind === 'clear') {
      if (!c.traits.includes('textField')) fail('element not interactable', `${c.semanticId} takes no text`)
      c.value = kind === 'clear' ? '' : c.value + text
      this.focus = index
      changed.add(c.semanticId)
    } else if (c.traits.includes('textField')) {
      this.focus = index
    } else if (c.semanticId === 'submit') {
      const name = this.controls.find((x) => x.semanticId === 'name').value
      this.status().value = this.variant.locale === 'en' ? `Signed in as ${name}` : `已登录：${name}`
      if (!c.traits.includes('selected')) c.traits.push('selected')
      changed.add('status').add('submit')
    } else if (c.traits.includes('row')) {
      c.traits = c.traits.includes('selected') ? c.traits.filter((t) => t !== 'selected') : [...c.traits, 'selected']
      changed.add(c.semanticId)
    }
    const secure = c.traits.includes('secure')
    this.record({ kind, semanticId: c.semanticId, ...(text !== undefined && !secure ? { text } : {}), redacted: text !== undefined && secure }, changed)
  }

  // Publishes a new frame and the action that made it, with its outcome.
  record(action, changed) {
    this.changed()
    const outcome = { changed: [...changed].sort(), ...(this.focus !== undefined ? { focus: this.controls[this.focus].semanticId } : {}) }
    this.publish('moonlight:scene.action', { state: this.state(), action, outcome })
  }

  // The controls under a point, a control before the container it scrolls in.
  under(x, y) {
    const hits = this.controls.flatMap((c, i) => {
      const r = this.rect(c)
      return this.visible(c) && x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height ? [i] : []
    })
    if (!hits.length) fail('no such element', `no control at ${x},${y}`, { reason: 'missing-target' })
    return hits.sort((a, b) => (this.controls[b].container !== undefined) - (this.controls[a].container !== undefined))
  }

  hitTest(x, y) { return this.under(x, y)[0] }

  // Scrolls the scroll container under a point, its offset held to its content.
  scroll(x, y, deltaX, deltaY) {
    if (![deltaX, deltaY].every(Number.isInteger)) fail('invalid argument', 'deltaX and deltaY must be integers')
    const box = this.under(x, y).map((i) => this.controls[i]).map((c) => (c.traits.includes('scrollable') ? c : this.container(c))).find(Boolean)
    if (!box) fail('element not interactable', `no scroll container at ${x},${y}`, { reason: 'not-scrollable' })
    const content = this.controls.filter((c) => c.container === box.semanticId).map((c) => c.rect)
    const clamp = (v, size) => Math.min(Math.max(v, 0), Math.max(0, size))
    const was = this.offsets.get(box.semanticId) ?? { x: 0, y: 0 }
    const now = {
      x: clamp(was.x + deltaX, Math.max(...content.map((r) => r.x + r.width)) - (box.rect.x + box.rect.width)),
      y: clamp(was.y + deltaY, Math.max(...content.map((r) => r.y + r.height)) - (box.rect.y + box.rect.height)),
    }
    this.offsets.set(box.semanticId, now)
    this.record({ kind: 'scroll', semanticId: box.semanticId, deltaX, deltaY, redacted: false }, now.x !== was.x || now.y !== was.y ? [box.semanticId] : [])
  }

  performActions(sources) {
    for (const source of sources ?? []) {
      for (const a of source.actions ?? []) {
        if (source.type === 'pointer' && a.type === 'pointerMove') {
          const origin = this.origin(a)
          this.pointer = origin ? { x: origin.x + origin.width / 2 + (a.x ?? 0), y: origin.y + origin.height / 2 + (a.y ?? 0) } : { x: a.x ?? 0, y: a.y ?? 0 }
        } else if (source.type === 'pointer' && a.type === 'pointerUp') {
          this.input(this.hitTest(this.pointer.x, this.pointer.y), 'press')
        } else if (source.type === 'wheel' && a.type === 'scroll') {
          const origin = this.origin(a)
          const at = origin ? { x: origin.x + origin.width / 2 + (a.x ?? 0), y: origin.y + origin.height / 2 + (a.y ?? 0) } : { x: a.x, y: a.y }
          if (![at.x, at.y].every(Number.isFinite)) fail('invalid argument', 'a scroll needs x and y')
          this.scroll(at.x, at.y, a.deltaX, a.deltaY)
        } else if (source.type === 'key' && a.type === 'keyDown') {
          if (this.focus === undefined) fail('element not interactable', 'no control has focus')
          this.input(this.focus, 'key', a.value)
        }
      }
    }
  }

  // The rect of an action's element origin, or null for the viewport.
  origin(a) { return a.origin && typeof a.origin === 'object' ? this.rect(this.controls[this.control(a.origin[ELEMENT_KEY])]) : null }

  // A PNG of the scene's look now: it depends on the variant and revision alone, never on the host.
  pixels(width, height) {
    const shade = (this.revision * 37) % 200
    return png(width, height, this.variant.appearance === 'dark' ? [20, 20, 30 + shade / 4] : [235, 235, 55 + shade])
  }

  screenshot(rect) {
    const { width, height } = rect ?? this.variant
    return this.pixels(Math.ceil(width / 10), Math.ceil(height / 10)).toString('base64')
  }

  // The frame's PNG at the host's scale, with the state it was drawn at: no frame comes between.
  capture() {
    const state = this.state()
    const pixelWidth = Math.round(state.observation.bounds.width * state.observation.scale)
    const pixelHeight = Math.round(state.observation.bounds.height * state.observation.scale)
    const bytes = this.pixels(pixelWidth, pixelHeight)
    return { state, image: bytes.toString('base64'), digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, pixelWidth, pixelHeight }
  }

  publish(method, params) {
    if ([...this.subscriptions.values()].some((s) => s.has(method) || s.has(method.slice(0, method.lastIndexOf('.'))))) this.emit(this, { type: 'event', method, params })
  }
}

// Session ids are unique across the reference providers of one process, as a client may hold sessions of several.
let nextSession = 1

// hosts: the runtimes it can bind a session to. legacy: serve profile 1.1, from before
// binding, an app's name and text sizes, as an older provider does. registry: the directory
// it announces itself in while it runs; without one it is a fixture of its caller's alone.
export async function startReferenceProvider({ port = 0, trace = [], hosts = REFERENCE_HOSTS, legacy = false, registry } = {}) {
  const served = legacy ? '1.1' : profile.version
  const PROVIDER = `moonlight-reference/${served}`
  const features = profile.features.filter((f) => !legacy || f !== 'binding')
  const variants = legacy ? scenario.variants : REFERENCE_VARIANTS
  const sessions = new Map()
  const sockets = new Map()
  let nextSubscription = 1
  const record = (entry) => trace.push(JSON.parse(JSON.stringify(entry, (k, v) => (typeof v === 'string' && v.length > 120 ? `${v.slice(0, 40)}…(${v.length} chars)` : v))))
  const send = (ws, message) => { record({ ws: '←', ...message }); ws.send(JSON.stringify(message)) }
  const emit = (session, message) => { for (const ws of sockets.get(session.id) ?? []) send(ws, message) }
  const session = (id) => sessions.get(id) ?? fail('invalid session id', `no session ${id}`)

  const handlers = {
    'Status': () => ({ ready: true, message: 'ready', 'moonlight:provider': PROVIDER, 'moonlight:profiles': [served], ...(legacy ? {} : { 'moonlight:runtimes': hosts.map((h) => h.runtime) }) }),
    'New Session': (_, body) => {
      const caps = { ...body?.capabilities?.alwaysMatch, ...(body?.capabilities?.firstMatch?.[0] ?? {}) }
      const version = negotiate(caps['moonlight:profile'], served)
      if (caps['moonlight:scenario'] !== undefined && caps['moonlight:scenario'] !== scenario.id) fail('session not created', `no scenario ${caps['moonlight:scenario']}`, { reason: 'unknown-scenario' })
      const target = legacy ? undefined : targetOf(caps['moonlight:target'])
      const host = legacy ? undefined : target ? hosts.find((h) => satisfies(h.runtime, target)) : hosts[0]
      if (!legacy && !host) {
        fail('session not created', `no runtime here serves ${target.platform} on ${target.deviceFamily}: connect a provider running on a ${target.deviceFamily} device; a simulator, a virtual machine or another family's host never stands in, and a compatibility mode only where the target accepts compatibility`, { reason: 'target-unavailable', runtimes: hosts.map((h) => h.runtime) })
      }
      const id = `s${nextSession++}`
      sessions.set(id, new Session(id, variants[0], emit, { provider: PROVIDER, host, target }))
      return {
        sessionId: id,
        capabilities: {
          browserName: 'moonlight', 'moonlight:profile': version, 'moonlight:features': features, 'moonlight:provider': PROVIDER,
          ...(legacy ? {} : { 'moonlight:app': REFERENCE_APP }), ...(host ? { 'moonlight:runtime': host.runtime } : {}), ...(target ? { 'moonlight:target': target } : {}),
          ...(caps.webSocketUrl === true ? { webSocketUrl: `ws://127.0.0.1:${server.address().port}/session/${id}` } : {}),
        },
      }
    },
    'Delete Session': (p) => {
      session(p.sessionId)
      sessions.delete(p.sessionId)
      for (const ws of sockets.get(p.sessionId) ?? []) ws.close()
      return null
    },
    'Get Window Handle': (p) => `scene-${session(p.sessionId).id}`,
    'Get Window Handles': (p) => [`scene-${session(p.sessionId).id}`],
    'Get Timeouts': (p) => session(p.sessionId).timeouts,
    'Set Timeouts': (p, body) => { Object.assign(session(p.sessionId).timeouts, body); return null },
    'Get Active Element': (p) => {
      const s = session(p.sessionId)
      if (s.focus === undefined) fail('no such element', 'no control has focus', { reason: 'missing-target' })
      return s.ref(s.focus)
    },
    'Find Element': (p, body) => {
      const s = session(p.sessionId)
      const found = s.find(body.using, body.value)
      if (found.length === 0) fail('no such element', `no control carries semantic ID ${body.value}`, { reason: 'missing-target' })
      if (found.length > 1) fail('invalid selector', `${found.length} controls carry semantic ID ${body.value}`, { reason: 'ambiguous-target', matches: found.length })
      return s.ref(found[0])
    },
    'Find Elements': (p, body) => { const s = session(p.sessionId); return s.find(body.using, body.value).map((i) => s.ref(i)) },
    'Is Element Selected': (p) => { const s = session(p.sessionId); return s.controls[s.control(p.elementId)].traits.includes('selected') },
    'Get Element Text': (p) => {
      const s = session(p.sessionId)
      const c = s.controls[s.control(p.elementId)]
      return c.traits.includes('secure') ? '' : c.value ?? s.label(c)
    },
    'Get Element Rect': (p) => { const s = session(p.sessionId); return s.rect(s.controls[s.control(p.elementId)]) },
    'Is Element Enabled': (p) => { const s = session(p.sessionId); return !s.controls[s.control(p.elementId)].traits.includes('disabled') },
    'Get Computed Role': (p) => { const s = session(p.sessionId); return s.controls[s.control(p.elementId)].role },
    'Get Computed Label': (p) => { const s = session(p.sessionId); return s.label(s.controls[s.control(p.elementId)]) },
    'Element Click': (p) => { const s = session(p.sessionId); s.input(s.control(p.elementId), 'click'); return null },
    'Element Clear': (p) => { const s = session(p.sessionId); s.input(s.control(p.elementId), 'clear'); return null },
    'Element Send Keys': (p, body) => {
      if (typeof body?.text !== 'string') fail('invalid argument', 'text must be a string')
      const s = session(p.sessionId); s.input(s.control(p.elementId), 'type', body.text); return null
    },
    'Perform Actions': (p, body) => { session(p.sessionId).performActions(body?.actions); return null },
    'Release Actions': (p) => { session(p.sessionId); return null },
    'Take Screenshot': (p) => session(p.sessionId).screenshot(),
    'Take Element Screenshot': (p) => { const s = session(p.sessionId); return s.screenshot(s.rect(s.controls[s.control(p.elementId)])) },
    'List Scenarios': (p) => { session(p.sessionId); return { scenarios: [{ id: scenario.id, title: scenario.title, variants }] } },
    'Select': (p, body) => {
      const s = session(p.sessionId)
      if (body?.scenario !== scenario.id) fail('invalid argument', `no scenario ${body?.scenario}`, { reason: 'unknown-scenario' })
      const variant = body.variant ?? variants[0]
      if (!variants.some((v) => JSON.stringify(v) === JSON.stringify(variant))) fail('invalid argument', 'the scenario offers no such variant', { reason: 'unsupported-feature' })
      const bound = s.binding.target
      if (!legacy && body.target !== undefined && JSON.stringify(targetOf(body.target)) !== JSON.stringify(bound)) {
        fail('invalid argument', `the session's target is ${bound ? `${bound.platform} on ${bound.deviceFamily}` : 'none'}; start a new session for another`, { reason: 'target-switch' })
      }
      s.select(variant)
      return s.state()
    },
    'Reset': (p) => { const s = session(p.sessionId); s.select(s.variant); return s.state() },
    'Reload': (p) => { const s = session(p.sessionId); s.reload(); return s.state() },
    'Get State': (p) => session(p.sessionId).state(),
    'Inspect': (p) => session(p.sessionId).inspect(),
    'Capture': (p) => session(p.sessionId).capture(),
  }
  for (const r of routes) if (r.support !== 'unsupported' && !handlers[r.command]) throw new Error(`no handler for ${r.command}`)

  const answer = (res, status, value) => {
    record({ http: '←', status, value })
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' })
    res.end(JSON.stringify({ value }))
  }
  const errorValue = (e) => ({ error: e.code, message: e.message, stacktrace: '', ...(e.data ? { data: e.data } : {}) })

  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      const path = req.url.replace(/\/+$/, '') || '/'
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = undefined }
      record({ http: '→', method: req.method, path, ...(body ? { body } : {}) })
      try {
        if (body === undefined) fail('invalid argument', 'body is not JSON')
        const route = routes.find((r) => r.method === req.method && r.regex.test(path))
        if (!route) fail('unknown command', `${req.method} ${path} is not a command`)
        const params = Object.fromEntries(route.regex.exec(path).slice(1).map((v, i) => [route.names[i], decodeURIComponent(v)]))
        if (params.sessionId) session(params.sessionId)
        if (legacy && route.feature === 'binding') fail('unknown command', `${route.command} is not in profile ${served}`)
        if (route.support === 'unsupported') fail('unsupported operation', `${route.command} is outside the Moonlight profile`, { reason: 'unsupported-feature' })
        answer(res, 200, handlers[route.command](params, body))
      } catch (e) {
        if (!(e instanceof WireError)) e = new WireError('unknown error', String(e?.message ?? e))
        answer(res, errorStatus[e.code], errorValue(e))
      }
    })
  })

  const wss = new WebSocketServer({ server })
  wss.on('connection', (ws, req) => {
    const id = /^\/session\/([^/]+)$/.exec(req.url)?.[1]
    const s = sessions.get(id)
    if (!s) return ws.close(1008, 'no such session')
    record({ ws: 'open', session: id })
    sockets.set(id, new Set([...(sockets.get(id) ?? []), ws]))
    ws.on('close', () => sockets.get(id)?.delete(ws))
    ws.on('message', (data) => {
      let msg
      try { msg = JSON.parse(data) } catch { return send(ws, { type: 'error', id: null, error: 'invalid argument', message: 'not JSON' }) }
      record({ ws: '→', ...msg })
      try {
        send(ws, { type: 'success', id: msg.id, result: bidi(s, msg) })
      } catch (e) {
        if (!(e instanceof WireError)) e = new WireError('unknown error', String(e?.message ?? e))
        send(ws, { type: 'error', id: msg.id, error: e.code, message: e.message })
      }
    })
  })

  function bidi(s, { method, params }) {
    if (method === 'session.status') return { ready: true, message: 'ready' }
    if (method === 'session.subscribe') {
      const events = params?.events ?? []
      if (!events.length || params.contexts || params.userContexts) fail('invalid argument', 'events are required; this profile has no browsing contexts')
      for (const name of events) if (!eventNames.has(name) && !eventModules.has(name)) fail('invalid argument', `no event ${name} in the profile`)
      const subscription = `sub-${nextSubscription++}`
      s.subscriptions.set(subscription, new Set(events))
      return { subscription }
    }
    if (method === 'session.unsubscribe') {
      if (params?.subscriptions) {
        for (const id of params.subscriptions) if (!s.subscriptions.has(id)) fail('invalid argument', `no subscription ${id}`)
        for (const id of params.subscriptions) s.subscriptions.delete(id)
        return {}
      }
      const events = params?.events ?? []
      const holding = [...s.subscriptions.entries()].filter(([, set]) => events.some((e) => set.has(e)))
      if (!events.length || !holding.length) fail('invalid argument', 'not subscribed to those events')
      for (const [id, set] of holding) { for (const e of events) set.delete(e); if (!set.size) s.subscriptions.delete(id) }
      return {}
    }
    fail('unknown command', `${method} is outside the Moonlight profile`)
  }

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}`
  const unregister = registry && register({
    url, pid: process.pid, profile: served, provider: PROVIDER, runtimes: legacy ? [] : hosts.map((h) => h.runtime),
    ...(legacy ? {} : { app: REFERENCE_APP }), package: realpathSync(fileURLToPath(new URL('..', import.meta.url))), started: new Date().toISOString(),
  }, registry)
  return {
    url,
    trace,
    close: () => new Promise((resolve) => { unregister?.(); for (const set of sockets.values()) for (const ws of set) ws.terminate(); wss.close(); server.closeAllConnections(); server.close(resolve) }),
  }
}
