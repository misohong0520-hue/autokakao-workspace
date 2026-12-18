import { createHash } from 'node:crypto';
import { Long } from 'bson';

// 조사 연결에서 허용하는 명령의 경계다. 전송·읽음 처리·방 입장/퇴장은 이 목록에 없다.
export const READ_ONLY_METHODS = new Set(['GETCONF', 'CHECKIN', 'LOGINLIST', 'LCHATLIST', 'CHATINFO', 'PING']);
const SESSION_FAILURES = new Set([-1, -201, -444, -805, -950, -997, -998, -999, -9797, 429]);
export function inspectionError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}
export function guardReadOnly(Connection, offline = false) {
  const original = Connection.prototype.sendPacket;
  Connection.prototype.sendPacket = function (method, body) {
    if (!READ_ONLY_METHODS.has(method)) return Promise.reject(inspectionError('packet_not_permitted'));
    if (offline) return Promise.reject(inspectionError('network_not_permitted'));
    return original.call(this, method, body);
  };
  return () => { Connection.prototype.sendPacket = original; };
}
export function decimal(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw inspectionError('imprecise_id');
  const text = Long.isLong(value) ? value.toString() : String(value ?? '');
  if (!/^(0|[1-9][0-9]*)$/.test(text) || BigInt(text) > 9223372036854775807n) throw inspectionError('invalid_id');
  return text;
}
function status(packet) {
  if (!packet || !Number.isInteger(packet.statusCode) || !packet.body || typeof packet.body !== 'object') throw inspectionError('malformed_response');
  if (packet.body.status !== undefined && !Number.isInteger(packet.body.status)) throw inspectionError('malformed_response');
  return packet.statusCode || packet.body.status || 0;
}
export function classifyMetadata(chatId, type, packet) {
  const code = status(packet);
  if (SESSION_FAILURES.has(code)) throw inspectionError('inspection_interrupted');
  const info = packet.body.chatInfo;
  let metadataStatus = 'unavailable';
  // A failed or mismatched response never proves that this account left a room.
  const matched = code === 0 && info && decimal(info.chatId) === chatId && typeof info.type === 'string' && info.type.length > 0;
  if (matched) metadataStatus = info.left === true ? 'left' : 'metadata-available';
  return {
    chatId, type: matched ? info.type : type, listed: false, metadataStatus, statusCode: code,
    ...(matched && typeof info.left === 'boolean' ? { left: info.left } : {}),
  };
}
// LOGINLIST 초기 목록과 EOF까지 받은 LCHATLIST의 합집합을 사용한다.
// 커서 정체·오류·잘린 페이지는 완료된 목록으로 취급하지 않는다.
export async function collectServerRooms(session, login, { onPage = () => {} } = {}) {
  const rooms = new Map(), seedIds = new Set(), listIds = new Set(), cursors = new Set();
  function collect(row, origin) {
    const chatId = decimal(row.c);
    if (chatId === '0' || typeof row.t !== 'string' || !row.t) throw inspectionError('invalid_room');
    rooms.set(chatId, { chatId, type: row.t, listed: true, metadataStatus: 'listed' });
    origin.add(chatId);
  }
  for (const row of login.chatDatas ?? []) collect(row, seedIds);
  let token = Long.ZERO, chat = Long.ZERO, complete = false, pages = 0;
  while (pages < 64) {
    const cursor = `${token}:${chat}`;
    if (cursors.has(cursor)) throw inspectionError('pagination_stalled');
    cursors.add(cursor);
    const packet = await session.getChatList(token, chat);
    if (status(packet) !== 0 || !Array.isArray(packet.body.chatDatas)) throw inspectionError('room_list_incomplete');
    const body = packet.body;
    pages++;
    for (const row of body.chatDatas) collect(row, listIds);
    onPage({ pages, rooms: rooms.size });
    if (body.eof === true) { complete = true; break; }
    if (!body.chatDatas.length) throw inspectionError('room_list_incomplete');
    token = Long.fromString(decimal(body.lastTokenId));
    chat = Long.fromString(decimal(body.lastChatId));
  }
  if (!complete) throw inspectionError('room_list_incomplete');
  return { rooms, loginSnapshotCount: seedIds.size, listCount: listIds.size, serverCount: rooms.size, loginOnlyCount: [...seedIds].filter(id => !listIds.has(id)).length, pages };
}
export function localFingerprint(local) {
  return createHash('sha256').update(JSON.stringify([local.accountHash, local.rooms.map(r => [r.chatId, r.type]).sort((a, b) => a[0].localeCompare(b[0]))])).digest('hex');
}
export function createInventory(local, listing, previous, now = new Date()) {
  const localIds = new Set(local.rooms.map(r => r.chatId)), fingerprint = localFingerprint(local);
  const resume = previous?.version === 1 && previous.accountHash === local.accountHash && previous.localFingerprint === fingerprint && previous.probeComplete === false && now.getTime() - Date.parse(previous.observedAt) >= 0 && now.getTime() - Date.parse(previous.observedAt) < 24 * 3600000;
  const saved = new Map();
  for (const r of resume && Array.isArray(previous.rooms) ? previous.rooms : []) {
    if (!r || typeof r !== 'object' || !/^[1-9][0-9]*$/.test(r.chatId ?? '') || typeof r.type !== 'string' || !r.type || r.listed !== false || !Number.isInteger(r.statusCode)) continue;
    if (!['metadata-available', 'left', 'unavailable'].includes(r.metadataStatus)) continue;
    if (r.metadataStatus === 'metadata-available' && (r.statusCode !== 0 || r.left === true)) continue;
    if (r.metadataStatus === 'left' && (r.statusCode !== 0 || r.left !== true)) continue;
    saved.set(r.chatId, { chatId: r.chatId, type: r.type, listed: false, metadataStatus: r.metadataStatus, statusCode: r.statusCode, ...(typeof r.left === 'boolean' ? { left: r.left } : {}) });
  }
  const rooms = new Map(listing.rooms);
  for (const room of local.rooms) {
    if (rooms.has(room.chatId)) continue;
    const prior = saved.get(room.chatId);
    const reusable = prior && prior.listed === false && ['metadata-available', 'left', 'unavailable'].includes(prior.metadataStatus);
    rooms.set(room.chatId, reusable ? prior : { chatId: room.chatId, type: room.type, listed: false, metadataStatus: 'unchecked' });
  }
  const output = {
    version: 1, accountHash: local.accountHash, localFingerprint: fingerprint,
    observedAt: resume ? previous.observedAt : now.toISOString(), listObservedAt: now.toISOString(), completedAt: null, listComplete: true, probeComplete: false,
    localCount: local.rooms.length, loginSnapshotCount: listing.loginSnapshotCount, listCount: listing.listCount,
    serverCount: listing.serverCount, loginOnlyCount: listing.loginOnlyCount, pages: listing.pages,
    localOnlyCount: local.rooms.filter(r => !listing.rooms.has(r.chatId)).length,
    serverOnlyCount: [...listing.rooms.keys()].filter(id => !localIds.has(id)).length,
    resumed: Boolean(resume), rooms: [...rooms.values()],
  };
  return { output, rooms };
}
export function summarizeInventory(output, rooms, localIds) {
  output.rooms = [...rooms.values()];
  output.probeCounts = {};
  output.byType = {};
  for (const room of output.rooms) {
    const group = output.byType[room.type] ??= { local: 0, listed: 0, 'metadata-available': 0, left: 0, unavailable: 0, unchecked: 0 };
    if (localIds.has(room.chatId)) group.local++;
    const key = room.listed ? 'listed' : room.metadataStatus;
    group[key]++;
    if (!room.listed) output.probeCounts[key] = (output.probeCounts[key] ?? 0) + 1;
  }
  output.probeComplete = !output.rooms.some(r => !r.listed && r.metadataStatus === 'unchecked');
}
