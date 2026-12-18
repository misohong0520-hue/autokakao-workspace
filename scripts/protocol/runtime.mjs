import { spawn } from "node:child_process";
import { readFile, writeFile, rename, rm, mkdir } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectionError } from "./inspection.mjs";
export { protocolPaths } from "../../backend/src/kakao/protocol-paths.ts";
import { protocolPaths } from "../../backend/src/kakao/protocol-paths.ts";

// 같은 폴더의 임시 파일을 완성한 뒤 이름을 바꿔 중단 시 반쯤 기록된 JSON이 남는 것을 줄인다.
export async function atomic(file, text) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, text, { mode: 0o600, flag: "wx" });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}
export function cleanCredentials(value) {
  if (
    !value ||
    typeof value.access_token !== "string" ||
    !value.access_token ||
    typeof value.refresh_token !== "string" ||
    !/^[1-9][0-9]*$/.test(value.user_id ?? "") ||
    !/^[a-f0-9-]{32,128}$/i.test(value.device_uuid ?? "") ||
    value.device_type !== "tablet"
  )
    throw inspectionError("invalid_saved_session");
  return {
    access_token: value.access_token,
    refresh_token: value.refresh_token,
    user_id: value.user_id,
    device_uuid: value.device_uuid,
    device_type: "tablet",
  };
}
export function crypt(action, value) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        fileURLToPath(new URL("./session-dpapi.ps1", import.meta.url)),
        "-Mode",
        action,
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    const timer = setTimeout(() => child.kill(), 15000);
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (part) => {
      output += part;
    });
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.once("error", () => reject(inspectionError("session_crypto_failed")));
    child.once("close", (code) => {
      clearTimeout(timer);
      code === 0
        ? resolve(output.replace(/^\uFEFF/, "").trim())
        : reject(inspectionError("session_crypto_failed"));
    });
    child.stdin.end(value);
  });
}
export async function readCredentials(accountHash) {
  let opaque;
  try {
    opaque = await readFile(protocolPaths(accountHash).vault, "utf8");
  } catch {
    throw inspectionError("login_required");
  }
  let saved;
  try {
    saved = JSON.parse(await crypt("Unprotect", opaque));
  } catch {
    throw inspectionError("login_required");
  }
  if (saved.version !== 1 || saved.accountHash !== accountHash)
    throw inspectionError("saved_account_mismatch");
  return cleanCredentials(saved.credentials);
}
// 비밀번호가 아닌 세션 토큰을 Windows DPAPI CurrentUser로 암호화해 같은 사용자 계정에서 재사용한다.
export async function saveCredentials(accountHash, credentials) {
  const opaque = await crypt(
    "Protect",
    JSON.stringify({
      version: 1,
      accountHash,
      credentials: cleanCredentials(credentials),
    }),
  );
  await atomic(protocolPaths(accountHash).vault, opaque);
}
// 웹 worker와 조사 CLI가 공유하는 Windows 이름 있는 뮤텍스다. DB 브리핑 잠금과 역할이 다르다.
export async function acquireProtocolLock(scope, { onLost = () => {} } = {}) {
  const name =
    "Global\\TTJ-KakaoProtocol-" +
    createHash("sha256").update(resolve(scope).toLowerCase()).digest("hex");
  const child = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      fileURLToPath(new URL("./session-lock.ps1", import.meta.url)),
      "-Name",
      name,
    ],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
  );
  child.stderr.resume();
  child.stdin.on("error", () => {});
  let held = false,
    releasing = false;
  const closed = new Promise((resolve) => child.once("close", resolve));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(inspectionError("protocol_lock_timeout"));
    }, 10000);
    child.stdout.setEncoding("utf8");
    let response = "";
    child.stdout.on("data", (part) => {
      response += part;
      if (!held && response.includes("locked\n")) {
        held = true;
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("error", () => {
      clearTimeout(timer);
      reject(inspectionError("protocol_lock_failed"));
    });
    child.once("close", () => {
      clearTimeout(timer);
      if (!held) reject(inspectionError("protocol_busy"));
      else if (!releasing) onLost();
    });
  });
  return {
    async release() {
      releasing = true;
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 5000);
      try {
        await closed;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
