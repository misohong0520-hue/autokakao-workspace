import { randomUUID } from "node:crypto";
import { Prisma } from "../../../generated/prisma/client";
import { categories, productPage, type RawProduct } from "./client";
import { CHANNEL_ID, normalize } from "./domain";
import { database, json, locked, safeError, setup } from "./store";

/** 한 페이지를 한 트랜잭션으로 저장한다. 수만 건 수집에서도 상품별 왕복 요청을 만들지 않는다. */
async function savePage(runId: string, categoryId: string, rows: RawProduct[]) {
  if (!rows.length) return;
  const db = await database();
  const values = rows.map((raw) => ({
    raw: { ...raw, category1Id: categoryId },
    offer: normalize({ ...raw, category1Id: categoryId }),
  }));
  await db.$transaction(
    async (tx) => {
      const products = await tx.$queryRaw<
        { id: string; external_id: string; canonical_key: string }[]
      >(Prisma.sql`
      INSERT INTO bc_products (id, external_id, canonical_key, title, store, category_id, product_url, image_url, updated_at)
      VALUES ${Prisma.join(values.map(({ offer: o }) => Prisma.sql`(${randomUUID()},${o.externalId},${o.canonicalKey},${o.title},${o.store},${categoryId},${o.productUrl},${o.imageUrl},now())`))}
      ON CONFLICT (external_id) DO UPDATE SET title=EXCLUDED.title, store=EXCLUDED.store,
        category_id=EXCLUDED.category_id, product_url=EXCLUDED.product_url, image_url=EXCLUDED.image_url, updated_at=now()
      RETURNING id, external_id, canonical_key`);
      const ids = new Map(products.map((p) => [p.external_id, p]));
      await tx.bcPriceSnapshot.createMany({
        data: values.map(({ raw, offer: o }) => ({
          productId: ids.get(o.externalId)!.id,
          runId,
          canonicalKey: ids.get(o.externalId)!.canonical_key,
          offerKey: o.offerKey,
          salePrice: o.salePrice,
          discountedPrice: o.discountedPrice,
          shipping: o.shipping,
          publicCost: o.publicCost,
          commissionRate: o.commissionRate,
          verified: o.verified,
          reasons: json(o.reasons),
          evidence: json(o.evidence),
          raw: json(raw),
        })),
      });
    },
    { timeout: 15000 },
  );
}
export async function queueCollection() {
  await setup();
  return (await database()).bcCollectionRun.create({
    data: { channelId: CHANNEL_ID },
  });
}
export async function collect(runId?: string, automatic = false) {
  await setup();
  return locked(async (assertLock) => {
    const db = await database();
    const run = runId
      ? await db.bcCollectionRun.findUniqueOrThrow({ where: { id: runId } })
      : await queueCollection();
    if (run.channelId !== CHANNEL_ID || run.state !== "queued") return run;
    await db.bcCollectionRun.update({
      where: { id: run.id },
      data: { state: "running" },
    });
    const coverage: {
      id: string;
      name: string;
      expected: number;
      received: number;
      collected: number;
      duplicates: number;
      pages: number;
      complete: boolean;
      countMismatch: boolean;
    }[] = [];
    let count = 0;
    try {
      const filters = await categories();
      for (const category of filters) {
        assertLock();
        const entry = {
          id: category.category1Id,
          name: category.category1Name,
          expected: 0,
          received: 0,
          collected: 0,
          duplicates: 0,
          pages: 0,
          complete: false,
          countMismatch: false,
        };
        coverage.push(entry);
        const seen = new Set<string>(),
          cursors = new Set<string>();
        let cursor: string | undefined;
        do {
          assertLock();
          if (
            automatic &&
            !(
              await db.bcConfig.findUniqueOrThrow({
                where: { channelId: CHANNEL_ID },
              })
            ).enabled
          )
            throw new Error("자동 운영 중지로 추가 수집을 중단했습니다.");
          if (entry.pages >= 300 || count >= 100000)
            throw new Error("수집 상한에 도달했습니다. 범위를 확인하세요.");
          const page = await productPage(category.category1Id, cursor);
          if (!entry.pages) entry.expected = page.paging.total;
          if (page.paging.total !== entry.expected) entry.countMismatch = true;
          const fresh = page.data.filter((p) => {
            const id = String(p.id);
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
          });
          await savePage(run.id, category.category1Id, fresh);
          count += fresh.length;
          entry.collected = seen.size;
          entry.pages++;
          entry.received += page.data.length;
          entry.duplicates = entry.received - entry.collected;
          cursor = page.paging.nextCursor ?? undefined;
          // 여러 프로모션에 속한 상품은 다른 페이지에도 중복된다. 커서 진행과 응답 행 수로 종료를 검증한다.
          if (cursor && (cursors.has(cursor) || !page.data.length))
            throw new Error("상품 페이지가 반복돼 수집을 중단했습니다.");
          if (cursor) cursors.add(cursor);
          if (entry.pages % 10 === 0)
            await db.bcCollectionRun.update({
              where: { id: run.id },
              data: { count, coverage: json(coverage) },
            });
          // 대량 병렬 조회 없이 페이지를 순서대로 읽는다.
          if (cursor) await new Promise((r) => setTimeout(r, 250));
        } while (cursor);
        // 실제 응답은 동일 상품이 여러 프로모션에 중복되며 total과 수신 행 수도 다를 수 있다.
        // complete는 모든 제공 커서의 정상 종료만 의미한다. 건수 차이는 별도 경고로 보존한다.
        entry.complete = true;
        entry.countMismatch ||= entry.received !== entry.expected;
        await db.bcCollectionRun.update({
          where: { id: run.id },
          data: { count, coverage: json(coverage) },
        });
      }
      const distinct = await db.$queryRaw<
        { count: number }[]
      >`SELECT count(DISTINCT product_id)::int count FROM bc_price_snapshots WHERE run_id=${run.id}`;
      count = distinct[0].count;
      return await db.bcCollectionRun.update({
        where: { id: run.id },
        data: {
          state: "complete",
          count,
          coverage: json(coverage),
          finishedAt: new Date(),
        },
      });
    } catch (error) {
      return db.bcCollectionRun.update({
        where: { id: run.id },
        data: {
          state: "failed",
          count,
          coverage: json(coverage),
          error: safeError(error),
          finishedAt: new Date(),
        },
      });
    }
  });
}
