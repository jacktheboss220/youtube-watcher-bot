// Run: node test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const lib = require('./lib.js');

test('reads channel tabs and video ids', () => {
  assert.equal(lib.channelTab('https://www.youtube.com/@name/shorts'), '@name/shorts');
  assert.equal(lib.channelTab('https://www.youtube.com/channel/UC123/streams/'), 'channel/UC123/streams');
  assert.equal(lib.channelTab('https://www.youtube.com/@name'), null);
  assert.equal(lib.videoId('/watch?v=abcdefghijk&t=5s'), 'abcdefghijk');
  assert.equal(lib.videoId('/shorts/abc_def-hij'), 'abc_def-hij');
  assert.equal(lib.videoId('/@name/videos'), null);
});

test('watched after 90% played, live only at the end', () => {
  const video = { played: 90, duration: 100, ended: false, live: false };
  assert.ok(lib.isWatched(video));
  assert.ok(!lib.isWatched({ ...video, played: 89 }));
  assert.ok(!lib.isWatched({ ...video, live: true }));
  assert.ok(lib.isWatched({ ...video, played: 0, ended: true }));
});

test('map has one square per video, grouped when there are too many', () => {
  const watched = { a: 1, b: 1, c: 1 };
  assert.deepEqual(lib.mapSquares(['a', 'd'], watched, 240).map((s) => s.part), [1, 0]);
  const grouped = lib.mapSquares(['a', 'b', 'c', 'd', 'e'], watched, 2);
  assert.deepEqual(grouped.map((s) => s.ids), [['a', 'b'], ['c', 'd', 'e']]);
  assert.equal(grouped[0].part, 1);
  assert.deepEqual(lib.mapSquares([], watched, 240), []);
});

test('picks the wanted quality, or the best below it', () => {
  const offered = ['hd1080', 'hd1080', 'hd720', 'small'].map((quality, i) => ({ quality, qualityLabel: i ? quality : '1080p Premium', formatId: String(i), isPlayable: true }));
  assert.deepEqual(lib.pickQuality(offered, 'lowest'), { quality: 'small', formatId: null });
  assert.deepEqual(lib.pickQuality(offered, 'hd720'), { quality: 'hd720', formatId: null });
  assert.deepEqual(lib.pickQuality(offered, 'hd2160'), { quality: 'hd1080', formatId: null }); // no 4K here
  assert.deepEqual(lib.pickQuality(offered, 'premium'), { quality: 'hd1080', formatId: '0' });
  offered[0].isPlayable = false; // not a Premium member: plain 1080p
  assert.deepEqual(lib.pickQuality(offered, 'premium'), { quality: 'hd1080', formatId: null });
  assert.equal(lib.pickQuality([], 'hd720'), null);
});

test('reads video lengths and adds them up', () => {
  assert.equal(lib.parseLength('4:05'), 245);
  assert.equal(lib.parseLength(' 1:02:47 '), 3767);
  assert.equal(lib.parseLength('LIVE'), 0);
  assert.deepEqual(lib.totalSeconds(['a', 'b'], { a: 100, b: 20 }), { seconds: 120, estimated: false });
  assert.deepEqual(lib.totalSeconds(['a', 'x'], { a: 100 }), { seconds: 200, estimated: true });
  assert.deepEqual(lib.totalSeconds(['x', 'y'], {}, 60), { seconds: 120, estimated: true });
  assert.equal(lib.formatTime({ seconds: 3900, estimated: false }), '1 h 5 min');
  assert.equal(lib.formatTime({ seconds: 90, estimated: true }), '≈ 2 min');
  assert.equal(lib.formatTime({ seconds: 0, estimated: false }), '');
});

// Loads background.js against a fake chrome API.
function start() {
  const data = {};
  const listeners = {};
  const log = [];
  const event = (name) => ({ addListener: (fn) => { listeners[name] = fn; } });
  const chrome = {
    storage: { onChanged: event('changed'), local: {
      get: async (defaults) => structuredClone({ ...defaults, ...data }),
      set: async (values) => { Object.assign(data, structuredClone(values)); },
      remove: async (name) => { delete data[name]; },
    } },
    windows: {
      create: async () => ({ tabs: [{ id: 7 }] }),
      getAll: async () => [{ id: 1 }, { id: 2 }],
      remove: async (id) => { log.push(`window ${id} closed`); },
    },
    tabs: {
      update: async (id, change) => { log.push(change); },
      remove: async () => { log.push('closed'); },
      onRemoved: event('removed'),
      onUpdated: event('updated'),
    },
    alarms: { create: async () => {}, clear: async () => {}, onAlarm: event('alarm') },
    scripting: { executeScript: async ({ target, func, args }) => {
      if (func.name === 'readQualities') return [{ result: [{ quality: 'hd720', qualityLabel: '720p' }, { quality: 'tiny', qualityLabel: '144p' }] }];
      if (func.name === 'setQuality') { log.push(`quality ${args[0]}`); return [{}]; }
      if (func.name === 'clickLike') { log.push(`like ${target.tabId}${args[0] ? ' only-add' : ''}`); return [{ result: true }]; }
      return [{ result: data.status }]; // what YouTube says about the page's video
    } },
    runtime: { onMessage: event('message'), onStartup: event('startup'), onInstalled: event('installed') },
    commands: { onCommand: event('command') },
    contextMenus: { onClicked: event('menu'), create: () => {} },
  };
  const fetch = async () => ({ ok: true, json: async () => ({ dislikes: 5 }) });
  const context = vm.createContext({ chrome, console, URL, fetch, setTimeout: (done) => done() });
  context.importScripts = (file) => vm.runInContext(fs.readFileSync(path.join(__dirname, file), 'utf8'), context);
  context.importScripts('background.js');
  const send = (message, tabId) => new Promise((reply) => listeners.message(message, tabId ? { tab: { id: tabId } } : {}, reply));
  return { data, listeners, log, send };
}

test('plays the queue one at a time and remembers what was watched', async () => {
  const { data, listeners, log, send } = start();
  await send({ type: 'found', key: '@a/videos', ids: ['one', 'two', 'three'] });
  await send({ type: 'go', key: '@a/videos' });
  assert.equal(log[0].muted, true);
  assert.equal(log[1].url, lib.watchUrl('one'));
  assert.equal(await send({ type: 'whoami', id: 'one' }, 7), true);
  assert.equal(await send({ type: 'whoami', id: 'one' }, 8), false);

  data.muted = false; // the mute switch reaches the video already playing
  listeners.changed({ muted: { newValue: false } });
  await send({ type: 'none' });
  assert.equal(log.at(-1).muted, false);

  await send({ type: 'watched', id: 'one' }, 8); // another tab cannot mark anything
  assert.deepEqual(data.watched, {});
  await send({ type: 'playing' }, 7);
  assert.equal(log.at(-1), 'quality tiny');

  data.quality = 'hd720'; // the quality buttons reach the video already playing
  listeners.changed({ quality: { newValue: 'hd720' } });
  await send({ type: 'none' });
  assert.equal(log.at(-1), 'quality hd720');
  await send({ type: 'watched', id: 'one', length: 63 }, 7);
  await send({ type: 'watched', id: 'one', length: 63 }, 7); // a repeat must not skip "two"
  assert.deepEqual(data.lengths, { one: 63 });
  assert.deepEqual(data.job.queue, ['two', 'three']);

  listeners.alarm({ name: 'stuck' }); // "two" never played: move on, leave it unwatched
  await send({ type: 'none' });
  assert.deepEqual(data.job.queue, ['three']);
  await send({ type: 'watched', id: 'three' }, 7);
  assert.equal(data.job, undefined);
  assert.equal(log.at(-1), 'closed');
  assert.deepEqual(Object.keys(data.watched), ['one', 'three']);

  data.limit = 1; // "only the first 1": that one is already watched, so nothing to play
  await send({ type: 'go', key: '@a/videos' });
  assert.equal(data.job, undefined);
  data.limit = 2;

  await send({ type: 'go', key: '@a/videos' }); // only the unwatched one is queued again
  assert.deepEqual(data.job.queue, ['two']);

  data.status = 'UNPLAYABLE'; // members-only: move on at once, leave it unwatched
  assert.equal(await send({ type: 'whoami', id: 'two' }, 7), false);
  assert.equal(data.job, undefined);
  assert.equal(data.watched.two, undefined);

  // What YouTube already shows as watched is recorded by the scan.
  await send({ type: 'found', key: '@b/videos', ids: ['x', 'y'], seen: ['x'] }, 7);
  assert.ok(data.watched.x);
  assert.equal(data.watched.y, undefined);
});

test('an unmarked video stays unwatched; a reset channel is read from YouTube again', async () => {
  const { data, listeners, send } = start();
  const scan = (key, id) => send({ type: 'found', key, ids: [id], seen: [id] });
  await scan('@a/videos', 'aaaaaaaaaaa');
  await scan('@a/shorts', 'bbbbbbbbbbb');
  await scan('@b/videos', 'ccccccccccc');

  await listeners.menu({ linkUrl: lib.watchUrl('aaaaaaaaaaa'), pageUrl: 'https://www.youtube.com/@a' });
  assert.equal(data.watched.aaaaaaaaaaa, 0);
  await scan('@a/videos', 'aaaaaaaaaaa');
  assert.equal(data.watched.aaaaaaaaaaa, 0);

  await send({ type: 'reset', key: '@a/videos' }); // the whole channel, no other one
  assert.deepEqual(Object.keys(data.watched), ['ccccccccccc']);
  await scan('@a/videos', 'aaaaaaaaaaa');
  assert.ok(data.watched.aaaaaaaaaaa);
});

test('shortcuts like, skip and stop; dislikes are looked up', async () => {
  const { data, listeners, log, send } = start();
  await send({ type: 'found', key: '@a/videos', ids: ['one', 'two'] });
  await send({ type: 'go', key: '@a/videos' });
  await listeners.command('like'); // no video in front: the playing one
  await listeners.command('like', { id: 3, url: lib.watchUrl('zzzzzzzzzzz') });
  assert.deepEqual(log.filter((entry) => String(entry).startsWith('like')), ['like 7', 'like 3']);
  await listeners.command('skip');
  assert.deepEqual(data.job.queue, ['two']);
  await listeners.command('stop');
  assert.equal(data.job, undefined);
  assert.equal(await send({ type: 'dislikes', id: 'zzzzzzzzzzz' }), 5);
});

test('likes a finished video only when switched on, before leaving it', async () => {
  const { data, log, send } = start();
  await send({ type: 'found', key: '@a/videos', ids: ['one', 'two', 'three'] });
  await send({ type: 'go', key: '@a/videos' });
  await send({ type: 'watched', id: 'one' }, 7);
  assert.ok(!log.includes('like 7 only-add')); // off by default

  data.autoLike = true;
  await send({ type: 'skip' }); // a skipped video is not liked
  assert.ok(!log.includes('like 7 only-add'));
  await send({ type: 'watched', id: 'three' }, 7);
  assert.deepEqual(log.slice(-2), ['like 7 only-add', 'closed']);
});

test('a live is over only once it has an end time', () => {
  const page = (details) => `x,"liveBroadcastDetails":{${details}},y`;
  assert.ok(lib.liveEnded(page('"isLiveNow":false,"startTimestamp":"a","endTimestamp":"b"')));
  assert.ok(!lib.liveEnded(page('"isLiveNow":true,"startTimestamp":"a"')));
  assert.ok(!lib.liveEnded(page('"isLiveNow":false,"startTimestamp":"a"'))); // upcoming
  assert.ok(!lib.liveEnded('"endTimestamp":"b"'));
});

test('a finished live closes its tab or the whole browser', async () => {
  const { data, log, send } = start();
  await send({ type: 'live-over', id: 'one', what: 'tab' }, 4);
  assert.ok(data.watched.one);
  assert.deepEqual(log, ['closed']); // not liked: the switch is off

  data.autoLike = true;
  await send({ type: 'live-over', id: 'two', what: 'browser' }, 4);
  assert.deepEqual(log.slice(1), ['like 4 only-add', 'window 1 closed', 'window 2 closed']);
});
