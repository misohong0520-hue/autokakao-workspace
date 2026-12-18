import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Long } from "bson";
import {
  normalizeDelivery,
  resolveTarget,
  deliveryFingerprint,
  guardDeliveryPackets,
  performDelivery,
  parseDeliveryRecord,
} from "../../scripts/protocol/delivery.mjs";

const ok = (body) => ({ statusCode: 0, body });
const target = {
  chatId: "9007199254740993",
  title: "synthetic-room",
  type: "DirectChat",
};
const request = (extra = {}) =>
  normalizeDelivery({
    user: "aabbcc",
    chatId: target.chatId,
    text: "첫째 줄\n둘째 줄 --fg",
    dryRun: false,
    requestId: randomUUID(),
    ...extra,
  });
function fixture(req, options = {}) {
  let writes = 0,
    infos = 0,
    saved = options.previous ?? null;
  const transitions = [];
  const journal = {
    async load() {
      return saved ? structuredClone(saved) : null;
    },
    async save(value) {
      if (options.failSave === value.state)
        throw Error("synthetic disk failure");
      saved = structuredClone(value);
      transitions.push(value.state);
    },
  };
  const session = {
    async getChannelInfo() {
      infos++;
      return (
        options.info ??
        ok({
          chatInfo: {
            chatId: Long.fromString(target.chatId),
            type: target.type,
            left: false,
          },
        })
      );
    },
    async sendMessage() {
      writes++;
      if (options.writeError) throw Error("synthetic connection loss");
      return (
        options.writePacket ??
        ok({
          chatId: Long.fromString(target.chatId),
          logId: Long.fromString("9007199254741999"),
          sendAt: 1796573236,
        })
      );
    },
    async getChatLogs() {
      if (options.logError) throw Error("synthetic timeout");
      return (
        options.logs ??
        ok({
          chatLogs: [
            {
              chatId: Long.fromString(target.chatId),
              logId: Long.fromString("9007199254741999"),
              authorId: Long.fromString("12345"),
              message: req.text,
              type: 1,
            },
          ],
        })
      );
    },
  };
  return {
    journal,
    session,
    boundary: { verify() {} },
    get writes() {
      return writes;
    },
    get infos() {
      return infos;
    },
    get saved() {
      return saved;
    },
    transitions,
  };
}
const run = (req, f) =>
  performDelivery({
    request: req,
    target,
    userId: "12345",
    journal: f.journal,
    session: f.session,
    boundary: f.boundary,
  });

test("default is dry-run; actual send needs an ID and exact account/room identifiers", () => {
  assert.equal(
    normalizeDelivery({ user: "aabb", chatId: "123", text: "x" }).dryRun,
    true,
  );
  for (const bad of [
    { requestId: undefined },
    { chatId: "9223372036854775808" },
    { text: "   " },
    { text: "a".repeat(10001) },
    { user: "../user" },
    { image: "synthetic-image" },
  ])
    assert.throws(() => request(bad), { code: "invalid_send_request" });
  assert.equal(
    request({ text: "첫째\r\n둘째 --stage" }).text,
    "첫째\n둘째 --stage",
  );
  const local = [
    { chatId: "11", chatRoomTitle: "same", type: "DirectChat" },
    { chatId: "12", chatRoomTitle: "same", type: "DirectChat" },
    { chatId: "13", chatRoomTitle: "self", type: "MemoChat" },
  ];
  assert.equal(resolveTarget(local, { chatId: "12" }).chatId, "12");
  assert.equal(resolveTarget(local, { me: true }).chatId, "13");
  assert.throws(() => resolveTarget(local, { chatId: "same" }), {
    code: "target_not_found",
  });
  assert.throws(() => resolveTarget(local, { me: true, chatId: "12" }), {
    code: "target_not_found",
  });
});
test("packet boundary allows one exact WRITE and only its verification read", async () => {
  let calls = 0;
  class Connection {
    async sendPacket() {
      calls++;
      return ok({});
    }
    close() {}
  }
  const req = request();
  const body = {
    chatId: Long.fromString(target.chatId),
    msg: req.text,
    type: 1,
    extra: "{}",
    scope: 1,
  };
  const dry = guardDeliveryPackets(Connection, {
    target,
    selfId: "13",
    text: req.text,
  });
  try {
    await assert.rejects(new Connection().sendPacket("WRITE", body), {
      code: "write_scope_exceeded",
    });
    assert.equal(calls, 0);
  } finally {
    dry.restore();
  }
  const boundary = guardDeliveryPackets(Connection, {
    target,
    selfId: "13",
    text: req.text,
    allowWrite: true,
  });
  try {
    for (const changed of [
      { chatId: Long.fromString("14") },
      { msg: "different" },
      { type: 2 },
      { extra: '{"mentions":[]}' },
      { scope: 2 },
    ])
      await assert.rejects(
        new Connection().sendPacket("WRITE", { ...body, ...changed }),
      );
    for (const method of [
      "NOTIREAD",
      "LEAVE",
      "SYNCMSG",
      "CREATE",
      "SHIP",
      "ACTION",
    ])
      await assert.rejects(new Connection().sendPacket(method, {}), {
        code: "packet_not_permitted",
      });
    await new Connection().sendPacket("WRITE", body);
    await assert.rejects(new Connection().sendPacket("WRITE", body), {
      code: "write_scope_exceeded",
    });
    boundary.verify("9007199254741999");
    await new Connection().sendPacket("MCHATLOGS", {
      chatIds: [Long.fromString(target.chatId)],
      sinces: [Long.fromString("9007199254741998")],
    });
    await assert.rejects(
      new Connection().sendPacket("MCHATLOGS", {
        chatIds: [Long.fromString("14")],
        sinces: [Long.fromString("0")],
      }),
    );
    assert.equal(boundary.writeAttempts, 1);
    assert.equal(calls, 2);
  } finally {
    boundary.restore();
  }
});
test("dry-run verifies the ID without writing or creating an outbox record", async () => {
  const req = request({ dryRun: true }),
    f = fixture(req);
  const result = await run(req, f);
  assert.equal(result.status, "dry-run");
  assert.equal(result.messagesSent, 0);
  assert.equal(result.requiresWindow, false);
  assert.equal(f.writes, 0);
  assert.equal(f.saved, null);
});
test("wrong metadata, left rooms and server errors stop before WRITE", async () => {
  const req = request();
  for (const info of [
    ok({ chatInfo: { chatId: "14", type: target.type } }),
    ok({ chatInfo: { chatId: target.chatId, type: target.type, left: true } }),
    { statusCode: -401, body: {} },
  ]) {
    const f = fixture(req, { info });
    await assert.rejects(run(req, f));
    assert.equal(f.writes, 0);
    assert.equal(f.saved, null);
  }
});
test("success is verified against exact log ID, room, author and body; replay sends nothing", async () => {
  const req = request(),
    f = fixture(req);
  const result = await run(req, f);
  assert.equal(result.status, "sent");
  assert.equal(result.verifiedBy, "server-log");
  assert.equal(result.logId, "9007199254741999");
  assert.deepEqual(f.transitions, ["prepared", "sending", "submitted", "sent"]);
  const infos = f.infos;
  const replay = await run(req, f);
  assert.equal(replay.replayed, true);
  assert.equal(f.writes, 1);
  assert.equal(f.infos, infos);
  await assert.rejects(run({ ...req, text: "changed body" }, f), {
    code: "request_id_conflict",
  });
  assert.equal(f.writes, 1);
  assert.ok(!JSON.stringify(f.saved).includes(req.text));
  assert.equal(JSON.stringify(f.saved).includes("access_token"), false);
});
test("post-WRITE disconnect and synthetic close remain uncertain and never retry", async () => {
  for (const options of [
    { writeError: true },
    { writePacket: { statusCode: -1, body: { error: "connection closed" } } },
    { writePacket: ok({ chatId: "14", logId: Long.fromString("99") }) },
  ]) {
    const req = request(),
      f = fixture(req, options);
    assert.equal((await run(req, f)).status, "uncertain");
    assert.equal((await run(req, f)).status, "uncertain");
    assert.equal(f.writes, 1);
  }
});
test("server rejection and acknowledgement without log verification remain distinct", async () => {
  const req = request();
  const rejected = fixture(req, {
    writePacket: { statusCode: -401, body: {} },
  });
  assert.equal((await run(req, rejected)).status, "rejected");
  assert.equal(rejected.writes, 1);
  for (const options of [
    { logError: true },
    { logs: ok({ chatLogs: [] }) },
    {
      logs: ok({
        chatLogs: [
          {
            chatId: target.chatId,
            logId: "9007199254741999",
            authorId: "999",
            message: req.text,
            type: 1,
          },
        ],
      }),
    },
  ]) {
    const f = fixture(req, options);
    assert.equal((await run(req, f)).status, "submitted");
    assert.equal((await run(req, f)).status, "submitted");
    assert.equal(f.writes, 1);
  }
});
test("crash checkpoint remains uncertain; disk failure before WRITE sends nothing", async () => {
  const req = request(),
    stamp = new Date().toISOString();
  const previous = {
    version: 1,
    requestId: req.requestId,
    accountHash: req.user,
    chatId: target.chatId,
    fingerprint: deliveryFingerprint(req, target),
    state: "sending",
    createdAt: stamp,
    updatedAt: stamp,
  };
  const f = fixture(req, { previous });
  assert.equal((await run(req, f)).status, "uncertain");
  assert.equal(f.writes, 0);
  assert.equal(f.infos, 0);
  for (const failSave of ["prepared", "sending"]) {
    const failed = fixture(req, { failSave });
    await assert.rejects(run(req, failed));
    assert.equal(failed.writes, 0);
  }
  const safe = parseDeliveryRecord({
    ...previous,
    access_token: "synthetic-secret",
    text: "synthetic-message",
  });
  assert.equal("access_token" in safe, false);
  assert.equal("text" in safe, false);
  assert.throws(() => parseDeliveryRecord({ ...previous, state: "sent" }), {
    code: "invalid_delivery_record",
  });
});
