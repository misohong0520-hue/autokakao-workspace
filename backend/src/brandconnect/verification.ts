import { verifyProduct } from "./client";
import {
  CHANNEL_ID,
  dbDay,
  kstDay,
  historyStart,
  normalize,
  purchaseCheckRecent,
  verificationPriority,
} from "./domain";
import { database, json } from "./store";

/** 공개 자료가 가격·배송·옵션을 증명할 때만 구매 조건을 통과시킨다. 누락은 보류다. */
export async function verifySnapshot(id: string) {
  const db = await database();
  const old = await db.bcPriceSnapshot.findUniqueOrThrow({
    where: { id },
    include: { product: true },
  });
  const result = await verifyProduct(old.product.externalId);
  const raw = { ...result.raw, category1Id: old.product.categoryId };
  const offer = normalize(raw, result.proof);
  if (
    !old.product.canonicalKey.startsWith("unverified:") &&
    old.product.canonicalKey !== offer.canonicalKey &&
    offer.verified
  ) {
    offer.reasons.push("identity_changed");
    offer.verified = false;
  }
  if (result.reason) offer.reasons.push(result.reason);
  const snapshot = await db.bcPriceSnapshot.create({
    data: {
      productId: old.productId,
      runId: old.runId,
      canonicalKey: offer.canonicalKey,
      offerKey: offer.offerKey,
      salePrice: offer.salePrice,
      discountedPrice: offer.discountedPrice,
      shipping: offer.shipping,
      publicCost: offer.publicCost,
      commissionRate: offer.commissionRate,
      verified: offer.verified,
      reasons: json(offer.reasons),
      evidence: json({
        ...offer.evidence,
        purchaseChecked: true,
        sourceReason: result.reason,
      }),
      raw: json(raw),
    },
  });
  if (offer.verified)
    await db.bcProduct.update({
      where: { id: old.productId },
      data: { canonicalKey: offer.canonicalKey },
    });
  return { snapshot, offer, reason: result.reason };
}
export async function verifyShortlist(
  runId: string,
  assertLock: () => void,
  automatic = false,
) {
  const db = await database();
  const now = new Date();
  const rows = await db.bcPriceSnapshot.findMany({
    where: { runId },
    include: { product: true },
  });
  const seen = new Set<string>();
  const claims = await db.bcProductClaim.findMany({
    where: {
      channelId: CHANNEL_ID,
      day: dbDay(kstDay(now)),
      state: { not: "released" },
    },
    select: { canonicalKey: true },
  });
  const claimed = new Set(claims.map((c) => c.canonicalKey));
  const recent = await db.bcPriceSnapshot.findMany({
    where: {
      observedAt: { gte: historyStart(now, 14) },
      OR: [
        { verified: true },
        { evidence: { path: ["purchaseChecked"], equals: true } },
      ],
    },
    select: { productId: true, runId: true, verified: true, observedAt: true },
  });
  const known = new Set(
    recent.filter((r) => r.verified).map((r) => r.productId),
  );
  const tried = new Set(
    recent
      .filter((r) => purchaseCheckRecent(r, runId, now))
      .map((r) => r.productId),
  );
  // 리뷰 수를 보정한 확인 순서이며 최종 핫딜 선정 점수와 구분한다.
  const ordered = rows
    .sort(
      (a, b) =>
        verificationPriority(b.raw as Record<string, unknown>) -
        verificationPriority(a.raw as Record<string, unknown>),
    )
    .filter((s) => {
      if (
        seen.has(s.productId) ||
        tried.has(s.productId) ||
        claimed.has(s.product.canonicalKey) ||
        claimed.has(s.canonicalKey)
      )
        return false;
      seen.add(s.productId);
      return true;
    });
  // 기존에 검증한 상품의 일별 이력을 유지하면서 아직 확인하지 않은 상품도 순차 탐색한다.
  const familiar = ordered.filter((s) => known.has(s.productId)).slice(0, 10);
  const unseen = ordered
    .filter((s) => !known.has(s.productId))
    .slice(0, 20 - familiar.length);
  const shortlist = [...familiar, ...unseen];
  let checked = 0,
    verified = 0,
    heldReason: string | null = null;
  for (const row of shortlist) {
    assertLock();
    if (
      automatic &&
      !(
        await db.bcConfig.findUniqueOrThrow({
          where: { channelId: CHANNEL_ID },
        })
      ).enabled
    )
      throw new Error("자동 운영 중지로 추가 검증을 중단했습니다.");
    const result = await verifySnapshot(row.id);
    checked++;
    if (result.offer.verified) verified++;
    if (
      result.reason === "purchase_source_unavailable" ||
      result.reason === "purchase_source_rate_limited"
    ) {
      heldReason = result.reason;
      break;
    }
  }
  return { checked, verified, heldReason };
}
