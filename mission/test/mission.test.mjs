import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createApp } from "../server.mjs";

const origin = "http://127.0.0.1:3000";
const auth = "/api/auth";
const api = "/mission-api";
const feedback = { area: "AI", rating: 4, comment: "줄바꿈을 유지해 주세요." };
const draft = (overrides = {}) => ({
  text: "모임은 금요일 저녁입니다.",
  mode: "notice",
  requestId: randomUUID(),
  ...overrides,
});

// Better Auth shares its 10-second signup window across all in-memory app instances.
// Keep each independent fixture in a new window, leaving the service's limits intact.
let fixtureTime = Date.now();
async function fixture(
  t,
  generate = async ({ text, mode }) => mode + " " + text,
  payments = {},
) {
  fixtureTime += 60_000;
  t.mock.timers.enable({ apis: ["Date"], now: fixtureTime });
  const app = await createApp({
    origin,
    dbPath: ":memory:",
    generate,
    clientKey: "",
    secretKey: "",
    fetchImpl: async () => {
      throw new Error("External requests disabled in tests");
    },
    ...payments,
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    app.locals.db.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  async function send(path, cookie = "", body, source = origin) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) {
      headers.origin = source;
      headers["content-type"] = "application/json";
    }
    const result = await fetch(base + path, {
      headers,
      method: body === undefined ? "GET" : "POST",
      body: JSON.stringify(body),
      redirect: "error",
    });
    const cookies = result.headers
      .getSetCookie()
      .map((line) => line.split(";", 1)[0])
      .join("; ");
    const data = result.headers
      .get("content-type")
      ?.includes("application/json")
      ? await result.json()
      : await result.text();
    return { status: result.status, data, cookie: cookies };
  }
  async function register(name = "테스트 회원") {
    const account = {
      name,
      email: randomUUID() + "@example.com",
      password: randomUUID(),
    };
    const signup = await send(auth + "/sign-up/email", "", account);
    assert.ok(
      [200, 201].includes(signup.status),
      "signup HTTP " + signup.status,
    );
    const { email, password } = account;
    const cookie =
      signup.cookie ||
      (await send(auth + "/sign-in/email", "", { email, password })).cookie;
    assert.ok(cookie, "registration or login must set a session cookie");
    return { cookie, credentials: { email, password } };
  }
  async function me(cookie) {
    const result = await send(api + "/me", cookie);
    assert.equal(result.status, 200);
    return result.data;
  }
  return { send, register, me };
}

test("anonymous access and cross-origin writes are denied before any action", async (t) => {
  let generations = 0;
  const { send, register, me } = await fixture(t, async () => {
    generations++;
    return "생성";
  });
  for (const [route, body] of [
    ["/me"],
    ["/feedback"],
    ["/feedback", feedback],
    ["/draft", draft()],
    ["/orders"],
  ]) {
    assert.equal((await send(api + route, "", body)).status, 401);
  }
  const { cookie } = await register();
  for (const [route, body] of [
    ["/feedback", feedback],
    ["/draft", draft()],
    ["/orders", {}],
  ]) {
    const result = await send(
      api + route,
      cookie,
      body,
      "https://unrelated.example",
    );
    assert.equal(result.status, 403);
  }
  assert.deepEqual((await send(api + "/feedback", cookie)).data.items, []);
  assert.equal((await me(cookie)).credits, 3);
  assert.equal(generations, 0);
});

test("sign-out revokes the old cookie and sign-in restores the same wallet", async (t) => {
  const { send, register, me } = await fixture(t);
  const { cookie, credentials } = await register("홍테스트");
  const initial = await me(cookie);
  assert.ok(initial.id);
  assert.equal(initial.name, "홍테스트");
  assert.equal(initial.credits, 3);
  assert.equal(initial.aiReady, true);
  assert.equal(initial.payReady, false);
  assert.equal((await send(api + "/draft", cookie, draft())).status, 200);
  const logout = await send(auth + "/sign-out", cookie, {});
  assert.ok([200, 204].includes(logout.status));
  assert.equal((await send(api + "/me", cookie)).status, 401);
  const wrong = await send(auth + "/sign-in/email", "", {
    ...credentials,
    password: randomUUID(),
  });
  assert.ok([400, 401, 403].includes(wrong.status));
  const login = await send(auth + "/sign-in/email", "", credentials);
  assert.equal(login.status, 200);
  assert.ok(login.cookie);
  const current = await me(login.cookie);
  assert.equal(current.id, initial.id);
  assert.equal(current.credits, 2);
});

test("feedback belongs to its author, validates fields, and leaves credits intact", async (t) => {
  const { send, register, me } = await fixture(t);
  const { cookie: a } = await register("첫째");
  const { cookie: b } = await register("둘째");
  const path = api + "/feedback";
  for (const changes of [
    { area: "미분류" },
    { rating: 0 },
    { rating: 6 },
    { rating: 2.5 },
    { comment: "" },
    { comment: " ".repeat(5) },
    { comment: "가".repeat(1001) },
  ]) {
    assert.equal(
      (await send(path, a, { ...feedback, ...changes })).status,
      400,
    );
  }
  assert.deepEqual((await send(path, a)).data.items, []);
  assert.equal((await send(path, a, feedback)).status, 201);
  const list = await send(path, a);
  assert.equal(list.status, 200);
  assert.equal(list.data.items.length, 1);
  const { area, rating, comment } = list.data.items[0];
  assert.deepEqual({ area, rating, comment }, feedback);
  assert.deepEqual((await send(path, b)).data.items, []);
  const other = { area: "기타", rating: 5, comment: "나".repeat(1000) };
  assert.equal((await send(path, b, other)).status, 201);
  assert.equal((await send(path, b)).data.items[0].comment, other.comment);
  assert.equal((await send(path, a)).data.items[0].comment, feedback.comment);
  assert.equal((await me(a)).credits, 3);
});

test("draft validation runs before generation and a used request ID cannot spend twice", async (t) => {
  const calls = [];
  const { send, register, me } = await fixture(t, async ({ text, mode }) => {
    calls.push({ text, mode });
    return "다듬은 문장";
  });
  const { cookie } = await register();
  const path = api + "/draft";
  for (const changes of [
    { text: "" },
    { text: "   " },
    { text: "가".repeat(2001) },
    { mode: "translate" },
    { requestId: "invalid" },
  ]) {
    assert.equal((await send(path, cookie, draft(changes))).status, 400);
  }
  assert.equal(calls.length, 0);
  assert.equal((await me(cookie)).credits, 3);
  const request = draft({ text: "가".repeat(2000), mode: "polish" });
  const first = await send(path, cookie, request);
  assert.equal(first.status, 200);
  assert.equal(first.data.text, "다듬은 문장");
  assert.equal(first.data.credits, 2);
  assert.equal((await send(path, cookie, request)).status, 409);
  assert.deepEqual(calls, [{ text: request.text, mode: request.mode }]);
  assert.equal((await me(cookie)).credits, 2);
});

test("provider errors and empty results cost nothing and do not disclose the provider error", async (t) => {
  const { send, register, me } = await fixture(t, async ({ mode }) => {
    if (mode === "notice") throw new Error("PRIVATE_FAKE_ERROR");
    return mode === "polish" ? "" : "요약 결과";
  });
  const { cookie } = await register();
  for (const mode of ["notice", "polish"]) {
    const failed = await send(api + "/draft", cookie, draft({ mode }));
    assert.equal(failed.status, 502);
    assert.doesNotMatch(JSON.stringify(failed.data), /PRIVATE_FAKE_ERROR/);
    assert.equal((await me(cookie)).credits, 3);
  }
  const success = await send(
    api + "/draft",
    cookie,
    draft({ mode: "summary" }),
  );
  assert.equal(success.status, 200);
  assert.equal(success.data.text, "요약 결과");
  assert.equal(success.data.credits, 2);
});

test("simultaneous duplicate requests generate and spend once", async (t) => {
  let calls = 0;
  const { send, register, me } = await fixture(t, async () => {
    calls++;
    await delay(40);
    return "동시 요청";
  });
  const { cookie } = await register();
  const body = draft();
  const replies = await Promise.all([
    send(api + "/draft", cookie, body),
    send(api + "/draft", cookie, body),
  ]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
  assert.equal(calls, 1);
  assert.equal((await me(cookie)).credits, 2);
});

test("concurrent drafts respect the balance and cannot spend another account’s credits", async (t) => {
  let calls = 0;
  const { send, register, me } = await fixture(t, async () => {
    calls++;
    await delay(40);
    return "준비 완료";
  });
  const { cookie: a } = await register("사용자 A");
  const { cookie: b } = await register("사용자 B");
  const generate = (cookie) => send(api + "/draft", cookie, draft());
  const replies = await Promise.all(
    Array.from({ length: 5 }, () => generate(a)),
  );
  assert.deepEqual(
    replies.map((r) => r.status).sort(),
    [200, 200, 200, 402, 402],
  );
  assert.equal((await me(a)).credits, 0);
  assert.equal((await generate(a)).status, 402);
  assert.equal(calls, 3);
  assert.equal((await me(b)).credits, 3);
  assert.equal((await generate(b)).data.credits, 2);
  assert.equal((await me(a)).credits, 0);
});

test("a simulated payment adds credits only to the signed-in purchaser’s AI wallet", async (t) => {
  let calls = 0;
  const { send, register, me } = await fixture(t, undefined, {
    clientKey: "test_ck_localOnly",
    secretKey: "test_sk_localOnly",
    async fetchImpl(_url, options) {
      calls++;
      const { orderId, paymentKey, amount } = JSON.parse(options.body);
      return Response.json({
        orderId,
        paymentKey,
        totalAmount: amount,
        currency: "KRW",
        status: "DONE",
      });
    },
  });
  const { cookie: a } = await register("구매자");
  const { cookie: b } = await register("다른 회원");
  assert.equal((await me(a)).payReady, true);
  const created = await send(api + "/orders", a, {});
  assert.equal(created.status, 201);
  const { orderId, amount } = created.data;
  const confirm = { orderId, amount, paymentKey: "synthetic_payment" };
  assert.equal((await send(api + "/confirm", b, confirm)).status, 404);
  assert.equal(calls, 0);
  assert.equal((await send(api + "/confirm", a, confirm)).data.added, 20);
  assert.equal((await send(api + "/confirm", a, confirm)).data.added, 0);
  assert.equal(calls, 1);
  assert.equal((await me(a)).credits, 23);
  assert.equal((await send(api + "/draft", a, draft())).data.credits, 22);
  assert.equal((await me(b)).credits, 3);
  assert.deepEqual((await send(api + "/orders", b)).data.items, []);
});
