// 기기 안 저장소(local/store.js) 시험: node test-store.mjs
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const { createStore, memoryAdapter, dbToSheets, sheetsToDb, emptyDb, dateKey, monthKey, meetingOf, meetingText, weekRows, pullTeam, parseRows } = require("./local/store.js");

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log("ok -", name); }
const fresh = () => { const ad = memoryAdapter(); return { ad, s: createStore(ad) }; };
const sheetsObj = (list) => Object.fromEntries(list);
async function rejects(p, re) { await assert.rejects(p, (e) => re.test(e.message)); }

// 2026-12-02는 수요일, 12-01은 화요일, 12-05는 토요일
await test("빈 저장소에서 시작", async () => {
  const { s } = fresh();
  const st = await s.getState("2026-12");
  assert.deepEqual(st.members, []);
  assert.deepEqual(st.points, { aMember: 3, aLeader: -5, b: 1 });
  assert.deepEqual(st.drawCfg, { perfectMul: 1, excludeMonths: 1 });
});

await test("명단 추가·수정·체크, 저장 내용이 다시 열어도 남음", async () => {
  const { ad, s } = fresh();
  const id = await s.saveMember({ team: "1팀", dept: "가", name: "홍길동", role: "leader" });
  await s.bulkAdd([{ team: "1팀", name: "김철수" }, { team: "2팀", name: "박민수" }]);
  await s.saveMember({ id, team: "1팀", dept: "나", name: "홍길동", role: "leader" });
  await s.setCheck("2026-12", id, "02", "PW");
  await s.setCheck("2026-12", id, "01", "M");
  const again = createStore(memoryAdapter(ad.peek()));
  const st = await again.getState("2026-12");
  assert.equal(st.members.length, 3);
  assert.equal(st.members.find((m) => m.id === id).dept, "나");
  assert.deepEqual(st.att[id], { "01": "M", "02": "PW" });
  await s.setCheck("2026-12", id, "01", "");
  assert.deepEqual((await s.getState("2026-12")).att[id], { "02": "PW" });
});

await test("체크 규칙: 주말·화요일 W·P와 M 같이·미래 날짜는 거절", async () => {
  const { s } = fresh();
  const id = await s.saveMember({ team: "1팀", name: "홍길동" });
  await rejects(s.setCheck("2026-12", id, "05", "P"), /주말/);
  await rejects(s.setCheck("2026-12", id, "01", "PW"), /수요일/);
  await rejects(s.setCheck("2026-12", id, "02", "PM"), /하나만/);
  await rejects(s.setCheck("2099-12", id, "01", "P"), /오지 않은/);
  await rejects(s.setCheck("2026-12", "없는ID", "01", "P"), /명단에 없는/);
});

await test("반환값을 고쳐도 저장소는 그대로(복사본)", async () => {
  const { s } = fresh();
  const id = await s.saveMember({ team: "1팀", name: "홍길동" });
  await s.setCheck("2026-12", id, "01", "P");
  const st = await s.getState("2026-12");
  st.att[id]["01"] = "M"; st.members[0].name = "바뀜";
  const st2 = await s.getState("2026-12");
  assert.equal(st2.att[id]["01"], "P");
  assert.equal(st2.members[0].name, "홍길동");
});

await test("저장 실패하면 고치기 전으로 되돌림", async () => {
  const ad = memoryAdapter();
  let fail = false;
  const s = createStore({ load: ad.load, save: (db) => { if (fail) throw new Error("디스크 가득"); return ad.save(db); } });
  await s.saveMember({ team: "1팀", name: "홍길동" });
  fail = true;
  await rejects(s.saveMember({ team: "1팀", name: "김철수" }), /디스크/);
  fail = false;
  assert.equal((await s.getState("2026-12")).members.length, 1);
});

await test("명단에서 빼면 출석과 그 사람이 회원인 🍇도 지움", async () => {
  const { s } = fresh();
  const a = await s.saveMember({ team: "1팀", name: "홍길동" });
  const b = await s.saveMember({ team: "1팀", name: "김철수" });
  await s.setCheck("2026-12", a, "01", "P");
  await s.saveFruit({ name: "🍇1", leaderId: a });
  await s.saveFruit({ name: "🍇2", leaderId: b });
  const r = await s.deleteMember(a);
  assert.equal(r.fruits, 1);
  const st = await s.getState("2026-12");
  assert.equal(st.att[a], undefined);
  assert.deepEqual(st.fruits.map((f) => f.name), ["🍇2"]);
});

await test("🍇: 여러 줄 추가, 못 찾은 회원은 ‘확인’, 예외 등록하면 이어짐, 예외 삭제하면 줄도 삭제", async () => {
  const { s } = fresh();
  await s.saveMember({ team: "1팀", name: "홍길동" });
  await s.saveMember({ team: "4팀", name: "김동명" });
  await s.saveMember({ team: "6팀", name: "김동명" });
  const r = await s.bulkAddFruits("2026-11", [
    { line: 1, name: "가", leader: "홍길동", count: "3", bd: "2026-06-29" },
    { line: 2, name: "나", leader: "김동명(6팀)", count: "", bd: "" },
    { line: 3, name: "다", leader: "김동명", count: "", bd: "" },
    { line: 4, name: "라", leader: "최예외", count: "1", bd: "" },
    { line: 5, name: "마", leader: "홍길동", count: "x", bd: "" },
  ]);
  assert.equal(r.added, 4);
  assert.deepEqual(r.unknown, [3, 4]);
  assert.deepEqual(r.skipped, [{ line: 5, why: "횟수 형식" }]);
  let st = await s.getState("2026-12");
  const f = (n) => st.fruits.find((x) => x.name === n);
  assert.equal(f("가").counts["2026-11"], 3);
  assert.equal(f("나").leaderId, st.members.find((m) => m.team === "6팀").id);
  assert.equal(f("라").leaderId, "");
  await rejects(s.addFruitException("홍길동"), /명단에/);
  const ex = await s.addFruitException("최예외");
  assert.equal(ex.linked, 1);
  st = await s.getState("2026-12");
  assert.equal(f("라").ext, true);
  const del = await s.deleteFruitException(ex.id);
  assert.equal(del.fruits, 1);
  st = await s.getState("2026-12");
  assert.equal(f("라"), undefined);
});

await test("예외 회원이 나중에 명단에 들어오면 명단 사람으로 옮김", async () => {
  const { s } = fresh();
  const ex = await s.addFruitException("이영희");
  await s.bulkAddFruits("2026-11", [{ line: 1, name: "가", leader: "이영희" }]);
  let st = await s.getState("2026-12");
  assert.equal(st.fruits[0].leaderId, ex.id);
  const id = await s.saveMember({ team: "3팀", name: "이영희" });
  st = await s.getState("2026-12");
  assert.equal(st.fruits[0].leaderId, id);
  assert.equal(st.fruits[0].ext, false);
});

await test("🍇 고치기: keep이면 회원 그대로, 횟수 빈칸이면 지움", async () => {
  const { s } = fresh();
  await s.bulkAddFruits("2026-11", [{ line: 1, name: "가", leader: "모름", count: "2" }]);
  let st = await s.getState("2026-12");
  const id = st.fruits[0].id;
  await s.saveFruit({ id, name: "가2", leaderId: "keep", bd: "2026-01-05", ym: "2026-11", count: "" });
  st = await s.getState("2026-12");
  assert.equal(st.fruits[0].name, "가2");
  assert.equal(st.fruits[0].leader, "모름");
  assert.deepEqual(st.fruits[0].counts, {});
  await s.setFruitCount(id, "2026-11", "7");
  assert.equal((await s.getState("2026-12")).fruits[0].counts["2026-11"], 7);
});

await test("추첨기록과 지난 당첨자(그 달 마지막 추첨만)", async () => {
  const { s } = fresh();
  await s.saveDraw("2026-11", [{ id: "m1", label: "가 (1팀)" }], 10, 5, 1);
  await s.saveDraw("2026-11", [{ id: "m2", label: "나 (1팀)" }, { id: "m3", label: "다 (2팀)" }], 10, 5, 1);
  const st = await s.getState("2026-12");
  assert.deepEqual(st.pastWinners.map((w) => w.id), ["m2", "m3"]);
  const nov = await s.getState("2026-11");
  assert.equal(nov.draws.length, 2);
  assert.deepEqual(nov.draws[0].winners, ["나 (1팀)", "다 (2팀)"]);
});

await test("엑셀 양식 가져오기: 새 사람 추가, 있는 사람 체크 바꿈, 주말·화요일 W 무시", async () => {
  const { s } = fresh();
  const a = await s.saveMember({ team: "1팀", name: "홍길동" });
  await s.setCheck("2026-11", a, "03", "P");
  const r = await s.importMonth("2026-11", [
    { team: "1팀", name: "홍길동", d: { "04": "MW", "05": "M", "07": "P" } },  // 2026-11-04는 수요일
    { team: "2팀", name: "새사람", role: "leader", roleGiven: true, d: { "03": "PW" } },
  ]);
  assert.deepEqual(r, { added: 1, count: 2 });
  const st = await s.getState("2026-11");
  assert.deepEqual(st.att[a], { "04": "MW", "05": "M" });   // 03은 엑셀 내용으로 바뀌어 지워짐, 07은 토요일
  const nb = st.members.find((m) => m.name === "새사람");
  assert.equal(nb.role, "leader");
  assert.deepEqual(st.att[nb.id], { "03": "P" });            // 11/3 화요일이라 W 뺌
});

await test("백업 → 복원하면 같은 내용", async () => {
  const { s } = fresh();
  const a = await s.saveMember({ team: "1팀", dept: "가", name: "홍길동", role: "leader", pos: "l", joined: "2026-03-02" });
  await s.setCheck("2026-12", a, "02", "MW");
  await s.savePoints({ aMember: 2, aLeader: -4, b: 1.5, startDate: "2026-11-12" });
  await s.saveDrawCfg({ perfectMul: 2, excludeMonths: 2 });
  await s.toggleHoliday("2026-12", "03");
  await s.saveTeamAlias({ "1팀": "기획" });
  await s.saveDraw("2026-11", [{ id: a, label: "홍길동 (1팀)" }], 3, 1, 0);
  await s.bulkAddFruits("2026-11", [{ line: 1, name: "🍇", leader: "홍길동", count: "2", bd: "2026-06-29" }]);
  await s.addFruitException("예외분");
  const before = await s.getState("2026-12");
  const sheets = await s.exportSheets();
  assert.ok((await s.getState("2026-12")).lastBackup);

  const { s: s2 } = fresh();
  const sum = await s2.restoreSheets(sheetsObj(sheets));
  assert.equal(sum.members, 1);
  assert.deepEqual(sum.months, ["2026-12"]);
  const after = await s2.getState("2026-12");
  for (const k of ["members", "att", "points", "startDate", "holidays", "drawCfg", "teamAlias", "fruits", "fruitExceptions", "pastWinners"]) {
    assert.deepEqual(after[k], before[k], k);
  }
});

await test("구글 시트에서 받은 엑셀도 읽음 (날짜 칸, 빈 ID, PIN 시트·설정은 버림)", async () => {
  const sheets = {
    "명단": [["ID", "팀", "부서", "이름", "역할", "순서"], ["m1", "1팀", "가", "홍길동", "팀장", 1], ["", "1팀", "", "김철수", "팀원", 2], ["", "", "", "", "", ""]],
    "설정": [["항목", "값", "설명"], ["관리자PIN", "123456", ""], ["PIN사용", "아니오", ""], ["팀원A점수", "3", ""], ["시작일", new Date(2026, 10, 12), ""], ["개근배수", "2", ""]],
    "팀PIN": [["팀", "PIN"], ["1팀", "111111"]],
    "휴일": [["날짜", "메모"], ["2026-12-03", ""], [new Date(2026, 11, 25), ""]],
    "추첨기록": [DRAW_HEADER(), [new Date(2026, 10, 30, 9, 5, 0), new Date(2026, 10, 1), "홍길동 (1팀)", "3", "1", "m1", "0"]],
    // 예전 시트는 탭·머리줄 이름이 달라요 → 머리줄 모양으로 찾는지 시험
    "옛 탭 이름 A": [["ID", "옛ID", "이름", "옛 칸", "옛 날짜", new Date(2026, 10, 1), "2026-10"], ["", "", "🍇", "홍길동", new Date(2026, 5, 29), 3, ""],
      ["", "", "🍇2", "명단밖분", "", "", ""]],
    "옛 탭 이름 B": [["ID", "이름"], ["", "명단밖분"]],
    "출석_2026-12": [["ID", "팀", "이름", "12/1(화)", "12/2(수)"], ["m1", "1팀", "홍길동", "P", "mw"], ["", "1팀", "김철수", "", "W"]],
  };
  const { db, summary } = sheetsToDb(sheets);
  assert.equal(db.members.length, 2);
  assert.ok(db.members[1].id.startsWith("m"));
  assert.equal(db.settings.startDate, "2026-11-12");
  assert.equal(db.settings.perfectMul, 2);
  assert.deepEqual(db.holidays, ["2026-12-03", "2026-12-25"]);
  assert.equal(db.draws[0].ym, "2026-11");
  assert.equal(db.draws[0].time, "2026-11-30 09:05:00");
  assert.equal(db.fruits[0].leaderId, "m1");
  assert.equal(db.fruits[0].bd, "2026-06-29");
  assert.deepEqual(db.fruits[0].counts, { "2026-11": 3 });
  assert.equal(db.exceptions.length, 1);
  assert.equal(db.fruits[1].leaderId, db.exceptions[0].id);   // 예외 회원과 이어짐
  assert.deepEqual(db.att["2026-12"]["m1"], { "01": "P", "02": "MW" });
  assert.deepEqual(db.att["2026-12"][db.members[1].id], { "02": "W" });   // ID 없는 줄은 팀+이름으로
  assert.equal(summary.checks, 3);
  assert.ok(!JSON.stringify(db).includes("123456"));
  assert.ok(!JSON.stringify(db).includes("111111"));
});

await test("직책·가입일: 저장·수정, 잘못된 값 거절, 비워도 됨", async () => {
  const { s } = fresh();
  const id = await s.saveMember({ team: "1팀", name: "홍길동", pos: "s", joined: "2026.3.2" });
  await s.bulkAdd([{ team: "1팀", name: "김철수" }, { team: "1팀", name: "이영희", pos: "L", joined: "" }]);
  const get = async (n) => (await s.getState("2026-12")).members.find((m) => m.name === n);
  assert.deepEqual([(await get("홍길동")).pos, (await get("홍길동")).joined], ["s", "2026-03-02"]);
  assert.deepEqual([(await get("김철수")).pos, (await get("김철수")).joined], ["", ""]);
  assert.equal((await get("이영희")).pos, "L");
  await rejects(s.saveMember({ id, team: "1팀", name: "홍길동", pos: "XYZ" }), /직책/);
  await rejects(s.saveMember({ id, team: "1팀", name: "홍길동", joined: "2026-02-30" }), /가입일/);
  // 월별 엑셀 올리기는 직책·가입일을 건드리지 않음
  await s.importMonth("2026-11", [{ team: "1팀", name: "홍길동", role: "leader", roleGiven: true, d: {} }]);
  assert.deepEqual([(await get("홍길동")).role, (await get("홍길동")).pos, (await get("홍길동")).joined], ["leader", "s", "2026-03-02"]);
  await s.saveMember({ id, team: "1팀", name: "홍길동", pos: "", joined: "" });
  assert.deepEqual([(await get("홍길동")).pos, (await get("홍길동")).joined], ["", ""]);
});

await test("예전 직책 이름 SGL·LGL은 S·L로 (폰에 저장된 것, 예전 백업)", async () => {
  const mem = (id, pos) => ({ id, team: "1팀", dept: "", name: id, role: "member", pos, joined: "", order: 1 });
  const s = createStore(memoryAdapter({ v: 1, members: [mem("a", "SGL"), mem("b", "LGL"), mem("c", "l")] }));
  assert.deepEqual((await s.getState("2026-12")).members.map((m) => m.pos), ["S", "L", "l"]);
  const { db } = sheetsToDb({ "명단": [["ID", "팀", "부서", "이름", "역할", "순서", "직책", "가입일"], ["a", "1팀", "", "가", "", 1, "LGL", ""]] });
  assert.equal(db.members[0].pos, "L");
});

await test("가입일 전 날은 체크 거절, 당일부터 됨", async () => {
  const { s } = fresh();
  const id = await s.saveMember({ team: "1팀", name: "홍길동", joined: "2026-12-02" });
  await rejects(s.setCheck("2026-12", id, "01", "P"), /가입일/);
  await s.setCheck("2026-12", id, "02", "PW");
});

await test("직책·가입일 칸이 생기기 전에 저장한 명단도 그대로 열림", async () => {
  const s = createStore(memoryAdapter({ v: 1, members: [{ id: "m1", team: "1팀", dept: "가", name: "홍길동", role: "member", order: 1 }] }));
  const m = (await s.getState("2026-12")).members[0];
  assert.deepEqual(m, { id: "m1", team: "1팀", dept: "가", name: "홍길동", role: "member", pos: "", joined: "", order: 1 });
  const roster = sheetsObj(await s.exportSheets())["명단"];
  assert.deepEqual(roster[1], ["m1", "1팀", "가", "홍길동", "팀원", 1, "", ""]);
});

await test("백업 엑셀의 직책·가입일: 실제 엑셀 날짜 칸도 같은 날로, 못 읽은 칸은 알려줌", async () => {
  const XLSX = require("./local/vendor/xlsx.full.min.js");
  const ws = XLSX.utils.aoa_to_sheet([["ID", "팀", "부서", "이름", "역할", "순서", "직책", "가입일"],
    ["m1", "1팀", "", "홍길동", "팀원", 1, "l", null], ["m2", "1팀", "", "김철수", "팀원", 2, "부장", "작년 봄"]]);
  ws.H2 = { t: "n", v: 46357, z: "yyyy-mm-dd" };   // 엑셀에서 2026-12-01
  const buf = XLSX.write({ SheetNames: ["명단"], Sheets: { "명단": ws } }, { type: "buffer", bookType: "xlsx" });
  const rows = XLSX.utils.sheet_to_json(XLSX.read(buf, { cellDates: true }).Sheets["명단"], { header: 1, raw: true, defval: "" });
  const { db, summary } = sheetsToDb({ "명단": rows });
  assert.deepEqual([db.members[0].pos, db.members[0].joined], ["l", "2026-12-01"]);
  assert.deepEqual([db.members[1].pos, db.members[1].joined], ["", ""]);
  assert.deepEqual([summary.positions, summary.joined, summary.unread.length], [1, 1, 2]);
});

await test("날짜 칸이 52초 이르게 읽혀도(한국 시간대) 원래 날", async () => {
  const early = new Date(2026, 10, 30, 23, 59, 8);
  assert.equal(dateKey(early), "2026-12-01");
  assert.equal(monthKey(early), "2026-12");
  assert.equal(dateKey(new Date(2026, 11, 1)), "2026-12-01");
});

await test("명단 시트가 없는 파일은 거절", async () => {
  assert.throws(() => sheetsToDb({ Sheet1: [["a"]] }), /명단/);
  const { s } = fresh();
  await rejects(s.restoreSheets({ Sheet1: [["a"]] }), /명단/);
});

function DRAW_HEADER() { return ["추첨 시각", "월", "당첨자", "전체 응모권", "참가자 수", "당첨자ID", "개근자 수"]; }
await test("회의: 매달 안건·장소 이어받기, 못 끝낸 안건 넘기기, 백업에서 되살리기", async () => {
  const { ad, s } = fresh();
  const all = await s.saveMeeting("2026-12", "team", { date: "2026-12-13", place: " 2층 ", closing: "끝", items: [
    { text: "가", memo: "메모", every: true, done: true }, { text: "나", done: true }, { text: "다", memo: "꼭" }, { text: "  " }] });
  assert.deepEqual(all["2026-12"].team.items.map((x) => x.text), ["가", "나", "다"]);
  const { m, prevYm, carry } = meetingOf(all, "2027-02", "team");   // 1월을 건너뛰어도 12월에서
  assert.deepEqual([m.date, m.place, m.closing, prevYm], ["", "2층", "끝", "2026-12"]);
  assert.deepEqual(m.items.map((x) => [x.text, x.memo, x.every, x.done]), [["가", "", true, false]]);
  assert.deepEqual(carry.map((x) => x.text), ["다"]);
  assert.deepEqual([meetingOf(all, "2027-02", "exec").m.items, meetingOf(all, "2026-11", "team").prevYm], [[], ""]);
  const next = await s.saveMeeting("2027-02", "team", { ...m, asked: true });
  assert.deepEqual(meetingOf(next, "2027-02", "team").carry, []);
  await rejects(s.saveMeeting("2027-02", "x", m), /종류/);
  await s.saveMember({ team: "1팀", name: "홍길동" });
  const back = sheetsToDb(sheetsObj(dbToSheets(ad.peek())));
  const bare = (d) => JSON.parse(JSON.stringify(d, (k, v) => (k === "id" ? undefined : v)));
  assert.deepEqual(bare(back.db.meetings), bare(ad.peek().meetings));
  assert.equal(back.summary.meetings, 2);
  assert.deepEqual((await createStore(memoryAdapter({ v: 1, members: [] })).getState("2026-12")).meetings, {});   // 예전 데이터
});

await test("회의 글자 공지", () => {
  const t = meetingText({ date: "2027-01-10", place: "2층", closing: "꼭 오세요", items: [{ text: "가", memo: "나" }, { text: "다", memo: "" }] }, "2027-01", "team");
  assert.equal(t, "[1월 팀회의 안건]\n1월 10일 (일) · 2층\n\n1. 가\n  - 나\n\n2. 다\n\n꼭 오세요");
  assert.equal(meetingText({ date: "", place: "", closing: "", items: [{ text: "가" }] }, "2027-01", "exec"), "[1월 임원진회의 안건]\n\n1. 가");
});

await test("회의: 수요일별로 적기 — 그 달 수요일, 휴일·미정, 다음 달엔 빈칸, 백업", async () => {
  const { ad, s } = fresh();
  await s.saveMember({ team: "1팀", name: "홍길동" });
  const all = await s.saveMeeting("2027-01", "team", { items: [{ text: "가", every: true, weekly: true, weeks: { 6: " 하나 ", 13: "", 27: "2일 넷", x: "버림" } }, { text: "나", weekly: true, weeks: { 6: "다" } }] });
  const x = all["2027-01"].team.items[0];
  assert.deepEqual(x.weeks, { 6: "하나", 27: "2일 넷" });
  assert.deepEqual(weekRows(x, "2027-01", new Set(["2027-01-20"])).map((r) => [r.label, r.text, r.off]), [["1/6", "하나", false], ["1/13", "", false], ["1/20", "", true], ["1/27", "2일 넷", false]]);
  assert.match(meetingText(all["2027-01"].team, "2027-01", "team", new Set(["2027-01-20"])), /1\. 가\n  - 1\/6 하나\n  - 1\/13 미정\n  - 1\/20 휴일\n  - 1\/27 2일 넷\n/);
  const n = meetingOf(all, "2027-02", "team");
  assert.deepEqual([n.m.items[0].weekly, n.m.items[0].weeks, n.carry[0].weeks], [true, {}, {}]);
  const back = sheetsToDb(sheetsObj(dbToSheets(ad.peek()))).db.meetings["2027-01"].team.items;
  assert.deepEqual(back.map((y) => [y.weekly, y.weeks]), [[true, x.weeks], [true, { 6: "다" }]]);
});

await test("회의 결과: 정한 내용·전달사항, 다음 달엔 빈칸, 백업", async () => {
  const { ad, s } = fresh();
  await s.saveMember({ team: "1팀", name: "홍길동" });
  const all = await s.saveMeeting("2027-01", "exec", { date: "2027-01-03", place: "2층", closing: "꼭", extra: " 하나\n\n둘 ", items: [
    { text: "가", memo: "메모", every: true, result: "첫 줄\n 둘째 줄 " }, { text: "나", done: true }, { text: "다" }, { text: "라", weekly: true, weeks: { 6: "마" } }] });
  const m = all["2027-01"].exec, t = meetingText(m, "2027-01", "exec", new Set(), true);
  assert.equal(t, "[1월 임원진회의 결과]\n1월 3일 (일)\n\n1. 가\n  - 첫 줄\n  - 둘째 줄\n\n2. 나\n  - 완료\n\n3. 다\n  - 다음에 이어서\n\n4. 라\n  - 1/6 마\n  - 1/13 미정\n  - 1/20 미정\n  - 1/27 미정\n\n[전달사항]\n하나\n둘");
  assert.ok(!/메모|꼭|2층/.test(t) && !/첫 줄|전달/.test(meetingText(m, "2027-01", "exec")));
  const n = meetingOf(all, "2027-02", "exec");
  assert.deepEqual([n.m.extra, n.m.items.map((x) => x.result), n.carry.map((x) => x.result)], ["", [""], ["", ""]]);
  const back = sheetsToDb(sheetsObj(dbToSheets(ad.peek()))).db.meetings["2027-01"].exec;
  assert.deepEqual([back.extra, back.items.map((x) => x.result)], ["하나\n둘", ["첫 줄\n둘째 줄", "", "", ""]]);
});

await test("임원진회의로 팀회의 가져오기: 합치기, 다시 가져와도 적은 것은 그대로, 백업 뒤에도", async () => {
  const { ad, s } = fresh();
  await s.saveMember({ team: "1팀", name: "홍길동" });
  let all = await s.saveMeeting("2027-01", "team", { items: [{ text: "가", weekly: true, weeks: { 6: "하나", 13: "둘" }, every: true }, { text: "나", result: "정함\n더" }, { text: "다" }, { text: "라" }] });
  all = await s.saveMeeting("2027-01", "exec", { items: [{ text: "추가" }, { text: "나", every: true, memo: "메모" }] });
  const T = () => all["2027-01"].team, names = (m) => m.items.map((x) => x.text);
  let e = pullTeam(all["2027-01"].exec, T());
  assert.deepEqual(names(e), ["가", "추가", "나", "다", "라"]);   // 같은 이름은 하나로
  assert.deepEqual([e.items[0].weeks, e.items[2].every, e.items[2].team.ref, e.items[3].team.ref], [{ 6: "하나", 13: "둘" }, true, "정함\n더", "다음에 이어서"]);
  assert.deepEqual(all["2027-01"].exec.items.map((x) => x.team), [null, null]);   // 원래 것은 그대로
  assert.match(meetingText(e, "2027-01", "exec"), /3\. 나\n  - 메모\n  - 팀회의에서 정한 내용\n      정함\n      더\n/);
  assert.match(meetingText(e, "2027-01", "exec", null, true), /2\. 추가\n  - 다음에 이어서\n\n3\. 나\n  - 정함\n  - 더\n\n4\. 다\n  - 다음에 이어서/);
  e.items[0].weeks[13] = "고침"; e.items[3].result = "임원 결과";
  all = await s.saveMeeting("2027-01", "exec", e);
  const dated = { ...T(), date: "2027-01-10", place: "2층" };   // 날짜·장소는 비어 있을 때만 팀회의와 같게
  assert.deepEqual([pullTeam(e, dated).date, pullTeam(e, dated).place, pullTeam({ ...e, date: "2027-01-17", place: "3층" }, dated).date], ["2027-01-10", "2층", "2027-01-17"]);
  // 백업에서 되살려 ID가 바뀌어도 이어집니다.
  const back = createStore(memoryAdapter(sheetsToDb(sheetsObj(dbToSheets(ad.peek()))).db));
  all = (await back.getState("2027-01")).meetings;
  const t2 = T(); t2.items[0].weeks = { 6: "새 하나", 13: "새 둘", 20: "셋" }; t2.items[1].result = "바뀜"; t2.items.splice(2, 2); t2.items.push({ id: "z", text: "마" });
  e = pullTeam(all["2027-01"].exec, t2);
  assert.deepEqual(names(e), ["가", "추가", "나", "다", "마"]);   // 라는 손대지 않아 빠지고, 다는 결과가 있어 남음
  assert.deepEqual([e.items[0].weeks, e.items[2].team.ref, e.items[3].result], [{ 6: "새 하나", 13: "고침", 20: "셋" }, "바뀜", "임원 결과"]);
  assert.deepEqual(pullTeam(e, t2), e);   // 한 번 더 눌러도 같음
  all = await back.saveMeeting("2027-01", "exec", e);
  const n = meetingOf(all, "2027-02", "exec");
  assert.deepEqual([n.m.items.map((x) => [x.text, x.team]), n.carry.map((x) => x.text)], [[["나", null]], ["추가"]]);
});

await test("회의 내용 구분: 시기 묶음, 이름: 내용, 수요일 여러 줄, 백업", async () => {
  const P = (v, ...a) => parseRows(v, ...a).map((r) => [r.k, r.d, r.label || "", r.text]);
  assert.deepEqual(P("담당: 갑\n시기: 2월\n내용 : 하나\n그냥\n시기: 3월\n방법：둘"), [["pair", 0, "담당", "갑"], ["head", 0, "", "2월"], ["pair", 1, "내용", "하나"], ["text", 1, "", "그냥"], ["head", 0, "", "3월"], ["pair", 1, "방법", "둘"]]);
  assert.deepEqual(P("오후 2:30 모임\nhttps://a.b\n담당:\n내용:\n다음 줄에 적음\n장소: "), [["text", 0, "", "오후 2:30 모임"], ["text", 0, "", "https://a.b"], ["pair", 0, "내용", "다음 줄에 적음"]]);
  assert.deepEqual(P("제목: 1팀\n내용: 하나\n시기: 3월\n둘"), [["head", 0, "", "1팀"], ["pair", 1, "내용", "하나"], ["head", 0, "", "3월"], ["text", 1, "", "둘"]]);
  assert.deepEqual(P("제목: 1부\n담당: 갑\n시기: 저녁", 1, true), [["head", 1, "", "1부"], ["pair", 2, "담당", "갑"], ["pair", 2, "시기", "저녁"]]);
  assert.deepEqual(parseRows("제목: 1부: 식사\n담당: 갑\n시기: 2월 : 시작\n시기: 오후 2:30\n제목: https://a.b"), [{ k: "head", d: 0, text: "1부", side: "식사" }, { k: "pair", d: 1, label: "담당", text: "갑" },
    { k: "head", d: 0, text: "2월", side: "시작" }, { k: "head", d: 0, text: "오후 2:30" }, { k: "head", d: 0, text: "https://a.b" }]);
  assert.match(meetingText({ date: "", items: [{ text: "가", result: "제목: 1부: 식사\n담당: 갑" }] }, "2027-01", "team", null, true), /  - 1부: 식사\n      담당: 갑$/);
  assert.deepEqual(P("시작: 10:30"), [["pair", 0, "시작", "10:30"]]);
  const { ad, s } = fresh();
  await s.saveMember({ team: "1팀", name: "홍길동" });
  const weeks = { 6: "나눔: 하나\n3일 전 준비\n담당: 갑", 13: "모임", 20: "담당: " };
  let all = await s.saveMeeting("2027-01", "team", { items: [{ text: "가", weekly: true, weeks }, { text: "나", memo: "시기: 2월\n내용: 둘", result: "시기: 3월\n담당: 을" }, { text: "다", result: "내용: " }] });
  const m = all["2027-01"].team;
  assert.equal(meetingText(m, "2027-01", "team", new Set(), true), "[1월 팀회의 결과]\n\n1. 가\n  - 1/6\n      나눔: 하나\n      3일 전 준비\n      담당: 갑\n  - 1/13 모임\n  - 1/20 미정\n  - 1/27 미정\n\n2. 나\n  - 3월\n      담당: 을\n\n3. 다\n  - 다음에 이어서");
  all = await s.saveMeeting("2027-01", "exec", pullTeam({ items: [] }, m));
  assert.match(meetingText(all["2027-01"].exec, "2027-01", "exec"), /2\. 나\n  - 팀회의에서 정한 내용\n      3월\n          담당: 을\n\n3\. 다\n  - 팀회의: 다음에 이어서/);
  const back = sheetsToDb(sheetsObj(dbToSheets(ad.peek()))).db.meetings["2027-01"];
  assert.deepEqual([back.team.items[0].weeks, back.exec.items[0].team.weeks, back.team.items[1].memo], [m.items[0].weeks, m.items[0].weeks, "시기: 2월\n내용: 둘"]);
});

await test("앱 버전: index.html과 sw.js가 같음", () => {
  const read = (f) => readFileSync(new URL("./local/" + f, import.meta.url), "utf8");
  assert.equal(/APP_VERSION = "([^"]+)"/.exec(read("index.html"))[1], /const VERSION = "([^"]+)"/.exec(read("sw.js"))[1]);
});

void emptyDb; void dbToSheets;
console.log("\n" + passed + "개 통과");
