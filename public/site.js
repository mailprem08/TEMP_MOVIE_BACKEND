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
  function renumberSources() {
    const cards=[...$('sources').children];
    let mappingNumber=BigInt((nextIds.mapping || 'iDen-001').slice(5));
    cards.forEach((card,i)=>{
      const n=i+1;
      card.querySelector('[data-key="sourceId"]').value=n;
      card.querySelector('.source-number').textContent='Source '+n;
      if (card._identityInput) {
        card._identityInput.value=card._selectedIdentity || 'iDen-'+(mappingNumber++).toString().padStart(3,'0');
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
    config.append(node('h3','','Source Mapping'));
    const mappingGrid=node('div','form-grid');
    let saved=source.IdentityKey && mappings[source.IdentityKey];
    card._selectedIdentity=source.IdentityKey||'';
    const mappingChoice=field('Use an existing mapping (optional)','mappingChoice','',{select:['',...Object.keys(mappings)]});
    mappingChoice.classList.add('wide');
    const choice=mappingChoice.querySelector('select');delete choice.dataset.key;
    choice.options[0].textContent='Generate a new IdentityKey';
    if(card._selectedIdentity&&!Object.hasOwn(mappings,card._selectedIdentity)){
      const el=node('option','',card._selectedIdentity+' (legacy)');el.value=card._selectedIdentity;choice.append(el);
    }
    choice.value=card._selectedIdentity;
    const originOf=value=>{try{const u=new URL(value.trim());return ['http:','https:'].includes(u.protocol)?u.origin:'';}catch{return '';}};
    const identity=field('Identity key (Auto)','IdentityKeyPreview',source.IdentityKey||'',{readOnly:true});
    card._identityInput=identity.querySelector('input');
    delete card._identityInput.dataset.key;
    const baseField=field('Base URL','mappingBase',saved?.baseUrl||originOf(urlInput.value),{type:'url'});
    const base=baseField.querySelector('input');
    delete base.dataset.key;
    const baseOrigin=originOf(urlInput.value);
    let autoBase=!saved?.baseUrl || saved.baseUrl===baseOrigin || saved.baseUrl===baseOrigin+'/';
    base.addEventListener('input',()=>{autoBase=false;});
    urlInput.addEventListener('input',()=>{if(autoBase)base.value=originOf(urlInput.value);});
    const baseTools=node('div','base-tools wide');
    baseTools.append(node('small','muted','Defaults to the video URL domain. You can edit it.'),btn('Use source domain','btn',()=>{autoBase=true;base.value=originOf(urlInput.value);}));
    mappingGrid.append(mappingChoice,identity,baseField,baseTools);
    const standard=['Referer','Origin','Cookie'];
    const inputs=Object.create(null);
    for(const header of standard){
      const actual=Object.keys(saved||{}).find(k=>k.toLowerCase()===header.toLowerCase());
      const f=field(header,header,actual?saved[actual]:'');
      const input=f.querySelector('input');delete input.dataset.key;input.placeholder='Optional';
      if(header==='Cookie')f.classList.add('wide');
      inputs[header]=input;mappingGrid.append(f);
    }
    config.append(mappingGrid,node('h4','','Custom fields'));
    const custom=node('div','custom-headers');
    for(const [key,value] of Object.entries(saved||{})){
      if(!['baseurl','referer','origin','cookie'].includes(key.toLowerCase()))addHeader(key,value,custom);
    }
    const hint=node('p','muted',protectedReads?'Private headers are available to authenticated internal clients.':allowPublicTestHeaders?'Public test mode: use synthetic values only.':'Private header values require authenticated internal API access.');
    config.append(custom,btn('＋ Add custom field','btn',()=>addHeader('','',custom)),hint);
    card._mappingConfig=()=>collectHeaders(base.value,custom,Object.fromEntries(standard.map(k=>[k,inputs[k].value])));
    const loadConfig=(loaded)=>{
      saved=loaded;
      const origin=originOf(urlInput.value);
      base.value=loaded?.baseUrl||origin;
      autoBase=!loaded?.baseUrl||loaded.baseUrl===origin||loaded.baseUrl===origin+'/';
      for(const key of standard){
        const actual=Object.keys(loaded||{}).find(k=>k.toLowerCase()===key.toLowerCase());
        inputs[key].value=actual?loaded[actual]:'';
      }
      custom.replaceChildren();
      for(const [key,value] of Object.entries(loaded||{}))if(!['baseurl','referer','origin','cookie'].includes(key.toLowerCase()))addHeader(key,value,custom);
      card._initialConfig=JSON.stringify(card._mappingConfig());
      card._hasSavedMapping=!!loaded;
    };
    card._initialConfig=JSON.stringify(card._mappingConfig());
    card._hasSavedMapping=!!saved;
    choice.addEventListener('change',()=>{
      card._selectedIdentity=choice.value;
      loadConfig(mappings[choice.value]);renumberSources();
    });
    // A mapping saved from the separate tab updates an untouched inline draft.
    // If the user has edited the inline mapping, keep their draft until Save.
    card._refreshMappingChoices=()=>{
      const selected=card._selectedIdentity;
      choice.replaceChildren();
      const auto=node('option','','Generate a new IdentityKey');auto.value='';choice.append(auto);
      for(const key of Object.keys(mappings)){const opt=node('option','',key);opt.value=key;choice.append(opt);}
      if(selected&&!Object.hasOwn(mappings,selected)){const opt=node('option','',selected+' (legacy)');opt.value=selected;choice.append(opt);}
      choice.value=selected;
      if(selected){
        try{if(JSON.stringify(card._mappingConfig())===card._initialConfig)loadConfig(mappings[selected]);}catch{}
      }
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
    currentMap=id; const m=mappings[id]||{baseUrl:'',Referer:'',Origin:'',Cookie:''};$('mapId').value=id||'';$('mapId').readOnly=!!id;$('mapBase').value=m.baseUrl||'';$('mappingFormTitle').textContent=id?'Edit '+id:'New mapping';$('headers').replaceChildren();Object.entries(m).filter(([k])=>k!=='baseUrl').forEach(([k,v])=>addHeader(k,v));$('deleteMapping').hidden=!id;markMaps();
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
    for(const card of $('sources').children)card._refreshMappingChoices?.();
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
        // Reusing an unchanged saved mapping preserves the latest standalone edits.
        if(!card._selectedIdentity||!card._hasSavedMapping||JSON.stringify(config)!==card._initialConfig)s.sourceMapping=config;
        else delete s.sourceMapping;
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
    e.preventDefault();const id=$('mapId').value.trim();if(!currentMap&&mappings[id]&&!confirm('Replace existing mapping '+id+'?'))return;
    let data;try{data=collectHeaders($('mapBase').value,$('headers'));}catch(e){status(e.message,'error');return;}
    run('Saving mapping and refreshing both servers…',async()=>{const r=await request('/mappings/'+encodeURIComponent(id),{method:'PUT',body:JSON.stringify(data)});await reload();mapSelect(id);status(refreshText(r.refresh),r.refresh.every(x=>x.ok)?'success':'error');});
  };
  $('deleteMapping').onclick=()=>{const id=currentMap;if(!id||!confirm('Delete '+id+'?'))return;run('Deleting mapping and refreshing both servers…',async()=>{const r=await request('/mappings/'+encodeURIComponent(id),{method:'DELETE'});await reload();mapSelect(null);status(refreshText(r.refresh),r.refresh.every(x=>x.ok)?'success':'error');});};
  $('refreshAll').onclick=()=>run('Refreshing both server caches…',async()=>{const r=await request('/refresh',{method:'POST'});status(r.refresh.map(x=>x.service+': '+(x.ok?'refreshed':x.message)).join('\n'),r.refresh.every(x=>x.ok)?'success':'error');});
}
if(page==='home')home();else if(page==='details')details();else if(page==='manage')manage();
