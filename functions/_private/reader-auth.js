// Server-only reader authentication. Keep all reader data and OTP state in D1.
const ENC = new TextEncoder();
const COOKIE = '__Host-mm_reader';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const BASE = {'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Vary':'Cookie'};
export const responseHeaders = BASE;
export const json = (value, status=200, headers={}) => new Response(JSON.stringify(value), {status,headers:{...BASE,'Content-Type':'application/json; charset=UTF-8',...headers}});
export const problem = (status, error, extra={}) => json({error,...extra},status);
export const articleIdValid = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/.test(id);
export function safeDestination(raw, request) {
  if (typeof raw !== 'string' || raw.length > 500) return '/magazine';
  try {
    const origin = new URL(request.url).origin, u = new URL(raw, origin);
    if (u.origin !== origin || u.username || u.password) return '/magazine';
    const path = u.pathname.replace(/\/$/,'');
    const m = path.match(/^\/magazine\/([^/]+)$/);
    if (m && articleIdValid(decodeURIComponent(m[1]))) return '/magazine/'+encodeURIComponent(decodeURIComponent(m[1]));
    if (['/magazine','/magazine.html'].includes(path)) {
      const article = u.searchParams.get('article');
      if (articleIdValid(article)) return '/magazine/'+encodeURIComponent(article);
      const cat = u.searchParams.get('category');
      return cat && /^[a-zA-Z -]{1,40}$/.test(cat) ? '/magazine?category='+encodeURIComponent(cat) : '/magazine';
    }
  } catch {}
  return '/magazine';
}
export function normalizeHandle(raw) {
  if(typeof raw!=='string') return null;
  const h=raw.trim().replace(/^@/,'').toLowerCase();
  return /^(?!\.)(?!.*\.\.)(?!.*\.$)[a-z0-9_.]{1,30}$/.test(h)?h:null;
}
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function secret(env) {const s=env.MM_READER_SESSION_SECRET||env.COMMENTS_IDENTITY_SECRET; return typeof s==='string'&&s.length>=32?s:null;}
export function configured(env){return !!(env.COMMENTS_DB&&secret(env));}
async function mac(env,purpose,value) {
  const key=await crypto.subtle.importKey('raw',ENC.encode(secret(env)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return b64(new Uint8Array(await crypto.subtle.sign('HMAC',key,ENC.encode('milk-mondays-reader-v1:'+purpose+':'+value))));
}
function equal(a,b){if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
export async function session(env,request){
  if(!configured(env))return null;
  const match=(request.headers.get('Cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='));
  if(!match)return null;
  const token=match.slice(COOKIE.length+1), m=token.match(/^([a-zA-Z0-9_-]{43})\.(\d{10})\.([a-zA-Z0-9_-]{43})$/);
  if(!m)return null;
  const exp=Number(m[2]), now=Math.floor(Date.now()/1000);
  if(exp<=now||exp>now+SESSION_SECONDS+60)return null;
  if(!equal(m[3],await mac(env,'session',m[1]+'.'+m[2])))return null;
  // Revocable server-side reader record. No PII in the cookie.
  return await env.COMMENTS_DB.prepare('SELECT reader_id FROM mm_readers WHERE reader_id=?').bind(m[1]).first();
}
export async function issueCookie(env,readerId){
  const expires=Math.floor(Date.now()/1000)+SESSION_SECONDS, data=readerId+'.'+expires;
  return COOKIE+'='+data+'.'+await mac(env,'session',data)+'; Path=/; Max-Age='+SESSION_SECONDS+'; HttpOnly; Secure; SameSite=Lax';
}
export function sameOrigin(request){
  const origin=request.headers.get('Origin');
  return (!origin||origin===new URL(request.url).origin) && request.headers.get('Sec-Fetch-Site')!=='cross-site';
}
export async function readJson(request) {
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||'')||!request.body)throw Error('invalid');
  const reader=request.body.getReader();let size=0, parts=[];
  try {while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2048){await reader.cancel();throw Error('invalid');}parts.push(value);}}finally{reader.releaseLock();}
  const data=new Uint8Array(size);let off=0;for(const p of parts){data.set(p,off);off+=p.length;}
  return JSON.parse(new TextDecoder().decode(data));
}
export async function ensureTables(env) {
  await env.COMMENTS_DB.batch([
    env.COMMENTS_DB.prepare('CREATE TABLE IF NOT EXISTS mm_readers (reader_id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, instagram_handle TEXT NOT NULL, created_at INTEGER NOT NULL, verified_at INTEGER NOT NULL)'),
    env.COMMENTS_DB.prepare('CREATE TABLE IF NOT EXISTS mm_reader_otp (id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, instagram_handle TEXT NOT NULL, digest TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0)'),
    env.COMMENTS_DB.prepare('CREATE TABLE IF NOT EXISTS mm_reader_rate (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)')
  ]);
}
async function limit(db,bucket,expires,max) {
  const r=await db.prepare('INSERT INTO mm_reader_rate(bucket,count,expires) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 WHERE count<? RETURNING count').bind(bucket,expires,max).first();
  return !!r;
}
async function cooldown(db,bucket,now){
  const r=await db.prepare('INSERT INTO mm_reader_rate(bucket,count,expires) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=1,expires=excluded.expires WHERE mm_reader_rate.expires<=? RETURNING count').bind(bucket,now+60000,now).first();
  return !!r;
}
function emailCode(){
  // Rejection sampling avoids modulo bias.
  const arr=new Uint32Array(1);do{crypto.getRandomValues(arr);}while(arr[0]>=4294000000);
  return String(arr[0]%1000000).padStart(6,'0');
}
export async function startOtp({request,env}){
  if(!sameOrigin(request))return problem(403,'Request not permitted.');
  if(!configured(env)||!env.BREVO_API_KEY)return problem(503,'Email verification is temporarily unavailable.');
  let b;try{b=await readJson(request);}catch{return problem(400,'Invalid request.');}
  const name=typeof b?.to_name==='string'?b.to_name.trim():'', email=typeof b?.to_email==='string'?b.to_email.trim().toLowerCase():'', handle=normalizeHandle(b?.instagram_handle);
  if(name.length<2||name.length>80||/[\x00-\x1f\x7f]/.test(name)||email.length>200||!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,63}$/.test(email)||!handle)return problem(400,'Enter your name, a valid email and Instagram handle.');
  const now=Date.now(), db=env.COMMENTS_DB;
  try{
    await ensureTables(env);
    const emailKey=await mac(env,'rate-email',email), ipKey=await mac(env,'rate-ip',request.headers.get('CF-Connecting-IP')||'unknown');
    const hour=Math.floor(now/3600000), day=Math.floor(now/86400000);
    // Limit attempts by email and IP, and preserve the free mail quota.
    if(!await cooldown(db,'cool:'+emailKey,now))return problem(429,'Please wait 60 seconds before requesting another code.');
    if(!await limit(db,'email:'+emailKey+':'+day,(day+1)*86400000,5) ||
       !await limit(db,'ip:'+ipKey+':'+hour,(hour+1)*3600000,25) ||
       !await limit(db,'global:'+day,(day+1)*86400000,180))return problem(429,'Too many code requests. Please try again later.');
    await db.batch([
      db.prepare('DELETE FROM mm_reader_rate WHERE bucket IN (SELECT bucket FROM mm_reader_rate WHERE expires<? LIMIT 50)').bind(now),
      db.prepare('DELETE FROM mm_reader_otp WHERE id IN (SELECT id FROM mm_reader_otp WHERE expires<? LIMIT 50)').bind(now),
      db.prepare('UPDATE mm_reader_otp SET used=1 WHERE email=? AND used=0').bind(email)
    ]);
    const id=b64(crypto.getRandomValues(new Uint8Array(32))), code=emailCode(), digest=await mac(env,'otp',id+':'+code);
    await db.prepare('INSERT INTO mm_reader_otp(id,email,name,instagram_handle,digest,expires) VALUES(?,?,?,?,?,?)').bind(id,email,name,handle,digest,now+600000).run();
    const escape=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const sent=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json','Accept':'application/json','api-key':env.BREVO_API_KEY},body:JSON.stringify({sender:{name:env.BREVO_SENDER_NAME||'Milk Mondays',email:env.BREVO_SENDER_EMAIL||'milkmondaysbiz@gmail.com'},to:[{name,email}],subject:'Your Milk Mondays sign-in code',htmlContent:'<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px"><p>Hi '+escape(name)+',</p><p>Your one-time access code for Milk Mondays:</p><p style="font-size:28px;font-weight:bold;letter-spacing:4px;text-align:center;padding:16px;background:#FAF9F6;border:1px solid #121212">'+code+'</p><p>This code expires in 10 minutes. If you did not request this, you can safely ignore this email.</p><p>Milk Mondays</p></div>'})});
    if(!sent.ok){await db.prepare('DELETE FROM mm_reader_otp WHERE id=?').bind(id).run(); return problem(502,'Could not send the verification email. Please try again shortly.');}
    return json({success:true,challenge_id:id,expires_in:600,resend_after:60});
  }catch{return problem(503,'Email verification is temporarily unavailable. Please try again shortly.');}
}
export async function verifyOtp({request,env}){
  if(!sameOrigin(request))return problem(403,'Request not permitted.');
  if(!configured(env))return problem(503,'Verification is temporarily unavailable.');
  let b;try{b=await readJson(request);}catch{return problem(400,'Invalid request.');}
  if(!/^[a-zA-Z0-9_-]{43}$/.test(b?.challenge_id||'')||typeof b?.code!=='string'||!/^\d{6}$/.test(b.code))return problem(400,'Enter the six-digit code.');
  const now=Date.now(), db=env.COMMENTS_DB;
  try{
    await ensureTables(env);
    const digest=await mac(env,'otp',b.challenge_id+':'+b.code);
    const row=await db.prepare('UPDATE mm_reader_otp SET attempts=attempts+1, used=CASE WHEN digest=? THEN 1 ELSE 0 END WHERE id=? AND expires>? AND used=0 AND attempts<3 RETURNING email,name,instagram_handle,attempts,used').bind(digest,b.challenge_id,now).first();
    if(!row)return problem(400,'This code has expired or has no attempts left. Request a new code.',{remaining:0});
    if(!row.used)return problem(400,'Incorrect code.',{remaining:3-row.attempts});
    const readerId=await mac(env,'reader-id',row.email);
    const reader=await db.prepare('INSERT INTO mm_readers(reader_id,email,name,instagram_handle,created_at,verified_at) VALUES(?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET name=excluded.name,instagram_handle=excluded.instagram_handle,verified_at=excluded.verified_at RETURNING reader_id').bind(readerId,row.email,row.name,row.instagram_handle,now,now).first();
    if (!reader) return problem(503,'Could not save reader profile. Please request a new code.');
    return json({success:true,redirect:safeDestination(b.redirect,request)},200,{'Set-Cookie':await issueCookie(env,reader.reader_id)});
  }catch{return problem(503,'Verification is temporarily unavailable. Please request a new code.');}
}
