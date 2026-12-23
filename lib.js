// Shared by the service worker, the content script, the popup and the tests.

// "https://www.youtube.com/@name/videos" -> "@name/videos", anything else -> null
const channelTab = (url) => {
  const match = new URL(url).pathname.match(/^\/(@[^/]+|(?:channel|c|user)\/[^/]+)\/(videos|shorts|streams)\/?$/);
  return match ? `${match[1]}/${match[2]}` : null;
};

const videoId = (href) => href.match(/(?:\/watch\?v=|\/shorts\/)([\w-]{11})/)?.[1] ?? null;

const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

const unwatched = (ids, watched) => ids.filter((id) => !watched[id]);

// A live stream has no fixed length, so only reaching its end counts.
const isWatched = ({ played, duration, ended, live }) =>
  ended || (!live && duration > 0 && played >= duration * 0.9);

// Splits the list into at most `max` squares for the popup's map. part = share of that square watched.
const mapSquares = (ids, watched, max) => {
  const count = Math.min(ids.length, max);
  return Array.from({ length: count }, (_, i) => {
    const group = ids.slice(Math.floor((i * ids.length) / count), Math.floor(((i + 1) * ids.length) / count));
    return { ids: group, part: 1 - unwatched(group, watched).length / group.length };
  });
};

if (typeof module !== 'undefined') module.exports = { channelTab, videoId, watchUrl, unwatched, isWatched, mapSquares };
