// Optional real-model integration. Start scripts/serve.mjs first.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { resolve } from 'node:path'

const file = resolve(process.argv[2])
const base = new URL(process.env.DEMO_URL || 'http://127.0.0.1:8080/')
const backend = process.env.BACKEND || 'auto'
assert(['cpu', 'auto', 'webgpu', 'fallback'].includes(backend))
const gpu = backend === 'webgpu' || backend === 'fallback'
const browser = await chromium.launchPersistentContext('', {
  headless: true,
  channel: gpu ? 'chromium' : undefined,
  args: gpu ? ['--enable-gpu'] : []
})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  let failedGpuImport = false
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (backend === 'fallback' && url.pathname.endsWith('/runtime/libspeech-gpu.js')) {
      failedGpuImport = true
      return route.abort()
    }
    if (url.origin === base.origin || url.protocol === 'blob:') return route.continue()
    errors.push('Unexpected request to ' + url.origin)
    return route.abort()
  })
  await page.goto(base.href)
  const wait = async (selector) => {
    await page.waitForFunction(s => document.querySelector(s).matches(':enabled:not([hidden])') ||
      document.querySelector('#status').classList.contains('error'), selector, { timeout: 180000 })
    assert.equal(await page.locator('#status.error').count(), 0, await page.locator('#status').textContent())
  }
  const checkAudio = async () => {
    await wait('#speak')
    await page.waitForFunction(() => document.querySelector('audio').duration > 0.4)
    const header = await page.evaluate(async () => {
      const wav = await (await fetch(document.querySelector('audio').src)).arrayBuffer()
      return [new TextDecoder().decode(wav.slice(0, 4)), new DataView(wav).getUint32(24, true)]
    })
    assert.deepEqual(header, ['RIFF', 48000])
    console.log(await page.locator('#timing').textContent())
  }
  if (backend === 'cpu') await page.selectOption('#backend', 'cpu')
  await page.setInputFiles('#file', file)
  await wait('#speak')
  const actual = await page.locator('#engine').textContent()
  console.log(actual)
  if (backend === 'webgpu') assert.equal(actual, 'WebGPU')
  if (backend === 'fallback') assert(failedGpuImport, 'Expected an attempted GPU initialization')
  if (backend === 'cpu' || backend === 'fallback') assert.match(actual, /CPU/)
  await page.click('#speak')
  await checkAudio()
  await page.click('#reuse')
  await wait('#speak')
  assert.equal(await page.inputValue('#voice'), 'reference-1')
  await page.fill('#line', '午後は散歩に行きましょう。')
  await page.click('#speak')
  await checkAudio()
  await page.click('#speak')
  await page.click('#cancel')
  await page.waitForFunction(() => document.querySelector('#status').textContent === '中止しました。')
  await wait('#backend')
  assert(await page.isDisabled('#speak'))
  if (backend === 'webgpu') {
    // Require WebGPU directly and compare each streamed frame with the final PCM.
    const fixture = await page.evaluateHandle(() => {
      const input = document.createElement('input')
      input.type = 'file'
      return input
    })
    await fixture.setInputFiles(file)
    const pcm = await page.evaluate(async input => {
      const { Irodori } = await import('./irodori.mjs')
      const engine = new Irodori()
      try {
        await engine.load({ file: input.files[0], backend: 'webgpu' })
        const parts = []
        const result = await engine.synthesize({
          line: 'また明日。今度はどんな本が好きか教えてね。', seed: 42,
          onChunk: part => parts.push(part)
        })
        let frame = 0
        for (const { chunk, rate } of parts) {
          if (rate !== result.rate) throw Error('Sample rate changed')
          for (const x of chunk) if (x !== result.samples[frame++]) throw Error('PCM mismatch')
        }
        return parts.length > 1 && frame === result.samples.length &&
          parts[0].elapsedMs === result.firstAudioMs && result.firstAudioMs <= result.elapsedMs
      } finally { engine.close() }
    }, fixture)
    assert(pcm)
  } else if (!gpu) {
    await page.selectOption('#backend', 'cpu')
    await page.setInputFiles('#file', file)
    await wait('#speak')
    await page.click('#unload')
  }
  assert(await page.isDisabled('#speak'))
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
