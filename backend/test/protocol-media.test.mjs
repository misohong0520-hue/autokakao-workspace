import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Long } from "bson";
import {
  decodeProtocolImage,
  verifyImageLog,
} from "../src/kakao/protocol-media.ts";
import {
  normalizeDelivery,
  guardDeliveryPackets,
  performDelivery,
} from "../../scripts/protocol/delivery.mjs";
import { uploadPhoto } from "../../scripts/protocol/image-upload.mjs";

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5ZkAAAAASUVORK5CYII=";
const image = decodeProtocolImage(png);
const target = {
  chatId: "9007199254740993",
  type: "DirectChat",
  title: "synthetic",
};
const ok = (body) => ({ statusCode: 0, body });
const request = () =>
  normalizeDelivery({
    user: "aabb",
    chatId: target.chatId,
    image: png,
    dryRun: false,
    requestId: randomUUID(),
  });

test("PNG/JPEG validation rejects malformed, oversized dimensions and mixed text/image requests", () => {
  assert.equal(image.width, 1);
  assert.equal(image.height, 1);
  assert.equal(image.sha1.length, 40);
  assert.equal(image.sha256.length, 64);
  const wide = Buffer.from(image.bytes);
  wide.writeUInt32BE(16001, 16);
  for (const data of [
    "data:image/gif;base64,AAAA",
    png.slice(0, -1),
    `data:image/png;base64,${wide.toString("base64")}`,
    "data:image/jpeg;base64,/9j/////////////2Q==",
  ])
    assert.throws(() => decodeProtocolImage(data), { code: "invalid_image" });
  assert.throws(
    () =>
      normalizeDelivery({ user: "aabb", chatId: target.chatId, image: png, text: "caption" }),
    { code: "invalid_send_request" },
  );
});

function guarded({ allowWrite = true, status = 0, offset = 0 } = {}) {
  let rawBytes = 0,
    packets = 0;
  class Connection {
    async connectSecure() {}
    async sendPacket(method) {
      packets++;
      return {
        statusCode: status,
        body: method === "POST" ? { o: offset } : {},
      };
    }
    async writeRaw(bytes) {
      rawBytes += bytes.length;
    }
    close() {}
  }
  const boundary = guardDeliveryPackets(Connection, {
    target,
    selfId: "13",
    image,
    text: "",
    allowWrite,
  });
  const ship = {
    c: Long.fromString(target.chatId),
    t: 2,
    s: Long.fromNumber(image.size),
    cs: image.sha1,
    e: image.extension,
  };
  const post = {
    c: Long.fromString(target.chatId),
    u: Long.fromString("12345"),
    t: 2,
    s: image.size,
    k: "synthetic-ticket",
    f: image.filename,
    w: 1,
    h: 1,
    mid: Long.ONE,
    ns: true,
  };
  const ticket = () =>
    boundary.ticket({
      host: "upload.synthetic",
      port: 443,
      token: post.k,
      userId: "12345",
    });
  return {
    Connection,
    boundary,
    ship,
    post,
    ticket,
    get rawBytes() {
      return rawBytes;
    },
    get packets() {
      return packets;
    },
  };
}
test("image packet boundary binds one ticket, account, room, endpoint and exact file bytes", async () => {
  const f = guarded();
  try {
    const main = new f.Connection(),
      upload = new f.Connection();
    await assert.rejects(main.sendPacket("POST", f.post));
    await assert.rejects(main.writeRaw(image.bytes));
    await assert.rejects(main.sendPacket("SHIP", { ...f.ship, c: Long.ONE }));
    await main.sendPacket("SHIP", f.ship);
    f.ticket();
    await assert.rejects(main.sendPacket("SHIP", f.ship));
    await upload.connectSecure("wrong.synthetic", 443);
    await assert.rejects(upload.sendPacket("POST", f.post));
    await upload.connectSecure("upload.synthetic", 443);
    await assert.rejects(upload.sendPacket("POST", { ...f.post, u: Long.ONE }));
    await upload.sendPacket("POST", f.post);
    await assert.rejects(upload.sendPacket("POST", f.post));
    await assert.rejects(upload.writeRaw(Buffer.alloc(image.size)));
    await upload.writeRaw(image.bytes);
    await assert.rejects(upload.writeRaw(image.bytes));
    assert.equal(f.rawBytes, image.size);
    assert.equal(f.boundary.writeAttempts, 1);
    assert.equal(f.packets, 2);
  } finally {
    f.boundary.restore();
  }
});
test("dry-run, rejected POST and invalid upload offset cannot stream bytes", async () => {
  const dry = guarded({ allowWrite: false });
  try {
    await assert.rejects(new dry.Connection().sendPacket("SHIP", dry.ship));
    await assert.rejects(new dry.Connection().writeRaw(image.bytes));
    assert.equal(dry.packets, 0);
  } finally {
    dry.boundary.restore();
  }
  for (const options of [
    { status: -401 },
    { offset: -1 },
    { offset: image.size + 1 },
    { offset: 0.5 },
  ]) {
    const f = guarded(options);
    try {
      const c = new f.Connection();
      await c.sendPacket("SHIP", f.ship);
      f.ticket();
      await c.connectSecure("upload.synthetic", 443);
      await assert.rejects(c.sendPacket("POST", f.post));
      await assert.rejects(c.writeRaw(image.bytes));
      assert.equal(f.rawBytes, 0);
    } finally {
      f.boundary.restore();
    }
  }
});
test("uploader requires COMPLETE chatlog and preserves server rejection", async () => {
  const args = {
    target,
    image,
    userId: "12345",
    boundary: { ticket() {} },
    session: {
      shipMedia: async () => ok({ k: "ticket", vh: "synthetic", p: 443 }),
    },
  };
  await assert.rejects(
    uploadPhoto({
      ...args,
      upload: async () => ({ postStatusCode: 0, completePacket: null }),
    }),
    { code: "image_completion_missing" },
  );
  assert.equal(
    (
      await uploadPhoto({
        ...args,
        upload: async () => {
          throw Object.assign(Error(), {
            code: "image_post_rejected",
            statusCode: -401,
          });
        },
      })
    ).statusCode,
    -401,
  );
  const result = await uploadPhoto({
    ...args,
    upload: async () => ({
      postStatusCode: 0,
      completePacket: ok({
        chatLog: { chatId: target.chatId, logId: "99", sendAt: 100 },
      }),
    }),
  });
  assert.equal(result.body.logId, "99");
});
test("image verifier downloads only Kakao CDN and compares file bytes or attachment checksum", async () => {
  let downloads = 0;
  const fetchImage = async () => {
    downloads++;
    return new Response(image.bytes, {
      headers: { "content-type": "image/png" },
    });
  };
  const log = {
    attachment: JSON.stringify({
      w: 1,
      h: 1,
      url: "https://talk.kakaocdn.net/synthetic.png",
    }),
  };
  assert.equal(await verifyImageLog(log, image, fetchImage), "download-sha256");
  assert.equal(downloads, 1);
  assert.equal(
    await verifyImageLog(
      { attachment: { url: "https://foreign.example/image.png" } },
      image,
      fetchImage,
    ),
    null,
  );
  assert.equal(downloads, 1);
  assert.equal(
    await verifyImageLog(
      log,
      image,
      async () =>
        new Response("wrong", { headers: { "content-type": "image/png" } }),
    ),
    null,
  );
  assert.equal(
    await verifyImageLog(
      { attachement: { w: 1, h: 1, s: image.size, cs: image.sha1 } },
      image,
    ),
    "attachment-sha1",
  );
  assert.equal(
    await verifyImageLog(
      { attachment: { w: 2, s: image.size, cs: image.sha1 } },
      image,
    ),
    null,
  );
  assert.equal(
    await verifyImageLog(
      {
        attachment: {
          url: "https://talk.kakaocdn.net/synthetic.png",
          cs: image.sha1,
          s: image.size,
        },
      },
      image,
      async () =>
        new Response("wrong", { headers: { "content-type": "image/png" } }),
    ),
    null,
  );
  assert.equal(
    await verifyImageLog(
      log,
      image,
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://foreign.example/image.png" },
        }),
    ),
    null,
  );
});
test("image send verifies exact photo log; interrupted and replayed requests never upload again", async () => {
  for (const outcome of ["success", "timeout", "wrong-log", "rejected"]) {
    const req = request();
    let saved,
      uploads = 0;
    const options = {
      request: req,
      target,
      userId: "12345",
      boundary: { verify() {} },
      journal: {
        async load() {
          return saved;
        },
        async save(value) {
          saved = structuredClone(value);
        },
      },
      session: {
        async getChannelInfo() {
          return ok({ chatInfo: { chatId: target.chatId, type: target.type } });
        },
        async getChatLogs() {
          return ok({
            chatLogs: [
              {
                chatId: target.chatId,
                logId: "99",
                authorId: outcome === "wrong-log" ? "54321" : "12345",
                type: 2,
                attachment: { w: 1, h: 1, s: image.size, cs: image.sha1 },
              },
            ],
          });
        },
      },
      async sendImage() {
        uploads++;
        if (outcome === "timeout") throw Error("synthetic timeout");
        return outcome === "rejected"
          ? { statusCode: -401, body: {} }
          : ok({ chatId: target.chatId, logId: "99", sendAt: 100 });
      },
    };
    const receipt = await performDelivery(options);
    assert.equal(
      receipt.status,
      {
        success: "sent",
        timeout: "uncertain",
        "wrong-log": "submitted",
        rejected: "rejected",
      }[outcome],
    );
    assert.equal(receipt.media.sha256, image.sha256);
    if (outcome === "success")
      assert.equal(receipt.mediaVerifiedBy, "attachment-sha1");
    assert.equal((await performDelivery(options)).replayed, true);
    assert.equal(uploads, 1);
    assert.ok(!JSON.stringify(saved).includes(png));
    assert.ok(!JSON.stringify(saved).includes("kakaocdn"));
  }
});
