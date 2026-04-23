const jwt = require('jsonwebtoken');
const { query } = require('../../config/database');

// ─── Verify JWT ───────────────────────────────────────────────────────────
async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    // Verify user still exists and is active
    const { rows } = await query(
      'SELECT id, user_code, role, program_id, is_active FROM users WHERE id = $1',
      [decoded.userId]
    );
    if (!rows.length || !rows[0].is_active) {
      return res.status(401).json({ error: 'User not found or inactive' });
    }
    req.user = rows[0];
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// ─── Role guards ──────────────────────────────────────────────────────────
function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Access denied. Required role: ${roles.join(' or ')}`
      });
    }
    next();
  };
}

const requireStudent    = requireRole('student');
const requireProgramHead = requireRole('program_head');
const requireDean       = requireRole('dean');
const requireAdmin      = requireRole('admin');
const requireStaff      = requireRole('program_head', 'dean', 'admin');

// ─── Audit logger middleware ──────────────────────────────────────────────
function auditLog(action) {
  return async (req, res, next) => {
    // Attach audit logger to req so controllers can call it
    req.audit = async (metadata = {}) => {
      try {
        await query(`
          INSERT INTO audit_logs (user_id, user_code, role, action, metadata, ip_address)
          VALUES ($1, $2, $3, $4, $5, $6)
        `, [
          req.user?.id   || null,
          req.user?.user_code || 'anonymous',
          req.user?.role || 'unknown',
          action,
          JSON.stringify(metadata),
          req.ip,
        ]);
      } catch (err) {
        console.error('[audit] Failed to write audit log:', err.message);
      }
    };
    next();
  };
}

module.exports = {
  authenticate,
  requireRole,
  requireStudent,
  requireProgramHead,
  requireDean,
  requireAdmin,
  requireStaff,
  auditLog,
};
