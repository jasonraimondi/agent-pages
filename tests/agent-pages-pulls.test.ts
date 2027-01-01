import { statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startPages, until, workstream } from './page-harness.ts';

test('only the enabled repository follows its pull link after the brief arrives', async t => {
  const pages = await startPages(t);
  const url = await pages.brief('checks', workstream('a', {sources:[{label:'Change',url:'https://github.com/o/r/pull/7'}]}));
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
  assert.equal((await change(false)).status,200);
  assert.deepEqual(await rows(),[]);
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
  assert.equal((await reports())[0],'Report there, saved '+stamp(older));
  unlinkSync(older);
  assert.equal((await reports())[0],'Done, not proven: the report “Winter sales” is gone.');
});

function stamp(path:string){
  const d=statSync(path).mtime;
  return d.toLocaleDateString('en-US',{month:'short',day:'numeric'})+', '+d.toTimeString().slice(0,5);
}
