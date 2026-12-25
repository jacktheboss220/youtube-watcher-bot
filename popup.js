const $ = (id) => document.getElementById(id);
const send = (message) => chrome.runtime.sendMessage(message);
const read = () => chrome.storage.local.get({ watched: {}, lists: {}, lengths: {}, job: null, speed: 1, muted: true, limit: 0, quality: 'lowest', dislikeCount: false, autoLike: false });
const TAB_NAMES = { videos: 'Videos', shorts: 'Shorts', streams: 'Live' };

let key = null; // "@name/videos" when the current tab is a channel tab
let tabId = null;
let scanning = false;
let found = 0;
let problem = null; // [title, what to do]
let sure = false; // Reset asks for a second click
let live = null; // { live, what } when the current tab has a live that can be closed when it ends

function headline(job, list, left) {
  const progress = list ? `${list.length - left} of ${list.length} watched` : '';
  if (job) return [`Playing ${job.total - job.queue.length + 1} of ${job.total}`, progress];
  if (scanning) return ['Finding videos', `${found} so far. Stay on this tab. You can close this popup.`];
  if (problem) return problem;
  if (live) return ['Live stream open', live.what ? `The ${live.what} closes when it ends.` : 'Choose what closes when it ends.'];
  if (list) return [left ? `${left} left to watch` : 'All watched', progress];
  if (key) return ['Not scanned yet', "Press Scan videos to find this tab's videos."];
  return ['No channel open', "Open a channel's Videos, Shorts or Live tab, then click this icon."];
}

function drawMap(list, watched, current) {
  $('map').hidden = !list;
  if (!list) return;
  $('map').ariaLabel = `${list.length - unwatched(list, watched).length} of ${list.length} watched`;
  $('map').replaceChildren(...mapSquares(list, watched, 96).map(({ ids, part }) => {
    const square = document.createElement('i');
    square.style.setProperty('--part', part);
    if (ids.includes(current)) square.className = 'now';
    return square;
  }));
}

function drawTimes(shown, list, watched, lengths, job, speed) {
  const guess = shown?.endsWith('/shorts') ? 60 : 0; // Shorts thumbnails show no length
  const togo = job ? job.queue : list ? unwatched(list, watched) : [];
  const { seconds, estimated } = totalSeconds(togo, lengths, guess);
  $('left-time').textContent = formatTime({ seconds: seconds / speed, estimated });
  const done = formatTime(totalSeconds(list ? list.filter((id) => watched[id]) : [], lengths, guess));
  $('done-time').textContent = done && `${done} watched`;
  // All channels together: only videos whose length is known.
  const all = formatTime(totalSeconds(Object.keys(watched).filter((id) => watched[id] && lengths[id]), lengths));
  $('total').textContent = all && `${all} watched in all`;
}

async function render() {
  const { watched, lists, lengths, job, speed, muted, limit, quality, dislikeCount, autoLike } = await read();
  const shown = job ? job.key : key;
  const list = scanning ? null : lists[shown]?.slice(0, limit || undefined) ?? null;
  const left = list ? unwatched(list, watched).length : 0;

  [$('title').textContent, $('detail').textContent] = headline(job, list, left);
  // "@name/streams" or "channel/UC…/videos": the name is second from the end, the tab last.
  const [name, tab] = shown ? shown.split('/').slice(-2) : [];
  $('channel').textContent = shown ? decodeURIComponent(name) : 'Channel Watcher';
  $('tab').hidden = !shown;
  $('tab').textContent = TAB_NAMES[tab] ?? '';
  document.body.classList.toggle('busy', scanning && !job);

  $('thumb').hidden = !job;
  const picture = job ? `https://i.ytimg.com/vi/${job.queue[0]}/mqdefault.jpg` : '';
  if (job && $('thumb').src !== picture) $('thumb').src = picture;
  drawMap(list, watched, job?.queue[0]);
  drawTimes(shown, list, watched, lengths, job, speed);

  document.querySelector(`input[name="speed"][value="${speed}"]`).checked = true;
  document.querySelector(`input[name="quality"][value="${quality}"]`).checked = true;
  $('premium-note').hidden = quality !== 'premium';
  $('live-note').hidden = !shown?.endsWith('/streams');
  $('muted').checked = muted;
  $('dislikeCount').checked = dislikeCount;
  $('autoLike').checked = autoLike;
  $('amount').hidden = !key || Boolean(job);
  if (document.activeElement !== $('limit')) $('limit').value = limit || '';
  for (const preset of document.querySelectorAll('input[name="preset"]')) preset.checked = Number(preset.value) === limit;
  $('less').disabled = limit <= 1; // 0 is "all": nothing to take away from

  $('scan').hidden = !key || Boolean(job);
  $('scan').querySelector('span').textContent = scanning ? 'Stop scan' : list ? 'Scan again' : 'Scan videos';
  $('scan').classList.toggle('primary', !scanning && !list);
  $('go').querySelector('span').textContent = left === 1 ? 'Watch 1 video' : `Watch ${left} videos`;
  $('go').hidden = Boolean(job) || !left || Boolean(problem);
  $('skip').hidden = $('stop').hidden = !job;

  // Unmarked ones (0) count too: Reset is also how a scan may mark them again.
  const known = shown ? channelIds(lists, shown).filter((id) => id in watched).length : 0;
  $('reset').hidden = !key || Boolean(job) || scanning || !known;
  $('reset').textContent = sure ? `Click again to reset ${known}` : 'Reset channel';

  for (const what of ['tab', 'browser']) {
    const button = $(`close-${what}`);
    button.hidden = !live;
    button.classList.toggle('primary', live?.what === what);
    button.textContent = live?.what === what ? `Cancel closing the ${what}` : `Close ${what} when live ends`;
  }
}

// Also sets whether Chrome may unload the tab to save memory: an unloaded one could not close itself.
for (const what of ['tab', 'browser']) {
  $(`close-${what}`).onclick = async () => {
    const wanted = live.what === what ? null : what;
    await chrome.tabs.update(tabId, { autoDiscardable: !wanted });
    live = await chrome.tabs.sendMessage(tabId, { type: 'close-live', what: wanted });
    render();
  };
}

for (const type of ['go', 'skip', 'stop']) $(type).onclick = () => send({ type, key });
$('reset').onclick = () => {
  if (sure) send({ type: 'reset', key });
  sure = !sure;
  render();
};
$('speeds').onchange = ({ target }) => chrome.storage.local.set({ speed: Number(target.value) });
$('muted').onchange = ({ target }) => chrome.storage.local.set({ muted: target.checked });
$('dislikeCount').onchange = ({ target }) => chrome.storage.local.set({ dislikeCount: target.checked });
$('autoLike').onchange = ({ target }) => chrome.storage.local.set({ autoLike: target.checked });
$('qualities').onchange = ({ target }) => chrome.storage.local.set({ quality: target.value });
// Saved as you type, so the count and the Watch button always match the box.
const saveLimit = (limit) => chrome.storage.local.set({ limit });
$('limit').oninput = ({ target }) => saveLimit(Math.max(0, Math.floor(target.valueAsNumber) || 0));
$('presets').onchange = ({ target }) => saveLimit(Number(target.value));
$('less').onclick = async () => saveLimit(Math.max(1, (await read()).limit - 5));
$('more').onclick = async () => saveLimit((await read()).limit + 5);
$('scan').onclick = () => (scanning ? chrome.tabs.sendMessage(tabId, { type: 'stop-scan' }) : scanPage());

chrome.storage.onChanged.addListener(render);
chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== 'progress') return;
  found = message.count;
  render();
});

// Starts a scan, or waits for the one already running in the tab.
async function scanPage() {
  scanning = true;
  problem = null;
  render();
  try {
    const count = await chrome.tabs.sendMessage(tabId, { type: 'scan' });
    if (!count) problem = ['No videos found', 'This tab of the channel looks empty.'];
  } catch {
    problem = ["Can't read this page", 'Reload the page, then click the icon again.'];
  }
  scanning = false;
  render();
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab.id;
  key = tab.url ? channelTab(tab.url) : null;
  render();
  const opened = !key && await chrome.tabs.sendMessage(tabId, { type: 'live-status' }).catch(() => null);
  if (opened && (opened.live || opened.what)) {
    live = opened;
    render();
  }
  // Nothing scans by itself. A scan started earlier is picked up again.
  const status = key && await chrome.tabs.sendMessage(tabId, { type: 'scan-status' }).catch(() => null);
  if (!status?.running) return;
  found = status.found;
  scanPage();
}

init();
