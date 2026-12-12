#!/usr/bin/env bash
# Rebuild the runtime modules shipped in web/runtime. Requires Emscripten 7.0.0.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(pwd -P)
src="$root/.build/speech.cpp"
rev=88790e3c3e4b7879bbc090d9d524b5a499ddf9a3
emcc --version | head -n 1
if [[ ! -d "$src/.git" ]]; then
  git init -q "$src"
  git -C "$src" remote add origin https://github.com/nyosegawa/speech.cpp.git
fi
if ! git -C "$src" cat-file -e "$rev^{commit}" 2>/dev/null; then
  git -C "$src" fetch --depth 1 origin "$rev"
fi
git -C "$src" checkout --detach "$rev"
git -C "$src" submodule update --init --depth 1 ggml
if ! git -C "$src" apply --reverse --check "$root/scripts/web.patch" 2>/dev/null; then
  git -C "$src" apply "$root/scripts/web.patch"
fi
mkdir -p web/runtime
for mode in ON OFF; do
  dir="$root/.build/wasm-$mode"
  emcmake cmake -S "$src" -B "$dir" -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_C_FLAGS="-ffile-prefix-map=$src=speech.cpp" \
    -DCMAKE_CXX_FLAGS="-ffile-prefix-map=$src=speech.cpp" \
    -DSPEECH_WASM_FAMILIES=irodori-tts -DSPEECH_WASM_THREADS="$mode"
  cmake --build "$dir" --target speech-wasm --parallel "${JOBS:-4}"
  cp "$dir"/libspeech*.{js,wasm} web/runtime/
done
chmod 644 web/runtime/*
