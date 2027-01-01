#!/usr/bin/env node
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const log = join(process.env.HOME!, 'fake-gh.calls');
if (existsSync(log)) appendFileSync(log, 'call\n');
import assert from 'node:assert/strict';
const [api,method,flag,q]=process.argv.slice(2);
assert.deepEqual([api,method,flag],['api','graphql','-f']);
assert.equal(process.env.GH_TOKEN,undefined);
assert.match(q,/^query=query\s*\{/);
assert.doesNotMatch(q,/mutation|https|title|comments/);
if(q.includes('number:73')) process.exit(4);
if(q.includes('number:74')) await new Promise(resolve=>setTimeout(resolve,5000));
const data:Record<string,unknown>={};
const errors=[];
for(const [,i,n] of q.matchAll(/p(\d+):repository\(owner:"o",name:"r"\)\{pullRequest\(number:(\d+)\)/g)){
  if(n==='75' || n==='78'){
    errors.push({type:'FORBIDDEN',path:['p'+i,'pullRequest','commits','nodes',0,'commit']});
    process.exitCode=1;
    if(n==='78') errors.push({message:'Other error'});
  }
  if(n==='72'){
    errors.push({type:'NOT_FOUND',path:['p'+i,'pullRequest']});
    process.exitCode=1;
  }
  data['p'+i]={pullRequest:n==='72'?null:{state:'OPEN',viewerDidAuthor:true,isDraft:false,headRefOid:(n==='77'?'b':'a').repeat(40),commits:{nodes:n==='76'?[]:[{commit:{oid:'a'.repeat(40),statusCheckRollup:{contexts:{checkRunCountsByState:[{state:'SUCCESS',count:6}],statusContextCountsByState:[]}}}}]}}};
}
console.log(JSON.stringify({data,errors}));
