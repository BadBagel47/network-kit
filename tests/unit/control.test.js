// The admin page's controls (F-003, F-004, F-008, F-026): settings, shares,
// budget, cost, and what rooms do with the admin page's word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSettings, shares, budgetState, gameStatus, estimateCost, gameNotices, effectiveMode, NOTICE_TEXT } from '../../admin/control.js';
import { AdminStore } from '../../admin/store.js';
import { buildUsage, lastDays } from '../../admin/analytics.js';
import { createRoomServer } from '../../src/server/worker.js';
import { gameClosedText, CLOSE } from '../../src/shared/protocol.js';
import { connect, cmd, send } from './fake-host.js';
import { setup, CREW } from './setup.js';

const NOW = Date.UTC(2026, 10, 18, 12);
const usageWith = (perGame) => {
  const dates = lastDays(NOW, 31);
  const shapes = { workers: { day: 'date', owner: 'scriptName', values: { sum: ['requests'] } } };
  const rows = Object.entries(perGame).map(([name, n]) => ({ sum: { requests: n }, dimensions: { date: '2026-11-18', scriptName: name } }));
  return buildUsage({ now: NOW, dates, shapes, results: { workers: rows } });
};

test('settings are cleaned; closing automatically is off unless turned on', () => {
  const s = normalizeSettings({ account: { plan: 'weird', capUsd: '7' }, games: { vattigt: { mode: 'until', until: '2026-11-19T06:00:00Z', share: 150 }, 'Bad Name!': {} } });
  assert.deepEqual(s.account, { plan: 'free', capUsd: 7, autoClose: false, timerMinutes: 60, timerThen: 'off' });
  assert.deepEqual(Object.keys(s.games), ['vattigt']);
  assert.equal(s.games.vattigt.share, 100);
});

test('Q5: games without a share split the rest equally', () => {
  const s = normalizeSettings({ games: { a: { share: 50 } } });
  assert.deepEqual(shares(s, ['a', 'b', 'c']), { a: 50, b: 25, c: 25 });
  assert.deepEqual(shares(normalizeSettings({}), ['x', 'y']), { x: 50, y: 50 });
});

test('F-004: a game over its share is closed for the day only when automatic closing is on', () => {
  const usage = usageWith({ vattigt: 60_000, 'network-kit-demo': 10_000 });
  const off = normalizeSettings({});
  const budget = budgetState(off, usage);
  assert.match(budget.over.vattigt, /Worker requests/);
  assert.equal(budget.over['network-kit-demo'], undefined);
  assert.equal(gameStatus(off, budget, 'vattigt', NOW).open, true, 'shown, not acted on');
  const on = normalizeSettings({ account: { autoClose: true } });
  const closed = gameStatus(on, budgetState(on, usage), 'vattigt', NOW);
  assert.deepEqual([closed.open, closed.reason, closed.until], [false, 'budget', '2026-11-19T00:00:00.000Z']);
  assert.equal(gameStatus(on, budgetState(on, usage), 'vattigt', NOW + 86_400_000).open, true, 'open again the next day');
});

test('F-003, F-067: no new players and an emergency stop; off until and private only are gone', () => {
  const s = normalizeSettings({ games: {
    a: { mode: 'off' }, b: { mode: 'until', until: '2026-11-18T18:00:00Z' }, c: { privateOnly: true }, d: { stopped: true, mode: 'on' },
    e: { mode: 'until', until: '2026-11-18T06:00:00Z' },
  } }, NOW);
  assert.equal(gameStatus(s, null, 'a', NOW).reason, 'off');
  assert.equal(s.games.b.mode, 'off', 'an old "off until" still in the future becomes No new players');
  assert.equal(s.games.e.mode, 'on', 'one that has passed becomes On');
  assert.equal(s.games.c.privateOnly, undefined, 'private only is removed');
  assert.equal(gameStatus(s, null, 'c', NOW).open, true);
  assert.deepEqual([gameStatus(s, null, 'd', NOW).reason, gameStatus(s, null, 'd', NOW).stopped], ['stopped', true]);
  assert.equal(gameStatus(s, null, 'unknown', NOW).open, true);
});

test('F-067: a timer opens the game until a time, then No new players or an emergency stop', () => {
  const until = '2026-11-18T13:00:00.000Z'; // NOW is 12:00
  const s = normalizeSettings({ games: {
    a: { mode: 'timer', timer: { until } },
    b: { mode: 'timer', timer: { until, then: 'stop' } },
    c: { mode: 'timer' },
  } }, NOW);
  assert.deepEqual(s.games.a.timer, { until, then: 'off' }, 'No new players is the default afterwards');
  assert.equal(s.games.c.mode, 'off', 'a timer without a time is No new players');
  assert.equal(gameStatus(s, null, 'a', NOW).open, true);
  assert.equal(gameStatus(s, null, 'b', NOW).open, true);
  const after = Date.parse(until) + 1;
  assert.deepEqual([gameStatus(s, null, 'a', after).reason, gameStatus(s, null, 'a', after).stopped], ['off', false]);
  assert.deepEqual([gameStatus(s, null, 'b', after).reason, gameStatus(s, null, 'b', after).stopped], ['stopped', true]);
  assert.equal(effectiveMode(s.games.b, after), 'stop');
});

test('F-067: a timer per mode; a stop when it ends stops only that mode', () => {
  const until = '2026-11-18T13:00:00.000Z';
  const s = normalizeSettings({ games: { bricks: { mode: 'off', modes: {
    solo: { mode: 'timer', timer: { until } },
    duo: { mode: 'timer', timer: { until, then: 'stop' } },
  } } } }, NOW);
  // A mode can only close more: with the game on No new players, a mode's timer does not open it.
  assert.equal(gameStatus(s, null, 'bricks', NOW, 'solo').open, false);
  s.games.bricks.mode = 'on';
  assert.equal(gameStatus(s, null, 'bricks', NOW, 'solo').open, true);
  const after = Date.parse(until) + 1;
  assert.equal(gameStatus(s, null, 'bricks', after, 'solo').reason, 'off');
  assert.equal(gameStatus(s, null, 'bricks', after, 'duo').stopped, true);
  assert.equal(gameStatus(s, null, 'bricks', after).open, true, 'the game itself is not stopped');
});

test('F-067: players are warned ten minutes before a timer ends and told when it has ended', () => {
  const until = '2026-11-18T13:00:00.000Z';
  const end = Date.parse(until);
  const s = normalizeSettings({ games: { bricks: { mode: 'timer', timer: { until }, modes: { duo: { mode: 'timer', timer: { until, then: 'stop' } } } } } }, NOW);
  const kinds = (t, mode = null) => gameNotices(s, null, 'bricks', t, [], mode).map((n) => [n.kind, n.title]);
  assert.deepEqual(kinds(end - 11 * 60_000), []);
  assert.deepEqual(kinds(end - 9 * 60_000, 'duo'), [['timer-soon', 'Open play ends soon'], ['timer-stop-soon', 'The game stops soon']]);
  assert.deepEqual(kinds(end - 9 * 60_000), [['timer-soon', 'Open play ends soon'], ['timer-stop-soon', 'The game stops soon (duo)']], 'without a mode, every mode is named');
  assert.deepEqual(kinds(end + 60_000, 'solo'), [['timer-ended', 'Open play has ended']]);
  assert.deepEqual(kinds(end + 60_000, 'duo').map(([k]) => k), ['timer-ended', 'timer-stopped']);
  assert.deepEqual(kinds(end + 61 * 60_000), [], 'not after an hour');
  const [soon] = gameNotices(s, null, 'bricks', end - 60_000, [], 'solo');
  assert.equal(soon.until, until);
  assert.match(soon.id, /^timer-soon-game-/);
});

test('F-008: the cost on the Paid plan, and the monthly cap', () => {
  assert.equal(estimateCost({}).usd, 5);
  const c = estimateCost({ workerRequests: 20_000_000, doDuration: 1_400_000 });
  assert.equal(c.usd, 5 + 3 + 12.5);
  const usage = usageWith({ vattigt: 30_000_000 });
  const paid = normalizeSettings({ account: { plan: 'paid', capUsd: 10, autoClose: true } });
  const b = budgetState(paid, usage);
  assert.equal(b.cost.usd, 11);
  assert.match(b.over.vattigt, /cap/);
  assert.equal(gameStatus(paid, b, 'vattigt', NOW).reason, 'budget');
});

test('F-026: players are told why in plain words', () => {
  assert.equal(gameClosedText('stopped'), 'The game was stopped by its owner.');
  assert.match(gameClosedText('budget', '2026-11-19T00:00:00Z'), /used up today's free quota\. It opens again at /);
  assert.equal(gameClosedText('something-else'), null);
});

test('the store keeps settings and turns the budget check on and off', async () => {
  const data = new Map();
  let alarm = null;
  const storage = {
    get: async (k) => data.get(k), put: async (k, v) => void data.set(k, v),
    list: async ({ prefix }) => new Map([...data].filter(([k]) => k.startsWith(prefix))),
    setAlarm: async (at) => void (alarm = at), deleteAlarm: async () => void (alarm = null),
  };
  const usage = usageWith({ vattigt: 90_000 });
  const store = new AdminStore({ storage }, {}, { now: () => NOW, analytics: { usage: async () => usage } });
  const put = (body) => store.fetch(new Request('https://store/settings', { method: 'PUT', body: JSON.stringify(body) }));
  await put({ account: { autoClose: true }, games: { vattigt: { share: 50 } } });
  assert.ok(alarm, 'the budget is read every few minutes while closing is on');
  await store.alarm();
  const status = await (await store.fetch(new Request('https://store/status?game=vattigt'))).json();
  assert.equal(status.reason, 'budget');
  await put({ account: { autoClose: false } });
  assert.equal(alarm, null);
  assert.equal((await (await store.fetch(new Request('https://store/status?game=vattigt'))).json()).open, true);
});

// ------------------------------------------------- in the rooms (F-003)

test('F-003: a closed game turns newcomers away, lets those already in come back, and refuses a new round', async () => {
  const { world, core, owner } = await setup(CREW);
  const a = await connect(world, core, { name: 'A' });
  world.word = { open: false, reason: 'until', until: '2026-11-19T06:00:00Z', privateOnly: false, stopped: false };
  core.host = world.host();
  const late = await connect(world, core, { name: 'Late' });
  assert.equal(late.closedWith.code, CLOSE.GAME_CLOSED);
  assert.deepEqual(late.last('denied'), { t: 'denied', code: CLOSE.GAME_CLOSED, reason: 'until', until: '2026-11-19T06:00:00Z' });
  const back = await connect(world, core, { name: 'A', pk: a.pk });
  assert.equal(back.id, a.id, 'an admitted participant comes back');
  await cmd(core, owner, 'start');
  assert.equal(owner.last('err').code, 'game-closed');
  assert.equal(core.state.phase, 'lobby');
});

test('F-003: an emergency stop closes running rooms', async () => {
  const { world, core, owner, created } = await setup(CREW);
  const withKey = await connect(world, core, { name: 'Invited', key: created.keys.player.k });
  assert.ok(withKey.id);
  await cmd(core, owner, 'start');
  world.word = { open: false, reason: 'stopped', stopped: true };
  core.host = world.host();
  await world.advance(31_000);
  await cmd(core, owner, 'pause');
  assert.equal(core.state.closed?.reason, 'stopped');
  assert.equal(withKey.closedWith.code, CLOSE.GAME_CLOSED);
});

test('F-003: a closed game refuses new rooms at the Worker; an unreachable admin page leaves it open', async () => {
  const env = (status) => ({
    ROOMS: { idFromName: (n) => n, get: () => ({ fetch: async () => Response.json({ code: 'ABCD', ownerKey: 'k', keys: {} }) }) },
    ADMIN: { status: async () => { if (status instanceof Error) throw status; return status; } },
  });
  const server = createRoomServer({ admin: { binding: 'ADMIN', game: 'vattigt' } });
  const closed = await server.fetch(new Request('https://x/rooms', { method: 'POST', body: '{}' }), env({ open: false, reason: 'budget', until: 'u' }));
  assert.equal(closed.status, 503);
  assert.deepEqual(await closed.json(), { error: 'budget', until: 'u' });
  const server2 = createRoomServer({ admin: { binding: 'ADMIN', game: 'vattigt' } });
  const open = await server2.fetch(new Request('https://x/rooms', { method: 'POST', body: '{}' }), env(new Error('down')));
  assert.equal(open.status, 200);
});

// ------------------------------------------------- F-057 modes, F-058 admin passes

test('F-057: a mode can be closed on its own; it never opens what the game has closed', () => {
  const s = normalizeSettings({ games: { bricks: { modes: { solo: { mode: 'off' }, duo: { mode: 'on' }, 'Bad!': {} } } } });
  assert.deepEqual(Object.keys(s.games.bricks.modes), ['solo', 'duo']);
  assert.equal(gameStatus(s, null, 'bricks', NOW, 'solo').reason, 'off');
  assert.equal(gameStatus(s, null, 'bricks', NOW, 'duo').open, true);
  assert.equal(gameStatus(s, null, 'bricks', NOW).open, true, 'the game itself is open');
  const off = normalizeSettings({ games: { bricks: { mode: 'off', modes: { solo: { mode: 'on' } } } } });
  assert.equal(gameStatus(off, null, 'bricks', NOW, 'solo').open, false);
});

function storeWith(now = () => NOW) {
  const data = new Map();
  const storage = {
    get: async (k) => data.get(k), put: async (k, v) => void data.set(k, v),
    delete: async (keys) => { for (const k of [].concat(keys)) data.delete(k); },
    list: async ({ prefix }) => new Map([...data].filter(([k]) => k.startsWith(prefix)).sort()),
    setAlarm: async () => {}, deleteAlarm: async () => {},
  };
  return new AdminStore({ storage }, {}, { now });
}

test('F-058, F-068: a game link is for one game, lasts 7 days unless chosen, and can be revoked', async () => {
  let t = NOW;
  const store = storeWith(() => t);
  const call = async (path, method = 'GET', body) => (await store.fetch(new Request(`https://store${path}`, { method, body: body && JSON.stringify(body) }))).json();
  const { token, pass } = await call('/passes', 'POST', { game: 'bricks', label: 'Pixel' });
  assert.match(token, /^[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{43}$/);
  assert.equal(pass.hash, undefined, 'the secret is not shown again');
  assert.equal((await call('/check-pass', 'POST', { game: 'bricks', token })).valid, true);
  assert.equal((await call('/check-pass', 'POST', { game: 'vattigt', token })).valid, false, 'one game only');
  assert.equal((await call('/check-pass', 'POST', { game: 'bricks', token: `${token}x` })).valid, false);
  const list = await call('/passes');
  assert.deepEqual(list.map((p) => [p.game, p.label]), [['bricks', 'Pixel']]);
  assert.equal(list[0].hash, undefined);
  await call(`/passes/${pass.id}`, 'DELETE');
  assert.equal((await call('/check-pass', 'POST', { game: 'bricks', token })).valid, false, 'revoked');
  const second = await call('/passes', 'POST', { game: 'bricks' });
  const hour = await call('/passes', 'POST', { game: 'bricks', hours: 1 });
  const long = await call('/passes', 'POST', { game: 'bricks', hours: 10_000 });
  assert.equal(long.pass.expires - long.pass.created, 90 * 86_400_000, 'at most 90 days');
  t += 2 * 3_600_000;
  assert.equal((await call('/check-pass', 'POST', { game: 'bricks', token: hour.token })).valid, false, 'an hour has passed');
  assert.equal((await call('/check-pass', 'POST', { game: 'bricks', token: second.token })).valid, true);
  t = NOW + 7 * 86_400_000 + 1;
  assert.equal((await call('/check-pass', 'POST', { game: 'bricks', token: second.token })).valid, false, 'expired after 7 days');
  assert.equal((await call('/check-pass', 'POST', { game: 'bricks', token: long.token })).valid, true);
});

test('F-058: with an admin pass the owner creates, joins and starts while public play is off, not after a stop', async () => {
  const { world, core, owner } = await setup(CREW);
  world.word = { open: false, reason: 'off', until: null, privateOnly: false, stopped: false };
  core.host = { ...world.host(), checkAdminPass: async (t) => t === 'good.pass-xxxxxxxxxxxxxxxxxxxxx' };
  const stranger = await connect(world, core, { name: 'Stranger' });
  assert.equal(stranger.closedWith.code, CLOSE.GAME_CLOSED);
  const ws = new (await import('./fake-host.js')).FakeSocket('Admin');
  world.socketList.push(ws);
  core.opened(ws);
  await core.message(ws, JSON.stringify({ t: 'hello', v: 3, pk: 'admin-player-key-xxxxxxx', sid: 's1', name: 'Admin', adminPass: 'good.pass-xxxxxxxxxxxxxxxxxxxxx' }));
  assert.ok(ws.last('welcome'), 'the admin gets in');
  await cmd(core, owner, 'start');
  assert.equal(owner.last('err').code, 'game-closed', 'the owner of the room has no pass');
  await cmd(core, owner, 'handover', { id: ws.last('welcome').you.id }); // the admin runs the game now
  await core.message(ws, JSON.stringify({ t: 'cmd', n: 2, c: 'host-ready' }));
  await core.message(ws, JSON.stringify({ t: 'cmd', n: 3, c: 'start' }));
  assert.notEqual(core.state.phase, 'lobby', 'the admin starts the round');
  world.word = { open: false, reason: 'stopped', stopped: true, privateOnly: false };
  core.host = { ...world.host(), checkAdminPass: async () => true };
  const again = await connect(world, core, { name: 'Late' });
  assert.equal(again.closedWith.code, CLOSE.GAME_CLOSED, 'a stop stops everyone');
});

test('F-057, F-058: pages ask whether a mode is open without waking a room; a pass opens it', async () => {
  const asked = [];
  const env = {
    ROOMS: { idFromName: () => { throw new Error('no room may be woken'); } },
    ADMIN: {
      status: async (game, mode) => (asked.push([game, mode]), mode === 'solo' ? { open: false, reason: 'off', until: null, stopped: false } : { open: true }),
      checkPass: async (game, token) => token === 'ok.token-xxxxxxxxxxxxxxxxxxxxxxx',
    },
  };
  const server = createRoomServer({ admin: { binding: 'ADMIN', game: 'bricks', mode: 'duo' } });
  const solo = await (await server.fetch(new Request('https://x/rooms/status?mode=solo'), env)).json();
  assert.deepEqual(solo, { open: false, reason: 'off', until: null, notices: [] });
  const withPass = await (await server.fetch(new Request('https://x/rooms/status?mode=solo', { headers: { 'x-admin-pass': 'ok.token-xxxxxxxxxxxxxxxxxxxxxxx' } }), env)).json();
  assert.deepEqual(withPass, { open: true, reason: 'admin', until: null, notices: [] });
  assert.deepEqual(asked[0], ['bricks', 'solo']);
  // Creating a room asks for the rooms' own mode.
  env.ROOMS = { idFromName: (n) => n, get: () => ({ fetch: async () => Response.json({ code: 'ABCDEF', ownerKey: 'k', keys: {} }) }) };
  await server.fetch(new Request('https://x/rooms', { method: 'POST', body: '{}' }), env);
  assert.deepEqual(asked.at(-1), ['bricks', 'duo']);
});

// ------------------------------------------------- notices (F-065, F-066)

test('F-065: players are warned at 90 % of the share, and told when the game has closed for the day', () => {
  const on = normalizeSettings({ account: { autoClose: true }, games: { vattigt: { share: 50 }, demo: { share: 50 } } });
  // Worker requests: 100k a day, so each game may use 50k; 46k is past 90 %.
  const budget = budgetState(on, usageWith({ vattigt: 46_000, demo: 10_000 }));
  assert.match(budget.near.vattigt, /Worker requests/);
  assert.equal(budget.near.demo, undefined);
  const [soon] = gameNotices(on, budget, 'vattigt', NOW);
  assert.equal(soon.kind, 'budget-soon');
  assert.equal(soon.id, 'budget-soon-2026-11-18', 'once per day');
  assert.equal(soon.until, '2026-11-19T00:00:00.000Z');
  assert.match(soon.text, /\{until\}/);
  assert.deepEqual(gameNotices(on, budget, 'demo', NOW), []);
  const over = budgetState(on, usageWith({ vattigt: 51_000 }));
  assert.equal(over.near.vattigt, undefined, 'past the share it is closed, not near');
  assert.equal(gameNotices(on, over, 'vattigt', NOW)[0].kind, 'budget-closed');
  // Without Cloudflare limiting nothing closes, so nobody is warned.
  assert.deepEqual(gameNotices(normalizeSettings({}), budget, 'vattigt', NOW), []);
  // A budget from yesterday says nothing about today.
  assert.deepEqual(gameNotices(on, { ...budget, day: '2026-11-17' }, 'vattigt', NOW), []);
});

test('F-065: on the Paid plan players are warned when the month nears the cap', () => {
  const paid = normalizeSettings({ account: { autoClose: true, plan: 'paid', capUsd: 5 } });
  const budget = budgetState(paid, usageWith({ vattigt: 10 }));
  assert.equal(budget.cost.usd, 5, 'the base price');
  assert.ok(budget.over.vattigt, 'the cap is reached at 5 USD');
  const higher = budgetState(normalizeSettings({ account: { autoClose: true, plan: 'paid', capUsd: 5.5 } }), usageWith({ vattigt: 10 }));
  assert.ok(higher.near.vattigt, '5 of 5.5 is past 90 %');
});

test("F-066: the owner's messages reach one game or every game until they end, and can be removed", async () => {
  let t = NOW;
  const store = storeWith(() => t);
  const call = async (path, method = 'GET', body) => (await store.fetch(new Request(`https://store${path}`, { method, body: body && JSON.stringify(body) }))).json();
  const one = await call('/messages', 'POST', { game: 'bricks', text: '  Server  update tonight ', minutes: 30, level: 'warning' });
  assert.equal(one.text, 'Server update tonight');
  t += 1_000;
  await call('/messages', 'POST', { game: '*', text: 'Hello everyone', minutes: 120 });
  assert.equal((await call('/messages', 'POST', { game: 'Bad!', text: 'x' })).error, 'bad-game');
  assert.equal((await call('/messages', 'POST', { game: 'bricks', text: ' ' })).error, 'no-text');
  const bricks = await call('/status?game=bricks');
  assert.deepEqual(bricks.notices.map((n) => [n.kind, n.level, n.text]), [['message', 'warning', 'Server update tonight'], ['message', 'info', 'Hello everyone']]);
  assert.deepEqual((await call('/status?game=vattigt')).notices.map((n) => n.text), ['Hello everyone']);
  t += 31 * 60_000;
  assert.deepEqual((await call('/status?game=bricks')).notices.map((n) => n.text), ['Hello everyone'], 'the first has ended');
  const [left] = await call('/messages');
  await call(`/messages/${left.id}`, 'DELETE');
  assert.deepEqual((await call('/status?game=bricks')).notices, []);
  const short = await call('/messages', 'POST', { game: 'bricks', text: 'x', minutes: 1 });
  assert.equal(short.until - short.created, 5 * 60_000, 'at least five minutes');
});

test('F-066: pages get the notices with the status, open or closed, cleaned', async () => {
  const notices = [
    { id: 'budget-soon-2026-11-18', kind: 'budget-soon', level: 'warning', title: 'Closing soon for today', text: 'Soon {until}.', until: '2026-11-19T00:00:00.000Z', extra: 'dropped' },
    { kind: 'message', text: 'no id, dropped' },
  ];
  const env = { ADMIN: { status: async () => ({ open: false, reason: 'off', until: null, stopped: false, notices }), checkPass: async () => false } };
  const server = createRoomServer({ admin: { binding: 'ADMIN', game: 'bricks' } });
  const body = await (await server.fetch(new Request('https://x/rooms/status'), env)).json();
  assert.equal(body.open, false);
  assert.deepEqual(body.notices, [{ id: 'budget-soon-2026-11-18', kind: 'budget-soon', level: 'warning', title: 'Closing soon for today', text: 'Soon {until}.', until: '2026-11-19T00:00:00.000Z' }]);
  for (const kind of ['budget-soon', 'budget-closed', 'timer-soon', 'timer-ended', 'timer-stop-soon', 'timer-stopped']) assert.ok(NOTICE_TEXT[kind].text.length > 20, kind);
});

// ------------------------------------------------- game links in rooms (F-068)

test('F-068: invitations from a room made with a game link get past No new players while the link is valid', async () => {
  const GOOD = 'good.pass-xxxxxxxxxxxxxxxxxxxxx';
  let valid = true;
  const { world, core, created } = await setup(CREW);
  world.word = { open: false, reason: 'off', until: null, stopped: false };
  core.host = { ...world.host(), checkAdminPass: async (t) => valid && t === GOOD };
  // The owner's page comes back with its game link: the room is now a game-link room.
  const owner = await connect(world, core, { name: 'Owner', owner: created.ownerKey, pk: 'owner-player-key-xxxxxxxx', sid: 's2', adminPass: GOOD });
  assert.ok(owner.last('welcome'));
  assert.equal(core.state.pass, GOOD);
  const friend = await connect(world, core, { name: 'Friend', key: created.keys.player.k });
  assert.ok(friend.last('welcome'), 'the invited friend gets in');
  const stranger = await connect(world, core, { name: 'Stranger' });
  assert.equal(stranger.closedWith.code, CLOSE.GAME_CLOSED, 'a room code alone is not an invitation');
  // The friend may start a round in this room (a rematch too).
  await cmd(core, owner, 'handover', { id: friend.id });
  await cmd(core, friend, 'host-ready');
  await cmd(core, friend, 'start');
  assert.notEqual(core.state.phase, 'lobby');
  // The view sent to the players never holds the link.
  assert.ok(!friend.sent.join('').includes(GOOD));
  // Revoked: new invitations stop working; those already in stay.
  valid = false;
  const late = await connect(world, core, { name: 'Late', key: created.keys.player.k });
  assert.equal(late.closedWith.code, CLOSE.GAME_CLOSED);
  // A stop beats the link.
  valid = true;
  world.word = { open: false, reason: 'stopped', stopped: true };
  core.host = { ...world.host(), checkAdminPass: async (t) => t === GOOD };
  const afterStop = await connect(world, core, { name: 'AfterStop', key: created.keys.viewer.k });
  assert.equal(afterStop.closedWith.code, CLOSE.GAME_CLOSED);
});

test('F-068: a room made without a game link lets no invited newcomer in while the game takes no new players', async () => {
  const { world, core, created } = await setup(CREW);
  world.word = { open: false, reason: 'off', until: null, stopped: false };
  core.host = { ...world.host(), checkAdminPass: async () => false };
  const friend = await connect(world, core, { name: 'Friend', key: created.keys.player.k });
  assert.equal(friend.closedWith.code, CLOSE.GAME_CLOSED);
  assert.equal(core.state.pass, undefined);
});

test('F-070: a game that asks the admin page counts as connected; its last contact is stored at most hourly', async () => {
  let t = NOW;
  const store = storeWith(() => t);
  const call = async (path, method = 'GET', body) => (await store.fetch(new Request(`https://store${path}`, { method, body: body && JSON.stringify(body) }))).json();
  assert.deepEqual((await call('/settings')).connected, {});
  await call('/status?game=bricks');
  await call('/check-pass', 'POST', { game: 'vattigt', token: 'x.y' });
  await call('/status?game=Bad!');
  assert.deepEqual((await call('/settings')).connected, { bricks: NOW, vattigt: NOW });
  t += 10 * 60_000;
  await call('/status?game=bricks');
  assert.equal((await call('/settings')).connected.bricks, NOW, 'not written again within the hour');
  t += 60 * 60_000;
  await call('/status?game=bricks');
  assert.equal((await call('/settings')).connected.bricks, t);
});

// ------------------------------------------------- run F (F-071, F-072, F-074)

test('F-074: changes are written to the log in Swedish, kept 90 days, and can be read per game', async () => {
  let t = NOW;
  const store = storeWith(() => t);
  const call = async (path, method = 'GET', body) => (await store.fetch(new Request(`https://store${path}`, { method, body: body && JSON.stringify(body) }))).json();
  await call('/settings', 'PUT', { games: { bricks: { mode: 'off' } } });
  t += 1000;
  await call('/settings', 'PUT', { account: { autoClose: true, timerMinutes: 30, timerThen: 'stop' }, games: { bricks: { mode: 'timer', timer: { until: '2026-11-18T20:00:00Z' }, stopped: true }, vattigt: {} } });
  t += 1000;
  await call('/messages', 'POST', { game: 'bricks', text: 'Hej', minutes: 60 });
  const all = await call('/log');
  assert.deepEqual(all.map((e) => e.text), [
    'Meddelande till bricks: Hej',
    'Nya timers: 30 min, sedan nödstopp',
    'Cloudflare limiting på',
    'vattigt lades till',
    'bricks: Inga nya spelare → Timer till 18 nov. 21:00, sedan inga nya spelare',
    'Nödstopp för bricks',
    'bricks lades till',
  ], 'newest first');
  assert.deepEqual((await call('/log?game=vattigt')).map((e) => e.text), ['vattigt lades till']);
  t += 91 * 86_400_000;
  assert.deepEqual(await call('/log'), [], 'older than 90 days is deleted');
});

test('B-088: a timer that runs out gets its own log line at its end; a restarted timer says so', async () => {
  let t = Date.parse('2026-11-19T10:00:00Z');
  const store = storeWith(() => t);
  const call = async (path, method = 'GET', body) => (await store.fetch(new Request(`https://store${path}`, { method, body: body && JSON.stringify(body) }))).json();
  const timer = (min) => ({ mode: 'timer', timer: { from: new Date(t).toISOString(), until: new Date(t + min * 60_000).toISOString(), then: 'off' } });
  await call('/settings', 'PUT', { games: { demo: timer(30) } });
  t += 10_000;
  await call('/settings', 'PUT', { games: { demo: timer(30) } }); // pressed again in the same minute
  assert.equal((await call('/log'))[0].text, 'demo: timern startades om, till 19 nov. 11:30');
  t = Date.parse('2026-11-19T10:45:00Z');
  await call('/status?game=demo');
  await call('/status?game=demo');
  const log = await call('/log');
  assert.equal(log.filter((e) => e.text.includes('gick ut')).length, 1, 'once');
  assert.equal(log[0].text, 'demo: timern gick ut, nu inga nya spelare');
  assert.equal(log[0].at, Date.parse('2026-11-19T10:30:10Z'), 'at the time it ran out');
  await call('/settings', 'PUT', { games: { demo: { mode: 'on' } } });
  assert.equal((await call('/log'))[0].text, 'demo: Inga nya spelare (timern gick ut 19 nov. 11:30) → På');
});

test('F-074, owner 2026-11-18: links no longer active stay listed 14 days; revoking and expiry are logged; last use is kept', async () => {
  let t = NOW;
  const store = storeWith(() => t);
  const call = async (path, method = 'GET', body) => (await store.fetch(new Request(`https://store${path}`, { method, body: body && JSON.stringify(body) }))).json();
  const a = await call('/passes', 'POST', { game: 'bricks', label: 'Pixel', hours: 1 });
  const b = await call('/passes', 'POST', { game: 'bricks', label: 'Kompis' });
  assert.equal((await call('/check-pass', 'POST', { game: 'bricks', token: b.token })).valid, true);
  assert.equal((await call('/passes')).find((p) => p.label === 'Kompis').lastUsed, NOW);
  await call(`/passes/${b.pass.id}`, 'DELETE');
  assert.equal((await call('/check-pass', 'POST', { game: 'bricks', token: b.token })).valid, false, 'revoked');
  t += 2 * 3_600_000; // the hour-long link has expired
  assert.deepEqual(await call('/passes'), [], 'only active links by default');
  const folded = await call('/passes?all=1');
  assert.deepEqual(folded.map((p) => [p.label, p.state]).sort(), [['Kompis', 'revoked'], ['Pixel', 'expired']]);
  const texts = (await call('/log')).map((e) => e.text);
  assert.ok(texts.includes('Spellänk till Kompis återkallad (bricks)'));
  assert.ok(texts.includes('Spellänk till Pixel gick ut (bricks)'));
  assert.equal(texts.filter((x) => x.startsWith('Spellänk skapad')).length, 2);
  await call('/passes?all=1');
  assert.equal((await call('/log')).filter((e) => e.text.includes('gick ut')).length, 1, 'expiry is logged once');
  t += 15 * 86_400_000;
  assert.deepEqual(await call('/passes?all=1'), [], 'gone after 14 days');
  assert.equal(a.pass.game, 'bricks');
});

test('F-074: a game tells its network-kit version when it asks for its status', async () => {
  const store = storeWith();
  const call = async (path) => (await store.fetch(new Request(`https://store${path}`))).json();
  await call('/status?game=bricks&version=0.12.0');
  await call('/status?game=vattigt&version=not-a-version');
  assert.deepEqual((await call('/settings')).versions, { bricks: '0.12.0' });
});

test('F-072: rooms and players now and the peak today, from open connections', async () => {
  const { activityFrom } = await import('../../admin/analytics.js');
  const now = Date.parse('2026-11-18T12:07:00Z');
  const ns = new Map([['ns-b', 'bricks'], ['ns-v', 'vattigt']]);
  const row = (n, o, at, c) => ({ max: { activeWebsocketConnections: c }, dimensions: { namespaceId: n, objectId: o, datetimeFiveMinutes: at } });
  const rows = [
    row('ns-b', 'r1', '2026-11-18T09:00:00Z', 4), row('ns-b', 'r2', '2026-11-18T09:00:00Z', 4), // peak: 8
    row('ns-b', 'r1', '2026-11-18T12:00:00Z', 3), row('ns-b', 'r2', '2026-11-18T12:00:00Z', 2),
    row('ns-b', 'r3', '2026-11-18T11:55:00Z', 1),
    row('ns-v', 'r9', '2026-11-18T08:00:00Z', 2), // nobody now
    row('ns-v', 'r8', '2026-11-18T12:00:00Z', 0),
  ];
  assert.deepEqual(activityFrom(rows, ns, now), {
    bricks: { rooms: 2, players: 5, peak: 8, at: '2026-11-18T12:00:00.000Z' },
    vattigt: { rooms: 0, players: 0, peak: 2, at: null },
  });
});

test('B-080: a room made with a game link remembers it on the owner\'s very first hello, so invited friends get in', async () => {
  const GOOD = 'good.pass-xxxxxxxxxxxxxxxxxxxxx';
  const { FakeWorld } = await import('./fake-host.js');
  const world = new FakeWorld();
  const core = await world.core(CREW);
  world.word = { open: false, reason: 'off', until: null, stopped: false };
  core.host = { ...world.host(), checkAdminPass: async (t) => t === GOOD };
  const created = await core.create({}, 'ABCDEF');
  // As the page does it: the creator's first hello carries the owner key and the game link.
  const owner = await connect(world, core, { name: 'Owner', owner: created.ownerKey, adminPass: GOOD });
  assert.equal(core.state.ownerId, owner.id);
  assert.equal(core.state.pass, GOOD);
  const friend = await connect(world, core, { name: 'Friend', key: created.keys.player.k });
  assert.ok(friend.last('welcome'), 'the invited friend gets in');
});

test('B-109: a save from an older copy is refused, so one device cannot undo another (an emergency stop stays)', async () => {
  const store = storeWith();
  const call = async (path, method = 'GET', body) => {
    const res = await store.fetch(new Request(`https://store${path}`, { method, body: body && JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  const first = (await call('/settings')).body;
  assert.equal(first.rev, 0);
  // The phone stops the game.
  const phone = structuredClone(first.settings);
  phone.games.bricks = { mode: 'on', stopped: true };
  assert.equal((await call('/settings', 'PUT', { rev: first.rev, settings: phone })).status, 200);
  // The computer, still on the old copy, changes a share: refused.
  const computer = structuredClone(first.settings);
  computer.games.bricks = { mode: 'on', share: 30 };
  const stale = await call('/settings', 'PUT', { rev: first.rev, settings: computer });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.settings.games.bricks.stopped, true, 'the refusal carries the current settings');
  // Made again on the current settings, both changes stand.
  const again = structuredClone(stale.body.settings);
  again.games.bricks.share = 30;
  assert.equal((await call('/settings', 'PUT', { rev: stale.body.rev, settings: again })).status, 200);
  const now = (await call('/settings')).body.settings.games.bricks;
  assert.equal(now.stopped, true);
  assert.equal(now.share, 30);
});

test('F-098: Cloudflare limiting closes running rooms too, but not one opened with a game link', async () => {
  const { world, core, owner, created } = await setup(CREW);
  await connect(world, core, { name: 'Invited', key: created.keys.player.k });
  await cmd(core, owner, 'start');
  world.word = { open: false, reason: 'budget', stopped: false, until: null };
  core.host = world.host();
  await world.advance(31_000);
  await cmd(core, owner, 'pause');
  assert.equal(core.state.closed?.reason, 'budget');

  const kept = await setup(CREW);
  kept.core.state.pass = 'pass.token';
  kept.world.word = { open: false, reason: 'budget', stopped: false, until: null };
  kept.core.host = { ...kept.world.host(), checkAdminPass: async () => true };
  await kept.world.advance(31_000);
  await cmd(kept.core, kept.owner, 'pause');
  assert.equal(kept.core.state.closed, null, 'a game-link room plays on');
});

test('F-098: a host-run room that keeps getting messages with nobody to receive them closes', async () => {
  const { world, core, owner } = await setup(CREW);
  for (let i = 0; i < 4; i += 1) {
    await send(core, owner, { t: 'msg', d: { x: i } });
    await world.advance(2 * 60_000);
  }
  await send(core, owner, { t: 'msg', d: { x: 'last' } });
  assert.equal(core.state.closed?.reason, 'alone');
});

test('F-098, F-100: the admin page counts a game\'s new rooms across Worker instances; past the limit the Worker refuses', async () => {
  const { ROOMS_PER_HOUR, ROOMS_PER_VISITOR_HOUR } = await import('../../admin/store.js');
  const store = storeWith();
  const created = async (visitor) => (await store.fetch(new Request('https://store/room-created', { method: 'POST', body: JSON.stringify({ game: 'bricks', visitor }) }))).json();
  for (let i = 0; i < ROOMS_PER_VISITOR_HOUR; i += 1) assert.equal((await created('1.2.3.4')).ok, true);
  assert.deepEqual(await created('1.2.3.4'), { ok: false, reason: 'too-many-rooms' }, 'one visitor\'s hour (B-129: 6, far below the game\'s 60)');
  for (let i = ROOMS_PER_VISITOR_HOUR; i < ROOMS_PER_HOUR; i += 1) assert.equal((await created(`10.0.0.${i}`)).ok, true);
  assert.equal((await created('10.9.9.9')).ok, false, 'the game\'s hour');
  const settings = await (await store.fetch(new Request('https://store/settings'))).json();
  assert.equal(settings.roomsRefused.bricks, 2, 'refusals counted for the game\'s card (B-129)');
  assert.ok(![...(await store.storage?.list?.({ prefix: 'ra:' }) ?? new Map()).keys()].some((k) => k.includes('1.2.3.4')), 'no address in the keys');

  // The Worker asks before it makes a room, and passes the visitor by /64.
  let asked = null;
  const env = {
    ADMIN: { status: async () => ({ open: true, notices: [] }), checkPass: async () => false, roomCreated: async (game, visitor) => { asked = visitor; return { ok: false, reason: 'too-many-rooms' }; } },
    ROOMS: { idFromName: () => { throw new Error('no room may be made'); } },
  };
  const server = createRoomServer({ admin: { binding: 'ADMIN', game: 'bricks' } });
  const res = await server.fetch(new Request('https://bricks.example/rooms', { method: 'POST', body: '{}', headers: { 'cf-connecting-ip': '2001:db8:1:2:aaaa:bbbb:cccc:dddd' } }), env);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error, 'too-many-rooms');
  assert.equal(asked, '2001:db8:1:2::/64');
  // B-160: a browser with a tester link sends it, and the Worker passes it on with the count.
  let passed = null;
  env.ADMIN.roomCreated = async (game, visitor, tester) => { passed = tester; return { ok: false, reason: 'too-many-rooms' }; };
  await server.fetch(new Request('https://bricks.example/rooms', { method: 'POST', body: JSON.stringify({ tester: 'pt_abcdefgh.0123456789abcdefghijklmnopqrstuv' }) }), env);
  assert.equal(passed, 'pt_abcdefgh.0123456789abcdefghijklmnopqrstuv');
  await server.fetch(new Request('https://bricks.example/rooms', { method: 'POST', body: JSON.stringify({ tester: 'pto_demo.key' }) }), env);
  assert.equal(passed, undefined, 'only a tester link, not Open test or anything else');
  // An admin page without the count (older) leaves the game as it was.
  delete env.ADMIN.roomCreated;
  env.ROOMS = { idFromName: (n) => n, get: () => ({ fetch: async () => Response.json({ code: 'ABCDEF', ownerKey: 'k', keys: {} }) }) };
  assert.equal((await server.fetch(new Request('https://bricks.example/rooms', { method: 'POST', body: '{}' }), env)).status, 200);
});
