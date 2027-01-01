#!/usr/bin/env node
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
  if(n==='72'){
    errors.push({type:'NOT_FOUND',path:['p'+i,'pullRequest']});
    process.exitCode=1;
  }
  data['p'+i]={pullRequest:n==='72'?null:{state:'OPEN',viewerDidAuthor:true,isDraft:false,headRefOid:'a'.repeat(40),commits:{nodes:[{commit:{oid:'a'.repeat(40),statusCheckRollup:{contexts:{checkRunCountsByState:[{state:'SUCCESS',count:6}],statusContextCountsByState:[]}}}}]}}};
}
console.log(JSON.stringify({data,errors}));
