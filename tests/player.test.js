const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const playerHtml=fs.readFileSync(path.join(__dirname,'../public/watch.html'),'utf8');
const direct=playerHtml.slice(playerHtml.indexOf('function loadDirect(url)'),playerHtml.indexOf('// ------------------------------------------------------------------ helpers',playerHtml.indexOf('function loadDirect(url)')));
test('direct video makes one source assignment and waits for canplay before play at 1x', async()=>{
  class FakeVideo extends EventTarget {
    paused=true;
    defaultPlaybackRate=1.5;
    playbackRate=1.5;
    preservesPitch=false;
    srcAssignments=0;
    plays=0;
    loads=0;
    set src(value){this.url=value;this.srcAssignments++;}
    load(){this.loads++;}
    play(){this.plays++;this.paused=false;return Promise.resolve();}
  }
  const video=new FakeVideo();
  const ctx=vm.createContext({video,setTimeout,clearTimeout});
  const loadDirect=vm.runInContext(direct+';loadDirect',ctx);
  const p=loadDirect('https://example.test/masked');
  assert.equal(video.srcAssignments,1);
  assert.equal(video.loads,0);
  assert.equal(video.playbackRate,1);
  assert.equal(video.defaultPlaybackRate,1);
  assert.equal(video.plays,0);
  video.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(video.plays,0);
  video.dispatchEvent(new Event('canplay'));
  await p;
  video.dispatchEvent(new Event('canplay'));
  assert.equal(video.plays,1);
});
test('form composes movie and series IDs with user-entered numeric part',()=>{
  const site=fs.readFileSync(path.join(__dirname,'../public/site.js'),'utf8');
  const start=site.indexOf('  function composeVideoId()');
  const end=site.indexOf('  function updateIdFields()',start);
  const fields={mid:{value:'001'},episode:{value:'3'},mediaType:{value:'movie'}};
  const ctx=vm.createContext({$:id=>fields[id],currentMovie:null});
  const compose=vm.runInContext(site.slice(start,end)+';composeVideoId',ctx);
  assert.equal(compose(),'MV-001');
  fields.mediaType.value='series';
  assert.equal(compose(),'SE-001EP03');
  fields.episode.value='0';
  assert.equal(compose(),'');
  ctx.currentMovie='SE-001EP9';
  fields.episode.value='9';
  assert.equal(compose(),'SE-001EP9');
});

test('mobile fullscreen requests landscape, unlocks on exit, and supports rotated scrubbing if lock fails',async()=>{
  const from=playerHtml.indexOf('  mobileFullscreen() {');
  const to=playerHtml.indexOf('  async pip() {',from);
  let locked=[],unlocked=0,classes=new Set();
  const root={classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)}};
  const document={fullscreenElement:null,exitFullscreen:async()=>{document.fullscreenElement=null;}};
  root.requestFullscreen=async()=>{document.fullscreenElement=root;};
  const orientation={lock:async mode=>locked.push(mode),unlock:()=>unlocked++};
  const btn={};
  const context=vm.createContext({document,screen:{orientation},navigator:{userAgent:'Android'},matchMedia:()=>({matches:true}),$:()=>btn,icon:x=>x});
  const Player=vm.runInContext('class Player{'+playerHtml.slice(from,to)+'};Player',context);
  const player=new Player();player.root=root;player.v={};player.toast=()=>assert.fail('unexpected fullscreen failure');
  await player.fullscreen();assert.deepEqual(locked,['landscape']);assert.equal(btn.innerHTML,'exit');assert.ok(classes.has('landscape-fallback'));
  await player.fullscreen();assert.equal(unlocked,1);assert.ok(!classes.has('landscape-fallback'));
  orientation.lock=async()=>{throw Error('not supported');};
  await player.fullscreen();assert.ok(classes.has('landscape-fallback'));
  const element={getBoundingClientRect:()=>({left:10,top:20,width:40,height:200})};
  assert.equal(player.horizontalRatio(element,{clientX:15,clientY:120}),0.5);
  await player.fullscreen();assert.ok(!classes.has('landscape-fallback'));assert.equal(unlocked,1);
});

test('Vanta content detection selects HLS playlists with nonstandard extensions and keeps masked URLs', async () => {
  const typeStart=playerHtml.indexOf('const typeOf = name =>');
  const typeEnd=playerHtml.indexOf('\n',typeStart);
  const detectStart=playerHtml.indexOf('async function detectKind(url)');
  const detectEnd=playerHtml.indexOf('// ------------------------------------------------------------------ engine adapters',detectStart);
  const requested=[];
  let responseType='text/plain', responseBody='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nvariant.txt\n', responseStatus=206;
  const context=vm.createContext({
    proxyUrl:url=>url, AbortController, TextDecoder, Uint8Array, setTimeout, clearTimeout,
    fetch: async (url,options)=>{
      requested.push({url, options});
      return new Response(responseBody,{status:responseStatus,headers:{'Content-Type':responseType}});
    }
  });
  const resolveKind=vm.runInContext(playerHtml.slice(typeStart,typeEnd)+'\n'+playerHtml.slice(detectStart,detectEnd)+'\nresolvePlaybackKind',context);
  const masked='https://example.test/api/manifest/opaque/master.txt';
  assert.equal(await resolveKind('dFile',masked),'hls');
  assert.equal(requested[0].url,masked);
  assert.equal(requested[0].options.headers.Range,'bytes=0-2047');
  assert.equal(requested[0].options.signal.aborted,true);
  responseBody='#EXTM3U\n#EXTINF:10,\nsegment.woff2\n#EXT-X-ENDLIST\n';
  assert.equal(await resolveKind('dFile','https://example.test/api/manifest/opaque/image.jpg'),'hls');
  responseType='application/dash+xml'; responseBody='<MPD xmlns="urn:mpeg:dash:schema:mpd:2011"></MPD>';
  assert.equal(await resolveKind('dFile','https://example.test/masked/manifest'),'dash');
  responseType='video/mp4'; responseBody='ordinary non-playlist bytes';
  assert.equal(await resolveKind('dFile','https://example.test/masked/video'),'file');
  responseStatus=403;
  assert.equal(await resolveKind('dFile','https://example.test/masked/video'),'file');
  const count=requested.length;
  assert.equal(await resolveKind('hls','https://example.test/masked/no-extension'),'hls');
  assert.equal(await resolveKind('dash','https://example.test/masked/no-extension'),'dash');
  assert.equal(requested.length,count);
  await assert.rejects(resolveKind('embed',masked),/Unsupported source type/);
});
