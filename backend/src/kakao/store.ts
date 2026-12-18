/** 로컬 조회 흐름: 계정 확인 → 키 확보 → EDB와 WAL 복호화 → 읽기 전용 SQLite 조회.
 * 원본 카카오톡 DB는 수정하지 않으며 키와 복호화 파일 경로는 웹 API에 직접 노출하지 않는다. */
import {
  readFile,
  writeFile,
  readdir,
  stat,
  mkdir,
  rename,
  rm,
  open,
} from "node:fs/promises";
import { join, basename } from "node:path";
import { tmpdir } from "node:os";
import { createDecipheriv, createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { native, type NativeState } from "./native";

export const dataRoot = join(
  process.env.LOCALAPPDATA ?? "",
  "Kakao",
  "KakaoTalk",
);
export const usersRoot = join(dataRoot, "users");
// Compatible with the original cache, but never returned through the web API.
const stateRoot =
  process.env.TTJ_KAKAO_STATE_DIR ??
  join(process.env.USERPROFILE ?? "", ".ttj-kakao");
const keyFile = join(stateRoot, "keys.tsv"),
  hotFile = join(stateRoot, "hotregions.txt");
const decryptRoot = join(tmpdir(), "ttj-kakao-node-dec");
export type Row = Record<string, string | null>;
export interface Account {
  hash: string;
  dir: string;
  db: string;
  dbSizeMB: number;
  lastActive: Date;
  loginIds: string[];
  lastLoginId: string | null;
}
interface Key {
  path: string;
  reserve: number;
  key: string;
}
const normalize = (path: string) => path.toLowerCase();
export async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
export async function keys() {
  const map = new Map<string, Key>();
  try {
    for (const line of (await readFile(keyFile, "utf8"))
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)) {
      const [path, reserve, key] = line.split("\t");
      if (path && /^[a-f0-9]{64}$/i.test(key ?? ""))
        map.set(normalize(path), { path, reserve: Number(reserve), key });
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  return map;
}
async function atomic(path: string, text: string) {
  await mkdir(stateRoot, { recursive: true });
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, text, { mode: 0o600 });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}
export async function accounts(): Promise<Account[]> {
  if (!(await exists(usersRoot))) return [];
  let loginIds: string[] = [],
    lastLoginId: string | null = null;
  try {
    loginIds = (await readFile(join(usersRoot, "login_list.dat"), "utf8"))
      .split("|")
      .filter((s) => /^\d{6,}$/.test(s));
  } catch {}
  try {
    lastLoginId =
      (await readFile(join(usersRoot, "last_pc_login.dat")))
        .toString("latin1")
        .replace(/[^\x20-\x7e]/g, " ")
        .match(/\d{9,}/)?.[0] ?? null;
  } catch {}
  const out: Account[] = [];
  for (const entry of await readdir(usersRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(usersRoot, entry.name),
      db = join(dir, "TalkUserDB.edb");
    if (!(await exists(db))) continue;
    const info = await stat(db);
    let lastActive = info.mtime;
    try {
      const wal = await stat(db + "-wal");
      if (wal.mtime > lastActive) lastActive = wal.mtime;
    } catch {}
    out.push({
      hash: entry.name,
      dir,
      db,
      dbSizeMB: Math.round(info.size / 1048576),
      lastActive,
      loginIds,
      lastLoginId,
    });
  }
  return out.sort((a, b) => b.lastActive.getTime() - a.lastActive.getTime());
}
export async function account(user?: string) {
  const list = await accounts();
  const found = user
    ? list.find((a) => a.hash === user || a.hash.startsWith(user))
    : list[0];
  if (!found)
    throw new Error(
      user
        ? "No account directory matches --user."
        : "No KakaoTalk account found.",
    );
  return found;
}
export async function appPath() {
  const candidates = [
    process.env["ProgramFiles(x86)"],
    process.env.ProgramFiles,
  ]
    .filter(Boolean)
    .map((p) => join(p!, "Kakao", "KakaoTalk", "KakaoTalk.exe"));
  for (const p of candidates) if (await exists(p)) return p;
  return candidates[0] ?? "";
}
export async function state() {
  return native<NativeState>({ op: "state", appPath: await appPath() });
}
async function stores(a: Account) {
  const paths = (await exists(a.db)) ? [a.db] : [];
  const dir = join(a.dir, "chat_data");
  if (await exists(dir))
    for (const f of await readdir(dir))
      if (f.endsWith(".edb")) paths.push(join(dir, f));
  return paths;
}
// 페이지의 암호문·IV 후보로 C# 메모리 스캐너가 키를 검증한다. 찾은 키와 위치는 다음 조회에 재사용한다.
export async function scan(a: Account, only?: string[], deep = false) {
  const current = await state();
  if (!current.pids.length)
    throw new Error("KakaoTalk is not running. Start and sign in first.");
  const files = only ?? (await stores(a));
  if (!files.length)
    return {
      scanned: 0,
      recoveredThisRun: 0,
      cachedTotal: (await keys()).size,
    };
  const ct = Buffer.alloc(files.length * 16),
    iv80 = Buffer.alloc(files.length * 16),
    iv48 = Buffer.alloc(files.length * 16);
  for (const [i, file] of files.entries()) {
    const handle = await open(file, "r");
    try {
      const page = Buffer.alloc(4096);
      const r = await handle.read(page, 0, 4096, 0);
      if (r.bytesRead < 4096)
        throw new Error("Encrypted store page is incomplete.");
      page.copy(ct, i * 16, 16, 32);
      page.copy(iv80, i * 16, 4096 - 80, 4096 - 64);
      page.copy(iv48, i * 16, 4096 - 48, 4096 - 32);
    } finally {
      await handle.close();
    }
  }
  let hot: number[] = [];
  try {
    hot = (await readFile(hotFile, "utf8"))
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .filter(Boolean)
      .map(Number)
      .filter(Number.isSafeInteger);
  } catch {}
  const response = await native<{ result: string }>({
    op: "scan",
    pid: current.pids[0],
    ct: ct.toString("base64"),
    iv80: iv80.toString("base64"),
    iv48: iv48.toString("base64"),
    count: files.length,
    step: deep ? 1 : 8,
    hot,
  });
  if (response.result.startsWith("ERR"))
    throw new Error(
      "KakaoTalk memory read failed. Run in the same Windows user/privilege context.",
    );
  const map = await keys();
  let recovered = 0;
  for (const line of response.result.trim().split("\n")) {
    const [index, reserve, key, at] = line.trim().split("\t");
    if (key === "-" || !key) continue;
    const path = files[Number(index)];
    if (!path || !/^[a-f0-9]{64}$/i.test(key))
      throw new Error("Invalid native key scan result.");
    map.set(normalize(path), { path, reserve: Number(reserve), key });
    recovered++;
    if (Number(at) > 0) hot.push(Number(at));
  }
  await atomic(
    keyFile,
    [...map.values()]
      .map((k) => `${k.path}\t${k.reserve}\t${k.key}`)
      .join("\r\n") + "\r\n",
  );
  if (hot.length)
    await atomic(hotFile, [...new Set(hot)].slice(-32).join("\r\n") + "\r\n");
  return {
    scanned: files.length,
    recoveredThisRun: recovered,
    cachedTotal: map.size,
  };
}
export async function ensure(a: Account, paths: string[]) {
  const map = await keys(),
    missing = paths.filter((p) => !map.has(normalize(p)));
  if (missing.length) await scan(a, missing);
}
// 첫 페이지의 SQLite 헤더를 복원하고, DB별 reserve 영역의 IV로 AES-256-CBC 페이지를 복호화한다.
export function decryptPage(
  raw: Buffer,
  offset: number,
  first: boolean,
  key: Buffer,
  reserve = 80,
  size = 4096,
) {
  const ivOffset = size - reserve,
    start = first ? 16 : 0;
  const decipher = createDecipheriv(
    "aes-256-cbc",
    key,
    raw.subarray(offset + ivOffset, offset + ivOffset + 16),
  );
  decipher.setAutoPadding(false);
  const clear = Buffer.concat([
    decipher.update(raw.subarray(offset + start, offset + ivOffset)),
    decipher.final(),
  ]);
  const page = Buffer.alloc(size);
  if (first) Buffer.from("SQLite format 3\0", "ascii").copy(page);
  clear.copy(page, start);
  raw.copy(page, ivOffset, offset + ivOffset, offset + size);
  return page;
}
// 본문 DB만 읽으면 최신 대화가 빠질 수 있어 WAL의 유효한 프레임으로 페이지를 덮어쓴다.
// DB·WAL 변경 시각/크기와 키를 캐시 이름에 반영해 오래된 복호화 사본을 구분한다.
export async function decrypt(file: string, k: Key) {
  const info = await stat(file),
    walPath = file + "-wal";
  let walInfo;
  try {
    walInfo = await stat(walPath);
  } catch {}
  const tag = [
    file,
    info.mtimeMs,
    info.size,
    walInfo?.mtimeMs,
    walInfo?.size,
  ].join("|");
  await mkdir(decryptRoot, { recursive: true });
  const target = join(
    decryptRoot,
    createHash("sha256").update(tag).update(k.key).digest("hex") + ".sqlite",
  );
  if (await exists(target)) return target;
  const raw = await readFile(file),
    key = Buffer.from(k.key, "hex"),
    pages = new Map<number, Buffer>();
  let max = Math.floor(raw.length / 4096);
  for (let p = 0; p < max; p++)
    pages.set(p + 1, decryptPage(raw, p * 4096, p === 0, key, k.reserve));
  if (walInfo) {
    const wal = await readFile(walPath);
    if (
      wal.length >= 32 &&
      [0x377f0682, 0x377f0683].includes(wal.readUInt32BE(0)) &&
      wal.readUInt32BE(8) === 4096
    ) {
      const salt = wal.subarray(16, 24);
      for (let offset = 32; offset + 4120 <= wal.length; offset += 4120) {
        const pn = wal.readUInt32BE(offset);
        if (pn < 1 || !salt.equals(wal.subarray(offset + 8, offset + 16)))
          continue;
        pages.set(pn, decryptPage(wal, offset + 24, pn === 1, key, k.reserve));
        max = Math.max(max, pn);
      }
    }
  }
  const temp = target + "." + randomUUID() + ".tmp";
  const handle = await open(temp, "wx");
  try {
    for (let p = 1; p <= max; p++)
      await handle.write(pages.get(p) ?? Buffer.alloc(4096));
  } finally {
    await handle.close();
    key.fill(0);
  }
  try {
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
  return target;
}
// 64비트 ID는 BigInt로 읽어 문자열로 반환한다. Number로 바꾸면 방·로그 ID가 달라질 수 있다.
// 파일 열기와 PRAGMA 양쪽에서 읽기 전용을 적용한다.
export function query(
  file: string,
  sql: string,
  ...params: (string | number)[]
): Row[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("PRAGMA query_only=ON");
    const statement = db.prepare(sql);
    statement.setReadBigInts(true);
    return statement
      .all(...params)
      .map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([k, v]) => [
            k,
            v == null ? null : String(v),
          ]),
        ),
      );
  } finally {
    db.close();
  }
}
/** 필요한 DB 하나를 준비한다. 캐시 키가 없을 때만 해당 파일의 키를 자동 탐색한다. */
export async function store(a: Account, relative: string, auto = true) {
  const path = join(a.dir, relative);
  if (!(await exists(path)))
    throw new Error(`No local store: ${basename(path)}`);
  if (auto) await ensure(a, [path]);
  const k = (await keys()).get(normalize(path));
  if (!k)
    throw new Error(
      "Could not recover the key. Open the room once in KakaoTalk and retry.",
    );
  return decrypt(path, k);
}
export async function roomList(a: Account) {
  return query(
    await store(a, join("chat_data", "chatListInfo.edb")),
    "SELECT chatId, chatRoomTitle, activeMembersCount, newMessageCount, lastChatMessage, lastUpdatedAt, lastChatMessageType FROM chatRoomList ORDER BY lastUpdatedAt DESC",
  );
}
export function localTime(seconds: string | null, minute = false) {
  if (!seconds) return null;
  const date = new Date(Number(seconds) * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const full = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return minute ? full.slice(0, 16) : full;
}
export async function names(a: Account) {
  const map = new Map<string, string>();
  try {
    const me = (
      await readFile(join(usersRoot, "last_pc_login.dat"), "utf8")
    ).split("|")[1];
    if (me) map.set(me, "나");
  } catch {}
  if (await exists(a.db)) {
    try {
      const db = await store(a, "TalkUserDB.edb");
      for (const row of query(
        db,
        "SELECT userId, COALESCE(NULLIF(friendNickName,''), nickName) AS nm FROM talkUser",
      ))
        if (row.userId && row.nm?.trim() && !map.has(row.userId))
          map.set(row.userId, row.nm);
    } catch {
      // Like the original, missing directory names must not prevent reading a chat.
    }
  }
  return map;
}
export function mergeFeedNames(map: Map<string, string>, db: string) {
  let rows: Row[];
  try {
    rows = query(
      db,
      "SELECT message FROM chatLogs WHERE type=0 AND message LIKE '%nickName%' ORDER BY logId DESC",
    );
  } catch {
    return;
  }
  for (const row of rows) {
    try {
      const text = (row.message ?? "").replace(
        /("userId"\s*:\s*)(\d{16,})(?=\s*[,}])/g,
        '$1"$2"',
      );
      const feed = JSON.parse(text);
      for (const member of feed.members ?? (feed.member ? [feed.member] : []))
        if (
          member.userId != null &&
          member.nickName &&
          !map.has(String(member.userId))
        )
          map.set(String(member.userId), String(member.nickName));
    } catch {}
  }
}
