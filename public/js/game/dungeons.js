/* ---------- подземелья для группы живых игроков ----------
   Сервер (server/dungeons.js) держит группы и ведёт бой в реальном времени; клиент получает кадры
   потоком SSE (запасной путь — опрос раз в секунду) и рисует бой всей группы на главном холсте.
   Пока вкладка игры скрыта, поток закрыт — герой «отошёл» и не атакует.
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
const DNG_DAY=5;
const DNG={dungeons:null,parties:[],mine:null,key:'',err:'',busy:false,reward:null,listT:0,polling:false,es:null,esOk:false,esErr:0,poll:false,hbT:0,live:false};
/* умения в бою: у каждого класса своё + лечебное зелье у всех (cd как на сервере) */
const DSK={nova:{name:T('Взрыв бездны'),cd:10,cls:'mage'},taunt:{name:T('Провокация'),cd:12,cls:'tank'},execute:{name:T('Смертельный удар'),cd:10,cls:'asn'},volley:{name:T('Град стрел'),cd:10,cls:'sam'},heal:{name:T('Лечебное зелье'),cd:20}};
const CLS_DSK={mage:'nova',tank:'taunt',asn:'execute',sam:'volley'};
const dngSt=()=>{ const s=S.dng||(S.dng={done:[],day:'',n:0}); const d=new Date().toISOString().slice(0,10); if(s.day!==d){ s.day=d; s.n=0; } return s; };
const dngDef=id=>DNG.dungeons&&DNG.dungeons.find(d=>d.id===id);
function meBody(){ const b=buff.power; buff.power=0;
  const o={hero:S.hero,lvl:S.lvl,best:S.best,dps:Math.round(st.dps()),atk:st.atk(),aps:st.aps(),crit:st.crit(),critM:st.critM(),hp:Math.round(st.maxHp())};
  buff.power=b; return o; }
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

/* ---------- связь с сервером: поток SSE, запасной опрос ---------- */
function dngKey(m){ return m?[m.id,m.state,m.leader,m.stage,m.members.map(x=>x.uid+(x.on?1:0)).join(',')].join('|'):''; }
function dngSet(m){
  DNG.mine=m;
  if(m) dngConnect(); else dngDisconnect();
  if(m&&m.state==='won') dngGrant(m);
  if(m&&m.state==='fight'&&!DNG.live) dngLiveStart(m);
  if(DNG.live&&(!m||m.state!=='fight')) dngLiveEnd(m);
  if(DNG.live) dngHudParty();
  const k=dngKey(m); if(k!==DNG.key){ DNG.key=k; if(sheetOpen&&S.tab==='dng') renderPanel(); }
  $('dngDot').hidden=!m;
}
function dngConnect(){
  if(DNG.es||DNG.poll||!DNG.mine||document.hidden||typeof EventSource==='undefined'){ if(typeof EventSource==='undefined') DNG.poll=true; return; }
  const es=new EventSource('api/dng/stream'+(AUTH.token?'?t='+encodeURIComponent(AUTH.token):'')); DNG.es=es;
  es.addEventListener('view',ev=>{ DNG.esOk=true; DNG.esErr=0; const v=JSON.parse(ev.data); if(!v){ dngDisconnect(); DNG.mine=null; dngLoad(); return; } dngSet(v); });
  es.addEventListener('f',ev=>{ DNG.esOk=true; dngFrame(JSON.parse(ev.data)); });
  es.onerror=()=>{ DNG.esErr++; if(!DNG.esOk&&DNG.esErr>=3){ dngDisconnect(); DNG.poll=true; } };   // поток не проходит — опрашиваем
}
function dngDisconnect(){ if(DNG.es){ DNG.es.close(); DNG.es=null; } }
document.addEventListener('visibilitychange',()=>{ if(document.hidden) dngDisconnect(); else if(DNG.mine) dngConnect(); });
async function dngLoad(){ try{ const j=await dngReq(''); DNG.dungeons=j.dungeons; DNG.parties=j.parties||[]; DNG.err=''; DNG.key='~'; dngSet(j.mine); if(j.f) dngFrame(j.f); }
  catch(e){ DNG.err=T('Нет связи с сервером'); if(sheetOpen&&S.tab==='dng') renderPanel(); } }
async function dngPoll(){
  if(DNG.polling||document.hidden) return;
  if(!DNG.mine){ if(sheetOpen&&S.tab==='dng'&&Date.now()-DNG.listT>5000){ DNG.listT=Date.now(); dngLoad(); } return; }
  // с потоком — только редкий «пульс» в лобби (свежие параметры героя); без потока — каждую секунду
  if(!DNG.poll&&(DNG.mine.state!=='lobby'||Date.now()-DNG.hbT<4000)) return;
  DNG.polling=true; DNG.hbT=Date.now();
  try{ const j=await dngReq('poll',meBody()); if(!j.mine){ DNG.parties=j.parties||[]; DNG.key='~'; } dngSet(j.mine); if(j.f&&DNG.poll) dngFrame(j.f); }
  catch(e){}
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
function dngFightHTML(m){ const I=DNG_INFO[m.dg];
  return `<div class="dgres" style="--dc:${I.col}"><img src="${monIcon(I.bossMob,true)}" alt=""><b style="color:var(--parch)">${T("Бой идёт")}</b><small>${I.name}</small></div><button class="crbtn" data-dgback="1">⚔ ${T("Вернуться в бой")}</button>`; }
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
$('list').addEventListener('click',ev=>{
  const g=a=>ev.target.closest(`[data-${a}]`);
  let b;
  if((b=g('dgnew'))&&!b.disabled) return dngAct('create',Object.assign({dg:b.dataset.dgnew},meBody()));
  if((b=g('dgjoin'))&&!b.disabled) return dngAct('join',Object.assign({id:b.dataset.dgjoin},meBody()));
  if((b=g('dgstart'))&&!b.disabled) return dngAct('start',{});
  if(g('dgagain')) return dngAct('again',{});
  if(g('dgback')){ setSheet(false); return; }
  if((b=g('dgkick'))) return dngAct('kick',{uid:b.dataset.dgkick});
  if((b=g('dgleave'))){ if(DNG.mine&&DNG.mine.state==='fight'&&!b.dataset.sure){ b.dataset.sure=1; b.textContent=T('Точно сбежать? Награды не будет'); return; } return dngAct('leave',{}); }
  if(g('dgcall')){ const m=DNG.mine; if(!m) return; const d=dngDef(m.dg);
    api('chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:`⚔ ${T('Собираю группу в подземелье')} «${DNG_INFO[m.dg].name}» (${m.members.length}/4, ${T('рекорд от')} ${d.need}). ${T('Заходи: Подземелья')}`,hero:S.hero,lvl:S.lvl})})
      .then(r=>banner(r.ok?T('Приглашение отправлено'):T('Не отправлено'),r.ok?T('Сообщение в общем чате'):'',1.4)).catch(()=>{}); return; }
});
