import { startBackend } from './backend.mjs'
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
        engine = await startBackend(data, (backend, threads) => loadRuntime(file, { backend, threads }), progress)
        postMessage({ result: { memoryBytes: engine.memoryBytes, backend: engine.backend, threads: engine.threads } })
        break
      }
      case 'reference': {
        postMessage({ result: await engine.addVoice(data.samples) })
        break
      }
      case 'synthesize': {
        const start = performance.now()
        let firstAudioMs
        const { samples, rate } = await engine.synthesize(data.options, (chunk, rate) => {
          const elapsedMs = performance.now() - start
          firstAudioMs ??= elapsedMs
          // Structured cloning leaves the original PCM intact for the complete WAV.
          if (data.stream) postMessage({ chunk, rate, elapsedMs })
        })
        const elapsedMs = performance.now() - start
        postMessage({ result: { samples, rate, elapsedMs, firstAudioMs, memoryBytes: engine.memoryBytes } }, [samples.buffer])
        break
      }
      default: throw Error('Unknown command')
    }
  } catch (error) {
    postMessage({ error: String(error.message || error), fatal: !engine || error instanceof WebAssembly.RuntimeError })
  }
}
