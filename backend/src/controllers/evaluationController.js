const crypto = require('crypto');
const { query, getClient } = require('../../config/database');
const { sendEmail, templates } = require('../services/emailService');

// GET /api/teachers?programCode=BSIT
async function getTeachersForProgram(req, res) {
  const { programCode } = req.query;
  const userProgramCode = req.user.role === 'student'
    ? req.user.program_code  // injected by auth middleware join
    : programCode;

  let rows;
  if (!userProgramCode) {
    // Non-student: return all teachers
    const result = await query(`
      SELECT t.id, t.full_name, t.email,
             array_agg(p.code ORDER BY p.code) AS programs
      FROM teachers t
      JOIN teacher_programs tp ON tp.teacher_id = t.id
      JOIN programs p ON p.id = tp.program_id
      WHERE t.is_active = TRUE
      GROUP BY t.id
      ORDER BY t.full_name
    `);
    rows = result.rows;
  } else {
    // Student: only their program's teachers + college-wide
    const result = await query(`
      SELECT t.id, t.full_name,
             array_agg(DISTINCT p2.code ORDER BY p2.code) AS programs,
             bool_or(tp2.is_college_wide) AS college_wide
      FROM teachers t
      JOIN teacher_programs tp  ON tp.teacher_id = t.id
      JOIN programs          p  ON p.id = tp.program_id AND p.code = $1
      JOIN teacher_programs  tp2 ON tp2.teacher_id = t.id
      JOIN programs          p2  ON p2.id = tp2.program_id
      WHERE t.is_active = TRUE
      GROUP BY t.id
      UNION
      SELECT t.id, t.full_name,
             ARRAY['ALL'] AS programs,
             TRUE AS college_wide
      FROM teachers t
      JOIN teacher_programs tp ON tp.teacher_id = t.id
      WHERE t.is_active = TRUE AND tp.is_college_wide = TRUE
      ORDER BY full_name
    `, [userProgramCode]);
    // Deduplicate by id
    const seen = new Set();
    rows = result.rows.filter(r => { if (seen.has(r.id)) return false; seen.add(r.id); return true; });
  }

  return res.json({ teachers: rows });
}

// GET /api/evaluations/period  — get active period
async function getActivePeriod(req, res) {
  const { rows } = await query(`
    SELECT * FROM evaluation_periods
    WHERE is_active = TRUE AND opens_at <= NOW() AND closes_at > NOW()
    ORDER BY closes_at ASC LIMIT 1
  `);
  if (!rows.length) return res.status(404).json({ error: 'No active evaluation period' });
  return res.json({ period: rows[0] });
}

// POST /api/evaluations/submit
async function submitEvaluation(req, res) {
  const { teacherId, periodId, scores, comments } = req.body;
  const { id: raterId, role: raterRole, user_code: userCode } = req.user;

  if (!teacherId || !periodId || !scores) {
    return res.status(400).json({ error: 'teacherId, periodId, and scores are required' });
  }

  // Validate period is still open
  const { rows: periodRows } = await query(
    'SELECT * FROM evaluation_periods WHERE id = $1 AND is_active = TRUE AND closes_at > NOW()',
    [periodId]
  );
  if (!periodRows.length) {
    return res.status(400).json({ error: 'Evaluation period is closed or does not exist' });
  }

  // Check for duplicate submission
  const { rows: dupRows } = await query(
    'SELECT id FROM evaluations WHERE period_id=$1 AND teacher_id=$2 AND rater_id=$3',
    [periodId, teacherId, raterId]
  );
  if (dupRows.length) {
    return res.status(409).json({ error: 'You have already submitted an evaluation for this teacher this period' });
  }

  // Build student_hash for anonymous dedup tracking
  const studentHash = raterRole === 'student'
    ? crypto.createHash('sha256').update(`${userCode}:${periodId}`).digest('hex')
    : null;

  // Score fields by role
  const scoreFields = {
    student: {
      score_clarity:       scores.clarity,
      score_engagement:    scores.engagement,
      score_fairness:      scores.fairness,
      score_feedback:      scores.feedback,
      score_responsiveness: scores.responsiveness,
    },
    program_head: {
      score_curriculum:    scores.curriculum,
      score_assessment:    scores.assessment,
      score_mentoring:     scores.mentoring,
      score_collaboration: scores.collaboration,
    },
    dean: {
      score_attendance:    scores.attendance,
      score_commitment:    scores.commitment,
      score_quality:       scores.quality,
      score_compliance:    scores.compliance,
    },
  };

  const roleScores = scoreFields[raterRole] || {};

  // Validate all scores are 1-5
  for (const [field, val] of Object.entries(roleScores)) {
    if (!val || val < 1 || val > 5) {
      return res.status(400).json({ error: `Invalid score for ${field}: must be 1–5` });
    }
  }

  // Get teacher name for response
  const { rows: teacherRows } = await query('SELECT full_name FROM teachers WHERE id=$1', [teacherId]);
  if (!teacherRows.length) return res.status(404).json({ error: 'Teacher not found' });
  const teacherName = teacherRows[0].full_name;

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Build dynamic INSERT
    const cols = ['period_id','teacher_id','rater_id','rater_role','comments','student_hash',
                  ...Object.keys(roleScores)];
    const vals = [periodId, teacherId, raterId, raterRole, comments || null, studentHash,
                  ...Object.values(roleScores)];
    const placeholders = vals.map((_,i) => `$${i+1}`).join(',');

    await client.query(
      `INSERT INTO evaluations (${cols.join(',')}) VALUES (${placeholders})`,
      vals
    );

    // Audit log
    await client.query(`
      INSERT INTO audit_logs (user_id, user_code, role, action, metadata)
      VALUES ($1,$2,$3,$4,$5)
    `, [
      raterId,
      raterRole === 'student' ? '[Anonymous]' : userCode,
      raterRole,
      `Submitted evaluation for ${teacherName}`,
      JSON.stringify({ teacherId, teacherName, periodId }),
    ]);

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  // Send confirmation email (non-students only — students are anonymous)
  if (raterRole !== 'student') {
    const { rows: userRows } = await query('SELECT email FROM users WHERE id=$1', [raterId]);
    if (userRows.length) {
      const { subject, html } = templates.evaluationComplete({
        userCode, teacherName, role: raterRole
      });
      await sendEmail({ to: userRows[0].email, subject, html });
    }
  }

  return res.status(201).json({
    message: 'Evaluation submitted successfully',
    teacherName,
  });
}

// GET /api/evaluations/composite?teacherId=X&periodId=Y
async function getCompositeScore(req, res) {
  const { teacherId, periodId } = req.query;
  if (!teacherId) return res.status(400).json({ error: 'teacherId required' });

  const periodFilter = periodId ? 'AND e.period_id = $2' : '';
  const params = periodId ? [teacherId, periodId] : [teacherId];

  const { rows } = await query(`
    SELECT
      t.id, t.full_name,
      -- Student avg (weight 50%)
      ROUND(AVG(CASE WHEN e.rater_role='student' THEN
        (e.score_clarity + e.score_engagement + e.score_fairness +
         e.score_feedback + e.score_responsiveness)::float / 5 END)::numeric, 2)
        AS student_avg,
      COUNT(CASE WHEN e.rater_role='student' THEN 1 END) AS student_count,
      -- Program head avg (weight 30%)
      ROUND(AVG(CASE WHEN e.rater_role='program_head' THEN
        (e.score_curriculum + e.score_assessment + e.score_mentoring +
         e.score_collaboration)::float / 4 END)::numeric, 2)
        AS ph_avg,
      COUNT(CASE WHEN e.rater_role='program_head' THEN 1 END) AS ph_count,
      -- Dean avg (weight 20%)
      ROUND(AVG(CASE WHEN e.rater_role='dean' THEN
        (e.score_attendance + e.score_commitment + e.score_quality +
         e.score_compliance)::float / 4 END)::numeric, 2)
        AS dean_avg,
      COUNT(CASE WHEN e.rater_role='dean' THEN 1 END) AS dean_count,
      -- Composite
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
      )::numeric, 2) AS composite
    FROM teachers t
    LEFT JOIN evaluations e ON e.teacher_id = t.id ${periodFilter}
    WHERE t.id = $1
    GROUP BY t.id
  `, params);

  if (!rows.length) return res.status(404).json({ error: 'Teacher not found' });
  return res.json({ score: rows[0] });
}

// GET /api/evaluations/dashboard  — all teachers, admin/dean/ph only
async function getDashboard(req, res) {
  const { periodId } = req.query;
  const periodFilter = periodId ? 'AND e.period_id = $1' : '';
  const params = periodId ? [periodId] : [];

  const { rows } = await query(`
    SELECT
      t.id, t.full_name,
      array_agg(DISTINCT p.code) AS programs,
      COUNT(DISTINCT e.id) AS total_evaluations,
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
      )::numeric, 2) AS composite
    FROM teachers t
    LEFT JOIN teacher_programs tp ON tp.teacher_id = t.id
    LEFT JOIN programs p ON p.id = tp.program_id
    LEFT JOIN evaluations e ON e.teacher_id = t.id ${periodFilter}
    WHERE t.is_active = TRUE
    GROUP BY t.id
    ORDER BY composite DESC NULLS LAST
  `, params);

  return res.json({ teachers: rows });
}

module.exports = {
  getTeachersForProgram,
  getActivePeriod,
  submitEvaluation,
  getCompositeScore,
  getDashboard,
};
