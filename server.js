const http=require('http'),fs=require('fs'),crypto=require('crypto');
const PORT=process.env.PORT||3000,TOKEN=process.env.BOT_TOKEN,ADMIN=8231559792;
const RU=process.env.UPSTASH_REDIS_REST_URL,RT=process.env.UPSTASH_REDIS_REST_TOKEN;
let db={next:10000001,users:{}},online=new Map(),reqs=[],ready=false,dirty=false;
const redis=async cmd=>{const r=await fetch(RU,{method:'POST',headers:{Authorization:'Bearer '+RT},body:JSON.stringify(cmd)});const j=await r.json();if(j.error)throw Error(j.error);return j.result};
async function load(){const s=RU?await redis(['GET','wary']):fs.existsSync('db.json')?fs.readFileSync('db.json','utf8'):null;if(s)db=JSON.parse(s);ready=true}
async function save(){if(!dirty)return;dirty=false;try{const s=JSON.stringify(db);RU?await redis(['SET','wary',s]):fs.writeFileSync('db.json',s)}catch(e){dirty=true;console.error(e.message)}}
setInterval(save,5000);
const byPid=id=>Object.values(db.users).find(u=>u.id===id);
const onlineCount=()=>{const t=Date.now();for(const[k,v]of online)if(t-v>15000)online.delete(k);return online.size};
const page=fs.readFileSync(__dirname+'/index.html.gz');
const ips=new Map();setInterval(()=>ips.clear(),3600000);
http.createServer((req,res)=>{
  const json=(c,o)=>{res.writeHead(c,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type'});res.end(JSON.stringify(o))};
  if(req.method==='OPTIONS')return json(200,{});
  if(req.url==='/health')return json(200,{ok:ready});
  if(req.method==='POST'&&req.url==='/api/ping'){
    let body='';req.on('data',d=>{body+=d;if(body.length>500)req.destroy()});
    req.on('end',()=>{
      if(!ready)return json(503,{});
      let q;try{q=JSON.parse(body)}catch{return json(400,{})}
      reqs.push(Date.now());
      let key=typeof q?.token==='string'&&Object.hasOwn(db.users,q.token)?q.token:null;
      if(!key){
        const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',').pop().trim(),n=(ips.get(ip)||0)+1;ips.set(ip,n);
        if(n>5)return json(429,{});
        key=crypto.randomBytes(24).toString('hex');
        while(byPid(db.next))db.next++;
        db.users[key]={id:db.next++,color:'#ffffff',ban:false};dirty=true;
      }
      const u=db.users[key];if(!u.ban)online.set(key,Date.now());else online.delete(key);
      json(200,{token:key,id:u.id,color:u.color,ban:u.ban,earn:u.earn||0,online:onlineCount()});
    });return;
  }
  if(req.method==='POST'&&req.url==='/api/mp'){
    let body='';req.on('data',d=>{body+=d;if(body.length>8000)req.destroy()});
    req.on('end',()=>{let q;try{q=JSON.parse(body)}catch{return json(400,{})}
      if(!ready||typeof q?.token!=='string'||!Object.hasOwn(db.users,q.token)||db.users[q.token].ban)return json(403,{});
      reqs.push(Date.now());online.set(q.token,Date.now());json(200,mp(q));});return;
  }
  if(req.method==='POST'&&req.url==='/api/market'){
    let body='';req.on('data',d=>{body+=d;if(body.length>2000)req.destroy()});
    req.on('end',()=>{let q;try{q=JSON.parse(body)}catch{return json(400,{})}
      const u=ready&&typeof q?.token==='string'&&Object.hasOwn(db.users,q.token)&&db.users[q.token];
      if(!u||u.ban)return json(403,{err:'Нет доступа'});
      reqs.push(Date.now());const out=market(q,u);save();json(200,out);});return;
  }
  if(req.url==='/'||req.url==='/index.html'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Encoding':'gzip'});return res.end(page)}
  json(404,{});
}).listen(PORT,()=>console.log('port',PORT));

// ===== Онлайн-матч: одна комната, первый игрок ведёт ботов и раунды =====
const room=new Map();let world=null,joined=0;
function mp(q){
  const t=Date.now();for(const[k,p]of room)if(t-p.last>4000)room.delete(k);
  if(!room.size)world=null;
  let me=room.get(q.token);
  if(q.leave){room.delete(q.token);return{}}
  if(q.join){
    room.delete(q.token);
    const used=s=>[...room.values()].filter(p=>p.team===s).map(p=>p.slot);
    let team=q.want==='ct'?'ct':'t';const o=team==='t'?'ct':'t';
    if(used(team).length>=5||used(team).length>used(o).length+1)team=o;
    const slot=[0,1,2,3,4].find(i=>!used(team).includes(i));
    if(slot===undefined)return{full:true};
    if(!room.size)world=null;
    room.set(q.token,{team,slot,key:team+slot,order:++joined,last:t,ev:[],s:null,ping:0,name:''});
    return{team,slot};
  }
  if(!me)return{gone:true};
  me.last=t;me.name=String(q.name||'').replace(/[<>&"'`]/g,'').slice(0,16)||'Игрок';
  me.ping=Math.min(9999,Math.max(0,q.ping|0));me.s=q.s;
  const alive=[...room.values()].filter(p=>t-p.last<2500).sort((a,b)=>a.order-b.order),host=alive[0]===me;
  if(host&&q.w)world=q.w;
  if(!host&&alive[0])for(const e of(Array.isArray(q.ev)?q.ev.slice(0,20):[]))if(alive[0].ev.length<100&&typeof e?.h==='string')alive[0].ev.push({h:e.h,d:e.d,w:e.w,hd:!!e.hd,from:me.key});
  const ev=me.ev.splice(0);
  return{host,online:onlineCount(),world:host?null:world,ev,players:[...room.values()].filter(p=>p!==me).map(p=>({key:p.key,name:p.name,ping:p.ping,s:host?p.s:null}))};
}

// ===== Онлайн-рынок =====
const cleanItem=i=>{const o={};if(!i||typeof i!=='object')return null;
  for(const[k,x]of Object.entries(i).slice(0,16)){if(!/^[a-zA-Z0-9]{1,6}$/.test(k)||k==='id')continue;
    if(typeof x==='number'&&Number.isFinite(x)||typeof x==='boolean')o[k]=x;else if(typeof x==='string')o[k]=x.replace(/[<>&"'`\\]/g,'').slice(0,32)}
  return /^[a-z0-9]{1,12}$/.test(o.w||'')&&Number.isInteger(o.r)&&o.r>=0&&o.r<=5?o:null};
function market(q,u){
  const m=db.market||(db.market=[]);
  if(q.a==='list')return{list:m.map(l=>({id:l.id,item:l.item,price:l.price,seller:(Object.values(db.users).find(x=>x===db.users[l.owner])||{}).id,mine:db.users[l.owner]===u}))};
  if(q.a==='claim'){const gold=u.earn||0;u.earn=0;dirty=true;return{gold}}
  if(q.a==='sell'){const item=cleanItem(q.item),price=Math.floor(q.price);
    if(!item||!(price>=10&&price<=1000000))return{err:'Неверный скин или цена'};
    if(m.length>=2000||m.filter(l=>l.owner===q.token).length>=10)return{err:'Лимит: 10 лотов на игрока'};
    m.push({id:crypto.randomBytes(8).toString('hex'),owner:q.token,item,price});dirty=true;return{ok:true}}
  const i=m.findIndex(l=>l.id===q.lid),l=m[i];if(!l)return{err:'Лот уже продан'};
  const mine=l.owner===q.token;
  if(q.a==='cancel'&&mine){m.splice(i,1);dirty=true;return{item:l.item}}
  if(q.a==='buy'&&!mine){m.splice(i,1);const s=db.users[l.owner];if(s)s.earn=(s.earn||0)+Math.floor(l.price*.9);dirty=true;return{item:l.item,price:l.price}}
  return{err:'Нельзя'};
}

// ===== Telegram-бот =====
const tg=async(m,p)=>(await fetch(`https://api.telegram.org/bot${TOKEN}/${m}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)})).json();
const kb={keyboard:[['Состояние сервера'],['Забанить','Разбанить'],['Забаненные ID','Изменить ID']],resize_keyboard:true};
const COLORS={'белый':'#ffffff','красный':'#ff4d4d','синий':'#4da6ff','зеленый':'#5dff6b','желтый':'#ffd933','фиолетовый':'#b46cff','розовый':'#ff66c4','оранжевый':'#ff9933'};
let st=null;
function status(){
  const t=Date.now();reqs=reqs.filter(x=>t-x<60000);
  const all=Object.values(db.users),mb=Math.round(process.memoryUsage().rss/1048576),rpm=reqs.length;
  const load=mb>450||rpm>9000?'🔴 серверу очень плохо':mb>350||rpm>5000?'🟡 нагрузка высокая':'🟢 всё хорошо';
  return `Онлайн: ${onlineCount()}\nВ матче: ${room.size}\nЗарегистрировано: ${all.length}\nЗабанено: ${all.filter(u=>u.ban).length}\nПамять: ${mb} из 512 МБ\nЗапросов в минуту: ${rpm}\nРаботает: ${Math.round(process.uptime()/60)} мин\nСостояние: ${load}`;
}
function handle(text){
  if(text==='/start'){st=null;return'Панель управления'}
  if(text==='Состояние сервера'){st=null;return status()}
  if(text==='Забаненные ID'){st=null;return Object.values(db.users).filter(u=>u.ban).map(u=>u.id).join('\n').slice(0,4000)||'Банов нет'}
  if(text==='Забанить'){st={a:'ban'};return'Пришли ID игрока'}
  if(text==='Разбанить'){st={a:'unban'};return'Пришли ID игрока'}
  if(text==='Изменить ID'){st={a:'old'};return'Напиши ID, который меняем (свой или чужой)'}
  if(!st)return'Выбери кнопку';
  if(st.a==='color'){
    const c=COLORS[text.toLowerCase().replace(/ё/g,'е')]||(/^#[0-9a-f]{6}$/i.test(text)?text:null);
    if(!c)return'Цвет: '+Object.keys(COLORS).join(', ')+' или #ff0000';
    const u=byPid(st.old);if(!u||(st.nw!==st.old&&byPid(st.nw))){st=null;return'ID уже занят или не найден'}
    u.id=st.nw;u.color=c;dirty=true;st=null;return'Готово: '+u.id;
  }
  const n=/^\d{1,12}$/.test(text)?Number(text):null;
  if(n===null)return'ID состоит только из цифр';
  if(st.a==='new'){if(n!==st.old&&byPid(n))return'Этот ID занят, напиши другой';st={a:'color',old:st.old,nw:n};return'Какой цвет? '+Object.keys(COLORS).join(', ')}
  const u=byPid(n);if(!u)return'Такого ID нет';
  if(st.a==='old'){st={a:'new',old:n};return'На какой поменять?'}
  u.ban=st.a==='ban';dirty=true;st=null;return(u.ban?'Забанен ':'Разбанен ')+n;
}
async function bot(){
  let off=0;
  for(;;){
    try{
      const r=await tg('getUpdates',{offset:off,timeout:30});
      if(!r.ok){console.error('Telegram:',r.description);await new Promise(f=>setTimeout(f,5000));continue}
      for(const up of r.result){
        off=up.update_id+1;const m=up.message;
        if(!m?.text||m.from.id!==ADMIN||m.chat.type!=='private')continue;
        const out=handle(m.text.trim());await save();
        await tg('sendMessage',{chat_id:m.chat.id,text:out,reply_markup:kb});
      }
    }catch(e){console.error(e.message);await new Promise(f=>setTimeout(f,5000))}
  }
}
load().then(()=>TOKEN&&bot()).catch(e=>{console.error('База не загрузилась:',e.message);process.exit(1)});
