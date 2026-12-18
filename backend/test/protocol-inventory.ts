import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  parseProtocolInventory,
  readProtocolInventory,
  summarizeProtocolInventory,
} from "../src/kakao/protocol-inventory";

const hash = "abcdef1234";
const fixture = {
  version: 1,
  accountHash: hash,
  observedAt: "2026-12-06T16:30:00.000Z",
  completedAt: "2026-12-06T16:32:00.000Z",
  listComplete: true,
  probeComplete: false,
  localCount: 3,
  serverCount: 2,
  rooms: [
    {
      chatId: "9007199254740993",
      type: "DirectChat",
      listed: true,
      metadataStatus: "listed",
    },
    {
      chatId: "22",
      type: "DirectChat",
      listed: false,
      metadataStatus: "metadata-available",
      statusCode: 0,
    },
    {
      chatId: "33",
      type: "MultiChat",
      listed: false,
      metadataStatus: "unchecked",
    },
    { chatId: "44", type: "MultiChat", listed: true, metadataStatus: "listed" },
  ],
};
const snapshot = parseProtocolInventory(fixture, hash);
assert.ok(snapshot, "valid partial inspection must be usable");
const localIds = ["9007199254740993", "22", "33", "55"];
const { summary, statuses } = summarizeProtocolInventory(snapshot, localIds);
assert.deepEqual(summary.counts, {
  listed: 1,
  "metadata-available": 1,
  left: 0,
  unavailable: 0,
  unchecked: 2,
});
assert.equal(summary.localOnlyCount, 3);
assert.equal(summary.serverOnlyCount, 1);
assert.equal(summary.localCount, 4);
assert.equal(summary.snapshotLocalCount, 3);
assert.equal(
  statuses.get("9007199254740993"),
  "listed",
  "64-bit IDs must stay exact",
);
assert.equal(
  statuses.has("44"),
  false,
  "server-only rooms must not be fabricated as local records",
);
assert.equal(statuses.get("33"), "unchecked", "not listed must not imply left");
assert.equal(
  parseProtocolInventory(fixture, "abc999"),
  null,
  "another account must not supply room status",
);
assert.equal(
  parseProtocolInventory(
    { ...fixture, rooms: [...fixture.rooms, fixture.rooms[0]] },
    hash,
  ),
  null,
);
assert.equal(
  parseProtocolInventory({ ...fixture, serverCount: 3 }, hash),
  null,
);
assert.equal(
  parseProtocolInventory({ ...fixture, probeComplete: true }, hash),
  null,
);
assert.equal(
  parseProtocolInventory({ ...fixture, observedAt: "not-a-date" }, hash),
  null,
);

for (const badRoom of [
  { chatId: "1", type: "DirectChat", listed: false, metadataStatus: "left" },
  {
    chatId: "1",
    type: "DirectChat",
    listed: false,
    metadataStatus: "metadata-available",
    statusCode: 403,
  },
  { chatId: "1", type: "DirectChat", listed: false, metadataStatus: "listed" },
]) {
  assert.equal(
    parseProtocolInventory(
      { ...fixture, serverCount: 0, rooms: [badRoom] },
      hash,
    ),
    null,
  );
}
const leftSnapshot = parseProtocolInventory(
  {
    ...fixture,
    serverCount: 0,
    rooms: [
      {
        chatId: "33",
        type: "MultiChat",
        listed: false,
        metadataStatus: "left",
        left: true,
        statusCode: 0,
      },
    ],
  },
  hash,
);
assert.ok(leftSnapshot);
assert.equal(
  summarizeProtocolInventory(leftSnapshot, ["33"]).statuses.get("33"),
  "left",
);

const partial = parseProtocolInventory(
  { ...fixture, listComplete: false, completedAt: null },
  hash,
);
assert.ok(partial);
assert.equal(
  summarizeProtocolInventory(partial, localIds).summary.localOnlyCount,
  null,
  "an incomplete list cannot establish that a room is absent",
);
const safe = parseProtocolInventory(
  {
    ...fixture,
    access_token: "synthetic-secret",
    rooms: fixture.rooms.map((r) => ({
      ...r,
      message: "synthetic-private-content",
    })),
  },
  hash,
);
assert.ok(safe);
assert.doesNotMatch(
  JSON.stringify(safe),
  /synthetic-secret|synthetic-private-content/,
);

const temporary = await mkdtemp(join(tmpdir(), "kakao-inventory-test-"));
try {
  const path = join(temporary, "protocol", `inventory-${hash}.json`);
  const missing = await readProtocolInventory(hash, localIds, temporary);
  assert.equal(missing.summary.state, "missing");
  assert.equal(missing.summary.serverCount, null);
  assert.equal(missing.summary.counts.unchecked, 4);
  await mkdir(join(temporary, "protocol"));
  await writeFile(path, JSON.stringify(fixture));
  assert.equal(
    (await readProtocolInventory(hash, localIds, temporary)).summary.state,
    "ready",
  );
  await writeFile(path, "{truncated");
  const broken = await readProtocolInventory(hash, localIds, temporary);
  assert.equal(broken.summary.state, "invalid");
  assert.equal(
    broken.summary.localCount,
    4,
    "bad saved metadata must not block local room use",
  );
  assert.equal(broken.summary.counts.unchecked, 4);
  await writeFile(path, JSON.stringify({ ...fixture, accountHash: "abc999" }));
  assert.equal(
    (await readProtocolInventory(hash, localIds, temporary)).summary.state,
    "invalid",
  );
  assert.equal(
    (await readProtocolInventory("../abc", localIds, temporary)).summary.state,
    "invalid",
  );
} finally {
  if (dirname(resolve(temporary)) !== resolve(tmpdir()))
    throw Error("Unexpected test directory");
  await rm(temporary, { recursive: true, force: true });
}
console.log(
  "PASS protocol inventory: account isolation, exact IDs, partial results, classification, secret stripping and damaged-file fallback",
);
