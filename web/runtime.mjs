// Run in a dedicated module worker. WORKERFS uses FileReaderSync to read the
// weights in pieces, without staging a second GGUF in the Wasm filesystem.
import { encodeWav } from './wav.mjs'

export async function loadRuntime(file, { threads = 1 } = {}) {
  const parallel = threads > 1
  if (parallel && !globalThis.crossOriginIsolated) throw Error('Shared memory requires cross-origin isolation')
  const { default: create } = parallel
    ? await import('./runtime/libspeech-threads.js')
    : await import('./runtime/libspeech.js')
  const m = await create()
  const check = code => {
    if (code) throw Error(m.UTF8ToString(m._speech_last_error()) || 'speech.cpp error ' + code)
  }
  function text(value, call) {
    const ptr = m.stringToNewUTF8(value) >>> 0
    if (!ptr) throw Error('Cannot allocate a Wasm string')
    try { return call(ptr) } finally { m._free(ptr) }
  }
  // Pointers may be above 2 GiB. Memory can grow inside any C API call.
  function out(call) {
    const word = m._malloc(4) >>> 0
    if (!word) throw Error('Out of Wasm memory')
    try {
      check(call(word))
      return m.HEAPU32[word >>> 2]
    } finally { m._free(word) }
  }
  const option = key => text(key, name => out(p => m._speech_option_from_name(name, p)))
  m.FS.mkdir('/weights')
  m.FS.mount(m.WORKERFS, { blobs: [{ name: 'model.gguf', data: file }] }, '/weights')
  let model
  const params = out(p => m._speech_load_params_new(p))
  try {
    check(m._speech_load_params_set_threads(params, threads))
    model = text('/weights/model.gguf', path => out(p => m._speech_model_load(path, params, p)))
  } finally { m._speech_load_params_free(params) }

  const info = out(p => m._speech_model_get_info(model, p))
  const rate = m._speech_model_info_sample_rate(info)
  m._speech_model_info_free(info)
  if (rate !== 48000) throw Error('Expected a 48 kHz Irodori model')
  let voices = 0
  return {
    get memoryBytes() { return m.HEAPU8.byteLength },
    addVoice(samples) {
      if (voices >= 12) throw Error('Reload before adding more than 12 references')
      const id = 'reference-' + (voices + 1)
      const path = '/reference.wav'
      m.FS.writeFile(path, encodeWav(samples, rate))
      try {
        text(id, name => text(path, file => check(m._speech_voice_add(model, name, file))))
        voices++
        return id
      } finally { m.FS.unlink(path) }
    },
    synthesize({ line, voice = 'none', style, seed, speed }) {
      const req = out(p => m._speech_request_new(model, p))
      const chunks = []
      let callback
      try {
        text(line, ptr => check(m._speech_request_set_text(req, ptr)))
        const set = (key, value) => text(value, ptr => check(m._speech_request_set_string(req, option(key), ptr)))
        set('voice', voice)
        if (style) set('instructions', style)
        if (seed !== undefined) check(m._speech_request_set_int(req, option('seed'), BigInt(seed)))
        if (speed !== undefined) check(m._speech_request_set_float(req, option('speed'), speed))
        callback = m.addFunction((ptr, frames) => {
          const start = ptr >>> 2
          chunks.push(m.HEAPF32.slice(start, start + frames))
          return 0
        }, 'iiii')
        check(m._speech_synthesize(req, callback, 0))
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
