# Merged temporary backend

One Express test server for both resolver APIs. Default port: 6969.
Use Node.js 18+.

```bash
npm ci
npm start
```

## APIs
- GET http://127.0.0.1:6969/api/videos/MV-002
- GET http://127.0.0.1:6969/api/videos/SE-98?ep=23
- GET http://127.0.0.1:6969/api/source-mapping
- GET http://127.0.0.1:6969/health

The video endpoint returns the original uploaded fixture as {sources:[...]}
for every ID/episode, intentionally for testing. Edit video-source.js to change
the test source (restart the server after the edit). The mapping endpoint
returns the supplied sourceMapping.json as a raw object, and reads the file
on every GET, so saving changes needs no restart.

## Resolver .env
```env
BACKEND_URL=http://127.0.0.1:6969/api/videos
SOURCE_MAPPING_API_URL=http://127.0.0.1:6969/api/source-mapping
SOURCE_MAPPING_REFRESH_MS=0
CACHE_REFRESH_TOKEN=your-private-random-token
```

For immediate mapping refresh after a JSON edit, POST to the resolver
(http://127.0.0.1:5000/api/cache/refresh) with Authorization: Bearer
your-private-random-token. Or set the refresh interval to a positive
number of milliseconds for automatic refresh.

PORT can be overridden via environment variable. The default host is
127.0.0.1; it is intentionally local-only because the mapping and fixture
can contain private credentials and signed URLs. Do not make this
unauthenticated demo publicly accessible. For remote deployment, protect
both endpoints and the configuration with appropriate access controls.

Run tests: npm test. Stop: Ctrl+C.
