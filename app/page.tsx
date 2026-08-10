"use client";

import { useState } from "react";

type View = "briefing" | "report" | "tasks" | "meeting" | "archive" | "search";

const navigation: { id: View; label: string; icon: string }[] = [
  { id: "briefing", label: "오늘 브리핑", icon: "⌂" },
  { id: "report", label: "주간 업무보고", icon: "▤" },
  { id: "tasks", label: "할 일 관리", icon: "✓" },
  { id: "meeting", label: "회의 녹음", icon: "●" },
  { id: "archive", label: "회의 관리", icon: "◫" },
  { id: "search", label: "회의록 검색", icon: "⌕" },
];

const priorities = [
  { rank: 1, title: "QA 서버 빌드 배포", meta: "오늘 18:00 · 개발팀", score: 85, reason: "오늘 마감 · 중요도 높음 · 15시 QA 회의" },
  { rank: 2, title: "로그인 오류 원인 분석", meta: "1일 지연 · 클라이언트팀", score: 78, reason: "기한 초과 · 다른 업무 차단" },
  { rank: 3, title: "신규 캐릭터 밸런스 검토", meta: "내일 12:00 · 기획팀", score: 64, reason: "회의 Action Item · 내일 마감" },
];

const taskRows = [
  ["QA 서버 빌드 배포", "이병준", "진행 중", "오늘 18:00", "높음"],
  ["로그인 오류 원인 분석", "김서연", "지연", "8월 6일", "긴급"],
  ["신규 캐릭터 밸런스 검토", "이병준", "할 일", "내일 12:00", "보통"],
  ["상점 UI 문구 검수", "박지훈", "할 일", "8월 11일", "낮음"],
];

function Briefing() {
  return <>
    <header className="hero">
      <div><p className="eyebrow">2026년 8월 7일 금요일</p><h1>좋은 아침이에요, 병준님.</h1><p>오늘은 회의 3개와 마감 업무 2개가 있습니다.</p></div>
      <button className="primary">↻ 새로고침</button>
    </header>
    <div className="source-status"><span><i className="ok" /> Task 최신</span><span><i className="ok" /> Calendar 1분 전</span><span><i className="warn" /> Gmail 일부 지연</span><span><i className="ok" /> Meeting 최신</span></div>
    <section className="priority-section"><div className="section-title"><div><p className="eyebrow">FOCUS</p><h2>오늘의 우선순위 Top 3</h2></div><span className="updated">09:02 계산</span></div>
      <div className="priority-grid">{priorities.map((item) => <article className="priority-card" key={item.rank}><div className="rank">{item.rank}</div><div className="score">{item.score}<small>점</small></div><h3>{item.title}</h3><p className="muted">{item.meta}</p><div className="reason">{item.reason}</div>{item.rank === 2 && <span className="movement">↑ 1단계 상승</span>}</article>)}</div>
    </section>
    <div className="two-column">
      <section className="panel"><div className="section-title"><h2>오늘 일정</h2><span>3개</span></div><div className="timeline"><div><time>10:00</time><span><b>데일리 스크럼</b><small>개발팀 · 30분</small></span></div><div><time>15:00</time><span><b>QA 빌드 검토</b><small>QA팀 · 1시간</small></span></div><div><time>17:00</time><span><b>캐릭터 기획 리뷰</b><small>기획팀 · 1시간</small></span></div></div></section>
      <section className="panel"><div className="section-title"><h2>중요 업무 신호</h2><span>2개</span></div><div className="signal"><span className="mail">M</span><div><b>[QA] 빌드 배포 일정 확인 요청</b><p>마감일이 포함된 할 일 후보입니다.</p><button>할 일 추가</button></div></div><div className="signal"><span className="calendar">C</span><div><b>스토어 심사 제출</b><p>아직 할 일로 등록되지 않은 일정입니다.</p><button>할 일 추가</button></div></div></section>
    </div>
  </>;
}

function Report() {
  return <><header className="hero"><div><p className="eyebrow">8월 3일 — 8월 9일</p><h1>주간 업무보고</h1><p>이번 주 업무와 회의 내용을 근거로 정리했습니다.</p></div><button className="primary">Markdown 복사</button></header>
    <div className="stats"><article><b>8</b><span>완료 업무</span></article><article><b>4</b><span>진행 중</span></article><article className="danger"><b>2</b><span>지연 업무</span></article><article><b>6</b><span>주요 회의</span></article></div>
    <section className="report-sheet"><ReportBlock title="완료 업무" items={["QA 서버 배포 자동화 스크립트 적용", "신규 캐릭터 스킬 명세 검토", "로그 수집 정책과 대시보드 지표 확정"]}/><ReportBlock title="진행 중 업무" items={["로그인 오류 재현 및 원인 분석 — 70%", "스토어 심사 자료 작성 — 45%"]}/><ReportBlock title="주요 회의 내용" items={["8월 12일 QA 빌드를 기준으로 회귀 테스트 진행", "캐릭터 밸런스 수치는 다음 기획 리뷰에서 최종 확정"]}/><ReportBlock title="다음 주 계획" items={["신규 캐릭터 QA 진행 (Task 근거)", "스토어 심사 제출 (Calendar 근거)"]}/></section></>;
}

function ReportBlock({title, items}:{title:string; items:string[]}) { return <div className="report-block"><h3>{title}</h3>{items.map((x)=><p key={x}><span>✓</span>{x}</p>)}</div> }

function Tasks() {
  return <><header className="hero"><div><p className="eyebrow">TASKS</p><h1>할 일 관리</h1><p>직접 등록하거나 메일·일정·회의에서 승인한 업무입니다.</p></div><button className="primary">＋ 할 일 등록</button></header><section className="panel table-panel"><div className="toolbar"><button className="active">전체 12</button><button>진행 중 4</button><button>지연 2</button><input aria-label="할 일 검색" placeholder="할 일 검색" /></div><div className="task-table"><div className="table-row heading"><span>할 일</span><span>담당자</span><span>상태</span><span>마감</span><span>중요도</span></div>{taskRows.map((r)=><div className="table-row" key={r[0]}>{r.map((c,i)=><span key={c} className={i===2?`status ${c}`:""}>{c}</span>)}</div>)}</div></section></>;
}

function Meeting() {
  const [recording, setRecording] = useState(false);
  return <><header className="hero"><div><p className="eyebrow">NEW MEETING</p><h1>회의 녹음 및 분석</h1><p>실시간으로 녹음하거나 기존 파일을 업로드하세요.</p></div></header><div className="record-grid"><section className={`record-card ${recording?"is-recording":""}`}><div className="mic">{recording?"■":"●"}</div><h2>{recording?"녹음 중":"실시간 녹음"}</h2><p>{recording?"00:12:48 · 연결 상태 양호":"마이크 음성을 실시간 자막으로 확인합니다."}</p><button className="primary" onClick={()=>setRecording(!recording)}>{recording?"녹음 종료":"녹음 시작"}</button></section><section className="record-card"><div className="upload">⇧</div><h2>녹음 파일 업로드</h2><p>MP3, WAV, M4A · 최대 500MB</p><button className="secondary">파일 선택</button></section></div>{recording&&<section className="panel transcript-live"><div className="section-title"><h2>실시간 자막</h2><span className="live">LIVE</span></div><p><time>12:31</time><b>김서연</b> 로그인 재현 환경은 오늘 안으로 공유하겠습니다.</p><p><time>12:38</time><b>이병준</b> 확인 후 내일 오전까지 원인 분석 결과를 정리할게요.</p></section>}</>;
}

function Archive() {
 return <><header className="hero"><div><p className="eyebrow">MEETINGS</p><h1>회의 관리</h1><p>녹음, 회의록, 분석 결과를 회의별로 확인합니다.</p></div><button className="primary">＋ 새 회의</button></header><div className="meeting-list">{[["QA 빌드 검토 회의","오늘 15:00","분석 대기"],["주간 개발 회의","8월 6일 10:00","분석 완료"],["캐릭터 기획 리뷰","8월 4일 14:00","분석 완료"]].map((m,i)=><article key={m[0]}><div className="date-box"><b>{i?`0${6-i*2}`:"07"}</b><span>AUG</span></div><div><h3>{m[0]}</h3><p>{m[1]} · 참여자 {i+3}명</p></div><span className={`analysis ${i?"done":"pending"}`}>{m[2]}</span><button aria-label={`${m[0]} 열기`}>→</button></article>)}</div></>;
}

function Search() {
 return <><header className="hero"><div><p className="eyebrow">MEETING SEARCH</p><h1>이전 회의록 검색</h1><p>회의에서 결정된 내용을 근거와 함께 찾아드립니다.</p></div></header><section className="search-box"><input defaultValue="QA 빌드 일정은 어느 회의에서 결정됐어?" aria-label="회의록 질문"/><button className="primary">검색</button></section><section className="answer"><div className="ai-mark">W</div><div><p className="eyebrow">WORKMATE ANSWER</p><h2>QA 빌드는 8월 12일 배포로 결정되었습니다.</h2><p>8월 6일 주간 개발 회의에서 회귀 테스트 일정을 고려해 배포 기준일을 8월 12일로 확정했습니다. QA팀은 8월 11일까지 최종 검증 결과를 공유하기로 했습니다.</p><div className="citation"><b>주간 개발 회의</b><span>2026.08.06 · 김서연 · 18:24</span><q>회귀 테스트까지 반영해서 12일 빌드로 확정하겠습니다.</q></div></div></section></>;
}

export default function Home() {
  const [view, setView] = useState<View>("briefing");
  const screens = { briefing:<Briefing/>, report:<Report/>, tasks:<Tasks/>, meeting:<Meeting/>, archive:<Archive/>, search:<Search/> };
  return <div className="app-shell"><aside><div className="brand"><span>W</span><div><b>Workmate</b><small>AI 업무지원</small></div></div><nav>{navigation.map(n=><button key={n.id} className={view===n.id?"active":""} onClick={()=>setView(n.id)}><span>{n.icon}</span>{n.label}</button>)}</nav><div className="profile"><div>이</div><span><b>이병준</b><small>Game Team</small></span><button aria-label="설정">•••</button></div></aside><main><div className="topbar"><span className="mobile-brand">Workmate AI</span><div className="system"><i/> 모든 시스템 정상</div><button className="bell" aria-label="알림">♢<em>2</em></button></div><div className="content">{screens[view]}</div></main></div>;
}
