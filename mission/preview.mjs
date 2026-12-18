// 로컬 전용. 배포 빌드에서 생성한 화면과 예시 방 API를 같은 주소에 엽니다.
import express from "express";
import { readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./server.mjs";

const base = fileURLToPath(new URL("./.test/", import.meta.url));
const release = (existsSync(base) ? readdirSync(base) : [])
  .filter(name => name.startsWith("aws-"))
  .map(name => join(base, name, "release", "web"))
  .filter(dir => ["index.html", "checkout.html"].every(file => existsSync(join(dir, file))))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
if (!release) throw Error("먼저 npm run build를 실행해 주세요.");

const port = 3187;
const origin = "http://127.0.0.1:" + port;
const api = await createApp({ workspace: true, origin });
const app = express();
app.disable("x-powered-by");
app.get("/checkout", (_req, res) => res.sendFile("checkout.html", { root: release }));
app.use(express.static(release, { redirect: false }));
app.use(api);
const server = app.listen(port, "127.0.0.1", () =>
  console.log("로컬 예시 방 · " + origin + " · 종료하면 내역이 초기화됩니다."),
);
const close = () => server.close(() => api.locals.db.close());
process.once("SIGINT", close);
process.once("SIGTERM", close);
