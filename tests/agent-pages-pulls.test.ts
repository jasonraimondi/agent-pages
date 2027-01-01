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
  const link = (await view()).links.pulls.href;
  const rows = () => fetch(new URL(link,url)).then(r=>r.json());
  await until(async () => (await rows())[0]?.[1].rows[0]?.text,'Open, 6 checks green so far');
  assert.equal((await change(false)).status,200);
  assert.deepEqual(await rows(),[]);
});
