// 응모권 추첨 계산 시험: node test-draw.mjs
// google/Index.html의 <draw-logic> ... </draw-logic> 사이만 떼어 실행합니다.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

// 다른 파일을 시험하려면: node test-draw.mjs google/Index.html
const html = readFileSync(new URL("./" + (process.argv[2] || "local/index.html"), import.meta.url), "utf8");
const src = /\/\/ <draw-logic>[^\n]*\n([\s\S]*?)\/\/ <\/draw-logic>/.exec(html);
if (!src) throw new Error("Index.html에서 <draw-logic> 표시를 찾지 못했어요.");
const { ticketsFor, drawWinners, wonBefore } =
  new Function(src[1] + "; return { ticketsFor, drawWinners, wonBefore };")();

const rnd = (n) => Math.floor(Math.random() * n);
let passed = 0;
function test(name, fn) { fn(); passed++; console.log("ok -", name); }

// ticketsFor(P 또는 M 한 날, M 한 날, 인정일, 배수)
test("M개근이면 응모권이 배수만큼", () => {
  assert.deepEqual(ticketsFor(20, 20, 20, 3), { perfect: true, mPerfect: true, tickets: 60 });
  assert.deepEqual(ticketsFor(3, 3, 3, 1.5), { perfect: true, mPerfect: true, tickets: 5 });   // 4.5 → 5
  assert.deepEqual(ticketsFor(5, 5, 5, 1), { perfect: true, mPerfect: true, tickets: 5 });
});

test("P가 하루라도 섞인 개근은 ‘개근’이지만 배수 없음", () => {
  assert.deepEqual(ticketsFor(20, 19, 20, 3), { perfect: true, mPerfect: false, tickets: 20 });
  assert.deepEqual(ticketsFor(20, 0, 20, 3), { perfect: true, mPerfect: false, tickets: 20 });  // 전부 P
});

test("개근이 아니면 M만 했어도 배수 없음", () => {
  assert.deepEqual(ticketsFor(19, 19, 20, 3), { perfect: false, mPerfect: false, tickets: 19 });
  assert.deepEqual(ticketsFor(0, 0, 0, 3), { perfect: false, mPerfect: false, tickets: 0 });   // 인정일이 없으면 개근 아님
});

const people = (spec) => spec.map(([name, count, perfect]) => ({ name, count, perfect: !!perfect }));

test("중복 없이 뽑으면 같은 사람이 두 번 나오지 않음", () => {
  const pool = people([["가", 5], ["나", 3], ["다", 1, true], ["라", 2]]);
  for (let t = 0; t < 2000; t++) {
    const { winners } = drawWinners(pool, 4, false, rnd);
    assert.equal(winners.length, 4);
    assert.equal(new Set(winners).size, 4);
  }
});

test("개근자가 있으면 당첨자에 항상 1명 이상", () => {
  const pool = people([["가", 30], ["나", 30], ["다", 30], ["개", 1, true]]);
  for (let t = 0; t < 2000; t++) {
    for (const k of [1, 2, 3]) {
      for (const dup of [false, true]) {
        const { winners } = drawWinners(pool, k, dup, rnd);
        assert.equal(winners.length, k);
        assert.ok(winners.some((w) => w.perfect), "개근자 없음: k=" + k + " dup=" + dup);
      }
    }
  }
});

test("이미 개근자가 뽑혔으면 바꾸지 않음", () => {
  const pool = people([["개", 1, true], ["가", 1]]);
  const first = () => 0; // 항상 첫 응모권 → 개근자
  const r = drawWinners(pool, 1, false, first);
  assert.equal(r.swapped, false);
  assert.equal(r.winners[0].name, "개");
});

test("교체는 마지막 자리만", () => {
  const pool = people([["가", 1], ["나", 1], ["개", 1, true]]);
  const first = () => 0; // 가 → 나 순서로 뽑힘
  const r = drawWinners(pool, 2, false, first);
  assert.equal(r.swapped, true);
  assert.deepEqual(r.winners.map((w) => w.name), ["가", "개"]);
});

test("개근자가 없으면 보장 없이 그대로", () => {
  const pool = people([["가", 3], ["나", 2]]);
  const r = drawWinners(pool, 2, false, rnd);
  assert.equal(r.swapped, false);
  assert.equal(r.winners.length, 2);
});

test("제외된 사람(응모권 0장)은 뽑히지 않음, 보장 대상도 아님", () => {
  const pool = people([["가", 5], ["개", 0, true], ["나", 5]]);
  for (let t = 0; t < 500; t++) {
    const r = drawWinners(pool, 2, false, rnd);
    assert.ok(!r.winners.some((w) => w.name === "개"));
    assert.equal(r.swapped, false);
  }
});

test("당첨 확률이 응모권 비율을 따름 (가중치 적용 확인)", () => {
  const pool = people([["개근", 60, true], ["19일", 19]]);
  let hit = 0; const N = 40000;
  for (let t = 0; t < N; t++) {
    const { winners } = drawWinners(pool, 1, false, rnd);
    if (winners[0].name === "개근") hit++;
  }
  // 당첨자 1명 + 보장 규칙이라 개근자가 항상 뽑힘 (사용자가 그대로 두기로 함)
  assert.equal(hit, N);

  const pool2 = people([["가", 40], ["나", 20]]);
  let a = 0;
  for (let t = 0; t < N; t++) if (drawWinners(pool2, 1, false, rnd).winners[0].name === "가") a++;
  assert.ok(Math.abs(a / N - 2 / 3) < 0.02, "가 비율 " + (a / N));
});

test("지난 당첨자 맞추기: ID 우선, 예전 기록은 이름 (팀)", () => {
  const m = { id: "m1", name: "김철수", team: "1팀" };
  assert.ok(wonBefore(m, [{ ym: "2026-11", id: "m1", label: "아무개 (2팀)" }]));
  assert.ok(wonBefore(m, [{ ym: "2026-11", id: "", label: "김철수 (1팀)" }]));
  assert.equal(wonBefore(m, [{ ym: "2026-11", id: "m2", label: "김철수 (1팀)" }]), null); // 동명이인
  assert.equal(wonBefore(m, [{ ym: "2026-11", id: "", label: "김철수 (2팀)" }]), null);
});

console.log("\n" + passed + "개 통과");
