import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Irodori, validateOptions, encodeWav } from '../web/irodori.mjs'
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

for (const target of ['libspeech', 'libspeech-threads']) {
  test(target + ' is a valid Wasm module with no local build directory', async () => {
    const data = await readFile(new URL('../web/runtime/' + target + '.wasm', import.meta.url))
    assert(WebAssembly.validate(data))
    assert(!data.includes(Buffer.from(process.cwd())))
  })
}
