# 카카오톡 워크스페이스

[AWS 웹앱 열기](https://autokakao.hongsik.blog/) · [멘토 사용 안내](MENTOR_GUIDE.md) · [서버 상태](https://autokakao.hongsik.blog/mission-api/health)

카카오톡에서 일정을 찾고 공지를 작성한 뒤 전송 결과를 확인하는 웹앱입니다. 회원별 예시 방에서 검색, 전송, 카드뉴스, 핫딜을 체험할 수 있습니다. 작성 중인 문장을 AI로 편집하고 테스트 결제로 이용 횟수를 충전할 수 있습니다.

**멘토님께** · 웹앱에서 카카오로 로그인한 뒤 **내 테스트 방 → 프로젝트 스터디 → 본문 검색**에서 **금요일**을 찾아보세요. AI 문장 도우미로 공지를 다듬고 테스트 방에 전송한 뒤 오른쪽 위 **피드백**에서 의견을 보내 주세요. 웹에서 체험할 때는 개발 환경이나 개인 API 키가 필요하지 않습니다.

**본인 PC 카카오톡 연결** · [Windows 연결 프로그램 ZIP](https://github.com/misohong0520-hue/autokakao-workspace/releases/latest/download/autokakao-windows.zip)을 내려받아 압축을 풀고 **Start-Autokakao.cmd**를 실행하세요. [처음 연결하는 방법](WINDOWS.md)을 따라 공유할 채팅창을 선택하고 웹에서 화면 조회와 초안 입력을 요청할 수 있습니다. 본인 PC에서 요청별로 승인하며 전송은 직접 합니다.

공개 버전의 범위는 사용자가 선택한 열린 창입니다. 전체 대화 DB 조회, 삭제 메시지 복구, 창 없는 자동 발송은 공개 Windows 버전에 포함되지 않습니다. 웹앱의 **내 테스트 방**에서는 회원별 예시 데이터로 검색·전송·카드뉴스·핫딜 등을 체험할 수 있습니다.

## 이번에 해결한 문제

기존 PC 앱에서 작성자가 공지를 다듬으려면 다른 도구로 이동해야 했습니다. 여러 사람이 웹을 사용할 때는 각자의 대화 예시·이용 횟수·결제 내역도 분리해야 했습니다. 회원 세션을 기준으로 데이터를 나누고, 메시지 작성창 안에서 AI 제안을 검토하도록 연결했습니다. 실제 전송은 작성자가 대상을 확인한 뒤에 진행합니다.

| 기술 | 맡은 일과 선택 이유 |
| --- | --- |
| Next.js · React · TypeScript | 방 목록, 검색, 작성창과 결제 화면을 같은 컴포넌트로 구성합니다. AWS에서는 정적 페이지로 제공해 화면과 API를 따로 배포할 수 있습니다. |
| Tailwind CSS · Base UI · Lucide | 버튼·탭·입력창의 모양, 키보드 상호작용, 아이콘을 일관되게 만듭니다. |
| TanStack Query · Axios · Zustand | 서버 조회와 재시도, HTTP 요청, 화면의 선택 상태를 나눠 관리합니다. |
| Node.js · Express · Zod | 세션을 확인하고 요청의 경로, 본문 형식, 길이를 서버에서 검증합니다. |
| Better Auth · SQLite | 카카오·Google·이메일 로그인을 처리하고 회원별 데이터와 결제 이력을 저장합니다. 한 서버에서 관리하기 간단합니다. 여러 서버로 늘릴 때는 작업 큐와 DB 공유가 필요합니다. |
| Google Gen AI SDK · Vertex AI | 사용자가 제출한 초안을 다듬고 공지로 정리하거나 요약합니다. 결과가 돌아오면 작성자가 적용 여부를 선택합니다. |
| 토스페이먼츠 SDK | 가상 결제창을 열고 Express 서버에서 금액과 주문 소유자를 검증합니다. 테스트 주문 한 건에 AI 20회를 지급합니다. |

## 코드 따라 읽기

1. **로그인** · [로그인 폼](frontend/components/account-forms.tsx)에서 인증을 시작합니다. [Express 서버](mission/server.mjs)가 Better Auth 세션을 조회해 회원을 정합니다. [소셜 로그인 설정](mission/auth-social.mjs)은 로그인 제공자별 설정을 관리합니다.
2. **방·대화 조회** · [메인 화면](frontend/app/page.tsx)에서 방을 누르면 [HTTP 클라이언트](frontend/lib/api.ts)가 현재 선택한 데이터 출처를 보냅니다. [서버](mission/pc-relay.mjs)가 회원의 PC 등록과 세션을 확인합니다. 예시 방 요청은 [워크스페이스](mission/workspace.mjs)와 [테스트 저장소](mission/workspace-store.mjs)로 갑니다. 시간이 걸리는 작업은 [작업 큐](backend/src/jobs.ts)가 접수하고 화면이 작업 ID로 완료를 확인합니다.
3. **문장 편집** · [AI 문장 도우미](frontend/components/draft-assistant.tsx)에서 제안을 요청하면 서버가 잔액을 확인하고 [Vertex AI](mission/vertex.mjs)에 초안과 편집 방식을 전달합니다. 성공하면 한 번 차감합니다. 결과를 적용해도 [전송 화면](frontend/components/send-panel.tsx)에서 사용자가 확인하기 전에는 발송되지 않습니다.
4. **테스트 결제** · [결제 페이지](frontend/app/checkout/page.tsx)가 주문을 생성합니다. [결제 서버](mission/payments.mjs)가 승인 결과를 확인하고 주문과 잔액을 함께 갱신합니다. 지연된 주문은 내역에서 다시 확인할 수 있습니다.
5. **피드백** · 상단에서 항목·별점·의견을 보내면 서버가 로그인한 회원의 의견으로 저장합니다. 최근 10건만 본인 화면에 표시합니다.

## Windows 프로그램의 흐름

[연결 프로그램](scripts/pc-agent.mjs)이 본인 PC에서 일회성 코드를 확인하고 [연결 서버](mission/pc-relay.mjs)에서 해당 PC의 요청을 받습니다. [Windows 작업 처리](backend/src/kakao/windows-workspace.mjs)는 사용자가 선택한 창인지 다시 확인합니다. [TypeScript 실행부](backend/src/kakao/native.ts)는 [WindowsInterop.cs](backend/native/WindowsInterop.cs), [BackgroundInput.cs](backend/native/BackgroundInput.cs), [Bridge.cs](backend/native/Bridge.cs)를 컴파일합니다. 원본 PowerShell 파일, DB나 외부 npm 패키지 없이 동작합니다. 개인 PC의 창 식별자는 로컬에서 관리하고 공개용 방 ID는 창 선택 시 새로 만듭니다.

- `npm run pc:check`로 컴파일만 확인합니다. PC를 등록하거나 카카오톡을 조회하지 않습니다.
- `npm run pc:zip`은 소스 목록에 지정한 파일만 압축하고 Windows에서 새 경로에 풀어 컴파일을 검증합니다.
- `npm run test:windows-ui`는 웹 빌드 후 설치된 Chrome에서 모의 응답으로 데스크톱·모바일 화면, 승인 거절, 재시도와 기존 화면을 검사합니다.

## 로컬에서 웹앱 검토하기

Node.js 22.23 이상과 npm을 사용합니다. 저장소 최상위 폴더에서 아래 명령을 순서대로 실행하세요. Windows PowerShell에서는 `npm` 대신 `npm.cmd`를 사용할 수 있습니다.

~~~sh
npm ci
npm --prefix mission ci
npm test
npm run build
npm start
~~~

[로컬 미리보기](http://127.0.0.1:3187/)에서 새 이메일 계정으로 가입합니다. 개발용 임시 데이터를 사용해 회원가입, 예시 방, 검색, 테스트 방 전송, 피드백을 검토할 수 있습니다. 서버를 종료하면 초기화됩니다. 소셜 로그인, 실제 AI 요청, 토스 테스트 승인은 상단 AWS 웹앱에서 체험하세요.

[배포 빌드](mission/deploy/build.mjs)는 정적 화면과 서버 코드를 분리합니다. 별도 서버를 구성할 때는 [환경변수 예시](mission/.env.example)를 참고하세요. 인증 정보는 서버에서만 관리합니다. 공개 코드의 테스트는 모의 요청과 임시 회원을 사용합니다.

## 확인할 API

| 요청 | 결과 |
| --- | --- |
| `GET /mission-api/health` | DB가 응답하면 `{"ok":true}` |
| `GET /mission-api/me` | 로그인 회원과 보유 크레딧, 사용 가능한 기능 |
| `GET /mission-api/pc/` · `POST /mission-api/pc/pair-code` | 본인 등록 상태 확인과 카카오 회원용 일회성 코드 발급 |
| `POST /mission-api/workspace/api/jobs` · `GET /mission-api/workspace/api/jobs/:id` | 작업 접수와 결과 조회 |
| `POST /mission-api/draft` | 작성한 문장에 대한 편집 제안 |
| `GET · POST /mission-api/orders` · `POST /mission-api/confirm` | 주문 내역·생성 및 가상 승인 검증 |
| `GET · POST /mission-api/feedback` | 본인이 보낸 피드백 조회와 신규 등록 |

서버 상태를 제외한 위 API는 로그인 세션이 필요합니다. 회원·주문·PC 소유권은 서버에서 확인합니다. 클라이언트가 보낸 회원 이름으로 소유자를 결정하지 않습니다.
