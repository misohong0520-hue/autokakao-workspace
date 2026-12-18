import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { enqueue, getJob } from "../src/jobs";
import {
  readProtocolReceipt,
  protocolRequestFingerprint,
} from "../src/kakao/protocol";

const turn = () => new Promise<void>((done) => setImmediate(done));
let resolveWork!: () => void,
  calls = 0;
const key = randomUUID();
const first = enqueue(
  "send",
  async () => {
    calls++;
    await new Promise<void>((done) => {
      resolveWork = done;
    });
    return "done";
  },
  { key, fingerprint: "same" },
);
const second = enqueue(
  "send",
  async () => {
    throw Error("duplicate work must not run");
  },
  { key, fingerprint: "same" },
);
assert.equal(first.id, second.id);
assert.throws(
  () => enqueue("send", async () => {}, { key, fingerprint: "different" }),
  { status: 409 },
);
await turn();
resolveWork();
await turn();
assert.equal(calls, 1);
assert.equal(getJob(first.id)?.state, "done");
assert.equal(
  enqueue("send", async () => {}, { key, fingerprint: "same" }).id,
  first.id,
);
const loginKey = randomUUID();
const login = enqueue("protocol-login", async () => true, {
  key: loginKey,
  fingerprint: "same",
  reuseCompleted: false,
});
assert.equal(
  enqueue("protocol-login", async () => true, {
    key: loginKey,
    fingerprint: "same",
    reuseCompleted: false,
  }).id,
  login.id,
);
await turn();
assert.notEqual(
  enqueue("protocol-login", async () => true, {
    key: loginKey,
    fingerprint: "same",
    reuseCompleted: false,
  }).id,
  login.id,
);
const failedKey = randomUUID();
const failed = enqueue(
  "send",
  async () => {
    throw Error("synthetic interruption");
  },
  { key: failedKey, fingerprint: "same" },
);
await turn();
assert.equal(getJob(failed.id)?.state, "failed");
assert.notEqual(
  enqueue("send", async () => true, { key: failedKey, fingerprint: "same" }).id,
  failed.id,
);

const temporary = await mkdtemp(join(tmpdir(), "kakao-delivery-test-"));
const previousState = process.env.TTJ_KAKAO_STATE_DIR;
process.env.TTJ_KAKAO_STATE_DIR = temporary;
try {
  const user = "aabbcc",
    requestId = randomUUID(),
    directory = join(temporary, "protocol", "outbox", user);
  await mkdir(directory, { recursive: true });
  const path = join(directory, `${requestId}.json`),
    stamp = new Date().toISOString();
  const record = {
    version: 1,
    accountHash: user,
    requestId,
    fingerprint: "a".repeat(64),
    chatId: "9007199254740993",
    state: "sending",
    createdAt: stamp,
    updatedAt: stamp,
    access_token: "synthetic-secret",
    message: "synthetic-private",
  };
  assert.equal(await readProtocolReceipt(user, requestId), null);
  await writeFile(path, JSON.stringify(record));
  const receipt = await readProtocolReceipt(user, requestId);
  assert.equal(receipt?.status, "uncertain");
  assert.equal(receipt?.chatId, "9007199254740993");
  assert.doesNotMatch(
    JSON.stringify(receipt),
    /synthetic-secret|synthetic-private/,
  );
  await writeFile(path, JSON.stringify({ ...record, state: "sent" }));
  await assert.rejects(readProtocolReceipt(user, requestId));
  await writeFile(path, JSON.stringify({ ...record, accountHash: "ffffff" }));
  await assert.rejects(readProtocolReceipt(user, requestId));
  await writeFile(path, "{broken");
  await assert.rejects(readProtocolReceipt(user, requestId));
  await assert.rejects(readProtocolReceipt("../escape", requestId));
  assert.equal(
    protocolRequestFingerprint({ user, chatId: "1", text: "a\r\nb" }),
    protocolRequestFingerprint({
      user,
      chatId: "1",
      text: "a\nb",
      dryRun: true,
    }),
  );
  const media = {
    mime: "image/png",
    width: 1,
    height: 1,
    bytes: 68,
    sha256: "b".repeat(64),
  };
  const photo = { ...record, state: "sent", logId: "99", statusCode: 0, media };
  await writeFile(path, JSON.stringify(photo));
  await assert.rejects(readProtocolReceipt(user, requestId));
  await writeFile(
    path,
    JSON.stringify({
      ...photo,
      mediaVerifiedBy: "download-sha256",
      url: "https://private.invalid",
    }),
  );
  const photoReceipt = await readProtocolReceipt(user, requestId);
  assert.equal(photoReceipt?.status, "sent");
  assert.deepEqual(photoReceipt?.media, media);
  assert.equal(photoReceipt?.mediaVerifiedBy, "download-sha256");
  assert.doesNotMatch(
    JSON.stringify(photoReceipt),
    /private.invalid|synthetic-secret|synthetic-private/,
  );
} finally {
  if (previousState === undefined) delete process.env.TTJ_KAKAO_STATE_DIR;
  else process.env.TTJ_KAKAO_STATE_DIR = previousState;
  if (dirname(resolve(temporary)) !== resolve(tmpdir()))
    throw Error("Unexpected test directory");
  await rm(temporary, { recursive: true, force: true });
}
console.log(
  "PASS protocol API: duplicate queue requests, login reconnects, durable uncertain receipts and private-field stripping",
);
