import { ArrowUpRight } from "lucide-react";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import "./product-card.css";
import {
  cardToken,
  type CardField,
  type ProductCardData,
} from "../../../shared/brandconnect-card";
export type { ProductCardData } from "../../../shared/brandconnect-card";

// 프로젝트의 Tailwind CSS 로더와 함께 쓰기 위해 카드 범위의 전역 이름을 사용한다.
const styles = Object.fromEntries(
  [
    "canvas",
    "productCard",
    "header",
    "wordmark",
    "wordmarkAccent",
    "sampleLabel",
    "adBadge",
    "hero",
    "photo",
    "details",
    "store",
    "title",
    "configuration",
    "pricing",
    "discount",
    "reference",
    "price",
    "facts",
    "shipping",
    "review",
    "purchase",
    "footer",
    "disclosure",
    "reasons",
    "reasonHeader",
    "reasonList",
    "reasonItem",
    "reasonNumber",
    "reasonCopy",
    "reasonTitle",
    "reasonDetail",
  ].map((key) => [key, `bc-hotdeal-${key}`]),
);

const number = (n: number) => n.toLocaleString("ko-KR");

/** 웹에서는 실제 제휴 링크, 이미지 출력에서는 채팅 링크 위치를 안내한다. */
export function ProductCard({
  data,
  capture = false,
  template = false,
  sample = false,
}: {
  data: ProductCardData;
  capture?: boolean;
  template?: boolean;
  sample?: boolean;
}) {
  const value = (field: CardField, text: string) =>
    template ? cardToken(field) : text;
  const reasons = template
    ? [0, 1, 2].map((i) => ({
        title: cardToken(`REASON_${i}_TITLE` as CardField),
        detail: cardToken(`REASON_${i}_DETAIL` as CardField),
      }))
    : data.selectionReasons;
  const checked = new Date(data.checkedAt).toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return (
    <main className={styles.canvas} data-capture={capture || undefined}>
      <Card className={styles.productCard} id="hotdeal-card">
        <CardHeader className={styles.header}>
          <p className={styles.wordmark}>
            오늘의 <span className={styles.wordmarkAccent}>핫딜</span>
            {sample && <span className={styles.sampleLabel}>디자인 샘플</span>}
          </p>
          <Badge variant="outline" className={styles.adBadge}>
            광고·제휴
          </Badge>
        </CardHeader>
        <div className={styles.hero}>
          {/* 허용한 CDN에서 확인한 이미지가 data URL로 전달되어 오프라인 출력도 동일하다. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={value("IMAGE", data.image)}
            alt={value("TITLE", data.title)}
            className={styles.photo}
            width={200}
            height={200}
          />
        </div>
        <CardContent className={styles.details}>
          <p className={styles.store}>{value("STORE", data.store)}</p>
          <h1 className={styles.title} title={value("TITLE", data.title)}>
            {value("TITLE", data.title)}
          </h1>
          <div className={styles.pricing}>
            <strong className={styles.discount}>
              {value("DISCOUNT", data.discountPercent.toFixed(1))}
              <span>%</span>
            </strong>
            <div>
              {(template || data.referenceCost !== null) && (
                <p
                  className={styles.reference}
                  data-reference-visible={
                    template ? cardToken("REFERENCE_VISIBLE") : "true"
                  }
                >
                  표시가+배송비{" "}
                  <del>
                    {value("REFERENCE", number(data.referenceCost ?? 0))}원
                  </del>
                </p>
              )}
              <p className={styles.price}>
                {value("PRICE", number(data.price))}
                <span>원</span>
              </p>
            </div>
          </div>
          <section
            className={styles.reasons}
            aria-labelledby="selection-reasons"
          >
            <h2 id="selection-reasons" className={styles.reasonHeader}>
              상품선정기준<Badge variant="outline">당일 기준</Badge>
            </h2>
            <ol className={styles.reasonList}>
              {reasons.map((reason, index) => (
                <li key={reason.title} className={styles.reasonItem}>
                  <span className={styles.reasonNumber}>
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <div className={styles.reasonCopy}>
                    <p className={styles.reasonTitle}>{reason.title}</p>
                    <p className={styles.reasonDetail}>{reason.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
          <a
            href={value("LINK", data.link)}
            target="_blank"
            rel="sponsored noopener noreferrer"
            className={`${buttonVariants()} ${styles.purchase}`}
          >
            {capture
              ? "구매 링크는 채팅 메시지에서 확인"
              : "네이버에서 상품 보기"}
            <ArrowUpRight size={18} />
          </a>
        </CardContent>
        <CardFooter className={styles.footer}>
          <p>{value("CHECKED", checked)} KST 확인 · 일반 배송 지역 기준</p>
          <p>가격·재고 변동 및 제주·도서 추가 배송비가 있을 수 있습니다.</p>
          <p className={styles.disclosure}>
            네이버 쇼핑 커넥트 활동으로 판매 발생 시 수수료를 제공받습니다.
          </p>
        </CardFooter>
      </Card>
    </main>
  );
}
