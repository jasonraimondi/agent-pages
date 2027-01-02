import { z } from 'zod';

const MAX_NAME = 80;

const name = z
  .string()
  .transform((text) => (text.length > MAX_NAME ? `${text.slice(0, MAX_NAME)}…` : text));
export const Stamp = z.string().regex(/^\d+\.\d{6}$/);

/** What Slack says when it holds something back. Each of these can be missing. */
const More = {
  has_more: z.boolean().nullish(),
  page_limit_reached: z.boolean().nullish(),
  warning: z.string().nullish(),
  response_metadata: z
    .looseObject({
      next_cursor: z.string().nullish(),
      page_limit_reached: z.boolean().nullish(),
      warnings: z.array(z.string()).nullish(),
    })
    .nullish(),
};
export type Paged = z.infer<z.ZodObject<typeof More>>;

/** Keeps the other fields too, because `content.ts` has to see whether one of them can hold something to read. */
const Message = z.looseObject({
  ts: Stamp,
  thread_ts: Stamp.nullish(),
  latest_reply: Stamp.nullish(),
  user: z.string().nullish(),
  username: z.string().nullish(),
});
export type SlackMessage = z.infer<typeof Message>;
const Messages = z.object({ messages: z.array(Message), ...More });

/** What Slack may be asked, and the form of each answer. The key can do more than this, so nothing that writes or marks as read may get in here. */
export const ANSWERS = {
  'auth.test': z.object({ user: name, team: name, user_id: z.string().regex(/^[UW][A-Z0-9]+$/) }),
  // A hit in another form must not take the others along, so `searches.ts` reads each by itself.
  'assistant.search.context': z.object({
    results: z.object({ messages: z.array(z.unknown()) }),
    ...More,
  }),
  'conversations.history': Messages,
  'conversations.replies': Messages,
  'users.info': z.object({
    user: z.object({
      name: z.string().nullish(),
      real_name: z.string().nullish(),
      profile: z.object({ display_name: z.string().nullish() }).nullish(),
    }),
  }),
};
export type Method = keyof typeof ANSWERS;
export type Answer<M extends Method> = z.infer<(typeof ANSWERS)[M]>;
export const METHODS = Object.keys(ANSWERS);
