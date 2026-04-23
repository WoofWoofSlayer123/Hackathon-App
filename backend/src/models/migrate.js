require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const { query } = require('../../config/database');

async function migrate() {
  console.log('Running migrations...');

  // 1. Programs
  await query(`
    CREATE TABLE IF NOT EXISTS programs (
      id          SERIAL PRIMARY KEY,
      code        VARCHAR(10)  NOT NULL UNIQUE,  -- e.g. BSIT
      full_name   VARCHAR(120) NOT NULL,
      is_active   BOOLEAN DEFAULT TRUE,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  // 2. Users (all roles in one table, role-discriminated)
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_code       VARCHAR(30)  NOT NULL UNIQUE, -- student ID / EMP-XXXX / ADMIN-XXX
      email           VARCHAR(120) NOT NULL UNIQUE,
      password_hash   VARCHAR(255) NOT NULL,
      role            VARCHAR(20)  NOT NULL CHECK (role IN ('student','program_head','dean','admin')),
      program_id      INTEGER REFERENCES programs(id) ON DELETE SET NULL, -- students only
      full_name       VARCHAR(120),
      is_active       BOOLEAN DEFAULT TRUE,
      last_reminded_at TIMESTAMPTZ,
      reminder_stage  INTEGER DEFAULT 0,  -- 0=none, 1=7days, 2=3days, 3=1day
      created_at      TIMESTAMPTZ DEFAULT NOW(),
      updated_at      TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  // 3. Teachers
  await query(`
    CREATE TABLE IF NOT EXISTS teachers (
      id          SERIAL PRIMARY KEY,
      full_name   VARCHAR(120) NOT NULL,
      email       VARCHAR(120),
      is_active   BOOLEAN DEFAULT TRUE,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  // 4. Teacher ↔ Program mapping (many-to-many)
  await query(`
    CREATE TABLE IF NOT EXISTS teacher_programs (
      teacher_id  INTEGER REFERENCES teachers(id) ON DELETE CASCADE,
      program_id  INTEGER REFERENCES programs(id) ON DELETE CASCADE,
      is_college_wide BOOLEAN DEFAULT FALSE,  -- TRUE = visible to all programs
      PRIMARY KEY (teacher_id, program_id)
    );
  `);

  // 5. Evaluation periods
  await query(`
    CREATE TABLE IF NOT EXISTS evaluation_periods (
      id          SERIAL PRIMARY KEY,
      label       VARCHAR(80) NOT NULL,   -- e.g. "AY 2024-25 Semester 2"
      opens_at    TIMESTAMPTZ NOT NULL,
      closes_at   TIMESTAMPTZ NOT NULL,
      is_active   BOOLEAN DEFAULT TRUE,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  // 6. Evaluations (one row per rater per teacher per period)
  await query(`
    CREATE TABLE IF NOT EXISTS evaluations (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      period_id       INTEGER REFERENCES evaluation_periods(id),
      teacher_id      INTEGER REFERENCES teachers(id),
      rater_id        UUID REFERENCES users(id),
      rater_role      VARCHAR(20) NOT NULL,
      -- Student criteria (weight 50%)
      score_clarity   SMALLINT CHECK (score_clarity BETWEEN 1 AND 5),
      score_engagement SMALLINT CHECK (score_engagement BETWEEN 1 AND 5),
      score_fairness  SMALLINT CHECK (score_fairness BETWEEN 1 AND 5),
      score_feedback  SMALLINT CHECK (score_feedback BETWEEN 1 AND 5),
      score_responsiveness SMALLINT CHECK (score_responsiveness BETWEEN 1 AND 5),
      -- Program Head criteria (weight 30%)
      score_curriculum   SMALLINT CHECK (score_curriculum BETWEEN 1 AND 5),
      score_assessment   SMALLINT CHECK (score_assessment BETWEEN 1 AND 5),
      score_mentoring    SMALLINT CHECK (score_mentoring BETWEEN 1 AND 5),
      score_collaboration SMALLINT CHECK (score_collaboration BETWEEN 1 AND 5),
      -- Dean criteria (weight 20%)
      score_attendance   SMALLINT CHECK (score_attendance BETWEEN 1 AND 5),
      score_commitment   SMALLINT CHECK (score_commitment BETWEEN 1 AND 5),
      score_quality      SMALLINT CHECK (score_quality BETWEEN 1 AND 5),
      score_compliance   SMALLINT CHECK (score_compliance BETWEEN 1 AND 5),
      -- Metadata
      comments        TEXT,
      student_hash    VARCHAR(64),  -- SHA-256(student_id + period_id) for anon dedup
      submitted_at    TIMESTAMPTZ DEFAULT NOW(),
      -- Prevent duplicate submissions
      UNIQUE (period_id, teacher_id, rater_id)
    );
  `);

  // 7. Audit log (append-only, never update/delete)
  await query(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id          BIGSERIAL PRIMARY KEY,
      user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
      user_code   VARCHAR(30),   -- denormalized for display even if user deleted
      role        VARCHAR(20),
      action      TEXT NOT NULL,
      metadata    JSONB,         -- extra context (teacher name, program, etc.)
      ip_address  INET,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  // 8. Email reminder log
  await query(`
    CREATE TABLE IF NOT EXISTS reminder_logs (
      id          BIGSERIAL PRIMARY KEY,
      user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
      period_id   INTEGER REFERENCES evaluation_periods(id),
      stage       INTEGER NOT NULL,   -- 1, 2, or 3
      sent_at     TIMESTAMPTZ DEFAULT NOW(),
      success     BOOLEAN DEFAULT TRUE,
      error_msg   TEXT
    );
  `);

  // Indexes for common queries
  await query(`CREATE INDEX IF NOT EXISTS idx_evaluations_period    ON evaluations(period_id);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_evaluations_teacher   ON evaluations(teacher_id);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_evaluations_rater     ON evaluations(rater_id);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_user       ON audit_logs(user_id);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_created    ON audit_logs(created_at DESC);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_users_role            ON users(role);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_users_program         ON users(program_id);`);

  console.log('✓ All tables created successfully.');
  process.exit(0);
}

migrate().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
