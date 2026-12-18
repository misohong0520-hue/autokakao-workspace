// 업로드 원본 검증과 서버 이미지 대조를 공유해 웹 전송과 브리핑에 같은 검증 기준을 적용한다.
import { createHash } from "node:crypto";

export const MAX_PROTOCOL_IMAGE_BYTES = 16 * 1024 * 1024;
export interface ProtocolImage {
  bytes: Buffer;
  mime: "image/png" | "image/jpeg";
  extension: "png" | "jpg";
  filename: string;
  width: number;
  height: number;
  size: number;
  sha256: string;
  sha1: string;
}
function invalid(code = "invalid_image"): never {
  throw Object.assign(new Error(code), { code });
}
/** base64 표기, PNG/JPEG 헤더·치수·크기를 확인하고 전송 및 파일 대조용 해시를 만든다. */
export function decodeProtocolImage(data: string): ProtocolImage {
  const match = /^data:image\/(png|jpeg);base64,([a-zA-Z0-9+/=\r\n]+)$/.exec(
    data,
  );
  if (!match) return invalid();
  const encoded = match[2].replace(/[\r\n]/g, "");
  if (encoded.length > Math.ceil(MAX_PROTOCOL_IMAGE_BYTES / 3) * 4)
    return invalid("image_too_large");
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.toString("base64") !== encoded) return invalid();
  if (bytes.length > MAX_PROTOCOL_IMAGE_BYTES)
    return invalid("image_too_large");
  let width = 0,
    height = 0;
  if (match[1] === "png") {
    if (
      bytes.length < 45 ||
      bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      bytes.readUInt32BE(8) !== 13 ||
      bytes.toString("ascii", 12, 16) !== "IHDR" ||
      bytes.toString("ascii", bytes.length - 8, bytes.length - 4) !== "IEND"
    )
      return invalid();
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
  } else {
    if (
      bytes.length < 12 ||
      bytes.subarray(0, 2).toString("hex") !== "ffd8" ||
      bytes.subarray(-2).toString("hex") !== "ffd9"
    )
      return invalid();
    let cursor = 2;
    while (cursor + 4 <= bytes.length) {
      if (bytes[cursor++] !== 0xff) return invalid();
      while (bytes[cursor] === 0xff) cursor++;
      const marker = bytes[cursor++];
      if (marker === 0xda || marker === 0xd9) break;
      if (cursor + 2 > bytes.length) return invalid();
      const size = bytes.readUInt16BE(cursor);
      if (size < 2 || cursor + size > bytes.length) return invalid();
      if (
        [
          0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd,
          0xce, 0xcf,
        ].includes(marker)
      ) {
        if (size < 7) return invalid();
        height = bytes.readUInt16BE(cursor + 3);
        width = bytes.readUInt16BE(cursor + 5);
        break;
      }
      cursor += size;
    }
  }
  if (
    !width ||
    !height ||
    width > 16000 ||
    height > 16000 ||
    width * height > 80000000
  )
    return invalid();
  const extension = match[1] === "png" ? "png" : "jpg";
  return {
    bytes,
    mime: match[1] === "png" ? "image/png" : "image/jpeg",
    extension,
    filename: `image.${extension}`,
    width,
    height,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    sha1: createHash("sha1").update(bytes).digest("hex").toUpperCase(),
  };
}
export function imageDescription(image: ProtocolImage) {
  return {
    mime: image.mime,
    width: image.width,
    height: image.height,
    bytes: image.size,
    sha256: image.sha256,
  };
}
function attachment(
  log: Record<string, unknown>,
): Record<string, unknown> | null {
  for (const source of [log.attachment, log.attachement, log.extra]) {
    try {
      const value = typeof source === "string" ? JSON.parse(source) : source;
      if (value && typeof value === "object" && !Array.isArray(value))
        return value as Record<string, unknown>;
    } catch {
      /* No raw attachment data or private CDN URL enters a log. */
    }
  }
  return null;
}
function allowedImageURL(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443") ||
    !(url.hostname === "kakaocdn.net" || url.hostname.endsWith(".kakaocdn.net"))
  )
    return null;
  return url;
}
// 카카오 CDN 원본의 SHA-256이 최우선이며, 내려받은 파일이 다르면 검증 실패다.
// 다운로드를 완료하지 못했을 때만 첨부 SHA-1과 크기를 보조 증거로 사용한다.
export async function verifyImageLog(
  log: Record<string, unknown>,
  image: ProtocolImage,
  fetchImpl: typeof fetch = fetch,
): Promise<"download-sha256" | "attachment-sha1" | null> {
  const meta = attachment(log);
  if (
    !meta ||
    (meta.w !== undefined && Number(meta.w) !== image.width) ||
    (meta.h !== undefined && Number(meta.h) !== image.height)
  )
    return null;
  if (typeof meta.url === "string") {
    try {
      let url = allowedImageURL(meta.url);
      for (let redirects = 0; url && redirects < 4; redirects++) {
        const response = await fetchImpl(url, {
          redirect: "manual",
          signal: AbortSignal.timeout(15000),
          credentials: "omit",
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          await response.body?.cancel();
          const next = response.headers.get("location");
          url = next ? allowedImageURL(new URL(next, url).href) : null;
          continue;
        }
        if (
          !response.ok ||
          !response.body ||
          !/^image\//i.test(response.headers.get("content-type") ?? "")
        ) {
          await response.body?.cancel();
          break;
        }
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of response.body) {
          size += chunk.byteLength;
          if (size > MAX_PROTOCOL_IMAGE_BYTES) {
            await response.body.cancel().catch(() => {});
            throw Error("oversize");
          }
          chunks.push(chunk);
        }
        const hash = createHash("sha256")
          .update(Buffer.concat(chunks))
          .digest("hex");
        if (size === image.size && hash === image.sha256)
          return "download-sha256";
        return null;
      }
    } catch {
      /* A failed verification download must never cause another send. */
    }
  }
  return typeof meta.cs === "string" &&
    meta.cs.toUpperCase() === image.sha1 &&
    Number(meta.s) === image.size
    ? "attachment-sha1"
    : null;
}
