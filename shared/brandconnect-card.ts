/** 브라우저와 로컬 출력기가 공유하는 공개 상품 카드 자료. 인증 정보는 포함하지 않는다. */
export interface ProductCardData {
  publicationId: string;
  snapshotId: string;
  title: string;
  store: string;
  price: number;
  shipping: number;
  referenceCost: number | null;
  discountPercent: number;
  reviewCount: number | null;
  reviewScore: number | null;
  configuration: string;
  shippingNote: string;
  checkedAt: string;
  link: string;
  image: string;
  selectionReasons: { title: string; detail: string }[];
}
export const CARD_DESIGN_REVISION = 5;
export const cardFields = [
  "TITLE",
  "STORE",
  "IMAGE",
  "LINK",
  "PRICE",
  "REFERENCE",
  "REFERENCE_VISIBLE",
  "DISCOUNT",
  "CHECKED",
  "REASON_0_TITLE",
  "REASON_0_DETAIL",
  "REASON_1_TITLE",
  "REASON_1_DETAIL",
  "REASON_2_TITLE",
  "REASON_2_DETAIL",
] as const;
export type CardField = (typeof cardFields)[number];
export const cardToken = (field: CardField) => `__BC_${field}__`;
