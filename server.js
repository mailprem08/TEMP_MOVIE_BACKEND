const path = require('node:path');
const fs = require('node:fs/promises');
const { timingSafeEqual } = require('node:crypto');
const express = require('express');
const cors = require('cors');
const { createStore } = require('./src/store');
const { nextId, episodeId, conflictingEpisode } = require('./src/mediaIds');
const { createIntegrations } = require('./src/integrations');
const { invalid, movieId, validMovie, mappingId, validMapping, failedServers } = require('./src/validation');

function createApp(options = {}) {
  const env = options.env || process.env;
  const store = createStore(options.directory || env.DATA_DIR || path.join(__dirname, 'data'), path.join(__dirname, 'seed'));
  const integrations = createIntegrations(env);
  const allowPublicTestHeaders = env.ALLOW_PUBLIC_TEST_HEADERS === 'true';
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((req,res,next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });
  const wrap = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
  const readAuth = (token, required = false) => (req,res,next) => {
    if (!token) return required ? res.status(503).json({ success:false,message:'ADMIN_TOKEN is not configured' }) : next();
    const expected = Buffer.from('Bearer ' + token);
    const actual = Buffer.from(req.get('authorization') || '');
    if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) return res.status(401).json({ success:false,message:'Unauthorized' });
    next();
  };
  const getMovie = async id => {
    const films = await store.read('movies');
    if (!Object.hasOwn(films, id)) throw invalid('Movie not found', 404);
    return films[id];
  };
  const publicMovie = m => ({ id:m.id,title:m.title,year:m.year,description:m.description,poster:m.poster,sourceCount:m.sources.length });

  app.get('/health', (_req,res) => res.json({ success:true,service:'temporary-movie-backend' }));
  app.get('/api/catalog', wrap(async (_req,res) => res.json({ success:true,data:Object.values(await store.read('movies')).map(publicMovie) })));
  app.get('/api/catalog/:id', wrap(async (req,res) => res.json({ success:true,data:publicMovie(await getMovie(movieId(req.params.id))) })));
  app.post('/api/play/:id', wrap(async (req,res) => {
    const id = movieId(req.params.id);
    await getMovie(id);
    res.json({ success:true,videoId:id,...await integrations.resolve(id, failedServers(req.body?.FSV)) });
  }));

  // Backward-compatible Resolver contract: raw {sources:[...]}.
  app.get('/api/videos/:videoId', cors(), readAuth(env.INTERNAL_API_TOKEN), wrap(async (req,res) => {
    let id = req.params.videoId.toUpperCase();
    const movies = await store.read('movies');
    if (/^SE-\d+$/.test(id)) {
      if (!/^\d+$/.test(String(req.query.ep ?? ''))) return res.json({ sources:[] });
      const needle = Number(req.query.ep);
      id = Object.keys(movies).find(key => key.startsWith(id+'EP') && Number(key.split('EP').at(-1))===needle) || '';
    }
    res.json({ sources:Object.hasOwn(movies,id) ? movies[id].sources : [] });
  }));
  app.get('/api/source-mapping', readAuth(env.INTERNAL_API_TOKEN), wrap(async (_req,res) => {
    const data = await store.read('mappings');
    // Never return stored arbitrary header values when unauthenticated.
    if (!env.INTERNAL_API_TOKEN && !allowPublicTestHeaders) {
      for (const value of Object.values(data)) {
        for (const field of Object.keys(value)) {
          if (!['baseurl','referer','origin','user-agent','accept','accept-language','content-type'].includes(field.toLowerCase())) value[field] = '';
        }
      }
    }
    res.json(data);
  }));
  app.all('/api/source-mapping', (_req,res) => res.set('Allow','GET').status(405).json({ success:false,message:'Use GET' }));

  const admin = express.Router();
  admin.use(readAuth(env.ADMIN_TOKEN,true));
  admin.get('/movies', wrap(async (_req,res) => {
    const data = await store.read('movies');
    const counters = await store.read('counters');
    res.json({ success:true,data,nextIds:{movie:nextId(data,counters,'movie'),series:nextId(data,counters,'series')} });
  }));
  // Allocate IDs under the serialized movies write queue, not in the browser.
  admin.post('/movies', wrap(async (req,res) => {
    const { mediaType, episode, seriesBase } = req.body || {};
    if (!['movie','series'].includes(mediaType)) throw invalid('Choose movie or series');
    if (seriesBase != null && mediaType !== 'series') throw invalid('Invalid series selection');
    const item = await store.change('movies', async data => {
      const counters = await store.read('counters');
      let base;
      if (seriesBase != null) {
        base = String(seriesBase).toUpperCase();
        if (!/^SE-\d+$/.test(base) || !Object.keys(data).some(id => id.startsWith(base+'EP'))) throw invalid('Series not found',404);
      } else {
        base = nextId(data,counters,mediaType);
      }
      const id = mediaType === 'series' ? episodeId(base,episode) : movieId(base);
      if (conflictingEpisode(data,id)) throw invalid('This episode already exists',409);
      const created = validMovie(id,req.body);
      // Persist the high-water mark so deleted IDs are never allocated again.
      if (seriesBase == null) await store.change('counters', marks => {
        marks[mediaType] = BigInt(base.slice(3)).toString();
      });
      data[id] = created;
      return created;
    });
    res.status(201).json({ success:true,data:item });
  }));
  admin.put('/movies/:id', wrap(async (req,res) => {
    const id = movieId(req.params.id);
    const item = await store.change('movies', data => {
      if (!Object.hasOwn(data,id)) throw invalid('Movie not found; use POST to create',404);
      let target = id;
      const series = /^(SE-\d+)EP(\d+)$/.exec(id);
      if (series && req.body?.episode != null) {
        const candidate = episodeId(series[1],req.body.episode);
        // Preserve existing URL spelling when the episode number is unchanged.
        if (BigInt(series[2]) !== BigInt(candidate.split('EP')[1])) target = candidate;
      }
      if (conflictingEpisode(data,target,id)) throw invalid('This episode already exists',409);
      const updated = validMovie(target,req.body);
      if (target !== id) delete data[id];
      data[target] = updated;
      return updated;
    });
    res.json({ success:true,data:item });
  }));
  admin.delete('/movies/:id', wrap(async (req,res) => {
    const id = movieId(req.params.id);
    await store.change('movies', async data => {
      if (!Object.hasOwn(data,id)) throw invalid('Movie not found',404);
      await store.change('counters', marks => {
        for (const type of ['movie','series']) marks[type] = (BigInt(nextId(data,marks,type).slice(3))-1n).toString();
      });
      delete data[id];
    });
    res.json({ success:true });
  }));
  admin.get('/mappings', wrap(async (_req,res) => res.json({ success:true,data:await store.read('mappings'),protectedReads:!!env.INTERNAL_API_TOKEN,allowPublicTestHeaders })));
  admin.put('/mappings/:id', wrap(async (req,res) => {
    const id = mappingId(req.params.id);
    const item = validMapping(req.body, env.INTERNAL_API_TOKEN, allowPublicTestHeaders);
    await store.change('mappings', data => { data[id] = item; });
    res.json({ success:true,saved:true,refresh:await integrations.refreshAll() });
  }));
  admin.delete('/mappings/:id', wrap(async (req,res) => {
    const id = mappingId(req.params.id);
    await store.change('mappings', data => { if (!Object.hasOwn(data,id)) throw invalid('Mapping not found',404); delete data[id]; });
    res.json({ success:true,saved:true,refresh:await integrations.refreshAll() });
  }));
  admin.post('/refresh', wrap(async (_req,res) => res.json({ success:true,refresh:await integrations.refreshAll() })));
  app.use('/api/admin', admin);

  const publicDir = path.join(__dirname,'public');
  const siteName = String(env.SITE_NAME || '').trim() || 'Vanta';
  // Escape for text and HTML attributes; the frontend reads the decoded name
  // from the html element's data attribute, never interpolates it into JS.
  const escapedName = siteName.replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[char]);
  const pages = new Set(['index.html','details.html','watch.html','manage.html']);
  const renderPage = file => wrap(async (_req,res) => {
    const template = await fs.readFile(path.join(publicDir,file),'utf8');
    res.type('html').set('Cache-Control','no-store').send(template.replaceAll('__SITE_NAME__', () => escapedName));
  });
  app.get('/', renderPage('index.html'));
  app.get('/movie/:id', renderPage('details.html'));
  app.get('/watch/:id', renderPage('watch.html'));
  app.get('/manage', renderPage('manage.html'));
  app.get('/assets/:filename', (req,res,next) => {
    const file=req.params.filename;
    return pages.has(file) ? renderPage(file)(req,res,next) : next();
  });
  app.use('/assets', express.static(publicDir, { index:false, fallthrough:true }));
  app.use((_req,res) => res.status(404).json({ success:false,message:'Route not found' }));
  app.use((err,_req,res,_next) => res.status(err.status || 500).json({ success:false,message:err.status ? err.message : 'Server error' }));
  return app;
}

if (require.main === module) {
  try { process.loadEnvFile(path.join(__dirname,'.env')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const port = Number(process.env.PORT || 6969);
  const app = createApp();
  const server = app.listen(port,'0.0.0.0', () => console.log('Temp Movie Backend listening on port ' + port));
  let stopping = false;
  const shutdown = () => { if (stopping) return; stopping=true; server.close(()=>process.exit(0)); setTimeout(()=>process.exit(0),3000).unref(); };
  for (const sig of ['SIGINT','SIGTERM','SIGHUP']) process.on(sig,shutdown);
}
module.exports = { createApp };
