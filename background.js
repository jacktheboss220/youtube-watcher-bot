importScripts('lib.js');

// Storage: watched {videoId: time}, lists {"@name/videos": [ids]}, job {key, queue, total, tabId}, speed
const STUCK = 'stuck';
const get = () => chrome.storage.local.get({ watched: {}, lists: {}, job: null });

// One change at a time, so two events never overwrite each other's storage writes.
let chain = Promise.resolve();
const serial = (task) => (chain = chain.then(() => task(), () => task()));

async function load(job) {
  if (!job.queue.length) return stop();
  await chrome.storage.local.set({ job });
  await chrome.tabs.update(job.tabId, { url: watchUrl(job.queue[0]) });
  // Upcoming, private and members-only videos never play: move on after 2 minutes.
  // shortcut: only covers videos that never start; a stall halfway needs the Skip button.
  await chrome.alarms.create(STUCK, { delayInMinutes: 2 });
}

async function go(key) {
  const { watched, lists, job } = await get();
  const queue = unwatched(lists[key] ?? [], watched);
  if (job || !queue.length) return;
  const { tabs: [tab] } = await chrome.windows.create({ url: 'about:blank' });
  // Mute the tab, not the player, so the user's own YouTube volume is left alone.
  await chrome.tabs.update(tab.id, { muted: true, autoDiscardable: false });
  await load({ key, queue, total: queue.length, tabId: tab.id });
}

async function next(markWatched) {
  const { watched, job } = await get();
  if (!job) return;
  const [id, ...queue] = job.queue;
  if (markWatched) await chrome.storage.local.set({ watched: { ...watched, [id]: Date.now() } });
  await load({ ...job, queue });
}

async function stop() {
  const { job } = await get();
  await chrome.storage.local.remove('job');
  await chrome.alarms.clear(STUCK);
  if (job) await chrome.tabs.remove(job.tabId).catch(() => {}); // already closed by the user
}

// Runs inside the YouTube page. No official quality API exists; this is the player's own method.
// It remembers the choice, so put the user's saved quality back.
function forceLowestQuality() {
  const key = 'yt-player-quality';
  const saved = localStorage.getItem(key);
  const player = document.getElementById('movie_player');
  // Not every video has 144p (Shorts often start at 240p), so ask for the lowest one on offer.
  const lowest = player?.getAvailableQualityLevels?.().filter((level) => level !== 'auto').at(-1);
  if (lowest) player.setPlaybackQualityRange(lowest, lowest);
  if (saved === null) localStorage.removeItem(key);
  else localStorage.setItem(key, saved);
}

async function handle(message, sender) {
  const { job, lists } = await get();
  const mine = Boolean(job) && sender.tab?.id === job.tabId;
  const current = mine && message.id === job.queue[0];

  if (message.type === 'whoami') return current;
  if (message.type === 'watched' && current) await next(true);
  if (message.type === 'playing' && mine) {
    await chrome.alarms.clear(STUCK);
    await chrome.scripting.executeScript({ target: { tabId: job.tabId }, world: 'MAIN', func: forceLowestQuality });
  }
  if (message.type === 'found') await chrome.storage.local.set({ lists: { ...lists, [message.key]: message.ids } });
  if (message.type === 'go') await go(message.key);
  if (message.type === 'skip') await next(false);
  if (message.type === 'stop') await stop();
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  serial(() => handle(message, sender)).then(reply, (error) => { console.error(error); reply(); });
  return true;
});

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === STUCK) serial(() => next(false));
});

chrome.tabs.onRemoved.addListener((tabId) => serial(async () => {
  const { job } = await get();
  if (job?.tabId === tabId) await stop();
}));

// The toolbar icon is disabled by default (manifest) and enabled on YouTube tabs only.
// Chrome forgets a tab's setting when it navigates, so leaving YouTube disables it again.
const enableOnYouTube = (tab) => {
  if (tab.url?.startsWith('https://www.youtube.com/')) chrome.action.enable(tab.id);
};
chrome.tabs.onUpdated.addListener((id, change, tab) => enableOnYouTube(tab));
chrome.runtime.onInstalled.addListener(() => chrome.tabs.query({}).then((tabs) => tabs.forEach(enableOnYouTube)));

// A job cannot survive a browser restart or extension reload: its tab is gone.
const forgetJob = () => serial(() => chrome.storage.local.remove('job'));
chrome.runtime.onStartup.addListener(forgetJob);
chrome.runtime.onInstalled.addListener(forgetJob);
