# Windows 자동화 코드 흐름

## 회원 로그인과 PC 작업

브라우저가 카카오 로그인으로 회원 세션을 만들면 AWS 회원 서버가 등록된 PC를 선택합니다. 사이트의 카카오 회원과 PC용 카카오톡의 로그인 상태는 따로 확인합니다. 웹 회원 로그인만으로 로컬 카카오톡의 DB나 창을 사용할 수 없습니다.

`frontend/components/mentor-access.tsx`는 회원 진입을 담당하고 `pc-connection.tsx`는 Windows PC 등록과 연결 상태를 표시합니다. Mac 접속은 `unsupported-mac.tsx`에서 Windows 지원 안내로 종료합니다. 지원 중단은 운영 안내이며 Mac용 시험 코드가 저장소에 존재한다고 지원되는 것은 아닙니다.

`mission/pc-relay.mjs`는 회원 세션과 PC 등록 소유자를 대조합니다. 다른 회원의 장비로 요청을 보내지 않으며 PC가 오프라인이면 오류를 반환합니다. `scripts/pc-agent.mjs`는 웹 서버에 주기적으로 접속하여 작업을 수신하고 Windows의 로컬 HTTP API로 전달합니다. 이 경로는 HTTP 폴링입니다. 로컬 Socket.IO 작업 알림과 AWS 폴링 경로를 혼동하지 않습니다.

## 작업 접수와 완료

```mermaid
sequenceDiagram
  participant Web as 웹 화면
  participant AWS as 회원 API
  participant PC as Windows 연결 프로그램
  participant API as 로컬 Express
  participant Queue as 작업 큐
  Web->>AWS: 회원 세션과 작업 요청
  PC->>AWS: 등록된 PC로 작업 수신
  PC->>API: 기존 로컬 API 호출
  API->>Queue: 검증한 작업 추가
  API-->>PC: 202와 작업 ID
  PC-->>AWS: 접수 결과
  AWS-->>Web: 작업 ID
  Queue->>Queue: queued → running → done 또는 failed
  Web->>AWS: 작업 ID로 결과 조회
  AWS-->>Web: 최종 결과 또는 오류
```

HTTP 202는 접수 완료입니다. `done`과 `failed` 상태가 실제 처리 결과입니다. `backend/src/jobs.ts`는 한 프로세스에서 작업을 순서대로 실행하며 작업 상태를 이벤트로 알립니다. 일반 작업 목록은 메모리 기반이고 발송 이력·카드뉴스 기록은 별도 영구 저장 경로를 사용합니다.

## C#과 TypeScript의 경계

`native.ts`는 C# 소스 변경을 확인하고 필요한 브리지를 빌드한 뒤 별도 프로세스로 호출합니다. `Bridge.cs`가 요청을 해석하여 Windows 기능을 호출하고 JSON으로 응답합니다. 화면은 이 JSON을 TypeScript 엔진과 API를 거쳐 받습니다.

`WindowsInterop.cs`는 Windows 네이티브 함수의 형식을 선언합니다. `BackgroundInput.cs`는 창의 입력 컨트롤을 다루는 보조 코드입니다. `Scanner.cs`는 기존 데이터 접근 처리를 위한 Windows 전용 구성 요소입니다. 이 문서는 암호화 키 추출이나 암호 보호 해제의 절차·알고리즘을 다루지 않습니다.

조회 작업은 저장소 계층이 만든 방·대화 결과를 사용합니다. 창 입력 작업은 선택한 방과 내용을 확인한 후 Windows 브리지를 호출합니다. 프로토콜 전송 경로는 `protocol.ts`와 `scripts/protocol`의 기존 모듈을 사용하므로 모든 전송이 C# 입력 동작을 거치는 것은 아닙니다.

## 저장소 구분

| 저장소 | 데이터와 사용 위치 |
| --- | --- |
| 카카오톡의 로컬 기록 | 사용자의 Windows PC, 대화 조회·검색·삭제 기록 확인 |
| 로컬 작업 메모리 | 대기·진행·완료 상태, 최근 실행 이력 |
| PostgreSQL | Prisma가 관리하는 동기화 데이터·카드뉴스·게시 이력 |
| AWS SQLite | 웹 회원·잔여 이용 횟수·피드백·PC 등록 |
| 브라우저 상태 | 현재 메뉴와 선택 방, 요청 결과 캐시 |

웹 브라우저의 localStorage가 카카오톡 DB를 대신하는 구조는 아닙니다. 삭제 기록 확인은 실제 로컬에 남아 있는 범위를 처리합니다.

## 카드뉴스 경로

`scripts/briefing/main.ts`에서 기존 작업을 시작합니다. `workflow.ts`와 `skill.ts`를 통해 대상 날짜와 방의 자료를 준비하고 `photos.ts`에서 사진을 처리합니다. `compose.ts`, `cards.ts`, `codex.ts`가 원고와 PNG를 만들고 `store.ts`가 기록을 저장합니다. `publishing.ts`가 승인·설정에 맞는 게시 작업과 결과 기록을 담당합니다.

실제 생성에는 Codex 로그인과 이미지 렌더링 환경이 필요합니다. 통신 시험에서 모의 카드 9장을 저장한 결과는 실제 AI 카드뉴스 생성이나 실제 발송의 성공을 뜻하지 않습니다.
