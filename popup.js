const $ = (id) => document.getElementById(id);
const send = (message) => chrome.runtime.sendMessage(message);
const read = () => chrome.storage.local.get({ watched: {}, lists: {}, job: null, speed: 1 });
const TAB_NAMES = { videos: 'videos', shorts: 'Shorts', streams: 'live streams' };

let key = null; // "@name/videos" when the current tab is a channel tab
let scanning = false;
let found = 0;
let problem = null; // [title, what to do]

// "@name/streams" -> "@name live streams"
const label = (channelKey) => {
  const parts = channelKey.split('/');
  const tab = parts.pop();
  return `${decodeURIComponent(parts.at(-1))} ${TAB_NAMES[tab]}`;
};

function headline(job, list, left) {
  const progress = list ? `${list.length - left} of ${list.length} watched` : '';
  if (job) return [`Playing ${job.total - job.queue.length + 1} of ${job.total}`, progress];
  if (scanning) return ['Finding videos', `${found} so far. Keep this popup open.`];
  if (problem) return problem;
  if (list) return [left ? `${left} left to watch` : 'All watched', progress];
  return ['No channel open', "Open a channel's Videos, Shorts or Live tab, then click this icon."];
}

function drawMap(list, watched, current) {
  $('map').hidden = !list;
  if (!list) return;
  $('map').ariaLabel = `${list.length - unwatched(list, watched).length} of ${list.length} watched`;
  $('map').replaceChildren(...mapSquares(list, watched, 240).map(({ ids, part }) => {
    const square = document.createElement('i');
    square.style.setProperty('--part', part);
    if (ids.includes(current)) square.className = 'now';
    return square;
  }));
}

async function render() {
  const { watched, lists, job, speed } = await read();
  const shown = job ? job.key : key;
  const list = scanning ? null : lists[shown] ?? null;
  const left = list ? unwatched(list, watched).length : 0;

  [$('title').textContent, $('detail').textContent] = headline(job, list, left);
  $('channel').hidden = !shown;
  if (shown) $('channel').textContent = label(shown);

  $('thumb').hidden = !job;
  const picture = job ? `https://i.ytimg.com/vi/${job.queue[0]}/mqdefault.jpg` : '';
  if (job && $('thumb').src !== picture) $('thumb').src = picture;
  drawMap(list, watched, job?.queue[0]);

  document.querySelector(`input[value="${speed}"]`).checked = true;
  $('live-note').hidden = !shown?.endsWith('/streams');

  $('go').textContent = left === 1 ? 'Watch 1 video' : `Watch ${left} videos`;
  $('go').hidden = Boolean(job) || !left || Boolean(problem);
  $('skip').hidden = $('stop').hidden = !job;
}

for (const type of ['go', 'skip', 'stop']) $(type).onclick = () => send({ type, key });
$('speeds').onchange = ({ target }) => chrome.storage.local.set({ speed: Number(target.value) });

chrome.storage.onChanged.addListener(render);
chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== 'progress') return;
  found = message.count;
  render();
});

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  key = tab.url ? channelTab(tab.url) : null;
  if (key && !(await read()).job) {
    scanning = true;
    render();
    try {
      const ids = await chrome.tabs.sendMessage(tab.id, { type: 'scan' });
      if (ids.length) await send({ type: 'found', key, ids });
      else problem = ['No videos found', 'This tab of the channel looks empty.'];
    } catch {
      problem = ["Can't read this page", 'Reload the page, then click the icon again.'];
    }
    scanning = false;
  }
  render();
}

init();
