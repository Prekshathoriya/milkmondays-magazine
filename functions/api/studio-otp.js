// Dedicated Milk Mondays Studio OTP handoff. Existing magazine login and comments are unchanged.
const SITE='https://milkmondays-magazine.pages.dev', PURPOSE='mm-studio-otp-v1\n', LIMIT=20, MAX_BODY=768
const DAY=86400000, enc=new TextEncoder(), dec=new TextDecoder()
const header={'cache-control':'no-store, private','x-content-type-options':'nosniff','cross-origin-resource-policy':'same-origin'}
const result=status=>new Response(null,{status,headers:header})
const fixedEqual=(x,y)=>{if(x.length!==y.length)return false;let n=0;for(let i=0;i<x.length;i++)n|=x.charCodeAt(i)^y.charCodeAt(i);return n===0}
export async function onRequest({request,env}) {
 try {
  if(new URL(request.url).origin!==SITE||request.method!=='POST')return result(404)
  if(!env.STUDIO_MAIL_QUOTA_DB||!env.BREVO_API_KEY||!/^[0-9a-f]{96}$/.test(env.STUDIO_MAIL_RELAY_SECRET||''))return result(503)
  const got=request.headers.get('x-mm-otp-signature')||''
  if(!/^[a-zA-Z0-9_-]{43}$/.test(got)||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||'')||!request.body)return result(403)
  const reader=request.body.getReader(),parts=[];let len=0
  try{while(true){const {done,value}=await reader.read();if(done)break;len+=value.length;if(len>MAX_BODY){await reader.cancel();return result(413)}parts.push(value)}}finally{reader.releaseLock()}
  const bytes=new Uint8Array(len);let off=0;for(const p of parts){bytes.set(p,off);off+=p.length}
  const raw=dec.decode(bytes)
  const key=await crypto.subtle.importKey('raw',enc.encode(env.STUDIO_MAIL_RELAY_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  const mac=new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(PURPOSE+raw)))
  const expected=btoa(String.fromCharCode(...mac)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
  if(!fixedEqual(got,expected))return result(403)
  let data;try{data=JSON.parse(raw)}catch{return result(400)}
  const {id,email,code,issued}=data||{},now=Date.now()
  if(typeof email!=='string'||email.length>254||!/^[-+.\w]+@[-.\w]+\.[a-z]{2,63}$/.test(email)||typeof id!=='string'||!/^[a-zA-Z0-9_-]{43}$/.test(id)||typeof code!=='string'||!/^\d{6}$/.test(code)||!Number.isSafeInteger(issued)||issued<now-90000||issued>now+15000)return result(400)
  const db=env.STUDIO_MAIL_QUOTA_DB,day=Math.floor(now/DAY)
  await db.prepare('DELETE FROM studio_mail_used WHERE id IN (SELECT id FROM studio_mail_used WHERE expires<? LIMIT 30)').bind(now).run()
  const accepted=await db.prepare('INSERT INTO studio_mail_used(id,day,expires) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM studio_mail_used WHERE day=?)<? ON CONFLICT(id) DO NOTHING RETURNING id').bind(id,day,(day+2)*DAY,day,LIMIT).first()
  if(!accepted)return result(429)
  const r=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',redirect:'error',signal:AbortSignal.timeout(9000),headers:{'api-key':env.BREVO_API_KEY,'content-type':'application/json'},body:JSON.stringify({sender:{email:env.BREVO_SENDER_EMAIL||'milkmondaysbiz@gmail.com',name:'Milk Mondays'},to:[{email}],subject:'Your Milk Mondays Studio sign-in code',textContent:'Your sign-in code is '+code+'. It expires in 10 minutes. If you did not request it, you can ignore this email.'})})
  return result(r.ok?204:503)
 } catch {return result(503)}
}
