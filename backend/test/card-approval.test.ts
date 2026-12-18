import test from "node:test";
import assert from "node:assert/strict";
import { assertCardApproval } from "../src/brandconnect/card-approval";

const preview = {
  publicationId: "71972eca-0458-44af-9bc7-ae030e4695d1",
  caption: "상품 보기\nhttps://naver.me/example",
  media: { sha256: "a".repeat(64) },
};
const approval = {
  version: 2,
  publicationId: preview.publicationId,
  sha256: preview.media.sha256,
  caption: preview.caption,
  approvedAt: "2026-12-07T08:00:00.000Z",
};
test("사용자 승인이 없으면 카드 발송 단계에 들어갈 수 없다", () => {
  assert.throws(() => assertCardApproval(preview, null), /사용자 승인/);
  assert.doesNotThrow(() => assertCardApproval(preview, approval));
});
test("승인 뒤 이미지나 구매 링크가 달라지면 새 승인이 필요하다", () => {
  assert.throws(
    () =>
      assertCardApproval(
        { ...preview, media: { sha256: "b".repeat(64) } },
        approval,
      ),
    /새 승인/,
  );
  assert.throws(
    () =>
      assertCardApproval(
        { ...preview, caption: "상품 보기\nhttps://naver.me/changed" },
        approval,
      ),
    /새 승인/,
  );
});
