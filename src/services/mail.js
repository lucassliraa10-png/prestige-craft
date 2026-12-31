'use strict';

/** Optional transactional email via Resend. Without RESEND_API_KEY, resets are issued by an admin. */

function isEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM);
}

async function sendPasswordResetEmail({ to, resetUrl, storeName }) {
  if (!isEmailConfigured()) return { delivered: false, reason: 'not_configured' };
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.RESEND_FROM,
        to: [to],
        subject: `Redefinição de senha — ${storeName || 'PRESTIGE'}`,
        text: `Você solicitou a redefinição de senha na loja ${storeName || 'PRESTIGE'}.\n\nUse este link para criar uma nova senha (válido por 30 minutos):\n${resetUrl}\n\nSe você não solicitou, ignore este e-mail.`,
      }),
    });
    if (!response.ok) {
      console.error('[mail] resend falhou:', response.status);
      return { delivered: false, reason: 'provider_error' };
    }
    return { delivered: true, reason: null };
  } catch (err) {
    console.error('[mail] erro ao enviar:', err.message);
    return { delivered: false, reason: 'provider_error' };
  }
}

module.exports = { isEmailConfigured, sendPasswordResetEmail };
