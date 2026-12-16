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
  assert.equal(compose(),'SE-001EP9');
});
