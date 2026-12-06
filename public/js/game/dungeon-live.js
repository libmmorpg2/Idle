/* ---------- живой бой в подземелье ----------
   Пока идёт бой, главный холст рисует сцену подземелья: герои всех игроков группы слева, враги справа.
   Позиции, здоровье и события (удары, смерти, умения) приходят с сервера кадрами 5 раз в секунду;
   события раскладываются по времени кадра, чтобы удары шли плавно. Обычный бой в это время на паузе. */
const LV={he:{},en:new Map(),pr:[],rings:[],q:[],layers:null,lh:0,shake:0,f:null,cdLocal:{},order:[],warnT:0};
const LV_ORDER=['tank','asn','sam','mage'];   // кто стоит впереди
const LV_PROJ={mage:'#c46bff',sam:'#c8ffd8',asn:'#e8ecf4'};

function dngLiveStart(m){
  DNG.live=true; LV.he={}; LV.en=new Map(); LV.pr=[]; LV.rings=[]; LV.q=[]; LV.f=null; LV.cdLocal={}; LV.layers=null;
  parts=[]; floats=[];
  const I=DNG_INFO[m.dg];
  LV.order=[...m.members].sort((a,b)=>LV_ORDER.indexOf(a.hero)-LV_ORDER.indexOf(b.hero)).map(x=>x.uid);
  m.members.forEach(x=>{ LV.he[x.uid]={uid:x.uid,cls:x.hero,name:x.name,me:x.uid===m.me,anim:'idle',t:Math.random(),flash:0,hp:1,max:1,dead:0,taunt:0,on:1,dmg:0}; });
  if(sheetOpen) setSheet(false);
  $('stage').classList.add('dnglive'); dngHudBuild(m);
  banner(I.name,T('Бой начался!'),1.6); SND.play('boss');
}
function dngLiveEnd(m){
  DNG.live=false; $('stage').classList.remove('dnglive'); const h=$('dngHud'); if(h) h.remove();
  parts=[]; floats=[]; layers=null; shake=0;
  if(m&&(m.state==='won'||m.state==='lost')){ S.tab='dng'; $('list').scrollTop=0; setSheet(true); }
}
const lvFrontX=()=>Math.min(WW*0.42,170);
const lvHeroX=uid=>lvFrontX()-Math.max(0,LV.order.indexOf(uid))*30;
const lvEX0=()=>lvFrontX()+42;
const lvEnX=x=>lvEX0()+x*(WW-lvEX0()+10);
function lvEnemy(id){ return LV.en.get(id); }

/* ---------- кадры с сервера ---------- */
function dngFrame(f){
  const m=DNG.mine; if(!m||m.state!=='fight') return;
  if(!DNG.live) dngLiveStart(m);
  const I=DNG_INFO[m.dg]; LV.f=f;
  const seen=new Set();
  for(const e of f.en){ seen.add(e.id); let o=LV.en.get(e.id);
    const type=e.k==='b'?I.bossMob:I.mobs[e.k]||I.mobs[0];
    const bx=e.k==='b'?18:0;
    if(!o){ o={id:e.id,type,boss:e.k==='b',x:lvEnX(e.x)+bx,tx:lvEnX(e.x)+bx,scale:e.k==='b'?2.6:(MON[type]&&MON[type].mv==='fly'?1.3:1.5),bob:Math.random()*6,ph:Math.random()*6,dead:false,dt:0,flash:0,sq:0,lunge:0,bl:9,hp:e.hp,max:e.max}; LV.en.set(e.id,o); }
    o.tx=lvEnX(e.x)+bx; o.hp=e.hp; o.max=e.max; }
  for(const h of f.he){ const o=LV.he[h.u]; if(!o) continue; o.hp=h.hp; o.max=h.max; o.dead=h.dead; o.taunt=h.t; o.on=h.on; o.dmg=h.dmg; }
  // события раскладываем по 180 мс, чтобы удары не шли пачкой
  const n=f.ev.length, now=performance.now();
  f.ev.forEach((ev,i)=>LV.q.push({at:now+(n>1?i/(n-1):0)*180,ev}));
  for(const o of LV.en.values()) if(!seen.has(o.id)&&!o.dead&&!LV.q.some(q=>q.ev.k==='kill'&&q.ev.e===o.id)) lvKill(o);
  dngHudUpdate(f);
}
function lvKill(o){ if(o.dead) return; o.dead=true; o.dt=0.6; o.hp=0; SND.play('kill',o.boss);
  const cols=monColors(o.type), ty=enemyY(o)-8*o.scale;
  for(let i=0;i<(o.boss?34:14);i++) parts.push({x:o.x+rnd(-6,6),y:ty+rnd(-6,6),vx:rnd(-40,90),vy:rnd(-150,-40),life:rnd(.5,1.1),max:1.1,col:cols[Math.floor(Math.random()*cols.length)],s:rnd(1.2,2.4),g:360}); }
function lvFloat(x,y,text,col,size){ floats.push({x:x+rnd(-6,6),y,text,col,size,life:0.9,vy:-36}); }
function lvHeroTop(h){ const F=FRS[h.cls], s=lvS(h.cls); return GY-Math.max(...F.idle.map(q=>q[5]+1))*s; }
function lvEvent(ev){
  const m=DNG.mine; if(!m) return; const I=DNG_INFO[m.dg];
  if(ev.k==='h'){ const h=LV.he[ev.u], e=lvEnemy(ev.e); if(!h||!e) return;
    const mine=ev.u===m.me, hx=lvHeroX(ev.u);
    h.anim='atk'; h.t=0;
    if(LV_PROJ[h.cls]) LV.pr.push({x:hx+8,y:GY-14*lvS(h.cls),tx:e.x,ty:enemyY(e)-monSize(e.type).h*e.scale*0.5,t:0,dur:0.16,col:LV_PROJ[h.cls]});
    e.flash=mine||ev.c?0.08:0.03; e.sq=mine?0.28:0.12;
    lvFloat(e.x,enemyTop(e)-6,fmt(ev.d),ev.c?'#f3b94a':mine?'#ffffff':'#b8aec8',ev.c?(mine?15:12):(mine?11:9));
    for(let i=0;i<4;i++) parts.push({x:e.x-6,y:enemyY(e)-8*e.scale,vx:rnd(-20,70),vy:rnd(-90,10),life:rnd(.3,.6),max:.6,col:CLS_COL[h.cls],s:rnd(1,2.2),g:220});
    if(mine) SND.play('hit',!!ev.c,false); return; }
  if(ev.k==='eh'){ const h=LV.he[ev.u]; if(!h) return; const e=ev.e&&lvEnemy(ev.e); if(e) e.lunge=0.18;
    h.flash=0.15; if(h.anim!=='atk'&&FRS[h.cls].hurt){ h.anim='hurt'; h.t=0; }
    lvFloat(lvHeroX(ev.u),lvHeroTop(h)-4,'-'+fmt(ev.d),'#ff5a5a',ev.u===m.me?12:9); return; }
  if(ev.k==='kill'){ const e=lvEnemy(ev.e); if(e) lvKill(e); return; }
  if(ev.k==='die'){ const h=LV.he[ev.u]; if(!h) return; lvFloat(lvHeroX(ev.u),lvHeroTop(h)-14,T('Пал в бою'),'#ff8a8a',11); if(ev.u===m.me) banner(T('Вы пали'),T('Возрождение через 10 с'),1.6); return; }
  if(ev.k==='rev'){ const h=LV.he[ev.u]; if(!h) return; const x=lvHeroX(ev.u);
    for(let i=0;i<16;i++) parts.push({x:x+rnd(-8,8),y:GY-rnd(0,30),vx:rnd(-10,10),vy:rnd(-60,-20),life:rnd(.5,.9),max:.9,col:'#fff2b0',s:1.5,g:0}); return; }
  if(ev.k==='wave'){ if(ev.n>=3){ banner(I.boss,T('Босс подземелья!'),2); SND.play('boss'); } else banner(`${T('Волна')} ${ev.n+1}/3`,I.waves[ev.n],1.3); return; }
  if(ev.k==='warn'){ LV.warnT=1.4; return; }
  if(ev.k==='slam'){ LV.shake=7; LV.warnT=0; const b=[...LV.en.values()].find(e=>e.boss&&!e.dead);
    if(b) LV.rings.push({x:b.x,y:GY,r:WW*0.6,t:0,dur:0.6,col:'#ff5a3a',ground:1}); return; }
  if(ev.k==='cast'){ const h=LV.he[ev.u]; if(!h) return; const x=lvHeroX(ev.u), sk=DSK[ev.s]; h.anim='atk'; h.t=0;
    lvFloat(x,lvHeroTop(h)-16,sk?sk.name+'!':'',ev.s==='heal'?'#7af0a8':'#f3d27a',11);
    const alive=[...LV.en.values()].filter(e=>!e.dead);
    if(ev.s==='nova'||ev.s==='volley'){ LV.shake=3; for(const e of alive){ LV.rings.push({x:e.x,y:enemyY(e)-10,r:26,t:0,dur:0.45,col:ev.s==='nova'?'#c46bff':'#c8ffd8'});
      for(let i=0;i<10;i++) parts.push({x:e.x+rnd(-10,10),y:enemyY(e)-rnd(0,30),vx:rnd(-40,40),vy:rnd(-80,-10),life:.6,max:.6,col:ev.s==='nova'?'#d58cff':'#e8fff0',s:1.8,g:120}); } }
    if(ev.s==='taunt') LV.rings.push({x,y:GY-14,r:30,t:0,dur:0.6,col:'#ff5a4a'});
    if(ev.s==='heal') for(let i=0;i<18;i++) parts.push({x:x+rnd(-10,10),y:GY-rnd(0,36),vx:rnd(-15,15),vy:rnd(-70,-20),life:rnd(.5,.9),max:.9,col:'#7af0a8',s:1.5,g:0});
    if(ev.s==='execute'){ const e=alive.sort((a,b)=>a.x-b.x)[0]; if(e){ LV.shake=4; LV.rings.push({x:e.x,y:enemyY(e)-12,r:20,t:0,dur:0.35,col:'#ffffff'}); } }
    if(ev.u===m.me) SND.play('hit',true,true); return; }
}

/* ---------- кадр анимации (вместо обычного update/draw) ---------- */
const lvS=c=>Math.max(1,Math.round(k*(HEROES[c].sc||1)))/k;
function dngTick(dt){
  const now=performance.now();
  while(LV.q.length&&LV.q[0].at<=now) lvEvent(LV.q.shift().ev);
  for(const e of LV.en.values()){ e.bob+=dt; e.flash=Math.max(0,e.flash-dt); e.sq*=Math.pow(0.02,dt); e.lunge=Math.max(0,e.lunge-dt);
    const d=e.tx-e.x; e.mov=Math.abs(d)>1.2&&!e.dead; e.x+=d*Math.min(1,dt*6);
    if(e.dead){ e.dt-=dt; if(e.dt<=0) LV.en.delete(e.id); } }
  for(const h of Object.values(LV.he)){ h.t+=dt; h.flash=Math.max(0,h.flash-dt);
    const F=FRS[h.cls], H=HEROES[h.cls];
    if(h.anim==='atk'&&h.t>=(H.atkDur||0.7)) { h.anim='idle'; h.t=0; }
    if(h.anim==='hurt'&&h.t>=0.3) { h.anim='idle'; h.t=0; }
    if(!F[h.anim]) h.anim='idle'; }
  for(const p of LV.pr) p.t+=dt; LV.pr=LV.pr.filter(p=>p.t<p.dur);
  for(const r of LV.rings) r.t+=dt; LV.rings=LV.rings.filter(r=>r.t<r.dur);
  for(const p of parts){ p.life-=dt; p.vy+=(p.g||0)*dt; p.x+=p.vx*dt; p.y+=p.vy*dt; if(p.y>GY+6&&p.vy>0){ p.y=GY+6; p.vy*=-0.3; p.vx*=0.6; } }
  parts=parts.filter(p=>p.life>0);
  for(const t of floats){ t.life-=dt; t.y+=t.vy*dt; } floats=floats.filter(t=>t.life>0);
  LV.shake=Math.max(0,LV.shake-dt*20); LV.warnT=Math.max(0,LV.warnT-dt);
  for(const id in LV.cdLocal) LV.cdLocal[id]=Math.max(0,LV.cdLocal[id]-dt);
  if(cv.height>=20&&cv.width>=20) dngDraw();
  dngHudTick();
}
function lvHeroDraw(h){
  const F=FRS[h.cls], H=HEROES[h.cls], a=F[h.anim]||F.idle, n=a.length;
  const i=h.anim==='idle'?Math.floor(h.t*(H.idle||8))%n:Math.min(n-1,Math.floor(h.t/(h.anim==='hurt'?0.3:(H.atkDur||0.7))*n));
  const [fx,fy,fw,fh,ax,bot]=a[i], s=lvS(h.cls), x=lvHeroX(h.uid);
  ctx.save();
  ctx.fillStyle='rgba(0,0,0,.45)'; ctx.beginPath(); ctx.ellipse(x,GY,9*s,2*s,0,0,7); ctx.fill();
  if(h.taunt){ const g=ctx.createRadialGradient(x,GY-14*s,4,x,GY-14*s,24*s); g.addColorStop(0,'rgba(255,70,60,.4)'); g.addColorStop(1,'rgba(255,70,60,0)'); ctx.fillStyle=g; ctx.fillRect(x-24*s,GY-40*s,48*s,44*s); }
  if(h.me){ ctx.fillStyle='rgba(243,185,74,.18)'; ctx.beginPath(); ctx.ellipse(x,GY+1,12*s,3*s,0,0,7); ctx.fill(); }
  if(h.dead||!h.on) ctx.globalAlpha=h.dead?0.28:0.55;
  ctx.imageSmoothingEnabled=false; ctx.drawImage(img,fx,fy,fw,fh,snap(x-ax*s),snap(GY-(bot+1)*s+s),fw*s,fh*s);
  if(h.flash>0&&!h.dead){ ctx.globalCompositeOperation='lighter'; ctx.globalAlpha=0.6; ctx.drawImage(img,fx,fy,fw,fh,snap(x-ax*s),snap(GY-(bot+1)*s+s),fw*s,fh*s); ctx.globalCompositeOperation='source-over'; }
  ctx.restore();
  // имя и полоска жизни над головой, как в MMO
  const top=lvHeroTop(h)-4, bw=24;
  ctx.textAlign='center'; ctx.font=`700 ${h.me?8:7}px "Philosopher", Georgia, serif`;
  ctx.fillStyle='#000'; ctx.fillText(h.name,x+0.6,top-4.4); ctx.fillStyle=h.me?'#f3c94a':CLS_COL[h.cls]; ctx.fillText(h.name,x,top-5);
  ctx.fillStyle='rgba(0,0,0,.75)'; ctx.fillRect(x-bw/2-1,top-2,bw+2,4);
  ctx.fillStyle=h.dead?'#555':'#3fcf6a'; ctx.fillRect(x-bw/2,top-1,bw*Math.max(0,h.hp/h.max),2);
  if(h.dead){ ctx.font='700 9px "Philosopher", Georgia, serif'; ctx.fillStyle='#ff8a8a'; ctx.fillText('☠ '+h.dead,x,GY-8); }
  else if(!h.on){ ctx.font='600 7px "Exo 2", sans-serif'; ctx.fillStyle='#ffb0a8'; ctx.fillText(T('отошёл'),x,GY+9); }
}
function dngDraw(){
  const m=DNG.mine, d=m&&dngDef(m.dg); if(!d) return;
  if(!LV.layers||LV.lh!==WH){ LV.layers=genLayers(themeOf(d.z)); LV.lh=WH; }
  const L=LV.layers, sx=LV.shake?(Math.random()-.5)*LV.shake:0, sy=LV.shake?(Math.random()-.5)*LV.shake:0, t=performance.now()/1000;
  ctx.setTransform(1,0,0,1,0,0); ctx.setTransform(k,0,0,k,sx*k,sy*k); ctx.imageSmoothingEnabled=false;
  ctx.drawImage(L.sky,0,0,WW+4,WH);
  ctx.drawImage(L.far,0,0,TW,L.far.height/LS); ctx.drawImage(L.far,TW,0,TW,L.far.height/LS);
  ctx.drawImage(L.mid,0,0,TW,L.mid.height/LS); ctx.drawImage(L.mid,TW,0,TW,L.mid.height/LS);
  ctx.drawImage(L.gr,0,0,TW,L.gr.height/LS); ctx.drawImage(L.gr,TW,0,TW,L.gr.height/LS);
  // подземелье: темнота сверху и факелы
  const dk=ctx.createLinearGradient(0,0,0,GY); dk.addColorStop(0,'rgba(6,2,10,.88)'); dk.addColorStop(1,'rgba(6,2,10,.35)'); ctx.fillStyle=dk; ctx.fillRect(0,0,WW,GY);
  ctx.fillStyle='rgba(6,2,10,.25)'; ctx.fillRect(0,GY,WW,WH-GY);
  for(const tx of [WW*0.12,WW*0.5,WW*0.88]){ const fl=0.8+Math.sin(t*9+tx)*0.1+Math.random()*0.06, ty=GY-70;
    const g=ctx.createRadialGradient(tx,ty,2,tx,ty,70*fl); g.addColorStop(0,'rgba(255,170,70,.35)'); g.addColorStop(1,'rgba(255,120,40,0)'); ctx.fillStyle=g; ctx.fillRect(tx-80,ty-80,160,160);
    ctx.fillStyle='#3a2a20'; ctx.fillRect(tx-1.5,ty,3,10); ctx.fillStyle='#ffb04a'; ctx.fillRect(tx-2,ty-4-fl*2,4,4+fl*2); ctx.fillStyle='#fff2b0'; ctx.fillRect(tx-1,ty-2,2,2);
    if(Math.random()<0.15) parts.push({x:tx+rnd(-2,2),y:ty-5,vx:rnd(-4,4),vy:rnd(-30,-15),life:.6,max:.6,col:'#ffb04a',s:1,g:0}); }
  for(const e of [...LV.en.values()].sort((a,b)=>b.x-a.x)) drawEnemy(e);
  const hs=Object.values(LV.he).sort((a,b)=>lvHeroX(a.uid)-lvHeroX(b.uid));
  if(imgReady) for(const h of hs) lvHeroDraw(h);
  for(const p of LV.pr){ const q=p.t/p.dur, x=p.x+(p.tx-p.x)*q, y=p.y+(p.ty-p.y)*q;
    ctx.globalAlpha=0.5; ctx.fillStyle=p.col; ctx.fillRect(x-8,y-0.6,8,1.2); ctx.globalAlpha=1; ctx.fillRect(x-1.5,y-1.5,3,3); ctx.fillStyle='#fff'; ctx.fillRect(x-0.5,y-0.5,1,1); }
  for(const r of LV.rings){ const q=r.t/r.dur, rr=r.r*(0.25+0.75*Math.sqrt(q)); ctx.save(); ctx.globalAlpha=(1-q)*0.9; ctx.strokeStyle=r.col; ctx.lineWidth=Math.max(0.6,2.4*(1-q));
    ctx.beginPath(); if(r.ground) ctx.ellipse(r.x,r.y,rr,rr*0.22,0,0,7); else ctx.arc(r.x,r.y,rr,0,7); ctx.stroke(); ctx.restore(); }
  for(const p of parts){ ctx.globalAlpha=Math.min(1,p.life/(p.max*0.5)); ctx.fillStyle=p.col; ctx.fillRect(p.x,p.y,p.s,p.s); }
  ctx.globalAlpha=1; ctx.textAlign='center';
  for(const f of floats){ ctx.globalAlpha=Math.min(1,f.life*2.5); ctx.font=`700 ${Math.round(f.size*0.85)}px "Philosopher", Georgia, serif`;
    ctx.fillStyle='#000'; ctx.fillText(f.text,f.x+1,f.y+1); ctx.fillStyle=f.col; ctx.fillText(f.text,f.x,f.y); }
  ctx.globalAlpha=1;
  if(LV.warnT>0){ ctx.fillStyle=`rgba(255,40,30,${(0.12+0.1*Math.sin(t*20)).toFixed(3)})`; ctx.fillRect(0,0,WW,WH); }
  const vg=ctx.createRadialGradient(WW/2,WH*0.55,WH*0.25,WW/2,WH*0.55,WW*0.75); vg.addColorStop(0,'rgba(0,0,0,0)'); vg.addColorStop(1,'rgba(0,0,0,.6)');
  ctx.fillStyle=vg; ctx.fillRect(0,0,WW,WH);
}

/* ---------- HUD боя: таймер, этапы, рамки группы, умения ---------- */
function dngHudBuild(m){
  const old=$('dngHud'); if(old) old.remove();
  const I=DNG_INFO[m.dg], me=m.members.find(x=>x.uid===m.me), cs=CLS_DSK[me?me.hero:S.hero];
  const el=document.createElement('div'); el.id='dngHud'; el.className='dlv'; el.style.setProperty('--dc',I.col);
  el.innerHTML=`<div class="dlv-top"><b>${I.name}</b><span class="dgtime"><i id="dlTimeBar"></i><em id="dlTime"></em></span></div>
    <div class="dgstages" id="dlStages"></div>
    <div class="dlv-party" id="dlParty"></div>
    <div class="dlv-warn" id="dlWarn" hidden>⚠ ${T("Босс готовит удар!")}</div>
    <div class="dlv-bot">
      <button class="dlv-sk" data-dlcast="${cs}"><canvas></canvas><i class="cd"></i><em class="cdt"></em><span>${DSK[cs].name}</span></button>
      <button class="dlv-sk" data-dlcast="heal"><img src="${potIcon('#5fd39b')}" alt=""><i class="cd"></i><em class="cdt"></em><span>${DSK.heal.name}</span></button>
      <button class="dlv-x" id="dlLeave" aria-label="${T('Сбежать из боя')}">✕</button>
    </div>`;
  $('stage').appendChild(el);
  const c=el.querySelector('canvas'); const S0=SKS[me?me.hero:S.hero][0]; if(imgReady&&S0) frameThumb(c,me?me.hero:S.hero,S0.icon[0],S0.icon[1]);
  el.addEventListener('click',ev=>{
    const b=ev.target.closest('[data-dlcast]'); if(b){ dngCast(b.dataset.dlcast); return; }
    const x=ev.target.closest('#dlLeave'); if(x){ if(!x.dataset.sure){ x.dataset.sure=1; x.textContent=T('Точно?'); setTimeout(()=>{ if(x.isConnected){ delete x.dataset.sure; x.textContent='✕'; } },2500); return; } dngAct('leave',{}); }
  });
  dngHudParty();
}
function dngHudParty(){
  const box=$('dlParty'), m=DNG.mine; if(!box||!m) return;
  box.innerHTML=LV.order.map(uid=>{ const x=m.members.find(y=>y.uid===uid); if(!x) return '';
    return `<div class="dlp ${uid===m.me?'me':''}" data-u="${uid}"><img src="${HUDP[x.hero]}" alt=""><div><b>${esc(x.name)}</b><span class="hp"><i></i><em></em></span><small></small></div></div>`; }).join('');
  if(LV.f) dngHudUpdate(LV.f);
}
function dngHudUpdate(f){
  const m=DNG.mine, d=m&&dngDef(m.dg); if(!d||!$('dngHud')) return;
  $('dlTimeBar').style.width=100*f.left/d.limit+'%'; $('dlTime').textContent=mmss(f.left);
  $('dlStages').innerHTML=[0,1,2,3].map(i=>`<span class="${i<f.st?'done':i===Math.min(f.st,3)?'cur':''}">${i===3?'☠':['I','II','III'][i]}</span>`).join('<i></i>');
  const top=Math.max(1,...f.he.map(h=>h.dmg));
  for(const h of f.he){ const row=document.querySelector(`.dlp[data-u="${h.u}"]`); if(!row) continue;
    row.classList.toggle('dead',!!h.dead); row.classList.toggle('off',!h.on);
    row.querySelector('.hp i').style.width=100*Math.max(0,h.hp)/h.max+'%';
    row.querySelector('.hp em').textContent=h.dead?`☠ ${h.dead}`:fmt(h.hp);
    row.querySelector('small').innerHTML=`<i style="width:${100*h.dmg/top}%"></i><span>${fmt(h.dmg)}</span>`; }
  for(const id in f.cd) LV.cdLocal[id]=f.cd[id];
}
function dngHudTick(){
  $('dlWarn')&&($('dlWarn').hidden=!(LV.warnT>0||(LV.f&&LV.f.warn)));
  const me=DNG.mine&&LV.he[DNG.mine.me];
  document.querySelectorAll('.dlv-sk').forEach(b=>{ const id=b.dataset.dlcast, left=LV.cdLocal[id]||0, cd=DSK[id].cd;
    b.querySelector('.cd').style.height=(100*left/cd)+'%'; b.querySelector('.cdt').textContent=left>0?Math.ceil(left):'';
    b.disabled=left>0||!me||!!me.dead; });
}
async function dngCast(s){
  if((LV.cdLocal[s]||0)>0) return; LV.cdLocal[s]=DSK[s].cd;   // сразу показываем перезарядку
  try{ const j=await dngReq('cast',{s}); if(!j.ok) LV.cdLocal[s]=0; }catch(e){ LV.cdLocal[s]=0; }
}
