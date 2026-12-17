#!/usr/bin/env node
// Runs the conformance suite with the pinned WebdriverIO client.
const usage = `usage: moonlight-conformance [--provider <url> | --start <command>] [--trace <file>] [--only <text>]
       moonlight-conformance --serve <port>
       moonlight-conformance --list

Without --provider, starts the reference provider on 127.0.0.1 and runs against it.
With --provider, runs against a live provider at that URL (its WebDriver root).
With --start, starts the provider by that shell command, finds it by the file it
registers (docs/adr/0010-provider-registry.md), runs against it and stops it with SIGTERM;
the command runs with a registry of its own, under a temporary XDG_STATE_HOME. Only so
are the cases on registering checked for a provider other than the reference.
--trace writes the reference provider's wire exchange as JSON lines.
--only runs the cases whose name contains the text.
--list prints the case names, one per line.
--serve runs only the reference provider on 127.0.0.1:<port> (0: a free one), registered
under XDG_STATE_HOME, until interrupted or terminated.
A case that needs another reference provider beside the one under test (a host with
no iPhone, an older peer) is skipped against --provider, and says so; so is the one
on text sizes when the provider lists no two variants that differ only in textCategory.
Exits 0 when every case passes or is skipped, 1 when one fails.`
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { cases } from './suite.mjs'
import { startReferenceProvider } from './provider.mjs'
import { registryDirectory, startRegistered } from './registry.mjs'

// The version of the WebdriverIO package this run loaded, from its package.json.
function clientVersion() {
  for (let dir = new URL('.', import.meta.resolve('webdriverio')); dir.pathname !== '/'; dir = new URL('..', dir)) {
    try {
      const pkg = JSON.parse(readFileSync(new URL('package.json', dir), 'utf8'))
      if (pkg.name === 'webdriverio') return pkg.version
    } catch {}
  }
  return 'unknown'
}

const args = process.argv.slice(2)
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1] }
if (args.includes('--help') || args.includes('-h')) { console.log(usage); process.exit(0) }
if (args.includes('--list')) { console.log(cases.map(([name]) => name).join('\n')); process.exit(0) }
if (opt('--serve')) {
  const starting = startReferenceProvider({ port: Number(opt('--serve')), registry: registryDirectory() })
  // Set before it registers, so no signal finds it registered and unable to clean up.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, async () => { await (await starting).close(); process.exit(0) })
  console.log(`reference provider at ${(await starting).url}`)
  await new Promise(() => {})
}
if (opt('--provider') && opt('--start')) { console.error('--provider runs against a provider that runs, --start starts one; give one of them'); process.exit(2) }
if (opt('--trace') && (opt('--provider') || opt('--start'))) { console.error('--trace records the reference provider; drop --provider and --start'); process.exit(2) }

const reference = opt('--provider') || opt('--start') ? null : await startReferenceProvider()
const stateHome = opt('--start') && mkdtempSync(join(tmpdir(), 'moonlight-conformance-'))
const own = stateHome && await startRegistered(opt('--start'), stateHome).catch((e) => {
  rmSync(stateHome, { recursive: true, force: true })
  console.error(e.message)
  process.exit(1)
})
const url = opt('--provider') ?? (own ?? reference).url
// The command that starts another instance of the provider under test.
const command = opt('--start') ?? (reference && `"${process.execPath}" "${import.meta.filename}" --serve 0`)
const selected = cases.filter(([name]) => !opt('--only') || name.includes(opt('--only')))
console.log(`moonlight conformance: ${selected.length} cases against ${reference ? 'the reference provider' : url}`)
let failed = 0
const t0 = performance.now()
for (const [i, [name, run]] of selected.entries()) {
  const started = []
  // start: another reference provider beside the one under test, only when that is the reference.
  const start = reference && (async (options) => { const p = await startReferenceProvider(options); started.push(p); return p })
  const ctx = { url, opened: [], start, command }
  const t = performance.now()
  let error
  try { await run(ctx) } catch (e) { error = e }
  for (const b of ctx.opened) await b.deleteSession().catch(() => {})
  for (const p of started) await p.close()
  const ms = Math.round(performance.now() - t)
  if (error?.skip) console.log(`ok ${i + 1} - ${name} # SKIP ${error.message}`)
  else if (error) {
    failed++
    console.log(`not ok ${i + 1} - ${name} (${ms} ms)\n  ${String(error.stack ?? error).split('\n').slice(0, 4).join('\n  ')}`)
  } else console.log(`ok ${i + 1} - ${name} (${ms} ms)`)
}
console.log(`${selected.length - failed}/${selected.length} passed in ${Math.round(performance.now() - t0)} ms`)
if (reference) {
  if (opt('--trace')) {
    const header = { trace: 'Moonlight conformance suite, WebdriverIO against the reference provider over loopback', client: `webdriverio ${clientVersion()}`, node: process.version, command: 'node conformance/run.mjs --trace <file>', passed: selected.length - failed, cases: selected.length }
    writeFileSync(opt('--trace'), [header, ...reference.trace].map((e) => JSON.stringify(e)).join('\n') + '\n')
  }
  await reference.close()
}
if (own) {
  try { await own.stop() } catch (e) { failed++; console.log(`the provider did not stop: ${e.message}`) }
  await own.end()
  rmSync(stateHome, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
