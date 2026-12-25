# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Channel Watcher is a Manifest V3 Chrome extension that plays the unwatched videos, Shorts or live streams of a YouTube channel tab one at a time. There is no build step, linter or package dependency. See [README.md](README.md) for user-facing behaviour.

## Commands

```sh
node --test test.js                                              # all tests
node --test --test-name-pattern="picks the wanted quality" test.js  # one test
```

To try a change, load the folder at `chrome://extensions` (Developer mode, **Load unpacked**). After editing, reload the extension's card and then any open YouTube tabs.

The tests use a fake `chrome` API and do not cover `content.js` or `popup.js`. To run the real extension headless on this Windows machine:

- Start Chrome Dev (`C:/Program Files/Google/Chrome Dev/Application/chrome.exe`) with a temporary profile and `--headless=new --remote-debugging-pipe --enable-unsafe-extension-debugging`. Branded Chrome ignores `--load-extension`.
- Load the folder with the CDP call `Extensions.loadUnpacked`, then drive the service worker with `Runtime.evaluate` after attaching to its target.
- Keep the channel tab active while a scan runs: YouTube stops drawing videos in a hidden tab.

## Architecture

**`lib.js` is shared by four loaders**: the service worker (`importScripts`), the content script (listed before `content.js` in the manifest), the popup (`<script>` tag) and the tests (`require`). It must stay a plain script with pure functions, and anything a test needs goes in the `module.exports` line at the bottom.

**`chrome.storage.local` is the shared state**: `watched` (a time, or `0` for unmarked by right-click, so test truthiness rather than key presence; `reset` deletes a channel's entries so a scan can mark them again), `lists` (keyed `@name/videos`), `lengths`, `job`, `speed`, `muted`, `limit`, `quality`, `dislikeCount` (off by default: the lookup sends video IDs to a third party), `autoLike` (off by default: automated likes risk the user's account). The popup writes settings straight to storage; `background.js` reacts to `muted` and `quality`, `content.js` to `speed`, `watched` and `dislikeCount`. Defaults are repeated in `get()` (`background.js`) and `read()` (`popup.js`).

**Messages**:

| From | To | Types |
|---|---|---|
| popup | content script | `scan`, `stop-scan`, `scan-status`, `live-status`, `close-live` |
| content script | popup | `progress` |
| content script | service worker | `found`, `whoami`, `watched`, `playing`, `dislikes`, `live-over` |
| popup | service worker | `go`, `skip`, `stop`, `reset` |

The service worker also takes keyboard shortcuts (`commands` in the manifest) and the "Mark as not watched" context menu.

**Playback loop**: `go` opens a separate window and stores a `job`. `load()` navigates that tab to the head of the queue, so the content script starts fresh for every video. It sends `whoami`, and only the job's tab showing the head of the queue gets `true` and runs `watch()`. `watch()` reports `watched`, and `next()` loads the following one. A `chrome.alarms` timer skips videos that never start.

**Close when a live ends** works on a tab the user opened, not the watcher tab. The content script holds the armed state (a reload drops it), and sends `live-over` only when the fetched watch page has an `endTimestamp` (`liveEnded`): the player's `ended` event, or a minute without progress, is just the cue to ask.

**Service worker rules**:

- The worker can be shut down at any time, so state lives in storage and timers use `chrome.alarms`.
- `dislikes` is answered outside `serial()`: it changes nothing, and a slow third-party server must not hold up playback.
- Every state change runs through `serial()` so events do not overwrite each other. `go`, `next`, `stop` and `load` assume they are already inside it; calling `serial()` from within a serialized task deadlocks.
- Functions passed to `inPage()` run in the page's own JavaScript world (to reach YouTube's player), so they must be self-contained. The test fake picks them by name (`readQualities`, `setQuality`, `clickLike`).
- A new `chrome.*` call in `background.js` usually needs a matching fake in `start()` in `test.js`.

**YouTube dependence**: there is no official API here. Scanning and playback rely on YouTube's DOM selectors and undocumented player methods, so check those first when something stops working.

## Behaviour to preserve

Videos play in real time, ad time never counts toward watched, ads are not skipped, and the extension likes only on the user's shortcut press or with `autoLike` switched on (which never removes a like), and never comments or subscribes. Muting is done on the tab, and the saved player quality is restored, so the user's own YouTube settings stay as they were.
