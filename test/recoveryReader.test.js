import test from 'node:test';
import assert from 'node:assert/strict';
import { readPosting } from '../lib/postingCheck.js';
const p={id:'greenhouse:123',url:'https://boards.greenhouse.io/acme/jobs/123',role:'Staff Engineer'};
const content='<p>'+('Company introduction. '.repeat(700))+'</p><p>Remote US. Base salary $190,000–$220,000. No overnight on-call.</p>';
const deps={lookup:async()=>[{address:'8.8.8.8'}],fetchImpl:async()=>new Response(JSON.stringify({content}))};
test('recovery can inspect late posting requirements while normal checks retain the small default',async()=>{
    const normal=await readPosting(p,deps);
    assert.ok(normal.text.length<=2500);
    const recovery=await readPosting(p,deps,{maxChars:200000});
    assert.match(recovery.text,/No overnight on-call/);
    assert.match(recovery.text,/190,000/);
});

test('recovery reads current ATS title and location instead of relying on stored labels',async()=>{
    const response={title:'Staff Web Engineer',location:{name:'Remote US'},content:'A web product role.'};
    const current=await readPosting(p,{...deps,fetchImpl:async()=>new Response(JSON.stringify(response))},{maxChars:200000,details:true});
    assert.match(current.text,/Staff Web Engineer/);
    assert.match(current.text,/Remote US/);
});
