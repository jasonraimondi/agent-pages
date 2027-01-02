import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, describe, test, type TestContext } from 'node:test';
import { type Browser, chrome, type Page, questions, startBrowser, startPages, until } from './page-harness.ts';

let browser: Browser;

const PHONE = { width: 390, height: 844, touch: true };
const SIZES = '2026-03-02-0900-plan-pot-sizes';
const long = (words: string) => Array.from({ length: 60 }, (_, i) => `${words} ${i}.`).join('\n\n');

async function open(t: TestContext) {
  const pages = await startPages(t);
  const write = (path: string, text: string) => {
    const file = join(pages.notebook, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  for (let i = 10; i < 60; i++) write(`inbox/2026-01-${i}-0900-research-clay.md`, 'Clay.');
  write('topics/pots/pots.md', `---\ntype: page\n---\n# Pots\n\n${long('Clay')}\n\nRead [[${SIZES}#Cost of one|the plan]], [the shop](../shop.md) or [[a lost note]].`);
  write(`topics/pots/${SIZES}.md`, `# Sizes\n\n${long('Small')}\n\n## Cost of one\n\n${long('Two coins')}`);
  write('topics/shop.md', '<img src="https://shop.example/a.png" onerror="window.ran = true"> <script>window.ran = true</script>\n\n![A pot](https://shop.example/b.png) [x](javascript:window.ran=true) [[pots]]');
  write('topics/data.json', '{"pots": 2}');
  write('topics/key.pem', 'PRIVATE');
  return { write, url: new URL('notebook/', await pages.round('grill', questions('a'))).href };
}
const title = (page: Page) => page.texts('#note-title');
const choose = (page: Page, key: string, choice: string) => page.eval((id, value) => {
  const select = document.getElementById(id) as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}, `choose-${key}`, choice);
const top = (page: Page, selector: string) => page.eval((name) => Math.round(document.querySelector(name)!.getBoundingClientRect().top), selector);
const focusedText = () => document.activeElement?.textContent;

describe('the notebook in a browser', { concurrency: 4, skip: !chrome && !process.env.CI && 'no Chrome' }, () => {
  before(async () => { browser = await startBrowser(); });
  after(() => browser?.stop());

  test('opens a folder, a note and a link in it on a phone, and Back returns to each place', async (t) => {
    const { url } = await open(t);
    const page = await browser.page(t, url, PHONE);
    await until(async () => (await page.texts('.files li')).length, 53);
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('#page-header [aria-current]')].map((a) => a.getAttribute('aria-label'))), ['Notebook']);
    await choose(page, 'view', 'Folders');
    await choose(page, 'sort', 'Name');
    await until(() => page.texts('.files li'), ['inbox', 'topics']);
    await page.tap('.folder-row', 'inbox');
    await until(async () => (await page.texts('.files a')).length, 50);
    await page.tap('.folder-row', 'topics');
    await until(() => page.texts('.folder-row'), ['inbox', 'topics', 'pots']);
    await page.eval(() => { scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }); });
    await page.tap('.folder-row', 'pots');
    await until(async () => (await page.texts('.files a')).slice(-3), [`${SIZES}.md`, 'pots.md', 'shop.md']);
    const place = await page.eval(() => Math.round(scrollY));
    assert.ok(place > 1000);

    await page.tap('.files a', 'pots.md');
    await until(() => title(page), ['pots.md']);
    await page.until(() => document.querySelectorAll('.text p').length > 60, true);
    assert.deepEqual([await page.texts('.files'), await page.eval(() => scrollY), await page.texts('.text h2')], [[], 0, ['Pots']]);
    await page.until(focusedText, 'pots.md');
    assert.equal(await page.eval(() => document.documentElement.scrollWidth), 390);

    await page.eval(() => { scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }); });
    const read = await page.eval(() => Math.round(scrollY));
    await page.tap('.text a', 'the plan');
    await until(() => title(page), [`${SIZES}.md`]);
    await page.until(() => Math.abs(document.querySelector('.text h3')?.getBoundingClientRect().top ?? 99) < 20, true);
    const address = await page.eval(() => location.href);

    await page.eval(() => history.back());
    await until(() => title(page), ['pots.md']);
    await page.until((y) => Math.abs(scrollY - y) < 3, true, read);
    await page.eval(() => history.back());
    await until(async () => (await page.texts('.files a')).at(-1), 'shop.md');
    await page.until((y) => Math.abs(scrollY - y) < 3, true, place);
    await page.until(focusedText, 'pots.md');

    const again = await browser.page(t, address, PHONE);
    await until(() => title(again), [`${SIZES}.md`]);
    await again.until(() => Math.abs(document.querySelector('.text h3')?.getBoundingClientRect().top ?? 99) < 20, true);
  });

  test('shows the list beside the note on a wide window, and the keyboard goes through both', async (t) => {
    const { write, url } = await open(t);
    const page = await browser.page(t, url);
    await choose(page, 'sort', 'Name');
    await page.until(() => document.querySelectorAll('.files a').length, 53);
    await page.eval(() => { [...document.querySelectorAll<HTMLElement>('.files a')].at(-1)!.focus({ preventScroll: true }); });
    await page.press('Enter');
    await until(() => title(page), ['shop.md']);
    await page.until(focusedText, 'shop.md');
    assert.deepEqual(await page.texts('.files [aria-current] .name'), ['shop.md']);
    assert.ok(Math.abs(await top(page, '.files h1') - await top(page, '.note .where')) < 40);
    assert.equal(await page.eval(() => document.documentElement.scrollWidth), 1280);

    write('topics/shop.md', 'The shop moved.');
    await until(() => page.texts('.text p'), ['The shop moved.']);
  });

  test('runs and loads nothing that a note holds, and says which link leads nowhere', async (t) => {
    const { url } = await open(t);
    const page = await browser.page(t, `${url}#/topics/shop.md`);
    await until(() => title(page), ['shop.md']);
    await until(() => page.texts('.text a'), ['https://shop.example/a.png', 'Picture: A pot', 'pots']);
    assert.deepEqual(await page.eval(() => [
      'ran' in window, document.querySelectorAll('main img, main script').length,
      performance.getEntriesByType('resource').filter(({ name }) => !name.startsWith(location.origin)).length,
    ]), [false, 0, 0]);
    assert.match((await page.texts('.text p'))[0], /^<img src=/);
    await page.click('.text a', 'pots');
    await until(() => page.texts('.dead'), ['a lost note (leads to nothing)']);
  });

  test('says why a file cannot be shown, and lists a folder that an address names', async (t) => {
    const { url } = await open(t);
    const page = await browser.page(t, `${url}#/topics/key.pem`);
    await until(() => page.texts('.text [role=status]'), ['This type of file is not shown here.']);
    await page.eval(() => { location.hash = '#/topics/gone.md'; });
    await until(() => page.texts('.text [role=status]'), ['There is nothing here. It may have been moved or deleted.']);
    await page.eval(() => { location.hash = '#/topics/'; });
    await until(() => page.texts('.note li'), ['pots/', 'data.json', 'key.pem', 'shop.md']);
    await page.click('.note li a', 'pots/');
    await until(() => page.texts('.note li a'), [`${SIZES}.md`, 'pots.md']);
  });
});
