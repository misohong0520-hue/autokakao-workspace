import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createApp } from "../server.mjs";

const origin = "http://127.0.0.1:3000";
const workspace = "/mission-api/workspace/api";
const room = "프로젝트 스터디";
const protocol = {
  command: "send",
  transport: "protocol",
  user: "workspace",
  chatId: "101",
};
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const dataURL = (bytes) => "data:image/png;base64," + bytes.toString("base64");

// Better Auth shares its signup limiter across instances. Put independent
// in-memory apps in separate windows without disabling the actual limiter.
let fixtureTime = Date.now();
async function fixture(t) {
  fixtureTime += 60_000;
  t.mock.timers.enable({ apis: ["Date"], now: fixtureTime });
  const app = await createApp({
    origin,
    workspace: true,
    sampleWorkspace: true,
    dbPath: ":memory:",
    fetchImpl: async () => {
      throw Error("External API calls are disabled");
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    app.locals.db.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  async function request(cookie, path, body, source = origin) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) {
      headers.origin = source;
      headers["content-type"] = "application/json";
    }
    return fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
    });
  }
  function client(cookie = "") {
    async function call(path, body, expected = 200, source) {
      const url = path.startsWith("/") ? path : workspace + "/" + path;
      const res = await request(cookie, url, body, source);
      assert.equal(res.status, expected, path + " HTTP " + res.status);
      if (res.headers.get("content-type")?.startsWith("image/")) {
        assert.match(res.headers.get("cache-control"), /no-store/);
        assert.match(res.headers.get("content-security-policy"), /sandbox/);
        return Buffer.from(await res.arrayBuffer());
      }
      return res.json();
    }
    async function job(body, path = "jobs") {
      const task = await call(path, body, 202);
      assert.ok(task.id);
      for (let i = 0; i < 100; i++) {
        const current = await call("jobs/" + task.id);
        if (["done", "failed"].includes(current.state)) return current;
        await delay(10);
      }
      assert.fail("Timed out waiting for " + task.id);
    }
    async function run(command, fields = {}) {
      const done = await job({ command, ...fields });
      assert.equal(done.state, "done", command + " " + (done.error ?? ""));
      return done.result;
    }
    return { call, job, run };
  }
  async function member(name) {
    const credentials = {
      email: randomUUID() + "@example.com",
      password: randomUUID(),
    };
    const login = async (signup) => {
      const endpoint = signup ? "sign-up/email" : "sign-in/email";
      const data = signup ? { name, ...credentials } : credentials;
      const res = await request("", "/api/auth/" + endpoint, data);
      assert.ok(res.ok, "auth HTTP " + res.status);
      await res.arrayBuffer();
      const cookie = res.headers
        .getSetCookie()
        .map((s) => s.split(";")[0])
        .join("; ");
      assert.ok(cookie);
      return client(cookie);
    };
    return { ...(await login(true)), login: () => login(false) };
  }
  return {
    guest: client(),
    a: await member("회원 A"),
    b: await member("회원 B"),
  };
}

test("workspace needs a live session, including results, media and reset", async (t) => {
  const { guest, a, b } = await fixture(t);
  for (const path of [
    "jobs",
    "jobs/123",
    "photos/123",
    "briefings",
    "protocol/session",
  ]) {
    await guest.call(path, undefined, 401);
  }
  await guest.call("jobs", { command: "rooms" }, 401);
  await guest.call("reset", { confirm: "reset-conversations" }, 401);
  await a.call("jobs", { command: "ping" }, 403, "https://other.example");
  const task = await a.job({ command: "ping" });
  await b.call("jobs/" + task.id, undefined, 404);
  await a.call("/api/auth/sign-out", {});
  await a.call("jobs/" + task.id, undefined, 401);
  await a.call("jobs", { command: "ping" }, 401);
  const restored = await a.login();
  assert.equal((await restored.call("jobs/" + task.id)).id, task.id);
  assert.deepEqual(await b.call("jobs"), []);
});

test("status, rooms, directories and deep inventory use per-member sample data", async (t) => {
  const { a, b } = await fixture(t);
  const status = await a.run("ping");
  assert.equal(status.engine, "workspace");
  assert.equal(status.appInstalled, false);
  assert.equal(status.capabilities.length, 12);
  assert.deepEqual(status.loginIds, []);
  const list = await a.run("rooms");
  assert.equal(list.account, "workspace");
  assert.equal(list.count, 4);
  assert.equal(list.rooms.find((r) => r.title === room).chatId, "101");
  assert.equal(list.rooms.find((r) => r.chatId === "104").serverStatus, "left");
  const windows = await a.run("windows");
  assert.equal(windows.count, 3);
  assert.ok(windows.windows.some((w) => w.kind === "self"));
  assert.equal((await a.run("names"))["1"], "나");
  const archived = { query: "지난 학기 활동" };
  assert.equal((await a.run("grep", archived)).count, 0);
  assert.equal((await a.run("keys", { deep: true })).checked, 4);
  assert.equal((await a.run("grep", archived)).count, 1);
  assert.equal((await b.run("grep", archived)).count, 0);
  assert.equal((await a.run("rooms")).readableNow, 4);
  assert.equal((await b.run("rooms")).readableNow, list.readableNow);
  const link = await a.job({ user: "workspace" }, "protocol/login");
  assert.ok(link.result.connected);
  assert.ok((await a.call("protocol/session")).workspaceReady);
  await a.call("protocol/login", { user: "unknown" }, 404);
});

test("read, search and undo return the selected room, labels and retained text", async (t) => {
  const { a } = await fixture(t);
  const log = await a.run("read", { room });
  assert.equal(log.chatId, "101");
  assert.equal(log.count, 5);
  assert.ok(log.messages.some((m) => m.text === "(deleted)"));
  assert.ok(log.messages.every((m) => !m.text.includes("202호")));
  const latest = await a.run("read", { room, n: 2 });
  assert.deepEqual(latest.messages, log.messages.slice(-2));
  const undo = await a.run("undo", { room });
  assert.equal(undo.count, 1);
  assert.match(undo.deleted[0].recovered, /202호/);
  const search = await a.run("grep", { query: "302호" });
  assert.equal(search.count, 1);
  assert.equal(search.hits[0].room, room);
  assert.equal(search.hits[0].author, undo.deleted[0].author);
  assert.deepEqual((await a.run("grep", { query: randomUUID() })).hits, []);
});

test("SQL and column listings are scoped to one chat, without account tables or writes", async (t) => {
  const { a } = await fixture(t);
  assert.deepEqual(await a.run("cols", { room }), [{ name: "chatLogs" }]);
  const columns = await a.run("cols", { room, table: "chatLogs" });
  assert.ok(columns.some(({ name }) => name === "message"));
  assert.deepEqual(await a.run("cols", { room, table: "wallet" }), []);
  const query =
    "SELECT authorId, message FROM chatLogs WHERE deleted=1 ORDER BY logId DESC LIMIT 1";
  const rows = await a.run("sql", { room, query });
  assert.equal(rows.length, 1);
  assert.match(rows[0].message, /202호/);
  assert.deepEqual(await a.run("sql", { room: "나와의 채팅", query }), []);
  for (const query of [
    "SELECT * FROM wallet",
    "SELECT * FROM sample_chat",
    "SELECT * FROM chatLogs; SELECT * FROM user",
    "SELECT * FROM chatLogs UNION SELECT * FROM wallet",
    "UPDATE chatLogs SET deleted=1",
    "PRAGMA database_list",
  ]) {
    await a.call("jobs", { command: "sql", room, query }, 400);
  }
  assert.equal((await a.run("undo", { room })).count, 1);
  assert.equal((await a.call("/mission-api/me")).credits, 3);
});

test("invalid commands, recipients and payloads fail before a job is created", async (t) => {
  const { a } = await fixture(t);
  for (const body of [
    { command: "unknown" },
    { command: "read", room, n: 201 },
    { command: "read", room: "없는 방" },
    { command: "grep", query: "  " },
    { command: "grep", query: "--file" },
    { command: "cols", room, table: "not a table" },
    { ...protocol, text: "테스트", owner: "other" },
    { ...protocol, text: "테스트", user: "other" },
    { ...protocol, text: "테스트", chatId: "104" },
    { ...protocol, text: "테스트", dryRun: false },
    { ...protocol, text: "테스트", image: dataURL(png) },
    { ...protocol, text: " " },
    { ...protocol, image: dataURL(Buffer.from("invalid")) },
    { ...protocol, image: dataURL(Buffer.alloc(2 * 1024 * 1024 + 1)) },
  ]) {
    await a.call("jobs", body, 400);
  }
  assert.deepEqual(await a.call("jobs"), []);
});

test("window drafts stay private, peek reflects staging and sending clears the draft", async (t) => {
  const { a, b } = await fixture(t);
  const input = { transport: "window", room, text: "--file 문구 자체를 작성" };
  const initial = await a.run("peek", { room });
  await a.run("send", input);
  assert.deepEqual(await a.run("peek", { room }), initial);
  const draft = await a.run("send", { ...input, dryRun: false, stage: true });
  assert.equal(draft.sent, false);
  assert.ok((await a.run("peek", { room })).lines.at(-1).includes(input.text));
  assert.deepEqual(await b.run("peek", { room }), initial);
  assert.equal((await a.run("read", { room })).count, 5);
  assert.ok((await a.run("send", { ...input, dryRun: false })).sent);
  const preview = await a.run("peek", { room });
  assert.equal(preview.lines.length, initial.lines.length + 1);
  assert.ok(!preview.lines.at(-1).includes("입력 중"));
  assert.equal(
    (await a.run("read", { room })).messages.at(-1).text,
    input.text,
  );
  assert.equal((await b.run("grep", { query: "문구 자체" })).count, 0);
});

test("duplicate protocol requests produce one delivery and a receipt private to the sender", async (t) => {
  const { a, b } = await fixture(t);
  const text = "중복 방지 테스트 " + randomUUID();
  const preview = await a.run("send", { ...protocol, text });
  assert.equal(preview.status, "dry-run");
  assert.equal((await a.run("grep", { query: text })).count, 0);
  const payload = { ...protocol, dryRun: false, text, requestId: randomUUID() };
  const deliveries = await Promise.all([a.job(payload), a.job(payload)]);
  assert.ok(
    deliveries.every((j) => j.state === "done" && j.result.status === "sent"),
  );
  assert.equal(deliveries.filter((j) => j.result.replayed).length, 1);
  assert.equal(deliveries[0].result.logId, deliveries[1].result.logId);
  const conflict = await a.job({ ...payload, text: "내용 변경" });
  assert.equal(conflict.state, "failed");
  assert.match(conflict.error, /요청 ID/);
  assert.equal((await a.run("grep", { query: text })).count, 1);
  assert.equal((await b.run("grep", { query: text })).count, 0);
  const path = "protocol/receipts/" + payload.requestId;
  assert.equal((await a.call(path)).logId, deliveries[0].result.logId);
  await b.call(path, undefined, 404);
  const history = await a.call("jobs");
  assert.ok(history.some((j) => j.id === conflict.id && j.state === "failed"));
  assert.ok(history.every((j) => !("result" in j)));
  assert.ok(
    (await b.call("jobs")).every(
      (j) => !history.some((own) => own.id === j.id),
    ),
  );
  const other = await b.job({ ...payload, text: "다른 계정의 독립 요청" });
  assert.equal(other.result.status, "sent");
  assert.notEqual(other.result.logId, deliveries[0].result.logId);
});

test("PNG bytes round-trip privately and reset only clears the requesting workspace", async (t) => {
  const { a, b } = await fixture(t);
  const requestId = randomUUID();
  const photo = await a.job({
    ...protocol,
    requestId,
    image: dataURL(png),
    dryRun: false,
    me: true,
  });
  assert.equal(photo.state, "done");
  assert.equal(photo.result.chatId, "102");
  assert.equal(
    photo.result.media.sha256,
    createHash("sha256").update(png).digest("hex"),
  );
  const row = (await a.run("read", { room: "나와의 채팅" })).messages.at(-1);
  assert.equal(row.type, 2);
  assert.equal(String(row.photoId), photo.result.logId);
  const path = "photos/" + row.photoId;
  assert.deepEqual(await a.call(path), png);
  await b.call(path, undefined, 404);
  const other = await b.job({
    command: "send",
    room,
    text: "회원 B 메시지",
    dryRun: false,
  });
  await a.call("reset", {}, 400);
  assert.deepEqual(await a.call(path), png);
  await a.call("reset", { confirm: "reset-conversations" });
  await a.call(path, undefined, 404);
  await a.call("protocol/receipts/" + requestId, undefined, 404);
  await a.call("jobs/" + photo.id, undefined, 404);
  assert.deepEqual(await a.call("jobs"), []);
  assert.equal((await b.call("jobs/" + other.id)).state, "done");
  assert.equal(
    (await b.run("read", { room })).messages.at(-1).text,
    "회원 B 메시지",
  );
});

test("workspace reset keeps feedback and credits while reverting deal settings", async (t) => {
  const { a, b } = await fixture(t);
  const comment = {
    area: "메시지 전송",
    rating: 4,
    comment: "전송한 사진을 바로 확인할 수 있어 좋습니다.",
  };
  await a.call("/mission-api/feedback", comment, 201);
  const before = await a.call("/mission-api/me");
  await a.call("brandconnect/register", {});
  await b.call("brandconnect/register", {});
  assert.ok((await a.call("brandconnect/status")).channel.verifiedAt);
  await a.call("reset", { confirm: "reset-conversations" });
  assert.equal((await a.call("brandconnect/status")).channel.verifiedAt, null);
  assert.ok((await b.call("brandconnect/status")).channel.verifiedAt);
  assert.deepEqual(await a.call("/mission-api/me"), before);
  assert.equal((await a.call("/mission-api/feedback")).items[0].comment, comment.comment);
  assert.deepEqual((await b.call("/mission-api/feedback")).items, []);
});
