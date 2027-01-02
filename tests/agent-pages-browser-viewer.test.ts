import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, Page } from 'playwright';
import { MP4, wav } from './media-files.ts';
import { action, chrome, question, startPages, until, workstream } from './page-harness.ts';
import { png } from './picture-files.ts';
import { attach, closesOnlyBeside, files, isOpen, leavesHistoryAlone, NOTES, tellsUses } from './viewer-files.ts';
import { fault, openPage, texts } from './webkit-harness.ts';

let browser: Browser;

/** The address that the focused link leads to, or the name of what else has the focus. */
const focusedOn = (page: Page) => page.evaluate(() => {
  const { activeElement } = document;
  return activeElement instanceof HTMLAnchorElement ? activeElement.href : activeElement?.id || activeElement?.textContent || activeElement?.tagName;
});
describe('the viewer of pictures, videos and sounds', { concurrency: 3, skip: !chrome && !process.env.CI && 'no Chrome' }, () => {
  before(async () => {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({ executablePath: chrome });
  });
  after(() => browser?.close());

  test('a click on a picture opens it large on a brief and on a grill, and each way to close it gives the focus back', async (t) => {
    const pages = await startPages(t);
    const { picture } = files(t);
    const context = [picture('After', 1200, 900)];
    const urls = [
      await pages.brief('desk', workstream('a', { questions: [{ ...question('b'), context }] })),
      await pages.round('grill', { questions: [{ ...question('b'), context }] }),
    ];
    for (const url of urls) {
      const page = await openPage(t, browser, url, 'desktop');
      const href = await page.locator('.picture a').evaluate((a: HTMLAnchorElement) => a.href);
      const ways = {
        Escape: () => page.keyboard.press('Escape'),
        'the button': () => page.locator('.viewer button').click(),
        'a click beside it': () => page.locator('.viewer .stage').click({ position: { x: 5, y: 5 } }),
      };
      for (const [way, close] of Object.entries(ways)) {
        await page.locator('.picture a').click();
        await until(() => isOpen(page), true);
        assert.equal(await focusedOn(page), 'Close');
        assert.deepEqual(await texts(page, '.viewer p'), ['After']);
        const raw = page.getByRole('link', { name: 'Open the raw file' });
        assert.deepEqual(await raw.evaluate((a: HTMLAnchorElement) => [a.href, a.target, a.rel]), [href, '_blank', 'noreferrer']);
        assert.ok(await page.locator('.viewer img').evaluate((img) => img.clientWidth) > await page.locator('.picture img').evaluate((img) => img.clientWidth));
        await page.locator('.viewer img').click();
        assert.equal(await isOpen(page), true, 'a click on the picture itself');
        await close();
        await until(() => isOpen(page), false);
        assert.equal(await focusedOn(page), href, way);
      }
      assert.equal(page.context().pages().length, 1);
    }
  });

  test('a click with a key or the middle button, and the raw link, open a tab as before', async (t) => {
    const pages = await startPages(t);
    const { picture } = files(t);
    const page = await openPage(t, browser, await pages.brief('desk', workstream('a', { images: [picture('After', 40, 30)] })), 'desktop');
    const link = page.locator('.picture a');
    const href = await link.evaluate((a: HTMLAnchorElement) => a.href);
    const opensTab = async (click: () => Promise<void>) => {
      const [tab] = await Promise.all([page.context().waitForEvent('page'), click()]);
      await until(() => tab.url(), href);
      await tab.close();
    };
    await opensTab(() => link.click({ modifiers: ['ControlOrMeta'] }));
    await opensTab(() => link.click({ modifiers: ['Shift'] }));
    await opensTab(() => link.click({ button: 'middle' }));
    await Promise.all([page.waitForEvent('download'), link.click({ modifiers: ['Alt'] })]);
    assert.equal(await isOpen(page), false);
    await link.click();
    await opensTab(() => page.getByRole('link', { name: 'Open the raw file' }).click());
    assert.equal(await isOpen(page), true);
  });

  test('news from the server leaves the viewer, the place on the page and the typed text alone, also when the item goes', async (t) => {
    const pages = await startPages(t);
    const { picture } = files(t);
    const tall = { ...question('b'), context: [picture('Long page', 600, 6000)] };
    const more = 'cdefgh'.split('').map(question);
    const page = await openPage(t, browser, await pages.brief('desk', workstream('a', { questions: [tall, ...more] })), 'desktop');
    await page.locator(NOTES).pressSequentially('My own words');
    await page.locator('.picture a').evaluate((a) => scrollBy({ top: a.getBoundingClientRect().top - 200, behavior: 'instant' }));
    await page.locator('.picture a').click();
    await page.locator('.viewer .stage').evaluate((stage) => { stage.scrollTop = 900; });
    const seen = () => page.evaluate(() => ({
      stage: document.querySelector('.viewer .stage')?.scrollTop,
      picture: Math.round(document.querySelector('.picture a')!.getBoundingClientRect().top),
    }));
    const before = await seen();
    assert.equal(before.stage, 900);
    await page.locator('.viewer .bar').hover();
    await page.mouse.wheel(0, 300);
    await sleep(200);
    assert.deepEqual(await seen(), before, 'the page behind scrolls');
    await page.evaluate(() => { (window as any).__image = document.querySelector('.viewer img'); });

    await pages.brief('desk', workstream('a', { headline: 'It changed. '.repeat(60), questions: [tall, ...more] }));
    await page.getByText('It changed.').first().waitFor();
    await until(seen, before);
    assert.equal(await page.locator(NOTES).inputValue(), 'My own words');

    await pages.brief('desk', workstream('a', { questions: more }));
    await until(() => page.locator('.picture').count(), 0);
    assert.deepEqual(await page.evaluate(() => [document.querySelector('.viewer img') === (window as any).__image, document.querySelector('.viewer .stage')!.scrollTop]), [true, 900]);
    const top = () => page.locator('[id="a/d/summary"]').evaluate((e) => Math.round(e.getBoundingClientRect().top));
    const held = await top();
    await pages.brief('desk', workstream('a', { headline: 'It changed again. '.repeat(60), questions: more }));
    await page.getByText('It changed again.').first().waitFor();
    await until(async () => Math.abs(await top() - held) <= 1, true);
    const y = await page.evaluate(() => scrollY);
    await page.keyboard.press('Escape');
    await until(() => isOpen(page), false);
    assert.deepEqual([await focusedOn(page), await page.evaluate(() => scrollY)], ['main', y]);
  });

  test('a file that does not load says so and keeps its raw link', async (t) => {
    const pages = await startPages(t);
    const { picture } = files(t);
    const url = await pages.brief('desk', workstream('a'));
    const page = await openPage(t, browser, url, 'desktop');
    await fault(page, 'api/picture', 500, Infinity);
    await pages.brief('desk', workstream('a', { images: [picture('After', 1200, 900)] }));
    await page.locator('.picture a').click();
    await until(() => texts(page, '.viewer [role=alert]'), ['This file did not load.']);
    assert.equal(await page.getByRole('link', { name: 'Open the raw file' }).count(), 1);
  });

  test('a picture, video or sound that he attached opens too, plays only when he asks and stops when it closes', async (t) => {
    const pages = await startPages(t);
    const page = await openPage(t, browser, await pages.brief('desk', workstream('a', { questions: [question('b')] })), 'desktop');
    await attach(page, 'shot.png', 'image/png', png(400, 300, 90));
    await attach(page, 'motion.mp4', 'video/mp4', MP4);
    await attach(page, 'mix.wav', 'audio/wav', wav(30));
    await attach(page, 'camera.MOV', 'video/quicktime', MP4);
    await attach(page, 'notes.txt', 'text/plain', Buffer.from('words'));

    await page.locator('.chip a').nth(0).click();
    await until(() => page.locator('.viewer img').evaluate((img) => [img.clientWidth, img.clientHeight]), [400, 300]);
    await page.keyboard.press('Escape');
    await until(() => isOpen(page), false);
    for (const [i, kind] of [[1, 'video'], [2, 'audio'], [3, 'video']] as const) {
      await page.locator('.chip a').nth(i).click();
      const player = await page.locator(`.viewer ${kind}`).elementHandle() as any;
      await until(() => player.evaluate((e: HTMLMediaElement) => [Math.round(e.duration), e.controls, e.paused]), [30, true, true]);
      await player.evaluate((e: HTMLMediaElement) => e.play());
      await page.keyboard.press('Escape');
      await until(() => isOpen(page), false);
      await until(() => player.evaluate((e: HTMLMediaElement) => e.paused), true);
    }
    await Promise.all([page.context().waitForEvent('page'), page.locator('.chip a').nth(4).click()]);
    assert.equal(await isOpen(page), false);
  });

  test('only a press that begins and ends beside the picture or player closes it', (t) => closesOnlyBeside(t, browser));
  test('Back closes it alone, and no way to close it leaves a step behind', (t) => leavesHistoryAlone(t, browser));
  test('the viewer and Next are counted once per use while the counting is on, and a server that fails or hangs there changes nothing', (t) => tellsUses(t, browser));

  test('a finger that drags the slider of a player and ends beside it leaves it open', async (t) => {
    const pages = await startPages(t);
    const page = await openPage(t, browser, await pages.brief('desk', workstream('a', { questions: [question('b')] })), 'phone');
    await attach(page, 'mix.wav', 'audio/wav', wav(30));
    await page.locator('.chip a').tap();
    const sound = page.locator('.viewer audio');
    const time = () => sound.evaluate((e) => (e as HTMLAudioElement).currentTime);
    await until(() => sound.evaluate((e) => Math.round((e as HTMLAudioElement).duration)), 30);
    const box = (await sound.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
      touch.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: y! }] });
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await send('touchStart', x, y);
    for (const step of [1, 2, 3, 4]) await send('touchMove', x + 5 * step, y - 15 * step);
    await send('touchEnd');
    await sleep(400);
    assert.equal(await isOpen(page), true);
    assert.ok(await time() > 1, `the finger did not hold the slider: ${await time()}`);
  });

  test('a double click on a small picture opens it and leaves it open', async (t) => {
    const pages = await startPages(t);
    const { picture } = files(t);
    const page = await openPage(t, browser, await pages.brief('desk', workstream('a', { images: [picture('Icon', 60, 40)] })), 'desktop');
    await page.locator('.picture a').dblclick();
    await sleep(400);
    assert.equal(await isOpen(page), true);
  });

  test('a sound on the page pauses when a player opens over it, and goes on behind a picture', async (t) => {
    const pages = await startPages(t);
    const { picture, sound } = files(t);
    const context = [sound('The mix'), picture('After', 400, 300)];
    const page = await openPage(t, browser, await pages.brief('desk', workstream('a', { questions: [{ ...question('b'), context }] })), 'desktop');
    await attach(page, 'motion.mp4', 'video/mp4', MP4);
    const mix = page.locator('main audio');
    await mix.evaluate((e) => (e as HTMLAudioElement).play());
    const isPaused = () => mix.evaluate((e) => (e as HTMLAudioElement).paused);
    await page.locator('.picture a').click();
    await until(() => isOpen(page), true);
    assert.equal(await isPaused(), false);
    await page.keyboard.press('Escape');
    await until(() => isOpen(page), false);
    await page.locator('.chip a').click();
    await until(() => isOpen(page), true);
    assert.equal(await isPaused(), true);
  });

  test('a long label can be read to its end and leaves room for the picture', async (t) => {
    const pages = await startPages(t);
    const { picture } = files(t);
    const images = [picture('A few words of the label. '.repeat(8), 400, 300), picture('Many words of the label. '.repeat(200), 400, 300, 10)];
    const page = await openPage(t, browser, await pages.brief('desk', workstream('a', { images })), 'phone');
    const label = page.locator('.viewer p');
    await page.locator('.picture a').nth(0).tap();
    assert.equal(await label.evaluate((p) => p.scrollHeight <= p.clientHeight), true);
    await page.keyboard.press('Escape');
    await until(() => isOpen(page), false);
    await page.locator('.picture a').nth(1).tap();
    assert.equal(await label.evaluate((p) => getComputedStyle(p).overflowY === 'auto' && p.scrollHeight > p.clientHeight), true);
    assert.ok((await page.locator('.viewer .stage').boundingBox())!.height > 300);
  });

  test('a link that an update put elsewhere gets the focus, and the page does not go there', async (t) => {
    const pages = await startPages(t);
    const { picture } = files(t);
    const shown = { ...question('b'), context: [picture('After', 400, 300)] };
    const more = [...'cdefghijkl'].map(question);
    const page = await openPage(t, browser, await pages.brief('desk', workstream('a', { questions: [shown, ...more] })), 'desktop');
    const link = page.locator('.picture a');
    const href = await link.evaluate((a: HTMLAnchorElement) => a.href);
    await link.evaluate((a) => { (window as any).__opener = a; });
    await link.click();
    await until(() => isOpen(page), true);
    await pages.brief('desk', workstream('a', { questions: [...more, { ...shown, id: 'moved' }] }));
    await until(() => page.evaluate(() => (window as any).__opener.isConnected), false);
    await link.waitFor({ state: 'attached' });
    const y = await page.evaluate(() => scrollY);
    await page.keyboard.press('Escape');
    await until(() => isOpen(page), false);
    assert.deepEqual([await focusedOn(page), await page.evaluate(() => scrollY)], [href, y]);
  });
});
