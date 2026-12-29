# 우리 출석부

팀별 출석(P·M·W)을 체크하고, 팀 인원 차이를 보정한 월간 팀 점수와 응모권 추첨을 제공하는 모바일 웹앱입니다.

**데이터는 관리자 아이폰 안에만 저장됩니다.** 외부 서버나 클라우드에는 데이터가 올라가지 않습니다.
아이폰 사파리에서 열어 "홈 화면에 추가"하면 앱처럼 쓰고, 한 번 연 뒤에는 인터넷 없이도 열립니다.
이 저장소와 GitHub Pages에는 프로그램 파일만 있습니다.

## 기능

- **출석 체크**: 평일 P(개인 오전모임) 또는 M(온/오프 오전모임) 중 하나, 수요일 W(저녁모임). 팀별 인원과 전체 인원 합계
- **팀 점수**: 3위 → 2위 → 1위 순위 발표 화면(북소리·꽃가루), 동점은 공동 순위. 팀원 A미션 +3, 팀장 A미션 미참여 −5(하루), B미션 +1
  팀 점수 = 가산점 합 ÷ 팀 인원 × 기준 인원 + 팀장 감점  
  가입일이 있으면 그날부터만 세고, 팀 인원도 가입 후 날수만큼 셉니다(20일 중 10일이면 0.5명). 달 중간에 가입하면 그 달은 개근이 아닙니다.
- **응모권 추첨**: P 또는 M을 한 날 하루 = 응모권 1장, 응모권 수에 비례해 당첨자 추첨.
  전체화면 슬롯 연출(효과음·꽃가루), 개근 표시, 개근자 최소 1명 당첨, 지난 당첨자 제외, 그달 추첨기록 보기
- **명단**: 팀별 카드 보기, 팀이 열로 나란히 놓인 표 보기(지점·이름, 팀별 인원, 총인원), 직책(부서 옆 글자 배지)·가입일, 팀 별칭, 이미지로 저장
- **🍇관리**: 이름·회원·월별 횟수·시작일 표, 여러 줄 붙여넣기, 예외 회원, 이미지로 저장
- **월별 기록**: 월 합계 엑셀을 달 단위로 덧붙이고(항목 이름은 엑셀 머리줄에서 읽음), 월별 숫자와 항목별 100점제 점수에 비중을 곱한 종합 순위 보기(비중은 앱에서 조절, 출석부 명단에 없는 사람은 제외)
- **백업·되살리기**: 엑셀 파일 한 개로 전체 백업. 30일이 지나면 백업 알림
- **엑셀 양식 받기·올리기**(월별 출석), 휴일·점수 시작일 설정

## 파일

| 파일 | 내용 |
|---|---|
| `local/index.html` | 앱 화면 |
| `local/store.js` | 폰 안 저장소(IndexedDB): 읽기·쓰기·검사, 백업 엑셀 변환 |
| `local/sw.js` | 오프라인 실행 (고쳐서 다시 올릴 때 `VERSION`을 바꿉니다) |
| `local/manifest.webmanifest`, `local/icons/` | 홈 화면 앱 이름·아이콘 |
| `local/vendor/xlsx.full.min.js` | 엑셀 읽고 쓰기 도구 ([SheetJS](https://sheetjs.com), Apache-2.0) |
| `local/설치안내.md` | 배포·설치·이전·백업 방법 |
| `google/` | 예전 버전 (구글 시트 + Apps Script) |
| `test-store.mjs` | 저장소 시험 (`node test-store.mjs`) |
| `test-record.mjs` | 월별 기록 읽기·덧붙이기·순위 시험 |
| `test-draw.mjs`, `test-fruit.mjs`, `test-score.mjs` | 추첨·🍇관리·팀 점수(가입일 포함) 계산 시험 (`node test-score.mjs`처럼 실행) |

설치는 [local/설치안내.md](local/설치안내.md)를 따라 하면 됩니다.

## 소리 출처

순위 발표에 쓰는 소리(`local/sounds/`)는 모두 [CC0](https://creativecommons.org/publicdomain/zero/1.0/) 음원을 필요한 부분만 잘라 쓴 것입니다.

- `drumroll.mp3`: [16 Second Drum Roll with Cymbal Accent](https://freesound.org/s/577613/) (MissloonerVoiceOver255)
- `tada.mp3`: [triumph tada horns 1 eo](https://freesound.org/s/592096/) (Empiremonkey)
- `applause.mp3`: [Applause 1](https://freesound.org/s/277022/) (Sandermotions)
