import { z } from "zod";

export interface CardReview {
  publicationId: string;
  caption: string;
  media: { sha256: string };
}
const schema = z
  .object({
    version: z.literal(2),
    publicationId: z.uuid(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    caption: z.string(),
    approvedAt: z.iso.datetime(),
  })
  .strict();
/** 승인한 PNG와 링크 문구가 그대로일 때만 다음 발송 단계를 허용한다. */
export function assertCardApproval(preview: CardReview, value: unknown) {
  const approval = schema.safeParse(value);
  if (!approval.success)
    throw new Error("카드 미리보기에 대한 사용자 승인이 필요합니다.");
  if (
    approval.data.publicationId !== preview.publicationId ||
    approval.data.sha256 !== preview.media.sha256 ||
    approval.data.caption !== preview.caption
  )
    throw new Error("승인한 카드·구매 링크가 달라 새 승인이 필요합니다.");
}
