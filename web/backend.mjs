// Probe inside the worker, where ggml will request its own WebGPU device.
export async function supportsWebGPU(env = globalThis) {
  if (typeof env.WebAssembly?.promising !== 'function' ||
      typeof env.WebAssembly?.Suspending !== 'function') return false
  try {
    const adapter = await env.navigator?.gpu?.requestAdapter()
    return Boolean(adapter?.features.has('shader-f16'))
  } catch { return false }
}

export async function startBackend({ backend, threads }, start, progress, probe = supportsWebGPU) {
  if (backend !== 'cpu') {
    try {
      if (!await probe()) throw Error('WebGPU requires shader-f16 and WebAssembly JSPI')
      return await start('webgpu', 1)
    } catch (error) {
      if (backend !== 'auto') throw error
      progress('fallback')
    }
  }
  return start('cpu', threads)
}
