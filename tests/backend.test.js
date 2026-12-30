const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, readFile, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');

test('source IDs are sequential, priorities remain editable, movie and series lookup works', async t => {
  const directory = await mkdtemp(path.join(tmpdir(),'movie-manager-v3-'));
  // PUT updates existing IDs only; explicitly provision the fixtures used below.
  await writeFile(path.join(directory,'movies.json'), JSON.stringify(Object.fromEntries(
    ['MV-123','MV-124','SE-085EP03'].map(id=>[id,{id,title:'Fixture',year:'',description:'',poster:'',sources:[]}]))));
  const app = createApp({ directory, env: { ADMIN_TOKEN:'fixture-token' } });
  const server = await new Promise(resolve => {
    const s=app.listen(0,'127.0.0.1',()=>resolve(s));
  });
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port;
  const create = (id, items) => fetch(base+'/api/admin/movies/'+id, {
    method:'PUT',
    headers:{authorization:'Bearer fixture-token','content-type':'application/json'},
    body:JSON.stringify({title:'Authorized fixture',sources:items})
  });
  const mk = (n,type='dFile',extra={}) => ({ sourceId:99,Priority:99,serverType:type,masterUrl:'https://example.test/'+n, ...extra });
  const verify = (sources, n) => {
    assert.deepEqual(sources.map(s=>s.sourceId),Array.from({length:n},(_,i)=>i+1));

  };
  let r=await create('MV-123',[mk('a','dFile',{Priority:7}),mk('b','hls',{Priority:2}),mk('c','dash',{Priority:11})]);
  assert.equal(r.status,200);
  const first=(await r.json()).data.sources;verify(first,3);assert.deepEqual(first.map(x=>x.Priority),[7,2,11]);
  r=await create('MV-123',[mk('c','dash',{Priority:4}),mk('a','dFile',{Priority:1})]);assert.equal(r.status,200);
  let raw=await(await fetch(base+'/api/videos/MV-123')).json();
  verify(raw.sources,2);assert.deepEqual(raw.sources.map(x=>x.Priority),[4,1]);
  assert.equal(raw.sources[0].serverType,'dash');
  r=await create('SE-085EP03',[mk('a','hls/dFile',{isScrapable:true,IdentityKey:'fixture-only'})]);assert.equal(r.status,200);
  raw=await(await fetch(base+'/api/videos/SE-085?ep=3')).json();
  verify(raw.sources,1);
  assert.equal(raw.sources[0].serverType,'hls/dFile');
  assert.equal(raw.sources[0].mediaId,'SE-085EP03');
  assert.deepEqual(await(await fetch(base+'/api/videos/SE-085?ep=4')).json(),{sources:[]});
  const data=JSON.parse(await readFile(path.join(directory,'movies.json'),'utf8'));
  assert.equal(data['MV-123'].sources[0].Priority,4);
  assert.equal((await create('MV-124',[mk('x','hls/dFile')])).status,400);
  assert.equal((await create('MV-124',[mk('x','dFile',{Priority:-1})])).status,400);
  assert.equal((await fetch(base+'/manage')).status,200);
  assert.equal((await fetch(base+'/watch/MV-123')).status,200);
});
