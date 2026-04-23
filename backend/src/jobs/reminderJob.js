const cron = require('node-cron');
const { query } = require('../../config/database');
const { sendEmail, templates } = require('../services/emailService');

// ─── Helper: days between now and a date ─────────────────────────────────
function daysUntil(date) {
  return Math.ceil((new Date(date) - new Date()) / (1000 * 60 * 60 * 24));
}

// ─── Core reminder logic ──────────────────────────────────────────────────
async function runReminderJob() {
  console.log(`[reminders] Running at ${new Date().toISOString()}`);

  // Get all currently active evaluation periods
  const { rows: periods } = await query(`
    SELECT * FROM evaluation_periods
    WHERE is_active = TRUE AND closes_at > NOW() AND opens_at <= NOW()
  `);

  if (!periods.length) {
    console.log('[reminders] No active evaluation periods. Skipping.');
    return;
  }

  for (const period of periods) {
    const daysLeft = daysUntil(period.closes_at);
    console.log(`[reminders] Period "${period.label}" — ${daysLeft} days left`);

    // Determine which reminder stage this is
    // Stage 1 = 7 days out, Stage 2 = 3 days out, Stage 3 = 1 day out
    let stage = null;
    if (daysLeft <= 1)  stage = 3;
    else if (daysLeft <= 3)  stage = 2;
    else if (daysLeft <= 7)  stage = 1;

    if (!stage) {
      console.log(`[reminders] ${daysLeft} days left — no reminder stage triggered.`);
      continue;
    }

    await sendStudentReminders(period, stage, daysLeft);
    await sendProgramHeadReminders(period, stage, daysLeft);
    await sendDeanReminders(period, stage, daysLeft);
  }
}

// ─── Student reminders ────────────────────────────────────────────────────
async function sendStudentReminders(period, stage, daysLeft) {
  // Find students who:
  //   1. Haven't submitted for this period
  //   2. Haven't received this stage reminder yet
  const { rows: students } = await query(`
    SELECT u.id, u.user_code, u.email, p.code AS program_code
    FROM users u
    JOIN programs p ON p.id = u.program_id
    WHERE u.role = 'student'
      AND u.is_active = TRUE
      AND NOT EXISTS (
        SELECT 1 FROM evaluations e
        WHERE e.rater_id = u.id AND e.period_id = $1
      )
      AND NOT EXISTS (
        SELECT 1 FROM reminder_logs rl
        WHERE rl.user_id = u.id AND rl.period_id = $1 AND rl.stage = $2
      )
  `, [period.id, stage]);

  console.log(`[reminders] Students to remind: ${students.length}`);

  for (const student of students) {
    const { subject, html } = templates.studentReminder({
      userCode:    student.user_code,
      program:     student.program_code,
      periodLabel: period.label,
      daysLeft,
      stage,
    });

    const result = await sendEmail({ to: student.email, subject, html });

    // Log the reminder regardless of success
    await query(`
      INSERT INTO reminder_logs (user_id, period_id, stage, success, error_msg)
      VALUES ($1, $2, $3, $4, $5)
    `, [student.id, period.id, stage, result.success, result.error || null]);
  }
}

// ─── Program Head reminders ───────────────────────────────────────────────
async function sendProgramHeadReminders(period, stage, daysLeft) {
  // Count how many teachers a program head still needs to evaluate
  const { rows: heads } = await query(`
    SELECT
      u.id, u.user_code, u.email,
      (SELECT COUNT(*) FROM teachers WHERE is_active = TRUE) -
      (SELECT COUNT(*) FROM evaluations e WHERE e.rater_id = u.id AND e.period_id = $1)
      AS pending_count
    FROM users u
    WHERE u.role = 'program_head'
      AND u.is_active = TRUE
      AND NOT EXISTS (
        SELECT 1 FROM reminder_logs rl
        WHERE rl.user_id = u.id AND rl.period_id = $1 AND rl.stage = $2
      )
  `, [period.id, stage]);

  for (const head of heads) {
    if (head.pending_count <= 0) continue;

    const { subject, html } = templates.programHeadReminder({
      userCode:    head.user_code,
      pendingCount: parseInt(head.pending_count),
      periodLabel: period.label,
      daysLeft,
      stage,
    });

    const result = await sendEmail({ to: head.email, subject, html });

    await query(`
      INSERT INTO reminder_logs (user_id, period_id, stage, success, error_msg)
      VALUES ($1, $2, $3, $4, $5)
    `, [head.id, period.id, stage, result.success, result.error || null]);
  }

  console.log(`[reminders] Program heads reminded: ${heads.filter(h => h.pending_count > 0).length}`);
}

// ─── Dean reminders ───────────────────────────────────────────────────────
async function sendDeanReminders(period, stage, daysLeft) {
  const { rows: deans } = await query(`
    SELECT
      u.id, u.user_code, u.email,
      (SELECT COUNT(*) FROM teachers WHERE is_active = TRUE) -
      (SELECT COUNT(*) FROM evaluations e WHERE e.rater_id = u.id AND e.period_id = $1)
      AS pending_count
    FROM users u
    WHERE u.role = 'dean'
      AND u.is_active = TRUE
      AND NOT EXISTS (
        SELECT 1 FROM reminder_logs rl
        WHERE rl.user_id = u.id AND rl.period_id = $1 AND rl.stage = $2
      )
  `, [period.id, stage]);

  for (const dean of deans) {
    if (dean.pending_count <= 0) continue;

    const { subject, html } = templates.deanReminder({
      userCode:    dean.user_code,
      pendingCount: parseInt(dean.pending_count),
      periodLabel: period.label,
      daysLeft,
      stage,
    });

    const result = await sendEmail({ to: dean.email, subject, html });

    await query(`
      INSERT INTO reminder_logs (user_id, period_id, stage, success, error_msg)
      VALUES ($1, $2, $3, $4, $5)
    `, [dean.id, period.id, stage, result.success, result.error || null]);
  }

  console.log(`[reminders] Deans reminded: ${deans.filter(d => d.pending_count > 0).length}`);
}

// ─── Schedule ─────────────────────────────────────────────────────────────
// Runs every day at 7:00 AM server time
function startReminderScheduler() {
  console.log('[reminders] Scheduler started — runs daily at 7:00 AM');

  cron.schedule('0 7 * * *', async () => {
    try {
      await runReminderJob();
    } catch (err) {
      console.error('[reminders] Job error:', err);
    }
  });
}

// Export runReminderJob so admin can also trigger it manually via API
module.exports = { startReminderScheduler, runReminderJob };
