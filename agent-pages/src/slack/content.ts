// What a message of Slack says, with what hangs on it, and whether that is all of it. Only the forms and fields that are named
// here count as read, so whatever else can hold something makes a message one that is not whole.
import { isRecord } from '../../http.ts';

/** `isWhole` is false when a part of the message is missing in `text`. */
export type Content = { text: string; isWhole: boolean };
type Read = (value: unknown) => Content;

const NOTHING: Content = { text: '', isWhole: true };
const UNSEEN: Content = { text: '(with something that you cannot see)', isWhole: false };

const joined = (parts: Content[], separator = '\n'): Content => ({
  text: parts
    .map(({ text }) => text)
    .filter(Boolean)
    .join(separator),
  isWhole: parts.every(({ isWhole }) => isWhole),
});

/** A number or a switch that nobody named can say that Slack left something out. */
const holdsNothing = (value: unknown): boolean =>
  typeof value === 'string'
    ? !value.trim()
    : typeof value === 'object' && value !== null
      ? Object.values(value).every(holdsNothing)
      : !value;

/** Reads each field of an object that `reads` names, in that order. `facts` names those that hold nothing for a reader, and any other field that holds something is unseen. */
function fieldsOf(value: unknown, reads: Record<string, Read>, facts: string[] = []): Content {
  if (!isRecord(value)) return UNSEEN;
  const isKnown = Object.entries(value).every(
    ([name, field]) =>
      ['type', 'block_id', ...facts].includes(name) ||
      Object.hasOwn(reads, name) ||
      holdsNothing(field),
  );
  return joined([
    ...Object.entries(reads).map(([name, read]) => read(value[name])),
    isKnown ? NOTHING : UNSEEN,
  ]);
}

const textOf: Read = (value) =>
  typeof value === 'string'
    ? { text: value.trim(), isWhole: true }
    : value == null
      ? NOTHING
      : UNSEEN;
const listOf =
  (read: Read, separator?: string): Read =>
  (value) =>
    Array.isArray(value) ? joined(value.map(read), separator) : value == null ? NOTHING : UNSEEN;
const byType =
  (reads: Record<string, Read>): Read =>
  (value) =>
    isRecord(value) && typeof value.type === 'string' && Object.hasOwn(reads, value.type)
      ? reads[value.type](value)
      : UNSEEN;

const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** A piece of a `rich_text`, in the markup that the text of a message has. `write` gets the fields in the order of `names`, and only the first one has to be there. */
const pieceOf =
  (names: string[], write: (...values: string[]) => string, facts: string[] = []): Read =>
  (value) => {
    if (!isRecord(value)) return UNSEEN;
    const values = names.map((name) => value[name] ?? '');
    if (
      value[names[0]] == null ||
      !values.every((one) => typeof one === 'string' || typeof one === 'number')
    )
      return UNSEEN;
    return joined(
      [
        { text: write(...values.map(String)), isWhole: true },
        fieldsOf(value, {}, ['style', ...names, ...facts]),
      ],
      ' ',
    );
  };
/** Slack can show an address as its own label, whole or cut short (`truncated`). The text of a message then has the address alone. */
function linkOf(url: string, label: string): string {
  const isAddress = url.startsWith(label.replace(/(?:…|\.{3})$/, ''));
  return `<${escaped(url)}${isAddress ? '' : `|${escaped(label)}`}>`;
}
const PIECE = byType({
  text: pieceOf(['text'], escaped),
  link: pieceOf(['url', 'text'], linkOf, ['unsafe', 'truncated']),
  emoji: pieceOf(
    ['name', 'skin_tone'],
    (name, tone) => `:${name}:${tone && `:skin-tone-${tone}:`}`,
    ['unicode'],
  ),
  user: pieceOf(['user_id'], (id) => `<@${id}>`),
  usergroup: pieceOf(['usergroup_id'], (id) => `<!subteam^${id}>`),
  channel: pieceOf(['channel_id'], (id) => `<#${id}>`),
  broadcast: pieceOf(['range'], (range) => `<!${range}>`),
  date: pieceOf(
    ['timestamp', 'format', 'fallback'],
    (at, format, fallback) => `<!date^${at}^${escaped(format)}|${escaped(fallback)}>`,
    ['url'],
  ),
  color: pieceOf(['value'], escaped),
});
const pieces: Read = (value) =>
  fieldsOf(value, { elements: listOf(PIECE, '') }, ['language', 'border']);
function itemsOf({ style, offset }: Record<string, unknown>): Read {
  const markOf = (i: number) => (style === 'ordered' ? `${Number(offset ?? 0) + i + 1}.` : '•');
  return (items) =>
    Array.isArray(items)
      ? joined(
          items.map((item, i) => joined([{ text: markOf(i), isWhole: true }, pieces(item)], ' ')),
        )
      : UNSEEN;
}
const RICH = byType({
  rich_text_section: pieces,
  rich_text_quote: pieces,
  rich_text_preformatted: pieces,
  rich_text_list: (value) =>
    isRecord(value)
      ? fieldsOf(value, { elements: itemsOf(value) }, ['style', 'indent', 'offset', 'border'])
      : UNSEEN,
});

const TEXT_OBJECT: Read = (value) =>
  value == null ? NOTHING : fieldsOf(value, { text: textOf }, ['emoji', 'verbatim']);

const IMAGE_FACTS = [
  'image_url',
  'slack_file',
  'fallback',
  'image_width',
  'image_height',
  'image_bytes',
  'is_animated',
];

/** The picture in the preview of a link is of the page behind the link, which the model does not get either. It gets the words on it. */
function blockOf(isPreview: boolean): Read {
  const picture: Read = (value) =>
    value == null
      ? NOTHING
      : isPreview && isRecord(value) && value.type === 'image'
        ? fieldsOf(value, { title: TEXT_OBJECT, alt_text: textOf }, IMAGE_FACTS)
        : UNSEEN;
  return byType({
    divider: (value) => fieldsOf(value, {}),
    header: (value) => fieldsOf(value, { text: TEXT_OBJECT }),
    section: (value) =>
      fieldsOf(value, { text: TEXT_OBJECT, fields: listOf(TEXT_OBJECT), accessory: picture }, [
        'expand',
      ]),
    context: (value) =>
      fieldsOf(value, {
        elements: listOf((element) =>
          isRecord(element) && element.type === 'image' ? picture(element) : TEXT_OBJECT(element),
        ),
      }),
    image: picture,
    rich_text: (value) => fieldsOf(value, { elements: listOf(RICH) }),
  });
}

/** Takes out what Slack writes in another way in a text than in its blocks: spaces, the signs of a format, and the names behind ids. */
const bare = (text: string) =>
  text
    .replace(/(<[@#!][^<>|]*)\|[^<>]*>/g, '$1>')
    .replace(/&gt;|\u{FE0E}|[\s*_~`•◦▪\u{200B}]/gu, '');
/** What Slack gives a second time beside `text`, or all of it when it says anything else: an app can send another text than its blocks. */
const unlessSame =
  (text: unknown, read: Read): Read =>
  (value) => {
    const content = read(value);
    return content.isWhole && typeof text === 'string' && bare(content.text) === bare(text)
      ? NOTHING
      : content;
  };

const FILES: Read = (value) =>
  value == null || (Array.isArray(value) && !value.length)
    ? NOTHING
    : { text: '(with a file)', isWhole: false };

const ATTACHMENT_FACTS = [
  // Slack shows the fallback only where it cannot show the attachment.
  'fallback',
  'color',
  'mrkdwn_in',
  'ts',
  'callback_id',
  'attachment_type',
  'from_url',
  'original_url',
  'title_link',
  'author_id',
  'author_link',
  'author_icon',
  'footer_icon',
  'service_icon',
  'service_url',
  'channel_id',
  'channel_team',
  'team_id',
  'bot_id',
  'bot_team_id',
  'app_id',
  'app_unfurl_url',
  'msg_subtype',
  'id',
  'is_share',
  'is_msg_unfurl',
  'is_reply_unfurl',
  'is_thread_root_unfurl',
  'is_app_unfurl',
  'is_animated',
  'image_width',
  'image_height',
  'image_bytes',
  'thumb_width',
  'thumb_height',
  'thumb_size',
  'video_html_width',
  'video_html_height',
  'audio_html_width',
  'audio_html_height',
];
/** Names, which the model does not get. */
const SHARE_FACTS = ['author_name', 'author_subname', 'channel_name', 'footer'];
const PREVIEW_FACTS = [
  'author_name',
  'author_subname',
  'service_name',
  'media_type',
  'image_url',
  'thumb_url',
  'video_html',
  'video_url',
  'audio_html',
];

function attachmentOf(value: unknown): Content {
  if (!isRecord(value)) return UNSEEN;
  const { text, from_url: url } = value;
  const isShare = Boolean(value.is_share || value.is_msg_unfurl || value.message_blocks);
  const isPreview =
    !isShare &&
    typeof url === 'string' &&
    url !== '' &&
    !/^https?:\/\/[\w.-]+\.slack\.com\//i.test(url);
  const quoted: Read = (block) =>
    fieldsOf(block, { message: messageOf }, ['team', 'channel', 'ts']);
  const content = fieldsOf(
    value,
    {
      pretext: textOf,
      title: textOf,
      text: textOf,
      blocks: unlessSame(text, listOf(blockOf(isPreview))),
      message_blocks: unlessSame(text, listOf(quoted)),
      fields: listOf((field) => fieldsOf(field, { title: textOf, value: textOf }, ['short'])),
      attachments: listOf(attachmentOf),
      files: FILES,
      ...(!isShare && { footer: textOf }),
    },
    [...ATTACHMENT_FACTS, ...(isShare ? SHARE_FACTS : isPreview ? PREVIEW_FACTS : [])],
  );
  if (!content.text)
    return isPreview ? content : { text: `[Attached: ${UNSEEN.text}]`, isWhole: false };
  return { ...content, text: `[Attached: ${content.text}]` };
}

/** The kinds of message that a person types. One without a kind is typed too. */
const TYPED: unknown[] = ['me_message', 'file_share', 'thread_broadcast'];
const KNOWN = [...TYPED, 'bot_message', 'tombstone'];
const kindOf: Read = (value) => (value == null || KNOWN.includes(value) ? NOTHING : UNSEEN);

const MESSAGE_FACTS = [
  'is_locked',
  'is_starred',
  'subscribed',
  'hidden',
  'upload',
  'display_as_bot',
  'mrkdwn',
  'reply_count',
  'reply_users_count',
  'unread_count',
  'ts',
  'thread_ts',
  'user',
  'username',
  'team',
  'user_team',
  'source_team',
  'user_profile',
  'client_msg_id',
  'bot_id',
  'app_id',
  'bot_profile',
  'icons',
  'edited',
  'reactions',
  'reply_users',
  'latest_reply',
  'parent_user_id',
  'last_read',
  'pinned_to',
  'pinned_info',
  'saved',
  'permalink',
  'metadata',
  // The first message of the thread, beside a reply that was sent to the channel too. Whoever reads the reply has it already.
  'root',
  // What `mcp_app`, `app_attribution` and `agent_session` hold is not known, so they are not here.
];

const messageOf: Read = (value) =>
  isRecord(value)
    ? fieldsOf(
        value,
        {
          text: textOf,
          blocks: unlessSame(value.text, listOf(blockOf(false))),
          attachments: listOf(attachmentOf),
          files: FILES,
          subtype: kindOf,
        },
        MESSAGE_FACTS,
      )
    : UNSEEN;

/** Each of these marks a message that an app or an agent sent, also one in the name of the user. */
const SENT_BY = ['bot_id', 'bot_profile', 'app_id', 'mcp_app', 'app_attribution', 'agent_session'];

/**
 * Whether the user typed this message. Slack also puts his id into what it writes about him and into what an app sends in his
 * name, and neither is his answer. Each message that he types has a `client_msg_id`.
 */
export const isAnswerOf = (me: string, message: Record<string, unknown>): boolean =>
  message.user === me &&
  Boolean(message.client_msg_id) &&
  SENT_BY.every((name) => message[name] == null) &&
  (message.subtype == null || TYPED.includes(message.subtype));

/** Whether Slack only tells here who came or went, or that a topic, a purpose or a name is new. It asks nothing and answers nothing. */
export const isNotice = (message: Record<string, unknown>): boolean =>
  /^(?:channel|group)_(?:join|leave|topic|purpose|name)$/.test(String(message.subtype)) &&
  fieldsOf(message, { text: textOf }, [
    ...MESSAGE_FACTS,
    'subtype',
    'inviter',
    'topic',
    'purpose',
    'old_name',
    'name',
  ]).isWhole;

export function contentOf(message: Record<string, unknown>): Content {
  const { text, isWhole } = messageOf(message);
  return { text, isWhole: isWhole && text !== '' };
}
