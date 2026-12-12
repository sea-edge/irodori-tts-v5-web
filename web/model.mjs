export const MODEL = Object.freeze({
  name: 'Irodori-TTS-1.3B-MF-v5-Q4_K.gguf',
  repo: 'sakasegawa/Irodori-TTS-v5-Small-MF-GGUF',
  revision: '6b7f6db8ff613a2c176af66abca74abef3164246',
  bytes: 1108770528,
  sha256: '04279db8bf205dbc6a5f03c682c947ff10bf4d21ef78a0654ec7528c3c55d929',
})
export const modelURL = 'https://huggingface.co/' + MODEL.repo + '/resolve/' + MODEL.revision + '/' + MODEL.name
const cacheKey = 'irodori-web-gguf-v1'

export async function verifyModel(blob, spec = MODEL) {
  if (blob.size !== spec.bytes) throw Error('ファイルサイズが違います。' + spec.name + ' を選んでください。')
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  if (hex !== spec.sha256) throw Error('モデルのSHA-256が一致しません。配布元から再取得してください。')
}

export async function clearModelCache() {
  if ('caches' in globalThis) await caches.delete(cacheKey)
}

export async function hasCachedModel() {
  try { return Boolean(await caches.match(modelURL, { cacheName: cacheKey })) } catch { return false }
}

export async function getModel(localFile, progress, cacheOnly = false) {
  let store, hit
  if (!localFile) {
    try {
      store = await caches.open(cacheKey)
      hit = await store.match(modelURL)
    } catch { /* A local file and direct download also work without persistent storage. */ }
  }
  if (cacheOnly && !hit && !localFile) throw Error('保存済みモデルが見つかりません。再取得するかファイルを選択してください。')
  let blob = localFile
  if (!blob) {
    const phase = hit ? 'cache' : 'download'
    progress(phase, 0)
    const source = hit || await fetch(modelURL, { credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!source.ok || !source.body) throw Error('モデルを取得できません。GGUFファイルを選択してください。')
    let loaded = 0
    const stream = source.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        const before = Math.floor(loaded * 100 / MODEL.bytes)
        loaded += chunk.byteLength
        if (loaded > MODEL.bytes) throw Error('モデルが想定サイズを超えています。')
        const percent = Math.floor(loaded * 100 / MODEL.bytes)
        if (percent !== before) progress(phase, percent)
        controller.enqueue(chunk)
      }
    }))
    blob = await new Response(stream).blob()
  }
  progress('verify')
  try { await verifyModel(blob) }
  catch (error) {
    if (hit) await store.delete(modelURL)
    throw error
  }
  if (!localFile && !hit) {
    try { await store.put(modelURL, new Response(blob)) }
    catch { progress('uncached') }
  }
  return blob
}
