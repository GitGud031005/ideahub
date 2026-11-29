import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { decodeJwt, SignJWT } from "jose";
import type { Account } from "../src/lib/domain";
import { MEETING_CAPACITY, MEETING_CLOSE_LEAD_MS, MEETING_DURATION_MS, MEETING_GRACE_MS, MEETING_WARNING_MS, meetingClock } from "../src/lib/meeting";
import { decodeMeetingChat, encodeMeetingChat, MEETING_CHAT_MAX_LENGTH } from "../src/lib/meeting-chat";
import { LiveKitMeetingProvider, type MeetingProvider } from "../src/server/meetings/provider";
import { MeetingService } from "../src/server/meetings/service";
import { MeetingStore } from "../src/server/meetings/store";
import { PostgresIdeaRepository } from "../src/server/postgres-repository";
import { embeddedPool } from "./helpers/postgres";

const accounts: Account[] = Array.from({ length: 8 }, (_, index) => ({
  id: `member-${index}`, name: `Member ${index}`, username: `member${index}`, initial: "M",
}));
const [host, guest] = accounts;
const input = { title: "Họp thử", description: "Thử vòng đời cuộc họp", category: "Khác", tags: [] } as const;
type FakeRoom = { sid: string; identities: Set<string>; emptyAt: number | null };

class FakeProvider implements MeetingProvider {
  rooms = new Map<string, FakeRoom>();
  created = 0;
  failCreateAfterWrite = false;
  failTerminate = false;
  revoked = new Map<string, Set<string>>();
  hands = new Map<string, Set<string>>();

  constructor(private now: () => number) {}

  private lookup(name: string) {
    const room = this.rooms.get(name);
    if (room && room.emptyAt !== null && this.now() >= room.emptyAt + MEETING_GRACE_MS) {
      this.rooms.delete(name);
      return undefined;
    }
    return room;
  }

  async inspect(name: string) {
    const room = this.lookup(name);
    return room ? { sid: room.sid, count: room.identities.size } : null;
  }

  async create(name: string) {
    assert(!this.rooms.has(name));
    const sid = `RM_${++this.created}`;
    this.rooms.set(name, { sid, identities: new Set(), emptyAt: this.now() });
    if (this.failCreateAfterWrite) { this.failCreateAfterWrite = false; throw new Error("simulated request timeout"); }
    return { sid, count: 0 };
  }

  async admission(name: string, sid: string, identity: string) {
    const room = this.lookup(name);
    if (!room || room.sid !== sid) return "missing";
    return room.identities.size < MEETING_CAPACITY || room.identities.has(identity) ? "ok" : "full";
  }

  async issue(name: string, account: Account, ttl: number) {
    return { url: "wss://example.test", token: JSON.stringify({ name, identity: account.id, ttl }) };
  }

  async setHand(name: string, identity: string, raised: boolean) {
    if (!this.lookup(name)?.identities.has(identity)) return false;
    const hands = this.hands.get(name) ?? new Set<string>();
    this.hands.set(name, hands);
    if (raised) hands.add(identity);
    else hands.delete(identity);
    return true;
  }

  connect(name: string, identity: string) {
    const room = this.lookup(name);
    assert(room);
    if (room.identities.size >= MEETING_CAPACITY && !room.identities.has(identity)) return false;
    room.identities.add(identity);
    room.emptyAt = null;
    return true;
  }

  disconnect(name: string, identity: string) {
    const room = this.lookup(name);
    assert(room);
    room.identities.delete(identity);
    if (!room.identities.size) room.emptyAt = this.now();
  }

  async terminate(name: string, identities: string[]) {
    if (this.failTerminate) { this.failTerminate = false; throw new Error("simulated provider outage"); }
    this.revoked.set(name, new Set(identities));
    this.rooms.delete(name);
  }
}

async function fixture() {
  const db = await embeddedPool();
  const ideas = new PostgresIdeaRepository(db.pool);
  const idea = await ideas.createIdea(host, { ...input, tags: [] });
  await ideas.joinIdea(idea.id, guest.id);
  const store = new MeetingStore(db.pool);
  let now = Date.now();
  const clock = () => now;
  const provider = new FakeProvider(clock);
  const service = new MeetingService(store, provider, clock);
  return { db, ideas, idea, store, provider, service, clock, advance: (ms: number) => { now += ms; } };
}

test("meeting clock respects warning and hard deadline boundaries", () => {
  const start = Date.UTC(2026, 10, 19, 12, 0);
  const warn = start + MEETING_WARNING_MS;
  const end = start + MEETING_DURATION_MS;
  assert.equal(warn - start, 150 * 60_000);
  assert.equal(end - start, 180 * 60_000);
  assert.deepEqual(meetingClock(warn, end, warn - 1000), { warning: false, expired: false, remainingSeconds: 1801 });
  assert.deepEqual(meetingClock(warn, end, warn), { warning: true, expired: false, remainingSeconds: 1800 });
  assert.deepEqual(meetingClock(warn, end, end - 1000), { warning: true, expired: false, remainingSeconds: 1 });
  assert.deepEqual(meetingClock(warn, end, end), { warning: false, expired: true, remainingSeconds: 0 });
});

test("LiveKit grant only joins the named room under the account identity", async () => {
  const provider = new LiveKitMeetingProvider("wss://example.test", "test-key", "test-secret");
  const avatarUrl = "https://example.test/avatar.png";
  const { token } = await provider.issue("ih-meeting-a", { ...host, avatarUrl }, 45);
  const claims = decodeJwt(token);
  assert.equal(claims.sub, host.id);
  assert.equal(claims.metadata, avatarUrl);
  assert(claims.exp! - claims.nbf! <= 45);
  assert.deepEqual(claims.video, { roomJoin: true, room: "ih-meeting-a", canSubscribe: true, canPublish: true, canPublishData: true, canUpdateOwnMetadata: false });
});

test("meeting chat accepts bounded Unicode text and rejects malformed packets", () => {
  const id = randomUUID();
  const text = "Chào mọi người! 👋\n<Tin nhắn>";
  assert.deepEqual(decodeMeetingChat(encodeMeetingChat({ id, text })), { id, text });
  assert.equal(decodeMeetingChat(encodeMeetingChat({ id, text: " " })), null);
  assert.equal(decodeMeetingChat(encodeMeetingChat({ id: "bad", text })), null);
  assert.equal(decodeMeetingChat(encodeMeetingChat({ id, text: "a".repeat(MEETING_CHAT_MAX_LENGTH + 1) })), null);
  assert.equal(decodeMeetingChat(new Uint8Array([0xff, 0xff])), null);
  assert.equal(decodeMeetingChat(new Uint8Array(6500)), null);
});

test("only connected participants can raise and lower their own hand in the active session", async () => {
  const f = await fixture();
  try {
    const session = (await f.service.start(host.id, null)).session!;
    const name = `ih-meeting-${session.id}`;
    await assert.rejects(f.service.setHand(host.id, session.id, true), { code: "MEETING_NOT_CONNECTED" });
    assert(f.provider.connect(name, host.id));
    assert(f.provider.connect(name, guest.id));
    await assert.rejects(f.service.setHand(host.id, randomUUID(), true), { code: "MEETING_ENDED" });
    await f.service.setHand(host.id, session.id, true);
    await f.service.setHand(guest.id, session.id, true);
    await f.service.setHand(host.id, session.id, false);
    assert.deepEqual(f.provider.hands.get(name), new Set([guest.id]));
    f.advance(MEETING_DURATION_MS - MEETING_CLOSE_LEAD_MS);
    await assert.rejects(f.service.setHand(guest.id, session.id, false), { code: "MEETING_ENDED" });
  } finally { await f.db.close(); }
});

test("webhook signatures bind the issuer and the original request body", async () => {
  const key = "test-key";
  const secret = "test-secret";
  const body = '{"event":"participant_left", "room":{"sid":"RM_123","name":"ih-meeting-example"}}';
  const jwt = await new SignJWT({ sha256: createHash("sha256").update(body).digest("base64") })
    .setProtectedHeader({ alg: "HS256" }).setIssuer(key).setExpirationTime("1m").sign(Buffer.from(secret));
  const receiver = new LiveKitMeetingProvider("wss://example.test", key, secret).webhooks;
  const event = await receiver.receive(body, jwt);
  assert.equal(event.event, "participant_left");
  assert.equal(event.room?.sid, "RM_123");
  await assert.rejects(receiver.receive(JSON.stringify(JSON.parse(body)), jwt));
  await assert.rejects(new LiveKitMeetingProvider("wss://example.test", "other-key", secret).webhooks.receive(body, jwt));
});

test("one active session survives simultaneous starts, provider create timeout and a worker restart", async () => {
  const f = await fixture();
  try {
    f.provider.failCreateAfterWrite = true;
    const [first, second] = await Promise.all([
      f.service.start(host.id, null), f.service.start(guest.id, null),
    ]);
    assert.equal(first.session?.id, second.session?.id);
    assert.equal(first.session?.phase, "creating");
    f.advance(1000);
    const restarted = new MeetingService(new MeetingStore(f.db.pool), f.provider, f.clock);
    assert(await restarted.workOne());
    const active = await restarted.status();
    assert.equal(active.session?.id, first.session?.id);
    assert.equal(active.session?.phase, "active");
    assert.equal(f.provider.created, 1);
    assert.equal(active.session!.expiresAt! - active.session!.startedAt!, MEETING_DURATION_MS);
  } finally { await f.db.close(); }
});

test("accounts without block memberships can join up to the shared room capacity", async () => {
  const f = await fixture();
  try {
    await f.ideas.setIdeaStatus(f.idea.id, host.id, "archived");
    const active = (await f.service.start(host.id, null)).session!;
    const name = `ih-meeting-${active.id}`;
    const people = accounts.slice(0, MEETING_CAPACITY);
    for (const person of people) {
      const join = await f.service.join(person, active.id);
      assert.equal(JSON.parse(join.token).identity, person.id);
      assert(f.provider.connect(name, person.id));
    }
    const seventh = accounts[MEETING_CAPACITY];
    await assert.rejects(f.service.join(seventh, active.id), { code: "MEETING_FULL" });
    assert.equal(JSON.parse((await f.service.join(host, active.id)).token).identity, host.id);
    assert.equal(f.provider.rooms.get(name)?.identities.size, MEETING_CAPACITY);
    assert.equal((await f.service.status()).canStart, false);
  } finally { await f.db.close(); }
});

test("last-disconnect grace survives reconnect, lost and late events, and a new session needs intent", async () => {
  const f = await fixture();
  try {
    const active = (await f.service.start(host.id, null)).session!;
    const name = `ih-meeting-${active.id}`;
    const sid = f.provider.rooms.get(name)!.sid;
    await f.service.join(host, active.id);
    assert(f.provider.connect(name, host.id));
    await f.store.signalRoom(name, sid, "participant_joined", f.clock());
    await f.service.workOne();
    assert.equal((await f.service.status()).session?.participants, 1);
    // Abrupt client loss with no webhook delivery.
    f.provider.disconnect(name, host.id);
    f.advance(MEETING_GRACE_MS - 1000);
    await f.service.workOne();
    assert.equal((await f.service.status()).session?.phase, "active");
    assert(f.provider.connect(name, host.id));
    assert.equal((await f.service.join(host, active.id)).status.session?.expiresAt, active.expiresAt);
    f.provider.disconnect(name, host.id);
    f.advance(MEETING_GRACE_MS);
    await f.service.workOne();
    assert.equal((await f.service.status()).session?.reason, "empty");
    await f.store.signalRoom(name, sid, "participant_joined", f.clock());
    await assert.rejects(f.service.join(host, active.id), { code: "MEETING_ENDED" });
    await assert.rejects(f.service.start(host.id, null), { code: "MEETING_CHANGED" });
    const [a, b] = await Promise.all([f.service.start(host.id, active.id), f.service.start(guest.id, active.id)]);
    assert.equal(a.session?.id, b.session?.id);
    assert.notEqual(a.session?.id, active.id);
    assert.equal(f.provider.created, 2);
    // A stale room that reappears can be reclaimed without altering the new session.
    f.provider.rooms.set(name, { sid: "RM_stale", identities: new Set([host.id]), emptyAt: null });
    await f.store.signalRoom(name, "RM_stale", "room_started", f.clock());
    await f.service.workOne();
    assert(!f.provider.rooms.has(name));
    assert(f.provider.rooms.has(`ih-meeting-${a.session?.id}`));
  } finally { await f.db.close(); }
});

test("server cutoff does not require connected clients to cooperate and retries failed teardown", async () => {
  const f = await fixture();
  try {
    const active = (await f.service.start(host.id, null)).session!;
    const name = `ih-meeting-${active.id}`;
    await f.service.join(host, active.id);
    await f.service.join(guest, active.id); // issued but never connected
    assert(f.provider.connect(name, host.id));
    f.advance(MEETING_WARNING_MS);
    await f.service.workOne();
    const late = await f.service.join(guest, active.id);
    assert.equal(meetingClock(active.warnAt!, active.expiresAt!, late.status.serverNow).remainingSeconds, 1800);
    f.advance(MEETING_DURATION_MS - MEETING_WARNING_MS - MEETING_CLOSE_LEAD_MS);
    f.provider.failTerminate = true;
    assert(await f.service.workOne());
    assert(f.provider.rooms.has(name));
    assert.equal((await f.service.status()).session?.phase, "closing");
    await assert.rejects(f.service.join(host, active.id), { code: "MEETING_ENDED" });
    f.advance(1000);
    assert(await f.service.workOne());
    assert(!f.provider.rooms.has(name));
    assert.deepEqual(f.provider.revoked.get(name), new Set([host.id, guest.id]));
    assert.equal((await f.service.status()).session?.reason, "expired");
  } finally { await f.db.close(); }
});

test("legacy block sessions stay out of the shared room and remain eligible for cleanup", async () => {
  const f = await fixture();
  try {
    const legacyId = randomUUID();
    const legacyRoom = `ih-meeting-${legacyId}`;
    const now = new Date(f.clock());
    await f.db.pool.query(`INSERT INTO ideahub_private.meeting_sessions
      (id, idea_id, room_name, opened_by, created_at, next_action_at) VALUES ($1, $2, $3, $4, $5, $5)`,
    [legacyId, f.idea.id, legacyRoom, host.id, now]);
    assert(await f.service.workOne(legacyId));
    await f.db.pool.query("INSERT INTO ideahub_private.meeting_issued_identities VALUES ($1, $2)", [legacyId, host.id]);

    assert.equal((await f.service.status()).session, null);
    await assert.rejects(f.service.join(host, legacyId), { code: "MEETING_ENDED" });
    const shared = (await f.service.start(host.id, null)).session!;
    await f.ideas.deleteIdea(f.idea.id, host.id);
    f.advance(1000);
    assert(await f.service.workOne());
    assert(!f.provider.rooms.has(legacyRoom));
    assert.deepEqual(f.provider.revoked.get(legacyRoom), new Set([host.id]));
    assert.equal((await f.service.join(guest, shared.id)).status.session?.id, shared.id);
  } finally { await f.db.close(); }
});

test("a worker can recover from a lost lease holder and close a room that nobody joined", async () => {
  const f = await fixture();
  try {
    const id = await f.store.reserve(host.id, null, f.clock);
    const lease = await f.store.claim(f.clock());
    assert.equal(lease?.id, id);
    await f.provider.create(lease!.room_name); // provider succeeded before the worker died
    assert.equal(await f.service.workOne(), false);
    f.advance(12_000);
    assert(await f.service.workOne());
    assert.equal(f.provider.created, 1);
    assert.equal((await f.service.status()).session?.phase, "active");
    f.advance(MEETING_GRACE_MS - 12_000);
    assert(await f.service.workOne());
    assert.equal((await f.service.status()).session?.reason, "empty");
  } finally { await f.db.close(); }
});
