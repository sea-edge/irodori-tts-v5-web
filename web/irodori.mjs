export { clearModelCache, hasCachedModel, modelURL, MODEL } from './model.mjs'
export { encodeWav } from './wav.mjs'

function checkText(value, limit, name) {
  if (typeof value !== 'string' || value.includes('\0') || Array.from(value).length > limit)
    throw TypeError(name + ' must be a string of up to ' + limit + ' characters')
}

export function validateOptions({ line, style = '', speed = 1, seed, voice = 'none' }) {
  checkText(line, 160, 'line')
  checkText(style, 100, 'style')
  if (!line.trim()) throw Error('Empty text')
  if (typeof voice !== 'string' || !/^(none|reference-\d+)$/.test(voice)) throw Error('Unknown voice')
  if (seed !== undefined && (!Number.isSafeInteger(seed) || seed < 0)) throw RangeError('Invalid seed')
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) throw RangeError('Invalid speed')
  return { line: line.trim(), voice, style: style.trim(), speed, seed }
}

export class Irodori {
  #worker
  #pending
  #loaded = false

  async load({ file, cacheOnly = false, backend = 'cpu', threads = globalThis.crossOriginIsolated ? 4 : 1, onProgress } = {}) {
    if (this.#worker) throw Error('Already started')
    if (!['cpu', 'webgpu', 'auto'].includes(backend)) throw RangeError('Expected cpu, webgpu or auto')
    if (!Number.isInteger(threads) || threads < 1 || threads > 4) throw RangeError('Expected 1–4 threads')
    if (backend !== 'webgpu' && threads > 1 && !globalThis.crossOriginIsolated) throw Error('Shared memory needs COOP and COEP headers')
    this.#worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' })
    this.#worker.onerror = event => this.close(new Error(event.message || 'Worker failed to start'))
    this.#worker.onmessage = ({ data }) => {
      if (data.phase) { onProgress?.(data); return }
      if (data.fatal) { this.close(new Error(data.error)); return }
      const pending = this.#pending
      if (data.chunk) {
        try { pending.onChunk(data) }
        catch (error) { this.close(error) }
        return
      }
      this.#pending = undefined
      if (data.error) pending.reject(new Error(data.error))
      else pending.resolve(data.result)
    }
    try {
      const info = await this.#run({ type: 'load', file, threads, cacheOnly, backend })
      this.#loaded = true
      return info
    } catch (error) { this.close(); throw error }
  }

  get ready() { return this.#loaded }

  async addReference(samples) {
    if (!(samples instanceof Float32Array) || samples.length < 24000 || samples.length > 48000 * 20 ||
        !samples.every(Number.isFinite) || !samples.some(x => Math.abs(x) > 0.001))
      throw Error('Use 0.5–20 seconds of non-silent mono PCM at 48 kHz')
    return this.#run({ type: 'reference', samples })
  }

  async synthesize(options) {
    const { onChunk } = options
    if (onChunk !== undefined && typeof onChunk !== 'function') throw TypeError('Expected a function for onChunk')
    return this.#run({ type: 'synthesize', options: validateOptions(options), stream: !!onChunk }, onChunk)
  }

  #run(message, onChunk) {
    if (!this.#worker || (message.type !== 'load' && !this.ready)) throw Error('Load the model first')
    if (this.#pending) throw Error('Wait for the previous operation')
    return new Promise((resolve, reject) => {
      this.#worker.postMessage(message)
      this.#pending = { resolve, reject, onChunk }
    })
  }

  close(reason = new DOMException('Stopped', 'AbortError')) {
    this.#worker?.terminate()
    this.#pending?.reject(reason)
    this.#worker = this.#pending = undefined
    this.#loaded = false
  }
}
