// 서버 목록 미포함과 탈퇴·발송 불가는 다른 상태다. 같은 계정의 조사 결과만 로컬 방에 덧붙인다.
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

export const serverRoomStatuses = [
  "listed",
  "metadata-available",
  "left",
  "unavailable",
  "unchecked",
] as const;
export type ServerRoomStatus = (typeof serverRoomStatuses)[number];
const accountHashSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-f0-9]+$/i);
const roomSchema = z.object({
  chatId: z
    .string()
    .max(20)
    .regex(/^[1-9][0-9]*$/),
  type: z.string().min(1).max(64),
  listed: z.boolean(),
  metadataStatus: z.enum(serverRoomStatuses),
  statusCode: z.number().int().optional(),
  left: z.boolean().optional(),
});
const snapshotSchema = z.object({
  version: z.literal(1),
  accountHash: accountHashSchema,
  observedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  listComplete: z.boolean(),
  probeComplete: z.boolean(),
  localCount: z.number().int().nonnegative(),
  serverCount: z.number().int().nonnegative(),
  rooms: z.array(roomSchema).max(100_000),
});
export type ProtocolInventory = z.infer<typeof snapshotSchema>;
export interface ServerInventorySummary {
  state: "missing" | "invalid" | "ready";
  observedAt: string | null;
  completedAt: string | null;
  listComplete: boolean;
  probeComplete: boolean;
  localCount: number;
  snapshotLocalCount: number | null;
  serverCount: number | null;
  listedLocalCount: number;
  localOnlyCount: number | null;
  serverOnlyCount: number | null;
  counts: Record<ServerRoomStatus, number>;
}

// Read only the explicitly allowed metadata. Extra fields (including any
// accidentally saved credentials or chat content) never enter an API response.
export function parseProtocolInventory(
  input: unknown,
  accountHash: string,
): ProtocolInventory | null {
  if (!accountHashSchema.safeParse(accountHash).success) return null;
  const parsed = snapshotSchema.safeParse(input);
  if (!parsed.success || parsed.data.accountHash !== accountHash) return null;
  const snapshot = parsed.data;
  const ids = new Set<string>();
  let listed = 0;
  for (const room of snapshot.rooms) {
    if (ids.has(room.chatId)) return null;
    ids.add(room.chatId);
    if (room.listed !== (room.metadataStatus === "listed")) return null;
    if (
      room.metadataStatus === "metadata-available" &&
      (room.statusCode !== 0 || room.left === true)
    )
      return null;
    if (
      room.metadataStatus === "left" &&
      (room.left !== true || room.statusCode !== 0)
    )
      return null;
    if (room.listed) listed++;
  }
  if (listed !== snapshot.serverCount) return null;
  if (
    snapshot.probeComplete &&
    snapshot.rooms.some((r) => r.metadataStatus === "unchecked")
  )
    return null;
  return snapshot;
}

export function summarizeProtocolInventory(
  snapshot: ProtocolInventory | null,
  localIds: Iterable<string>,
  state: ServerInventorySummary["state"] = snapshot ? "ready" : "missing",
) {
  const ids = new Set(localIds);
  const statuses = new Map<string, ServerRoomStatus>();
  const counts: Record<ServerRoomStatus, number> = {
    listed: 0,
    "metadata-available": 0,
    left: 0,
    unavailable: 0,
    unchecked: 0,
  };
  let serverOnlyCount = 0;
  for (const room of snapshot?.rooms ?? []) {
    if (ids.has(room.chatId)) statuses.set(room.chatId, room.metadataStatus);
    else if (room.listed) serverOnlyCount++;
  }
  for (const id of ids) counts[statuses.get(id) ?? "unchecked"]++;
  const summary: ServerInventorySummary = {
    state,
    observedAt: snapshot?.observedAt ?? null,
    completedAt: snapshot?.completedAt ?? null,
    listComplete: snapshot?.listComplete ?? false,
    probeComplete: snapshot?.probeComplete ?? false,
    localCount: ids.size,
    snapshotLocalCount: snapshot?.localCount ?? null,
    serverCount: snapshot?.serverCount ?? null,
    listedLocalCount: counts.listed,
    localOnlyCount: snapshot?.listComplete ? ids.size - counts.listed : null,
    serverOnlyCount: snapshot ? serverOnlyCount : null,
    counts,
  };
  return { summary, statuses };
}

export async function readProtocolInventory(
  accountHash: string,
  localIds: Iterable<string>,
  stateRoot = process.env.TTJ_KAKAO_STATE_DIR ??
    join(process.env.USERPROFILE ?? homedir(), ".ttj-kakao"),
) {
  // The hash is also a filename component; reject path traversal before any I/O.
  if (!accountHashSchema.safeParse(accountHash).success)
    return summarizeProtocolInventory(null, localIds, "invalid");
  const path = join(stateRoot, "protocol", `inventory-${accountHash}.json`);
  try {
    if ((await stat(path)).size > 16 * 1024 * 1024)
      return summarizeProtocolInventory(null, localIds, "invalid");
    const text = await readFile(path, "utf8");
    if (Buffer.byteLength(text) > 16 * 1024 * 1024)
      return summarizeProtocolInventory(null, localIds, "invalid");
    const snapshot = parseProtocolInventory(JSON.parse(text), accountHash);
    return summarizeProtocolInventory(
      snapshot,
      localIds,
      snapshot ? "ready" : "invalid",
    );
  } catch (error) {
    return summarizeProtocolInventory(
      null,
      localIds,
      (error as NodeJS.ErrnoException).code === "ENOENT"
        ? "missing"
        : "invalid",
    );
  }
}
