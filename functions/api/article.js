import {fullPost} from '../_private/posts.js';
import {articleIdValid,session,json,problem} from '../_private/reader-auth.js';
export async function onRequestGet({request,env}){
  try{
    if(!await session(env,request))return problem(401,'Verify your email to continue.');
    const id=new URL(request.url).searchParams.get('id');
    if(!articleIdValid(id))return problem(400,'Invalid article.');
    const post=await fullPost(env,id);
    return post?json({post}):problem(404,'Article not found.');
  }catch{return problem(503,'Article access is temporarily unavailable.');}
}
