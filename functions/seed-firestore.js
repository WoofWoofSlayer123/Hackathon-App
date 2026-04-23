// run with: node seed-firestore.js
// Requires: npm install firebase-admin
// Set GOOGLE_APPLICATION_CREDENTIALS env var to your service account JSON

const admin = require('firebase-admin');
const serviceAccount = require('./serviceAccountKey.json'); // download from Firebase console

admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
const db = admin.firestore();

async function seed() {
  console.log('Seeding Firestore...');

  // 1. Programs
  const programs = {
    BSIT: 'Bachelor of Science in Information Technology',
    BSCS: 'Bachelor of Science in Computer Science',
    BSIS: 'Bachelor of Science in Information Systems',
    BSCE: 'Bachelor of Science in Civil Engineering',
    BSEE: 'Bachelor of Science in Electrical Engineering',
    BSN:  'Bachelor of Science in Nursing',
    BSBA: 'Bachelor of Science in Business Administration',
    BSED: 'Bachelor of Science in Education',
  };
  for (const [code, fullName] of Object.entries(programs)) {
    await db.collection('programs').doc(code).set({ code, fullName, isActive: true });
  }
  console.log('✓ Programs');

  // 2. Teachers
  const teachers = [
    { fullName: 'Dr. Ana Reyes',          email: 'a.reyes@uni.edu',    programs: ['BSCS','BSIS'] },
    { fullName: 'Prof. Marco Dela Cruz',   email: 'm.delacruz@uni.edu', programs: ['BSIT','BSIS'] },
    { fullName: 'Dr. Lisa Tan',            email: 'l.tan@uni.edu',      programs: ['BSCS','BSIT'] },
    { fullName: 'Prof. Ray Soriano',       email: 'r.soriano@uni.edu',  programs: ['BSIT','BSCS','BSIS'] },
    { fullName: 'Dr. Kevin Lim',           email: 'k.lim@uni.edu',      programs: ['BSCE','BSEE'] },
    { fullName: 'Prof. Grace Flores',      email: 'g.flores@uni.edu',   programs: ['BSN'] },
    { fullName: 'Dr. Jose Ramos',          email: 'j.ramos@uni.edu',    programs: ['BSBA'] },
    { fullName: 'Prof. Maya Santos',       email: 'm.santos@uni.edu',   programs: ['BSED'] },
    { fullName: 'Dr. Ramon Cruz',          email: 'r.cruz@uni.edu',     programs: ['ALL'] },
  ];
  for (const t of teachers) {
    await db.collection('teachers').add({ ...t, isActive: true, createdAt: admin.firestore.FieldValue.serverTimestamp() });
  }
  console.log('✓ Teachers');

  // 3. Evaluation period
  const now   = new Date();
  const close = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  await db.collection('evaluationPeriods').add({
    label:    'AY 2024-25 Semester 2',
    opensAt:  admin.firestore.Timestamp.fromDate(now),
    closesAt: admin.firestore.Timestamp.fromDate(close),
    isActive: true,
  });
  console.log('✓ Evaluation period');

  // 4. NOTE: Users must be created via Firebase Auth + a Firestore doc.
  //    Use the Firebase Console or the createUser snippet below.
  console.log('\n⚠️  Users must be created via Firebase Auth. See README.');
  console.log('\nSeed complete!');
  process.exit(0);
}

seed().catch(err => { console.error(err); process.exit(1); });
