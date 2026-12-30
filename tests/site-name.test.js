const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');

test('custom and default site branding on every page, safely HTML escaped', async()=>{
  for (const [configured,actual] of [[undefined,'Vanta'],['  ','Vanta'],['My Cinema & <TV> "Plus"','My Cinema &amp; &lt;TV&gt; &quot;Plus&quot;']]) {
    const dir=await mkdtemp(path.join(tmpdir(),'branding-'));
    const app=createApp({directory:dir,env:{SITE_NAME:configured}});
    await app.locals.storeReady;
    const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
    try {
      const base='http://127.0.0.1:'+server.address().port;
      for (const url of ['/','/movie/MV-002','/watch/MV-002','/manage','/assets/index.html']) {
        const r=await fetch(base+url);assert.equal(r.status,200);
        const html=await r.text();
        assert.ok(html.includes('data-site-name="'+actual+'"'));
        assert.ok(html.includes('<title>'+actual+' • '));
        assert.ok(html.includes('</span>'+actual+'</a>'));
        assert.ok(!html.includes('__SITE_NAME__'));
      }
    } finally {
      server.closeAllConnections();
      await new Promise(resolve=>server.close(resolve));
      await rm(dir,{recursive:true,force:true});
    }
  }
});
