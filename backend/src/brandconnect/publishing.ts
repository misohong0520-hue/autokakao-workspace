import { randomUUID } from "node:crypto";
import {
  sendProtocol,
  readProtocolReceipt,
  protocolRequestFingerprint,
  type ProtocolReceipt,
  type ProtocolRequest,
} from "../kakao/protocol";
import { affiliateLink, naver } from "./client";
import { deliverPart } from "./delivery";
import { snapshotCard } from "./card";
import {
  approvedCardFormat,
  cardCaption,
  renderApprovedCard,
} from "./card-renderer";
import {
  CHANNEL_ID,
  hasStarted,
  isDailyBasis,
  historyStart,
  dbDay,
  kstDay,
  rank,
  repeatReason,
  score,
  windowState,
} from "./domain";
import { configOf, database, json, locked, safeError, setup } from "./store";
import { evaluateBatch, prepareBatch } from "./selection";
import { verifyShortlist, verifySnapshot } from "./verification";

const exposedDate = (receipt: ProtocolReceipt | null) => {
  if (!receipt || !["sent", "submitted"].includes(receipt.status)) return null;
  const n = receipt.sentAt;
  if (n && n > 1262304000) {
    const date = new Date(n < 1e12 ? n * 1000 : n);
    if (date.getTime() <= Date.now() + 300000) return date;
  }
  return new Date();
};
export function compose(
  title: string,
  store: string,
  cost: number,
  shipping: number,
  points: number,
  proof: Record<string, unknown>,
  link: string,
  now: Date,
  reference: ReturnType<typeof score>["breakdown"],
) {
  let rationale: string;
  if (reference.basis === "today") {
    if (
      !reference.referenceCost ||
      reference.reviewCount === null ||
      reference.reviewScore === null
    )
      throw new Error("당일 평가의 판매가·리뷰 근거가 부족합니다.");
    rationale = `당일 확인 기준 · 판매처 표시 판매가+배송비 ${reference.referenceCost.toLocaleString("ko-KR")}원 대비 ${reference.discountPercent.toFixed(1)}% 할인 · 리뷰 ${reference.reviewCount.toLocaleString("ko-KR")}건 · 평점 ${reference.reviewScore.toFixed(2)}/5`;
  } else {
    if (!reference.baseline || !reference.yesterday)
      throw new Error("게시할 가격 비교 근거가 부족합니다.");
    const drop = ((reference.baseline - cost) / reference.baseline) * 100;
    rationale = `${reference.observationDays}개 과거 관측일 대표가 ${reference.baseline.toLocaleString("ko-KR")}원 대비 ${drop.toFixed(1)}% 낮음`;
  }
  return `[광고·제휴]\n이 포스팅은 네이버 쇼핑 커넥트 활동의 일환으로, 판매 발생 시 수수료를 제공받습니다.\n\n${title}\n판매처: ${store}\n일반 구매 비용: ${cost.toLocaleString("ko-KR")}원 (배송비 ${shipping.toLocaleString("ko-KR")}원 포함)\n선정 이유: ${rationale}\n선정 점수: ${points.toFixed(2)}점\n구매 조건: ${String(proof.description ?? "확인된 구성")}\n가격 확인: ${now.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} KST\n가격·재고는 변경될 수 있습니다.\n\n${link}`;
}
export async function publish(slot: number, manual = false) {
  await setup();
  return locked(async (assertLock) => {
    const db = await database(),
      batch = await prepareBatch(slot, "live");
    const config = configOf(batch.config);
    let started = hasStarted(batch.state);
    if (
      ["done", "empty"].includes(batch.state) ||
      (batch.state === "skipped" && !manual)
    )
      return batch;
    const channel = await db.bcChannel.findUniqueOrThrow({
      where: { id: CHANNEL_ID },
    });
    const ready = async (checkFresh?: Date) => {
      assertLock();
      const current = await db.bcConfig.findUniqueOrThrow({
        where: { channelId: CHANNEL_ID },
      });
      const route = await db.bcChannel.findUniqueOrThrow({
        where: { id: CHANNEL_ID },
      });
      if (!current.enabled) throw new Error("자동 게시가 중지돼 있습니다.");
      if (
        !channel.accountId ||
        !channel.chatId ||
        !channel.verifiedAt ||
        route.accountId !== channel.accountId ||
        route.chatId !== channel.chatId
      )
        throw new Error("검증한 대상 계정·방 ID가 필요합니다.");
      if (kstDay(new Date()) !== batch.day.toISOString().slice(0, 10))
        throw new Error("이전 날짜의 회차는 발송하지 않습니다.");
      if (
        !manual &&
        windowState(new Date(), batch.scheduledAt, config, started) !== "due"
      )
        throw new Error("해당 회차의 게시 허용 시간이 아닙니다.");
      if (
        checkFresh &&
        Date.now() - checkFresh.getTime() > config.freshnessMinutes * 60000
      )
        throw new Error("가격 확인 유효시간이 지났습니다.");
    };
    const savePart = async (
      id: string,
      state: string,
      receipt: ProtocolReceipt | null,
    ) => {
      const part = await db.bcDeliveryPart.update({
        where: { id },
        data: { state, receipt: receipt ? json(receipt) : undefined },
      });
      const exposedAt = exposedDate(receipt);
      if (exposedAt)
        await db.bcPublication.updateMany({
          where: { id: part.publicationId, exposedAt: null },
          data: { exposedAt },
        });
    };
    const settle = async (publicationId: string, allowPrepared: boolean) => {
      const pub = await db.bcPublication.findUniqueOrThrow({
        where: { id: publicationId },
        include: { parts: true, snapshot: true },
      });
      for (const part of [...pub.parts].sort((a, b) =>
        a.kind === "image" ? -1 : b.kind === "image" ? 1 : 0,
      )) {
        const result = await deliverPart(
          allowPrepared
            ? part
            : {
                ...part,
                state: part.state === "prepared" ? "uncertain" : part.state,
              },
          {
            assertReady: () => ready(pub.snapshot.observedAt),
            send: sendProtocol,
            read: readProtocolReceipt,
            claim: async (id) =>
              (
                await db.bcDeliveryPart.updateMany({
                  where: { id, state: "prepared" },
                  data: { state: "sending" },
                })
              ).count === 1,
            save: savePart,
          },
        );
        if (result !== "sent") {
          await db.bcPublication.update({
            where: { id: pub.id },
            data: { state: result },
          });
          await db.bcProductClaim.updateMany({
            where: { publicationId: pub.id },
            data: { state: result },
          });
          return false;
        }
      }
      await db.bcPublication.update({
        where: { id: pub.id },
        data: { state: "sent" },
      });
      await db.bcProductClaim.updateMany({
        where: { publicationId: pub.id },
        data: { state: "exposed" },
      });
      return true;
    };
    try {
      // 복구에서는 기존 UUID만 조회한다. 오래된 prepared 내용을 자동 발송하지 않는다.
      for (const pub of await db.bcPublication.findMany({
        where: {
          batchId: batch.id,
          state: { notIn: ["sent", "confirmed", "cancelled"] },
        },
      })) {
        if (!(await settle(pub.id, false)))
          throw new Error(
            "이전 발송 결과의 확인이 필요해 새 상품을 보류했습니다.",
          );
      }
      await ready();
      // 승인한 디자인 사본을 확인한 뒤에만 새 카드 게시를 시작한다.
      if (config.includeImage) await approvedCardFormat();
      // 전체 관측 날짜도 7일 미만이면 어느 상품도 이력 조건을 통과할 수 없다.
      const dayStart = new Date(`${kstDay(new Date())}T00:00:00+09:00`);
      const cutoff = historyStart(new Date(), config.historyWindow);
      const past = await db.$queryRaw<
        { days: number }[]
      >`SELECT count(DISTINCT (observed_at AT TIME ZONE 'Asia/Seoul')::date)::int days FROM bc_price_snapshots WHERE verified=true AND observed_at>=${cutoff} AND observed_at<${dayStart}`;
      if (
        !isDailyBasis(new Date(), config) &&
        past[0].days < config.historyDays
      )
        return db.bcPublishBatch.update({
          where: { id: batch.id },
          data: {
            state: "empty",
            error: `과거 관측일 ${past[0].days}/${config.historyDays}일: 상품별 가격 이력이 부족해 게시하지 않았습니다.`,
          },
        });
      if (
        !manual &&
        windowState(
          new Date(),
          batch.scheduledAt,
          config,
          hasStarted(batch.state),
        ) !== "due"
      )
        return db.bcPublishBatch.update({
          where: { id: batch.id },
          data: { state: "skipped" },
        });
      const latest = await db.bcCollectionRun.findFirst({
        where: { channelId: CHANNEL_ID },
        orderBy: { createdAt: "desc" },
      });
      if (
        !latest ||
        latest.state !== "complete" ||
        Date.now() - latest.createdAt.getTime() > 3600000
      )
        throw new Error("최근 1시간 이내의 전체 카테고리 수집이 필요합니다.");
      let pending = await evaluateBatch(batch.id);
      // 이미 게시한 상품은 빼고 부족한 후보의 구매 조건을 추가로 확인한다.
      // 검증 요청은 최대 40개이며 소스 장애·제한 응답에는 즉시 멈춘다.
      for (
        let round = 0;
        pending.length < config.perBatch && round < 2;
        round++
      ) {
        await ready();
        const extra = await verifyShortlist(latest.id, assertLock, true);
        if (!extra.checked) break;
        pending = await evaluateBatch(batch.id);
        if (extra.heldReason) break;
      }
      started = true;
      await db.bcPublishBatch.update({
        where: { id: batch.id },
        data: { state: "publishing", error: null },
      });
      let occupied = await db.bcPublication.count({
        where: { batchId: batch.id, state: { not: "cancelled" } },
      });
      const refreshed = new Map<
        string,
        Awaited<ReturnType<typeof verifySnapshot>>
      >();
      while (pending.length && occupied < config.perBatch) {
        const candidate = pending.shift()!;
        await ready();
        let checked = refreshed.get(candidate.snapshotId);
        if (
          !checked ||
          Date.now() - checked.snapshot.observedAt.getTime() >
            config.freshnessMinutes * 60000
        ) {
          checked = await verifySnapshot(candidate.snapshotId);
          refreshed.set(candidate.snapshotId, checked);
        }
        if (!checked.offer.verified || !checked.offer.publicCost) continue;
        const offer = checked.offer;
        const history = await db.bcPriceSnapshot.findMany({
          where: { canonicalKey: offer.canonicalKey, verified: true },
        });
        const evaluated = score(offer, history, new Date(), config);
        if (!evaluated.eligible) continue;
        const reordered = rank([
          {
            ...candidate,
            score: evaluated.total,
            commissionRate: offer.commissionRate,
            canonicalKey: offer.canonicalKey,
          },
          ...pending,
        ]);
        if (reordered[0]?.snapshotId !== candidate.snapshotId) {
          pending = reordered;
          continue;
        }
        pending = reordered.slice(1);
        const before = await db.bcPublication.findFirst({
          where: {
            canonicalKey: offer.canonicalKey,
            batch: { channelId: CHANNEL_ID },
            state: { not: "cancelled" },
          },
          orderBy: { createdAt: "desc" },
        });
        const claim = await db.bcProductClaim.findUnique({
          where: {
            channelId_canonicalKey_day: {
              channelId: CHANNEL_ID,
              canonicalKey: offer.canonicalKey,
              day: dbDay(kstDay(new Date())),
            },
          },
        });
        if (
          repeatReason(
            new Date(),
            before,
            !!claim && claim.state !== "released",
            offer.publicCost!,
            offer.offerKey,
            config,
          )
        )
          continue;
        const session = await naver<{ spaceId: string }>("status");
        let link = await db.bcAffiliateLink.findFirst({
          where: {
            productId: checked.snapshot.productId,
            spaceId: session.spaceId,
          },
          orderBy: { createdAt: "desc" },
        });
        if (!link) {
          const currentUrl =
            typeof checked.snapshot.raw === "object" && checked.snapshot.raw
              ? (checked.snapshot.raw as Record<string, unknown>).shortenUrl
              : null;
          const issued =
            typeof currentUrl === "string" &&
            currentUrl.startsWith("https://naver.me/")
              ? { url: currentUrl, spaceId: session.spaceId }
              : await affiliateLink(offer.externalId);
          link = await db.bcAffiliateLink.create({
            data: { productId: checked.snapshot.productId, ...issued },
          });
        }
        const publicationId = randomUUID();
        let image: string | null = null;
        if (config.includeImage) {
          let data;
          try {
            data = await snapshotCard(
              checked.snapshot.id,
              link.url,
              publicationId,
            );
          } catch {
            await db.bcDealCandidate.updateMany({
              where: { batchId: batch.id, snapshotId: candidate.snapshotId },
              data: { eligible: false, reasons: json(["image_unavailable"]) },
            });
            continue;
          }
          image = (await renderApprovedCard(data)).image;
        }
        await ready(checked.snapshot.observedAt);
        const text = image
          ? cardCaption(link.url)
          : compose(
              offer.title,
              offer.store,
              offer.publicCost!,
              offer.shipping!,
              evaluated.total,
              offer.evidence,
              link.url,
              checked.snapshot.observedAt,
              evaluated.breakdown,
            );
        const requests: { kind: string; request: ProtocolRequest }[] = [
          {
            kind: "text",
            request: {
              user: channel.accountId!,
              chatId: channel.chatId!,
              text,
              dryRun: false,
              requestId: randomUUID(),
            },
          },
        ];
        if (image)
          requests.unshift({
            kind: "image",
            request: {
              user: channel.accountId!,
              chatId: channel.chatId!,
              text: "",
              image,
              dryRun: false,
              requestId: randomUUID(),
            },
          });
        const positions = await db.bcPublication.findMany({
          where: { batchId: batch.id, state: { not: "cancelled" } },
          select: { position: true },
        });
        const position = Array.from(
          { length: config.perBatch },
          (_, i) => i + 1,
        ).find((n) => !positions.some((p) => p.position === n));
        if (!position) break;
        await db.$transaction(async (tx) => {
          await tx.bcPublication.create({
            data: {
              id: publicationId,
              batchId: batch.id,
              position,
              canonicalKey: offer.canonicalKey,
              snapshotId: checked.snapshot.id,
              accountId: channel.accountId!,
              chatId: channel.chatId!,
              title: offer.title,
              publicCost: offer.publicCost!,
              offerKey: offer.offerKey,
              text,
              parts: {
                create: requests.map(({ kind, request }) => ({
                  kind,
                  requestId: request.requestId!,
                  fingerprint: protocolRequestFingerprint(request),
                  payload: json(request),
                })),
              },
            },
          });
          const key = {
            channelId: CHANNEL_ID,
            canonicalKey: offer.canonicalKey,
            day: batch.day,
          };
          const existing = await tx.bcProductClaim.findUnique({
            where: { channelId_canonicalKey_day: key },
          });
          if (existing) {
            if (
              (
                await tx.bcProductClaim.updateMany({
                  where: { id: existing.id, state: "released" },
                  data: { publicationId, state: "reserved" },
                })
              ).count !== 1
            )
              throw new Error(
                "해당 상품의 당일 게시 자리가 이미 사용 중입니다.",
              );
          } else
            await tx.bcProductClaim.create({ data: { ...key, publicationId } });
        });
        occupied++;
        if (!(await settle(publicationId, true)))
          throw new Error(
            "발송 결과 확인이 필요해 나머지 상품을 보류했습니다.",
          );
      }
      return db.bcPublishBatch.update({
        where: { id: batch.id },
        data: {
          state: occupied ? "done" : "empty",
          error:
            occupied < config.perBatch
              ? `목표 ${config.perBatch}개 중 ${occupied}개 처리. 부족분은 이월하지 않습니다.`
              : null,
        },
      });
    } catch (error) {
      return db.bcPublishBatch.update({
        where: { id: batch.id },
        data: { state: "held", error: safeError(error) },
      });
    }
  });
}
