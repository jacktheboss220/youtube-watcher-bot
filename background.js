importScripts('lib.js');

// Storage: watched {videoId: time, or 0 if you unmarked it}, lists {"@name/videos": [ids]}, job {key, queue, total, tabId},
// lengths {videoId: seconds}, speed, muted, limit, quality, autoLike
const STUCK = 'stuck';
const get = () => chrome.storage.local.get({ watched: {}, lists: {}, lengths: {}, job: null, muted: true, limit: 0, quality: 'lowest', autoLike: false });

// One change at a time, so two events never overwrite each other's storage writes.
let chain = Promise.resolve();
const serial = (task) => (chain = chain.then(() => task(), () => task()));

async function load(job) {
  if (!job.queue.length) return stop();
  await chrome.storage.local.set({ job });
  await chrome.tabs.update(job.tabId, { url: watchUrl(job.queue[0]) });
  // Backup for anything else that never starts: move on after 2 minutes.
  // shortcut: only covers videos that never start; a stall halfway needs the Skip button.
  await chrome.alarms.create(STUCK, { delayInMinutes: 2 });
}

async function go(key) {
  const { watched, lists, job, muted, limit } = await get();
  const queue = unwatched((lists[key] ?? []).slice(0, limit || undefined), watched);
  if (job || !queue.length) return;
  const { tabs: [tab] } = await chrome.windows.create({ url: 'about:blank' });
  // Mute the tab, not the player, so the user's own YouTube volume is left alone.
  await chrome.tabs.update(tab.id, { muted, autoDiscardable: false });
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

// Run a function inside the YouTube page and get its result.
const inPage = async (tabId, func, ...args) =>
  (await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args }))[0].result;

// The next two run in the page. No official quality API exists; these are the player's own methods.
function readQualities() {
  return document.getElementById('movie_player')?.getAvailableQualityData?.()
    .map(({ quality, qualityLabel, formatId, isPlayable }) => ({ quality, qualityLabel, formatId, isPlayable }));
}

// The player remembers the choice, so put the user's saved quality back.
function setQuality(quality, formatId) {
  const key = 'yt-player-quality';
  const saved = localStorage.getItem(key);
  document.getElementById('movie_player').setPlaybackQualityRange(quality, quality, formatId ?? undefined);
  if (saved === null) localStorage.removeItem(key);
  else localStorage.setItem(key, saved);
}

async function applyQuality(tabId) {
  const { quality } = await get();
  const best = pickQuality((await inPage(tabId, readQualities)) ?? [], quality);
  if (best) await inPage(tabId, setQuality, best.quality, best.formatId);
}

// What YouTube says when a video cannot play: members-only or blocked, removed, not started yet.
// LOGIN_REQUIRED is left to the 2-minute timer: the bot check uses it too, and would empty the queue.
const CANNOT_PLAY = ['UNPLAYABLE', 'ERROR', 'LIVE_STREAM_OFFLINE'];

// A failed like must not stop anything. The wait lets a like reach YouTube before the page is left.
async function likeFinished(tabId) {
  if (await inPage(tabId, clickLike, true).catch(() => false)) await new Promise((resolve) => setTimeout(resolve, 2000));
}

async function handle(message, sender) {
  const { job, lists, watched, lengths, autoLike } = await get();
  const mine = Boolean(job) && sender.tab?.id === job.tabId;
  const current = mine && message.id === job.queue[0];

  if (message.type === 'whoami') {
    if (!current) return false;
    const status = await inPage(job.tabId, () => window.ytInitialPlayerResponse?.playabilityStatus?.status);
    if (!CANNOT_PLAY.includes(status)) return true;
    await next(false); // skipped but not marked, so it plays next time if it opens up
    return false;
  }
  if (message.type === 'watched' && current) {
    if (message.length) await chrome.storage.local.set({ lengths: { ...lengths, [message.id]: message.length } });
    if (autoLike) await likeFinished(job.tabId);
    await next(true);
  }
  // A live the user opened and asked to have closed is over.
  if (message.type === 'live-over' && sender.tab) {
    await chrome.storage.local.set({ watched: { ...watched, [message.id]: Date.now() } });
    if (autoLike) await likeFinished(sender.tab.id);
    if (message.what !== 'browser') await chrome.tabs.remove(sender.tab.id).catch(() => {});
    else for (const { id } of await chrome.windows.getAll()) await chrome.windows.remove(id).catch(() => {});
  }
  if (message.type === 'playing' && mine) {
    await chrome.alarms.clear(STUCK);
    await applyQuality(job.tabId);
  }
  if (message.type === 'found') {
    // Videos YouTube already shows as watched count too.
    const seen = Object.fromEntries((message.seen ?? []).map((id) => [id, Date.now()]));
    await chrome.storage.local.set({
      lists: { ...lists, [message.key]: message.ids },
      watched: { ...seen, ...watched },
      lengths: { ...lengths, ...message.lengths },
    });
  }
  if (message.type === 'go') await go(message.key);
  if (message.type === 'skip') await next(false);
  if (message.type === 'stop') await stop();
  if (message.type === 'reset') {
    // Forgotten, not unmarked: the next scan marks what YouTube shows as watched again.
    const gone = new Set(channelIds(lists, message.key));
    await chrome.storage.local.set({ watched: Object.fromEntries(Object.entries(watched).filter(([id]) => !gone.has(id))) });
  }
}

// Counts come from returnyoutubedislike.com, which therefore learns which videos you open.
async function dislikes(id) {
  const response = await fetch(`https://returnyoutubedislikeapi.com/votes?videoId=${id}`);
  return response.ok ? (await response.json()).dislikes : null;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  // The dislike lookup changes nothing, and a slow server must not hold up Skip or Stop.
  const task = message.type === 'dislikes' ? dislikes(message.id) : serial(() => handle(message, sender));
  task.then(reply, (error) => { console.error(error); reply(); });
  return true;
});

// Runs in the page. Clicks YouTube's own button, so a second press takes the like back.
// onlyAdd: leave the button alone unless it is clearly not liked yet.
function clickLike(onlyAdd) {
  const button = document.querySelector('ytd-watch-metadata like-button-view-model button');
  if (!button || (onlyAdd && button.ariaPressed !== 'false')) return false;
  button.click();
  return true;
}

chrome.commands.onCommand.addListener((command, tab) => serial(async () => {
  if (command === 'skip') await next(false);
  if (command === 'stop') await stop();
  if (command === 'like') {
    // The video you are looking at, else the one playing.
    const { job } = await get();
    const tabId = tab?.url?.startsWith('https://www.youtube.com/watch') ? tab.id : job?.tabId;
    if (tabId) await inPage(tabId, clickLike);
  }
}));

// Right-click a thumbnail or a video page.
chrome.runtime.onInstalled.addListener(() => chrome.contextMenus.create({
  id: 'unmark', title: 'Mark as not watched', contexts: ['link', 'page'], documentUrlPatterns: ['https://www.youtube.com/*'],
}));
chrome.contextMenus.onClicked.addListener(({ linkUrl, pageUrl }) => serial(async () => {
  const id = videoId(linkUrl ?? pageUrl);
  const { watched } = await get();
  if (id) await chrome.storage.local.set({ watched: unmark(watched, [id]) });
}));

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === STUCK) serial(() => next(false));
});

chrome.tabs.onRemoved.addListener((tabId) => serial(async () => {
  const { job } = await get();
  if (job?.tabId === tabId) await stop();
}));

// The popup's mute switch and quality buttons also apply to the video already playing.
chrome.storage.onChanged.addListener((changes) => {
  if (!changes.muted && !changes.quality) return;
  serial(async () => {
    const { job, muted } = await get();
    if (!job) return;
    if (changes.muted) await chrome.tabs.update(job.tabId, { muted });
    if (changes.quality) await applyQuality(job.tabId);
  });
});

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
