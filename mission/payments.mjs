import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";

const product = { orderName: "AI 문장 도우미 20회", amount: 1000, credits: 20 };
const empty = z.strictObject({});
const orderId = z.string().regex(/^order_[a-f0-9]{32}$/);
const confirmation = z.strictObject({
  orderId,
  paymentKey: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9_-]+$/),
  amount: z.literal(product.amount),
});
const fail = (res, code, error) => res.status(code).json({ error });
const uncertain = (res) =>
  fail(
    res,
    409,
    "결제 결과를 확인 중입니다. 주문 내역에서 다시 확인해 주세요.",
  );
const limited = (res) =>
  fail(res, 429, "요청이 많습니다. 1분 뒤 다시 시도해 주세요.");

export function mountPayments(
  api,
  { db, clientKey, secretKey, fetchImpl = fetch },
) {
  const enabled =
    typeof clientKey === "string" &&
    /^test_ck_[a-zA-Z0-9_-]+$/.test(clientKey) &&
    typeof secretKey === "string" &&
    /^test_sk_[a-zA-Z0-9_-]+$/.test(secretKey);

  db.exec(`
    CREATE TABLE IF NOT EXISTS payments (
      orderId TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES wallet(owner),
      orderName TEXT NOT NULL, amount INTEGER NOT NULL, credits INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING', paymentKey TEXT UNIQUE,
      requestKey TEXT NOT NULL UNIQUE, createdAt TEXT NOT NULL, paidAt TEXT,
      windowStart INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS payments_owner_created ON payments(owner, createdAt DESC);
  `);
  const readOrder = db.prepare(
    "SELECT * FROM payments WHERE owner=? AND orderId=?",
  );
  const readBalance = db.prepare("SELECT credits FROM wallet WHERE owner=?");
  const active = new Set();

  function route(handler) {
    return async (req, res) => {
      res.set("Cache-Control", "no-store");
      if (typeof req.owner !== "string" || !req.owner.trim())
        return fail(res, 401, "로그인이 필요합니다.");
      if (req.method === "POST" && !enabled)
        return fail(res, 503, "토스페이먼츠 테스트 키 설정을 확인해 주세요.");
      try {
        await handler(req, res);
      } catch {
        fail(
          res,
          500,
          "주문 처리 중 오류가 발생했습니다. 주문 내역을 확인해 주세요.",
        );
      }
    };
  }

  api.get(
    "/orders",
    route(({ owner }, res) => {
      const items = db
        .prepare(
          `
      SELECT orderId, orderName, amount, status, createdAt, paidAt FROM payments
      WHERE owner=? ORDER BY createdAt DESC, rowid DESC LIMIT 10
    `,
        )
        .all(owner);
      res.json({
        items: items.map((item) => ({
          ...item,
          paidAt: item.paidAt ?? undefined,
        })),
      });
    }),
  );

  api.post(
    "/orders",
    route(({ owner, body }, res) => {
      if (!empty.safeParse(body).success)
        return fail(res, 400, "주문 요청을 확인해 주세요.");
      const since = new Date(Date.now() - 60_000).toISOString();
      if (
        db
          .prepare(
            "SELECT count(*) AS n FROM payments WHERE owner=? AND createdAt>=?",
          )
          .get(owner, since).n >= 10
      ) {
        return limited(res);
      }
      const id = "order_" + randomUUID().replaceAll("-", "");
      const customerKey = createHash("sha256")
        .update("mission:" + owner)
        .digest("hex")
        .slice(0, 48);
      db.prepare(
        `INSERT INTO payments (orderId, owner, orderName, amount, credits, requestKey, createdAt)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        owner,
        product.orderName,
        product.amount,
        product.credits,
        randomUUID(),
        new Date().toISOString(),
      );
      res.status(201).json({ orderId: id, ...product, customerKey, clientKey });
    }),
  );

  // Only record a closed checkout before approval. This endpoint cannot refund a paid order.
  api.post(
    "/orders/:id/cancel",
    route(({ owner, params, body }, res) => {
      if (
        !orderId.safeParse(params.id).success ||
        !empty.safeParse(body).success
      )
        return fail(res, 400, "올바른 주문번호가 필요합니다.");
      const row = readOrder.get(owner, params.id);
      if (!row) return fail(res, 404, "주문을 찾을 수 없습니다.");
      if (row.status !== "CANCELED") {
        const changed = db
          .prepare(
            "UPDATE payments SET status='CANCELED' WHERE owner=? AND orderId=? AND status='PENDING' AND paymentKey IS NULL",
          )
          .run(owner, params.id);
        if (!changed.changes)
          return fail(
            res,
            409,
            "이미 처리 중인 주문입니다. 결제 내역을 확인하세요.",
          );
      }
      return res.json({ status: "CANCELED" });
    }),
  );

  async function provider(order, lookup) {
    const headers = {
      Authorization: "Basic " + Buffer.from(secretKey + ":").toString("base64"),
    };
    const options = {
      method: lookup ? "GET" : "POST",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    };
    if (!lookup) {
      headers["Idempotency-Key"] = order.requestKey;
      headers["Content-Type"] = "application/json";
      const { orderId, paymentKey, amount } = order;
      options.body = JSON.stringify({ orderId, paymentKey, amount });
    }
    try {
      const path = lookup ? encodeURIComponent(order.paymentKey) : "confirm";
      const response = await fetchImpl(
        "https://api.tosspayments.com/v1/payments/" + path,
        options,
      );
      return { status: response.status, data: await response.json() };
    } catch {
      return { status: 0, data: null };
    }
  }

  function matches(order, data) {
    return (
      data?.orderId === order.orderId &&
      data.paymentKey === order.paymentKey &&
      data.totalAmount === order.amount &&
      data.currency === "KRW"
    );
  }

  // Keep the PAID transition and grant in the same transaction, including after a restart.
  function creditOnce(order) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const { changes } = db
        .prepare(
          `UPDATE payments SET status='PAID', paidAt=?
        WHERE owner=? AND orderId=? AND paymentKey=? AND status='CONFIRMING'`,
        )
        .run(
          new Date().toISOString(),
          order.owner,
          order.orderId,
          order.paymentKey,
        );
      if (changes) {
        const grant = db
          .prepare("UPDATE wallet SET credits=credits+? WHERE owner=?")
          .run(order.credits, order.owner);
        if (grant.changes !== 1) throw new Error("Missing wallet");
      } else if (readOrder.get(order.owner, order.orderId)?.status !== "PAID") {
        throw new Error("Unexpected order status");
      }
      const { credits } = readBalance.get(order.owner);
      db.exec("COMMIT");
      return {
        orderId: order.orderId,
        credits,
        added: changes ? order.credits : 0,
      };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async function settle(owner, id, paymentKey, res) {
    const order = readOrder.get(owner, id);
    if (!order) return fail(res, 404, "주문을 찾을 수 없습니다.");
    if (order.paymentKey && paymentKey && order.paymentKey !== paymentKey) {
      return fail(res, 409, "주문의 결제 정보가 일치하지 않습니다.");
    }
    if (order.status === "PAID") {
      return res.json({
        orderId: id,
        credits: readBalance.get(owner).credits,
        added: 0,
      });
    }
    if (
      ["FAILED", "CANCELED"].includes(order.status) ||
      (!paymentKey && order.status === "PENDING")
    ) {
      return fail(res, 409, "다시 확인할 수 없는 주문입니다.");
    }
    if (active.has(id)) return uncertain(res);
    const lookup = order.status === "CONFIRMING";
    const previousAttempts = order.attempts;
    const now = Date.now();
    if (order.windowStart <= now - 60_000) {
      order.attempts = 0;
      order.windowStart = now;
    }
    if (order.attempts >= 5) return limited(res);
    order.paymentKey ??= paymentKey;
    const claim =
      db.prepare(`UPDATE OR IGNORE payments SET paymentKey=?, status='CONFIRMING',
      attempts=?, windowStart=? WHERE owner=? AND orderId=? AND status=? AND attempts=?
      AND (paymentKey IS NULL OR paymentKey=?)`);
    if (
      !claim.run(
        order.paymentKey,
        order.attempts + 1,
        order.windowStart,
        owner,
        id,
        order.status,
        previousAttempts,
        order.paymentKey,
      ).changes
    )
      return fail(res, 409, "결제 정보를 다시 확인해 주세요.");

    active.add(id);
    try {
      let result = await provider(order, lookup);
      if (
        lookup &&
        ((result.status === 404 && result.data?.code === "NOT_FOUND_PAYMENT") ||
          (result.status === 200 &&
            matches(order, result.data) &&
            result.data.status === "IN_PROGRESS"))
      ) {
        result = await provider(order, false);
      }
      if (result.data?.code === "ALREADY_PROCESSED_PAYMENT")
        result = await provider(order, true);
      const { status, data } = result;
      if (status === 200 && matches(order, data) && data.status === "DONE")
        return res.json(creditOnce(order));

      const rejected =
        (status === 400 || status === 403 || status === 404) &&
        [
          "REJECT_CARD_COMPANY",
          "INVALID_REJECT_CARD",
          "EXCEED_MAX_CARD_LIMIT",
          "NOT_FOUND_PAYMENT_SESSION",
          "REJECT_ACCOUNT_PAYMENT",
        ].includes(data?.code);
      if (
        rejected ||
        (status === 200 &&
          matches(order, data) &&
          ["CANCELED", "ABORTED", "EXPIRED", "PARTIAL_CANCELED"].includes(
            data.status,
          ))
      ) {
        db.prepare(
          `UPDATE payments SET status='FAILED' WHERE owner=? AND orderId=? AND status='CONFIRMING'`,
        ).run(owner, id);
        return fail(
          res,
          400,
          "결제가 승인되지 않았습니다. 주문 내역을 확인해 주세요.",
        );
      }
      return uncertain(res);
    } finally {
      active.delete(id);
    }
  }

  api.post(
    "/confirm",
    route(({ owner, body }, res) => {
      const parsed = confirmation.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "주문번호, 결제키 및 금액을 확인해 주세요.");
      return settle(owner, parsed.data.orderId, parsed.data.paymentKey, res);
    }),
  );

  api.post(
    "/orders/:id/retry",
    route(({ owner, params, body }, res) => {
      if (
        !orderId.safeParse(params.id).success ||
        !empty.safeParse(body).success
      ) {
        return fail(res, 400, "올바른 주문번호로 다시 시도해 주세요.");
      }
      return settle(owner, params.id, null, res);
    }),
  );
}
