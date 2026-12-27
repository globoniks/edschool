import type { MessageChannel } from '@prisma/client';

/**
 * Everything that knows MSG91's API. One account serves the whole platform.
 *
 * Both channels need templates approved beforehand (WhatsApp by Meta, SMS on
 * DLT), so messages are values for a template, never free text.
 */
export interface TemplateMessage {
  /** Our own id; MSG91 repeats it in WhatsApp delivery reports. */
  id: string;
  phone: string;
  /** In the order the WhatsApp template uses them; SMS uses the names. */
  values: { student: string; amount: string; school: string };
}

export type SendResult =
  | { outcome: 'accepted'; requestId: string | null }
  | { outcome: 'rejected'; error: string }
  /** No usable answer: it may have been sent, so it must not be sent again. */
  | { outcome: 'unknown'; error: string };

const env = (name: string) => process.env[name] || '';

export function availableChannels(): MessageChannel[] {
  if (!env('MSG91_AUTH_KEY')) return [];
  const channels: MessageChannel[] = [];
  if (env('MSG91_WHATSAPP_NUMBER') && env('MSG91_WHATSAPP_NAMESPACE') && env('MSG91_WHATSAPP_FEE_TEMPLATE')) {
    channels.push('WHATSAPP');
  }
  if (env('MSG91_SMS_FEE_TEMPLATE_ID')) channels.push('SMS');
  return channels;
}

/** 91XXXXXXXXXX for an Indian mobile number however it was typed, otherwise null. */
export function indianMobile(phone: string): string | null {
  const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(local) ? `91${local}` : null;
}

/** Most MSG91 accepts in one request. */
export const BATCH_SIZE = 1000;

export async function sendBatch(channel: MessageChannel, messages: TemplateMessage[]): Promise<SendResult> {
  const [path, body] = channel === 'WHATSAPP' ? whatsapp(messages) : sms(messages);
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${env('MSG91_API_BASE') || 'https://control.msg91.com/api/v5'}${path}`, {
      method: 'POST',
      headers: { authkey: env('MSG91_AUTH_KEY'), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    text = await res.text();
  } catch (error) {
    console.error('[msg91] no answer', channel, error);
    return { outcome: 'unknown', error: 'MSG91 did not answer; the message may or may not have been sent' };
  }
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) ?? {};
  } catch {
    // Judged by the status alone below.
  }
  if (res.status >= 500) {
    console.error('[msg91]', channel, res.status, text.slice(0, 500));
    return { outcome: 'unknown', error: 'MSG91 had a fault; the message may or may not have been sent' };
  }
  // MSG91 also reports errors with HTTP 200, as {type: "error"} or {hasError: true}.
  if (!res.ok || data.type === 'error' || data.hasError === true || data.status === 'fail') {
    console.error('[msg91]', channel, res.status, text.slice(0, 500));
    const reason = [data.message, data.errors].find((v) => typeof v === 'string') as string | undefined;
    return { outcome: 'rejected', error: (reason ?? `MSG91 refused the message (${res.status})`).slice(0, 300) };
  }
  const nested = data.data as Record<string, unknown> | undefined;
  const requestId = [data.request_id, nested?.request_id, channel === 'SMS' ? data.message : null].find(
    (v) => typeof v === 'string'
  ) as string | undefined;
  return { outcome: 'accepted', requestId: requestId ?? null };
}

const whatsapp = (messages: TemplateMessage[]): [string, unknown] => [
  '/whatsapp/whatsapp-outbound-message/bulk/',
  {
    integrated_number: env('MSG91_WHATSAPP_NUMBER'),
    content_type: 'template',
    payload: {
      messaging_product: 'whatsapp',
      type: 'template',
      template: {
        name: env('MSG91_WHATSAPP_FEE_TEMPLATE'),
        language: { code: env('MSG91_WHATSAPP_LANGUAGE') || 'en', policy: 'deterministic' },
        namespace: env('MSG91_WHATSAPP_NAMESPACE'),
        to_and_components: messages.map(({ id, phone, values }) => ({
          to: [phone],
          components: {
            body_1: { type: 'text', value: values.student },
            body_2: { type: 'text', value: values.amount },
            body_3: { type: 'text', value: values.school },
          },
          CRQID: id,
        })),
      },
    },
  },
];

const sms = (messages: TemplateMessage[]): [string, unknown] => [
  '/flow',
  {
    template_id: env('MSG91_SMS_FEE_TEMPLATE_ID'),
    recipients: messages.map(({ phone, values }) => ({ mobiles: phone, ...values })),
  },
];
