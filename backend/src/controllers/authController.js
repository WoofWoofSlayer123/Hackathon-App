const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query } = require('../../config/database');
const { sendEmail, templates } = require('../services/emailService');

// POST /api/auth/login
async function login(req, res) {
  const { userCode, password } = req.body;

  if (!userCode || !password) {
    return res.status(400).json({ error: 'User code and password are required' });
  }

  const { rows } = await query(
    `SELECT u.*, p.code AS program_code, p.full_name AS program_full_name
     FROM users u
     LEFT JOIN programs p ON p.id = u.program_id
     WHERE u.user_code = $1 AND u.is_active = TRUE`,
    [userCode.trim().toUpperCase()]
  );

  if (!rows.length) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const user = rows[0];
  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = jwt.sign(
    { userId: user.id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
  );

  // Audit
  await query(`
    INSERT INTO audit_logs (user_id, user_code, role, action, ip_address)
    VALUES ($1,$2,$3,'User logged in',$4)
  `, [user.id, user.user_code, user.role, req.ip]);

  return res.json({
    token,
    user: {
      id:           user.id,
      userCode:     user.user_code,
      role:         user.role,
      fullName:     user.full_name,
      programCode:  user.program_code  || null,
      programName:  user.program_full_name || null,
    },
  });
}

// POST /api/auth/register  (admin only in production)
async function register(req, res) {
  const { userCode, email, password, role, programCode, fullName } = req.body;

  if (!userCode || !email || !password || !role) {
    return res.status(400).json({ error: 'userCode, email, password, and role are required' });
  }

  const validRoles = ['student', 'program_head', 'dean', 'admin'];
  if (!validRoles.includes(role)) {
    return res.status(400).json({ error: 'Invalid role' });
  }

  if (role === 'student' && !programCode) {
    return res.status(400).json({ error: 'Students must have a programCode' });
  }

  // Resolve program
  let programId = null;
  if (programCode) {
    const { rows: pRows } = await query(
      'SELECT id FROM programs WHERE code = $1', [programCode.toUpperCase()]
    );
    if (!pRows.length) return res.status(400).json({ error: 'Invalid program code' });
    programId = pRows[0].id;
  }

  const hash = await bcrypt.hash(password, 10);

  try {
    const { rows } = await query(`
      INSERT INTO users (user_code, email, password_hash, role, program_id, full_name)
      VALUES ($1,$2,$3,$4,$5,$6)
      RETURNING id, user_code, role, program_id
    `, [userCode.trim().toUpperCase(), email, hash, role, programId, fullName || null]);

    const newUser = rows[0];

    // Send welcome email
    const { subject, html } = templates.welcomeUser({
      userCode: newUser.user_code,
      role,
      email,
    });
    await sendEmail({ to: email, subject, html });

    await query(`
      INSERT INTO audit_logs (user_id, user_code, role, action)
      VALUES ($1,$2,'admin','Created user account')
    `, [newUser.id, newUser.user_code]);

    return res.status(201).json({
      message: 'User created successfully',
      user: { id: newUser.id, userCode: newUser.user_code, role },
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'User code or email already exists' });
    }
    throw err;
  }
}

// GET /api/auth/me
async function me(req, res) {
  const { rows } = await query(`
    SELECT u.id, u.user_code, u.role, u.full_name, u.email,
           p.code AS program_code, p.full_name AS program_full_name
    FROM users u
    LEFT JOIN programs p ON p.id = u.program_id
    WHERE u.id = $1
  `, [req.user.id]);

  if (!rows.length) return res.status(404).json({ error: 'User not found' });
  const u = rows[0];

  return res.json({
    id:          u.id,
    userCode:    u.user_code,
    role:        u.role,
    fullName:    u.full_name,
    email:       u.email,
    programCode: u.program_code || null,
    programName: u.program_full_name || null,
  });
}

module.exports = { login, register, me };
