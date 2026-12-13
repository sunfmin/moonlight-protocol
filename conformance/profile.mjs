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
