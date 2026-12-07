const tls = require('node:tls');

function createSmtpLineReader(socket) {
  let buffer = '';
  const waiters = [];

  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    while (waiters.length > 0) {
      const lines = buffer.split('\r\n');
      // Last element is incomplete unless buffer ended with \r\n
      if (lines.length < 2) break;
      // Check if we have a complete SMTP reply (final line has space after 3-digit code)
      let endIdx = -1;
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) {
          endIdx = i;
          break;
        }
      }
      if (endIdx === -1) break;

      const replyLines = lines.slice(0, endIdx + 1);
      buffer = lines.slice(endIdx + 1).join('\r\n');
      const code = Number(replyLines[replyLines.length - 1].slice(0, 3));
      const text = replyLines.join('\n');
      const { resolve } = waiters.shift();
      resolve({ code, text });
    }
  });

  socket.on('error', (err) => {
    while (waiters.length > 0) {
      const { reject } = waiters.shift();
      reject(err);
    }
  });

  socket.on('close', () => {
    while (waiters.length > 0) {
      const { reject } = waiters.shift();
      reject(new Error('SMTP connection closed unexpectedly.'));
    }
  });

  return function readReply() {
    // Check if already buffered
    const lines = buffer.split('\r\n');
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i])) {
        const replyLines = lines.slice(0, i + 1);
        buffer = lines.slice(i + 1).join('\r\n');
        const code = Number(replyLines[replyLines.length - 1].slice(0, 3));
        return Promise.resolve({ code, text: replyLines.join('\n') });
      }
    }
    return new Promise((resolve, reject) => {
      waiters.push({ resolve, reject });
    });
  };
}

async function sendGmailSmtp({ user, pass, fromName, to, subject, html, text }) {
  const cleanUser = String(user || '').trim();
  const cleanPass = String(pass || '').replace(/\s+/g, '').trim();
  if (!cleanUser || !cleanPass) {
    throw Object.assign(
      new Error(
        'Gmail OTP service is not configured yet. Please set GMAIL_USER and GMAIL_APP_PASSWORD in .env.'
      ),
      { statusCode: 503 }
    );
  }

  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host: 'smtp.gmail.com',
        port: 465,
        servername: 'smtp.gmail.com',
      },
      async () => {
        const readReply = createSmtpLineReader(socket);

        const sendCmd = async (cmd, expectedCode) => {
          socket.write(`${cmd}\r\n`);
          const reply = await readReply();
          if (reply.code !== expectedCode) {
            throw new Error(`SMTP error (${reply.code}): ${reply.text}`);
          }
          return reply;
        };

        try {
          const greet = await readReply();
          if (greet.code !== 220) {
            throw new Error(`SMTP greeting error (${greet.code}): ${greet.text}`);
          }

          await sendCmd('EHLO localhost', 250);
          await sendCmd('AUTH LOGIN', 334);
          await sendCmd(Buffer.from(cleanUser).toString('base64'), 334);
          await sendCmd(Buffer.from(cleanPass).toString('base64'), 235);
          await sendCmd(`MAIL FROM:<${cleanUser}>`, 250);
          await sendCmd(`RCPT TO:<${to}>`, 250);
          await sendCmd('DATA', 354);

          const boundary = `----hc_${Date.now()}_${Math.random().toString(16).slice(2)}`;
          const safeFromName = String(fromName || 'Harnoor Collection').replace(/["\r\n]/g, '');
          const message = [
            `From: "${safeFromName}" <${cleanUser}>`,
            `To: <${to}>`,
            `Subject: ${subject}`,
            'MIME-Version: 1.0',
            `Content-Type: multipart/alternative; boundary="${boundary}"`,
            '',
            `--${boundary}`,
            'Content-Type: text/plain; charset=utf-8',
            '',
            text || '',
            '',
            `--${boundary}`,
            'Content-Type: text/html; charset=utf-8',
            '',
            html || '',
            '',
            `--${boundary}--`,
          ]
            .join('\r\n')
            .replace(/^\./gm, '..');

          socket.write(`${message}\r\n.\r\n`);
          const dataReply = await readReply();
          if (dataReply.code !== 250) {
            throw new Error(`SMTP send failed (${dataReply.code}): ${dataReply.text}`);
          }

          socket.write('QUIT\r\n');
          socket.end();
          resolve({ ok: true });
        } catch (err) {
          socket.destroy();
          reject(
            Object.assign(
              new Error(
                err.message.includes('535')
                  ? 'Gmail authentication failed. Check GMAIL_USER and 16-letter GMAIL_APP_PASSWORD in .env.'
                  : err.message
              ),
              { statusCode: 502 }
            )
          );
        }
      }
    );

    socket.setTimeout(15000, () => {
      socket.destroy();
      reject(
        Object.assign(new Error('SMTP connection timed out while sending OTP email.'), {
          statusCode: 504,
        })
      );
    });

    socket.on('error', (err) => {
      reject(
        Object.assign(new Error(`Unable to connect to Gmail SMTP: ${err.message}`), {
          statusCode: 502,
        })
      );
    });
  });
}

function buildOtpEmail({ storeName, otp, isAdmin }) {
  const title = isAdmin ? `${storeName} — Admin Login OTP` : `${storeName} — Verification OTP`;
  const roleNote = isAdmin
    ? 'Use this code to sign in to the Admin Panel.'
    : 'Use this code to verify your email and sign in to your account.';
  const text = `${title}\n\nYour 6-digit OTP is: ${otp}\n\n${roleNote} This code expires in 5 minutes. Do not share it with anyone.`;
  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; background: #f5efe7; border-radius: 12px;">
      <div style="background: #3a091b; color: #ffffff; padding: 18px 22px; border-radius: 10px 10px 0 0;">
        <h2 style="margin: 0; font-size: 20px;">${storeName}</h2>
        <div style="font-size: 12px; color: #fde68a; margin-top: 4px;">${isAdmin ? 'Admin Security Verification' : 'Customer Account Verification'}</div>
      </div>
      <div style="background: #ffffff; padding: 24px 22px; border-radius: 0 0 10px 10px; border: 1px solid #ddd2c3;">
        <p style="margin: 0 0 14px; color: #1c1416; font-size: 15px;">${roleNote}</p>
        <div style="background: #fff1f2; border: 2px dashed #881337; border-radius: 10px; padding: 16px; text-align: center; margin: 16px 0;">
          <div style="font-size: 12px; color: #5d524c; text-transform: uppercase; letter-spacing: 1px;">Your 6-Digit OTP</div>
          <div style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #881337; margin-top: 6px;">${otp}</div>
        </div>
        <p style="margin: 0; font-size: 13px; color: #5d524c;">Valid for <strong>5 minutes</strong>. Never share this OTP with anyone.</p>
      </div>
    </div>
  `;
  return { subject: title, text, html };
}

module.exports = { sendGmailSmtp, buildOtpEmail };
