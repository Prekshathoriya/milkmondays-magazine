import {posts,summary} from '../_private/posts.js';
import {json} from '../_private/reader-auth.js';
export async function onRequestGet(){return json({posts:posts.map(summary)});}
export async function onRequestHead(){return new Response(null,{headers:{'Cache-Control':'no-store','Content-Type':'application/json'}});}
