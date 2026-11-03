// 실시간 녹음 오디오를 STT Provider 계약(mono PCM16, 24kHz, 200ms Chunk,
// 07-technical-specification.md §9.3)에 맞게 변환하는 순수 함수만 모은다.
// DOM/Web Audio API에 의존하지 않아 `tests/audio-pcm16.test.mts`에서 그대로
// 테스트한다. `ScriptProcessorNode` 배선(DOM 의존)은 `app/views/Meeting.tsx`에 둔다.

export const STT_SAMPLE_RATE = 24000;
export const STT_CHUNK_MS = 200;
export const STT_CHUNK_SAMPLES = (STT_SAMPLE_RATE * STT_CHUNK_MS) / 1000; // 4800 samples

/**
 * 브라우저 AudioContext의 원본 샘플레이트(보통 44100·48000Hz)를 24kHz로
 * 선형 보간 리샘플링한다. 다운샘플링 전용으로 충분한 품질이며(음성 STT
 * 용도), 별도 라이브러리 없이 순수 JS로 구현한다.
 */
export function resampleLinear(input: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (inputRate === outputRate) return input;
  const ratio = inputRate / outputRate;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const lower = Math.floor(srcIndex);
    const upper = Math.min(lower + 1, input.length - 1);
    const frac = srcIndex - lower;
    output[i] = input[lower] * (1 - frac) + input[upper] * frac;
  }
  return output;
}

/** Web Audio의 -1..1 Float32 샘플을 16bit PCM(Little Endian)으로 변환한다. */
export function float32ToPcm16(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const clamped = Math.max(-1, Math.min(1, input[i]));
    output[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return output;
}

/** `Int16Array`를 base64 문자열로 인코딩한다(WebSocket JSON 페이로드용). */
export function pcm16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * 임의 길이로 들어오는 오디오 블록을 정확히 200ms(4800 sample) 단위로
 * 잘라내는 누적 버퍼. `ScriptProcessorNode`의 콜백 크기(예: 4096)는
 * 200ms 경계와 안 맞기 때문에 필요하다 — 남는 샘플은 다음 호출까지 보관한다.
 */
export class Pcm16ChunkBuffer {
  private pending: Int16Array = new Int16Array(0);

  /** 새 샘플을 누적하고, 완성된 200ms Chunk가 있으면 순서대로 반환한다. */
  push(samples: Int16Array): Int16Array[] {
    const merged = new Int16Array(this.pending.length + samples.length);
    merged.set(this.pending, 0);
    merged.set(samples, this.pending.length);

    const chunks: Int16Array[] = [];
    let offset = 0;
    while (merged.length - offset >= STT_CHUNK_SAMPLES) {
      chunks.push(merged.slice(offset, offset + STT_CHUNK_SAMPLES));
      offset += STT_CHUNK_SAMPLES;
    }
    this.pending = merged.slice(offset);
    return chunks;
  }

  /** 세션 종료 시 200ms 미만으로 남은 마지막 조각(있다면)을 그대로 반환한다. */
  flush(): Int16Array | null {
    if (!this.pending.length) return null;
    const remainder = this.pending;
    this.pending = new Int16Array(0);
    return remainder;
  }
}

/**
 * 원본 음성 파일을 만들 때 raw PCM16 샘플 앞에 WAV(RIFF) 헤더를 씌운다.
 * Chunk를 단순히 이어붙이기만 하면 헤더가 없는 재생 불가능한 파일이 되므로
 * (14번 갭 문서 #20 작업계획 메모), 병합 시 반드시 이 함수를 거친다.
 */
export function wrapPcm16AsWav(samples: Int16Array, sampleRate: number = STT_SAMPLE_RATE): Uint8Array {
  const bytesPerSample = 2;
  const numChannels = 1;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true); // byte rate
  view.setUint16(32, numChannels * bytesPerSample, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  const bytes = new Uint8Array(buffer);
  bytes.set(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), 44);
  return bytes;
}

/** 여러 Chunk(Int16Array)를 시간 순서대로 이어붙인다 — WAV 병합 전 단계. */
export function concatPcm16(chunks: Int16Array[]): Int16Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Int16Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}
