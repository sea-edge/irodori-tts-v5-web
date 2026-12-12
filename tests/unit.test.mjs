import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Irodori, validateOptions, encodeWav } from '../web/irodori.mjs'
import { supportsWebGPU, startBackend } from '../web/backend.mjs'
import { getModel, verifyModel } from '../web/model.mjs'

test('PCM is encoded as mono little-endian signed 16-bit WAV', () => {
  const samples = new Float32Array([-2, 0, 1, 2])
  const bytes = encodeWav(samples)
  const view = new DataView(bytes.buffer)
  assert.equal(Buffer.from(bytes.subarray(0, 4)).toString(), 'RIFF')
  assert.equal(view.getUint32(4, true), 44)
  assert.equal(view.getUint16(22, true), 1)
  assert.equal(view.getUint32(24, true), 48000)
  assert.equal(view.getUint32(40, true), 8)
  assert.deepEqual([44,46,48,50].map(n => view.getInt16(n, true)), [-32767, 0, 16384, 32767])
  assert.throws(() => encodeWav(new Float32Array([NaN])))
})

test('model verification checks size and SHA-256', async () => {
  const spec = { name: 'test', bytes: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' }
  await verifyModel(new Blob(['abc']), spec)
  await assert.rejects(verifyModel(new Blob(['abd']), spec), /SHA-256/)
  await assert.rejects(verifyModel(new Blob(['x']), spec), /test/)
})

test('a missing cache entry never triggers an implicit download in cache-only mode', async () => {
  await assert.rejects(getModel(undefined, () => {}, true), /保存済み/)
})

test('input validation runs before calling Wasm', () => {
  const options = { line: ' おはよう ', seed: 0 }
  assert.deepEqual(validateOptions(options), { line: 'おはよう', seed: 0, speed: 1, voice: 'none', style: '' })
  for (const bad of [{ line: ' ' }, { line: 'a\0b' }, { line: '猫'.repeat(161) }, { speed: 10 }, { seed: 0.5 }, { style: 1 }, { voice: 'x' }]) {
    assert.throws(() => validateOptions({ ...options, ...bad }))
  }
})

test('an engine must be loaded and cannot accept silent reference audio', async () => {
  const tts = new Irodori()
  assert.equal(tts.ready, false)
  await assert.rejects(tts.synthesize({ line: 'こんにちは' }), /Load/)
  await assert.rejects(tts.addReference(new Float32Array(24000)), /non-silent/)
  tts.close()
})

for (const target of ['libspeech', 'libspeech-threads', 'libspeech-gpu']) {
  test(target + ' is a valid Wasm module with no local build directory', async () => {
    const data = await readFile(new URL('../web/runtime/' + target + '.wasm', import.meta.url))
    assert(WebAssembly.validate(data))
    assert(!data.includes(Buffer.from(process.cwd())))
    for (const prefix of ['/Users/', '/private/tmp/', '/home/']) assert(!data.includes(Buffer.from(prefix)))
  })
}

test('WebGPU requires JSPI, a working adapter and shader-f16', async () => {
  const env = {
    WebAssembly: { promising() {}, Suspending() {} },
    navigator: { gpu: { requestAdapter: async () => ({ features: new Set(['shader-f16']) }) } }
  }
  assert(await supportsWebGPU(env))
  assert.equal(await supportsWebGPU({ ...env, WebAssembly: {} }), false)
  for (const adapter of [null, { features: new Set() }]) {
    env.navigator.gpu.requestAdapter = async () => adapter
    assert.equal(await supportsWebGPU(env), false)
  }
  env.navigator.gpu.requestAdapter = async () => { throw Error('device unavailable') }
  assert.equal(await supportsWebGPU(env), false)
})

test('auto falls back on initialization errors, explicit backend requests stay strict', async () => {
  const calls = []
  const open = async (backend, threads) => {
    calls.push([backend, threads])
    if (backend === 'webgpu') throw Error('device lost')
    return backend
  }
  const run = (backend, probe) => startBackend({ backend, threads: 4 }, open, phase => calls.push(phase), probe)
  const yes = async () => true
  assert.equal(await run('auto', yes), 'cpu')
  assert.deepEqual(calls.splice(0), [['webgpu', 1], 'fallback', ['cpu', 4]])
  assert.equal(await run('auto', async () => false), 'cpu')
  assert.deepEqual(calls.splice(0), ['fallback', ['cpu', 4]])
  await assert.rejects(run('webgpu', yes), /device lost/)
  assert.deepEqual(calls.splice(0), [['webgpu', 1]])
  assert.equal(await run('cpu', async () => assert.fail('unexpected GPU probe')), 'cpu')
  assert.deepEqual(calls, [['cpu', 4]])
  assert.equal(await startBackend({ backend: 'auto' }, async b => b, assert.fail, yes), 'webgpu')
  await assert.rejects(new Irodori().load({ backend: 'other' }), /cpu, webgpu or auto/)
})

test('PCM chunks do not finish the request, and close rejects an active stream', async t => {
  const previous = globalThis.Worker
  t.after(() => {
    if (previous === undefined) delete globalThis.Worker
    else globalThis.Worker = previous
  })
  let worker
  globalThis.Worker = class {
    constructor() { worker = this }
    postMessage(message) { this.request = structuredClone(message) }
    send(data) { this.onmessage({ data }) }
    terminate() { this.stopped = true }
  }
  const tts = new Irodori()
  const loading = tts.load({ backend: 'auto' })
  assert.equal(worker.request.backend, 'auto')
  worker.send({ result: { backend: 'webgpu' } })
  assert.equal((await loading).backend, 'webgpu')
  await assert.rejects(tts.synthesize({ line: '声', onChunk: true }), /function/)
  const chunks = []
  const options = { line: '声', onChunk: part => chunks.push(part) }
  const done = tts.synthesize(options)
  assert.equal(worker.request.stream, true)
  const chunk = new Float32Array([0.25, 0.125])
  const part = { chunk, rate: 48000, elapsedMs: 42 }
  worker.send(part)
  await assert.rejects(tts.synthesize(options), /previous operation/)
  assert.deepEqual(chunks, [part])
  worker.send({ result: { samples: chunk, rate: 48000, elapsedMs: 45, firstAudioMs: 42 } })
  assert.deepEqual((await done).samples, chunk)
  const cancelled = tts.synthesize(options)
  tts.close()
  await assert.rejects(cancelled, { name: 'AbortError' })
  assert(worker.stopped)
})
