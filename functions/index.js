const functions  = require('firebase-functions');
const admin      = require('firebase-admin');
const nodemailer = require('nodemailer');

admin.initializeApp();
const db = admin.firestore();

// ─── Email transporter ────────────────────────────────────────────
// Set these in Firebase Functions config:
//   firebase functions:config:set email.provider="sendgrid"
//   firebase functions:config:set email.sendgrid_key="SG.xxx"
//   firebase functions:config:set email.from="noreply@uni.edu"
//   firebase functions:config:set email.smtp_user="you@gmail.com"
//   firebase functions:config:set email.smtp_pass="app_password"
function getTransporter() {
  const cfg      = functions.config();
  const provider = cfg.email?.provider || 'smtp';

  if (provider === 'sendgrid') {
    return nodemailer.createTransport({
      host: 'smtp.sendgrid.net', port: 587, secure: false,
      auth: { user: 'apikey', pass: cfg.email.sendgrid_key },
    });
  }
  // Default: Gmail SMTP
  // Set with: firebase functions:config:set email.smtp_user="me@gmail.com" email.smtp_pass="app_password"
  return nodemailer.createTransport({
    host: cfg.email?.smtp_host || 'smtp.gmail.com',
    port: parseInt(cfg.email?.smtp_port) || 587,
    secure: false,
    auth: {
      user: cfg.email?.smtp_user,
      pass: cfg.email?.smtp_pass,
    },
  });
}

// If email.override is set, ALL emails go to that address (useful for testing)
// Set with: firebase functions:config:set email.override="me@gmail.com"
function resolveRecipient(to) {
  const override = functions.config().email?.override;
  return override || to;
}

function daysUntil(ts) {
  const d = ts?.toDate ? ts.toDate() : new Date(ts);
  return Math.ceil((d - new Date()) / (1000*60*60*24));
}

// ─── Email template ───────────────────────────────────────────────
function reminderEmail({ userCode, role, periodLabel, daysLeft, pendingCount, program }) {
  const urgency = daysLeft <= 1
    ? '⚠️ <strong>Final reminder</strong> — the evaluation closes tomorrow!'
    : `The evaluation period closes in <strong>${daysLeft} day${daysLeft!==1?'s':''}</strong>.`;

  const roleLines = {
    student:      `You have a pending teacher evaluation for your program <strong>${program||''}</strong>. Your responses are <strong>fully anonymous</strong>.`,
    program_head: `You have <strong>${pendingCount} pending evaluation${pendingCount!==1?'s':''}</strong> to complete. Your ratings carry <strong>30%</strong> of the composite score.`,
    dean:         `You have <strong>${pendingCount} pending evaluation${pendingCount!==1?'s':''}</strong> to complete. Your ratings carry <strong>20%</strong> of the composite score.`,
  };

  return {
    subject: daysLeft <= 1
      ? `[EvalPro] Last chance — submit your evaluation today`
      : `[EvalPro] Reminder: evaluation closes in ${daysLeft} day${daysLeft!==1?'s':''}`,
    html: `
<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
  body{font-family:system-ui,sans-serif;background:#f5f5f3;margin:0;padding:0}
  .wrap{max-width:540px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;border:0.5px solid rgba(0,0,0,.1)}
  .hdr{background:#3C3489;padding:20px 28px}
  .hdr h1{color:#fff;margin:0;font-size:18px;font-weight:500}
  .hdr p{color:rgba(255,255,255,.7);margin:4px 0 0;font-size:12px}
  .body{padding:28px}
  p{color:#444;font-size:14px;line-height:1.6;margin:0 0 14px}
  .box{background:#f0f0ee;border-radius:8px;padding:14px;margin:14px 0;font-size:13px;color:#555}
  .box b{color:#1a1a18}
  .cta{display:inline-block;background:#3C3489;color:#fff;padding:11px 22px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:500;margin:12px 0}
  .ftr{padding:16px 28px;border-top:0.5px solid rgba(0,0,0,.08);font-size:11px;color:#999}
  .id{font-family:monospace;background:#EEEDFE;color:#3C3489;padding:1px 7px;border-radius:999px;font-size:12px}
</style></head><body>
<div class="wrap">
  <div class="hdr"><h1>EvalPro</h1><p>Teacher Evaluation System</p></div>
  <div class="body">
    <p>Hello <span class="id">${userCode}</span>,</p>
    <p>${urgency}</p>
    <p>${roleLines[role] || ''}</p>
    <div class="box">
      <b>Period:</b> ${periodLabel}<br>
      <b>Days remaining:</b> ${daysLeft}
    </div>
    <a href="${functions.config().app?.url || 'http://localhost:8080'}" class="cta">Open EvalPro →</a>
    <p style="font-size:12px;color:#888">If you have already submitted, you can ignore this message.</p>
  </div>
  <div class="ftr">Automated message from EvalPro. Do not reply.</div>
</div>
</body></html>`,
  };
}

// ─── Core reminder logic ──────────────────────────────────────────
async function sendReminderToUsers(role, period, stage, daysLeft, transporter, fromAddress) {
  const usersSnap = await db.collection('users')
    .where('role','==',role)
    .where('isActive','==',true)
    .get();

  let sent = 0;
  for (const userDoc of usersSnap.docs) {
    const user = userDoc.data();

    // Check if already sent this stage
    const alreadySent = await db.collection('reminderLogs')
      .where('userId','==',userDoc.id)
      .where('periodId','==',period.id)
      .where('stage','==',stage)
      .limit(1).get();
    if (!alreadySent.empty) continue;

    // For students: check if they've already submitted
    if (role === 'student') {
      const submitted = await db.collection('evaluations')
        .where('raterId','==',userDoc.id)
        .where('periodId','==',period.id)
        .limit(1).get();
      if (!submitted.empty) continue;
    }

    // Count pending for staff
    let pendingCount = 0;
    if (role !== 'student') {
      const teachersSnap = await db.collection('teachers').where('isActive','==',true).get();
      const submittedSnap = await db.collection('evaluations')
        .where('raterId','==',userDoc.id)
        .where('periodId','==',period.id).get();
      pendingCount = teachersSnap.size - submittedSnap.size;
      if (pendingCount <= 0) continue;
    }

    const { subject, html } = reminderEmail({
      userCode: user.userCode, role, periodLabel: period.label,
      daysLeft, pendingCount, program: user.programCode,
    });

    let success = true, errorMsg = null;
    try {
      await transporter.sendMail({ from: fromAddress, to: resolveRecipient(user.email), subject, html });
      sent++;
    } catch(err) {
      success = false; errorMsg = err.message;
      console.error(`[reminders] Failed to send to ${user.email}:`, err.message);
    }

    // Log the attempt
    await db.collection('reminderLogs').add({
      userId: userDoc.id, periodId: period.id,
      stage, success, errorMsg,
      sentAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  }
  return sent;
}

// ─── SCHEDULED FUNCTION — runs every day at 7:00 AM UTC ──────────
exports.scheduledReminders = functions.pubsub
  .schedule('0 7 * * *')
  .timeZone('Asia/Manila')   // ← change to your timezone
  .onRun(async () => {
    console.log('[reminders] Scheduled run:', new Date().toISOString());

    const periodsSnap = await db.collection('evaluationPeriods')
      .where('isActive','==',true).get();

    if (periodsSnap.empty) {
      console.log('[reminders] No active periods.'); return null;
    }

    const transporter  = getTransporter();
    const fromAddress  = `"EvalPro" <${functions.config().email?.from || 'noreply@uni.edu'}>`;

    for (const periodDoc of periodsSnap.docs) {
      const period   = { id: periodDoc.id, ...periodDoc.data() };
      const daysLeft = daysUntil(period.closesAt);

      let stage = null;
      if      (daysLeft <= 1) stage = 3;
      else if (daysLeft <= 3) stage = 2;
      else if (daysLeft <= 7) stage = 1;
      if (!stage) continue;

      console.log(`[reminders] Period "${period.label}" — ${daysLeft} days left, stage ${stage}`);

      for (const role of ['student','program_head','dean']) {
        const sent = await sendReminderToUsers(role, period, stage, daysLeft, transporter, fromAddress);
        console.log(`[reminders] Sent ${sent} reminders to ${role}s`);
      }
    }
    return null;
  });

// ─── HTTP FUNCTION — manual trigger from admin panel ─────────────
exports.sendReminders = functions.https.onRequest(async (req, res) => {
  // Allow CORS from your frontend
  res.set('Access-Control-Allow-Origin', functions.config().app?.url || '*');
  res.set('Access-Control-Allow-Methods', 'POST');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
  if (req.method !== 'POST')    { res.status(405).json({ error: 'Method not allowed' }); return; }

  const { group, periodId } = req.body;
  if (!periodId) { res.status(400).json({ error: 'periodId required' }); return; }

  const periodDoc = await db.collection('evaluationPeriods').doc(periodId).get();
  if (!periodDoc.exists) { res.status(404).json({ error: 'Period not found' }); return; }

  const period     = { id: periodDoc.id, ...periodDoc.data() };
  const daysLeft   = daysUntil(period.closesAt);
  const transporter = getTransporter();
  const fromAddress = `"EvalPro" <${functions.config().email?.from || 'noreply@uni.edu'}>`;

  const roles = group ? [group === 'students' ? 'student' : group === 'heads' ? 'program_head' : 'dean']
                      : ['student','program_head','dean'];

  let totalSent = 0;
  for (const role of roles) {
    const sent = await sendReminderToUsers(role, period, 2, daysLeft, transporter, fromAddress);
    totalSent += sent;
  }

  res.json({ message: `Reminders sent to ${totalSent} users`, sent: totalSent });
});
