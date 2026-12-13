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
      json(200,{token:key,id:u.id,color:u.color,ban:u.ban,online:onlineCount()});
    });return;
  }
  if(req.url==='/'||req.url==='/index.html'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Encoding':'gzip'});return res.end(page)}
  json(404,{});
}).listen(PORT,()=>console.log('port',PORT));

// ===== Telegram-бот =====
const tg=async(m,p)=>(await fetch(`https://api.telegram.org/bot${TOKEN}/${m}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)})).json();
const kb={keyboard:[['Состояние сервера'],['Забанить','Разбанить'],['Забаненные ID','Изменить ID']],resize_keyboard:true};
const COLORS={'белый':'#ffffff','красный':'#ff4d4d','синий':'#4da6ff','зеленый':'#5dff6b','желтый':'#ffd933','фиолетовый':'#b46cff','розовый':'#ff66c4','оранжевый':'#ff9933'};
let st=null;
function status(){
  const t=Date.now();reqs=reqs.filter(x=>t-x<60000);
  const all=Object.values(db.users),mb=Math.round(process.memoryUsage().rss/1048576),rpm=reqs.length;
  const load=mb>450||rpm>3000?'🔴 серверу очень плохо':mb>350||rpm>1200?'🟡 нагрузка высокая':'🟢 всё хорошо';
  return `Онлайн: ${onlineCount()}\nЗарегистрировано: ${all.length}\nЗабанено: ${all.filter(u=>u.ban).length}\nПамять: ${mb} из 512 МБ\nЗапросов в минуту: ${rpm}\nРаботает: ${Math.round(process.uptime()/60)} мин\nСостояние: ${load}`;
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
