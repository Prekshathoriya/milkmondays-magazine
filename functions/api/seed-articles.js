// One-time, non-public migration of the already-deployed article data to D1.
// This function accepts a high-entropy bearer token, checks the exact source hash,
// returns only counts, and never returns content or credentials. It is removed in the final cutover.
const EXPECTED = '2b0e100c74d3ddad7f4633eb126e79f87d6f19157c81ba5928102e7520eb7f7a';
const SOURCE = '623245ae13c2afdb96a0f4aea86ef106205609025b7fb0be1a425d655bed727c';
const HEADERS = {'Cache-Control':'no-store','Content-Type':'application/json; charset=UTF-8','X-Content-Type-Options':'nosniff'};
const hex = b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const output=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:HEADERS});
export async function onRequestGet(){
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>Article migration</title><body><h1>One-time article migration</h1><form method="post"><label>Migration token <input type="password" name="token" required autocomplete="off"></label><button type="submit">Migrate next batch</button></form></body></html>',{headers:{'Cache-Control':'no-store','Content-Type':'text/html; charset=UTF-8','Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'",'X-Robots-Tag':'noindex'}});
}
export async function onRequestPost({request,env}){
  let token=request.headers.get('Authorization')||'';
  if(!token&&request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')){
    if(Number(request.headers.get('Content-Length')||0)>512)return output({error:'Not found'},404);
    const form=await request.formData(); token='Bearer '+String(form.get('token')||'');
  }
  if(!/^Bearer [A-Za-z0-9_-]{64}$/.test(token))return output({error:'Not found'},404);
  const got=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token.slice(7))));
  let diff=0;for(let i=0;i<64;i++)diff|=got.charCodeAt(i)^EXPECTED.charCodeAt(i);
  if(diff)return output({error:'Not found'},404);
  try {
    const db=env.COMMENTS_DB;
    if(!db)return output({error:'Missing storage'},503);
    await db.prepare('CREATE TABLE IF NOT EXISTS mm_articles (id TEXT PRIMARY KEY, json TEXT NOT NULL, source_hash TEXT NOT NULL)').run();
    const existing=await db.prepare('SELECT COUNT(*) AS n FROM mm_articles WHERE source_hash=?').bind(SOURCE).first();
    if(existing?.n===153)return output({ok:true,count:153,source_hash:SOURCE,already_migrated:true});
    const r=await env.ASSETS.fetch(new URL('/content/posts.json',request.url));
    if(!r.ok)return output({error:'Source unavailable'},503);
    const bytes=await r.arrayBuffer();
    if(hex(await crypto.subtle.digest('SHA-256',bytes))!==SOURCE)return output({error:'Source changed; stopped before writes'},409);
    const posts=JSON.parse(new TextDecoder().decode(bytes)).posts;
    if(!Array.isArray(posts)||posts.length!==153||new Set(posts.map(p=>p.id)).size!==153||posts.some(p=>typeof p.body!=='string'))return output({error:'Invalid corpus'},409);
    // D1 free plan per-invocation query limit: write batches in two bounded requests.
    const missing=(await db.prepare('SELECT id FROM mm_articles WHERE source_hash=?').bind(SOURCE).all()).results;
    const done=new Set(missing.map(p=>p.id));
    const pending=posts.filter(p=>!done.has(p.id)).slice(0,40);
    if(pending.length)await db.batch(pending.map(p=>db.prepare('INSERT INTO mm_articles(id,json,source_hash) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json,source_hash=excluded.source_hash').bind(p.id,JSON.stringify(p),SOURCE)));
    const count=(await db.prepare('SELECT COUNT(*) AS n FROM mm_articles WHERE source_hash=?').bind(SOURCE).first()).n;
    return output({ok:count===153,count,source_hash:SOURCE});
  } catch { return output({error:'Migration failed'},503); }
}
