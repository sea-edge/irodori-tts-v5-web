// Run in a dedicated module worker. WORKERFS uses FileReaderSync to read the
// weights in pieces, without staging a second GGUF in the Wasm filesystem.
import { encodeWav } from './wav.mjs'

export async function loadRuntime(file, { threads = 1, backend = 'cpu' } = {}) {
  const parallel = threads > 1
  if (parallel && !globalThis.crossOriginIsolated) throw Error('Shared memory requires cross-origin isolation')
  const { default: create } = await (backend === 'webgpu'
    ? import('./runtime/libspeech-gpu.js')
    : parallel ? import('./runtime/libspeech-threads.js') : import('./runtime/libspeech.js'))
  const m = await create()
  const check = code => {
    if (code) throw Error(m.UTF8ToString(m._speech_last_error()) || 'speech.cpp error ' + code)
  }
  // JSPI can suspend a C call. Keep all pointers alive until it settles.
  async function text(value, call) {
    const ptr = m.stringToNewUTF8(value) >>> 0
    if (!ptr) throw Error('Cannot allocate a Wasm string')
    try { return await call(ptr) } finally { m._free(ptr) }
  }
  // Pointers may be above 2 GiB. Memory can grow inside any C API call.
  async function out(call) {
    const word = m._malloc(4) >>> 0
    if (!word) throw Error('Out of Wasm memory')
    try {
      check(await call(word))
      return m.HEAPU32[word >>> 2]
    } finally { m._free(word) }
  }
  const option = key => text(key, name => out(p => m._speech_option_from_name(name, p)))
  m.FS.mkdir('/weights')
  m.FS.mount(m.WORKERFS, { blobs: [{ name: 'model.gguf', data: file }] }, '/weights')
  let model
  const params = await out(p => m._speech_load_params_new(p))
  try {
    check(m._speech_load_params_set_threads(params, threads))
    if (backend === 'webgpu') await text('gpu', ptr => check(m._speech_load_params_set_device(params, ptr)))
    model = await text('/weights/model.gguf', path => out(p => m._speech_model_load(path, params, p)))
  } finally { m._speech_load_params_free(params) }

  const info = await out(p => m._speech_model_get_info(model, p))
  const rate = m._speech_model_info_sample_rate(info)
  m._speech_model_info_free(info)
  if (rate !== 48000) throw Error('Expected a 48 kHz Irodori model')
  let voices = 0
  return {
    backend, threads,
    get memoryBytes() { return m.HEAPU8.byteLength },
    async addVoice(samples) {
      if (voices >= 12) throw Error('Reload before adding more than 12 references')
      const id = 'reference-' + (voices + 1)
      const path = '/reference.wav'
      m.FS.writeFile(path, encodeWav(samples, rate))
      try {
        check(await text(id, name => text(path, file => m._speech_voice_add(model, name, file))))
        voices++
        return id
      } finally { m.FS.unlink(path) }
    },
    async synthesize({ line, voice = 'none', style, seed, speed }, onChunk) {
      const req = await out(p => m._speech_request_new(model, p))
      const chunks = []
      let callback
      try {
        await text(line, ptr => check(m._speech_request_set_text(req, ptr)))
        const set = async (key, value) => {
          const id = await option(key)
          await text(value, ptr => check(m._speech_request_set_string(req, id, ptr)))
        }
        await set('voice', voice)
        if (style) await set('instructions', style)
        if (seed !== undefined) check(m._speech_request_set_int(req, await option('seed'), BigInt(seed)))
        if (speed !== undefined) check(m._speech_request_set_float(req, await option('speed'), speed))
        callback = m.addFunction((ptr, frames) => {
          const start = ptr >>> 2
          const chunk = m.HEAPF32.slice(start, start + frames)
          chunks.push(chunk)
          if (chunk.length && chunk.every(Number.isFinite)) onChunk?.(chunk, rate)
          return 0
        }, 'iiii')
        check(await m._speech_synthesize(req, callback, 0))
        const samples = new Float32Array(chunks.reduce((n, chunk) => n + chunk.length, 0))
        let offset = 0
        for (const part of chunks) { samples.set(part, offset); offset += part.length }
        if (!samples.length || !samples.every(Number.isFinite)) throw Error('Synthesis returned invalid audio')
        return { samples, rate }
      } finally {
        if (callback !== undefined) m.removeFunction(callback)
        m._speech_request_free(req)
      }
    }
  }
}
