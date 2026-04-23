const { query } = require('../../config/database');
const { runReminderJob } = require('../jobs/reminderJob');
const { sendEmail, templates } = require('../services/emailService');

// GET /api/admin/audit-log
async function getAuditLog(req, res) {
  const limit  = Math.min(parseInt(req.query.limit)  || 50, 200);
  const offset = parseInt(req.query.offset) || 0;
  const role   = req.query.role || null;

  const roleFilter = role ? 'WHERE al.role = $3' : '';
  const params = role ? [limit, offset, role] : [limit, offset];

  const { rows } = await query(`
    SELECT al.id, al.user_code, al.role, al.action,
           al.metadata, al.ip_address, al.created_at
    FROM audit_logs al
    ${roleFilter}
    ORDER BY al.created_at DESC
    LIMIT $1 OFFSET $2
  `, params);

  const { rows: countRows } = await query(
    `SELECT COUNT(*) FROM audit_logs ${role ? 'WHERE role=$1' : ''}`,
    role ? [role] : []
  );

  return res.json({
    logs:  rows,
    total: parseInt(countRows[0].count),
    limit,
    offset,
  });
}

// GET /api/admin/reminder-stats
async function getReminderStats(req, res) {
  const { periodId } = req.query;
  if (!periodId) return res.status(400).json({ error: 'periodId required' });

  const { rows } = await query(`
    SELECT
      (SELECT COUNT(*) FROM users WHERE role='student' AND is_active=TRUE) AS total_students,
      (SELECT COUNT(DISTINCT rater_id) FROM evaluations WHERE period_id=$1 AND rater_role='student') AS students_submitted,
      (SELECT COUNT(*) FROM users WHERE role='program_head' AND is_active=TRUE) AS total_ph,
      (SELECT COUNT(DISTINCT rater_id) FROM evaluations WHERE period_id=$1 AND rater_role='program_head') AS ph_submitted,
      (SELECT COUNT(*) FROM users WHERE role='dean' AND is_active=TRUE) AS total_deans,
      (SELECT COUNT(DISTINCT rater_id) FROM evaluations WHERE period_id=$1 AND rater_role='dean') AS deans_submitted,
      (SELECT COUNT(*) FROM reminder_logs WHERE period_id=$1 AND success=TRUE) AS reminders_sent
  `, [periodId]);

  return res.json({ stats: rows[0] });
}

// POST /api/admin/reminders/trigger  — manually fire the reminder job
async function triggerReminders(req, res) {
  await query(`
    INSERT INTO audit_logs (user_id, user_code, role, action)
    VALUES ($1,$2,'admin','Manually triggered email reminders')
  `, [req.user.id, req.user.user_code]);

  // Run async — don't block the response
  runReminderJob().catch(err => console.error('[reminders] Manual trigger error:', err));

  return res.json({ message: 'Reminder job triggered. Emails will be sent shortly.' });
}

// POST /api/admin/reminders/send-to-role  — send to a specific role now
async function sendReminderToRole(req, res) {
  const { role, periodId } = req.body;
  if (!role || !periodId) return res.status(400).json({ error: 'role and periodId required' });

  const { rows: periods } = await query(
    'SELECT * FROM evaluation_periods WHERE id=$1', [periodId]
  );
  if (!periods.length) return res.status(404).json({ error: 'Period not found' });
  const period = periods[0];

  const daysLeft = Math.ceil((new Date(period.closes_at) - new Date()) / (1000*60*60*24));

  const { rows: users } = await query(
    `SELECT u.id, u.user_code, u.email, p.code AS program_code
     FROM users u
     LEFT JOIN programs p ON p.id = u.program_id
     WHERE u.role=$1 AND u.is_active=TRUE`,
    [role]
  );

  let sent = 0;
  for (const u of users) {
    let emailData;
    if (role === 'student') {
      emailData = templates.studentReminder({
        userCode: u.user_code, program: u.program_code,
        periodLabel: period.label, daysLeft, stage: 2,
      });
    } else if (role === 'program_head') {
      emailData = templates.programHeadReminder({
        userCode: u.user_code, pendingCount: '?',
        periodLabel: period.label, daysLeft, stage: 2,
      });
    } else {
      emailData = templates.deanReminder({
        userCode: u.user_code, pendingCount: '?',
        periodLabel: period.label, daysLeft,
      });
    }
    const result = await sendEmail({ to: u.email, ...emailData });
    if (result.success) sent++;
  }

  await query(`
    INSERT INTO audit_logs (user_id, user_code, role, action, metadata)
    VALUES ($1,$2,'admin',$3,$4)
  `, [
    req.user.id, req.user.user_code,
    `Sent manual reminders to ${role}s`,
    JSON.stringify({ periodId, sent }),
  ]);

  return res.json({ message: `Reminders sent to ${sent} of ${users.length} ${role}s` });
}

// GET /api/admin/export/scores  — CSV data
async function exportScores(req, res) {
  const { periodId } = req.query;

  const { rows } = await query(`
    SELECT
      t.full_name AS teacher,
      string_agg(DISTINCT p.code, ', ') AS programs,
      ROUND(AVG(CASE WHEN e.rater_role='student' THEN
        (e.score_clarity+e.score_engagement+e.score_fairness+
         e.score_feedback+e.score_responsiveness)::float/5 END)::numeric,2) AS student_avg,
      ROUND(AVG(CASE WHEN e.rater_role='program_head' THEN
        (e.score_curriculum+e.score_assessment+e.score_mentoring+
         e.score_collaboration)::float/4 END)::numeric,2) AS ph_avg,
      ROUND(AVG(CASE WHEN e.rater_role='dean' THEN
        (e.score_attendance+e.score_commitment+e.score_quality+
         e.score_compliance)::float/4 END)::numeric,2) AS dean_avg,
      ROUND((
        COALESCE(AVG(CASE WHEN e.rater_role='student' THEN
          (e.score_clarity+e.score_engagement+e.score_fairness+
           e.score_feedback+e.score_responsiveness)::float/5 END),0)*0.5 +
        COALESCE(AVG(CASE WHEN e.rater_role='program_head' THEN
          (e.score_curriculum+e.score_assessment+e.score_mentoring+
           e.score_collaboration)::float/4 END),0)*0.3 +
        COALESCE(AVG(CASE WHEN e.rater_role='dean' THEN
          (e.score_attendance+e.score_commitment+e.score_quality+
           e.score_compliance)::float/4 END),0)*0.2
      )::numeric,2) AS composite,
      COUNT(DISTINCT e.id) AS total_evaluations
    FROM teachers t
    LEFT JOIN teacher_programs tp ON tp.teacher_id = t.id
    LEFT JOIN programs p ON p.id = tp.program_id
    LEFT JOIN evaluations e ON e.teacher_id = t.id ${periodId ? 'AND e.period_id=$1' : ''}
    WHERE t.is_active = TRUE
    GROUP BY t.id
    ORDER BY composite DESC NULLS LAST
  `, periodId ? [periodId] : []);

  await query(`
    INSERT INTO audit_logs (user_id, user_code, role, action)
    VALUES ($1,$2,'admin','Exported composite scores CSV')
  `, [req.user.id, req.user.user_code]);

  const headers = ['Teacher','Programs','Student Avg (50%)','Prog Head Avg (30%)','Dean Avg (20%)','Composite','Total Evaluations'];
  const csvRows = rows.map(r => [
    `"${r.teacher}"`, `"${r.programs||''}"`,
    r.student_avg||'', r.ph_avg||'', r.dean_avg||'', r.composite||'',
    r.total_evaluations,
  ]);

  const csv = [headers, ...csvRows].map(r => r.join(',')).join('\n');

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="evalpro_scores.csv"');
  return res.send(csv);
}

// GET /api/admin/programs
async function getPrograms(req, res) {
  const { rows } = await query('SELECT * FROM programs WHERE is_active=TRUE ORDER BY code');
  return res.json({ programs: rows });
}

// POST /api/admin/teachers
async function createTeacher(req, res) {
  const { fullName, email, programCodes } = req.body;
  if (!fullName || !programCodes?.length) {
    return res.status(400).json({ error: 'fullName and programCodes required' });
  }

  const { rows } = await query(
    'INSERT INTO teachers (full_name, email) VALUES ($1,$2) RETURNING id',
    [fullName, email || null]
  );
  const teacherId = rows[0].id;

  if (programCodes[0] === 'ALL') {
    const { rows: allProgs } = await query('SELECT id FROM programs WHERE is_active=TRUE');
    for (const p of allProgs) {
      await query(
        'INSERT INTO teacher_programs (teacher_id,program_id,is_college_wide) VALUES ($1,$2,TRUE)',
        [teacherId, p.id]
      );
    }
  } else {
    for (const code of programCodes) {
      const { rows: pRows } = await query('SELECT id FROM programs WHERE code=$1', [code]);
      if (pRows.length) {
        await query(
          'INSERT INTO teacher_programs (teacher_id,program_id) VALUES ($1,$2)',
          [teacherId, pRows[0].id]
        );
      }
    }
  }

  await query(`
    INSERT INTO audit_logs (user_id,user_code,role,action,metadata)
    VALUES ($1,$2,'admin','Added teacher',$3)
  `, [req.user.id, req.user.user_code, JSON.stringify({ fullName, programCodes })]);

  return res.status(201).json({ message: 'Teacher created', teacherId });
}

module.exports = {
  getAuditLog,
  getReminderStats,
  triggerReminders,
  sendReminderToRole,
  exportScores,
  getPrograms,
  createTeacher,
};
