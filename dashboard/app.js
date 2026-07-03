/* ============================================================
   OpenLicense dashboard logic
   - Demo mode  : localStorage-backed store, seeded sample data
   - Live mode  : talks to your FastAPI backend (Settings tab)
   ============================================================ */
'use strict';

const CFG_KEY = 'openlicense_cfg';
const DB_KEY  = 'openlicense_demo_db';

const cfg = loadCfg();

function loadCfg(){
  try { return JSON.parse(localStorage.getItem(CFG_KEY)) || {}; }
  catch { return {}; }
}
function saveCfg(){ localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); }
const isLive = () => !!(cfg.apiBase && cfg.apiKey);

/* ---------------- Demo store ---------------- */
function seedDb(){
  const now = new Date();
  const iso = d => d.toISOString();
  const daysAgo = n => iso(new Date(now.getTime() - n*86400000));
  const plugins = [
    {id:'k3givq25', name:'SkyGuard Anti-Cheat', icon:null, marketplace:{type:'BuiltByBit',id:'44921',url:'https://builtbybit.com/resources/44921'}, createdAt:daysAgo(40)},
    {id:'9qxwb0cf', name:'VaultEconomy Pro', icon:null, marketplace:{type:'Polymart',id:'6120',url:'https://polymart.org/resource/6120'}, createdAt:daysAgo(22)},
    {id:'m7t2ap01', name:'QuestForge', icon:null, marketplace:null, createdAt:daysAgo(8)},
  ];
  const uuid = () => crypto.randomUUID();
  const mkLic = (pid,user,maxIps,exp,dis,used) => ({
    key:uuid(), pluginId:pid, maxIps, expiresOn:exp, user, disabled:dis,
    usedIps:used, activeServers:Math.min(used.length, Math.floor(Math.random()*3)),
    createdAt:daysAgo(Math.floor(Math.random()*30))
  });
  const licenses = [
    mkLic('k3givq25','notch#2001',2,'Never',false,['51.222.11.4']),
    mkLic('k3givq25','herobrine#7',1,daysAgo(-60),false,['91.121.8.19','91.121.8.20']),
    mkLic('k3givq25','griefer#404',1,daysAgo(3),true,['13.51.9.2']),
    mkLic('9qxwb0cf','vaultfan#12',3,'Never',false,['104.28.1.9','104.28.1.10']),
    mkLic('9qxwb0cf','store-buyer',1,daysAgo(-120),false,[]),
    mkLic('m7t2ap01','questlover',5,'Never',false,['203.0.113.7']),
  ];
  const blacklists = [
    {id:'a1b2c3', ip:'45.155.205.99', reason:'Cracked leak distributor', createdAt:daysAgo(12)},
    {id:'d4e5f6', ip:'193.32.126.6', reason:'Chargeback fraud', createdAt:daysAgo(4)},
  ];
  // validation history for the chart
  const validations = [];
  for(let d=13; d>=0; d--){
    const day = daysAgo(d).slice(0,10);
    const valid = 40 + Math.floor(Math.random()*70) + (13-d)*3;
    const rejected = Math.floor(Math.random()*14);
    validations.push({date:day, valid, rejected});
  }
  return {plugins, licenses, blacklists, validations};
}
function getDb(){
  try{ const d = JSON.parse(localStorage.getItem(DB_KEY)); if(d) return d; }catch{}
  const seeded = seedDb(); localStorage.setItem(DB_KEY, JSON.stringify(seeded)); return seeded;
}
function setDb(db){ localStorage.setItem(DB_KEY, JSON.stringify(db)); }

/* ---------------- API layer (demo or live) ---------------- */
async function api(path, opts={}){
  if(isLive()){
    const res = await fetch(cfg.apiBase.replace(/\/$/,'') + path, {
      ...opts,
      headers:{'Content-Type':'application/json','x-api-key':cfg.apiKey, ...(opts.headers||{})},
    });
    if(!res.ok){ throw new Error((await res.json().catch(()=>({detail:res.statusText}))).detail || 'Request failed'); }
    return res.status===204 ? null : res.json();
  }
  return demoApi(path, opts);
}

function demoApi(path, opts){
  const db = getDb();
  const method = (opts.method||'GET').toUpperCase();
  const body = opts.body ? JSON.parse(opts.body) : {};
  const uuid = () => crypto.randomUUID();
  const nowIso = () => new Date().toISOString();
  let m;

  if(path==='/analytics/summary'){
    return Promise.resolve({
      pluginsProtected: db.plugins.length,
      licensesGenerated: db.licenses.length,
      licenseChecks: db.validations.reduce((s,v)=>s+v.valid+v.rejected,0),
      activeServers: db.licenses.reduce((s,l)=>s+(l.activeServers||0),0),
    });
  }
  if(path.startsWith('/analytics/validations')){ return Promise.resolve(db.validations); }
  if(path==='/plugins' && method==='GET'){ return Promise.resolve(db.plugins); }
  if(path==='/plugins' && method==='POST'){
    const p={id:Math.random().toString(36).slice(2,10), name:body.name, icon:body.icon||null,
      marketplace: body.marketplace_type ? {type:body.marketplace_type,id:body.marketplace_id,url:body.marketplace_url} : null,
      createdAt:nowIso()};
    db.plugins.unshift(p); setDb(db); return Promise.resolve(p);
  }
  if((m=path.match(/^\/plugins\/([^/]+)$/))){
    const pid=m[1];
    if(method==='DELETE'){ db.plugins=db.plugins.filter(p=>p.id!==pid); db.licenses=db.licenses.filter(l=>l.pluginId!==pid); setDb(db); return Promise.resolve({message:'deleted'}); }
    if(method==='PATCH'){ const p=db.plugins.find(p=>p.id===pid); Object.assign(p,{name:body.name??p.name,icon:body.icon??p.icon}); if(body.marketplace_type){p.marketplace={type:body.marketplace_type,id:body.marketplace_id,url:body.marketplace_url};} setDb(db); return Promise.resolve(p); }
    return Promise.resolve(db.plugins.find(p=>p.id===pid));
  }
  if((m=path.match(/^\/plugins\/([^/]+)\/licenses$/))){
    const pid=m[1];
    if(method==='GET'){ return Promise.resolve(db.licenses.filter(l=>l.pluginId===pid)); }
    if(method==='POST'){
      const l={key:body.key||uuid(),pluginId:pid,maxIps:body.max_ips,expiresOn:body.expires_on,user:body.user||null,disabled:false,usedIps:[],activeServers:0,createdAt:nowIso()};
      db.licenses.unshift(l); setDb(db); return Promise.resolve(l);
    }
  }
  if((m=path.match(/^\/licenses\/([^/]+)\/reset-ips$/))){ const l=db.licenses.find(l=>l.key===m[1]); if(l){l.usedIps=[];l.activeServers=0;} setDb(db); return Promise.resolve({message:'reset'}); }
  if((m=path.match(/^\/licenses\/([^/]+)$/))){
    const key=m[1]; const l=db.licenses.find(l=>l.key===key);
    if(method==='DELETE'){ db.licenses=db.licenses.filter(x=>x.key!==key); setDb(db); return Promise.resolve({message:'deleted'}); }
    if(method==='PATCH'){ Object.assign(l,{maxIps:body.max_ips??l.maxIps,expiresOn:body.expires_on??l.expiresOn,user:body.user??l.user,disabled:body.disabled??l.disabled}); setDb(db); return Promise.resolve(l); }
    return Promise.resolve(l);
  }
  if(path==='/blacklists' && method==='GET'){ return Promise.resolve(db.blacklists); }
  if(path==='/blacklists' && method==='POST'){ const b={id:Math.random().toString(16).slice(2,10),ip:body.ip,reason:body.reason||null,createdAt:nowIso()}; db.blacklists.unshift(b); setDb(db); return Promise.resolve(b); }
  if((m=path.match(/^\/blacklists\/([^/]+)$/))){ const id=m[1]; if(method==='DELETE'){db.blacklists=db.blacklists.filter(b=>b.id!==id);setDb(db);return Promise.resolve({message:'removed'});} }
  if((m=path.match(/^\/check\/([^/]+)\/([^/]+)$/))){
    const [,pid,key]=m; const l=db.licenses.find(l=>l.key===key&&l.pluginId===pid);
    if(!l) return Promise.resolve({found:false,status:'not_found'});
    let status='valid'; if(l.disabled) status='disabled';
    else if(l.expiresOn && l.expiresOn!=='Never' && new Date(l.expiresOn)<new Date()) status='expired';
    return Promise.resolve({found:true,status,expiresOn:l.expiresOn||'Never',activeServers:l.activeServers||0});
  }
  return Promise.reject(new Error('Not found (demo): '+path));
}

/* ---------------- UI helpers ---------------- */
const $ = s => document.querySelector(s);
const el = (t,c,h)=>{const e=document.createElement(t); if(c)e.className=c; if(h!=null)e.innerHTML=h; return e;};
const esc = s => (s==null?'':String(s)).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

function toast(msg, kind='ok'){
  const t=$('#toast'); t.className='toast '+kind; t.textContent=msg; t.classList.remove('hidden');
  clearTimeout(t._t); t._t=setTimeout(()=>t.classList.add('hidden'),2600);
}
function openModal(title, node){
  $('#modalTitle').textContent=title; const b=$('#modalBody'); b.innerHTML=''; b.appendChild(node);
  $('#modalHost').classList.remove('hidden');
}
function closeModal(){ $('#modalHost').classList.add('hidden'); }
$('#modalHost').addEventListener('click',e=>{ if(e.target.hasAttribute('data-close')) closeModal(); });

function keyToken(key){
  const short = key.length>18 ? key.slice(0,8)+'…'+key.slice(-6) : key;
  const span=el('span','keytoken',`<span class="seal">⬡</span>${esc(short)}<span class="copy">⧉</span>`);
  span.title=key;
  span.addEventListener('click',()=>{navigator.clipboard.writeText(key);toast('License key copied');});
  return span;
}
function statusBadge(status){
  const map={valid:'badge-valid',expired:'badge-warn',max_ips:'badge-warn',disabled:'badge-neutral',
    blacklisted:'badge-reject',not_found:'badge-reject',invalid_format:'badge-reject',
    invalid_polymart:'badge-reject',server_error:'badge-reject'};
  return `<span class="badge ${map[status]||'badge-neutral'}">${esc(status)}</span>`;
}
function fmtDate(s){ if(!s||s==='Never') return 'Never'; const d=new Date(s); return isNaN(d)?s:d.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}); }
function relDate(s){ const d=new Date(s); if(isNaN(d)) return ''; const days=Math.floor((Date.now()-d)/86400000); return days<=0?'today':days===1?'1d ago':days+'d ago'; }

/* ---------------- Routing ---------------- */
const routes = {
  overview:{title:'Overview', sub:'Live snapshot of your licensing operation.', render:renderOverview},
  plugins:{title:'Plugins', sub:'Products protected by OpenLicense.', render:renderPlugins},
  licenses:{title:'Licenses', sub:'Issue, edit and revoke license keys.', render:renderLicenses},
  blacklist:{title:'Blacklist', sub:'Block abusive IP addresses from all validations.', render:renderBlacklist},
  checker:{title:'License Checker', sub:'Public lookup buyers can use to verify their key.', render:renderChecker},
  integration:{title:'Integration', sub:'Drop OpenLicense into your plugin or software.', render:renderIntegration},
  docs:{title:'Documentation', sub:'Everything you need to run and use OpenLicense.', render:renderDocs},
  settings:{title:'Settings', sub:'Connect the dashboard to your backend.', render:renderSettings},
};
let current='overview';
function go(route){
  current=route;
  document.querySelectorAll('.nav-item').forEach(n=>n.classList.toggle('active',n.dataset.route===route));
  $('#pageTitle').textContent=routes[route].title;
  $('#pageSub').textContent=routes[route].sub;
  $('#topbarActions').innerHTML='';
  $('#view').innerHTML='<div class="empty"><div class="em-ico">◌</div>Loading…</div>';
  routes[route].render().catch(e=>{ $('#view').innerHTML=`<div class="empty"><div class="em-ico">⚠</div><div class="big">Couldn't load</div>${esc(e.message)}</div>`; });
}
document.querySelectorAll('.nav-item').forEach(n=>n.addEventListener('click',()=>go(n.dataset.route)));

/* ---------------- Overview ---------------- */
async function renderOverview(){
  const [summary, series, plugins] = await Promise.all([
    api('/analytics/summary'), api('/analytics/validations?days=14'), api('/plugins')
  ]);
  const v=$('#view'); v.innerHTML='';
  const stats=[
    {l:'Plugins protected', val:summary.pluginsProtected, foot:'products with active protection'},
    {l:'Licenses generated', val:summary.licensesGenerated, foot:'total keys issued'},
    {l:'License checks', val:summary.licenseChecks.toLocaleString(), foot:'lifetime validations'},
    {l:'Active servers', val:summary.activeServers, foot:'heartbeats in last 10 min'},
  ];
  const grid=el('div','card-grid');
  stats.forEach(s=>grid.appendChild(el('div','stat',
    `<div class="stat-label">${s.l}</div><div class="stat-value">${s.val}</div><div class="stat-foot">${s.foot}</div>`)));
  v.appendChild(grid);

  // chart panel
  const panel=el('div','panel');
  panel.innerHTML=`<div class="panel-head"><div><h2>Validation activity</h2><div class="sub">Successful vs rejected checks · last 14 days</div></div></div>
    <div class="chart-wrap"><svg class="chart" id="chart" viewBox="0 0 760 220" preserveAspectRatio="none"></svg></div>
    <div class="legend"><span><i style="background:#34E5A3"></i>Valid</span><span><i style="background:#F2555A"></i>Rejected</span></div>`;
  v.appendChild(panel);
  drawChart(series);

  // recent plugins
  const rp=el('div','panel');
  rp.innerHTML=`<div class="panel-head"><h2>Your plugins</h2><button class="btn btn-sm" id="goPlugins">Manage →</button></div>`;
  const tw=el('div','table-wrapper');
  tw.innerHTML=`<table><thead><tr><th>Plugin</th><th>Plugin ID</th><th>Marketplace</th><th>Added</th></tr></thead><tbody>${
    plugins.map(p=>`<tr><td><strong>${esc(p.name)}</strong></td><td><span class="keytoken" style="cursor:default"><span class="seal">◈</span>${esc(p.id)}</span></td><td>${p.marketplace?`<span class="mp-tag">${esc(p.marketplace.type)} · ${esc(p.marketplace.id)}</span>`:'<span class="muted">—</span>'}</td><td class="muted">${relDate(p.createdAt)}</td></tr>`).join('')||'<tr><td colspan="4" class="muted">No plugins yet.</td></tr>'
  }</tbody></table>`;
  rp.appendChild(tw); v.appendChild(rp);
  $('#goPlugins').addEventListener('click',()=>go('plugins'));
}

function drawChart(series){
  const svg=$('#chart'); if(!svg) return;
  const W=760,H=220,pad={t:16,r:12,b:26,l:36};
  const max=Math.max(10,...series.map(d=>d.valid+d.rejected));
  const bw=(W-pad.l-pad.r)/series.length;
  const y=v=>H-pad.b-(v/max)*(H-pad.t-pad.b);
  let out='';
  // gridlines
  for(let i=0;i<=4;i++){const gv=Math.round(max*i/4);const gy=y(gv);
    out+=`<line x1="${pad.l}" y1="${gy}" x2="${W-pad.r}" y2="${gy}" stroke="#1C2230" stroke-width="1"/>`;
    out+=`<text x="${pad.l-8}" y="${gy+4}" fill="#5A6478" font-size="10" text-anchor="end" font-family="JetBrains Mono">${gv}</text>`;}
  series.forEach((d,i)=>{
    const x=pad.l+i*bw+bw*0.22, w=bw*0.56;
    const vH=(d.valid/max)*(H-pad.t-pad.b), rH=(d.rejected/max)*(H-pad.t-pad.b);
    const yv=y(d.valid+d.rejected);
    out+=`<rect x="${x}" y="${yv}" width="${w}" height="${rH}" fill="#F2555A" opacity=".85" rx="2"/>`;
    out+=`<rect x="${x}" y="${yv+rH}" width="${w}" height="${vH}" fill="#34E5A3" rx="2"><title>${d.date}: ${d.valid} valid, ${d.rejected} rejected</title></rect>`;
    if(i%2===0) out+=`<text x="${x+w/2}" y="${H-8}" fill="#5A6478" font-size="9" text-anchor="middle" font-family="JetBrains Mono">${d.date.slice(5)}</text>`;
  });
  svg.innerHTML=out;
}

/* ---------------- Plugins ---------------- */
async function renderPlugins(){
  $('#topbarActions').innerHTML='<button class="btn btn-primary" id="addPlugin">+ New plugin</button>';
  $('#addPlugin').addEventListener('click',()=>pluginForm());
  const plugins=await api('/plugins');
  const v=$('#view'); v.innerHTML='';
  if(!plugins.length){ v.appendChild(emptyState('◈','No plugins yet','Create your first plugin to start issuing licenses.')); return; }
  const panel=el('div','panel');
  const tw=el('div','table-wrapper');
  tw.innerHTML=`<table><thead><tr><th>Plugin</th><th>Plugin ID</th><th>Marketplace</th><th>Added</th><th></th></tr></thead><tbody></tbody></table>`;
  panel.appendChild(tw); v.appendChild(panel);
  const tb=tw.querySelector('tbody');
  plugins.forEach(p=>{
    const tr=el('tr');
    tr.innerHTML=`<td><strong>${esc(p.name)}</strong></td>
      <td></td>
      <td>${p.marketplace?`<span class="mp-tag">${esc(p.marketplace.type)} · ${esc(p.marketplace.id)}</span>`:'<span class="muted">—</span>'}</td>
      <td class="muted nowrap">${fmtDate(p.createdAt)}</td>
      <td class="cell-actions"></td>`;
    tr.children[1].appendChild(pidToken(p.id));
    const act=tr.children[4];
    const view=el('button','btn btn-sm','Licenses'); view.onclick=()=>{sessionStorage.setItem('lic_plugin',p.id);go('licenses');};
    const edit=el('button','icon-btn','✎'); edit.onclick=()=>pluginForm(p);
    const del=el('button','icon-btn','🗑'); del.onclick=()=>confirmDelete(`Delete “${p.name}” and all its licenses?`,async()=>{await api('/plugins/'+p.id,{method:'DELETE'});toast('Plugin deleted');go('plugins');});
    act.append(view,edit,del); tb.appendChild(tr);
  });
}
function pidToken(id){ const s=el('span','keytoken',`<span class="seal">◈</span>${esc(id)}<span class="copy">⧉</span>`); s.onclick=()=>{navigator.clipboard.writeText(id);toast('Plugin ID copied');}; return s; }

function pluginForm(p){
  const f=el('div');
  f.innerHTML=`
    <div class="field"><label>Plugin name</label><input id="pf-name" value="${esc(p?.name||'')}" placeholder="e.g. SkyGuard Anti-Cheat"/></div>
    <div class="field"><label>Icon URL (optional)</label><input id="pf-icon" value="${esc(p?.icon||'')}" placeholder="https://…"/></div>
    <div class="field"><label>Marketplace (optional)</label>
      <select id="pf-mptype"><option value="">None</option>
        <option ${p?.marketplace?.type==='BuiltByBit'?'selected':''}>BuiltByBit</option>
        <option ${p?.marketplace?.type==='Polymart'?'selected':''}>Polymart</option>
        <option ${p?.marketplace?.type==='Tebex'?'selected':''}>Tebex</option>
      </select></div>
    <div class="field-row">
      <div class="field"><label>Resource / Package ID</label><input id="pf-mpid" value="${esc(p?.marketplace?.id||'')}" placeholder="44921"/></div>
      <div class="field"><label>Resource URL</label><input id="pf-mpurl" value="${esc(p?.marketplace?.url||'')}" placeholder="https://…"/></div>
    </div>
    <div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn btn-primary" id="pf-save">${p?'Save changes':'Create plugin'}</button></div>`;
  f.querySelector('#pf-save').onclick=async()=>{
    const payload={name:f.querySelector('#pf-name').value.trim(),icon:f.querySelector('#pf-icon').value.trim()||null,
      marketplace_type:f.querySelector('#pf-mptype').value||null,marketplace_id:f.querySelector('#pf-mpid').value.trim()||null,marketplace_url:f.querySelector('#pf-mpurl').value.trim()||null};
    if(!payload.name){toast('Name is required','err');return;}
    try{ if(p){await api('/plugins/'+p.id,{method:'PATCH',body:JSON.stringify(payload)});toast('Plugin updated');}
      else{await api('/plugins',{method:'POST',body:JSON.stringify(payload)});toast('Plugin created');}
      closeModal(); go('plugins');
    }catch(e){toast(e.message,'err');}
  };
  openModal(p?'Edit plugin':'New plugin', f);
}

/* ---------------- Licenses ---------------- */
async function renderLicenses(){
  const plugins=await api('/plugins');
  if(!plugins.length){ $('#view').innerHTML=''; $('#view').appendChild(emptyState('⚿','No plugins yet','Create a plugin before issuing licenses.')); return; }
  let selected=sessionStorage.getItem('lic_plugin')||plugins[0].id;
  if(!plugins.find(p=>p.id===selected)) selected=plugins[0].id;

  $('#topbarActions').innerHTML=`<select class="btn" id="licPlugin" style="padding-right:28px"></select><button class="btn btn-primary" id="addLic">+ New license</button>`;
  const sel=$('#licPlugin');
  plugins.forEach(p=>{const o=el('option',null,esc(p.name));o.value=p.id;if(p.id===selected)o.selected=true;sel.appendChild(o);});
  sel.onchange=()=>{sessionStorage.setItem('lic_plugin',sel.value);renderLicenses();};
  $('#addLic').onclick=()=>licenseForm(selected);

  const licenses=await api(`/plugins/${selected}/licenses`);
  const v=$('#view'); v.innerHTML='';
  if(!licenses.length){ v.appendChild(emptyState('⚿','No licenses for this plugin','Issue a license key to get started.')); return; }
  const panel=el('div','panel'); const tw=el('div','table-wrapper');
  tw.innerHTML=`<table><thead><tr><th>License key</th><th>User</th><th>IPs</th><th>Servers</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody></tbody></table>`;
  panel.appendChild(tw); v.appendChild(panel);
  const tb=tw.querySelector('tbody');
  licenses.forEach(l=>{
    const expired=l.expiresOn&&l.expiresOn!=='Never'&&new Date(l.expiresOn)<new Date();
    const status=l.disabled?'disabled':expired?'expired':'valid';
    const tr=el('tr');
    tr.innerHTML=`<td></td><td>${l.user?esc(l.user):'<span class="muted">—</span>'}</td>
      <td class="mono muted">${(l.usedIps?.length||0)}/${l.maxIps}</td>
      <td class="mono">${l.activeServers||0}</td>
      <td class="nowrap ${expired?'':'muted'}">${fmtDate(l.expiresOn)}</td>
      <td>${statusBadge(status)}</td>
      <td class="cell-actions"></td>`;
    tr.children[0].appendChild(keyToken(l.key));
    const act=tr.children[6];
    const edit=el('button','icon-btn','✎'); edit.onclick=()=>licenseForm(selected,l);
    const del=el('button','icon-btn','🗑'); del.onclick=()=>confirmDelete('Delete this license key?',async()=>{await api('/licenses/'+l.key,{method:'DELETE'});toast('License deleted');renderLicenses();});
    act.append(edit,del); tb.appendChild(tr);
  });
}

function licenseForm(pluginId,l){
  const expVal = l && l.expiresOn && l.expiresOn!=='Never' ? new Date(l.expiresOn).toISOString().slice(0,10) : '';
  const f=el('div');
  f.innerHTML=`
    <div class="field"><label>User / customer (optional)</label><input id="lf-user" value="${esc(l?.user||'')}" placeholder="username, email or order id"/></div>
    <div class="field-row">
      <div class="field"><label>Max IPs</label><input id="lf-maxips" type="number" min="1" value="${l?.maxIps||1}"/></div>
      <div class="field"><label>Expiry date</label><input id="lf-exp" type="date" value="${expVal}"/><div class="hint">Leave blank for “Never”.</div></div>
    </div>
    ${l?`<div class="field"><label>Status</label><select id="lf-dis"><option value="0" ${!l.disabled?'selected':''}>Active</option><option value="1" ${l.disabled?'selected':''}>Disabled</option></select></div>`:''}
    ${l?`<div class="field"><label>License key</label><input value="${esc(l.key)}" readonly style="font-family:var(--mono);font-size:12px"/></div>`:''}
    <div class="form-actions">
      ${l?'<button class="btn" id="lf-reset">Reset IPs</button>':''}
      <button class="btn" data-close>Cancel</button>
      <button class="btn btn-primary" id="lf-save">${l?'Save changes':'Generate license'}</button>
    </div>`;
  if(l) f.querySelector('#lf-reset').onclick=async()=>{await api('/licenses/'+l.key+'/reset-ips',{method:'POST'});toast('IP list reset');closeModal();renderLicenses();};
  f.querySelector('#lf-save').onclick=async()=>{
    const exp=f.querySelector('#lf-exp').value; const expiresOn=exp?new Date(exp+'T23:59:59Z').toISOString():'Never';
    const payload={max_ips:parseInt(f.querySelector('#lf-maxips').value)||1,expires_on:expiresOn,user:f.querySelector('#lf-user').value.trim()||null};
    try{
      if(l){payload.disabled=f.querySelector('#lf-dis').value==='1';await api('/licenses/'+l.key,{method:'PATCH',body:JSON.stringify(payload)});toast('License updated');}
      else{const created=await api(`/plugins/${pluginId}/licenses`,{method:'POST',body:JSON.stringify(payload)});toast('License generated');navigator.clipboard.writeText(created.key).catch(()=>{});}
      closeModal(); renderLicenses();
    }catch(e){toast(e.message,'err');}
  };
  openModal(l?'Edit license':'New license', f);
}

/* ---------------- Blacklist ---------------- */
async function renderBlacklist(){
  $('#topbarActions').innerHTML='<button class="btn btn-primary" id="addBl">+ Block IP</button>';
  $('#addBl').onclick=()=>blacklistForm();
  const list=await api('/blacklists');
  const v=$('#view'); v.innerHTML='';
  if(!list.length){ v.appendChild(emptyState('⦸','No blacklisted IPs','Blocked addresses are rejected across every plugin and license.')); return; }
  const panel=el('div','panel'); const tw=el('div','table-wrapper');
  tw.innerHTML=`<table><thead><tr><th>IP address</th><th>Reason</th><th>Added</th><th></th></tr></thead><tbody></tbody></table>`;
  panel.appendChild(tw); v.appendChild(panel);
  const tb=tw.querySelector('tbody');
  list.forEach(b=>{const tr=el('tr');
    tr.innerHTML=`<td class="mono">${esc(b.ip)}</td><td>${b.reason?esc(b.reason):'<span class="muted">—</span>'}</td><td class="muted nowrap">${fmtDate(b.createdAt)}</td><td class="cell-actions"></td>`;
    const del=el('button','icon-btn','🗑'); del.onclick=()=>confirmDelete('Remove this IP from the blacklist?',async()=>{await api('/blacklists/'+b.id,{method:'DELETE'});toast('IP unblocked');renderBlacklist();});
    tr.children[3].appendChild(del); tb.appendChild(tr);});
}
function blacklistForm(){
  const f=el('div');
  f.innerHTML=`<div class="field"><label>IPv4 address</label><input id="bf-ip" placeholder="203.0.113.7"/></div>
    <div class="field"><label>Reason (optional)</label><input id="bf-reason" placeholder="Chargeback, leak, abuse…"/></div>
    <div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn btn-primary" id="bf-save">Block IP</button></div>`;
  f.querySelector('#bf-save').onclick=async()=>{
    const ip=f.querySelector('#bf-ip').value.trim(); if(!ip){toast('IP is required','err');return;}
    try{await api('/blacklists',{method:'POST',body:JSON.stringify({ip,reason:f.querySelector('#bf-reason').value.trim()||null})});toast('IP blocked');closeModal();renderBlacklist();}catch(e){toast(e.message,'err');}
  };
  openModal('Block an IP', f);
}

/* ---------------- Checker ---------------- */
async function renderChecker(){
  const v=$('#view'); v.innerHTML='';
  const box=el('div','checker-box');
  box.innerHTML=`
    <div class="field"><label>Plugin ID</label><input id="ck-pid" placeholder="9qxwb0cf" style="font-family:var(--mono)"/></div>
    <div class="field"><label>License key</label><input id="ck-key" placeholder="xxxxxxxx-xxxx-…" style="font-family:var(--mono)"/></div>
    <button class="btn btn-primary" id="ck-go">Check license</button>
    <div id="ck-result" class="checker-result"></div>`;
  v.appendChild(box);
  box.querySelector('#ck-go').onclick=async()=>{
    const pid=box.querySelector('#ck-pid').value.trim(), key=box.querySelector('#ck-key').value.trim();
    if(!pid||!key){toast('Enter both fields','err');return;}
    const r=await api(`/check/${pid}/${key}`);
    const rc=box.querySelector('#ck-result');
    if(!r.found){ rc.innerHTML=`<div class="result-card"><div class="result-seal bad">✕</div><div class="big" style="font-family:var(--display);font-size:18px">License not found</div><p class="muted">No license matches that plugin ID and key.</p></div>`; return; }
    const ok=r.status==='valid';
    rc.innerHTML=`<div class="result-card"><div class="result-seal ${ok?'ok':'bad'}">${ok?'✓':'✕'}</div>
      <div style="font-family:var(--display);font-size:20px">${ok?'License valid':'License '+esc(r.status)}</div>
      <div class="result-meta">
        <div><div class="rl">Status</div><div class="rv">${statusBadge(r.status)}</div></div>
        <div><div class="rl">Expires</div><div class="rv">${fmtDate(r.expiresOn)}</div></div>
        <div><div class="rl">Active servers</div><div class="rv">${r.activeServers}</div></div>
      </div></div>`;
  };
}

/* ---------------- Integration ---------------- */
async function renderIntegration(){
  const base = cfg.apiBase ? cfg.apiBase.replace(/\/$/,'') : 'https://your-host';
  const v=$('#view'); v.innerHTML='';
  const tabsPanel=el('div','panel'); tabsPanel.style.marginTop='0';
  tabsPanel.innerHTML=`<div class="panel-body">
    <div class="tabs"><button class="tab active" data-tab="java">Java plugin</button><button class="tab" data-tab="curl">Any software (HTTP)</button><button class="tab" data-tab="mp">Marketplaces</button></div>
    <div id="tabContent"></div></div>`;
  v.appendChild(tabsPanel);
  const content=tabsPanel.querySelector('#tabContent');
  const tabs={
    java:`<div class="doc-step"><div class="n">1</div><div class="c"><h4>Add the client class</h4><p>Copy <code>OpenLicense.java</code> from the client folder into your project. No shading needed — it only uses the JDK's built-in HTTP and crypto APIs.</p></div></div>
      <div class="doc-step"><div class="n">2</div><div class="c"><h4>Validate on enable</h4><p>Call <code>validateKey</code> in <code>onEnable</code>. The key is read from <code>openlicense.txt</code> in your plugin's data folder (auto-created).</p>
      <div class="codeblock"><span class="kw">if</span> (!OpenLicense.validateKey(<span class="kw">this</span>, <span class="st">"yourPluginId"</span>)) {
    getServer().getPluginManager().disablePlugin(<span class="kw">this</span>);
    <span class="kw">return</span>;
}</div></div></div>
      <div class="doc-step"><div class="n">3</div><div class="c"><h4>How it's secured</h4><p>Each request carries a random <b>nonce</b>; the response is <b>RSA-signed</b> by your server and verified with your public key. Tampered or replayed responses are rejected automatically.</p></div></div>`,
    curl:`<p class="muted" style="margin-bottom:14px">OpenLicense works for any software that can make an HTTP request — Discord bots, desktop apps, scripts. Just call the public validate endpoint:</p>
      <div class="codeblock">curl "<span class="st">${esc(base)}</span>/validate/<span class="kw">{pluginId}</span>/<span class="kw">{key}</span>?nonce=<span class="kw">{uuid}</span>&sessionId=<span class="kw">{uuid}</span>"</div>
      <p class="muted" style="margin:16px 0 8px">Signed JSON response:</p>
      <div class="codeblock">{
  <span class="st">"pluginId"</span>: "...",  <span class="st">"key"</span>: "...",
  <span class="st">"status"</span>: "valid",   <span class="cm">// valid|expired|max_ips|blacklisted|disabled|not_found|…</span>
  <span class="st">"nonce"</span>: "...",     <span class="cm">// must match what you sent</span>
  <span class="st">"signature"</span>: "..."  <span class="cm">// base64 RSA sig — verify with /publickey</span>
}</div>`,
    mp:`<div class="doc-step"><div class="n">◈</div><div class="c"><h4>BuiltByBit</h4><p>Set placeholder <code>%%__BBB_LICENSE__%%</code> (type: External license key), URL <code>${esc(base)}/builtbybit</code>, and your webhook secret. Keys are issued automatically on purchase.</p></div></div>
      <div class="doc-step"><div class="n">◈</div><div class="c"><h4>Polymart (Voxel Shop)</h4><p>Point your purchase webhook at <code>${esc(base)}/polymart</code>. Map the plugin's resource ID in its settings.</p></div></div>
      <div class="doc-step"><div class="n">◈</div><div class="c"><h4>Tebex</h4><p>Add a webhook to <code>${esc(base)}/tebex</code>. On purchase a key is generated and returned so you can email it to the buyer.</p></div></div>
      <p class="muted">Each plugin's marketplace type + resource ID is set in its plugin settings, so incoming webhooks know which product to issue a key for.</p>`,
  };
  const paint=t=>{content.innerHTML=tabs[t];};
  tabsPanel.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{tabsPanel.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));b.classList.add('active');paint(b.dataset.tab);});
  paint('java');
}

/* ---------------- Documentation ---------------- */
async function renderDocs(){
  const base = cfg.apiBase ? cfg.apiBase.replace(/\/$/,'') : 'https://your-host';
  const v=$('#view'); v.innerHTML='';

  const sections=[
    {id:'start', label:'Quick start'},
    {id:'dash', label:'Using the dashboard'},
    {id:'plugin', label:'Protect a plugin'},
    {id:'http', label:'Any software (HTTP)'},
    {id:'mp', label:'Marketplace delivery'},
    {id:'security', label:'How security works'},
    {id:'status', label:'Status codes'},
    {id:'apiref', label:'API reference'},
    {id:'host', label:'Hosting & deploy'},
  ];

  const wrap=el('div');
  wrap.style.display='grid';
  wrap.style.gridTemplateColumns='190px 1fr';
  wrap.style.gap='28px';
  wrap.style.alignItems='start';

  // sticky mini-nav
  const toc=el('nav','panel');
  toc.style.margin='0'; toc.style.position='sticky'; toc.style.top='20px';
  toc.innerHTML=`<div class="panel-body" style="padding:14px"></div>`;
  const tocBody=toc.querySelector('.panel-body');
  sections.forEach(s=>{
    const a=el('button','nav-item',`<span class="nav-ico">›</span> ${s.label}`);
    a.style.fontSize='12.5px'; a.style.padding='8px 10px';
    a.onclick=()=>document.getElementById('doc-'+s.id).scrollIntoView({behavior:'smooth',block:'start'});
    tocBody.appendChild(a);
  });

  const doc=el('div');
  doc.innerHTML=`
  <div class="panel" id="doc-start" style="margin-top:0"><div class="panel-head"><h2>Quick start</h2></div><div class="panel-body">
    <p class="muted" style="margin-bottom:16px">OpenLicense has three parts: a <b>backend API</b> that issues and validates keys, this <b>dashboard</b> to manage them, and a <b>client</b> you embed in your plugin/software.</p>
    <div class="doc-step"><div class="n">1</div><div class="c"><h4>Run the backend</h4><p>From the project's <code>backend/</code> folder:</p>
      <div class="codeblock">pip install -r requirements.txt
python main.py   <span class="cm"># serves on http://localhost:8000</span></div></div></div>
    <div class="doc-step"><div class="n">2</div><div class="c"><h4>Connect this dashboard</h4><p>Open <b>Settings</b>, enter your API URL and admin key, then Save. Every screen switches from demo data to your live server.</p></div></div>
    <div class="doc-step"><div class="n">3</div><div class="c"><h4>Create a plugin & a license</h4><p>Go to <b>Plugins → New plugin</b>, copy its 8-character Plugin ID, then <b>Licenses → New license</b> to generate a key for a customer.</p></div></div>
  </div></div>

  <div class="panel" id="doc-dash"><div class="panel-head"><h2>Using the dashboard</h2></div><div class="panel-body">
    <div class="doc-step"><div class="n">▚</div><div class="c"><h4>Overview</h4><p>At-a-glance totals (plugins, licenses, checks, active servers) and a 14-day chart of valid vs. rejected validations.</p></div></div>
    <div class="doc-step"><div class="n">◈</div><div class="c"><h4>Plugins</h4><p>Each product you protect. The Plugin ID is what your client code passes to <code>validateKey</code>. Optionally map a marketplace resource here for auto-delivery.</p></div></div>
    <div class="doc-step"><div class="n">⚿</div><div class="c"><h4>Licenses</h4><p>Generate keys with a max-IP limit and optional expiry. Edit to disable a key, change limits, or <b>Reset IPs</b> when a customer moves servers.</p></div></div>
    <div class="doc-step"><div class="n">⦸</div><div class="c"><h4>Blacklist</h4><p>Block an IP across every plugin and license — useful against leaks and chargeback abuse.</p></div></div>
    <div class="doc-step"><div class="n">⌕</div><div class="c"><h4>License Checker</h4><p>A safe public lookup (status, expiry, active servers only). Share it so buyers can self-verify instead of messaging you.</p></div></div>
  </div></div>

  <div class="panel" id="doc-plugin"><div class="panel-head"><h2>Protect a Minecraft plugin</h2></div><div class="panel-body">
    <div class="doc-step"><div class="n">1</div><div class="c"><h4>Add the client class</h4><p>Copy <code>client/OpenLicense.java</code> into your project and set <code>API_BASE</code> to your host. It uses only the JDK — no shading, no dependencies.</p></div></div>
    <div class="doc-step"><div class="n">2</div><div class="c"><h4>Validate in onEnable</h4>
      <div class="codeblock"><span class="kw">if</span> (!OpenLicense.validateKey(<span class="kw">this</span>, <span class="st">"yourPluginId"</span>)) {
    getServer().getPluginManager().disablePlugin(<span class="kw">this</span>);
    <span class="kw">return</span>;
}</div></div></div>
    <div class="doc-step"><div class="n">3</div><div class="c"><h4>Give the key to the buyer</h4><p>They paste it into <code>openlicense.txt</code> in your plugin's data folder (auto-created on first run). Done.</p></div></div>
  </div></div>

  <div class="panel" id="doc-http"><div class="panel-head"><h2>Protect any software</h2></div><div class="panel-body">
    <p class="muted" style="margin-bottom:14px">Anything that can make an HTTP GET — Discord bots, desktop apps, scripts — can validate a license:</p>
    <div class="codeblock">curl "<span class="st">${esc(base)}</span>/validate/<span class="kw">{pluginId}</span>/<span class="kw">{key}</span>?nonce=<span class="kw">{uuid}</span>&sessionId=<span class="kw">{uuid}</span>"</div>
    <p class="muted" style="margin:16px 0 8px">Signed JSON response:</p>
    <div class="codeblock">{
  <span class="st">"pluginId"</span>: "...", <span class="st">"key"</span>: "...",
  <span class="st">"status"</span>: "valid",
  <span class="st">"nonce"</span>: "...",     <span class="cm">// must equal the nonce you sent</span>
  <span class="st">"signature"</span>: "..."  <span class="cm">// base64 RSA sig; verify with /publickey</span>
}</div>
    <p class="muted" style="margin-top:14px">On untrusted machines, verify the signature and confirm the nonce before trusting <code>status</code>. On your own trusted server you can skip that and just read <code>status</code>.</p>
  </div></div>

  <div class="panel" id="doc-mp"><div class="panel-head"><h2>Marketplace auto-delivery</h2></div><div class="panel-body">
    <p class="muted" style="margin-bottom:14px">Set a plugin's marketplace type + resource ID in its settings, then point the marketplace webhook at your backend. Keys are issued automatically on purchase.</p>
    <div class="table-wrapper"><table><thead><tr><th>Marketplace</th><th>Webhook URL</th><th>Secret env var</th></tr></thead><tbody>
      <tr><td>BuiltByBit</td><td class="mono">POST ${esc(base)}/builtbybit</td><td class="mono">OPENLICENSE_BBB_SECRET</td></tr>
      <tr><td>Polymart</td><td class="mono">POST ${esc(base)}/polymart</td><td class="mono">OPENLICENSE_POLYMART_SECRET</td></tr>
      <tr><td>Tebex</td><td class="mono">POST ${esc(base)}/tebex</td><td class="mono">OPENLICENSE_TEBEX_SECRET</td></tr>
    </tbody></table></div>
    <p class="muted" style="margin-top:14px">For BuiltByBit, add an <b>External license key</b> placeholder <code>%%__BBB_LICENSE__%%</code> with the URL above and your secret; the returned key is embedded into the delivered jar.</p>
  </div></div>

  <div class="panel" id="doc-security"><div class="panel-head"><h2>How security works</h2></div><div class="panel-body">
    <div class="doc-step"><div class="n">◆</div><div class="c"><h4>RSA signature</h4><p>The server signs every response with a private key only it holds. Your client verifies with the public key (from <code>/publickey</code>). Any tampered field breaks the signature and the check is rejected.</p></div></div>
    <div class="doc-step"><div class="n">◆</div><div class="c"><h4>Nonce (anti-replay)</h4><p>Each request includes a fresh random UUID. The response must echo the same nonce, so an attacker can't record one valid response and replay it forever.</p></div></div>
    <div class="doc-step"><div class="n">◆</div><div class="c"><h4>Server checks</h4><p>Format → exists → not disabled → not expired → under max-IPs → not blacklisted. First failure wins and sets the status.</p></div></div>
  </div></div>

  <div class="panel" id="doc-status"><div class="panel-head"><h2>Status codes</h2></div><div class="panel-body"><div class="table-wrapper"><table><thead><tr><th>Status</th><th>Meaning</th></tr></thead><tbody>
    <tr><td>${statusBadge('valid')}</td><td>License is valid and active</td></tr>
    <tr><td>${statusBadge('invalid_format')}</td><td>Key isn't alphanumeric + hyphens, ≤ 36 chars</td></tr>
    <tr><td>${statusBadge('not_found')}</td><td>No license for that key + plugin ID</td></tr>
    <tr><td>${statusBadge('expired')}</td><td>Past its expiration date</td></tr>
    <tr><td>${statusBadge('max_ips')}</td><td>Reached its maximum IP count</td></tr>
    <tr><td>${statusBadge('blacklisted')}</td><td>Requesting IP is blacklisted</td></tr>
    <tr><td>${statusBadge('disabled')}</td><td>Manually disabled by you</td></tr>
    <tr><td>${statusBadge('server_error')}</td><td>Internal error during validation</td></tr>
  </tbody></table></div></div></div>

  <div class="panel" id="doc-apiref"><div class="panel-head"><h2>API reference</h2><div class="sub">Management routes need header <code>x-api-key</code></div></div><div class="panel-body"><div class="table-wrapper"><table><thead><tr><th>Method</th><th>Path</th><th>Purpose</th></tr></thead><tbody>
    <tr><td class="mono">GET</td><td class="mono">/validate/{pluginId}/{key}</td><td>Public signed validation</td></tr>
    <tr><td class="mono">GET</td><td class="mono">/check/{pluginId}/{key}</td><td>Public buyer lookup</td></tr>
    <tr><td class="mono">GET</td><td class="mono">/publickey</td><td>PEM public key</td></tr>
    <tr><td class="mono">GET/POST</td><td class="mono">/plugins</td><td>List / create plugins</td></tr>
    <tr><td class="mono">GET/PATCH/DELETE</td><td class="mono">/plugins/{id}</td><td>Read / update / delete plugin</td></tr>
    <tr><td class="mono">GET/POST</td><td class="mono">/plugins/{id}/licenses</td><td>List / create licenses</td></tr>
    <tr><td class="mono">GET/PATCH/DELETE</td><td class="mono">/licenses/{key}</td><td>Read / update / delete license</td></tr>
    <tr><td class="mono">POST</td><td class="mono">/licenses/{key}/reset-ips</td><td>Clear recorded IPs</td></tr>
    <tr><td class="mono">GET/POST</td><td class="mono">/blacklists</td><td>List / add blocked IPs</td></tr>
    <tr><td class="mono">GET/PATCH/DELETE</td><td class="mono">/blacklists/{id}</td><td>Read / update / remove entry</td></tr>
    <tr><td class="mono">GET</td><td class="mono">/analytics/summary</td><td>Totals for the overview</td></tr>
    <tr><td class="mono">GET</td><td class="mono">/analytics/validations</td><td>Daily valid vs. rejected</td></tr>
  </tbody></table></div>
  <p class="muted" style="margin-top:14px">Full interactive spec is at <code>${esc(base)}/docs</code> when the backend is running.</p></div></div>

  <div class="panel" id="doc-host"><div class="panel-head"><h2>Hosting & deploy</h2></div><div class="panel-body">
    <div class="doc-step"><div class="n">▲</div><div class="c"><h4>Dashboard → Vercel</h4><p>The dashboard is static — deploy the <code>dashboard/</code> folder to Vercel, Cloudflare Pages, Netlify, or GitHub Pages for free.</p></div></div>
    <div class="doc-step"><div class="n">⛁</div><div class="c"><h4>Backend → Render / Railway</h4><p>Deploy the <code>backend/</code> folder with start command <code>uvicorn main:app --host 0.0.0.0 --port $PORT</code>. Use a persistent disk/volume for <code>openlicense.db</code> and the <code>.pem</code> keys.</p></div></div>
    <div class="doc-step"><div class="n">⚑</div><div class="c"><h4>Keep your key safe</h4><p><code>private_key.pem</code> signs every validation. Never commit it, and make sure it persists across restarts (a fresh key invalidates every client's cached public key).</p></div></div>
    <p class="muted">See <code>DEPLOY.md</code> in the project for step-by-step Vercel + Render instructions.</p>
  </div></div>`;

  wrap.append(toc, doc); v.appendChild(wrap);
}

/* ---------------- Settings ---------------- */
async function renderSettings(){
  const v=$('#view'); v.innerHTML='';
  const box=el('div','checker-box');
  box.innerHTML=`
    <div class="panel" style="margin-top:0"><div class="panel-body">
      <div class="field"><label>Backend API base URL</label><input id="st-base" value="${esc(cfg.apiBase||'')}" placeholder="http://localhost:8000"/><div class="hint">Where your FastAPI backend is hosted. Leave blank to stay in demo mode.</div></div>
      <div class="field"><label>Admin API key</label><input id="st-key" type="password" value="${esc(cfg.apiKey||'')}" placeholder="ol_dev_admin_key_change_me"/><div class="hint">Sent as the <code>x-api-key</code> header. Matches <code>OPENLICENSE_ADMIN_KEY</code> on the server.</div></div>
      <div class="form-actions"><button class="btn btn-danger" id="st-clear">Disconnect</button><button class="btn btn-primary" id="st-save">Save & connect</button></div>
    </div></div>
    <p class="muted" style="margin-top:16px;font-size:12.5px">Demo mode stores sample data in your browser so you can explore the full UI offline. Connecting a backend switches every screen to live data.</p>`;
  v.appendChild(box);
  box.querySelector('#st-save').onclick=async()=>{
    cfg.apiBase=box.querySelector('#st-base').value.trim(); cfg.apiKey=box.querySelector('#st-key').value.trim(); saveCfg();
    if(isLive()){ try{ await api('/analytics/summary'); toast('Connected to backend'); }catch(e){ toast('Connected, but check failed: '+e.message,'err'); } }
    else toast('Demo mode active');
    updateConn(); go('overview');
  };
  box.querySelector('#st-clear').onclick=()=>{cfg.apiBase='';cfg.apiKey='';saveCfg();updateConn();toast('Back to demo mode');go('overview');};
}

/* ---------------- shared bits ---------------- */
function emptyState(ico,big,txt){ return el('div','empty',`<div class="em-ico">${ico}</div><div class="big">${esc(big)}</div>${esc(txt)}`); }
function confirmDelete(msg,onYes){
  const f=el('div'); f.innerHTML=`<p style="margin-bottom:20px">${esc(msg)}</p><div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn btn-danger" id="cd-yes">Delete</button></div>`;
  f.querySelector('#cd-yes').onclick=async()=>{try{await onYes();closeModal();}catch(e){toast(e.message,'err');}};
  openModal('Confirm', f);
}
function updateConn(){
  const dot=$('#connStatus .dot'), txt=$('#connText');
  if(isLive()){ dot.className='dot dot-live'; txt.textContent='Live · connected'; }
  else { dot.className='dot dot-demo'; txt.textContent='Demo mode'; }
}

/* ---------------- boot ---------------- */
updateConn();
go('overview');
