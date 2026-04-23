# EvalPro — Complete Project

Teacher Evaluation System with role-based access, program-locked evaluations,
composite scoring, audit trail, and automated email reminders.

---

## What's in this package

```
evalpro-complete/
├── frontend/
│   └── evalpro.html          ← The entire UI (single file, open in browser)
│
├── firebase/
│   └── evalpro-firebase.js   ← Firebase SDK script (replaces <script> in evalpro.html)
│                               Use this when connecting to Firebase/Firestore
│
├── backend/                  ← Node.js + Express + PostgreSQL backend
│   ├── src/
│   │   ├── index.js          ← Express server entry point
│   │   ├── routes/index.js   ← All API routes
│   │   ├── controllers/      ← Auth, Evaluation, Admin controllers
│   │   ├── middleware/auth.js ← JWT + role guards
│   │   ├── services/emailService.js ← Nodemailer email templates
│   │   ├── jobs/reminderJob.js      ← node-cron scheduler
│   │   └── models/           ← migrate.js + seed.js
│   ├── config/database.js    ← PostgreSQL connection pool
│   ├── .env.example          ← Environment variable template
│   └── package.json
│
└── functions/                ← Firebase Cloud Functions (email reminders)
    ├── index.js              ← scheduledReminders + sendReminders HTTP fn
    ├── seed-firestore.js     ← One-time Firestore seed script
    └── package.json
```

---

## Choose your setup

### Option A — Firebase (recommended, no server needed)
Use `frontend/evalpro.html` + `firebase/evalpro-firebase.js` + `functions/`
- No server to manage
- Free tier handles most university workloads
- Email reminders via Cloud Functions
- Full setup guide: see backend/README.md → Firebase section

### Option B — Node.js + PostgreSQL backend
Use `frontend/evalpro.html` + `backend/`
- Full control over your data
- Self-hosted on your university server
- See backend/README.md for complete setup

---

## Quick start (Firebase)

1. Create a Firebase project at console.firebase.google.com
2. Enable: Authentication (Email/Password) + Firestore + Functions
3. Paste your Firebase config into evalpro.html (find "YOUR_API_KEY")
4. Set up Firestore security rules (see backend/README.md)
5. Run: `node functions/seed-firestore.js` to populate sample data
6. Open evalpro.html in a browser — done

## Quick start (Express backend)

1. `cd backend && npm install`
2. `cp .env.example .env` and fill in your DB + email credentials
3. `psql -U postgres -c "CREATE DATABASE evalpro;"`
4. `npm run migrate && npm run seed`
5. `npm run dev`
6. Open evalpro.html — it connects to http://localhost:3000

---

## Features

| Feature | Details |
|---|---|
| Role-based login | Student / Program Head / Dean / Admin |
| Course/Program dropdown | Students locked to their program's teachers only |
| Prefixed IDs | EMP- for staff, ADMIN- for admins, enforced on login |
| Evaluation forms | Separate criteria + weights per role |
| Composite scoring | Student 50% + PH 30% + Dean 20% |
| Student anonymity | SHA-256 hash for dedup, ID never stored with responses |
| Audit log | Immutable, timestamped, role-tagged |
| Automated reminders | 7 days → 3 days → 1 day before deadline |
| Manual reminder trigger | Admin panel → Reminders tab |
| CSV export | Composite scores + audit log |
| Dashboard | Real-time scores, rater breakdown, top teachers |

---

## Default credentials (after seeding)

| ID | Email | Role | Password |
|---|---|---|---|
| 2023-00123 | student1@uni.edu | Student (BSIT) | password123 |
| 2023-00456 | student2@uni.edu | Student (BSCS) | password123 |
| EMP-0042 | ph@uni.edu | Program Head | password123 |
| EMP-0010 | dean@uni.edu | Dean | password123 |
| ADMIN-001 | admin@uni.edu | Admin | password123 |

> For Firebase: passwords are set directly in Firebase Auth.
> For Express: passwords are bcrypt-hashed in PostgreSQL.
