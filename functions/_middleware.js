// Canonicalize legacy article links and deny direct requests for server source.
import {articleIdValid,responseHeaders} from './_private/reader-auth.js';
export async function onRequest(context){
  const u=new URL(context.request.url);
  let path=u.pathname;
  try{for(let i=0;i<3;i++){const decoded=decodeURIComponent(path);if(decoded===path)break;path=decoded;}}catch{return new Response('Invalid URL',{status:400,headers:responseHeaders});}
  path=path.replace(/\\/g,'/').replace(/\/{2,}/g,'/').toLowerCase();
  if(path==='/functions'||path.startsWith('/functions/')||path.includes('/_private/')||path.startsWith('/content/posts_source'))return new Response('Not found',{status:404,headers:responseHeaders});
  if((context.request.method==='GET'||context.request.method==='HEAD')&&['/magazine','/magazine/','/magazine.html'].includes(path)){
    const id=u.searchParams.get('article');
    if(id&&articleIdValid(id))return new Response(null,{status:302,headers:{...responseHeaders,Location:'/magazine/'+encodeURIComponent(id)}});
  }
  const response=await context.next();
  if(path.includes('gate-form')||path.startsWith('/magazine/')||path.startsWith('/content/')||path.startsWith('/api/article')||path.startsWith('/api/send-otp')||path.startsWith('/api/verify-otp')){
    const headers=new Headers(response.headers);for(const [k,v] of Object.entries(responseHeaders))headers.set(k,v);
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  }
  return response;
}
