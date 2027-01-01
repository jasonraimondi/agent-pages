import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium, webkit, type Page } from 'playwright';
import { fakeClaude, shopDay } from './fake-claude.ts';
import { chrome, decision, NOTES, questions, startPages, until, workstream } from './page-harness.ts';
import { files } from './viewer-files.ts';

const output = process.env.PICTURES;
assert.ok(output, 'Set PICTURES to the folder for this set of pictures.');
mkdirSync(output, { recursive: true });
const before = process.env.COMPARE_WITH;

// A few pixels along rounded edges of a brief can differ even between two loads of one build.
async function changedPixels(page: Page, left: Buffer, right: Buffer) {
  return page.evaluate(async (images) => {
    const [a, b] = await Promise.all(images.map(async (data) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    }));
    if (a.width !== b.width || a.height !== b.height) return Infinity;
    let count = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      if (a.data.slice(i, i + 4).some((v, j) => v !== b.data[i + j])) count++;
    }
    return count;
  }, [left.toString('base64'), right.toString('base64')]);
}

for (const engine of [chromium, webkit]) {
  for (const width of [390, 1440]) for (const colorScheme of ['light', 'dark'] as const) {
    test(`${engine.name()}-${width}-${colorScheme}`, async (t) => {
      const folder = mkdtempSync(join(tmpdir(), 'page-pictures-'));
      t.after(() => rmSync(folder, { recursive: true, force: true }));
      const pages = await startPages(t, { AGENT_PAGES_CLAUDE: fakeClaude(folder, shopDay()).program });
      const browser = await engine.launch({ executablePath: engine === chromium ? chrome : undefined });
      t.after(() => browser.close());
      const options = { viewport: { width, height: 844 }, colorScheme, reducedMotion: 'reduce' as const, timezoneId: 'UTC' };
      const page = await browser.newPage(options);
      await page.clock.setFixedTime(new Date('2026-01-02T12:00:00Z'));
      const differences: string[] = [];
      async function picture(state: string, selector: string, brief = false) {
        await page.locator(selector).first().waitFor();
        await page.getByText(/^Loading.*…$/).first().waitFor({ state: 'hidden' });
        await page.evaluate(async (past) => {
          await document.fonts.ready;
          await Promise.all([...document.images].map((image) => image.decode()));
          if (past) {
            const top = document.querySelector('.past')!.getBoundingClientRect().top + scrollY;
            scrollTo({ top: Math.round(top) - 160, behavior: 'instant' });
          }
          await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
        }, state === 'past');
        const name = `${t.name}-${state}.png`;
        const data = await page.screenshot({
          path: join(output!, name), animations: 'disabled', caret: 'hide',
          style: '.ea-state .status, .after, .past time, .age { visibility: hidden !important }',
        });
        if (!before) return;
        const old = readFileSync(join(before, name));
        if (data.equals(old)) return;
        if (brief && await changedPixels(page, old, data) <= 100) return;
        differences.push(name);
      }

      const grill = await pages.round('Release', questions('a', 'b'));
      const root = new URL('.', grill);
      const brief = (question: string) => pages.brief('Review', workstream('shop', {
        questions: [{ ...decision.questions[0], question }],
      }), workstream('docs'));
      const desk = await brief('Ready to ship?');
      const enabled = await fetch(new URL('slack/api/on', root), {
        method: 'POST', headers: { origin: root.origin }, body: JSON.stringify({ on: true }),
      });
      assert.ok(enabled.ok);
      await page.goto(new URL('slack/', root).href);
      await page.getByText('Check now').click();
      await picture('slack', '.facts strong');
      await page.goto(new URL('later/', root).href);
      await picture('later', '.put-off.empty');
      await page.goto(grill);
      await picture('grills', NOTES);
      await page.click('.actions .primary');
      await picture('folded', '.fold');
      await page.click('.fold');
      await picture('opened', '.question');

      await page.goto(desk);
      await picture('briefs', '.workstream .item', true);
      if (width === 390) {
        await page.click('#drawer-toggle');
        await picture('drawer', '#drawer', true);
        await page.keyboard.press('Escape');
      }
      await page.click('[id="shop/gate/No"]');
      await page.click('#send .primary');
      await picture('sent', '.item[data-state=sent] .state', true);
      await brief('Ready tomorrow?');
      await page.click('.past > summary');
      await picture('past', '.past > ul > li', true);

      const context = [files(t).picture('Sample', 600, 400)];
      await page.goto(await pages.round('Preview', { questions: [{ ...questions('a').questions[0], context }] }));
      await page.click('.picture a');
      await picture('viewer', 'dialog.viewer img');
      await page.keyboard.press('Escape');
      const url = await pages.round('Notes', questions('a'));
      await page.goto(url);
      const other = await browser.newPage(options);
      await other.goto(url);
      await page.route('**/api/draft*', (route) => route.abort());
      await page.fill(NOTES, 'First edit');
      await other.fill(NOTES, 'Second edit');
      await until(() => pages.draft('Notes', 'a')?.notes, 'Second edit');
      await page.unroute('**/api/draft*');
      await picture('conflict', '.conflict .newer');
      await page.goto(new URL('settings', root).href);
      await page.locator('#slack-app button').waitFor();
      await page.locator('#linear-off:checked').waitFor();
      await page.locator('#close-old[aria-disabled=false]').waitFor();
      await picture('settings', '#theme input:checked');
      if (colorScheme === 'light') {
        await page.locator('#theme').getByText('Dark').click();
        await picture('forced-dark', '#theme input[value=dark]:checked');
      }
      assert.deepEqual(differences, []);
    });
  }
}
