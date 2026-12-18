import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import pg from "pg";
import { compose } from "../src/brandconnect/publishing";
import { configOf } from "../src/brandconnect/store";
import {
  defaults,
  dailyBasisPeriod,
  isDailyBasis,
  hasStarted,
  historyStart,
  purchaseCheckRecent,
  verificationPriority,
  kstDay,
  normalize,
  rank,
  repeatReason,
  scheduledAt,
  score,
  windowState,
  type Offer,
  type Observation,
} from "../src/brandconnect/domain";
import {
  deliverPart,
  productImage,
  type DeliveryServices,
} from "../src/brandconnect/delivery";
import {
  protocolRequestFingerprint,
  type ProtocolRequest,
  type ProtocolReceipt,
} from "../src/kakao/protocol";
const require = createRequire(import.meta.url);
const {
  readCookieSession,
} = require("../../brandconnect/lib/cookie-session.cjs");
const {
  proofFromHtml,
  validGtin,
  assignedJson,
  proofFromState,
} = require("../../brandconnect/lib/purchase-proof.cjs");
const now = new Date("2026-12-07T03:00:00Z");
const offer: Offer = {
  externalId: "1",
  canonicalKey: "gtin:4006381333931",
  offerKey: "same-offer",
  title: "검증용 상품",
  store: "검증용",
  categoryId: "50000003",
  productUrl: null,
  imageUrl: null,
  salePrice: 10000,
  discountedPrice: 9500,
  shipping: 0,
  publicCost: 9500,
  commissionRate: 5,
  reviewScore: 4.9,
  reviewCount: 1000,
  verified: true,
  reasons: [],
  evidence: {},
};
const history: Observation[] = Array.from({ length: 7 }, (_, i) => ({
  observedAt: new Date(now.getTime() - (i + 1) * 86400000),
  offerKey: "same-offer",
  publicCost: 10000,
  verified: true,
}));
const dailyConfig = { ...defaults, dailyBasisStart: "2026-12-07" };
test("초기 당일 기준은 한국 날짜 7일에만 적용되고 8일차부터 이력 기준으로 돌아간다", () => {
  assert.deepEqual(dailyBasisPeriod(dailyConfig), {
    start: "2026-12-07",
    endExclusive: "2026-12-14",
  });
  assert.equal(
    isDailyBasis(new Date("2026-12-06T14:59:59Z"), dailyConfig),
    false,
  );
  assert.equal(
    isDailyBasis(new Date("2026-12-06T15:00:00Z"), dailyConfig),
    true,
  );
  assert.equal(
    isDailyBasis(new Date("2026-12-13T14:59:59Z"), dailyConfig),
    true,
  );
  assert.equal(
    isDailyBasis(new Date("2026-12-13T15:00:00Z"), dailyConfig),
    false,
  );
  assert.equal(
    dailyBasisPeriod({ ...dailyConfig, dailyBasisStart: "2026-02-30" }),
    null,
  );
  assert.equal(
    configOf({ ...defaults, dailyBasisStart: new Date("2026-12-07T00:00:00Z") })
      .dailyBasisStart,
    "2026-12-07",
  );
});
test("승인한 초기 기간은 당일 근거로 평가하며 과거 가격을 만들어내지 않는다", () => {
  const checked = score({ ...offer, publicCost: 7000 }, [], now, dailyConfig);
  assert.equal(checked.eligible, true);
  assert.equal(checked.breakdown.scoreVersion, "daily-v1");
  assert.equal(checked.breakdown.basis, "today");
  assert.equal(checked.breakdown.baseline, null);
  assert.equal(checked.breakdown.yesterday, null);
  assert.equal(checked.breakdown.discountPercent, 30);
  assert.equal(checked.breakdown.price, 40);
  assert.ok(checked.total >= 70 && checked.total <= 100);
  const later = score(
    { ...offer, publicCost: 7000 },
    [],
    new Date("2026-12-14T03:00:00Z"),
    dailyConfig,
  );
  assert.equal(later.breakdown.basis, "history");
  assert.ok(later.reasons.includes("history_incomplete"));
});
test("당일 점수도 배송비·리뷰·구매 조건과 70점 기준을 지킨다", () => {
  const paid = score(
    { ...offer, publicCost: 10000, shipping: 3000 },
    [],
    now,
    dailyConfig,
  );
  assert.equal(paid.breakdown.referenceCost, 13000);
  assert.ok(
    Math.abs(paid.breakdown.discountPercent - (100 * 3000) / 13000) < 1e-9,
  );
  assert.equal(
    score({ ...offer, publicCost: 9500 }, [], now, dailyConfig).eligible,
    false,
  );
  assert.equal(
    score({ ...offer, publicCost: 500, reviewCount: 0 }, [], now, dailyConfig)
      .eligible,
    false,
  );
  assert.equal(
    score(
      {
        ...offer,
        publicCost: 500,
        verified: false,
        reasons: ["option_unverified"],
      },
      [],
      now,
      dailyConfig,
    ).eligible,
    false,
  );
  assert.ok(
    score(
      { ...offer, publicCost: 500, salePrice: null },
      [],
      now,
      dailyConfig,
    ).reasons.includes("daily_reference_missing"),
  );
  assert.ok(
    score(
      { ...offer, publicCost: 500, salePrice: null },
      history,
      now,
      dailyConfig,
    ).reasons.includes("daily_reference_missing"),
  );
});
test("당일 게시문은 판매처 표시가 비교를 밝히고 과거 최저가로 표현하지 않는다", () => {
  const checked = score({ ...offer, publicCost: 7000 }, [], now, dailyConfig);
  const text = compose(
    "상품",
    "판매처",
    7000,
    0,
    checked.total,
    { description: "1개 구성" },
    "https://naver.me/test",
    now,
    checked.breakdown,
  );
  assert.ok(text.includes("당일 확인 기준"));
  assert.ok(
    text.includes("판매처 표시 판매가+배송비 10,000원 대비 30.0% 할인"),
  );
  assert.ok(!text.includes("과거 관측일") && !text.includes("최저가"));
});
test("한국 자정과 07시 예약은 호스트 시간대와 독립적이다", () => {
  assert.equal(kstDay(new Date("2026-12-06T15:00:00Z")), "2026-12-07");
  assert.equal(
    scheduledAt("2026-12-07", 7).toISOString(),
    "2026-12-06T22:00:00.000Z",
  );
  assert.throws(() => scheduledAt("2026-02-30", 7));
});
test("14일 이력 범위는 현재 시각 대신 한국 날짜 자정부터 계산한다", () => {
  assert.equal(historyStart(now, 14).toISOString(), "2026-11-22T15:00:00.000Z");
});
test("같은 날 새 수집에서는 기존 검증 상품을 다시 확인하고 실패 대기는 유지한다", () => {
  const checked = {
    runId: "previous",
    verified: true,
    observedAt: new Date(+now - 3600000),
  };
  assert.equal(purchaseCheckRecent(checked, "current", now), false);
  assert.equal(purchaseCheckRecent(checked, "previous", now), true);
  assert.equal(
    purchaseCheckRecent(
      { ...checked, observedAt: new Date(+now - 86400000) },
      "previous",
      now,
    ),
    false,
  );
  assert.equal(
    purchaseCheckRecent({ ...checked, verified: false }, "current", now),
    true,
  );
  assert.equal(
    purchaseCheckRecent(
      { ...checked, verified: false, observedAt: new Date(+now - 4 * 3600000) },
      "current",
      now,
    ),
    false,
  );
});
test("사전 수집은 게시 시작으로 간주하지 않아 늦은 회차를 연장하지 않는다", () => {
  const at = scheduledAt("2026-12-07", 7);
  assert.equal(hasStarted("prefetched"), false);
  assert.equal(
    windowState(
      new Date(+at + 20 * 60000),
      at,
      defaults,
      hasStarted("prefetched"),
    ),
    "missed",
  );
  assert.equal(
    windowState(
      new Date(+at + 20 * 60000),
      at,
      defaults,
      hasStarted("publishing"),
    ),
    "due",
  );
});
test("구매 조건 확인 순서는 리뷰 없는 과장 할인율에 지배되지 않는다", () => {
  assert.ok(
    verificationPriority({
      discountedRate: 25,
      reviewInfo: { totalReviewCount: 1000, averageReviewScore: 4.8 },
    }) >
      verificationPriority({
        discountedRate: 99,
        reviewInfo: { totalReviewCount: 0, averageReviewScore: 5 },
      }),
  );
});
test("게시문은 일반 구매 비용과 관측 가격 근거·제휴 안내를 포함한다", () => {
  const evaluation = score(
    { ...offer, publicCost: 8000 },
    history,
    now,
    defaults,
  );
  const body = compose(
    "테스트",
    "테스트 판매처",
    8000,
    0,
    evaluation.total,
    { description: "1개 구성" },
    "https://naver.me/test",
    now,
    evaluation.breakdown,
  );
  assert.ok(body.startsWith("[광고·제휴]"));
  assert.ok(body.includes("8,000원"));
  assert.ok(body.includes("20.0% 낮음"));
  assert.ok(body.includes("7개 과거 관측일"));
  assert.ok(body.indexOf("수수료") < body.indexOf("https://naver.me/test"));
});
test("07:15 시작 허용, 07:30 신규 발송 금지", () => {
  const at = scheduledAt("2026-12-07", 7);
  assert.equal(
    windowState(new Date(+at + 15 * 60000), at, defaults, false),
    "due",
  );
  assert.equal(
    windowState(new Date(+at + 15 * 60000 + 1), at, defaults, false),
    "missed",
  );
  assert.equal(
    windowState(new Date(+at + 29 * 60000), at, defaults, true),
    "due",
  );
  assert.equal(
    windowState(new Date(+at + 30 * 60000), at, defaults, true),
    "expired",
  );
});
test("초기·전일·오늘 자료를 구분하고 빈 이력을 100점으로 확대하지 않는다", () => {
  assert.equal(score(offer, history, now, defaults).eligible, true);
  assert.equal(score(offer, history.slice(1), now, defaults).eligible, false);
  assert.equal(
    score(
      offer,
      [...history.slice(1), { ...history[0], observedAt: now }],
      now,
      defaults,
    ).eligible,
    false,
  );
  assert.ok(
    score(offer, [], now, defaults).reasons.includes("history_incomplete"),
  );
});
test("70점 경계는 표시 반올림 이전 값으로 판단한다", () => {
  const exact = score(
    { ...offer, publicCost: 9600, reviewScore: 4.95, reviewCount: 100 },
    history,
    now,
    defaults,
  );
  const below = score(
    { ...offer, publicCost: 9600, reviewScore: 4.9485, reviewCount: 100 },
    history,
    now,
    defaults,
  );
  assert.equal(exact.eligible, true);
  assert.equal(below.eligible, false);
  const total = score(offer, history, now, defaults).total;
  assert.equal(
    score(offer, history, now, { ...defaults, minScore: total }).eligible,
    true,
  );
  assert.equal(
    score(offer, history, now, { ...defaults, minScore: total + 0.00001 })
      .eligible,
    false,
  );
  assert.equal(
    score(
      { ...offer, verified: false, reasons: ["shipping_unknown"] },
      history,
      now,
      defaults,
    ).eligible,
    false,
  );
});
const previous = {
  state: "sent",
  exposedAt: new Date(now.getTime() - 24 * 3600000),
  publicCost: 10000,
  offerKey: "same-offer",
};
test("조기 게시 24시간·5% 경계와 동일 조건 비교", () => {
  assert.equal(
    repeatReason(now, previous, false, 9500, "same-offer", defaults),
    null,
  );
  assert.equal(
    repeatReason(now, previous, false, 9501, "same-offer", defaults),
    "price_drop_insufficient",
  );
  assert.equal(
    repeatReason(
      new Date(+now - 1),
      previous,
      false,
      9500,
      "same-offer",
      defaults,
    ),
    "cooldown",
  );
  assert.equal(
    repeatReason(now, previous, false, 5000, "different-pack", defaults),
    "incomparable_offer",
  );
  assert.equal(
    repeatReason(now, previous, true, 5000, "same-offer", defaults),
    "duplicate_today",
  );
});
test("72시간 만료·날짜 변경·결과 불확실을 구분한다", () => {
  assert.equal(
    repeatReason(
      now,
      { ...previous, exposedAt: new Date(+now - 72 * 3600000) },
      false,
      10000,
      "same-offer",
      defaults,
    ),
    null,
  );
  const last = new Date("2026-12-06T13:00:00Z"),
    morning = new Date("2026-12-06T22:00:00Z");
  assert.equal(
    repeatReason(
      morning,
      { ...previous, exposedAt: last },
      false,
      5000,
      "same-offer",
      defaults,
    ),
    "cooldown",
  );
  assert.equal(
    repeatReason(
      now,
      {
        ...previous,
        state: "submitted",
        exposedAt: new Date(+now - 200 * 3600000),
      },
      false,
      5000,
      "same-offer",
      defaults,
    ),
    "delivery_unresolved",
  );
});
test("순수 점수순·동점 수수료·판매처가 다른 동일 상품 통합", () => {
  const rows = [
    { canonicalKey: "A", score: 95, commissionRate: 1 },
    { canonicalKey: "B", score: 80, commissionRate: 50 },
    { canonicalKey: "A", score: 90, commissionRate: 99 },
    { canonicalKey: "C", score: 80, commissionRate: 51 },
  ];
  assert.deepEqual(
    rank(rows).map((r) => r.canonicalKey),
    ["A", "C", "B"],
  );
});
test("목록 할인율만으로 배송비·옵션·구매 조건을 확정하지 않는다", () => {
  const n = normalize({
    id: 1,
    productName: "테스트",
    salePrice: 10000,
    discountedSalePrice: 1000,
    discountedRate: 90,
  });
  assert.equal(n.publicCost, null);
  assert.equal(n.verified, false);
  assert.ok(n.reasons.includes("shipping_unknown"));
  assert.throws(() =>
    normalize({ id: Number.MAX_SAFE_INTEGER + 1, productName: "오류" }),
  );
});
test("수동 쿠키만 사용하고 헤더 개행·쿠키 주입을 차단한다", () => {
  assert.equal(
    readCookieSession({ NID_AUT: "test-aut", NID_SES: "test-ses" }).cookie,
    "NID_AUT=test-aut; NID_SES=test-ses",
  );
  assert.throws(
    () => readCookieSession({ USER_ID: "unused", USER_PW: "unused" }),
    /cookie_required/,
  );
  assert.throws(
    () => readCookieSession({ NID_AUT: "test;other=cookie", NID_SES: "test" }),
    /invalid_cookie/,
  );
  assert.throws(
    () => readCookieSession({ NID_AUT: "test\r\n", NID_SES: "x\nInjected: y" }),
    /invalid_cookie/,
  );
});
test("구조화 데이터의 배송비 누락·회원 가격·구성 수량 미확인은 통과하지 않는다", () => {
  assert.equal(validGtin("4006381333931"), true);
  assert.equal(validGtin("4006381333932"), false);
  const raw = {
    productUrl: "https://smartstore.naver.com/test/products/1",
    discountedSalePrice: 9500,
    enabled: true,
    productStatus: "SALE",
    storeStatus: "ACTIVE",
    affiliateStorePenalty: false,
  };
  const product = {
    "@type": "Product",
    gtin13: "4006381333931",
    sku: "single",
    numberOfItems: 1,
    offers: {
      "@type": "Offer",
      priceCurrency: "KRW",
      price: 9500,
      availability: "https://schema.org/InStock",
      shippingDetails: {
        shippingDestination: { addressCountry: "KR" },
        shippingRate: { currency: "KRW", value: 0 },
      },
    },
  };
  const html = (value: unknown) =>
    `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
  assert.equal(proofFromHtml(html(product), raw)?.shipping, 0);
  assert.equal(
    proofFromHtml(
      html({
        ...product,
        offers: { ...product.offers, shippingDetails: undefined },
      }),
      raw,
    ),
    null,
  );
  assert.equal(
    proofFromHtml(
      html({
        ...product,
        offers: { ...product.offers, validForMemberTier: "members" },
      }),
      raw,
    ),
    null,
  );
  assert.equal(
    proofFromHtml(html({ ...product, numberOfItems: undefined }), raw),
    null,
  );
});
test("상품 페이지 상태를 실행 없이 파싱하며 undefined 문자열을 보존한다", () => {
  assert.deepEqual(
    assignedJson(
      '<script>window.__PRELOADED_STATE__={"missing":undefined,"text":"undefined","nested":{"value":1}};</script>',
      "__PRELOADED_STATE__",
    ),
    { missing: null, text: "undefined", nested: { value: 1 } },
  );
  assert.equal(
    assignedJson(
      '<script>window.__PRELOADED_STATE__={"x":(()=>{throw 1})()};</script>',
      "__PRELOADED_STATE__",
    ),
    null,
  );
});
test("실제 모바일 상태 필드로 옵션·배송·재고·일반 가격을 교차 검증한다", () => {
  const raw = {
    productUrl: "https://smartstore.naver.com/main/products/123",
    productDescriptionUrl:
      "https://m.smartstore.naver.com/test/products/123/shopping-connect-contents",
    salePrice: 10000,
    discountedSalePrice: 9500,
    enabled: true,
    productStatus: "SALE",
    storeStatus: "ACTIVE",
    affiliateStorePenalty: false,
  };
  const p = {
    id: "123",
    optionUsable: false,
    productStatusType: "SALE",
    statusType: "SALE",
    soldout: false,
    stockQuantity: 10,
    channelProductDisplayStatusType: "ON",
    storeKeepExclusiveProduct: false,
    isPayMember: false,
    epInfo: { matchingModelId: 100 },
    standardGroupProduct: {
      purchaseOptions: [
        { standardPurchaseOptionName: "수량", purchaseOptionValueName: "1개" },
      ],
    },
    salePrice: 10000,
    benefitsView: { discountedSalePrice: 9500 },
    productDeliveryInfo: {
      baseFee: 0,
      deliveryFeeType: "FREE",
      deliveryMethodTypes: ["DELIVERY"],
    },
  };
  assert.equal(proofFromState({ product: p }, raw)?.price, 9500);
  assert.equal(
    proofFromState({ product: { ...p, optionUsable: true } }, raw),
    null,
  );
  assert.equal(proofFromState({ product: { ...p, id: "999" } }, raw), null);
  assert.equal(
    proofFromState({ product: { ...p, isPayMember: true } }, raw),
    null,
  );
  assert.equal(
    proofFromState(
      { product: { ...p, benefitsView: { discountedSalePrice: 9000 } } },
      raw,
    ),
    null,
  );
});

function harness(
  kind: "sent" | "submitted" | "lost" | "missing" | "wrong" = "sent",
) {
  const request: ProtocolRequest = {
    user: "a".repeat(32),
    chatId: "123",
    text: "검증용 상품",
    requestId: randomUUID(),
    dryRun: false,
  };
  const part = {
    id: randomUUID(),
    state: "prepared",
    requestId: request.requestId!,
    payload: request,
    fingerprint: protocolRequestFingerprint(request),
  };
  let live = 0,
    stored: ProtocolReceipt | null = null,
    saved = "",
    claimed = false;
  const services: DeliveryServices = {
    assertReady: async () => {},
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    save: async (_id, state) => {
      saved = state;
    },
    read: async () => stored,
    send: async (r) => {
      if (r.dryRun)
        return {
          transport: "protocol",
          status: "dry-run",
          accountId: r.user,
          chatId: r.chatId!,
          messagesSent: 0,
          requiresWindow: false,
        };
      live++;
      if (kind === "missing") throw Error("lost");
      stored = {
        transport: "protocol",
        status: kind === "submitted" ? "submitted" : "sent",
        accountId: r.user,
        chatId: kind === "wrong" ? "999" : r.chatId!,
        requestId: r.requestId,
        logId: "456",
        statusCode: 0,
        verifiedBy: "server-log",
      };
      if (kind === "lost") throw Error("lost acknowledgement");
      return stored;
    },
  };
  return {
    part,
    services,
    get live() {
      return live;
    },
    get saved() {
      return saved;
    },
  };
}
test("정상 전송은 미발송 확인 뒤 한 번만 실행", async () => {
  const h = harness();
  assert.equal(await deliverPart(h.part, h.services), "sent");
  assert.equal(h.live, 1);
  await deliverPart({ ...h.part, state: "sent" }, h.services);
  assert.equal(h.live, 1);
});
test("전송 후 응답 유실은 같은 UUID 조회로 복구", async () => {
  const h = harness("lost");
  assert.equal(await deliverPart(h.part, h.services), "sent");
  assert.equal(h.live, 1);
  await deliverPart({ ...h.part, state: "sending" }, h.services);
  assert.equal(h.live, 1);
});
test("영구 기록이 없어도 새 UUID로 다시 보내지 않는다", async () => {
  const h = harness("missing");
  assert.equal(await deliverPart(h.part, h.services), "uncertain");
  await deliverPart({ ...h.part, state: "uncertain" }, h.services);
  assert.equal(h.live, 1);
  assert.equal(h.saved, "uncertain");
});
test("서버 접수와 잘못된 방의 응답은 성공으로 확정하지 않는다", async () => {
  const pending = harness("submitted");
  assert.equal(await deliverPart(pending.part, pending.services), "submitted");
  await deliverPart({ ...pending.part, state: "submitted" }, pending.services);
  assert.equal(pending.live, 1);
  const wrong = harness("wrong");
  assert.equal(await deliverPart(wrong.part, wrong.services), "uncertain");
});
test("저장 후 본문 변경 또는 자리 확보 실패는 실제 전송을 막는다", async () => {
  const h = harness();
  await assert.rejects(
    deliverPart(
      {
        ...h.part,
        payload: { ...(h.part.payload as ProtocolRequest), text: "변경" },
      },
      h.services,
    ),
  );
  assert.equal(h.live, 0);
  const other = harness();
  other.services.claim = async () => false;
  await deliverPart(other.part, other.services);
  assert.equal(other.live, 0);
});
test("전송 성공 직후 DB 저장 실패도 재전송하지 않는다", async () => {
  const h = harness();
  h.services.save = async () => {
    throw Error("db unavailable");
  };
  await assert.rejects(deliverPart(h.part, h.services));
  h.services.save = async () => {};
  await deliverPart({ ...h.part, state: "sending" }, h.services);
  assert.equal(h.live, 1);
});
test("상품 이미지로 내부 주소를 조회하지 않는다", async () => {
  await assert.rejects(productImage("https://127.0.0.1/private"));
});

test(
  "PostgreSQL 회차·자리·당일상품·UUID 고유 제약과 취소 이력 보존",
  { skip: !process.env.DATABASE_URL },
  async () => {
    const db = new pg.Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 5000,
    });
    const id = () => randomUUID(),
      channel = id(),
      run = id(),
      product = id(),
      snapshot = id(),
      batch = id(),
      pub = id(),
      second = id();
    await db.connect();
    const unique = async (fn: () => Promise<unknown>) => {
      await db.query("SAVEPOINT uniqueness_check");
      try {
        await assert.rejects(
          fn,
          (e) => (e as { code: string }).code === "23505",
        );
      } finally {
        await db.query("ROLLBACK TO SAVEPOINT uniqueness_check");
      }
    };
    try {
      await db.query("BEGIN");
      await db.query(
        "INSERT INTO bc_channels(id,title) VALUES($1,'test-only')",
        [channel],
      );
      await db.query(
        "INSERT INTO bc_collection_runs(id,channel_id) VALUES($1,$2)",
        [run, channel],
      );
      await db.query(
        "INSERT INTO bc_products(id,external_id,canonical_key,title,store,updated_at) VALUES($1,$2,$2,'test-only','test',now())",
        [product, id()],
      );
      await db.query(
        "INSERT INTO bc_price_snapshots(id,product_id,run_id,canonical_key,offer_key,reasons,evidence,raw) VALUES($1,$2,$3,'test-key','test-offer','[]','{}','{}')",
        [snapshot, product, run],
      );
      const addBatch = (value: string) =>
        db.query(
          "INSERT INTO bc_publish_batches(id,channel_id,day,slot,scheduled_at,mode,config,updated_at) VALUES($1,$2,'2026-12-07',18,now(),'live','{}',now())",
          [value, channel],
        );
      await addBatch(batch);
      await unique(() => addBatch(id()));
      const addPub = (value: string) =>
        db.query(
          "INSERT INTO bc_publications(id,batch_id,position,canonical_key,snapshot_id,account_id,chat_id,title,public_cost,offer_key,text) VALUES($1,$2,1,'test-key',$3,'test','123','test',1000,'test-offer','test')",
          [value, batch, snapshot],
        );
      await addPub(pub);
      await unique(() => addPub(second));
      await db.query(
        "UPDATE bc_publications SET state='cancelled' WHERE id=$1",
        [pub],
      );
      await addPub(second);
      const claim = (value: string) =>
        db.query(
          "INSERT INTO bc_product_claims(id,channel_id,canonical_key,day,publication_id) VALUES($1,$2,'test-key','2026-12-07',$3)",
          [id(), channel, value],
        );
      await claim(pub);
      await unique(() => claim(second));
      const request = id();
      const part = (value: string) =>
        db.query(
          "INSERT INTO bc_delivery_parts(id,publication_id,kind,request_id,fingerprint,payload,updated_at) VALUES($1,$2,'text',$3,'test','{}',now())",
          [id(), value, request],
        );
      await part(pub);
      await unique(() => part(second));
    } finally {
      await db.query("ROLLBACK");
      await db.end();
    }
  },
);
