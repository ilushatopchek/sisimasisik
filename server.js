const http=require('http'),fs=require('fs'),crypto=require('crypto');
const PORT=process.env.PORT||3000,TOKEN=process.env.BOT_TOKEN,OWNER=8231559792,ADMINS=[8231559792,8919332854];
const RU=process.env.UPSTASH_REDIS_REST_URL,RT=process.env.UPSTASH_REDIS_REST_TOKEN;
let db={next:10000001,users:{},market:[]},online=new Map(),reqs=[],ready=false,dirty=false;
const clean=v=>String(v||'').replace(/[<>&"'`\\]/g,'').trim().slice(0,24);
const redis=async cmd=>{const r=await fetch(RU,{method:'POST',headers:{Authorization:'Bearer '+RT},body:JSON.stringify(cmd)});const j=await r.json();if(j.error)throw Error(j.error);return j.result};
async function load(){const s=RU?await redis(['GET','wary']):fs.existsSync('db.json')?fs.readFileSync('db.json','utf8'):null;if(s)db=JSON.parse(s);db.market=db.market||[];ready=true}
async function save(){if(!dirty)return;dirty=false;try{const s=JSON.stringify(db);RU?await redis(['SET','wary',s]):fs.writeFileSync('db.json',s)}catch(e){dirty=true;console.error(e.message)}}
setInterval(save,5000);
const byPid=id=>Object.values(db.users).find(u=>u.id===id);
const onlineCount=()=>{const t=Date.now();for(const[k,v]of online)if(t-v>15000)online.delete(k);return online.size};
const page=fs.readFileSync(__dirname+'/index.html.gz');

// ===== Вход через Telegram: подпись initData проверяется токеном бота =====
const vc=new Map();
function who(init){
  if(typeof init!=='string'||init.length>3000||!TOKEN)return null;
  const c=vc.get(init);if(c&&Date.now()-c.t<60000)return c.v;
  const p=new URLSearchParams(init),h=p.get('hash');if(!h)return null;p.delete('hash');
  const str=[...p.entries()].sort((a,b)=>a[0]<b[0]?-1:1).map(([k,v])=>k+'='+v).join('\n');
  const sec=crypto.createHmac('sha256','WebAppData').update(TOKEN).digest();
  const ok=crypto.createHmac('sha256',sec).update(str).digest('hex');
  if(h.length!==ok.length||!crypto.timingSafeEqual(Buffer.from(h),Buffer.from(ok)))return null;
  if(Date.now()/1000-Number(p.get('auth_date'))>86400)return null;
  let u;try{u=JSON.parse(p.get('user'))}catch{return null}
  if(!Number.isSafeInteger(u?.id))return null;
  const v={key:'tg'+u.id,tg:u.id,name:clean(u.first_name)};
  if(vc.size>2000)vc.clear();vc.set(init,{t:Date.now(),v});return v;
}
function account(q,create){
  const w=who(q?.token);if(!w)return null;
  let u=db.users[w.key];
  if(!u&&create){while(byPid(db.next))db.next++;u=db.users[w.key]={id:db.next++,color:'#ffffff',ban:false,tg:w.tg,name:w.name};dirty=true}
  return u?{u,key:w.key,tg:w.tg,name:w.name}:null;
}

http.createServer((req,res)=>{
  const json=(c,o)=>{res.writeHead(c,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type'});res.end(JSON.stringify(o))};
  if(req.method==='OPTIONS')return json(200,{});
  if(req.url==='/health')return json(200,{ok:ready});
  const api=['/api/ping','/api/data','/api/mp','/api/market'];
  if(req.method==='POST'&&api.includes(req.url)){
    let body='';req.on('data',d=>{body+=d;if(body.length>(req.url==='/api/data'?250000:8000))req.destroy()});
    req.on('end',()=>{
      if(!ready)return json(503,{});
      let q;try{q=JSON.parse(body)}catch{return json(400,{})}
      const a=account(q,req.url==='/api/ping');
      if(!a)return json(401,{err:'Войди через Telegram-бота'});
      reqs.push(Date.now());
      if(req.url==='/api/ping'){
        if(!a.u.ban)online.set(a.key,Date.now());else online.delete(a.key);
        return json(200,{id:a.u.id,color:a.u.color,ban:a.u.ban,earn:a.u.earn||0,online:onlineCount(),name:a.u.name,adm:ADMINS.includes(a.tg),cheat:a.tg===OWNER});
      }
      if(a.u.ban)return json(403,{err:'Аккаунт забанен'});
      if(req.url==='/api/data'){
        if(q.a==='set'){if(typeof q.data!=='string'||q.data.length>200000)return json(400,{});try{JSON.parse(q.data)}catch{return json(400,{})}a.u.data=q.data;dirty=true;return json(200,{ok:1})}
        return json(200,{data:a.u.data||null});
      }
      q.token=a.key;
      if(req.url==='/api/mp')return json(200,mp(q));
      const out=market(q,a.u);save();return json(200,out);
    });return;
  }
  if(req.url==='/'||req.url==='/index.html'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Encoding':'gzip'});return res.end(page)}
  json(404,{});
}).listen(PORT,()=>console.log('port',PORT));

// ===== Онлайн-матч: одна комната, первый игрок ведёт ботов и раунды =====
const room=new Map();let world=null,joined=0;
function mp(q){
  const t=Date.now();for(const[k,p]of room)if(t-p.last>4000)room.delete(k);
  if(!room.size)world=null;
  const me=room.get(q.token);
  if(q.leave){room.delete(q.token);return{}}
  if(q.join){
    room.delete(q.token);
    const used=s=>[...room.values()].filter(p=>p.team===s).map(p=>p.slot);
    let team=q.want==='ct'?'ct':'t';const o=team==='t'?'ct':'t';
    if(used(team).length>=5||used(team).length>used(o).length+1)team=o;
    const slot=[0,1,2,3,4].find(i=>!used(team).includes(i));
    if(slot===undefined)return{full:true};
    room.set(q.token,{team,slot,key:team+slot,order:++joined,last:t,ev:[],s:null,ping:0,name:''});
    return{team,slot};
  }
  if(!me)return{gone:true};
  me.last=t;me.name=clean(q.name)||'Игрок';
  me.ping=Math.min(9999,Math.max(0,q.ping|0));me.s=q.s;
  const alive=[...room.values()].filter(p=>t-p.last<2500).sort((a,b)=>a.order-b.order),host=alive[0]===me;
  if(host&&q.w)world=q.w;
  if(!host&&alive[0])for(const e of(Array.isArray(q.ev)?q.ev.slice(0,20):[]))if(alive[0].ev.length<100&&typeof e?.h==='string')alive[0].ev.push({h:e.h,d:e.d,w:e.w,hd:!!e.hd,from:me.key});
  const ev=me.ev.splice(0);
  return{host,online:onlineCount(),world:host?null:world,ev,players:[...room.values()].filter(p=>p!==me).map(p=>({key:p.key,name:p.name,ping:p.ping,s:host?p.s:null}))};
}

// ===== Онлайн-рынок: оружие и кейсы =====
const cleanItem=i=>{
  if(!i||typeof i!=='object')return null;
  if(typeof i.cs==='string'&&/^[cb]\d{1,2}$/.test(i.cs))return{cs:i.cs};
  const o={};
  for(const[k,x]of Object.entries(i).slice(0,16)){if(!/^[a-zA-Z0-9]{1,6}$/.test(k)||k==='id')continue;
    if(typeof x==='number'&&Number.isFinite(x)||typeof x==='boolean')o[k]=x;else if(typeof x==='string')o[k]=clean(x)}
  return /^[a-z0-9]{1,12}$/.test(o.w||'')&&Number.isInteger(o.r)&&o.r>=0&&o.r<=6&&o.n?o:null};
const ikey=i=>i.cs?'cs:'+i.cs:i.w+'|'+i.n+'|'+(i.m|0);
const sellerId=l=>db.users[l.owner]?.id;
function market(q,u){
  const m=db.market;
  if(q.a==='claim'){const gold=u.earn||0;u.earn=0;dirty=true;return{gold}}
  if(q.a==='groups'){
    const g=new Map();
    for(const l of m){if((q.cat==='c')!==!!l.item.cs)continue;if(q.cat!=='c'&&Number.isInteger(q.r)&&l.item.r!==q.r)continue;
      const k=ikey(l.item),x=g.get(k);if(!x)g.set(k,{key:k,item:l.item,min:l.price,count:1});else{x.count++;if(l.price<x.min){x.min=l.price;x.item=l.item}}}
    const a=[...g.values()].sort((x,y)=>q.sort==='max'?y.min-x.min:x.min-y.min).slice(0,60);
    return{groups:a};
  }
  if(q.a==='lots'||q.a==='mine'){
    const a=m.filter(l=>q.a==='mine'?l.owner===q.token:ikey(l.item)===q.key).sort((x,y)=>x.price-y.price).slice(0,50);
    return{list:a.map(l=>({id:l.id,item:l.item,price:l.price,seller:sellerId(l),mine:l.owner===q.token}))};
  }
  if(q.a==='sell'){const item=cleanItem(q.item),price=Math.floor(q.price);
    if(!item||!(price>=10&&price<=1000000))return{err:'Неверный предмет или цена'};
    if(m.length>=3000||m.filter(l=>l.owner===q.token).length>=20)return{err:'Лимит: 20 лотов на игрока'};
    m.push({id:crypto.randomBytes(8).toString('hex'),owner:q.token,item,price});dirty=true;return{ok:true}}
  const i=m.findIndex(l=>l.id===q.lid),l=m[i];if(!l)return{err:'Лот уже продан'};
  const mine=l.owner===q.token;
  if(q.a==='cancel'&&mine){m.splice(i,1);dirty=true;return{item:l.item}}
  if(q.a==='buy'&&!mine){m.splice(i,1);const s=db.users[l.owner];if(s)s.earn=(s.earn||0)+Math.floor(l.price*.9);dirty=true;return{item:l.item,price:l.price}}
  return{err:'Нельзя'};
}

// ===== Telegram-бот: панель для админов =====
const tg=async(m,p)=>(await fetch(`https://api.telegram.org/bot${TOKEN}/${m}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)})).json();
const kb={keyboard:[['Состояние сервера'],['Забанить','Разбанить'],['Забаненные ID','Изменить ID']],resize_keyboard:true};
const COLORS={'белый':'#ffffff','красный':'#ff4d4d','синий':'#4da6ff','зеленый':'#5dff6b','желтый':'#ffd933','фиолетовый':'#b46cff','розовый':'#ff66c4','оранжевый':'#ff9933'};
const sts=new Map();
function status(){
  const t=Date.now();reqs=reqs.filter(x=>t-x<60000);
  const all=Object.values(db.users),mb=Math.round(process.memoryUsage().rss/1048576),rpm=reqs.length;
  const load=mb>450||rpm>9000?'🔴 серверу очень плохо':mb>350||rpm>5000?'🟡 нагрузка высокая':'🟢 всё хорошо';
  return `Онлайн: ${onlineCount()}\nВ матче: ${room.size}\nЗарегистрировано: ${all.length}\nЗабанено: ${all.filter(u=>u.ban).length}\nЛотов на рынке: ${db.market.length}\nПамять: ${mb} из 512 МБ\nЗапросов в минуту: ${rpm}\nРаботает: ${Math.round(process.uptime()/60)} мин\nСостояние: ${load}`;
}
function handle(text,uid){
  let st=sts.get(uid)||null;const set=v=>{st=v;sts.set(uid,v)};
  if(text==='/start'){set(null);return'Панель управления'}
  if(text==='Состояние сервера'){set(null);return status()}
  if(text==='Забаненные ID'){set(null);return Object.values(db.users).filter(u=>u.ban).map(u=>u.id).join('\n').slice(0,4000)||'Банов нет'}
  if(text==='Забанить'){set({a:'ban'});return'Пришли ID игрока'}
  if(text==='Разбанить'){set({a:'unban'});return'Пришли ID игрока'}
  if(text==='Изменить ID'){set({a:'old'});return'Напиши ID, который меняем (свой или чужой)'}
  if(!st)return'Выбери кнопку';
  if(st.a==='color'){
    const c=COLORS[text.toLowerCase().replace(/ё/g,'е')]||(/^#[0-9a-f]{6}$/i.test(text)?text:null);
    if(!c)return'Цвет: '+Object.keys(COLORS).join(', ')+' или #ff0000';
    const u=byPid(st.old);if(!u||(st.nw!==st.old&&byPid(st.nw))){set(null);return'ID уже занят или не найден'}
    u.id=st.nw;u.color=c;dirty=true;set(null);return'Готово: '+u.id;
  }
  const n=/^\d{1,12}$/.test(text)?Number(text):null;
  if(n===null)return'ID состоит только из цифр';
  if(st.a==='new'){if(n!==st.old&&byPid(n))return'Этот ID занят, напиши другой';set({a:'color',old:st.old,nw:n});return'Какой цвет? '+Object.keys(COLORS).join(', ')}
  const u=byPid(n);if(!u)return'Такого ID нет';
  if(st.a==='old'){set({a:'new',old:n});return'На какой поменять?'}
  if(ADMINS.includes(u.tg)&&st.a==='ban'){set(null);return'Админа банить нельзя'}
  u.ban=st.a==='ban';dirty=true;set(null);return(u.ban?'Забанен ':'Разбанен ')+n;
}
async function bot(){
  let off=0;
  for(;;){
    try{
      const r=await tg('getUpdates',{offset:off,timeout:30});
      if(!r.ok){console.error('Telegram:',r.description);await new Promise(f=>setTimeout(f,5000));continue}
      for(const up of r.result){
        off=up.update_id+1;const m=up.message;
        if(!m?.text||!ADMINS.includes(m.from.id)||m.chat.type!=='private')continue;
        const out=handle(m.text.trim(),m.from.id);await save();
        await tg('sendMessage',{chat_id:m.chat.id,text:out,reply_markup:kb});
      }
    }catch(e){console.error(e.message);await new Promise(f=>setTimeout(f,5000))}
  }
}
load().then(()=>TOKEN&&bot()).catch(e=>{console.error('База не загрузилась:',e.message);process.exit(1)});
