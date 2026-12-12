// Mono 16-bit PCM with peak protection. Preserve levels below full scale.
export function encodeWav(samples, rate = 48000) {
  if (!(samples instanceof Float32Array) || !samples.length) throw TypeError('Expected mono samples')
  const data = new Uint8Array(44 + 2 * samples.length)
  const d = new DataView(data.buffer)
  const put16 = (at, value) => d.setUint16(at, value, true)
  const put32 = (at, value) => d.setUint32(at, value, true)
  const label = (at, s) => data.set(new TextEncoder().encode(s), at)
  label(0, 'RIFF')
  put32(4, data.length - 8)
  label(8, 'WAVEfmt ')
  put32(16, 16)
  put16(20, 1)
  put16(22, 1)
  put32(24, rate)
  put32(28, rate * 2)
  put16(32, 2)
  put16(34, 16)
  label(36, 'data')
  put32(40, samples.length * 2)
  let peak = 1
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
  if (!Number.isFinite(peak)) throw TypeError('Invalid audio samples')
  for (let i = 0; i < samples.length; i++) d.setInt16(44 + i * 2, Math.round(samples[i] * 32767 / peak), true)
  return data
}
