// The registry of running providers (docs/adr/0010-provider-registry.md): how a provider
// announces itself, how a reader finds those that run, and how the suite starts one.
import { execFileSync, spawn } from 'node:child_process'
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

// The processes that run, by pid: the parent of each, and its state ('Z' a zombie).
function processes() {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,stat='], { encoding: 'utf8' }).trim().split('\n')
  return new Map(rows.map((r) => r.trim().split(/\s+/)).map(([pid, ppid, stat]) => [Number(pid), { ppid: Number(ppid), stat }]))
}

// A process and its descendants that run, each listed by its parent, whatever group or
// session it put itself in; none when the process is gone.
export function processTree(root) {
  const running = [...processes()].filter(([, p]) => !p.stat.startsWith('Z'))
  const tree = running.some(([pid]) => pid === root) ? [root] : []
  for (let i = 0; i < tree.length; i++) tree.push(...running.filter(([, p]) => p.ppid === tree[i]).map(([pid]) => pid))
  return tree
}

const signal = (pid, name) => { try { process.kill(pid, name) } catch {} }

// Ends a process and all it started: stops each, until a listing finds none new, so no
// process starts another while it ends; then kills them and waits until none runs.
async function endTree(root) {
  const stopped = new Set()
  for (let tree = processTree(root); tree.some((p) => !stopped.has(p)); tree = processTree(root)) {
    for (const p of tree.filter((p) => !stopped.has(p))) { signal(p, 'SIGSTOP'); stopped.add(p) }
  }
  for (const p of stopped) signal(p, 'SIGKILL')
  await waitFor(`the processes of ${root} to end`, () => {
    const running = processes()
    return [...stopped].every((p) => !running.has(p) || running.get(p).stat.startsWith('Z'))
  }, 10_000)
}

// Starts a provider by its shell command with stateHome as its XDG_STATE_HOME, and waits
// for the file it registers. stop asks it to stop by SIGTERM and waits for the file to go;
// end kills whatever of it still runs, every process it started too, and waits until none
// does. It runs in the runner's session, so whoever ends the run's session ends it.
export async function startRegistered(command, stateHome, ms = 300_000) {
  const directory = registryDirectory({ XDG_STATE_HOME: stateHome })
  const before = new Set(registered(directory))
  // Its stdin stays open: a provider may take its end for the order to stop.
  const child = spawn(command, { shell: true, stdio: ['pipe', 'ignore', 'pipe'], env: { ...process.env, XDG_STATE_HOME: stateHome } })
  let stderr = ''
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000) })
  // Once the shell is gone its pid may be another's, and what it started has another parent.
  const end = async () => { if (child.exitCode === null && child.signalCode === null) await endTree(child.pid) }
  try {
    const name = await waitFor(`a file in ${directory} from: ${command}`, () => {
      if (child.exitCode !== null) throw new Error(`exited ${child.exitCode} before it registered: ${command}\n${stderr}`)
      return registered(directory).find((n) => !before.has(n))
    }, ms)
    const file = join(directory, name)
    const registration = parsed(file)
    return {
      name, registration, url: registration.url, end, processes: () => processTree(child.pid),
      stop: async () => {
        process.kill(registration.pid, 'SIGTERM')
        await waitFor(`${file} to go after SIGTERM to ${registration.pid}`, () => !registered(directory).includes(name), 10_000)
      },
    }
  } catch (e) { await end(); throw e }
}
