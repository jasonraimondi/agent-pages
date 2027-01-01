import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, Page } from 'playwright';
import { MP4, wav } from './media-files.mts';
import { action, chrome, question, startPages, until, workstream } from './page-harness.mts';
import { png } from './picture-files.mts';
import { fault, openPage, texts } from './webkit-harness.mts';

let browser: Browser;

const NOTES = '[id="a/b/notes"]';

/** Writes files that an agent shows, and gives the entries that show them. */
function files(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'browser-viewer-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const put = (name: string, content: Buffer) => {
    writeFileSync(join(folder, name), content);
    return join(folder, name);
  };
  return {
    picture: (label: string, width: number, height: number, shade = 90) => ({ image: put(`${label}.png`, png(width, height, shade)), label }),
    sound: (label: string) => ({ audio: put(`${label}.wav`, wav(30)), label }),
  };
}

const isOpen = async (page: Page) => await page.locator('dialog.viewer').count() === 1;
/** The address that the focused link leads to, or the name of what else has the focus. */
const focusedOn = (page: Page) => page.evaluate(() => {
  const { activeElement } = document;
  return activeElement instanceof HTMLAnchorElement ? activeElement.href : activeElement?.id || activeElement?.textContent || activeElement?.tagName;
});
const attach = (page: Page, name: string, type: string, content: Buffer) => page.evaluate(([field, name, type, base64]) => {
  const transfer = new DataTransfer();
  transfer.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type }));
  document.querySelector(field)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
}, [NOTES, name, type, content.toString('base64')]);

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
    await until(() => texts(page, '.chip a'), ['[Image #1]']);
    await attach(page, 'motion.mp4', 'video/mp4', MP4);
    await until(async () => (await texts(page, '.chip a')).length, 2);
    await attach(page, 'mix.wav', 'audio/wav', wav(30));
    await until(async () => (await texts(page, '.chip a')).length, 3);
    await attach(page, 'notes.txt', 'text/plain', Buffer.from('words'));
    await until(async () => (await texts(page, '.chip a')).length, 4);

    await page.locator('.chip a').nth(0).click();
    await until(() => page.locator('.viewer img').evaluate((img) => [img.clientWidth, img.clientHeight]), [400, 300]);
    await page.keyboard.press('Escape');
    await until(() => isOpen(page), false);
    for (const [i, kind] of [[1, 'video'], [2, 'audio']] as const) {
      await page.locator('.chip a').nth(i).click();
      const player = await page.locator(`.viewer ${kind}`).elementHandle() as any;
      await until(() => player.evaluate((e: HTMLMediaElement) => [Math.round(e.duration), e.controls, e.paused]), [30, true, true]);
      await player.evaluate((e: HTMLMediaElement) => e.play());
      // A hand that leaves the slider of a player has not pressed beside it.
      const { x, y } = (await page.locator('.viewer .stage').boundingBox())!;
      await page.locator(`.viewer ${kind}`).hover();
      await page.mouse.down();
      await page.mouse.move(x + 5, y + 5);
      await page.mouse.up();
      assert.equal(await isOpen(page), true);
      await page.keyboard.press('Escape');
      await until(() => isOpen(page), false);
      await until(() => player.evaluate((e: HTMLMediaElement) => e.paused), true);
    }
    await Promise.all([page.context().waitForEvent('page'), page.locator('.chip a').nth(3).click()]);
    assert.equal(await isOpen(page), false);
  });
});
