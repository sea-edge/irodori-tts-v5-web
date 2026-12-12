# Irodori v5 Web

Run Japanese [Irodori-TTS v5 Small MF](https://huggingface.co/Aratako/Irodori-TTS-v5-Small-MF) directly in a browser. This independent experiment uses [speech.cpp](https://github.com/nyosegawa/speech.cpp) with WebGPU or WebAssembly SIMD on the CPU. A Web Worker keeps inference off the UI thread. You can synthesize Japanese text, use a reference recording with permission, reuse a generated voice, and export mono 48 kHz WAV.

日本語の文章をブラウザ内で読み上げる非公式のサンプルです。推論用サーバーは不要です。モデルの取得は手動で、入力文と参照音声はブラウザ内で処理します。

## 試す

Node.js 22 以上と、デスクトップ版の Chrome を推奨します。ビルド済みの実行ファイルを同梱しているので、パッケージのインストールは不要です。

```sh
git clone https://github.com/sea-edge/irodori-tts-v5-web.git
cd irodori-tts-v5-web
npm start
```

1. [ローカルの画面](http://127.0.0.1:8080/) を開き、「モデルを取得」を押します。Hugging Face から約1.11 GB を取得します。ログインは不要です。
2. 読み込み後に表示される実行環境を確認し、「音声を生成」を押します。「自動」は WebGPU を優先し、初期化できない場合は CPU を使います。途中で GPU に問題が発生した場合は、モデルを閉じて「CPU のみ」を選び、開き直してください。
3. 「この声で続ける」を押して文章を変えると、生成した声を次の参照音声に使えます。声の選択欄から自分の録音を追加することもできます。
4. 「WAVを保存」で書き出します。モデルを閉じると追加した声はリセットされます。最後の合成結果はページを閉じるまで再生できます。

**Model** · [sakasegawa/Irodori-TTS-v5-Small-MF-GGUF](https://huggingface.co/sakasegawa/Irodori-TTS-v5-Small-MF-GGUF/tree/6b7f6db8ff613a2c176af66abca74abef3164246) の `Irodori-TTS-1.3B-MF-v5-Q4_K.gguf` に対応します。重みはこのリポジトリに含まれません。取得後と読み込みの際に [SHA-256](web/model.mjs) を検証します。

**Storage** · ダウンロードしたモデルは可能な場合に Cache Storage へ保存します。プライベートブラウジングなどで保存に失敗しても、そのタブで合成できます。回線や保存領域に制約がある場合は、上記ファイルを一度保存し「GGUFを開く」から選んでください。選択したローカルファイルはキャッシュしません。ダウンロード済みモデルは「モデルを閉じる」→「保存済みモデルを削除」で削除できます。

## Web API

Serve the contents of [web/](web/) together over HTTPS or localhost. Use a user gesture to start the download. Make one request at a time.

```js
import { Irodori, encodeWav } from './irodori.mjs'

const engine = new Irodori()
try {
  const { backend } = await engine.load({ backend: 'auto', onProgress: ({ phase, percent }) => console.log(phase, percent) })
  // Pass { file } to load a local GGUF File instead.
  const first = await engine.synthesize({
    line: 'こんにちは。今日はいい天気ですね。',
    style: '明るく自然な口調で話す。',
    seed: 42,
    onChunk: ({ chunk, rate, elapsedMs }) => console.log(backend, chunk.length / rate, elapsedMs),
  })
  const voice = await engine.addReference(first.samples)
  const next = await engine.synthesize({ line: '午後は散歩に行きましょう。', voice })
  const wav = new Blob([encodeWav(next.samples, next.rate)], { type: 'audio/wav' })
  console.log(wav.size, next.elapsedMs)
} finally {
  engine.close()
}
```

- `load({file, backend, threads, onProgress, cacheOnly})` accepts an optional GGUF Blob. Without a file it checks the cache, then downloads on a cache miss unless `cacheOnly` is true. The page never starts a download automatically.
- The API defaults to `backend: 'cpu'` to keep existing clients on the same synthesis path. The demo selects `'auto'`. This tries WebGPU in the worker, requires `shader-f16` and WebAssembly JSPI, and uses the CPU build if the probe or initialization fails. The verified file is reused. Specify `'webgpu'` to require GPU execution. Check the returned `backend` and `threads`. The thread setting applies to CPU execution. GPU errors during synthesis do not trigger automatic replay.
- `addReference(samples)` accepts mono 48 kHz Float32Array PCM, 0.5–20 seconds. Use up to 12 references per session. The page can decode supported audio files up to 16 MB.
- `synthesize({line, voice, style, speed, seed, onChunk})` accepts up to 160 characters, an optional reference ID, delivery instructions, speed 0.5–2 and a nonnegative safe integer seed. Very long inputs may exceed the model's limits. Returns PCM, sample rate, inference time in milliseconds and Wasm heap size in bytes.
- An optional synchronous `onChunk({ chunk, rate, elapsedMs })` receives successive mono Float32Array blocks in order. The promise still returns the full audio. `firstAudioMs` measures the time to the first PCM block inside the worker. Buffer enough audio before playback for your device. The demo waits for the full WAV. Calling `close()` cancels the operation. A thrown callback error also closes the worker.
- `close()` stops the worker, including any pending inference. To synthesize again, load the model again.

## Hosting and performance

The included server binds to loopback and sets the following headers. Use them on a static host to enable up to four CPU threads. Serve `.wasm` as `application/wasm` and `.mjs` as JavaScript. Without cross-origin isolation the CPU path uses the single-thread build. The GPU path runs in a single worker without shared memory. Opening the HTML directly as a file does not work.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

### Local measurements

On a 32 GB M1 Pro running Chromium, the [browser test](tests/browser.mjs) produced these timings. The first line uses the demo text and seed. The second line uses the first result as a reference. Model loading and reference encoding are excluded.

| Backend | First line · compute / audio | Follow-up · compute / audio |
| --- | --- | --- |
| WebGPU | 2.99 s / 2.96 s | 1.59 s / 1.44 s |
| CPU · four threads | 11.24 s / 3.00 s | 6.08 s / 2.40 s |

The WebGPU build synthesizes short replies (up to 48 Unicode code points at normal speed) in a single pass to avoid repeating work after punctuation. Expect differences in timing, phrasing and output even at the same seed. Hardware, system load and input all affect performance. Allow several GB of free memory for verification, loading and inference. The Wasm heap size excludes GPU memory. Mobile devices are untested.

## Tests and reproducible build steps

```sh
npm test
# Optional browser integration with npm start running in another terminal
npm install --no-save --package-lock=false playwright
npx playwright install chromium
# For GPU testing, run a full Chromium build with hardware acceleration.
BACKEND=webgpu node tests/browser.mjs /path/to/Irodori-TTS-1.3B-MF-v5-Q4_K.gguf
BACKEND=fallback node tests/browser.mjs /path/to/Irodori-TTS-1.3B-MF-v5-Q4_K.gguf
BACKEND=cpu node tests/browser.mjs /path/to/Irodori-TTS-1.3B-MF-v5-Q4_K.gguf
```

To rebuild the three bundled modules, activate [Emscripten 7.0.0](https://github.com/emscripten-core/emsdk/tree/1693ce7359fc9694f198694f902a2cc061239b86) in a shell with CMake, Git, Bash, Python 3 and Make, then run `npm run build`. [The build script](scripts/build.sh) pins [speech.cpp 0.18.0](https://github.com/nyosegawa/speech.cpp/tree/88790e3c3e4b7879bbc090d9d524b5a499ddf9a3) and its ggml submodule. It enables only the Irodori family. [The patch](scripts/web.patch) raises the threaded memory ceiling to 4 GiB, configures a four-worker pool, increases stack space and exposes functions for receiving synthesized audio. The [WebGPU patch](scripts/webgpu.patch) names the GPU module, enables asynchronous calls via JSPI and adjusts short utterances. The build fetches the Emscripten emdawnwebgpu port. The JS wrapper uses WORKERFS to read the model in pieces.

## Licensing and responsible use

This project's code is [MIT](LICENSE). Bundled runtime notices are in [licenses/](licenses/) for speech.cpp, ggml, Emscripten and Dawn. The separately downloaded weights have their own [model card and ethical restrictions](https://huggingface.co/Aratako/Irodori-TTS-v5-Small-MF#ethical-restrictions). Use only voices you have permission to use. Obtain explicit consent before reproducing an individual's voice. Never use generated speech to impersonate someone or mislead others. Disclose synthetic speech appropriately. The [speech.cpp implementation](https://github.com/nyosegawa/speech.cpp/blob/88790e3c3e4b7879bbc090d9d524b5a499ddf9a3/docs/models/irodori-tts.md) does not apply the upstream watermark. This project is independent of the model and runtime authors.
