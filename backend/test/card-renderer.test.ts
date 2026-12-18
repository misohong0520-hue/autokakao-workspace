import test from "node:test";
import assert from "node:assert/strict";
import {
  cardCaption,
  fillCardTemplate,
} from "../src/brandconnect/card-renderer";
import {
  cardFields,
  cardToken,
  type ProductCardData,
} from "../../shared/brandconnect-card";

const template = cardFields
  .map((field) => `<p>${cardToken(field)}</p>`)
  .join("");
const data: ProductCardData = {
  publicationId: "example",
  snapshotId: "example",
  title: '상품 <script> $& __BC_LINK__ "',
  store: "판매처",
  price: 72500,
  shipping: 0,
  referenceCost: 140000,
  discountPercent: 48.2,
  reviewCount: 100,
  reviewScore: 4.9,
  configuration: "구성",
  shippingNote: "",
  checkedAt: "2026-12-07T09:00:00Z",
  link: "https://naver.me/example",
  image:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5ZkAAAAASUVORK5CYII=",
  selectionReasons: [0, 1, 2].map((i) => ({
    title: `근거 ${i}`,
    detail: "확인됨",
  })),
};
test("오프라인 카드 양식은 상품명 특수문자를 보존하고 HTML 실행을 막는다", () => {
  const html = fillCardTemplate(template, data);
  assert.ok(html.includes("상품 &lt;script&gt; $&amp; __BC_LINK__ &quot;"));
  assert.ok(html.includes("72,500"));
  assert.ok(html.includes("140,000"));
  assert.ok(html.includes("18:00"));
  assert.ok(html.includes(data.link));
  assert.ok(!html.includes("<script>"));
});
test("양식 필드와 검증된 가격·이미지·3개 근거가 없으면 카드 출력을 막는다", () => {
  assert.throws(
    () => fillCardTemplate(template.replace(cardToken("PRICE"), ""), data),
    /필드 누락/,
  );
  assert.throws(
    () => fillCardTemplate(template, { ...data, price: 0 }),
    /가격/,
  );
  assert.throws(
    () => fillCardTemplate(template, { ...data, selectionReasons: [] }),
    /근거/,
  );
  assert.throws(() =>
    fillCardTemplate(template, { ...data, image: "https://example.com/a.png" }),
  );
});
test("카카오 본문은 상품 보기와 검증된 네이버 제휴 주소 두 줄이다", () => {
  assert.equal(cardCaption(data.link), `상품 보기\n${data.link}`);
  for (const link of [
    "http://naver.me/x",
    "https://naver.me.evil.test/x",
    "https://user@naver.me/x",
    "https://naver.me/x\n광고",
  ])
    assert.throws(() => cardCaption(link));
});
