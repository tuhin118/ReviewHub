import type { Env } from '../types/env.ts';
import { ServiceUnavailableError } from './errors.ts';
import { isSafeHttpsUrl } from './validation.ts';

const BREVO_SMTP_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const BREVO_TIMEOUT_MS = 7000;

export interface ValidatedEmailServiceConfig {
  apiKey: string;
  senderEmail: string;
  senderName: string;
  appOrigin: string;
}

export type BrevoDispatchResult =
  | { outcome: 'sent' }
  | { outcome: 'confirmed_rejection'; status: number }
  | { outcome: 'rate_limited_429'; status: number }
  | { outcome: 'daily_quota_exhausted'; status: number }
  | { outcome: 'timeout_408'; status: number }
  | { outcome: 'upstream_5xx'; status: number }
  | { outcome: 'network_timeout' }
  | { outcome: 'ambiguous_delivery'; status: number };

export function validateEmailServiceConfig(env: Env): ValidatedEmailServiceConfig {
  const apiKey = env.BREVO_API_KEY?.trim() ?? '';
  const senderEmail = env.EMAIL_FROM?.trim() ?? '';
  const senderName = env.EMAIL_FROM_NAME?.trim() || 'ReviewHub';
  const rawOrigin = env.APP_ORIGIN?.trim() ?? '';

  if (!apiKey || !senderEmail || !rawOrigin) {
    throw new ServiceUnavailableError(
      'Password recovery email delivery is not configured',
    );
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)) {
    throw new ServiceUnavailableError(
      'Password recovery sender email configuration is invalid',
    );
  }

  let appOrigin: string;
  try {
    const parsed = new URL(rawOrigin);
    if (env.ENVIRONMENT === 'production') {
      if (!isSafeHttpsUrl(rawOrigin)) {
        throw new Error('Insecure origin');
      }
    } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Invalid origin protocol');
    }
    appOrigin = parsed.origin;
  } catch {
    throw new ServiceUnavailableError(
      'Password recovery application origin configuration is invalid',
    );
  }

  return {
    apiKey,
    senderEmail,
    senderName,
    appOrigin,
  };
}

export function buildPasswordResetFragmentLink(
  appOrigin: string,
  rawToken: string,
): string {
  return `${appOrigin}/reset-password#token=${encodeURIComponent(rawToken)}`;
}

function isQuotaExhaustedPayload(bodyText: string): boolean {
  return /quota|credit|not_enough_credits|daily.*limit|limit.*exceeded|plan.*limit/i.test(
    bodyText,
  );
}

export async function sendPasswordResetEmailViaBrevo(
  config: ValidatedEmailServiceConfig,
  input: {
    toEmail: string;
    toName: string;
    rawToken: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<BrevoDispatchResult> {
  const resetLink = buildPasswordResetFragmentLink(config.appOrigin, input.rawToken);
  const safeName = input.toName.replace(/[\r\n<>]/g, ' ').trim() || 'ReviewHub User';

  const htmlContent = [
    '<div style="font-family:system-ui,-apple-system,sans-serif;background:#020705;color:#f3faf6;padding:24px;border:1px solid #16a34a;border-radius:10px;">',
    '<h2 style="margin:0 0 12px;color:#20ff9a;">ReviewHub Password Reset</h2>',
    `<p style="margin:0 0 14px;color:#cfded6;">Hello ${safeName}, we received a request to reset your ReviewHub account password.</p>`,
    `<p style="margin:0 0 18px;"><a href="${resetLink}" style="display:inline-block;padding:12px 20px;background:#20ff9a;color:#020a06;font-weight:700;text-decoration:none;border-radius:8px;">Reset Password</a></p>`,
    '<p style="margin:0 0 8px;color:#cfded6;">This link expires in <strong>30 minutes</strong> and can only be used once.</p>',
    `<p style="margin:0 0 12px;color:#8ea89b;font-size:13px;">If the button link does not open directly, visit <strong>${config.appOrigin}/reset-password</strong> and paste this Recovery Token:<br/><code style="color:#58ffb3;word-break:break-all;">${input.rawToken}</code></p>`,
    '<p style="margin:0;color:#8ea89b;font-size:12px;">If you did not request a password reset, you can safely ignore this email.</p>',
    '</div>',
  ].join('');

  const textContent = [
    'ReviewHub Password Reset',
    '',
    `Hello ${safeName},`,
    'We received a request to reset your ReviewHub account password.',
    '',
    `Reset Link (expires in 30 minutes, single-use): ${resetLink}`,
    '',
    `If your email client strips the link fragment, open ${config.appOrigin}/reset-password and paste this Recovery Token:`,
    input.rawToken,
    '',
    'If you did not request this, you can safely ignore this email.',
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BREVO_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetchImpl(BREVO_SMTP_ENDPOINT, {
      method: 'POST',
      headers: {
        'api-key': config.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          name: config.senderName,
          email: config.senderEmail,
        },
        to: [
          {
            email: input.toEmail,
            name: safeName,
          },
        ],
        subject: 'ReviewHub — Reset Your Password (Expires in 30 Minutes)',
        htmlContent,
        textContent,
      }),
      signal: controller.signal,
    });
  } catch {
    return { outcome: 'network_timeout' };
  } finally {
    clearTimeout(timer);
  }

  if (response.status >= 200 && response.status < 300) {
    return { outcome: 'sent' };
  }

  let errorBody = '';
  try {
    errorBody = (await response.text()).slice(0, 600);
  } catch {
    errorBody = '';
  }

  if (response.status === 408) {
    return { outcome: 'timeout_408', status: response.status };
  }

  if (response.status === 402 || (response.status === 429 && isQuotaExhaustedPayload(errorBody))) {
    return { outcome: 'daily_quota_exhausted', status: response.status };
  }

  if (response.status === 403 && isQuotaExhaustedPayload(errorBody)) {
    return { outcome: 'daily_quota_exhausted', status: response.status };
  }

  if (response.status === 429) {
    return { outcome: 'rate_limited_429', status: response.status };
  }

  if (
    response.status === 400 ||
    response.status === 401 ||
    response.status === 403 ||
    response.status === 404 ||
    response.status === 422
  ) {
    return { outcome: 'confirmed_rejection', status: response.status };
  }

  if (response.status >= 500 && response.status < 600) {
    return { outcome: 'upstream_5xx', status: response.status };
  }

  return { outcome: 'ambiguous_delivery', status: response.status };
}
