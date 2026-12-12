import { Irodori, encodeWav, clearModelCache, hasCachedModel, MODEL } from './irodori.mjs'

const $ = selector => document.querySelector(selector)
const tts = new Irodori()
const player = $('audio')
let output, objectURL, cached = false, stored = false, busy = false
const threads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
$('#weights').href = 'https://huggingface.co/' + MODEL.repo + '/tree/' + MODEL.revision

function report(text, error = false) {
  $('#status').textContent = text
  $('#status').classList.toggle('error', error)
}

function drawState() {
  $('#load').hidden = $('#selectFile').hidden = tts.ready
  $('#unload').hidden = $('#engine').hidden = !tts.ready
  $('.backend').hidden = tts.ready
  $('#forget').hidden = !cached || tts.ready
  $('#load').textContent = cached ? '保存済みモデルを開く' : 'モデルを取得'
  $('#hint').textContent = tts.ready
    ? '準備完了。' + (stored ? 'モデルはブラウザに保存されています。' : 'このタブで利用できます。モデルは保存されていません。')
    : cached ? '保存済みのモデルを使えます。再ダウンロードは不要です。'
    : '初回は Hugging Face から約1.11 GB を取得します。PCでの利用を推奨します。'
  for (const el of document.querySelectorAll('button, input, select, textarea')) el.disabled = busy
  $('#speak').disabled = busy || !tts.ready
  $('#cancel').hidden = !busy
  $('#cancel').disabled = false
  $('#reuse').disabled = busy || !tts.ready || output?.length > 20 * 48000
  if (!busy) $('progress').hidden = true
}

function dropSession() {
  tts.close()
  for (const el of document.querySelectorAll('#voice option[data-id]')) el.remove()
  $('#voice').value = 'none'
  $('#ref').value = ''
  $('#consent').checked = false
  $('#reference').hidden = true
}

async function run(task) {
  if (busy) return
  busy = true
  drawState()
  try { await task() }
  catch (e) {
    if (!tts.ready) dropSession()
    report(e.name === 'AbortError' ? '中止しました。' : e.message, e.name !== 'AbortError')
  } finally {
    cached = await hasCachedModel()
    busy = false
    drawState()
  }
}

function load(file) {
  run(async () => {
    report('モデルの準備中…')
    const onProgress = ({ phase, percent }) => {
      const names = { download: 'ダウンロード中', cache: '保存済みモデルを確認中', verify: 'SHA-256を検証中', load: 'モデルを読み込み中', fallback: 'WebGPUを利用できないためCPUで準備中', uncached: '保存領域が使えないため、このタブでのみ実行します' }
      const bar = $('progress')
      bar.hidden = false
      if (percent === undefined) bar.removeAttribute('value')
      else bar.value = percent
      report(names[phase] + (percent === undefined ? '…' : '　' + percent + '%'))
    }
    const { backend } = await tts.load({
      file, threads, backend: $('#backend').value, onProgress, cacheOnly: !file && cached
    })
    $('#engine').textContent = backend === 'webgpu' ? 'WebGPU' : 'CPU · ' + threads + 'スレッド'
    stored = !file && await hasCachedModel()
    report('文章を入力し、音声を生成できます。')
  })
}

function waveform(pcm) {
  const canvas = $('canvas')
  const context = canvas.getContext('2d')
  const { width, height } = canvas
  context.clearRect(0, 0, width, height)
  context.fillStyle = '#6962df'
  for (let x = 0; x < width; x += 6) {
    let peak = 0
    for (let i = Math.floor(x * pcm.length / width); i < Math.floor((x + 6) * pcm.length / width); i++)
      peak = Math.max(peak, Math.abs(pcm[i]))
    const h = Math.min(height, Math.max(3, Math.sqrt(peak) * height))
    context.fillRect(x, (height - h) / 2, 4, h)
  }
}

async function useVoice(samples, label) {
  report('参照音声を処理中…')
  const voice = await tts.addReference(samples)
  const option = new Option(label, voice, false, true)
  option.dataset.id = voice
  $('#voice').add(option)
  $('#voice').value = voice
  $('#reference').hidden = true
  $('#ref').value = ''
  $('#consent').checked = false
  report('次の文章にこの声を使います。')
}

async function speak() {
  const line = $('#line').value.trim()
  if (!line) throw Error('読み上げたい文章を入力してください。')
  if (!$('#speed').checkValidity() || !$('#seed').checkValidity()) throw Error('速度またはシードを確認してください。')
  if ($('#voice').value === 'new') {
    const file = $('#ref').files[0]
    if (!file || !$('#consent').checked) throw Error('音声の選択と使用許可の確認が必要です。')
    if (file.size > 16 * 1024 * 1024) throw Error('16 MB 以下のファイルを選んでください。')
    const ctx = new OfflineAudioContext(1, 1, 48000)
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer())
    if (decoded.duration < 0.5 || decoded.duration > 20) throw Error('0.5〜20秒の音声を選んでください。')
    if (!tts.ready) throw new DOMException("Stopped", "AbortError")
    const mono = new Float32Array(decoded.length)
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      const channel = decoded.getChannelData(c)
      for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / decoded.numberOfChannels
    }
    await useVoice(mono, file.name)
  }
  player.pause()
  report('音声を生成中…')
  const { samples, rate, elapsedMs } = await tts.synthesize({
    line, voice: $('#voice').value, style: $('#style').value, speed: Number($('#speed').value),
    seed: $('#seed').value ? Number($('#seed').value) : undefined,
  })
  output = samples
  if (objectURL) URL.revokeObjectURL(objectURL)
  objectURL = URL.createObjectURL(new Blob([encodeWav(samples, rate)], { type: 'audio/wav' }))
  $('#download').href = player.src = objectURL
  $('#timing').textContent = '音声 ' + (samples.length / rate).toFixed(2) + ' 秒　/　生成 ' + (elapsedMs / 1000).toFixed(2) + ' 秒　/　48 kHz'
  $('.output').hidden = false
  waveform(output)
  report('生成しました。')
  await player.play().catch(() => report('再生ボタンを押してください。'))
}

$('#load').onclick = () => load()
$('#file').onchange = e => {
  const file = e.target.files[0]
  e.target.value = ''
  if (file) load(file)
}
$('#voice').onchange = () => { $('#reference').hidden = $('#voice').value !== 'new' }
$('#speak').onclick = () => run(speak)
$('#reuse').onclick = () => run(() => useVoice(output, '生成音声 ' + ($('#voice').length - 1)))
$('#cancel').onclick = () => { dropSession(); report('中止しました。') }
$('#unload').onclick = () => { dropSession(); report('モデルを閉じました。'); drawState() }
$('#forget').onclick = () => run(async () => { await clearModelCache(); report('保存済みモデルを削除しました。') })
$('#line').oninput = () => { $('#length').textContent = $('#line').value.length + ' / 160' }
$('#line').oninput()
cached = await hasCachedModel()
drawState()
