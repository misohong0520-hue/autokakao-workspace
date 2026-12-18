import assert from 'node:assert/strict';
import test from 'node:test';
import { Long } from 'bson';
import { classifyMetadata, collectServerRooms, createInventory, decimal, guardReadOnly, localFingerprint, summarizeInventory } from '../../scripts/protocol/inspection.mjs';

const ok = body => ({ statusCode: 0, body });
const row = (id, type = 'DirectChat') => ({ c: Long.fromString(id), t: type });
test('read-only boundary rejects message, read-watermark and membership changes', async () => {
  let sent = 0;
  class Connection { async sendPacket() { sent++; return ok({}); } }
  const restore = guardReadOnly(Connection);
  try {
    for (const method of ['WRITE', 'NOTIREAD', 'LEAVE', 'CREATE', 'SYNCMSG', 'SHIP', 'ACTION']) await assert.rejects(new Connection().sendPacket(method, {}), { code: 'packet_not_permitted' });
    assert.equal(sent, 0);
    await new Connection().sendPacket('CHATINFO', {});
    assert.equal(sent, 1);
  } finally { restore(); }
  const restoreOffline = guardReadOnly(Connection, true);
  try { await assert.rejects(new Connection().sendPacket('CHATINFO', {}), { code: 'network_not_permitted' }); }
  finally { restoreOffline(); }
});
test('union includes LOGINLIST-only rooms and consumes all pages with exact 64-bit cursors', async () => {
  const packets = [ok({ chatDatas: [row('11')], lastTokenId: Long.fromString('9007199254740993'), lastChatId: Long.fromString('11'), eof: false }), ok({ chatDatas: [row('12')], eof: true })];
  const cursors = [];
  const session = { async getChatList(token, chat) { cursors.push([token.toString(), chat.toString()]); return packets.shift(); } };
  const result = await collectServerRooms(session, { chatDatas: [row('10'), row('11')] });
  assert.equal(result.serverCount, 3);
  assert.equal(result.listCount, 2);
  assert.equal(result.loginOnlyCount, 1);
  assert.equal(result.pages, 2);
  assert.deepEqual(cursors, [['0', '0'], ['9007199254740993', '11']]);
  assert.equal(decimal(Long.fromString('9007199254740993')), '9007199254740993');
  assert.throws(() => decimal(9007199254740993), { code: 'imprecise_id' });
  assert.throws(() => decimal(Long.fromString('-1')), { code: 'invalid_id' });
});
test('stalled, truncated and error lists cannot become completed inventories', async () => {
  const same = { async getChatList() { return ok({ chatDatas: [row('11')], lastTokenId: Long.ZERO, lastChatId: Long.ZERO, eof: false }); } };
  await assert.rejects(collectServerRooms(same, {}), { code: 'pagination_stalled' });
  await assert.rejects(collectServerRooms({ async getChatList() { return ok({ chatDatas: [], eof: false }); } }, {}), { code: 'room_list_incomplete' });
  await assert.rejects(collectServerRooms({ async getChatList() { return { statusCode: -201, body: {} }; } }, {}), { code: 'room_list_incomplete' });
});
test('a room is left only after successful metadata for the same ID', () => {
  const valid = { chatId: Long.fromString('11'), type: 'DirectChat', left: true };
  assert.equal(classifyMetadata('11', 'DirectChat', ok({ chatInfo: valid })).metadataStatus, 'left');
  assert.equal(classifyMetadata('12', 'DirectChat', ok({ chatInfo: valid })).metadataStatus, 'unavailable');
  assert.equal(classifyMetadata('11', 'DirectChat', { statusCode: -200, body: { chatInfo: valid } }).metadataStatus, 'unavailable');
  assert.equal(classifyMetadata('11', 'DirectChat', ok({ chatInfo: { ...valid, left: false } })).metadataStatus, 'metadata-available');
});
test('session and service failures interrupt instead of marking remaining rooms unavailable', () => {
  for (const code of [-1, -201, -444, -805, -950, -997, -998, -999, -9797, 429]) assert.throws(() => classifyMetadata('11', 'DirectChat', { statusCode: code, body: {} }), { code: 'inspection_interrupted' });
  assert.throws(() => classifyMetadata('11', 'DirectChat', {}), { code: 'malformed_response' });
});
test('partial checkpoints resume by account and local ID fingerprint, with new rooms unchecked', () => {
  const local = { accountHash: 'aabb', rooms: [{ chatId: '11', type: 'DirectChat' }, { chatId: '12', type: 'MultiChat' }, { chatId: '13', type: 'DirectChat' }] };
  const listing = { rooms: new Map([['11', { chatId: '11', type: 'DirectChat', listed: true, metadataStatus: 'listed' }]]), loginSnapshotCount: 1, listCount: 1, serverCount: 1, loginOnlyCount: 0, pages: 1 };
  const now = new Date('2026-12-06T17:00:00.000Z');
  const previous = { version: 1, accountHash: 'aabb', localFingerprint: localFingerprint(local), probeComplete: false, observedAt: '2026-12-06T16:50:00.000Z', rooms: [{ chatId: '12', type: 'MultiChat', listed: false, metadataStatus: 'metadata-available', statusCode: 0 }] };
  const result = createInventory(local, listing, previous, now);
  assert.equal(result.output.resumed, true);
  assert.equal(result.output.observedAt, previous.observedAt);
  assert.equal(result.output.listObservedAt, now.toISOString());
  assert.equal(result.rooms.get('12').metadataStatus, 'metadata-available');
  assert.equal(result.rooms.get('13').metadataStatus, 'unchecked');
  summarizeInventory(result.output, result.rooms, new Set(['11', '12', '13']));
  assert.deepEqual(result.output.probeCounts, { 'metadata-available': 1, unchecked: 1 });
  assert.equal(result.output.probeComplete, false);
  assert.equal(createInventory(local, listing, { ...previous, accountHash: 'ccdd' }, now).rooms.get('12').metadataStatus, 'unchecked');
  assert.equal(createInventory({ ...local, rooms: [...local.rooms, { chatId: '14', type: 'DirectChat' }] }, listing, previous, now).output.resumed, false);
  assert.equal(createInventory(local, listing, { ...previous, observedAt: '2026-12-01T16:50:00.000Z' }, now).output.resumed, false);
  assert.equal(createInventory(local, listing, { ...previous, rooms: [null, { chatId: '12', type: 'MultiChat', listed: false, metadataStatus: 'metadata-available', statusCode: -200 }] }, now).rooms.get('12').metadataStatus, 'unchecked');
});
