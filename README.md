# 카카오톡 워크스페이스

[웹사이트](https://autokakao.hongsik.blog/) · [API 기능 명세서](docs/API_SPECIFICATION.md) · [코드 흐름](docs/WINDOWS_CODE_FLOW.md) · [서버 처리 현황](docs/SERVER_STATUS.md)

[서비스 사용 안내](USER_GUIDE.md)에서 계정 로그인과 Windows PC 연결 순서를 확인할 수 있습니다.

## 지원 환경

**현재 자동화 기능은 Windows 버전만 지원합니다. Mac에서는 기능이 작동하지 않습니다.**

Windows 10/11 x64, 로그인된 Windows 데스크톱, PC용 카카오톡과 실행 중인 Autokakao 연결 프로그램이 필요합니다. Mac에서는 DB 조회, 삭제 기록 복구, 메시지 전송, 카드뉴스 자동화를 지원하지 않습니다. Mac 접속 시 연결·설치 안내를 표시하지 않고 지원 환경을 안내합니다. 기존 Mac 시험용 ZIP의 다운로드 제공도 중단합니다.

카카오 웹 로그인은 사이트 회원 인증입니다. 회원의 카카오톡 기록을 가져오려면 등록한 Windows PC가 켜져 있고 카카오톡과 연결 프로그램이 실행 중이어야 합니다. 카드뉴스는 PostgreSQL, 로그인된 Codex CLI와 이미지 렌더링 브라우저 등 별도 실행 환경이 필요합니다. 삭제 기록은 로컬에 원문이나 관련 기록이 남은 범위에서 확인하며 모든 삭제 내용을 복구할 수 있다는 의미는 아닙니다.

최초 연결을 완료한 회원은 다시 로그인하면 기존 PC 등록을 자동으로 사용합니다. 등록 PC의 연결 프로그램이 종료돼 있어도 작업 화면과 메뉴를 유지하고 연결 상태를 안내합니다. 재설치 화면으로 보내지 않습니다. PC가 연결되면 조회와 전송을 다시 사용할 수 있습니다.

Windows 설치 프로그램이 등록한 `autokakao://start` 연결을 카카오 로그인 버튼에서 호출합니다. 서버가 해당 회원과 PC의 로그인 세션을 확인하면 에이전트와 로컬 백엔드를 시작합니다. 로그아웃하면 해당 세션을 해제하고, 사용 중인 세션이 모두 종료된 PC의 에이전트와 실행기가 종료됩니다. 여러 브라우저 세션에서 같은 PC를 쓰고 있다면 마지막 세션이 종료될 때 중지합니다.

브라우저가 처음 표시하는 외부 앱 열기 확인은 직접 허용해야 합니다. 브라우저가 허용 선택을 기억하거나 자동 실행을 허용하는 환경에서 추가 연결 버튼 없이 사용할 수 있습니다. 이 확인창을 웹사이트에서 생략하거나 모든 브라우저의 자동 실행을 보장할 수는 없습니다. PC용 카카오톡 자체의 로그인은 유지되어 있어야 합니다.

## 구현한 기능

| 기능 | 실행 위치와 조건 |
| --- | --- |
| 카카오·Google·이메일 회원 로그인 | AWS 회원 서버, 공급자 설정 필요 |
| 회원별 Windows PC 연결 | 최초 등록 후 해당 회원의 PC로 요청 전달 |
| 방 목록·대화 조회·검색·이름·SQL 조회 | 등록된 Windows PC의 기존 엔진 |
| 삭제 기록 확인 | Windows 로컬에 남아 있는 기록 범위 |
| 메시지 작성·전송·실행 이력 | 대상과 내용을 확인하고 명시적으로 실행 |
| 카드뉴스 생성·저장·게시 | Windows의 기존 briefing 파이프라인과 추가 환경 설정 |
| AI 문장 도우미 | Google Vertex AI 설정과 잔여 이용 횟수 필요 |
| 피드백·가상 결제 | 회원별 관리, 결제는 테스트 환경 |
| Socket.IO 작업 알림 | Windows 로컬 작업 상태 전파 |

AWS의 회원 API와 Windows의 자동화 엔진은 별도로 실행됩니다. 연결 프로그램은 웹 서버가 전달한 요청을 기존 로컬 API로 전달합니다. 공개 웹 서버가 회원 전체의 카카오톡 DB를 가지고 있지는 않습니다.

## 서버 처리 현황

![실제 점검 결과를 기반으로 만든 서버 처리 현황](docs/images/server-status.png)

점검 시각과 근거는 [서버 처리 현황 문서](docs/SERVER_STATUS.md)에 기록합니다. 이미지의 정상 응답은 웹·회원 서버의 상태를 뜻합니다. 종료된 Windows 엔진과 미지원 Mac 자동화를 정상 처리로 표시하지 않습니다. Socket.IO의 두 사용자 시험은 테스트 DB를 사용한 통신·분리 검증입니다.

## 프레임워크와 라이브러리

아래 버전은 GitHub 저장소의 패키지 선언을 기준으로 합니다. 웹 서비스 운영본과 개발 폴더의 잠금 파일이 다르면 설치되는 세부 버전도 다를 수 있습니다.

| 계층 | 주요 도구 | 역할 |
| --- | --- | --- |
| 화면 | Next.js 16, React 19, TypeScript | 페이지 구성, 상태에 따른 화면 전환, 정적 배포 빌드 |
| UI | shadcn/ui, Base UI, Tailwind CSS 4, Lucide React | 입력·버튼·표·아이콘·반응형 스타일 |
| 요청과 상태 | Axios, TanStack Query 5, Zustand 5 | HTTP 요청, 작업 결과 조회·캐시, 현재 메뉴·선택 방 |
| HTTP 서버 | Express 5, Zod 4, CORS | API 라우팅, 입력 검사, 로컬 출처 제한 |
| 회원 인증 | Better Auth | 로그인 공급자 연결, 회원 세션 |
| 실시간 알림 | Socket.IO 4, socket.io-client 4 | 로컬 작업 상태의 변경 알림 |
| 저장 | Prisma 7, PostgreSQL, pg | 방 동기화·카드뉴스·게시 결과 |
| 회원 저장 | Node.js 내장 SQLite | AWS 회원·이용권·피드백·등록 PC 정보 |
| AI | Google Gen AI SDK, Codex CLI | 웹 문장 편집과 Windows 카드뉴스 파이프라인 |
| 결제 | Toss Payments SDK | 테스트 결제창 |
| Windows 연동 | .NET Framework C#, Win32 API | 창 검색·화면 상태·입력 제어, Node와 Windows 경계 |
| 테스트 | Node Test Runner, Playwright | 자동 검사와 브라우저 회귀 확인 |
| 서버 운영 | Nginx, systemd, AWS EC2 Linux | HTTPS 진입점과 회원 API 프로세스 운영 |

실제 패키지 선언은 [frontend](frontend/package.json), [backend](backend/package.json), [mission](mission/package.json), [루트](package.json)에서 확인합니다.

웹 서비스 배포 모드의 설정값은 `hosted`입니다. 회원 서버는 `MISSION_WORKSPACE=hosted`, 정적 프런트엔드 빌드는 `NEXT_PUBLIC_WORKSPACE=hosted`를 사용합니다. 기존 배포 환경을 이 소스로 업데이트할 때 서버 환경변수와 프런트엔드 빌드 설정을 함께 적용합니다. 배포 스크립트와 `mission/.env.example`에도 같은 값을 사용합니다.

## 코드 흐름

```mermaid
flowchart TD
  A[Next.js 화면에서 카카오 로그인] --> B[AWS 회원 세션 확인]
  B --> C[등록된 Windows PC 선택]
  C --> D[PC 연결 프로그램이 작업 수신]
  D --> E[Express API와 Zod 입력 검사]
  E --> F[작업 ID 발급과 순차 큐]
  F --> G[TypeScript 카카오톡 엔진]
  G --> H[로컬 저장소 조회]
  G --> I[Windows C# 브리지]
  I --> J[창 탐색과 승인한 입력 작업]
  H --> K[결과와 실행 상태]
  J --> K
  K --> L[작업 결과 조회와 화면 갱신]
```

1. `frontend/lib/api.ts`가 요청을 보내고 작업 ID를 받습니다. TanStack Query가 결과를 갱신합니다.
2. `mission/server.mjs`가 회원 세션을 확인합니다. `mission/pc-relay.mjs`는 등록 소유자를 확인하고 `scripts/pc-agent.mjs`에 작업을 전달합니다.
3. `backend/src/server.ts`가 요청을 검사하고 `backend/src/jobs.ts`가 작업을 순서대로 실행합니다.
4. `backend/src/kakao/engine.ts`와 명령 처리부가 조회·검색·입력 등 작업을 분기합니다. 저장소 접근은 `store.ts`, Windows 연동은 `native.ts`가 담당합니다.
5. `native.ts`가 C# 브리지 프로세스를 호출하고 JSON으로 결과를 받습니다. 웹 페이지가 C#이나 로컬 파일에 직접 접근하지 않습니다.
6. 카드뉴스는 `scripts/briefing`에서 대화·사진 처리, 원고 구성, PNG 렌더링, 저장과 게시 단계를 진행합니다.

### C# 파일별 역할

| 파일 | 맡은 역할 |
| --- | --- |
| `backend/native/Bridge.cs` | Node에서 호출하는 진입점, 요청 분기와 Windows 기능 실행, JSON 응답 |
| `backend/native/WindowsInterop.cs` | Windows 창과 입력 관련 네이티브 함수 선언 |
| `backend/native/BackgroundInput.cs` | 카카오톡 입력 컨트롤 접근과 입력 동작 보조 |
| `backend/native/Scanner.cs` | 기존 엔진의 Windows 전용 데이터 접근 보조 |
| `backend/src/kakao/native.ts` | C# 빌드·호출과 TypeScript 연결 |
| `backend/src/kakao/store.ts` | 로컬 저장소를 엔진의 방·대화 조회 형식으로 제공 |

C# 전체가 DB 조회를 수행하는 구조는 아닙니다. TypeScript가 작업과 데이터 흐름을 관리하고 C#은 Windows 전용 호출을 담당합니다. 로컬 카카오톡 데이터와 웹 회원·카드뉴스 저장소는 서로 다릅니다. 자세한 읽기·입력·카드뉴스 경로는 [코드 흐름 설명](docs/WINDOWS_CODE_FLOW.md)을 참고합니다.

## Windows에서 실행

Node.js는 루트 프로젝트의 실행 조건을 충족하는 22 계열 이상을 사용합니다. 실제 설치 버전은 잠금 파일과 각 패키지의 engines 조건을 확인하세요.

```powershell
npm.cmd ci
npm.cmd run db:generate
npm.cmd run dev:backend
```

별도 터미널에서 `npm.cmd run dev:frontend`를 실행하고 `http://127.0.0.1:3000`을 엽니다. AWS 접속에서 개인 PC를 사용할 때는 최초 연결을 완료한 Windows PC의 에이전트를 실행합니다. 자동 실행 여부는 설치 방식과 사용자 설정에 따라 달라집니다.

카드뉴스·상품 게시 기능은 `.env.example`과 해당 스크립트의 설정을 확인합니다. 개인 계정 비밀번호나 토큰을 저장소에 넣지 마세요.

## 검증 범위

[서버 현황](docs/SERVER_STATUS.md)에서 실제 웹 응답과 모의 두 사용자 시험을 구분합니다. 실제 Mac 두 사용자 카카오톡 동시 사용은 검증 완료되지 않았으며 지원 대상에서 제외했습니다. Windows 자동화는 실행 시점의 카카오톡 로그인·권한·PC 온라인 상태에 영향을 받습니다.
