import test from "node:test";
import assert from "node:assert/strict";
import {
  STT_CHUNK_SAMPLES,
  STT_SAMPLE_RATE,
  resampleLinear,
  float32ToPcm16,
  pcm16ToBase64,
  Pcm16ChunkBuffer,
  wrapPcm16AsWav,
  concatPcm16,
} from "../lib/audio-pcm16.ts";

test("resampleLinear downsamples 48kHz to 24kHz at roughly half the length", () => {
  const input = new Float32Array(4800); // 100ms @ 48kHz
  for (let i = 0; i < input.length; i++) input[i] = Math.sin(i / 10);
  const output = resampleLinear(input, 48000, 24000);
  assert.equal(output.length, 2400); // 100ms @ 24kHz
});

test("resampleLinear returns the same array when rates already match", () => {
  const input = new Float32Array([0.1, 0.2, 0.3]);
  assert.equal(resampleLinear(input, 24000, 24000), input);
});

test("float32ToPcm16 maps -1..1 range to the full 16bit signed range", () => {
  const output = float32ToPcm16(new Float32Array([1, -1, 0, 0.5, -0.5]));
  assert.equal(output[0], 0x7fff);
  assert.equal(output[1], -0x8000);
  assert.equal(output[2], 0);
});

test("float32ToPcm16 clamps out-of-range input instead of wrapping", () => {
  const output = float32ToPcm16(new Float32Array([2, -2]));
  assert.equal(output[0], 0x7fff);
  assert.equal(output[1], -0x8000);
});

test("pcm16ToBase64 round-trips through atob without corruption", () => {
  const samples = new Int16Array([0, 1, -1, 32767, -32768]);
  const encoded = pcm16ToBase64(samples);
  const decodedBytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const decoded = new Int16Array(decodedBytes.buffer);
  assert.deepEqual(Array.from(decoded), Array.from(samples));
});

test("Pcm16ChunkBuffer only emits exactly-200ms chunks and holds remainders", () => {
  const buffer = new Pcm16ChunkBuffer();
  const half = new Int16Array(STT_CHUNK_SAMPLES / 2).fill(1);
  assert.equal(buffer.push(half).length, 0, "half a chunk should not emit yet");
  const emitted = buffer.push(half);
  assert.equal(emitted.length, 1, "the second half should complete exactly one chunk");
  assert.equal(emitted[0].length, STT_CHUNK_SAMPLES);
});

test("Pcm16ChunkBuffer emits multiple chunks when enough samples arrive at once", () => {
  const buffer = new Pcm16ChunkBuffer();
  const big = new Int16Array(STT_CHUNK_SAMPLES * 2 + 100).fill(2);
  const emitted = buffer.push(big);
  assert.equal(emitted.length, 2);
  assert.equal(buffer.flush()?.length, 100);
});

test("Pcm16ChunkBuffer.flush returns null when nothing is pending", () => {
  const buffer = new Pcm16ChunkBuffer();
  assert.equal(buffer.flush(), null);
});

test("wrapPcm16AsWav produces a valid RIFF/WAVE header with the correct data size", () => {
  const samples = new Int16Array([1, 2, 3, 4]);
  const wav = wrapPcm16AsWav(samples, STT_SAMPLE_RATE);
  const view = new DataView(wav.buffer);
  const text = (offset: number, length: number) => String.fromCharCode(...wav.slice(offset, offset + length));
  assert.equal(text(0, 4), "RIFF");
  assert.equal(text(8, 4), "WAVE");
  assert.equal(text(12, 4), "fmt ");
  assert.equal(view.getUint32(24, true), STT_SAMPLE_RATE);
  assert.equal(view.getUint16(34, true), 16, "bits per sample must be 16");
  assert.equal(text(36, 4), "data");
  assert.equal(view.getUint32(40, true), samples.length * 2);
  assert.equal(wav.length, 44 + samples.length * 2);
});

test("concatPcm16 preserves sample order across chunks", () => {
  const merged = concatPcm16([new Int16Array([1, 2]), new Int16Array([3]), new Int16Array([4, 5])]);
  assert.deepEqual(Array.from(merged), [1, 2, 3, 4, 5]);
});
