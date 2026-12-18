// 실행 진입점: 터미널 위치와 관계없이 루트 .env를 먼저 읽고 HTTP 서버를 시작한다.
// server.ts가 초기화 중 환경변수를 사용하므로 아래의 동적 import로 실행 순서를 보장한다.
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
config({
  path: fileURLToPath(new URL("../../.env", import.meta.url)),
  quiet: true,
});
await import("./server");
