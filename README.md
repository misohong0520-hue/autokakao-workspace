# 카카오톡 워크스페이스

[실행 중인 웹앱](https://autokakao.hongsik.blog/) · [멘토 사용 안내](MENTOR_GUIDE.md) · [Windows 설치 안내](WINDOWS.md)

Next.js 웹앱, Express 서버, Windows PC의 카카오톡 엔진을 연결합니다. 멘토가 본인의 Windows PC와 카카오 계정으로 로그인하면 본인 PC에 저장된 방 목록, 대화 조회, 검색, 삭제 기록, SQL 조회, 이름, 키 관리, 열린 창, 메시지 작성·전송 기능을 기존 엔진으로 사용할 수 있습니다. AI 문장 도우미, 토스 테스트 결제와 피드백은 AWS 서비스에서 회원별로 처리합니다.

코드 흐름은 다음과 같습니다.

1. AWS의 Better Auth가 카카오 회원 세션을 확인하고 일회성 PC 연결 코드를 발급합니다.
2. Windows의 scripts/pc-agent.mjs가 코드를 제출하고 같은 회원에게만 등록됩니다. 이후 웹 요청을 localhost Express로 전달합니다.
3. backend/src/server.ts는 작업을 검증해 backend/src/jobs.ts에 넣습니다. backend/src/kakao/engine.ts가 명령을 기존 로컬 엔진으로 전달합니다.
4. backend/src/kakao/store.ts는 카카오톡 저장소의 방·대화·키 정보를 로컬에서 처리합니다. backend/src/kakao/native.ts는 backend/native의 C# 파일을 컴파일해 Windows 기능을 호출합니다.
5. 전송은 backend/src/kakao/protocol.ts와 scripts/protocol의 기존 인증·전송 경로를 사용합니다. 작성자가 웹에서 미발송 검사와 내용 확인을 마친 뒤 실제 전송합니다.

원본 PowerShell 파일은 운영 경로에 필요하지 않습니다. 등록된 PC가 오프라인이면 화면에 오류가 표시됩니다. 개인정보와 연결 토큰은 저장소에 넣지 않습니다.

Node.js 22.23 이상과 Windows x64, PC 카카오톡이 필요합니다. 프로젝트를 내려받아 최상위 폴더에서 npm.cmd ci, npm.cmd run db:generate를 순서대로 실행하세요. 연결 프로그램은 기존 백엔드를 자동 실행합니다. 전체 사용 순서는 [멘토 안내](MENTOR_GUIDE.md)에 있습니다.

브랜드커넥트 상품 수집·예약 게시 및 카드뉴스는 별도 PostgreSQL과 네이버 계정 설정이 필요합니다. .env.example을 복사해 자신의 DATABASE_URL을 설정하고 npm.cmd run db:migrate를 실행하세요. 상품 수집용 brandconnect 패키지는 별도 npm 설치가 필요합니다. AI와 토스 테스트 결제의 클라우드 설정은 AWS 서버에 적용돼 있습니다. 개인용 결제 키나 Google Cloud 설정을 멘토 PC에 복사할 필요가 없습니다.

주요 라이브러리의 역할은 Next.js·React가 화면, Express·Zod가 API와 입력 검사, Better Auth가 계정, Prisma·PostgreSQL이 카드와 핫딜 기록, SQLite가 AWS 회원 및 예시 기록, Google Gen AI SDK가 Vertex AI 호출, Toss SDK가 가상 결제창, TanStack Query가 작업 결과 조회입니다. backend/vendor/agent-messenger는 PC 카카오톡의 기존 프로토콜 연결에 사용합니다.

웹앱 테스트는 npm.cmd --prefix mission test, PC 엔진 검사는 npm.cmd run type과 기존 backend/test를 사용합니다. Windows 연결 기능은 본인 PC에서 직접 검증해야 합니다.