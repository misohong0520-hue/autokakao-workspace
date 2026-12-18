import { CHANNEL_ID, money, normalize } from "./domain";
import { database } from "./store";
import { productImage } from "./delivery";
import type { ProductCardData } from "../../../shared/brandconnect-card";

/** 게시한 상품의 공개 정보만 화면에 전달한다. 카드의 가격은 지정한 검증 시점에 고정한다. */
export async function publicationCard(id: string, snapshotId?: string) {
  const db = await database();
  const publication = await db.bcPublication.findUnique({
    where: { id },
    include: { batch: true, snapshot: true },
  });
  if (!publication || publication.batch.channelId !== CHANNEL_ID)
    throw Object.assign(new Error("게시 상품을 찾을 수 없습니다."), {
      status: 404,
    });
  const snapshot = snapshotId
    ? await db.bcPriceSnapshot.findUnique({ where: { id: snapshotId } })
    : publication.snapshot;
  if (
    !snapshot ||
    !snapshot.verified ||
    !snapshot.publicCost ||
    snapshot.shipping === null ||
    snapshot.productId !== publication.snapshot.productId ||
    snapshot.canonicalKey !== publication.canonicalKey ||
    snapshot.offerKey !== publication.offerKey
  )
    throw new Error("같은 상품·구성의 검증된 가격이 필요합니다.");
  const link = publication.text.trim().split(/\r?\n/).at(-1) ?? "";
  return snapshotCard(snapshot.id, link, id);
}

/** 정규 게시에서는 자리 확보 전에 검증 스냅샷으로 카드를 만든다. */
export async function snapshotCard(
  snapshotId: string,
  link: string,
  publicationId = "",
): Promise<ProductCardData> {
  const db = await database();
  const snapshot = await db.bcPriceSnapshot.findUniqueOrThrow({
    where: { id: snapshotId },
  });
  if (!snapshot.verified || !snapshot.publicCost || snapshot.shipping === null)
    throw new Error("검증된 구매 조건이 필요합니다.");
  const offer = normalize(snapshot.raw as Record<string, unknown>);
  const reference = offer.salePrice
    ? money(offer.salePrice + snapshot.shipping)
    : null;
  const url = new URL(link);
  if (url.protocol !== "https:" || url.hostname !== "naver.me")
    throw new Error("검증된 구매 링크가 필요합니다.");
  const proof = snapshot.evidence as Record<string, unknown>;
  const discount =
    reference && reference > snapshot.publicCost
      ? (100 * (reference - snapshot.publicCost)) / reference
      : 0;
  const configuration = String(proof.description ?? "").split(" · 대한민국")[0];
  // 선정 이유는 실제 가격·리뷰·검증한 구성에서만 만든다. 효능이나 시장 최저가를 추정하지 않는다.
  const selectionReasons: { title: string; detail: string }[] = [];
  if (reference && reference > snapshot.publicCost)
    selectionReasons.push({
      title: `정가에서 ${discount.toFixed(1)}% 할인된 ${snapshot.publicCost.toLocaleString("ko-KR")}원`,
      detail: `판매처 표시가·배송비 ${reference.toLocaleString("ko-KR")}원 대비 ${discount.toFixed(1)}% 할인`,
    });
  else
    selectionReasons.push({
      title: `확인된 구매 비용 ${snapshot.publicCost.toLocaleString("ko-KR")}원`,
      detail: "확인된 상품 가격과 배송비를 합산한 비용",
    });
  if (offer.reviewScore !== null && offer.reviewCount !== null)
    selectionReasons.push({
      title: `평점 ${offer.reviewScore.toFixed(2)}/5 · 리뷰 ${offer.reviewCount.toLocaleString("ko-KR")}건`,
      detail: "평점과 리뷰 수를 함께 반영해 평가",
    });
  else
    selectionReasons.push({
      title: "판매·재고 상태 확인",
      detail: "선택한 구성의 구매 가능 여부 확인",
    });
  selectionReasons.push({
    title:
      snapshot.shipping === 0
        ? "무료배송 · 구매 구성 확인"
        : `배송비 ${snapshot.shipping.toLocaleString("ko-KR")}원까지 확인`,
    detail: `${configuration} · 일반 배송 지역 기준`,
  });
  return {
    publicationId,
    snapshotId: snapshot.id,
    title: offer.title.replace(/^(?:\(슈퍼적립\)|\[슈퍼적립\])\s*/, ""),
    store: offer.store,
    price: snapshot.publicCost,
    shipping: snapshot.shipping,
    referenceCost: reference,
    discountPercent: discount,
    selectionReasons,
    reviewCount: offer.reviewCount,
    reviewScore: offer.reviewScore,
    configuration,
    shippingNote: String(proof.description ?? "").split(" · 대한민국")[1] ?? "",
    checkedAt: snapshot.observedAt.toISOString(),
    link,
    image: await productImage(offer.imageUrl ?? ""),
  };
}
