import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import {
  publishCard,
  previewPublication,
  reconcilePublication,
} from "../../scripts/briefing/publishing.ts";
import {
  decodeProtocolImage,
  imageDescription,
} from "../src/kakao/protocol-media.ts";

const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5ZkAAAAASUVORK5CYII=";
const photo = decodeProtocolImage(image),
  media = imageDescription(photo);
const route = { accountId: "aabbcc", destinationChatId: "9007199254740993" };
function fixture(options = {}) {
  const card = {
    id: 1,
    state: options.state ?? "pending",
    png: photo.bytes,
    receipt: null,
  };
  let receipt,
    writes = 0,
    claims = 0,
    reads = 0;
  const calls = [];
  const services = {
    assertLock() {
      if (options.lockLost && card.state === "sending")
        throw Error("synthetic lock loss");
    },
    async send(request) {
      calls.push(structuredClone(request));
      if (request.dryRun) {
        if (options.preflightError) throw Error("synthetic auth failure");
        return {
          transport: "protocol",
          accountId: route.accountId,
          chatId: options.wrongPreview ? "99" : route.destinationChatId,
          status: "dry-run",
          messagesSent: 0,
          requiresWindow: false,
          media,
        };
      }
      assert.equal(card.state, "sending");
      assert.equal(card.receipt.requestId, request.requestId);
      writes++;
      receipt = {
        transport: "protocol",
        accountId: route.accountId,
        chatId: route.destinationChatId,
        requestId: request.requestId,
        status: options.status ?? "sent",
        logId: "999",
        statusCode: 0,
        media,
        mediaVerifiedBy: "download-sha256",
        verifiedBy: "server-log",
      };
      if (options.status === "rejected") {
        receipt.statusCode = -401;
        receipt.logId = null;
        receipt.verifiedBy = null;
      }
      if (options.wrongReceipt) receipt.chatId = "99";
      if (options.sendError) throw Error("synthetic lost reply");
      return receipt;
    },
    async readReceipt(user, id) {
      reads++;
      assert.equal(user, route.accountId);
      assert.equal(id, card.receipt.requestId);
      return options.missingReceipt ? null : receipt;
    },
    async claim(id, attempt) {
      claims++;
      if (options.claimLost) return false;
      card.state = "sending";
      card.receipt = structuredClone(attempt);
      return true;
    },
    async save(id, update) {
      if (options.saveError) throw Error("synthetic database loss");
      card.state = update.state;
      card.receipt = structuredClone(update.receipt);
    },
  };
  return {
    card,
    services,
    calls,
    get writes() {
      return writes;
    },
    get claims() {
      return claims;
    },
    get reads() {
      return reads;
    },
  };
}

test("briefing preview uses exact account/room and the windowless image dry-run", async () => {
  const f = fixture();
  const receipt = await previewPublication(route, f.card, f.services.send);
  assert.equal(receipt.status, "dry-run");
  assert.deepEqual(f.calls[0], {
    user: route.accountId,
    chatId: route.destinationChatId,
    text: "",
    image,
    dryRun: true,
  });
  assert.equal(f.card.state, "pending");
  assert.equal(f.claims, 0);
  assert.equal(f.writes, 0);
});
test("old sent/submitted cards are preserved without preflight or another upload", async () => {
  for (const state of ["sent", "submitted"]) {
    const f = fixture({ state });
    f.card.receipt = { command: { sent: true }, newImageRecord: false };
    assert.equal(await publishCard(route, f.card, f.services), "continue");
    assert.equal(f.card.state, state);
    assert.equal(f.calls.length, 0);
    assert.equal(f.claims, 0);
    assert.deepEqual(f.card.receipt, {
      command: { sent: true },
      newImageRecord: false,
    });
  }
});
test("new card persists its request ID before exactly one upload and stores verified receipt", async () => {
  const f = fixture();
  assert.equal(await publishCard(route, f.card, f.services), "continue");
  assert.equal(f.card.state, "sent");
  assert.equal(f.writes, 1);
  assert.equal(f.claims, 1);
  assert.equal(f.calls[1].dryRun, false);
  assert.equal(f.calls[1].chatId, route.destinationChatId);
  assert.equal(f.calls[1].user, route.accountId);
  assert.equal(f.card.receipt.media.sha256, media.sha256);
  assert.equal(f.card.receipt.mediaVerifiedBy, "download-sha256");
  assert.ok(!JSON.stringify(f.card.receipt).includes("base64"));
  assert.equal(await publishCard(route, f.card, f.services), "continue");
  assert.equal(f.writes, 1);
});
test("auth/room failure and failed claim stop before upload; lost DB lock holds claimed card", async () => {
  for (const options of [{ preflightError: true }, { wrongPreview: true }]) {
    const f = fixture(options);
    await assert.rejects(publishCard(route, f.card, f.services));
    assert.equal(f.claims, 0);
    assert.equal(f.writes, 0);
    assert.equal(f.card.state, "pending");
  }
  for (const options of [{ claimLost: true }, { lockLost: true }]) {
    const f = fixture(options);
    assert.equal(await publishCard(route, f.card, f.services), "stop");
    assert.equal(f.writes, 0);
    if (options.lockLost) assert.equal(f.card.state, "uncertain");
  }
});
test("lost response recovers the same saved acknowledgement without uploading twice", async () => {
  const f = fixture({ sendError: true });
  assert.equal(await publishCard(route, f.card, f.services), "continue");
  assert.equal(f.card.state, "sent");
  assert.equal(f.reads, 1);
  assert.equal(f.writes, 1);
});
test("uncertain, rejected and mismatched receipts hold later cards and are never retried", async () => {
  for (const options of [
    { sendError: true, missingReceipt: true },
    { status: "rejected" },
    { wrongReceipt: true },
  ]) {
    const f = fixture(options);
    assert.equal(await publishCard(route, f.card, f.services), "stop");
    assert.equal(f.card.state, "uncertain");
    const id = f.card.receipt.requestId;
    assert.ok(id);
    assert.equal(await publishCard(route, f.card, f.services), "stop");
    assert.equal(f.writes, 1);
    assert.equal(f.card.receipt.requestId, id);
  }
});
test("DB crash after upload is reconciled from durable request ID with zero new sends", async () => {
  const f = fixture({ saveError: true });
  await assert.rejects(publishCard(route, f.card, f.services));
  assert.equal(f.card.state, "sending");
  assert.equal(f.card.receipt.status, "prepared");
  const update = await reconcilePublication(
    route,
    f.card,
    f.services.readReceipt,
  );
  assert.equal(update.state, "sent");
  assert.equal(update.receipt.requestId, f.card.receipt.requestId);
  assert.equal(f.writes, 1);
  f.card.state = "uncertain";
  assert.equal(
    (await reconcilePublication(route, f.card, f.services.readReceipt)).state,
    "sent",
  );
  assert.equal(f.writes, 1);
});
test("recovery preserves legacy evidence, refuses wrong room/hash and never treats missing history as unsent", async () => {
  const card = {
    id: 2,
    state: "sending",
    png: photo.bytes,
    receipt: { command: "legacy-evidence" },
  };
  const forbidRead = async () => {
    throw Error("must not read an unbound request");
  };
  const legacy = await reconcilePublication(route, card, forbidRead);
  assert.equal(legacy.state, "uncertain");
  assert.deepEqual(legacy.receipt.previousReceipt, card.receipt);
  assert.equal(
    await reconcilePublication(
      route,
      { ...card, state: "uncertain" },
      forbidRead,
    ),
    null,
  );
  const attempt = {
    transport: "protocol",
    accountId: route.accountId,
    chatId: route.destinationChatId,
    requestId: randomUUID(),
    status: "prepared",
    media,
  };
  const missing = await reconcilePublication(
    route,
    { ...card, receipt: attempt },
    async () => null,
  );
  assert.equal(missing.state, "uncertain");
  assert.equal(missing.receipt.requestId, attempt.requestId);
  for (const changed of [
    { chatId: "99" },
    { media: { ...media, sha256: "b".repeat(64) } },
  ]) {
    const wrong = await reconcilePublication(
      route,
      { ...card, receipt: attempt },
      async () => ({
        ...attempt,
        ...changed,
        status: "sent",
        logId: "999",
        statusCode: 0,
        verifiedBy: "server-log",
        mediaVerifiedBy: "download-sha256",
      }),
    );
    assert.equal(wrong.state, "uncertain");
  }
});
