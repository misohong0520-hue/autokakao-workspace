# API 기능 명세서

현재 지원 대상은 Windows입니다. 이 문서는 AWS 회원 API와 등록 Windows PC에서 실행하는 로컬 API를 함께 설명합니다. 서버 응답 정상 여부와 실제 카카오톡 작업 성공은 각각 확인해야 합니다.

## 주소와 인증

| 구분 | 기본 주소 | 인증과 실행 조건 |
| --- | --- | --- |
| 공개 회원 서버 | https://autokakao.hongsik.blog | 회원 기능은 세션 쿠키 필요 |
| 회원 기능 | /mission-api | Better Auth 세션 |
| Windows 작업 중계 | /mission-api/workspace | 회원 세션, 등록한 PC, 온라인 상태 |
| Windows 로컬 엔진 | http://127.0.0.1:3001 | 로컬 호스트·출처 검사 |
| 에이전트 통신 | /mission-api/pc-agent | 등록된 장비 자격 증명 |

PC 중계는 회원이 선택한 등록 장비를 대조합니다. 요청에 다른 계정이나 장비를 지정해 권한을 변경할 수 없습니다. 문서의 예시는 형식 설명이며 실제 토큰·비밀번호·대화가 포함되지 않습니다.

## 웹 회원과 지원 상태

| 메서드 | 경로 | 요청과 결과 |
| --- | --- | --- |
| GET | /mission-api/health | SQLite 점검, 정상 시 200과 {"ok":true} |
| GET | /api/auth/providers | 사용할 수 있는 로그인 공급자 |
| POST | /api/auth/sign-in/social | provider 지정, 공급자 인증 URL 반환 |
| GET | /api/auth/callback/kakao | 공급자 콜백과 회원 세션 생성 |
| GET | /api/auth/callback/google | 공급자 콜백과 회원 세션 생성 |
| POST | /api/auth/sign-up/email | 이름·이메일·전용 비밀번호로 가입 |
| POST | /api/auth/sign-in/email | 이메일 로그인 |
| POST | /api/auth/sign-out | 현재 회원 세션 종료 |
| GET | /api/auth/get-session | 회원 인증 세션 |
| GET | /mission-api/me | id·name·credits·aiReady·payReady |
| POST | /mission-api/draft | text·mode·requestId로 AI 편집, 결과와 잔여 횟수 |
| GET | /mission-api/feedback | 회원 자신의 최근 피드백 |
| POST | /mission-api/feedback | area·rating·comment 저장 |
| GET | /mission-api/orders | 회원별 테스트 주문 |
| POST | /mission-api/orders | 테스트 결제 주문 생성 |
| POST | /mission-api/confirm | 테스트 결제 확인 |
| POST | /mission-api/orders/:id/cancel | 테스트 주문 취소 처리 |
| POST | /mission-api/orders/:id/retry | 테스트 주문 확인 재시도 |

AI는 설정과 이용 횟수가 필요합니다. mode는 polish, notice, summary입니다. 웹 AI는 사용자가 입력한 문장만 처리합니다. 카드뉴스 자동화와 별도 기능입니다. 테스트 결제의 성공은 실결제를 뜻하지 않습니다.

## Windows 연결과 다운로드

| 메서드 | 경로 | 결과와 조건 |
| --- | --- | --- |
| GET | /mission-api/pc/ | canPair·selected·device, 기기명·온라인 상태 |
| POST | /mission-api/pc/pair-code | 최초 연결 코드와 만료 시각 |
| POST | /mission-api/pc/source | 본인 등록 장비 선택 |
| POST | /mission-api/pc/disconnect | 본인 장비 연결 해제 |
| POST | /mission-api/pc/activate | 로그인 세션에 본인 device를 연결해 에이전트 작업 시작 허용 |
| POST | /mission-api/pc/deactivate | 현재 로그인 세션의 PC 사용 종료 |
| POST | /mission-api/pc-agent/lifecycle | 장비 인증 후 유효한 웹 사용 세션 존재 여부 확인 |
| POST | /mission-api/pc-agent/pair | 최초 장비 등록, 확인 정보 필요 |
| POST | /mission-api/pc-agent/poll | 인증된 에이전트에 작업 전달 |
| POST | /mission-api/pc-agent/result | 장비의 처리 결과 회신 |
| GET | /mission-api/pc-installer/mac-arm64 | Mac 지원 종료, 410 |

현재 배포판에는 설치 프로그램을 이용한 최초 등록을 위한 아래 확장도 있습니다. GitHub 기본 연결 코드 경로와 함께 사용되며 회원의 장비 소유 확인을 대체하지 않습니다.

| 메서드 | 배포판 확장 경로 | 동작 |
| --- | --- | --- |
| GET | /mission-api/pc-installer | Windows 설치 파일, 준비 상태에 따라 200 또는 503 |
| GET | /mission-api/pc-installer/status | 설치 파일 준비 상태, macArm64Available은 false |
| POST | /mission-api/pc-agent/setup/start | 설치 요청 시작 |
| POST | /mission-api/pc-agent/setup/poll | 사용자 승인 완료 여부 확인 |
| GET | /mission-api/pc/setup/:id | 설치 요청의 기기 정보 확인 |
| POST | /mission-api/pc/setup/approve | 로그인한 사용자가 최초 연결 승인 |
| POST | /mission-api/pc/setup/cancel | 설치 요청 취소 |

## Windows 로컬 작업 API

| 메서드 | 경로 | 결과 |
| --- | --- | --- |
| GET | /api/health | 엔진·플랫폼·지원 명령과 전송 방식 |
| POST | /api/jobs | 작업 접수, 202와 id·state·createdAt |
| GET | /api/jobs | 최근 작업 목록, 큰 result 생략 |
| GET | /api/jobs/:id | 작업 상태와 최종 결과 또는 오류 |
| GET | /api/protocol/session | 저장된 연결 상태 확인 |
| POST | /api/protocol/login | 기존 전송 계정 연결 작업 접수 |
| GET | /api/protocol/receipts/:id | 발송 요청의 저장 결과 조회 |
| GET | /api/briefings | 저장된 카드뉴스 목록 |
| GET | /api/cards/:id.png | 저장된 카드 이미지 |

AWS에서 접근할 때는 /mission-api/workspace 뒤에 위 경로를 붙입니다. 예를 들어 /mission-api/workspace/api/jobs로 요청합니다.

### 작업 명령

| command | 기능과 주요 입력 |
| --- | --- |
| ping | 카카오톡 및 엔진 상태 |
| rooms | 방 목록 |
| windows | 열린 카카오톡 창 |
| read | 선택한 방의 대화, room·n |
| grep | 본문 검색, query |
| undo | 남아 있는 삭제 관련 기록, room·n |
| sql | 선택 대상 조회, query |
| cols | 테이블 열 정보 |
| names | 사용자 이름 |
| keys | 기존 로컬 저장소 준비 상태 관리 |
| send | 대상·내용·전송 방식·미발송 확인 |
| peek | 선택 창 또는 방의 조회 |

```json
{
  "command": "read",
  "room": "선택한 방 이름",
  "n": 30
}
```

작업은 queued → running → done 또는 failed 순서로 진행합니다. 최종 result는 명령마다 다릅니다. room과 같은 대상 값은 실제 방 목록에서 선택합니다. send는 실제 발송을 유발할 수 있으므로 대상·내용 확인과 미발송 검사를 거칩니다. 카드뉴스 생성과 자동 감시는 기존 scripts/briefing CLI 경로를 사용하며, 카드 목록 GET을 호출한다고 새 카드가 생성되지는 않습니다.

### Socket.IO

Windows 로컬 서버의 job 이벤트는 작업 상태 변경을 알립니다. 큰 result는 작업 조회 API에서 받습니다. AWS와 개인 PC의 운영 중계는 HTTP 폴링입니다. 두 사용자 Socket.IO 시험용 허브는 별도 테스트이며 이 공개 서비스의 회원 중계를 교체하지 않았습니다.

PC poll 응답의 sessionActive가 false이면 세션에 맞춰 실행된 에이전트는 종료합니다. 로그아웃만으로 최초 PC 등록과 장비 자격을 삭제하지는 않으므로 다음 로그인에서 같은 등록을 재사용합니다.

## 상품 자동화

로컬 /api/brandconnect 아래에서 status, config, session-check, register, collect, candidates, verify, preview, publish, publications/:id/card, publications/:id/reconcile, publications/:id/resolve 경로를 제공합니다. 생성·수집·게시 요청은 운영 설정과 사용자 확인이 필요하며 이번 서버 상태 점검에서 실행하지 않았습니다.

## 오류와 재시도

| 상태 | 의미 |
| --- | --- |
| 202 | 접수됨, 최종 성공은 작업 결과로 확인 |
| 400 | 요청 형식·입력 오류 |
| 401 | 회원 또는 장비 인증 필요 |
| 403 | 소유자·계정·출처 등 접근 조건 불충족 |
| 404 | 작업·결과·경로 없음 |
| 409 | 대상 장비·계정·중복 요청 충돌 |
| 410 | 만료된 설치 요청 또는 Mac 지원 종료 |
| 413 | 요청 크기 제한 |
| 429 | 요청량 또는 작업 대기량 제한 |
| 502 | 외부 처리 실패 |
| 503 | PC 오프라인 또는 기능 설정·설치 파일 준비 안 됨 |
| 504 | PC 응답 제한 시간 초과 |

전송 응답이 없을 때 새 발송을 반복하면 중복 메시지가 생길 수 있습니다. 저장된 요청 결과를 먼저 조회하고 사용자 확인 뒤에 후속 작업을 진행합니다.
