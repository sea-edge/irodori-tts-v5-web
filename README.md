# Irodori v5 Web

Run Japanese [Irodori-TTS v5 Small MF](https://huggingface.co/Aratako/Irodori-TTS-v5-Small-MF) directly in a browser. This independent experiment uses [speech.cpp](https://github.com/nyosegawa/speech.cpp) and WebAssembly SIMD on the CPU. A Web Worker keeps inference off the UI thread. You can synthesize Japanese text, use a reference recording with permission, reuse a generated voice, and export mono 48 kHz WAV.

日本語の文章をブラウザ内で読み上げる非公式のサンプルです。推論用サーバーは不要です。モデルの取得は手動で、入力文と参照音声はブラウザ内で処理します。

## 試す

Node.js 22 以上と、デスクトップ版の Chrome を推奨します。ビルド済みの実行ファイルを同梱しているので、パッケージのインストールは不要です。

```sh
git clone https://github.com/sea-edge/irodori-tts-v5-web.git
cd irodori-tts-v5-web
npm start
```

1. [ローカルの画面](http://127.0.0.1:8080/) を開き、「モデルを取得」を押します。Hugging Face から約1.11 GB を取得します。ログインは不要です。
2. 「音声を生成」を押します。初回はモデルの読み込みと初期化に時間がかかります。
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
  await engine.load({ onProgress: ({ phase, percent }) => console.log(phase, percent) })
  // Pass { file } to load a local GGUF File instead.
  const first = await engine.synthesize({
    line: 'こんにちは。今日はいい天気ですね。',
    style: '明るく自然な口調で話す。',
    seed: 42,
  })
  const voice = await engine.addReference(first.samples)
  const next = await engine.synthesize({ line: '午後は散歩に行きましょう。', voice })
  const wav = new Blob([encodeWav(next.samples, next.rate)], { type: 'audio/wav' })
  console.log(wav.size, next.elapsedMs)
} finally {
  engine.close()
}
```

- `load({file, threads, onProgress, cacheOnly})` accepts an optional GGUF Blob. Without a file it checks the cache, then downloads on a cache miss unless `cacheOnly` is true. The page never starts a download automatically.
- `addReference(samples)` accepts mono 48 kHz Float32Array PCM, 0.5–20 seconds. Use up to 12 references per session. The page can decode supported audio files up to 16 MB.
- `synthesize({line, voice, style, speed, seed})` accepts up to 160 characters, an optional reference ID, delivery instructions, speed 0.5–2 and a nonnegative safe integer seed. Very long inputs may exceed the model's limits. Returns PCM, sample rate, inference time in milliseconds and Wasm heap size in bytes.
- `close()` stops the worker, including any pending inference. To synthesize again, load the model again.

## Hosting and performance

The included server binds to loopback and sets the following headers. Use them on a static host to enable up to four CPU threads. Serve `.wasm` as `application/wasm` and `.mjs` as JavaScript. Without cross-origin isolation the library uses a slower single-thread build. Opening the HTML directly as a file does not work.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

On one M1 Pro with 32 GB of memory, a four-thread Chromium run generated the 3.00 s first line in 11.13 s and the 2.40 s follow-up in 5.93 s. The timer excludes model loading and reference encoding. Results vary with hardware, load and input. The Wasm heap reached about 1.48 GB in a short test. Allow several GB of free memory for model verification, loading and inference. Mobile devices are untested. There is no WebGPU backend in this build.

## Tests and reproducible build steps

```sh
npm test
# Optional browser integration with npm start running in another terminal
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/browser.mjs /path/to/Irodori-TTS-1.3B-MF-v5-Q4_K.gguf
```

To rebuild the two bundled modules, activate [Emscripten 7.0.0](https://github.com/emscripten-core/emsdk/tree/1693ce7359fc9694f198694f902a2cc061239b86) in a shell with CMake, Git, Bash and Make, then run `npm run build`. [The build script](scripts/build.sh) pins [speech.cpp 0.18.0](https://github.com/nyosegawa/speech.cpp/tree/88790e3c3e4b7879bbc090d9d524b5a499ddf9a3) and its ggml submodule. It enables only the Irodori family. [The patch](scripts/web.patch) raises the threaded memory ceiling to 4 GiB, configures a four-worker pool, increases stack space and exposes functions for receiving synthesized audio. The JS wrapper uses WORKERFS to read the model in pieces.

## Licensing and responsible use

This project's code is [MIT](LICENSE). Bundled runtime notices are in [licenses/](licenses/) for speech.cpp, ggml and Emscripten. The separately downloaded weights have their own [model card and ethical restrictions](https://huggingface.co/Aratako/Irodori-TTS-v5-Small-MF#ethical-restrictions). Use only voices you have permission to use. Obtain explicit consent before reproducing an individual's voice. Never use generated speech to impersonate someone or mislead others. Disclose synthetic speech appropriately. The [speech.cpp implementation](https://github.com/nyosegawa/speech.cpp/blob/88790e3c3e4b7879bbc090d9d524b5a499ddf9a3/docs/models/irodori-tts.md) does not apply the upstream watermark. This project is independent of the model and runtime authors.
