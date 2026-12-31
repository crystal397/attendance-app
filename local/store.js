/**
 * 출석부 — 이 기기 안의 저장소
 *
 * 예전 구글 버전의 Code.gs가 하던 일(읽기·쓰기·검사)을 폰 안에서 합니다.
 * 데이터는 이 기기의 IndexedDB에만 저장되고 밖으로 나가지 않습니다.
 *
 * 저장하는 모양 (db)
 *   members     [{id, team, dept, name, role: 'leader'|'member', pos: ''|'S'|'s'|'L'|'l', joined: 'yyyy-MM-dd'|'', order}]
 *               pos = 부서 직책(대문자와 소문자는 서로 다른 직책), joined = 가입일 (예전에 저장한 사람은 두 칸이 없을 수 있음 = 빈 값)
 *   att         { 'yyyy-MM': { 사람ID: { 'dd': 'P' | 'M' | 'PW' | 'MW' | 'W' } } }
 *   settings    {aMember, aLeader, b, startDate, perfectMul, excludeMonths}
 *   holidays    ['yyyy-MM-dd']
 *   draws       [{time, ym, labels, ids, tickets, people, perfect}]  오래된 것부터
 *   teamAlias   { 팀: 별칭 }
 *   fruits      [{id, leaderId, name, leader, bd, counts: { 'yyyy-MM': 횟수 }}]
 *   exceptions  [{id, name}]   명단에 없지만 🍇관리 회원으로 고를 수 있는 사람
 *   records     월별 기록(엑셀로 받는 월 합계)
 *               {items: [항목 이름], min: 순위에 넣을 최소 개월 수, weights: { 항목 이름: 비중 } (없으면 1),
 *                people: [{id, name, key(동명이인 구분 번호), memberId(명단 사람 | ''), ex: 순위에서 뺌}],
 *                months: { 'yyyy-MM': [[사람ID, 값, 값, …]] }}   줄 순서 = 엑셀 순서, 값 순서 = items 순서
 *   meetings    { 'yyyy-MM': { team | exec: {date, place, closing, extra: 결과에 붙는 전달사항, asked: 넘길지 물어봤음, items: [{id, text, memo, every: 매달, done, weekly: 수요일별로 적기, weeks: { 일: 내용 }, result: 정한 내용,
 *                 team: 임원진회의에 가져온 팀회의 안건 {id, text, ref: 팀회의에서 정한 내용, weeks: 가져올 때의 수요일 내용} | null}]} } }
 *   meta        {lastBackup, created}
 *
 * 백업 파일은 예전 구글 시트와 같은 탭 구성의 엑셀입니다(dbToSheets / sheetsToDb).
 * 그래서 구글 시트에서 ‘파일 → 다운로드 → Microsoft Excel’로 받은 파일도 그대로 불러올 수 있습니다.
 */
(function (root) {
  "use strict";

  const DEFAULT_POINTS = { aMember: 3, aLeader: -5, b: 1 };
  const DEFAULT_DRAW = { perfectMul: 1, excludeMonths: 1 };
  const WD = ["일", "월", "화", "수", "목", "금", "토"];
  const POSITIONS = ["S", "s", "L", "l"];
  const OLD_POSITIONS = { SGL: "S", LGL: "L" };   // 2026-12-15 버전에서 쓰던 이름
  const DRAW_HEADER = ["추첨 시각", "월", "당첨자", "전체 응모권", "참가자 수", "당첨자ID", "개근자 수"];
  const FRUIT_HEADER = ["ID", "회원ID", "이름", "회원", "시작일"];
  const SETTING_ROWS = [
    ["팀원A점수", "aMember", "팀원이 평일에 P 또는 M을 한 날 하루 점수"],
    ["팀장A감점", "aLeader", "팀장이 평일에 P, M 둘 다 안 한 날 하루 점수"],
    ["B점수", "b", "수요일 W를 한 사람 1회 점수 (팀장 포함)"],
    ["시작일", "startDate", "이 날짜 전은 점수에서 뺍니다. 비우면 처음부터 계산."],
    ["개근배수", "perfectMul", "M개근(점수 인정일 전부 M)인 사람의 응모권 배수. 1이면 가중치 없음."],
    ["당첨제외개월", "excludeMonths", "최근 몇 달의 당첨자를 추첨에서 뺄지. 0이면 빼지 않음."],
  ];

  // ---------------------------------------------------------------- 날짜·글자 도우미

  const pad = (n) => (n < 10 ? "0" : "") + n;
  function checkYm(ym) { if (!/^\d{4}-\d{2}$/.test(String(ym))) throw new Error("월 형식이 올바르지 않아요."); }
  function daysIn(ym) { return new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0).getDate(); }
  function weekday(ym, d) { return new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, d).getDay(); }
  function ymd(dt) { return dt.getFullYear() + "-" + pad(dt.getMonth() + 1) + "-" + pad(dt.getDate()); }
  function stamp(dt) { return ymd(dt) + " " + pad(dt.getHours()) + ":" + pad(dt.getMinutes()) + ":" + pad(dt.getSeconds()); }
  function isFuture(ym, d) { return ym + "-" + pad(d) > ymd(new Date()); }
  function shiftYm(ym, k) {
    const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1 + k, 1);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1);
  }
  function newId(prefix) {
    const c = root.crypto;
    const raw = c && c.randomUUID ? c.randomUUID() : Math.random().toString(16).slice(2) + Date.now().toString(16);
    return prefix + raw.replace(/-/g, "").slice(0, 10);
  }
  const isDate = (v) => Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v);
  const str = (v) => (v == null ? "" : isDate(v) ? stamp(v) : String(v)).trim();

  /**
   * 엑셀 날짜 칸(Date)이 가리키는 날. 엑셀 도구(SheetJS)가 한국 시간대에서 날짜를 52초 이르게(전날 23:59:08) 읽어서
   * 그대로 쓰면 하루 전이 됩니다. 1분을 더해 원래 날로 맞춥니다.
   */
  const cellDay = (v) => new Date(v.getTime() + 60000);
  /** 2026-11-12, 2026.11.12, 2026. 11. 12, 날짜 칸(Date) → 'yyyy-MM-dd'. 아니면 ''. */
  function dateKey(v) {
    if (isDate(v)) return ymd(cellDay(v));
    const m = /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?$/.exec(String(v == null ? "" : v).trim());
    return m ? m[1] + "-" + pad(Number(m[2])) + "-" + pad(Number(m[3])) : "";
  }
  /** '2026-11', '2026.11', 날짜 칸 → 'yyyy-MM'. 아니면 ''. */
  function monthKey(v) {
    if (isDate(v)) return ymd(cellDay(v)).slice(0, 7);
    const m = /^(\d{4})\s*[-./]\s*(\d{1,2})\.?$/.exec(String(v == null ? "" : v).trim());
    return m ? m[1] + "-" + pad(Number(m[2])) : "";
  }
  /** 출석 칸 머리 '12/2(수)' → 2 */
  function dayOfHeader(h) {
    if (isDate(h)) return cellDay(h).getDate();
    const m = /(\d{1,2})\s*\/\s*(\d{1,2})/.exec(String(h || ""));
    return m ? Number(m[2]) : null;
  }
  /** 칸 값 → 'P'|'M' + 수요일이면 'W'. P와 M이 같이 있으면 앞에 적힌 것. */
  function normalize(v, isWed) {
    const raw = String(v || "").toUpperCase();
    const p = raw.indexOf("P"), m = raw.indexOf("M");
    const a = p >= 0 && m >= 0 ? (p < m ? "P" : "M") : p >= 0 ? "P" : m >= 0 ? "M" : "";
    return a + (isWed && raw.indexOf("W") >= 0 ? "W" : "");
  }
  /** 직책 글자 → 'S' | 's' | 'L' | 'l' | ''(없음). 예전 이름 SGL·LGL은 S·L로. 모르는 글자면 null. */
  function posKey(v) {
    const s = str(v);
    return !s || s === "없음" ? "" : POSITIONS.includes(s) ? s : OLD_POSITIONS[s.toUpperCase()] || null;
  }
  /** 가입일 → 'yyyy-MM-dd' | ''(빈칸). 날짜로 읽을 수 없거나 없는 날(2026-02-30)이면 null. */
  function joinKey(v) {
    if (!str(v)) return "";
    const k = dateKey(v);
    if (!k) return null;
    const [y, m, d] = k.split("-").map(Number);
    return ymd(new Date(y, m - 1, d)) === k ? k : null;
  }
  function cleanMember(m) {
    const team = String((m && m.team) || "").trim().slice(0, 40);
    const name = String((m && m.name) || "").trim().slice(0, 40);
    if (!team || !name) throw new Error("팀과 이름을 적어주세요.");
    const pos = posKey(m.pos), joined = joinKey(m.joined);
    if (pos === null) throw new Error("직책은 S, s, L, l 중 하나로 적거나 비워 주세요.");
    if (joined === null) throw new Error("가입일은 2026-03-02처럼 적어주세요.");
    return { team, dept: String(m.dept || "").trim().slice(0, 40), name, role: m.role === "leader" ? "leader" : "member", pos, joined };
  }
  /** 0 이상의 정수 또는 빈 값(''). */
  function cleanCount(v) {
    const s = String(v == null ? "" : v).trim();
    if (s === "") return "";
    if (!/^\d{1,5}$/.test(s)) throw new Error("횟수는 0 이상의 정수로 적어주세요.");
    return Number(s);
  }
  const roleText = (r) => (r === "leader" ? "팀장" : "팀원");
  const byKo = (a, b) => a.localeCompare(b, "ko");
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

  function sortMembers(list) {
    return list.slice().sort((a, b) =>
      byKo(a.team, b.team) || (a.role === "leader" ? 0 : 1) - (b.role === "leader" ? 0 : 1) ||
      byKo(a.name, b.name) || (a.order || 0) - (b.order || 0));
  }

  // ---------------------------------------------------------------- 빈 저장소

  function emptyDb() {
    return {
      v: 1, members: [], att: {},
      settings: { aMember: DEFAULT_POINTS.aMember, aLeader: DEFAULT_POINTS.aLeader, b: DEFAULT_POINTS.b, startDate: "",
        perfectMul: DEFAULT_DRAW.perfectMul, excludeMonths: DEFAULT_DRAW.excludeMonths },
      holidays: [], draws: [], teamAlias: {}, fruits: [], exceptions: [], records: emptyRecords(), meetings: {},
      meta: { lastBackup: "", created: stamp(new Date()) },
    };
  }
  /** 예전 버전에서 저장한 값에 빠진 칸을 채웁니다. */
  function upgrade(d) {
    const e = emptyDb();
    const out = Object.assign(e, d || {});
    out.settings = Object.assign(emptyDb().settings, (d && d.settings) || {});
    out.meta = Object.assign(emptyDb().meta, (d && d.meta) || {});
    for (const k of ["members", "holidays", "draws", "fruits", "exceptions"]) if (!Array.isArray(out[k])) out[k] = [];
    for (const k of ["att", "teamAlias", "meetings"]) if (!out[k] || typeof out[k] !== "object") out[k] = {};
    out.records = Object.assign(emptyRecords(), (d && d.records) || {});
    for (const m of out.members) if (m.pos) m.pos = posKey(m.pos) || "";
    return out;
  }

  // ---------------------------------------------------------------- 🍇관리 회원 잇기

  /** 회원으로 고를 수 있는 사람: 명단 + 예외. 예외는 명단에 같은 이름이 없을 때만. */
  function leadersOf(db) {
    const names = new Set(db.members.map((m) => m.name));
    return db.members.map((m) => ({ id: m.id, name: m.name, team: m.team, ext: false }))
      .concat(db.exceptions.filter((x) => !names.has(x.name)).map((x) => ({ id: x.id, name: x.name, team: "", ext: true })));
  }
  /** ‘홍길동’ 또는 ‘홍길동(1팀)’ → 한 사람. 없거나 동명이인이면 null. */
  function resolveLeader(text, people) {
    let name = String(text || "").trim(), team = "";
    const m = /^(.+?)\s*\((.+)\)$/.exec(name);
    if (m) { name = m[1].trim(); team = m[2].trim(); }
    if (!name) return null;
    const c = people.filter((x) => x.name === name && (!team || x.team === team));
    return c.length === 1 ? c[0] : null;
  }
  /**
   * 🍇 줄의 회원을 정리합니다 (예전 readFruits_와 같은 규칙).
   * - 회원ID가 명단·예외 어디에도 없는 줄은 지웁니다(회원이 빠짐).
   * - 회원ID가 비었으면 회원 이름이 한 사람과만 맞을 때 잇습니다. 못 찾으면 ‘확인’으로 남습니다.
   * - 예외 회원이 나중에 명단에 들어오면 명단의 그 사람으로 옮깁니다.
   * - 명단에서 이름을 고쳤으면 회원 글자도 맞춥니다.
   */
  function relinkFruits(db) {
    const leaders = leadersOf(db);
    const all = new Map(db.members.map((m) => [m.id, { id: m.id, name: m.name, ext: false }])
      .concat(db.exceptions.map((x) => [x.id, { id: x.id, name: x.name, ext: true }])));
    const members = leaders.filter((x) => !x.ext);
    db.fruits = db.fruits.filter((f) => !f.leaderId || all.has(f.leaderId));
    for (const f of db.fruits) {
      let m = f.leaderId ? all.get(f.leaderId) : null;
      if (!m || m.ext) {
        const found = resolveLeader(m ? m.name : f.leader, m ? members : leaders);
        if (found) m = found;
      }
      f.leaderId = m ? m.id : "";
      if (m) f.leader = m.name;
    }
  }

  // ---------------------------------------------------------------- 월별 기록

  function emptyRecords() { return { items: [], min: 3, weights: {}, people: [], months: {} }; }
  const RECORD_SHEET = "월별기록", RECORD_PEOPLE_SHEET = "월별기록사람", RECORD_WEIGHT_SHEET = "월별기록비중", RECORD_MIN = "기록최소개월";
  const cleanMin = (v) => { const n = Math.floor(numOr(v, 3)); return n >= 1 ? Math.min(12, n) : 3; };
  /** 항목 비중: 0~100, 못 읽으면 null */
  const cleanWeight = (v) => { const n = str(v) === "" ? NaN : Number(v); return n >= 0 && n <= 100 ? n : null; };
  const weightsOf = (rec) => rec.items.map((t) => { const w = cleanWeight(rec.weights[t]); return w === null ? 1 : w; });
  /** 연말 결산에서 발표할 항목(차례대로). 지금 있는 항목만 */
  const awardsOf = (rec) => (rec.awards || []).filter((t, i, a) => rec.items.includes(t) && a.indexOf(t) === i);
  const recKey = (name, key) => name + "\u0000" + key;
  const validYm = (ym) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym));

  /**
   * 월별 기록 엑셀 {시트 이름: 2차원 배열} → {months: [{ym, sheet, items, rows: [{name, key, values}]}], exclude, unread, dups}
   * - 머리줄에 ‘이름’이 있는 시트만 봅니다. 공개 코드에 엑셀의 칸 이름을 적지 않으려고 나머지는 모양으로 찾습니다.
   *   항목 = 이름 오른쪽에서, 맨 오른쪽 칸부터 숫자로 채워진 칸이 이어지는 데까지.
   *   구분 번호(동명이인용) = 항목이 아닌 칸 가운데 값에 *로 가린 번호가 가장 많은 칸(없으면 빈 값).
   * - 달은 시트 이름·제목·파일 이름에서 찾습니다. 달이 있는 시트가 하나라도 있으면 없는 시트(순위표 등)는 건너뜁니다.
   *   하나도 없으면 ym을 ''로 돌려주고, 화면에서 고르게 합니다.
   * - ‘순위제외’ 칸이 있는 시트에서는 O 표시한 사람만 읽습니다.
   */
  function parseRecordSheets(sheets, fileName) {
    if (sheets["명단"]) throw new Error("이 앱의 백업 파일이에요. ‘설정 · 백업’의 되살리기에서 골라주세요.");
    const months = [], exclude = [], unread = [], dups = [];
    const fileYear = (/(20\d{2})/.exec(String(fileName || "")) || [])[1] || "";
    for (const sheet of Object.keys(sheets)) {
      const rows = sheets[sheet] || [];
      const h = rows.slice(0, 10).findIndex((r) => r.some((c) => str(c) === "이름"));
      if (h < 0) continue;
      const head = rows[h].map((c) => str(c).replace(/\s+/g, " "));
      const cName = head.indexOf("이름"), cEx = head.indexOf("순위제외");
      const body = rows.slice(h + 1).filter((r) => str(r[cName]));
      const masked = head.map((_, c) => (c === cName ? 0 : body.filter((r) => /\d.*\*/.test(str(r[c]))).length));
      const cKey = Math.max(0, ...masked) ? masked.indexOf(Math.max(...masked)) : -1;
      const keyOf = (r) => (cKey < 0 ? "" : str(r[cKey]));
      if (cEx >= 0) {
        rows.slice(h + 1).forEach((r) => { if (str(r[cName]) && str(r[cEx])) exclude.push({ name: str(r[cName]), key: keyOf(r) }); });
        continue;
      }
      const numeric = (c) => {
        const v = body.map((r) => str(r[c]).replace(/,/g, "")).filter((x) => x && x !== "-");
        return !!head[c] && !/^\d{1,2}\/\d{1,2}/.test(head[c]) && v.length > 0 && v.filter((x) => isFinite(Number(x))).length >= v.length * 0.8;
      };
      let to = head.length;
      while (to > 0 && !head[to - 1]) to--;
      let from = to;
      while (from - 1 > cName && numeric(from - 1)) from--;
      const cols = [];
      head.forEach((t, c) => { if (c >= from && t && !cols.some((x) => x.t === t)) cols.push({ t, c }); });
      if (!cols.length) continue;
      const title = rows.slice(0, h).map((r) => r.map(str).join(" ")).join(" ");
      const full = /(20\d{2})\s*[년.\-/_ ]\s*(\d{1,2})(?!\d)/;
      const a = full.exec(sheet) || full.exec(title);
      const mo = /(\d{1,2})\s*월/.exec(sheet);
      let ym = a ? a[1] + "-" + pad(Number(a[2])) : mo && fileYear ? fileYear + "-" + pad(Number(mo[1])) : "";
      if (!validYm(ym)) ym = "";
      const seen = new Map(), out = [];
      rows.slice(h + 1).forEach((r) => {
        const name = str(r[cName]), key = keyOf(r);
        if (!name || /^(합계|총계|소계|계|평균)$/.test(name) || r.slice(0, from).some((c) => /^(합계|총계|소계)$/.test(str(c)))) return;
        const values = cols.map(({ t, c }) => {
          const raw = str(r[c]).replace(/,/g, "");
          if (raw === "" || raw === "-") return 0;
          const n = Number(raw);
          if (isFinite(n) && n >= 0) return n;
          unread.push((ym ? Number(ym.slice(5)) + "월 " : "") + name + " " + t + " ‘" + str(r[c]) + "’");
          return 0;
        });
        const k = recKey(name, key);
        if (seen.has(k)) {
          if (seen.get(k) !== JSON.stringify(values)) dups.push((ym ? Number(ym.slice(5)) + "월 " : "") + name);
          return;
        }
        seen.set(k, JSON.stringify(values));
        out.push({ name, key, values });
      });
      if (out.length) months.push({ ym, sheet, items: cols.map((x) => x.t), rows: out });
    }
    if (!months.length) throw new Error("기록을 찾지 못했어요. 머리줄에 ‘이름’이 있고, 오른쪽 끝에 숫자 항목이 있어야 해요.");
    const dated = months.filter((m) => m.ym);
    const use = dated.length ? dated : months;
    if (!dated.length && use.length > 1) throw new Error("몇 월 기록인지 알 수 없어요. 시트 이름을 ‘2026년 12월’처럼 바꿔주세요.");
    const names = new Set();
    for (const m of dated) {
      if (names.has(m.ym)) throw new Error(m.ym + " 시트가 두 개 있어요. 하나만 남겨주세요.");
      names.add(m.ym);
    }
    use.sort((x, y) => (x.ym < y.ym ? -1 : 1));
    return { months: use, exclude, unread, dups };
  }

  /**
   * 읽은 기록을 db에 덧붙입니다. 파일에 있는 달만 통째로 바꾸고 나머지 달은 그대로 둡니다.
   * 사람은 가장 최근 달 명단 기준입니다: 그 달에 있거나 이미 저장된 사람만 넣고, 나머지(중간에 빠진 사람)는 뺍니다.
   */
  function applyRecords(db, parsed) {
    const rec = db.records;
    const list = parsed.months;
    if (!list.length || list.some((m) => !validYm(m.ym))) throw new Error("몇 월 기록인지 골라주세요.");
    const oldMonths = Object.keys(rec.months).sort();
    const newest = list.reduce((a, b) => (a.ym > b.ym ? a : b));
    const byKey = new Map(rec.people.map((p) => [recKey(p.name, p.key), p]));
    const before = rec.people.slice();
    const added = [], changedKey = [];
    if (!oldMonths.length || newest.ym >= oldMonths[oldMonths.length - 1]) {
      for (const r of newest.rows) {
        const k = recKey(r.name, r.key);
        if (byKey.has(k)) continue;
        const same = before.filter((p) => p.name === r.name);
        if (same.length) changedKey.push(r.name + " " + same.map((p) => p.key || "번호 없음").join("·") + " → " + (r.key || "번호 없음"));
        const p = { id: newId("r"), name: r.name, key: r.key, memberId: "", ex: false };
        if (!same.length) added.push(p);
        rec.people.push(p); byKey.set(k, p);
      }
    }
    const width = () => rec.items.length;
    const skipped = new Set(), months = [];
    const lostItems = rec.items.filter((t) => !list.every((m) => m.items.includes(t)));
    for (const m of list) {
      const at = m.items.map((t) => { let i = rec.items.indexOf(t); if (i < 0) { rec.items.push(t); i = width() - 1; } return i; });
      const rows = [];
      for (const r of m.rows) {
        const p = byKey.get(recKey(r.name, r.key));
        if (!p) { skipped.add(recKey(r.name, r.key)); continue; }
        const vals = new Array(width()).fill(0);
        r.values.forEach((v, i) => { vals[at[i]] = v; });
        rows.push([p.id, ...vals]);
      }
      if (!rows.length) throw new Error(m.ym + " 기록에 저장된 사람과 맞는 사람이 없어요.");
      months.push({ ym: m.ym, people: rows.length, replaced: !!rec.months[m.ym] });
      rec.months[m.ym] = rows;
    }
    for (const ym of Object.keys(rec.months)) for (const r of rec.months[ym]) while (r.length < width() + 1) r.push(0);
    const excluded = [];
    for (const x of parsed.exclude) {
      const p = byKey.get(recKey(x.name, x.key));
      if (p) { p.ex = true; excluded.push(p.name); }
    }
    // 바로 앞 달에는 있었는데 새 달에 없는 사람(캡처에서 빠뜨렸는지 확인용)
    const all = Object.keys(rec.months).sort(), prev = all[all.indexOf(newest.ym) - 1];
    const here = new Set(rec.months[newest.ym].map((r) => r[0]));
    const missing = prev ? rec.months[prev].filter((r) => !here.has(r[0])).map((r) => rec.people.find((p) => p.id === r[0])) : [];
    pruneRecords(db); relinkRecords(db);
    const hidden = hiddenRecords(rec, db.members, all[all.length - 1]);
    for (const m of months) m.people = rec.months[m.ym].filter((r) => !hidden.has(r[0])).length;
    const shown = (list) => list.filter((p) => !hidden.has(p.id)).map((p) => p.name);
    return { months, items: rec.items.slice(), added: before.length ? shown(added) : [], changedKey, missing: shown(missing),
      notInRoster: rec.people.filter((p) => here.has(p.id) && hidden.has(p.id)).map((p) => p.name), skipped: skipped.size, excluded,
      lostItems, unread: parsed.unread, dups: parsed.dups, unlinked: unlinkedRecords(db).length };
  }
  /** 어느 달에도 없는 사람은 지웁니다. */
  function pruneRecords(db) {
    const used = new Set(Object.values(db.records.months).flatMap((rows) => rows.map((r) => r[0])));
    db.records.people = db.records.people.filter((p) => used.has(p.id));
    if (!used.size) db.records.items = [];
  }
  /** 기록의 사람을 명단과 잇습니다. 이름이 한 사람씩만 남을 때만 잇고, 동명이인은 직접 고르게 둡니다. */
  function relinkRecords(db) {
    const ids = new Set(db.members.map((m) => m.id)), people = db.records.people;
    const taken = new Set();
    for (const p of people) {
      if (p.memberId && (!ids.has(p.memberId) || taken.has(p.memberId))) p.memberId = "";
      if (p.memberId) taken.add(p.memberId);
    }
    for (const p of people) {
      if (p.memberId) continue;
      const sameM = db.members.filter((m) => m.name === p.name), sameP = people.filter((x) => x.name === p.name);
      const freeM = sameM.filter((m) => !taken.has(m.id)), freeP = sameP.filter((x) => !x.memberId);
      if (freeM.length === 1 && freeP.length === 1 && sameM.length === sameP.length) { p.memberId = freeM[0].id; taken.add(p.memberId); }
    }
  }
  /**
   * 출석부 명단에 없어서 기록 화면과 순위에서 빼는 사람의 id. 저장된 숫자는 지우지 않으므로 명단에 넣으면 다시 나옵니다.
   * 같은 이름의 명단 사람이 아직 이어지지 않은 채 남아 있으면(동명이인 등) 빼지 않고 직접 고르게 둡니다.
   * 이어졌는지는 ym 달에 있는 사람끼리만 따집니다. 번호가 바뀌어 새로 들어온 같은 사람을 빼지 않기 위해서입니다.
   * 명단이 비어 있으면 아무도 빼지 않습니다.
   */
  function hiddenRecords(rec, members, ym) {
    if (!members || !members.length) return new Set();
    const here = new Set((rec.months[ym] || []).map((r) => r[0]));
    const taken = new Set(rec.people.filter((p) => here.has(p.id) && p.memberId).map((p) => p.memberId));
    return new Set(rec.people.filter((p) => !p.memberId && !members.some((m) => m.name === p.name && !taken.has(m.id))).map((p) => p.id));
  }
  /** 가장 최근 달 사람 가운데 명단과 이어지지 않은 사람 */
  function unlinkedRecords(db) {
    const yms = Object.keys(db.records.months).sort();
    if (!yms.length) return [];
    const last = new Set(db.records.months[yms[yms.length - 1]].map((r) => r[0]));
    return db.records.people.filter((p) => last.has(p.id) && !p.memberId);
  }

  /**
   * 한 해의 종합 순위. 그 해 마지막 달 명단 기준이고, members(출석부 명단)를 주면 거기 없는 사람은 뺍니다(100점 기준에서도).
   * 항목마다 순위에 드는 사람 중 최고 월평균(합계 ÷ 있던 개월 수)을 100점으로 놓고 비례해 점수를 매긴 뒤(0은 0점),
   * 비중대로 평균한 점수가 높은 순. 점수가 같으면 마지막 달 엑셀에서 앞에 있는 사람이 위입니다.
   * 저장된 달이 최소 개월 수보다 적은 연초에는 저장된 달 수를 최소로 씁니다.
   */
  function rankRecords(rec, year, members) {
    const yms = Object.keys(rec.months).filter((ym) => ym.startsWith(year + "-")).sort();
    const weights = weightsOf(rec), sumW = weights.reduce((a, b) => a + b, 0);
    if (!yms.length) return { yms, min: rec.min, weights, list: [], hidden: 0 };
    const min = Math.min(rec.min, yms.length);
    const byId = new Map(rec.people.map((p) => [p.id, p]));
    const maps = yms.map((ym) => new Map(rec.months[ym].map((r) => [r[0], r])));
    const lastYm = yms[yms.length - 1], hide = hiddenRecords(rec, members, lastYm);
    const lastRows = rec.months[lastYm].filter((row) => !hide.has(row[0]));
    const list = lastRows.map((row, order) => {
      const p = byId.get(row[0]);
      const rows = maps.map((m) => m.get(row[0]) || null), count = rows.filter(Boolean).length;
      const sums = rec.items.map((_, i) => rows.reduce((a, r) => a + (r ? r[i + 1] : 0), 0));
      const avgs = sums.map((x) => Math.round(x / count * 1e6) / 1e6);
      return { p, order, count, rows: rows.map((r) => r && r.slice(1)), sums, avgs, ok: !p.ex && count >= min, scores: null, total: null, rank: null };
    });
    const ok = list.filter((x) => x.ok);
    const top = rec.items.map((_, i) => Math.max(0, ...ok.map((x) => x.avgs[i])));
    for (const x of ok) {
      x.scores = x.avgs.map((v, i) => (top[i] ? v / top[i] * 100 : 0));
      x.total = sumW ? Math.round(x.scores.reduce((a, v, i) => a + v * weights[i], 0) / sumW * 1e6) / 1e6 : 0;
    }
    ok.sort((a, b) => b.total - a.total || a.order - b.order).forEach((x, i) => { x.rank = i + 1; });
    return { yms, min, weights, list: ok.concat(list.filter((x) => !x.ok)), hidden: rec.months[lastYm].length - lastRows.length };
  }

  // ---------------------------------------------------------------- 읽기 도우미

  // ---------------------------------------------------------------- 회의 안건

  const MEET_KINDS = { team: "팀회의", exec: "임원진회의" };
  const MEET_CLOSING = "안건별로 미리 생각해 와 주세요.";
  const MEET_SHEET = "회의", MEET_ITEM_SHEET = "회의안건";
  const oneLine = (v, n) => str(v).replace(/\s+/g, " ").slice(0, n);
  /** 여러 줄 글: 줄마다 앞뒤 빈칸을 떼고 빈 줄은 버립니다. */
  const lines = (v) => str(v).split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
  const manyLines = (v) => lines(v).join("\n").slice(0, 1000);
  /** 결과 공지에 넣을 줄. 적지 않았으면 가져온 팀회의 내용을 그대로, 그것도 없으면 끝났는지로 대신하고, 수요일별 안건은 수요일 줄이 결과입니다. */
  const STATUS = ["완료", "다음에 이어서"];
  function resultLines(x) {
    const own = parseRows(x.result).length ? lines(x.result) : [], l = own.length ? own : lines(x.team && x.team.ref).filter((t) => !STATUS.includes(t));
    return l.length || x.weekly ? l : [x.done || (x.team && x.team.ref === "완료") ? "완료" : "다음에 이어서"];
  }
  const TEAM_NOTE = "팀회의에서 정한 내용";
  /** 앱 목록에서 안건 아래에 작게 붙는 줄: 메모와 팀회의에서 정한 내용 */
  function noteLines(x) {
    const ref = lines(x.team && x.team.ref);
    return lines(x.memo).concat(ref.length > 1 ? [TEAM_NOTE].concat(ref) : ref.map((t) => "팀회의: " + t));
  }
  /**
   * 적은 글 → 공지에 그릴 줄 [{k, d: 들여쓰기, label, text}]
   *   ‘이름: 내용’ = pair(이름을 굵게), ‘시기: …’와 ‘제목: …’ = head(새 묶음의 제목, 그 아래 줄은 한 칸 들어감. 수요일 칸은 날짜가 시기라 ‘제목’만).
   *   ‘제목: 이름: 글’이면 날짜 줄처럼 제목 옆에 글이 나옴(side), 나머지 = text
   *   이름만 있고 내용이 없는 줄은 버립니다. 바로 다음 줄이 보통 글이면 그 글을 내용으로 씁니다.
   *   10:30 같은 시각과 https:// 주소의 쌍점은 이름으로 보지 않습니다.
   */
  function parseRows(v, d = 0, inWeek = false) {
    const out = [];
    let sub = 0, open = null;
    for (const t of lines(v)) {
      const a = /^([^:：]{1,10}?)\s*[:：]\s*(.*)$/.exec(t);
      const named = a && !/^\/\//.test(a[2]) && !(/\d$/.test(a[1]) && /^\d/.test(a[2]));
      if (!named) {
        if (open) { open.text = t; out.push(open); open = null; } else out.push({ k: "text", d: d + sub, text: t });
        continue;
      }
      const head = a[1] === "제목" || (!inWeek && a[1] === "시기");
      if (head) sub = a[2] ? 1 : 0;
      const s = head && /^(.{1,30}?)\s*[:：]\s*(.+)$/.exec(a[2]), side = s && !/^\/\//.test(s[2]) && !(/\d$/.test(s[1]) && /^\d/.test(s[2]));
      const row = head ? Object.assign({ k: "head", d, text: side ? s[1] : a[2] }, side ? { side: s[2] } : {}) : { k: "pair", d: d + sub, label: a[1], text: a[2] };
      open = a[2] || head ? null : row;
      if (a[2]) out.push(row);
    }
    return out;
  }
  /** 안건 하나의 아래 줄 전부. result면 회의 결과, 아니면 안건 공지(메모·팀회의 내용) */
  function itemRows(x, ym, holidays, result) {
    const weeks = weekRows(x, ym, holidays).flatMap((r) => {
      const rows = r.off ? [] : parseRows(r.text, 1, true), first = rows[0] && rows[0].k === "text" ? rows.shift().text : "";
      return [{ k: "date", d: 0, label: r.label, text: first || (r.off ? "휴일" : rows.length ? "" : "미정"), dim: !first && !rows.length }].concat(rows);
    });
    if (result) {
      const l = resultLines(x), dim = l.length === 1 && STATUS.includes(l[0]);
      return weeks.concat(parseRows(l.join("\n")).map((r) => (dim ? Object.assign(r, { dim }) : r)));
    }
    const ref = lines(x.team && x.team.ref);
    return parseRows(x.memo).concat(ref.length > 1 || (ref[0] && parseRows(ref[0])[0] || {}).k !== "text"
      ? (ref.length ? [{ k: "caption", d: 0, text: TEAM_NOTE }].concat(parseRows(ref.join("\n"), 1)) : []) : [{ k: "pair", d: 0, label: "팀회의", text: ref[0] }], weeks);
  }
  const rowText = (r) => (r.d ? "  " + "    ".repeat(r.d) : "  - ") +
    (r.k === "pair" ? r.label + ": " + r.text : r.side ? r.text + ": " + r.side : r.k === "date" ? r.label + (r.text ? " " + r.text : "") : r.text);
  const cleanTeam = (t) => (t ? { id: str(t.id), text: oneLine(t.text, 80), ref: manyLines(t.ref), weeks: cleanWeeks(t.weeks) } : null);
  /**
   * 임원진회의 m에 팀회의 t의 내용을 가져옵니다(다시 가져와도 됨). 새 임원진회의를 돌려줍니다.
   * 팀회의에서 온 부분만 바꾸고, 임원진회의에서 적은 것(결과·메모·고친 수요일·추가 안건)은 그대로 둡니다.
   */
  function pullTeam(m, t) {
    const out = clone(m), used = new Set();
    out.date = out.date || t.date || ""; out.place = out.place || t.place || ""; // 비어 있을 때만 팀회의와 같게
    for (const src of t.items) {
      const team = cleanTeam({ id: src.id, text: src.text, ref: resultLines(src).join("\n"), weeks: src.weeks });
      const free = out.items.filter((x) => !used.has(x));
      let x = free.find((y) => y.team && y.team.id && y.team.id === src.id) || free.find((y) => y.team && y.team.text === src.text) || free.find((y) => y.text === src.text);
      if (!x) {
        x = { id: newId("a"), text: src.text, memo: "", every: false, done: false, weekly: false, weeks: {}, result: "", team: null };
        let at = 0;
        out.items.forEach((y, i) => { if (y.team) at = i + 1; });
        out.items.splice(at, 0, x);
      }
      used.add(x);
      if (x.team && x.text === x.team.text) x.text = src.text;
      const mine = cleanWeeks(x.weeks), before = (x.team && x.team.weeks) || {}, weeks = {};
      for (const d of new Set(Object.keys(mine).concat(Object.keys(before), Object.keys(team.weeks)))) {
        const v = (mine[d] || "") === (before[d] || "") ? team.weeks[d] : mine[d];
        if (v) weeks[d] = v;
      }
      x.weeks = weeks; x.weekly = x.weekly || !!src.weekly; x.team = team;
    }
    // 팀회의에서 지운 안건: 임원진회의에서 손대지 않았으면 같이 빼고, 적은 것이 있으면 남깁니다.
    const same = (a, b) => JSON.stringify(cleanWeeks(a)) === JSON.stringify(cleanWeeks(b));
    out.items = out.items.filter((x) => used.has(x) || !x.team || x.every || x.done || x.memo || str(x.result) || !same(x.weeks, x.team.weeks));
    return out;
  }
  function cleanWeeks(w) {
    const out = {};
    for (const k of Object.keys(w || {})) { const t = manyLines(w[k]), d = Number(k); if (t && d >= 1 && d <= 31) out[d] = t; }
    return out;
  }
  /** 수요일별로 적는 안건의 그 달 줄들. holidays = 'yyyy-MM-dd' Set */
  function weekRows(x, ym, holidays) {
    const out = [];
    for (let d = 1; x.weekly && d <= daysIn(ym); d++) if (weekday(ym, d) === 3)
      out.push({ d, label: Number(ym.slice(5)) + "/" + d, text: (x.weeks && x.weeks[d]) || "", off: !!holidays && holidays.has(ym + "-" + pad(d)) });
    return out;
  }
  function cleanMeeting(m) {
    m = m || {};
    return { date: dateKey(m.date) || "", place: oneLine(m.place, 40), closing: oneLine(m.closing, 100), extra: manyLines(m.extra), asked: !!m.asked,
      items: (Array.isArray(m.items) ? m.items : []).map((x) => ({ id: str(x.id) || newId("a"), text: oneLine(x.text, 80), memo: manyLines(x.memo),
        every: !!x.every, done: !!x.done, weekly: !!x.weekly, weeks: cleanWeeks(x.weeks), result: manyLines(x.result), team: cleanTeam(x.team) })).filter((x) => x.text) };
  }
  /**
   * 그 달 회의. 아직 저장한 적이 없으면 가장 가까운 지난 회의에서 매달 안건·장소·마무리 말을 이어받습니다.
   * carry = 지난 회의에서 끝나지 않은 ‘이번 달만’ 안건(넘길지 아직 묻지 않았을 때만)
   */
  function meetingOf(all, ym, kind) {
    const saved = all[ym] && all[ym][kind];
    const prevYm = Object.keys(all).filter((k) => k < ym && all[k][kind]).sort().pop() || "";
    const prev = prevYm ? all[prevYm][kind] : null;
    const m = clone(saved || { date: "", place: prev ? prev.place : "", closing: prev ? prev.closing : MEET_CLOSING, extra: "", asked: false,
      items: prev ? prev.items.filter((x) => x.every).map((x) => Object.assign({}, x, { memo: "", done: false, weeks: {}, result: "", team: null })) : [] });
    const has = new Set(m.items.map((x) => x.text));
    const carry = !prev || m.asked ? [] : clone(prev.items.filter((x) => !x.every && !x.done && !x.team && !has.has(x.text)).map((x) => Object.assign({}, x, { weeks: {}, result: "" })));
    return { m, prevYm, carry };
  }
  /** 카톡에 붙여넣을 글자. result면 회의 결과, 아니면 안건 공지 */
  function meetingText(m, ym, kind, holidays, result) {
    const [, mo, d] = (m.date || ym + "-00").split("-").map(Number);
    const when = d ? mo + "월 " + d + "일 (" + WD[weekday(m.date.slice(0, 7), d)] + ")" : "";
    const info = [when, result ? "" : m.place].filter(Boolean).join(" · ");
    const items = m.items.map((x, i) => [i + 1 + ". " + x.text]
      .concat(itemRows(x, ym, holidays, result).map(rowText)).join("\n"));
    const foot = result ? (m.extra ? "[전달사항]\n" + lines(m.extra).join("\n") : "") : m.closing;
    const head = "[" + Number(ym.slice(5)) + "월 " + MEET_KINDS[kind] + (result ? " 결과" : " 안건") + "]" + (info ? "\n" + info : "");
    return [head].concat(items, foot || []).join("\n\n");
  }

  function points(s) { return { aMember: s.aMember, aLeader: s.aLeader, b: s.b }; }
  function drawCfg(s) { return { perfectMul: s.perfectMul, excludeMonths: s.excludeMonths }; }
  function readDraws(db, ym) {
    return db.draws.filter((r) => r.ym === ym).slice().reverse()
      .map((r) => ({ time: r.time, winners: r.labels, tickets: r.tickets, people: r.people }));
  }
  /** 직전 months개월의 당첨자. 한 달에 여러 번 뽑았으면 그 달 마지막 추첨만 봅니다. */
  function pastWinners(db, ym, months) {
    if (!months) return [];
    const want = new Set();
    for (let k = 1; k <= months; k++) want.add(shiftYm(ym, -k));
    const lastOf = {};
    db.draws.forEach((r) => { if (want.has(r.ym)) lastOf[r.ym] = r; });
    const out = [];
    Object.keys(lastOf).forEach((m) => {
      const r = lastOf[m];
      r.labels.forEach((label, i) => out.push({ ym: m, id: r.ids[i] || "", label }));
    });
    return out;
  }
  function fruitView(db) {
    const exc = new Set(db.exceptions.map((x) => x.id));
    return db.fruits.map((f) => ({ id: f.id, name: f.name, leaderId: f.leaderId, leader: f.leader, ext: exc.has(f.leaderId), bd: f.bd, counts: f.counts }));
  }

  function numOr(v, d) { if (v === undefined || v === null || v === "") return d; v = Number(v); return isFinite(v) ? v : d; }
  function cleanMul(v) { const n = numOr(v, DEFAULT_DRAW.perfectMul); return n >= 1 ? n : DEFAULT_DRAW.perfectMul; }
  function cleanExcl(v) { const n = numOr(v, DEFAULT_DRAW.excludeMonths); return n >= 0 ? Math.min(24, Math.floor(n)) : DEFAULT_DRAW.excludeMonths; }

  // ---------------------------------------------------------------- 백업 엑셀 ↔ db

  /** db → [[시트 이름, 2차원 배열]] (예전 구글 시트와 같은 구성) */
  function dbToSheets(db) {
    const sheets = [];
    const members = sortMembers(db.members);
    sheets.push(["명단", [["ID", "팀", "부서", "이름", "역할", "순서", "직책", "가입일"]]
      .concat(members.map((m) => [m.id, m.team, m.dept, m.name, roleText(m.role), m.order, m.pos || "", m.joined || ""]))]);
    const s = db.settings;
    sheets.push(["설정", [["항목", "값", "설명"]].concat(SETTING_ROWS.map(([k, key, note]) => [k, String(s[key] == null ? "" : s[key]), note]))]);
    sheets.push(["추첨기록", [DRAW_HEADER].concat(db.draws.map((r) =>
      [r.time, r.ym, r.labels.join(", "), r.tickets, r.people, r.ids.join(","), r.perfect || 0]))]);
    sheets.push(["팀", [["팀", "별칭"]].concat(Object.keys(db.teamAlias).sort(byKo).map((t) => [t, db.teamAlias[t]]))]);
    sheets.push(["휴일", [["날짜", "메모"]].concat(db.holidays.slice().sort().map((d) => [d, ""]))]);
    const months = [...new Set(db.fruits.flatMap((f) => Object.keys(f.counts || {})))].sort().reverse();
    sheets.push(["🍇관리", [FRUIT_HEADER.concat(months)].concat(db.fruits.map((f) =>
      [f.id, f.leaderId, f.name, f.leader, f.bd].concat(months.map((ym) => (f.counts[ym] == null ? "" : f.counts[ym])))))]);
    sheets.push(["예외회원", [["ID", "이름"]].concat(db.exceptions.map((x) => [x.id, x.name]))]);
    const rec0 = db.records, pById = new Map(rec0.people.map((p) => [p.id, p]));
    if (rec0.people.length) {
      sheets[1][1].push([RECORD_MIN, String(rec0.min), "월별 기록 순위에 넣을 최소 개월 수"]);
      sheets.push([RECORD_PEOPLE_SHEET, [["이름", "번호", "명단ID", "순위제외"]].concat(rec0.people.map((p) => [p.name, p.key, p.memberId, p.ex ? "O" : ""]))]);
      sheets.push([RECORD_WEIGHT_SHEET, [["항목", "비중", "결산순서"]].concat(rec0.items.map((t, i) => [t, weightsOf(rec0)[i], awardsOf(rec0).indexOf(t) + 1 || ""]))]);
      sheets.push([RECORD_SHEET, [["월", "이름", "번호"].concat(rec0.items)].concat(Object.keys(rec0.months).sort().flatMap((ym) =>
        rec0.months[ym].map((r) => { const p = pById.get(r[0]); return [ym, p.name, p.key].concat(r.slice(1)); })))]);
    }
    const meets = Object.keys(db.meetings).sort().flatMap((ym) => Object.keys(MEET_KINDS).filter((k) => db.meetings[ym][k]).map((k) => [ym, MEET_KINDS[k], db.meetings[ym][k]]));
    const weeksOut = (w) => Object.keys(w || {}).map((d) => d + "일 " + w[d].replace(/\n/g, "\n↳ ")).join("\n"); // ↳ = 같은 날의 다음 줄
    if (meets.length) {
      sheets.push([MEET_SHEET, [["월", "회의", "날짜", "장소", "마무리", "넘김확인", "전달사항"]].concat(meets.map(([ym, k, m]) => [ym, k, m.date, m.place, m.closing, m.asked ? "O" : "", m.extra || ""]))]);
      sheets.push([MEET_ITEM_SHEET, [["월", "회의", "안건", "메모", "매달", "끝남", "수요일별", "수요일 내용", "결과", "팀회의 안건", "팀회의 내용", "팀회의 수요일"]].concat(meets.flatMap(([ym, k, m]) =>
        m.items.map((x) => [ym, k, x.text, x.memo, x.every ? "O" : "", x.done ? "O" : "",
          x.weekly ? "O" : "", weeksOut(x.weeks), x.result || ""]
          .concat(x.team ? [x.team.text, x.team.ref, weeksOut(x.team.weeks)] : ["", "", ""]))))]);
    }
    for (const ym of Object.keys(db.att).sort()) {
      const rec = db.att[ym] || {};
      const days = [];
      for (let d = 1; d <= daysIn(ym); d++) { const w = weekday(ym, d); if (w >= 1 && w <= 5) days.push(d); }
      const mo = Number(ym.slice(5));
      const rows = [["ID", "팀", "이름"].concat(days.map((d) => mo + "/" + d + "(" + WD[weekday(ym, d)] + ")"))];
      for (const m of members) rows.push([m.id, m.team, m.name].concat(days.map((d) => (rec[m.id] && rec[m.id][pad(d)]) || "")));
      sheets.push(["출석_" + ym, rows]);
    }
    return sheets;
  }

  /**
   * {시트 이름: 2차원 배열} → {db, summary}. 구글 시트에서 받은 파일도 받습니다.
   * (팀PIN 시트와 관리자PIN·PIN사용 설정은 이 버전에서 쓰지 않아 버립니다.)
   */
  function sheetsToDb(sheets) {
    const get = (n) => sheets[n] || null;
    const rowsOf = (n) => (get(n) || []).slice(1);
    // 시트 이름이 다르면(예전 구글 시트 등) 머리줄 모양으로 찾습니다.
    const headOf = (n) => (sheets[n][0] || []).map(str);
    const findSheet = (name, test) => get(name) || get(Object.keys(sheets).find((n) => test(headOf(n))) || "");
    // 예외 회원: ID | 이름 두 칸뿐
    const excSheet = findSheet("예외회원", (h) => h[0] === "ID" && h[1] === "이름" && h.slice(2).every((x) => !x));
    // 🍇관리: ID | ○○ID | 이름 | … (명단은 셋째 칸이 부서, 출석은 둘째 칸이 팀이라 겹치지 않음)
    const fruitSheet = findSheet("🍇관리", (h) => h[0] === "ID" && /.ID$/.test(h[1] || "") && h[2] === "이름");
    if (!get("명단")) throw new Error("‘명단’ 시트가 없어요. 이 앱의 백업 파일이나 구글 시트에서 받은 엑셀 파일을 골라주세요.");
    const db = emptyDb();

    const seen = new Set();
    // 직책·가입일은 나중에 생긴 칸이라 머리줄에서 찾습니다(예전 백업에는 없음). 읽지 못한 칸은 비우고 미리보기에서 알려줍니다.
    const cPos = headOf("명단").indexOf("직책"), cJoin = headOf("명단").indexOf("가입일");
    const unread = [];
    rowsOf("명단").forEach((v, i) => {
      const team = str(v[1]), name = str(v[3]);
      if (!team || !name) return;
      let id = str(v[0]);
      if (!id || seen.has(id)) id = newId("m");
      seen.add(id);
      const rawPos = cPos < 0 ? "" : v[cPos], rawJoin = cJoin < 0 ? "" : v[cJoin];
      const pos = posKey(rawPos), joined = joinKey(rawJoin);
      if (pos === null) unread.push(name + " 직책 ‘" + str(rawPos) + "’");
      if (joined === null) unread.push(name + " 가입일 ‘" + str(rawJoin) + "’");
      db.members.push({ id, team, dept: str(v[2]), name, role: /장|leader/i.test(str(v[4])) ? "leader" : "member",
        pos: pos || "", joined: joined || "", order: Number(v[5]) || i + 1 });
    });

    const st = {};
    rowsOf("설정").forEach((v) => { const k = str(v[0]); if (k) st[k] = isDate(v[1]) ? dateKey(v[1]) : str(v[1]); });
    const s = db.settings;
    s.aMember = numOr(st["팀원A점수"], DEFAULT_POINTS.aMember);
    s.aLeader = numOr(st["팀장A감점"], DEFAULT_POINTS.aLeader);
    s.b = numOr(st["B점수"], DEFAULT_POINTS.b);
    s.startDate = dateKey(st["시작일"] || "");
    s.perfectMul = cleanMul(st["개근배수"]);
    s.excludeMonths = cleanExcl(st["당첨제외개월"]);

    db.holidays = [...new Set(rowsOf("휴일").map((v) => dateKey(v[0])).filter(Boolean))].sort();
    rowsOf("팀").forEach((v) => { const t = str(v[0]), a = str(v[1]); if (t && a) db.teamAlias[t] = a; });

    rowsOf("추첨기록").forEach((v) => {
      const ym = isDate(v[1]) ? monthKey(v[1]) : str(v[1]);
      const labels = str(v[2]).split(/\s*,\s*/).filter(Boolean);
      if (!/^\d{4}-\d{2}$/.test(ym) || !labels.length) return;
      db.draws.push({ time: str(v[0]), ym, labels, ids: str(v[5]).split(",").map((x) => x.trim()),
        tickets: Number(v[3]) || 0, people: Number(v[4]) || 0, perfect: Number(v[6]) || 0 });
    });

    const memberNames = new Set(db.members.map((m) => m.name));
    (excSheet || []).slice(1).forEach((v) => {
      const name = str(v[1]);
      if (!name || memberNames.has(name) || db.exceptions.some((x) => x.name === name)) return;
      db.exceptions.push({ id: str(v[0]) || newId("x"), name });
    });

    const fr = fruitSheet;
    if (fr && fr.length) {
      const header = fr[0] || [];
      const monthCol = {};
      for (let c = FRUIT_HEADER.length; c < header.length; c++) {
        const ym = monthKey(header[c]);
        if (ym && !(ym in monthCol)) monthCol[ym] = c;
      }
      fr.slice(1).forEach((v) => {
        const name = str(v[2]), leader = str(v[3]);
        if (!name && !leader) return;
        const counts = {};
        Object.keys(monthCol).forEach((ym) => {
          const x = v[monthCol[ym]];
          if (x !== "" && x != null && isFinite(Number(x))) counts[ym] = Number(x);
        });
        db.fruits.push({ id: str(v[0]) || newId("f"), leaderId: str(v[1]), name, leader, bd: dateKey(v[4]), counts });
      });
    }
    relinkFruits(db); relinkRecords(db);

    const byId = new Map(db.members.map((m) => [m.id, m]));
    const byKey = new Map(db.members.map((m) => [m.team + "\u0000" + m.name, m]));
    let checks = 0;
    Object.keys(sheets).forEach((n) => {
      const mt = /^출석_(\d{4}-\d{2})$/.exec(n.trim());
      if (!mt) return;
      const ym = mt[1], vals = sheets[n], header = vals[0] || [];
      const max = daysIn(ym);
      const dayOfCol = header.map((h, c) => (c >= 3 ? dayOfHeader(h) : null));
      const rec = {};
      vals.slice(1).forEach((v) => {
        const m = byId.get(str(v[0])) || byKey.get(str(v[1]) + "\u0000" + str(v[2]));
        if (!m) return;
        for (let c = 3; c < header.length; c++) {
          const day = dayOfCol[c];
          if (!day || day > max) continue;
          const w = weekday(ym, day);
          if (w < 1 || w > 5) continue;
          const val = normalize(v[c], w === 3);
          if (val) { (rec[m.id] = rec[m.id] || {})[pad(day)] = val; checks++; }
        }
      });
      if (Object.keys(rec).length) db.att[ym] = rec;
    });

    const rs = get(RECORD_SHEET);
    if (rs && rs.length > 1) {
      const rec = db.records, people = new Map();
      rec.min = cleanMin(st[RECORD_MIN]);
      rec.items = (rs[0] || []).slice(3).map(str).filter(Boolean);
      rowsOf(RECORD_WEIGHT_SHEET).forEach((v) => { const w = cleanWeight(v[1]); if (rec.items.includes(str(v[0])) && w !== null) rec.weights[str(v[0])] = w; });
      rec.awards = rowsOf(RECORD_WEIGHT_SHEET).filter((v) => Number(v[2]) > 0).sort((a, b) => a[2] - b[2]).map((v) => str(v[0]));
      const person = (name, key) => {
        const k = recKey(name, key);
        if (!people.has(k)) { const p = { id: newId("r"), name, key, memberId: "", ex: false }; people.set(k, p); rec.people.push(p); }
        return people.get(k);
      };
      rowsOf(RECORD_PEOPLE_SHEET).forEach((v) => {
        if (!str(v[0])) return;
        const p = person(str(v[0]), str(v[1]));
        p.memberId = str(v[2]); p.ex = !!str(v[3]);
      });
      rs.slice(1).forEach((v) => {
        const ym = monthKey(v[0]), name = str(v[1]);
        if (!validYm(ym) || !name) return;
        const p = person(name, str(v[2])), rows = rec.months[ym] = rec.months[ym] || [];
        if (!rows.some((r) => r[0] === p.id)) rows.push([p.id].concat(rec.items.map((_, i) => { const n = numOr(v[3 + i], 0); return n >= 0 ? n : 0; })));
      });
      pruneRecords(db);
    }
    relinkRecords(db);

    const kindOf = (v) => Object.keys(MEET_KINDS).find((k) => MEET_KINDS[k] === str(v));
    const weeksIn = (v) => {
      const out = {};
      let day = "";
      for (const t of lines(v)) {
        const a = /^(\d+)일 (.+)$/.exec(t);
        if (t.startsWith("↳ ")) { if (day) out[day] += "\n" + t.slice(2); } else if (a) out[day = a[1]] = a[2];
      }
      return out;
    };
    const itemRows = rowsOf(MEET_ITEM_SHEET);
    let meetings = 0;
    rowsOf(MEET_SHEET).forEach((v) => {
      const ym = monthKey(v[0]), kind = kindOf(v[1]);
      if (!validYm(ym) || !kind) return;
      const items = itemRows.filter((r) => monthKey(r[0]) === ym && kindOf(r[1]) === kind)
        .map((r) => ({ text: r[2], memo: r[3], every: !!str(r[4]), done: !!str(r[5]), weekly: !!str(r[6]),
          weeks: weeksIn(r[7]), result: r[8],
          team: str(r[9]) ? { text: r[9], ref: r[10], weeks: weeksIn(r[11]) } : null }));
      (db.meetings[ym] = db.meetings[ym] || {})[kind] = cleanMeeting({ date: v[2], place: v[3], closing: v[4], asked: !!str(v[5]), extra: v[6], items });
      meetings++;
    });

    const summary = {
      meetings,
      recordMonths: Object.keys(db.records.months).sort(),
      members: db.members.length, teams: new Set(db.members.map((m) => m.team)).size,
      months: Object.keys(db.att).sort(), checks, draws: db.draws.length,
      fruits: db.fruits.length, exceptions: db.exceptions.length, holidays: db.holidays.length,
      positions: db.members.filter((m) => m.pos).length, joined: db.members.filter((m) => m.joined).length, unread,
    };
    return { db, summary };
  }

  // ---------------------------------------------------------------- 저장소

  /**
   * adapter: {load(): Promise<db|undefined>, save(db): Promise}
   * 고치는 일은 한 번에 하나씩 차례로 합니다(mutate). 저장에 실패하면 고치기 전으로 되돌립니다.
   * 돌려주는 값은 복사본이라 화면이 고쳐도 저장소는 바뀌지 않습니다.
   */
  function createStore(adapter) {
    let db = null;
    const ready = Promise.resolve().then(() => adapter.load()).then((d) => { db = upgrade(d); });
    let chain = ready;

    function mutate(fn) {
      const run = chain.then(async () => {
        const before = JSON.stringify(db);
        try {
          const r = fn();
          await adapter.save(db);
          return clone(r);
        } catch (e) {
          db = JSON.parse(before);
          throw e;
        }
      });
      chain = run.catch(() => {});
      return run;
    }
    function read(fn) { return chain.then(() => clone(fn())); }

    function findMember(id) {
      const m = db.members.find((x) => x.id === id);
      if (!m) throw new Error("명단에 없는 사람이에요. 새로고침해 주세요.");
      return m;
    }
    function findRecordPerson(id) {
      const p = db.records.people.find((x) => x.id === id);
      if (!p) throw new Error("그 사람의 기록을 찾지 못했어요. 새로고침해 주세요.");
      return p;
    }
    function findFruit(id) {
      const f = db.fruits.find((x) => x.id === id);
      if (!f) throw new Error("그 줄을 찾지 못했어요. 새로고침해 주세요.");
      return f;
    }

    const store = {
      ready,

      getState(ym) {
        checkYm(ym);
        return read(() => ({
          members: db.members.map((m) => ({ id: m.id, team: m.team, dept: m.dept, name: m.name, role: m.role,
            pos: m.pos || "", joined: m.joined || "", order: m.order })),
          att: db.att[ym] || {},
          points: points(db.settings),
          startDate: db.settings.startDate || "",
          holidays: db.holidays,
          drawCfg: drawCfg(db.settings),
          draws: readDraws(db, ym),
          pastWinners: pastWinners(db, ym, db.settings.excludeMonths),
          teamAlias: db.teamAlias,
          fruits: fruitView(db),
          fruitExceptions: db.exceptions.map((x) => ({ id: x.id, name: x.name })),
          records: db.records,
          meetings: db.meetings,
          lastBackup: db.meta.lastBackup || "",
        }));
      },

      setCheck(ym, id, dd, value) {
        checkYm(ym);
        const day = Number(dd);
        if (!(day >= 1 && day <= daysIn(ym))) return Promise.reject(new Error("날짜가 올바르지 않아요."));
        value = String(value || "").toUpperCase();
        if (!/^(P|M)?W?$/.test(value)) return Promise.reject(new Error("P와 M은 하루에 하나만 체크할 수 있어요."));
        const w = weekday(ym, day);
        if (w < 1 || w > 5) return Promise.reject(new Error("주말은 체크할 수 없어요."));
        if (w !== 3 && value.indexOf("W") >= 0) return Promise.reject(new Error("W는 수요일에만 체크해요."));
        if (isFuture(ym, day)) return Promise.reject(new Error("아직 오지 않은 날이에요."));
        return mutate(() => {
          const m = findMember(id);
          if (m.joined && ym + "-" + pad(day) < m.joined) throw new Error("가입일(" + m.joined + ") 전이에요.");
          const month = db.att[ym] = db.att[ym] || {};
          const rec = month[id] = month[id] || {};
          if (value) rec[pad(day)] = value; else delete rec[pad(day)];
          if (!Object.keys(rec).length) delete month[id];
          if (!Object.keys(month).length) delete db.att[ym];
          return true;
        });
      },

      saveMember(m) {
        let body;
        try { body = cleanMember(m); } catch (e) { return Promise.reject(e); }
        return mutate(() => {
          if (m && m.id) {
            const cur = db.members.find((x) => x.id === m.id);
            if (!cur) throw new Error("명단에서 그 사람을 찾지 못했어요. 새로고침해 주세요.");
            Object.assign(cur, body);
            relinkFruits(db); relinkRecords(db);
            return cur.id;
          }
          const id = newId("m");
          db.members.push(Object.assign({ id }, body, { order: Date.now() }));
          relinkFruits(db); relinkRecords(db);
          return id;
        });
      },

      /** 명단에서 빼면 그 사람의 출석과, 그 사람이 회원인 🍇 줄도 지웁니다. */
      deleteMember(id) {
        return mutate(() => {
          if (!db.members.some((x) => x.id === id)) return { ok: true, fruits: 0 };
          const before = db.fruits.length;
          db.fruits = db.fruits.filter((f) => f.leaderId !== id);
          db.members = db.members.filter((x) => x.id !== id);
          for (const ym of Object.keys(db.att)) {
            delete db.att[ym][id];
            if (!Object.keys(db.att[ym]).length) delete db.att[ym];
          }
          relinkFruits(db); relinkRecords(db);
          return { ok: true, fruits: before - db.fruits.length };
        });
      },

      bulkAdd(list) {
        if (!Array.isArray(list) || !list.length) return Promise.reject(new Error("추가할 사람이 없어요."));
        let rows;
        try { rows = list.map(cleanMember); } catch (e) { return Promise.reject(e); }
        return mutate(() => {
          const base = Date.now();
          rows.forEach((b, i) => db.members.push(Object.assign({ id: newId("m") }, b, { order: base + i })));
          relinkFruits(db); relinkRecords(db);
          return rows.length;
        });
      },

      savePoints(pts) {
        return mutate(() => {
          const s = db.settings;
          s.aMember = numOr(pts && pts.aMember, DEFAULT_POINTS.aMember);
          s.aLeader = numOr(pts && pts.aLeader, DEFAULT_POINTS.aLeader);
          s.b = numOr(pts && pts.b, DEFAULT_POINTS.b);
          if (pts && pts.startDate !== undefined) {
            const sd = String(pts.startDate || "").trim();
            if (sd && !dateKey(sd)) throw new Error("시작일은 2026-11-12처럼 적어주세요.");
            s.startDate = dateKey(sd);
          }
          return { points: points(s), startDate: s.startDate };
        });
      },

      saveDrawCfg(cfg) {
        return mutate(() => {
          db.settings.perfectMul = cleanMul(cfg && cfg.perfectMul);
          db.settings.excludeMonths = cleanExcl(cfg && cfg.excludeMonths);
          return drawCfg(db.settings);
        });
      },

      /** map = { '1팀': '기획팀', ... }. 빈 별칭은 지웁니다. */
      saveTeamAlias(map) {
        return mutate(() => {
          Object.keys(map || {}).forEach((t) => {
            const team = String(t).trim().slice(0, 40);
            const alias = String(map[t] == null ? "" : map[t]).trim().slice(0, 40);
            if (!team) return;
            if (alias) db.teamAlias[team] = alias; else delete db.teamAlias[team];
          });
          return db.teamAlias;
        });
      },

      toggleHoliday(ym, dd) {
        checkYm(ym);
        const key = ym + "-" + pad(Number(dd));
        return mutate(() => {
          const i = db.holidays.indexOf(key);
          if (i >= 0) db.holidays.splice(i, 1); else db.holidays.push(key);
          db.holidays.sort();
          return db.holidays;
        });
      },

      /** 추첨 결과를 한 줄 남기고 그 달 기록(최근 것부터)을 돌려줍니다. winners: [{id, label}] */
      saveDraw(ym, winners, totalTickets, people, perfectCount) {
        checkYm(ym);
        const list = (Array.isArray(winners) ? winners : []).map((w) => ({
          id: String((w && w.id) || "").slice(0, 20), label: String((w && w.label) || "").slice(0, 60) }));
        if (!list.length) return Promise.reject(new Error("당첨자가 없어요."));
        return mutate(() => {
          db.draws.push({ time: stamp(new Date()), ym, labels: list.map((w) => w.label), ids: list.map((w) => w.id),
            tickets: Number(totalTickets) || 0, people: Number(people) || 0, perfect: Number(perfectCount) || 0 });
          return readDraws(db, ym);
        });
      },

      // ---------------- 🍇관리

      /**
       * 한 줄 추가·수정. f = {id?, name, leaderId, bd, ym?, count?}
       * ym이 있으면 그 달 횟수를 씁니다(빈 값이면 지움). 고칠 때 leaderId가 'keep'이면 회원(‘확인’ 줄)를 그대로 둡니다.
       */
      saveFruit(f) {
        const name = String((f && f.name) || "").trim().slice(0, 40);
        if (!name) return Promise.reject(new Error("이름을 적어주세요."));
        const bdRaw = String((f && f.bd) || "").trim(), bd = dateKey(bdRaw);
        if (bdRaw && !bd) return Promise.reject(new Error("시작일은 2026-06-29처럼 적어주세요."));
        const hasCount = !!(f && f.ym);
        let count = "";
        try { if (hasCount) { checkYm(f.ym); count = cleanCount(f.count); } } catch (e) { return Promise.reject(e); }
        return mutate(() => {
          const keep = f.leaderId === "keep" && !!f.id;
          const m = keep ? null : leadersOf(db).find((x) => x.id === f.leaderId);
          if (!keep && !m) throw new Error("회원을 명단(또는 예외)에서 골라주세요.");
          let row;
          if (f.id) row = findFruit(String(f.id));
          else { row = { id: newId("f"), leaderId: "", name: "", leader: "", bd: "", counts: {} }; db.fruits.push(row); }
          row.name = name; row.bd = bd;
          if (!keep) { row.leaderId = m.id; row.leader = m.name; }
          if (hasCount) { if (count === "") delete row.counts[f.ym]; else row.counts[f.ym] = count; }
          return row.id;
        });
      },

      setFruitCount(id, ym, count) {
        let v;
        try { checkYm(ym); v = cleanCount(count); } catch (e) { return Promise.reject(e); }
        return mutate(() => {
          const f = findFruit(id);
          if (v === "") delete f.counts[ym]; else f.counts[ym] = v;
          return true;
        });
      },

      deleteFruit(id) {
        return mutate(() => { db.fruits = db.fruits.filter((x) => x.id !== id); return true; });
      },

      /**
       * 여러 줄 한 번에. list: [{line, name, leader: '홍길동' 또는 '홍길동(1팀)', bd, count}]
       * 회원을 한 사람으로 찾지 못한 줄도 적힌 이름 그대로 저장하고(‘확인’), unknown에 줄 번호를 돌려줍니다.
       */
      bulkAddFruits(ym, list) {
        try { checkYm(ym); } catch (e) { return Promise.reject(e); }
        if (!Array.isArray(list) || !list.length) return Promise.reject(new Error("추가할 줄이 없어요."));
        return mutate(() => {
          const leaders = leadersOf(db);
          const skipped = [], unknown = [];
          let added = 0;
          list.forEach((x, i) => {
            const line = Number(x && x.line) || i + 1;
            const name = String((x && x.name) || "").trim().slice(0, 40);
            const leaderText = String((x && x.leader) || "").trim().slice(0, 40);
            const bd = dateKey(x && x.bd);
            if (!name) { skipped.push({ line, why: "이름 없음" }); return; }
            if (!leaderText) { skipped.push({ line, why: "회원 없음" }); return; }
            if (x.bd && !bd) { skipped.push({ line, why: "시작일 형식" }); return; }
            let c;
            try { c = cleanCount(x.count); } catch (e) { skipped.push({ line, why: "횟수 형식" }); return; }
            const m = resolveLeader(leaderText, leaders);
            if (!m) unknown.push(line);
            db.fruits.push({ id: newId("f"), leaderId: m ? m.id : "", name, leader: m ? m.name : leaderText, bd,
              counts: c === "" ? {} : { [ym]: c } });
            added++;
          });
          return { added, skipped, unknown };
        });
      },

      /** 예외 회원 추가. 명단에 같은 이름이 있으면 받지 않습니다. 그 이름의 ‘확인’ 줄은 바로 잇습니다. */
      addFruitException(name) {
        const n = String(name || "").trim().replace(/\s*\(.+\)$/, "").trim().slice(0, 40);
        if (!n) return Promise.reject(new Error("이름을 적어주세요."));
        return mutate(() => {
          if (db.members.some((x) => x.name === n)) throw new Error("명단에 ‘" + n + "’ 님이 있어요. 예외 없이 명단에서 고르면 됩니다.");
          if (db.exceptions.some((x) => x.name === n)) throw new Error("이미 예외에 있는 이름이에요.");
          const id = newId("x");
          db.exceptions.push({ id, name: n });
          relinkFruits(db); relinkRecords(db);
          return { id, linked: db.fruits.filter((f) => f.leaderId === id).length };
        });
      },

      /** 예외 회원 삭제. 그 사람이 회원인 🍇 줄도 함께 지웁니다. */
      deleteFruitException(id) {
        return mutate(() => {
          if (!db.exceptions.some((x) => x.id === id)) return { ok: true, fruits: 0 };
          const before = db.fruits.length;
          db.fruits = db.fruits.filter((f) => f.leaderId !== id);
          db.exceptions = db.exceptions.filter((x) => x.id !== id);
          return { ok: true, fruits: before - db.fruits.length };
        });
      },

      /**
       * 엑셀 양식에서 읽은 한 달 출석을 통째로 넣습니다.
       * people: [{team, dept, name, role, roleGiven, d: {'03': 'P', ...}}]
       * 엑셀에 있는 사람의 그 달 체크는 엑셀 내용으로 바뀌고, 없는 사람은 그대로 둡니다.
       */
      importMonth(ym, people) {
        try { checkYm(ym); } catch (e) { return Promise.reject(e); }
        if (!Array.isArray(people) || !people.length) return Promise.reject(new Error("가져올 사람이 없어요."));
        return mutate(() => {
          const byKey = new Map(db.members.map((m) => [m.team + "\u0000" + m.name, m]));
          const base = Date.now();
          let added = 0;
          const month = db.att[ym] = db.att[ym] || {};
          people.forEach((p, i) => {
            const b = cleanMember(p);
            const key = b.team + "\u0000" + b.name;
            let m = byKey.get(key);
            if (!m) {
              m = Object.assign({ id: newId("m") }, b, { order: base + i });
              db.members.push(m); byKey.set(key, m); added++;
            } else {
              if (p.roleGiven) m.role = b.role;
              if (b.dept) m.dept = b.dept;
            }
            const rec = {};
            for (let d = 1; d <= daysIn(ym); d++) {
              const w = weekday(ym, d);
              if (w < 1 || w > 5) continue;
              const v = normalize((p.d || {})[pad(d)] || "", w === 3);
              if (v) rec[pad(d)] = v;
            }
            if (Object.keys(rec).length) month[m.id] = rec; else delete month[m.id];
          });
          if (!Object.keys(month).length) delete db.att[ym];
          relinkFruits(db); relinkRecords(db);
          return { added, count: people.length };
        });
      },

      // ---------------- 회의 안건

      saveMeeting(ym, kind, m) {
        try { checkYm(ym); } catch (e) { return Promise.reject(e); }
        if (!MEET_KINDS[kind]) return Promise.reject(new Error("회의 종류가 올바르지 않아요."));
        return mutate(() => { (db.meetings[ym] = db.meetings[ym] || {})[kind] = cleanMeeting(m); return db.meetings; });
      },

      // ---------------- 월별 기록

      /** 덧붙이면 어떻게 되는지 미리 봅니다. 저장소는 그대로입니다. */
      previewRecords(parsed) { return read(() => applyRecords(clone(db), parsed)); },
      importRecords(parsed) { return mutate(() => applyRecords(db, parsed)); },
      deleteRecordMonth(ym) {
        return mutate(() => { delete db.records.months[ym]; pruneRecords(db); return true; });
      },
      setRecordMin(v) {
        if (!/^([1-9]|1[0-2])$/.test(str(v))) return Promise.reject(new Error("최소 개월 수는 1~12로 적어주세요."));
        return mutate(() => { db.records.min = Number(v); return db.records.min; });
      },
      /** 항목 비중. 합계에서 차지하는 비율로 쓰므로 합이 100이 아니어도 됩니다. */
      setRecordWeight(item, v) {
        const w = cleanWeight(v);
        if (w === null) return Promise.reject(new Error("비중은 0~100 사이 숫자로 적어주세요."));
        return mutate(() => {
          if (!db.records.items.includes(item)) throw new Error("그 항목을 찾지 못했어요. 새로고침해 주세요.");
          db.records.weights[item] = w;
          if (!weightsOf(db.records).some((x) => x > 0)) throw new Error("비중이 모두 0이면 순위를 매길 수 없어요.");
          return true;
        });
      },
      /** 결산에서 발표할 항목을 차례대로 */
      setRecordAwards(list) {
        return mutate(() => { db.records.awards = list.map(str); return db.records.awards = awardsOf(db.records); });
      },
      setRecordExcluded(id, on) {
        return mutate(() => { findRecordPerson(id).ex = !!on; return true; });
      },
      /** 기록의 사람을 명단의 사람과 잇습니다. */
      linkRecord(id, memberId) {
        return mutate(() => {
          const p = findRecordPerson(id);
          findMember(memberId);
          if (db.records.people.some((x) => x !== p && x.memberId === memberId)) throw new Error("이미 다른 기록과 이어진 사람이에요.");
          p.memberId = memberId;
          relinkRecords(db);
          return true;
        });
      },

      // ---------------- 백업

      /** 백업용 시트 목록. 만든 시각을 ‘마지막 백업’으로 남깁니다. */
      exportSheets() {
        return mutate(() => {
          db.meta.lastBackup = stamp(new Date());
          return dbToSheets(db);
        });
      },

      /** 백업(또는 구글 시트) 엑셀을 읽어 무엇이 들어올지 미리 봅니다. 저장소는 그대로입니다. */
      previewSheets(sheets) {
        try { return Promise.resolve(clone(sheetsToDb(sheets).summary)); } catch (e) { return Promise.reject(e); }
      },

      /** 지금 데이터를 모두 지우고 엑셀 내용으로 바꿉니다. */
      restoreSheets(sheets) {
        let parsed;
        try { parsed = sheetsToDb(sheets); } catch (e) { return Promise.reject(e); }
        return mutate(() => {
          const lastBackup = db.meta.lastBackup;
          db = parsed.db;
          db.meta.lastBackup = lastBackup;
          return parsed.summary;
        });
      },
    };
    return store;
  }

  // ---------------------------------------------------------------- 저장 위치

  /** 브라우저 IndexedDB에 통째로 한 덩어리(db)로 저장합니다. */
  function idbAdapter(name) {
    let opening = null;
    function open() {
      if (!opening) {
        opening = new Promise((res, rej) => {
          if (!root.indexedDB) { rej(new Error("이 브라우저는 저장소(IndexedDB)를 쓸 수 없어요. 사파리 개인정보 보호 브라우징이면 끄고 열어주세요.")); return; }
          const r = root.indexedDB.open(name, 1);
          r.onupgradeneeded = () => r.result.createObjectStore("kv");
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error || new Error("저장소를 열지 못했어요."));
        });
      }
      return opening;
    }
    function tx(mode, fn) {
      return open().then((d) => new Promise((res, rej) => {
        const t = d.transaction("kv", mode);
        const req = fn(t.objectStore("kv"));
        t.oncomplete = () => res(req.result);
        t.onerror = t.onabort = () => rej(t.error || new Error("저장하지 못했어요. 폰 저장 공간을 확인해 주세요."));
      }));
    }
    return {
      load: () => tx("readonly", (s) => s.get("db")),
      save: (db) => tx("readwrite", (s) => s.put(db, "db")),
      // 발표 사진: 백업(엑셀)에는 넣지 않고 이 폰에만 따로 둡니다.
      loadPhoto: () => tx("readonly", (s) => s.get("mvpPhoto")),
      savePhoto: (url) => tx("readwrite", (s) => (url ? s.put(url, "mvpPhoto") : s.delete("mvpPhoto"))),
    };
  }

  /** 시험용: 메모리에만 저장 */
  function memoryAdapter(initial) {
    let saved = initial ? clone(initial) : undefined;
    return { load: () => clone(saved), save: (db) => { saved = clone(db); }, peek: () => clone(saved) };
  }

  /**
   * 연말 결산: 고른 항목마다 그 해 월평균(합계 ÷ 있던 개월 수)이 가장 높은 사람, 마지막은 종합(item: null).
   * 종합은 종합 순위 화면과 같은 점수입니다.
   * 대상은 종합 순위에 드는 사람. 모두 0이면 winners가 빈 배열.
   * 항목에서 같은 값이면 종합 점수가 높은 사람이 1위(tied: 같은 값이던 사람 수). 종합 점수까지 같을 때만 공동 1위.
   */
  function yearAwards(rec, year, members) {
    const ok = rankRecords(rec, year, members).list.filter((x) => x.ok);
    const total = (x) => x.total;
    const best = (item, val) => {
      const top = Math.max(0, ...ok.map(val));
      const same = top > 0 ? ok.filter((x) => top - val(x) < 1e-6) : [], high = Math.max(0, ...same.map(total));
      return { item, value: Math.round(top * 100) / 100, tied: same.length, winners: same.filter((x) => high - total(x) < 1e-6) };
    };
    return { people: ok, list: awardsOf(rec).map((t) => { const i = rec.items.indexOf(t); return best(t, (x) => x.avgs[i]); }).concat(best(null, total)) };
  }

  const lib = { createStore, idbAdapter, memoryAdapter, dbToSheets, sheetsToDb, emptyDb, normalize, dateKey, monthKey, posKey, joinKey, parseRecordSheets, rankRecords, hiddenRecords, yearAwards, awardsOf, meetingOf, meetingText, weekRows, resultLines, noteLines, parseRows, itemRows, pullTeam, lines, MEET_KINDS };
  if (typeof module !== "undefined" && module.exports) module.exports = lib;
  else {
    root.AttStoreLib = lib;
    const adapter = idbAdapter("attendance-app");
    root.AttStore = createStore(adapter);
    root.AttPhoto = { load: adapter.loadPhoto, save: adapter.savePhoto };
  }
})(typeof self !== "undefined" ? self : globalThis);
