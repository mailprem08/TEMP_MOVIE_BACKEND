const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createApp } = require('../server');
const { createStore } = require('../src/store');

const json = async (dir,name) => JSON.parse(await readFile(path.join(dir,name),'utf8'));
const listen = async server => { await new Promise(r=>server.listen(0,'127.0.0.1',r)); return 'http://127.0.0.1:'+server.address().port; };
const close = async server => { server.closeAllConnections(); await new Promise(r=>server.close(r)); };
const source = (url, extra={}) => ({serverType:'dFile', masterUrl:url, ...extra});

test('movie and episode mapping transactions survive restart, preserve config and automatically refresh both caches', async t => {
  const directory=await mkdtemp(path.join(tmpdir(),'movie-persistence-'));
  const calls=[];
  let base, server, refreshFails=false;
  const mock=http.createServer(async (req,res)=>{
    const mapping=await json(directory,'sourceMapping.json');
    const movies=await json(directory,'movies.json');
    calls.push({token:req.headers.authorization,method:req.method,url:req.url,mapping,movies});
    res.statusCode=refreshFails?503:200;
    res.setHeader('content-type','application/json');res.end(JSON.stringify({success:!refreshFails}));
  });
  const service=await listen(mock);
  const env={ADMIN_TOKEN:'admin-test',INTERNAL_API_TOKEN:'internal-test',RESOLVER_SERVER_URL:service,
    STREAM_SERVER_URL:service,RESOLVER_CACHE_REFRESH_TOKEN:'resolver-test',STREAM_CACHE_REFRESH_TOKEN:'stream-test'};
  async function restart(){
    if(server)await close(server);
    const app=createApp({directory,env});await app.locals.storeReady;
    server=http.createServer(app);base=await listen(server);
  }
  t.after(async()=>{if(server)await close(server);await close(mock);await rm(directory,{recursive:true,force:true});});
  await restart();
  const req=async (endpoint,method='GET',body,token='admin-test')=>{
    const r=await fetch(base+endpoint,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:r.status,body:await r.json()};
  };
  const admin=(endpoint,method,body)=>req('/api/admin'+endpoint,method,body);
  const before=(await admin('/movies')).body;
  const create=await admin('/movies','POST',{mediaType:'movie',title:'Authorized test',sources:[
    source('https://video.example.test:8443/folder/demo.mp4?x=1'),
    source('https://other.example.test/movie.mp4',{sourceMapping:{baseUrl:'https://custom.example.test/path',Referer:'https://example.test/',Origin:'',Cookie:'synthetic-cookie','X-Demo':'value'}})
  ]});
  assert.equal(create.status,201);assert.equal(create.body.saved,true);
  assert.equal(create.body.refresh.length,2);assert.ok(create.body.refresh.every(r=>r.ok));
  const id=create.body.data.id,[first,second]=create.body.data.sources,k1=first.IdentityKey,k2=second.IdentityKey;
  assert.equal(k1,before.nextIds.mapping);assert.equal(BigInt(k2.slice(5)),BigInt(k1.slice(5))+1n);
  assert.equal(first.sourceMapping,undefined);assert.equal(second.sourceMapping,undefined);
  const mappings=await json(directory,'sourceMapping.json');
  assert.deepEqual(mappings[k1],{baseUrl:'https://video.example.test:8443',Referer:'',Origin:'',Cookie:''});
  assert.equal(mappings[k2].baseUrl,'https://custom.example.test/path');
  assert.equal(mappings[k2]['X-Demo'],'value');assert.equal(mappings[k2].Cookie,'synthetic-cookie');
  assert.deepEqual(new Set(calls.map(c=>c.token)),new Set(['Bearer resolver-test','Bearer stream-test']));
  for(const c of calls){assert.equal(c.url,'/api/cache/refresh');assert.equal(c.method,'POST');assert.ok(c.movies[id]);assert.deepEqual(c.mapping[k1],mappings[k1]);}
  // Sensitive values never appear in the videos response.
  const raw=await req('/api/videos/'+id,'GET',undefined,'internal-test');
  assert.equal(raw.status,200);assert.equal(raw.body.sources[1].IdentityKey,k2);assert.equal(raw.body.sources[1].sourceMapping,undefined);
  assert.equal((await req('/api/source-mapping','GET',undefined,'wrong')).status,401);
  const initialMovies=await json(directory,'movies.json');
  const initialCounters=await json(directory,'idCounters.json');
  const invalid=await admin('/movies','POST',{mediaType:'movie',title:'Invalid',sources:[
    source('https://valid.example.test/test.mp4'),source('https://invalid.example.test/2.mp4',{sourceMapping:{Host:'not-allowed'}})
  ]});
  assert.equal(invalid.status,400);assert.deepEqual(await json(directory,'movies.json'),initialMovies);
  assert.deepEqual(await json(directory,'sourceMapping.json'),mappings);assert.deepEqual(await json(directory,'idCounters.json'),initialCounters);
  assert.equal(calls.length,2);
  await restart();
  assert.deepEqual((await admin('/movies')).body.data[id],create.body.data);
  assert.deepEqual((await admin('/mappings')).body.data[k1],mappings[k1]);
  const edited=await admin('/movies/'+id,'PUT',{title:'Edited',sources:[
    {...second,sourceMapping:{...mappings[k2],'X-Demo':'updated'}},
    {...first,sourceMapping:{...mappings[k1],baseUrl:'https://manual.example.test'}}
  ]});
  assert.equal(edited.status,200);assert.equal(edited.body.data.sources[0].IdentityKey,k2);
  const newKey=edited.body.data.sources[1].IdentityKey;assert.notEqual(newKey,k1);
  const afterEdit=(await admin('/mappings')).body.data;
  assert.equal(afterEdit[newKey].baseUrl,'https://manual.example.test');
  assert.deepEqual(afterEdit[k1],mappings[k1]);
  assert.deepEqual(afterEdit[k2],mappings[k2]); // shared config is never overwritten by movie save
  const beforeReuse=(await admin('/movies')).body.nextIds.mapping;
  const reuse=await admin('/movies','POST',{mediaType:'movie',title:'Reuse existing',sources:[
    source('https://video.example.test:8443/another.mp4'),
    source('https://video.example.test:8443/third.mp4'),
    source('https://other.example.test/a.mp4',{sourceMapping:{baseUrl:'https://custom.example.test/path',Referer:'https://ignored.example.test'}})
  ]});
  assert.equal(reuse.status,201);
  assert.deepEqual(reuse.body.data.sources.map(s=>s.IdentityKey),[k1,k1,k2]);
  assert.equal((await admin('/movies')).body.nextIds.mapping,beforeReuse);
  assert.deepEqual((await admin('/mappings')).body.data,afterEdit);
  const episode=await admin('/movies','POST',{mediaType:'series',episode:'1',title:'Test episode',sources:[source('https://episodes.example.test/1.mp4')]});
  assert.equal(episode.status,201);
  const episode2=await admin('/movies','POST',{mediaType:'series',seriesBase:episode.body.data.id.split('EP')[0],episode:'2',title:'Test episode 2',sources:[source('https://episodes.example.test/2.mp4')]});
  assert.equal(episode2.status,201);
  const seq=await Promise.all([1,2,3].map(i=>admin('/movies','POST',{mediaType:'movie',title:'Concurrent '+i,sources:[source('https://concurrent-'+i+'.example.test/a')]})));
  const ids=seq.map(r=>r.body.data.sources[0].IdentityKey); assert.equal(new Set(ids).size,3);
  const highest=ids.map(k=>BigInt(k.slice(5))).sort((a,b)=>a>b?1:-1).at(-1);
  assert.equal((await admin('/mappings/'+k1,'DELETE')).status,409);
  const proposed='iDen-'+(highest+1n).toString().padStart(3,'0');
  const manualResult=await admin('/mappings','POST',{baseUrl:'https://standalone.example.test',Referer:'',Origin:'',Cookie:''});
  assert.equal(manualResult.status,201);const manual=manualResult.body.id;assert.equal(manual,proposed);
  const duplicate=await admin('/mappings','POST',{baseUrl:'https://standalone.example.test/path',Referer:'',Origin:'',Cookie:''});
  assert.equal(duplicate.status,200);assert.equal(duplicate.body.id,manual);assert.equal(duplicate.body.reused,true);
  var race=await Promise.all([1,2,3].map(i=>admin('/movies','POST',{mediaType:'movie',title:'Race '+i,sources:[source('https://race.example.test/'+i)]})));
  assert.equal(new Set(race.map(x=>x.body.data.sources[0].IdentityKey)).size,1);
  const raceKey=race[0].body.data.sources[0].IdentityKey;
  assert.equal((await admin('/mappings/'+manual,'DELETE')).status,200);
  assert.equal((await admin('/movies/'+id,'DELETE')).status,200);
  assert.ok((await admin('/mappings')).body.data[k1]); // not lost if source/movie deleted
  await restart();
  refreshFails=true;
  const later=await admin('/movies','POST',{mediaType:'movie',title:'Refresh failure is not data loss',sources:[source('https://safe.example.test/a')]});
  assert.equal(later.status,201);assert.ok(later.body.refresh.every(x=>!x.ok));
  assert.equal(BigInt(later.body.data.sources[0].IdentityKey.slice(5)),BigInt(raceKey.slice(5))+1n);
  await restart();assert.ok((await admin('/movies')).body.data[later.body.data.id]);
  assert.ok((await admin('/mappings')).body.data[later.body.data.sources[0].IdentityKey]);
});

test('pending transaction replays every JSON file before cache becomes available',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'movie-recover-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const seeds=path.join(__dirname,'../seed');
  const original=createStore(directory,seeds);await original.ready;
  const state=await original.snapshot();
  state.movies['MV-9999']={id:'MV-9999',title:'Recovery',sources:[{IdentityKey:'iDen-99999999'}]};
  state.mappings['iDen-99999999']={baseUrl:'https://example.test',Referer:'',Origin:'',Cookie:''};
  state.counters={movie:'9999',mapping:'99999999'};
  // Simulate process interruption after only the first target file was replaced.
  await writeFile(path.join(directory,'.pending-transaction.json'),JSON.stringify({version:1,state}));
  await writeFile(path.join(directory,'movies.json'),JSON.stringify(state.movies));
  const restored=createStore(directory,seeds);await restored.ready;
  assert.deepEqual(await restored.snapshot(),state);
  assert.deepEqual(await json(directory,'sourceMapping.json'),state.mappings);
  assert.deepEqual(await json(directory,'idCounters.json'),state.counters);
  assert.equal((await readFile(path.join(directory,'.pending-transaction.json')).catch(e=>e)).code,'ENOENT');
  const cache=await restored.read('mappings');delete cache['iDen-99999999'];
  assert.ok((await restored.read('mappings'))['iDen-99999999']);
});

test('real process kill and restart keeps movie, mapping and next IdentityKey',async t=>{
  const { spawn }=require('node:child_process');
  const { once }=require('node:events');
  const directory=await mkdtemp(path.join(tmpdir(),'movie-process-'));
  let child;
  async function stop(){
    if(child && child.exitCode===null && child.signalCode===null){const done=once(child,'exit');child.kill('SIGKILL');await done;}
    child=null;
  }
  t.after(async()=>{await stop();await rm(directory,{recursive:true,force:true});});
  async function start(){
    child=spawn(process.execPath,[path.join(__dirname,'../server.js')],{env:{...process.env,PORT:'0',DATA_DIR:directory,ADMIN_TOKEN:'restart-test',INTERNAL_API_TOKEN:'',STREAM_CACHE_REFRESH_TOKEN:'',RESOLVER_CACHE_REFRESH_TOKEN:''},stdio:['ignore','pipe','pipe']});
    const port=await new Promise((resolve,reject)=>{
      let output='';
      const timeout=setTimeout(()=>reject(Error('Server startup timeout')),10000);
      child.stdout.on('data',chunk=>{output+=chunk;const m=/listening on port (\d+)/.exec(output);if(m){clearTimeout(timeout);resolve(m[1]);}});
      child.once('exit',code=>{clearTimeout(timeout);reject(Error('Process exited '+code));});
      child.once('error',err=>{clearTimeout(timeout);reject(err);});
    });
    return 'http://127.0.0.1:'+port;
  }
  let base=await start();
  const headers={authorization:'Bearer restart-test','content-type':'application/json'};
  const r=await fetch(base+'/api/admin/movies',{method:'POST',headers,body:JSON.stringify({mediaType:'movie',title:'Process restart',sources:[source('https://demo.example.test/movie.mp4')]})});
  assert.equal(r.status,201);const movie=(await r.json()).data,key=movie.sources[0].IdentityKey;
  await stop();base=await start();
  const data=await(await fetch(base+'/api/admin/movies',{headers})).json();
  assert.deepEqual(data.data[movie.id],movie);
  const maps=await(await fetch(base+'/api/admin/mappings',{headers})).json();
  assert.equal(maps.data[key].baseUrl,'https://demo.example.test');
  assert.equal(BigInt(data.nextIds.mapping.slice(5)),BigInt(key.slice(5))+1n);
});

test('legacy identities migrate once starting from 001, preserving all mapping data and exact movie links',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'mapping-identity-migration-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const old={'iDen-999':{baseUrl:'https://example.test/custom/',Referer:'https://refer.example.test/',Origin:'',Cookie:'', 'X-Test':'keep'},
    'iDen-2':{baseUrl:'https://another.example.test',Referer:'',Origin:'',Cookie:''},
    'iDen-8329':{baseUrl:'https://example.test',Referer:'',Origin:'',Cookie:''}};
  const films={
    'MV-001':{id:'MV-001',title:'Legacy',sources:[{...source('https://sample.example.test/clip'),IdentityKey:'iDen-999'},{...source('https://another.example.test/file'),IdentityKey:'not-listed'},{...source('https://orphan.example.test/video'),IdentityKey:'old-orphan'}]}
  };
  await writeFile(path.join(directory,'movies.json'),JSON.stringify(films));
  await writeFile(path.join(directory,'sourceMapping.json'),JSON.stringify(old));
  await writeFile(path.join(directory,'idCounters.json'),JSON.stringify({movie:'8',mapping:'999999'}));
  const app=createApp({directory,env:{ADMIN_TOKEN:'fixture'}});
  await app.locals.storeReady;
  const maps=await json(directory,'sourceMapping.json'),movies=await json(directory,'movies.json'),counters=await json(directory,'idCounters.json');
  assert.deepEqual(Object.keys(maps),['iDen-001','iDen-002','iDen-003','iDen-004']);
  assert.deepEqual(Object.values(maps).slice(0,3),Object.values(old));
  assert.equal(maps['iDen-004'].baseUrl,'https://orphan.example.test');
  assert.deepEqual(movies['MV-001'].sources.map(s=>s.IdentityKey),['iDen-001','iDen-002','iDen-004']);
  assert.deepEqual(movies['MV-001'].sources.map(({IdentityKey,...s})=>s),films['MV-001'].sources.map(({IdentityKey,...s})=>s));
  assert.equal(counters.mapping,'4');assert.equal(counters.movie,'8');assert.equal(counters.identitySchemaVersion,1);
  const restart=createApp({directory,env:{ADMIN_TOKEN:'fixture'}});await restart.locals.storeReady;
  assert.deepEqual(await json(directory,'sourceMapping.json'),maps);assert.deepEqual(await json(directory,'movies.json'),movies);
  assert.deepEqual(await json(directory,'idCounters.json'),counters);
});
