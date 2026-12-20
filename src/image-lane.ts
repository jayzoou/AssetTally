import { fork } from 'node:child_process'
import { Worker } from 'node:worker_threads'
import type { Encoder, Result } from './images.js'

type Args = Parameters<Encoder['optimize']>
export type Reply = {
  id: number
  result?: Result
  error?: string
  stats: Encoder['stats']
  pipeline: Encoder['pipeline']
  updates: [string, unknown][]
}

// A single owner of the queue, codecs and candidate files for this build.
// Only descriptors and completed paths cross threads, never raw surfaces.
export function createLane(owner: Encoder, dir: string, profile: boolean, isolated = false) {
  // Let Node filter process-only flags (heap limits, test runner defaults).
  // Its inherited --input-type breaks file-backed ESM workers, so remove
  // stdin mode only when present and leave the parent process untouched.
  const execArgv = process.execArgv.filter(
    (arg, i, args) =>
      arg !== '--input-type' && !arg.startsWith('--input-type=') && args[i - 1] !== '--input-type',
  )
  const entry = new URL('./image-worker.js', import.meta.url)
  // A thread leaves native codec allocations resident through Vite's render
  // peak. A process can release them first. Only used on cold runtime graphs.
  const worker = isolated
    ? fork(entry, [dir, profile ? '1' : '0'], { execArgv, serialization: 'advanced' })
    : new Worker(entry, {
        workerData: { dir, profile },
        ...(execArgv.length === process.execArgv.length ? {} : { execArgv }),
      })
  const closed =
    worker instanceof Worker
      ? undefined
      : new Promise<void>((done) => {
          // Explicit IPC disconnect need not emit close in Node 22.
          worker.once('exit', () => done())
          worker.once('error', () => {
            if (!worker.pid) done()
          })
        })
  function idle() {
    if (!(worker instanceof Worker)) worker.channel?.unref()
    worker.unref()
  }
  let seq = 0,
    stopped = false
  const pending = new Map<
    number,
    { resolve: (value: Result | undefined) => void; reject: (error: Error) => void }
  >()
  function stop() {
    if (stopped) return
    stopped = true
    for (const job of pending.values()) job.resolve(undefined)
    pending.clear()
  }
  worker.on('error', stop)
  worker.on('exit', stop)
  if (!(worker instanceof Worker)) worker.on('disconnect', stop)
  worker.on('message', (reply: Reply) => {
    const job = pending.get(reply.id)
    if (!job) return
    pending.delete(reply.id)
    if (!pending.size) idle()
    for (const [k, v] of reply.updates) owner.analysis.put(k, v)
    Object.assign(owner.stats, reply.stats)
    Object.assign(owner.pipeline, reply.pipeline)
    if (reply.error !== undefined) job.reject(new Error(reply.error))
    else job.resolve(reply.result)
  })
  idle()
  return {
    run(args: Args) {
      if (stopped) return
      return new Promise<Result | undefined>((resolve, reject) => {
        const id = ++seq
        pending.set(id, { resolve, reject })
        worker.ref()
        try {
          if (worker instanceof Worker) worker.postMessage({ id, args })
          else {
            worker.channel?.ref()
            worker.send({ id, args }, (error) => {
              if (error) stop()
            })
          }
        } catch {
          pending.delete(id)
          if (!pending.size) idle()
          resolve(undefined)
        }
      })
    },
    async close() {
      stop()
      if (worker instanceof Worker) await worker.terminate()
      else {
        worker.ref()
        if (worker.connected) worker.disconnect()
        const timer = setTimeout(() => worker.kill('SIGKILL'), 2000)
        try {
          await closed
        } finally {
          clearTimeout(timer)
        }
        // Sum of high-water marks up to process exit is a conservative
        // ceiling, not an instantaneous sample or the final render peak.
        if (owner.stats.imageProcess)
          owner.stats.encodingRssBound = process.resourceUsage().maxRSS * 1024 + owner.stats.encoderPeakRss
      }
    },
  }
}
