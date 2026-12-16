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

On first startup, the app initializes `data/movies.json`, `data/idCounters.json` and `data/sourceMapping.json` from the seed directory. The included demo movie retains the supplied MV-002 source fixture. All 26 original mapping identifiers are kept; the two non-empty custom/private header values were blanked in the seed to avoid committing credentials. Add authorized test sources or movies through Manage.

All saves replace JSON atomically and are serialized in a single process. Movie data is no longer a constant fixture returned for every ID. Unknown IDs return an empty source list. Series episodes can also be saved under IDs like SE-98EP23; the Resolver's GET /api/videos/SE-98?ep=23 selects that episode.

On Render, an ephemeral filesystem is not durable across redeploys or instance replacement. For durable storage, attach a persistent disk (on a service/plan that supports it), set DATA_DIR to its mount directory, and use a single instance. Don't commit runtime JSON files containing private URLs or mapping values.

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
| POST | /api/admin/movies | Create a movie or series episode; backend assigns the ID |
| PUT | /api/admin/movies/:id | Update an existing movie or series episode |
| DELETE | /api/admin/movies/:id | Delete a movie |
| GET | /api/admin/mappings | List mappings |
| PUT | /api/admin/mappings/:id | Add/update mapping, then notify both servers |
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
    "isScrapable": false
  }]
}
```

### Mapping and cache refresh

```http
PUT /api/admin/mappings/iDen-001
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

Update the existing temporary backend repo with these files. Use Node, build `npm ci`, start `npm start`, health path `/health`. Render supplies PORT; bind to 0.0.0.0. Copy the rest of the .env.example settings to Render Environment (replace placeholders). Existing Resolver and Sub Stream Server continue using their current URLs for this backend's /api/videos and /api/source-mapping. Set STREAM_SERVER_URL to the correct hosted Sub Stream Server origin; it must return masked URLs on that same origin.

## Verification

Run `npm test`. Local mock-server tests cover movie CRUD, JSON persistence after restart, catalog metadata, the Resolver response contract, FSV forwarding, update/delete refresh calls and auth controls. JavaScript syntax checked; full browser playback/download and hosted Render services were not verified here.

## Updated management form and player

- Select Movie or Series. The numeric ID is read-only and generated by the backend, with separate MV and SE sequences. Each sequence starts after the highest existing or previously allocated number (minimum three digits, e.g. MV-003 or SE-001). Persist `data/idCounters.json` with the other data files so IDs are not reused after deletion or restart. Allocation is serialized within one server process. The read-only preview can change if another admin saves first.
- Create using POST /api/admin/movies with `mediaType: "movie"` or `mediaType: "series"` plus a positive `episode`. The response contains the actual generated `data.id`. PUT only updates an existing ID. Series episode numbers may be edited using PUT with `episode`; the series base remains unchanged, and duplicate episode numbers return 409. Changing an episode number changes its share/play URL; old URLs are not redirected.
- To add another episode to an existing series, select an episode and click Add episode; the same read-only series ID is used. The POST body includes `seriesBase` (e.g. "SE-001") and the new `episode`. No new series ID is allocated.
- Source Type dropdown supports hls, dFile, dash and embed, with combinations for Live scraper. All types use the same Source URL input, stored in masterUrl. Old embedUrl-only records remain readable and migrate on save. The current player and stream service still do not implement embed playback.
- Source ID is read-only and assigned automatically in order starting at 1 on every save. Priority starts sequentially for new sources, is editable, and is saved as entered. Lower numbers have higher preference; equal priorities are resolved by source ID. Moving/removing sources may reassign numeric IDs, so reload active watch pages after changes.
- The direct-file player uses one native video source assignment, waits for canplay, starts at 1x and seeks once when a scrub is released. The Native controls button switches to the browser's own player controls without changing the stream URL. Audio/video synchronization depends on the media and browser; these changes remove application-level playback/seek conflicts but are not a verified fix for every stream.
- Existing input data is preserved as supplied. Copy your old private .env into the extracted folder (not included in the ZIP). Do not upload actual .env or runtime data/ to a public repository.
- Additional mock tests: npm test covers ID generation, API source numbering, editable priorities and the direct-file playback event sequence. Actual playback/audio sync was not checked in a browser here.

## Site branding

Set SITE_NAME in .env or Render Environment (e.g. SITE_NAME=My Cinema). Blank or unset defaults to Vanta. All four pages, navigation branding, browser titles and media-session fallback use the configured name. Restart/redeploy after changing it.
