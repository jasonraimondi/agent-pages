import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser } from 'playwright';
import { tenantKey } from '../agent-pages/tenant.ts';
import { fakeLinear, issue, SHOP, turnOn } from './fake-linear.ts';
import { fakeSignIn, fakeStore } from './fake-store.ts';
import { MP4, wav } from './media-files.ts';
import {
  action, caret, decision, focused, linkOnOtherSite, NOTES, picksOfAll, question, questions, spots, startPages, terminal, threeKinds, until, workstream,
} from './page-harness.ts';
import { png } from './picture-files.ts';
import { learnsAndSendsNothing, opensAndRuns } from './shown-files.ts';
import { closesOnlyBeside, files, isOpen, leavesHistoryAlone, tellsUses } from './viewer-files.ts';
import { button, fault, openPage, skip, startWebKit, texts } from './webkit-harness.ts';

let browser: Browser;

/** What the server holds for one item of the brief at `url`. */
const draft = async (url: string, key: string) => (await (await fetch(`${url}api/view`)).json()).drafts[key];

describe('the pages in WebKit', { concurrency: 3, skip }, () => {
  before(async () => { browser = await startWebKit(); });
  after(() => browser?.close());

  test('the chosen theme paints the settings in its colors against either system preference', async (t) => {
    const pages = await startPages(t);
    const url = new URL('settings', await pages.round('theme', questions('a')));
    const page = await browser.newPage({ colorScheme: 'light' });
    t.after(() => page.close());
    await page.goto(url.href);
    const colors = () => page.evaluate(() => {
      const style = getComputedStyle(document.body);
      return [style.color, style.backgroundColor];
    });
    await page.locator('#theme').getByText('Dark', { exact: true }).click();
    await until(colors, ['rgb(220, 224, 229)', 'rgb(40, 44, 51)']);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.locator('#theme').getByText('Light', { exact: true }).click();
    await until(colors, ['rgb(36, 37, 41)', 'rgb(250, 250, 250)']);
  });

  test('a phone types the address of the store, turns the counting on and sees that it was sent', async (t) => {
    const store = await fakeStore(t);
    const pages = await startPages(t, fakeSignIn(t).env);
    const page = await openPage(t, browser, await pages.round('usage', questions('a')), 'phone');
    await page.goto(new URL('settings', page.url()).href);
    await until(() => texts(page, '#counting [role=status]'), ['Nothing is sent.']);
    await page.tap('#counting-address');
    await page.keyboard.type(store.url);
    await page.tap('#counting-on');
    await until(async () => /^Last sent: /.test((await texts(page, '#counting [role=status]')).join()), true);
    assert.equal(store.arrived[0].headers['stream-name'], 'agent_pages');
    assert.equal(await page.locator('#counting-address').getAttribute('readonly'), '');
    // Safari zooms in on a field with smaller text.
    assert.ok(await page.locator('#counting-address').evaluate((e) => parseFloat(getComputedStyle(e).fontSize)) >= 16);
  });

  test('a phone sets how many tasks run at once and takes the yes for a vendor back', async (t) => {
    const pages = await startPages(t);
    const url = await pages.round('helpers', questions('a'));
    const shop = tenantKey('/projects/shop');
    const home = pages.folder('home');
    writeFileSync(join(home, 'vendors.json'), JSON.stringify({ [shop]: { google: { desk: '/desk', submission: 1, at: '2026-01-02T12:00:00Z' } } }));
    const page = await openPage(t, browser, url, 'phone');
    await page.goto(new URL('settings', url).href);
    const select = page.locator('#builders');
    await until(() => select.inputValue(), '3');
    await select.selectOption('5');
    await until(() => existsSync(join(home, 'builders.json')) && JSON.parse(readFileSync(join(home, 'builders.json'), 'utf8'))[shop], 5);
    await page.tap('#vendor-google button');
    await until(() => page.locator('#vendor-google button').count(), 0);
    assert.match(await page.locator('#vendor-google').innerText(), /No$/);
    await page.reload();
    await until(() => select.inputValue(), '5');
    assert.equal(await page.locator('#helpers button').count(), 0);
    // Safari zooms in on a field with smaller text.
    assert.ok(await select.evaluate((e) => parseFloat(getComputedStyle(e).fontSize)) >= 16);
  });

  test('an old link on another website leads to the page at the bare address', async (t) => {
    const pages = await startPages(t);
    const url = await pages.brief('home', workstream('api', decision));
    const page = await browser.newPage();
    t.after(() => page.close());
    await page.goto(await linkOnOtherSite(t, new URL('../../../../', url).href));
    await page.click('a');
    await until(() => page.evaluate(() => [location.pathname, document.querySelector('h1')?.textContent]).catch(() => null), ['/', 'Open briefs and grills']);
  });

  test('text typed on a phone after a save whose reply was lost is no conflict, however often the user pauses', async (t) => {
    const pages = await startPages(t);
    const url = await pages.round('lost', questions('a'));
    const [mine, other] = await Promise.all([openPage(t, browser, url, 'phone'), openPage(t, browser, url, 'desktop')]);
    const lost = await fault(mine, 'api/draft', 'lost-reply');
    await mine.tap(NOTES);
    await mine.keyboard.type('0');
    await lost.hit();
    await until(() => other.inputValue(NOTES), '0');
    for (const pause of [1, 2, 3, 4, 5]) {
      const offline = await fault(mine, 'api/draft', 'lost-request');
      await mine.keyboard.type(String(pause));
      await offline.hit();
    }
    await mine.keyboard.type('6');
    await until(() => pages.draft('lost', 'a').notes, '0123456');
    await until(() => other.inputValue(NOTES), '0123456');
    await until(() => texts(mine, '#q-1-a .saved'), ['Saved']);
    assert.deepEqual(await texts(mine, '.conflict .newer'), []);
    assert.equal(await mine.evaluate(caret), 7);
  });

  test('Submit on a phone refuses to send a message that another device changed since', async (t) => {
    const pages = await startPages(t);
    const url = await pages.brief('stale', workstream('api', action('One')));
    const mine = await openPage(t, browser, url, 'phone');
    await mine.tap('[id="api/send/Done"]');
    await button(mine, 'Edit').tap();
    await mine.keyboard.type(' mine');
    await button(mine, 'Finish editing').tap();
    await until(async () => (await draft(url, 'api/send'))?.edit?.text, 'One mine');
    const other = await openPage(t, browser, url, 'desktop');
    await until(() => texts(other, '.message .formatted'), ['One mine']);
    const behind = await fault(mine, 'api/view', 'hold', Infinity);
    await button(other, 'Edit').click();
    await other.keyboard.type(' and theirs');
    await button(other, 'Finish editing').click();
    await until(async () => (await draft(url, 'api/send')).edit.text, 'One mine and theirs');
    await behind.hit();
    assert.deepEqual(await texts(mine, '.message .formatted'), ['One mine']);
    await mine.locator('#send .primary').tap();
    await behind.end();
    await until(async () => (await texts(mine, '#send .count'))[0]?.startsWith('Not submitted: '), true);
    await until(() => texts(mine, '.message .formatted'), ['One mine and theirs']);
  });

  test('a hung upload can be cancelled on a phone, and the page says so', async (t) => {
    const pages = await startPages(t);
    const mine = await openPage(t, browser, await pages.brief('files', workstream('api', decision)), 'phone');
    await mine.locator('.option input').first().tap();
    const hung = await fault(mine, 'api/attach', 'hold');
    await mine.locator('.item input[type=file]').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: Buffer.from('bytes') });
    await hung.hit();
    await mine.locator('#send .primary').tap();
    await until(() => texts(mine, '#send .count'), ['Not submitted: shot.png is still uploading']);
    await button(mine, 'Cancel upload').tap();
    await until(() => texts(mine, '#send .count'), ['Not submitted: shot.png did not upload']);
    assert.deepEqual(await texts(mine, '.item .saved'), ['Upload failed (shot.png): you cancelled it']);
  });

  test('a push that arrives while the user types a note on a phone takes neither the focus, the caret nor the text', async (t) => {
    const pages = await startPages(t);
    const url = await pages.brief('typing', workstream('api', decision));
    const mine = await openPage(t, browser, url, 'phone');
    const note = '[id="api/gate/notes"]';
    await mine.tap(note);
    await mine.keyboard.type('[]');
    await mine.keyboard.press('ArrowLeft');
    let typed = '';
    const type = async () => {
      const letter = String.fromCharCode(97 + (typed.length % 26));
      await mine.keyboard.type(letter);
      typed += letter;
    };
    await type();
    const push = pages.brief('typing', workstream('api', { ...decision, headline: 'Pushed.' }));
    await until(async () => {
      await type();
      return texts(mine, '.headline');
    }, ['Pushed.']);
    await push;
    await type();
    assert.equal(await mine.inputValue(note), `[${typed}]`);
    assert.deepEqual([await mine.evaluate(focused), await mine.evaluate(caret)], ['api/gate/notes', typed.length + 1]);
    await until(async () => (await draft(url, 'api/gate'))?.notes, `[${typed}]`);
  });

  test('no pick on a brief and no first letter of a note moves anything on the screen of a phone, wherever it is scrolled', async (t) => {
    const pages = await startPages(t);
    for (const place of ['top', 'middle']) {
      const page = await openPage(t, browser, await pages.brief(place, workstream('w', threeKinds)), 'phone');
      if (place === 'middle') await page.evaluate(() => document.getElementById('w/b/summary')!.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const before = await page.evaluate(spots);
      for (const [i, choice] of picksOfAll.entries()) {
        await page.evaluate((id) => document.getElementById(id)!.click(), `w/${choice}`);
        await until(async () => (await texts(page, '.item > .saved')).filter((text) => text === 'Saved').length, i + 1);
        assert.deepEqual(await page.evaluate(spots), before, `${choice}, ${place}`);
      }
    }
    const page = await openPage(t, browser, await pages.brief('letter', workstream('w', threeKinds)), 'phone');
    await page.evaluate(() => document.getElementById('w/b/notes')!.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.tap('[id="w/b/notes"]');
    const before = await page.evaluate(spots);
    await page.keyboard.type('x');
    await until(() => texts(page, '[data-state=ready] > .saved'), ['Saved']);
    assert.deepEqual(await page.evaluate(spots), before);
  });

  test('a diff on a phone says what was added and removed, fits, and is copied by hand as it was sent', async (t) => {
    const pages = await startPages(t);
    const long = `new(${'subscription'.repeat(9)});`;
    const context = [{ label: 'save()', diff: ` keep();\n-  old();\n+  ${long}` }];
    const asked = { questions: [{ ...decision.questions[0], context }] };
    const page = await openPage(t, browser, await pages.round('diff', asked), 'phone');
    const diff = page.locator('.diff');
    assert.match((await diff.ariaSnapshot()).replace(/\s+/g, ' '), /keep\(\);.*removed old\(\);.*added new\(/);
    const [selected, isWide] = await diff.evaluate((e) => {
      getSelection()!.selectAllChildren(e);
      return [String(getSelection()), e.scrollWidth > e.clientWidth || document.documentElement.scrollWidth > innerWidth];
    });
    assert.equal(selected.trimEnd(), ` keep();\n-  old();\n+  ${long}`);
    assert.equal(isWide, false);
  });

  // Safari gives a tapped button no focus, so nothing but the tap itself can close the menu.
  test('the row in the menu on a phone closes the menu and shows the tickets', async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'webkit-linear-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const linear = await fakeLinear(t, folder);
    linear.issues = Array.from({ length: 30 }, (_, i) => issue(`SHOP-${i + 1}`, `Pot ${i + 1}`));
    const pages = await startPages(t, linear.env);
    const url = await pages.brief('shop-desk', workstream('checkout', decision));
    await turnOn(new URL('../..', url).href, SHOP);
    const page = await openPage(t, browser, url, 'phone');
    await page.tap('#drawer-toggle');
    await until(() => texts(page, '#drawer .tickets-row'), ['Your tickets 30']);
    await page.tap('#drawer .tickets-row');
    assert.equal(await page.locator('#drawer').isVisible(), false);
    assert.deepEqual(await page.evaluate(() => {
      const heading = document.querySelector('.tickets[open] > summary')!;
      const gap = heading.getBoundingClientRect().top - document.querySelector('#drawer-toggle')!.getBoundingClientRect().bottom;
      return [document.activeElement === heading, gap >= 0 && gap <= 12 ? 'in view' : gap];
    }), [true, 'in view']);
    await page.tap('.tickets > summary');
    await until(() => texts(page, '.tickets'), []);
    await page.waitForFunction(() => document.activeElement?.id === 'open-tickets');
  });

  test('a tap on a phone opens a note of the notebook and a link in it, and Back returns', async (t) => {
    const pages = await startPages(t);
    writeFileSync(join(pages.notebook, 'pots.md'), '# Pots\n\n| Size |\n|---|\n| [[sizes#Cost\\|small]] |');
    writeFileSync(join(pages.notebook, 'sizes.md'), `# Sizes\n\n${'Small.\n\n'.repeat(60)}## Cost\n\n${'Two coins.\n\n'.repeat(60)}`);
    const page = await openPage(t, browser, new URL('notebook/', await pages.round('grill', questions('a'))).href, 'phone');
    await until(async () => (await texts(page, '.files a .name')).toSorted(), ['pots.md', 'sizes.md']);
    await page.locator('.files a', { hasText: 'pots.md' }).tap();
    await until(() => texts(page, '#note-title'), ['pots.md']);
    await until(() => texts(page, '.text :is(h2, td)'), ['Pots', 'small']);
    assert.deepEqual(await texts(page, '.files'), []);
    await page.locator('.text a', { hasText: 'small' }).tap();
    await until(() => texts(page, '#note-title'), ['sizes.md']);
    await until(() => page.evaluate(() => Math.abs(document.querySelector('.text h3')?.getBoundingClientRect().top ?? 99) < 20), true);
    await page.goBack();
    await until(() => texts(page, '#note-title'), ['pots.md']);
    await page.goBack();
    await until(async () => (await texts(page, '.files a .name')).length, 2);
  });

  test('a tap on the address of a session copies it on a phone, and the button keeps its size', async (t) => {
    const pages = await startPages(t);
    pages.herdr.snapshot(terminal('t42', '/', null));
    const ws = workstream('a', { ...decision, sessions: [{ terminal: 't42', name: 'Build' }] });
    const page = await openPage(t, browser, await pages.brief('address', ws), 'phone');
    await page.tap('.reference summary');
    await until(() => texts(page, '.address'), ['Copy t42']);
    const box = () => page.evaluate(() => {
      const { width, height } = document.querySelector('.address')!.getBoundingClientRect();
      return [width, height];
    });
    const before = await box();
    assert.ok(before.every((side) => side >= 44), String(before));
    await page.evaluate(() => {
      document.execCommand = () => {
        document.title = document.querySelector<HTMLTextAreaElement>('body > textarea')!.value;
        return document.title === 't42';
      };
      Object.defineProperty(window, 'isSecureContext', { value: false });
    });
    await page.tap('.address');
    await until(() => texts(page, '.address'), ['Copied']);
    assert.equal(await page.title(), 't42');
    assert.deepEqual(await box(), before);
    await until(() => texts(page, '.address'), ['Copy t42']);
    await page.evaluate(() => { document.execCommand = () => false; });
    await page.tap('.address');
    await until(() => texts(page, '.address'), ['Failed: the browser did not allow the copy']);
    assert.deepEqual(await box(), before);
  });

  test('a tap on the star of a card on a phone moves it to the top of the list, which stays open, and the focus goes with a card', async (t) => {
    const pages = await startPages(t);
    const page = await openPage(t, browser, await pages.brief('stars', ...['a', 'b', 'c'].map((id) => workstream(id, decision))), 'phone');
    const cards = () => page.locator('#tabs a').evaluateAll((links) => links.map((link) => (link as HTMLElement).dataset.id));
    await page.tap('#drawer-toggle');
    await page.tap('[id="c/star"]');
    await until(cards, ['c', 'a', 'b']);
    assert.equal(await page.locator('[id="c/star"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#drawer').isVisible(), true);
    await page.focus('[id="b/star"]');
    await page.keyboard.press(' ');
    await until(cards, ['b', 'c', 'a']);
    await until(() => page.evaluate(focused), 'b/star');
    await page.reload();
    await until(cards, ['b', 'c', 'a']);
  });

  test('a tap on "Work in parallel" on a phone turns it on, and off again after a reload', async (t) => {
    const pages = await startPages(t);
    const page = await openPage(t, browser, await pages.brief('switch', workstream('a', decision)), 'phone');
    const isOn = () => page.locator('.parallel [role=switch][aria-disabled=false]').isChecked();
    assert.equal(await isOn(), false);
    await page.tap('.parallel label');
    await until(isOn, true);
    await page.reload();
    await until(isOn, true);
    await page.tap('.parallel label');
    await until(isOn, false);
    await page.reload();
    assert.equal(await isOn(), false);
  });

  test('a sound and a video play on a phone, also from a later place and through a push, and pause in a fold', async (t) => {
    const pages = await startPages(t);
    const folder = mkdtempSync(join(tmpdir(), 'webkit-media-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const [audio, video] = [join(folder, 'mix.wav'), join(folder, 'motion.mp4')];
    writeFileSync(audio, wav(30));
    writeFileSync(video, MP4);
    const push = (headline: string, text: string) => pages.brief('media', workstream('api', {
      headline, actions: [{ id: 'hear', text, images: [{ audio, label: 'The mix' }, { video, label: 'The motion' }] }],
    }));
    const page = await openPage(t, browser, await push('One', 'Listen.'), 'phone');
    const state = (kind: string) => page.evaluate((kind) => {
      const { paused, currentTime, error, duration } = document.querySelector<HTMLMediaElement>(kind)!;
      return { paused, currentTime, error: error?.code, duration: Math.round(duration) };
    }, kind);
    let words = 0;
    for (const kind of ['audio', 'video']) {
      await until(async () => (await state(kind)).duration, 30);
      assert.deepEqual(await state(kind), { paused: true, currentTime: 0, error: undefined, duration: 30 });
      await page.tap('h1');
      await page.evaluate((kind) => document.querySelector<HTMLMediaElement>(kind)!.play(), kind);
      await until(async () => (await state(kind)).currentTime > 0.2, true);
      await page.evaluate((kind) => { document.querySelector<HTMLMediaElement>(kind)!.currentTime = 20; }, kind);
      await until(async () => (await state(kind)).currentTime > 20.2, true);
      words++;
      await push(`More ${words}`, `Listen, ${words}.`);
      await until(() => texts(page, '.headline'), [`More ${words}`]);
      const { currentTime } = await state(kind);
      assert.ok(currentTime > 20.2, `the ${kind} started over`);
      await until(async () => (await state(kind)).currentTime > currentTime + 0.2, true);
      assert.equal((await state(kind)).paused, false);
      await page.tap('.item > summary');
      await until(async () => (await state(kind)).paused, true);
      // WebKit goes back to the place of a jump when a pause follows it within about a second.
      const { currentTime: place } = await state(kind);
      assert.ok(place >= 20 && place < 29, `the ${kind} is at ${place} in the fold`);
      await page.tap('.item > summary');
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });

  test('a tap on a phone shows a picture large in the viewer, which keeps its place through a push, and a video that stops when it closes', async (t) => {
    const pages = await startPages(t);
    const folder = mkdtempSync(join(tmpdir(), 'webkit-viewer-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const [screen, long] = [join(folder, 'screen.png'), join(folder, 'long.png')];
    writeFileSync(screen, png(1179, 2556, 90));
    writeFileSync(long, png(800, 12_000, 90));
    const more = questions(...'cdefgh').questions;
    const push = (headline: string) => pages.brief('viewer', workstream('a', {
      headline, questions: [{ ...question('b'), context: [{ image: screen, label: 'The start screen' }, { image: long, label: 'The long page' }] }, ...more],
    }));
    const page = await openPage(t, browser, await push('One.'), 'phone');
    const notes = page.locator('[id="a/b/notes"]');
    await notes.fill('My own words');
    await page.evaluate((base64) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], 'motion.mp4', { type: 'video/mp4' }));
      document.getElementById('a/b/notes')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, MP4.toString('base64'));
    await page.locator('.chip a').waitFor();
    const words = await notes.inputValue();
    const stage = page.locator('.viewer .stage');
    const sizes = () => page.evaluate(() => {
      const stage = document.querySelector('.viewer .stage')!;
      const { clientWidth, clientHeight } = stage.querySelector('img')!;
      return { isWhole: clientHeight <= stage.clientHeight, isFullWidth: clientWidth === innerWidth, scrolls: stage.scrollHeight > stage.clientHeight };
    });
    const isClosed = async () => await page.locator('.viewer').count() === 0;

    const [first, second] = [page.locator('.picture a').nth(0), page.locator('.picture a').nth(1)];
    await first.tap();
    await until(sizes, { isWhole: true, isFullWidth: false, scrolls: false });
    for (const control of await page.locator('.viewer .bar :is(a, button)').all()) {
      const { width, height } = (await control.boundingBox())!;
      assert.ok(width >= 44 && height >= 44, `${await control.innerText()} is ${width} x ${height}`);
    }
    await stage.tap({ position: { x: 4, y: 200 } });
    await until(isClosed, true);

    await second.tap();
    await until(sizes, { isWhole: false, isFullWidth: true, scrolls: true });
    await stage.evaluate((e) => { e.scrollTop = 1500; });
    const place = () => page.evaluate(() => [
      document.querySelector('.viewer .stage')!.scrollTop, Math.round(document.querySelectorAll('.picture a')[1].getBoundingClientRect().top),
    ]);
    const before = await place();
    await push('It changed. '.repeat(60));
    await page.getByText('It changed.').first().waitFor({ state: 'attached' });
    await until(async () => (await place()).map((at, i) => Math.abs(at - before[i]) <= 1), [true, true]);
    assert.equal(await notes.inputValue(), words);
    await page.getByRole('button', { name: 'Close' }).tap();
    await until(isClosed, true);
    assert.equal(await second.evaluate((a) => a === document.activeElement), true);

    await page.locator('.chip a').tap();
    const video = (await page.locator('.viewer video').elementHandle())!;
    const state = () => video.evaluate((e) => [Math.round((e as HTMLVideoElement).duration), (e as HTMLVideoElement).paused]);
    await until(state, [30, true]);
    await video.evaluate((e) => (e as HTMLVideoElement).play());
    await page.getByRole('button', { name: 'Close' }).tap();
    await until(state, [30, true]);
  });

  test('only a press that begins and ends beside a picture or player closes the viewer', (t) => closesOnlyBeside(t, browser));
  test('Back closes the viewer alone, and no way to close it leaves a step behind', (t) => leavesHistoryAlone(t, browser));
  test('the viewer and Next are counted once per use while the counting is on, and a server that fails or hangs there changes nothing', (t) => tellsUses(t, browser));

  test('a tall picture scrolls by the keyboard, and a banner that goes moves nothing behind the viewer', async (t) => {
    const pages = await startPages(t);
    pages.herdr.snapshot();
    const { picture } = files(t);
    const shown = { ...question('b'), context: [picture('Long page', 600, 6000)] };
    const page = await openPage(t, browser, await pages.brief('viewer', workstream('a', { questions: [shown, ...questions(...'cdefgh').questions] })), 'desktop');
    const link = page.locator('.picture a');
    const banner = (count: number) => until(() => page.locator('#attention li').count(), count);
    pages.herdr.place('t1', '/projects/shop');
    pages.herdr.status('t1', { app: 'agy', state: 'blocked', kind: 'permission', msg: 'one' });
    await banner(1);
    await link.evaluate((a) => scrollBy({ top: a.getBoundingClientRect().top - 200, behavior: 'instant' }));
    const top = () => link.evaluate((a) => Math.round(a.getBoundingClientRect().top));
    const before = await top();
    await link.click();
    await until(() => isOpen(page), true);
    const stage = page.locator('.viewer .stage');
    await stage.focus();
    await page.keyboard.press('PageDown');
    await until(() => stage.evaluate((e) => e.scrollTop > 100), true);
    pages.herdr.status('t1', null);
    await banner(0);
    await sleep(200);
    assert.ok(Math.abs(await top() - before) <= 1, `the picture was at ${before} and is at ${await top()}`);
  });

  test('a tap on a phone opens an HTML file of an agent in a tab of its own, and its script runs', (t) => opensAndRuns(t, browser));
  test('an HTML file of an agent learns no token, cannot answer or read a page, and its requests reach nothing', (t) => learnsAndSendsNothing(t, browser));

  test('Submit, Back and a reload keep the item of a brief where it is', async (t) => {
    const pages = await startPages(t);
    const many = questions(...'abcdefgh');
    const url = await pages.brief('place', workstream('a', many), workstream('b', many));
    const page = await openPage(t, browser, `${url}#a`, 'phone');
    const top = () => page.evaluate(() => Math.round(document.getElementById('a/d/summary')?.getBoundingClientRect().top ?? -1));
    await page.tap('[id="a/c/Yes"]');
    await page.evaluate(() => scrollBy({ top: document.getElementById('a/d/summary')!.getBoundingClientRect().top - innerHeight / 2 + 60, behavior: 'instant' }));
    const place = await top();
    // The page scrolls by whole pixels, and the item can stand between two.
    const isInPlace = async () => Math.abs(await top() - place) <= 1;
    // Playwright scrolls to a sticky button before it taps it.
    await page.evaluate(() => document.querySelector<HTMLElement>('#send .primary')!.click());
    await until(() => texts(page, '.item[data-state=sent] .state'), ['✓ Sent: Yes']);
    await until(isInPlace, true);
    await sleep(400);
    await page.evaluate(() => { location.hash = 'b'; });
    await until(() => texts(page, '.workstream h2'), ['b']);
    await page.evaluate(() => history.back());
    await until(isInPlace, true);
    await sleep(400);
    await page.reload();
    await until(isInPlace, true);
  });
});
