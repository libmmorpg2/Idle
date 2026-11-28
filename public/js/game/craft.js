/* ---------- ресурсы и крафт ----------
   Ресурсы падают с монстров (dropRes в dropLoot) и копятся в S.res.
   Руда падает везде, у каждой локации свой материал, сердца — только с боссов.
   Ресурсы лежат в сумке стопками. Во вкладке «Крафт» (кнопка под «Магазином») за ресурсы создаются снаряжение, свитки, осколки, зелья, книги, питомцы и плащи.
   Шансы и цены — в RES_DROP и рецептах ниже. */
const RES=[
  {id:'ore',  name:T('Железная руда'),    col:'#b8c0cc',dk:'#5e6672',hi:'#ffffff',map:"............|....####....|...#oo###...|..#oo#####..|..#o####o##.|.##########.|.###o#####..|..######o#..|...#####....|............|............|............"},
  {id:'hide', name:T('Звериная шкура'),   col:'#c08a52',dk:'#6e4626',hi:'#e8c08a',map:"............|.##......##.|.###....###.|..########..|..#oo##oo#..|..########..|..########..|...######...|...##..##...|..##....##..|............|............"},
  {id:'bone', name:T('Древняя кость'),    col:'#e8e0c8',dk:'#8a8066',hi:'#ffffff',map:"............|.##......##.|#oo#....#oo#|.##o#..#o##.|...o####o...|....####....|...o####o...|.##o#..#o##.|#oo#....#oo#|.##......##.|............|............"},
  {id:'moon', name:T('Лунный кристалл'),  col:'#7ac8ff',dk:'#2a5a9a',hi:'#e8f8ff',map:".....##.....|....#oo#....|....#o##....|...#o####...|...#o####...|..#o######..|..#o######..|..##########|...######...|....####....|.....##.....|............"},
  {id:'shade',name:T('Сгусток тьмы'),     col:'#9a5cff',dk:'#3a1a70',hi:'#e0c8ff',map:"............|....####....|..##oo####..|.##o######..|.#o########.|.##########.|.##########.|..########..|...######...|....#..#....|...#....#...|............"},
  {id:'blood',name:T('Кровавая эссенция'),col:'#ff4a5a',dk:'#7a1020',hi:'#ffd0d4',map:".....##.....|.....##.....|....####....|....#o##....|...#o####...|..#o######..|..#o######..|..########..|..########..|...######...|....####....|............"},
  {id:'core', name:T('Сердце босса'),     col:'#ffb04a',dk:'#8a3a10',hi:'#fff2c0',map:"............|..###..###..|.#oo####o##.|.#o#######..|.##########.|.##########.|..########..|...######...|....####....|.....##.....|............|............"},
];
const RES_BY=Object.fromEntries(RES.map(r=>[r.id,r]));
const LOC_RES={forest:'hide',ash:'bone',moon:'moon',shadow:'shade',blood:'blood'};
/* шанс за одно убийство: руда, материал своей локации, материал прошлой локации; боссы дают пачку */
const RES_DROP={ore:0.15,loc:0.10,prev:0.04,boss:{ore:[4,8],loc:[2,5],core:[1,1]}};
const resSt=()=>S.res||(S.res={});
const resN=id=>(S.res&&S.res[id])||0;
const RES_IC={};
function resIcon(id){ if(RES_IC[id]) return RES_IC[id]; const R=RES_BY[id];
  const c=document.createElement('canvas'); c.width=12; c.height=12; const x=c.getContext('2d');
  R.map.split('|').forEach((row,y)=>{ for(let i=0;i<12;i++){ const ch=row[i]; if(!ch||ch==='.') continue; x.fillStyle=ch==='o'?R.hi:R.col; x.fillRect(i,y,1,1);} });
  x.globalCompositeOperation='source-atop'; x.fillStyle=R.dk; x.fillRect(0,9,12,3); x.globalCompositeOperation='source-over';
  return RES_IC[id]=c.toDataURL(); }
function resDesc(id){ if(id==='ore') return T('Падает с монстров во всех локациях. Нужна почти для любого крафта.');
  if(id==='core') return T('Падает только с боссов. Нужно для редкого крафта.');
  const L=LOCS.find(l=>LOC_RES[l.id]===id); return `${T("Падает с монстров в локации")} «${L.name}». ${T("Используется в крафте.")}`; }
function resAdd(id,n){ if(n<=0) return; const s=resSt(); s[id]=(s[id]||0)+n; }
function locRes(z){ const i=LOCS.indexOf(locOf(z)); return {cur:LOC_RES[LOCS[i].id], prev:i>0?LOC_RES[LOCS[i-1].id]:null}; }
const rInt=([a,b])=>a+Math.floor(Math.random()*(b-a+1));
function dropRes(e){
  const luck=1+petB('luck')/100, {cur,prev}=locRes(S.zone), got=[];
  if(e.boss){ const B=RES_DROP.boss; got.push(['ore',rInt(B.ore)],[cur,rInt(B.loc)],['core',rInt(B.core)]); }
  else {
    if(Math.random()<RES_DROP.ore*luck) got.push(['ore',1]);
    if(Math.random()<RES_DROP.loc*luck) got.push([cur,1]);
    if(prev && Math.random()<RES_DROP.prev*luck) got.push([prev,1]);
  }
  got.forEach(([id,n],k)=>{ resAdd(id,n); const R=RES_BY[id];
    floats.push({x:e.x+rnd(-10,10),y:enemyTop(e)-78-k*11,text:`+${n} ${R.name}`,col:R.col,size:9,life:1.4,vy:-20});
    for(let i=0;i<5;i++) parts.push({x:e.x,y:enemyY(e)-6,vx:rnd(-30,30),vy:rnd(-90,-40),life:rnd(.4,.8),max:.8,col:R.col,s:1.5,g:160}); });
  if(got.length && sheetOpen && (S.tab==='bag'||S.tab==='craft')) renderPanel();
}
/* ресурсы за офлайн: та же средняя добыча, что и в бою */
function offlineRes(kills,z){ const {cur,prev}=locRes(z), out={};
  const roll=ex=>Math.floor(ex)+(Math.random()<ex%1?1:0);
  out.ore=roll(kills*RES_DROP.ore); out[cur]=roll(kills*RES_DROP.loc); if(prev) out[prev]=roll(kills*RES_DROP.prev);
  for(const k in out) if(!out[k]) delete out[k]; return out; }

/* ---------- рецепты ---------- */
const CR_GEAR=[   // по редкости
  {ore:10, hide:5},
  {ore:25, hide:15, bone:5},
  {ore:60, bone:25, moon:10},
  {ore:150,moon:40, shade:15, core:3},
  {ore:400,shade:80,blood:30, core:10},
  {ore:1000,shade:150,blood:150,core:30},
];
const crGold=(rar,m=1)=>Math.round(eGold(Math.max(1,S.zone))*25*(rar+1)*(rar+1)*m);
function gearCost(rar){ return Object.assign({gold:crGold(rar)},CR_GEAR[rar]); }
function ownCost(rar){ const c={gold:crGold(rar,4)}; for(const k in CR_GEAR[rar]) c[k]=CR_GEAR[rar][k]*3; return c; }   // питомцы и плащи
const CR_CONS=[
  {id:'stone',icon:()=>STONE_ICON,name:()=>T('Осколок души'),col:'#7af0ff',desc:()=>T('Для улучшений героя'),cost:()=>({ore:15,hide:10}),give:()=>{ S.stones=(S.stones||0)+1; },stack:'stone'},
  {id:'scr0',icon:()=>scrollIcon(0),name:()=>T('Свиток заточки'),col:'#ffd27a',desc:()=>T('При провале вещь сгорает'),cost:()=>({ore:25,bone:8}),give:()=>{ S.inv.scr.n++; },stack:'scr0'},
  {id:'scr1',icon:()=>scrollIcon(1),name:()=>T('Безопасный свиток'),col:'#5ff0ff',desc:()=>T('При провале заточка −1'),cost:()=>({ore:60,shade:10,core:1}),give:()=>{ S.inv.scr.s++; },stack:'scr1'},
  {id:'book',icon:()=>bookIcon(S.hero,'a0'),name:()=>T('Книга навыка'),col:'#f3d27a',desc:()=>`${T("Случайная книга для класса")} ${HEROES[S.hero].name}`,cost:()=>({ore:100,moon:20,shade:10,core:2}),give:()=>craftBook(),stack:'book'},
  ...POTS.map(p=>({id:'pot:'+p.id,icon:()=>potIcon(p.col),name:()=>p.name,col:p.col,desc:()=>p.desc,cost:()=>({ore:5,hide:10,bone:5}),give:()=>{ const s=potSt(); s.own[p.id]=(s.own[p.id]||0)+1; }})),
];
function craftBook(){ const c=S.hero, keys=[...SKS[c].map((s,i)=>'a'+i),...PSV[c].map(p=>'p'+p.id)];
  const want=keys.filter(k=>!isL(c,k)), pool=want.length?want:keys, key=pool[Math.floor(Math.random()*pool.length)];
  S.books[c][key]=(S.books[c][key]||0)+1; return `${T("Книга:")} ${bookName(c,key)}`; }

const canPay=c=>Object.keys(c).every(k=>k==='gold'?S.gold>=c[k]:resN(k)>=c[k]);
function pay(c){ for(const k in c){ if(k==='gold') S.gold-=c[k]; else S.res[k]-=c[k]; } }
function costHTML(c){ return `<div class="crcost">${Object.keys(c).map(k=>{ const have=k==='gold'?S.gold:resN(k), lack=have<c[k];
  return `<span class="${lack?'lack':''}" title="${k==='gold'?T('Золото'):RES_BY[k].name}">${k==='gold'?'<span class="coin"></span>':`<img src="${resIcon(k)}" alt="">`}${k==='gold'?fmt(c[k]):`${fmt(have)}/${fmt(c[k])}`}</span>`; }).join('')}</div>`; }

/* ---------- интерфейс: вкладка «Крафт» ---------- */
let CR_CAT='gear', CR_SLOT='weapon', CR_RAR=0;
function craftHTML(){
  let h=`<div class="frame crres-f" style="margin-top:12px"><div class="ftitle">${T("Ресурсы")}</div><div class="crres">${RES.map(R=>`<div class="crr" title="${R.name}"><img src="${resIcon(R.id)}" alt=""><b style="color:${R.col}">${fmt(resN(R.id))}</b><small>${R.name}</small></div>`).join('')}</div>
    <p class="crhint">${T("Ресурсы падают с монстров: руда — везде, остальное — в своей локации, сердца — только с боссов.")} ${T("Здесь:")} ${(()=>{ const {cur,prev}=locRes(S.zone); return [RES_BY.ore,RES_BY[cur],prev&&RES_BY[prev]].filter(Boolean).map(R=>`<img src="${resIcon(R.id)}" alt="">${R.name}`).join(', '); })()}</p></div>`;
  const cat=(id,l)=>`<button class="chip ${CR_CAT===id?'on':''}" data-crcat="${id}">${l}</button>`;
  h+=`<div class="chips crcats">${cat('gear',T('Снаряжение'))}${cat('cons',T('Расходники'))}${cat('pet',T('Питомцы'))}${cat('cape',T('Плащи'))}</div>`;
  if(CR_CAT==='gear'){
    const lvl=Math.max(1,S.zone), L=locOf(lvl), c=gearCost(CR_RAR), R=RAR[CR_RAR];
    h+=`<div class="frame crgear"><div class="ftitle">${T("Кузница")}</div>
      <div class="crslots">${SLOTS.map(s=>`<button class="slot r${CR_RAR} ${CR_SLOT===s?'sel':''}" data-crslot="${s}" aria-label="${SLOT_RU[s]}"><img src="${itemIcon(S.hero,s,CR_RAR)}" alt=""></button>`).join('')}</div>
      <div class="crrars">${RAR.map((r,i)=>`<button class="${CR_RAR===i?'on':''}" data-crrar="${i}" style="--rc:${r.col}">${r.name}</button>`).join('')}</div>
      <div class="crout"><div class="ic"><img src="${itemIcon(S.hero,CR_SLOT,CR_RAR)}" alt=""></div><div><b style="color:${R.col}">${gradeName(S.hero,CR_SLOT,CR_RAR)}</b><small>${R.name} · ${SLOT_RU[CR_SLOT]} ${T("· ур.")} ${lvl} · ${HEROES[S.hero].name}</small><small>${T("Комплект:")} ${L.name} · ${T("параметры случайные")}</small></div></div>
      ${costHTML(c)}<button class="pbtn crgo" data-craft="gear" ${canPay(c)?'':'disabled'}>⚒ ${T("Выковать")}</button></div>`;
  } else if(CR_CAT==='cons'){
    h+=`<div class="crlist">`+CR_CONS.map(r=>{ const c=r.cost();
      return `<div class="crrow"><img class="cri" src="${r.icon()}" alt=""><div class="info"><b style="color:${r.col}">${r.name()}</b><small>${r.desc()}</small>${costHTML(c)}</div><button class="pbtn" data-craft="${r.id}" ${canPay(c)?'':'disabled'}>${T("Создать")}</button></div>`; }).join('')+`</div>`;
  } else {
    const K=KIND[CR_CAT], so=K.st();
    h+=`<div class="crlist">`+K.list().map(P=>{ const c=ownCost(P.rar), has=!!so.own[P.id];
      return `<div class="crrow r${P.rar}"><img class="cri big" src="${K.icon(P)}" alt=""><div class="info"><b style="color:${RAR[P.rar].col}">${P.name}</b><small>${RAR[P.rar].name} · ${Object.entries(P.buff).map(([k,v])=>`${PB_TXT[k][0]} +${v}${PB_TXT[k][1]}`).join(', ')}</small>${has?'':costHTML(c)}</div>${has?`<button class="pbtn on" disabled>${T("Есть")}</button>`:`<button class="pbtn" data-craft="${CR_CAT}:${P.id}" ${canPay(c)?'':'disabled'}>${T("Создать")}</button>`}</div>`; }).join('')+`</div>`;
  }
  return h;
}
function craftDo(id){
  const full=()=>{ banner(T('Сумка полна'),T('Освободи место'),1.4); };
  if(id==='gear'){ const c=gearCost(CR_RAR); if(!canPay(c)) return; if(bagUsed()>=BAG_MAX) return full();
    pay(c); const lvl=Math.max(1,S.zone), it=makeItem(S.hero,CR_SLOT,CR_RAR,lvl,locOf(lvl).id); S.inv.bag.push(it); prof().i++;
    SND.play(CR_RAR>=2?'loot':'buy',CR_RAR); save(); renderPanel(); openItem(it,false); return; }
  const [k,pid]=id.split(':');
  if((k==='pet'||k==='cape')&&pid){ const K=KIND[k], P=K.list().find(x=>x.id===pid), so=K.st(); if(!P||so.own[pid]) return;
    const c=ownCost(P.rar); if(!canPay(c)) return; if(bagUsed()>=BAG_MAX) return full();
    pay(c); so.own[pid]=1; SND.play('buy'); banner(T('Создано'),P.name,1.6); save(); renderPanel(); return; }
  const r=CR_CONS.find(x=>x.id===id); if(!r) return; const c=r.cost(); if(!canPay(c)) return;
  if(r.stack && !stackList().some(s=>r.stack==='book'?s.c===S.hero:s.id===r.stack) && bagUsed()>=BAG_MAX) return full();
  pay(c); const name=r.give()||r.name(); SND.play('buy'); banner(T('Создано'),name,1.4); save(); renderPanel();
}
$('list').addEventListener('click',ev=>{
  const cc=ev.target.closest('[data-crcat]'); if(cc){ CR_CAT=cc.dataset.crcat; renderPanel(); return; }
  const cs=ev.target.closest('[data-crslot]'); if(cs){ CR_SLOT=cs.dataset.crslot; renderPanel(); return; }
  const cr=ev.target.closest('[data-crrar]'); if(cr){ CR_RAR=+cr.dataset.crrar; renderPanel(); return; }
  const cd=ev.target.closest('[data-craft]'); if(cd&&!cd.disabled){ craftDo(cd.dataset.craft); return; }
});
