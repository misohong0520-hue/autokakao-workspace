import "dotenv/config";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL이 필요합니다.");
export const db = new PrismaClient({adapter: new PrismaPg({connectionString})});

// PostgreSQL advisory lock으로 감지기·수동 CLI의 브리핑 DB 작업을 프로세스 간 직렬화한다.
// assertLock은 잠금 연결 유실 후 생성·게시를 계속하는 것을 막기 위해 주요 단계에서 호출한다.
export async function locked<T>(work: (assertLock: () => void) => Promise<T>) {
  const client = new pg.Client({connectionString, connectionTimeoutMillis: 5000, keepAlive: true});
  let lost = false;
  client.on("error", () => { lost = true; });
  await client.connect();
  try {
    const result = await client.query("SELECT pg_try_advisory_lock(713294, 2) held");
    if (!result.rows[0].held) throw new Error("다른 브리핑 작업이 실행 중입니다.");
    return await work(() => { if (lost) throw new Error("DB 작업 잠금 연결이 끊겼습니다."); });
  } finally { await client.end(); }
}
