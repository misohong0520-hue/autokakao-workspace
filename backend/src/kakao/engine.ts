/** PC 앱은 기존 Windows 저장소와 창 제어 모듈만 사용한다. */
import { readFile } from "node:fs/promises";
import { native } from "./native";
import { readProtocolInventory } from "./protocol-inventory";
import * as db from "./store";
import { createRunner } from "./commands";
export { capabilities } from "./commands";

export const run = createRunner({
  db,
  native,
  readProtocolInventory,
  readText: (file) => readFile(file, "utf8"),
  windowsOnly: true,
});
