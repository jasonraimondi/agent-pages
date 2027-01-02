import { assert, test } from 'vite-plus/test';
import { blocks, noteBlocks } from '../../message.mjs';
import type { Node } from '../../web/shared/messages.tsx';
import { hashOf, headingKey, placeOf } from '../../web/notebook/address.ts';
import { linked } from '../../web/notebook/links.ts';

const links = {
  wiki: { pots: 'topics/pots/pots.md' },
  files: { '../a.md': 'topics/a.md', 'topics/a.md': 'topics/a.md', 'topics/pots/': 'topics/pots/' },
};
/** The nodes as short HTML, with the address of each link. */
const html = (nodes: Node[]): string =>
  nodes
    .map((node) => {
      if (typeof node === 'string') return node;
      const { tag, href, className, children } = node;
      if (className === 'sr-only') return '';
      const extra = href ?? className;
      return `<${tag}${extra ? ` ${extra}` : ''}>${html(children)}</${tag}>`;
    })
    .join('');
const drawn = (text: string) =>
  html(linked(noteBlocks(text), { path: 'topics/pots/new.md', text, isCut: false, links }));

test('a link to another note gets the address of it, and one to nothing gets none', () => {
  const pots = '#/topics/pots/pots.md';
  for (const [text, expected] of [
    ['[[pots]]', `<a ${pots}>pots</a>`],
    ['**[[pots|The pots]]**', `<strong><a ${pots}>The pots</a></strong>`],
    ['[[pots#Cost of one]]', `<a ${pots}?Cost%20of%20one>pots#Cost of one</a>`],
    ['[[#Cost]]', '<a #/topics/pots/new.md?Cost>#Cost</a>'],
    ['[a `b`](../a.md#some-part)', '<a #/topics/a.md?some-part>a <code>b</code></a>'],
    ['`topics/a.md`', '<a #/topics/a.md><code>topics/a.md</code></a>'],
    ['`topics/pots/`', '<a #/topics/pots/><code>topics/pots/</code></a>'],
    ['`src/shop.ts`', '<code>src/shop.ts</code>'],
    ['[[gone]]', '<span dead>gone</span>'],
    ['[a](gone.md)', '<span dead>a</span>'],
    ['[a](javascript:alert`1`)', '<span dead>a</span>'],
    ['[a](data:text/html,x)', '<span dead>a</span>'],
    ['[a](https://shop.example/)', '<a https://shop.example/>a</a>'],
    ['![a pot](gone.png)', '<span dead>Picture: a pot</span>'],
    ['![a pot](https://shop.example/a.png)', '<a https://shop.example/a.png>Picture: a pot</a>'],
  ] as const)
    assert.equal(drawn(text), `<p>${expected}</p>`, text);
  assert.equal(
    drawn('```\n[[pots]] topics/a.md\n```'),
    '<pre><code>[[pots]] topics/a.md</code></pre>',
  );
});

test('a name that every object of JavaScript has is no link', () => {
  const none = JSON.parse('{"wiki":{},"files":{}}');
  const shown = (text: string) =>
    html(linked(noteBlocks(text), { path: 'a.md', text, isCut: false, links: none }));
  for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    assert.equal(shown(`\`${name}\``), `<p><code>${name}</code></p>`);
    assert.equal(shown(`[[${name}]]`), `<p><span dead>${name}</span></p>`);
    assert.equal(shown(`[a](${name})`), '<p><span dead>a</span></p>');
  }
});

test('quotes and lists nest to a limit, and the rest of their marks is text', () => {
  const nested = (mark: string, depth: number) => drawn(`${mark.repeat(depth)}pots`);
  assert.equal(
    nested('> ', 3),
    `${'<blockquote>'.repeat(3)}<p>pots</p>${'</blockquote>'.repeat(3)}`,
  );
  for (const [mark, tag] of [
    ['>', '<blockquote>'],
    ['- ', '<ul>'],
    ['1. ', '<ol>'],
  ]) {
    const text = nested(mark, 20_000);
    assert.equal(text.split(tag).length - 1, 20, mark);
    assert.ok(text.includes(`${mark}pots`), mark);
  }
});

test('a paragraph of a note that is very long keeps its marks, and the next one is formatted', () => {
  const long = `*a* ${'word '.repeat(2_000)}`.trim();
  assert.equal(drawn(`${long}\n\n*b*`), `<p>${long}</p><p><em>b</em></p>`);
  assert.deepEqual(blocks(`**a** ${long}`)[0].children[0], { tag: 'strong', children: ['a'] });
});

test('a note has headings, tables, quotes, rules and emphasis, and its HTML is text', () => {
  const text = `# Pots
| Size | Cost |
|:--|--:|
| a\\|b | [[pots\\|p]] |

> Said
> - one
***
Ten *small* _pots_, ~~not~~ snake_case_name or 2*3*4
#tag
<img src=x onerror=alert(1)>`;
  assert.equal(
    drawn(text),
    '<h2>Pots</h2><table><thead><tr><th>Size</th><th>Cost</th></tr></thead><tbody><tr><td>a|b</td><td><a #/topics/pots/pots.md>p</a></td></tr></tbody></table>' +
      '<blockquote><p>Said</p><ul><li>one</li></ul></blockquote><hr></hr>' +
      '<p>Ten <em>small</em> <em>pots</em>, <del>not</del> snake_case_name or 2*3*4\n#tag\n<img src=x onerror=alert(1)></p>',
  );
});

test('a message of an agent keeps the marks that only a note has', () => {
  for (const text of ['# Pots', '> Said', '*small*', '[[pots]]', '[a](../a.md)', '| a |\n|---|'])
    assert.deepEqual(blocks(text), [{ tag: 'p', children: [text] }], text);
});

test('an address gives back the path and the heading that made it', () => {
  for (const path of ['a b.md', 'topics/100%?.md', 'topics/#1/ü.md', 'topics/pots/'])
    for (const heading of ['', 'Cost? 100%'])
      assert.deepEqual(placeOf(new URL(hashOf(path, heading), 'http://x').hash), { path, heading });
  assert.deepEqual(['', '#/', '#main'].map(placeOf), [null, null, undefined]);
  assert.equal(headingKey('Cost of `one` pot!'), headingKey('cost-of-one-pot'));
});
