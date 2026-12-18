"use client";

// "회의 녹음" 화면. 실시간 녹음은 마이크를 캡처해 `recording-stream`
// WebSocket으로 Chunk를 전송한다. 브라우저 `WebSocket` API는 Handshake에
// Authorization 헤더를 실을 수 없어 `Sec-WebSocket-Protocol`에
// `bearer.<token>`/`user.<user_id>`를 담아 보낸다 — 서버 쪽은
// `workmate-agent/app/recording_stream.py`의 `_credentials`가 처리한다.
//
// 오디오 캡처는 `ScriptProcessorNode`(Deprecated지만 별도 Worklet 모듈 파일
// 없이 인라인으로 쓸 수 있어 채택, 07-technical-specification.md §9.3의
// mono PCM16·24kHz·200ms Chunk 계약을 맞추기 위해 `MediaRecorder`(Opus 압축)
// 대신 사용한다 — 14번 갭 문서 #13). 리샘플링·PCM 변환·200ms 단위 자르기는
// `lib/audio-pcm16.ts`의 순수 함수로 분리해 Node 테스트로 검증한다.
//
// 실시간 자막은 서버가 각 Chunk를 OpenAI Realtime Transcription으로 그대로
// 중계해 `transcript.partial`로 돌려준다(2026-08-15, #21 실시간 절반 구현
// 완료) — 화면용 임시 자막일 뿐이며, 근거로 쓰는 최종 자막은 녹음 종료 후
// "회의 관리"에서 분석을 실행할 때 확정된 원본 음성으로 다시 만든 파일
// 기반 STT 결과다(07-technical-specification.md §9.3). STT Provider가
// 설정돼 있지 않으면 서버가 조용히 자막 없이 진행하므로 이 화면 자체는
// 항상 그대로 동작한다.

import { useRef, useState } from "react";
import { useWorkmateAuth } from "@/lib/workmate-auth";
import { ApiError, DEV_ASSIGNEE_PREFIX, meetingsApi } from "@/lib/workmate-api";
import { Pcm16ChunkBuffer, STT_SAMPLE_RATE, float32ToPcm16, pcm16ToBase64, resampleLinear } from "@/lib/audio-pcm16";
import { RequireToken, ErrorState } from "./shared";

type CaptionEvent = { chunkNo: number; text: string; at: string };

function defaultMeetingTitle() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `회의 ${now.getMonth() + 1}월 ${now.getDate()}일 ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export function Meeting() {
  const auth = useWorkmateAuth();
  const [recordTitle, setRecordTitle] = useState(defaultMeetingTitle());
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  // 정지 버튼을 누른 뒤 WebSocket이 실제로 닫히기까지의 구간을 노출한다.
  // 서버(`recording_stream.py`)는 세션 종료 시 누적 PCM16을 WAV로 병합해
  // R2에 업로드하고 `Meeting.source_audio_uri`를 확정한 뒤에야 핸들러가
  // 반환돼 Close Handshake가 끝나므로, `close` 이벤트 수신 전까지는
  // `RecordingSession.status`의 `processing`(최종 원본 저장 대기 중)에
  // 해당한다(03-data-priority-rules.md §1.1, 14번 갭 문서 #12). 별도 Task
  // Polling 없이도 이 신호만으로 정확히 표시할 수 있어 프론트엔드만으로
  // 해결한다.
  const [processing, setProcessing] = useState(false);
  const [captions, setCaptions] = useState<CaptionEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  // 05 §2 "녹음 전 참석자 동의 UI를 제공한다" — 동의 확인 전에는 녹음을 시작하지 않는다
  // (2026-11-17, 통합 테스트에서 동의 UI가 없는 것을 확인해 추가).
  const [consented, setConsented] = useState(false);
  const [uploadTitle, setUploadTitle] = useState(defaultMeetingTitle());
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunkNoRef = useRef(0);
  const meetingIdRef = useRef<string | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorNodeRef = useRef<ScriptProcessorNode | null>(null);
  const chunkBufferRef = useRef(new Pcm16ChunkBuffer());

  if (!auth.token) return <RequireToken />;

  async function startRecording() {
    setError(null);
    // 담당자 모드(기본값 `dev-assignee:<이름>`)는 OIDC 토큰이 없어 `subject`가 항상
    // null이다 — 이 경우 서버가 REST의 `X-Workmate-Assignee`와 같은 매핑으로 받는
    // `assignee.<이름>` Subprotocol로 인증한다(2026-11-17, 통합 테스트에서 담당자
    // 모드의 실시간 녹음이 항상 이 검사에서 막히는 결함을 발견해 고침).
    const assigneeName = auth.token.startsWith(DEV_ASSIGNEE_PREFIX) ? auth.token.slice(DEV_ASSIGNEE_PREFIX.length) : null;
    if (!assigneeName && !auth.subject) {
      setError("Token에서 사용자 ID(sub)를 읽지 못했습니다. 설정에서 유효한 OIDC Token을 입력하세요.");
      return;
    }
    const socketProtocols = assigneeName
      ? [`assignee.${encodeURIComponent(assigneeName)}`]
      : [`bearer.${encodeURIComponent(auth.token)}`, `user.${encodeURIComponent(auth.subject ?? "")}`];
    try {
      // 서버는 meeting_id로 멱등 생성한다(`INSERT OR IGNORE`) — 클라이언트가 미리 ID를
      // 만들어 보내야 네트워크 재시도 시 중복 회의가 안 생긴다.
      const meeting = await meetingsApi.create(auth, { title: recordTitle.trim() || defaultMeetingTitle(), meeting_id: crypto.randomUUID() });
      meetingIdRef.current = meeting.meeting_id;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `회의 생성 실패: ${(err as Error).message}`);
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setError(`마이크 접근 실패: ${(err as Error).message}`);
      return;
    }
    streamRef.current = stream;

    const meetingId = meetingIdRef.current;
    if (!meetingId) {
      setError("회의를 생성하지 못했습니다.");
      return;
    }
    const wsUrl = `${auth.apiBase.replace(/^http/, "ws")}/api/v1/meetings/${encodeURIComponent(meetingId)}/recording-stream`;
    const socket = new WebSocket(wsUrl, socketProtocols);
    socketRef.current = socket;
    chunkNoRef.current = 0;
    chunkBufferRef.current = new Pcm16ChunkBuffer();
    setCaptions([]);
    setPaused(false);

    socket.addEventListener("open", () => setRecording(true));
    socket.addEventListener("close", () => {
      setRecording(false);
      setProcessing(false);
    });
    socket.addEventListener("error", () => setError("WebSocket 연결 오류가 발생했습니다."));
    socket.addEventListener("message", (event) => {
      const payload = JSON.parse(event.data);
      if (payload.type === "transcript.partial") {
        // `chunk_no`는 오디오 Chunk가 아니라 "자막 한 줄" 번호다 — 한 줄이
        // 확정되기 전까지 여러 Delta가 같은 번호로 계속 온다(recording_stream.py
        // `_forward_realtime_captions`). 매번 새 줄을 추가하면 같은 줄이 늘어나는
        // 글자 수만큼 중복 행이 쌓이므로, 같은 번호는 갱신하고 새 번호만 추가한다.
        setCaptions((prev) => {
          const entry = { chunkNo: payload.chunk_no, text: payload.text, at: new Date().toLocaleTimeString("ko-KR") };
          const index = prev.findIndex((caption) => caption.chunkNo === payload.chunk_no);
          const next = index >= 0 ? prev.map((caption, i) => (i === index ? entry : caption)) : [...prev, entry];
          return next.slice(-20);
        });
      }
    });

    // AudioContext 기본 샘플레이트(보통 44.1k/48kHz)로 캡처한 뒤 24kHz로
    // 다운샘플링한다 — `{ sampleRate: 24000 }` 힌트는 브라우저마다 무시될 수
    // 있어 리샘플링을 직접 한다(`lib/audio-pcm16.ts`).
    const audioContext = new AudioContext();
    audioContextRef.current = audioContext;
    const source = audioContext.createMediaStreamSource(stream);
    sourceNodeRef.current = source;
    // bufferSize 4096: 200ms 경계(24kHz 기준 4800 sample)와 안 맞아도
    // `Pcm16ChunkBuffer`가 정확히 200ms 단위로 다시 잘라준다.
    const processor = audioContext.createScriptProcessor(4096, 1, 1);
    processorNodeRef.current = processor;
    processor.onaudioprocess = (event) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      const input = event.inputBuffer.getChannelData(0);
      const resampled = resampleLinear(input, audioContext.sampleRate, STT_SAMPLE_RATE);
      const pcm16 = float32ToPcm16(resampled);
      for (const chunk of chunkBufferRef.current.push(pcm16)) {
        socket.send(JSON.stringify({ chunk_no: chunkNoRef.current, audio_base64: pcm16ToBase64(chunk) }));
        chunkNoRef.current += 1;
      }
    };
    // ScriptProcessorNode는 destination에 연결돼야 콜백이 도는 Chrome 버그가
    // 있어(무음 GainNode를 거쳐) 연결하되, 사용자에게 자기 목소리가 그대로
    // 들리는 에코를 막기 위해 gain은 0으로 둔다.
    const silentGain = audioContext.createGain();
    silentGain.gain.value = 0;
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(audioContext.destination);
  }

  function togglePause() {
    const audioContext = audioContextRef.current;
    if (!audioContext) return;
    if (paused) {
      void audioContext.resume();
      setPaused(false);
    } else {
      // AudioContext.suspend()는 오디오 그래프 전체(ScriptProcessorNode 콜백
      // 포함)를 멈춘다 — WebSocket·세션은 그대로 유지한 채 Chunk 생성만
      // 멈추는 방식(14번 갭 문서 #15, #13 이후 AudioWorklet/ScriptProcessor
      // 기준으로 다시 설계됨).
      void audioContext.suspend();
      setPaused(true);
    }
  }

  function stopRecording() {
    processorNodeRef.current?.disconnect();
    sourceNodeRef.current?.disconnect();
    void audioContextRef.current?.close();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    // 마지막에 200ms 미만으로 남은 조각도 흘려보내 세션 종료 시 유실되지
    // 않게 한다.
    const remainder = chunkBufferRef.current.flush();
    if (remainder && socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ chunk_no: chunkNoRef.current, audio_base64: pcm16ToBase64(remainder) }));
      chunkNoRef.current += 1;
    }
    // `close()` 호출 자체는 즉시 반환되지만, 서버가 실제로 Handshake를
    // 끝내는 시점(= `close` 이벤트)까지는 R2 업로드가 아직 끝나지 않았을 수
    // 있다 — 그 구간을 "처리 중"으로 보여준다.
    setProcessing(true);
    socketRef.current?.close(1000);
    processorNodeRef.current = null;
    sourceNodeRef.current = null;
    audioContextRef.current = null;
    streamRef.current = null;
    socketRef.current = null;
    setRecording(false);
    setPaused(false);
  }

  return (
    <>
      <header className="hero">
        <div>
          <p className="eyebrow">NEW MEETING</p>
          <h1>회의 녹음 및 분석</h1>
          <p>실시간으로 녹음하거나 기존 파일을 업로드하세요.</p>
        </div>
      </header>
      {error && <ErrorState message={error} />}
      <div className="record-grid">
        <section className={`record-card ${recording ? "is-recording" : ""}`}>
          <div className="mic">{processing ? "…" : recording ? "■" : "●"}</div>
          <h2>{processing ? "처리 중" : recording ? (paused ? "일시정지됨" : "녹음 중") : "실시간 녹음"}</h2>
          {!recording && !processing && (
            <input
              value={recordTitle}
              onChange={(event) => setRecordTitle(event.target.value)}
              placeholder="회의 제목"
              style={{ margin: "10px 0", width: "100%", padding: "8px 10px", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12, textAlign: "center" }}
            />
          )}
          <p>
            {processing
              ? "녹음을 원본 음성으로 저장하는 중입니다. 잠시만 기다려 주세요."
              : recording
                ? paused
                  ? "일시정지됨 — 재개를 누르면 이어서 전송합니다."
                  : "마이크 오디오를 200ms 간격으로 전송하고 있습니다."
                : "마이크 음성을 실시간으로 전송합니다."}
          </p>
          {!recording && !processing && (
            <label style={{ display: "flex", gap: 6, alignItems: "center", justifyContent: "center", fontSize: 12, marginBottom: 8 }}>
              <input type="checkbox" checked={consented} onChange={(event) => setConsented(event.target.checked)} />
              참석자에게 녹음 사실을 알리고 동의를 받았습니다
            </label>
          )}
          <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
            {recording && (
              <button className="secondary" onClick={togglePause}>
                {paused ? "재개" : "일시정지"}
              </button>
            )}
            <button className="primary" onClick={recording ? stopRecording : startRecording} disabled={processing || (!recording && !consented)}>
              {processing ? "처리 중..." : recording ? "녹음 종료" : "녹음 시작"}
            </button>
          </div>
        </section>
        <UploadCard title={uploadTitle} onTitleChange={setUploadTitle} status={uploadStatus} onStatus={setUploadStatus} onError={setError} />
      </div>
      {recording && (
        <section className="panel transcript-live">
          <div className="section-title">
            <h2>실시간 자막</h2>
            <span className="live">LIVE</span>
          </div>
          {captions.map((caption) => (
            <p key={caption.chunkNo}>
              <time>{caption.at}</time>
              <b>chunk #{caption.chunkNo}</b>
              {caption.text || "(자막 텍스트 없음)"}
            </p>
          ))}
          {!captions.length && <p className="muted">Chunk ACK를 기다리는 중...</p>}
        </section>
      )}
    </>
  );
}

function UploadCard({
  title,
  onTitleChange,
  status,
  onStatus,
  onError,
}: {
  title: string;
  onTitleChange: (value: string) => void;
  status: string | null;
  onStatus: (value: string | null) => void;
  onError: (value: string | null) => void;
}) {
  const auth = useWorkmateAuth();
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleFile(file: File) {
    onError(null);
    setUploading(true);
    onStatus(null);
    try {
      const meeting = await meetingsApi.create(auth, { title: title.trim() || defaultMeetingTitle(), meeting_id: crypto.randomUUID() });
      const recording = await meetingsApi.uploadRecording(auth, meeting.meeting_id, file);
      onStatus(`업로드 완료: ${recording.filename} (${(recording.size_bytes / 1024).toFixed(1)}KB) · 회의 관리에서 분석을 실행하세요.`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : `업로드 실패: ${(err as Error).message}`);
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="record-card">
      <div className="upload">⇧</div>
      <h2>녹음 파일 업로드</h2>
      <input
        value={title}
        onChange={(event) => onTitleChange(event.target.value)}
        placeholder="회의 제목"
        style={{ margin: "10px 0", width: "100%", padding: "8px 10px", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12, textAlign: "center" }}
      />
      <p>MP3, WAV, M4A, WebM, OGG · 최대 500MB</p>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept="audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/webm,audio/ogg"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
          event.target.value = "";
        }}
      />
      <button className="secondary" onClick={() => inputRef.current?.click()} disabled={uploading}>
        {uploading ? "업로드 중..." : "파일 선택"}
      </button>
      {status && (
        <p className="muted" style={{ marginTop: 10 }}>
          {status}
        </p>
      )}
    </section>
  );
}
