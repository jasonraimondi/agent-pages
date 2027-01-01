// What the tests of the viewer do in each engine.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, Page } from 'playwright';
import { MP4, wav } from './media-files.mts';
import { question, startPages, until, workstream } from './page-harness.mts';
import { png } from './picture-files.mts';
import { openPage, texts } from './webkit-harness.mts';

export const NOTES = '[id="a/b/notes"]';

/** Writes files that an agent shows, and gives the entries that show them. */
export function files(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'browser-viewer-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const put = (name: string, content: Buffer) => {
    writeFileSync(join(folder, name), content);
    return join(folder, name);
  };
  return {
    picture: (label: string, width: number, height: number, shade = 90) => ({ image: put(`${width}x${height}-${shade}.png`, png(width, height, shade)), label }),
    sound: (label: string) => ({ audio: put('sound.wav', wav(30)), label }),
  };
}

export const isOpen = async (page: Page) => await page.locator('dialog.viewer').count() === 1;

/** Pastes a file into the notes of question b, and waits for its chip. */
export async function attach(page: Page, name: string, type: string, content: Buffer) {
  const chips = async () => (await texts(page, '.chip a')).length;
  const before = await chips();
  await page.evaluate(([field, name, type, base64]) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type }));
    document.querySelector(field)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, [NOTES, name, type, content.toString('base64')]);
  await until(chips, before + 1);
}

/** Long enough for a viewer that closes to leave the page. */
const SETTLE_MS = 400;

/** Only a press that begins and ends beside the picture or player closes the viewer. */
export async function closesOnlyBeside(t: TestContext, browser: Browser) {
  const pages = await startPages(t);
  const page = await openPage(t, browser, await pages.brief('desk', workstream('a', { questions: [question('b')] })), 'desktop');
  await attach(page, 'shot.png', 'image/png', png(400, 300, 90));
  await attach(page, 'motion.mp4', 'video/mp4', MP4);
  await attach(page, 'mix.wav', 'audio/wav', wav(30));
  // WebKit without a screen on Linux never answers once a picture is dragged. Chrome, and WebKit on a Mac, cover it.
  const hangsOnImageDrag = process.platform === 'linux' && browser.browserType().name() === 'webkit';
  for (const [i, kind] of [[1, 'video'], [2, 'audio'], [0, 'img']] as const) {
    const open = async () => {
      await page.locator('.chip a').nth(i).click();
      if (kind === 'img') await until(() => page.locator('.viewer img').evaluate((img) => img.clientWidth), 400);
      else await until(() => page.locator(`.viewer ${kind}`).evaluate((e) => Math.round((e as HTMLMediaElement).duration)), 30);
      const box = (await page.locator(`.viewer ${kind}`).boundingBox())!;
      return { box, middle: { x: box.x + box.width / 2, y: box.y + box.height / 2 }, beside: { x: box.x + box.width / 2, y: box.y - 40 } };
    };
    const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 4 });
      await page.mouse.up();
      await sleep(SETTLE_MS);
    };
    const { box, middle, beside } = await open();
    const low = [12, 20, 28].map((up) => ({ x: middle.x, y: box.y + box.height - up }));
    for (const from of kind === 'img' && hangsOnImageDrag ? [] : [middle, ...low]) {
      await drag(from, beside);
      assert.equal(await isOpen(page), true, `${kind}: from ${from.y - box.y} of ${box.height} to beside it`);
    }
    await drag(beside, middle);
    assert.equal(await isOpen(page), true, `${kind}: from beside it onto it`);
    await drag(beside, { x: beside.x + 60, y: beside.y });
    assert.equal(await isOpen(page), false, `${kind}: beside it`);
  }
}

/** Back closes the viewer alone, no way to close it leaves a step behind, and a reload or Forward brings nothing back. */
export async function leavesHistoryAlone(t: TestContext, browser: Browser) {
  const pages = await startPages(t);
  const { picture } = files(t);
  const context = [picture('After', 1200, 900)];
  const more = [...'cdefgh'].map(question);
  const round = (shown: object[]) => ({ questions: [...more, { ...question('b'), context: shown }, ...[...'ijklmn'].map(question)] });
  const brief = await pages.brief('desk', workstream('a', round(context)), workstream('z', { questions: more }));
  const first = await pages.round('first', { questions: more });
  const grill = await pages.round('grill', round(context));
  const grillHash = new URL(grill).hash;
  const firstHash = new URL(first).hash;
  for (const [url, before, here] of [[`${brief}#z`, '#z', '#a'], [first, firstHash, grillHash]] as const) {
    const page = await openPage(t, browser, url, 'phone');
    const state = () => page.evaluate(() => [location.hash, document.querySelectorAll('.viewer').length]);
    const go = (by: number) => page.evaluate((n) => history.go(n), by);
    const link = page.locator('.picture a');
    const top = () => link.evaluate((a) => Math.round(a.getBoundingClientRect().top));
    const isSteady = async (at: number) => {
      await sleep(SETTLE_MS);
      assert.deepEqual(await state(), [here, 0]);
      assert.ok(Math.abs(await top() - at) <= 1, `the picture was at ${at} and is at ${await top()}`);
    };
    await until(state, [before, 0]);
    await page.evaluate((hash) => { location.hash = hash; }, here);
    await link.waitFor();
    await sleep(SETTLE_MS);
    const open = async () => {
      await link.evaluate((a) => scrollBy({ top: a.getBoundingClientRect().top - 250, behavior: 'instant' }));
      const at = await top();
      await link.tap();
      await until(state, [here, 1]);
      await page.evaluate(() => {
        new MutationObserver((_, observer) => {
          if (document.querySelector('.viewer')) return;
          observer.disconnect();
          (window as any).__entryAtClose = history.state?.isViewer ?? false;
        }).observe(document.body, { childList: true });
      });
      await sleep(SETTLE_MS);
      return at;
    };
    const ways = {
      Back: () => go(-1),
      Escape: () => page.keyboard.press('Escape'),
      'the button': () => page.locator('.viewer button').tap(),
      'the button, pressed twice': () => page.locator('.viewer button').evaluate((button: HTMLButtonElement) => { button.click(); button.click(); }),
      'a tap beside it': () => page.locator('.viewer .stage').tap({ position: { x: 5, y: 5 } }),
      'a reload': async () => { await page.reload(); await link.waitFor(); },
    };
    for (const [way, close] of Object.entries(ways)) {
      await t.test(`${here === '#a' ? 'brief' : 'grill'}: ${way}`, async () => {
        const at = await open();
        await close();
        await until(state, [here, 0]);
        await isSteady(at);
        if (way !== 'a reload') {
          assert.equal(await link.evaluate((a) => a === document.activeElement), true);
          assert.equal(await page.evaluate(() => (window as any).__entryAtClose), false, 'the page can be clicked while the step back is still to come');
        }
        await go(1);
        await isSteady(at);
        await go(-1);
        await until(state, [before, 0]);
        await go(1);
        await until(state, [here, 0]);
        await link.waitFor();
        await sleep(SETTLE_MS);
      });
    }

    await open();
    await page.evaluate((hash) => { location.hash = hash; }, before);
    await until(state, [before, 0]);
    await sleep(SETTLE_MS);
    if (here === '#a') assert.equal(await page.evaluate(() => document.activeElement?.id), 'z/heading');
    await go(-1);
    await until(state, [here, 0]);
    await sleep(SETTLE_MS);
    await go(-1);
    await until(state, [before, 0]);
  }
}
