import { setTimeout as delay } from "node:timers/promises";
import { db, locked } from "./store";
import { dayDate, sourceTitle, destinationTitle, windows, yesterday } from "./skill";
import {
  enqueue,
  generate,
  publish,
  recoverPublications,
  register,
  routeKey,
  safeError,
} from "./workflow";

/** 정보 공유방이 새로 열린 시점에 전날 작업을 등록하고 생성·게시를 이어가는 감지 루프.
 * 첫 관측의 기존 창은 제외하며, 결과를 보내는 AI INSIGHT 창은 열려 있을 필요가 없다. */
async function watch() {
  let previous: Set<number> | undefined;
  let pending: Promise<void> | undefined;
  let lastError = "";
  let stopping = false;
  const dates = new Set<string>();
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      stopping = true;
    });
  const route = await register();
  console.log(
    `TypeScript 브리핑 감지 시작 · 목적지 ${destinationTitle} · 창 없는 서버 이미지 전송`,
  );
  while (!stopping) {
    try {
      const opened = (await windows()).filter((w) => w.title === sourceTitle);
      const current = new Set(opened.map((w) => w.hwnd));
      if (
        previous &&
        current.size === 1 &&
        [...current].some((id) => !previous!.has(id))
      )
        dates.add(yesterday());
      previous = current;
      for (const day of dates) {
        await enqueue(route.id, day, true);
        dates.delete(day);
      }
      if (!pending)
        pending = locked(async (assertLock) => {
          await recoverPublications(route, assertLock);
          const job = await db.briefingJob.findFirst({
            where: {
              routeId: route.id,
              publish: true,
              state: { in: ["queued", "preview"] },
              OR: [{ retryAt: null }, { retryAt: { lte: new Date() } }],
            },
            orderBy: { day: "asc" },
          });
          if (job) {
            try {
              await generate(route, job, assertLock);
            } catch (e) {
              await db.briefingJob.update({
                where: { id: job.id },
                data: {
                  error: safeError(e),
                  retryAt: new Date(Date.now() + 5 * 60000),
                },
              });
              console.error(safeError(e));
            }
          }
          await publish(route, assertLock);
        })
          .catch((e) => {
            if (lastError !== safeError(e))
              console.error((lastError = safeError(e)));
          })
          .finally(() => {
            pending = undefined;
          });
    } catch (e) {
      if (lastError !== safeError(e)) console.error((lastError = safeError(e)));
    }
    await delay(5000);
  }
  await pending;
}

// CLI 진입점이다. 이 파일은 import만 해도 마지막 main()이 실행되므로 재사용 함수는 workflow.ts에서 가져온다.
async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "watch") return watch();
  if (command === "register") {
    const route = await register();
    console.log("TypeScript 엔진으로 브리핑 경로 확인 완료", {
      sourceChatId: route.sourceChatId,
      destinationChatId: route.destinationChatId,
    });
    return;
  }
  if (command === "status") {
    const [route, jobs, review] = await Promise.all([
      db.briefingRoute.findUnique({ where: { id: routeKey } }),
      db.briefingJob.findMany({
        where: { routeId: routeKey },
        orderBy: { day: "desc" },
        take: 14,
        select: {
          id: true,
          day: true,
          state: true,
          publish: true,
          error: true,
          retryAt: true,
          summary: true,
          cards: {
            select: { id: true, position: true, state: true },
            orderBy: { position: "asc" },
          },
        },
      }),
      db.briefingCard.findMany({
        where: {
          job: { routeId: routeKey },
          state: { in: ["sending", "uncertain"] },
        },
        select: { id: true, position: true, state: true, receipt: true },
      }),
    ]);
    console.log(JSON.stringify({ route, jobs, review }, null, 2));
    return;
  }
  if (command === "generate") {
    if (args.length !== 2 || args[0] !== "--date")
      throw new Error("사용법: npm run briefing:generate -- --date YYYY-MM-DD");
    await locked(async (assertLock) => {
      const route = await register();
      const job = await enqueue(route.id, args[1], false);
      try {
        await generate(route, job, assertLock);
      } catch (e) {
        await db.briefingJob.update({
          where: { id: job.id },
          data: { error: safeError(e) },
        });
        throw e;
      }
    });
    return;
  }
  if (command === "dry-run") {
    if (args.length !== 2 || args[0] !== "--date")
      throw new Error("사용법: npm run briefing:dry-run -- --date YYYY-MM-DD");
    await locked(async (assertLock) => {
      const route = await register();
      const job = await db.briefingJob.findUnique({
        where: { routeId_day: { routeId: route.id, day: dayDate(args[1]) } },
      });
      if (!job || !["ready", "preview"].includes(job.state))
        throw new Error("먼저 해당 날짜의 카드를 생성하세요.");
      const { dryRunCards } = await import("./workflow");
      await dryRunCards(route, job.id, assertLock);
    });
    return;
  }
  if (command === "resolve") {
    const [id, action] = args;
    if (!/^\d+$/.test(id ?? "") || !["sent", "retry"].includes(action))
      throw new Error(
        "사용법: npm run briefing:resolve -- <카드ID> sent|retry",
      );
    await locked(async (assertLock) => {
      const card = await db.briefingCard.findFirst({
        where: {
          id: Number(id),
          job: { routeId: routeKey },
          state: "uncertain",
        },
      });
      if (!card) throw new Error("확인 필요 상태의 카드가 아닙니다.");
      assertLock();
      const updated = await db.briefingCard.updateMany({
        where: {
          id: Number(id),
          job: { routeId: routeKey },
          state: "uncertain",
        },
        data: {
          state: action === "retry" ? "pending" : "sent",
          receipt: {
            resolvedByUser: true,
            action,
            previousReceipt: card.receipt,
          },
        },
      });
      if (!updated.count) throw new Error("확인 필요 상태의 카드가 아닙니다.");
    });
    console.log("게시 상태 갱신 완료");
    return;
  }
  throw new Error(
    "명령: register, generate --date YYYY-MM-DD, dry-run --date YYYY-MM-DD, watch, status, resolve",
  );
}

main()
  .catch((e) => {
    console.error(safeError(e));
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
