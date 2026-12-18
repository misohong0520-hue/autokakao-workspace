import { Router } from "express";
import { z } from "zod";
import {
  CHANNEL_ID,
  SLOTS,
  defaults,
  dailyBasisPeriod,
  isDailyBasis,
  historyStart,
  kstDay,
  reasonLabels,
  scheduledAt,
} from "./domain";
import { configOf, database, json, locked, safeError, setup } from "./store";
import { naver } from "./client";
import { collect, queueCollection } from "./collection";
import { preview } from "./selection";
import { registerChannel } from "./registry";
import { publish } from "./publishing";
import { verifyShortlist } from "./verification";
import { reconcile, resolve } from "./recovery";
import { publicationCard } from "./card";

export const brandconnectRouter = Router();
const slotSchema = z
  .object({
    slot: z.union([z.literal(7), z.literal(12), z.literal(18), z.literal(22)]),
  })
  .strict();
const configSchema = z
  .object({
    enabled: z.boolean().optional(),
    minScore: z.number().min(70).max(100).optional(),
    perBatch: z.number().int().min(1).max(5).optional(),
    cooldownHours: z.number().int().min(24).max(720).optional(),
    earlyHours: z.number().int().min(24).max(720).optional(),
    priceDropBps: z.number().int().min(500).max(10000).optional(),
    includeImage: z.boolean().optional(),
  })
  .strict();
brandconnectRouter.get("/status", async (_req, res) => {
  const config = await setup(),
    db = await database(),
    now = new Date(),
    cutoff = historyStart(now, config.historyWindow);
  const [channel, runs, batches, products, snapshots, verified, days] =
    await Promise.all([
      db.bcChannel.findUniqueOrThrow({ where: { id: CHANNEL_ID } }),
      db.bcCollectionRun.findMany({
        where: { channelId: CHANNEL_ID },
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
      db.bcPublishBatch.findMany({
        where: { channelId: CHANNEL_ID },
        orderBy: { createdAt: "desc" },
        take: 12,
        include: {
          publications: {
            select: {
              id: true,
              title: true,
              state: true,
              position: true,
              exposedAt: true,
              publicCost: true,
              parts: { select: { kind: true, state: true, requestId: true } },
            },
          },
        },
      }),
      db.bcProduct.count(),
      db.bcPriceSnapshot.count(),
      db.bcPriceSnapshot.count({ where: { verified: true } }),
      db.$queryRaw<
        { days: number }[]
      >`SELECT count(DISTINCT (observed_at AT TIME ZONE 'Asia/Seoul')::date)::int days FROM bc_price_snapshots WHERE verified=true AND observed_at >= ${cutoff} AND observed_at < (date_trunc('day',now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')`,
    ]);
  const watchers = await db.$queryRaw<
    { running: boolean }[]
  >`SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=713294 AND objid=4 AND objsubid=2 AND granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) running`;
  const today = kstDay(now);
  const next =
    SLOTS.map((s) => scheduledAt(today, s)).find((d) => d > now) ??
    scheduledAt(kstDay(new Date(now.getTime() + 86400000)), 7);
  res.set("Cache-Control", "no-store").json({
    workerRunning: watchers[0]?.running ?? false,
    scoring: {
      basis: isDailyBasis(now, configOf(config)) ? "today" : "history",
      dailyPeriod: dailyBasisPeriod(configOf(config)),
    },
    channel,
    config,
    runs,
    batches,
    counts: {
      products,
      snapshots,
      verified,
      historyDays: days[0]?.days ?? 0,
    },
    nextAt: next,
    reasonLabels,
    defaults,
  });
});
brandconnectRouter.patch("/config", async (req, res) => {
  const data = configSchema.parse(req.body),
    current = await setup(),
    db = await database();
  if (
    (data.earlyHours ?? current.earlyHours) >
    (data.cooldownHours ?? current.cooldownHours)
  )
    throw new Error("조기 재게시 시간은 기본 제한 시간보다 클 수 없습니다.");
  if (data.enabled) {
    const channel = await db.bcChannel.findUniqueOrThrow({
      where: { id: CHANNEL_ID },
    });
    if (!channel.verifiedAt || !channel.chatId || !channel.accountId)
      throw new Error("대상 방 연결을 먼저 확인하세요.");
    await naver("status");
  }
  res.json(
    await db.bcConfig.update({ where: { channelId: CHANNEL_ID }, data }),
  );
});
brandconnectRouter.post("/session-check", async (_req, res) =>
  res.json(await naver("status")),
);
brandconnectRouter.post("/register", async (_req, res) =>
  res.json(await registerChannel()),
);
brandconnectRouter.post("/collect", async (_req, res) => {
  const run = await queueCollection();
  res.status(202).json({ id: run.id, state: run.state });
  // HTTP 요청 수명과 분리하고 결과는 DB에 남긴다. 재시작 복구는 worker가 처리한다.
  setImmediate(
    () =>
      void collect(run.id).catch(async (error) => {
        await (
          await database()
        ).bcCollectionRun.updateMany({
          where: { id: run.id, state: "queued" },
          data: {
            state: "failed",
            error: safeError(error),
            finishedAt: new Date(),
          },
        });
      }),
  );
});
brandconnectRouter.get("/candidates", async (req, res) => {
  const db = await database();
  const batchId =
    typeof req.query.batchId === "string" ? req.query.batchId : null;
  const skip = z.coerce
    .number()
    .int()
    .min(0)
    .max(100000)
    .default(0)
    .parse(req.query.skip);
  const onlyEligible = req.query.eligible === "true";
  if (!batchId && onlyEligible) return void res.json({ total: 0, items: [] });
  if (batchId) {
    const batch = await db.bcPublishBatch.findUniqueOrThrow({
      where: { id: batchId },
    });
    const source = (batch.config as Record<string, unknown>).evaluationRunId;
    const where = {
      batchId,
      ...(typeof source === "string" ? { snapshot: { runId: source } } : {}),
      ...(onlyEligible ? { eligible: true } : {}),
    };
    const [items, total] = await Promise.all([
      db.bcDealCandidate.findMany({
        where,
        orderBy: [{ score: "desc" }, { id: "asc" }],
        skip,
        take: 50,
        include: { snapshot: { include: { product: true } } },
      }),
      db.bcDealCandidate.count({ where }),
    ]);
    return void res.json({
      total,
      items: items.map((item) => ({
        id: item.id,
        snapshotId: item.snapshotId,
        title: item.snapshot.product.title,
        store: item.snapshot.product.store,
        score: item.score,
        eligible: item.eligible,
        reasons: item.reasons,
        breakdown: item.breakdown,
        publicCost: item.snapshot.publicCost,
        salePrice: item.snapshot.discountedPrice ?? item.snapshot.salePrice,
        observedAt: item.snapshot.observedAt,
      })),
    });
  }
  const run = await db.bcCollectionRun.findFirst({
    where: { channelId: CHANNEL_ID },
    orderBy: { createdAt: "desc" },
  });
  if (!run) return void res.json({ total: 0, items: [] });
  const [items, total] = await Promise.all([
    db.bcProduct.findMany({
      where: { snapshots: { some: { runId: run.id } } },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      skip,
      take: 50,
      include: {
        snapshots: {
          where: { runId: run.id },
          orderBy: [{ observedAt: "desc" }, { id: "desc" }],
          take: 1,
        },
      },
    }),
    db.bcProduct.count({ where: { snapshots: { some: { runId: run.id } } } }),
  ]);
  res.json({
    total,
    items: items.map((product) => {
      const s = product.snapshots[0];
      return {
        id: s.id,
        snapshotId: s.id,
        title: product.title,
        store: product.store,
        score: null,
        eligible: false,
        reasons: s.reasons,
        publicCost: s.publicCost,
        salePrice: s.discountedPrice ?? s.salePrice,
        observedAt: s.observedAt,
      };
    }),
  });
});
brandconnectRouter.post("/preview", async (req, res) =>
  res.json(await preview(slotSchema.parse(req.body).slot)),
);
brandconnectRouter.post("/verify", async (_req, res) =>
  res.json(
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
  ),
);
brandconnectRouter.post("/publish", async (req, res) =>
  res.json(await publish(slotSchema.parse(req.body).slot, true)),
);
brandconnectRouter.post("/publications/:id/reconcile", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const p = await reconcile(id);
  res.json({ id: p.id, state: p.state });
});
brandconnectRouter.get("/publications/:id/card", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const snapshot = z.uuid().optional().parse(req.query.snapshot);
  res
    .set("Cache-Control", "no-store")
    .json(await publicationCard(id, snapshot));
});
brandconnectRouter.post("/publications/:id/resolve", async (req, res) => {
  const id = z.uuid().parse(req.params.id),
    body = z
      .object({ outcome: z.enum(["sent", "not-sent"]) })
      .strict()
      .parse(req.body);
  const p = await resolve(id, body.outcome);
  res.json({ id: p.id, state: p.state });
});
brandconnectRouter.use(
  (
    error: unknown,
    _req: unknown,
    res: import("express").Response,
    _next: unknown,
  ) => {
    const invalid = error instanceof z.ZodError;
    const status = invalid
      ? 400
      : typeof error === "object" &&
          error &&
          "status" in error &&
          (error.status === 409 || error.status === 404)
        ? error.status
        : 500;
    res
      .status(status)
      .json({ error: invalid ? "입력값을 확인하세요." : safeError(error) });
  },
);
