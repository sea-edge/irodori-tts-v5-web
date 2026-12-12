import { getModel } from './model.mjs'
import { loadRuntime } from './runtime.mjs'

let engine
const progress = (phase, percent) => postMessage({ phase, percent })

self.onmessage = async ({ data }) => {
  try {
    switch (data.type) {
      case 'load': {
        if (engine) throw Error('Already loaded')
        const file = await getModel(data.file, progress, data.cacheOnly)
        progress('load')
        engine = await loadRuntime(file, { threads: data.threads })
        postMessage({ result: { memoryBytes: engine.memoryBytes, threads: data.threads } })
        break
      }
      case 'reference': {
        postMessage({ result: engine.addVoice(data.samples) })
        break
      }
      case 'synthesize': {
        const start = performance.now()
        const { samples, rate } = engine.synthesize(data.options)
        const elapsedMs = performance.now() - start
        postMessage({ result: { samples, rate, elapsedMs, memoryBytes: engine.memoryBytes } }, [samples.buffer])
        break
      }
      default: throw Error('Unknown command')
    }
  } catch (error) {
    postMessage({ error: String(error.message || error), fatal: !engine || error instanceof WebAssembly.RuntimeError })
  }
}
