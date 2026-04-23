const { Router } = require('express');
const { body, param, query, validationResult } = require('express-validator');

const authCtrl  = require('../controllers/authController');
const evalCtrl  = require('../controllers/evaluationController');
const adminCtrl = require('../controllers/adminController');
const {
  authenticate,
  requireAdmin,
  requireStaff,
  auditLog,
} = require('../middleware/auth');

const router = Router();

// ─── Validation helper ────────────────────────────────────────────────────
function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  next();
}

// ══════════════════════════════════════════════════════════════════
// AUTH routes  /api/auth
// ══════════════════════════════════════════════════════════════════
const auth = Router();

auth.post('/login',
  body('userCode').notEmpty().trim(),
  body('password').notEmpty(),
  validate,
  authCtrl.login
);

auth.post('/register',
  authenticate, requireAdmin,          // only admins can create accounts
  body('userCode').notEmpty().trim(),
  body('email').isEmail().normalizeEmail(),
  body('password').isLength({ min: 6 }),
  body('role').isIn(['student','program_head','dean','admin']),
  validate,
  authCtrl.register
);

auth.get('/me', authenticate, authCtrl.me);

router.use('/auth', auth);

// ══════════════════════════════════════════════════════════════════
// EVALUATION routes  /api/evaluations
// ══════════════════════════════════════════════════════════════════
const evals = Router();
evals.use(authenticate);

evals.get('/period',   evalCtrl.getActivePeriod);
evals.get('/teachers', evalCtrl.getTeachersForProgram);

evals.post('/submit',
  auditLog('Evaluation submission attempt'),
  body('teacherId').isInt({ min: 1 }),
  body('periodId').isInt({ min: 1 }),
  body('scores').isObject(),
  validate,
  evalCtrl.submitEvaluation
);

evals.get('/composite',
  requireStaff,
  query('teacherId').isInt({ min: 1 }),
  validate,
  evalCtrl.getCompositeScore
);

evals.get('/dashboard', requireStaff, evalCtrl.getDashboard);

router.use('/evaluations', evals);

// ══════════════════════════════════════════════════════════════════
// ADMIN routes  /api/admin
// ══════════════════════════════════════════════════════════════════
const admin = Router();
admin.use(authenticate, requireAdmin);

admin.get('/audit-log',         adminCtrl.getAuditLog);
admin.get('/reminder-stats',    adminCtrl.getReminderStats);
admin.post('/reminders/trigger',adminCtrl.triggerReminders);
admin.post('/reminders/send',
  body('role').isIn(['student','program_head','dean']),
  body('periodId').isInt({ min: 1 }),
  validate,
  adminCtrl.sendReminderToRole
);
admin.get('/export/scores',     adminCtrl.exportScores);
admin.get('/programs',          adminCtrl.getPrograms);
admin.post('/teachers',
  body('fullName').notEmpty().trim(),
  body('programCodes').isArray({ min: 1 }),
  validate,
  adminCtrl.createTeacher
);

router.use('/admin', admin);

// ─── Health check ─────────────────────────────────────────────────
router.get('/health', (req, res) => res.json({
  status: 'ok',
  timestamp: new Date().toISOString(),
  service: 'EvalPro API',
}));

module.exports = router;
