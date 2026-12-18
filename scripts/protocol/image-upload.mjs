import { Long } from "bson";
import { uploadMediaToLoco } from "../../backend/vendor/agent-messenger/src/platforms/kakaotalk/protocol/media-uploader.js";
import { packetStatus } from "./delivery.mjs";
import { inspectionError } from "./inspection.mjs";

/** 사진 한 장은 SHIP 티켓 → POST/파일 전송 → COMPLETE로 메시지가 등록된다.
 * 등록 후 WRITE를 한 번 더 보내면 중복 메시지가 되므로 COMPLETE의 로그 ID만 검증 흐름에 전달한다. */
export async function uploadPhoto({
  session,
  target,
  image,
  userId,
  boundary,
  upload = uploadMediaToLoco,
}) {
  const ship = await session.shipMedia(
    Long.fromString(target.chatId),
    2,
    image.size,
    image.sha1,
    image.extension,
  );
  const code = packetStatus(ship);
  if (code !== 0) return { statusCode: code, body: {} };
  const { k, vh, p } = ship.body;
  if (
    typeof k !== "string" ||
    !k ||
    typeof vh !== "string" ||
    !vh ||
    !Number.isInteger(p) ||
    p < 1 ||
    p > 65535
  )
    throw inspectionError("invalid_upload_ticket");
  boundary.ticket({ token: k, host: vh, port: p, userId });
  let result;
  try {
    result = await upload({
      shipToken: k,
      shipHost: vh,
      shipPort: p,
      chatId: Long.fromString(target.chatId),
      msgType: 2,
      userId,
      filename: image.filename,
      data: image.bytes,
      width: image.width,
      height: image.height,
      deviceType: "tablet",
    });
  } catch (error) {
    if (
      error?.code === "image_post_rejected" &&
      Number.isInteger(error.statusCode)
    )
      return { statusCode: error.statusCode, body: {} };
    throw error;
  }
  if (result.postStatusCode !== 0)
    return { statusCode: result.postStatusCode, body: {} };
  if (!result.completePacket) throw inspectionError("image_completion_missing");
  const completeCode = packetStatus(result.completePacket);
  if (completeCode !== 0) return { statusCode: completeCode, body: {} };
  const chatLog = result.completePacket.body.chatLog;
  if (!chatLog || typeof chatLog !== "object")
    throw inspectionError("image_completion_missing");
  return {
    statusCode: 0,
    body: {
      chatId: chatLog.chatId,
      logId: chatLog.logId,
      sendAt: chatLog.sendAt,
    },
  };
}
