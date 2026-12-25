const GRID = 'ytd-browse:not([hidden]) ytd-rich-grid-renderer';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tell = (message) => chrome.runtime.sendMessage(message);

let scanning = null;
let stopScan = false;
let found = 0;

// YouTube's own red bar on a thumbnail: how much you have already watched (signed in, history on).
const RED_BAR = '.ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment, ytd-thumbnail-overlay-resume-playback-renderer #progress';

// Scroll the channel tab until there are enough videos, YouTube stops loading more, or Stop is pressed.
// The result is saved here, so the popup does not have to stay open.
async function scan() {
  const key = channelTab(location.href);
  const ids = new Set();
  const seen = new Set(); // already watched according to YouTube
  const lengths = {}; // seconds, where the thumbnail shows it (Shorts do not)
  let limit = 0; // only the first N videos of the tab; 0 = all
  stopScan = false;
  found = 0;
  for (let idle = 0; idle < 8 && channelTab(location.href) === key; idle++) {
    // YouTube stops drawing videos in a hidden tab, so wait until the user is back.
    while (document.hidden && !stopScan) await sleep(500);
    const before = ids.size;
    for (const link of document.querySelectorAll(`${GRID} a[href]`)) {
      const id = videoId(link.getAttribute('href'));
      if (!id) continue;
      ids.add(id);
      if (parseFloat(link.querySelector(RED_BAR)?.style.width) >= 90) seen.add(id);
      // Thumbnail links only: a title can contain something that looks like a time.
      const length = link.querySelector('img, yt-thumbnail-view-model') ? parseLength(link.textContent) : 0;
      if (length) lengths[id] = length;
    }
    if (ids.size > before) idle = 0;
    found = ids.size;
    tell({ type: 'progress', count: found }).catch(() => {}); // popup may be closed
    ({ limit } = await chrome.storage.local.get({ limit: 0 })); // can change while scanning
    if (stopScan || (limit && ids.size >= limit)) break;
    if (ids.size && !document.querySelector(`${GRID} ytd-continuation-item-renderer`)) break;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await sleep(1500);
  }
  const list = [...ids].slice(0, limit || undefined);
  if (key && list.length) await tell({ type: 'found', key, ids: list, seen: list.filter((id) => seen.has(id)), lengths });
  return list.length;
}

// The popup's "close when this live ends" buttons, for a live you opened yourself.
let watching = false; // this is the watcher tab
let closing = null; // { id, what: 'tab' | 'browser' }
let lastProgress = 0;

// Taken from the page, not the address: a live also opens at /live/ID and /@name/live.
const openVideo = () => document.querySelector('ytd-watch-flexy:not([hidden])')?.getAttribute('video-id') || null;
const liveStatus = () => ({
  live: !watching && Boolean(openVideo() && document.querySelector('#movie_player .ytp-time-display.ytp-live')),
  what: closing?.what ?? null,
});

// The player alone is not trusted (ads end too, networks stall): YouTube has to say the broadcast is over.
async function closeIfOver() {
  const armed = closing;
  if (!armed) return;
  const page = await (await fetch(watchUrl(armed.id))).text();
  if (closing !== armed || !liveEnded(page)) return;
  closing = null;
  await tell({ type: 'live-over', id: armed.id, what: armed.what });
}
const checkEnd = () => closeIfOver().catch(() => {}); // offline: the next check tries again

document.addEventListener('timeupdate', ({ target }) => { if (target.closest?.('#movie_player')) lastProgress = Date.now(); }, true);
document.addEventListener('ended', checkEnd, true);
// "Video paused. Continue watching?"
document.addEventListener('pause', () => setTimeout(() => {
  if (!watching && !closing) return;
  const button = document.querySelector('yt-confirm-dialog-renderer #confirm-button');
  if (button?.checkVisibility()) button.click();
}, 1000), true);

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === 'live-status') reply(liveStatus());
  if (message.type === 'close-live') {
    closing = message.what && openVideo() ? { id: openVideo(), what: message.what } : null;
    lastProgress = Date.now();
    reply(liveStatus());
  }
  if (message.type === 'stop-scan') stopScan = true;
  if (message.type === 'scan-status') reply({ running: Boolean(scanning), found });
  if (message.type !== 'scan') return;
  scanning ??= scan().finally(() => { scanning = null; });
  scanning.then(reply);
  return true;
});

// "Watched" badge (content.css) on the thumbnail of every video this extension has finished.
let badged = {};
chrome.storage.local.get({ watched: {} }).then((saved) => { badged = saved.watched; });
chrome.storage.onChanged.addListener((changes) => { if (changes.watched) badged = changes.watched.newValue ?? {}; });
// Dislike count inside YouTube's button (content.css), looked up once per video.
// Off until the popup's switch is on: the lookup tells a third party which video you opened.
const compact = new Intl.NumberFormat('en', { notation: 'compact' });
let showCount = false;
chrome.storage.local.get({ dislikeCount: false }).then((saved) => { showCount = saved.dislikeCount; });
chrome.storage.onChanged.addListener((changes) => { if (changes.dislikeCount) showCount = changes.dislikeCount.newValue; });
let dislikesFor = null;
let dislikes = '';
function showDislikes() {
  const id = showCount && location.pathname === '/watch' && videoId(location.href);
  if (id && id !== dislikesFor) {
    dislikesFor = id;
    dislikes = '';
    tell({ type: 'dislikes', id }).then((count) => {
      if (dislikesFor === id && Number.isFinite(count)) dislikes = compact.format(count);
    }).catch(() => {}); // the extension was reloaded
  }
  const button = document.querySelector('ytd-watch-metadata dislike-button-view-model button');
  if (id && dislikes) button?.setAttribute('data-cw-dislikes', dislikes);
  else button?.removeAttribute('data-cw-dislikes');
}

// Rechecked every second: YouTube loads more while scrolling and reuses elements for other videos.
setInterval(() => {
  showDislikes();
  if (closing && openVideo() !== closing.id) closing = null; // moved to something else: forget it
  // A player that freezes at the end may never say so: after a minute with nothing playing, ask.
  if (closing && Date.now() - lastProgress > 60000) {
    lastProgress = Date.now();
    checkEnd();
  }
  for (const link of document.querySelectorAll('a[href*="/watch?v="], a[href*="/shorts/"]')) {
    const thumbnail = link.querySelector('img, yt-thumbnail-view-model'); // not the title links
    link.toggleAttribute('data-cw-watched', Boolean(thumbnail && badged[videoId(link.getAttribute('href'))]));
  }
}, 1000);

// Only used in the watcher tab. Media events are not slowed down in background windows, timers are.
function watch(id) {
  watching = true;
  let played = 0;
  let last = null;
  let ad = null;
  let done = false;
  let started = false;
  let speed = 1;
  chrome.storage.local.get({ speed }).then((saved) => { speed = saved.speed; });
  chrome.storage.onChanged.addListener((changes) => { if (changes.speed) speed = changes.speed.newValue; });

  const inPlayer = (element) => element.closest?.('#movie_player');

  const start = (video) => video.play().catch((error) => {
    if (error.name !== 'NotAllowedError') return;
    video.muted = true; // Chrome blocked autoplay with sound
    video.play();
  });

  const onProgress = ({ target: video }) => {
    const player = inPlayer(video);
    if (done || !player) return;
    const isAd = player.classList.contains('ad-showing');
    if (isAd !== ad) {
      ad = isAd;
      last = null;
      tell({ type: 'playing' });
    }
    const live = Boolean(player.querySelector('.ytp-time-display.ytp-live'));
    const rate = isAd || live ? 1 : speed; // ads and live streams stay at normal speed
    if (video.playbackRate !== rate) video.playbackRate = rate;
    if (isAd) return; // ad time never counts
    const step = video.currentTime - last;
    if (last !== null && step > 0 && step < 5) played += step; // bigger jumps are seeks
    last = video.currentTime;
    if (!isWatched({ played, duration: video.duration, ended: video.ended, live })) return;
    done = true;
    tell({ type: 'watched', id, length: live ? 0 : Math.round(video.duration) }); // the exact length, Shorts included
  };

  document.addEventListener('timeupdate', onProgress, true);
  document.addEventListener('ended', onProgress, true);
  document.addEventListener('playing', () => { started = true; }, true);
  document.addEventListener('canplay', ({ target }) => { if (!started && inPlayer(target)) start(target); }, true);

  const video = document.querySelector('#movie_player video');
  if (video?.paused) start(video);
}

const openedId = videoId(location.href);
if (openedId) tell({ type: 'whoami', id: openedId }).then((mine) => { if (mine) watch(openedId); });
