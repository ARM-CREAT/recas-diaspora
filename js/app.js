/* RECAS — cœur du site : pages, formulaires, administration */
/* ==================== STORE ==================== */
const STORE_KEY='recas_app_v1';
const DEFAULT={
  cfg:{
    titre:"La solidarité africaine de Tolède",
    lead:"Association de la communauté africaine et de sa diaspora résidant dans la province de Tolède. Ensemble, nous veillons à ce qu'aucune famille n'affronte seule l'épreuve du deuil, et à ce que chaque membre puisse retourner reposer dignement sur la terre de ses ancêtres.",
    mission:"À chaque étape, RECAS se tient aux côtés de la famille : déclaration et formalités, mise en bière, coordination avec le consulat du pays d'origine, transport aérien du défunt, et accueil sur place. La caisse de solidarité, alimentée par les cotisations de tous les membres, prend en charge le coût du rapatriement afin qu'aucune famille n'ait à l'assumer seule.",
    proc:"Prévenir le bureau|Appelez RECAS jour et nuit. Un référent est désigné pour accompagner la famille.\nRéunir les documents|Pièce d'identité et passeport du défunt, certificat de décès, coordonnées de la famille au pays.\nFormalités et consulat|Le bureau coordonne les démarches avec les pompes funèbres et le consulat du pays d'origine.\nOrganisation du transport|RECAS organise et finance le transport du défunt vers son pays d'origine.\nAccompagnement de la famille|Soutien moral et logistique jusqu'à l'arrivée et l'inhumation au pays.",
    tiers:[10,20,30,40,50],
    modele:"annuelle",
    radio:{type:"off", url:"", titre:"Radio Diaspora RECAS"},
    bizum:"+34 600 000 000",
    iban:"ES00 0000 0000 0000 0000 0000",
    tel:"+34 600 000 000",
    mail:"contact@recas.org",
    adresse:"Province de Tolède, Espagne",
    soldeInit:0,
    appel:{actif:false,msg:""}
  },
  bureau:[
    {id:'b1',nom:"—",fonc:"Président",tel:"",lieu:"Tolède, Espagne"},
    {id:'b2',nom:"—",fonc:"Trésorier",tel:"",lieu:"Tolède, Espagne"},
    {id:'b3',nom:"—",fonc:"Secrétaire général",tel:"",lieu:"Tolède, Espagne"}
  ],
  membres:[], cotis:[], rapatriements:[], annonces:[], evt:[], msgs:[], albums:[], presences:[], demandes:[], reunions:[], rapports:[],
  auth:{user:'recas'}
};
function load(){ try{const r=localStorage.getItem(STORE_KEY); if(r){ const o=JSON.parse(r);
  if((o.membres&&o.membres.length)||(o.cotis&&o.cotis.length)){ try{ if(!localStorage.getItem('recas_legacy_v1')) localStorage.setItem('recas_legacy_v1', JSON.stringify({membres:o.membres||[],cotis:o.cotis||[]})); }catch(e){} }
  o.membres=[]; o.cotis=[]; return o; }}catch(e){} return JSON.parse(JSON.stringify(DEFAULT)); }
function slimState(){ var o={}; for(var k in state){ if(k!=='membres'&&k!=='cotis') o[k]=state[k]; } return o; }
function save(){ try{ localStorage.setItem(STORE_KEY, JSON.stringify(slimState())); }catch(e){} try{bc.postMessage('refresh');}catch(e){} if(typeof window.onStateSaved==='function'){ try{window.onStateSaved();}catch(e){} } }
var state=load(); window.state=state;
for(const k in DEFAULT){ if(state[k]===undefined) state[k]=JSON.parse(JSON.stringify(DEFAULT[k])); }
for(const k in DEFAULT.cfg){ if(state.cfg[k]===undefined) state.cfg[k]=JSON.parse(JSON.stringify(DEFAULT.cfg[k])); }
if(state.auth){ state.auth.logged=false; delete state.auth.pass; }   // l'accès administrateur dépend désormais de la session Supabase

/* ==================== UTILS ==================== */
function esc(s){ return (s==null||s===false?'':String(s)).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function nl2br(s){ return esc(s).replace(/\n/g,'<br/>'); }
function val(id){ const e=document.getElementById(id); return e?(e.value||'').trim():''; }
function initials(n){ return (n||'').split(/\s+/).map(x=>x[0]||'').join('').slice(0,2).toUpperCase()||'R'; }
function eur(n){ return (Math.round(+n||0)).toLocaleString('fr-FR')+' €'; }
function fmtDate(s){ if(!s) return ''; try{return new Date(s).toLocaleDateString('fr-FR',{day:'2-digit',month:'long',year:'numeric'});}catch(e){return s;} }
function fmtDT(s){ if(!s) return ''; try{return new Date(s).toLocaleString('fr-FR',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});}catch(e){return s;} }
function toast(t){ const e=document.getElementById('toast'); e.textContent=t; e.classList.add('show'); setTimeout(()=>e.classList.remove('show'),2600); }
function modal(h){ document.getElementById('modalBody').innerHTML=h; document.getElementById('modal').classList.add('open'); }
function fermerModal(){ document.getElementById('modal').classList.remove('open'); }
function copier(t){ navigator.clipboard.writeText(t.trim()); toast('✓ Copié : '+t.trim()); }

/* statut membre : à jour si cotisation confirmée dans la période */
function periodeMs(){ return state.cfg.modele==='mensuelle' ? 31*864e5 : 366*864e5; }
function derniereCotis(num){
  const m=window.RDB?RDB.mem(num):null;
  return (m&&m.derniereCotis)?{date:m.derniereCotis, montant:m.dernierMontant||0}:null;
}
function aJour(num){
  const c=derniereCotis(num);
  if(!c) return false;
  return (Date.now()-c.date) <= periodeMs();
}

/* ==================== ROUTING ==================== */
function go(p){
  if(!document.getElementById('page-'+p) && p!=='accueil') p='accueil';
  document.querySelectorAll('.page').forEach(s=>s.classList.remove('active'));
  const el=document.getElementById('page-'+p); if(el) el.classList.add('active');
  document.querySelectorAll('nav.menu button').forEach(b=>b.classList.toggle('active', b.dataset.page===p));
  document.getElementById('menu').classList.remove('open');
  window.scrollTo({top:0,behavior:'smooth'});
  if(location.hash!=='#'+p){ if(window.__navReady) history.pushState(null,'','#'+p); else history.replaceState(null,'','#'+p); }
  if(p==='admin' && state.auth.logged) showDash();
  if(p==='membres' && typeof renderMembres==='function') renderMembres();
}
document.querySelectorAll('nav.menu button').forEach(b=>b.onclick=()=>go(b.dataset.page));
document.getElementById('hamb').onclick=()=>document.getElementById('menu').classList.toggle('open');
window.addEventListener('load',function(){ window.__navReady=true; });
window.addEventListener('hashchange',()=>{const h=location.hash.slice(1); if(h && document.getElementById('page-'+h)) go(h);});
try{ var bc=new BroadcastChannel('recas_sync'); bc.onmessage=()=>{var _m=state.membres,_c=state.cotis; state=load(); state.membres=_m; state.cotis=_c; window.state=state; renderAll();}; }catch(e){ var bc={postMessage(){}}; }

/* ==================== RENDU PUBLIC ==================== */
function paysCouverts(){ const p=(window.RDB&&RDB.stats.pays)||{}; return Object.keys(p).filter(k=>p[k]>0); }
function soldeCaisse(){
  const recu=cotisRecues();
  const sortie=state.rapatriements.reduce((s,r)=>s+(+r.montant||0),0);
  return (+state.cfg.soldeInit||0)+recu-sortie;
}
function cotisRecues(){ return (window.RDB&&+RDB.stats.cotisSum)||0; }

function renderAccueil(){
  document.getElementById('heroTitle').textContent=state.cfg.titre;
  document.getElementById('heroLead').textContent=state.cfg.lead;
  document.getElementById('kpi-mem').textContent=((window.RDB&&RDB.stats.membres)||0).toLocaleString('fr-FR');
  document.getElementById('kpi-pays').textContent=paysCouverts().length;
  document.getElementById('kpi-rap').textContent=state.rapatriements.length;
  document.getElementById('kpi-caisse').textContent=eur(soldeCaisse());
  // appel de solidarité
  const ap=state.cfg.appel||{};
  document.getElementById('homeSolidarity').innerHTML = (ap.actif && ap.msg)
    ? `<div class="notice solidarity" style="margin-top:24px"><h4>🕊️ Appel à la solidarité</h4><p style="margin:0">${esc(ap.msg)}</p></div>` : '';
  const an=[...state.annonces].sort((a,b)=>b.date-a.date)[0];
  document.getElementById('home-annonce').innerHTML = an
    ? `<span class="tag ${an.type==='Hommage'?'t':an.type==='Urgent'?'r':'v'}">${esc(an.type)}</span><h5>${esc(an.titre)}</h5><div class="meta">${fmtDate(an.date)}</div><p>${nl2br((an.txt||'').slice(0,180))}${(an.txt||'').length>180?'…':''}</p>`
    : '<p class="muted">Aucune annonce pour le moment.</p>';
  const up=[...state.evt].filter(e=>!e.date||new Date(e.date)>=new Date()).sort((a,b)=>new Date(a.date)-new Date(b.date))[0];
  document.getElementById('home-evt').innerHTML = up
    ? `<span class="tag j">${esc(up.type||'Événement')}</span><h5>${esc(up.titre)}</h5><div class="meta">${fmtDT(up.date)}${up.lieu?' · '+esc(up.lieu):''}</div><p>${nl2br((up.txt||'').slice(0,160))}</p>`
    : '<p class="muted">Aucun événement programmé.</p>';
}

function renderAssociation(){
  document.getElementById('mission-content') && (document.getElementById('mission-content').textContent=state.cfg.mission);
  document.getElementById('bureau-count').textContent=state.bureau.length+' membres';
  document.getElementById('bureau-list').innerHTML=infList('bur',state.bureau).map(m=>`
    <div class="card"><div class="member">
      <div class="avatar">${initials(m.nom)}</div>
      <div><div style="font-weight:700;color:var(--vert-d);font-size:17px;font-family:var(--display)">${esc(m.nom)}</div>
      <div style="color:var(--rouge);font-weight:600">${esc(m.fonc)}</div>
      ${m.lieu?`<div class="muted" style="font-size:13px">${esc(m.lieu)}</div>`:''}</div></div>
      ${m.tel?`<hr class="s"/><div>📞 <a href="tel:${esc(m.tel)}">${esc(m.tel)}</a></div>`:''}
    </div>`).join('')+infMore('bur',state.bureau.length,false);
}

function renderCotisationPage(){
}

function renderMembres(){
  document.getElementById('mem-count').textContent=state.membres.length+' membres';
  const q=(document.getElementById('memSearch').value||'').toLowerCase();
  const f=document.getElementById('memFilter').value;
  const list=state.membres.filter(m=>{
    const j=aJour(m.num);
    if(f==='ok'&&!j) return false;
    if(f==='late'&&j) return false;
    if(!q) return true;
    return [m.num,m.nom,m.prenom,m.pays,m.ville].join(' ').toLowerCase().includes(q);
  });
  document.querySelector('#memTable tbody').innerHTML=(infList('mem',list).map(m=>{
    const j=aJour(m.num); const c=derniereCotis(m.num);
    return `<tr><td><strong>${esc(m.num)}</strong></td><td>${esc((m.prenom||'')+' '+m.nom)}</td><td>${esc(m.pays||'')}</td><td>${esc(m.ville||'')}</td>
    <td><span class="pill ${j?'ok':'late'}">${j?'À jour':'En retard'}</span></td><td>${c?fmtDate(c.date):'—'}</td></tr>`;
  }).join('')||'<tr><td colspan="6" class="muted center">Aucun membre</td></tr>')+infMore('mem',list.length,true,6);
}

function renderProcedure(){
  document.getElementById('proc-tel').textContent=state.cfg.tel;
  const steps=(state.cfg.proc||'').split('\n').filter(Boolean).map(l=>{
    const [t,...d]=l.split('|'); return {t:t.trim(),d:(d.join('|')||'').trim()};
  });
  document.getElementById('proc-steps').innerHTML=steps.map(s=>`<div class="step"><div><h4>${esc(s.t)}</h4><p>${esc(s.d)}</p></div></div>`).join('');
}

function renderTransparence(){
  document.getElementById('t-solde').textContent=eur(soldeCaisse());
  document.getElementById('t-recu').textContent=eur(cotisRecues());
  document.getElementById('t-rap').textContent=state.rapatriements.length;
  const rapL=[...state.rapatriements].sort((a,b)=>new Date(b.date)-new Date(a.date));
  document.querySelector('#rapTable tbody').innerHTML=(rapL.length?infList('rap',rapL).map(r=>`
    <tr><td>${fmtDate(r.date)}</td><td>${esc(r.membre||'—')}</td><td>${esc(r.pays||'')}</td><td><strong>${eur(r.montant)}</strong></td></tr>`).join('')
    :'<tr><td colspan="4" class="muted center">Aucun rapatriement enregistré</td></tr>')+infMore('rap',rapL.length,true,4);
}

/* Met à jour une liste SANS recréer ce qui n'a pas changé : une vidéo en cours de lecture n'est jamais coupée.
   Les éléments identiques restent en place ; seuls les nouveaux, modifiés ou supprimés sont touchés. */
function poser(el, html){
  if(!el || (el.__html===html && el.__ok && el.childNodes.length)) return;
  const t=document.createElement('template'); t.innerHTML=html;
  fusionner(el, t.content); el.__html=html; el.__ok=true;
}
function fusionner(el, src){
  const neufs=[...src.childNodes].filter(n=>n.nodeType!==3||n.data.trim()), vieux=[...el.childNodes];
  const cle=n=>n.nodeType===1?n.outerHTML:n.data, dispo=new Map();
  neufs.forEach(n=>{ n.__src=cle(n); });
  vieux.forEach(o=>{ if(o.__src!=null){ if(!dispo.has(o.__src)) dispo.set(o.__src,[]); dispo.get(o.__src).push(o); } });
  const garde=neufs.map(n=>{ const l=dispo.get(n.__src); return l&&l.length?l.shift():null; }), pris=new Set(garde.filter(Boolean));
  // même bloc mais contenu complété (album qui s'allonge) : on fusionne l'intérieur s'il contient un média
  neufs.forEach((n,i)=>{ if(garde[i]||n.nodeType!==1||!n.children.length) return;
    const m=n.querySelector('video,audio,iframe'); if(!m) return; const u=m.getAttribute('src');
    const o=vieux.find(x=>!pris.has(x)&&x.nodeType===1&&x.tagName===n.tagName&&[...x.querySelectorAll('video,audio,iframe')].some(y=>y.getAttribute('src')===u));
    if(o){ pris.add(o); [...n.attributes].forEach(a=>o.setAttribute(a.name,a.value)); const s=n.__src; fusionner(o,n); o.__src=s; garde[i]=o; } });
  vieux.forEach(o=>{ if(!pris.has(o)) o.remove(); });
  let c=el.firstChild;
  neufs.forEach((n,i)=>{ const g=garde[i]; if(g&&g===c){ c=c.nextSibling; return; }
    if(g) el.insertBefore(g,c); else { marquer(n); el.insertBefore(n,c); } });
}
function marquer(n){ [...n.childNodes].forEach(k=>{ k.__src=k.nodeType===1?k.outerHTML:k.data; if(k.nodeType===1&&k.querySelector('video,audio,iframe')) marquer(k); }); }
/* une seule vidéo à la fois : lancer un lecteur met les autres en pause (lecture plus fluide) */
document.addEventListener('play',function(e){ document.querySelectorAll('video,audio').forEach(function(m){ if(m!==e.target&&!m.paused&&!m.muted&&!m.srcObject) m.pause(); }); },true);
function vidHtml(v,t){ try{ return (v&&window.mediaEmbed)?'<div style="margin-top:12px">'+mediaEmbed(Object.assign({titre:t||''},v))+'</div>':''; }catch(e){ return ''; } }
function renderAnnonces(){
  const annL=[...state.annonces].sort((a,b)=>b.date-a.date);
  poser(document.getElementById('annonces-list'),(annL.length?infList('ann',annL).map(a=>`
    <div class="card hover"><span class="tag ${a.type==='Hommage'?'t':a.type==='Urgent'?'r':a.type==='Convocation'?'j':'v'}">${esc(a.type)}</span>
    <h4 style="margin-top:8px">${esc(a.titre)}</h4><div class="meta">${fmtDate(a.date)}</div><div>${nl2br(a.txt||'')}</div>${vidHtml(a.video,a.titre)}</div>`).join('')
    :'<p class="muted">Aucune annonce publiée.</p>')+infMore('ann',annL.length,false));
}
function renderEvt(){
  const list=[...state.evt].sort((a,b)=>new Date(a.date||0)-new Date(b.date||0));
  poser(document.getElementById('evt-list'),(list.length?infList('evt',list).map(e=>{
    const past=e.date&&new Date(e.date)<new Date();
    return `<div class="card hover" ${past?'style="opacity:.7"':''}><span class="tag ${past?'r':'j'}">${past?'Passé':esc(e.type||'Événement')}</span>
    <h4 style="margin-top:8px">${esc(e.titre)}</h4><div class="meta">🕒 ${fmtDT(e.date)}${e.lieu?' · 📍 '+esc(e.lieu):''}</div><div>${nl2br(e.txt||'')}</div>${vidHtml(e.video,e.titre)}</div>`;
  }).join(''):'<p class="muted">Aucun événement programmé.</p>')+infMore('evt',list.length,false));
}
function renderContact(){
  document.getElementById('ct-adr').textContent=state.cfg.adresse;
  document.getElementById('ct-tel').textContent=state.cfg.tel;
  document.getElementById('ct-mail').textContent=state.cfg.mail;
  document.getElementById('foot-contact').innerHTML=`${esc(state.cfg.adresse)}<br><a href="tel:${esc(state.cfg.tel)}" style="color:#cfe3d4">${esc(state.cfg.tel)}</a><br>${esc(state.cfg.mail)}`;
}

/* ==================== DÉFILEMENT INFINI ==================== */
const INF_BATCH = 20;
const infShown = {};
function infList(key, arr){ if(infShown[key]==null) infShown[key]=INF_BATCH; return arr.slice(0, infShown[key]); }
function infMore(key, total, asRow, cols){
  if((infShown[key]||INF_BATCH) >= total) return '';
  return asRow
    ? `<tr><td colspan="${cols}" style="padding:10px;border:0;text-align:center"><span class="inf-sentinel" data-key="${key}"><span class="inf-spin"></span></span></td></tr>`
    : `<div class="inf-sentinel" data-key="${key}" style="text-align:center;padding:12px"><span class="inf-spin"></span></div>`;
}
let infObs=null;
function infObserve(){
  if(!infObs){
    infObs=new IntersectionObserver(function(es){
      var changed=false;
      es.forEach(function(e){ if(e.isIntersecting){ var k=e.target.dataset.key; infObs.unobserve(e.target); if(window.RDB&&RDB.isList(k)){ RDB.loadMore(k); } else { infShown[k]=(infShown[k]||INF_BATCH)+INF_BATCH; changed=true; } } });
      if(changed) renderAll();
    }, { rootMargin:'250px' });
  }
  document.querySelectorAll('.inf-sentinel').forEach(function(s){ infObs.observe(s); });
}

/* ==================== MÉDIAS : Radio Diaspora + Galerie ==================== */
function ytId(u){ if(!u) return ''; u=u.trim();
  var m=u.match(/(?:youtube\.com\/(?:watch\?v=|live\/|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/);
  if(m) return m[1];
  if(/^[\w-]{6,}$/.test(u)) return u;
  return '';
}
function tiktokId(u){ if(!u) return ''; var m=u.match(/video\/(\d{6,})/); if(m) return m[1]; if(/^\d{6,}$/.test(u)) return u; return ''; }
function mediaEmbed(it){
  if(it.type==='youtube') return '<div class="ratio"><iframe src="https://www.youtube.com/embed/'+it.vid+'" title="'+esc(it.titre||'Vidéo')+'" frameborder="0" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen loading="lazy"></iframe></div>';
  if(it.type==='tiktok')  return '<div class="ratio tiktok"><iframe src="https://www.tiktok.com/embed/v2/'+it.vid+'" title="'+esc(it.titre||'TikTok')+'" frameborder="0" allowfullscreen loading="lazy"></iframe></div>';
  if(it.type==='image')   return '<img src="'+it.url+'" alt="'+esc(it.titre||'')+'" loading="lazy" style="width:100%;border-radius:10px"/>';
  return '';
}
function renderMedias(){
  var r=(state.cfg&&state.cfg.radio)||{type:'off',url:'',titre:'Radio Diaspora'};
  var rc=document.getElementById('radioCard');
  if(rc){
    var inner;
    if(r.type==='youtube' && ytId(r.url)) inner='<div class="ratio"><iframe src="https://www.youtube.com/embed/'+ytId(r.url)+'" title="Radio Diaspora" frameborder="0" allow="autoplay;encrypted-media;picture-in-picture" allowfullscreen loading="lazy"></iframe></div>';
    else if(r.type==='stream' && r.url) inner='<audio controls preload="none" style="width:100%" src="'+esc(r.url)+'"></audio>';
    else inner='<p class="muted">📴 Radio Diaspora est actuellement hors antenne. Revenez bientôt !</p>';
    poser(rc,'<div class="h-section" style="margin-top:0"><h3>📻 '+esc(r.titre||'Radio Diaspora')+'</h3><span class="sub">En direct</span></div>'+inner);
  }
  var gl=document.getElementById('galerie-list');
  if(gl && !window.RECAS_MEDIAS){   // la galerie complète est dans js/recas-media.js
    var albums=state.albums||[];
    if(!albums.length){ gl.innerHTML='<p class="muted">Aucun album pour le moment.</p>'; return; }
    var albL=albums.slice().reverse();
    gl.innerHTML=infList('gal',albL).map(function(a){
      var items=infList('gi'+a.id,a.items||[]).map(function(it){ return '<div class="gal-item">'+mediaEmbed(it)+(it.titre?'<div class="muted" style="font-size:12px;margin-top:4px">'+esc(it.titre)+'</div>':'')+'</div>'; }).join('');
      return '<div class="card" style="margin-bottom:18px"><div style="font-family:var(--display);font-weight:600;font-size:18px;color:var(--bleu)">'+esc(a.titre)+'</div>'+(a.desc?'<div class="muted" style="font-size:13px;margin:2px 0 10px">'+esc(a.desc)+'</div>':'<div style="height:8px"></div>')+'<div class="gal-grid">'+(items||'<p class="muted">Album vide.</p>')+'</div>'+infMore('gi'+a.id,(a.items||[]).length,false)+'</div>';
    }).join('')+infMore('gal',albL.length,false);
  }
}
/* Compression d'image côté navigateur (prête pour l'upload Storage — étape 3) */
function compressImage(file, maxDim, cb){
  maxDim=maxDim||1280; var img=new Image(), rd=new FileReader();
  rd.onload=function(){ img.onload=function(){
    var w=img.width, h=img.height;
    if(w>h && w>maxDim){ h=Math.round(h*maxDim/w); w=maxDim; } else if(h>maxDim){ w=Math.round(w*maxDim/h); h=maxDim; }
    var cv=document.createElement('canvas'); cv.width=w; cv.height=h; cv.getContext('2d').drawImage(img,0,0,w,h);
    cv.toBlob(function(blob){ cb(blob, cv.toDataURL('image/webp',0.82)); }, 'image/webp', 0.82);
  }; img.src=rd.result; };
  rd.readAsDataURL(file);
}
/* ---- Admin Médias ---- */
function setRadio(){
  state.cfg.radio={ type:val('rdType'), url:(val('rdUrl')||'').trim(), titre:(val('rdTitre')||'').trim()||'Radio Diaspora RECAS' };
  save(); toast('📻 Radio mise à jour'); renderAll();
}
function addAlbum(){
  var t=(val('albTitre')||'').trim(); if(!t){ toast("Donnez un titre à l'album"); return; }
  state.albums=state.albums||[];
  state.albums.push({ id:'alb'+Date.now(), titre:t, desc:(val('albDesc')||'').trim(), date:Date.now(), items:[] });
  var i1=document.getElementById('albTitre'); if(i1) i1.value=''; var i2=document.getElementById('albDesc'); if(i2) i2.value='';
  save(); toast('Album créé'); renderAll();
}
function suppAlbum(id){ if(!confirm('Supprimer cet album et son contenu ?'))return; state.albums=(state.albums||[]).filter(function(a){return a.id!==id;}); save(); renderAll(); }
function addLien(albumId){
  var a=(state.albums||[]).find(function(x){return x.id===albumId;}); if(!a)return;
  var u=(val('lien_'+albumId)||'').trim(); if(!u){ toast('Collez un lien YouTube ou TikTok'); return; }
  var yi=ytId(u), ti=tiktokId(u), it=null;
  if(yi) it={ id:'it'+Date.now(), type:'youtube', vid:yi, titre:(val('lienT_'+albumId)||'').trim() };
  else if(ti) it={ id:'it'+Date.now(), type:'tiktok', vid:ti, titre:(val('lienT_'+albumId)||'').trim() };
  else { toast('Lien non reconnu (YouTube ou TikTok attendu)'); return; }
  a.items.push(it);
  var l=document.getElementById('lien_'+albumId); if(l) l.value=''; var lt=document.getElementById('lienT_'+albumId); if(lt) lt.value='';
  save(); toast('Vidéo ajoutée'); renderAll();
}
function suppItem(albumId, itemId){
  var a=(state.albums||[]).find(function(x){return x.id===albumId;}); if(!a)return;
  a.items=a.items.filter(function(i){return i.id!==itemId;}); save(); renderAll();
}
function renderAdminMedias(){
  var r=(state.cfg&&state.cfg.radio)||{type:'off',url:'',titre:''};
  var rd=document.getElementById('admRadio');
  if(rd){
    var opts=[['off','Hors antenne'],['stream','Flux audio (URL .mp3/.aac)'],['youtube','Live YouTube']]
      .map(function(o){ return '<option value="'+o[0]+'"'+(r.type===o[0]?' selected':'')+'>'+o[1]+'</option>'; }).join('');
    rd.innerHTML='<div class="form-row"><div><label>État</label><select id="rdType">'+opts+'</select></div>'
      +'<div><label>Titre</label><input type="text" id="rdTitre" value="'+esc(r.titre||'')+'"/></div></div>'
      +'<div><label>URL (flux audio ou lien YouTube)</label><input type="text" id="rdUrl" value="'+esc(r.url||'')+'" placeholder="https://..."/></div>'
      +'<button class="btn" onclick="setRadio()" style="margin-top:10px">Enregistrer la radio</button>';
  }
  var am=document.getElementById('admAlbums');
  if(am){
    var albums=state.albums||[];
    var aAlb=albums.slice().reverse();
    am.innerHTML=infList('aalb',aAlb).map(function(a){
      var items=infList('ai'+a.id,a.items||[]).map(function(it){
        var fn = it.type==='image' ? 'suppImage' : 'suppItem'; var icon = it.type==='youtube'?'▶️ YouTube': it.type==='tiktok'?'🎵 TikTok': '🖼️ Photo'; var apercu = it.type==='image' ? '<img src="'+it.url+'" style="width:36px;height:36px;border-radius:6px;object-fit:cover;margin-right:8px"/>' : ''; return '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;margin-bottom:6px"><span style="font-size:13px;display:flex;align-items:center">'+apercu+icon+(it.titre?' — '+esc(it.titre):'')+'</span><button class="btn sm warn" onclick="'+fn+'(\''+a.id+'\',\''+it.id+'\')">🗑️</button></div>';
      }).join('')||'<p class="muted" style="font-size:13px">Album vide.</p>';
      return '<div class="card" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><strong>'+esc(a.titre)+'</strong><button class="btn sm warn" onclick="suppAlbum(\''+a.id+'\')">Supprimer</button></div>'
        +(a.desc?'<div class="muted" style="font-size:12px">'+esc(a.desc)+'</div>':'')
        +'<div style="margin:10px 0">'+items+infMore('ai'+a.id,(a.items||[]).length,false)+'</div>'
        +'<div class="form-row"><div><label>Lien YouTube / TikTok</label><input type="text" id="lien_'+a.id+'" placeholder="https://..."/></div><div><label>Légende (option)</label><input type="text" id="lienT_'+a.id+'"/></div></div>'
        +'<button class="btn sm" onclick="addLien(\''+a.id+'\')">+ Ajouter la vidéo</button>'
        +'<hr class="s"/><div class="drop" ondrop="dropPhotos(event,\''+a.id+'\')" ondragover="dragOver(event)" ondragleave="dragLeave(event)" style="border:2px dashed var(--line);border-radius:10px;padding:18px;text-align:center;color:var(--muted)">📷 Glissez vos photos ici, ou <label style="color:var(--bleu);text-decoration:underline;cursor:pointer">choisissez-les<input type="file" accept="image/*" multiple style="display:none" onchange="uploadPhotosAlbum(\''+a.id+'\', this.files)"/></label></div>'
        +'<div id="up_wrap_'+a.id+'" style="display:none;margin-top:8px"><div style="background:var(--bg);border-radius:8px;overflow:hidden;height:22px"><div id="up_bar_'+a.id+'" style="background:var(--orange);color:#fff;font-size:12px;line-height:22px;text-align:center;height:100%;width:0%">0%</div></div></div>';
    }).join('')+infMore('aalb',aAlb.length,false)||'<p class="muted">Aucun album. Créez-en un ci-dessus.</p>';
  }
}

/* ==================== A1 : recherche ==================== */
function filMemChange(){ infShown.amem = INF_BATCH; renderAll(); }
function filCotChange(){ infShown.acot = INF_BATCH; renderAll(); }

/* ==================== A6 : import sauvegarde ==================== */
function importerJSON(input){
  var f = input && input.files && input.files[0]; if(!f) return;
  if(!confirm("Restaurer ce fichier ? Toutes les données actuelles seront REMPLACÉES.")) { input.value=''; return; }
  var r = new FileReader();
  r.onload = function(){
    try{
      var d = JSON.parse(r.result);
      if(!d || typeof d!=='object' || !('membres' in d) || !('cfg' in d)) throw new Error("Fichier non reconnu");
      // garder les identifiants admin locaux
      var auth = window.state && window.state.auth;
      window.state = d;
      if(auth) window.state.auth = auth;
      save(); toast("✓ Sauvegarde restaurée"); renderAll();
    }catch(e){ alert("Fichier invalide : " + e.message); }
    input.value='';
  };
  r.readAsText(f);
}

/* ==================== A5 : graphiques SVG ==================== */
function svgBars(data, w, h, color){
  if(!data.length) return '<div class="muted" style="text-align:center;padding:18px">Aucune donnée</div>';
  var max = Math.max.apply(null, data.map(function(d){ return d.v; })) || 1;
  var pad=22, bw=(w-2*pad)/data.length, body=h-pad-22;
  var bars = data.map(function(d,i){
    var bh = Math.max(2, Math.round(d.v/max * body));
    var x = pad + i*bw + 4, y = h-22-bh;
    return '<rect x="'+x+'" y="'+y+'" width="'+(bw-8)+'" height="'+bh+'" rx="3" fill="'+color+'"/>'
         + '<text x="'+(x+(bw-8)/2)+'" y="'+(y-3)+'" text-anchor="middle" font-size="10" fill="#444">'+(d.v||'')+'</text>'
         + '<text x="'+(x+(bw-8)/2)+'" y="'+(h-7)+'" text-anchor="middle" font-size="10" fill="#666">'+esc(d.l)+'</text>';
  }).join('');
  return '<svg viewBox="0 0 '+w+' '+h+'" width="100%" preserveAspectRatio="xMidYMid meet">'+bars+'</svg>';
}
function svgPie(data, size){
  var total = data.reduce(function(s,d){ return s + d.v; }, 0);
  if(!total) return '<div class="muted" style="text-align:center;padding:18px">Aucune donnée</div>';
  var cx=size/2, cy=size/2, r=size/2-6;
  var palette=['#15366b','#e8821e','#1b7a39','#f2a829','#cf2e2e','#7b3f9b','#0f7a8a'];
  var acc=0, segs='', legend='';
  data.forEach(function(d,i){
    var start=acc/total*2*Math.PI; acc+=d.v; var end=acc/total*2*Math.PI;
    var x1=cx+r*Math.sin(start), y1=cy-r*Math.cos(start), x2=cx+r*Math.sin(end), y2=cy-r*Math.cos(end);
    var large = (end-start) > Math.PI ? 1 : 0;
    var col=palette[i%palette.length];
    segs += '<path d="M '+cx+' '+cy+' L '+x1+' '+y1+' A '+r+' '+r+' 0 '+large+' 1 '+x2+' '+y2+' Z" fill="'+col+'" stroke="#fff" stroke-width="2"/>';
    var pct = Math.round(d.v/total*100);
    legend += '<div style="display:flex;align-items:center;gap:6px;font-size:12px;margin-bottom:3px"><span style="width:10px;height:10px;border-radius:2px;background:'+col+'"></span><span>'+esc(d.l)+' — <strong>'+d.v+'</strong> ('+pct+'%)</span></div>';
  });
  return '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><svg viewBox="0 0 '+size+' '+size+'" width="140" height="140">'+segs+'</svg><div style="flex:1;min-width:120px">'+legend+'</div></div>';
}
function renderCharts(){
  var elB = document.getElementById('chartCotis'), elP = document.getElementById('chartPays');
  if(elB){
    var months = []; var now = new Date();
    for(var i=5;i>=0;i--){
      var d = new Date(now.getFullYear(), now.getMonth()-i, 1);
      var key = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
      var label = ['janv','févr','mars','avr','mai','juin','juil','août','sept','oct','nov','déc'][d.getMonth()];
      var sum = (state.cotis||[]).filter(function(c){ var cd=new Date(c.date); return cd.getFullYear()===d.getFullYear() && cd.getMonth()===d.getMonth() && c.statut==='Confirmée'; }).reduce(function(s,c){ return s + (+c.montant||0); }, 0);
      months.push({l:label, v:sum, key:key});
    }
    elB.innerHTML = svgBars(months, 360, 160, '#e8821e');
  }
  if(elP){
    var counts = {};
    (state.membres||[]).forEach(function(m){ var k=(m.pays||'—').trim()||'—'; counts[k]=(counts[k]||0)+1; });
    var arr = Object.keys(counts).map(function(k){ return {l:k, v:counts[k]}; }).sort(function(a,b){ return b.v-a.v; }).slice(0,7);
    elP.innerHTML = svgPie(arr, 140);
  }
}

/* ==================== A3 : carte d'adhérent PDF ==================== */
/* RECAS_LOGO_PDF : voir js/recas-logo-pdf.js (chargé avec jsPDF) */
function carteAdherentPDF(num){
  var m = (state.membres||[]).find(function(x){ return x.num===num; });
  if(!m){ toast('Adhérent introuvable'); return; }
  chargerJsPDF(function(){
    try{
      var jsPDF = window.jspdf.jsPDF;
      // Carte format CR80 (carte bancaire) : 85.6 × 54 mm, paysage. 2 pages = recto + verso.
      var doc = new jsPDF({unit:'mm', format:[85.6, 54], orientation:'landscape'});
      var bleu=[21,54,107], orange=[232,130,30], vert=[27,122,57], creme=[244,240,230];

      // ---------- RECTO : infos de l'adhérent ----------
      doc.setFillColor(creme[0],creme[1],creme[2]); doc.rect(0,0,85.6,54,'F');
      // bandeau bleu en haut
      doc.setFillColor(bleu[0],bleu[1],bleu[2]); doc.rect(0,0,85.6,12,'F');
      doc.setFillColor(orange[0],orange[1],orange[2]); doc.rect(0,12,85.6,1.2,'F');
      doc.setFillColor(vert[0],vert[1],vert[2]); doc.rect(0,52.8,85.6,1.2,'F');
      // petit logo en haut à droite du bandeau
      try{ doc.addImage(RECAS_LOGO_PDF, 'PNG', 73, 1.5, 10, 10); }catch(e){}
      // titres du bandeau
      doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(11);
      doc.text('RECAS', 4, 7.5);
      doc.setFont('helvetica','normal'); doc.setFontSize(6.2);
      doc.text("Africaine et de la Diaspora · Province de Tolede", 4, 10.5);
      // bandeau "CARTE D'ADHERENT"
      doc.setFillColor(255,255,255); doc.setDrawColor(orange[0],orange[1],orange[2]); doc.setLineWidth(0.3);
      doc.roundedRect(4, 15.5, 32, 4.5, 1, 1, 'FD');
      doc.setTextColor(bleu[0],bleu[1],bleu[2]); doc.setFont('helvetica','bold'); doc.setFontSize(6.5);
      doc.text("CARTE D'ADHERENT", 20, 18.5, {align:'center'});
      // nom
      doc.setTextColor(bleu[0],bleu[1],bleu[2]); doc.setFont('helvetica','bold'); doc.setFontSize(11);
      doc.text(((m.prenom||'')+' '+(m.nom||'')).trim() || '—', 4, 26);
      // infos
      doc.setTextColor(60,60,60); doc.setFont('helvetica','normal'); doc.setFontSize(7.5);
      doc.text("N° d'adherent : ", 4, 32); doc.setFont('helvetica','bold'); doc.text(m.num||'—', 22, 32);
      doc.setFont('helvetica','normal'); doc.text("Adhesion : ", 4, 37); doc.setFont('helvetica','bold'); doc.text(m.date ? new Date(m.date).toLocaleDateString('fr-FR') : '—', 22, 37);
      doc.setFont('helvetica','normal'); doc.text("Ville : ", 4, 42); doc.setFont('helvetica','bold');
      var ville = (m.ville||'—') + (m.pays?(' · '+m.pays):''); doc.text(ville, 22, 42);
      // statut à jour
      var j = (typeof aJour==='function') ? aJour(m.num) : false;
      var sx=58, sy=24, sw=24, sh=13;
      var col = j ? vert : [207,46,46];
      doc.setFillColor(col[0],col[1],col[2]);
      doc.roundedRect(sx, sy, sw, sh, 2, 2, 'F');
      doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(8.5);
      doc.text(j ? 'A JOUR' : 'EN RETARD', sx + sw/2, sy + 8, {align:'center'});
      // pied
      doc.setTextColor(120,120,120); doc.setFont('helvetica','normal'); doc.setFontSize(5.8);
      doc.text('Unite · Entraide · Accompagnement', 4, 49);
      doc.text('recas-diaspora.vercel.app', 82, 49, {align:'right'});

      // ---------- VERSO : grand logo + devise ----------
      doc.addPage([85.6, 54], 'landscape');
      doc.setFillColor(creme[0],creme[1],creme[2]); doc.rect(0,0,85.6,54,'F');
      // bandes décoratives haut/bas
      doc.setFillColor(bleu[0],bleu[1],bleu[2]); doc.rect(0,0,85.6,3.5,'F');
      doc.setFillColor(orange[0],orange[1],orange[2]); doc.rect(0,3.5,85.6,0.8,'F');
      doc.setFillColor(vert[0],vert[1],vert[2]); doc.rect(0,49.7,85.6,0.8,'F');
      doc.setFillColor(bleu[0],bleu[1],bleu[2]); doc.rect(0,50.5,85.6,3.5,'F');
      // grand logo centré
      try{ doc.addImage(RECAS_LOGO_PDF, 'PNG', 30.8, 6.5, 24, 24); }catch(e){}
      // nom de l'association
      doc.setTextColor(bleu[0],bleu[1],bleu[2]); doc.setFont('helvetica','bold'); doc.setFontSize(8);
      doc.text('Association Africaine et de la Diaspora', 42.8, 34, {align:'center'});
      doc.setFont('helvetica','normal'); doc.setFontSize(7);
      doc.text('Residente en Espagne · Province de Tolede', 42.8, 37.5, {align:'center'});
      // devise
      doc.setFillColor(vert[0],vert[1],vert[2]);
      doc.roundedRect(14, 40, 57.6, 5.5, 2, 2, 'F');
      doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(7);
      doc.text('UNITE  ·  ENTRAIDE  ·  ACCOMPAGNEMENT', 42.8, 43.6, {align:'center'});
      // mention bas
      doc.setTextColor(120,120,120); doc.setFont('helvetica','normal'); doc.setFontSize(5.5);
      doc.text('Cette carte atteste de la qualite de membre de RECAS. recas-diaspora.vercel.app', 42.8, 48.6, {align:'center'});

      // QR code de vérification (verso)
      if(window.RM && RM.qrPng){
        RM.qrPng(RM.qrUrl(m.num), 300).then(function(png){
          try{ doc.addImage(png,'PNG',66.5,7,15,15); doc.setTextColor(90,90,90); doc.setFont('helvetica','normal'); doc.setFontSize(4.2); doc.text('Scanner pour verifier',74,24,{align:'center'}); }catch(e){}
          doc.save('Carte-RECAS-' + (m.num||'membre') + '.pdf'); toast('🪪 Carte (recto/verso + QR) générée');
        }).catch(function(){ doc.save('Carte-RECAS-' + (m.num||'membre') + '.pdf'); toast('🪪 Carte générée'); });
        return;
      }
      doc.save('Carte-RECAS-' + (m.num||'membre') + '.pdf');
      toast('🪪 Carte (recto/verso) générée');
    }catch(e){ toast('⚠️ Erreur carte : ' + e.message); }
  });
}

/* ==================== UPLOAD PHOTOS (ancien code — remplacé par recas-media.js / Supabase Storage) ==================== */
function recasStorage(){ return null; }   // les fichiers passent par js/recas-media.js (Supabase Storage)
function uploadPhotosAlbum(albumId, files){ return window.envoyerMedias ? envoyerMedias(albumId, files, 'image') : toast('⚠️ Stockage non disponible'); }
function suppImage(albumId, itemId){
  var alb = (state.albums||[]).find(function(a){ return a.id===albumId; }); if(!alb) return;
  var it = (alb.items||[]).find(function(x){ return x.id===itemId; });
  if(!it) return;
  if(!confirm('Supprimer cette photo ?')) return;
  if(it.path){
    var st = recasStorage();
    if(st){ st.ref(it.path).delete().catch(function(){ /* déjà supprimée, on continue */ }); }
  }
  alb.items = alb.items.filter(function(x){ return x.id!==itemId; });
  save(); toast('Photo supprimée'); renderAll();
}
/* Glisser-déposer sur la zone d'upload d'un album */
function dropPhotos(ev, albumId){
  ev.preventDefault(); ev.stopPropagation();
  ev.currentTarget.classList.remove('drag');
  var dt = ev.dataTransfer; if(!dt) return;
  uploadPhotosAlbum(albumId, dt.files);
}
function dragOver(ev){ ev.preventDefault(); ev.stopPropagation(); ev.currentTarget.classList.add('drag'); }
function dragLeave(ev){ ev.preventDefault(); ev.stopPropagation(); ev.currentTarget.classList.remove('drag'); }

function renderAll(){
  renderAccueil(); renderAssociation(); renderCotisationPage(); renderMembres();
  renderProcedure(); renderTransparence(); renderAnnonces(); renderEvt(); renderContact(); renderMedias();
  if(state.auth.logged) renderAdmin();
  infObserve();
}

/* ==================== ACTIONS PUBLIQUES ==================== */
function soumettreAdhesion(){
  if(!document.getElementById('adhCharte').checked){ toast('⚠️ Merci d\'accepter les statuts'); return; }
  const num='RECAS-'+new Date().getFullYear()+'-'+String(state.membres.length+1).padStart(5,'0');
  const m={ num, date:Date.now(), nom:val('adhNom'), prenom:val('adhPrenom'), tel:val('adhTel'),
    email:val('adhEmail'), ddn:val('adhDDN'), pays:val('adhPays'), ville:val('adhVille'), adr:val('adhAdr') };
  if(!m.nom||!m.prenom||!m.tel||!m.pays){ toast('⚠️ Champs obligatoires manquants'); return; }
  state.membres.push(m); save();
  modal(`<div style="text-align:center"><div class="logo-img" style="width:64px;height:64px;border-radius:50%;margin:0 auto 6px"></div></div>
    <h3 style="text-align:center">🎉 Bienvenue dans RECAS</h3>
    <p>Votre adhésion est enregistrée. Voici votre numéro de membre :</p>
    <div class="center" style="font-family:var(--display);font-size:30px;font-weight:700;color:var(--vert-d);background:#f1faf3;padding:16px;border-radius:12px;border:2px dashed var(--vert);margin:14px 0">${num}</div>
    <p>Le bureau vous contactera pour la suite : conservez bien votre numéro de membre.</p>
    <div class="row"><button class="btn" onclick="fermerModal()">Fermer</button></div>`);
  document.getElementById('frmAdh').reset(); renderAll();
}


function envoyerContact(){
  var p={nom:val('ctNom'),mail:val('ctMail'),txt:val('ctMsg')};
  if(!(p.txt||'').trim()){ toast('⚠️ Écrivez votre message'); return; }
  if(!window.RECAS_submit){ toast('⚠️ Envoi indisponible (connexion à la base manquante)'); return; }
  window.RECAS_submit('msg',p).then(function(){
    toast('✓ Message envoyé. Le bureau vous répondra.');
    document.querySelector('#page-contact form').reset();
  }).catch(function(e){ toast('⚠️ Message non envoyé : '+((e&&e.message)||'erreur')); });
}

async function partager(){
  const data={title:'RECAS — Solidarité africaine de Tolède',text:'Rejoignez RECAS : unité, dignité, solidarité pour la communauté africaine de Tolède.',url:location.href};
  if(navigator.share){ try{await navigator.share(data); return;}catch(e){} }
  modal(`<h3>📤 Partager RECAS</h3><div class="row" style="gap:8px;flex-wrap:wrap">
    <a class="btn" target="_blank" href="https://wa.me/?text=${encodeURIComponent(data.text+' '+data.url)}">WhatsApp</a>
    <a class="btn" target="_blank" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(data.url)}">Facebook</a>
    <a class="btn" target="_blank" href="mailto:?subject=RECAS&body=${encodeURIComponent(data.text+' '+data.url)}">Email</a></div>`);
}

/* ==================== ADMIN ==================== */
function loginAdmin(){   // la vraie connexion est dans supabase-config.js (Supabase Auth)
  const e=document.getElementById('admErr'); e.style.display='block'; e.textContent='Connexion indisponible : vérifiez votre réseau et rechargez la page.';
}
function logoutAdmin(){ state.auth.logged=false; save(); document.getElementById('adminLogin').style.display='block'; document.getElementById('adminDash').style.display='none'; }
function showDash(){
  document.getElementById('adminLogin').style.display='none';
  document.getElementById('adminDash').style.display='block';
  document.getElementById('cfgTitre').value=state.cfg.titre||'';
  document.getElementById('cfgLead').value=state.cfg.lead||'';
  document.getElementById('cfgMission').value=state.cfg.mission||'';
  document.getElementById('cfgProc').value=state.cfg.proc||'';
  document.getElementById('pTiers').value=(state.cfg.tiers||[]).join(',');
  document.getElementById('pModele').value=state.cfg.modele||'annuelle';
  document.getElementById('pBizum').value=state.cfg.bizum||'';
  document.getElementById('pIban').value=state.cfg.iban||'';
  document.getElementById('pTel').value=state.cfg.tel||'';
  document.getElementById('pMail').value=state.cfg.mail||'';
  document.getElementById('pAdr').value=state.cfg.adresse||'';
  document.getElementById('pUser').value=state.auth.user||'';
  document.getElementById('soldeInit').value=state.cfg.soldeInit||0;
  document.getElementById('appelActif').checked=!!(state.cfg.appel&&state.cfg.appel.actif);
  document.getElementById('appelMsg').value=(state.cfg.appel&&state.cfg.appel.msg)||'';
  renderAdmin();
}
document.querySelectorAll('.admin-side button').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('.admin-side button').forEach(x=>x.classList.remove('active')); b.classList.add('active');
  const k=b.dataset.adm;
  document.querySelectorAll('.admin-pane').forEach(p=>p.style.display=p.dataset.pane===k?'block':'none');
});

function renderAdmin(){
  renderAdminMedias(); renderCharts();
  if(window.RDB_renderAdminTables) RDB_renderAdminTables();
  // rapatriements
  document.getElementById('aRapList').innerHTML=(infList('arap',state.rapatriements).map(r=>`
    <div style="padding:10px;border:1px solid var(--line);border-radius:10px;margin-bottom:8px;display:flex;gap:10px;align-items:center">
    <div style="flex:1"><strong>${esc(r.membre||'—')}</strong> · ${esc(r.pays||'')}<br><span class="muted" style="font-size:12px">${fmtDate(r.date)} — ${eur(r.montant)}</span></div>
    <button class="btn sm warn" onclick="suppRap('${r.id}')">🗑️</button></div>`).join('')||'<p class="muted">Aucun rapatriement enregistré.</p>')+infMore('arap',state.rapatriements.length,false);
  // annonces
  document.getElementById('aAnList').innerHTML=(infList('aann',state.annonces).map(a=>`
    <div style="padding:10px;border:1px solid var(--line);border-radius:10px;margin-bottom:8px"><span class="tag v">${esc(a.type)}</span> <strong>${esc(a.titre)}</strong>
    <div class="muted" style="font-size:12px">${fmtDate(a.date)}${a.video?' · 🎬 vidéo':''}</div><button class="btn sm warn" onclick="suppAnnonce('${a.id}')" style="margin-top:6px">🗑️</button></div>`).join('')||'<p class="muted">Aucune annonce.</p>')+infMore('aann',state.annonces.length,false);
  // evt
  document.getElementById('aEvtList').innerHTML=(infList('aevt',state.evt).map(e=>`
    <div style="padding:10px;border:1px solid var(--line);border-radius:10px;margin-bottom:8px"><span class="tag j">${esc(e.type||'')}</span> <strong>${esc(e.titre)}</strong>
    <div class="muted" style="font-size:12px">${fmtDT(e.date)} · ${esc(e.lieu||'')}${e.video?' · 🎬 vidéo':''}</div><button class="btn sm warn" onclick="suppEvt('${e.id}')" style="margin-top:6px">🗑️</button></div>`).join('')||'<p class="muted">Aucun événement.</p>')+infMore('aevt',state.evt.length,false);
  // bureau
  document.getElementById('aBureauList').innerHTML=infList('abur',state.bureau).map(m=>`
    <div style="display:flex;gap:10px;align-items:center;padding:10px;border:1px solid var(--line);border-radius:10px;margin-bottom:8px">
    <div class="avatar" style="width:44px;height:44px;font-size:15px">${initials(m.nom)}</div>
    <div style="flex:1"><strong>${esc(m.nom)}</strong> — ${esc(m.fonc)}<br><span class="muted" style="font-size:12px">${esc(m.tel||'')} ${esc(m.lieu||'')}</span></div>
    <button class="btn sm alt" onclick="editBureau('${m.id}')">✏️</button><button class="btn sm warn" onclick="suppBureau('${m.id}')">🗑️</button></div>`).join('')+infMore('abur',state.bureau.length,false);
}

/* CRUD admin */
/* ==================== REÇU PDF (jsPDF chargé à la demande) ==================== */
function chargerJsPDF(cb){
  if(window.jspdf && window.jspdf.jsPDF){ cb(); return; }
  toast('Préparation du reçu…');
  // logo d'abord (facultatif), puis jsPDF : les deux fichiers sont hébergés sur le site
  if(!window.RECAS_LOGO_PDF && !window.__logoTry){
    window.__logoTry=1; const g=document.createElement('script'); g.src='js/recas-logo-pdf.js';
    g.onload=g.onerror=function(){ chargerJsPDF(cb); }; document.head.appendChild(g); return;
  }
  const s=document.createElement('script');
  s.src='vendor/jspdf-2.5.1.min.js';
  s.onload=function(){ cb(); };
  s.onerror=function(){ toast('⚠️ Générateur PDF indisponible (vérifiez la connexion).'); };
  document.head.appendChild(s);
}
function recuCotisationPDF(id){
  const c=state.cotis.find(x=>x.id===id); if(!c){ toast('Cotisation introuvable'); return; }
  chargerJsPDF(function(){
    try{
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({unit:'mm', format:'a4'});
      const bleu=[21,54,107], orange=[232,130,30], vert=[27,122,57];
      const an = new Date(c.date).getFullYear();
      const ref = 'REC-'+an+'-'+String(id).replace(/\D/g,'').slice(-6);
      // bandeau
      doc.setFillColor(bleu[0],bleu[1],bleu[2]); doc.rect(0,0,210,32,'F');
      doc.setTextColor(255,255,255);
      doc.setFont('helvetica','bold'); doc.setFontSize(20); doc.text('RECAS', 16, 15);
      doc.setFont('helvetica','normal'); doc.setFontSize(9);
      doc.text('Association Africaine et de la Diaspora Residente en Espagne', 16, 21);
      doc.text('Province de Tolede  ·  Unite · Entraide · Accompagnement', 16, 26);
      // titre
      doc.setTextColor(bleu[0],bleu[1],bleu[2]); doc.setFont('helvetica','bold'); doc.setFontSize(16);
      doc.text('Recu de cotisation', 16, 48);
      doc.setDrawColor(orange[0],orange[1],orange[2]); doc.setLineWidth(1); doc.line(16,51,62,51);
      doc.setTextColor(90,90,90); doc.setFont('helvetica','normal'); doc.setFontSize(10);
      doc.text('Recu n°  : '+ref, 130, 44);
      doc.text('Date     : '+new Date(c.date).toLocaleDateString('fr-FR'), 130, 50);
      // bloc détails
      doc.setDrawColor(220,215,200); doc.setFillColor(250,248,242);
      doc.roundedRect(16,60,178,58,3,3,'FD');
      const rows=[
        ['Membre', c.nom||'—'],
        ["N° d'adherent", c.num||'—'],
        ['Montant regle', (Number(c.montant)||0)+' EUR'],
        ['Moyen de paiement', c.moyen||'—'],
        ['Statut', c.statut||'—'],
        ['Periode', 'Cotisation annuelle '+an]
      ];
      let y=72;
      rows.forEach(function(r){
        doc.setTextColor(40,40,40); doc.setFont('helvetica','bold'); doc.setFontSize(11); doc.text(r[0]+' :', 24, y);
        doc.setFont('helvetica','normal'); doc.text(String(r[1]), 86, y);
        y+=8;
      });
      // mentions
      doc.setTextColor(90,90,90); doc.setFontSize(9);
      doc.text("Ce recu atteste du versement de la cotisation annuelle a l'association RECAS.", 16, 130);
      doc.text('Merci pour votre solidarite.  Unite · Entraide · Accompagnement.', 16, 136);
      // pied
      doc.setDrawColor(vert[0],vert[1],vert[2]); doc.setLineWidth(0.6); doc.line(16,150,194,150);
      doc.setFontSize(8); doc.setTextColor(120,120,120);
      doc.text('RECAS — Province de Tolede, Espagne', 16, 156);
      doc.text('Document genere le '+new Date().toLocaleDateString('fr-FR'), 16, 161);
      doc.save('Recu-RECAS-'+(c.num||'membre')+'-'+ref+'.pdf');
      toast('📄 Reçu PDF généré');
    }catch(e){ toast('⚠️ Erreur reçu : '+e.message); }
  });
}

function confirmerCotis(id){
  const c=state.cotis.find(x=>x.id===id); if(!c) return;
  c.statut='Confirmée'; c.date=Date.now();
  // lier au membre par numéro, ou tenter par nom
  if(!c.num){ const m=state.membres.find(m=>((m.prenom||'')+' '+m.nom).toLowerCase().trim()===c.nom.toLowerCase().trim()); if(m) c.num=m.num; }
  save(); toast('✓ Cotisation confirmée — membre à jour'); renderAll();
  recuCotisationPDF(id);   // reçu PDF automatique à la confirmation
}
function suppCotis(id){ if(!confirm('Supprimer cette cotisation ?'))return; state.cotis=state.cotis.filter(x=>x.id!==id); save(); renderAll(); }
function suppMembre(num){
  const m=state.membres.find(x=>x.num===num); if(!m) return;
  if(!confirm('Supprimer l\'adhérent '+num+' ('+((m.prenom||'')+' '+m.nom).trim()+') ?')) return;
  if(!confirm('⚠️ Confirmation définitive et irréversible : supprimer cet adhérent ?')) return;
  state.membres=state.membres.filter(x=>x.num!==num); save(); toast('Adhérent supprimé'); renderAll();
}
function editMembre(num){
  const m=state.membres.find(x=>x.num===num); if(!m) return;
  modal(`<h3>Modifier l'adhérent</h3><p class="muted" style="font-size:13px">${esc(m.num)} — ${esc((m.prenom||'')+' '+m.nom)}</p>
    <div><label>Téléphone</label><input type="text" id="edTel" value="${esc(m.tel||'')}"/></div>
    <div style="margin-top:8px"><label>Ville</label><input type="text" id="edVille" value="${esc(m.ville||'')}"/></div>
    <div style="margin-top:8px"><label>Pays</label><input type="text" id="edPays" value="${esc(m.pays||'')}"/></div>
    <div class="row" style="margin-top:14px"><button class="btn" onclick="sauverMembre('${num}')">Enregistrer</button> <button class="btn alt" onclick="fermerModal()">Annuler</button></div>`);
}
function sauverMembre(num){
  const m=state.membres.find(x=>x.num===num); if(!m) return;
  m.tel=(val('edTel')||'').trim(); m.ville=(val('edVille')||'').trim(); m.pays=(val('edPays')||'').trim();
  save(); fermerModal(); toast('✓ Adhérent modifié'); renderAll();
}
function mcAuto(){
  const num=(val('mcNum')||'').trim(); const m=state.membres.find(x=>x.num===num);
  const e=document.getElementById('mcNom'); if(e) e.value = m ? ((m.prenom||'')+' '+m.nom).trim() : '';
}
function enregistrerCotis(){
  const num=(val('mcNum')||'').trim(); const m=state.membres.find(x=>x.num===num);
  const nom = m ? ((m.prenom||'')+' '+m.nom).trim() : '';
  const montant=+val('mcMontant')||0;
  if(!num||!montant){ toast('⚠️ N° d\'adhérent et montant requis'); return; }
  if(!m && !confirm('Aucun adhérent ne correspond à ce numéro. Enregistrer quand même ?')) return;
  state.cotis.push({ id:'c'+Date.now(), date:Date.now(), nom, num, montant, moyen:val('mcMoyen'), periode:val('mcPeriode'), statut:'Confirmée' });
  ['mcNum','mcNom','mcMontant'].forEach(id=>{const e=document.getElementById(id); if(e) e.value='';});
  save(); toast('✓ Cotisation enregistrée — membre à jour'); renderAll();
}
function editCotis(id){
  const c=state.cotis.find(x=>x.id===id); if(!c) return;
  const v=prompt('Nouveau montant (€) pour '+(c.nom||'cette cotisation')+' :', c.montant);
  if(v===null) return; const n=parseFloat(v);
  if(isNaN(n)||n<0){ toast('Montant invalide'); return; }
  c.montant=n; save(); toast('✓ Montant modifié'); renderAll();
}
function ajouterRapatriement(){
  const r={id:'r'+Date.now(),membre:val('rMembre'),pays:val('rPays'),date:val('rDate')||new Date().toISOString().slice(0,10),montant:+val('rMontant')||0};
  if(!r.membre){ toast('⚠️ Indiquez le membre'); return; }
  state.rapatriements.push(r); save(); toast('✓ Rapatriement enregistré');
  ['rMembre','rPays','rDate','rMontant'].forEach(k=>document.getElementById(k).value=''); renderAll();
}
function suppRap(id){ if(!confirm('Supprimer ?'))return; state.rapatriements=state.rapatriements.filter(r=>r.id!==id); save(); renderAll(); }
function saveSolde(){ state.cfg.soldeInit=+val('soldeInit')||0; save(); toast('✓ Solde enregistré'); renderAll(); }
function saveAppel(){ state.cfg.appel={actif:document.getElementById('appelActif').checked,msg:val('appelMsg')}; save(); toast('✓ Appel mis à jour'); renderAll(); }
function publierAnnonce(){
  const a={id:'an'+Date.now(),date:Date.now(),titre:val('anTitre'),type:val('anType'),txt:val('anTxt')};
  if(!a.titre||!a.txt){ toast('⚠️ Titre et texte requis'); return; }
  if(window.vidOccupe&&vidOccupe('an')){ toast('⏳ Envoi de la vidéo en cours… patientez'); return; }
  const va=window.vidPrendre&&vidPrendre('an'); if(va) a.video=va;
  state.annonces.push(a); if(window.vidReinit) vidReinit('an'); save(); toast('✓ Annonce publiée');
  ['anTitre','anTxt'].forEach(k=>document.getElementById(k).value=''); renderAll();
}
function suppAnnonce(id){ if(!confirm('Supprimer ?'))return; const o=state.annonces.find(a=>a.id===id); if(o&&o.video&&window.vidSupprimerFichier) vidSupprimerFichier(o.video); state.annonces=state.annonces.filter(a=>a.id!==id); save(); renderAll(); }
function publierEvt(){
  const e={id:'e'+Date.now(),titre:val('eTitre'),date:val('eDate'),lieu:val('eLieu'),type:val('eType'),txt:val('eTxt')};
  if(!e.titre){ toast('⚠️ Titre requis'); return; }
  if(window.vidOccupe&&vidOccupe('ev')){ toast('⏳ Envoi de la vidéo en cours… patientez'); return; }
  const ve=window.vidPrendre&&vidPrendre('ev'); if(ve) e.video=ve;
  state.evt.push(e); if(window.vidReinit) vidReinit('ev'); save(); toast('✓ Événement publié');
  ['eTitre','eDate','eLieu','eTxt'].forEach(k=>document.getElementById(k).value=''); renderAll();
}
function suppEvt(id){ if(!confirm('Supprimer ?'))return; const o=state.evt.find(e=>e.id===id); if(o&&o.video&&window.vidSupprimerFichier) vidSupprimerFichier(o.video); state.evt=state.evt.filter(e=>e.id!==id); save(); renderAll(); }
let editBu=null;
function ajouterMembreBureau(){
  const m={id:editBu||('b'+Date.now()),nom:val('mNom'),fonc:val('mFonc'),tel:val('mTel'),lieu:val('mLieu')};
  if(!m.nom||!m.fonc){ toast('⚠️ Nom et fonction requis'); return; }
  if(editBu){ const i=state.bureau.findIndex(x=>x.id===editBu); if(i>=0) state.bureau[i]=m; editBu=null; } else state.bureau.push(m);
  save(); toast('✓ Bureau mis à jour'); ['mNom','mFonc','mTel','mLieu'].forEach(k=>document.getElementById(k).value=''); renderAll();
}
function editBureau(id){ const m=state.bureau.find(x=>x.id===id); if(!m)return; editBu=id;
  document.getElementById('mNom').value=m.nom; document.getElementById('mFonc').value=m.fonc; document.getElementById('mTel').value=m.tel||''; document.getElementById('mLieu').value=m.lieu||''; toast('✏️ Édition'); }
function suppBureau(id){ if(!confirm('Supprimer ?'))return; state.bureau=state.bureau.filter(x=>x.id!==id); save(); renderAll(); }
function saveContenu(){ state.cfg.titre=val('cfgTitre'); state.cfg.lead=val('cfgLead'); state.cfg.mission=val('cfgMission'); state.cfg.proc=document.getElementById('cfgProc').value; save(); toast('✓ Textes enregistrés'); renderAll(); }
function saveParam(){
  state.cfg.tiers=val('pTiers').split(',').map(x=>+x.trim()).filter(x=>x>0);
  state.cfg.modele=val('pModele'); state.cfg.bizum=val('pBizum'); state.cfg.iban=val('pIban');
  state.cfg.tel=val('pTel'); state.cfg.mail=val('pMail'); state.cfg.adresse=val('pAdr');
  save(); toast('✓ Paramètres enregistrés'); renderAll();
}
function changerIdentifiants(){ toast('⚠️ Connexion à Supabase indisponible'); }   // remplacée par supabase-config.js

function exporterCSV(type){
  let rows=[];
  if(type==='membres') rows=[['N°','Prénom','Nom','Téléphone','Email','Pays','Ville','Statut'],...state.membres.map(m=>[m.num,m.prenom||'',m.nom,m.tel||'',m.email||'',m.pays||'',m.ville||'',aJour(m.num)?'À jour':'En retard'])];
  else if(type==='cotisations') rows=[['Date','Membre','N°','Montant','Moyen','Statut'],...state.cotis.map(c=>[new Date(c.date).toISOString(),c.nom,c.num||'',c.montant,c.moyen,c.statut])];
  const csv=rows.map(r=>r.map(c=>`"${String(c).replace(/"/g,'""')}"`).join(',')).join('\n');
  const blob=new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='RECAS-'+type+'-'+new Date().toISOString().slice(0,10)+'.csv'; a.click();
}
function exporterJSON(){ const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'}); const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='RECAS-backup-'+new Date().toISOString().slice(0,10)+'.json'; a.click(); }
function restaurerJSON(){ const f=document.getElementById('restoreFile').files[0]; if(!f){ toast('⚠️ Choisir un fichier'); return; } const r=new FileReader(); r.onload=()=>{ try{ state=JSON.parse(r.result); save(); toast('✓ Données restaurées'); renderAll(); showDash(); }catch(e){ toast('⚠️ Fichier invalide'); } }; r.readAsText(f); }
function resetAll(){ if(!confirm('⚠️ Effacer TOUTES les données ? Action irréversible.'))return; localStorage.removeItem(STORE_KEY); state=load(); save(); location.reload(); }

/* ==================== TRADUCTION (Google Translate) ==================== */
window.googleTranslateElementInit=function(){ if(typeof google==='undefined'||!google.translate) return; new google.translate.TranslateElement({pageLanguage:'fr',includedLanguages:'es,en,ar,fr',autoDisplay:false},'google_translate_element'); };
function setLang(lang){
  document.querySelectorAll('#langBar button').forEach(b=>b.classList.toggle('active',b.dataset.lang===lang));
  localStorage.setItem('recas_lang',lang);
  document.documentElement.dir=(lang==='ar')?'rtl':'ltr';
  document.cookie='googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
  document.cookie='googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain='+location.hostname+';';
  if(lang!=='fr'){ document.cookie='googtrans=/fr/'+lang+'; path=/'; document.cookie='googtrans=/fr/'+lang+'; path=/; domain='+location.hostname+';'; }
  setTimeout(()=>location.reload(),80);
}
(function restoreLang(){ const s=localStorage.getItem('recas_lang'); if(s&&s!=='fr'){ document.documentElement.dir=(s==='ar')?'rtl':'ltr'; document.querySelectorAll('#langBar button').forEach(b=>b.classList.toggle('active',b.dataset.lang===s)); } })();
(function loadGT(){ if(document.querySelector('script[src*="translate.google.com"]')) return; const s=document.createElement('script'); s.src='https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit'; s.async=true; document.head.appendChild(s); })();

/* ==================== PWA — INSTALLATION (tous appareils) ==================== */
window.addEventListener('beforeinstallprompt',e=>{ e.preventDefault(); window.__bip=e;
  const b=document.getElementById('installBanner'); if(b && !localStorage.getItem('recas_install_hide')) b.classList.add('show'); });
window.addEventListener('appinstalled',()=>{ window.__bip=null; const b=document.getElementById('installBanner'); if(b) b.classList.remove('show'); localStorage.setItem('recas_install_hide','1'); toast('✓ RECAS installée'); });
// l'invite a pu être captée très tôt (script du <head>) : on affiche la bannière
if(window.__bip && !localStorage.getItem('recas_install_hide')){ const b=document.getElementById('installBanner'); if(b) b.classList.add('show'); }

function guideOnglet(btn,os){
  document.querySelectorAll('#installGuide .guide-tabs button').forEach(x=>x.classList.remove('active')); btn.classList.add('active');
  const txt={
    android:"1. Touchez le menu <strong>⋮</strong> de Chrome.<br>2. Choisissez <strong>« Installer l'application »</strong> ou « Ajouter à l'écran d'accueil ».<br>3. Confirmez : l'icône RECAS apparaît sur votre écran.",
    iphone:"1. Ouvrez le site dans <strong>Safari</strong>.<br>2. Touchez le bouton <strong>Partager</strong> ⬆️.<br>3. Choisissez <strong>« Sur l'écran d'accueil »</strong>, puis Ajouter.",
    ordi:"1. Dans Chrome ou Edge, cliquez sur l'icône <strong>⊕ Installer</strong> dans la barre d'adresse.<br>2. Ou menu <strong>⋮ → Installer RECAS</strong>.<br>3. L'application s'ouvre dans sa propre fenêtre."
  }[os];
  document.getElementById('guideTxt').innerHTML=txt;
}
function estStandalone(){ return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone===true; }
function estIOS(){ return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1); }
function installerApp(){
  const b=document.getElementById('installBanner'); if(b) b.classList.remove('show'); localStorage.setItem('recas_install_hide','1');
  if(estStandalone()){ toast('✓ RECAS est déjà installée sur cet appareil'); return; }
  if(window.__bip){ window.__bip.prompt(); window.__bip.userChoice.finally(()=>{ window.__bip=null; }); return; }   // ⬅️ installation en UN CLIC (Android / ordinateur)
  // iPhone/iPad ou navigateur sans invite disponible → on affiche directement les bons gestes
  const def = estIOS() ? 'iphone' : (/android/i.test(navigator.userAgent) ? 'android' : 'ordi');
  const note = estIOS()
    ? `<p class="muted" style="font-size:12.5px;text-align:center;margin:-2px 0 12px">Sur iPhone/iPad, Apple n'autorise pas l'installation automatique. Voici les 3 gestes :</p>`
    : `<p class="muted" style="font-size:12.5px;text-align:center;margin:-2px 0 12px">Votre navigateur n'a pas encore proposé l'installation directe. Suivez ces 2 gestes — ou réessayez dans quelques secondes.</p>`;
  modal(`<div style="text-align:center"><div class="logo-img" style="width:72px;height:72px;border-radius:50%;margin:0 auto 8px"></div></div>
    <h3 style="text-align:center">Installer l'application RECAS</h3>
    ${note}
    <div id="installGuide">
      <div class="guide-tabs">
        <button data-os="android" onclick="guideOnglet(this,'android')">📱 Android</button>
        <button data-os="iphone" onclick="guideOnglet(this,'iphone')">🍎 iPhone / iPad</button>
        <button data-os="ordi" onclick="guideOnglet(this,'ordi')">💻 Ordinateur</button>
      </div>
      <div id="guideTxt" style="font-size:14px;line-height:1.9"></div>
    </div>
    <div style="margin-top:14px"><button class="btn alt" onclick="fermerModal()">Fermer</button></div>`);
  guideOnglet(document.querySelector('#installGuide .guide-tabs button[data-os="'+def+'"]'), def);
}
/* PWA : service worker réactivé. Il ne met en cache QUE les fichiers du site
   et ne touche jamais au trafic Supabase (le temps réel reste intact). */
if('serviceWorker' in navigator){ navigator.serviceWorker.register('sw.js').catch(function(){}); }

/* hooks filtres */
document.getElementById('memSearch').addEventListener('input',function(){ renderMembres(); });
document.getElementById('memFilter').addEventListener('change',function(){ renderMembres(); });

/* ==================== INIT ==================== */
function init(){
  document.getElementById('yr').textContent=new Date().getFullYear();
  renderAll();
  const h=location.hash.slice(1); if(h&&document.getElementById('page-'+h)) go(h);
}
/* ==================== VUE 2 : Membres à jour ==================== */
function filAjourChange(){ infShown.ajour = INF_BATCH; renderAll(); }
function renderAjour(){
  var tbody = document.querySelector('#ajourTable tbody'); if(!tbody) return;
  var fil = (val('filAjour')||'').toLowerCase().trim();
  var list = (state.membres||[]).filter(function(m){ return typeof aJour==='function' ? aJour(m.num) : false; });
  if(fil) list = list.filter(function(m){ return ((m.num||'')+' '+(m.prenom||'')+' '+(m.nom||'')+' '+(m.ville||'')+' '+(m.pays||'')+' '+(m.tel||'')).toLowerCase().includes(fil); });
  list.sort(function(a,b){ return ((a.nom||'')+' '+(a.prenom||'')).localeCompare((b.nom||'')+' '+(b.prenom||''),'fr',{sensitivity:'base'}); });
  var cnt = document.getElementById('ajourCount'); if(cnt) cnt.textContent = list.length + ' membre(s) à jour';
  var page = infList('ajour', list);
  tbody.innerHTML = (page.map(function(m){
    var lastCotis = (state.cotis||[]).filter(function(c){ return c.num===m.num && c.statut==='Confirmée'; }).sort(function(a,b){ return b.date-a.date; })[0];
    return '<tr><td><strong>'+esc(m.num)+'</strong></td>'
      +'<td>'+esc(((m.prenom||'')+' '+(m.nom||'')).trim())+'</td>'
      +'<td>'+esc(m.ville||'—')+(m.pays?' · '+esc(m.pays):'')+'</td>'
      +'<td>'+esc(m.tel||'—')+'</td>'
      +'<td>'+(lastCotis?fmtDate(lastCotis.date)+' · <strong>'+eur(lastCotis.montant)+'</strong>':'—')+'</td>'
      +'<td><button class="btn sm alt" onclick="carteAdherentPDF(\''+m.num+'\')" title="Carte">🪪</button> '
      +'<button class="btn sm alt" onclick="editMembre(\''+m.num+'\')">✏️</button></td></tr>';
  }).join('') || '<tr><td colspan="6" class="muted center">Aucun membre à jour</td></tr>')
   + infMore('ajour', list.length, true, 6);
}
function quickAuto(){
  var num=(val('quickNum')||'').trim(); var m=(state.membres||[]).find(function(x){return x.num===num;});
  var e=document.getElementById('quickNom'); if(e) e.value = m ? ((m.prenom||'')+' '+m.nom).trim() : '';
}
function marquerAjour(){
  var num=(val('quickNum')||'').trim(); var m=(state.membres||[]).find(function(x){return x.num===num;});
  if(!m){ toast('⚠️ Adhérent introuvable : ' + num); return; }
  var mont = +val('quickMont') || 30;
  state.cotis = state.cotis || [];
  state.cotis.push({ id:'c'+Date.now(), date:Date.now(), nom:((m.prenom||'')+' '+m.nom).trim(), num:m.num, montant:mont, moyen:'Manuel', periode:'Année', statut:'Confirmée' });
  var e1=document.getElementById('quickNum'); if(e1) e1.value=''; var e2=document.getElementById('quickNom'); if(e2) e2.value='';
  journal('Marqué à jour : ' + m.num + ' — ' + ((m.prenom||'')+' '+m.nom).trim() + ' (' + mont + ' €)');
  save(); toast('✓ ' + m.num + ' est à jour'); renderAll();
}

/* ==================== VUE 3 : Journal d'activité ==================== */
function journal(msg){
  state.logs = state.logs || [];
  state.logs.push({ id:'l'+Date.now()+'_'+Math.random().toString(36).slice(2,6), t:Date.now(), msg:String(msg) });
  if(state.logs.length > 500) state.logs = state.logs.slice(-500); // rolling window
}
function viderJournal(){
  if(!confirm('Vider tout le journal ? Cette action est irréversible.')) return;
  state.logs = []; save(); toast('Journal vidé'); renderAll();
}
function renderJournal(){
  var el = document.getElementById('journalList'); if(!el) return;
  var logs = (state.logs||[]).slice().reverse();
  var page = infList('log', logs);
  el.innerHTML = (page.map(function(l){
    var d = new Date(l.t);
    var quand = d.toLocaleDateString('fr-FR') + ' à ' + String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0');
    return '<div style="display:flex;gap:10px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;margin-bottom:6px;background:#fff">'
      +'<div style="font-family:var(--mono);font-size:11px;color:var(--muted);min-width:130px">'+quand+'</div>'
      +'<div style="flex:1;font-size:13px">'+esc(l.msg)+'</div></div>';
  }).join('') || '<p class="muted center">Aucune activité enregistrée pour l\'instant.</p>')
   + infMore('log', logs.length, false);
}

/* ==================== Journalisation automatique des actions ==================== */
(function wrapForJournal(){
  function W(name, describe){
    var orig = window[name]; if(typeof orig !== 'function') return;
    window[name] = function(){
      try { var m = describe.apply(null, arguments); if(m) journal(m); } catch(e){}
      return orig.apply(this, arguments);
    };
  }
  W('confirmerCotis', function(id){ var c=(state.cotis||[]).find(function(x){return x.id===id;}); return c?'Cotisation confirmée : '+(c.nom||'?')+' — '+eur(c.montant):null; });
  W('suppCotis',      function(id){ var c=(state.cotis||[]).find(function(x){return x.id===id;}); return c?'Cotisation supprimée : '+(c.nom||'?')+' — '+eur(c.montant):null; });
  W('suppMembre',     function(num){ var m=(state.membres||[]).find(function(x){return x.num===num;}); return m?'Adhérent supprimé : '+num+' — '+((m.prenom||'')+' '+m.nom).trim():null; });
  W('sauverMembre',   function(num){ return 'Adhérent modifié : '+num; });
  W('editCotis',      function(id){ var c=(state.cotis||[]).find(function(x){return x.id===id;}); return c?'Cotisation modifiée : '+(c.nom||'?'):null; });
  W('publierAnnonce', function(){ return 'Annonce publiée : '+(val('anTitre')||'(sans titre)'); });
  W('publierEvt',     function(){ return 'Événement publié : '+(val('evTitre')||'(sans titre)'); });
  W('addAlbum',       function(){ return 'Album créé : '+(val('albTitre')||''); });
  W('setRadio',       function(){ return 'Radio mise à jour : '+(val('rdType')||''); });
  W('changerIdentifiants', function(){ return 'Identifiants administrateur modifiés'; });
})();

/* Brancher les nouveaux rendus dans le cycle admin */
(function hookRenderAdmin(){
  var orig = window.renderAdmin;
  window.renderAdmin = function(){
    var r = orig ? orig.apply(this, arguments) : undefined;
    try { renderAjour(); } catch(e){}
    try { renderJournal(); } catch(e){}
    return r;
  };
})();

/* ==================== 1. RAPPELS DE COTISATION ==================== */

/* ==================== 2. SIGNALEMENT DE DÉCÈS (public) ==================== */
function envoyerSignalement(){
  var nom=(val('sgNom')||'').trim(), decl=(val('sgDecl')||'').trim(), tel=(val('sgTel')||'').trim();
  if(!nom || !decl || !tel){ toast('⚠️ Nom du défunt, votre nom et votre téléphone sont requis'); return; }
  if(!window.RECAS_submit){ toast('⚠️ Envoi indisponible (connexion à la base manquante)'); return; }
  var dem={ defunt:nom, num:(val('sgNum')||'').trim(), declarant:decl,
    lien:(val('sgLien')||'').trim(), tel:tel, pays:(val('sgPays')||'').trim(),
    info:(val('sgInfo')||'').trim() };
  window.RECAS_submit('demande',dem).then(function(){
  ['sgNom','sgNum','sgDecl','sgLien','sgTel','sgPays','sgInfo'].forEach(function(i){ var e=document.getElementById(i); if(e) e.value=''; });
  modal('<h3>🕊️ Signalement transmis</h3><p>Le bureau de RECAS a bien reçu votre message et vous contactera dans les plus brefs délais au <strong>'+esc(tel)+'</strong>.</p><p class="muted" style="font-size:13px">Nos condoléances les plus sincères. Vous n\'êtes pas seul.</p><button class="btn" onclick="fermerModal()">Fermer</button>');
  }).catch(function(e){ toast('⚠️ Signalement non envoyé : '+((e&&e.message)||'erreur')); });
}

/* ==================== 3. ESPACE MEMBRE (public) ==================== */
function ouvrirEspace(){
  var num=(val('espNum')||'').trim().toUpperCase();
  var m=(state.membres||[]).find(function(x){ return (x.num||'').toUpperCase()===num; });
  var el=document.getElementById('espaceContenu'); if(!el) return;
  if(!m){ el.innerHTML='<div class="card"><p class="muted">Aucun adhérent trouvé avec ce numéro. Vérifiez la saisie ou contactez le bureau.</p></div>'; return; }
  var j = (typeof aJour==='function') ? aJour(m.num) : false;
  var mesCotis = (state.cotis||[]).filter(function(c){ return c.num===m.num; }).sort(function(a,b){ return b.date-a.date; });
  el.innerHTML = '<div class="card" style="margin-top:14px">'
    +'<div class="member"><div class="avatar">'+initials(m.nom)+'</div>'
    +'<div><div style="font-family:var(--display);font-weight:600;font-size:20px;color:var(--bleu)">'+esc(((m.prenom||'')+' '+(m.nom||'')).trim())+'</div>'
    +'<div class="muted">'+esc(m.num)+' · membre depuis '+fmtDate(m.date)+'</div></div></div>'
    +'<hr class="s"/>'
    +'<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span class="pill '+(j?'ok':'late')+'" style="font-size:14px;padding:6px 14px">'+(j?'✓ Cotisation à jour':'⚠️ Cotisation en retard')+'</span>'
    +'<button class="btn sm gold" onclick="carteAdherentPDF(\''+m.num+'\')">🪪 Ma carte d\'adhérent</button>'
    +'<button class="btn sm alt" onclick="attestationPDF(\''+m.num+'\')">📄 Mon attestation</button></div>'
    +'<hr class="s"/><h4 style="margin:0 0 8px">Mes cotisations</h4>'
    +(mesCotis.length ? '<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Date</th><th>Montant</th><th>Moyen</th><th>Statut</th><th></th></tr></thead><tbody>'
      + mesCotis.map(function(c){ return '<tr><td>'+fmtDate(c.date)+'</td><td><strong>'+eur(c.montant)+'</strong></td><td>'+esc(c.moyen||'')+'</td>'
        +'<td><span class="pill '+(c.statut==='Confirmée'?'ok':'wait')+'">'+esc(c.statut)+'</span></td>'
        +'<td>'+(c.statut==='Confirmée'?'<button class="btn sm alt" onclick="recuCotisationPDF(\''+c.id+'\')">📄 Reçu</button>':'')+'</td></tr>'; }).join('')
      + '</tbody></table></div>'
      : '<p class="muted">Aucune cotisation enregistrée.</p>')
    +'</div>';
}

/* ==================== 4. ATTESTATION PDF ==================== */
function attestationPDF(num){
  var m=(state.membres||[]).find(function(x){return x.num===num;}); if(!m){ toast('Adhérent introuvable'); return; }
  chargerJsPDF(function(){
    try{
      var jsPDF=window.jspdf.jsPDF;
      var doc=new jsPDF({unit:'mm',format:'a4'});
      var bleu=[21,54,107], orange=[232,130,30], vert=[27,122,57];
      var j=(typeof aJour==='function')?aJour(m.num):false;
      // bandeau
      doc.setFillColor(bleu[0],bleu[1],bleu[2]); doc.rect(0,0,210,34,'F');
      try{ doc.addImage(RECAS_LOGO_PDF,'PNG',172,4,26,26); }catch(e){}
      doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(20); doc.text('RECAS',16,16);
      doc.setFont('helvetica','normal'); doc.setFontSize(8.5);
      doc.text('Association Africaine et de la Diaspora Residente en Espagne',16,22);
      doc.text('Province de Tolede · Unite · Entraide · Accompagnement',16,27);
      doc.setFillColor(orange[0],orange[1],orange[2]); doc.rect(0,34,210,1.5,'F');
      // titre
      doc.setTextColor(bleu[0],bleu[1],bleu[2]); doc.setFont('helvetica','bold'); doc.setFontSize(17);
      doc.text("ATTESTATION D'ADHESION",105,52,{align:'center'});
      doc.setDrawColor(orange[0],orange[1],orange[2]); doc.setLineWidth(0.8); doc.line(65,55,145,55);
      // corps
      doc.setTextColor(40,40,40); doc.setFont('helvetica','normal'); doc.setFontSize(11);
      var y=72;
      doc.text("Je soussigne, le President de l'association RECAS, atteste que :",20,y); y+=14;
      doc.setFont('helvetica','bold'); doc.setFontSize(14);
      doc.text(((m.prenom||'')+' '+(m.nom||'')).trim(),20,y); y+=10;
      doc.setFont('helvetica','normal'); doc.setFontSize(11);
      doc.text("Numero d'adherent : " + (m.num||'—'),20,y); y+=7;
      doc.text("Domicile : " + (m.ville||'—') + (m.pays?(' · '+m.pays):''),20,y); y+=7;
      doc.text("Membre depuis le : " + (m.date?new Date(m.date).toLocaleDateString('fr-FR'):'—'),20,y); y+=14;
      doc.text("est regulierement inscrit(e) en qualite de membre de l'association RECAS,",20,y); y+=7;
      doc.text("et que sa situation de cotisation est, a ce jour :",20,y); y+=12;
      // statut
      var col = j?vert:[207,46,46];
      doc.setFillColor(col[0],col[1],col[2]); doc.roundedRect(20,y-6,60,11,2,2,'F');
      doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(11);
      doc.text(j?'A JOUR':'EN RETARD',50,y+1.5,{align:'center'});
      y+=22;
      doc.setTextColor(40,40,40); doc.setFont('helvetica','normal'); doc.setFontSize(11);
      doc.text("Cette attestation est delivree a l'interesse(e) pour servir et valoir",20,y); y+=7;
      doc.text("ce que de droit.",20,y); y+=20;
      doc.text("Fait a Tolede, le " + new Date().toLocaleDateString('fr-FR'),20,y);
      // signature
      doc.setFont('helvetica','bold'); doc.text("Le President",150,y+18,{align:'center'});
      doc.setDrawColor(150,150,150); doc.setLineWidth(0.3); doc.line(122,y+30,178,y+30);
      doc.setFont('helvetica','normal'); doc.setFontSize(8); doc.setTextColor(120,120,120);
      doc.text("Signature et cachet",150,y+34,{align:'center'});
      // pied
      doc.setDrawColor(vert[0],vert[1],vert[2]); doc.setLineWidth(0.6); doc.line(16,275,194,275);
      doc.setFontSize(8); doc.setTextColor(120,120,120);
      doc.text('RECAS — Province de Tolede, Espagne · recas-diaspora.vercel.app',105,281,{align:'center'});
      doc.save('Attestation-RECAS-'+(m.num||'membre')+'.pdf');
      toast('📄 Attestation générée');
    }catch(e){ toast('⚠️ Erreur : '+e.message); }
  });
}

/* ==================== 5. REGISTRE DES PRÉSENCES ==================== */
function nouvelleSeance(){
  var t=(val('presTitre')||'').trim(); if(!t){ toast("Donnez un nom à la réunion"); return; }
  var d=val('presDate') || new Date().toISOString().slice(0,10);
  state.presences = state.presences || [];
  state.presences.push({ id:'s'+Date.now(), titre:t, date:d, presents:[] });
  var e=document.getElementById('presTitre'); if(e) e.value='';
  journal('Séance ouverte : '+t);
  save(); toast('Séance créée'); renderAll();
}
function togglePresent(sid, num){
  var s=(state.presences||[]).find(function(x){return x.id===sid;}); if(!s) return;
  s.presents = s.presents || [];
  var i = s.presents.indexOf(num);
  if(i>=0) s.presents.splice(i,1); else s.presents.push(num);
  save(); renderAll();
}
function suppSeance(id){ if(!confirm('Supprimer cette séance ?'))return; state.presences=(state.presences||[]).filter(function(x){return x.id!==id;}); save(); renderAll(); }
function renderPresences(){
  var el=document.getElementById('seancesList'); if(!el) return;
  var list=(state.presences||[]).slice().reverse();
  var scr={}; el.querySelectorAll('[data-sid]').forEach(function(b){ scr[b.dataset.sid]=b.scrollTop; });
  el.innerHTML = infList('pres',list).map(function(s){
    var memAll=(state.membres||[]).slice().sort(function(a,b){ return ((a.nom||'')+' '+(a.prenom||'')).localeCompare((b.nom||'')+' '+(b.prenom||''),'fr',{sensitivity:'base'}); });
    var mem=memAll, lignes = infList('pm'+s.id,memAll).map(function(m){
      var ok = (s.presents||[]).indexOf(m.num)>=0;
      return '<label style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;background:'+(ok?'#eaf6ee':'transparent')+';cursor:pointer">'
        +'<input type="checkbox" '+(ok?'checked':'')+' onchange="togglePresent(\''+s.id+'\',\''+m.num+'\')"/>'
        +'<span style="font-size:13px">'+esc(((m.prenom||'')+' '+(m.nom||'')).trim())+' <span class="muted">'+esc(m.num)+'</span></span></label>';
    }).join('');
    return '<div class="card" style="margin-bottom:12px">'
      +'<div class="row"><strong>'+esc(s.titre)+'</strong><span class="right">'
      +'<span class="pill ok">'+(s.presents||[]).length+' / '+mem.length+' présents</span> '
      +'<button class="btn sm alt" onclick="feuillePresencePDF(\''+s.id+'\')">📄 PDF</button> '
      +'<button class="btn sm warn" onclick="suppSeance(\''+s.id+'\')">🗑️</button></span></div>'
      +'<div class="muted" style="font-size:12px;margin-bottom:8px">'+esc(s.date)+'</div>'
      +'<div data-sid="'+s.id+'" style="max-height:260px;overflow-y:auto;border:1px solid var(--line);border-radius:8px;padding:6px">'+(lignes||'<p class="muted">Aucun membre</p>')+infMore('pm'+s.id,memAll.length,false)+'</div></div>';
  }).join('') + infMore('pres',list.length,false) || '<p class="muted center">Aucune séance. Créez-en une ci-dessus.</p>';
  el.querySelectorAll('[data-sid]').forEach(function(b){ if(scr[b.dataset.sid]) b.scrollTop=scr[b.dataset.sid]; });
}
function feuillePresencePDF(sid){
  var s=(state.presences||[]).find(function(x){return x.id===sid;}); if(!s) return;
  chargerJsPDF(function(){
    try{
      var jsPDF=window.jspdf.jsPDF; var doc=new jsPDF({unit:'mm',format:'a4'});
      var bleu=[21,54,107], orange=[232,130,30];
      doc.setFillColor(bleu[0],bleu[1],bleu[2]); doc.rect(0,0,210,26,'F');
      try{ doc.addImage(RECAS_LOGO_PDF,'PNG',178,2,22,22); }catch(e){}
      doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(16); doc.text('RECAS',14,13);
      doc.setFont('helvetica','normal'); doc.setFontSize(8); doc.text('Feuille de presence',14,19);
      doc.setFillColor(orange[0],orange[1],orange[2]); doc.rect(0,26,210,1.2,'F');
      doc.setTextColor(21,54,107); doc.setFont('helvetica','bold'); doc.setFontSize(13);
      doc.text(s.titre,14,40);
      doc.setTextColor(90,90,90); doc.setFont('helvetica','normal'); doc.setFontSize(10);
      doc.text('Date : '+s.date,14,47);
      var mem=(window.RDB?RDB.sheet():[]);
      doc.text('Presents : '+(s.presents||[]).length+' / '+mem.length,14,53);
      var y=64;
      doc.setFontSize(9); doc.setTextColor(40,40,40); doc.setFont('helvetica','bold');
      doc.text('N°',14,y); doc.text('Nom et prenom',36,y); doc.text('Present',120,y); doc.text('Signature',150,y);
      doc.setDrawColor(200,200,200); doc.line(14,y+2,196,y+2); y+=8;
      doc.setFont('helvetica','normal');
      mem.forEach(function(m){
        if(y>272){ doc.addPage(); y=24; }
        var ok=(s.presents||[]).indexOf(m.num)>=0;
        doc.text(String(m.num||'').replace('RECAS-',''),14,y);
        doc.text(((m.prenom||'')+' '+(m.nom||'')).trim().slice(0,40),36,y);
        doc.text(ok?'X':'',126,y);
        doc.setDrawColor(220,220,220); doc.line(150,y+1,192,y+1);
        y+=7.5;
      });
      doc.save('Presences-RECAS-'+s.date+'.pdf');
      toast('📄 Feuille de présence générée');
    }catch(e){ toast('⚠️ Erreur : '+e.message); }
  });
}

/* ==================== 6. COMPTABILITÉ ==================== */

/* Brancher tous les nouveaux rendus */
(function hookNouveaux(){
  var orig = window.renderAdmin;
  window.renderAdmin = function(){
    var r = orig ? orig.apply(this, arguments) : undefined;
    try{ renderPresences(); }catch(e){}
    return r;
  };
})();

/* ==================== RÉUNIONS ==================== */
function filRuChange(){ infShown.reu = INF_BATCH; renderAll(); }
function addReunion(){
  var t=(val('ruTitre')||'').trim(), d=val('ruDate');
  if(!t || !d){ toast('⚠️ Titre et date sont requis'); return; }
  state.reunions = state.reunions || [];
  state.reunions.push({
    id:'r'+Date.now(), titre:t, date:d, heure:val('ruHeure')||'',
    lieu:(val('ruLieu')||'').trim(), resp:(val('ruResp')||'').trim(),
    odj:(val('ruOdj')||'').trim(), statut:val('ruStatut')||'Planifiée', cree:Date.now()
  });
  ['ruTitre','ruLieu','ruResp','ruOdj'].forEach(function(i){ var e=document.getElementById(i); if(e) e.value=''; });
  journal('Réunion créée : '+t);
  save(); toast('🗓️ Réunion créée'); renderAll();
}
function listeReunions(){
  var f = (val('filRu')||'').toLowerCase().trim();
  var st = val('filRuStatut')||'';
  var tri = val('triRu')||'date_desc';
  var l = (state.reunions||[]).slice();
  if(f) l = l.filter(function(r){ return ((r.titre||'')+' '+(r.lieu||'')+' '+(r.resp||'')+' '+(r.odj||'')).toLowerCase().includes(f); });
  if(st) l = l.filter(function(r){ return r.statut===st; });
  if(tri==='titre') l.sort(function(a,b){ return (a.titre||'').localeCompare(b.titre||'','fr',{sensitivity:'base'}); });
  else if(tri==='date_asc') l.sort(function(a,b){ return (a.date||'').localeCompare(b.date||''); });
  else l.sort(function(a,b){ return (b.date||'').localeCompare(a.date||''); });
  return l;
}
function renderReunions(){
  var tb=document.querySelector('#ruTable tbody'); if(!tb) return;
  var l=listeReunions();
  var couleur={'Planifiée':'wait','En cours':'wait','Terminée':'ok','Annulée':'late'};
  tb.innerHTML = (infList('reu', l).map(function(r){
    var aRapport = (state.rapports||[]).some(function(x){ return x.reunionId===r.id; });
    return '<tr><td>'+esc(r.date)+'</td><td>'+esc(r.heure||'—')+'</td>'
      +'<td><strong>'+esc(r.titre)+'</strong>'+(aRapport?' <span class="pill ok" style="font-size:10px">CR</span>':'')+'</td>'
      +'<td>'+esc(r.lieu||'—')+'</td><td>'+esc(r.resp||'—')+'</td>'
      +'<td><span class="pill '+(couleur[r.statut]||'wait')+'">'+esc(r.statut)+'</span></td>'
      +'<td><button class="btn sm alt" onclick="voirReunion(\''+r.id+'\')" title="Voir">👁️</button> '
      +'<button class="btn sm alt" onclick="voirReunion(\''+r.id+'\')" title="Photos et vidéos">📸</button> '
      +'<button class="btn sm alt" onclick="editReunion(\''+r.id+'\')">✏️</button> '
      +'<button class="btn sm warn" onclick="suppReunion(\''+r.id+'\')">🗑️</button></td></tr>';
  }).join('') || '<tr><td colspan="7" class="muted center">Aucune réunion</td></tr>')
   + infMore('reu', l.length, true, 7);
  // liste déroulante pour les rapports
  var sel=document.getElementById('rpReunion');
  if(sel){
    var cur=sel.value;
    var opts=(state.reunions||[]).slice().sort(function(a,b){ return (b.date||'').localeCompare(a.date||''); });
    sel.innerHTML = opts.length ? opts.map(function(r){ return '<option value="'+r.id+'">'+esc(r.date+' — '+r.titre)+'</option>'; }).join('')
                                : '<option value="">Créez d\'abord une réunion</option>';
    if(cur) sel.value=cur;
  }
}
function reunionMedNb(id){
  var al=(state.albums||[]).find(function(a){return a.reunionId===id;}), n=al?(al.items||[]).length:0;
  return n?('✓ '+n+' photo(s)/vidéo(s) déjà publiée(s) dans Médias.'):'Aucune photo ni vidéo pour cette réunion.';
}
function reunionMedias(id,input){
  var files=Array.prototype.slice.call(input.files||[]); input.value=''; if(!files.length) return;
  if(typeof envoyerMedias!=='function'){ toast('⚠️ Module médias indisponible'); return; }
  var m=document.getElementById('ruMedMsg'); if(m) m.textContent='Envoi de '+files.length+' fichier(s)…';
  envoyerMedias('reu:'+id, files).then(function(){ var m2=document.getElementById('ruMedMsg'); if(m2) m2.textContent=reunionMedNb(id); journal('Médias ajoutés à la réunion'); });
}
function voirReunion(id){
  var r=(state.reunions||[]).find(function(x){return x.id===id;}); if(!r) return;
  var rap=(state.rapports||[]).filter(function(x){ return x.reunionId===id; });
  modal('<h3>'+esc(r.titre)+'</h3>'
    +'<p class="muted" style="font-size:13px">'+esc(r.date)+(r.heure?' à '+esc(r.heure):'')+(r.lieu?' · '+esc(r.lieu):'')+'</p>'
    +'<div><strong>Responsable :</strong> '+esc(r.resp||'—')+'</div>'
    +'<div style="margin-top:4px"><strong>Statut :</strong> '+esc(r.statut)+'</div>'
    +(r.odj?'<hr class="s"/><strong>Ordre du jour</strong><div style="white-space:pre-wrap;font-size:14px;margin-top:4px">'+esc(r.odj)+'</div>':'')
    +(rap.length?'<hr class="s"/><strong>Compte rendu</strong><div style="white-space:pre-wrap;font-size:14px;margin-top:4px">'+esc(rap[0].texte)+'</div>':'<hr class="s"/><p class="muted">Aucun compte rendu enregistré.</p>')
    +'<hr class="s"/><strong>📸 Photos &amp; vidéos de la réunion</strong>'
    +'<p class="muted" style="font-size:12px;margin:4px 0 8px">Publiées automatiquement dans la page Médias du site (album « Réunion — '+esc(r.titre)+' »).</p>'
    +'<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" onclick="document.getElementById(\'ruCamP\').click()">📷 Prendre une photo</button>'
    +'<button class="btn sm" onclick="document.getElementById(\'ruCamV\').click()">🎥 Filmer</button>'
    +'<button class="btn sm alt" onclick="document.getElementById(\'ruPick\').click()">📁 Choisir des photos / vidéos</button></div>'
    +'<input type="file" id="ruCamP" accept="image/*" capture="environment" style="display:none" onchange="reunionMedias(\''+id+'\',this)"/>'
    +'<input type="file" id="ruCamV" accept="video/*" capture="environment" style="display:none" onchange="reunionMedias(\''+id+'\',this)"/>'
    +'<input type="file" id="ruPick" accept="image/*,video/*" multiple style="display:none" onchange="reunionMedias(\''+id+'\',this)"/>'
    +'<div id="ruMedMsg" class="muted" style="font-size:13px;margin-top:6px">'+reunionMedNb(id)+'</div>'
    +'<div class="row" style="margin-top:14px"><button class="btn alt" onclick="fermerModal()">Fermer</button> <button class="btn gold" onclick="fermerModal();reunionPDF(\''+id+'\')">📄 PDF</button></div>');
}
function editReunion(id){
  var r=(state.reunions||[]).find(function(x){return x.id===id;}); if(!r) return;
  modal('<h3>Modifier la réunion</h3>'
    +'<div><label>Titre</label><input type="text" id="edRuTitre" value="'+esc(r.titre)+'"/></div>'
    +'<div class="form-row" style="margin-top:8px"><div><label>Date</label><input type="date" id="edRuDate" value="'+esc(r.date)+'"/></div>'
    +'<div><label>Heure</label><input type="time" id="edRuHeure" value="'+esc(r.heure||'')+'"/></div></div>'
    +'<div style="margin-top:8px"><label>Lieu</label><input type="text" id="edRuLieu" value="'+esc(r.lieu||'')+'"/></div>'
    +'<div style="margin-top:8px"><label>Responsable</label><input type="text" id="edRuResp" value="'+esc(r.resp||'')+'"/></div>'
    +'<div style="margin-top:8px"><label>Statut</label><select id="edRuStatut">'
      +['Planifiée','En cours','Terminée','Annulée'].map(function(s){ return '<option'+(r.statut===s?' selected':'')+'>'+s+'</option>'; }).join('')
    +'</select></div>'
    +'<div style="margin-top:8px"><label>Ordre du jour</label><textarea id="edRuOdj" rows="3">'+esc(r.odj||'')+'</textarea></div>'
    +'<div class="row" style="margin-top:14px"><button class="btn" onclick="sauverReunion(\''+id+'\')">Enregistrer</button> <button class="btn alt" onclick="fermerModal()">Annuler</button></div>');
}
function sauverReunion(id){
  var r=(state.reunions||[]).find(function(x){return x.id===id;}); if(!r) return;
  r.titre=(val('edRuTitre')||'').trim(); r.date=val('edRuDate'); r.heure=val('edRuHeure');
  r.lieu=(val('edRuLieu')||'').trim(); r.resp=(val('edRuResp')||'').trim();
  r.statut=val('edRuStatut'); r.odj=(val('edRuOdj')||'').trim();
  journal('Réunion modifiée : '+r.titre);
  save(); fermerModal(); toast('✓ Réunion modifiée'); renderAll();
}
function suppReunion(id){
  var r=(state.reunions||[]).find(function(x){return x.id===id;}); if(!r) return;
  if(!confirm('Supprimer la réunion « '+r.titre+' » ?')) return;
  var nbRap=(state.rapports||[]).filter(function(x){return x.reunionId===id;}).length;
  if(nbRap && !confirm('⚠️ '+nbRap+' compte(s) rendu(s) y sont liés et seront aussi supprimés. Confirmer ?')) return;
  state.reunions=(state.reunions||[]).filter(function(x){return x.id!==id;});
  state.rapports=(state.rapports||[]).filter(function(x){return x.reunionId!==id;});
  journal('Réunion supprimée : '+r.titre);
  save(); toast('Réunion supprimée'); renderAll();
}
function reunionPDF(id){
  var r=(state.reunions||[]).find(function(x){return x.id===id;}); if(!r) return;
  var rap=(state.rapports||[]).find(function(x){ return x.reunionId===id; });
  chargerJsPDF(function(){
    try{
      var jsPDF=window.jspdf.jsPDF; var doc=new jsPDF({unit:'mm',format:'a4'});
      var bleu=[21,54,107], orange=[232,130,30], vert=[27,122,57];
      doc.setFillColor(bleu[0],bleu[1],bleu[2]); doc.rect(0,0,210,30,'F');
      try{ doc.addImage(RECAS_LOGO_PDF,'PNG',176,3,24,24); }catch(e){}
      doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(17); doc.text('RECAS',16,15);
      doc.setFont('helvetica','normal'); doc.setFontSize(8); doc.text('Proces-verbal de reunion',16,22);
      doc.setFillColor(orange[0],orange[1],orange[2]); doc.rect(0,30,210,1.5,'F');
      doc.setTextColor(bleu[0],bleu[1],bleu[2]); doc.setFont('helvetica','bold'); doc.setFontSize(14);
      var y=46; doc.text(r.titre,16,y); y+=8;
      doc.setTextColor(90,90,90); doc.setFont('helvetica','normal'); doc.setFontSize(10);
      doc.text('Date : '+r.date+(r.heure?'  ·  Heure : '+r.heure:''),16,y); y+=6;
      if(r.lieu){ doc.text('Lieu : '+r.lieu,16,y); y+=6; }
      if(r.resp){ doc.text('Responsable : '+r.resp,16,y); y+=6; }
      doc.text('Statut : '+r.statut,16,y); y+=10;
      function bloc(titre, txt){
        if(!txt) return;
        if(y>250){ doc.addPage(); y=24; }
        doc.setTextColor(bleu[0],bleu[1],bleu[2]); doc.setFont('helvetica','bold'); doc.setFontSize(11);
        doc.text(titre,16,y); y+=6;
        doc.setTextColor(40,40,40); doc.setFont('helvetica','normal'); doc.setFontSize(10);
        var lignes = doc.splitTextToSize(String(txt), 178);
        lignes.forEach(function(L){ if(y>275){ doc.addPage(); y=24; } doc.text(L,16,y); y+=5.5; });
        y+=6;
      }
      bloc("Ordre du jour", r.odj);
      if(rap){
        bloc("Compte rendu", rap.texte);
        bloc("Decisions prises", rap.decisions);
        bloc("Participants", rap.participants);
      }
      doc.setDrawColor(vert[0],vert[1],vert[2]); doc.setLineWidth(0.6); doc.line(16,283,194,283);
      doc.setFontSize(8); doc.setTextColor(120,120,120);
      doc.text('RECAS — Province de Tolede · Genere le '+new Date().toLocaleDateString('fr-FR'),105,289,{align:'center'});
      doc.save('PV-RECAS-'+r.date+'.pdf');
      toast('📄 Procès-verbal généré');
    }catch(e){ toast('⚠️ Erreur : '+e.message); }
  });
}

/* ==================== RAPPORTS / COMPTES RENDUS ==================== */
function filRpChange(){ infShown.rap3 = INF_BATCH; renderAll(); }
function addRapport(){
  var rid=val('rpReunion'), txt=(val('rpTexte')||'').trim();
  if(!rid){ toast('⚠️ Choisissez une réunion'); return; }
  if(!txt){ toast('⚠️ Le compte rendu ne peut pas être vide'); return; }
  state.rapports = state.rapports || [];
  state.rapports.push({
    id:'cr'+Date.now(), reunionId:rid, date:Date.now(),
    texte:txt, decisions:(val('rpDecisions')||'').trim(),
    participants:(val('rpPartic')||'').trim(), auteur:(val('rpAuteur')||'').trim(),
    pj:(val('rpPJ')||'').split(',').map(function(s){return s.trim();}).filter(Boolean)
  });
  ['rpTexte','rpDecisions','rpPartic','rpPJ'].forEach(function(i){ var e=document.getElementById(i); if(e) e.value=''; });
  var reu=(state.reunions||[]).find(function(x){return x.id===rid;});
  journal('Compte rendu ajouté : '+(reu?reu.titre:''));
  save(); toast('📝 Compte rendu enregistré'); renderAll();
}
function renderRapports(){
  var el=document.getElementById('rpList'); if(!el) return;
  var f=(val('filRp')||'').toLowerCase().trim();
  var l=(state.rapports||[]).slice().sort(function(a,b){ return b.date-a.date; });
  if(f) l=l.filter(function(r){ return ((r.texte||'')+' '+(r.decisions||'')+' '+(r.auteur||'')+' '+(r.participants||'')).toLowerCase().includes(f); });
  el.innerHTML = (infList('rap3', l).map(function(r){
    var reu=(state.reunions||[]).find(function(x){return x.id===r.reunionId;});
    var extrait = (r.texte||'').slice(0,180) + ((r.texte||'').length>180?'…':'');
    return '<div style="padding:12px;border:1px solid var(--line);border-left:4px solid var(--vert);border-radius:10px;margin-bottom:8px;background:#fff">'
      +'<div class="row"><strong>'+esc(reu?reu.titre:'(réunion supprimée)')+'</strong>'
      +'<span class="right muted" style="font-size:12px">'+(reu?esc(reu.date):'')+'</span></div>'
      +'<div class="muted" style="font-size:12px;margin:2px 0 6px">Rédigé par '+esc(r.auteur||'—')+' le '+fmtDate(r.date)+'</div>'
      +'<div style="font-size:13px;white-space:pre-wrap">'+esc(extrait)+'</div>'
      +(r.decisions?'<div style="margin-top:8px;padding:8px;background:var(--bg);border-radius:6px;font-size:13px"><strong>Décisions :</strong><div style="white-space:pre-wrap">'+esc(r.decisions)+'</div></div>':'')
      +((r.pj&&r.pj.length)?'<div style="margin-top:6px;font-size:12px">📎 '+r.pj.map(function(u,i){ return '<a href="'+esc(u)+'" target="_blank" rel="noopener">Pièce '+(i+1)+'</a>'; }).join(' · ')+'</div>':'')
      +'<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">'
      +'<button class="btn sm alt" onclick="voirRapport(\''+r.id+'\')">👁️ Lire</button>'
      +(reu?'<button class="btn sm alt" onclick="reunionPDF(\''+reu.id+'\')">📄 PV PDF</button>':'')
      +'<button class="btn sm warn" onclick="suppRapport(\''+r.id+'\')">🗑️</button></div></div>';
  }).join('') || '<p class="muted center">Aucun compte rendu.</p>')
   + infMore('rap3', l.length, false);
}
function voirRapport(id){
  var r=(state.rapports||[]).find(function(x){return x.id===id;}); if(!r) return;
  var reu=(state.reunions||[]).find(function(x){return x.id===r.reunionId;});
  modal('<h3>'+esc(reu?reu.titre:'Compte rendu')+'</h3>'
    +'<p class="muted" style="font-size:13px">'+(reu?esc(reu.date):'')+' · rédigé par '+esc(r.auteur||'—')+'</p>'
    +'<hr class="s"/><strong>Compte rendu</strong><div style="white-space:pre-wrap;font-size:14px;margin-top:4px">'+esc(r.texte)+'</div>'
    +(r.decisions?'<hr class="s"/><strong>Décisions</strong><div style="white-space:pre-wrap;font-size:14px;margin-top:4px">'+esc(r.decisions)+'</div>':'')
    +(r.participants?'<hr class="s"/><strong>Participants</strong><div style="white-space:pre-wrap;font-size:14px;margin-top:4px">'+esc(r.participants)+'</div>':'')
    +'<div class="row" style="margin-top:14px"><button class="btn alt" onclick="fermerModal()">Fermer</button></div>');
}
function suppRapport(id){
  if(!confirm('Supprimer ce compte rendu ?')) return;
  state.rapports=(state.rapports||[]).filter(function(x){return x.id!==id;});
  journal('Compte rendu supprimé');
  save(); toast('Compte rendu supprimé'); renderAll();
}

/* Brancher les rendus */
(function hookRR(){
  var orig = window.renderAdmin;
  window.renderAdmin = function(){
    var r = orig ? orig.apply(this, arguments) : undefined;
    try{ renderReunions(); }catch(e){}
    try{ renderRapports(); }catch(e){}
    return r;
  };
})();

/* Étendre l'export CSV aux nouvelles tables */
(function extendCSV(){
  var orig = window.exporterCSV;
  window.exporterCSV = function(type){
    if(type==='reunions'){
      var rows=[['Date','Heure','Titre','Lieu','Responsable','Statut','Ordre du jour']].concat(
        listeReunions().map(function(r){ return [r.date,r.heure||'',r.titre,r.lieu||'',r.resp||'',r.statut,(r.odj||'').replace(/\n/g,' / ')]; }));
      return telechargerCSV(rows,'reunions');
    }
    if(type==='rapports'){
      var rows2=[['Réunion','Date réunion','Rédigé par','Compte rendu','Décisions','Participants']].concat(
        (state.rapports||[]).map(function(r){
          var reu=(state.reunions||[]).find(function(x){return x.id===r.reunionId;});
          return [reu?reu.titre:'', reu?reu.date:'', r.auteur||'', (r.texte||'').replace(/\n/g,' / '), (r.decisions||'').replace(/\n/g,' / '), (r.participants||'').replace(/\n/g,' / ')];
        }));
      return telechargerCSV(rows2,'comptes-rendus');
    }
    return orig ? orig.apply(this, arguments) : undefined;
  };
  function telechargerCSV(rows, nom){
    var csv = rows.map(function(r){ return r.map(function(c){ return '"'+String(c==null?'':c).replace(/"/g,'""')+'"'; }).join(';'); }).join('\n');
    var blob = new Blob(['\ufeff'+csv], {type:'text/csv;charset=utf-8;'});
    var a=document.createElement('a'); a.href=URL.createObjectURL(blob);
    a.download='RECAS-'+nom+'-'+new Date().toISOString().slice(0,10)+'.csv';
    a.click(); URL.revokeObjectURL(a.href);
    toast('⬇️ Export CSV téléchargé');
  }
})();

init();
