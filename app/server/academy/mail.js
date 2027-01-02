// SPDX-License-Identifier: AGPL-3.0-only
export function reportMailer(env = process.env, transport = fetch) {
  const { DANGG_REPORT_FROM: from, DANGG_REPORT_RESEND_KEY: key } = env;
  if (!from || !key) return null;
  return async ({ to, subject, text, attachment, id }) => {
    const response = await transport('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Idempotency-Key': id },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        text,
        attachments: attachment
          ? [{ filename: 'tournament-analysis.txt', content: Buffer.from(attachment).toString('base64') }]
          : undefined,
      }),
    });
    if (!response.ok || !(await response.json()).id)
      throw Error('Email provider did not accept the message.');
  };
}
