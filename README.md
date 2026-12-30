# Vanta • Temporary Movie Backend

A single Express app with a vanilla HTML/CSS/JS movie catalog, details page, watch/download player and admin manager. Default port: 6969. The supplied Vanta player is integrated with masked URLs from the existing Sub Stream Server. No React or frontend framework; HLS, DASH and the browser download engine retain the reference player's media libraries (hls.js, Shaka and mux.js via CDN).

## Run locally

Node.js 20.12 or newer.

```bash
npm ci
cp .env.example .env
npm start
```

On Windows Command Prompt use `copy .env.example .env`. Set a strong private ADMIN_TOKEN and the existing CACHE_REFRESH_TOKEN values of both hosted services in .env before using Manage. Open http://localhost:6969 and http://localhost:6969/manage.

## Pages and flow

| Page | Purpose |
|---|---|
| / | Saved movies, title/ID search, movie cards |
| /movie/MV-002 | Details, poster, watch, download, share |
| /watch/MV-002 | Masked playback, player controls, share link, next-server failover, download |
| /watch/MV-002?download=1 | Opens the download sheet after resolving a source |
| /manage | Admin token sign-in, movie CRUD, source mapping CRUD, cache refresh |

The browser requests POST /api/play/:id. The backend calls the Sub Stream Server's POST /video/:id with FSV; the returned masked URL and source type are used in the player. The player loads the manifest and chunk URLs by itself. Fatal playback errors use a per-watch-page FSV list to request a different source; the user can also click Next server. No raw source URL is included in the public movie catalog. Opening a share link resolves a fresh masked URL. Playback has an elapsed-time loading screen, including while Render services wake up, a bounded timeout, and retry. If the temporary backend itself is asleep, its own HTML/loader cannot appear until Render delivers the page.

Download uses the provided reference player's browser download functionality for supported HLS and direct files; it does not require a separate raw source URL. DASH playback is supported via Shaka; DASH downloads and iframe/embed playback are not implemented in the supplied player. Browser codecs, CORS, media format and CDN availability affect playback and downloads. Only download media you own or are authorized to access and save.

## Data storage

The three runtime JSON files remain compatible with the previous backend:

- `movies.json`: movies, series episodes, source URLs and their IdentityKey references.
- `sourceMapping.json`: complete mappings keyed by IdentityKey.
- `idCounters.json`: movie, series and mapping high-water marks.

On startup the server loads the JSON files into its local in-memory cache. Existing files are **never replaced with seed files**. Missing files are initialized from the included data/ or seed/ (on a first-time external DATA_DIR mount, the supplied data/ is preferred). Existing mapping values and movie/source fields are unchanged except for IdentityKey references. The included mapping keys are now sequential.

All writes run through one serialized transaction: validate everything; write and fsync a recovery journal; atomically replace all JSON files; fsync; remove the journal; then publish the updated cache. After a crash or server restart, a pending journal is replayed before serving requests. Corrupt JSON fails startup rather than silently replacing data. Do not edit live JSON files outside the admin API; the cache is loaded on startup and writes are serialized for one server instance only.

**Persistent disk is required on hosts with ephemeral filesystems.** JSON durability only protects files on storage that survives container replacement, restart and redeploy. Set DATA_DIR to an actual persistent disk mount (see Render setup below). Back up all three files together; copy the recovery journal too if it exists. Do not commit runtime JSON containing private URLs or header values.

## Movie / series source mapping workflow

1. Open Manage → Add movie / series; choose Movie or Series and add one or more video sources.
2. Paste a Video Source URL, e.g. `https://video.example.com/path/clip.mp4?key=test`. The **Base URL** automatically becomes `https://video.example.com` (protocol, hostname and port if present; no path, query or fragment).
3. Base URL is editable. A manual edit is retained while changing the source URL in that draft; click **Use source domain** to resume automatic extraction. If the base origin already exists, the form displays **Already Added**, the existing IdentityKey, base URL and every saved header/custom field. Shared headers are read-only in this form; edit them in Source mappings. Otherwise Referer, Origin, Cookie and custom headers start empty.
4. IdentityKey is read-only; no dropdown. The server reuses a stored mapping for the same protocol/hostname/port without creating a duplicate or overwriting its existing configuration. New mapping IDs are allocated sequentially, from `iDen-001` onward. Multiple sources can reference a single mapping. A one-time startup migration renumbers old stored mappings in existing order and updates movie references atomically; every original mapping value is preserved, even if several old records share a domain. The exact normalized Base URL wins, otherwise the first matching origin in saved order is used. An orphaned legacy source reference is repaired by domain, or by creating a blank-header mapping from its unchanged URL if no matching record exists. The read-only next-ID preview may change if another admin saves first.
5. Save movie & mappings commits the movie and mappings together and refreshes the local cache. The Resolver and Stream cache refresh endpoints are then called automatically, for both movie/episode create and update (and delete). Their individual results appear in the UI. The saved JSON is retained even when remote refresh fails; use the separate Source mappings tab's **Refresh both caches** to retry. Startup also attempts a refresh when refresh tokens are configured.
6. The separate **Source mappings** tab still supports add (automatic ID, reuses an existing domain), edit, delete and cache refresh. Movie/source deletion does not automatically delete mapping records; unused mappings can be deleted separately. A mapping used by a movie cannot be deleted until its references are removed. Deleted numeric keys are not reused.

For a new live scraper with no source URL, enter its Base URL manually. Existing scraper identities are preserved. Keep the original server types, priorities, source ordering, series episode flow, Resolver responses, catalog, playback, downloads and branding.

## APIs

| Method | Endpoint | What it returns |
|---|---|---|
| GET | /health | Health status |
| GET | /api/catalog | Public movie metadata |
| GET | /api/catalog/:id | Movie details |
| POST | /api/play/:id | Masked URL, source ID and type |
| GET | /api/videos/:videoId | Resolver-compatible raw {sources:[...]} |
| GET | /api/videos/SE-98?ep=23 | Episode sources |
| GET | /api/source-mapping | Raw source mapping object |
| GET | /api/admin/movies | All movies with sources and next ID previews |
| POST | /api/admin/movies | Create movie/episode + auto mappings; refresh both caches |
| PUT | /api/admin/movies/:id | Update movie/episode + mappings; refresh both caches |
| DELETE | /api/admin/movies/:id | Delete movie; keep mappings; refresh both caches |
| GET | /api/admin/mappings | List mappings |
| POST | /api/admin/mappings | Add mapping with automatic ID or reuse existing domain |
| PUT | /api/admin/mappings/:id | Edit an existing mapping, then notify both servers |
| DELETE | /api/admin/mappings/:id | Delete mapping, then notify both servers |
| POST | /api/admin/refresh | Manually notify both server caches |

Every /api/admin endpoint requires Authorization: Bearer <ADMIN_TOKEN>. Set the token only in .env/Render Environment, not in browser source or Git. The admin UI keeps the token in page memory for the current session.

### Playback example

```http
POST /api/play/MV-002
Content-Type: application/json

{"FSV":[]}
```

Response example:

```json
{"success":true,"videoId":"MV-002","sourceId":1,"srcType":"hls","url":"https://sub-stream-server.onrender.com/api/manifest/example/master.m3u8/iDen-001/master"}
```

### Save movie example

```http
POST /api/admin/movies
Authorization: Bearer YOUR_ADMIN_TOKEN
Content-Type: application/json
```

```json
{
  "mediaType": "movie",
  "title": "My demo movie",
  "year": "2026",
  "description": "Authorized test media",
  "poster": "",
  "sources": [{
    "sourceId": 1,
    "Priority": 1,
    "serverNameCustom": "Server 1",
    "serverType": "dFile",
    "masterUrl": "https://example.com/authorized-demo.mp4",
    "IdentityKey": "",
    "isScrapable": false,
    "sourceMapping": {
      "baseUrl": "",
      "Referer": "",
      "Origin": "",
      "Cookie": ""
    }
  }]
}
```

The optional `sourceMapping` object accepts the same flat fields as the standalone mapping API. A matching saved Base URL origin is always reused, even if new header values are submitted with the movie. Blank or omitted baseUrl is filled from the source URL's origin. Do not submit the mapping ID preview as a new IdentityKey; allow the server to assign the key. The response includes `data.sources[].IdentityKey`, `saved: true`, and separate `refresh` results. The Resolver's existing raw `{sources:[...]}` and raw mapping contracts are unchanged; mapping headers are not embedded in movie sources.

### Mapping and cache refresh

```http
POST /api/admin/mappings
Authorization: Bearer YOUR_ADMIN_TOKEN
Content-Type: application/json
```

```json
{"baseUrl":"https://example.com/","Referer":"https://example.com/","Origin":"https://example.com","Cookie":"","x-demo":"test"}
```

After saving the JSON, the backend sends POST /api/cache/refresh to both:
- https://url-resolver-best-server-chooser.onrender.com
- https://sub-stream-server.onrender.com

Each receives its own bearer token from the backend environment. Requests run concurrently. Response includes separate `refresh` status objects. If either service is asleep, misconfigured, or fails, the file remains saved; retry notification from Manage > Source mappings > Refresh both caches.

**Custom headers and security:** In default compatibility mode, the current deployed servers access the existing internal GET endpoints without auth, so only standard non-secret header values are returned publicly. Arbitrary custom fields can be added in the UI; for fake (non-secret) test values only, explicitly set ALLOW_PUBLIC_TEST_HEADERS=true. Never publish real tokens, cookies, or signed header secrets. For private values, configure INTERNAL_API_TOKEN and update both dependent clients to authenticate their requests. On the Resolver, add Authorization: Bearer <INTERNAL_API_TOKEN> to Axios GET calls in src/services/GetVideoFromOwnDB.js and config/sourceMapping.js. On the Sub Stream Server, add the same header to the mapping fetch in src/config/sourceMapping.js. Set the matching ENV variable in those services and redeploy before enabling INTERNAL_API_TOKEN here. Existing deployed clients are not modified by this ZIP. For production, also restrict the video resolution and stream endpoints to authorized users and sources, use rate limits, and isolate internal APIs.

## Render setup

**Before replacing the old deployment, back up its current JSON data.** A new ZIP cannot restore files already erased by an ephemeral deployment.

1. Use a Render service that supports a persistent disk. Mount it at `/var/data` (or your chosen absolute mount path).
2. Configure `DATA_DIR=/var/data` in the Render Environment. The path must be the actual persistent disk mount, not a normal ephemeral folder. Run one backend instance.
3. Before accepting new uploads, copy your existing `movies.json`, `sourceMapping.json`, `idCounters.json` (and any pending journal) into that mounted directory. Stop the writer while taking a backup. If there is no saved data on the disk, the app initializes it from the included data/ and seed/ files. Do not overwrite a disk that already has live data.
4. Build: `npm ci`. Start: `npm start`. Health check path: `/health`. Render supplies PORT; the process binds to 0.0.0.0.
5. Set ADMIN_TOKEN, STREAM_SERVER_URL, RESOLVER_SERVER_URL, STREAM_CACHE_REFRESH_TOKEN and RESOLVER_CACHE_REFRESH_TOKEN using your existing service settings. Tokens are **not included**. Set INTERNAL_API_TOKEN only if both dependent services are configured to send it.
6. Add a small authorized test movie, verify the two cache refresh statuses, restart/redeploy the backend, then check the movie, mappings and next IdentityKey again. Keep periodic off-host backups.

If the host has no persistent disk, a restart or redeploy that replaces the filesystem may still lose data. This cannot be fixed by in-memory cache or JSON alone. Use a persistent-volume service or a durable external database. The app warns on Render startup when DATA_DIR is missing, but does not provision storage for you. The one-time IdentityKey migration changes old key names, so refresh both dependent service caches after upgrading. Existing masked links with old IdentityKeys should be regenerated by reopening the movie.

## Verification

Run `npm test`. Tests cover persisted movies and mapping configuration after an actual process kill and restart, journal recovery after an interrupted commit, one-time sequential ID migration, concurrency-safe domain reuse, invalid mapping rollback, editable priority, standalone mappings, reference protection, cache refresh requests after commits and failure handling, Resolver response compatibility, branding, and fullscreen orientation behavior. Hosted Render services, real-device playback and actual iOS orientation behavior require your own deployment/device check.

## Updated management form and player

- Select Movie or Series. The numeric ID is read-only and generated by the backend, with separate MV and SE sequences. Each sequence starts after the highest existing or previously allocated number (minimum three digits, e.g. MV-003 or SE-001). Persist `data/idCounters.json` with the other data files so IDs are not reused after deletion or restart. Allocation is serialized within one server process. The read-only preview can change if another admin saves first.
- Create using POST /api/admin/movies with `mediaType: "movie"` or `mediaType: "series"` plus a positive `episode`. The response contains the actual generated `data.id`. PUT only updates an existing ID. Series episode numbers may be edited using PUT with `episode`; the series base remains unchanged, and duplicate episode numbers return 409. Changing an episode number changes its share/play URL; old URLs are not redirected.
- To add another episode to an existing series, select an episode and click Add episode; the same read-only series ID is used. The POST body includes `seriesBase` (e.g. "SE-001") and the new `episode`. No new series ID is allocated.
- Source Type dropdown supports hls, dFile, dash and embed, with combinations for Live scraper. All types use the same Source URL input, stored in masterUrl. Old embedUrl-only records remain readable and migrate on save. The current player and stream service still do not implement embed playback.
- Source ID is read-only and assigned automatically in order starting at 1 on every save. Priority starts sequentially for new sources, is editable, and is saved as entered. Lower numbers have higher preference; equal priorities are resolved by source ID. Moving/removing sources may reassign numeric IDs, so reload active watch pages after changes.
- The direct-file player uses one native video source assignment, waits for canplay, starts at 1x and seeks once when a scrub is released. The Native controls button switches to the browser's own player controls without changing the stream URL. Audio/video synchronization depends on the media and browser; these changes remove application-level playback/seek conflicts but are not a verified fix for every stream.
- Existing input data is preserved as supplied. Copy your old private .env into the extracted folder (not included in the ZIP). Do not upload actual .env or runtime data/ to a public repository.
- Additional mock tests: npm test covers ID generation, API source numbering, editable priorities and the direct-file playback event sequence. Actual playback/audio sync was not checked in a browser here.

## Mobile fullscreen

Tap the custom fullscreen button. On mobile the player attempts to lock screen orientation to landscape, then unlocks when leaving fullscreen. If the browser supports element fullscreen but refuses orientation lock, the player rotates its entire video/control stage in portrait viewport and maps touch scrubbing to the rotated coordinates. On browsers that only support native video fullscreen (some iOS Safari versions), the device/browser controls the actual orientation. The original custom/native controls and player functions remain available.

## Site branding

Set SITE_NAME in .env or Render Environment (e.g. SITE_NAME=My Cinema). Blank or unset defaults to Vanta. All four pages, navigation branding, browser titles and media-session fallback use the configured name. Restart/redeploy after changing it.
