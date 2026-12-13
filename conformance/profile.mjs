// The profile as JavaScript reads it, and its extension commands as WebdriverIO commands.
import { readFileSync } from 'node:fs'
import { command } from 'webdriver'

export const profile = JSON.parse(readFileSync(new URL('../profile/moonlight.profile.json', import.meta.url), 'utf8'))

// The web element identifier of WebDriver Classic.
export const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf'

const camel = (s) => s.split(' ').map((w, i) => (i ? w : w.toLowerCase())).join('')

// Adds each extension command to a WebdriverIO browser as moonlight<Command>.
export function addExtensionCommands(browser) {
  for (const x of profile.extensions) {
    const params = x.params ? profile.types[x.params].fields : []
    const name = `moonlight${camel(x.command)[0].toUpperCase()}${camel(x.command).slice(1)}`
    browser.addCommand(name, command(x.method, x.path.replace('{sessionId}', ':sessionId'), {
      command: name,
      ref: x.spec,
      variables: [],
      parameters: params.map((f) => ({ name: f.name, type: f.type === 'string' ? 'string' : 'object', required: !f.optional, description: f.name })),
    }))
  }
  return browser
}

// Equal in every field the profile defines for the type, in any key order.
const same = (type, a, b) => !!a && !!b && profile.types[type].fields.every((f) => JSON.stringify(a[f.name]) === JSON.stringify(b[f.name]))

// The environments a target accepts: those its accept lists, or device alone.
export const accepts = (target, environment) => (target.accept ?? ['device']).includes(environment)

// profile.binding.satisfies: the same platform and device family on device, or the same
// platform in another family's compatibility mode where the target accepts it.
export const satisfies = (runtime, target) =>
  runtime.platform === target.platform && accepts(target, runtime.environment) &&
  (runtime.environment === 'device' ? runtime.deviceFamily === target.deviceFamily : runtime.environment === 'compatibility')

// profile.binding.verify: { environment } when the capture satisfies the target, else { reason }.
export function verify(target, capture, latest) {
  const o = capture.state.observation
  const no = (reason) => ({ reason })
  if (!o) return no('unknown-provenance')
  if (!same('Target', o.target, target) || !satisfies(o.runtime, target)) return no('target-mismatch')
  const within = (pixels, points) => Math.abs(pixels - points * o.scale) < 1
  if (!within(capture.pixelWidth, o.bounds.width) || !within(capture.pixelHeight, o.bounds.height)) return no('inconsistent-observation')
  if (latest) {
    const l = latest.observation
    if (latest.provider !== capture.state.provider || latest.session !== capture.state.session || !l || !same('Target', l.target, o.target) || !same('Runtime', l.runtime, o.runtime)) return no('inconsistent-observation')
    if (capture.state.frame < latest.frame) return no('stale-observation')
  }
  return { environment: o.runtime.environment }
}

// What a shared verification expects verify to answer.
export const expected = (v) => (v.expect ? { reason: v.expect } : { environment: v.satisfied })
