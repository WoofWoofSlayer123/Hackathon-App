// ═══════════════════════════════════════════════════════════════════
// EVALPRO — Firebase connection layer
// Replace the entire <script> block in evalpro.html with this file's
// contents, inserting your Firebase config where indicated below.
// ═══════════════════════════════════════════════════════════════════

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, addDoc, setDoc,
  query, where, orderBy, limit, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// ─── 1. YOUR FIREBASE CONFIG ─────────────────────────────────────
// Paste your config from Firebase Console → Project Settings → Your apps
const firebaseConfig = {
  apiKey:            "YOUR_API_KEY",
  authDomain:        "YOUR_PROJECT.firebaseapp.com",
  projectId:         "YOUR_PROJECT_ID",
  storageBucket:     "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId:             "YOUR_APP_ID"
};

const app  = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db   = getFirestore(app);

// ─── State ────────────────────────────────────────────────────────
var currentRole    = 'student';
var currentUserId  = '';
var currentProgram = '';
var currentUser    = null;   // Firebase Auth user
var currentUserDoc = null;   // Firestore user document
var _activePeriod  = null;

var programNames = {
  BSIT:'Bachelor of Science in Information Technology',
  BSCS:'Bachelor of Science in Computer Science',
  BSIS:'Bachelor of Science in Information Systems',
  BSCE:'Bachelor of Science in Civil Engineering',
  BSEE:'Bachelor of Science in Electrical Engineering',
  BSN: 'Bachelor of Science in Nursing',
  BSBA:'Bachelor of Science in Business Administration',
  BSED:'Bachelor of Science in Education',
};

var idConfig = {
  student: {label:'Student ID',  placeholder:'e.g. 2023-00123', hint:'Enter your university-issued student number', prefix:null},
  proghead:{label:'Employee ID', placeholder:'0042',            hint:'Must start with EMP- (e.g. EMP-0042)',        prefix:'EMP-'},
  dean:    {label:'Employee ID', placeholder:'0010',            hint:'Must start with EMP- (e.g. EMP-0010)',        prefix:'EMP-'},
  admin:   {label:'Admin ID',    placeholder:'001',             hint:'Must start with ADMIN- (e.g. ADMIN-001)',     prefix:'ADMIN-'},
};

// ─── Helpers ──────────────────────────────────────────────────────
function composite(s) {
  return ((s.student||0)*0.5 + (s.ph||0)*0.3 + (s.dean||0)*0.2).toFixed(2);
}
function scoreColor(v) {
  return v>=4.5?'#0F6E56':v>=4.0?'#3C3489':v>=3.5?'#BA7517':'#A32D2D';
}
function showErr(id, msg) { var e=document.getElementById(id); e.textContent=msg; e.style.display='block'; }
function hideErr(id)       { document.getElementById(id).style.display='none'; }
function now()             { return new Date().toISOString().slice(0,16).replace('T',' '); }
function progTag(programs) { return programs.includes('ALL') ? 'College-wide' : programs.join(', '); }

async function writeAuditLog(action, metadata={}) {
  try {
    await addDoc(collection(db,'auditLogs'), {
      userId:    currentUser?.uid   || null,
      userCode:  currentUserId      || 'anonymous',
      role:      currentRole,
      action,
      metadata,
      createdAt: serverTimestamp(),
    });
  } catch(e) { console.error('[audit]', e); }
}

// ─── 2. ROLE SELECTION ───────────────────────────────────────────
function selectRole(r, el) {
  currentRole = r;
  document.querySelectorAll('.role-opt').forEach(x => x.classList.remove('sel'));
  el.classList.add('sel');
  document.getElementById('program-group').style.display = r==='student' ? '' : 'none';

  var cfg = idConfig[r];
  document.getElementById('id-label').innerHTML = '<strong>'+cfg.label+'</strong>';
  var inp = document.getElementById('login-id');
  var pre = document.getElementById('id-prefix');
  if (cfg.prefix) {
    pre.textContent = cfg.prefix; pre.style.display = 'flex';
    inp.placeholder = cfg.placeholder;
    inp.style.borderRadius = '0 8px 8px 0'; inp.style.borderLeft = 'none';
  } else {
    pre.style.display = 'none'; inp.placeholder = cfg.placeholder;
    inp.style.borderRadius = '8px'; inp.style.borderLeft = '';
  }
  inp.value = '';
  document.getElementById('id-hint').textContent = cfg.hint;
  hideErr('id-error'); hideErr('email-error'); hideErr('program-error');
}

// ─── 3. LOGIN ────────────────────────────────────────────────────
async function doLogin() {
  var cfg    = idConfig[currentRole];
  var suffix = document.getElementById('login-id').value.trim();
  var email  = document.getElementById('login-email').value.trim();
  var prog   = document.getElementById('login-program').value;
  var ok     = true;
  hideErr('id-error'); hideErr('email-error'); hideErr('program-error');

  if (currentRole==='student' && !prog) { showErr('program-error','Please select your course/program.'); ok=false; }
  if (!suffix) { showErr('id-error','Please enter your '+cfg.label+'.'); ok=false; }
  else if (cfg.prefix && !/^\d+$/.test(suffix)) {
    showErr('id-error','Enter only the numbers after '+cfg.prefix+' — e.g. 0042 for '+cfg.prefix+'0042.'); ok=false;
  }
  if (!email||!email.includes('@')) { showErr('email-error','Please enter a valid email address.'); ok=false; }
  if (!ok) return;

  var userCode = cfg.prefix ? cfg.prefix+suffix : suffix;

  // Show loading state
  var btn = document.querySelector('#screen-login .btn-primary');
  btn.textContent = 'Signing in...'; btn.disabled = true;

  try {
    // Firebase Auth sign-in (email is their login email, not the ID)
    var cred = await signInWithEmailAndPassword(auth, email, 'evalpass_'+userCode);
    currentUser = cred.user;

    // Load their Firestore user document
    var userSnap = await getDoc(doc(db,'users', cred.user.uid));
    if (!userSnap.exists()) throw new Error('User profile not found. Contact your administrator.');

    currentUserDoc = userSnap.data();

    // Verify the userCode matches what they entered
    if (currentUserDoc.userCode.toLowerCase() !== userCode.toLowerCase()) {
      throw new Error('ID does not match this email address.');
    }
    // Verify role matches selected role
    var roleMap = { program_head:'proghead' };
    var expectedRole = roleMap[currentUserDoc.role] || currentUserDoc.role;
    if (expectedRole !== currentRole) {
      throw new Error('You selected "'+currentRole+'" but this account is a "'+currentUserDoc.role+'".');
    }

    currentUserId  = currentUserDoc.userCode;
    currentProgram = currentUserDoc.programCode || '';

    // Get active evaluation period
    var periodSnap = await getDocs(query(
      collection(db,'evaluationPeriods'),
      where('isActive','==',true)
    ));
    _activePeriod = periodSnap.empty ? null : { id: periodSnap.docs[0].id, ...periodSnap.docs[0].data() };

    // Navigate to the right screen
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById('screen-'+currentRole).classList.add('active');

    if (currentRole==='student') {
      document.getElementById('student-id-tag').textContent = currentUserId;
      document.getElementById('student-program-badge').textContent = currentProgram;
      document.getElementById('student-topbar-sub').textContent = 'Evaluation — '+currentProgram;
      await setupStudentScreen();
      buildRatingRows();
    }
    if (currentRole==='proghead') {
      document.getElementById('ph-id-tag').textContent = currentUserId;
      await populateTeacherDropdowns(['ph-teacher-select']);
      buildPHRatingRows();
    }
    if (currentRole==='dean') {
      document.getElementById('dean-id-tag').textContent = currentUserId;
      await populateTeacherDropdowns(['dean-teacher-select']);
      buildDeanRatingRows();
    }
    if (currentRole==='admin') {
      document.getElementById('admin-id-tag').textContent = currentUserId;
      await buildAdminDashboard();
      await buildTeacherTable();
      await buildAuditLog();
    }

    await writeAuditLog('User logged in');

  } catch(err) {
    var msg = err.code === 'auth/invalid-credential'
      ? 'Invalid email or ID. Check your credentials.'
      : err.message;
    showErr('id-error', msg);
  } finally {
    btn.textContent = 'Sign in →'; btn.disabled = false;
  }
}

// ─── 4. LOGOUT ───────────────────────────────────────────────────
async function logout() {
  await writeAuditLog('User logged out');
  await signOut(auth);
  currentUser = null; currentUserDoc = null;
  currentUserId = ''; currentProgram = ''; _activePeriod = null;

  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById('screen-login').classList.add('active');
  document.getElementById('login-id').value = '';
  document.getElementById('login-email').value = '';
  document.getElementById('login-program').value = '';
  document.getElementById('student-form').classList.remove('hidden');
  document.getElementById('student-eval-done').classList.add('hidden');
}

// ─── 5. LOAD TEACHERS (program-filtered for students) ────────────
async function getTeachers(programCode) {
  var snap = await getDocs(query(
    collection(db,'teachers'),
    where('isActive','==',true)
  ));
  var all = snap.docs.map(d => ({ id:d.id, ...d.data() }));

  if (!programCode) return all;

  return all.filter(t =>
    t.programs.includes('ALL') || t.programs.includes(programCode)
  );
}

async function setupStudentScreen() {
  var list = await getTeachers(currentProgram);
  var sel  = document.getElementById('student-teacher-select');
  sel.innerHTML = '';

  if (list.length === 0) {
    sel.innerHTML = '<option disabled>No teachers assigned to '+currentProgram+' yet</option>';
    document.getElementById('teacher-select-hint').textContent = 'Contact your administrator.';
  } else {
    list.forEach(function(t) {
      var o = document.createElement('option');
      o.value       = t.id;
      o.textContent = t.fullName + ' (' + progTag(t.programs) + ')';
      sel.appendChild(o);
    });
    document.getElementById('teacher-select-hint').textContent =
      list.length + ' teacher' + (list.length!==1?'s':'') + ' assigned to ' + currentProgram + '.';
  }

  document.getElementById('banner-program-code').textContent = currentProgram;
  document.getElementById('banner-program-full').textContent = programNames[currentProgram] || '';
  document.getElementById('banner-teacher-count').textContent = list.length;
}

async function populateTeacherDropdowns(selIds) {
  var list = await getTeachers(null);
  selIds.forEach(function(selId) {
    var sel = document.getElementById(selId); if (!sel) return;
    sel.innerHTML = '';
    list.forEach(function(t) {
      var o = document.createElement('option');
      o.value = t.id; o.textContent = t.fullName;
      sel.appendChild(o);
    });
  });
}

// ─── 6. RATING ROW BUILDERS (unchanged) ──────────────────────────
function buildRatingRow(id) {
  var wrap = document.getElementById(id); if (!wrap) return; wrap.innerHTML = '';
  for (var i=1;i<=5;i++) {
    var b = document.createElement('button'); b.className='rating-btn'; b.textContent=i; b.dataset.val=i;
    b.onclick = (function(btn,c){return function(){c.querySelectorAll('.rating-btn').forEach(x=>x.classList.remove('sel'));btn.classList.add('sel');}})(b,wrap);
    wrap.appendChild(b);
  }
}
function buildRatingRows()    { ['r-clarity','r-engage','r-fair','r-feedback','r-respond'].forEach(buildRatingRow); }
function buildPHRatingRows()  { ['ph-r-curr','ph-r-assess','ph-r-mentor','ph-r-collab'].forEach(buildRatingRow); }
function buildDeanRatingRows(){ ['dean-r-attend','dean-r-commit','dean-r-quality','dean-r-comply'].forEach(buildRatingRow); }
function getRowVal(id) { var s=document.querySelector('#'+id+' .rating-btn.sel'); return s?parseInt(s.dataset.val):0; }

// ─── 7. SUBMIT EVALUATIONS ───────────────────────────────────────
async function submitStudentEval() {
  var vals = ['r-clarity','r-engage','r-fair','r-feedback','r-respond'].map(getRowVal);
  if (vals.some(v=>v===0)) { alert('Please rate all criteria.'); return; }
  if (!_activePeriod) { alert('No active evaluation period.'); return; }

  var teacherId = document.getElementById('student-teacher-select').value;

  // Check for duplicate (anonymous-safe)
  var hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(currentUserId + ':' + _activePeriod.id)
  );
  var studentHash = Array.from(new Uint8Array(hash)).map(b=>b.toString(16).padStart(2,'0')).join('');

  var dupSnap = await getDocs(query(
    collection(db,'evaluations'),
    where('periodId','==',_activePeriod.id),
    where('teacherId','==',teacherId),
    where('studentHash','==',studentHash)
  ));
  if (!dupSnap.empty) { alert('You have already submitted an evaluation for this teacher.'); return; }

  await addDoc(collection(db,'evaluations'), {
    periodId:    _activePeriod.id,
    teacherId,
    raterId:     currentUser.uid,
    raterRole:   'student',
    scores: {
      clarity:        vals[0],
      engagement:     vals[1],
      fairness:       vals[2],
      feedback:       vals[3],
      responsiveness: vals[4],
    },
    comments:    document.getElementById('student-comments').value || '',
    studentHash,
    submittedAt: serverTimestamp(),
  });

  await writeAuditLog('Submitted student evaluation', { teacherId, periodId: _activePeriod.id });

  document.getElementById('student-form').classList.add('hidden');
  document.getElementById('student-eval-done').classList.remove('hidden');
}

async function submitPHEval() {
  var vals = ['ph-r-curr','ph-r-assess','ph-r-mentor','ph-r-collab'].map(getRowVal);
  if (vals.some(v=>v===0)) { alert('Please rate all criteria.'); return; }
  if (!_activePeriod) { alert('No active evaluation period.'); return; }

  var teacherId = document.getElementById('ph-teacher-select').value;

  var dupSnap = await getDocs(query(
    collection(db,'evaluations'),
    where('periodId','==',_activePeriod.id),
    where('teacherId','==',teacherId),
    where('raterId','==',currentUser.uid)
  ));
  if (!dupSnap.empty) { alert('You have already evaluated this teacher.'); return; }

  await addDoc(collection(db,'evaluations'), {
    periodId:  _activePeriod.id,
    teacherId,
    raterId:   currentUser.uid,
    raterRole: 'program_head',
    scores: {
      curriculum:    vals[0],
      assessment:    vals[1],
      mentoring:     vals[2],
      collaboration: vals[3],
    },
    comments:    document.getElementById('ph-comments').value || '',
    submittedAt: serverTimestamp(),
  });

  await writeAuditLog('Submitted program head evaluation', { teacherId });

  document.getElementById('ph-eval-done').classList.remove('hidden');
  document.getElementById('ph-form').style.opacity = '.5';
  document.getElementById('ph-form').style.pointerEvents = 'none';
}

async function submitDeanEval() {
  var vals = ['dean-r-attend','dean-r-commit','dean-r-quality','dean-r-comply'].map(getRowVal);
  if (vals.some(v=>v===0)) { alert('Please rate all criteria.'); return; }
  if (!_activePeriod) { alert('No active evaluation period.'); return; }

  var teacherId = document.getElementById('dean-teacher-select').value;

  await addDoc(collection(db,'evaluations'), {
    periodId:  _activePeriod.id,
    teacherId,
    raterId:   currentUser.uid,
    raterRole: 'dean',
    scores: {
      attendance:  vals[0],
      commitment:  vals[1],
      quality:     vals[2],
      compliance:  vals[3],
    },
    comments:    document.getElementById('dean-comments').value || '',
    submittedAt: serverTimestamp(),
  });

  await writeAuditLog('Submitted dean evaluation', { teacherId });
  document.getElementById('dean-eval-done').classList.remove('hidden');
}

// ─── 8. COMPOSITE SCORE CALCULATOR ───────────────────────────────
async function calcComposite(teacherId, periodId) {
  var snap = await getDocs(query(
    collection(db,'evaluations'),
    where('teacherId','==',teacherId),
    where('periodId','==',periodId)
  ));
  var studentScores=[], phScores=[], deanScores=[];

  snap.docs.forEach(function(d) {
    var e = d.data();
    if (e.raterRole==='student') {
      var s = e.scores;
      studentScores.push((s.clarity+s.engagement+s.fairness+s.feedback+s.responsiveness)/5);
    }
    if (e.raterRole==='program_head') {
      var s = e.scores;
      phScores.push((s.curriculum+s.assessment+s.mentoring+s.collaboration)/4);
    }
    if (e.raterRole==='dean') {
      var s = e.scores;
      deanScores.push((s.attendance+s.commitment+s.quality+s.compliance)/4);
    }
  });

  var avg = arr => arr.length ? arr.reduce((a,b)=>a+b,0)/arr.length : 0;
  var sAvg = avg(studentScores);
  var pAvg = avg(phScores);
  var dAvg = avg(deanScores);
  return {
    composite:    parseFloat((sAvg*0.5 + pAvg*0.3 + dAvg*0.2).toFixed(2)),
    studentAvg:   parseFloat(sAvg.toFixed(2)),
    phAvg:        parseFloat(pAvg.toFixed(2)),
    deanAvg:      parseFloat(dAvg.toFixed(2)),
    studentCount: studentScores.length,
    phCount:      phScores.length,
    deanCount:    deanScores.length,
  };
}

// ─── 9. ADMIN DASHBOARD ───────────────────────────────────────────
async function buildAdminDashboard() {
  var teacherSnap = await getDocs(query(collection(db,'teachers'),where('isActive','==',true)));
  var evalSnap    = await getDocs(collection(db,'evaluations'));

  document.getElementById('a-total').textContent       = evalSnap.size;
  document.getElementById('a-student-count').textContent =
    evalSnap.docs.filter(d=>d.data().raterRole==='student').length;

  await buildAdminTop();
}

async function buildAdminTop() {
  var teacherSnap = await getDocs(query(collection(db,'teachers'),where('isActive','==',true)));
  var list = document.getElementById('admin-top-list'); list.innerHTML = '';

  var rows = [];
  for (var tDoc of teacherSnap.docs) {
    var t = { id: tDoc.id, ...tDoc.data() };
    var scores = _activePeriod ? await calcComposite(t.id, _activePeriod.id) : { composite:0, studentCount:0 };
    rows.push({ ...t, ...scores });
  }
  rows.sort((a,b)=>b.composite-a.composite);
  rows.forEach(t => buildTeacherRow(t, list));
}

async function buildTeacherTable() {
  var snap = await getDocs(collection(db,'teachers'));
  var tbody = document.getElementById('teacher-table'); tbody.innerHTML = '';
  for (var tDoc of snap.docs) {
    var t = { id:tDoc.id, ...tDoc.data() };
    var scores = _activePeriod ? await calcComposite(t.id, _activePeriod.id) : { composite:0 };
    var c = scores.composite;
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td style="font-weight:500">'+t.fullName+'</td>'
      +'<td><span class="prog-tag">'+progTag(t.programs)+'</span></td>'
      +'<td><span style="font-weight:500;color:'+scoreColor(c)+'">'+c+'</span></td>'
      +'<td>'+scores.studentCount+'</td>'
      +'<td><span class="badge badge-success">Active</span></td>';
    tbody.appendChild(tr);
  }
}

async function buildAuditLog() {
  var snap = await getDocs(query(
    collection(db,'auditLogs'),
    orderBy('createdAt','desc'),
    limit(50)
  ));
  var list = document.getElementById('audit-log-list'); list.innerHTML = '';
  var roleColors = { student:'#534AB7', program_head:'#0F6E56', proghead:'#0F6E56', dean:'#BA7517', admin:'#185FA5' };

  snap.docs.forEach(function(d) {
    var e = d.data();
    var div = document.createElement('div'); div.className = 'audit-row';
    var ts = e.createdAt?.toDate ? e.createdAt.toDate().toLocaleString() : 'just now';
    div.innerHTML =
      '<div class="audit-dot" style="background:'+(roleColors[e.role]||'#888')+'"></div>'
      +'<div style="flex:1"><div>'+e.action+'</div>'
      +'<div style="color:#888;margin-top:1px;font-family:monospace">'+e.userCode+'</div>'
      +'<div style="color:#bbb">'+e.role+' · '+ts+'</div></div>';
    list.appendChild(div);
  });
}

function buildTeacherRow(t, container) {
  var c    = t.composite || 0;
  var div  = document.createElement('div'); div.className = 'teacher-row';
  var init = (t.fullName||'').split(' ').filter(w=>/^[A-Z]/.test(w)).slice(0,2).map(w=>w[0]).join('');
  div.innerHTML =
    '<div class="avatar" style="background:#EEEDFE;color:#3C3489">'+init+'</div>'
    +'<div class="score-bar-wrap"><div style="font-size:13px;font-weight:500">'+(t.fullName||t.name||'')+'</div>'
    +'<div style="font-size:11px;color:#888;margin-bottom:3px"><span class="prog-tag">'+progTag(t.programs||[])+'</span> · '+(t.studentCount||0)+' student evaluations</div>'
    +'<div class="score-bar-bg"><div class="score-bar-fill" style="width:'+(c/5*100)+'%;background:'+scoreColor(c)+'"></div></div>'
    +'</div><div class="score-num" style="color:'+scoreColor(c)+'">'+c+'</div>';
  container.appendChild(div);
}

// ─── 10. TABS (unchanged logic, just need async audit log) ────────
function phTab(id, el) {
  document.querySelectorAll('#screen-proghead .tab').forEach(t=>t.classList.remove('active')); el.classList.add('active');
  document.getElementById('ph-eval').classList.toggle('hidden', id!=='eval');
  document.getElementById('ph-reports').classList.toggle('hidden', id!=='reports');
  if (id==='reports') buildPHReports();
}
function deanTab(id, el) {
  document.querySelectorAll('#screen-dean .tab').forEach(t=>t.classList.remove('active')); el.classList.add('active');
  document.getElementById('dean-eval').classList.toggle('hidden', id!=='eval');
  document.getElementById('dean-overview').classList.toggle('hidden', id!=='overview');
  if (id==='overview') buildDeanOverview();
}

async function buildPHReports() {
  var l = document.getElementById('ph-teacher-list'); l.innerHTML = '';
  var snap = await getDocs(query(collection(db,'teachers'),where('isActive','==',true)));
  for (var tDoc of snap.docs) {
    var t = { id:tDoc.id, ...tDoc.data() };
    var s = _activePeriod ? await calcComposite(t.id, _activePeriod.id) : {};
    var div = document.createElement('div'); div.className='teacher-row';
    div.innerHTML = '<div style="flex:1"><div style="font-size:13px;font-weight:500">'
      +t.fullName+' <span class="prog-tag">'+progTag(t.programs)+'</span></div>'
      +'<div style="font-size:11px;color:#888">PH: <strong>'+(s.phAvg||'—')+'</strong> · Student: '+(s.studentAvg||'—')+' · Dean: '+(s.deanAvg||'—')+' · Composite: <span style="color:'+scoreColor(s.composite||0)+';font-weight:500">'+(s.composite||'—')+'</span></div></div>';
    l.appendChild(div);
  }
}

async function buildDeanOverview() {
  var l = document.getElementById('dean-teacher-list'); l.innerHTML = '';
  var snap = await getDocs(query(collection(db,'teachers'),where('isActive','==',true)));
  for (var tDoc of snap.docs) {
    var t = { id:tDoc.id, ...tDoc.data() };
    var s = _activePeriod ? await calcComposite(t.id, _activePeriod.id) : { composite:0, studentCount:0 };
    buildTeacherRow({ ...t, ...s }, l);
  }
}

// ─── 11. ADMIN ACTIONS ────────────────────────────────────────────
async function addTeacher() {
  var n = document.getElementById('new-teacher-name').value.trim();
  var p = document.getElementById('new-teacher-program').value;
  if (!n) { alert('Enter teacher name.'); return; }
  if (!p) { alert('Select a program.'); return; }

  await addDoc(collection(db,'teachers'), {
    fullName: n,
    programs: p==='ALL' ? ['ALL'] : [p],
    isActive: true,
    createdAt: serverTimestamp(),
  });
  document.getElementById('new-teacher-name').value = '';
  document.getElementById('new-teacher-program').value = '';
  await buildTeacherTable();
  await writeAuditLog('Added teacher: '+n, { programs: [p] });
}

function adminTab(id, el) {
  document.querySelectorAll('.pill').forEach(p=>p.classList.remove('active')); el.classList.add('active');
  ['dashboard','teachers','audit','export','reminders'].forEach(function(t) {
    var el2 = document.getElementById('admin-'+t); if (el2) el2.classList.toggle('hidden', t!==id);
  });
  if (id==='audit')    buildAuditLog();
  if (id==='teachers') buildTeacherTable();
}

// ─── 12. EXPORT ───────────────────────────────────────────────────
async function exportCSV() {
  var snap  = await getDocs(query(collection(db,'teachers'),where('isActive','==',true)));
  var rows  = [['Teacher','Programs','Student Avg (50%)','PH Avg (30%)','Dean Avg (20%)','Composite','Total Evals']];

  for (var tDoc of snap.docs) {
    var t = tDoc.data();
    var s = _activePeriod ? await calcComposite(tDoc.id, _activePeriod.id) : {};
    rows.push([
      '"'+t.fullName+'"', '"'+progTag(t.programs)+'"',
      s.studentAvg||'', s.phAvg||'', s.deanAvg||'', s.composite||'',
      (s.studentCount||0)+(s.phCount||0)+(s.deanCount||0),
    ]);
  }

  var csv = rows.map(r=>r.join(',')).join('\n');
  downloadFile('evalpro_scores.csv','data:text/csv;charset=utf-8,'+encodeURIComponent(csv));
  showExportMsg('CSV exported: evalpro_scores.csv');
  await writeAuditLog('Exported composite scores CSV');
}

async function exportAuditCSV() {
  var snap = await getDocs(query(collection(db,'auditLogs'),orderBy('createdAt','desc'),limit(500)));
  var rows = [['Time','Role','User Code','Action']];
  snap.docs.forEach(function(d) {
    var e = d.data();
    var ts = e.createdAt?.toDate ? e.createdAt.toDate().toLocaleString() : '';
    rows.push(['"'+ts+'"','"'+(e.role||'')+'"','"'+(e.userCode||'')+'"','"'+(e.action||'')+'"']);
  });
  downloadFile('audit_log.csv','data:text/csv;charset=utf-8,'+encodeURIComponent(rows.map(r=>r.join(',')).join('\n')));
  showExportMsg('Audit log exported: audit_log.csv');
}

function exportPDF() { showExportMsg('PDF export requires a Cloud Function. See README for setup.'); }
function showExportMsg(msg) { var el=document.getElementById('export-msg'); el.className='alert alert-success'; el.textContent=msg; el.classList.remove('hidden'); }
function downloadFile(fn, d) { var a=document.createElement('a'); a.href=d; a.download=fn; a.click(); }

// ─── 13. REMINDERS (triggers Cloud Function) ─────────────────────
async function sendReminder(group) {
  var log = document.getElementById('reminder-log');
  log.style.color = '#3B6D11';

  try {
    // Calls your deployed Cloud Function (set up in Step 5)
    var res = await fetch('https://YOUR_REGION-YOUR_PROJECT.cloudfunctions.net/sendReminders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group, periodId: _activePeriod?.id }),
    });
    var data = await res.json();
    log.textContent = (log.textContent==='No reminders sent this session.'?'':log.textContent+'\n')
      + now() + ' — ' + (data.message || 'Reminders sent to '+group);
    await writeAuditLog('Sent manual reminders to '+group);
  } catch(err) {
    log.style.color = '#A32D2D';
    log.textContent = 'Failed to send reminders: '+err.message;
  }
}

// ─── 14. MISC ─────────────────────────────────────────────────────
function clearStudentForm() {
  document.querySelectorAll('#student-form .rating-btn').forEach(b=>b.classList.remove('sel'));
  document.getElementById('student-comments').value = '';
}
