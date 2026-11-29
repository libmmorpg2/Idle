/* ---------- подземелья для группы живых игроков ----------
   Сервер (server/dungeons.js) держит группы и считает бой; клиент опрашивает его раз в секунду,
   пока игрок в группе и вкладка игры открыта (кто не опрашивает — «отошёл» и не наносит урон).
   Награда за победу выдаётся здесь один раз на runId, не больше DNG_DAY наград в сутки. */
const DNG_INFO={
  goblin: {name:T('Логово гоблинов'),desc:T('Норы под Сумрачным лесом, где племя гоблинов прячет награбленное.'),loc:'forest',col:'#5fd39b',rar:1,
           waves:[T('Гоблины-разведчики'),T('Гоблины-громилы'),T('Шаманы племени')],boss:T('Вождь гоблинов'),mobs:['goblin','pumpkin','muddy'],bossMob:'ogre'},
  crypt:  {name:T('Склеп некроманта'),desc:T('Под пеплом равнин некромант поднимает армию мёртвых.'),loc:'ash',col:'#c8b088',rar:2,
           waves:[T('Скелеты-стражи'),T('Голодные упыри'),T('Костяные маги')],boss:T('Некромант Мортис'),mobs:['skelet','zombie','necromancer'],bossMob:'big_zombie'},
  temple: {name:T('Храм затмения'),desc:T('Сердце Лунных руин, где луна не заходит уже тысячу лет.'),loc:'moon',col:'#7ac8ff',rar:3,
           waves:[T('Лунные призраки'),T('Храмовые орки'),T('Жрецы затмения')],boss:T('Страж затмения'),mobs:['ice_zombie','orc_warrior','orc_shaman'],bossMob:'ice_ogre'},
  citadel:{name:T('Цитадель теней'),desc:T('Крепость за гранью света. Без надёжной группы сюда не ходят.'),loc:'shadow',col:'#9a5cff',rar:4,
           waves:[T('Теневые бесы'),T('Рыцари мрака'),T('Тёмные жрецы')],boss:T('Владыка теней'),mobs:['shadow_imp','shadow_orc','dark_priest'],bossMob:'shadow_demon'},
  heart:  {name:T('Сердце топей'),desc:T('Самая глубокая трясина. Здесь спит древний демон.'),loc:'blood',col:'#ff4a5a',rar:4,
           waves:[T('Болотные пиявки'),T('Утопленники'),T('Шаманы топей')],boss:T('Древний демон топей'),mobs:['leech','drowned','bog_shaman'],bossMob:'big_demon'},
};
const DNG_DAY=5, DNG_TAP=0.6;
const DNG={dungeons:null,parties:[],mine:null,taps:0,key:'',err:'',busy:false,reward:null,listT:0,polling:false};
const dngSt=()=>{ const s=S.dng||(S.dng={done:[],day:'',n:0}); const d=new Date().toISOString().slice(0,10); if(s.day!==d){ s.day=d; s.n=0; } return s; };
const dngDef=id=>DNG.dungeons&&DNG.dungeons.find(d=>d.id===id);
const meBody=()=>({hero:S.hero,lvl:S.lvl,best:S.best,dps:Math.round(st.dps())});
const mmss=s=>`${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;
async function dngReq(path,body){
  const r=await api('dng'+(path?'/'+path:''),body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
  const j=await r.json().catch(()=>({})); if(!r.ok){ const e=new Error(j.error||('HTTP '+r.status)); e.j=j; throw e; } return j; }

/* ---------- награда ---------- */
function dngRewardList(id){ const d=dngDef(id), I=DNG_INFO[id], i=Object.keys(DNG_INFO).indexOf(id), z=d?d.z:1;
  return {gold:Math.round(eGold(z)*600),res:{ore:20+10*i,[LOC_RES[I.loc]]:15+5*i,core:1+i},scr:1,safe:i>=2?1:0,rar:I.rar,z}; }
function dngGrant(m){
  const s=dngSt(); if(!m.runId||s.done.includes(m.runId)) return;
  s.done.push(m.runId); s.done=s.done.slice(-30);
  if(s.n>=DNG_DAY){ DNG.reward={runId:m.runId,limit:true}; save(); return; }
  s.n++; const R=dngRewardList(m.dg), L=LOCS.find(l=>l.id===DNG_INFO[m.dg].loc), lines=[];
  S.gold+=R.gold; lines.push([`<span class="coin"></span>`,`${fmt(R.gold)} ${T('золота')}`,'#f3b94a']);
  for(const k in R.res){ resAdd(k,R.res[k]); lines.push([`<img src="${resIcon(k)}" alt="">`,`${R.res[k]} · ${RES_BY[k].name}`,RES_BY[k].col]); }
  S.inv.scr.n+=R.scr; lines.push([`<img src="${scrollIcon(0)}" alt="">`,`${R.scr} · ${T('Свиток заточки')}`,'#ffd27a']);
  if(R.safe){ S.inv.scr.s+=R.safe; lines.push([`<img src="${scrollIcon(1)}" alt="">`,`${R.safe} · ${T('Безопасный свиток')}`,'#5ff0ff']); }
  const slot=SLOTS[Math.floor(Math.random()*SLOTS.length)], it=makeItem(S.hero,slot,R.rar,R.z,L.id); prof().i++;
  if(bagUsed()<BAG_MAX){ S.inv.bag.push(it); lines.push([`<img src="${itemIcon(it.cls,it.slot,it.rar)}" alt="">`,itemName(it),RAR[it.rar].col]); }
  else { const g=sellPrice(it); S.gold+=g; lines.push([`<span class="coin"></span>`,`${T('Сумка полна, вещь продана:')} +${fmt(g)}`,'#968aa3']); }
  DNG.reward={runId:m.runId,lines}; SND.play('win'); save();
}

/* ---------- опрос сервера ---------- */
function dngKey(m){ return m?[m.id,m.state,m.leader,m.stage,m.members.map(x=>x.uid+(x.on?1:0)).join(',')].join('|'):''; }
function dngSet(m){
  const prev=DNG.mine; DNG.mine=m;
  if(m&&m.state==='won') dngGrant(m);
  if(m&&m.state==='fight'&&(!prev||prev.state!=='fight')){ banner(T('Подземелье'),T('Бой начался!'),1.6); SND.play('boss'); if(S.tab!=='dng'||!sheetOpen){ S.tab='dng'; $('list').scrollTop=0; setSheet(true); } }
  const k=dngKey(m); if(k!==DNG.key){ DNG.key=k; if(sheetOpen&&S.tab==='dng') renderPanel(); } else dngUpdate();
  $('dngDot').hidden=!m;
}
async function dngLoad(){ try{ const j=await dngReq(''); DNG.dungeons=j.dungeons; DNG.parties=j.parties||[]; DNG.err=''; DNG.key='~'; dngSet(j.mine); }
  catch(e){ DNG.err=T('Нет связи с сервером'); if(sheetOpen&&S.tab==='dng') renderPanel(); } }
async function dngPoll(){
  if(DNG.polling||document.hidden) return;
  if(!DNG.mine){ if(sheetOpen&&S.tab==='dng'&&Date.now()-DNG.listT>5000){ DNG.listT=Date.now(); dngLoad(); } return; }
  DNG.polling=true; const taps=Math.min(DNG.taps,12); DNG.taps-=taps;
  try{ const j=await dngReq('poll',{dps:Math.round(st.dps()),taps}); if(!j.mine){ DNG.parties=j.parties||[]; DNG.key='~'; } dngSet(j.mine); }
  catch(e){ DNG.taps+=taps; }
  finally{ DNG.polling=false; }
}
setInterval(dngPoll,1000);
async function dngAct(path,body){ if(DNG.busy) return; DNG.busy=true; DNG.err='';
  try{ const j=await dngReq(path,body); if(path==='leave'){ DNG.reward=null; await dngLoad(); } else { DNG.key='~'; dngSet(j.mine); } }
  catch(e){ const er=e.j||{}; DNG.err=er.error==='need'?`${T('Нужен рекорд зоны')} ${er.need}`:er.error==='full'?T('Группа уже полная'):er.error==='gone'?T('Группа уже ушла в бой или распалась'):er.error==='few'?`${T('Нужно игроков в сети:')} ${er.min}`:T('Не получилось, попробуй ещё раз');
    if(er.error==='gone') dngLoad(); }
  finally{ DNG.busy=false; if(sheetOpen&&S.tab==='dng') renderPanel(); } }

/* ---------- интерфейс ---------- */
function dngRewardIcons(id){ const R=dngRewardList(id);
  return `<div class="dgrw"><span title="${T('Золото')}"><span class="coin"></span>${fmt(R.gold)}</span>${Object.keys(R.res).map(k=>`<span title="${RES_BY[k].name}"><img src="${resIcon(k)}" alt="">${R.res[k]}</span>`).join('')}<span title="${T('Свиток заточки')}"><img src="${scrollIcon(0)}" alt="">${R.scr+R.safe}</span><span class="rr" style="--rc:${RAR[R.rar].col}" title="${RAR[R.rar].name}"><img src="${itemIcon(S.hero,'weapon',R.rar)}" alt="">${RAR[R.rar].name}</span></div>`; }
function dngListHTML(){
  const s=dngSt();
  let h=`<div class="dghead"><div><b>${T("Подземелья")}</b><small>${T("Собери группу из 2–4 игроков и пройди три волны и босса до конца таймера. Урон наносят только те, у кого открыта игра.")}</small></div><span class="dglim">${T("Награды сегодня")}<b>${s.n}/${DNG_DAY}</b></span></div>`;
  h+=`<div class="dgsec">${T("Открытые группы")}</div>`;
  h+=DNG.parties.length?`<div class="dgparties">${DNG.parties.map(p=>{ const d=dngDef(p.dg), I=DNG_INFO[p.dg]; if(!d||!I) return ''; const ok=S.best>=d.need;
    return `<div class="dgp" style="--dc:${I.col}"><img class="dgpb" src="${monIcon(I.bossMob,true)}" alt=""><div class="dgpi"><b>${I.name}</b><small>${T("Лидер:")} ${esc(p.leader||'')} · ${T("ур.")} ${p.lvl}</small><span class="dgph">${p.hero.map(c=>`<img src="${HUDP[c]}" alt="">`).join('')}${'<i></i>'.repeat(Math.max(0,4-p.n))}</span></div>
      <button class="crbtn sm" data-dgjoin="${p.id}" ${ok&&!DNG.busy?'':'disabled'}>${ok?`${T("Вступить")} ${p.n}/4`:`${T("Рекорд")} ${d.need}`}</button></div>`; }).join('')}</div>`
    :`<p class="dgempty">${T("Пока никто не собирает группу. Создай свою — другие игроки увидят её здесь.")}</p>`;
  h+=`<div class="dgsec">${T("Подземелья")}</div><div class="dglist">`;
  for(const d of DNG.dungeons){ const I=DNG_INFO[d.id]; if(!I) continue; const ok=S.best>=d.need;
    h+=`<div class="dgc ${ok?'':'lock'}" style="--dc:${I.col}"><div class="dgban"><div class="dgmobs">${I.mobs.map(t=>`<img src="${monIcon(t)}" alt="">`).join('')}</div><img class="dgboss" src="${monIcon(I.bossMob,true)}" alt=""><div class="dgt"><b>${I.name}</b><small>${T("Зона")} ${d.z} · ${d.min}–${d.max} ${T("игрока")} · ${mmss(d.limit)}</small></div></div>
      <p>${I.desc}</p>${dngRewardIcons(d.id)}
      <button class="crbtn" data-dgnew="${d.id}" ${ok&&!DNG.busy?'':'disabled'}>${ok?`⚔ ${T("Создать группу")}`:`🔒 ${T("Нужен рекорд зоны")} ${d.need}`}</button></div>`; }
  return h+`</div>`;
}
function dngLobbyHTML(m){
  const d=dngDef(m.dg), I=DNG_INFO[m.dg], lead=m.leader===m.me, on=m.members.filter(x=>x.on).length, need=Math.max(0,d.min-on);
  let h=`<div class="dgc solo" style="--dc:${I.col}"><div class="dgban"><div class="dgmobs">${I.mobs.map(t=>`<img src="${monIcon(t)}" alt="">`).join('')}</div><img class="dgboss" src="${monIcon(I.bossMob,true)}" alt=""><div class="dgt"><b>${I.name}</b><small>${T("Зона")} ${d.z} · ${d.min}–${d.max} ${T("игрока")} · ${mmss(d.limit)}</small></div></div>${dngRewardIcons(m.dg)}</div>`;
  h+=`<div class="dgsec">${T("Группа")} ${m.members.length}/4</div><div class="dgslots">`;
  for(let i=0;i<4;i++){ const x=m.members[i];
    h+=x?`<div class="dgm ${x.on?'':'off'}"><img class="dgmp" src="${PORTS[x.hero]}" alt="">${x.uid===m.leader?'<span class="crown">♛</span>':''}${lead&&x.uid!==m.me?`<button class="kick" data-dgkick="${x.uid}" aria-label="${T('Исключить')}">✕</button>`:''}
        <b>${esc(x.name)}${x.uid===m.me?` <em>(${T("вы")})</em>`:''}</b><small style="color:${CLS_COL[x.hero]}">${HEROES[x.hero].name} · ${T("ур.")} ${x.lvl}</small><small>${T("Урон/сек")} ${fmt(x.dps)}</small><i class="st">${x.on?T('в сети'):T('отошёл')}</i></div>`
      :`<div class="dgm empty"><span>＋</span><small>${T("Свободное место")}</small></div>`; }
  h+=`</div>`;
  if(DNG.err) h+=`<p class="dgerr">${DNG.err}</p>`;
  h+=lead?`<button class="crbtn" data-dgstart="1" ${need||DNG.busy?'disabled':''}>${need?`${T("Нужно ещё игроков:")} ${need}`:`⚔ ${T("Начать бой")}`}</button>`:`<p class="dgwait">${T("Ждём, когда лидер начнёт бой…")}</p>`;
  h+=`<div class="dgbtns"><button class="sec-btn" data-dgcall="1">📣 ${T("Позвать в чат")}</button><button class="sec-btn" data-dgleave="1">${T("Покинуть группу")}</button></div>`;
  return h;
}
function dngFightHTML(m){
  const d=dngDef(m.dg), I=DNG_INFO[m.dg], st4=Math.min(m.stage,3), boss=st4===3;
  let h=`<div class="dgfight" style="--dc:${I.col}"><div class="dgftop"><b>${I.name}</b><span class="dgtime"><i id="dgTimeBar" style="width:${100*(m.left||0)/d.limit}%"></i><em id="dgTime">${mmss(m.left||0)}</em></span></div>
    <div class="dgstages">${[0,1,2,3].map(i=>`<span class="${i<m.stage?'done':i===st4?'cur':''}">${i===3?'☠':['I','II','III'][i]}</span>`).join('<i></i>')}</div>
    <div class="dgenemy ${boss?'boss':''}"><img src="${monIcon(boss?I.bossMob:I.mobs[st4],boss)}" alt=""><b>${boss?I.boss:I.waves[st4]}</b>
      <div class="dghp"><i id="dgHpBar" style="width:${100*m.hp[st4]/m.max[st4]}%"></i><em id="dgHp">${fmt(m.hp[st4])} / ${fmt(m.max[st4])}</em></div></div>
    <button class="dgtap" id="dgTap">⚔ ${T("Атаковать!")}<small>${T("каждое нажатие — дополнительный урон")}</small></button>
    <div class="dgsec">${T("Урон группы")}</div><div class="dgmeter" id="dgMeter">${dngMeterHTML(m)}</div></div>
    <div class="dgbtns"><button class="sec-btn" data-dgleave="1">${T("Сбежать из боя")}</button></div>`;
  return h;
}
function dngMeterHTML(m){ const top=Math.max(1,...m.members.map(x=>x.dmg));
  return [...m.members].sort((a,b)=>b.dmg-a.dmg).map(x=>`<div class="dgmr ${x.on?'':'off'}"><img src="${HUDP[x.hero]}" alt=""><span class="bar"><i style="width:${100*x.dmg/top}%;background:${CLS_COL[x.hero]}"></i><b>${esc(x.name)}${x.on?'':` · ${T('отошёл')}`}</b><em>${fmt(x.dmg)}</em></span></div>`).join(''); }
function dngResultHTML(m){
  const I=DNG_INFO[m.dg], won=m.state==='won', lead=m.leader===m.me, R=DNG.reward&&DNG.reward.runId===m.runId?DNG.reward:null;
  let h=`<div class="dgres ${won?'win':'lose'}" style="--dc:${I.col}"><img src="${monIcon(I.bossMob,true)}" alt=""><b>${won?T('Победа!'):T('Поражение')}</b><small>${I.name}${m.time!=null?` · ${mmss(m.time)}`:''}</small>
    ${won?(R&&R.lines?`<div class="dgrl">${R.lines.map(([ic,t,c])=>`<div><span>${ic}</span><em style="color:${c}">${t}</em></div>`).join('')}</div>`:R&&R.limit?`<p>${T("Лимит наград на сегодня исчерпан")} (${DNG_DAY}/${DNG_DAY})</p>`:''):`<p>${T("Время вышло. Соберите группу сильнее или зовите больше игроков.")}</p>`}</div>`;
  h+=`<div class="dgsec">${T("Урон группы")}</div><div class="dgmeter">${dngMeterHTML(m)}</div>`;
  h+=lead?`<button class="crbtn" data-dgagain="1">↻ ${T("Ещё раз этой группой")}</button>`:`<p class="dgwait">${T("Лидер может начать заново")}</p>`;
  return h+`<div class="dgbtns"><button class="sec-btn" data-dgleave="1">${T("Покинуть группу")}</button></div>`;
}
function dngHTML(){
  if(!DNG.dungeons){ if(!DNG.busy) dngLoad(); return `<p class="dgempty">${DNG.err||T('Загрузка…')}</p>`; }
  const m=DNG.mine, err=DNG.err&&!m?`<p class="dgerr">${DNG.err}</p>`:'';
  if(!m) return err+dngListHTML();
  return m.state==='lobby'?dngLobbyHTML(m):m.state==='fight'?dngFightHTML(m):dngResultHTML(m);
}
function dngUpdate(){   // обновить цифры боя без перерисовки (чтобы не сбивать нажатия)
  const m=DNG.mine; if(!m||!sheetOpen||S.tab!=='dng') return;
  if(m.state==='fight'){ const d=dngDef(m.dg), i=Math.min(m.stage,3);
    const tb=$('dgTimeBar'); if(tb){ tb.style.width=100*(m.left||0)/d.limit+'%'; $('dgTime').textContent=mmss(m.left||0); }
    const hb=$('dgHpBar'); if(hb){ hb.style.width=100*m.hp[i]/m.max[i]+'%'; $('dgHp').textContent=`${fmt(m.hp[i])} / ${fmt(m.max[i])}`; }
    const mt=$('dgMeter'); if(mt) mt.innerHTML=dngMeterHTML(m); }
}
$('list').addEventListener('click',ev=>{
  const t=ev.target.closest('#dgTap');
  if(t){ const m=DNG.mine; if(!m||m.state!=='fight') return; DNG.taps++; SND.play('hit');
    const me=m.members.find(x=>x.uid===m.me), f=document.createElement('i'); f.className='dgfl'; f.textContent='+'+fmt((me?me.dps:0)*DNG_TAP);
    f.style.left=(20+Math.random()*60)+'%'; t.appendChild(f); setTimeout(()=>f.remove(),800);
    t.classList.remove('hit'); void t.offsetWidth; t.classList.add('hit'); return; }
  const g=a=>ev.target.closest(`[data-${a}]`);
  let b;
  if((b=g('dgnew'))&&!b.disabled) return dngAct('create',Object.assign({dg:b.dataset.dgnew},meBody()));
  if((b=g('dgjoin'))&&!b.disabled) return dngAct('join',Object.assign({id:b.dataset.dgjoin},meBody()));
  if((b=g('dgstart'))&&!b.disabled) return dngAct('start',{});
  if(g('dgagain')) return dngAct('again',{});
  if((b=g('dgkick'))) return dngAct('kick',{uid:b.dataset.dgkick});
  if((b=g('dgleave'))){ if(DNG.mine&&DNG.mine.state==='fight'&&!b.dataset.sure){ b.dataset.sure=1; b.textContent=T('Точно сбежать? Награды не будет'); return; } return dngAct('leave',{}); }
  if(g('dgcall')){ const m=DNG.mine; if(!m) return; const d=dngDef(m.dg);
    api('chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:`⚔ ${T('Собираю группу в подземелье')} «${DNG_INFO[m.dg].name}» (${m.members.length}/4, ${T('рекорд от')} ${d.need}). ${T('Заходи: Подземелья')}`,hero:S.hero,lvl:S.lvl})})
      .then(r=>banner(r.ok?T('Приглашение отправлено'):T('Не отправлено'),r.ok?T('Сообщение в общем чате'):'',1.4)).catch(()=>{}); return; }
});
