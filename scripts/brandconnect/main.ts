import { setTimeout as delay } from "node:timers/promises";
import { naver } from "../../backend/src/brandconnect/client";
import { collect } from "../../backend/src/brandconnect/collection";
import {
  CHANNEL_ID,
  hasStarted,
  SLOTS,
  kstDay,
  scheduledAt,
  windowState,
} from "../../backend/src/brandconnect/domain";
import { publish } from "../../backend/src/brandconnect/publishing";
import { approvedCardFormat } from "../../backend/src/brandconnect/card-renderer";
import { registerChannel } from "../../backend/src/brandconnect/registry";
import {
  prepareBatch,
  preview,
} from "../../backend/src/brandconnect/selection";
import {
  configOf,
  database,
  locked,
  safeError,
  setup,
} from "../../backend/src/brandconnect/store";
import { verifyShortlist } from "../../backend/src/brandconnect/verification";

function write(value: unknown) {
  process.stdout.write(JSON.stringify(value) + "\n");
}
async function status() {
  const db = await database();
  return {
    channel: await db.bcChannel.findUnique({ where: { id: CHANNEL_ID } }),
    config: await db.bcConfig.findUnique({ where: { channelId: CHANNEL_ID } }),
    collection: await db.bcCollectionRun.findFirst({
      where: { channelId: CHANNEL_ID },
      orderBy: { createdAt: "desc" },
    }),
    batches: await db.bcPublishBatch.findMany({
      where: { channelId: CHANNEL_ID },
      orderBy: { createdAt: "desc" },
      take: 4,
      select: { id: true, slot: true, state: true, error: true },
    }),
  };
}
async function tick() {
  const db = await database(),
    current = await setup();
  if (!current.enabled) return;
  const queued = await db.bcCollectionRun.findFirst({
    where: { channelId: CHANNEL_ID, state: "queued" },
    orderBy: { createdAt: "asc" },
  });
  if (queued) {
    await collect(queued.id);
    return;
  }
  for (const slot of SLOTS) {
    const now = new Date(),
      scheduled = scheduledAt(kstDay(now), slot);
    if (now < scheduled && scheduled.getTime() - now.getTime() > 20 * 60000)
      continue;
    const batch = await prepareBatch(slot, "live", now);
    if (["done", "empty", "skipped", "held"].includes(batch.state)) continue;
    const config = configOf(batch.config);
    if (now < scheduled) {
      if (batch.state !== "queued") continue;
      await db.bcPublishBatch.update({
        where: { id: batch.id },
        data: { state: "prefetching" },
      });
      let run = await db.bcCollectionRun.findFirst({
        where: { channelId: CHANNEL_ID },
        orderBy: { createdAt: "desc" },
      });
      if (
        !run ||
        run.state !== "complete" ||
        Date.now() - run.createdAt.getTime() > 30 * 60000
      )
        run = await collect(undefined, true);
      if (run.state !== "complete") {
        await db.bcPublishBatch.update({
          where: { id: batch.id },
          data: { state: "held", error: run.error ?? "사전 수집 미완료" },
        });
      } else {
        const result = await locked((assertLock) =>
          verifyShortlist(run.id, assertLock, true),
        );
        write({ stage: "prefetch", ...result });
        await db.bcPublishBatch.update({
          where: { id: batch.id },
          data: { state: "prefetched" },
        });
      }
      continue;
    }
    const window = windowState(now, scheduled, config, hasStarted(batch.state));
    if (window !== "due") {
      const occupied = await db.bcPublication.count({
        where: { batchId: batch.id, state: { not: "cancelled" } },
      });
      if (!occupied)
        await db.bcPublishBatch.update({
          where: { id: batch.id },
          data: {
            state: "skipped",
            error: "게시 허용 시간이 지나 새 상품은 발송하지 않았습니다.",
          },
        });
      continue;
    }
    await db.bcPublishBatch.update({
      where: { id: batch.id },
      data: { state: "collecting" },
    });
    let run = await db.bcCollectionRun.findFirst({
      where: { channelId: CHANNEL_ID },
      orderBy: { createdAt: "desc" },
    });
    if (
      !run ||
      run.state !== "complete" ||
      Date.now() - run.createdAt.getTime() > 3600000
    )
      run = await collect(undefined, true);
    if (run.state !== "complete") {
      await db.bcPublishBatch.update({
        where: { id: batch.id },
        data: { state: "held", error: run.error ?? "전체 수집 미완료" },
      });
      continue;
    }
    const verified = await locked((assertLock) =>
      verifyShortlist(run.id, assertLock, true),
    );
    write({ stage: "purchase-check", ...verified });
    const result = await publish(slot);
    write({
      stage: "batch",
      id: result.id,
      state: result.state,
      error: result.error,
    });
  }
}
async function watch() {
  return locked(async (assertOwner) => {
    // 이전 프로세스가 없음을 DB 잠금으로 확인한 뒤 중단된 수집을 표시한다.
    try {
      await locked(async () => {
        await (
          await database()
        ).bcCollectionRun.updateMany({
          where: { channelId: CHANNEL_ID, state: "running" },
          data: {
            state: "failed",
            finishedAt: new Date(),
            error: "이전 수집 프로세스가 중단됐습니다. 새 수집을 실행하세요.",
          },
        });
      });
    } catch {}
    let stopping = false;
    process.once("SIGINT", () => {
      stopping = true;
    });
    process.once("SIGTERM", () => {
      stopping = true;
    });
    write({
      stage: "watching",
      slots: SLOTS,
      timeZone: "Asia/Seoul",
      browserLogin: false,
    });
    while (!stopping) {
      assertOwner();
      try {
        await tick();
      } catch (error) {
        write({ stage: "held", error: safeError(error) });
      }
      if (!stopping) await delay(30000);
    }
  }, 4);
}
const args = process.argv.slice(2),
  command = args[0] ?? "status",
  slot = Number(args[1] ?? 18);
try {
  await setup();
  if (command === "session") write(await naver("status"));
  else if (command === "register") write(await registerChannel());
  else if (command === "collect") write(await collect());
  else if (command === "preview") write(await preview(slot));
  else if (command === "publish") write(await publish(slot, true));
  else if (command === "verify")
    write(
      await locked(async (assertLock) => {
        const run = await (
          await database()
        ).bcCollectionRun.findFirst({
          where: { channelId: CHANNEL_ID, state: "complete" },
          orderBy: { createdAt: "desc" },
        });
        if (!run) throw new Error("전체 수집을 먼저 완료하세요.");
        return verifyShortlist(run.id, assertLock);
      }),
    );
  else if (command === "enable" || command === "disable") {
    if (command === "enable") {
      await naver("status");
      if (configOf(await setup()).includeImage) await approvedCardFormat();
      const channel = await (
        await database()
      ).bcChannel.findUniqueOrThrow({ where: { id: CHANNEL_ID } });
      if (!channel.verifiedAt)
        throw new Error("대상 방 연결 확인이 필요합니다.");
    }
    write(
      await (
        await database()
      ).bcConfig.update({
        where: { channelId: CHANNEL_ID },
        data: { enabled: command === "enable" },
      }),
    );
  } else if (command === "watch") await watch();
  else if (command === "status") write(await status());
  else
    throw new Error(
      "명령: status | session | register | collect | verify | preview [7|12|18|22] | publish [시간] | enable | disable | watch",
    );
} catch (error) {
  write({ error: safeError(error) });
  process.exitCode = 1;
} finally {
  await (await database()).$disconnect();
}
