require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const bcrypt = require('bcryptjs');
const { query } = require('../../config/database');

async function seed() {
  console.log('Seeding database...');

  // 1. Programs
  const programs = [
    { code: 'BSIT', full_name: 'Bachelor of Science in Information Technology' },
    { code: 'BSCS', full_name: 'Bachelor of Science in Computer Science' },
    { code: 'BSIS', full_name: 'Bachelor of Science in Information Systems' },
    { code: 'BSCE', full_name: 'Bachelor of Science in Civil Engineering' },
    { code: 'BSEE', full_name: 'Bachelor of Science in Electrical Engineering' },
    { code: 'BSN',  full_name: 'Bachelor of Science in Nursing' },
    { code: 'BSBA', full_name: 'Bachelor of Science in Business Administration' },
    { code: 'BSED', full_name: 'Bachelor of Science in Education' },
  ];
  for (const p of programs) {
    await query(
      `INSERT INTO programs (code, full_name) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING`,
      [p.code, p.full_name]
    );
  }
  console.log('✓ Programs seeded');

  // 2. Sample users
  const hash = await bcrypt.hash('password123', 10);
  const { rows: progRows } = await query('SELECT id, code FROM programs');
  const progMap = Object.fromEntries(progRows.map(r => [r.code, r.id]));

  const users = [
    { user_code: '2023-00123', email: 'student1@uni.edu',   role: 'student',      program_id: progMap['BSIT'] },
    { user_code: '2023-00456', email: 'student2@uni.edu',   role: 'student',      program_id: progMap['BSCS'] },
    { user_code: 'EMP-0042',   email: 'ph@uni.edu',         role: 'program_head', program_id: null },
    { user_code: 'EMP-0010',   email: 'dean@uni.edu',       role: 'dean',         program_id: null },
    { user_code: 'ADMIN-001',  email: 'admin@uni.edu',      role: 'admin',        program_id: null },
  ];
  for (const u of users) {
    await query(
      `INSERT INTO users (user_code, email, password_hash, role, program_id)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (user_code) DO NOTHING`,
      [u.user_code, u.email, hash, u.role, u.program_id]
    );
  }
  console.log('✓ Users seeded');

  // 3. Teachers
  const teachers = [
    { full_name: 'Dr. Ana Reyes',          email: 'a.reyes@uni.edu',    programs: ['BSCS','BSIS'] },
    { full_name: 'Prof. Marco Dela Cruz',   email: 'm.delacruz@uni.edu', programs: ['BSIT','BSIS'] },
    { full_name: 'Dr. Lisa Tan',            email: 'l.tan@uni.edu',      programs: ['BSCS','BSIT'] },
    { full_name: 'Prof. Ray Soriano',       email: 'r.soriano@uni.edu',  programs: ['BSIT','BSCS','BSIS'] },
    { full_name: 'Dr. Kevin Lim',           email: 'k.lim@uni.edu',      programs: ['BSCE','BSEE'] },
    { full_name: 'Prof. Grace Flores',      email: 'g.flores@uni.edu',   programs: ['BSN'] },
    { full_name: 'Dr. Jose Ramos',          email: 'j.ramos@uni.edu',    programs: ['BSBA'] },
    { full_name: 'Prof. Maya Santos',       email: 'm.santos@uni.edu',   programs: ['BSED'] },
    { full_name: 'Dr. Ramon Cruz',          email: 'r.cruz@uni.edu',     programs: ['ALL'] },
  ];
  for (const t of teachers) {
    const { rows } = await query(
      `INSERT INTO teachers (full_name, email) VALUES ($1,$2)
       ON CONFLICT DO NOTHING RETURNING id`,
      [t.full_name, t.email]
    );
    if (!rows.length) continue;
    const teacherId = rows[0].id;
    if (t.programs[0] === 'ALL') {
      for (const p of progRows) {
        await query(
          `INSERT INTO teacher_programs (teacher_id, program_id, is_college_wide)
           VALUES ($1,$2,TRUE) ON CONFLICT DO NOTHING`,
          [teacherId, p.id]
        );
      }
    } else {
      for (const code of t.programs) {
        if (progMap[code]) {
          await query(
            `INSERT INTO teacher_programs (teacher_id, program_id)
             VALUES ($1,$2) ON CONFLICT DO NOTHING`,
            [teacherId, progMap[code]]
          );
        }
      }
    }
  }
  console.log('✓ Teachers seeded');

  // 4. Evaluation period
  await query(`
    INSERT INTO evaluation_periods (label, opens_at, closes_at)
    VALUES ('AY 2024-25 Semester 2', NOW(), NOW() + INTERVAL '30 days')
    ON CONFLICT DO NOTHING
  `);
  console.log('✓ Evaluation period seeded');

  console.log('\nSeed complete. Default password for all users: password123');
  process.exit(0);
}

seed().catch(err => {
  console.error('Seed failed:', err);
  process.exit(1);
});
