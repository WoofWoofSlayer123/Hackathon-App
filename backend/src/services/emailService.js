const nodemailer = require('nodemailer');

// ─── Transporter factory ──────────────────────────────────────────────────
function createTransporter() {
  const provider = process.env.EMAIL_PROVIDER || 'smtp';

  if (provider === 'sendgrid') {
    return nodemailer.createTransport({
      host: 'smtp.sendgrid.net',
      port: 587,
      secure: false,
      auth: {
        user: 'apikey',
        pass: process.env.SENDGRID_API_KEY,
      },
    });
  }

  // Default: SMTP (Gmail, Mailtrap, etc.)
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT) || 587,
    secure: false,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

const transporter = createTransporter();
const FROM = `"${process.env.EMAIL_FROM_NAME || 'EvalPro'}" <${process.env.EMAIL_FROM || 'noreply@university.edu'}>`;
const UNI  = process.env.UNIVERSITY_NAME || 'University';
const URL  = process.env.FRONTEND_URL    || 'http://localhost:8080';

// ─── Email templates ──────────────────────────────────────────────────────
function baseLayout(title, body) {
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body { margin:0; padding:0; background:#f5f5f3; font-family:system-ui,-apple-system,sans-serif; }
    .wrap { max-width:560px; margin:32px auto; background:#fff; border-radius:12px; overflow:hidden; border:0.5px solid rgba(0,0,0,0.1); }
    .header { background:#3C3489; padding:24px 32px; }
    .header h1 { color:#fff; margin:0; font-size:20px; font-weight:500; }
    .header p  { color:rgba(255,255,255,0.7); margin:4px 0 0; font-size:13px; }
    .body { padding:32px; }
    .body p { color:#444; font-size:14px; line-height:1.6; margin:0 0 16px; }
    .body strong { color:#1a1a18; }
    .cta { display:block; width:fit-content; margin:24px 0; background:#3C3489; color:#fff !important;
           padding:12px 24px; border-radius:8px; text-decoration:none; font-size:14px; font-weight:500; }
    .info-box { background:#f0f0ee; border-radius:8px; padding:16px; margin:16px 0; font-size:13px; color:#555; }
    .info-box b { color:#1a1a18; }
    .footer { padding:20px 32px; border-top:0.5px solid rgba(0,0,0,0.08); font-size:12px; color:#999; }
    .badge { display:inline-block; background:#EEEDFE; color:#3C3489; padding:2px 8px; border-radius:999px;
             font-size:11px; font-weight:500; font-family:monospace; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <h1>EvalPro — ${UNI}</h1>
      <p>${title}</p>
    </div>
    <div class="body">${body}</div>
    <div class="footer">
      This is an automated message from the EvalPro Teacher Evaluation System.<br>
      Please do not reply to this email. Contact your administrator for support.
    </div>
  </div>
</body>
</html>`;
}

// ─── Template builders ────────────────────────────────────────────────────
const templates = {

  studentReminder({ userCode, program, periodLabel, daysLeft, stage }) {
    const urgency = stage === 3
      ? '⚠️ <strong>Final reminder</strong> — evaluation closes tomorrow!'
      : stage === 2
        ? 'The evaluation period is closing in <strong>3 days</strong>.'
        : 'The evaluation period is now open.';
    return {
      subject: stage === 3
        ? `[EvalPro] Last chance — submit your evaluation today`
        : `[EvalPro] Reminder: Teacher evaluation closes in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}`,
      html: baseLayout('Student Evaluation Reminder', `
        <p>Hello <span class="badge">${userCode}</span>,</p>
        <p>${urgency}</p>
        <p>You have a pending teacher evaluation for the <strong>${periodLabel}</strong> period. Your responses are <strong>completely anonymous</strong> — your Student ID is never stored with your answers.</p>
        <div class="info-box">
          <b>Program:</b> ${program}<br>
          <b>Period:</b> ${periodLabel}<br>
          <b>Days remaining:</b> ${daysLeft}
        </div>
        <a href="${URL}" class="cta">Submit my evaluation →</a>
        <p style="font-size:13px;color:#888;">If you have already submitted, you can ignore this message.</p>
      `),
    };
  },

  programHeadReminder({ userCode, pendingCount, periodLabel, daysLeft, stage }) {
    return {
      subject: `[EvalPro] Action required — ${pendingCount} teacher evaluation${pendingCount !== 1 ? 's' : ''} pending`,
      html: baseLayout('Program Head Evaluation Reminder', `
        <p>Hello <span class="badge">${userCode}</span>,</p>
        <p>You have <strong>${pendingCount} pending teacher evaluation${pendingCount !== 1 ? 's' : ''}</strong> to complete before the <strong>${periodLabel}</strong> period closes.</p>
        <div class="info-box">
          <b>Pending evaluations:</b> ${pendingCount}<br>
          <b>Period:</b> ${periodLabel}<br>
          <b>Days remaining:</b> ${daysLeft}<br>
          <b>Your weight:</b> 30% of composite score
        </div>
        <a href="${URL}" class="cta">Complete my evaluations →</a>
        <p style="font-size:13px;color:#888;">Your evaluation directly impacts composite teacher scores. Please complete before the deadline.</p>
      `),
    };
  },

  deanReminder({ userCode, pendingCount, periodLabel, daysLeft }) {
    return {
      subject: `[EvalPro] Dean evaluation — ${daysLeft} day${daysLeft !== 1 ? 's' : ''} remaining`,
      html: baseLayout("Dean's Evaluation Reminder", `
        <p>Hello <span class="badge">${userCode}</span>,</p>
        <p>This is a reminder that the <strong>${periodLabel}</strong> evaluation period closes in <strong>${daysLeft} day${daysLeft !== 1 ? 's' : ''}</strong>.</p>
        <div class="info-box">
          <b>Pending evaluations:</b> ${pendingCount}<br>
          <b>Period:</b> ${periodLabel}<br>
          <b>Days remaining:</b> ${daysLeft}<br>
          <b>Your weight:</b> 20% of composite score
        </div>
        <a href="${URL}" class="cta">Go to EvalPro →</a>
      `),
    };
  },

  evaluationComplete({ userCode, teacherName, role }) {
    return {
      subject: `[EvalPro] Evaluation submitted successfully`,
      html: baseLayout('Evaluation Submitted', `
        <p>Hello <span class="badge">${userCode}</span>,</p>
        <p>Your evaluation for <strong>${teacherName}</strong> has been submitted successfully.</p>
        <div class="info-box">
          <b>Teacher:</b> ${teacherName}<br>
          <b>Submitted as:</b> ${role}<br>
          <b>Status:</b> Recorded in audit log
        </div>
        <p style="font-size:13px;color:#888;">This record is now part of the immutable audit trail.</p>
      `),
    };
  },

  welcomeUser({ userCode, role, email }) {
    return {
      subject: `[EvalPro] Your account is ready`,
      html: baseLayout('Welcome to EvalPro', `
        <p>Your EvalPro account has been created.</p>
        <div class="info-box">
          <b>ID:</b> <span style="font-family:monospace">${userCode}</span><br>
          <b>Role:</b> ${role}<br>
          <b>Email:</b> ${email}
        </div>
        <a href="${URL}" class="cta">Sign in to EvalPro →</a>
        <p style="font-size:13px;color:#888;">Use your ID and the password provided by your administrator to log in.</p>
      `),
    };
  },
};

// ─── Send function ────────────────────────────────────────────────────────
async function sendEmail({ to, subject, html }) {
  const override = process.env.DEV_OVERRIDE_EMAIL;
  const actualTo = override || to;
  const actualSubject = (override && override !== to) ? `[TEST -> ${to}] ${subject}` : subject;
  try {
    const info = await transporter.sendMail({ from: FROM, to: actualTo, subject: actualSubject, html });
    if (override && override !== to) console.log(`[email] DEV override: redirected ${to} -> ${actualTo}`);
    console.log(`[email] Sent to ${actualTo} — ${subject} (${info.messageId})`);
    return { success: true, messageId: info.messageId };
  } catch (err) {
    console.error(`[email] Failed to send to ${actualTo}:`, err.message);
    return { success: false, error: err.message };
  }
}

// ─── Bulk send with rate limiting ─────────────────────────────────────────
async function sendBulk(recipients) {
  const results = [];
  for (const r of recipients) {
    const result = await sendEmail(r);
    results.push({ ...r, ...result });
    // 100ms delay between emails to respect rate limits
    await new Promise(res => setTimeout(res, 100));
  }
  return results;
}

module.exports = { sendEmail, sendBulk, templates };
