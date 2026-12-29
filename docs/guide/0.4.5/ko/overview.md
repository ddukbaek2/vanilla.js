# vanilla.js

**외부 의존성 없이 바닐라 자바스크립트로 만드는 경량 웹게임 엔진**

## 소개

vanilla.js 는 외부 라이브러리 없이 브라우저에서 바로 동작하는 웹게임 엔진입니다.
번들 하나를 모듈로 불러오면 씬, 노드, 입력, UI, 파티클, 오디오가 모두 준비됩니다.

![Toon Shading 예제: VRM 캐릭터를 3 톤 램프, 얼굴 그림자, 머리카락 하이라이트, 바깥선, 블룸으로 그린 툰 렌더링](../images/toon-shading.webp)

- 런타임 의존성 0. 아래 명령으로 0.4.5 소스를 묶으면 `vanilla.min.js` 약 2.6 MB, `gzip -9` 약 0.76 MB 입니다. (초안 src/experimental 은 묶음에 들지 않습니다) 게임을 소스에서 esbuild 로 묶으면 쓰는 것만 듭니다. (2D 와 UI 만 쓰는 게임은 3D 가 빠집니다)
- WebGL2 렌더러. 스프라이트, 텍스트, 도형, 마스크가 같은 출력 경로를 쓰고, 묶어 그리기와 화면 밖 거르기가 기본으로 켜져 있습니다
- 블렌드 모드는 Canvas2D 합성 26 가지를 모두 그립니다. overlay, soft-light, hue 같은 13 가지와 렌더 타겟에 그리는 multiply 는 그릴 영역 아래를 떠 와 W3C Compositing and Blending 공식대로 셰이더로 섞습니다
- 노드 / 컴포넌트 구조, 해상도 대응 뷰, 제약 기반 레이아웃, 창 쌓기를 갖춘 UI 시스템
- 파티클, 셰이더 효과, 타임라인, 스키닝 3D, 툰 3D 가 같은 API 위에 얹혀 있습니다
- 러스트로 옮긴 [vanilla-engine](https://github.com/ddukbaek2/vanilla-engine) 과 공개 API 와 동작을 맞춰 둡니다
- 공개 API 전체에 JSDoc 타입이 붙어 편집기 자동 완성과 타입 힌트가 동작합니다

## 주요 기능

| 갈래 | 내용 |
| --- | --- |
| 코어 | `Engine` 루프(최대 FPS, 페이지 이벤트, 검증용 화면 저장), `Scene` / `SceneManager`, `Node` 계층(`WorldNode` / `UINode`), `Component`, `TimeManager`, `InputManager`(마우스 단추, 손가락 목록, 마지막 입력 장치, 막을 키), `InputActions`(입력 동작), `GamepadManager`(진동, 패드 종류), `ViewManager`(해상도 대응, 세이프 에어리어, 렌더 배율 상한), `TouchRaycaster` / `TouchRecognizer`, `PointerCursor` |
| 렌더링 | WebGL2 `Graphic`(스프라이트, 구운 글자와 거리장 글자, 리치 텍스트, 도형, 둥근 사각형, 고리와 호, 선분 묶음, 스텐실 클립, 블렌드 모드 26 가지), 묶어 그리기와 화면 밖 거르기(기본 켬), `Mask`, `Outline`, `SoftShade`, `ShadowText`, `ShadowImage`, `Camera2D`, 글자 텍스처 캐시, 실행 중 아틀라스, GPU 압축 텍스처(`CompressedTexture`, KTX2), 셰이더 프로그램 교체, `ShaderWarmer` |
| UI | 버튼 / 토글 / 스크롤 뷰 / 스크롤 바 / 슬라이더 / 입력 필드 / 진행 바 / 진행 고리 / 리스트 뷰 / 드롭다운 / 컨텍스트 메뉴 / 다이얼로그 / 토스트 / 스피너 / 선, 막대 차트, 창 쌓기(`UIWindowLayer`, `UIWindow`, `UIConfirmWindow`), `ButtonMotion`, `ToastMotion`, `UIHitArea`, `UIScale`, `UIDocument`, 제약 기반 레이아웃(`LayoutSolver`) |
| 효과 | `ParticleSystem`(방출 모양, 렌더 모양, 버스트, 수명 곡선, 끌개, 월드 공간), `TrailRenderer`, `ShaderSprite` 49 종, `ScreenEffect` 59 종, `HeatHazeEffect`, `Shaker`, `FloatingText` |
| 애니메이션 | `Timeline` 런타임(트랙 보간, 이징 31 종 + 베지어, 이벤트 / 마커 / 사운드 / 파티클), `Animator` 상태 기계, `Tween`(노드 속성 트윈 포함), `SpriteAnimator` |
| 3D | `DrawQueue3D`(재질을 섞어 담는 그리기 줄), `LitMaterial` / `UnlitMaterial` / `ToonMaterial` / `SkinMaterial`(사람 피부), `SkinnedModel`(glTF / GLB / FBX, 스키닝, 모프 타깃), `LightEnvironment`(해, 점광, 환경맵 `EnvironmentMap`, 절차 하늘, 반사 프로브, 라이트 프로브, 라이트맵), `ShadowMap`(캐릭터 그림자 칸) / `ShadowAtlas`, `PostProcessStack`(블룸, 톤매핑, 색 보정, FXAA, 모서리 어둠, 깊이 림, 화면 공간 반사), 스텐실과 깊이 비교, 텍스처 스트리밍, `LodGroup`, `SkinnedModelRenderer`, `HumanSkinRenderer`, `Camera3D`, `RenderTarget`(멀티샘플) / `FullscreenPass`, `Scene3D`(씬 파일 `.scene3d.json` 하나로 카메라, 빛, 후처리, 재질, 물체를 읽고 고치고 저장, 도구 Scene Editor) |
| 툰 3D | `ToonRenderer`(그늘 램프 셀 셰이딩: 바탕과 1 차, 2 차 그늘의 Step, Feather, 램프 텍스처, 그림자가 그늘 색으로, 단단한 툰 하이라이트와 림, 그늘 쪽 림, 매트캡, 천사 고리(2 번 UV), 색마다 빛 색 켜고 끄기, 거리에 따라 굵기를 맞추고 멀면 사라지는 껍데기 바깥선, 디졸브, 앞머리 그림자, 인스턴싱, 해 그림자와 점광, 스포트라이트 그림자 아틀라스(`ShadowAtlas`), `ToonLightSet` 빛 묶음과 점광, 스포트라이트, `ToonMaterial` 셰이더 조각, 인스턴스 꼴과 영구 인스턴스 버퍼), `MeshBuilder`, `readGlbArrays`, `ScreenOutline`(바로 이웃 경계에서 잡고 점프 플러딩으로 넓히는 화면 공간 바깥선, 실루엣과 꺾임 선 굵기 따로, 모형마다 끄고 켜기), `ToonVfx`, `ToonView3D` |
| 물리와 길 찾기 | `PhysicsWorld2D` / `PhysicsWorld3D`(강체, 이음매, 센서, 광선과 모양 던지기), `CharacterController2D` / `CharacterController3D`, `RigidBody2D`(몸을 따르는 노드), `NavigationMesh3D` / `NavigationCrowd3D` |
| 게임 보조 | `FiniteStateMachine`, `PathFinder`, `Grid`, `Collision2D`, `Steering2D`, `PlatformerBody`, `ObjectPool`, `SeededRandom`, `FixedStepper`, `Localization`, `LanguagePack`, `UIFont`, `DynamicFont`, `Format`, `PersistedStore`, `LocalStorage`, `DialogueRunner`, `Typewriter`, `CameraGestures`, `FrameProbe`, `GraphicsQualityGovernor`, `BuildInfo`, `SaveGameManager`(세이브 슬롯), `PlatformService`(계정, 도전 과제, 클라우드 세이브) |
| 애셋 | `ImageAsset`, `TextAsset`, `JsonAsset`, `BlobAsset`, `FontAsset`, `AudioAsset`, `AssetLoader`(함께 받기, 진행률, 실패 목록), `LoadingProgress`, `SpriteAtlas` |
| 오디오 | `AudioPlayer`, `AudioBus`, `SoundSystem`(소리 표, 배경음악, 효과음 버스, 음소거 규칙), `SoundEffectPool`, `BeepPlayer` |

## 게임

엔진으로 만든 플레이 가능한 결과물입니다.

| 게임 | 링크 |
| --- | --- |
| Pipe Mania | [열기](https://vanillapunch.com/games/#pipemania) |

## 저장소 구조

```
src/            엔진 소스
	base/         수학, 색, 자료구조(collection/), 난수
	core/         엔진 루프, 씬, 노드, 입력, 렌더링(Graphic), 소리
	ui/           UI 컴포넌트, 레이아웃
	effect/       파티클, 트레일, ShaderSprite, ScreenEffect, HeatHazeEffect
	animation/    타임라인, Animator, Action
	graphics3d/   3D 그래픽스 (툰 3D 는 toon/)
	physics2d/    2D 강체 물리, 이음매, 캐릭터 컨트롤러
	physics3d/    3D 강체 물리와 캐릭터 컨트롤러
	navigation3d/ 3D 길 찾기 메시와 무리
	scenecollision3d/ 3D 씬 파일의 충돌과 길 찾기
	game/ misc/   게임 보조 기능
	resource/     애셋 로더
	web/          브라우저 연동
	experimental/ 0.4.0 뒤 기능의 초안 (import.js 와 묶음에 들지 않음, experimental.js 를 직접 불러옴, API 가 바뀔 수 있음)
	deprecated/   폐기와 폐기 예정
examples/       샘플 (배포본과 같은 소스)
tools/          웹 저작 도구와 명령줄 도구
build/          번들 산출물 (vanilla.js / vanilla.min.js)
import.js       공개 API 진입점
UPDATE.md       업데이트 기록
```

## 개발 환경

- Windows 11 Pro, macOS(애플 실리콘)
- VSCode
	- Gemini Code Assist / Korean Language Pack / Live Server / Task Explorer
- Node.js v25
	- esbuild (번들링), jsdoc (문서 생성)

## 링크

- 저장소: <https://github.com/ddukbaek2/vanilla.js>
- 엔진 소개: <https://vanillapunch.com/tools/#vanillajs>
- 문서: <https://vanillapunch.com/docs/vanilla.js/>
- 업데이트 소식: <https://vanillapunch.com/news/?kind=patch>
- 문의: <https://vanillapunch.com/support/>

## 라이선스

[MIT](https://github.com/ddukbaek2/vanilla.js/blob/release/LICENSE) © vanillapunch


- 엔진에 들어간 제3자 코드와 표(크로미엄과 블링크, tween.js, Kiwi, gl-matrix, Separable SSS, Box2D, 초안의 libtiled)의 고지는 [THIRD_PARTY_LICENSES.md](https://github.com/ddukbaek2/vanilla.js/blob/release/THIRD_PARTY_LICENSES.md) 에 모았습니다. 런타임 패키지 의존은 없습니다. 묶음과 웹 도구 html 머리의 한 줄 주석이 엔진 라이선스와 이 파일을 가리킵니다. 엔진을 묶어 낸 게임은 LICENSE 와 이 파일을 함께 냅니다. (`tools/project.cjs build` 가 출력에 두 파일을 복사합니다)
- 기본 글꼴 DOSGothic(MIT, https://github.com/hurss/fonts)은 묶음에 들지 않고 실행할 때 jsDelivr 에서 받습니다. (`src/core/engine.js`)
- 예제 자산(`examples/`)의 출처와 라이선스는 THIRD_PARTY_LICENSES.md 의 Example Assets 와 자산 폴더의 README.md 에 있습니다. 3D 캐릭터와 애니메이션은 Quaternius(CC0), 여우는 Khronos 샘플(CC0 과 CC BY 4.0)입니다. oldface 의 얼굴 에셋은 MetaHuman(Epic Games, 데모 전용, https://www.metahuman.com/ , https://www.metahuman.com/en-US/license)이고 엔진 라이선스에 들지 않습니다. 문의나 제외 요청은 contact@vanillapunch.com 으로 보내 주세요. (`examples/oldface/ASSETS_LICENSE.md`)
