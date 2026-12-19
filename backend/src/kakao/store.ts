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
// 기존 도구와 같은 로컬 캐시 경로를 사용한다. 키 파일은 서버 내부에서만 읽고 웹 응답에는 포함하지 않는다.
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
  // TSV 한 줄은 원본 EDB 경로, 페이지 예약 영역 크기, 32바이트 키의 16진수 표현 순서다.
  // 경로 대소문자 차이로 같은 DB를 중복 스캔하지 않도록 Map 인덱스만 소문자로 만든다.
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
  // 스캔 도중 프로세스가 중단돼도 캐시가 반만 기록되지 않도록 임시 파일을 완성한 뒤 교체한다.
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
  // KakaoTalk의 사용자 디렉터리 중 TalkUserDB.edb가 있는 항목만 실제 조회 대상으로 삼는다.
  // WAL이 더 최근이면 아직 본문 DB에 합쳐지지 않은 대화가 있을 수 있으므로 WAL 시각을 사용한다.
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
  // 계정 기본 DB와 chat_data의 각 암호화 DB는 서로 다른 키 또는 예약 영역 크기를 가질 수 있다.
  const paths = (await exists(a.db)) ? [a.db] : [];
  const dir = join(a.dir, "chat_data");
  if (await exists(dir))
    for (const f of await readdir(dir))
      if (f.endsWith(".edb")) paths.push(join(dir, f));
  return paths;
}
// 키 발견 단계. 이 함수는 DB 본문을 복호화하지 않고 첫 페이지의 검증 재료만 네이티브 스캐너에 전달한다.
// 스캐너는 현재 사용자 세션의 KakaoTalk 프로세스 메모리에서 후보를 읽고 SQLite 헤더와 대조한다.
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
  // 첫 페이지 16~31바이트는 암호화된 SQLite 헤더의 일부다. 0~15바이트는 평문 헤더로 복원한다.
  // 페이지 끝의 예약 영역 후보가 80/48바이트일 때 각각 그 시작 16바이트를 IV로 시도한다.
  // 파일별 16바이트 값을 이어 붙이고 count와 함께 보내 C# 결과의 파일 인덱스와 대응시킨다.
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
  // 이전에 키가 발견된 메모리 주소를 우선 검사해 다음 조회의 스캔 시간을 줄인다.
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
  // 반환 줄은 파일 인덱스, 예약 영역 크기, 키, 발견 주소 순서다.
  // 키의 길이와 파일 인덱스를 확인한 뒤에만 해당 EDB 경로의 로컬 캐시를 갱신한다.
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
  // 이미 찾은 파일의 키는 재사용하고 누락된 파일만 스캔한다.
  const map = await keys(),
    missing = paths.filter((p) => !map.has(normalize(p)));
  if (missing.length) await scan(a, missing);
}
// 한 페이지의 암호문을 AES-256-CBC로 풀어 SQLite가 읽을 수 있는 4096바이트 페이지를 만든다.
// 첫 페이지의 앞 16바이트는 암호화 대상에서 빠져 있으므로 알려진 SQLite 헤더를 다시 써 준다.
// 다른 페이지는 0바이트부터 시작한다. IV는 페이지 끝 reserve 영역의 첫 16바이트다.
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
  // SQLite 페이지는 고정 길이이므로 PKCS 패딩을 제거하면 페이지 경계가 틀어진다.
  decipher.setAutoPadding(false);
  const clear = Buffer.concat([
    decipher.update(raw.subarray(offset + start, offset + ivOffset)),
    decipher.final(),
  ]);
  const page = Buffer.alloc(size);
  if (first) Buffer.from("SQLite format 3\0", "ascii").copy(page);
  clear.copy(page, start);
  // 예약 영역은 암호문 복호화 범위 밖이다. 해당 영역을 그대로 복사해 페이지 크기를 유지한다.
  raw.copy(page, ivOffset, offset + ivOffset, offset + size);
  return page;
}
// 암호화된 본문 DB를 페이지별로 복호화하고, WAL의 최신 유효 프레임을 같은 페이지 번호에 덮어쓴다.
// 원본 EDB/WAL은 읽기만 한다. 결과 SQLite는 별도의 임시 디렉터리에 기록한다.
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
  // DB 또는 WAL의 변경 시각·크기가 바뀌거나 키가 달라지면 다른 캐시 파일명을 사용한다.
  // 파일명에 원본 경로나 키를 직접 드러내지 않도록 SHA-256 해시로 이름을 만든다.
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
  // 페이지 번호는 SQLite 규칙에 맞춰 1부터 센다. Map은 뒤의 WAL 프레임으로 교체하기 쉽다.
  for (let p = 0; p < max; p++)
    pages.set(p + 1, decryptPage(raw, p * 4096, p === 0, key, k.reserve));
  if (walInfo) {
    const wal = await readFile(walPath);
    // WAL 헤더는 최소 32바이트다. magic 값과 페이지 크기가 기대한 형식일 때만 순회한다.
    if (
      wal.length >= 32 &&
      [0x377f0682, 0x377f0683].includes(wal.readUInt32BE(0)) &&
      wal.readUInt32BE(8) === 4096
    ) {
      const salt = wal.subarray(16, 24);
      // 프레임 하나는 24바이트 헤더와 4096바이트 페이지로 구성된다.
      // 페이지 번호와 헤더 salt가 맞지 않는 프레임은 적용하지 않는다.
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
    // 최종 페이지까지 순서대로 이어 써서 읽기 전용 SQLite 조회가 가능한 단일 파일로 만든다.
    for (let p = 1; p <= max; p++)
      await handle.write(pages.get(p) ?? Buffer.alloc(4096));
  } finally {
    await handle.close();
    // Buffer에 보관한 키 바이트는 파일 생성이 끝나면 즉시 지운다.
    key.fill(0);
  }
  try {
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
  return target;
}
// 생성한 SQLite 사본을 읽기 전용으로 조회한다. 원본 카카오톡 DB에 SQL을 실행하지 않는다.
// 64비트 ID는 BigInt로 읽어 문자열로 반환한다. Number로 바꾸면 방·로그 ID가 달라질 수 있다.
// 파일 열기와 PRAGMA 양쪽에서 쓰기를 막고, 매개변수 바인딩 후 결과를 반환한다.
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
/** 필요한 DB 하나를 준비한다. 캐시 키가 없을 때만 해당 파일의 키를 자동 탐색한다.
 * 이후 원본 EDB와 WAL로부터 별도 SQLite 사본을 만들어 조회 계층에 그 경로만 반환한다. */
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
