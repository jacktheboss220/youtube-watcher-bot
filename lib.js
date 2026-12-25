// Shared by the service worker, the content script, the popup and the tests.

// "https://www.youtube.com/@name/videos" -> "@name/videos", anything else -> null
const channelTab = (url) => {
  const match = new URL(url).pathname.match(/^\/(@[^/]+|(?:channel|c|user)\/[^/]+)\/(videos|shorts|streams)\/?$/);
  return match ? `${match[1]}/${match[2]}` : null;
};

const videoId = (href) => href.match(/(?:\/watch\?v=|\/shorts\/)([\w-]{11})/)?.[1] ?? null;

const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

const unwatched = (ids, watched) => ids.filter((id) => !watched[id]);

// Every scanned video of the channel this list belongs to (its Videos, Shorts and Live tabs).
const channelIds = (lists, key) => {
  const channel = key.slice(0, key.lastIndexOf('/') + 1);
  return [...new Set(Object.keys(lists).filter((k) => k.startsWith(channel)).flatMap((k) => lists[k]))];
};

// Unmarked videos are kept as 0, not removed, so a scan does not mark them again from YouTube's red bar.
const unmark = (watched, ids) => ({ ...watched, ...Object.fromEntries(ids.filter((id) => watched[id]).map((id) => [id, 0])) });

// A live stream has no fixed length, so only reaching its end counts.
const isWatched = ({ played, duration, ended, live }) =>
  ended || (!live && duration > 0 && played >= duration * 0.9);

// Whether a watch page's HTML says its live broadcast is over. Running and upcoming ones have no end time.
const liveEnded = (html) => /"liveBroadcastDetails":\{[^}]*"endTimestamp"/.test(html);

// Splits the list into at most `max` squares for the popup's map. part = share of that square watched.
const mapSquares = (ids, watched, max) => {
  const count = Math.min(ids.length, max);
  return Array.from({ length: count }, (_, i) => {
    const group = ids.slice(Math.floor((i * ids.length) / count), Math.floor(((i + 1) * ids.length) / count));
    return { ids: group, part: 1 - unwatched(group, watched).length / group.length };
  });
};

// A thumbnail's time label, "4:05" or "1:02:03", in seconds. 0 if there is none.
const parseLength = (text) =>
  (text.match(/(?:\d+:)?\d{1,2}:\d\d/)?.[0].split(':') ?? []).reduce((total, part) => total * 60 + Number(part), 0);

// Total length of these videos. One of unknown length counts as the average known one, else as `guess`.
const totalSeconds = (ids, lengths, guess = 0) => {
  const known = ids.map((id) => lengths[id]).filter(Boolean);
  const sum = known.reduce((a, b) => a + b, 0);
  const missing = ids.length - known.length;
  return { seconds: sum + missing * (known.length ? sum / known.length : guess), estimated: missing > 0 };
};

const formatTime = ({ seconds, estimated }) => {
  const minutes = Math.round(seconds / 60);
  if (!minutes) return '';
  const text = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return estimated ? `≈ ${text}` : text;
};

const QUALITY_ORDER = ['tiny', 'small', 'medium', 'large', 'hd720', 'hd1080', 'hd1440', 'hd2160', 'highres'];

// offered: the player's list, best first. wanted: 'lowest', a level such as 'hd720', or 'premium' (1080p Premium).
const pickQuality = (offered, wanted) => {
  const usable = offered.filter((q) => QUALITY_ORDER.includes(q.quality) && q.isPlayable !== false);
  const isPremium = (q) => /premium/i.test(q.qualityLabel);
  const premium = wanted === 'premium' && usable.find((q) => q.quality === 'hd1080' && isPremium(q));
  if (premium) return { quality: premium.quality, formatId: premium.formatId };
  const max = QUALITY_ORDER.indexOf(wanted === 'premium' ? 'hd1080' : wanted); // 'lowest' -> -1
  const normal = usable.filter((q) => !isPremium(q));
  // The best one not above the choice; if there is none (or "lowest"), the smallest on offer.
  const best = normal.find((q) => QUALITY_ORDER.indexOf(q.quality) <= max) ?? normal.at(-1);
  return best ? { quality: best.quality, formatId: null } : null;
};

if (typeof module !== 'undefined') module.exports = { channelTab, videoId, watchUrl, unwatched, isWatched, mapSquares, pickQuality, parseLength, totalSeconds, formatTime, channelIds, unmark, liveEnded };
