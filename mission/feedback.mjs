// Local operator view, never served through the web router.
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
if (existsSync(join(here, ".env"))) process.loadEnvFile(join(here, ".env"));
const dbFile = join(resolve(process.env.MISSION_DATA_DIR || join(here,".data")), "mission.sqlite");
if (!existsSync(dbFile)) {
  console.log("워크스페이스 회원 서버를 한 번 실행해 주세요.");
} else {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const feedback = db.prepare("SELECT createdAt,area,rating,comment FROM feedback ORDER BY createdAt DESC LIMIT 50").all();
    if (!feedback.length) console.log("아직 등록된 피드백이 없습니다.");
    for (const {createdAt,area,rating,comment} of feedback) {
      const date = new Date(createdAt).toLocaleString("ko-KR", {timeZone:"Asia/Seoul"});
      console.log(date, "·", area, "·", rating + "/5");
      console.log("  " + comment.replace(/[\x00-\x1f\x7f-\x9f]/g," "));
    }
  } finally { db.close(); }
}
