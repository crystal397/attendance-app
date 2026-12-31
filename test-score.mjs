// 팀 점수·출석 표 계산 시험(가입일 포함): node test-score.mjs
// local/index.html의 날짜 함수, <score-logic>, <sheet-logic>을 떼어 실행합니다.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const html = readFileSync(new URL("./local/index.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const cut = (a, b) => {
  const i = html.indexOf(a), j = html.indexOf(b, i);
  if (i < 0 || j < 0) throw new Error("index.html에서 찾지 못했어요: " + a);
  return html.slice(i, j);
};
const src = cut("  // ---------- 날짜 ----------", "  // ---------- 도우미 ----------") +
  cut("  // <score-logic>", "  // </score-logic>") + cut("  // <sheet-logic>", "  // </sheet-logic>");

// 오늘 = 2026-11-30. 2026년 11월 평일은 21일(수요일 4일)
function app(members, att, extra) {
  const state = { ym: "2026-11", members, att, attExtra: {}, holidays: new Set(), startDate: "", points: { aMember: 3, aLeader: -5, b: 1 }, ...extra };
  const pad = (n) => String(n).padStart(2, "0");
  return new Function("state", "pad", "todayYm", "todayD", "sortMembers", "getChecks",
    src + "; return { periodMonths, periodLabel, podiumGroups, computeScores, sheetStats, monthDays, membersIn, joinedOn };")(
    state, pad, "2026-11", 30, (l) => l, (id, d) => (att[id] && att[id][pad(d)]) || "");
}
const all = (letter) => Object.fromEntries(Array.from({ length: 30 }, (_, i) => [String(i + 1).padStart(2, "0"), letter]));
const mem = (id, team, role, joined) => ({ id, team, name: id, role: role || "member", joined: joined || "" });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " ≠ " + b);

let passed = 0;
function test(name, fn) { fn(); passed++; console.log("ok -", name); }

test("가입일이 없으면 예전과 같은 점수", () => {
  const r = app([mem("a", "1팀"), mem("b", "1팀"), mem("c", "2팀"), mem("L", "2팀", "leader")], { a: all("P"), c: all("M") }).computeScores();
  assert.equal(r.days.length, 21);
  const t1 = r.list.find((t) => t.team === "1팀"), t2 = r.list.find((t) => t.team === "2팀");
  assert.deepEqual([r.avg, t1.size, t1.final, t2.penalty, t2.final], [2, 2, 63, -105, 63 - 105]);
});

test("동점은 공동 순위, 발표는 3위 → 2위 → 1위", () => {
  const run = (days) => {
    const ms = days.map((_, i) => mem("m" + i, (i + 1) + "팀"));
    const a = app(ms, Object.fromEntries(days.map((n, i) => ["m" + i, Object.fromEntries(Object.entries(all("P")).slice(0, n))])));
    const { list } = a.computeScores();
    return [list.map((t) => t.rank), a.podiumGroups(list).map((g) => g.map((t) => t.team))];
  };
  assert.deepEqual(run([30, 20, 10, 5]), [[1, 2, 3, 4], [["3팀"], ["2팀"], ["1팀"]]]);
  assert.deepEqual(run([30, 30, 10, 5]), [[1, 1, 3, 4], [["3팀"], ["1팀", "2팀"]]]);
  assert.deepEqual(run([30, 20, 20, 5]), [[1, 2, 2, 4], [["2팀", "3팀"], ["1팀"]]]);
  assert.deepEqual(run([30, 20, 10, 10]), [[1, 2, 3, 3], [["3팀", "4팀"], ["2팀"], ["1팀"]]]);
  assert.deepEqual(run([5, 30]), [[1, 2], [["1팀"], ["2팀"]]]);
});

test("중간 가입자는 날수만큼 인원으로 세어, 모두 나온 팀끼리는 점수가 같음", () => {
  const ms = [mem("a", "1팀"), mem("b", "1팀", "member", "2026-11-16"), mem("c", "2팀"), mem("d", "2팀")];
  const r = app(ms, { a: all("P"), b: all("P"), c: all("P"), d: all("P") }).computeScores();
  const t1 = r.list.find((t) => t.team === "1팀"), t2 = r.list.find((t) => t.team === "2팀");
  const b = t1.people.find((x) => x.m.id === "b");
  assert.deepEqual([b.ad, b.days, b.weds], [11, 11, 2]);   // 11/16~11/30 평일 11일. 가입 전 체크는 세지 않음
  near(t1.size, 1 + 11 / 21);
  near(t1.final, t2.final);
});

test("가입 당일부터 셈, 팀장 감점도 가입 후만", () => {
  const A = app([mem("L", "1팀", "leader", "2026-11-27"), mem("a", "1팀")], {});
  assert.equal(A.joinedOn(mem("x", "", "", "2026-11-27"), "2026-11", 27), true);
  assert.equal(A.joinedOn(mem("x", "", "", "2026-11-27"), "2026-11", 26), false);
  assert.equal(A.computeScores().list[0].penalty, -10);   // 27일(금), 30일(월)
});

test("그 달 내내 가입 전인 사람은 빠짐", () => {
  const A = app([mem("a", "1팀"), mem("n", "2팀", "leader", "2026-12-01")], { a: all("P") });
  const r = A.computeScores();
  assert.deepEqual([r.list.map((t) => t.team), r.avg], [["1팀"], 1]);
  assert.deepEqual(A.membersIn(A.monthDays("2026-11")).map((m) => m.id), ["a"]);
});

test("출석 표: 분모는 가입 후 인정일", () => {
  const b = mem("b", "1팀", "member", "2026-11-16");
  const A = app([b], { b: { "02": "P", "16": "P", "18": "MW", "20": "M" } });
  assert.deepEqual(A.sheetStats(b, A.monthDays("2026-11")), { p: 1, m: 2, w: 1, a: 3, aDays: 11, wDays: 2 });
});

test("가입일이 점수 시작일보다 빠르면 시작일 기준", () => {
  const m = mem("a", "1팀", "member", "2026-01-05");
  const r = app([m], { a: all("P") }, { startDate: "2026-11-12" }).computeScores();
  assert.deepEqual([r.days[0].d, r.list[0].people[0].days, r.list[0].size], [12, 13, 1]);
});

test("분기·반기·연간이 어느 달들인지", () => {
  const A = app([], {});
  assert.deepEqual(A.periodMonths("2026-12", "month"), ["2026-12"]);
  assert.deepEqual(A.periodMonths("2026-11", "quarter"), ["2026-10", "2026-11", "2026-12"]);
  assert.deepEqual(A.periodMonths("2026-06", "half"), ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"]);
  assert.equal(A.periodMonths("2026-05", "year").length, 12);
  assert.deepEqual([["2026-11", "month"], ["2026-03", "quarter"], ["2026-04", "quarter"], ["2026-06", "half"], ["2026-07", "half"], ["2026-07", "year"]].map((x) => A.periodLabel(...x)),
    ["11월", "2026년 1분기", "2026년 2분기", "2026년 상반기", "2026년 하반기", "2026년"]);
});

test("묶은 기간: 다른 달 출석까지 한 번에, 오지 않은 달과 출석이 없는 달은 빼고", () => {
  // 10월 평일 22일. a는 10월 전부, b는 11월에 가입해 전부, L은 팀장(10월만 전부)
  const ms = [mem("a", "1팀"), mem("b", "1팀", "member", "2026-11-01"), mem("L", "2팀", "leader")];
  const A = app(ms, { b: all("P") }, { attExtra: { "2026-10": { a: all("M"), L: all("P") }, "2026-09": {} } });
  const r = A.computeScores(A.periodMonths("2026-11", "quarter"));
  assert.deepEqual([r.days.length, r.skipped], [43, []]);
  const t1 = r.list.find((t) => t.team === "1팀"), t2 = r.list.find((t) => t.team === "2팀");
  assert.deepEqual(t1.people.map((x) => [x.m.id, x.ad, x.days]), [["a", 22, 43], ["b", 21, 21]]);
  near(t1.size, 1 + 21 / 43); near(t1.bonus, 43 * 3); assert.equal(t2.penalty, -105);
  const h = A.computeScores(["2026-09", "2026-10", "2026-11"]);
  assert.deepEqual([h.skipped, h.days.length], [["2026-09"], 43]);
});

console.log("\n" + passed + "개 통과");
