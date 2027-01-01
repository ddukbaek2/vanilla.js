# 개발 보조 도구

## 이미지 파일 목록을 하나의 텍스쳐로 묶어주는 도구.
node tools/atlas.cjs <폴더경로> [--extrude 픽셀] [--padding 픽셀] [--max-size 쪽 상한]

## 프로젝트 도구. (빌드 / 자산 현황 체크 / 배포 복사)
node tools/project.cjs build --script <진입파일> --input <입력디렉토리> --output <출력디렉토리> [-t|--template <빌드템플릿경로>] [--drop-names]
node tools/project.cjs create --output <폴더> [--quality low|medium]
node tools/project.cjs check --input <입력디렉토리>
node tools/project.cjs stage --source <소스디렉토리> --destination <대상디렉토리> [--skip <이름1,이름2,...>]
- build: 출력 디렉토리를 비우고 빌드 템플릿(기본 tools/buildtemplate, -t 나 --template 로 바꿈)과 <입력>/assets 를 복사한 뒤 진입 파일을 esbuild 로 묶어 <출력>/js/bundle.min.js 에 쓴다. (iife, --minify --keep-names, 기본) --drop-names 를 주면 --keep-names 를 빼 이름을 지키지 않는다. 끝으로 엔진의 LICENSE 와 THIRD_PARTY_LICENSES.md 를 출력 맨 위에 복사한다. (같은 이름이 이미 있으면 licenses/vanilla.js/ 아래에)
- create: 새 게임 프로젝트 폴더를 만든다. tools/projecttemplate 의 main.js 와 assets 를 복사하고 엔진 묶음 build/vanilla.js 를 <폴더>/vanilla.js 로 복사한다. (엔진 묶음이 없으면 node tools/bundle.cjs 로 먼저 짓는다) main.js 에 `engineConfiguration.qualityLevel` 한 줄이 드러나 있고 --quality 로 처음 값을 고른다. (기본 medium, vanilla.js 트랙 기본은 낮음에서 보통) 빈 장면에 엔진 이름과 사이트 링크만 있고, 만든 폴더는 바로 project.cjs build 로 지어진다.
- check: <입력>/assets/sprites 아래 그림과 아틀라스 현황 보고. (npm 패키지 canvas 가 필요하다)
- stage: 소스 디렉토리를 대상 디렉토리로 복사한다. (대상은 먼저 비운다, --skip 에 쉼표로 준 맨 위 이름은 건너뛴다)

## 엔진 묶음을 짓는 도구. (esbuild 가 PATH 에 있어야 한다)
node tools/bundle.cjs [--drop-names]
- build/vanilla.js: 읽는 판. 줄과 들여쓰기는 남기고 주석은 뺀다. 원래 소스와 주석은 소스 맵 build/vanilla.js.map 에 든다. (공백만 줄여 주석을 뺀 묶음을 build 안 임시 폴더에 짓고, esbuild 로 한 번 더 펴서 쓴다, 소스 맵은 원래 소스로 잇는다)
- build/vanilla.min.js: 줄인 판. (--minify --keep-names)
- 이름 지키기의 값: esbuild --keep-names 는 이름 붙은 함수를 만들 때마다 __name(함수, "이름") 으로 Object.defineProperty 를 부른다. 반복 안에서 부를 때마다 함수를 만드는 코드는 만들 때마다 값이 든다. (이 맥, node 25, esbuild 0.28: 반복 천만 번에 끔 89 ms, 켬 1730 ms, 한 번에 160 ns 쯤) 엔진은 프레임마다 도는 곳에서 이름 붙은 함수를 만들지 않게 짜 두었다. 게임 코드도 반복 안에서는 함수를 바깥으로 빼는 것이 좋다.
- --drop-names: 이름을 지키지 않는다. (--keep-names 를 뺀다, project.cjs build 와 bundle.cjs 둘 다) 기본은 지킨다. 대신 줄인 번들에서 클래스 이름이 한 글자가 되므로, constructor.name 에 기대는 게임 코드가 없을 때만 출시 빌드에 쓴다. 엔진 자체는 이름에 기대지 않는다.
- 두 판 다 머리에 엔진 라이선스와 제3자 고지 파일을 가리키는 /*! */ 한 줄을 단다.

## 여러 종류의 음원을 webm 형식으로 변환해주는 도구.
node tools/webm.cjs <폴더경로>  

## 코드 내 문자열 추가 정리 도구.
node tools/mangle.cjs <입력파일> <출력파일> <추가로 제외할 문자열>

## 엔진 API 문서 자료(JSON)를 뽑는 도구. (외부 의존 없음, node 내장 모듈만 씀)
node tools/apidoc.cjs <버전> [--date YYYY-MM-DD] [--counterpart <러스트 판 짝 표>]
node tools/apidoc.cjs <버전> --missing [--only <경로 앞>] [--exclude <경로 앞>]
node tools/apidoc.cjs <버전> --check
node tools/apidoc.cjs <버전> --gaps [--only <경로 앞>] [--exclude <경로 앞>]
node tools/apidoc.cjs <버전> --check-examples [--only <경로 앞>] [--exclude <경로 앞>] [--no-run] [--no-chrome] [--chrome <크롬 경로>]
- 첫 줄: import.js 가 내보내는 공개 API(클래스, 멤버, 모듈 함수와 상수, 열거)를 소스 주석과 JSDoc 에서 읽어 docs/api/<버전>.json 을 쓴다. #이름, 밑줄로 시작하는 이름, JSDoc @private 멤버는 뺀다.
- 초안 모듈(이름이 experimental 이거나 experimental/ 로 시작하는 것, import.js 의 Experimental 이름 공간)은 자료에 넣지 않는다. 초안을 가리키는 counterpart 도 뺀다. (러스트 판이 짝 표를 지을 때도 초안 짝을 뺀다) 코드 품질은 그대로 본다: --check 는 자료 파일과 따로 초안 모듈을 메모리에서 지어 꼴과 빈 칸을 보고("초안 모듈(자료에 넣지 않음)" 줄), --gaps, --missing, --check-examples 는 초안도 본다. 초안 예제에는 그림(@exampleImage)을 달지 않는다. (달면 --check 가 자료에 없는 그림으로 알린다)
- 설명의 ko 는 소스 주석 원문(긴 줄표와 가운뎃점만 쉼표로 바꿈), en 은 docs/api/translation.en.json(ko 원문 → en) 표에서 가져온다. 표에 없는 ko 는 en 을 빈 글로 두고 몇 개인지 알린다.
- since 는 v0.0.8 부터 그 판 앞까지의 태그를 훑어 그 클래스(이름으로 찾음)에 그 멤버가 처음 있던 판이다. 어느 태그에도 없으면 그 판.
- date 는 --date, UPDATE.md 의 "# <버전> (YYYY-MM-DD)", 이미 있는 자료의 날짜, 오늘 차례로 정한다.
- counterpart 는 러스트 판(vanilla-engine)의 짝이다. 클래스, 열거, 멤버, 모듈 함수와 상수, 열거 값(러스트 판이 연관 상수로 옮긴 것)에 { engine: "vanilla-engine", module, class, name } 로 붙는다. (없는 칸은 뺀다)
  - 짝 표는 docs/api/counterpart.<버전>.json 이다. 러스트 판 도구가 이 저장소 자료의 이름으로 짓고(`cargo run -p vanilla-engine-apidoc -- <버전> --counterpart <이 저장소의 docs/api/<버전>.json>`), 여기서는 --counterpart 로 그 표(러스트 판의 docs/api/counterpart.<버전>.json)를 이 저장소로 옮긴다. 자료를 쓸 때는 이 저장소의 표만 읽는다. (옆 저장소에 기대지 않는다)
  - 차례: 이 저장소 자료 쓰기, 러스트 판에서 짝 표 다시 짓기, 이 저장소에서 --counterpart 로 옮겨 다시 쓰기.
  - 러스트 판 짝이 여럿이면(속성 하나가 get_ 와 set_ 둘 같은) 이름이 같은 것, 읽기(get_, is_, has_), 표 차례 순으로 하나를 고른다. 표에 있지만 자료에 없는 이름은 몇 개인지 알린다. (표를 다시 지을 때)
- --missing: 표에 없는 ko 글 목록을 JSON 배열로 낸다. 옮긴 것을 translation.en.json 에 더하고 첫 줄을 다시 돌려 en 빈 칸을 0 으로 만든다.
- --check: docs/api/<버전>.json 의 꼴(설명 칸이 { ko, en } 인지, kind, since, 예제 칸, 예제 그림, counterpart 칸)을 검사하고 모듈, 클래스, 멤버, 함수, 열거 수와 ko, en 빈 칸 수, 예제 수, 그림 수, 짝 수, since 분포를 찍는다. 그림 검사는 아래 '예제와 가이드 그림'. 필드와 정적 필드의 returns 는 값의 꼴만 담는 칸이라 설명이 비어도 ko 빈 칸으로 세지 않고 따로 센다. (값의 설명은 멤버 설명이 맡는다)
- --gaps: 소스에서 문서가 빈 곳을 파일마다 찍는다. 공개 API 의 빈 ko 설명(모듈 요약, 클래스 요약, 멤버, 매개변수, 반환, 열거와 그 값), 빈 매개변수 꼴, 값을 돌려주는 return 이 있는데 @returns 가 없는 함수, 예제 없는 클래스, 제 예제도 클래스 예제도 없는 모듈, 그리고 src 의 모든 파일에서 머리 주석 없는 비공개 함수(#이름, 밑줄 이름, @private, 공개 API 가 아닌 클래스의 메서드)와 떨어진 머리 주석(머리 주석과 JSDoc 뒤에 선언 없이 다른 머리 주석이 오는 옛 덩이, "목록" 으로 끝나지 않는 머리 주석 바로 뒤의 머리 주석). 줄 번호를 아는 것은 이름:줄 로 찍는다. 구획 머리말은 "멤버 변수 목록." 처럼 "목록" 으로 끝내야 한다. 아니면 바로 뒤 선언의 설명으로 읽힌다.
- --only, --exclude: --missing, --gaps, --check-examples 가 볼 파일을 저장소 기준 경로의 앞부분으로 거른다. (src/ui/, docs/guide/0.4.0/en/ 처럼, 여러 번 줄 수 있다)

### 예제 (@example)
- 모듈, 클래스, 멤버, 열거의 JSDoc 에 `@example` 을 쓰면 자료의 examples 칸이 된다. 예제가 없으면 칸이 없다.
  ```json
  "examples": [ { "title": { "ko": "만들고 더하고 길이 재기", "en": "Create, add and measure" }, "code": "import { Vector2 } from \"./build/vanilla.js\";\n...", "language": "javascript" } ]
  ```
- 제목은 `@example <caption>제목</caption>` 의 제목이 ko 이고 en 은 번역 표에서 온다. 제목이 없으면 ko, en 모두 빈 글이다. (빈 제목은 ko 빈 칸으로 세지 않는다)
- 코드는 태그 다음 줄부터 다음 태그 앞까지다. 앞뒤 빈 줄과 모든 줄에 같이 붙은 들여쓰기는 뺀다. @example 은 JSDoc 블록의 맨 끝에 둔다. (코드의 중괄호가 다음 태그 읽기를 흐리지 않게)
- 클래스 예제는 클래스 머리 주석과 class 사이의 JSDoc 블록에, 멤버 예제는 그 멤버의 JSDoc 블록에, 모듈 예제는 어느 선언에도 붙지 않은 깊이 0 의 JSDoc 블록(앞뒤에 빈 줄)에 쓴다. 클래스가 없는 모듈(Wait, Math, Reflection 같은)은 모듈 예제를 둔다.
- 예제 바로 뒤에 `@exampleImage <파일 이름>` 을 두면 그 예제의 그림이 된다. (아래 '예제와 가이드 그림')
- 예제 꼴: 첫 줄은 `import { ... } from "./build/vanilla.js";` 이고 엔진의 실제 이름만 쓴다. 코드에 한글을 넣지 않는다. (사이트가 ko, en 을 바꿔 보이므로 설명은 제목으로) 그대로 붙여 넣어 도는 코드여야 한다. 애셋 주소는 저장소에 실제로 있는 파일을 저장소 루트 기준으로 쓴다. (examples/assets/spritesheet.png, examples/assets/beep.wav, examples/assets/DOSGothic.woff 같은)

### 예제와 가이드 그림
- 그림은 docs/guide/<버전>/images/<파일 이름> 에 둔다. 가이드 ko, en 과 API 예제가 같이 쓴다. 파일 이름은 영문 소문자, 숫자, 점, 밑줄, 하이픈에 .webp, .png, .jpg, .gif 다. (blend-modes.webp 같은) 가로 1600px 이하, 한 장 500KB 안쪽, 되도록 webp.
- API 예제: `@example` 의 코드 바로 뒤(다음 태그 자리)에 `@exampleImage <파일 이름>` 한 줄을 둔다. 자료의 그 예제에 `"image": "<파일 이름>"`(파일 이름만) 칸이 붙는다. 대체 글은 사이트가 예제 제목(en)을 쓴다.
  ```js
  /**
   * @example <caption>더하기 섞기로 빛 겹치기</caption>
   * import { Graphic } from "./build/vanilla.js";
   * ...
   * @exampleImage blend-modes.webp
   */
  ```
  ```json
  "examples": [ { "title": { "ko": "더하기 섞기로 빛 겹치기", "en": "..." }, "code": "...", "language": "javascript", "image": "blend-modes.webp" } ]
  ```
- 가이드: 본문에 `![설명](../images/<파일 이름>)`. md 파일 옆 폴더 기준 경로라 GitHub 에서도 보인다. ko 와 en 은 같은 그림을 같은 차례로 쓴다.
- 자료를 쓸 때 `@example` 바로 뒤가 아닌 `@exampleImage` 는 그림을 붙이지 못해 이름을 알리고 끝 코드가 1 이다.
- --check(자료를 쓸 때도)는 예제 그림과 가이드 그림의 파일 이름 꼴과 파일이 있는지, src 의 `@exampleImage` 가 모두 자료에 들었는지(공개 API 의 @example 바로 뒤에 있는지), 가이드 ko 와 en 의 그림이 같은지 보고, 그림 수와 아무도 쓰지 않는 그림 파일 수를 찍는다.

### 예제 검사 (--check-examples)
- 공개 API 의 예제와 가이드(docs/guide/<버전>/<언어>/*.md)의 javascript, js, html 코드 칸을 모두 검사한다. html 칸은 그 안의 `<script type="module">` 을 돌린다.
- 문법: 엔진 import 를 const 로 바꾼 뒤 async 함수 몸으로 읽힌다. (top-level await 를 쓸 수 있다)
- 이름: import.js 를 node 로 불러, 불러온 이름이 엔진에 있는지, `불러온이름.멤버` 가 있는지, `const 이름 = new 클래스(...)` 나 `const 이름 = 클래스.정적함수(...)`(@returns 꼴이 엔진 클래스일 때)로 만든 이름의 `이름.멤버` 가 그 클래스(프로토타입 사슬, 필드, 생성자가 this 에 넣는 이름)에 있는지 본다. 엔진 밖 모듈을 불러오면 실패다. API 예제와 en 가이드 예제에 한글이 있어도 실패다.
- 돌려 보기: 엔진 import 를 import.js 의 파일 주소로 바꿔 node 워커(예제마다 새 워커, 4 개씩)로 돌린다. 던진 오류, 처리되지 않은 거부, console.error 가 있으면 node 에서 실패로 치고, 그 예제와 html 칸은 헤드리스 크롬으로 다시 돌린다. 크롬에서도 실패하면 실패다.
- 크롬 단계: 노드 내장 http 로 저장소를 루트로 하는 정적 서버를 띄우고, 크롬 하나를 창 없이(--headless=new) 임시 프로필로 띄운다. 실행 페이지가 예제마다 iframe(640x360, 저장소 루트 기준 주소)을 만들어 4 개씩 돌리고, 모듈이 다 돈 뒤 1 초 동안 오류, 처리되지 않은 거부, console.error 를 모은다. 10 초 안에 모듈이 끝나지 않으면 실패다. 결과를 받으면 크롬과 서버를 바로 끄고 임시 프로필을 지운다. 크롬은 --chrome, 환경 변수 CHROME_PATH, 흔한 설치 자리 차례로 찾고, 없거나 --no-chrome 이면 크롬 단계를 건너뛰고 "돌리지 못함" 으로 센다. (외부 npm 의존 없음)
- --no-run 은 문법과 이름만 본다. 실패가 하나라도 있으면 끝 코드가 1 이다.
- 가이드(docs/guide/<버전>/ko, en)와 업데이트(docs/update/<버전>.ko.md, .en.md)는 손으로 옮긴다. 업데이트 ko 는 UPDATE.md 의 그 판 절이다.

## 크롬 트레이스로 프레임 전체 시간을 재는 도구. (헤드리스 크롬, 전역 puppeteer-core 를 씀: NODE_PATH=$(npm root -g))
node tools/perftrace.mjs <주소 또는 로컬 html 경로> [--seconds 4] [--warmup 2] [--width 1280 --height 720 --dpr 1] [--throughput [프레임 수 120]] [--out 결과.json] [--chrome 크롬 경로]
node tools/perftrace.mjs --attach <http://127.0.0.1:9222 또는 ws://...> [--target 주소에 든 글] [--seconds 4] [--warmup 0] [--throughput [프레임 수 120]] [--out 결과.json] [--keep-trace 트레이스.json]
- --attach 는 --remote-debugging-port 로 떠 있는 크롬의 열린 페이지에 붙어 해상도 그대로 재고 떨어진다(크롬을 끄지 않음). 모듈로도 부른다: import { measureAttached } from "tools/perftrace.mjs"; await measureAttached(page 또는 browser, { seconds, warmup, throughput, target, silent }) 가 같은 결과 객체를 돌려준다. 쓰는 법은 파일 머리 주석.
- --attach 에서 --target 과 맞는 페이지가 없으면 첫 페이지로 붙지 않고 열린 페이지 목록을 찍고 오류로 끝난다(다른 세션의 크롬에 잘못 붙지 않게). --target 이 없으면 첫 페이지.
- 렌더러 메인 스레드 바쁜 시간, 그 안의 명령 버퍼 기다림, GPU 프로세스 메인 스레드 바쁜 시간, rAF 콜백 시간, 프레임 간격을 프레임마다 재어 가운데 값, 평균, p95 로 찍는다. 뜻과 셈은 파일 머리 주석.
- --throughput 은 트레이스 뒤에 페이지의 전역 엔진(Engine.getEngine())으로 Engine.measureGpuThroughput(프레임 수)를 불러 '(6) GPU 처리량'(씬 갱신 없이 그리기만 잇달아 하고 1 화소 readPixels 로 GPU 를 기다린 프레임당 ms, 30 프레임 덩이의 가운데, 평균, p95)을 더 찍는다. (3) 은 GPU 프로세스가 명령을 푸는 CPU 시간이라 GPU 가 그리는 양을 보려면 (6) 을 본다. 엔진이 없거나 그 함수가 없는 판이면 '모름'.
- 로비 꼴 툰 장면을 엔진 루프로 돌리는 재기 페이지: tests/graphics3d/toonlobbyengine.html (?post=0 후처리 없이, ?outline=0 바깥선 끔).

## 라이트맵과 라이트 프로브를 굽는 도구. (셈은 러스트 저장소 vanilla-engine 의 명령줄 도구가 한다)
```bash
node tools/lightbaker.mjs <장면.json> --out <낼 폴더> [--threads <수>] [--samples <수>] [--bounces <수>] [--points <자리.json>] [--quiet] [--baker <실행 파일>]
```
- 도구를 찾는 차례: --baker 나 환경 변수 VANILLA_LIGHTBAKER 의 실행 파일, 없으면 러스트 저장소(환경 변수 VANILLA_ENGINE_PATH, 기본은 이 저장소 옆의 vanilla-engine)에서 cargo 로 지어 부른다.
- 장면 자료는 두 엔진의 LightBakeScene 이 쓴다. (정적 물체의 모형 배열이나 .glb 파일, 재질의 바탕색과 빛남, 빛, 하늘, 라이트 프로브 격자, 설정) 결과 폴더는 두 엔진의 LightmapBake 가 읽는다.
- 나오는 파일: lightmap.json(물체마다의 자리와 펼친 UV), lightmap<번호>.ktx2(RGBA16F), lightmap<번호>.png(RGBM, 낮은 품질 단계용), lightmap<번호>_direction.png(방향), lightprobes.json(LightProbeGroup 의 자료), <모형>.lightmap.glb(두 번째 UV 가 없던 .glb 에 TEXCOORD_1 을 넣은 것)
- 설정(처음 값): texelsPerUnit 월드 1 마다의 텍셀 수(16), maximumSize 아틀라스 한 변의 상한(1024), padding 조각 사이의 텍셀(4), sampleCount 텍셀마다의 표본(256), bounceCount 튕기는 수(4), seed 씨앗(1), isDenoised 잡음 거르기(참), isDirectional 방향 라이트맵(참), probeSampleCount 프로브마다의 표본(4096).
- --samples 와 --bounces 는 자료의 설정 대신 쓴다. (빠르게 미리 볼 때) --threads 는 스레드 수이고 몇으로 해도 결과가 바이트까지 같다. --points 는 확인용으로, 자리 목록마다 라이트맵을 거치지 않은 답을 points.json 에 쓴다.
- 벽을 사이에 두고 밝기가 크게 다른 두 방을 한 바닥이 가로지르면 벽 두께가 텍셀 둘보다 두꺼워야 빛이 새지 않는다. (얇으면 texelsPerUnit 을 올리거나 방마다 바닥을 나눈다)
- 이음매 맞추기: 매끈하게 이어진 면(자리와 노멀이 같은 모서리)을 UV 조각 둘이 나눠 가지면, 두 쪽의 쌍선형 읽기가 같아지게 모서리의 텍셀과 여백을 최소 제곱으로 푼다. 색과 방향 라이트맵을 함께 맞춘다. (유니티의 Stitch Seams) 물체마다 LightBakeScene 의 stitchesLightmapSeams(러스트 stitches_lightmap_seams)로 켜고 끄고 처음은 켬이다. 각진 모서리, 물체와 물체 사이, 벽 속에 묻힌 모서리, 한쪽이 둘로 갈린 모서리(T 꼴)는 맞추지 않는다. 굽는 동안 맞추기 앞과 뒤의 차이를 알린다.
- 면은 감기의 앞면만 빛을 튕긴다. 뒷면은 검은 면이고, 양면으로 구우려면 재질의 면 버리기를 끈다. 알파 시험으로 뚫린 자리도 막힌 것으로 본다.
- .glb 는 뼈대와 모프가 없는 노드를 모두 합쳐 물체 하나로 굽는다. 파일에 TEXCOORD_1 이 있으면 그것을 쓰니, 파일 안의 모든 모형이 0 ~ 1 의 자리를 나눠 가져야 한다. (겹치면 알린다) 빛나는 작은 면이나 해가 또렷한 .hdr 하늘은 표본 수를 올린다.

## 씬 에디터. (물체와 모델과 빛을 놓아 3D 씬을 짜고 씬 파일로 저장하는 도구, 주소 꼬리로 씬이나 모델 하나를 바로 띄우는 보기)
node tools/sceneviewer/build.mjs
- tools/sceneviewer/sceneviewer.html 한 파일로 묶는다. (esbuild 가 PATH 에 있어야 한다, 엔진과 씬 템플릿이 들어 서버 없이 file:// 로도 연다. file:// 에서는 주소로 읽지 못하니 파일을 끌어다 놓는다)
- 주소 꼬리: `sceneviewer.html?scene=<씬 파일의 주소나 empty, studio, outdoor, terrain, toon, realistic, example>&model=<모델의 주소>&clip=<클립 이름>&time=<초>&lang=<ko, en>&capture=1` (주소는 이 페이지에서 본 상대 주소도 된다. scene 이나 model 이 있으면 고치는 칸을 접은 보기로 열고, 둘 다 없으면 시작 화면과 함께 편집으로 연다)
  - model 은 씬의 빈 자리(isSlot)에 끼운다. 빈 자리가 없는 씬이면 물체 model 을 더한다.
  - capture=1 이면 조작 칸 없이 창 전체에 그리고, 모델과 텍스처를 다 읽어 셰이더까지 지은 화면을 고정한 뒤 `window.__sceneReady` 를 참으로 둔다. 읽지 못하면 `window.__sceneError` 에 글이 선다. 클립은 clip 과 time 을 준 자세로 멈추고, 주지 않으면 모델의 기본 자세다. 그림은 `page.screenshot()` 이나 `document.querySelector("canvas").toDataURL()` 로 받는다. (헤드리스 크롬에서 두 번 열어도 바이트까지 같다)
- 화면: 왼쪽 하이어라키, 가운데 씬 화면, 아래 애셋(기본 도형과 조명, 모델, 머티리얼), 오른쪽 인스펙터(고른 것이 없으면 씬 설정). 칸 사이를 끌어 크기를 바꾼다. 위의 편집과 보기로 오간다.
- 놓기: 애셋의 도형, 빛, 카메라, 모델을 씬 화면에 끌면 바닥이나 다른 물체 위에 붙어 미리 보이고, 놓은 자리에 생긴다. 머티리얼은 물체 위에 끌어 적용한다. 창에 모델 파일(`.glb`, `.vrm`, 이진 `.fbx`)을 놓으면 새 물체가 된다. 가장 긴 쪽이 40 을 넘거나 0.05 보다 작은 모델은 10 의 거듭제곱으로 맞춰 놓고 알린다.
- 기즈모: W 이동, E 회전, R 스케일, X 로컬과 월드. 위 막대에서 그리드, 회전, 스케일 스냅을 켜고, 끄는 동안 Ctrl 로 뒤집는다. V 를 누른 채 끌면 버텍스 스냅이다. Alt 를 누르고 끌면 복제하며 옮긴다. Ctrl+Shift+D 는 앞의 복제와 같은 간격으로 이어 놓는다. End 는 아래 물체나 바닥에 내린다. 단축키는 도움말(?)에 모두 있다.
- 지형: 추가 메뉴의 '지형 만들기' 로 크기와 해상도를 정해 만들고, B 로 붓을 쥔다. 1 높이, 2 부드럽게, 3 평평하게, 4 노이즈, 5 칠하기, [ ] 크기, - = 세기, 쉼표와 마침표 가장자리 풀림, Shift 는 내리기와 높이 집기. 레이어는 인스펙터의 카드에서 고르고, 그림을 놓아 더하거나 바꾼다. 높이와 무게는 지형 파일(.terrain, TerrainData.writeBytes), 레이어의 값은 씬 파일에 든다. 처음 레이어의 그림은 `node tools/sceneviewer/buildterrainlayers.mjs` 가 코드로 짓는다.
- 화면 움직이기: Alt 를 누르고 끌면 둘레로 돌고, 오른쪽을 누른 채 W A S D 로 난다. 보기에서는 끌기 돌리기, 오른쪽 끌기나 시프트 끌기 옮기기, 휠과 두 손가락 확대, 두 번 누르기나 F 모델에 맞추기.
- 끌어다 놓기: `.scene3d.json`(딸린 모델과 텍스처를 같이, 폴더째도 된다), 모델, `.hdr`(환경으로), 그림(놓은 물체의 재질에). FBX 가 바깥 텍스처를 가리키면 그 그림도 같이 놓는다. 없으면 그것 없이 그리고 상태줄에 이름을 알리며, 뒤에 놓으면 다시 읽는다. 보기에서는 모델을 씬의 빈 자리(isSlot)에 끼우고, 다른 씬으로 바꿔도 이어서 끼운다.
- 저장: 크롬 계열은 고른 파일에 덮어쓰고(Ctrl+S), 그 밖에는 내려받는다. 모델과 텍스처는 씬 파일에 들지 않으니 같은 폴더에 둔다. 새 프리팹이나 깎은 지형이 있으면 Ctrl+S 가 폴더를 묻고, 그 뒤로는 그 폴더에 바뀐 파일만 쓴다. 파일 메뉴의 '모델까지 폴더에 모아 저장' 이 한꺼번에 쓴다. 잠근 물체는 도구만의 칸 `editor` 로 적고, 엔진은 그 칸을 그대로 두고 쓰지 않는다.
- 씬 템플릿(tools/sceneviewer/scenes): empty(해와 카메라만), studio(애셋 뷰어용 스튜디오), outdoor(넓은 땅과 낮의 하늘), terrain(언덕과 흙길과 바위가 있는 지형), toon(툰 캐릭터), realistic(실사 재질, 절차 하늘과 반사), example(기본 도형만으로 짠 등대 섬). studio, toon, realistic 은 빈 자리가 하나고 모델을 1.8 로 맞춘다. 새로 만들 때는 빈 자리를 뺀다. 팀의 씬 파일은 이것을 베껴 고친다.
- 라이트맵: 물체의 '라이트맵 스태틱' 을 켜고 씬 설정의 라이트맵 칸(편집 메뉴에도 있다)에서 '라이트맵 굽기' 를 누르면 이 페이지에서 바로 구워 건다. 씬과 함께 저장하고(구운 것은 baked 폴더), 굽기 하나가 되돌리기 한 칸이다. 굽는 동안에도 씬을 고칠 수 있고, 아래의 취소로 멈춘다.
  - 위 명령줄 도구와 같은 러스트 소스를 wasm 으로 지어 웹 워커가 나눠 돌고, 나오는 파일은 명령줄과 바이트까지 같다. 워커 수는 기계의 코어와 메모리에 맞춘다. 큰 씬은 굽기 자료를 저장해 명령줄로 굽고 구운 파일을 불러온다. (명령줄이 더 빠르고 메모리 상한이 없다)
  - 굽는 셈(러스트 저장소의 tools/lightbaker)을 고쳤으면 `node tools/sceneviewer/buildlightbaker.mjs` 로 tools/sceneviewer/lightbaker.wasm 을 다시 짓고 build.mjs 로 묶는다. (cargo 와 wasm32-unknown-unknown 이 있어야 한다, 러스트 저장소는 tools/lightbaker.mjs 처럼 VANILLA_ENGINE_PATH 로 가리킨다) wasm 은 sceneviewer.html 안에 들어 따로 올릴 파일이 없다.
- 씬 파일의 꼴은 ARCHITECTURE.md 6-5.

## GPU 압축 텍스처(KTX2) 파일을 만드는 명령. (크로노스 ktx 도구)
엔진은 압축 파일을 만들지 않는다. 크로노스의 ktx 도구(KTX-Software, https://github.com/KhronosGroup/KTX-Software/releases )로 만들어 게임 애셋에 넣는다. 아래 명령은 4.4.2 로 만들어 엔진이 읽는 것을 확인했다.
```bash
# 3D 재질의 색. (PC 는 BC7, 모바일은 ASTC 와 ETC2, 밉맵까지)
ktx create --format R8G8B8A8_SRGB --generate-mipmap --encode uastc rock.png rock.uastc.ktx2
ktx transcode --target bc7 --zlib 9 rock.uastc.ktx2 rock.bc7.ktx2
ktx transcode --target etc-rgba --zlib 9 rock.uastc.ktx2 rock.etc2Rgba8.ktx2
ktx transcode --target bc1 --zlib 9 rock.uastc.ktx2 rock.bc1Rgb.ktx2
ktx create --format ASTC_6x6_SRGB_BLOCK --generate-mipmap --zlib 9 rock.png rock.astc6x6.ktx2
# 노멀 맵. (두 채널 BC5, 색이 아니라 자료)
ktx create --format R8G8B8_UNORM --assign-tf linear --normal-mode --generate-mipmap --encode uastc normal.png normal.uastc.ktx2
ktx transcode --target bc5 --zlib 9 normal.uastc.ktx2 normal.bc5.ktx2
# 2D 그림. (panel.premultiplied.png 는 알파를 미리 곱한 그림)
ktx create --format R8G8B8A8_SRGB --encode uastc panel.premultiplied.png panel.uastc.ktx2
ktx transcode --target bc7 --zlib 9 panel.uastc.ktx2 panel.bc7.ktx2
ktx create --format ASTC_4x4_SRGB_BLOCK --zlib 9 panel.premultiplied.png panel.astc4x4.ktx2
```
- 파일 이름에 CompressedTextureFormat 의 글을 쓰면 CompressedTexture.selectFormat 이 고른 꼴로 바로 주소를 짓는다. 하나도 받지 않는 기기를 위해 PNG 도 둔다.
- 크로노스의 문서 페이지는 배포판보다 앞선 판의 옵션을 적는다. 4.4.2 의 --encode 는 basis-lz 와 uastc 뿐이다. 쓰는 판의 `ktx create --help` 를 본다.
- 초압축은 --zlib 만 쓴다. --zstd 와 transcode 하지 않은 uastc, basis-lz 파일은 엔진이 까닭을 알리며 거절한다. 게임을 배포할 때 전송 압축(gzip, brotli)이 걸리면 --zlib 을 빼도 된다.
- BC 꼴은 너비와 높이가 4 의 배수여야 한다. 밉맵을 쓸 것은 만들 때 --generate-mipmap 을 준다. (GPU 가 압축 꼴의 밉맵을 짓지 못한다)
- 2D 그림은 알파를 미리 곱한 것이어야 한다. 화소마다 저장된 바이트에 그대로 색 x 알파 / 255 를 한다. (엔진의 2D 는 화면 색 그대로 합성한다) 4.4.2 는 곱하는 옵션도 표시도 없으니 곱한 PNG 를 준비하고, 게임에서 CompressedTexture.setAlphaPremultiplied(true) 를 부른 뒤 getImage 로 그림을 받는다. 불투명한 그림은 곱할 것이 없고 부르기만 한다.
- 아래 줄부터 둔 텍스처가 필요하면(Material 의 flipY) ktx create 에 --convert-texcoord-origin bottom-left 를 준다.
- 아틀라스와 글자가 든 그림은 4x4 블록의 경계에서 색이 번질 수 있다. BC7 이나 ASTC 4x4 를 쓰고 조각 사이를 4 화소 넘게 띄운다.
