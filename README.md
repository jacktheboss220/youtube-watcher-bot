# Channel Watcher

Channel Watcher is a Chrome extension that plays the unwatched videos, Shorts, or live streams from a YouTube channel tab one at a time.

## Features

- Scans a channel's Videos, Shorts, or Live tab when you ask it to, and can be stopped midway
- Takes all videos on the tab, or only the first N
- Plays them one at a time in a separate window
- Quality: lowest (default), 720p, 1080p, 1080p Premium, 2K, or 4K, with 60 fps when the video has it; if a video lacks your choice, the best one below it plays
- Muted by default, with a switch to turn sound on
- Playback speeds from 1x to 2x (ads and streams that are live now stay at 1x)
- Marks a video watched after 90% has played, or when it ends (live streams only when they end)
- Counts videos that YouTube already shows as watched
- Puts a "✓ Watched" badge on thumbnails of watched videos
- Unmarks a video (right-click its thumbnail or page, **Mark as not watched**) and can forget a whole channel (**Reset channel** in the popup)
- Can show the dislike count on video pages (not Shorts pages); off until you turn on **Dislike count** in the popup. Uses [Return YouTube Dislike](https://returnyoutubedislike.com)
- Keyboard shortcuts: **Alt+Shift+K** skips, **Alt+Shift+Q** stops, **Alt+Shift+L** likes or unlikes the video in front, else the one playing
- Shows how long the remaining videos will take at your speed, and how much you have watched (≈ means estimated; Shorts show no length, so unknown ones count as 1 minute)
- Closes the tab, or the whole browser, when a live stream you opened yourself ends
- Skips videos that cannot play, such as members-only, removed, or upcoming ones
- Does not skip ads; ad time is not counted
- Can like each video the watcher finishes; off until you turn on **Like finished videos** in the popup
- Otherwise likes only when you press the shortcut; does not comment or subscribe
- The toolbar icon works on YouTube only

## Install locally

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the repository directory.
5. Reload any YouTube tabs that were already open.

After updating the code, click the reload icon on the extension's card, then reload your YouTube tabs.

## Usage

1. Open a channel's **Videos**, **Shorts**, or **Live** tab.
2. Click the extension icon, then **Scan videos**. Stay on the tab while it scans.
3. Choose how many videos (10, 25, 50, 100, All, or type a number), the speed, quality, and mute.
4. Click **Watch**. Use **Skip video** or **Stop** while it plays.

Videos play in the order the page shows. For oldest first, pick **Oldest** on the channel page before scanning.

## Close when a live ends

Open a live stream, click the extension icon, then **Close tab when live ends** or **Close browser when live ends**. Keep that live open in the tab: moving to another video cancels it, and so does reloading the page.

It closes only once YouTube says the broadcast is over: when playback reaches the end, or after about a minute with nothing playing (a paused or frozen player). The stream then counts as watched, and is liked if **Like finished videos** is on. **Close browser** closes every Chrome window, so save unfinished work in other tabs first.

## Good to know

- To change a shortcut, open `chrome://extensions/shortcuts`. Liking needs you to be signed in to YouTube.
- **Like finished videos** needs you to be signed in, never removes a like, and leaves skipped videos alone. YouTube's fake engagement policy covers automated likes: it can remove them or act on your account.
- Dislike counts are estimates. While the switch is on, the ID of each video you open is sent to returnyoutubedislikeapi.com.
- A video you unmarked by right-click stays unwatched until the extension plays it through again, even if YouTube shows its red bar.
- **Reset channel** forgets what the extension recorded. **Scan again** then marks videos with YouTube's red bar as watched again.
- The watched list is stored in Chrome on this computer. Removing the extension erases it; reloading keeps it.
- Videos you watched outside the extension are picked up by a scan only when YouTube shows its red progress bar on them: you need to be signed in with watch history on. Shorts usually have no bar.
- A video that stalls halfway, or a stream that never ends, needs **Skip video**.
- Chrome must stay open and the computer awake. Videos play in real time.
- A YouTube layout change can break scanning.

## Development

This extension has no build step or package dependencies.

Run the test suite with Node.js:

```sh
node --test test.js
```
