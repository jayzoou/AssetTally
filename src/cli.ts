#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { verify, verificationLines, verificationStatus } from './verify.js'

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: 'string' },
      path: { type: 'string', multiple: true },
      browser: { type: 'string' },
      baseline: { type: 'string' },
      report: { type: 'string' },
      'ready-selector': { type: 'string' },
      runs: { type: 'string' },
      spa: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help || positionals[0] !== 'verify' || positionals.length !== 2) {
    console.log(
      'assettally verify <dir> [--base /] [--path /] [--spa] [--browser path] [--runs n] [--ready-selector css] [--baseline file] [--report directory]',
    )
    if (!values.help) process.exitCode = 2
    return
  }
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'string' && !value.trim()) throw Error('Empty option --' + key)
  }
  const dest = resolve(values.report ?? '.assettally')
  const result = await verify(
    positionals[1],
    {
      ...(values['ready-selector'] && { readySelector: values['ready-selector'] }),
      ...(values.spa && { spa: true }),
      ...(values.path && { paths: values.path }),
      ...(values.base && { base: values.base }),
      ...(values.browser && { executablePath: values.browser }),
      ...(values.baseline && { baseline: values.baseline }),
      ...(values.runs && { runs: Number(values.runs) }),
    },
    dest,
  )
  for (const line of verificationLines(result)) console.log(line)
  console.log(verificationStatus(result.status), resolve(dest, 'report.html'))
  process.exitCode = result.status === 'failed' ? 1 : result.status === 'inconclusive' ? 2 : 0
}
main().catch((e) => {
  console.error('[AssetTally]', String(e))
  process.exitCode = 2
})
