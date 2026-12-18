/** 선정·시간·재게시 규칙. 외부 요청이나 DB 접근 없이 동일 입력에 동일 결과를 낸다. */
export const CHANNEL_ID = "naver-hotdeal";
export const CHANNEL_TITLE = "네이버브랜드커넥트핫딜";
export const SLOTS = [7, 12, 18, 22] as const;
export const SCORE_VERSION = "price-v1";
export const DAILY_SCORE_VERSION = "daily-v1";
export const defaults = {
  enabled: false,
  minScore: 70,
  perBatch: 5,
  cooldownHours: 72,
  earlyHours: 24,
  priceDropBps: 500,
  historyDays: 7,
  historyWindow: 14,
  freshnessMinutes: 5,
  graceMinutes: 15,
  deadlineMinutes: 30,
  includeImage: true,
  scoreVersion: SCORE_VERSION,
  dailyBasisStart: null as string | null,
};
export type Config = typeof defaults;
export interface PurchaseProof {
  canonicalKey: string;
  offerKey: string;
  price: number;
  shipping: number;
  available: boolean;
  affiliateEligible: boolean;
  optionVerified: boolean;
  publicDiscount: boolean;
  source: string;
  description: string;
}
export interface Offer {
  externalId: string;
  canonicalKey: string;
  offerKey: string;
  title: string;
  store: string;
  categoryId: string | null;
  productUrl: string | null;
  imageUrl: string | null;
  salePrice: number | null;
  discountedPrice: number | null;
  shipping: number | null;
  publicCost: number | null;
  commissionRate: number | null;
  reviewScore: number | null;
  reviewCount: number | null;
  verified: boolean;
  reasons: string[];
  evidence: Record<string, unknown>;
}
export interface Observation {
  observedAt: Date;
  offerKey: string;
  publicCost: number | null;
  verified: boolean;
}
export interface Exposure {
  state: string;
  exposedAt: Date | null;
  publicCost: number;
  offerKey: string;
}
const hour = 3600000;
const dayMs = 24 * hour;
export const kstDay = (date: Date) =>
  new Date(date.getTime() + 9 * hour).toISOString().slice(0, 10);
export const dbDay = (day: string) => new Date(`${day}T00:00:00Z`);
export const historyStart = (now: Date, days: number) =>
  new Date(new Date(`${kstDay(now)}T00:00:00+09:00`).getTime() - days * dayMs);
export function dailyBasisPeriod(config: Pick<Config, "dailyBasisStart">) {
  const start = config.dailyBasisStart;
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
  const date = new Date(`${start}T00:00:00Z`);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== start)
    return null;
  return {
    start,
    endExclusive: new Date(+date + 7 * dayMs).toISOString().slice(0, 10),
  };
}
export function isDailyBasis(
  now: Date,
  config: Pick<Config, "dailyBasisStart">,
) {
  const period = dailyBasisPeriod(config),
    today = kstDay(now);
  return !!period && today >= period.start && today < period.endExclusive;
}
/** 같은 수집의 당일 확인은 재사용하되, 새 수집에서는 알려진 상품도 다시 확인한다. */
export function purchaseCheckRecent(
  check: { runId: string; verified: boolean; observedAt: Date },
  runId: string,
  now: Date,
) {
  return check.verified
    ? check.runId === runId && kstDay(check.observedAt) === kstDay(now)
    : now.getTime() - check.observedAt.getTime() < 4 * hour;
}
export function scheduledAt(day: string, slot: number) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !SLOTS.includes(slot as (typeof SLOTS)[number])
  )
    throw new Error("날짜 또는 게시 시간대가 올바르지 않습니다.");
  const date = new Date(`${day}T${String(slot).padStart(2, "0")}:00:00+09:00`);
  if (kstDay(date) !== day) throw new Error("존재하지 않는 날짜입니다.");
  return date;
}
export function windowState(
  now: Date,
  scheduled: Date,
  config: Config,
  started: boolean,
) {
  const minutes = (now.getTime() - scheduled.getTime()) / 60000;
  if (minutes < 0) return "future";
  if (minutes >= config.deadlineMinutes) return "expired";
  if (!started && minutes > config.graceMinutes) return "missed";
  return "due";
}
export const hasStarted = (state: string) =>
  !["queued", "prefetching", "prefetched"].includes(state);
export function money(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 2147483647
    ? value
    : null;
}
function numeric(value: unknown, max: number) {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= max
    ? value
    : null;
}
function https(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}
const text = (value: unknown, max = 300) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f]/g, " ")
        .trim()
        .slice(0, max)
    : "";
export function normalize(
  raw: Record<string, unknown>,
  proof: PurchaseProof | null = null,
): Offer {
  const id =
    typeof raw.id === "string"
      ? raw.id
      : Number.isSafeInteger(raw.id)
        ? String(raw.id)
        : "";
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id))
    throw new Error("상품 식별자가 올바르지 않습니다.");
  const reasons: string[] = [];
  if (!proof) reasons.push("purchase_unverified");
  if (!proof?.canonicalKey || !proof.offerKey)
    reasons.push("identity_unverified");
  if (money(proof?.shipping) === null) reasons.push("shipping_unknown");
  if (!proof?.optionVerified) reasons.push("option_unverified");
  if (!proof?.available) reasons.push("availability_unverified");
  if (!proof?.affiliateEligible) reasons.push("affiliate_unverified");
  if (!proof?.publicDiscount) reasons.push("public_price_unverified");
  const cost =
    proof && money(proof.price) !== null && money(proof.shipping) !== null
      ? money(proof.price + proof.shipping)
      : null;
  if (cost === null || cost <= 0) reasons.push("price_unknown");
  const title = text(raw.productName);
  if (!title) reasons.push("title_missing");
  const review =
    raw.reviewInfo && typeof raw.reviewInfo === "object"
      ? (raw.reviewInfo as Record<string, unknown>)
      : {};
  return {
    externalId: id,
    canonicalKey: proof?.canonicalKey ?? `unverified:${id}`,
    offerKey: proof?.offerKey ?? `unverified:${id}`,
    title,
    store: text(raw.storeName),
    categoryId: typeof raw.category1Id === "string" ? raw.category1Id : null,
    productUrl: https(raw.productUrl),
    imageUrl: https(raw.representativeProductImageUrl),
    salePrice: money(raw.salePrice),
    discountedPrice: money(raw.discountedSalePrice),
    shipping: proof?.shipping ?? null,
    publicCost: cost,
    commissionRate: numeric(raw.commissionRate, 100),
    reviewScore: numeric(review.averageReviewScore, 5),
    reviewCount: money(review.totalReviewCount),
    verified: reasons.length === 0,
    reasons,
    evidence: proof
      ? { ...proof }
      : { source: "affiliate-list", verification: "missing-purchase-details" },
  };
}
export function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b),
    middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}
const clamp = (n: number) => Math.max(0, Math.min(1, n));
/** 새 상품의 구매 조건 확인 순서다. 표시 할인율만 큰 무리뷰 상품에 치우치지 않는다. */
export function verificationPriority(raw: Record<string, unknown>) {
  const review =
    raw.reviewInfo && typeof raw.reviewInfo === "object"
      ? (raw.reviewInfo as Record<string, unknown>)
      : {};
  const n = money(review.totalReviewCount) ?? 0;
  const r = numeric(review.averageReviewScore, 5) ?? 4.2;
  return (
    20 * clamp((numeric(raw.discountedRate, 100) ?? 0) / 20) +
    20 * clamp(((n * r + 50 * 4.2) / (n + 50) - 3) / 2)
  );
}
export function score(
  offer: Offer,
  history: Observation[],
  now: Date,
  config: Config,
) {
  const today = kstDay(now),
    previous = kstDay(new Date(now.getTime() - dayMs));
  const start = kstDay(new Date(now.getTime() - config.historyWindow * dayMs));
  const days = new Map<string, number[]>();
  for (const item of history) {
    const date = kstDay(item.observedAt);
    if (
      !item.verified ||
      item.publicCost == null ||
      item.publicCost <= 0 ||
      item.offerKey !== offer.offerKey ||
      date < start ||
      date >= today
    )
      continue;
    days.set(date, [...(days.get(date) ?? []), item.publicCost]);
  }
  const baseline = median([...days.values()].map((v) => median(v)!));
  const yesterday = median(days.get(previous) ?? []);
  const reasons = [...offer.reasons];
  const dailyBasis = isDailyBasis(now, config);
  if (
    !dailyBasis &&
    (days.size < config.historyDays || !baseline || !yesterday)
  )
    reasons.push("history_incomplete");
  const cost = offer.publicCost;
  // 초기 7일은 판매처의 확인된 판매가와 현재 구매 비용을 비교한다. 시장 최저가로 해석하지 않는다.
  const referenceCost = dailyBasis
    ? offer.salePrice && offer.shipping !== null
      ? money(offer.salePrice + offer.shipping)
      : null
    : baseline;
  const discountPercent =
    cost && referenceCost
      ? 100 * clamp((referenceCost - cost) / referenceCost)
      : 0;
  // 가전은 가격 변동 폭이 작은 점을 반영한다. 설정·산식 버전은 게시 기록에 고정한다.
  const electronics = offer.categoryId === "50000003";
  const price = dailyBasis
    ? 40 * clamp(discountPercent / 30)
    : cost && baseline
      ? 40 * clamp((baseline - cost) / baseline / (electronics ? 0.1 : 0.2))
      : 0;
  const daily =
    !dailyBasis && cost && yesterday
      ? 15 * clamp((yesterday - cost) / yesterday / (electronics ? 0.05 : 0.1))
      : 0;
  const n = offer.reviewCount,
    rating = offer.reviewScore;
  const weighted =
    n !== null && rating !== null ? (n * rating + 50 * 4.2) / (n + 50) : null;
  const trust =
    weighted === null ? 0 : (dailyBasis ? 30 : 20) * clamp((weighted - 3) / 2);
  const reviewVolume =
    dailyBasis && n !== null ? 10 * clamp(Math.log10(1 + n) / 3) : 0;
  if (dailyBasis && (n === null || n < 10 || rating === null))
    reasons.push("daily_review_insufficient");
  if (dailyBasis && (!referenceCost || referenceCost <= 0))
    reasons.push("daily_reference_missing");
  const conditions = offer.verified ? (dailyBasis ? 10 : 15) : 0;
  const delivery = offer.verified ? (offer.shipping === 0 ? 10 : 6) : 0;
  // 표시용 반올림을 자격 판정에 사용하지 않는다.
  const total = price + daily + trust + reviewVolume + conditions + delivery;
  if (total < config.minScore) reasons.push("score_below_minimum");
  return {
    total,
    eligible: reasons.length === 0,
    reasons: [...new Set(reasons)],
    breakdown: {
      price,
      daily,
      trust,
      reviewVolume,
      conditions,
      delivery,
      baseline: dailyBasis ? null : baseline,
      yesterday: dailyBasis ? null : yesterday,
      referenceCost,
      discountPercent,
      reviewCount: n,
      reviewScore: rating,
      basis: dailyBasis ? "today" : "history",
      observationDays: days.size,
      scoreVersion: dailyBasis ? DAILY_SCORE_VERSION : config.scoreVersion,
    },
  };
}
/** 같은 날 금지와 결과 불확실은 시간·가격 예외보다 먼저 적용한다. */
export function repeatReason(
  now: Date,
  previous: Exposure | null,
  claimedToday: boolean,
  cost: number,
  offerKey: string,
  config: Config,
): string | null {
  if (claimedToday) return "duplicate_today";
  if (!previous) return null;
  if (
    ["sending", "uncertain", "submitted", "prepared", "partial"].includes(
      previous.state,
    ) ||
    !previous.exposedAt
  )
    return "delivery_unresolved";
  if (kstDay(previous.exposedAt) === kstDay(now)) return "duplicate_today";
  const elapsed = now.getTime() - previous.exposedAt.getTime();
  if (elapsed >= config.cooldownHours * hour) return null;
  if (elapsed < config.earlyHours * hour) return "cooldown";
  if (offerKey !== previous.offerKey || previous.publicCost <= 0)
    return "incomparable_offer";
  // 정수 곱셈으로 9,500/9,501원 경계를 판정한다.
  return (previous.publicCost - cost) * 10000 >=
    previous.publicCost * config.priceDropBps
    ? null
    : "price_drop_insufficient";
}
export function rank<
  T extends {
    canonicalKey: string;
    score: number;
    commissionRate: number | null;
  },
>(values: T[]) {
  const ordered = [...values].sort(
    (a, b) =>
      b.score - a.score ||
      (b.commissionRate ?? -1) - (a.commissionRate ?? -1) ||
      (a.canonicalKey < b.canonicalKey
        ? -1
        : a.canonicalKey > b.canonicalKey
          ? 1
          : 0),
  );
  const seen = new Set<string>();
  return ordered.filter((item) => {
    if (seen.has(item.canonicalKey)) return false;
    seen.add(item.canonicalKey);
    return true;
  });
}
export const reasonLabels: Record<string, string> = {
  daily_review_insufficient: "당일 평가에 필요한 리뷰 10건·평점 부족",
  daily_reference_missing: "당일 비교 판매가 미확인",
  purchase_unverified: "상세 구매 조건 미확인",
  identity_unverified: "동일 상품 식별 미확인",
  shipping_unknown: "배송비 미확인",
  option_unverified: "구매 옵션 미확인",
  availability_unverified: "구매 가능 여부 미확인",
  affiliate_unverified: "제휴 상태 미확인",
  public_price_unverified: "일반 구매 가격 미확인",
  price_unknown: "가격 미확인",
  title_missing: "상품명 없음",
  history_incomplete: "가격 이력 부족",
  score_below_minimum: "기준 점수 미달",
  duplicate_today: "당일 이미 게시",
  delivery_unresolved: "이전 발송 결과 확인 필요",
  cooldown: "재게시 제한 시간",
  incomparable_offer: "이전 게시와 구매 조건 다름",
  price_drop_insufficient: "조기 재게시 가격 하락 기준 미달",
  purchase_source_unavailable: "구매 조건 조회 거절·지연",
  purchase_source_rate_limited: "구매 조건 조회 대기",
  purchase_details_missing: "공개 구매 조건 근거 부족",
  purchase_source_unsupported: "지원하지 않는 구매 조건 출처",
  identity_changed: "기존 상품과 모델 식별 정보가 달라 확인 필요",
  image_unavailable: "상품 이미지 확인 실패",
};
