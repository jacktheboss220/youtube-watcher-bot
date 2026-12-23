# Channel Watcher

Channel Watcher is a Chrome extension that plays the unwatched videos, Shorts, or live streams from a YouTube channel tab one at a time.

## Features

- Automatically finds videos on a channel's Videos, Shorts, or Live tab
- Opens an isolated, muted watcher tab and advances through the unwatched queue
- Remembers watched videos with Chrome local storage
- Marks a regular video watched after 90% has played, or immediately when it ends
- Keeps live streams at normal speed and skips ads
- Supports playback speeds from 1x through 2x
- Provides progress, skip, and stop controls in the popup
- Automatically skips videos that do not start within two minutes

## Install locally

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the repository directory.
5. Open a YouTube channel page under one of these tabs:
   - `Videos`
   - `Shorts`
   - `Live`

## Usage

1. Open the extension popup from the Chrome toolbar.
2. Click **Watch** to play all unwatched videos in the current channel tab.
3. Use the speed selector to change playback speed.
4. Use **Skip video** to move to the next item or **Stop** to end the queue and close the watcher tab.

Watched status is kept locally in Chrome. The list is reset when the extension data is cleared.

## Development

This extension has no build step or package dependencies.

Run the test suite with Node.js:

```sh
node --test test.js
```
