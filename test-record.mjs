// 월별 기록 시험: node test-record.mjs  (이름과 숫자는 모두 지어낸 것)
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { createStore, memoryAdapter, dbToSheets, sheetsToDb, parseRecordSheets, rankRecords, yearAwards } = require("./local/store.js");
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log("ok -", name); }
const HEAD = ["No.", "번호", "이름", "시작", "끝", "가", "나"];
const sheet = (title, ...rows) => [[title], ["설명"], HEAD, ...rows.map(([name, key, a, b], i) => [i + 1, key + "0-**", name, "2026-…", "", a, b]), ["합계", "", "", "", "", 99, 99]];
const fresh = () => { const ad = memoryAdapter(); return { ad, s: createStore(ad) }; };
const recs = async (s) => (await s.getState("2026-12")).records;

await test("달·항목·합계 줄·순위제외·순위표 시트", () => {
  const p = parseRecordSheets({
    "순위표": [["12월 명단 기준"], ["순위", "이름", "번호", "합"], [1, "갑", "A1", 3]],
    "사람": [["이름", "번호", "순위제외"], ["을", "B10-**", "O"], ["갑", "A10-**", ""]],
    "2월": sheet("2026년 2월 현황", ["갑", "A1", "1,000", 2]), "1월": sheet("2026년 1월 현황", ["갑", "A1", 1, "?"], ...["가1", "가2", "가3", "가4", "가5"].map((n, i) => [n, "K" + i, i, i])) }, "x.xlsx");
  assert.deepEqual(p.months.map((m) => [m.ym, m.items, m.rows.length]), [["2026-01", ["가", "나"], 6], ["2026-02", ["가", "나"], 1]]);
  assert.deepEqual(p.months[1].rows[0].values, [1000, 2]);
  assert.deepEqual(p.exclude, [{ name: "을", key: "B10-**" }]);
  assert.equal(p.unread.length, 1);
});
await test("달을 모르면 빈 값, 파일 이름의 연도도 사용, 백업 파일은 거절", () => {
  assert.equal(parseRecordSheets({ Sheet1: sheet("현황", ["갑", "A1", 1, 2]) }, "x.xlsx").months[0].ym, "");
  assert.equal(parseRecordSheets({ "3월": sheet("현황", ["갑", "A1", 1, 2]) }, "2027_x.xlsx").months[0].ym, "2027-03");
  assert.throws(() => parseRecordSheets({ "명단": [["ID"]] }, ""), /백업/);
  assert.throws(() => parseRecordSheets({ a: [["b"]] }, ""), /찾지 못/);
});
await test("한 달씩 덧붙이기: 다른 달은 그대로, 같은 달은 교체, 빠진 사람은 최근 명단 기준", async () => {
  const { s } = fresh();
  const imp = (o) => s.importRecords(parseRecordSheets(o, ""));
  const r1 = await imp({ "1월": sheet("2026년 1월", ["갑", "A1", 1, 1], ["떠남", "Z", 1, 1]), "2월": sheet("2026년 2월", ["갑", "A1", 3, 1], ["을", "B1", 5, 0]) });
  assert.equal(r1.skipped, 1);
  const before = await recs(s);
  const parsed = parseRecordSheets({ "3월": sheet("2026년 3월", ["갑", "A9", 2, 2], ["병", "C1", 1, 1]) }, "");
  const pv = await s.previewRecords(parsed);
  assert.deepEqual(await recs(s), before);
  assert.deepEqual([pv.added, pv.changedKey.length, pv.missing.sort()], [["병"], 1, ["갑", "을"]]);
  await s.importRecords(parsed);
  const after = await recs(s);
  assert.deepEqual(after.months["2026-01"], before.months["2026-01"]);
  assert.deepEqual(Object.keys(after.months).length, 3);
  const r = await imp({ "3월": sheet("2026년 3월", ["갑", "A1", 7, 2]) });
  assert.equal(r.months[0].replaced, true);
  const fixed = await recs(s);
  assert.equal(fixed.months["2026-03"].length, 1);
  assert.equal(fixed.people.length, 2);
  await s.deleteRecordMonth("2026-03");
  assert.deepEqual((await recs(s)).months, before.months);
});
await test("순위: 100점제·비중·제외·최소 개월(연초에는 저장된 달 수까지)", async () => {
  const { s } = fresh();
  await s.importRecords(parseRecordSheets({ "1월": sheet("2026년 1월", ["갑", "1", 4, 1], ["을", "2", 2, 5], ["병", "3", 10, 10], ["정", "4", 0, 0]) }, ""));
  const rank = async () => { const r = rankRecords(await recs(s), "2026"); return r.list.map((x) => [x.p.name, x.rank, x.total]); };
  assert.equal(rankRecords(await recs(s), "2026").min, 1);
  assert.deepEqual(await rank(), [["병", 1, 100], ["을", 2, 35], ["갑", 3, 25], ["정", 4, 0]]);
  await s.setRecordWeight("가", 3);
  assert.deepEqual(await rank(), [["병", 1, 100], ["갑", 2, 32.5], ["을", 3, 27.5], ["정", 4, 0]]);
  await s.setRecordExcluded((await recs(s)).people.find((p) => p.name === "병").id, true);   // 최고점 기준도 남은 사람으로
  assert.deepEqual(await rank(), [["갑", 1, 80], ["을", 2, 62.5], ["정", 3, 0], ["병", null, null]]);
  await s.setRecordWeight("가", 0);
  assert.deepEqual((await rank())[0], ["을", 1, 100]);
  await assert.rejects(s.setRecordWeight("나", 0), /모두 0/);
  await assert.rejects(s.setRecordWeight("나", "x"), /0~100/);
  await assert.rejects(s.setRecordWeight("나", ""), /0~100/);
  assert.deepEqual((await recs(s)).weights, { "가": 0 });
});
await test("비중이 없던 버전에서 저장한 기록·백업도 그대로 열림(비중 1)", async () => {
  const { ad, s } = fresh();
  await s.importRecords(parseRecordSheets({ "1월": sheet("2026년 1월", ["갑", "1", 4, 1]) }, ""));
  const old = ad.peek(); delete old.records.weights;
  const again = createStore(memoryAdapter(old));
  const r = await recs(again);
  assert.deepEqual([Object.keys(r.months), rankRecords(r, "2026").weights], [["2026-01"], [1, 1]]);
  const sh = Object.fromEntries(dbToSheets(ad.peek())); delete sh["월별기록비중"];
  assert.deepEqual(rankRecords(sheetsToDb(sh).db.records, "2026").weights, [1, 1]);
});
await test("명단 잇기: 이름이 하나면 자동, 동명이인은 직접, 하나를 고르면 나머지도", async () => {
  const { s } = fresh();
  await s.bulkAdd([{ team: "1팀", name: "갑" }, { team: "1팀", name: "을" }, { team: "2팀", name: "을" }]);
  const r = await s.importRecords(parseRecordSheets({ "1월": sheet("2026년 1월", ["갑", "1", 1, 1], ["을", "2", 1, 1], ["을", "3", 1, 1]) }, ""));
  assert.equal(r.unlinked, 2);
  const st = await s.getState("2026-12"), p = st.records.people.find((x) => x.key === "20-**"), m = st.members.find((x) => x.name === "을" && x.team === "2팀");
  await s.linkRecord(p.id, m.id);
  const st2 = await s.getState("2026-12");
  assert.equal(st2.records.people.every((x) => x.memberId), true);
  await s.deleteMember(m.id);
  assert.equal((await recs(s)).people.find((x) => x.key === "20-**").memberId, "");
  assert.equal((await recs(s)).months["2026-01"].length, 3);
});
await test("출석부 명단에 없는 사람은 순위·100점 기준에서 빠지고, 명단에 넣으면 다시 나옴", async () => {
  const { s } = fresh();
  await s.bulkAdd([{ team: "1팀", name: "갑" }, { team: "1팀", name: "을" }, { team: "2팀", name: "을" }, { team: "2팀", name: "정" }]);
  const file = () => parseRecordSheets({ "1월": sheet("2026년 1월", ["갑", "1", 4, 1], ["을", "2", 2, 2], ["을", "3", 1, 1], ["병", "4", 10, 10], ["정", "5", 1, 1], ["정", "6", 1, 1]) }, "");
  assert.deepEqual((await s.previewRecords(file())).notInRoster, ["병"]);
  const r = await s.importRecords(file());
  assert.equal(r.months[0].people, 5);
  const rank = async () => { const st = await s.getState("2026-12"); return rankRecords(st.records, "2026", st.members); };
  let k = await rank();
  assert.deepEqual([k.hidden, k.list.length, k.list[0].p.name, k.list[0].scores], [1, 5, "갑", [100, 50]]);
  assert.equal((await recs(s)).months["2026-01"].length, 6);   // 숫자는 그대로 저장
  // 동명이인은 하나를 이으면 남은 명단 사람이 없으므로 나머지가 빠짐
  let st = await s.getState("2026-12");
  await s.linkRecord(st.records.people.find((p) => p.key === "50-**").id, st.members.find((m) => m.name === "정").id);
  assert.equal((await rank()).hidden, 2);
  await s.bulkAdd([{ team: "1팀", name: "병" }]);
  k = await rank();
  assert.deepEqual([k.hidden, k.list[0].p.name], [1, "병"]);
  st = await s.getState("2026-12");
  await s.deleteMember(st.members.find((m) => m.name === "갑").id);
  assert.equal((await rank()).list.some((x) => x.p.name === "갑"), false);
  // 번호가 바뀐 같은 사람은 빠지지 않음
  await s.importRecords(parseRecordSheets({ "2월": sheet("2026년 2월", ["병", "9", 1, 1]) }, ""));
  assert.deepEqual((await rank()).list.map((x) => x.p.name), ["병"]);
  // 명단이 비어 있으면 아무도 빼지 않음
  assert.equal(rankRecords(await recs(s), "2026", []).hidden, 0);
});
await test("연말 결산: 고른 차례대로 연간 합계 1위, 동점은 종합 점수순, 0은 없음, 마지막은 종합", async () => {
  const { ad, s } = fresh();
  await s.bulkAdd([{ team: "1팀", name: "갑" }, { team: "1팀", name: "을" }, { team: "1팀", name: "병" }]);
  const H = ["번호", "이름", "가", "나", "다"], sh = (m, ...r) => [["2026년 " + m + "월"], H, ...r];
  await s.importRecords(parseRecordSheets({ "1월": sh(1, ["1*", "갑", 3, 2, 0], ["2*", "을", 1, 2, 0]), "2월": sh(2, ["1*", "갑", 3, 0, 0], ["2*", "을", 1, 0, 0], ["3*", "병", 5, 1, 0], ["4*", "밖", 99, 99, 9]) }, ""));
  const run = async () => { const st = await s.getState("2026-12"); return yearAwards(st.records, "2026", st.members).list.map((a) => [a.item, a.value, a.winners.map((x) => x.p.name)]); };
  await s.setRecordMin(1);
  assert.deepEqual((await run()).map((a) => a[0]), [null]);
  await s.setRecordAwards(["나", "가", "나", "없는항목", "다"]);
  const r = await run();
  assert.deepEqual(r.slice(0, 3), [["나", 2, ["갑"]], ["가", 6, ["갑"]], ["다", 0, []]]);   // 월평균이면 가는 병(5)이 1위
  // 종합도 합계로: 갑 가 6/6·나 2/2, 병 가 5/6·나 1/2 (다는 모두 0) → 갑 200/3점
  assert.deepEqual(r.slice(3), [[null, 66.67, ["갑"]]]);
  assert.equal(rankRecords((await recs(s)), "2026", (await s.getState("2026-12")).members).list[0].p.name, "병"); // 월평균 순위는 그대로
  assert.deepEqual(sheetsToDb(Object.fromEntries(dbToSheets(ad.peek()))).db.records.awards, ["나", "가", "다"]);
  // 종합 점수까지 같으면 공동 1위
  await s.importRecords(parseRecordSheets({ "3월": sh(3, ["1*", "갑", 0, 0, 0], ["2*", "을", 4, 0, 0], ["3*", "병", 0, 0, 0]) }, ""));
  const st3 = await s.getState("2026-12"), y = yearAwards(st3.records, "2026", st3.members).list;
  assert.deepEqual(y.map((a) => [a.item, a.tied, a.winners.map((x) => x.p.name)]), [["나", 2, ["갑", "을"]], ["가", 2, ["갑", "을"]], ["다", 0, []], [null, 2, ["갑", "을"]]]);
  const old = ad.peek(); delete old.records.awards;
  assert.equal(yearAwards(old.records, "2026", old.members).list.length, 1);
});
await test("백업 → 되살리기에서 월별 기록이 그대로", async () => {
  const { ad, s } = fresh();
  await s.bulkAdd([{ team: "1팀", name: "갑" }]);
  await s.importRecords(parseRecordSheets({ "1월": sheet("2026년 1월", ["갑", "1", 1.5, 1], ["을", "2", 2, 0]), "2월": sheet("2026년 2월", ["을", "2", 1, 1], ["갑", "1", 0, 0]) }, ""));
  await s.setRecordMin(2);
  await s.setRecordWeight("나", 2.5);
  await s.setRecordExcluded((await recs(s)).people[0].id, true);
  const db = ad.peek(), back = sheetsToDb(Object.fromEntries(dbToSheets(db)));
  const flat = (d) => ({ min: d.records.min, items: d.records.items, months: Object.fromEntries(Object.entries(d.records.months).map(([k, v]) => [k, v.map((r) => {
    const p = d.records.people.find((x) => x.id === r[0]); return [p.name, p.key, p.memberId, p.ex, ...r.slice(1)]; })])) });
  assert.deepEqual(flat(back.db), flat(db));
  assert.deepEqual(rankRecords(back.db.records, "2026").weights, [1, 2.5]);
  assert.deepEqual(back.summary.recordMonths, ["2026-01", "2026-02"]);
});
console.log("\n" + passed + "개 통과");
