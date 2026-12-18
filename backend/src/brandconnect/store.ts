import "dotenv/config";
import pg from "pg";
import { Prisma } from "../../../generated/prisma/client";
import { CHANNEL_ID, CHANNEL_TITLE, defaults, type Config } from "./domain";

export const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
export async function database() {
  return (await import("../../../scripts/briefing/store")).db;
}
export async function setup() {
  const db = await database();
  await db.bcChannel.upsert({
    where: { id: CHANNEL_ID },
    create: { id: CHANNEL_ID, title: CHANNEL_TITLE },
    update: {},
  });
  return db.bcConfig.upsert({
    where: { channelId: CHANNEL_ID },
    create: { channelId: CHANNEL_ID, ...defaults },
    update: {},
  });
}
export function configOf(value: unknown): Config {
  const item = value as Partial<Config>;
  const config = Object.fromEntries(
    Object.entries(defaults).map(([key, value]) => [
      key,
      item[key as keyof Config] ?? value,
    ]),
  ) as Config;
  // Prisma의 @db.Date와 회차 JSON의 YYYY-MM-DD 표현을 같은 정책 값으로 정규화한다.
  const start = (value as { dailyBasisStart?: Date | string | null })
    .dailyBasisStart;
  config.dailyBasisStart =
    start instanceof Date
      ? start.toISOString().slice(0, 10)
      : typeof start === "string"
        ? start
        : null;
  return config;
}
export function safeError(error: unknown) {
  if (error instanceof Error && error.name === "ZodError")
    return "네이버 응답 형식이 변경됐거나 입력이 잘못됐습니다.";
  if (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    error.code.startsWith("P")
  )
    return "DB 작업을 완료하지 못했습니다.";
  return error instanceof Error
    ? error.message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[DB]").slice(0, 500)
    : "작업을 완료하지 못했습니다.";
}
/** 브리핑과 다른 잠금 번호. DB 연결 유실 후 외부 발송을 계속하지 않는다. */
export async function locked<T>(
  work: (assertLock: () => void) => Promise<T>,
  key: 3 | 4 | 5 = 3,
): Promise<T> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL 설정이 필요합니다.");
  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    keepAlive: true,
  });
  let lost = false;
  client.on("error", () => {
    lost = true;
  });
  await client.connect();
  try {
    const lock = await client.query(
      "SELECT pg_try_advisory_lock(713294, $1::int) held",
      [key],
    );
    if (!lock.rows[0].held)
      throw Object.assign(new Error("다른 핫딜 작업이 실행 중입니다."), {
        status: 409,
      });
    return await work(() => {
      if (lost) throw new Error("핫딜 DB 잠금 연결이 끊겼습니다.");
    });
  } finally {
    await client.end();
  }
}
