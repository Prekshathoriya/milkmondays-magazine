// Public index contains metadata only. Full article JSON lives in private D1.
import data from '../../content/posts.json';
export const posts = data.posts;
const publicKeys=['id','title','subtitle','date','dateModified','updated','coverImage','shareImage','category','tags'];
export function summary(post){return Object.fromEntries(publicKeys.filter(k=>Object.hasOwn(post,k)).map(k=>[k,post[k]]));}
export function findPost(id){return posts.find(p=>p.id===id);}
export async function fullPost(env,id){
  const meta=findPost(id);
  if(!meta)return null;
  if(!env.COMMENTS_DB)throw Error('Article storage unavailable');
  const row=await env.COMMENTS_DB.prepare('SELECT json FROM mm_articles WHERE id=?').bind(id).first();
  if(!row)throw Error('Article storage unavailable');
  const post=JSON.parse(row.json);
  if(post.id!==id||typeof post.body!=='string')throw Error('Article storage unavailable');
  return {...post,...meta};
}
