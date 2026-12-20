import { parentPort, workerData } from 'node:worker_threads'
import { Encoder } from './images.js'
import type { Reply } from './image-lane.js'

const port = parentPort
if (!port && !process.send) throw Error('Missing encoder channel')
const { dir, profile } = port ? workerData : { dir: process.argv[2], profile: process.argv[3] === '1' }
const updates: Reply['updates'] = []
const encoder = new Encoder(dir, true, profile, (k, v) => updates.push([k, v]))
encoder.stats.imageWorker = !!port
encoder.stats.imageProcess = !port
async function run({ id, args }: { id: number; args: Parameters<Encoder['optimize']> }) {
  let result, error
  try {
    result = await encoder.optimize(...args)
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  if (!port) encoder.stats.encoderPeakRss = process.resourceUsage().maxRSS * 1024
  const reply: Reply = {
    id,
    result,
    error,
    stats: encoder.stats,
    pipeline: encoder.pipeline,
    updates: updates.splice(0),
  }
  if (port) port.postMessage(reply)
  else if (process.connected) process.send!(reply)
}
if (port) port.on('message', run)
else process.on('message', run)
