import { createHash } from "node:crypto";
import { Long } from "bson";
import { z } from "zod";
import { decimal, inspectionError } from "./inspection.mjs";
import {
  decodeProtocolImage,
  imageDescription,
  verifyImageLog,
} from "../../backend/src/kakao/protocol-media.ts";

const identifier = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  .refine(
    (value) =>
      /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n,
  );
export const deliveryRequestSchema = z
  .object({
    user: z.string().regex(/^[a-f0-9]{1,128}$/i),
    chatId: identifier.optional(),
    me: z.boolean().default(false),
    text: z.string().max(10000).default(""),
    image: z
      .string()
      .max(22 * 1024 * 1024)
      .optional(),
    dryRun: z.boolean().default(true),
    requestId: z.uuid().optional(),
  })
  .strict()
  .refine(
    (value) => Boolean(value.text.trim()) !== Boolean(value.image),
    "Send text or one image per request",
  )
  .refine((value) => value.me || Boolean(value.chatId), "Target required")
  .refine(
    (value) => value.dryRun || Boolean(value.requestId),
    "Request ID required",
  );
export function normalizeDelivery(input) {
  const parsed = deliveryRequestSchema.safeParse(input);
  if (!parsed.success) throw inspectionError("invalid_send_request");
  return {
    ...parsed.data,
    text: parsed.data.text.replace(/\r\n/g, "\n"),
    ...(parsed.data.image
      ? { photo: decodeProtocolImage(parsed.data.image) }
      : {}),
  };
}
export function resolveTarget(localRooms, request) {
  const matches = request.me
    ? localRooms.filter((room) => room.type === "MemoChat")
    : localRooms.filter((room) => room.chatId === request.chatId);
  if (
    matches.length !== 1 ||
    (request.me && request.chatId && request.chatId !== matches[0].chatId)
  )
    throw inspectionError("target_not_found");
  return {
    chatId: matches[0].chatId,
    title: matches[0].chatRoomTitle || "(알 수 없음)",
    type: matches[0].type,
  };
}
export function deliveryFingerprint(request, target) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        request.photo
          ? [request.user, target.chatId, "image", request.photo.sha256]
          : [request.user, target.chatId, request.text],
      ),
    )
    .digest("hex");
}
export function packetStatus(packet) {
  if (
    !Number.isInteger(packet?.statusCode) ||
    !packet?.body ||
    typeof packet.body !== "object" ||
    (packet.body.status !== undefined && !Number.isInteger(packet.body.status))
  )
    throw inspectionError("malformed_response");
  return packet.statusCode || packet.body.status || 0;
}
export function validateTarget(packet, target) {
  const code = packetStatus(packet),
    info = packet.body.chatInfo;
  if (code !== 0) throw inspectionError("target_unavailable");
  if (
    !info ||
    decimal(info.chatId) !== target.chatId ||
    info.type !== target.type
  )
    throw inspectionError("target_mismatch");
  if (info.left === true) throw inspectionError("target_left");
}
/** 인증 후에도 임의의 쓰기는 허용하지 않는다. 승인한 방·본문 또는 파일에 맞는 1회 전송만 통과시킨다.
 * 텍스트 WRITE와 이미지 SHIP/POST/원본 바이트, 해당 로그 확인 조회를 각각 검증한다. */
export function guardDeliveryPackets(
  Connection,
  { target, selfId, text, image, allowWrite = false, signal } = {},
) {
  const originalSend = Connection.prototype.sendPacket,
    originalTls = Connection.prototype.connectTls,
    originalSecure = Connection.prototype.connectSecure,
    originalRaw = Connection.prototype.writeRaw;
  const connections = new Set();
  const endpoints = new Map();
  let writes = 0,
    verificationLogId,
    ships = 0,
    posts = 0,
    ticket,
    uploadConnection,
    uploadOffset = 0,
    postAccepted = false;
  const close = () => {
    for (const connection of connections) connection.close();
  };
  for (const [name, original] of [
    ["connectTls", originalTls],
    ["connectSecure", originalSecure],
  ]) {
    if (original)
      Connection.prototype[name] = function (...args) {
        connections.add(this);
        endpoints.set(this, { host: args[0], port: args[1] });
        if (signal?.aborted)
          return Promise.reject(inspectionError("operation_cancelled"));
        return original.apply(this, args);
      };
  }
  Connection.prototype.sendPacket = function (method, body = {}) {
    connections.add(this);
    try {
      if (signal?.aborted) throw inspectionError("operation_cancelled");
      if (method === "WRITE") {
        if (
          image ||
          !allowWrite ||
          writes !== 0 ||
          decimal(body.chatId) !== target.chatId ||
          body.msg !== text ||
          body.type !== 1 ||
          body.extra !== "{}" ||
          body.threadId !== undefined ||
          body.scope !== 1
        )
          throw inspectionError("write_scope_exceeded");
        writes++;
      } else if (method === "SHIP") {
        if (!image) throw inspectionError("packet_not_permitted");
        if (
          !allowWrite ||
          !image ||
          ships !== 0 ||
          decimal(body.c) !== target.chatId ||
          body.t !== 2 ||
          decimal(body.s) !== String(image.size) ||
          body.cs !== image.sha1 ||
          body.e !== image.extension
        )
          throw inspectionError("write_scope_exceeded");
        ships++;
      } else if (method === "POST") {
        if (!image) throw inspectionError("packet_not_permitted");
        const endpoint = endpoints.get(this);
        if (
          !allowWrite ||
          !image ||
          ships !== 1 ||
          posts !== 0 ||
          !ticket ||
          endpoint?.host !== ticket.host ||
          endpoint?.port !== ticket.port ||
          body.k !== ticket.token ||
          decimal(body.c) !== target.chatId ||
          decimal(body.u) !== ticket.userId ||
          body.t !== 2 ||
          body.s !== image.size ||
          body.w !== image.width ||
          body.h !== image.height ||
          body.f !== image.filename
        )
          throw inspectionError("write_scope_exceeded");
        posts++;
        uploadConnection = this;
        return Promise.resolve(originalSend.call(this, method, body)).then(
          (packet) => {
            const code = packetStatus(packet);
            if (code !== 0)
              throw Object.assign(inspectionError("image_post_rejected"), {
                statusCode: code,
              });
            const offset = packet.body.o ?? 0;
            if (
              !Number.isSafeInteger(offset) ||
              offset < 0 ||
              offset > image.size
            )
              throw inspectionError("invalid_upload_offset");
            uploadOffset = offset;
            postAccepted = true;
            return packet;
          },
        );
      } else if (method === "CHATINFO") {
        if (![target.chatId, selfId].includes(decimal(body.chatId)))
          throw inspectionError("packet_not_permitted");
      } else if (method === "MCHATLOGS") {
        if (
          !verificationLogId ||
          (image ? posts : writes) !== 1 ||
          body.chatIds?.length !== 1 ||
          body.sinces?.length !== 1 ||
          decimal(body.chatIds[0]) !== target.chatId ||
          decimal(body.sinces[0]) !==
            (BigInt(verificationLogId) - 1n).toString()
        )
          throw inspectionError("packet_not_permitted");
      } else if (!["GETCONF", "CHECKIN", "LOGINLIST", "PING"].includes(method))
        throw inspectionError("packet_not_permitted");
      return originalSend.call(this, method, body);
    } catch (error) {
      return Promise.reject(error);
    }
  };
  if (originalRaw)
    Connection.prototype.writeRaw = function (data) {
      if (
        signal?.aborted ||
        !allowWrite ||
        !image ||
        !postAccepted ||
        this !== uploadConnection ||
        uploadOffset + data.length > image.size ||
        !Buffer.from(data).equals(
          image.bytes.subarray(uploadOffset, uploadOffset + data.length),
        )
      )
        return Promise.reject(inspectionError("write_scope_exceeded"));
      uploadOffset += data.length;
      return originalRaw.call(this, data);
    };
  signal?.addEventListener("abort", close, { once: true });
  return {
    get writeAttempts() {
      return image ? posts : writes;
    },
    verify(logId) {
      verificationLogId = logId;
    },
    ticket(value) {
      if (!image || ships !== 1 || ticket)
        throw inspectionError("write_scope_exceeded");
      ticket = value;
    },
    restore() {
      close();
      signal?.removeEventListener("abort", close);
      Connection.prototype.sendPacket = originalSend;
      if (originalTls) Connection.prototype.connectTls = originalTls;
      if (originalSecure) Connection.prototype.connectSecure = originalSecure;
      if (originalRaw) Connection.prototype.writeRaw = originalRaw;
    },
  };
}
const recordSchema = z
  .object({
    version: z.literal(1),
    requestId: z.uuid(),
    accountHash: z.string().regex(/^[a-f0-9]{1,128}$/i),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    chatId: identifier,
    state: z.enum([
      "prepared",
      "sending",
      "sent",
      "submitted",
      "uncertain",
      "rejected",
    ]),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    logId: identifier.optional(),
    sentAt: z.number().int().nonnegative().optional(),
    statusCode: z.number().int().optional(),
    media: z
      .object({
        mime: z.enum(["image/png", "image/jpeg"]),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        bytes: z.number().int().positive(),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .optional(),
    mediaVerifiedBy: z.enum(["download-sha256", "attachment-sha1"]).optional(),
  })
  .refine(
    (record) =>
      !["sent", "submitted"].includes(record.state) ||
      (Boolean(record.logId) && record.statusCode === 0),
  )
  .refine(
    (record) =>
      record.state !== "sent" ||
      !record.media ||
      Boolean(record.mediaVerifiedBy),
  );
export function parseDeliveryRecord(input) {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw inspectionError("invalid_delivery_record");
  return parsed.data;
}
export function publicReceipt(record, { replayed = false } = {}) {
  const safe = parseDeliveryRecord(record);
  return {
    transport: "protocol",
    requestId: safe.requestId,
    accountId: safe.accountHash,
    chatId: safe.chatId,
    status: safe.state === "sending" ? "uncertain" : safe.state,
    logId: safe.logId ?? null,
    sentAt: safe.sentAt ?? null,
    statusCode: safe.statusCode ?? null,
    verifiedBy: safe.state === "sent" ? "server-log" : null,
    replayed,
    updatedAt: safe.updatedAt,
    ...(safe.media
      ? { media: safe.media, mediaVerifiedBy: safe.mediaVerifiedBy ?? null }
      : {}),
  };
}
/** 전송 상태의 중심: 기존 요청 대조 → 대상 확인 → 영구 sending 기록 → 1회 발송 → 서버 로그 대조.
 * sending 이후의 연결 유실은 uncertain이며 자동 재전송하지 않는다. sent는 상대방 읽음이 아닌 저장 확인이다. */
export async function performDelivery({
  request,
  target,
  session,
  userId,
  journal,
  boundary,
  sendImage,
  verifyPhoto = verifyImageLog,
}) {
  const fingerprint = deliveryFingerprint(request, target);
  let record;
  if (!request.dryRun) {
    record = await journal.load();
    if (record) {
      record = parseDeliveryRecord(record);
      if (
        record.accountHash !== request.user ||
        record.requestId !== request.requestId ||
        record.chatId !== target.chatId ||
        record.fingerprint !== fingerprint
      )
        throw inspectionError("request_id_conflict");
      if (record.state !== "prepared")
        return publicReceipt(record, { replayed: true });
    }
  }
  if (!request.dryRun && request.photo && typeof sendImage !== "function")
    throw inspectionError("image_upload_unavailable");
  validateTarget(
    await session.getChannelInfo(Long.fromString(target.chatId)),
    target,
  );
  if (request.dryRun)
    return {
      transport: "protocol",
      status: "dry-run",
      accountId: request.user,
      chatId: target.chatId,
      title: target.title,
      characters: request.text.length,
      requiresWindow: false,
      messagesSent: 0,
      checkedAt: new Date().toISOString(),
      ...(request.photo ? { media: imageDescription(request.photo) } : {}),
    };
  const stamp = new Date().toISOString();
  record ??= {
    version: 1,
    requestId: request.requestId,
    accountHash: request.user,
    fingerprint,
    chatId: target.chatId,
    state: "prepared",
    createdAt: stamp,
    updatedAt: stamp,
    ...(request.photo ? { media: imageDescription(request.photo) } : {}),
  };
  const save = async (state) => {
    record.state = state;
    record.updatedAt = new Date().toISOString();
    await journal.save(record);
  };
  await save("prepared");
  // Persist before WRITE. A crash at or after this point requires manual checking.
  await save("sending");
  let packet;
  try {
    packet = request.photo
      ? await sendImage({
          session,
          target,
          image: request.photo,
          userId,
          boundary,
        })
      : await session.sendMessage(Long.fromString(target.chatId), request.text);
  } catch {
    await save("uncertain");
    return publicReceipt(record);
  }
  let code;
  try {
    code = packetStatus(packet);
  } catch {
    await save("uncertain");
    return publicReceipt(record);
  }
  record.statusCode = code;
  // A synthetic connection-close response is not a server rejection.
  if (code === -1) {
    await save("uncertain");
    return publicReceipt(record);
  }
  if (code !== 0) {
    await save("rejected");
    return publicReceipt(record);
  }
  try {
    record.logId = decimal(packet.body.logId);
    if (
      record.logId === "0" ||
      (packet.body.chatId !== undefined &&
        decimal(packet.body.chatId) !== target.chatId)
    )
      throw inspectionError("invalid_receipt");
    const sentAt = Number(packet.body.sendAt);
    if (Number.isSafeInteger(sentAt) && sentAt >= 0) record.sentAt = sentAt;
  } catch {
    delete record.logId;
    await save("uncertain");
    return publicReceipt(record);
  }
  await save("submitted");
  try {
    boundary.verify(record.logId);
    const logs = await session.getChatLogs(
      [Long.fromString(target.chatId)],
      [Long.fromString(record.logId).subtract(Long.ONE)],
    );
    const candidates =
      packetStatus(logs) === 0 &&
      Array.isArray(logs.body.chatLogs) &&
      logs.body.chatLogs.filter((log) => {
        try {
          return (
            decimal(log.chatId) === target.chatId &&
            decimal(log.logId) === record.logId &&
            decimal(log.authorId) === userId &&
            Number(log.type) === (request.photo ? 2 : 1) &&
            (request.photo || log.message === request.text)
          );
        } catch {
          return false;
        }
      });
    let matched = false;
    if (Array.isArray(candidates))
      for (const log of candidates) {
        if (request.photo) {
          const verified = await verifyPhoto(log, request.photo);
          if (verified) {
            record.mediaVerifiedBy = verified;
            matched = true;
            break;
          }
        } else {
          matched = true;
          break;
        }
      }
    if (matched) await save("sent");
  } catch {
    /* The acknowledgement is already durable; never send again here. */
  }
  return publicReceipt(record);
}
