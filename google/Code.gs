/**
 * 우리 출석부 — 구글 시트 + Apps Script 웹앱 서버 코드
 *
 * 시트 구성 (setup()이 만들어 줍니다)
 *   명단      ID | 팀 | 부서 | 이름 | 역할 | 순서
 *   설정      항목 | 값 | 설명   (관리자PIN, 팀원A점수, 팀장A감점, B점수, 개근배수, 당첨제외개월)
 *   추첨기록  추첨 시각 | 월 | 당첨자 | 전체 응모권 | 참가자 수 | 당첨자ID | 개근자 수
 *   팀PIN     팀 | PIN
 *   팀        팀 | 별칭   (명단 표 보기에서 팀 이름 아래에 보이는 이름. 예: 1팀 | 기획팀)
 *   휴일      날짜(yyyy-MM-dd) | 메모
 *   출석_yyyy-MM   ID | 팀 | 이름 | 평일 날짜 칸들 (값: P, M, PW, MW, W)
 *
 * 권한 — 설정 시트의 PIN사용 값으로 정합니다.
 *   PIN사용 = 아니오 (기본): 시트 주인 계정으로 연 사람만 PIN 없이 관리자. 배포 액세스는 ‘나만’.
 *   PIN사용 = 예:
 *     PIN 없음  → 보기만
 *     팀 PIN    → 자기 팀 출석 체크
 *     관리자 PIN → 전부 (명단, 배점, 휴일, 엑셀 가져오기, 팀 PIN 관리)
 */

const SHEET = { members: '명단', settings: '설정', pins: '팀PIN', holidays: '휴일' };
const TZ = 'Asia/Seoul';
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const DEFAULT_POINTS = { aMember: 3, aLeader: -5, b: 1 };
const DEFAULT_DRAW = { perfectMul: 1, excludeMonths: 1 };
const DRAW_SHEET = '추첨기록';
const TEAM_SHEET = '팀';
const TEAM_HEADER = ['팀', '별칭'];
const DRAW_HEADER = ['추첨 시각', '월', '당첨자', '전체 응모권', '참가자 수', '당첨자ID', '개근자 수'];

// ---------------------------------------------------------------- 웹앱 진입

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('우리 출석부')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('출석부')
    .addItem('처음 설정하기', 'setup')
    .addItem('PIN 없는 팀에 PIN 만들기', 'menuMakePins')
    .addToUi();
}

// ---------------------------------------------------------------- 처음 설정

function setup() {
  const ss = SpreadsheetApp.getActive();
  ensureSheet_(SHEET.members, ['ID', '팀', '부서', '이름', '역할', '순서']);
  const st = ensureSheet_(SHEET.settings, ['항목', '값', '설명']);
  const pins = ensureSheet_(SHEET.pins, ['팀', 'PIN']);
  pins.getRange('B:B').setNumberFormat('@');
  ensureSheet_(TEAM_SHEET, TEAM_HEADER);
  const hol = ensureSheet_(SHEET.holidays, ['날짜', '메모']);
  hol.getRange('A:A').setNumberFormat('@');
  st.getRange('B2:B5').setNumberFormat('@');

  const s = getSettings_();
  if (!s['관리자PIN']) setSetting_('관리자PIN', randomPin_([]), '관리자 PIN. 바꾸려면 숫자를 직접 고치세요.');
  if (s['팀원A점수'] === undefined || s['팀원A점수'] === '') setSetting_('팀원A점수', DEFAULT_POINTS.aMember, '팀원이 평일에 P 또는 M을 한 날 하루 점수');
  if (s['팀장A감점'] === undefined || s['팀장A감점'] === '') setSetting_('팀장A감점', DEFAULT_POINTS.aLeader, '팀장이 평일에 P, M 둘 다 안 한 날 하루 점수');
  if (s['B점수'] === undefined || s['B점수'] === '') setSetting_('B점수', DEFAULT_POINTS.b, '수요일 W를 한 사람 1회 점수 (팀장 포함)');
  if (s['시작일'] === undefined) setSetting_('시작일', '', '이 날짜 전은 점수에서 뺍니다. 예: 2026-11-12. 비우면 처음부터 계산.');
  if (s['개근배수'] === undefined || s['개근배수'] === '') setSetting_('개근배수', DEFAULT_DRAW.perfectMul, '점수 인정일에 하루도 빠짐없이 M을 한 사람(M개근)의 응모권 배수. P가 섞인 개근은 배수 없음. 1이면 가중치 없음.');
  if (s['당첨제외개월'] === undefined || s['당첨제외개월'] === '') setSetting_('당첨제외개월', DEFAULT_DRAW.excludeMonths, '최근 몇 달의 당첨자를 추첨에서 뺄지. 1이면 직전 달만, 0이면 빼지 않음.');
  if (s['PIN사용'] === undefined || s['PIN사용'] === '') setSetting_('PIN사용', '아니오', '아니오: 시트 주인만 PIN 없이 관리자로 씀(배포 액세스 ‘나만’). 예: 팀장은 팀 PIN, 관리자는 관리자 PIN으로 씀(배포 액세스 ‘모든 사용자’).');

  // 빈 기본 시트 정리
  ['Sheet1', '시트1'].forEach(function (n) {
    const sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });

  const adminPin = getSettings_()['관리자PIN'];
  const msg = pinMode_()
    ? '설정을 마쳤어요. 관리자 PIN: ' + adminPin + '\n(설정 시트에서 언제든 확인하고 바꿀 수 있어요.)'
    : '설정을 마쳤어요. 지금은 PIN 없이 이 구글 계정으로만 관리자로 쓰는 설정이에요.\n배포할 때 액세스를 ‘나만’으로 고르세요.';
  // alert는 확인을 누를 때까지 실행이 멈추므로, 기다리지 않는 toast와 로그로 알립니다.
  Logger.log(msg);
  try { ss.toast(msg, '출석부', 15); } catch (e) {}
}

function menuMakePins() {
  withLock_(function () { makePins_(null); });
  try { SpreadsheetApp.getActive().toast('팀PIN 시트를 확인하세요. 팀장에게 앱 링크와 자기 팀 PIN을 알려주면 됩니다.', '출석부', 15); } catch (e) {}
}

// ---------------------------------------------------------------- 읽기 (누구나)

function getState(ym) {
  checkYm_(ym);
  const members = readMembers_().map(function (m) {
    return { id: m.id, team: m.team, dept: m.dept, name: m.name, role: m.role, order: m.order };
  });
  const pinMode = pinMode_();
  const settings = getSettings_();
  const drawCfg = drawCfg_(settings);
  return {
    members: members,
    att: readMonth_(ym),
    points: points_(settings),
    startDate: dateKey_(settings['시작일'] || ''),
    holidays: readHolidays_(),
    pinMode: pinMode,
    owner: pinMode ? false : isOwner_(),
    drawCfg: drawCfg,
    draws: readDraws_(ym),
    pastWinners: pastWinners_(ym, drawCfg.excludeMonths),
    teamAlias: readTeamAlias_(),
  };
}

function checkPin(pin) {
  return auth_(pin);
}

// ---------------------------------------------------------------- 출석 체크 (팀장·관리자)

function setCheck(pin, ym, id, dd, value) {
  const who = auth_(pin);
  checkYm_(ym);
  const day = Number(dd);
  if (!(day >= 1 && day <= daysIn_(ym))) throw new Error('날짜가 올바르지 않아요.');
  value = String(value || '').toUpperCase();
  if (!/^(P|M)?W?$/.test(value)) throw new Error('P와 M은 하루에 하나만 체크할 수 있어요.');
  const w = weekday_(ym, day);
  if (w < 1 || w > 5) throw new Error('주말은 체크할 수 없어요.');
  if (w !== 3 && value.indexOf('W') >= 0) throw new Error('W는 수요일에만 체크해요.');
  if (isFuture_(ym, day)) throw new Error('아직 오지 않은 날이에요.');

  return withLock_(function () {
    const m = readMembers_().filter(function (x) { return x.id === id; })[0];
    if (!m) throw new Error('명단에 없는 사람이에요. 새로고침해 주세요.');
    if (who.role === 'leader' && m.team !== who.team) throw new Error('자기 팀만 체크할 수 있어요.');
    const sh = monthSheet_(ym, true);
    writeCell_(sh, m, day, value);
    return true;
  });
}

// ---------------------------------------------------------------- 관리자 기능

function saveMember(pin, m) {
  requireAdmin_(pin);
  const body = cleanMember_(m);
  return withLock_(function () {
    const sh = sheet_(SHEET.members);
    if (m && m.id) {
      const cur = readMembers_().filter(function (x) { return x.id === m.id; })[0];
      if (!cur) throw new Error('명단에서 그 사람을 찾지 못했어요. 새로고침해 주세요.');
      sh.getRange(cur.row, 1, 1, 6).setValues([[cur.id, body.team, body.dept, body.name, roleText_(body.role), cur.order || Date.now()]]);
      return cur.id;
    }
    const id = newId_();
    sh.appendRow([id, body.team, body.dept, body.name, roleText_(body.role), Date.now()]);
    return id;
  });
}

function deleteMember(pin, id) {
  requireAdmin_(pin);
  return withLock_(function () {
    const cur = readMembers_().filter(function (x) { return x.id === id; })[0];
    if (cur) sheet_(SHEET.members).deleteRow(cur.row);
    return true;
  });
}

function bulkAdd(pin, list) {
  requireAdmin_(pin);
  if (!Array.isArray(list) || !list.length) throw new Error('추가할 사람이 없어요.');
  return withLock_(function () {
    const base = Date.now();
    const rows = list.map(function (m, i) {
      const b = cleanMember_(m);
      return [newId_(), b.team, b.dept, b.name, roleText_(b.role), base + i];
    });
    const sh = sheet_(SHEET.members);
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, 6).setValues(rows);
    return rows.length;
  });
}

function savePoints(pin, pts) {
  requireAdmin_(pin);
  const num = function (v, d) { v = Number(v); return isFinite(v) ? v : d; };
  return withLock_(function () {
    setSetting_('팀원A점수', num(pts && pts.aMember, DEFAULT_POINTS.aMember));
    setSetting_('팀장A감점', num(pts && pts.aLeader, DEFAULT_POINTS.aLeader));
    setSetting_('B점수', num(pts && pts.b, DEFAULT_POINTS.b));
    if (pts && pts.startDate !== undefined) {
      const sd = String(pts.startDate || '').trim();
      if (sd && !dateKey_(sd)) throw new Error('시작일은 2026-11-12처럼 적어주세요.');
      setSetting_('시작일', dateKey_(sd), '이 날짜 전은 점수에서 뺍니다. 예: 2026-11-12. 비우면 처음부터 계산.');
    }
    const s = getSettings_();
    return { points: points_(s), startDate: dateKey_(s['시작일'] || '') };
  });
}

/** 팀 별칭 저장. map = { '1팀': '기획팀', ... }. 빈 별칭은 지웁니다. */
function saveTeamAlias(pin, map) {
  requireAdmin_(pin);
  return withLock_(function () {
    const cur = readTeamAlias_();
    Object.keys(map || {}).forEach(function (t) {
      const team = String(t).trim().slice(0, 40);
      const alias = String(map[t] == null ? '' : map[t]).trim().slice(0, 40);
      if (!team) return;
      if (alias) cur[team] = alias; else delete cur[team];
    });
    const sh = ensureSheet_(TEAM_SHEET, TEAM_HEADER);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).clearContent();
    const rows = Object.keys(cur).map(function (t) { return [t, cur[t]]; });
    if (rows.length) sh.getRange(2, 1, rows.length, 2).setNumberFormat('@').setValues(rows);
    return cur;
  });
}

function toggleHoliday(pin, ym, dd) {
  requireAdmin_(pin);
  checkYm_(ym);
  const key = ym + '-' + pad_(Number(dd));
  return withLock_(function () {
    const sh = sheet_(SHEET.holidays);
    const vals = sh.getDataRange().getValues();
    for (let r = vals.length - 1; r >= 1; r--) {
      if (dateKey_(vals[r][0]) === key) { sh.deleteRow(r + 1); return readHolidays_(); }
    }
    sh.getRange(sh.getLastRow() + 1, 1, 1, 1).setNumberFormat('@').setValue(key);
    return readHolidays_();
  });
}

/**
 * 추첨 결과를 ‘추첨기록’ 시트에 한 줄 남기고, 그 달 기록 목록을 돌려줍니다.
 * winners: [{id, label: '이름 (팀)'}]
 */
function saveDraw(pin, ym, winners, totalTickets, people, perfectCount) {
  requireAdmin_(pin);
  checkYm_(ym);
  const list = (Array.isArray(winners) ? winners : []).map(function (w) {
    return { id: String((w && w.id) || '').slice(0, 20), label: String((w && w.label) || '').slice(0, 60) };
  });
  if (!list.length) throw new Error('당첨자가 없어요.');
  return withLock_(function () {
    const sh = drawSheet_(true);
    const row = [
      Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'), ym,
      list.map(function (w) { return w.label; }).join(', '),
      String(Number(totalTickets) || 0), String(Number(people) || 0),
      list.map(function (w) { return w.id; }).join(','),
      String(Number(perfectCount) || 0),
    ];
    // 날짜·월이 시트에서 날짜로 바뀌지 않게 글자 서식으로 씁니다.
    sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
    return readDraws_(ym);
  });
}

function getTeamPins(pin) {
  requireAdmin_(pin);
  return listPins_();
}

function makeTeamPins(pin, onlyTeam) {
  requireAdmin_(pin);
  return withLock_(function () { makePins_(onlyTeam || null); return listPins_(); });
}

/**
 * 엑셀에서 읽은 한 달 출석을 통째로 넣습니다.
 * people: [{team, dept, name, role, roleGiven, d: {'03': 'P', ...}}]
 * 엑셀에 있는 사람의 그 달 체크는 엑셀 내용으로 바뀌고, 없는 사람은 그대로 둡니다.
 */
function importMonth(pin, ym, people) {
  requireAdmin_(pin);
  checkYm_(ym);
  if (!Array.isArray(people) || !people.length) throw new Error('가져올 사람이 없어요.');
  return withLock_(function () {
    const msh = sheet_(SHEET.members);
    const members = readMembers_();
    const byKey = {};
    members.forEach(function (m) { byKey[m.team + '\u0000' + m.name] = m; });

    const newRows = [];
    const base = Date.now();
    const resolved = people.map(function (p, i) {
      const b = cleanMember_(p);
      const key = b.team + '\u0000' + b.name;
      let m = byKey[key];
      if (!m) {
        m = { id: newId_(), team: b.team, dept: b.dept, name: b.name, role: b.role, order: base + i };
        newRows.push([m.id, m.team, m.dept, m.name, roleText_(m.role), m.order]);
        byKey[key] = m;
      } else {
        const role = p.roleGiven ? b.role : m.role;
        const dept = b.dept || m.dept;
        if (role !== m.role || dept !== m.dept) {
          msh.getRange(m.row, 1, 1, 6).setValues([[m.id, m.team, dept, m.name, roleText_(role), m.order || base + i]]);
        }
      }
      return { m: m, d: p.d || {} };
    });
    if (newRows.length) msh.getRange(msh.getLastRow() + 1, 1, newRows.length, 6).setValues(newRows);

    const sh = monthSheet_(ym, true);
    const vals = sh.getDataRange().getValues();
    const header = vals[0].map(String);
    const dayOfCol = header.map(function (h, c) { return c >= 3 ? parseDayHeader_(h) : null; });
    const rowOf = {};
    for (let r = 1; r < vals.length; r++) rowOf[String(vals[r][0])] = r;

    resolved.forEach(function (x) {
      let r = rowOf[x.m.id];
      if (r === undefined) {
        r = vals.length;
        vals.push(header.map(function () { return ''; }));
        rowOf[x.m.id] = r;
      }
      vals[r][0] = x.m.id; vals[r][1] = x.m.team; vals[r][2] = x.m.name;
      for (let c = 3; c < header.length; c++) {
        const day = dayOfCol[c];
        if (!day) continue;
        vals[r][c] = normalize_(x.d[pad_(day)] || '', weekday_(ym, day) === 3);
      }
    });
    sh.getRange(1, 1, vals.length, header.length).setValues(vals);
    return { added: newRows.length, count: resolved.length };
  });
}

// ---------------------------------------------------------------- 내부: 인증

/** 설정 시트의 PIN사용이 ‘예’일 때만 PIN 방식. 값이 아예 없으면 안전하게 PIN 방식으로 봅니다. */
function pinMode_() {
  const v = getSettings_()['PIN사용'];
  if (v === undefined || v === '') return true;
  return /^(예|네|yes|y|true|사용|o)$/i.test(String(v).trim());
}

/** 지금 앱을 연 사람이 시트(스크립트) 주인인지. ‘나만’ 배포에서는 항상 주인입니다. */
function isOwner_() {
  try {
    const active = Session.getActiveUser().getEmail();
    const owner = Session.getEffectiveUser().getEmail();
    return !!active && active === owner;
  } catch (e) {
    return false;
  }
}

function auth_(pin) {
  if (!pinMode_()) {
    if (isOwner_()) return { role: 'admin', team: null };
    throw new Error('PIN 없이 쓰는 설정이라 시트 주인 계정으로만 고칠 수 있어요. 배포 액세스가 ‘나만’인지 확인해 주세요.');
  }
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('pinfails') || 0);
  if (fails >= 20) throw new Error('PIN이 여러 번 틀려서 잠시 막혔어요. 10분 뒤에 다시 해주세요.');
  pin = String(pin || '').trim();
  if (!pin) throw new Error('PIN을 넣어주세요.');
  const admin = String(getSettings_()['관리자PIN'] || '').trim();
  if (admin && pin === admin) return { role: 'admin', team: null };
  const vals = sheet_(SHEET.pins).getDataRange().getDisplayValues();
  for (let r = 1; r < vals.length; r++) {
    if (String(vals[r][1]).trim() === pin && String(vals[r][0]).trim()) {
      return { role: 'leader', team: String(vals[r][0]).trim() };
    }
  }
  cache.put('pinfails', String(fails + 1), 600);
  throw new Error('PIN이 맞지 않아요.');
}

function requireAdmin_(pin) {
  const who = auth_(pin);
  if (who.role !== 'admin') throw new Error('관리자만 할 수 있어요.');
  return who;
}

function makePins_(onlyTeam) {
  const sh = sheet_(SHEET.pins);
  const vals = sh.getDataRange().getDisplayValues();
  const rowOf = {};
  const used = [String(getSettings_()['관리자PIN'] || '')];
  for (let r = 1; r < vals.length; r++) {
    const t = String(vals[r][0]).trim();
    if (t) rowOf[t] = r + 1;
    if (vals[r][1]) used.push(String(vals[r][1]).trim());
  }
  const teams = uniq_(readMembers_().map(function (m) { return m.team; }));
  if (onlyTeam && teams.indexOf(onlyTeam) < 0) teams.push(onlyTeam);
  teams.forEach(function (t) {
    const row = rowOf[t];
    const has = row && String(sh.getRange(row, 2).getDisplayValue()).trim();
    if (onlyTeam ? t !== onlyTeam : has) return;
    const p = randomPin_(used);
    used.push(p);
    if (row) sh.getRange(row, 2).setNumberFormat('@').setValue(p);
    else { sh.appendRow([t, '']); sh.getRange(sh.getLastRow(), 2).setNumberFormat('@').setValue(p); }
  });
}

function listPins_() {
  const vals = sheet_(SHEET.pins).getDataRange().getDisplayValues();
  const map = {};
  for (let r = 1; r < vals.length; r++) {
    const t = String(vals[r][0]).trim();
    if (t) map[t] = String(vals[r][1]).trim();
  }
  const teams = uniq_(readMembers_().map(function (m) { return m.team; }).concat(Object.keys(map)));
  return teams.map(function (t) { return { team: t, pin: map[t] || '' }; });
}

function randomPin_(used) {
  for (let i = 0; i < 1000; i++) {
    const p = String(Math.floor(100000 + Math.random() * 900000));
    if (used.indexOf(p) < 0) return p;
  }
  throw new Error('PIN을 만들지 못했어요.');
}

// ---------------------------------------------------------------- 내부: 시트 읽고 쓰기

function readMembers_() {
  const sh = sheet_(SHEET.members);
  const vals = sh.getDataRange().getValues();
  const out = [];
  const fill = [];
  for (let r = 1; r < vals.length; r++) {
    const team = String(vals[r][1] || '').trim();
    const name = String(vals[r][3] || '').trim();
    if (!team || !name) continue;
    let id = String(vals[r][0] || '').trim();
    if (!id) { id = newId_(); fill.push([r + 1, id]); }
    out.push({
      id: id, team: team, dept: String(vals[r][2] || '').trim(), name: name,
      role: /장|leader/i.test(String(vals[r][4] || '')) ? 'leader' : 'member',
      order: Number(vals[r][5]) || r, row: r + 1,
    });
  }
  // 시트에 직접 붙여넣어 ID가 비어 있는 줄에 ID를 채웁니다.
  fill.forEach(function (f) { sh.getRange(f[0], 1).setValue(f[1]); });
  return out;
}

function readMonth_(ym) {
  const sh = monthSheet_(ym, false);
  const att = {};
  if (!sh) return att;
  const vals = sh.getDataRange().getDisplayValues();
  const header = vals[0] || [];
  const dayOfCol = header.map(function (h, c) { return c >= 3 ? parseDayHeader_(h) : null; });
  for (let r = 1; r < vals.length; r++) {
    const id = String(vals[r][0] || '').trim();
    if (!id) continue;
    for (let c = 3; c < header.length; c++) {
      const day = dayOfCol[c];
      if (!day) continue;
      const v = normalize_(vals[r][c], weekday_(ym, day) === 3);
      if (v) { (att[id] = att[id] || {})[pad_(day)] = v; }
    }
  }
  return att;
}

function readHolidays_() {
  const vals = sheet_(SHEET.holidays).getDataRange().getValues();
  const out = [];
  for (let r = 1; r < vals.length; r++) {
    const k = dateKey_(vals[r][0]);
    if (k) out.push(k);
  }
  return out;
}

function monthSheet_(ym, create) {
  const ss = SpreadsheetApp.getActive();
  const name = '출석_' + ym;
  let sh = ss.getSheetByName(name);
  if (!sh && create) {
    sh = ss.insertSheet(name);
    const days = [];
    for (let d = 1; d <= daysIn_(ym); d++) { const w = weekday_(ym, d); if (w >= 1 && w <= 5) days.push(d); }
    const m = Number(ym.slice(5));
    const header = ['ID', '팀', '이름'].concat(days.map(function (d) { return m + '/' + d + '(' + WD[weekday_(ym, d)] + ')'; }));
    sh.getRange(1, 1, 1, header.length).setNumberFormat('@').setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.setFrozenColumns(3);
    sh.hideColumns(1);
  }
  return sh;
}

function writeCell_(sh, m, day, value) {
  const last = sh.getLastRow();
  const ids = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  let row = ids.indexOf(m.id);
  if (row < 0) { row = last + 1; sh.getRange(row, 1, 1, 3).setValues([[m.id, m.team, m.name]]); }
  else row = row + 2;
  const header = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  let col = -1;
  for (let c = 3; c < header.length; c++) if (parseDayHeader_(header[c]) === day) { col = c; break; }
  if (col < 0) throw new Error('출석 시트에 그 날짜 칸이 없어요.');
  sh.getRange(row, col + 1).setValue(value);
}

function getSettings_() {
  const vals = sheet_(SHEET.settings).getDataRange().getDisplayValues();
  const s = {};
  for (let r = 1; r < vals.length; r++) { const k = String(vals[r][0]).trim(); if (k) s[k] = String(vals[r][1]).trim(); }
  return s;
}

function setSetting_(key, val, note) {
  const sh = sheet_(SHEET.settings);
  const vals = sh.getDataRange().getValues();
  for (let r = 1; r < vals.length; r++) {
    if (String(vals[r][0]).trim() === key) { sh.getRange(r + 1, 2).setNumberFormat('@').setValue(String(val)); return; }
  }
  sh.appendRow([key, '', note || '']);
  sh.getRange(sh.getLastRow(), 2).setNumberFormat('@').setValue(String(val));
}

function points_(s) {
  const num = function (v, d) {
    if (v === undefined || v === '') return d;
    v = Number(v);
    return isFinite(v) ? v : d;
  };
  return {
    aMember: num(s['팀원A점수'], DEFAULT_POINTS.aMember),
    aLeader: num(s['팀장A감점'], DEFAULT_POINTS.aLeader),
    b: num(s['B점수'], DEFAULT_POINTS.b),
  };
}

function drawCfg_(s) {
  let mul = Number(s['개근배수']);
  if (s['개근배수'] === undefined || s['개근배수'] === '' || !isFinite(mul) || mul < 1) mul = DEFAULT_DRAW.perfectMul;
  let ex = Number(s['당첨제외개월']);
  if (s['당첨제외개월'] === undefined || s['당첨제외개월'] === '' || !isFinite(ex) || ex < 0) ex = DEFAULT_DRAW.excludeMonths;
  return { perfectMul: mul, excludeMonths: Math.min(24, Math.floor(ex)) };
}

// ---------------------------------------------------------------- 내부: 팀 별칭

/** 팀 시트 → { 팀: 별칭 }. 시트가 없으면 빈 값. */
function readTeamAlias_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(TEAM_SHEET);
  const out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues().forEach(function (v) {
    const t = String(v[0]).trim(), a = String(v[1]).trim();
    if (t && a) out[t] = a;
  });
  return out;
}

// ---------------------------------------------------------------- 내부: 추첨기록

/** 추첨기록 시트. 예전 5열짜리 시트면 새 열 제목을 붙입니다. */
function drawSheet_(create) {
  let sh = SpreadsheetApp.getActive().getSheetByName(DRAW_SHEET);
  if (!sh) {
    if (!create) return null;
    sh = ensureSheet_(DRAW_SHEET, DRAW_HEADER);
  }
  if (create && sh.getLastColumn() < DRAW_HEADER.length) {
    sh.getRange(1, 1, 1, DRAW_HEADER.length).setValues([DRAW_HEADER]).setFontWeight('bold');
  }
  return sh;
}

/** 추첨기록 전체를 시트 순서(오래된 것부터)대로 읽습니다. */
function readDrawRows_() {
  const sh = drawSheet_(false);
  if (!sh || sh.getLastRow() < 2) return [];
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, DRAW_HEADER.length).getValues();
  return vals.map(function (v) {
    const time = v[0] instanceof Date ? Utilities.formatDate(v[0], TZ, 'yyyy-MM-dd HH:mm:ss') : String(v[0] || '').trim();
    const ym = v[1] instanceof Date ? Utilities.formatDate(v[1], TZ, 'yyyy-MM') : String(v[1] || '').trim();
    const labels = String(v[2] || '').split(/\s*,\s*/).filter(String);
    const ids = String(v[5] || '').split(',').map(function (x) { return x.trim(); });
    return { time: time, ym: ym, labels: labels, ids: ids, tickets: Number(v[3]) || 0, people: Number(v[4]) || 0 };
  }).filter(function (r) { return /^\d{4}-\d{2}$/.test(r.ym) && r.labels.length; });
}

/** 그 달 추첨기록, 최근 것부터. */
function readDraws_(ym) {
  return readDrawRows_().filter(function (r) { return r.ym === ym; }).reverse().map(function (r) {
    return { time: r.time, winners: r.labels, tickets: r.tickets, people: r.people };
  });
}

/**
 * 직전 months개월의 당첨자. 한 달에 여러 번 뽑았으면 그 달 마지막 추첨만 봅니다.
 * 예전 기록에는 ID가 없어서 label(‘이름 (팀)’)로도 맞춥니다.
 */
function pastWinners_(ym, months) {
  if (!months) return [];
  const want = {};
  for (let k = 1; k <= months; k++) want[shiftYm_(ym, -k)] = true;
  const lastOf = {};
  readDrawRows_().forEach(function (r) { if (want[r.ym]) lastOf[r.ym] = r; });
  const out = [];
  Object.keys(lastOf).forEach(function (m) {
    const r = lastOf[m];
    r.labels.forEach(function (label, i) { out.push({ ym: m, id: r.ids[i] || '', label: label }); });
  });
  return out;
}

function shiftYm_(ym, k) {
  const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1 + k, 1);
  return d.getFullYear() + '-' + pad_(d.getMonth() + 1);
}

// ---------------------------------------------------------------- 내부: 도우미

function sheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('‘' + name + '’ 시트가 없어요. 시트 메뉴 출석부 → 처음 설정하기를 먼저 실행해 주세요.');
  return sh;
}

function ensureSheet_(name, header) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function cleanMember_(m) {
  const team = String((m && m.team) || '').trim().slice(0, 40);
  const name = String((m && m.name) || '').trim().slice(0, 40);
  if (!team || !name) throw new Error('팀과 이름을 적어주세요.');
  return { team: team, dept: String((m && m.dept) || '').trim().slice(0, 40), name: name, role: m && m.role === 'leader' ? 'leader' : 'member' };
}

function normalize_(v, isWed) {
  const raw = String(v || '').toUpperCase();
  const hasP = raw.indexOf('P') >= 0, hasM = raw.indexOf('M') >= 0;
  let a = '';
  if (hasP && hasM) a = raw.indexOf('P') < raw.indexOf('M') ? 'P' : 'M';
  else if (hasP) a = 'P';
  else if (hasM) a = 'M';
  return a + (isWed && raw.indexOf('W') >= 0 ? 'W' : '');
}

function parseDayHeader_(h) {
  const m = /(\d{1,2})\s*\/\s*(\d{1,2})/.exec(String(h || ''));
  return m ? Number(m[2]) : null;
}

function dateKey_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  const s = String(v || '').trim();
  // 2026-11-12, 2026.11.12, 2026. 11. 12 (한국어 시트 날짜 표시) 모두 받습니다.
  const m = /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?$/.exec(s);
  return m ? m[1] + '-' + pad_(Number(m[2])) + '-' + pad_(Number(m[3])) : '';
}

function checkYm_(ym) { if (!/^\d{4}-\d{2}$/.test(String(ym))) throw new Error('월 형식이 올바르지 않아요.'); }
function daysIn_(ym) { return new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0).getDate(); }
function weekday_(ym, d) { return new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, d).getDay(); }
function isFuture_(ym, d) { return ym + '-' + pad_(d) > Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function pad_(n) { return (n < 10 ? '0' : '') + n; }
function newId_() { return 'm' + Utilities.getUuid().replace(/-/g, '').slice(0, 10); }
function roleText_(r) { return r === 'leader' ? '팀장' : '팀원'; }
function uniq_(a) { return a.filter(function (x, i) { return x && a.indexOf(x) === i; }).sort(function (x, y) { return x.localeCompare(y, 'ko'); }); }
