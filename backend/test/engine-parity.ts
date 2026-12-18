import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { run } from "../src/kakao/engine";
import { verifyOriginalSkill } from "./original-skill";

// 선택적으로 실행하는 원본 비교 테스트만 참조 파일을 요구한다.
await verifyOriginalSkill();
const tool = fileURLToPath(
  new URL("../../tool/ttj-kakao-core.ps1", import.meta.url),
);
const quote = (s: string) => "'" + s.replaceAll("'", "''") + "'";
// PowerShell is used only as the unchanged reference implementation in this test.
async function original(verb: string, args: string[] = []) {
  const command = `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); & ${quote(tool)} ${[verb, ...args, "--json"].map(quote).join(" ")}`;
  const { stdout } = await promisify(execFile)(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      Buffer.from(command, "utf16le").toString("base64"),
    ],
    { windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(stdout.replace(/^\uFEFF/, ""));
}
const array = (value: unknown) =>
  value == null ? [] : Array.isArray(value) ? value : [value];
const room = "[AI] 정보 공유방";
let checks = 0;
function pass(name: string) {
  checks++;
  console.log(`PASS ${name}`);
}
const nativePing = (await run("ping")) as any,
  refPing = await original("ping");
for (const key of [
  "running",
  "loggedIn",
  "activeAccount",
  "accountCount",
  "storeReadable",
  "cachedKeys",
])
  assert.deepEqual(nativePing[key], refPing[key], key);
pass("status / account detection");
const list = (await run("rooms")) as any,
  refList = await original("rooms");
assert.equal(list.source, refList.source);
assert.deepEqual(
  list.rooms.map((r: any) => [r.chatId, r.title, r.members, r.keyCached]),
  array(refList.rooms).map((r: any) => [
    r.chatId,
    r.title,
    r.members,
    r.keyCached,
  ]),
);
pass(`rooms (${list.count})`);
const top = array(
  await original("sql", [room, "SELECT MAX(logId) AS id FROM chatLogs"]),
)[0].id;
const sql = `SELECT logId,authorId,type,sendAt,message,deleted FROM chatLogs WHERE logId <= ${top} ORDER BY logId DESC LIMIT 100`;
assert.deepEqual(
  await run("sql", [room, sql]),
  array(await original("sql", [room, sql])),
);
pass("SQLCipher / WAL snapshot / 64-bit IDs");
assert.deepEqual(
  await run("cols", [room, "chatLogs"]),
  array(await original("cols", [room, "chatLogs"])),
);
pass("schema columns");
const messages = (await run("read", [room, "--n", "50"])) as any,
  refMessages = await original("read", [room, "--n", "50"]);
assert.deepEqual(messages.messages, array(refMessages.messages));
pass("read / author names / feed labels");
const deleted = (await run("undo", [room, "--n", "10"])) as any,
  refDeleted = await original("undo", [room, "--n", "10"]);
assert.deepEqual(deleted.deleted, array(refDeleted.deleted));
pass("retained deleted-message records");
assert.deepEqual(await run("names"), await original("names"));
pass("known user names");
const windows = (await run("windows")) as any,
  refWindows = await original("windows");
const byHandle = (a: any, b: any) => a.hwnd - b.hwnd;
assert.deepEqual(
  windows.windows.sort(byHandle),
  array(refWindows.windows).sort(byHandle),
);
pass("native window enumeration");
const hits = (await run("grep", ["6시간", "--n", "10"])) as any,
  refHits = await original("grep", ["6시간", "--n", "10"]);
const byText = (a: any, b: any) =>
  JSON.stringify(a).localeCompare(JSON.stringify(b));
assert.deepEqual(hits.hits.sort(byText), array(refHits.hits).sort(byText));
pass("cross-room text search");
const dry = await run("send", [
  "[AI]모닝브리핑",
  "첫 줄\n둘째 줄",
  "--dry-run",
]);
assert.equal(typeof dry, "string");
assert.match(dry as string, /DRY RUN/);
assert.match(dry as string, /첫 줄\n둘째 줄/);
pass("multiline send dry-run (no UI input or delivery)");
await assert.rejects(run("sql", [room, "DELETE FROM chatLogs"]), /read-only/);
pass("read-only SQL enforcement");
await assert.rejects(
  run("read", ["__missing_room_parity__"]),
  /No room matches/,
);
pass("missing-room error");
console.log(`원본 비교 ${checks}개 통과. 실제 메시지는 전송하지 않았습니다.`);
