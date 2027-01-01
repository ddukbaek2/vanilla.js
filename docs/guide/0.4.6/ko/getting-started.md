# 빠른 시작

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

![빠른 시작 코드를 돌린 화면: 검은 바탕에 흰 사각형 하나](../images/quickstart.webp)

번들을 직접 만들 때는 esbuild 를 씁니다. 저장소 루트에서 아래 명령이 `build/vanilla.js` 와 `build/vanilla.min.js` 를 짓습니다.

```bash
node tools/bundle.cjs
```

- `vanilla.js` 는 줄과 들여쓰기를 남기고 주석을 뺀 읽는 판입니다. 원래 소스와 주석은 소스 맵(`vanilla.js.map`)에 들어 있습니다. `vanilla.min.js` 는 줄인 판입니다.

## 샘플

모두 저장소의 `examples/` 에 소스가 있고, 아래 링크는 배포본입니다.

| 샘플 | 설명 | 데모 | 소스 |
| --- | --- | --- | --- |
| Toon Shading | VRM 1.0 캐릭터의 애니풍 렌더링. 3 톤 램프, 구면 노멀 얼굴 그림자, 앞머리 그림자, 천사 고리, 화면 공간 림, 아웃라인, 스프링 본, Quaternius(CC0) 본 애니메이션 8 종 | [열기](https://vanillapunch.com/tools/demo/toonshading/) | [`examples/toonshading`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonshading) |
| Old Face | MetaHuman(Epic Games, 데모 전용) 얼굴의 PBR. 서브서피스 스캐터링, 표정 주름 맵, 그룸 카드 머리카락, 눈 굴절, 머티리얼 그래프 패널. 에셋 고지: [MetaHuman](https://www.metahuman.com/), [라이선스](https://www.metahuman.com/en-US/license) | [열기](https://vanillapunch.com/tools/demo/oldface/) | [`examples/oldface`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/oldface) |
| Ancient Mountain | 절차 지형(경사, 고도 3 중 블렌딩)과 하늘, 구름, 섀도우 맵, 걷기 / 달리기 / 등반하는 캐릭터 | [열기](https://vanillapunch.com/tools/demo/ancientmountain/) | [`examples/ancientmountain`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/ancientmountain) |
| Neon Horizon | 절차 하늘(초콜릿 하늘, 바닐라 태양)과 함대 3D 모델, 엔진 글로우, 기함 주포 연출 | [열기](https://vanillapunch.com/tools/demo/neonhorizon/) | [`examples/neonhorizon`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/neonhorizon) |
| UI Showcase | UI 컴포넌트 전시. 버튼, 스크롤 뷰, 리스트, 차트, 다이얼로그, 레이아웃 | [열기](https://vanillapunch.com/tools/demo/uishowcase/) | [`examples/uishowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/uishowcase) |
| Particle Effects | 불 / 분수 / 눈 / 비 / 폭발 등 파티클 프리셋 18 종 | [열기](https://vanillapunch.com/tools/demo/particleeffects/) | [`examples/particleeffects`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/particleeffects) |
| Timeline Showcase | 타임라인 편집기로 만든 문서 8 종 재생. 트랜스포트, 스크럽, 마커 / 이벤트 | [열기](https://vanillapunch.com/tools/demo/timelineshowcase/) | [`examples/timelineshowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/timelineshowcase) |
| Sprite Effects | `ShaderSprite` 49 종, `ScreenEffect` 59 종, 게임 연출 조합 시연 | [열기](https://vanillapunch.com/tools/demo/spriteeffects/) | [`examples/spriteeffects`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/spriteeffects) |

배포본이 없는 예제: [`examples/cameratour`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/cameratour)(돌아가는 `Camera2D`, 노드 트윈, `Indicator`), [`examples/toonmaterial`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonmaterial)(툰 확장 시험 장면: 머티리얼 셰이더 조각, 텍스처와 데칼, 점광, 반 램버트 띠, 더하기 홀로그램, 평면 거울, 영구 인스턴스 버퍼), [`examples/toonstyle`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonstyle)(툰 셰이딩과 바깥선 견주기 장면, 러스트 예제 toonstyle 과 같은 장면), [`examples/scene3d`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/scene3d)(3D 씬 파일 `camp.scene3d.json` 을 `Scene3D` 로 읽어 노드 사각형에 띄우고, 카메라 바꾸기와 낮, 저녁 바꾸기), [`examples/scenewalk`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/scenewalk)(씬 파일 하나로 만든 맵: 씬 파일의 충돌로 걷고, 구워 둔 길 찾기 메시로 누른 자리까지 가기)

러스트 엔진 예제와 이름, 장면이 같은 예제(배포본 없음): [`examples/nodebasics`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/nodebasics)(노드와 컴포넌트, 직접 만든 컴포넌트), [`examples/asyncawait`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/asyncawait)(async loadAssets, `Wait.seconds`, `Wait.nextFrame`, `fadeScreen`), [`examples/blendmodes`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/blendmodes)(블렌드 모드 26 가지, 파티클 쿼드, 바꿔 끼운 셰이더, 반투명 렌더 타겟), [`examples/devtoolsshowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/devtoolsshowcase)(개발자 도구 하이어라키와 인스펙터), [`examples/loadingshowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/loadingshowcase)(`AssetLoader`, 바꾼 로딩 화면, `FixedStepper`, `BuildInfo`), [`examples/misctour`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/misctour)(`ImageScroller`, `Camera2D`, `PathFinder`, `NodeLayout`, `Typewriter`, `FloatingText`, `TouchEffect`, `SpriteAnimator`, `VirtualPad`), [`examples/engineextras`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/engineextras)(`Outline`, `UIProgressRing`, `SoftShade`, 글자 꾸밈, `CameraGestures`, 단추 반응, 토스트), [`examples/inputgallery`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/inputgallery)(`UIInputField`, 리치텍스트, `InputActions`, 흉내 낸 입력), [`examples/effectgallery`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/effectgallery)(`ShaderSprite` 50 가지, 영역에 건 `ScreenEffect`, `TrailRenderer`, `ParticleSystem` 여덟), [`examples/glyphparity`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/glyphparity)(글자 래스터 견주기), [`examples/audiotone`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/audiotone)(소리 장치 확인), [`examples/gamepadlist`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/gamepadlist)(게임패드 목록)

러스트 엔진 예제와 이름, 장면이 같은 예제 2(배포본 없음, `?capture=` 로 같은 프레임을 찍어 견줌): [`examples/quickstart`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/quickstart)(빠른 시작, 흰 사각형 하나), [`examples/scenedocument`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/scenedocument)(`UIDocument` 씬 파일 읽기와 다시 내보내기), [`examples/uiscenelayout`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/uiscenelayout)(`UIScene`, `UINode` 제약 레이아웃, 세이프 에어리어 가이드), [`examples/textshaping`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/textshaping)(오른쪽에서 왼쪽 글, 기울임과 굵게, 낱말 줄바꿈, 색 이모지, `DynamicFont`), [`examples/textnodeextras`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/textnodeextras)(글자 칸 맞춤, `drawRing`, `drawArc`, `drawLineSegments`, `SpriteAtlas`, `convertViewToLocal`), [`examples/toonshowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonshowcase)(기본 도형, GLB 뼈대 움직임, 인스턴싱 바위 2 천, 그림자, HDR 블룸), [`examples/toonfx`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonfx)(`ToonScreenOutline`, `ToonVfx` 터짐, 빔, 번개, 리본), [`examples/toonview`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonview)(`ToonView3D`, `ToonDrawQueue`, `Camera3D.projectToView`, 색 보정), [`examples/toonpost`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonpost)(`ToonPostProcess` 멀티샘플, 다단 블룸, LDR 길, `ToonVfx` 자국과 사건 열쇠), [`examples/uigallery`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/uigallery)(단추, 토글, 슬라이더, 진행률, 이미지 뷰, 스크롤 뷰, 흉내 낸 입력), [`examples/uigallery2`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/uigallery2)(목록, 스냅 뷰, 드롭다운, 끌기, 차트, 스피너, 토스트, 메뉴, 대화 상자), [`examples/windowshowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/windowshowcase)(`UIWindowLayer` 창 쌓기, 확인 창, `fadeScreen`, 게임 영역 기준, 놀이 입력), [`examples/panelayout`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/panelayout)(`Pane`, `PaneStyle` 화면 분할 패널), [`examples/modelviewer`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/modelviewer)(`SkinnedModel` GLB 와 FBX 읽기, FBX 애니메이션 붙이기, 코드로 짓는 땅 GLB, `ShadowMap`, `RenderTarget`, `BloomEffect` 합성, `?measureAssetCache=1` 자산 캐시 재기)
