# 저작 도구

엔진과 함께 오는 저작 도구가 만드는 파일을 게임에서 불러 쓰는 방법을 다룹니다. UI Editor 의 `.uiasset.json`, Timeline Editor 의 `.timeline.json`, Particle Editor 의 `.vfx.json`, Visual Editor 의 `.scene.json` 과 `.prefab.json`, Scene Editor 의 `.scene3d.json` 차례로 보고, 끝에 명령줄 도구가 만든 결과를 어디에 쓰는지 정리합니다. 도구 목록과 여는 곳은 "도구" 장에 있습니다.

## 도구와 파일

| 도구 | 데모 | 만드는 파일 | 엔진에서 읽는 곳 |
| --- | --- | --- | --- |
| UI Editor | [열기](https://vanillapunch.com/tools/editor/uieditor/) | `.uiasset.json` (처음 이름 `ui.uiasset.json`) | `new UIDocument().fromJsonText` |
| Timeline Editor | [열기](https://vanillapunch.com/tools/editor/timelineeditor/) | `.timeline.json` (처음 이름 `titlecard.timeline.json`) | `Timeline.loadFromUrl`, `loadFromText`, `createFromJsonAsset` |
| Particle Editor | [열기](https://vanillapunch.com/tools/editor/particleeditor/) | `.vfx.json` (처음 이름 `effect.vfx.json`) | `ParticleSystem.applyDescription` |
| Visual Editor | [열기](https://vanillapunch.com/tools/editor/visualeditor/) | `scenes/*.scene.json`, `prefabs/*.prefab.json` | `new UIDocument().fromJsonText` |
| Scene Editor | [열기](https://vanillapunch.com/tools/editor/sceneviewer/) | `.scene3d.json` | `Scene3D.loadFromUrl`, `createFromFiles` ("3D" 장) |

- 도구마다 `tools/<도구 이름>/<도구 이름>.html` 이 엔진까지 한 파일에 담은 빌드라서, 서버 없이 파일로 열어도 동작합니다. 소스를 고친 뒤에는 `node tools/<도구 이름>/build.mjs` 로 다시 만듭니다.
- UI Editor, Timeline Editor, Particle Editor 는 저장하면 브라우저 내려받기로 파일을 받습니다. Visual Editor 는 크롬 계열 브라우저에서 폴더 열기로 연 폴더에 바로 쓰고, Scene Editor 는 고른 파일에 바로 씁니다. 그 밖의 브라우저에서는 내려받기로 받습니다.
- 받은 파일은 게임의 애셋 폴더에 두고 아래처럼 불러옵니다.

## UI Editor 문서 불러오기

`.uiasset.json` 은 노드 트리를 그대로 적은 UI 문서입니다. 판 번호와 뿌리 노드 하나로 되어 있고, 노드마다 종류, 이름, 위치, 배율, 회전, 투명도, 피벗, 앵커, 내용 크기, 컴포넌트, 자식을 적습니다.

![UI Editor 에 UI Showcase 의 컴포넌트 문서를 연 화면: 왼쪽 컴포넌트 목록과 하이어라키, 가운데 문서, 오른쪽 인스펙터](../images/tool-ui-editor.webp)

```json
{
	"version": 1,
	"root": {
		"type": "WorldNode",
		"name": "Root",
		"position": [0, 0],
		"contentSize": [960, 640],
		"components": [],
		"children": [
			{
				"type": "WorldNode",
				"name": "StartButton",
				"position": [40, 300],
				"contentSize": [240, 64],
				"components": [
					{ "type": "Paint", "color": [0.25, 0.5, 0.9, 1], "roundSize": 12 },
					{ "type": "UIButton" },
					{ "type": "UILabel", "text": "Start", "fontSize": 24 }
				],
				"children": []
			}
		]
	}
}
```

`new UIDocument()` 로 지은 문서의 `fromJsonText(jsonText)` 는 이 글을 살아 있는 엔진 노드 트리(`WorldNode`)로 되살려 뿌리를 돌려줍니다. 문서는 전역 상태가 없는 객체이고, 종류 표와 그림 해석기를 문서마다 따로 듭니다. 씬의 루트에 붙이면 그대로 보이고, 이름으로 노드를 찾아 동작을 붙입니다. `UIDocument.findNodeByPath(rootNode, pathText)` 는 문서 뿌리부터 이름을 `/` 로 이은 경로(뿌리 이름은 빼고 `/` 로 시작)로 노드를 찾고, 없으면 `null` 입니다.

```javascript
import { Engine, EngineConfiguration, UIScene, UIDocument, UIButton, UILabel, TextAsset, Vector2 } from "./build/vanilla.js";

class TitleScene extends UIScene {
	#documentRoot;

	constructor() {
		super();
		this.setLoadingMinDurationMs(0);
		this.#documentRoot = null;
	}

	async loadAssets() {
		await super.loadAssets();
		const textAsset = new TextAsset();
		await textAsset.load("examples/uisample/assets/title.uiasset.json");
		this.#documentRoot = new UIDocument().fromJsonText(textAsset.text);
	}

	initialize(engine) {
		super.initialize(engine);
		const documentRoot = this.#documentRoot;
		const root = this.getRoot();
		root.addChild(documentRoot);

		const startButtonNode = UIDocument.findNodeByPath(documentRoot, "/Panel/StartButton");
		const descriptionNode = UIDocument.findNodeByPath(documentRoot, "/Panel/Description");
		const startButton = startButtonNode.getComponent(UIButton);
		const descriptionLabel = descriptionNode.getComponent(UILabel);
		startButton.setClickedEvent(() => {
			descriptionLabel.setText("Start pressed");
		});
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(960, 640);
engineConfiguration.autoResizeOnWindowResize = true;
const engine = new Engine(engineConfiguration);
engine.run(new TitleScene());
```

- `UIScene.loadAssets()` 는 `UIScene` 이 로딩 화면을 보이는 동안 부르는 자리입니다. 덮어쓸 때는 `super.loadAssets()` 를 부릅니다. `Scene` 을 바로 이어받았으면 `load` 에서 읽습니다.
- 스크롤 뷰처럼 `UIView` 계열 위젯은 붙을 때 안쪽 content 노드를 스스로 만듭니다. 그래서 문서에는 위젯만 적고, content 안에 넣은 자식(목록 항목 등)은 `contentChildren` 으로 따로 적었다가 되살릴 때 content 아래에 붙입니다. content 노드의 이름은 `content` 이므로 경로에 넣어 찾습니다. (예: `/Panel/ItemList/content/Item0`)
- 다른 노드를 가리키는 값(노드 참조)은 문서에 `$nodeRef` 와 뿌리 기준 경로로 적혀 있고, 트리를 다 만든 뒤 이어 붙입니다. 경로는 이름으로만 적으므로 이름이 같은 형제가 있으면 앞의 것에 이어집니다. 그런 노드를 가리키면 적을 때 경고가 나니 형제 이름을 다르게 짓습니다.
- 숨긴 노드(`setVisible(false)`)는 `visible: false` 로 적고 되살립니다. 보이는 노드는 이 칸을 적지 않습니다.
- 노드 생성자가 스스로 만드는 컴포넌트와 자식(`UIWindow` 의 제목 막대, `UIImageView` 가 붙이는 `Sprite` 같은)은 문서의 앞에서부터 차례와 종류(자식은 이름)가 맞으면 그것에 문서 값을 넣고 겹쳐 만들지 않습니다. 그래서 읽고 다시 저장하면 같은 문서입니다.

### 그림 경로 해석

문서에는 그림 원본이 아니라 경로(`imagePath`)만 적힙니다. `Sprite` 와 `UIImageView` 가 이 칸을 씁니다. 되살릴 때 그림을 이으려면 `fromJsonText` 를 부르기 전에 그 문서의 `uiDocument.setImageResolver(resolver)` 로 경로 → `HTMLImageElement` 함수를 겁니다. 이 함수는 바로 돌려줘야 하므로(비동기 불가) 그림은 먼저 받아 둡니다. 해석기 대신 `await Promise.all(uiDocument.loadImages(jsonText))` 로 문서의 그림을 경로대로 받아 둘 수도 있습니다. 아직 읽히는 그림은 문서가 맡아 두었다가 `uiDocument.bindPendingImages()` 가 넣습니다(남은 수를 돌려줍니다). 찾지 못한 그림은 경고를 내고, 그 컴포넌트는 그림 없이 경로만 `imagePath` 에 남깁니다. 그사이 게임이 그림을 넣었거나 경로를 바꾼 컴포넌트는 덮지 않고, 읽지 못한 그림은 다음 `loadImages` 가 다시 요청합니다.

노드를 적은 문서는 `imagePath` 를 적은 컴포넌트의 그림을 경로로 기억합니다. 그래서 같은 문서로 적고 다시 읽은 복제본(`UIListView.setTemplateNode` 의 항목 같은)은 해석기나 `loadImages` 없이도 본의 그림을 그대로 씁니다.

### 컴포넌트와 노드 종류 등록

게임 쪽 `UIDocument` 가 처음부터 아는 컴포넌트는 `Paint`, `Sprite`, `Text`, `RichText`, `Mask`, `Outline`, `SoftShade`, `ShadowText`, `UIProgressRing`, `UILabel`, `UIImageView`, `UIButton`, `UIToggleButton`, `UIProgressView`, `UISlider`, `UIScrollView`, `ShadowImage` 이고(`new UIDocument().getComponentTypeNames()`), 노드 종류는 `WorldNode` 하나입니다. UI Editor 는 엔진이 내보내는 모든 컴포넌트와 `WorldNode` 파생 노드를 문서 형식에 등록해 씁니다. 그래서 편집기에서 쓴 종류가 게임 쪽 표에 없으면, 그 컴포넌트는 읽을 때 경고를 내고 빠지고 그 노드는 경고를 내고 `WorldNode` 로 되살아납니다.

편집기가 저장한 문서를 읽는 게임은 `fromJsonText` 앞에 `uiDocument.registerEditorTypes()` 를 한 번 부릅니다. 편집기가 등록하는 종류(컴포넌트 35, 노드 종류 12)를 같은 이름으로 모두 등록하고, 이미 등록한 이름은 그대로 둡니다. 하나씩 등록할 때는 `registerNodeType`, `registerComponentType` 을 씁니다. 예를 들어 입력칸(`UIInputField`)과 스크롤 바(`UIScrollBar`)는 `WorldNode` 를 이어받은 노드이고, 스냅 스크롤 뷰(`UISnapScrollView`)는 컴포넌트입니다.

```javascript
import { UIDocument, UIInputField, UIScrollBar, UISnapScrollView, SoftShade, WorldNode } from "./build/vanilla.js";

const uiDocument = new UIDocument();
uiDocument.registerNodeType("UIInputField", UIInputField);
uiDocument.registerNodeType("UIScrollBar", UIScrollBar);
uiDocument.registerComponentType("UISnapScrollView", UISnapScrollView);
uiDocument.registerEditorTypes();

const componentTypeNames = uiDocument.getComponentTypeNames();
console.log(componentTypeNames.includes("UISnapScrollView"), componentTypeNames.length, uiDocument.createComponent(new WorldNode(), "SoftShade") instanceof SoftShade);
```

전용 저장 규칙이 없는 컴포넌트는 짝이 맞는 `get`, `set` 메서드로 읽고 쓰는 값(`saveByReflection`, `loadByReflection`)으로 저장되고 되살아납니다.

### 게임에서 문서 저장하기

`uiDocument.toJsonText(rootNode, isPretty = true)` 는 노드 트리를 같은 꼴의 글로 바꿉니다. 노드와 컴포넌트의 종류 이름은 표에 등록한 이름으로 적으므로, 클래스 이름을 줄이는 번들(esbuild 의 `--minify`)에서도 같은 문서가 됩니다. 표에 등록하지 않은 종류만 자바스크립트 클래스 이름(`constructor.name`)으로 적으므로, 그런 종류까지 저장하려면 클래스 이름을 지키는 번들(`--keep-names`)을 씁니다. README 의 명령과 `tools/project.cjs build` 는 `--keep-names` 를 붙여 줄입니다. 읽기(`fromJsonText`)는 문서의 이름으로 표를 찾으므로 어느 번들에서나 됩니다.

## Timeline Editor 문서 재생하기

`.timeline.json` 은 무대 노드 목록, 트랙(대상 이름, 속성, 키), 마커로 이루어진 문서입니다. 맨 위에 `name`, `duration`(초), `frameRate`, `loop`, `stage`(`width`, `height`, `backgroundColor`, `nodes`), `tracks`, `markers` 가 있습니다.

![Timeline Editor 에 컷신 문서를 연 화면: 레터박스와 대화 상자가 걸린 무대, 아래 트랙과 키, 오른쪽 인스펙터](../images/tool-timeline-editor.webp)

```javascript
import { Engine, EngineConfiguration, Scene, Timeline, ImageAsset, Vector2 } from "./build/vanilla.js";

class LogoScene extends Scene {
	#timeline;

	constructor() {
		super();
		this.#timeline = null;
	}

	async load(engine) {
		await super.load(engine);
		const emblemAsset = new ImageAsset();
		await emblemAsset.load("examples/timelineshowcase/assets/emblem.png");
		const timeline = await Timeline.loadFromUrl("examples/timelineshowcase/assets/logo.timeline.json");
		const root = this.getRoot();
		timeline.buildStage(root, (imageName) => {
			return imageName === "emblem.png" ? emblemAsset.getImage() : null;
		});
		timeline.setMarkerHandler((markerName) => {
			console.log("marker", markerName);
		});
		timeline.setCompleteHandler(() => {
			console.log("complete");
		});
		timeline.setLoop(false);
		timeline.play();
		this.#timeline = timeline;
	}

	tick(timeDelta) {
		super.tick(timeDelta);
		this.#timeline.tick(timeDelta);
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(960, 540);
const engine = new Engine(engineConfiguration);
engine.run(new LogoScene());
```

- 읽기: `Timeline.loadFromUrl(url)`(받아서 만듦), `Timeline.loadFromText(text)`(JSON 글에서), `Timeline.createFromJsonAsset(jsonAsset)`(읽은 `JsonAsset` 에서, 문서를 복사해 씀, 안 읽혔으면 `null`). `AssetLoader` 로 다른 애셋과 함께 받을 때는 `addJson` 으로 받은 뒤 `createFromJsonAsset` 을 씁니다.
- 무대: `buildStage(parentNode, imageResolver)` 는 문서의 무대 노드를 만들어 `parentNode` 아래에 붙이고, 이름 → 노드 `Map` 을 돌려줍니다. 이미 만든 노드 트리에 트랙을 걸려면 `bind(rootNode)` 로 트랙의 대상 이름과 같은 이름의 노드를 찾아 붙이고, 노드가 아닌 객체는 `setTarget(name, target)` 이나 `setTargetResolver(resolver)` 로 겁니다.
- 그림: 편집기에서 가져온 그림은 문서의 `image` 칸에 `data:` 주소로 들어가고, 런타임이 스스로 읽습니다. 위 예제처럼 이름(`"emblem.png"`)으로 적힌 그림은 `imageResolver` 가 돌려줘야 합니다.
- 재생: `play()`, `pause()`, `stop()`(처음으로), `seek(time)`(이벤트를 내지 않음)과, 매 프레임 `tick(timeDelta)` 를 부릅니다. `setLoop`, `setSpeed` 로 반복과 빠르기를 바꿉니다.
- 알림: `setMarkerHandler((markerName, marker, timeline) => {})`, `setEventHandler((targetName, eventName, key, timeline) => {})`, `setCompleteHandler((timeline) => {})`. 완료는 반복이 아닐 때 끝에 닿으면 불립니다.
- 소리 노드가 있는 문서는 `Timeline.setAudioManager(engine.getAudioManager())` 를 먼저 불러야 소리를 냅니다.

트랙, 이징, 키의 자세한 규칙은 "트윈과 타임라인" 장에서 다룹니다.

## Particle Editor 애셋 쓰기

`.vfx.json` 은 파티클 시스템 서술의 목록입니다. 시스템마다 이름과 `ParticleSystem.applyDescription` 이 받는 서술 칸을 함께 적습니다.

![Particle Editor 처음 화면: Fire 프리셋이 도는 뷰, 왼쪽 프리셋 목록, 오른쪽 방출과 모양 설정](../images/tool-particle-editor.webp)

```json
{
	"systems": [
		{ "name": "Fire", "looping": true, "duration": 1, "emissionRate": 60, "shape": "cone", "lifetime": [0.6, 1.2], "speed": [80, 180], "renderShape": "circle", "blendMode": "lighter" }
	]
}
```

엔진에서는 시스템마다 노드를 하나 만들어 `ParticleSystem` 을 붙이고 서술을 넣습니다. `ParticleSystem` 은 붙이면 바로 재생합니다. 편집기에서 파티클 그림을 가져왔으면 그 그림이 서술의 `imageDataUrl` 칸에 `data:` 주소로 들어가는데, `applyDescription` 은 이 칸을 읽지 않으므로 그림을 직접 읽어 `setImage` 로 줍니다.

```javascript
import { Engine, EngineConfiguration, Scene, WorldNode, ParticleSystem, Vector2 } from "./build/vanilla.js";

const vfxAssetText = `{
	"systems": [
		{
			"name": "Sparks",
			"looping": true,
			"duration": 1,
			"emissionRate": 80,
			"shape": "circle",
			"shapeRadius": 10,
			"lifetime": [0.4, 0.8],
			"speed": [120, 260],
			"size": [3, 6],
			"gravity": [0, 300],
			"startColorA": [1, 0.9, 0.4, 1],
			"startColorB": [1, 0.5, 0.1, 1],
			"colorOverLifetime": [{ "time": 0, "color": [1, 1, 1, 1] }, { "time": 1, "color": [1, 0.3, 0.05, 0] }],
			"renderShape": "streak",
			"blendMode": "lighter"
		}
	]
}`;

class EffectScene extends Scene {
	async load(engine) {
		await super.load(engine);
		const vfxAsset = JSON.parse(vfxAssetText);
		const root = this.getRoot();
		for (const description of vfxAsset.systems) {
			const systemNode = new WorldNode();
			systemNode.setName(description.name);
			systemNode.setLocalPosition(Vector2.create(640, 360));
			const particleSystem = systemNode.addComponent(ParticleSystem);
			particleSystem.applyDescription(description);
			if (description.imageDataUrl) {
				const imageElement = new Image();
				imageElement.src = description.imageDataUrl;
				await imageElement.decode();
				particleSystem.setImage(imageElement);
			}
			root.addChild(systemNode);
		}
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
const engine = new Engine(engineConfiguration);
engine.run(new EffectScene());
```

게임에서는 파일을 `JsonAsset` 으로 받아 `jsonAsset.data.systems` 를 위와 같이 돕니다. 편집기는 `systems` 가 없는 옛 꼴(서술 하나만 있는 객체)도 읽으므로, 그런 파일이면 객체 하나를 서술로 씁니다. 서술 칸의 뜻은 "파티클" 장에서 다룹니다.

## Visual Editor 씬 불러오기

Visual Editor 는 씬을 UI 문서와 같은 꼴(`UIDocument`)로 저장합니다. 처음 저장 경로는 `scenes/untitled.scene.json` 이고, 편집기만 쓰는 틀 크기(`frameSize`)를 같은 JSON 에 함께 둡니다. `UIDocument` 는 모르는 키를 건너뛰므로 게임은 `new UIDocument()` 의 `fromJsonText` 로 그대로 읽습니다. 씬 뿌리는 이름이 `sceneRoot` 이고 피벗이 왼쪽 위인 `WorldNode` 입니다.

![Visual Editor 에 UI Showcase 의 컴포넌트 문서를 씬으로 연 화면: 왼쪽 하이어라키, 가운데 씬 뷰와 이동 핸들, 오른쪽 인스펙터](../images/tool-visual-editor.webp)

고른 노드를 프리팹으로 저장하면 `prefabs/<이름>.prefab.json` 에 그 노드 하나를 뿌리로 하는 UI 문서가 생깁니다. 게임에서 같은 프리팹을 여러 번 쓰려면 글을 한 번 받아 두고 `fromJsonText` 를 쓸 때마다 부릅니다. 부를 때마다 새 노드 트리가 나옵니다.

Visual Editor 의 `Sprite` 는 그림의 프로젝트 기준 경로를 `imagePath` 에 적습니다. 게임에서는 그 경로의 그림을 먼저 받아 두고 해석기에서 돌려줍니다. 아래 예제는 Visual Editor 가 저장하는 꼴을 줄여 코드에 둔 것입니다.

```javascript
import { Engine, EngineConfiguration, Scene, UIDocument, ImageAsset, Vector2 } from "./build/vanilla.js";

const sceneJsonText = JSON.stringify({
	version: 1,
	frameSize: [1280, 720],
	root: {
		type: "WorldNode",
		name: "sceneRoot",
		pivot: [0, 0],
		contentSize: [0, 0],
		components: [],
		children: [
			{
				type: "WorldNode",
				name: "Hero",
				position: [640, 360],
				contentSize: [300, 300],
				components: [{ type: "Sprite", imagePath: "images/spritesheet.png" }],
				children: [],
			},
		],
	},
});

const prefabJsonText = JSON.stringify({
	version: 1,
	root: {
		type: "WorldNode",
		name: "Coin",
		contentSize: [80, 80],
		components: [{ type: "Paint", color: [1, 0.8, 0.2, 1], roundSize: 40 }],
		children: [],
	},
});

class VisualScene extends Scene {
	async load(engine) {
		await super.load(engine);
		const imageTable = new Map();
		const spritesheetAsset = new ImageAsset();
		await spritesheetAsset.load("examples/assets/spritesheet.png");
		imageTable.set("images/spritesheet.png", spritesheetAsset.getImage());
		const uiDocument = new UIDocument();
		uiDocument.setImageResolver((imagePath) => {
			return imageTable.has(imagePath) ? imageTable.get(imagePath) : null;
		});

		const root = this.getRoot();
		const sceneRoot = uiDocument.fromJsonText(sceneJsonText);
		root.addChild(sceneRoot);

		for (let index = 0; index < 3; ++index) {
			const coinNode = uiDocument.fromJsonText(prefabJsonText);
			coinNode.setLocalPosition(Vector2.create(200 + index * 120, 120));
			sceneRoot.addChild(coinNode);
		}
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
const engine = new Engine(engineConfiguration);
engine.run(new VisualScene());
```

게임에서는 `TextAsset` 으로 `scenes/main.scene.json` 같은 파일을 받아 `textAsset.text` 를 넘깁니다.

## Scene Editor 로 3D 씬 만들기

Scene Editor 는 3D 씬을 배치해 씬 파일(`.scene3d.json`)로 저장하는 편집기입니다. 엔진이 들어 있어 서버 없이 파일로도 열립니다. 파일로 열면 주소로 읽지 못하니 파일을 끌어다 놓습니다. 도구의 폴더와 주소 이름은 `sceneviewer` 그대로입니다. 씬 파일의 꼴과 게임에서 읽는 법은 "3D" 장의 "3D 씬 파일" 절에 있습니다.

![Scene Editor 에 예제 씬을 연 화면: 왼쪽 하이어라키, 가운데 뷰포트와 이동 기즈모, 아래 애셋 패널, 오른쪽 인스펙터](../images/tool-scene-editor.webp)

처음 열면 씬 템플릿 일곱(빈 씬, 스튜디오, 야외, 지형, 툰, PBR 쇼룸, 예제 씬)에서 하나를 고릅니다.

### 배치하기

- 애셋 패널에서 기본 도형, 라이트, 카메라, 모델을 뷰포트로 끌면 바닥이나 다른 오브젝트 위에 붙어 미리 보이고, 놓은 자리에 생깁니다. 카드를 누르기만 하면 화면 가운데의 바닥에 생깁니다. 머티리얼은 오브젝트 위에 끌어 적용합니다.
- 모델 파일(`.glb`, `.vrm`, `.fbx`)은 창에 끌어다 놓습니다. 한 번 임포트한 모델은 애셋 패널에서 여러 번 놓을 수 있습니다. 텍스처가 따로 있는 FBX 는 텍스처도 함께 놓습니다. 찾지 못한 텍스처는 상태줄에 이름이 나오고, 나중에 놓으면 다시 읽습니다.
- 가장 긴 변이 40 을 넘거나 0.05 보다 작은 모델은 10 의 거듭제곱 스케일로 맞춰 놓고 알려 줍니다.
- 새로 놓는 VRM 은 파일에 든 툰 재질(MToon)로 그립니다. 인스펙터의 "모델" 묶음에서 끌 수 있습니다. 앞서 저장한 씬의 VRM 은 켜기 전까지 전과 같습니다.

| 키 | 하는 일 |
| --- | --- |
| `W`, `E`, `R` | 이동, 회전, 스케일 기즈모 |
| `B` | 지형 붓 |
| `P` | 폴리지 붓 |
| `X` | 로컬 축과 월드 축 전환 |
| `F` | 선택한 오브젝트에 포커스 |
| `End` | 아래 오브젝트나 바닥에 내려놓기 |
| `Ctrl` 누른 채 드래그 | 그리드, 회전, 스케일 스냅을 잠시 반대로 |
| `V` 누른 채 드래그 | 버텍스 스냅 |
| `Alt` 누른 채 기즈모 드래그 | 복제하며 이동 |
| `Ctrl+D`, `Ctrl+Shift+D` | 복제, 같은 간격으로 반복 복제 |
| `Ctrl+G` | 그룹으로 묶기 |
| `Alt` 드래그, 오른쪽 드래그와 `W A S D` | 오빗, 플라이스루 |
| `Tab` | 편집과 보기 전환 |

맥에서는 `Ctrl` 자리에 `Cmd` 를 눌러도 됩니다. 나머지 단축키는 도구의 도움말에 있습니다.

- 하이어라키에서 끌어 부모를 바꾸고, 숨기고, 잠그고, 이름을 바꿉니다. 부모가 바뀌어도 화면의 자리는 그대로입니다.
- 라이트, 카메라, 반사 프로브도 하이어라키에서 오브젝트 위로 끌면 그 오브젝트에 달려 함께 움직입니다. 라이트는 이름이 있는 오브젝트이고 `F2` 로 이름을 고칩니다. 앞서 만든 씬의 이름 없는 라이트는 끌어 달거나 오른쪽 클릭 메뉴의 "오브젝트로 바꾸기" 를 누르면 오브젝트가 됩니다.
- 애니메이션이 있는 모델은 인스펙터의 "애니메이션" 에서 루프를 끕니다. 끄면 클립의 끝 자세로 멈춥니다. 재생 막대의 루프 단추도 같은 값이고 씬에 저장됩니다.
- 인스펙터는 선택한 오브젝트의 트랜스폼, 메시, 머티리얼, 애니메이션을 고칩니다. 아무것도 선택하지 않으면 디렉셔널 라이트, 앰비언트, 스카이, 포그, 포스트 프로세싱, 아웃라인 같은 씬 설정이 나옵니다.
- 모든 변경은 실행 취소(`Ctrl+Z`)와 다시 실행(`Ctrl+Shift+Z`)이 됩니다.
- 포인트 라이트와 스포트 라이트는 합쳐 512 개까지 놓을 수 있습니다. 오브젝트 하나는 닿는 라이트 가운데 센 것부터 여덟 개까지 받습니다. 라이트마다 범위를 정해 두면 멀리 있는 것이 자리를 차지하지 않습니다.

### 지형 만들고 깎기

![Scene Editor 에서 지형 템플릿을 열고 붓으로 언덕을 올리는 화면](../images/tool-scene-terrain.webp)

추가 메뉴의 "지형 만들기" 나 애셋 패널의 지형을 고르면 크기와 해상도를 묻습니다. 점 사이가 1 미터 안팎이면 걸어 다니는 땅에 알맞습니다. 크기와 해상도는 만든 뒤에도 바꿀 수 있습니다. 저장해 둔 `.terrain` 파일을 창에 놓아도 지형이 생깁니다.

지형을 선택하고 `B` 를 누르면 붓이 됩니다. 땅 위의 둥근 자국이 붓이 닿는 곳이고, 안쪽 원까지는 세기가 그대로이고 그 밖은 가장자리로 갈수록 약해집니다. 붓질 하나가 실행 취소 하나입니다.

| 키 | 하는 일 |
| --- | --- |
| `1` | 높이 올리기. `Shift` 를 누르면 내리기 |
| `2` | 부드럽게 |
| `3` | 평평하게. 누른 자리의 높이로 고르고, `Shift` 클릭으로 높이를 집어 계속 쓰기 |
| `4` | 노이즈. `Shift` 를 누르면 거꾸로 |
| `5` | 고른 레이어 칠하기 |
| `6` | 구멍 뚫기. `Shift` 를 누르면 메우기 |
| `[`, `]` | 붓 크기 |
| `-`, `=` | 세기 |
| `,`, `.` | 가장자리 풀림 |

- 레이어는 인스펙터의 카드로 고릅니다. 새 지형에는 풀, 흙, 바위가 들어 있고 열여섯까지 더합니다. 그림을 목록에 놓으면 새 레이어가 되고, 카드 위에 놓으면 그 레이어의 텍스처가 됩니다. 파일 이름이 노멀 맵이면 노멀 칸에 들어갑니다.
- 레이어를 빼면 그 자리에는 나머지 레이어가 드러납니다.
- 구멍은 동굴과 지하실의 입구에 씁니다. 뚫린 자리로는 떨어지고, 내비메시도 그 자리를 비웁니다. 그 자리에 심은 것은 함께 지워집니다. 뚫리는 단위는 점 사이의 거리라, 가장자리는 도형이나 바위로 가립니다.
- 인스펙터의 "크기와 해상도 바꾸기" 는 만들어 둔 땅의 모양을 지키며 크기, 해상도, 높이 범위를 바꿉니다. 땅을 그대로 두고 넓히거나 자를지, 새 크기에 맞춰 늘릴지 고릅니다. 심은 것은 새 땅에 다시 붙고, 땅 밖으로 나간 것은 지워집니다.
- "지형 머티리얼" 에서 PBR 과 툰을 고르고, 높이로 섞기와 세 방향 투영을 켭니다.
- 도형, 모델, 프리팹을 끌어다 놓으면 지형 위에 붙습니다. `End` 로 내려놓을 때도 지형에 닿습니다.

### 나무와 풀 심기

![Scene Editor 에서 폴리지 붓으로 지형에 나무를 심는 화면: 붓 자국과 오른쪽의 붓과 종류 카드](../images/tool-scene-foliage.webp)

`P` 를 누르면 폴리지 붓이 됩니다. 씬에 폴리지가 없으면 지형 위에 하나를 만들고, 지형이 없으면 선택한 오브젝트 위에 만듭니다. 둘 다 없으면 지형부터 만듭니다. 새 폴리지에는 풀, 꽃, 덤불, 활엽수, 침엽수, 바위가 들어 있습니다. 붓질 하나가 실행 취소 하나입니다.

| 키 | 하는 일 |
| --- | --- |
| `1` | 심기. `Shift` 를 누르면 고른 종류만 지우기 |
| `2` | 지우기. 처음에는 모든 종류를 지웁니다 |
| `3` | 하나씩 놓기. 누른 채 끌면 자리를 옮기고, `Shift` 클릭은 하나를 지웁니다 |
| `4` | 선택. 끌어서 옮기고, `Shift` 클릭으로 여럿을 고르고, `Delete` 로 지웁니다 |
| `[`, `]` | 붓 크기 |
| `-`, `=` | 빽빽한 정도 |
| `,`, `.` | 가장자리 풀림 |

- 심을 종류는 인스펙터의 카드로 고릅니다. `Shift` 클릭으로 여럿을 고르면 함께 심습니다. 카드의 수는 심은 수입니다.
- 모델 파일을 카드 목록에 끌어다 놓으면 새 종류가 됩니다. 이름 끝이 `_LOD0`, `_LOD1` 인 파일을 함께 놓으면 한 종류의 LOD 가 됩니다. 애셋 패널의 모델 카드를 끌어다 놓아도 됩니다.
- "심기 설정" 에서 밀도, 최소 간격, 크기와 회전과 틴트의 범위를 정합니다. 바꾼 값은 다음에 심는 것부터 쓰고, 이미 심은 것은 그대로입니다.
- "심는 조건" 에서 경사와 높이, 지형 레이어를 정합니다. 레이어를 풀로 두면 칠해 둔 흙길에는 심지 않습니다.
- "모양과 LOD" 에서 LOD 마다의 끝 거리, 그림자 거리, 바람 받는 정도를 정합니다. 내장 풀은 높이와 풀잎 수와 색도 바꿉니다. 카메라에서 마지막 LOD 의 끝 거리보다 먼 곳은 심어도 보이지 않고, 붓 옆의 글이 그렇다고 알려 줍니다.
- "모양과 LOD" 의 "밀도 배율 받기" 를 켠 종류는 게임이 낮은 품질에서 적게 그립니다. 내장 풀과 꽃은 켜져 있고 덤불, 나무, 바위는 꺼져 있습니다.
- "땅 전체에 심기" 는 고른 종류를 조건에 맞는 곳 모두에 심습니다. 한 종류에 6만 개까지입니다.
- 집, 길, 바위를 놓은 자리의 풀은 그 오브젝트를 선택하고 "아래 폴리지 지우기" 로 비웁니다. 지워질 수를 보고 머리 위 높이와 둘레 여유를 맞춥니다. 높은 처마나 다리 아래의 풀은 남습니다.
- 심은 뒤에 길을 칠했으면 폴리지의 "조건 밖 지우기" 를 누릅니다. 심는 조건에 맞지 않게 된 것이 모두 지워집니다. 길 위의 풀을 지우려면 풀의 지형 레이어를 풀로 두어야 합니다.
- 지형을 깎으면 심은 것이 땅을 따라 오르내리고, 한 번 실행 취소하면 함께 돌아갑니다. 땅이 되는 오브젝트를 옮긴 뒤에는 "땅에 다시 붙이기" 를 누릅니다.

### 콜라이더와 내비메시

![Scene Editor 에서 콜라이더의 선과 내비메시의 면을 겹쳐 본 화면: 오른쪽 인스펙터의 콜라이더 묶음](../images/tool-scene-collision.webp)

콜라이더는 맵의 충돌이고, 내비메시는 캐릭터가 걸을 수 있는 면입니다. 둘 다 씬과 함께 저장하고 게임이 그대로 읽습니다("3D" 장의 "씬 파일의 맵 걷기" 절).

| 키 | 하는 일 |
| --- | --- |
| `C` | 콜라이더 보기 |
| `N` | 내비메시 보기 |
| `T` | 걸어 보기 |

- 새로 놓는 도형과 지형에는 콜라이더가 들어 있습니다. 모델에는 직접 넣습니다. 앞서 만든 씬에는 편집 메뉴의 "모든 오브젝트에 콜라이더 넣기" 를 누릅니다.
- 인스펙터의 "콜라이더" 에서 모양을 고릅니다. "자동" 이면 오브젝트에 맞는 모양이 되고, 정해진 모양이 아래에 보입니다. 박스, 스피어, 캡슐은 "크기 자동 맞춤" 을 끄면 크기를 고칩니다. "트리거" 를 켜면 막지 않습니다.
- 프리팹의 콜라이더는 프리팹 원본에서 정합니다. 인스턴스마다 끌 수는 있습니다.
- 나무와 바위 같은 폴리지는 종류마다 "폴리지 콜라이더" 에서 정합니다. 들어 있는 나무와 바위에는 이미 있습니다.
- 추가 메뉴의 "보이지 않는 벽" 은 막기만 하는 상자이고, "내비메시 볼륨" 은 그 안의 땅을 다른 영역으로 바꾸는 상자입니다. 물 위에 놓고 "걸을 수 없음" 으로 두면 그리로 가지 않습니다.
- 아무것도 선택하지 않으면 씬 설정의 "내비메시" 에 캐릭터의 크기, 계단 높이, 최대 경사와 "내비메시 굽기" 가 나옵니다. 굽는 동안에도 편집할 수 있고, 맵을 고치면 고친 맵으로 다시 굽습니다. "내비메시 영역" 에서 늪이나 물에 비용을 정하거나 막습니다.
- 구운 뒤 맵을 고치면 상태가 "맵이 바뀜, 다시 구워야 함" 으로 바뀝니다. 저장하기 전에 다시 굽습니다.
- 구운 파일(`.navigation`)은 씬 파일과 같은 폴더에 저장됩니다. 씬을 다시 열 때 함께 놓습니다.
- "걸어 보기" 는 캡슐 캐릭터를 화면 가운데의 땅에 세웁니다. `W A S D` 로 걷고 마우스로 둘러보고 `Shift` 로 달리고 `Space` 로 뛰고 `Esc` 로 나옵니다. 캐릭터의 크기는 내비메시 설정의 값입니다.

### 프리팹 만들고 놓기

나무 한 그루나 울타리 한 칸처럼 여러 번 놓을 묶음은 프리팹으로 만듭니다. 프리팹은 물체와 머티리얼만 든 씬 파일(`.scene3d.json`)이고, 게임에서도 같은 파일을 씁니다("3D" 장의 "프리팹" 절).

- 오브젝트를 선택하고 편집 메뉴나 오른쪽 클릭 메뉴의 "프리팹 만들기" 를 누르거나, 하이어라키에서 애셋 패널로 끌어다 놓습니다. 여럿을 선택하면 하나로 묶어 만듭니다. 그 자리에는 프리팹 인스턴스가 남고, 화면은 그대로입니다.
- 애셋 패널의 "프리팹" 탭에서 뷰포트로 끌어다 놓습니다. 다른 씬 파일을 프리팹으로 쓰려면 그 탭의 "임포트" 를 누르거나 파일을 애셋 패널 위에 놓습니다.
- 하이어라키에서 프리팹은 파란색 한 줄로 보입니다. 인스턴스마다 트랜스폼, 보임, 태그, 사용자 데이터를 바꿀 수 있습니다.
- 프리팹에 라이트를 넣으면 놓은 자리마다 하나씩 켜집니다. 등불이 달린 집이나 가로등을 프리팹 하나로 만듭니다. 프리팹 안의 라이트는 에디터에 표시가 나오지 않습니다.
- 원본을 고치려면 인스턴스 하나를 "프리팹 풀기" 로 보통 오브젝트로 바꿔 고친 뒤, 카드를 오른쪽 클릭해 "선택한 오브젝트로 프리팹 교체" 를 누릅니다. 놓인 인스턴스가 모두 함께 바뀝니다. 프리팹 파일을 직접 고쳤으면 그 파일을 창에 다시 놓습니다. "프리팹 완전히 풀기" 는 안에 든 프리팹까지 모두 풉니다.
- 만들기, 교체, 풀기는 모두 실행 취소가 됩니다.

### 큰 맵 나눠 읽기

프리팹 인스턴스를 선택하고 인스펙터의 "레벨 스트리밍" 을 켜면 그 구역을 가까울 때만 읽습니다. "로드 거리", "언로드 거리", "볼륨 중심", "볼륨 크기" 를 고치고, "볼륨을 내용에 맞추기" 로 상자를 안의 물체에 맞춥니다. 에디터에서는 늘 모두 읽어 둡니다.

### 라이트맵 굽기

오브젝트의 인스펙터 "라이트맵" 에서 "라이트맵 스태틱"(부모를 따름, 켬, 끔), "라이트맵 크기 배율", "라이트맵 받기" 를 정합니다. 아무것도 선택하지 않으면 씬 설정의 "라이트맵" 과 "라이트맵 상세" 에서 미터당 텍셀, 샘플 수, 반사 횟수, 라이트 프로브 같은 굽는 설정을 고칩니다.

"라이트맵 굽기" 를 누르면 브라우저 안에서 바로 구워 씬에 겁니다. 편집 메뉴에도 있습니다. 진행률이 아래에 나오고 취소할 수 있으며, 굽는 동안에도 씬을 고칠 수 있습니다. 굽기 한 번이 되돌리기 한 번이고, 구운 파일은 씬과 함께 저장됩니다.

- 시간은 미터당 텍셀과 샘플 수에 따라 크게 달라집니다. 낮은 값으로 먼저 보고 마지막에 올립니다.
- 메모리가 모자라다는 글이 나오면 미터당 텍셀이나 아틀라스 최대 크기를 줄입니다.
- 씬의 재질에 쓴 텍스처는 PNG 와 JPEG 의 색이 튕긴 빛에 듭니다. 다른 꼴의 텍스처는 재질의 바탕색만 듭니다.

큰 씬은 명령줄에서 굽는 편이 빠르고 메모리도 넉넉합니다. "라이트맵 굽기 자료 저장" 으로 자료를 저장해 씬 파일 옆에 두고 굽습니다. 나오는 파일은 브라우저에서 구운 것과 같습니다.

```bash
node tools/lightbaker.mjs <bake.json> --out baked
```

나온 파일을 "구운 라이트맵 불러오기" 로 모두 고르면 씬에 걸립니다. "라이트맵 빼기" 로 뗍니다.

### 태그와 사용자 데이터

인스펙터의 "태그와 사용자 데이터" 에 게임이 읽을 값을 적습니다. 태그는 글 하나이고, 사용자 데이터는 이름과 값의 목록입니다. 값에 적은 숫자, `true`, `false`, `[1, 2]`, `{"a": 1}` 은 그 값으로 저장하고, 그 밖은 글로 저장합니다. 여럿을 선택하면 함께 적습니다.

### 저장하기

- 크롬 계열 브라우저는 처음 고른 파일에 덮어쓰고(`Ctrl+S`), 그 밖의 브라우저는 내려받습니다.
- 모델과 텍스처는 씬 파일에 들지 않으니 씬 파일과 같은 폴더에 둡니다. 파일 메뉴의 "모델과 프리팹까지 폴더에 모아 저장" 이 한꺼번에 씁니다. 새로 만든 프리팹과 깎은 지형, 심은 폴리지(`.foliage`)도 씬 파일과 따로 저장해야 합니다. 그런 파일이 있으면 `Ctrl+S` 가 폴더를 묻고, 그 뒤로는 고른 폴더에 바뀐 파일만 씁니다. 폴더에 쓰지 못하는 브라우저는 파일을 하나씩 내려받습니다.
- 잠금처럼 도구만 쓰는 값은 오브젝트의 `editor` 칸에 적습니다. 엔진은 그 칸을 지키기만 하고 쓰지 않습니다.

### 주소로 열기

주소 꼬리로 씬이나 모델을 정하면 편집 패널을 접은 보기로 열립니다. 팀에 씬을 보여 주거나 헤드리스 브라우저로 화면을 찍을 때 씁니다.

| 꼬리 | 뜻 |
| --- | --- |
| `scene` | 씬 파일의 주소, 또는 템플릿의 이름(`empty`, `studio`, `outdoor`, `terrain`, `toon`, `realistic`, `example`) |
| `model` | 모델의 주소. 씬의 모델 슬롯(`isSlot`)에 끼우고, 슬롯이 없는 씬이면 오브젝트를 더해 끼웁니다 |
| `clip`, `time` | 재생할 클립의 이름과 멈출 시간(초). 주지 않으면 모델의 바인드 포즈입니다 |
| `lang` | 도구의 언어(`ko`, `en`) |
| `capture` | `1` 이면 패널 없이 창 전체에 그립니다. 모델과 텍스처를 다 읽고 셰이더까지 지은 화면을 고정한 뒤 `window.__sceneReady` 를 참으로 두고, 읽지 못하면 `window.__sceneError` 에 글을 둡니다 |

보기에서는 드래그가 오빗, 오른쪽 드래그나 시프트 드래그가 팬, 휠과 두 손가락이 줌, 더블 클릭과 `F` 가 모델에 맞추기입니다. 보기에서 놓은 모델은 모델 슬롯에 끼우고, 다른 씬으로 바꿔도 이어서 끼웁니다. 애니메이션이 있는 모델은 아래에 재생 막대가 나옵니다.

## 명령줄 도구

명령줄 도구는 Node.js 로 실행합니다. 쓰는 법의 전체는 [`tools/TOOLS.md`](https://github.com/ddukbaek2/vanilla.js/blob/release/tools/TOOLS.md) 에 있고, 여기서는 결과물을 엔진 어디에 쓰는지만 정리합니다.

```bash
node tools/atlas.cjs assets/ui --extrude 1 --padding 2
node tools/webm.cjs assets/sounds
node tools/project.cjs build --script main.js --input . --output build/web
node tools/project.cjs check --input .
node tools/project.cjs stage --source build/web --destination ../site/game --skip README.md
node tools/mangle.cjs build/web/js/bundle.min.js build/web/js/bundle.mangled.js images x y width height
node tools/lightbaker.mjs room.json --out assets/room
node tools/apidoc.cjs 0.4.6 --check-examples
```

| 도구 | 결과 | 엔진에서 쓰는 곳 |
| --- | --- | --- |
| `atlas.cjs` | 입력 폴더 옆에 `<폴더 이름>.json` 과 쪽 그림. npm 패키지 `canvas` 가 필요합니다 | `SpriteAtlas.load` ("애셋 불러오기" 장) |
| `webm.cjs` | 폴더 아래의 음원(mp3, wav, ogg, flac, aac, m4a, wma, opus, aiff, au)마다 같은 자리에 libopus 코덱의 `.webm`. 원본은 지우지 않습니다. npm 패키지 `fluent-ffmpeg`, `ffmpeg-static` 이 필요합니다 | `AudioAsset`, `AssetLoader.addAudio` ("소리" 장) |
| `project.cjs build` | 출력 폴더를 비운 뒤 빌드 템플릿(처음은 `tools/buildtemplate`, `-t` 나 `--template` 로 바꿈)과 `<입력>/assets` 를 복사하고, 진입 파일을 esbuild 로 묶어 `<출력>/js/bundle.min.js`(iife, 압축)에 씁니다 | 템플릿의 `index.html` 이 `./js/bundle.min.js` 를 불러옵니다 |
| `project.cjs check` | `<입력>/assets/sprites` 아래의 그림과 아틀라스 현황 보고. npm 패키지 `canvas` 가 필요합니다 | 없음 (점검용) |
| `project.cjs stage` | 소스 폴더를 대상 폴더로 복사(대상은 먼저 비움). `--skip` 에 쉼표로 준 맨 위 이름은 건너뜁니다 | 없음 (배포 준비) |
| `mangle.cjs` | 묶은 파일에서 문자열 밖의 `.이름` 꼴 프로퍼티 이름을 `$a`, `$b` 같은 짧은 이름으로 바꾸고, 바꾼 표를 `<출력>.map.json` 에 씁니다 | 없음 (용량 줄이기) |
| `lightbaker.mjs` | `LightBakeScene` 이 쓴 장면 자료를 구워 라이트맵, 방향 라이트맵, 라이트 프로브를 폴더에 씁니다. 셈은 vanilla-engine 저장소의 명령줄 도구가 합니다 | `LightmapBake.createFromFiles` ("3D" 장) |
| `apidoc.cjs` | `docs/api/<판>.json`. `--check-examples` 는 API 예제와 이 가이드의 코드 칸을 돌려 봅니다 | 없음 (문서 사이트) |

`mangle.cjs` 는 실행 중에 읽는 JSON 의 키를 바꾸지 않습니다. 코드에서 `.이름` 으로 읽는 JSON 키(도구가 만든 문서의 칸 같은 것)는 셋째 인자부터 제외 목록으로 넘겨야 바뀌지 않습니다. 도구 머리말의 예는 아틀라스 JSON 의 키인 `images x y width height` 를 넘깁니다. 메서드 이름을 글로 엮어 부르는 기능(`UIDocument` 의 `get`, `set` 짝 읽기 같은 것)도 이름이 바뀌면 동작하지 않습니다.

GPU 압축 텍스처(KTX2)는 엔진의 도구가 아니라 크로노스의 `ktx` 도구로 만듭니다. 확인한 명령은 `tools/TOOLS.md` 에 있습니다.

`tools/excel.cjs` 는 함수만 내보내는 모듈이라 다른 스크립트에서 `require` 로 불러 씁니다. ("도구" 장)

## 주의할 점

- UI 문서의 그림은 경로만 적힙니다. `fromJsonText` 앞에 그림을 받아 두고 `setImageResolver` 를 겁니다.
- 편집기에서 쓴 컴포넌트와 노드 종류가 게임 쪽 `UIDocument` 표에 없으면 조용히 빠지거나 `WorldNode` 가 됩니다. 기본 16 컴포넌트 밖의 종류는 등록합니다.
- 게임에서 `uiDocument.toJsonText` 로 저장하려면 클래스 이름을 지키는 번들을 씁니다.
- `Timeline` 은 매 프레임 `tick` 을 불러야 움직입니다. 소리가 있는 문서는 `Timeline.setAudioManager` 를 먼저 부릅니다.
- `.vfx.json` 의 `imageDataUrl` 은 `applyDescription` 이 읽지 않습니다. 그림은 직접 읽어 `setImage` 로 줍니다.
- `mangle.cjs` 를 쓰면 실행 중에 읽는 JSON 키를 제외 목록에 넣습니다.

## 관련 클래스

UIDocument, UIScene, Scene3D, TextAsset, JsonAsset, ImageAsset, Timeline, ParticleSystem, WorldNode, UIButton, UILabel, UIInputField, UIScrollBar, UISnapScrollView, SpriteAtlas, AudioAsset
