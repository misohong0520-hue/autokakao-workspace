import { randomUUID } from "node:crypto";
import { Prisma } from "../../../generated/prisma/client";
import {
  CHANNEL_ID,
  SCORE_VERSION,
  dbDay,
  historyStart,
  kstDay,
  normalize,
  rank,
  repeatReason,
  scheduledAt,
  score,
  type Offer,
} from "./domain";
import { configOf, database, json, locked, setup } from "./store";

export async function prepareBatch(
  slot: number,
  mode: "preview" | "live",
  now = new Date(),
) {
  const config = await setup(),
    db = await database(),
    day = dbDay(kstDay(now));
  return db.bcPublishBatch.upsert({
    where: {
      channelId_day_slot_mode: { channelId: CHANNEL_ID, day, slot, mode },
    },
    create: {
      channelId: CHANNEL_ID,
      day,
      slot,
      mode,
      scheduledAt: scheduledAt(kstDay(now), slot),
      config: json(configOf(config)),
    },
    update: {},
  });
}
export async function evaluateBatch(batchId: string, now = new Date()) {
  const db = await database(),
    batch = await db.bcPublishBatch.findUniqueOrThrow({
      where: { id: batchId },
    });
  const config = configOf(batch.config);
  if (config.scoreVersion !== SCORE_VERSION)
    throw new Error("지원하지 않는 점수 버전입니다.");
  const run = await db.bcCollectionRun.findFirst({
    where: { channelId: CHANNEL_ID, state: "complete" },
    orderBy: { createdAt: "desc" },
  });
  if (!run) {
    await db.bcPublishBatch.update({
      where: { id: batch.id },
      data: { state: "held", error: "전체 카테고리 수집을 먼저 완료하세요." },
    });
    return [];
  }
  const latest = await db.bcCollectionRun.findFirst({
    where: { channelId: CHANNEL_ID },
    orderBy: { createdAt: "desc" },
  });
  if (latest?.id !== run.id)
    throw new Error(
      "최근 수집이 완료되지 않았습니다. 이전 자료로 게시하지 않습니다.",
    );
  const snapshots = await db.bcPriceSnapshot.findMany({
    where: { runId: run.id },
    include: { product: true },
    orderBy: [{ observedAt: "desc" }, { id: "desc" }],
    distinct: ["productId"],
  });
  const cutoff = historyStart(now, config.historyWindow);
  const history = await db.bcPriceSnapshot.findMany({
    where: { verified: true, observedAt: { gte: cutoff } },
    select: {
      canonicalKey: true,
      observedAt: true,
      offerKey: true,
      publicCost: true,
      verified: true,
    },
  });
  const claims = await db.bcProductClaim.findMany({
    where: {
      channelId: CHANNEL_ID,
      day: dbDay(kstDay(now)),
      state: { not: "released" },
    },
  });
  const publications = await db.bcPublication.findMany({
    where: {
      batch: { channelId: CHANNEL_ID },
      state: { notIn: ["cancelled"] },
    },
    orderBy: { createdAt: "desc" },
  });
  const claimed = new Set(claims.map((c) => c.canonicalKey));
  const groupedHistory = new Map<string, typeof history>();
  for (const item of history)
    groupedHistory.set(item.canonicalKey, [
      ...(groupedHistory.get(item.canonicalKey) ?? []),
      item,
    ]);
  const previous = new Map<string, (typeof publications)[number]>();
  for (const item of publications) {
    if (
      !previous.has(item.canonicalKey) ||
      ["sending", "uncertain", "submitted", "partial", "prepared"].includes(
        item.state,
      )
    )
      previous.set(item.canonicalKey, item);
  }
  const results = snapshots.map((snapshot) => {
    const offer = {
      ...normalize(snapshot.raw as Record<string, unknown>),
      canonicalKey: snapshot.canonicalKey,
      offerKey: snapshot.offerKey,
      publicCost: snapshot.publicCost,
      shipping: snapshot.shipping,
      verified: snapshot.verified,
      reasons: snapshot.reasons as string[],
      evidence: snapshot.evidence as Record<string, unknown>,
    } satisfies Offer;
    const evaluated = score(
      offer,
      groupedHistory.get(offer.canonicalKey) ?? [],
      now,
      config,
    );
    const reason = repeatReason(
      now,
      previous.get(offer.canonicalKey) ?? null,
      claimed.has(offer.canonicalKey),
      offer.publicCost ?? 0,
      offer.offerKey,
      config,
    );
    const reasons = reason ? [...evaluated.reasons, reason] : evaluated.reasons;
    return {
      snapshotId: snapshot.id,
      canonicalKey: offer.canonicalKey,
      title: offer.title,
      score: evaluated.total,
      breakdown: evaluated.breakdown,
      reasons,
      eligible: reasons.length === 0,
      commissionRate: offer.commissionRate,
      publicCost: offer.publicCost,
      imageUrl: offer.imageUrl,
      store: offer.store,
    };
  });
  // 이전 후보를 삭제하지 않고 이번 평가 결과를 갱신한다.
  await db.bcDealCandidate.updateMany({
    where: { batchId },
    data: { eligible: false },
  });
  for (let at = 0; at < results.length; at += 100) {
    await db.$executeRaw(Prisma.sql`INSERT INTO bc_deal_candidates
      (id,batch_id,snapshot_id,canonical_key,score,score_version,breakdown,reasons,eligible)
      VALUES ${Prisma.join(results.slice(at, at + 100).map((r) => Prisma.sql`(${randomUUID()},${batchId},${r.snapshotId},${r.canonicalKey},${r.score},${r.breakdown.scoreVersion},${JSON.stringify(r.breakdown)}::jsonb,${JSON.stringify(r.reasons)}::jsonb,${r.eligible})`))}
      ON CONFLICT (batch_id,snapshot_id) DO UPDATE SET score=EXCLUDED.score,
        score_version=EXCLUDED.score_version,breakdown=EXCLUDED.breakdown,reasons=EXCLUDED.reasons,eligible=EXCLUDED.eligible`);
  }
  const selected = rank(results.filter((r) => r.eligible));
  await db.bcPublishBatch.update({
    where: { id: batchId },
    data: {
      state: batch.mode === "preview" ? "preview" : "ready",
      config: json({
        ...(batch.config as Record<string, unknown>),
        ...configOf(batch.config),
        evaluationRunId: run.id,
        evaluatedAt: now.toISOString(),
      }),
      error: selected.length
        ? null
        : "선정 조건을 통과한 상품이 없습니다. 후보의 제외 이유를 확인하세요.",
    },
  });
  return selected;
}
export async function preview(slot: number, now = new Date()) {
  return locked(async () => {
    const batch = await prepareBatch(slot, "preview", now);
    const selected = await evaluateBatch(batch.id, now);
    return {
      batchId: batch.id,
      selected: selected.slice(0, configOf(batch.config).perBatch),
    };
  });
}
