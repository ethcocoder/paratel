import type { MessageRecord } from '@paratel/core';

export interface ReplyContext {
  sessionId: string;
  /** Messages in this session, including the user's latest message. */
  history: MessageRecord[];
}

export interface Responder {
  readonly name: string;
  reply(text: string, context: ReplyContext): Promise<string>;
}

/**
 * Uses an OpenAI-compatible chat-completions endpoint when OPENAI_API_KEY is
 * set; otherwise falls back to a deterministic echo so the bot runs out of the
 * box. Replace this with any provider without touching the session engine.
 */
export function createResponder(): Responder {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  return apiKey ? openAIResponder(apiKey) : echoResponder();
}

export function echoResponder(): Responder {
  return {
    name: 'echo',
    async reply(text, { history }) {
      return `Echo (${history.length} messages in context): ${text}`;
    },
  };
}

function openAIResponder(apiKey: string): Responder {
  const baseUrl = (process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
  const systemPrompt = process.env.SYSTEM_PROMPT ?? 'You are a concise, helpful assistant.';

  return {
    name: `openai:${model}`,
    async reply(_text, { history }) {
      const messages = [
        { role: 'system', content: systemPrompt },
        ...history.slice(-40).map((message) => ({ role: message.role, content: message.content })),
      ];

      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ model, messages, max_tokens: 800 }),
      });

      if (!response.ok) {
        const body = await response.text();
        throw new Error(`LLM request failed (${response.status}): ${body.slice(0, 300)}`);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const content = data.choices?.[0]?.message?.content?.trim();
      if (!content) throw new Error('LLM returned an empty response');
      return content;
    },
  };
}
