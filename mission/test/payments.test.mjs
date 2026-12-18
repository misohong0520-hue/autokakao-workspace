import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import express from "express";
import { mountPayments } from "../payments.mjs";

const clientKey = "test_ck_fakeForLocalTest";
const secretKey = "test_sk_fakeForLocalTest";

async function fixture(t, options = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE wallet(owner TEXT PRIMARY KEY, credits INTEGER NOT NULL);
    INSERT INTO wallet VALUES ('a', 3), ('b', 4);`);
  const calls = [];
  const responses = [];
  const app = express();
  const router = express.Router();
  app.use(
    "/mission-api",
    express.json(),
    (req, _res, next) => {
      req.owner = req.get("x-test-owner");
      next();
    },
    router,
  );
  mountPayments(router, {
    db,
    clientKey,
    secretKey,
    ...options,
    async fetchImpl(url, init) {
      calls.push({ url, ...init });
      const response = responses.shift();
      if (response instanceof Error) throw response;
      if (typeof response === "function") return response();
      return response;
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const root = "http://127.0.0.1:" + server.address().port + "/mission-api";
  async function request(path, body, owner = "a") {
    const response = await fetch(root + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", "x-test-owner": owner },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(text.includes(secretKey), false);
    const data = JSON.parse(text);
    if (!response.ok) {
      assert.deepEqual(Object.keys(data), ["error"]);
      assert.match(data.error, /[가-힣]/);
    }
    return { status: response.status, data };
  }
  async function create(paymentKey = "fake_payment") {
    const { status, data } = await request("/orders", {});
    assert.equal(status, 201);
    assert.equal(data.orderName, "AI 문장 도우미 20회");
    assert.equal(data.credits, 20);
    assert.equal(data.amount, 1000);
    assert.equal(data.clientKey, clientKey);
    assert.match(data.customerKey, /^[a-f0-9]{48}$/);
    return { orderId: data.orderId, paymentKey, amount: data.amount };
  }
  const balance = () =>
    db.prepare("SELECT credits FROM wallet WHERE owner='a'").get().credits;
  return { db, create, request, calls, responses, balance };
}

const paid = (order, overrides = {}) =>
  Response.json({
    paymentKey: order.paymentKey,
    orderId: order.orderId,
    totalAmount: order.amount,
    status: "DONE",
    currency: "KRW",
    ...overrides,
  });
const error = (code, status) =>
  Response.json({ code, message: secretKey }, { status });
const retry = (order) => "/orders/" + order.orderId + "/retry";

test("closing unpaid checkout is owner-only, idempotent and never refunds a paid order", async (t) => {
  const { create, request, balance, calls, responses } = await fixture(t);
  const order = await create();
  const cancel = (o) => "/orders/" + o.orderId + "/cancel";
  assert.equal((await request(cancel(order), {}, "b")).status, 404);
  assert.equal((await request(cancel(order), {})).data.status, "CANCELED");
  assert.equal((await request(cancel(order), {})).status, 200);
  assert.equal((await request("/confirm", order)).status, 409);
  assert.equal((await request(retry(order), {})).status, 409);
  assert.equal(calls.length, 0);
  assert.equal(balance(), 3);
  const done = await create("done");
  responses.push(paid(done));
  assert.equal((await request("/confirm", done)).status, 200);
  assert.equal((await request(cancel(done), {})).status, 409);
  assert.equal(balance(), 23);
});

test("rejects missing, live and mixed key pairs without reaching provider", async (t) => {
  for (const keys of [
    { clientKey: "" },
    { secretKey: "" },
    { clientKey: "live_ck_fake" },
    { secretKey: "live_sk_fake" },
    { clientKey: "test_gck_fake" },
  ]) {
    const { request, calls } = await fixture(t, keys);
    assert.equal((await request("/orders", {})).status, 503);
    assert.equal((await request("/orders")).status, 200);
    assert.equal(calls.length, 0);
  }
});

test("owner, amount, request shape and retry preconditions are enforced locally", async (t) => {
  const { request, create, calls } = await fixture(t);
  assert.equal((await request("/orders", {}, "")).status, 401);
  assert.equal((await request("/orders", { amount: 1 })).status, 400);
  const order = await create();
  assert.equal((await request("/confirm", order, "b")).status, 404);
  assert.equal((await request(retry(order), {}, "b")).status, 404);
  assert.deepEqual((await request("/orders", undefined, "b")).data.items, []);
  for (const changes of [
    { amount: 1 },
    { amount: "1000" },
    { paymentKey: "" },
    { paymentKey: "../a" },
    { paymentKey: "a".repeat(201) },
    { credits: 500 },
    { orderId: "x" },
  ]) {
    assert.equal(
      (await request("/confirm", { ...order, ...changes })).status,
      400,
    );
  }
  assert.equal((await request(retry(order), {})).status, 409);
  assert.equal(calls.length, 0);
});

test("a paid order is granted exactly once even with concurrent requests and replay", async (t) => {
  const { request, create, calls, responses, balance } = await fixture(t);
  const order = await create();
  responses.push(paid(order));
  const results = await Promise.all([
    request("/confirm", order),
    request("/confirm", order),
  ]);
  assert.equal(results.filter((r) => r.data.added === 20).length, 1);
  const again = await request(retry(order), {});
  assert.deepEqual(again.data, {
    orderId: order.orderId,
    credits: 23,
    added: 0,
  });
  assert.equal(
    (await request("/confirm", { ...order, paymentKey: "other" })).status,
    409,
  );
  assert.equal((await request("/confirm", await create())).status, 409);
  assert.equal(balance(), 23);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "https://api.tosspayments.com/v1/payments/confirm",
  );
  assert.equal(calls[0].method, "POST");
  assert.equal(
    calls[0].headers.Authorization,
    "Basic " + Buffer.from(secretKey + ":").toString("base64"),
  );
  assert.ok(calls[0].headers["Idempotency-Key"]);
  assert.deepEqual(JSON.parse(calls[0].body), order);
  const { items } = (await request("/orders")).data;
  assert.deepEqual(
    items.map((item) => item.status),
    ["PENDING", "PAID"],
  );
  assert.ok(items[1].paidAt);
  assert.equal("paymentKey" in items[1], false);
  assert.equal("requestKey" in items[1], false);
});

test("provider timeout or duplicate confirmation is reconciled against a verified payment", async (t) => {
  const { create, request, responses, calls, balance } = await fixture(t);
  const order = await create();
  responses.push(new Error("timeout"), paid(order));
  assert.equal((await request("/confirm", order)).status, 409);
  assert.equal((await request("/orders")).data.items[0].status, "CONFIRMING");
  assert.equal((await request(retry(order), {})).data.added, 20);
  assert.equal(calls[1].method, "GET");
  assert.equal(
    calls[1].url,
    "https://api.tosspayments.com/v1/payments/" + order.paymentKey,
  );
  const next = await create("second_key");
  responses.push(error("ALREADY_PROCESSED_PAYMENT", 400), paid(next));
  assert.equal((await request("/confirm", next)).data.added, 20);
  assert.equal(balance(), 43);
});

test("retry after 409 and a not-found lookup uses the original idempotency key", async (t) => {
  const { create, request, responses, calls } = await fixture(t);
  const order = await create();
  responses.push(
    error("IDEMPOTENT_REQUEST_PROCESSING", 409),
    error("NOT_FOUND_PAYMENT", 404),
    paid(order),
  );
  assert.equal((await request("/confirm", order)).status, 409);
  assert.equal((await request(retry(order), {})).data.added, 20);
  assert.deepEqual(
    calls.map((c) => c.method),
    ["POST", "GET", "POST"],
  );
  assert.equal(
    calls[0].headers["Idempotency-Key"],
    calls[2].headers["Idempotency-Key"],
  );
  assert.equal(calls[0].body, calls[2].body);
});

test("mismatched and non-final results never grant credits, rejected cards fail safely", async (t) => {
  const { create, request, responses, balance } = await fixture(t);
  const order = await create();
  for (const change of [
    { totalAmount: 1 },
    { orderId: "wrong" },
    { paymentKey: "wrong" },
    { currency: "USD" },
    { status: "WAITING_FOR_DEPOSIT" },
  ]) {
    responses.push(paid(order, change));
    assert.equal((await request("/confirm", order)).status, 409);
  }
  assert.equal((await request(retry(order), {})).status, 429);
  const other = await create("rejected");
  responses.push(error("INVALID_REJECT_CARD", 400));
  assert.equal((await request("/confirm", other)).status, 400);
  assert.equal((await request("/orders")).data.items[0].status, "FAILED");
  assert.equal(balance(), 3);
});

test("a failed wallet write rolls back PAID and can recover by lookup", async (t) => {
  const { db, create, request, responses, balance } = await fixture(t);
  const order = await create();
  db.exec(
    `CREATE TRIGGER block_credit BEFORE UPDATE ON wallet BEGIN SELECT RAISE(ABORT, 'test'); END;`,
  );
  responses.push(paid(order), paid(order));
  assert.equal((await request("/confirm", order)).status, 500);
  assert.equal((await request("/orders")).data.items[0].status, "CONFIRMING");
  assert.equal(balance(), 3);
  db.exec("DROP TRIGGER block_credit");
  assert.equal((await request(retry(order), {})).data.added, 20);
  assert.equal(balance(), 23);
});

test("creation limits and newest ten history are isolated per owner", async (t) => {
  const { db, request, create } = await fixture(t);
  for (let i = 0; i < 10; i++) await create();
  assert.equal((await request("/orders", {})).status, 429);
  assert.equal((await request("/orders", {}, "b")).status, 201);
  db.exec(
    "UPDATE payments SET createdAt='2020-01-01T00:00:00.000Z' WHERE owner='a'",
  );
  const newest = await create();
  const { items } = (await request("/orders")).data;
  assert.equal(items.length, 10);
  assert.equal(items[0].orderId, newest.orderId);
});

test("while approval is in flight a second confirmation and retry cannot submit another request", async (t) => {
  const { create, request, calls, responses, balance } = await fixture(t);
  const order = await create();
  const started = Promise.withResolvers();
  const provider = Promise.withResolvers();
  responses.push(() => {
    started.resolve();
    return provider.promise;
  });
  const first = request("/confirm", order);
  try {
    await Promise.race([
      started.promise,
      first.then(() => assert.fail("provider was never called")),
    ]);
    assert.equal((await request("/confirm", order)).status, 409);
    assert.equal((await request(retry(order), {})).status, 409);
    assert.equal(calls.length, 1);
    assert.equal(balance(), 3);
  } finally {
    provider.resolve(paid(order));
  }
  assert.equal((await first).data.added, 20);
  assert.equal(balance(), 23);
});

test("retry limit resets after one minute and recovery keeps the original key", async (t) => {
  const { create, request, responses, db, calls } = await fixture(t);
  const order = await create();
  responses.push(new Error("lost response"));
  assert.equal((await request("/confirm", order)).status, 409);
  db.prepare(
    "UPDATE payments SET attempts=5, windowStart=? WHERE orderId=?",
  ).run(Date.now() - 61_000, order.orderId);
  responses.push(paid(order, { status: "IN_PROGRESS" }), paid(order));
  assert.equal((await request(retry(order), {})).data.added, 20);
  assert.equal(
    calls[0].headers["Idempotency-Key"],
    calls[2].headers["Idempotency-Key"],
  );
});
