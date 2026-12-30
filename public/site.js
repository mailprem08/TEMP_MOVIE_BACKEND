'use strict';
const SITE_NAME = document.documentElement.dataset.siteName || 'Vanta';
const $ = id => document.getElementById(id);
const node = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text; return el; };
const page = document.body.dataset.page;
let adminToken = '';
let loaderTimer;
function status(message, kind = '', timed = false) {
  clearInterval(loaderTimer);
  const el = $('status'); el.hidden = !message; el.className = 'status ' + kind; el.replaceChildren();
  if (!message) return;
  if (timed) el.append(node('span','spin'));
  const words = node('span','',message); el.append(words);
  if (timed) {
    const start = Date.now();
    loaderTimer = setInterval(() => { const sec = Math.floor((Date.now()-start)/1000); words.textContent = message + ' (' + sec + 's)' + (sec > 10 ? '\nRender services may be waking up. Please wait.' : ''); },1000);
  }
}
async function api(path, opts = {}) {
  const { admin = false, timeout = 200000, ...rest } = opts;
  const headers = { ...(rest.body ? {'Content-Type':'application/json'} : {}), ...(admin ? { Authorization:'Bearer '+adminToken } : {}) };
  const r = await fetch(path,{ ...rest, headers, signal:AbortSignal.timeout(timeout), cache:'no-store' });
  const data = await r.json().catch(()=>null);
  if (!r.ok || !data?.success) throw Error(data?.message || 'Request failed ('+r.status+')');
  return data;
}
function poster(movie) {
  const wrap = node('div','poster');
  const fallback = node('div','poster-fallback');
  fallback.append(node('small','',movie.id),node('strong','',movie.title));
  wrap.append(fallback);
  if (movie.poster) {
    const img = node('img'); img.alt = 'Poster for '+movie.title; img.loading = 'lazy'; img.referrerPolicy='no-referrer';
    img.addEventListener('error',()=>img.remove()); img.src = movie.poster; wrap.append(img);
  }
  return wrap;
}
async function copyLink(url) {
  try { await navigator.clipboard.writeText(url); }
  catch { window.prompt('Copy this shareable link:',url); }
  const toast = $('toast');
  if (toast) { toast.textContent='Shareable link ready'; toast.hidden=false; setTimeout(()=>toast.hidden=true,3000); }
}
async function home() {
  try {
    const { data } = await api('/api/catalog');
    status('');
    const render = () => {
      const q = $('search').value.toLowerCase().trim();
      const list = data.filter(m=>(m.title+' '+m.id+' '+m.year).toLowerCase().includes(q));
      $('movies').replaceChildren();
      $('count').textContent=list.length+' movie'+(list.length===1?'':'s');
      $('empty').hidden=list.length!==0;
      for (const m of list) {
        const card = node('a','movie-card'); card.href='/movie/'+encodeURIComponent(m.id);
        const label = node('div','card-copy');
        label.append(node('h2','',m.title),node('div','sub',[m.year,m.id].filter(Boolean).join(' · ')));
        card.append(poster(m),label); $('movies').append(card);
      }
    };
    $('search').addEventListener('input',render); render();
  } catch (e) { status(e.message,'error'); }
}
async function details() {
  try {
    const id = decodeURIComponent(location.pathname.split('/').at(-1));
    const { data:m } = await api('/api/catalog/'+encodeURIComponent(id));
    document.title=m.title+' • '+SITE_NAME;
    $('art').replaceChildren(poster(m));
    $('movieId').textContent=m.id; $('title').textContent=m.title;
    $('meta').textContent=[m.year, m.sourceCount+' source'+(m.sourceCount===1?'':'s')].filter(Boolean).join(' · ');
    $('description').textContent=m.description || 'No description available.';
    const href='/watch/'+encodeURIComponent(m.id);
    $('watch').href=href; $('download').href=href+'?download=1';
    $('share').onclick=()=>copyLink(location.origin+href);
    $('detail').hidden=false; status('');
  } catch (e) { status(e.message,'error'); }
}

async function manage() {
  let movies={}, mappings={}, protectedReads=false, allowPublicTestHeaders=false, currentMovie=null, currentMap=null, busy=false, nextIds={}, existingSeries=null;
  const request=(p,opts)=>api('/api/admin'+p,{...opts,admin:true});
  const btn = (text,cls='btn',click) => { const b=node('button',cls,text); b.type='button'; b.onclick=click; return b; };
  const field = (label,key,value,opts={}) => {
    const wrap=node('label','field',label), input=node(opts.select?'select':'input'); input.dataset.key=key;
    if (opts.select) for(const v of opts.select){const o=node('option','',v);o.value=v;input.append(o);}
    else input.type=opts.type||'text';
    input.value=value??''; if(opts.required)input.required=true; if(opts.readOnly)input.readOnly=true; if(opts.type==='number'){input.min=opts.min??0;input.step='1';} wrap.append(input); return wrap;
  };
  function composeVideoId() {
    const number=$('mid').value.trim();
    const ep=$('episode').value.trim();
    if(!/^\d+$/.test(number)) return '';
    if($('mediaType').value==='movie') return 'MV-'+number;
    if(!/^\d{1,10}$/.test(ep) || Number(ep)===0) return '';
    // Keep the original spelling for unchanged legacy episode numbers.
    if(currentMovie && Number(currentMovie.split('EP')[1])===Number(ep)) return currentMovie;
    return 'SE-'+number+'EP'+String(Number(ep)).padStart(2,'0');
  }
  function updateIdFields() {
    const series=$('mediaType').value==='series';
    const base=currentMovie ? currentMovie.split('EP')[0] : existingSeries || nextIds[series?'series':'movie'] || '';
    $('mid').value=base.slice(3);
    $('mid').readOnly=true;
    $('idPrefix').textContent=series?'SE-':'MV-';
    $('idLabel').textContent=series?'Series ID (Auto)':'Movie ID (Auto)';
    $('episodeField').hidden=!series;
    $('episode').required=series;
    $('episode').disabled=!series;
    $('episode').readOnly=false;
    $('idPreview').textContent='Video ID: '+(composeVideoId() || (series?'SE-'+($('mid').value||'…')+'EP…':'MV-…'));
  }
  const movieSelect = (id, seriesBase=null) => {
    currentMovie=id; existingSeries=seriesBase; const m=movies[id]||{sources:[]};
    $('movieFormTitle').textContent=id?'Edit '+id:seriesBase?'New episode for '+seriesBase:'New movie / series';
    const series=/^SE-(\d+)EP(\d+)$/.exec(m.id||'');
    $('mediaType').value=series||seriesBase?'series':'movie';
    $('mediaType').disabled=!!id||!!seriesBase;
    $('episode').value=series?.[2]||'';
    updateIdFields();
    $('mtitle').value=m.title||'';$('myear').value=m.year||'';$('mposter').value=m.poster||'';$('mdesc').value=m.description||'';
    $('sources').replaceChildren();
    // Keep saved source order. Priority is editable independently of source ID.
    m.sources.forEach(addSource);
    $('deleteMovie').hidden=!id;
    $('addEpisode').hidden=!series;
    if(!m.sources.length)addSource();
    renumberSources();markMovies();
  };
  function markMovies(){for(const el of $('movieList').children)el.classList.toggle('active',el.dataset.id===currentMovie);}
  function markMaps(){for(const el of $('mappingList').children)el.classList.toggle('active',el.dataset.id===currentMap);}
  function originOf(value){try{const u=new URL(String(value||'').trim());return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.origin:'';}catch{return '';}}
  function matchMapping(value){
    const origin=originOf(value);if(!origin)return '';
    let exact;try{exact=new URL(value).href;}catch{}
    const matches=Object.entries(mappings).filter(([,m])=>originOf(m.baseUrl)===origin);
    return matches.find(([,m])=>{try{return new URL(m.baseUrl).href===exact;}catch{return false;}})?.[0]||matches[0]?.[0]||'';
  }
  function renumberSources() {
    const cards=[...$('sources').children];
    let mappingNumber=BigInt((nextIds.mapping || 'iDen-001').slice(5));
    const pending=new Map();
    cards.forEach((card,i)=>{
      const n=i+1;
      card.querySelector('[data-key="sourceId"]').value=n;
      card.querySelector('.source-number').textContent='Source '+n;
      if (card._identityInput) {
        const origin=originOf(card._baseInput?.value)||'empty-'+i;
        if(card._selectedIdentity)card._identityInput.value=card._selectedIdentity;
        else {
          if(!pending.has(origin))pending.set(origin,'iDen-'+(mappingNumber++).toString().padStart(3,'0'));
          card._identityInput.value=pending.get(origin);
        }
      }
      card.querySelector('.move-up').disabled=i===0;
      card.querySelector('.move-down').disabled=i===cards.length-1;
      const label=card.querySelector('[data-key="serverNameCustom"]');
      if(label.dataset.autoLabel==='true')label.value='Server '+n;
    });
  }
  function addSource(source = {}) {
    const idx=$('sources').children.length+1;
    const nextPriority=Math.max(0,...[...$('sources').querySelectorAll('[data-key="Priority"]')].map(x=>Number(x.value)).filter(Number.isSafeInteger))+1;
    const card=node('div','source-item'); card._source=source;
    const head=node('div','source-head'), controls=node('div','source-controls');
    const up=btn('↑','btn move-up',()=>{if(card.previousElementSibling)$('sources').insertBefore(card,card.previousElementSibling);renumberSources();});up.title='Move source up';
    const down=btn('↓','btn move-down',()=>{if(card.nextElementSibling)$('sources').insertBefore(card.nextElementSibling,card);renumberSources();});down.title='Move source down';
    controls.append(up,down,btn('Remove','btn danger',()=>{card.remove();renumberSources();}));
    head.append(node('strong','source-number','Source '+idx),controls);
    const grid=node('div','form-grid');
    const baseTypes=['hls','dFile','dash','embed'];
    const existing=source.serverType||source.type||'hls';
    const types=field('Type','serverType',existing,{select:baseTypes,required:true});
    const select=types.querySelector('select');
    const serverLabel=field('Server label','serverNameCustom',source.serverNameCustom||'Server '+idx);
    const labelInput=serverLabel.querySelector('input');
    labelInput.dataset.autoLabel=source.serverNameCustom?'false':'true';
    labelInput.addEventListener('input',()=>labelInput.dataset.autoLabel='false');
    grid.append(
      field('Source ID (Auto)','sourceId',idx,{type:'number',min:1,required:true,readOnly:true}),
      field('Priority','Priority',source.Priority??source.priority??nextPriority,{type:'number',min:0,required:true}),
      serverLabel,types,
      field('Video Source URL','masterUrl',source.masterUrl||source.embedUrl||source.src||'',{type:'url'})
    );
    const check=node('label','inline');const box=node('input');box.type='checkbox';box.dataset.key='isScrapable';box.checked=!!source.isScrapable;check.append(box,node('span','','Live scraper'));grid.append(check);
    function updateTypes(value) {
      const choices=[...baseTypes];
      if(box.checked){
        for(let mask=1;mask<(1<<baseTypes.length);mask++){
          const combination=baseTypes.filter((_,index)=>mask&(1<<index));
          if(combination.length>1)choices.push(combination.join('/'));
        }
      }
      if(box.checked && existing.includes('/') && !choices.includes(existing))choices.push(existing);
      select.replaceChildren();
      choices.forEach(v=>{const o=node('option','',v);o.value=v;select.append(o);});
      select.value=choices.includes(value)?value:'hls';
    }
    updateTypes(existing);box.addEventListener('change',()=>updateTypes(select.value));
    const urlInput=grid.querySelector('[data-key="masterUrl"]');
    urlInput.parentElement.classList.add('wide');
    const config=node('section','inline-mapping');
    const heading=node('div','mapping-heading');
    const stateLabel=node('span','mapping-state','New mapping');
    heading.append(node('h3','','Source Mapping'),stateLabel);config.append(heading);
    const mappingGrid=node('div','form-grid');
    let saved=source.IdentityKey && mappings[source.IdentityKey];
    card._selectedIdentity=saved?source.IdentityKey:'';
    const identity=field('Identity key (Auto)','IdentityKeyPreview',source.IdentityKey||'',{readOnly:true});
    card._identityInput=identity.querySelector('input');delete card._identityInput.dataset.key;
    const baseField=field('Base URL','mappingBase',saved?.baseUrl||originOf(urlInput.value),{type:'url'});
    const base=baseField.querySelector('input');delete base.dataset.key;card._baseInput=base;
    let autoBase=!saved?.baseUrl || originOf(saved.baseUrl)===originOf(urlInput.value);
    const baseTools=node('div','base-tools wide');
    baseTools.append(node('small','muted','Defaults to the video URL domain. Base URL is editable.'),btn('Use source domain','btn',()=>{autoBase=true;applyBase(originOf(urlInput.value));}));
    mappingGrid.append(identity,baseField,baseTools);
    const standard=['Referer','Origin','Cookie'],inputs=Object.create(null);
    for(const header of standard){
      const f=field(header,header,'');const input=f.querySelector('input');delete input.dataset.key;input.placeholder='Optional';
      if(header==='Cookie')f.classList.add('wide');
      inputs[header]=input;mappingGrid.append(f);
    }
    config.append(mappingGrid,node('h4','','Custom fields'));
    const custom=node('div','custom-headers');
    const addCustom=btn('＋ Add custom field','btn',()=>addHeader('','',custom));
    const hint=node('p','muted');
    config.append(custom,addCustom,hint);
    card._mappingConfig=()=>collectHeaders(base.value,custom,Object.fromEntries(standard.map(k=>[k,inputs[k].value])));
    function displayMapping(key, candidate){
      const previous=card._selectedIdentity;
      const loaded=key?mappings[key]:null;
      card._selectedIdentity=loaded?key:'';
      if(loaded || previous){
        for(const header of standard){
          const actual=Object.keys(loaded||{}).find(k=>k.toLowerCase()===header.toLowerCase());
          inputs[header].value=actual?loaded[actual]:'';
        }
        custom.replaceChildren();
        for(const [name,value] of Object.entries(loaded||{}))
          if(!['baseurl','referer','origin','cookie'].includes(name.toLowerCase()))addHeader(name,value,custom);
      }
      base.value=loaded?.baseUrl||candidate||'';
      for(const input of config.querySelectorAll('.custom-headers input'))input.readOnly=!!loaded;
      for(const button of custom.querySelectorAll('button'))button.disabled=!!loaded;
      for(const input of Object.values(inputs))input.readOnly=!!loaded;
      addCustom.disabled=!!loaded;
      stateLabel.textContent=loaded?'Already Added':'New mapping';
      stateLabel.classList.toggle('existing',!!loaded);
      hint.textContent=loaded?'Existing configuration will be reused. Edit shared headers in Source mappings.':
        protectedReads?'Private headers are available to authenticated internal clients.':allowPublicTestHeaders?'Public test mode: use synthetic values only.':'Private header values require authenticated internal API access.';
      renumberSources();
    }
    function applyBase(value){
      const key=matchMapping(value);
      displayMapping(key,value);
    }
    base.addEventListener('input',()=>{autoBase=false;applyBase(base.value);});
    urlInput.addEventListener('input',()=>{if(autoBase)applyBase(originOf(urlInput.value));});
    // On edit, preserve the exact linked mapping, including legacy duplicates.
    displayMapping(card._selectedIdentity||matchMapping(base.value),base.value);
    card._refreshMapping=()=>{
      if(card._selectedIdentity&&mappings[card._selectedIdentity])displayMapping(card._selectedIdentity,base.value);
      else applyBase(base.value);
    };
    card.append(head,grid,config);$('sources').append(card);renumberSources();
  }
  function addHeader(key='',value='',container=$('headers')){
    const row=node('div','header-row'),name=node('input'),val=node('input');name.placeholder='Header name';name.value=key;name.ariaLabel='Header name';val.placeholder='Value (empty = omitted)';val.value=value;val.ariaLabel='Header value';row.append(name,val,btn('×','btn danger',()=>row.remove()));container.append(row);
  }
  function collectHeaders(base,container,defaults={}){
    const data=Object.assign(Object.create(null),{baseUrl:base.trim()},defaults);
    const seen=new Set(Object.keys(data).map(k=>k.toLowerCase()));
    for(const row of container.children){
      const [key,value]=row.querySelectorAll('input');const k=key.value.trim();
      if(!k){if(value.value.trim())throw Error('Enter a name for every header.');continue;}
      if(seen.has(k.toLowerCase()))throw Error('Duplicate header: '+k);
      seen.add(k.toLowerCase());data[k]=value.value;
    }
    return data;
  }
  function mapSelect(id){
    currentMap=id; const m=mappings[id]||{baseUrl:'',Referer:'',Origin:'',Cookie:''};$('mapId').value=id||nextIds.mapping||'iDen-001';$('mapId').readOnly=true;$('mapBase').value=m.baseUrl||'';$('mappingFormTitle').textContent=id?'Edit '+id:'New mapping';$('headers').replaceChildren();Object.entries(m).filter(([k])=>k!=='baseUrl').forEach(([k,v])=>addHeader(k,v));$('deleteMapping').hidden=!id;markMaps();
  }
  function renderLists(){
    $('movieList').replaceChildren();
    Object.entries(movies).forEach(([id,m])=>{const b=btn(m.title,'item',()=>movieSelect(id));b.dataset.id=id;b.append(node('small','',id));$('movieList').append(b);});
    $('mappingList').replaceChildren();
    Object.entries(mappings).forEach(([id,m])=>{const b=btn(id,'item',()=>mapSelect(id));b.dataset.id=id;try{b.append(node('small','',new URL(m.baseUrl).hostname));}catch{}$('mappingList').append(b);});
    $('mappingHint').textContent=protectedReads?'Any valid non-empty request header is supported.':allowPublicTestHeaders?'Public test mode: arbitrary headers are exposed to anyone. Use synthetic values only; never save real credentials.':'Demo mode: non-secret standard headers only. Enable public test mode for fake custom values, or authenticated internal reads for private values.';
    markMovies();markMaps();
  }
  async function reload(){
    const [m,s]=await Promise.all([request('/movies'),request('/mappings')]);movies=m.data;nextIds=m.nextIds;mappings=s.data;protectedReads=s.protectedReads;allowPublicTestHeaders=s.allowPublicTestHeaders;renderLists();
    for(const card of $('sources').children)card._refreshMapping?.();
    if(!currentMap) $('mapId').value=nextIds.mapping||'iDen-001';
    renumberSources();
  }
  const refreshText = r => 'JSON saved.\n'+r.map(x=>x.service+': '+(x.ok?'refreshed':x.message)).join('\n');
  async function run(message,work){
    if(busy)return;busy=true; $('dashboard').inert=true;status(message,'',true);
    try{await work();}catch(e){status(e.message,'error');}finally{busy=false;$('dashboard').inert=false;}
  }
  $('loginForm').onsubmit=async e=>{
    e.preventDefault();adminToken=$('token').value.trim();if(!adminToken)return;status('Signing in…','',true);
    try{await reload();$('login').hidden=true;$('dashboard').hidden=false;$('logout').hidden=false;$('token').value='';movieSelect(Object.keys(movies)[0]||null);mapSelect(Object.keys(mappings)[0]||null);status('');}catch(e){adminToken='';status(e.message,'error');}
  };
  $('logout').onclick=()=>{location.reload();};
  $('moviesTab').onclick=()=>{$('moviesPanel').hidden=false;$('mappingPanel').hidden=true;$('moviesTab').classList.add('active');$('mappingsTab').classList.remove('active');};
  $('mappingsTab').onclick=()=>{$('moviesPanel').hidden=true;$('mappingPanel').hidden=false;$('moviesTab').classList.remove('active');$('mappingsTab').classList.add('active');};
  $('mediaType').addEventListener('change',updateIdFields);$('episode').addEventListener('input',updateIdFields);
  $('newMovie').onclick=()=>movieSelect(null);$('addEpisode').onclick=()=>{if(currentMovie?.startsWith('SE-'))movieSelect(null,currentMovie.split('EP')[0]);};$('newMapping').onclick=()=>mapSelect(null);$('addSource').onclick=()=>addSource();$('addHeader').onclick=()=>addHeader();
  $('movieForm').onsubmit=e=>{
    e.preventDefault();const id=composeVideoId();
    if(!id){status('Enter a valid episode number if creating a series.','error');return;}
    run('Saving movie and mappings, then refreshing both server caches…',async()=>{
      const sources=[...$('sources').children].map(card=>{
        const config=card._mappingConfig();
        const s={...card._source,embedUrl:'',IdentityKey:card._selectedIdentity||''};
        // Backend independently checks the base URL under the transaction lock.
        s.sourceMapping=config;
        card.querySelectorAll('[data-key]').forEach(x=>s[x.dataset.key]=x.type==='checkbox'?x.checked:x.type==='number'?Number(x.value):x.value.trim());return s;
      });
      const body={mediaType:$('mediaType').value,episode:$('episode').value,title:$('mtitle').value,year:$('myear').value,poster:$('mposter').value,description:$('mdesc').value,sources};
      if(existingSeries)body.seriesBase=existingSeries;
      const r=await request(currentMovie?'/movies/'+encodeURIComponent(currentMovie):'/movies',{method:currentMovie?'PUT':'POST',body:JSON.stringify(body)});
      await reload();movieSelect(r.data.id);
      status('Saved '+r.data.id+' and its source mappings.\n'+refreshText(r.refresh),r.refresh.every(x=>x.ok)?'success':'error');
    });
  };
  $('deleteMovie').onclick=()=>{const id=currentMovie;if(!id||!confirm('Delete '+id+'?'))return;run('Deleting movie…',async()=>{const r=await request('/movies/'+encodeURIComponent(id),{method:'DELETE'});await reload();movieSelect(null);status('Movie deleted. Source mappings retained.\n'+refreshText(r.refresh),r.refresh.every(x=>x.ok)?'success':'error');});};
  $('mappingForm').onsubmit=e=>{
    e.preventDefault();const id=currentMap;
    let data;try{data=collectHeaders($('mapBase').value,$('headers'));}catch(e){status(e.message,'error');return;}
    run('Saving mapping and refreshing both servers…',async()=>{const r=await request(id?'/mappings/'+encodeURIComponent(id):'/mappings',{method:id?'PUT':'POST',body:JSON.stringify(data)});await reload();mapSelect(r.id);status((r.reused?'Already Added: '+r.id+'\n':'')+refreshText(r.refresh),r.refresh.every(x=>x.ok)?'success':'error');});
  };
  $('deleteMapping').onclick=()=>{const id=currentMap;if(!id||!confirm('Delete '+id+'?'))return;run('Deleting mapping and refreshing both servers…',async()=>{const r=await request('/mappings/'+encodeURIComponent(id),{method:'DELETE'});await reload();mapSelect(null);status(refreshText(r.refresh),r.refresh.every(x=>x.ok)?'success':'error');});};
  $('refreshAll').onclick=()=>run('Refreshing both server caches…',async()=>{const r=await request('/refresh',{method:'POST'});status(r.refresh.map(x=>x.service+': '+(x.ok?'refreshed':x.message)).join('\n'),r.refresh.every(x=>x.ok)?'success':'error');});
}
if(page==='home')home();else if(page==='details')details();else if(page==='manage')manage();
