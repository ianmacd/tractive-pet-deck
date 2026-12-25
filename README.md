# Tractive pet status for Stream Deck

A Stream Deck plugin for pets (dogs, cats, or both) with Tractive GPS trackers. Every action works on a key or a
Stream Deck + dial, and each key picks its pet from the pets on your Tractive account (the
first one unless you choose). Each
action shows one thing; press a key (or a dial) to refresh it.

| Action | What it shows |
|---|---|
| **Location** | Photo, name, where the pet is, today's distance and the time of the last fix |
| **Map** | Today's heatmap over your zones, the pet's position and today's distance |
| **All pets map** | Every pet on the account on one map, each in its own colour with its initial, the latest stretch of each trail, and the names below in the same colours |
| **Live mode** | Press to switch the tracker's Live mode on or off; red with the time left while it's on |
| **Activity** | Active minutes as a ring that turns from red to green as it nears the daily goal, or the distance covered; today, or a bar for each of the last 7 days |
| **Sleep** | Hours asleep, with the day drawn as a 24-hour clock (sleep, rest, active, tracker off), or the last 7 days as bars |
| **Heart** | Resting heart rate status |
| **Breathing** | Resting breathing rate status |
| **Scratching** | Scratching status |
| **Barking** | Barking status (dogs; other pets show *Dogs only*) |
| **Health overview** | Activity ring plus four status dots (optional) |
| **Tracker battery** | Battery level; a lightning bolt while charging; Tractive's battery rating (such as *full*) and power saving; red and a flash at 20 % |
| **Tracker info** | The tracker's firmware version and build, model and edition, and the time of its last report |
| **Find pet** | Press: light (off after 5 min). Hold: beep (30 s). Dial: turn right to beep, left to stop |

Tractive gives heart rate, breathing, scratching and barking as a status (normal, elevated, and
so on), not as numbers, so that is what the keys draw. For the first week with a new tracker
Tractive is still learning what's normal, and the keys say so. Just after midnight, until the
day's first sync, the keys show *Not synced yet* in grey. Health data reaches Tractive only
every few hours. The full health reply is logged once per pet per session, under *Health*.

### The last 7 days

Activity and Sleep keys have a **Period** setting: *Today* or *Last 7 days*, ending today. Bars are
scaled to the week's largest, except sleep, where a full-height bar is a whole day: asleep below,
awake above, and any space on top is time not synced or with the tracker off. The dashed line is
the activity goal, shown when at least one day reached it. The figure is the average of the full
days before today.

Tractive's API gives activity and sleep for today only, so the plugin writes each day down: every
10 minutes, for every pet on the account, whichever keys are showing and whatever their refresh
setting. So the week fills in from the day this version was installed, and only while the Stream
Deck app is running. What the tracker syncs after midnight about the day before is missed. A past
day whose data stops before 18:00 is drawn faint and left out of the average; a day with none is a
dot. Distance comes from the tracker's positions, which Tractive keeps, so past days show at once.

The days are kept in `%APPDATA%\tractive-pet-deck\history.json` (up to 400 per pet), so
updating the plugin doesn't lose them. Each PC keeps its own.

Windows only. Not affiliated with Tractive or Elgato. It uses Tractive's unofficial API, the same
one the aiotractive library uses, so a change at Tractive can break it.

## Where "where" comes from

By default the plugin uses only what's in your Tractive account:

- Your **Home** safe zone is the boundary. Other safe zones are named areas; **danger** zones are
  forbidden areas. Without any zones, a circle of 50 m round the home point is used.
- A Wi-Fi fix means the tracker is on your home Wi-Fi, so it shows as *At home*.

For more detail, point **Property file** (on any Location or Map key; shared by all keys) at a
GeoJSON file of your own:

- one Polygon with `"role": "boundary"` (and a `name`),
- named Polygons or MultiPolygons for areas (`name`, optionally `id`, `kind`, `"forbidden": true`),
- Points with `"role": "gate"` and a `name` for gates.

`scripts/make_property_file.py` builds one from a boundary file and an areas file (needs
shapely). Keep the file outside this repository if it describes a private property. The plugin
reloads it when it changes.

### Colours

Dark when all is well; **amber** at the boundary, at a gate or next to a forbidden area; **red**
outside the boundary or inside a forbidden area (the key also flashes the Stream Deck alert
once); **grey** when there's been no fix for 30 minutes (not counting home Wi-Fi, which reports
rarely); **purple** with a crossed-out tracker when the tracker is off the pet. A GPS fix outside the boundary counts as an escape only if it's further out than 5 m or
its own uncertainty (up to 30 m).

### Tracker off

Tractive's activity timeline marks the times the tracker isn't on the pet. When the latest stretch
is "off", the Location and Map keys turn purple and say since when; on the All pets map that pet's
dot and legend dot are hollow. The timeline only reaches Tractive every few hours (with the
activity data), so this can be late; a GPS fix outdoors after it clears the mark.

### Live mode

Tractive reports Live mode only on its push channel, so while a Live mode key is on the deck, or
Live mode may start by itself, the plugin keeps that connection open. While Live mode is on, Location, Map and All pets keys for that
pet refresh every 15 seconds. Live mode uses much more battery, and Tractive ends it by itself.

### Starting Live mode by itself

With **Start Live mode** set (on a Live mode, Location, Map or All pets key; shared by all keys), the
plugin starts Live mode as soon as a pet is **red**, or also as soon as it's **amber**. It's off by
default. There's no wait on amber, because outside Live mode the next position can be many minutes
away; Live mode soon shows whether the pet is lingering or just passing. While it's on, every pet on the account is checked once a minute, even if
no key for it is showing. How soon trouble is noticed depends on how often the tracker reports
outside Live mode.

It's safe with several Stream Decks on one account:

- The plugin only ever starts Live mode by itself, and never stops it. Tractive's command is "on" or
  "off", not a toggle, so two decks asking for "on" at the same moment is harmless.
- Each deck hears over the push channel what the others (or the Tractive app) did, and doesn't ask
  again while Live mode is on.
- If someone stops Live mode, it isn't started again until the pet has been clear for 5 minutes, or
  goes from amber to red. A deck recognises a stop made elsewhere by the time that was left.
- A press on a Live mode key within 5 seconds of it coming on by itself, or on another deck, doesn't
  stop it: that press was most likely meant to start it.

If Live mode runs out while the pet is still red, it's started again. For amber that happens at most
three times, at least 3 minutes apart, until the pet has been clear for 5 minutes, so a pet asleep by the fence doesn't flatten its battery.

Each change of colour, and why Live mode was or wasn't started, is logged under *Auto Live*.

### Requests

All requests to Tractive go through one queue, at least 1 second apart by default (aiotractive uses 2 s;
1 s works in practice; *Request gap* changes this; 0 = no pause),
and keys asking for the same thing at the same time share one request. So when the Stream Deck
wakes up with many keys, they fill in one after another instead of all getting *429 Too Many
Requests*. If Tractive still answers 429, everything waits (as long as Tractive asks, or 10, 30,
then 60 seconds) and tries again.

## Install

Download `com.ian.tractive-dog.streamDeckPlugin` from the
[latest release](https://github.com/ianmacd/tractive-pet-deck/releases/latest) and
double-click it (Windows, Stream Deck 7.1 or later). Then, in the Stream Deck app, find the
actions in the **Tractive Pet Status** category and drag them onto keys or dials.

For development, link the folder instead (needs Node.js 24 and npm):

```powershell
npm install
npm run build
npx streamdeck link com.ian.tractive-dog.sdPlugin
```

then restart the Stream Deck app. After changing the code: `npm run build`, then
`npx streamdeck restart com.ian.tractive-dog`. Don't install the packaged file and link the
folder at the same time.

## Login

The plugin looks for your Tractive login in this order:

1. Email and password on a Location, Map or All pets map key (shared by all keys, stored in
   Stream Deck's global settings on that PC).
2. The `TRACTIVE_EMAIL` and `TRACTIVE_PASSWORD` environment variables.
3. tractive-mcp's saved login, `%USERPROFILE%\.config\tractive-mcp\credentials.json`.

Until it finds one, every key shows **Add Tractive login** instead of its usual display. If
Tractive turns the login down, the keys say **Tractive login refused**; the plugin then waits ten
minutes before trying the same login again, so as not to get the account locked. Changing the
email or password tries again at once.

## Using it on another PC

The login and the other "All keys" settings belong to the PC, not to the plugin file, so a
fresh install starts without them:

1. Install the plugin as [above](#install).
2. Drag a **Location** action onto a key and select it. The settings panel needs an internet
   connection.
3. Under "All keys", enter the Tractive email and password. Use the account that owns the pets,
   or your own account if the pets have been shared with you in the Tractive app.
4. Pick the pet. The other keys fill in within a few seconds.

Leave the property file blank unless that PC has its own copy. If the keys still don't work,
the plugin's log is in
`%APPDATA%\Elgato\StreamDeck\Plugins\com.ian.tractive-dog.sdPlugin\logs\`.

## Settings

| Setting | Default | Notes |
|---|---|---|
| Pet | First pet on the account | Picked from your account's pets. |
| Photo | On | Location only. The profile photo from the Tractive app, if it has one. |
| Show | Active minutes | Activity only. Active minutes or distance. |
| Period | Today | Activity and Sleep. Today or the last 7 days. |
| Refresh (min) | 2 (location), 10 (others) | 0 = only when pressed. A location key set to 0 can't warn you of an escape. |
| Property file | none | Location and Map, shared by all keys. See above. |
| Start Live mode | Only when a key is pressed | Live mode, Location, Map and All pets map, shared by all keys. Or when a pet is red, or amber or red. See above. |
| Distance | Like the Tractive app | Location, Map and All pets map, shared by all keys. Or *Smoothed*; see below. |
| Request gap (ms) | 1000 | Location, Map and All pets map, shared by all keys. Pause between requests to Tractive; 0 = none. |

The settings panel loads Elgato's sdpi-components from the web, so it needs an internet
connection.

## How it works

- Distance today: all fixes since local midnight, worked out in one of two ways (the *Distance*
  setting, shared by all keys). *Like the Tractive app* (the default) adds up the straight lines
  between consecutive fixes, as the app appears to, leaving out only lone fixes that leap away
  faster than a pet can run and straight back. *Smoothed* also ignores GPS wobble: the trail only
  moves on once a fix is further from the last counted point than the two fixes' combined
  uncertainty (8 to 30 m), so a resting pet gains nothing from drift, but it cuts corners and
  reads lower, most of all in Live mode. Tractive doesn't publish its daily distance through any
  API call we know of, so the plugin works it out from the fixes either way.
- Heatmap: each outdoor GPS fix (uncertainty up to 25 m) counts for the time until the next fix,
  up to 15 minutes, so the hot spots are where the pet spent time, not where it reported most.

## Development

`npm test`, `npm run typecheck`, `npm run preview` (writes PNGs to `previews/`; set
`PROPERTY_FILE`, `ZONES_FILE` and `FIXES_FILE` to preview real data), `npm run icons`,
`npm run pack`.

| File | What it does |
|---|---|
| `src/tractive.ts` | Tractive API client and login lookup |
| `src/login.ts` | Whether there's a working login; keys show how to add one when not |
| `src/geo.ts` | Where a fix is; distance covered |
| `src/geo-source.ts` | Zones from Tractive geofences or a property file |
| `src/tracker.ts` | Is the tracker off the pet? |
| `src/live.ts` | Live mode state from Tractive's push channel |
| `src/auto-live.ts` | Starts Live mode by itself on red or amber |
| `src/pets.ts` | Shared caches, so several keys don't multiply requests |
| `src/history.ts` | What each day came to, kept on this PC |
| `src/week-render.ts` | Draws the 7-day charts |
| `src/render.ts`, `src/health-render.ts` | Draw the keys and dials as SVG |
| `src/actions/` | The Stream Deck actions |

Logs are written to the plugin's `logs` folder.

## Licence

Copyright © 2026 Ian Macdonald. GPL-3.0-or-later; see [LICENSE](LICENSE).
