# 노드와 컴포넌트

씬에 보이는 것은 노드 트리로 짓습니다. 노드는 자리와 계층을 갖고, 그리기나 움직임 같은 기능은 노드에 붙이는 컴포넌트가 맡습니다. 이 장에서는 노드 클래스들의 관계, 자식 붙이기, 컴포넌트 붙이기와 찾기, 변환, 직접 만드는 컴포넌트, 트리 돌기를 봅니다.

## 클래스 관계

```text
Node                 부모와 자식, 활성, 이름
└── ComponentNode    컴포넌트 목록, tick
    └── TransformNode    로컬 자리, 회전, 크기, 투명도, 그리기
        ├── WorldNode    내용 크기, 기준점(pivot), 앵커, 터치 판정 (손으로 놓는 노드)
        └── UINode       제약 변수로 자리를 푸는 노드 (제약 기반 레이아웃)
Component            노드에 붙는 기능 (Paint, Sprite, Text, Mask, UIButton ...)
```

- 보통의 2D 물체와 화면 요소는 `WorldNode` 로 만듭니다. 씬의 루트 노드(`scene.getRoot()`)도 `WorldNode` 입니다.
- `UINode` 는 `WorldNode` 와 이어지지 않는 다른 갈래입니다. 제약을 걸어 자리를 정하는 방식은 "UI" 장에서 봅니다.
- `Component` 는 노드가 아닙니다. `ComponentNode` 를 이어받은 노드에 붙어 그 노드의 자리에서 그리고 갱신합니다.

## 노드 만들고 붙이기

```javascript
import { Engine, EngineConfiguration, Scene, WorldNode, Paint, Vector2, Color } from "./build/vanilla.js";

class NodeScene extends Scene {
	initialize(engine) {
		super.initialize(engine);
		const root = this.getRoot();

		const panel = new WorldNode();
		panel.setName("Panel");
		panel.setContentSize(Vector2.create(400, 240));
		panel.setLocalPosition(Vector2.create(640, 360));
		const panelPaint = panel.addComponent(Paint);
		panelPaint.setColor(new Color(0.2, 0.25, 0.35, 1));
		panelPaint.setRoundSize(16);
		root.addChild(panel);

		const badge = new WorldNode();
		badge.setName("Badge");
		badge.setContentSize(Vector2.create(64, 64));
		badge.setLocalPosition(Vector2.create(400, 0));
		const badgePaint = badge.addComponent(Paint);
		badgePaint.setColor("#ffcc33");
		badgePaint.setRoundSize(32);
		panel.addChild(badge);
	}

	preDraw(graphic) {
		super.preDraw(graphic);
		const engine = this.getEngine();
		const viewManager = engine.getViewManager();
		viewManager.applyViewRect(graphic);
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
engineConfiguration.autoResizeOnWindowResize = true;
const engine = new Engine(engineConfiguration);
engine.run(new NodeScene());
```

- `addChild(child)` 는 자식 목록 맨 뒤에 붙입니다. 다른 부모에 붙어 있던 노드면 거기서 떼어 옵니다.
- `removeChild(child)` 는 떼어 내기만 하고 노드를 없애지 않습니다. 떼어 낸 노드는 다시 붙일 수 있습니다.
- 노드는 생성자에서 기본값(자리 0, 0, 크기 1, 회전 0, 투명도 1, 활성)을 가집니다. `WorldNode` 는 내용 크기 (0, 0), 기준점과 앵커가 가운데 (0.5, 0.5) 입니다.

## WorldNode 의 자리

`WorldNode` 의 로컬 자리는 "부모의 내용 영역 왼쪽 위에서 잰, 이 노드 기준점의 자리" 입니다. 기준점은 내용 영역 안의 비율(0 ~ 1)이라 처음 값 (0.5, 0.5) 이면 노드의 가운데가 로컬 자리에 옵니다. 위 예제에서 `Badge` 는 `Panel` 의 오른쪽 위 모서리(400, 0)에 가운데가 놓입니다.

| 메서드 | 내용 |
| --- | --- |
| `setContentSize(size)`, `setContentSizeXY(width, height)` | 내용 크기. `Paint` 와 `Sprite` 는 이 크기만큼 칠합니다 |
| `setPivot(pivot)` | 기준점 (0 ~ 1 로 자릅니다). `Pivot.topLeft`, `Pivot.middleCenter`, `Pivot.bottomRight` 같은 아홉 값이 있습니다 |
| `setAnchor(anchor)` | 앵커 (0 ~ 1). 그리기에는 쓰이지 않고 `setAnchoredPosition` 이 자리를 셀 때만 씁니다 |
| `setAnchoredPosition(position)` | 부모 내용 영역 안의 앵커 점(부모 크기 x 앵커)에서 잰 자리로 로컬 자리를 정합니다 |
| `setRect(x, y, width, height)` | 왼쪽 위가 (x, y) 에 오도록 내용 크기와 로컬 자리를 함께 정합니다 (기준점이 어디든) |

```javascript
import { WorldNode, Pivot, Vector2 } from "./build/vanilla.js";

const parent = new WorldNode();
parent.setPivot(Pivot.topLeft);
parent.setContentSize(Vector2.create(800, 600));

const corner = new WorldNode();
corner.setAnchor(Pivot.bottomRight);
corner.setContentSize(Vector2.create(100, 50));
parent.addChild(corner);
corner.setAnchoredPosition(Vector2.create(-60, -35));
const localPosition = corner.getLocalPosition();
console.log(localPosition.x, localPosition.y);

const label = new WorldNode();
label.setPivot(Pivot.topLeft);
parent.addChild(label);
label.setRect(20, 20, 300, 40);
const labelPosition = label.getLocalPosition();
console.log(labelPosition.x, labelPosition.y);
```

첫 줄은 `740 565` 입니다. (800 x 1 - 60, 600 x 1 - 35) 둘째 줄은 기준점이 왼쪽 위라 `20 20` 입니다.

## 변환

| 로컬 (부모 기준) | 전체 (루트 기준) | 내용 |
| --- | --- | --- |
| `setLocalPosition`, `setLocalPositionXY`, `getLocalPosition` | `setPosition`, `getPosition` | 자리 |
| `setLocalRotation`, `getLocalRotation` | `setRotation`, `getRotation` | 회전 (도, 시계 방향) |
| `setLocalScale`, `setLocalScaleXY`, `getLocalScale` | `setScale`, `getScale` | 크기 배율 |
| `setLocalOpacity`, `getLocalOpacity` | `getOpacity` | 투명도 (0 ~ 1 로 자릅니다, 자식에게 곱해 내려갑니다) |

그릴 때 노드는 로컬 자리로 옮기고, 회전하고, 크기를 곱한 뒤, 기준점만큼(내용 크기 x 기준점) 되돌아가 내용 영역의 왼쪽 위를 원점으로 컴포넌트를 그립니다. 자식은 그 원점에서 다시 같은 차례를 밟습니다. 그래서 부모를 돌리고 키우면 자식도 함께 돌고 커집니다.

`WorldNode` 는 화면 쪽 판정도 줍니다.

- `getWorldCorners()`: 부모들의 자리, 회전, 크기를 모두 거친 네 귀퉁이 (왼쪽 위, 오른쪽 위, 오른쪽 아래, 왼쪽 아래)
- `getWorldBounds()`: 그 네 점을 감싸는 축 정렬 사각형
- `contains(viewPosition)`: 뷰 좌표의 점이 노드 안인지 (돌아간 노드도 맞게)
- `convertViewToLocal(viewPosition)`: 뷰 좌표를 이 노드의 내용 영역 좌표로 (왼쪽 위가 0, 0)

## 활성과 그리는 차례

- `setActive(false)` 인 노드와 그 자손은 갱신(`tick`)도, 그리기도, 터치 판정도 받지 않습니다. `isActiveInHierarchy()` 는 루트까지 모두 활성인지 봅니다.
- 투명도가 0 인 노드는 자기와 자손을 그리지 않지만 갱신은 받습니다.
- 자식은 자식 목록 차례로 그립니다. 뒤에 있을수록 위에 보입니다. `setSiblingIndex(index)` 로 형제 사이의 차례를 바꾸고 `getSiblingIndex()` 로 읽습니다.

## 컴포넌트 붙이기와 찾기

| 메서드 | 내용 |
| --- | --- |
| `addComponent(Type)` | 클래스를 받아 새로 만들어 붙이고 그 인스턴스를 돌려줍니다 |
| `getOrAddComponent(Type)` | 있으면 그것, 없으면 새로 붙인 것 |
| `getComponent(Type)` | 그 클래스(또는 그 하위 클래스)인 첫 컴포넌트, 없으면 `null` |
| `getComponents(Type)` | 그 클래스인 컴포넌트 모두 (배열) |
| `hasComponent(Type)` | 있는지 |
| `getAllComponents()` | 붙은 차례대로 전부 |
| `removeComponent(component)` | 인스턴스를 떼어 냅니다 |

컴포넌트는 `require()` 로 함께 있어야 할 컴포넌트를 알립니다. `addComponent` 는 붙이기 직전에 그 목록을 같은 노드에 `getOrAddComponent` 로 먼저 붙입니다. 예를 들어 `UILabel` 은 `Text` 와 `RichText` 를, `UIScrollView` 는 `Mask` 를 요구합니다.

붙일 때 차례는 생성자, 노드 지정(`setNode`), 요구 컴포넌트 붙이기, `attach(node)` 입니다. 떼어 낼 때는 노드를 비우고 목록에서 뺀 뒤 `detach(node)` 를 부릅니다.

## 컴포넌트 만들기

`Component` 를 이어받아 필요한 것만 덮어씁니다.

| 덮어쓰는 메서드 | 불리는 때 |
| --- | --- |
| `attach(node)`, `detach(node)` | 노드에 붙을 때, 떨어질 때 |
| `tick(timeDelta)` | 노드가 활성인 동안 매 프레임. `tick` 을 덮어쓴 컴포넌트만 불립니다 (`isTickNeeded()`) |
| `draw(graphic)` | 노드가 보이고 컴포넌트가 켜져(`isEnable()`) 있을 때. 원점은 노드 내용 영역의 왼쪽 위 |
| `require()` | 붙기 직전. 함께 붙일 클래스 목록 |
| `isDrawnInsideContent()` | 내용 영역 안에만 그리면 `true` 를 돌려줍니다. 그 노드의 켜진 컴포넌트가 모두 이렇게 알리면 화면 밖 거르기가 노드가 화면 밖일 때 그리기를 건너뜁니다 |

```javascript
import { Engine, EngineConfiguration, Scene, WorldNode, Component, Paint, Vector2, Color } from "./build/vanilla.js";

class Spin extends Component {
	#degreesPerSecond;

	constructor() {
		super();
		this.#degreesPerSecond = 90;
	}

	setDegreesPerSecond(degreesPerSecond) {
		this.#degreesPerSecond = degreesPerSecond;
	}

	tick(timeDelta) {
		const node = this.getNode();
		const rotation = node.getLocalRotation();
		node.setLocalRotation(rotation + this.#degreesPerSecond * timeDelta);
	}
}

class CrossMark extends Component {
	draw(graphic) {
		const node = this.getNode();
		const contentSize = node.getContentSize();
		graphic.setStrokeColor("#ffffff");
		graphic.drawLine([Vector2.create(0, 0), Vector2.create(contentSize.x, contentSize.y)], 4);
		graphic.drawLine([Vector2.create(contentSize.x, 0), Vector2.create(0, contentSize.y)], 4);
	}

	isDrawnInsideContent() {
		return true;
	}
}

class ComponentScene extends Scene {
	initialize(engine) {
		super.initialize(engine);
		const root = this.getRoot();
		const node = new WorldNode();
		node.setContentSize(Vector2.create(160, 160));
		node.setLocalPosition(Vector2.create(640, 360));
		const paint = node.addComponent(Paint);
		paint.setColor(new Color(0.8, 0.3, 0.3, 1));
		node.addComponent(CrossMark);
		const spin = node.addComponent(Spin);
		spin.setDegreesPerSecond(45);
		root.addChild(node);

		const foundSpin = node.getComponent(Spin);
		const hasCrossMark = node.hasComponent(CrossMark);
		console.log(foundSpin === spin, hasCrossMark);
	}

	preDraw(graphic) {
		super.preDraw(graphic);
		const engine = this.getEngine();
		const viewManager = engine.getViewManager();
		viewManager.applyViewRect(graphic);
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
engineConfiguration.autoResizeOnWindowResize = true;
const engine = new Engine(engineConfiguration);
engine.run(new ComponentScene());
```

컴포넌트는 붙은 차례로 그립니다. 위 예제는 `Paint` 로 바탕을 칠한 뒤 `CrossMark` 가 그 위에 선을 긋습니다.

## 노드 트리 돌기

| 메서드 | 내용 |
| --- | --- |
| `getParent()`, `isRoot()`, `isLeaf()` | 부모, 부모가 없는지, 자식이 없는지 |
| `getChildren()`, `getChildCount()`, `getChild(index)` | 직계 자식 |
| `findChildByName(name)`, `findChild(predicate)` | 직계 자식 가운데 첫 것 |
| `findDescendantByName(name)`, `findChildRecursive(predicate)` | 자손 전체에서 깊이 우선으로 첫 것 (`findChildRecursiveByName` 은 `findDescendantByName` 과 같습니다) |
| `removeChildByName(name)`, `removeChildAt(index)`, `removeChildren()` | 직계 자식 떼어 내기 |
| `destroyChildrenWhere(predicate)` | 조건에 맞는 직계 자식을 떼어 `destroy()` 를 부르고 그 수를 돌려줍니다 |

```javascript
import { WorldNode, Paint } from "./build/vanilla.js";

function createNode(name) {
	const node = new WorldNode();
	node.setName(name);
	return node;
}

function visit(node, depth, lines) {
	const name = node.getName();
	lines.push(`${"  ".repeat(depth)}${name}`);
	const children = node.getChildren();
	for (const child of children) {
		visit(child, depth + 1, lines);
	}
}

const root = createNode("root");
const player = createNode("Player");
const weapon = createNode("Weapon");
const enemies = createNode("Enemies");
root.addChild(player);
player.addChild(weapon);
root.addChild(enemies);
for (let index = 0; index < 3; ++index) {
	const enemy = createNode(`Enemy${index}`);
	enemy.addComponent(Paint);
	enemies.addChild(enemy);
}

const lines = [];
visit(root, 0, lines);
console.log(lines.join("\n"));

const foundWeapon = root.findDescendantByName("Weapon");
const paintedNode = root.findChildRecursive((node) => {
	return node.hasComponent(Paint);
});
const removedCount = enemies.destroyChildrenWhere((node) => {
	return node.getName() !== "Enemy0";
});
const paintedName = paintedNode.getName();
const enemyCount = enemies.getChildCount();
console.log(foundWeapon === weapon, paintedName, removedCount, enemyCount);
```

## 2D 물리

`PhysicsWorld2D` 가 몸과 모양을 들고 부딪힘을 셈하고, `RigidBody2D` 컴포넌트가 몸의 자리를 노드로 옮깁니다. 셈은 그리기와 상관이 없어 서버나 도구에서도 돕니다.

![physics2d 예제: 캐릭터가 움직이는 발판에서 다이빙대로 뛰고, 다리와 풍차와 수레와 승강기가 이음매로 움직인다](../images/physics2d.webp)

### 방향과 단위

- 자리는 노드와 같은 화면 좌표입니다. x 는 오른쪽, **y 는 아래로** 큽니다. 처음 중력은 `(0, 10)` 미터/초² 이고 화면 아래로 떨어집니다. 뛰어오르는 속도는 y 가 음수입니다.
- 각도는 라디안이고 **양수가 화면에서 시계 방향**입니다. 노드의 각도와 같습니다. 표면 속도와 모터의 양수도 시계 방향입니다.
- `new WorldDefinition2D(50)` 의 50 은 1 미터의 길이입니다. 화소를 그대로 쓰려면 1 미터가 몇 화소인지 넘깁니다. 중력, 가장 빠른 속력, 겹침 여유, 잠드는 속력이 모두 이 값에 맞춰집니다. 적지 않으면 1 이라 화소를 넣으면 몸이 아주 느리게 떨어지는 것처럼 보입니다.
- 3D 물리는 y 가 위입니다. 나머지 이름과 짜임은 같고 끝의 `2D` 와 `3D` 만 다릅니다.

### 노드를 몸에 맡기기

```javascript
import { BodyDefinition2D, BodyType2D, Engine, EngineConfiguration, Paint, PhysicsWorld2D, Pivot, Polygon2D, RigidBody2D, Scene, Segment2D, ShapeDefinition2D, Vector2, WorldDefinition2D, WorldNode } from "./build/vanilla.js";

class MainScene extends Scene {
	initialize(engine) {
		super.initialize(engine);
		// 50 pixels are 1 meter, so gravity is 500 pixels per second squared, down the screen.
		this.world = new PhysicsWorld2D(new WorldDefinition2D(50));
		const groundId = this.world.createBody(new BodyDefinition2D());
		this.world.createShape(groundId, new ShapeDefinition2D(), Segment2D.create(Vector2.create(0, 600), Vector2.create(1280, 600)));

		const bodyDefinition = new BodyDefinition2D();
		bodyDefinition.type = BodyType2D.dynamic;
		bodyDefinition.position = Vector2.create(640, 100);
		bodyDefinition.angle = 0.4;
		const bodyId = this.world.createBody(bodyDefinition);
		this.world.createShape(bodyId, new ShapeDefinition2D(), Polygon2D.makeBox(40, 40));

		const boxNode = new WorldNode();
		boxNode.setPivot(Pivot.middleCenter);
		boxNode.setContentSize(Vector2.create(80, 80));
		boxNode.addComponent(Paint).setColor("#e6b34d");
		boxNode.addComponent(RigidBody2D).setBody(this.world, bodyId);
		this.getRoot().addChild(boxNode);
	}

	tick(timeDelta) {
		// Move the world first, then the nodes that follow its bodies.
		this.world.advance(timeDelta);
		super.tick(timeDelta);
	}
}

const engine = new Engine(new EngineConfiguration());
engine.run(new MainScene());
```

- `advance` 는 고정 걸음(처음 값 1/60 초, 하위 걸음 4)으로 돌고 남은 시간을 쌓아 둡니다. 걸음을 스스로 세려면 `step(1 / 60, 4)` 를 부릅니다.
- 노드는 지난 걸음과 이번 걸음의 사이를 이어 그려 화면 주사율이 달라도 매끄럽습니다. `setInterpolationEnabled(false)` 로 끕니다.
- 몸의 원점이 노드의 자리입니다. 기준점을 가운데로 두면 `Polygon2D.makeBox` 와 겹칩니다. 부모 노드가 옮겨지거나 돌거나 커져 있어도 월드의 자리를 맞춥니다.
- 노드를 지워도 몸은 남습니다. `world.destroyBody(bodyId)` 를 같이 부릅니다.
- `PhysicsDebugDraw2D.draw(world, graphic, 2)` 는 씬의 `draw` 안에서 모양과 이음매를 그립니다. 정적 초록, 운동학 파랑, 동적 주황, 잠든 몸 회색, 센서 하늘색입니다.

### 몸과 모양

| 몸 | 쓰는 곳 |
| --- | --- |
| `BodyType2D.static` | 움직이지 않는 맵 (처음 값) |
| `BodyType2D.kinematic` | 정한 속도로 움직이고 밀리지 않는 발판. `setTargetTransform` 으로 자리를 따라가게 한다 |
| `BodyType2D.dynamic` | 중력과 힘을 받는 것 |

| 모양 | |
| --- | --- |
| `Circle2D`, `Capsule2D` | 원과 캡슐 |
| `Polygon2D` | 볼록 다각형. 꼭짓점 8 개까지, 모서리를 둥글릴 수 있다 |
| `Segment2D` | 두 면을 모두 막는 선분 |
| `createChain` | 이어진 선분의 바닥. 이음새에 걸리지 않는다 |

`ShapeDefinition2D` 에 적는 것입니다.

- `friction`, `restitution`, `density`, `rollingResistance`(구르는 공이 멈추게).
- `surfaceSpeed`: 컨베이어 벨트. 양수면 윗면이 화면 오른쪽으로 나릅니다.
- `isOneWay`: 한쪽만 막는 발판. `oneWayDirection`(처음 값 위) 쪽에서 온 것만 받칩니다.
- `isSensor`: 막지 않고 겹친 것만 알려 줍니다. 걸음 뒤에 `getSensorBeginEvents`, `getSensorEndEvents` 로 읽습니다.
- `filter`: `categoryBits`, `maskBits`, `groupIndex` 로 부딪힐 것을 가릅니다.
- `enableHitEvents`: 세게 부딪힌 자리와 속력을 `getContactHitEvents` 로 받습니다. 소리나 부서짐에 씁니다.

닿기의 시작과 끝은 `getContactBeginEvents` 와 `getContactEndEvents` 입니다. 사건은 다음 걸음까지만 남습니다. `advance` 가 걸음을 여러 번 돌면 그 안의 사건이 모두 들어 있습니다.

동적 몸은 빠르게 움직여도 정적 모양을 뚫지 않습니다. 움직이는 몸끼리도 뚫지 않게 하려면 몸의 `isBullet` 을 켭니다. 얇은 벽은 `Segment2D` 나 사슬로 만들어도 됩니다.

### 걷고 뛰는 캐릭터

`CharacterController2D` 는 힘이 아니라 정한 이동으로 걷는 캡슐입니다. 벽을 따라 미끄러지고, 턱을 오르고, 내리막에서 땅에 붙습니다.

```javascript
import { BodyDefinition2D, BodyType2D, CharacterController2D, PhysicsWorld2D, Polygon2D, ShapeDefinition2D, Vector2, WorldDefinition2D } from "./build/vanilla.js";

const world = new PhysicsWorld2D(new WorldDefinition2D(50));
const mapId = world.createBody(new BodyDefinition2D());
world.createShape(mapId, new ShapeDefinition2D(), Polygon2D.makeOffsetBox(400, 10, Vector2.create(400, 610), 0));

// A platform that holds only what comes from above.
const oneWayDefinition = new ShapeDefinition2D();
oneWayDefinition.isOneWay = true;
world.createShape(mapId, oneWayDefinition, Polygon2D.makeOffsetBox(60, 5, Vector2.create(200, 535), 0));

// A platform that moves to the right at 40 pixels per second.
const liftDefinition = new BodyDefinition2D();
liftDefinition.type = BodyType2D.kinematic;
liftDefinition.position = Vector2.create(500, 590);
liftDefinition.linearVelocity = Vector2.create(40, 0);
world.createShape(world.createBody(liftDefinition), new ShapeDefinition2D(), Polygon2D.makeBox(50, 5));

const controller = new CharacterController2D(14, 52);
controller.setFootPosition(Vector2.create(200, 599));
const stepSeconds = 1 / 60;
let fallSpeed = 0;
const walk = (direction, isJumping) => {
	world.step(stepSeconds, 4);
	controller.followGround(world, stepSeconds);
	if (controller.isGrounded()) {
		fallSpeed = isJumping ? -480 : 0;
	}
	fallSpeed += 1000 * stepSeconds;
	controller.moveBy(world, Vector2.create(direction * 180 * stepSeconds, fallSpeed * stepSeconds));
};

walk(0, false);
walk(0, true);
for (let step = 0; step < 90; ++step) {
	walk(0, false);
}
if (!controller.isGrounded() || controller.getFootPosition().y > 530) {
	throw new Error("the character is not on the platform");
}
```

- 중력과 점프는 게임이 세로 속도로 셈해 이동에 더합니다. 땅에 서 있으면 세로 속도를 0 으로 되돌립니다.
- 처음 크기는 반지름 0.4, 키 1.8 입니다. 화소를 쓰면 위처럼 화소로 넘깁니다. 겉두께와 턱의 높이는 크기에 맞춰 정해지고 `setSkinWidth`, `setStepHeight`, `setSlopeLimit`, `setGroundSnapDistance` 로 바꿉니다.
- `followGround` 는 움직이는 발판, 도는 발판, 벨트를 타게 합니다. 월드의 걸음 뒤, `moveBy` 앞에 부릅니다.
- 한쪽만 막는 발판은 아래에서 뛰어 지나갑니다. 발판 아래로 내려가려면 아래 키를 누르는 동안 `setOneWayIgnored(true)` 를 켭니다.
- 동적 몸은 막기만 합니다. 밀려면 `getHits` 가 준 자리에 `applyForce` 로 힘을 줍니다.
- 월드에 몸을 만들지 않으므로 센서와 다른 몸은 캐릭터를 모릅니다. 알게 하려면 같은 크기의 운동학 몸을 만들어 `setTargetTransform` 으로 따라가게 하고 `setIgnoredBody` 로 캐릭터에서 뺍니다.

### 이음매

| 이음매 | 하는 일 |
| --- | --- |
| `createDistanceJoint` | 두 점의 거리를 지킨다. 줄, 스프링 |
| `createHingeJoint` | 한 점에서 돈다. 문, 다리, 풍차 |
| `createSliderJoint` | 한 축으로 민다. 승강기, 피스톤 |
| `createWeldJoint` | 붙인다. 진동수를 주면 휜다 |
| `createWheelJoint` | 바퀴와 서스펜션 |
| `createMotorJoint` | 두 몸의 상대 속도와 상대 자리를 정한 힘 안에서 맞춘다. 바닥 마찰, 따라오는 몸 |
| `createMouseJoint` | 몸의 잡은 점을 목표 자리로 끈다. 마우스나 손가락으로 집어 옮기기 |

모터와 한계와 스프링은 정의에 적거나 `getJoint` 로 꺼내 바꿉니다. 힘은 월드의 길이 단위로 적으므로 화소를 쓰면 숫자가 커집니다.

```javascript
import { BodyDefinition2D, BodyType2D, HingeJointDefinition2D, PhysicsWorld2D, Polygon2D, ShapeDefinition2D, Vector2, WorldDefinition2D } from "./build/vanilla.js";

const world = new PhysicsWorld2D(new WorldDefinition2D(50));
const wallId = world.createBody(new BodyDefinition2D());
const doorDefinition = new BodyDefinition2D();
doorDefinition.type = BodyType2D.dynamic;
doorDefinition.position = Vector2.create(640, 300);
const doorId = world.createBody(doorDefinition);
world.createShape(doorId, new ShapeDefinition2D(), Polygon2D.makeBox(50, 5));

const hingeDefinition = new HingeJointDefinition2D();
hingeDefinition.bodyIdA = wallId;
hingeDefinition.bodyIdB = doorId;
hingeDefinition.setWorldFrame(world, Vector2.create(590, 300));
hingeDefinition.enableLimit = true;
hingeDefinition.lowerAngle = 0;
hingeDefinition.upperAngle = Math.PI / 4;
const hingeId = world.createHingeJoint(hingeDefinition);

for (let step = 0; step < 240; ++step) {
	world.step(1 / 60, 4);
}
// Gravity turns the door clockwise until it reaches the limit.
console.log(world.getJointAngle(hingeId).toFixed(2)); // 0.79
```

모터 이음매와 마우스 이음매는 힘으로 끄는 이음매입니다. 순간 이동이 아니라서 벽에 걸리고 다른 몸을 밉니다. 마우스 이음매는 잡을 때 만들고, 끄는 동안 `setTarget` 로 목표를 옮기고, 놓을 때 `destroyJoint` 로 없앱니다. 힘의 한도를 두지 않으면 바짝 따라오고, 무거운 것을 못 들게 하려면 한도를 정합니다.

몸의 종류(정적, 운동학, 동적)는 만든 뒤에도 `PhysicsWorld2D.setBodyType` 로 바꿉니다. 부서져 떨어지는 발판이나 손에 들었다 놓는 물건에 씁니다. 모양과 이음매와 자리는 그대로이고, 질량을 다시 셈하고, 닿아 있거나 이음매로 이은 몸을 깨웁니다. 움직이던 속도는 이어 가고, 정적 몸이 되면 멈춥니다.

```javascript
import { BodyDefinition2D, BodyType2D, MouseJointDefinition2D, PhysicsWorld2D, Polygon2D, ShapeDefinition2D, Vector2, WorldDefinition2D } from "./build/vanilla.js";

const world = new PhysicsWorld2D(new WorldDefinition2D(1));
const groundId = world.createBody(new BodyDefinition2D());
const boxDefinition = new BodyDefinition2D();
boxDefinition.type = BodyType2D.dynamic;
const boxId = world.createBody(boxDefinition);
world.createShape(boxId, new ShapeDefinition2D(), Polygon2D.makeBox(0.5, 0.5));

// Grab the box at its center and drag it. The ground body takes no force.
const mouseDefinition = new MouseJointDefinition2D();
mouseDefinition.bodyIdA = groundId;
mouseDefinition.bodyIdB = boxId;
mouseDefinition.setWorldFrame(world, Vector2.create(0, 0));
const jointId = world.createMouseJoint(mouseDefinition);
world.getJoint(jointId).setTarget(Vector2.create(3, -2));
for (let step = 0; step < 120; ++step) {
	world.step(1 / 60, 4);
}
if (Math.abs(world.getBody(boxId).getPosition().x - 3) > 0.05) {
	throw new Error("the box did not follow");
}
world.destroyJoint(jointId);

// A held object stops being dynamic and becomes dynamic again when released.
world.setBodyType(boxId, BodyType2D.kinematic);
world.setBodyType(boxId, BodyType2D.dynamic);
```

### 찾기

- `castRayClosest`, `castRayAll`: 광선. 이동을 넘기고 맞은 모양, 점, 법선, 비율을 받습니다.
- `castShapeClosest`, `castShapeAll`: 모양을 밀어 봅니다. 뚱뚱한 총알이나 칼의 궤적에 씁니다.
- `overlapPoint`, `overlapShape`, `overlapAabb`: 겹친 모양마다 콜백을 부릅니다. 폭발의 범위나 눌러서 고르기에 씁니다.
- `findClosestPoint`: 거리 안에서 가장 가까운 모양과 그 점입니다.
- 모두 `QueryFilter2D` 로 찾을 분류를 좁힙니다.

### 알아 둘 것

- 멈춘 몸은 잠들어 셈에서 빠집니다. 부딪히거나 힘을 받거나 받침이 사라지면 깹니다. `setTransform` 으로 자리를 바꾸면 그 몸은 지나는 길을 보지 않고 바로 옮겨집니다.
- NaN 과 무한은 받지 않습니다. 설정하는 함수는 옛 값을 지키고, 정의에 적힌 것은 처음 값으로 바꿉니다. 크기가 0 인 모양은 만들지 않고 `null` 을 돌려줍니다. `Polygon2D.makePolygon` 은 점들을 볼록하게 감싸므로 오목한 것은 볼록한 조각 여럿으로 나눠 한 몸에 붙입니다.
- 64 비트 실수와 직접 짠 삼각함수로 셈해, 같은 차례로 만들고 같은 걸음을 부르면 vanilla.js 와 vanilla-engine 의 결과가 비트까지 같습니다.

이 절의 것이 모두 든 장면은 예제 [`examples/physics2d`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/physics2d) 에 있습니다.

## 주의할 점

- `getLocalPosition()`, `getLocalScale()`, `getPivot()`, `getContentSize()` 는 사본을 돌려줍니다. 받은 벡터를 고쳐도 노드는 그대로이므로 고친 값을 다시 `set` 합니다.
- `getComponent(Type)` 은 하위 클래스도 찾습니다. `Sprite` 는 `Paint` 를 이어받으므로 `getComponent(Paint)` 가 `Sprite` 를 돌려줄 수 있습니다.
- `setEnable(false)` 는 그 컴포넌트의 그리기를 멈추지만, `tick` 은 노드가 활성이면 계속 불립니다. 갱신까지 멈추려면 컴포넌트 안에서 `isEnable()` 을 보거나 노드를 끕니다.
- 노드가 터치를 받으려면 `WorldNode.setInteractable(true)` 와 함께 씬이 터치를 노드로 넘겨야 합니다. (`TouchRecognizer`, "입력" 장)
- 루트 노드는 씬의 `create()` 에서 생기고 `load` 에서 뷰 크기를 받습니다. 노드를 붙이는 일은 `create` 를 부른 뒤(`super.create()` 다음)나 `load`, `initialize` 에서 합니다.

## 관련 클래스

Node, ComponentNode, TransformNode, WorldNode, UINode, Component, Pivot, Paint, Scene, BodyDefinition2D, BodyType2D, CharacterController2D, PhysicsDebugDraw2D, PhysicsWorld2D, RigidBody2D, ShapeDefinition2D, WorldDefinition2D
