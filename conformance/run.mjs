#!/usr/bin/env node
// Runs the conformance suite with the pinned WebdriverIO client.
const usage = `usage: moonlight-conformance [--provider <url>] [--trace <file>] [--only <text>]
       moonlight-conformance --serve <port>
       moonlight-conformance --list

Without --provider, starts the reference provider on 127.0.0.1 and runs against it.
With --provider, runs against a live provider at that URL (its WebDriver root).
--trace writes the reference provider's wire exchange as JSON lines.
--only runs the cases whose name contains the text.
--list prints the case names, one per line.
--serve runs only the reference provider on 127.0.0.1:<port>, until interrupted.
A case that needs another reference provider beside the one under test (a host with
no iPhone, an older peer) is skipped against --provider, and says so; so is the one
on text sizes when the provider lists no two variants that differ only in textCategory.
Exits 0 when every case passes or is skipped, 1 when one fails.`
import { readFileSync, writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { cases } from './suite.mjs'
import { startReferenceProvider } from './provider.mjs'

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
  const { url } = await startReferenceProvider({ port: Number(opt('--serve')) })
  console.log(`reference provider at ${url}`)
  await new Promise(() => {})
}
if (opt('--trace') && opt('--provider')) { console.error('--trace records the reference provider; drop --provider'); process.exit(2) }

const reference = opt('--provider') ? null : await startReferenceProvider()
const url = opt('--provider') ?? reference.url
const selected = cases.filter(([name]) => !opt('--only') || name.includes(opt('--only')))
console.log(`moonlight conformance: ${selected.length} cases against ${reference ? 'the reference provider' : url}`)
let failed = 0
const t0 = performance.now()
for (const [i, [name, run]] of selected.entries()) {
  const started = []
  // start: another reference provider beside the one under test, only when that is the reference.
  const start = reference && (async (options) => { const p = await startReferenceProvider(options); started.push(p); return p })
  const ctx = { url, opened: [], start }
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
process.exit(failed ? 1 : 0)
