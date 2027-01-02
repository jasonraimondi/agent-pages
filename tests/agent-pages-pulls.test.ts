import { readFileSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startPages, until, workstream } from './page-harness.ts';

test('only the enabled repository follows its pull link after the brief arrives', async t => {
  const pages = await startPages(t);
  const url = await pages.brief('checks', workstream('a', {sources:[{label:'Change',url:'https://github.com/o/r/pull/7'}]}));
  const log = join(pages.userHome, 'fake-gh.calls');
  writeFileSync(log, '');
  const setting = new URL('../api/waits',url);
  const view = () => fetch(url+'api/view').then(r=>r.json());
  assert.equal((await view()).links.pulls, undefined);
  assert.equal((await fetch(setting).then(r=>r.json())).on,false);
  const change = (on:boolean) => fetch(setting,{method:'POST',headers:{origin:setting.origin},body:JSON.stringify({on})});
  assert.equal((await change(true)).status,200);
  const other = await pages.briefIn('/projects/garden', 'other', workstream('b', {sources:[{label:'Change',url:'https://github.com/o/r/pull/7'}]}));
  assert.equal((await fetch(other+'api/view').then(r=>r.json())).links.pulls,undefined);
  const link = (await view()).links.pulls.href;
  const foreign = new URL(other);
  foreign.pathname = foreign.pathname.replace(/ea\/[^/]+\/$/,new URL(link,url).pathname.split('/').slice(-4).join('/'));
  assert.deepEqual(await fetch(foreign).then(r=>r.json()),[]);
  const rows = () => fetch(new URL(link,url)).then(r=>r.json());
  await until(async () => (await rows())[0]?.[1].rows[0]?.text,'Open, 6 checks green so far');
  assert.equal(readFileSync(log,'utf8'),'call\n');
  await pages.brief('checks',workstream('a',{status:'done',sources:[{label:'Change',url:'https://github.com/o/r/pull/7'}]}));
  assert.equal((await rows())[0][1].rows[0].warning,'');
  assert.equal((await change(false)).status,200);
  await pages.brief('checks',workstream('a',{sources:[{label:'Other',url:'https://github.com/o/r/pull/8'}]}));
  assert.deepEqual(await rows(),[]);
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(readFileSync(log,'utf8'),'call\n');
});

test('only a finished card without a pull shows the newest report and notices loss', async t => {
  const pages = await startPages(t);
  const older = join(pages.userHome,'old.md');
  const path = join(pages.userHome,'new.md');
  writeFileSync(older,'old');
  utimesSync(older,1,1);
  writeFileSync(path,'ready');
  const sources = [{path,label:'Winter sales'},{path:older,label:'Summer sales'}];
  const url = await pages.brief('reports',
    workstream('done',{status:'done',sources}),
    workstream('active',{sources}),
    workstream('linked',{status:'done',sources:[...sources,{url:'https://github.com/o/r/pull/7',label:'Change'}]}),
    workstream('none',{status:'done'}));
  const reports = async () => (await fetch(url+'api/view').then(r=>r.json())).workstreams.map((w:{report?:string})=>w.report);
  assert.deepEqual(await reports(),['Report there, saved '+stamp(path),undefined,undefined,undefined]);
  writeFileSync(path,'');
  assert.equal((await reports())[0],'Done, not proven: the report “Winter sales” is empty.');
  unlinkSync(path);
  assert.equal((await reports())[0],'Done, not proven: the report “Winter sales” is gone.');
  unlinkSync(older);
  assert.equal((await reports())[0],'Done, not proven: the report “Winter sales” is gone.');
});

test('a brief says that work is quiet only while its repository has the watch on', async t => {
  const pages = await startPages(t);
  const url = await pages.brief('quiet', workstream('a'));
  const since = new Date(Date.now()-20*60_000).toISOString();
  const entry = {kind:'quiet',who:'helper',key:'a1 1',helper:'a1',since,at:since,tasks:[]};
  writeFileSync(join(pages.folder('quiet'),'news.json'),JSON.stringify([entry]));
  const quiet = async () => (await fetch(url+'api/ea').then(r=>r.json())).quiet;
  assert.equal(await quiet(),undefined);
  const setting = new URL('../api/waits',url);
  await fetch(setting,{method:'POST',headers:{origin:setting.origin},body:JSON.stringify({on:true})});
  const time = new Date(since).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  assert.match((await quiet())[0],new RegExp(`A helper has been silent since .*${time}. Your EA was asked at .*${time} and has not answered.`));
});

function stamp(path:string){
  const d=statSync(path).mtime;
  return d.toLocaleDateString('en-US',{month:'short',day:'numeric'})+', '+d.toTimeString().slice(0,5);
}
