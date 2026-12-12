// Optional real-model integration. Start scripts/serve.mjs first.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { resolve } from 'node:path'

const file = resolve(process.argv[2])
const base = new URL(process.env.DEMO_URL || 'http://127.0.0.1:8080/')
const browser = await chromium.launchPersistentContext('', { headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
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
  await page.setInputFiles('#file', file)
  await wait('#speak')
  await page.click('#speak')
  await checkAudio()
  await page.click('#reuse')
  await wait('#speak')
  assert.equal(await page.inputValue('#voice'), 'reference-1')
  await page.fill('#line', '午後は散歩に行きましょう。')
  await page.click('#speak')
  await checkAudio()
  await page.click('#unload')
  assert(await page.isDisabled('#speak'))
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
