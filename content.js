const GRID = 'ytd-browse:not([hidden]) ytd-rich-grid-renderer';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tell = (message) => chrome.runtime.sendMessage(message);

// Scroll the channel tab until YouTube stops loading more videos.
async function scan() {
  const ids = new Set();
  for (let idle = 0; idle < 8; idle++) {
    const before = ids.size;
    for (const link of document.querySelectorAll(`${GRID} a[href]`)) {
      const id = videoId(link.getAttribute('href'));
      if (id) ids.add(id);
    }
    if (ids.size > before) idle = 0;
    tell({ type: 'progress', count: ids.size }).catch(() => {}); // popup may be closed
    if (ids.size && !document.querySelector(`${GRID} ytd-continuation-item-renderer`)) break;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await sleep(1500);
  }
  return [...ids];
}

let scanning = null;
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type !== 'scan') return;
  scanning ??= scan().finally(() => { scanning = null; });
  scanning.then(reply);
  return true;
});

// Only used in the watcher tab. Media events are not slowed down in background windows, timers are.
function watch(id) {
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
    tell({ type: 'watched', id });
  };

  document.addEventListener('timeupdate', onProgress, true);
  document.addEventListener('ended', onProgress, true);
  document.addEventListener('playing', () => { started = true; }, true);
  document.addEventListener('canplay', ({ target }) => { if (!started && inPlayer(target)) start(target); }, true);
  // "Video paused. Continue watching?"
  document.addEventListener('pause', () => setTimeout(() => {
    const button = document.querySelector('yt-confirm-dialog-renderer #confirm-button');
    if (button?.checkVisibility()) button.click();
  }, 1000), true);

  const video = document.querySelector('#movie_player video');
  if (video?.paused) start(video);
}

const openedId = videoId(location.href);
if (openedId) tell({ type: 'whoami', id: openedId }).then((mine) => { if (mine) watch(openedId); });
