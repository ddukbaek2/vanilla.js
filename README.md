<div align="center">

# vanilla.js

**외부 의존성 없이 바닐라 자바스크립트로 만드는 경량 웹게임 엔진**

[![version](https://img.shields.io/badge/version-0.4.6-d4b06a?style=flat-square)](UPDATE.md)
[![license](https://img.shields.io/badge/license-MIT-3f3f46?style=flat-square)](LICENSE)
[![dependencies](https://img.shields.io/badge/dependencies-0-3f3f46?style=flat-square)](import.js)
[![renderer](https://img.shields.io/badge/renderer-WebGL2-3f3f46?style=flat-square)](src/core/graphic.js)
[![jsdoc](https://img.shields.io/badge/typing-JSDoc-3f3f46?style=flat-square)](src)

[소개](#소개) / [장점](#장점) / [설치와 빠른 시작](#설치와-빠른-시작) / [샘플](#샘플) / [문서](#문서) / [업데이트 기록](UPDATE.md)

</div>

---

## 소개

vanilla.js 는 외부 라이브러리 없이 브라우저에서 바로 동작하는 웹게임 엔진입니다.
번들 하나를 모듈로 불러오면 씬, 노드, 입력, UI, 파티클, 오디오가 모두 준비됩니다.

## 장점

- 런타임 의존성 0. 게임을 소스에서 esbuild 로 묶으면 쓰는 것만 듭니다
- WebGL2 렌더러. 묶어 그리기와 화면 밖 거르기가 기본으로 켜져 있고, 블렌드 모드는 Canvas2D 합성 26 가지를 모두 그립니다
- 노드 / 컴포넌트 구조, 해상도 대응 뷰, 제약 기반 레이아웃, 창 쌓기를 갖춘 UI 시스템
- 파티클, 셰이더 효과, 타임라인, 스키닝 3D, 툰 3D 가 같은 API 위에 얹혀 있습니다
- UI, 파티클, 타임라인, 통합 편집기를 브라우저에서 바로 여는 웹 저작 도구
- 러스트로 옮긴 [vanilla-engine](https://github.com/ddukbaek2/vanilla-engine) 과 공개 API 와 동작을 맞춰 둡니다
- 공개 API 전체에 JSDoc 타입이 붙어 편집기 자동 완성과 타입 힌트가 동작합니다

## 설치와 빠른 시작

엔진 번들(`build/vanilla.js`)을 모듈로 불러옵니다. 번들은 `node tools/bundle.cjs` 로 짓습니다.

```html
<canvas id="mainCanvas"></canvas>
<script type="module">
	import { Engine, EngineConfiguration, Scene, Vector2, Rect, Colors } from "./build/vanilla.js";

	class MainScene extends Scene {
		draw(graphic) {
			super.draw(graphic);
			graphic.setFillColor(Colors.white);
			graphic.drawRect(Rect.create(100, 100, 200, 120));
		}
	}

	const engineConfiguration = new EngineConfiguration();
	engineConfiguration.canvasId = "mainCanvas";
	engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
	engineConfiguration.autoResizeOnWindowResize = true;
	const engine = new Engine(engineConfiguration);
	engine.run(new MainScene());
</script>
```

## 샘플

소스는 저장소의 `examples/` 에 있고, 아래 링크는 배포본입니다.

| 샘플 | 데모 |
| --- | --- |
| Toon Shading | [열기](https://vanillapunch.com/tools/demo/toonshading/) |
| Old Face | [열기](https://vanillapunch.com/tools/demo/oldface/) |
| Ancient Mountain | [열기](https://vanillapunch.com/tools/demo/ancientmountain/) |
| Neon Horizon | [열기](https://vanillapunch.com/tools/demo/neonhorizon/) |
| UI Showcase | [열기](https://vanillapunch.com/tools/demo/uishowcase/) |
| Particle Effects | [열기](https://vanillapunch.com/tools/demo/particleeffects/) |
| Timeline Showcase | [열기](https://vanillapunch.com/tools/demo/timelineshowcase/) |
| Sprite Effects | [열기](https://vanillapunch.com/tools/demo/spriteeffects/) |

웹 저작 도구(Scene Editor, UI Editor, Particle Editor, Timeline Editor, Visual Editor)는 <https://vanillapunch.com/tools/> 에서 바로 열립니다.

## 문서

사용법, 주요 기능, 도구, 저장소 구조, 개발 환경은 사이트 문서에 있습니다.

- 문서 첫 화면: <https://vanillapunch.com/docs/vanilla.js/>
- 프로젝트 시작(번들 만들기, 프로젝트 폴더 꼴, 빌드 도구): <https://vanillapunch.com/docs/vanilla.js/guide/project-setup/>
- 빠른 시작과 예제 목록: <https://vanillapunch.com/docs/vanilla.js/guide/getting-started/>
- 도구: <https://vanillapunch.com/docs/vanilla.js/guide/tools/>
- 구조 설계: <https://vanillapunch.com/docs/vanilla.js/guide/architecture/>
- 업데이트 기록: [UPDATE.md](UPDATE.md)

## 엔진으로 만든 게임

| 게임 | 링크 |
| --- | --- |
| Pipe Mania | [열기](https://vanillapunch.com/games/#pipemania) |

## 링크

- 저장소: <https://github.com/ddukbaek2/vanilla.js>
- 엔진 소개: <https://vanillapunch.com/tools/#vanillajs>
- 문서: <https://vanillapunch.com/docs/vanilla.js/>
- 업데이트 소식: <https://vanillapunch.com/news/?kind=patch>
- 문의: <https://vanillapunch.com/support/>

## 라이선스

[MIT](LICENSE) © vanillapunch

- 엔진에 들어간 제3자 코드와 표의 고지는 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) 에 모았습니다. 런타임 패키지 의존은 없습니다. 자세한 것은 [문서](https://vanillapunch.com/docs/vanilla.js/guide/overview/) 의 라이선스 절에 있습니다.
- 예제 자산(`examples/`)의 출처와 라이선스는 THIRD_PARTY_LICENSES.md 의 Example Assets 와 자산 폴더의 README.md 에 있습니다. oldface 의 얼굴 에셋은 MetaHuman(Epic Games, 데모 전용, https://www.metahuman.com/ , https://www.metahuman.com/en-US/license)이고 엔진 라이선스에 들지 않습니다. 문의나 제외 요청은 contact@vanillapunch.com 으로 보내 주세요.
