// The registry of running providers (docs/adr/0010-provider-registry.md): how a provider
// announces itself, how a reader finds those that run, and how the suite starts one.
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import Ajv from 'ajv/dist/2020.js'
import { profile } from './profile.mjs'

const schema = JSON.parse(readFileSync(new URL('../profile/registration.schema.json', import.meta.url), 'utf8'))

// Whether a value is a Registration by the schema; isRegistration.errors says why not.
export const isRegistration = new Ajv().compile(schema)

// The registry directory of an environment. XDG has a relative path ignored.
export function registryDirectory(env = process.env) {
  const state = env.XDG_STATE_HOME
  return join(state && isAbsolute(state) ? state : join(homedir(), '.local', 'state'), profile.registry.directory)
}

// The one name a provider's file has: no two running providers share a pid and a port.
export const fileName = ({ pid, url }) => `${pid}-${new URL(url).port}.json`

// Announces a provider that already listens; returns what removes its file again.
export function register(registration, directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = join(directory, fileName(registration))
  const partial = join(directory, `.${fileName(registration)}.partial`)
  writeFileSync(partial, JSON.stringify(registration, null, 2) + '\n', { mode: 0o600 })
  renameSync(partial, file)
  return () => rmSync(file, { force: true })
}

// The names of the registrations in a directory, none when no provider ever made it.
export function registered(directory) {
  try { return readdirSync(directory).filter((n) => n.endsWith('.json') && !n.startsWith('.')) } catch (e) {
    if (e.code === 'ENOENT') return []
    throw e
  }
}

function parsed(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined }
}

function alive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code !== 'ESRCH' }
}

// 'running' when the url answers as the provider the file names, 'gone' when nothing
// listens there, else 'unknown': busy, or another server on its port.
async function probe({ url, profile: version, provider }) {
  try {
    const res = await fetch(`${url}/status`, { redirect: 'error', signal: AbortSignal.timeout(2000) })
    const { value } = await res.json()
    return value?.['moonlight:profiles']?.includes?.(version) && value['moonlight:provider'] === provider ? 'running' : 'unknown'
  } catch (e) { return e.cause?.code === 'ECONNREFUSED' ? 'gone' : 'unknown' }
}

// The registrations of the providers that run. Removes a file only when its provider is
// surely gone; one it cannot read or judge it leaves, for a newer reader or a later look.
export async function runningProviders(directory = registryDirectory()) {
  const found = await Promise.all(registered(directory).map(async (name) => {
    const file = join(directory, name)
    const registration = parsed(file)
    if (!isRegistration(registration)) return undefined
    const state = alive(registration.pid) ? await probe(registration) : 'gone'
    if (state === 'gone') rmSync(file, { force: true })
    return state === 'running' ? registration : undefined
  }))
  return found.filter(Boolean)
}

async function waitFor(what, read, ms) {
  for (const end = Date.now() + ms; ;) {
    const got = read()
    if (got) return got
    if (Date.now() > end) throw new Error(`timed out after ${ms / 1000} s waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

// Starts a provider by its shell command with stateHome as its XDG_STATE_HOME, and waits
// for the file it registers. stop asks it to stop by SIGTERM and waits for the file to go;
// end kills whatever of it still runs.
export async function startRegistered(command, stateHome, ms = 300_000) {
  const directory = registryDirectory({ XDG_STATE_HOME: stateHome })
  const before = new Set(registered(directory))
  // Its stdin stays open: a provider may take its end for the order to stop.
  const child = spawn(command, { shell: true, detached: true, stdio: ['pipe', 'ignore', 'pipe'], env: { ...process.env, XDG_STATE_HOME: stateHome } })
  let stderr = ''
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000) })
  const end = () => { try { process.kill(-child.pid, 'SIGKILL') } catch {} }
  try {
    const name = await waitFor(`a file in ${directory} from: ${command}`, () => {
      if (child.exitCode !== null) throw new Error(`exited ${child.exitCode} before it registered: ${command}\n${stderr}`)
      return registered(directory).find((n) => !before.has(n))
    }, ms)
    const file = join(directory, name)
    const registration = parsed(file)
    return {
      name, registration, url: registration.url, end,
      stop: async () => {
        process.kill(registration.pid, 'SIGTERM')
        await waitFor(`${file} to go after SIGTERM to ${registration.pid}`, () => !registered(directory).includes(name), 10_000)
      },
    }
  } catch (e) { end(); throw e }
}
