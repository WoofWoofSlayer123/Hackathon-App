# EvalPro Backend — Node.js + Express

Teacher evaluation system backend with PostgreSQL, JWT auth, role-based access control, and automated email reminders.

---

## Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 18+ |
| Framework | Express 4 |
| Database | PostgreSQL 14+ |
| Auth | JWT (jsonwebtoken) |
| Email | Nodemailer + SendGrid or SMTP |
| Scheduler | node-cron |
| Security | helmet, express-rate-limit, bcryptjs |

---

## Quick Start

### 1. Install dependencies
```bash
cd evalpro-backend
npm install
```

### 2. Set up environment
```bash
cp .env.example .env
# Edit .env with your database and email credentials
```

### 3. Create the database
```bash
psql -U postgres -c "CREATE DATABASE evalpro;"
```

### 4. Run migrations
```bash
npm run migrate
```

### 5. Seed sample data
```bash
npm run seed
```

### 6. Start the server
```bash
npm run dev       # development (auto-reload)
npm start         # production
```

Server runs at `http://localhost:3000`

---

## Email Setup

### Option A — SendGrid (recommended for production)
1. Create a free account at sendgrid.com
2. Generate an API key under Settings → API Keys
3. In `.env` set:
```
EMAIL_PROVIDER=sendgrid
SENDGRID_API_KEY=SG.your_key_here
EMAIL_FROM=noreply@youruniversity.edu
```

### Option B — Gmail / SMTP (development)
1. Enable 2FA on your Google account
2. Generate an App Password at myaccount.google.com/apppasswords
3. In `.env` set:
```
EMAIL_PROVIDER=smtp
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASS=your_app_password
```

---

## Automated Reminder Schedule

The cron job runs **every day at 7:00 AM**. It checks all active evaluation periods and sends reminders at three stages:

| Stage | Trigger | Recipients |
|---|---|---|
| 1 | 7 days before deadline | All users who haven't submitted |
| 2 | 3 days before deadline | All users who haven't submitted |
| 3 | 1 day before deadline | All users who haven't submitted |

Each user only receives each stage **once** — tracked in the `reminder_logs` table.

To manually trigger a reminder run (as Admin):
```
POST /api/admin/reminders/trigger
```

---

## API Reference

### Authentication

#### Login
```
POST /api/auth/login
Body: { "userCode": "2023-00123", "password": "password123" }
Response: { "token": "...", "user": { "userCode", "role", "programCode", ... } }
```

#### Register (Admin only)
```
POST /api/auth/register
Headers: Authorization: Bearer <admin_token>
Body: { "userCode": "2023-00999", "email": "s@uni.edu", "password": "pass", "role": "student", "programCode": "BSIT" }
```

#### Get current user
```
GET /api/auth/me
Headers: Authorization: Bearer <token>
```

---

### Evaluations

#### Get active period
```
GET /api/evaluations/period
Headers: Authorization: Bearer <token>
```

#### Get teachers (filtered by program for students)
```
GET /api/evaluations/teachers
GET /api/evaluations/teachers?programCode=BSIT   (for staff)
Headers: Authorization: Bearer <token>
```

#### Submit evaluation
```
POST /api/evaluations/submit
Headers: Authorization: Bearer <token>
Body (student):
{
  "teacherId": 1,
  "periodId": 1,
  "scores": {
    "clarity": 4, "engagement": 5, "fairness": 4,
    "feedback": 3, "responsiveness": 5
  },
  "comments": "Great teacher"
}
Body (program_head):
{
  "teacherId": 1, "periodId": 1,
  "scores": { "curriculum": 4, "assessment": 4, "mentoring": 5, "collaboration": 4 }
}
Body (dean):
{
  "teacherId": 1, "periodId": 1,
  "scores": { "attendance": 5, "commitment": 4, "quality": 4, "compliance": 5 }
}
```

#### Get composite score (staff only)
```
GET /api/evaluations/composite?teacherId=1&periodId=1
Headers: Authorization: Bearer <staff_token>
Response: { "score": { "student_avg": 4.2, "ph_avg": 4.0, "dean_avg": 4.5, "composite": 4.19 } }
```

#### Dashboard (all teachers + scores)
```
GET /api/evaluations/dashboard?periodId=1
Headers: Authorization: Bearer <staff_token>
```

---

### Admin

#### Audit log
```
GET /api/admin/audit-log?limit=50&offset=0&role=student
Headers: Authorization: Bearer <admin_token>
```

#### Reminder stats
```
GET /api/admin/reminder-stats?periodId=1
```

#### Trigger reminder job manually
```
POST /api/admin/reminders/trigger
```

#### Send reminders to a specific role now
```
POST /api/admin/reminders/send
Body: { "role": "student", "periodId": 1 }
```

#### Export scores as CSV
```
GET /api/admin/export/scores?periodId=1
Response: CSV file download
```

#### Add teacher
```
POST /api/admin/teachers
Body: { "fullName": "Dr. New Teacher", "email": "t@uni.edu", "programCodes": ["BSIT","BSCS"] }
# Use programCodes: ["ALL"] for college-wide teachers
```

---

## Database Schema

```
programs          — program codes (BSIT, BSCS, etc.)
users             — all roles (student/program_head/dean/admin)
teachers          — faculty
teacher_programs  — many-to-many teacher ↔ program
evaluation_periods — open/close dates per semester
evaluations       — one row per submission (anonymous student_hash)
audit_logs        — append-only action trail
reminder_logs     — tracks which reminders were sent
```

---

## Composite Score Formula

```
Composite = (Student Avg × 0.50) + (Program Head Avg × 0.30) + (Dean Avg × 0.20)
```

Where each avg is the mean of that rater's criteria scores (1–5 scale).

---

## Connecting to the Frontend (evalpro.html)

Replace the mock data in the frontend's `<script>` with API calls:

```javascript
// Login
const res = await fetch('http://localhost:3000/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ userCode, password })
});
const { token, user } = await res.json();
localStorage.setItem('token', token);

// Fetch teachers for student's program
const teachers = await fetch('/api/evaluations/teachers', {
  headers: { 'Authorization': `Bearer ${token}` }
}).then(r => r.json());

// Submit evaluation
await fetch('/api/evaluations/submit', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`
  },
  body: JSON.stringify({ teacherId, periodId, scores, comments })
});
```

---

## Default Seed Credentials

| User Code | Email | Role | Password |
|---|---|---|---|
| 2023-00123 | student1@uni.edu | student (BSIT) | password123 |
| 2023-00456 | student2@uni.edu | student (BSCS) | password123 |
| EMP-0042 | ph@uni.edu | program_head | password123 |
| EMP-0010 | dean@uni.edu | dean | password123 |
| ADMIN-001 | admin@uni.edu | admin | password123 |
