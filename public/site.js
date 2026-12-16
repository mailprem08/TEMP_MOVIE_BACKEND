'use strict';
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
    document.title=m.title+' • Vanta';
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
  let movies={}, mappings={}, protectedReads=false, allowPublicTestHeaders=false, currentMovie=null, currentMap=null, busy=false;
  const request=(p,opts)=>api('/api/admin'+p,{...opts,admin:true});
  const btn = (text,cls='btn',click) => { const b=node('button',cls,text); b.type='button'; b.onclick=click; return b; };
  const field = (label,key,value,opts={}) => {
    const wrap=node('label','field',label), input=node(opts.select?'select':'input'); input.dataset.key=key;
    if (opts.select) for(const v of opts.select){const o=node('option','',v);o.value=v;input.append(o);}
    else input.type=opts.type||'text';
    input.value=value??''; if(opts.required)input.required=true; if(opts.type==='number'){input.min=opts.min??0;input.step='1';} wrap.append(input); return wrap;
  };
  const movieSelect = id => {
    currentMovie=id; const m=movies[id]||{sources:[]};
    $('movieFormTitle').textContent=id?'Edit '+id:'New movie';
    $('mid').value=m.id||'';$('mid').readOnly=!!id;
    $('mtitle').value=m.title||'';$('myear').value=m.year||'';$('mposter').value=m.poster||'';$('mdesc').value=m.description||'';
    $('sources').replaceChildren();m.sources.forEach(addSource); $('deleteMovie').hidden=!id;
    if(!m.sources.length)addSource();
    markMovies();
  };
  function markMovies(){for(const el of $('movieList').children)el.classList.toggle('active',el.dataset.id===currentMovie);}
  function markMaps(){for(const el of $('mappingList').children)el.classList.toggle('active',el.dataset.id===currentMap);}
  function addSource(source = {}) {
    const idx=[...$('sources').querySelectorAll('[data-key="sourceId"]')].map(x=>Number(x.value)).reduce((a,b)=>Math.max(a,b),0)+1;
    const card=node('div','source-item'); card._source=source;
    const head=node('div','source-head'); head.append(node('strong','','Source'),btn('Remove','btn danger',()=>card.remove()));
    const grid=node('div','form-grid');
    grid.append(
      field('Source ID','sourceId',source.sourceId??idx,{type:'number',min:1,required:true}),
      field('Priority','Priority',source.Priority??idx,{type:'number',min:0,required:true}),
      field('Server label','serverNameCustom',source.serverNameCustom||'Server '+idx),
      field('Type (hls / dFile / dash)','serverType',source.serverType||'hls',{required:true}),
      field('Source URL','masterUrl',source.masterUrl||source.src||'',{type:'url'}),
      field('IdentityKey','IdentityKey',source.IdentityKey||''),
      field('Embed URL (optional, not playable)','embedUrl',source.embedUrl||'',{type:'url'})
    );
    const check=node('label','inline');const box=node('input');box.type='checkbox';box.dataset.key='isScrapable';box.checked=!!source.isScrapable;check.append(box,node('span','','Live scraper'));grid.append(check);card.append(head,grid);$('sources').append(card);
  }
  function addHeader(key='',value=''){
    const row=node('div','header-row'),name=node('input'),val=node('input');name.placeholder='Header name';name.value=key;name.ariaLabel='Header name';val.placeholder='Value (empty = omitted)';val.value=value;val.ariaLabel='Header value';row.append(name,val,btn('×','btn danger',()=>row.remove()));$('headers').append(row);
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
    const [m,s]=await Promise.all([request('/movies'),request('/mappings')]);movies=m.data;mappings=s.data;protectedReads=s.protectedReads;allowPublicTestHeaders=s.allowPublicTestHeaders;renderLists();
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
  $('newMovie').onclick=()=>movieSelect(null);$('newMapping').onclick=()=>mapSelect(null);$('addSource').onclick=()=>addSource();$('addHeader').onclick=()=>addHeader();
  $('movieForm').onsubmit=e=>{
    e.preventDefault();const id=$('mid').value.trim().toUpperCase();
    if(!currentMovie&&movies[id]&&!confirm('Replace existing movie '+id+'?'))return;
    const sources=[...$('sources').children].map(card=>{const s={...card._source};card.querySelectorAll('[data-key]').forEach(x=>s[x.dataset.key]=x.type==='checkbox'?x.checked:x.type==='number'?Number(x.value):x.value.trim());return s;});
    run('Saving movie…',async()=>{await request('/movies/'+encodeURIComponent(id),{method:'PUT',body:JSON.stringify({title:$('mtitle').value,year:$('myear').value,poster:$('mposter').value,description:$('mdesc').value,sources})});await reload();movieSelect(id);status('Movie saved successfully.','success');});
  };
  $('deleteMovie').onclick=()=>{const id=currentMovie;if(!id||!confirm('Delete '+id+'?'))return;run('Deleting movie…',async()=>{await request('/movies/'+encodeURIComponent(id),{method:'DELETE'});await reload();movieSelect(null);status('Movie deleted.','success');});};
  $('mappingForm').onsubmit=e=>{
    e.preventDefault();const id=$('mapId').value.trim();if(!currentMap&&mappings[id]&&!confirm('Replace existing mapping '+id+'?'))return;
    const data=Object.create(null);data.baseUrl=$('mapBase').value.trim();const seen=new Set(['baseurl']);
    for(const row of $('headers').children){const [key,value]=row.querySelectorAll('input');const k=key.value.trim();if(!k){if(value.value.trim()){status('Enter a name for every header.','error');return;}continue;}if(seen.has(k.toLowerCase())){status('Duplicate header: '+k,'error');return;}seen.add(k.toLowerCase());data[k]=value.value;}
    run('Saving mapping and refreshing both servers…',async()=>{const r=await request('/mappings/'+encodeURIComponent(id),{method:'PUT',body:JSON.stringify(data)});await reload();mapSelect(id);status(refreshText(r.refresh),r.refresh.every(x=>x.ok)?'success':'error');});
  };
  $('deleteMapping').onclick=()=>{const id=currentMap;if(!id||!confirm('Delete '+id+'?'))return;run('Deleting mapping and refreshing both servers…',async()=>{const r=await request('/mappings/'+encodeURIComponent(id),{method:'DELETE'});await reload();mapSelect(null);status(refreshText(r.refresh),r.refresh.every(x=>x.ok)?'success':'error');});};
  $('refreshAll').onclick=()=>run('Refreshing both server caches…',async()=>{const r=await request('/refresh',{method:'POST'});status(r.refresh.map(x=>x.service+': '+(x.ok?'refreshed':x.message)).join('\n'),r.refresh.every(x=>x.ok)?'success':'error');});
}
if(page==='home')home();else if(page==='details')details();else if(page==='manage')manage();
