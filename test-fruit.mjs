// 🍇관리 정렬·붙여넣기 시험: node test-fruit.mjs
// google/Index.html의 <fruit-logic> ... </fruit-logic> 사이만 떼어 실행합니다.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

// 다른 파일을 시험하려면: node test-fruit.mjs google/Index.html
const html = readFileSync(new URL("./" + (process.argv[2] || "local/index.html"), import.meta.url), "utf8");
const src = /\/\/ <fruit-logic>[^\n]*\n([\s\S]*?)\/\/ <\/fruit-logic>/.exec(html);
if (!src) throw new Error("Index.html에서 <fruit-logic> 표시를 찾지 못했어요.");
const { sortFruits, parseFruitLines, pendingLeaders } = new Function(src[1] + "; return { sortFruits, parseFruitLines, pendingLeaders };")();

let passed = 0;
function test(name, fn) { fn(); passed++; console.log("ok -", name); }

const f = (name, n, bd) => ({ name, bd, counts: n == null ? {} : { "2026-11": n } });
const names = (list) => sortFruits(list, "2026-11").map((x) => x.name);

test("숫자 높은 순이 먼저", () => {
  assert.deepEqual(names([f("가", 1, "2026-01-01"), f("나", 3, "2025-01-01"), f("다", 2, "2026-12-01")]), ["나", "다", "가"]);
});

test("숫자가 같으면 시작일 최근 순, 빈칸 숫자는 0과 같음", () => {
  assert.deepEqual(names([f("가", null, "2026-06-11"), f("나", 0, "2026-10-17"), f("다", null, "2026-09-13")]), ["나", "다", "가"]);
});

test("시작일이 빈 줄은 같은 숫자 안에서 맨 아래, 그다음 이름 순", () => {
  assert.deepEqual(names([f("하", 0, ""), f("가", 0, ""), f("나", 0, "2026-06-11"), f("다", 1, "")]), ["다", "나", "가", "하"]);
});

test("다른 달 숫자는 정렬에 쓰지 않음", () => {
  const a = { name: "가", bd: "2026-01-01", counts: { "2026-10": 9 } };
  const b = { name: "나", bd: "2025-01-01", counts: { "2026-11": 1 } };
  assert.deepEqual(sortFruits([a, b], "2026-11").map((x) => x.name), ["나", "가"]);
});

test("원래 배열은 그대로", () => {
  const list = [f("가", 1, ""), f("나", 2, "")];
  sortFruits(list, "2026-11");
  assert.deepEqual(list.map((x) => x.name), ["가", "나"]);
});

test("표 순서(이름, 회원, 숫자, 시작일), 쉼표·탭 둘 다, 빈 줄은 건너뛰되 줄 번호는 원래 그대로", () => {
  assert.deepEqual(parseFruitLines("홍길동, 김철수, 3, 2026-06-29\n\n이영희\t박민수(2팀)\t\t2026-09-13"), [
    { line: 1, name: "홍길동", leader: "김철수", count: "3", bd: "2026-06-29" },
    { line: 3, name: "이영희", leader: "박민수(2팀)", count: "", bd: "2026-09-13" },
  ]);
});

test("숫자 칸을 빼고 시작일을 셋째 칸에 적어도 시작일로 봄", () => {
  assert.deepEqual(parseFruitLines("홍길동, 김철수, 2026.6.29"), [
    { line: 1, name: "홍길동", leader: "김철수", count: "", bd: "2026.6.29" },
  ]);
  assert.deepEqual(parseFruitLines("홍길동, 김철수, 2026-06-29, 2"), [
    { line: 1, name: "홍길동", leader: "김철수", count: "2", bd: "2026-06-29" },
  ]);
});

test("표에서 # 칸까지 복사해도 번호를 뺌", () => {
  assert.deepEqual(parseFruitLines("12\t홍길동\t김철수\t\t2026-06-23"), [
    { line: 1, name: "홍길동", leader: "김철수", count: "", bd: "2026-06-23" },
  ]);
});

test("회원 확인 필요: 연결·승인된 줄은 빼고 이름별로 묶음, 명단에 같은 이름이 있으면 inRoster", () => {
  const members = [{ name: "김철수" }, { name: "박민수" }, { name: "박민수" }];
  const fruits = [
    { name: "가", leaderId: "m1", leader: "김철수" },
    { name: "나", leaderId: "", leader: "홍길동" },
    { name: "다", leaderId: "", leader: "홍길동" },
    { name: "라", leaderId: "", leader: "박민수" },
    { name: "마", leaderId: "", leader: "이영희", ext: true },
    { name: "바", leaderId: "", leader: "박민수(9팀)" },
  ];
  assert.deepEqual(pendingLeaders(fruits, members), [
    { leader: "홍길동", n: 2, inRoster: false },
    { leader: "박민수", n: 1, inRoster: true },
    { leader: "박민수(9팀)", n: 1, inRoster: true },
  ]);
  assert.deepEqual(pendingLeaders([], members), []);
});

console.log(passed + "개 통과");
