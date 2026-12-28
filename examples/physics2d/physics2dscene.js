//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { BodyDefinition2D, BodyType2D, Capsule2D, ChainDefinition2D, CharacterCollision2D, CharacterController2D, Circle2D, Color, DistanceJointDefinition2D, FixedStepper, HingeJointDefinition2D, Paint, PhysicsDebugDraw2D, PhysicsMath2D, PhysicsWorld2D, Pivot, Polygon2D, QueryFilter2D, Rect, RigidBody2D, Scene, Segment2D, ShapeDefinition2D, SliderJointDefinition2D, Text, TextAlign, Vector2, WeldJointDefinition2D, WheelJointDefinition2D, WorldDefinition2D, WorldNode } from "../../import.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 화면 크기. (기준 해상도)
const VIEW_WIDTH = 1280;
const VIEW_HEIGHT = 720;
// 1 미터의 화소 수. (중력은 기본값 (0, 10) 미터라 화면 아래로 500 화소)
const PIXELS_PER_METER = 50;
// 한 걸음의 시간과 하위 걸음 수.
const STEP_SECONDS = 1 / 60;
const SUB_STEP_COUNT = 4;
// 움직이는 발판, 승강기, 수레가 방향을 바꾸는 걸음 수.
const TURN_STEPS = 120;
const PLATFORM_SPEED = 80;
const LIFT_SPEED = 90;
const CART_SPEED = 6;
// 바닥의 높이와 벨트.
const GROUND_Y = 640;
const BELT_CENTER = Vector2.create(320, 638);
const BELT_HALF_SIZE = Vector2.create(70, 6);
const BELT_SPEED = 100;
// 한쪽만 막는 발판. (가운데 x, y, 반 너비)
const ONE_WAY_PLATFORMS = [[330, 535, 60], [200, 440, 60], [370, 335, 70]];
const ONE_WAY_HALF_HEIGHT = 5;
// 광선.
const RAY_ORIGIN = Vector2.create(60, 180);
const RAY_TRANSLATION = Vector2.create(600, 440);
// 센서 칸.
const SENSOR_CENTER = Vector2.create(1080, 600);
const SENSOR_HALF_SIZE = Vector2.create(40, 40);
// 캐릭터. (화소, 화소/초)
const CHARACTER_RADIUS = 13;
const CHARACTER_HEIGHT = 48;
const CHARACTER_START = Vector2.create(260, 600);
const WALK_SPEED = 180;
const JUMP_SPEED = 500;
const FALL_ACCELERATION = 1000;
const PUSH_FORCE = 900000;
const CHARACTER_WEIGHT = 600000;
// 키를 누르기 전에 도는 길. (목표 x 와 발의 높이, x 가 0 이면 움직이는 발판, 마지막 값은 뛰어서 가는지)
const TOUR_POINTS = [[330, 530, true], [200, 435, true], [350, 330, true], [425, 330, false], [560, 340, true], [735, 330, true], [0, 330, true], [1190, 325, true], [1100, 640, false], [860, 640, false], [680, 640, false], [300, 632, false]];
const TOUR_TIMEOUT_STEPS = 260;
// 색.
const BACKGROUND_COLOR = new Color(0.106, 0.122, 0.165, 1);
const RAY_COLOR = new Color(1.0, 0.42, 0.38, 1);
const SENSOR_ACTIVE_COLOR = new Color(0.30, 0.80, 0.90, 0.35);
const NODE_BOX_COLOR = new Color(1.0, 0.44, 0.38, 1);
const ONE_WAY_COLOR = new Color(1.0, 0.82, 0.29, 1);
const CHARACTER_COLOR = new Color(1.0, 0.82, 0.29, 1);


//==============================================================================
// 2D 물리 예제 씬. (러스트 예제 physics2d 와 같은 장면)
// - 좌표는 화면과 같다. x 는 오른쪽, y 는 아래로 크고 길이는 화소다. 각도는 라디안이고 양수가 화면에서 시계 방향이다.
// - 캐릭터(CharacterController2D)가 걷고 뛴다. 한쪽만 막는 발판은 아래에서 지나가고, 벨트와 움직이는 발판과 승강기는 캐릭터를 싣는다.
// - 이음매: 경첩 다리와 모터로 도는 풍차, 거리 이음매 진자, 바퀴 이음매 수레, 고정 이음매 다이빙대, 미닫이 이음매 승강기.
// - 상자 피라미드, 튀는 공, 캡슐, 둥근 육각형, 센서 칸(안에 무언가 있으면 칠한다), 광선(맞은 점과 법선), RigidBody2D 컴포넌트로 움직이는 Paint 노드.
// - 월드와 캐릭터는 고정 걸음(1/60 초, 하위 걸음 4)으로 같이 돈다. prestepCount 를 주면 처음에 그만큼 돌고 멈춘다. (두 엔진의 찍은 화면을 견줄 때)
//==============================================================================
export class Physics2DScene extends Scene {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { PhysicsWorld2D } */ #world;
	/** @private @type { BodyId2D } */ #groundId;
	/** @private @type { BodyId2D } */ #platformId; // 움직이는 발판. (운동학 몸)
	/** @private @type { JointId2D } */ #liftJointId;
	/** @private @type { JointId2D[] } */ #wheelJointIdList;
	/** @private @type { CharacterController2D } */ #controller;
	/** @private @type { BodyId2D } */ #characterId; // 캐릭터를 따라다니는 운동학 몸. (센서와 떨어지는 것들이 캐릭터를 본다)
	/** @private @type { number } */ #fallSpeed;
	/** @private @type { boolean } */ #isTouring; // 키를 누르기 전이라 정해 둔 길을 도는지.
	/** @private @type { number } */ #tourIndex;
	/** @private @type { number } */ #tourStepCount;
	/** @private @type { boolean } */ #isJumpRequested; // 다음 걸음에 뛸지. (프레임과 걸음의 수가 달라도 놓치지 않는다)
	/** @private @type { number } */ #stepCount;
	/** @private @type { number } */ #sensorVisitorCount;
	/** @private @type { number } */ #prestepCount;
	/** @private @type { FixedStepper } */ #stepper;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { number } prestepCount 처음에 돌고 멈출 걸음 수. (0 이면 멈추지 않는다)
	 */
	constructor(prestepCount) {
		super();
		this.#world = new PhysicsWorld2D(new WorldDefinition2D(PIXELS_PER_METER));
		this.#wheelJointIdList = [];
		this.#controller = new CharacterController2D(CHARACTER_RADIUS, CHARACTER_HEIGHT);
		this.#fallSpeed = 0;
		this.#isTouring = true;
		this.#tourIndex = 0;
		this.#tourStepCount = 0;
		this.#isJumpRequested = false;
		this.#stepCount = 0;
		this.#sensorVisitorCount = 0;
		this.#prestepCount = prestepCount;
		this.#stepper = new FixedStepper(STEP_SECONDS, 5);
	}

	//==============================================================================
	// 동적 몸 하나 만들기.
	//==============================================================================
	/**
	 * @param { number } x
	 * @param { number } y
	 * @param { number } angle
	 * @returns { BodyId2D }
	 */
	createDynamicBody(x, y, angle) {
		const bodyDefinition = new BodyDefinition2D();
		bodyDefinition.type = BodyType2D.dynamic;
		bodyDefinition.position = Vector2.create(x, y);
		bodyDefinition.angle = angle;
		return this.#world.createBody(bodyDefinition);
	}

	//==============================================================================
	// 초기화. (맵, 이음매로 지은 것, 떨어지는 것, 캐릭터, 노드와 제목)
	//==============================================================================
	/**
	 * @param { object } engine
	 */
	initialize(engine) {
		super.initialize(engine);
		const root = this.getRoot();
		root.setContentSize(Vector2.create(VIEW_WIDTH, VIEW_HEIGHT));
		this.createMap();
		this.createMachines();
		this.createProps();
		const nodeBodyId = this.createDynamicBody(120, 300, 0.3);
		this.#world.createShape(nodeBodyId, new ShapeDefinition2D(), Polygon2D.makeBox(16, 16));

		// 캐릭터와 그 몸. (제 몸에는 막히지 않는다)
		this.#controller.setSkinWidth(1);
		this.#controller.setStepHeight(14);
		this.#controller.setGroundSnapDistance(10);
		this.#controller.setFootPosition(CHARACTER_START);
		const characterDefinition = new BodyDefinition2D();
		characterDefinition.type = BodyType2D.kinematic;
		characterDefinition.position = this.#controller.getPosition();
		this.#characterId = this.#world.createBody(characterDefinition);
		const halfLength = CHARACTER_HEIGHT / 2 - CHARACTER_RADIUS;
		this.#world.createShape(this.#characterId, new ShapeDefinition2D(), Capsule2D.create(Vector2.create(0, -halfLength), Vector2.create(0, halfLength), CHARACTER_RADIUS));
		this.#controller.setIgnoredBody(this.#characterId);

		for (let index = 0; index < this.#prestepCount; ++index) {
			this.stepWorld(0, false);
		}

		// RigidBody2D 로 움직이는 Paint 노드. (붙일 때 몸 자리에 놓인다)
		const boxNode = new WorldNode();
		boxNode.setPivot(Pivot.middleCenter);
		boxNode.setContentSize(Vector2.create(32, 32));
		const paint = boxNode.addComponent(Paint);
		paint.setColor(NODE_BOX_COLOR);
		const rigidBody = boxNode.addComponent(RigidBody2D);
		rigidBody.setBody(this.#world, nodeBodyId);
		root.addChild(boxNode);

		this.createText(Vector2.create(VIEW_WIDTH / 2, 44), "PHYSICS 2D", 34);
		this.createText(Vector2.create(VIEW_WIDTH / 2, 76), "arrow keys to walk, space to jump, down to drop through a platform", 17);
		this.createText(Vector2.create(VIEW_WIDTH / 2, VIEW_HEIGHT - 28), "VANILLAPUNCH.COM", 17);
	}

	//==============================================================================
	// 글 노드.
	//==============================================================================
	/**
	 * @param { Vector2 } position
	 * @param { string } textValue
	 * @param { number } fontSize
	 */
	createText(position, textValue, fontSize) {
		const node = new WorldNode();
		this.getRoot().addChild(node);
		node.setPivot(Pivot.middleCenter);
		node.setLocalPosition(position);
		node.setContentSize(Vector2.create(900, fontSize * 1.4));
		const text = node.addComponent(Text);
		text.setText(textValue);
		text.setFontSize(fontSize);
		text.setTextColor("#ffffff");
		text.setTextAlign(TextAlign.center);
	}

	//==============================================================================
	// 맵. (바닥과 벽, 사슬 비탈, 벨트, 한쪽만 막는 발판, 움직이는 발판, 센서 칸)
	//==============================================================================
	createMap() {
		const world = this.#world;
		const shapeDefinition = new ShapeDefinition2D();
		this.#groundId = world.createBody(new BodyDefinition2D());
		world.createShape(this.#groundId, shapeDefinition, Segment2D.create(Vector2.create(220, GROUND_Y), Vector2.create(1240, GROUND_Y)));
		world.createShape(this.#groundId, shapeDefinition, Segment2D.create(Vector2.create(1240, GROUND_Y), Vector2.create(1240, 130)));
		const chainDefinition = new ChainDefinition2D();
		chainDefinition.points = [Vector2.create(40, 130), Vector2.create(40, 470), Vector2.create(110, 560), Vector2.create(220, GROUND_Y)];
		world.createChain(this.#groundId, chainDefinition);
		world.createShape(this.#groundId, shapeDefinition, Polygon2D.makeOffsetBox(30, 5, Vector2.create(730, 335), 0));

		// 벨트. (윗면이 화면 오른쪽으로 나른다)
		const beltDefinition = new ShapeDefinition2D();
		beltDefinition.surfaceSpeed = BELT_SPEED;
		world.createShape(this.#groundId, beltDefinition, Polygon2D.makeOffsetBox(BELT_HALF_SIZE.x, BELT_HALF_SIZE.y, BELT_CENTER, 0));

		// 한쪽만 막는 발판. (받치는 쪽은 처음 값이 위다)
		const oneWayDefinition = new ShapeDefinition2D();
		oneWayDefinition.isOneWay = true;
		for (const [x, y, halfWidth] of ONE_WAY_PLATFORMS) {
			world.createShape(this.#groundId, oneWayDefinition, Polygon2D.makeOffsetBox(halfWidth, ONE_WAY_HALF_HEIGHT, Vector2.create(x, y), 0));
		}

		// 움직이는 발판.
		const platformDefinition = new BodyDefinition2D();
		platformDefinition.type = BodyType2D.kinematic;
		platformDefinition.position = Vector2.create(815, 336);
		platformDefinition.linearVelocity = Vector2.create(PLATFORM_SPEED, 0);
		this.#platformId = world.createBody(platformDefinition);
		world.createShape(this.#platformId, shapeDefinition, Polygon2D.makeBox(45, 6));

		// 센서 칸.
		const sensorDefinition = new ShapeDefinition2D();
		sensorDefinition.isSensor = true;
		world.createShape(world.createBody(new BodyDefinition2D()), sensorDefinition, Polygon2D.makeOffsetBox(SENSOR_HALF_SIZE.x, SENSOR_HALF_SIZE.y, SENSOR_CENTER, 0));
	}

	//==============================================================================
	// 이음매로 지은 것. (경첩 다리와 풍차, 거리 이음매 진자, 바퀴 이음매 수레, 고정 이음매 다이빙대, 미닫이 이음매 승강기)
	// - 거리와 바퀴 이음매는 몸의 자리로 적고, 나머지는 setWorldFrame 으로 월드의 자리 하나에서 두 몸의 값을 얻는다.
	//==============================================================================
	createMachines() {
		const world = this.#world;
		const shapeDefinition = new ShapeDefinition2D();

		// 다리. (판 열 장을 경첩 열하나로 잇는다)
		const plankCount = 10;
		let previousId = this.#groundId;
		for (let index = 0; index <= plankCount; ++index) {
			let nextId = this.#groundId;
			if (index < plankCount) {
				nextId = this.createDynamicBody(453 + index * 26, 333, 0);
				world.createShape(nextId, shapeDefinition, Polygon2D.makeBox(13, 3));
			}
			const hingeDefinition = new HingeJointDefinition2D();
			hingeDefinition.bodyIdA = previousId;
			hingeDefinition.bodyIdB = nextId;
			hingeDefinition.setWorldFrame(world, Vector2.create(440 + index * 26, 333));
			world.createHingeJoint(hingeDefinition);
			previousId = nextId;
		}

		// 풍차. (모터가 화면에서 시계 방향으로 돌린다)
		const windmillId = this.createDynamicBody(860, 470, 0);
		world.createShape(windmillId, shapeDefinition, Polygon2D.makeBox(56, 5));
		world.createShape(windmillId, shapeDefinition, Polygon2D.makeBox(5, 56));
		const windmillDefinition = new HingeJointDefinition2D();
		windmillDefinition.bodyIdA = this.#groundId;
		windmillDefinition.bodyIdB = windmillId;
		windmillDefinition.setWorldFrame(world, Vector2.create(860, 470));
		windmillDefinition.enableMotor = true;
		windmillDefinition.motorSpeed = 1.5;
		windmillDefinition.maxMotorTorque = 50000000;
		world.createHingeJoint(windmillDefinition);

		// 진자.
		const bobId = this.createDynamicBody(730, 120, 0);
		world.createShape(bobId, shapeDefinition, Circle2D.create(Vector2.zero(), 14));
		const pendulumDefinition = new DistanceJointDefinition2D();
		pendulumDefinition.bodyIdA = this.#groundId;
		pendulumDefinition.bodyIdB = bobId;
		pendulumDefinition.localAnchorA = Vector2.create(620, 120);
		pendulumDefinition.length = 110;
		world.createDistanceJoint(pendulumDefinition);

		// 수레.
		const chassisId = this.createDynamicBody(870, 604, 0);
		world.createShape(chassisId, shapeDefinition, Polygon2D.makeBox(40, 10));
		for (const offsetX of [-28, 28]) {
			const wheelId = this.createDynamicBody(870 + offsetX, 626, 0);
			world.createShape(wheelId, shapeDefinition, Circle2D.create(Vector2.zero(), 14));
			const wheelDefinition = new WheelJointDefinition2D();
			wheelDefinition.bodyIdA = chassisId;
			wheelDefinition.bodyIdB = wheelId;
			wheelDefinition.localAnchorA = Vector2.create(offsetX, 22);
			wheelDefinition.hertz = 4;
			wheelDefinition.dampingRatio = 0.7;
			wheelDefinition.enableMotor = true;
			wheelDefinition.motorSpeed = CART_SPEED;
			wheelDefinition.maxMotorTorque = 2000000;
			this.#wheelJointIdList.push(world.createWheelJoint(wheelDefinition));
		}

		// 다이빙대. (각도만 부드럽게 붙들어 휜다)
		const boardId = this.createDynamicBody(1190, 330, 0);
		world.createShape(boardId, shapeDefinition, Polygon2D.makeBox(50, 5));
		const weldDefinition = new WeldJointDefinition2D();
		weldDefinition.bodyIdA = this.#groundId;
		weldDefinition.bodyIdB = boardId;
		weldDefinition.setWorldFrame(world, Vector2.create(1240, 330));
		weldDefinition.angularHertz = 4;
		weldDefinition.angularDampingRatio = 0.3;
		world.createWeldJoint(weldDefinition);

		// 승강기. (축은 위쪽이라 이동 거리가 클수록 높다)
		const liftId = this.createDynamicBody(1185, 625, 0);
		world.createShape(liftId, shapeDefinition, Polygon2D.makeBox(40, 6));
		const liftDefinition = new SliderJointDefinition2D();
		liftDefinition.bodyIdA = this.#groundId;
		liftDefinition.bodyIdB = liftId;
		liftDefinition.setWorldFrame(world, Vector2.create(1185, 625), Vector2.create(0, -1));
		liftDefinition.enableMotor = true;
		liftDefinition.motorSpeed = LIFT_SPEED;
		liftDefinition.maxMotorForce = 5000000;
		liftDefinition.enableLimit = true;
		liftDefinition.lowerTranslation = 0;
		liftDefinition.upperTranslation = 170;
		this.#liftJointId = world.createSliderJoint(liftDefinition);
	}

	//==============================================================================
	// 떨어지는 것. (상자 피라미드, 튀는 공, 캡슐, 둥근 육각형)
	//==============================================================================
	createProps() {
		const world = this.#world;
		const shapeDefinition = new ShapeDefinition2D();
		const rowCount = 6;
		for (let row = 0; row < rowCount; ++row) {
			for (let column = 0; column < rowCount - row; ++column) {
				const bodyId = this.createDynamicBody(560 + (column - (rowCount - row - 1) * 0.5) * 34, 623 - row * 34, 0);
				world.createShape(bodyId, shapeDefinition, Polygon2D.makeBox(16, 16));
			}
		}
		const ballDefinition = new ShapeDefinition2D();
		ballDefinition.restitution = 0.5;
		for (let index = 0; index < 6; ++index) {
			const bodyId = this.createDynamicBody(490 + index * 30, 150 + (index % 3) * 40, 0);
			world.createShape(bodyId, ballDefinition, Circle2D.create(Vector2.zero(), 10));
		}
		const diverId = this.createDynamicBody(1165, 180, 0);
		world.createShape(diverId, ballDefinition, Circle2D.create(Vector2.zero(), 12));
		for (let index = 0; index < 2; ++index) {
			const bodyId = this.createDynamicBody(330 + index * 40, 250 - index * 40, 0.4 * index);
			world.createShape(bodyId, shapeDefinition, Capsule2D.create(Vector2.create(-14, 0), Vector2.create(14, 0), 8));
		}
		const hexagonPointList = [];
		for (let index = 0; index < 6; ++index) {
			const rotation = PhysicsMath2D.computeRotation(index * System.Math.PI / 3);
			hexagonPointList.push(Vector2.create(16 * rotation.cosine, 16 * rotation.sine));
		}
		const hexagonId = this.createDynamicBody(560, 390, 0.2);
		world.createShape(hexagonId, shapeDefinition, Polygon2D.makePolygon(hexagonPointList, 3));
	}

	//==============================================================================
	// 한 걸음. (기계의 방향을 바꾸고, 캐릭터를 옮기고, 월드를 걷는다)
	//==============================================================================
	/**
	 * @param { number } direction 걷는 쪽. (-1 왼쪽, 0 멈춤, 1 오른쪽)
	 * @param { boolean } isDropping 한쪽만 막는 발판 아래로 내려갈지.
	 */
	stepWorld(direction, isDropping) {
		const world = this.#world;
		if (this.#stepCount % TURN_STEPS === 0) {
			const side = this.#stepCount / TURN_STEPS % 2 === 0 ? 1 : -1;
			world.getBody(this.#platformId).setLinearVelocity(Vector2.create(PLATFORM_SPEED * side, 0));
			world.getJoint(this.#liftJointId).setMotorSpeed(LIFT_SPEED * side);
			for (const jointId of this.#wheelJointIdList) {
				world.getJoint(jointId).setMotorSpeed(CART_SPEED * side);
			}
		}
		// 캐릭터를 옮기고, 그 몸이 이번 걸음에 같은 자리에 닿게 한다. 걸음 뒤에는 밟은 것이 움직인 만큼 따라간다.
		this.moveCharacter(this.#isTouring ? this.readTour() : direction, isDropping);
		world.getBody(this.#characterId).setTargetTransform(this.#controller.getPosition(), 0, STEP_SECONDS);
		world.step(STEP_SECONDS, SUB_STEP_COUNT);
		this.#controller.followGround(world, STEP_SECONDS);
		this.#sensorVisitorCount += world.getSensorBeginEvents().length - world.getSensorEndEvents().length;
		this.#stepCount += 1;
	}

	//==============================================================================
	// 캐릭터 옮기기. (떨어지고, 뛰고, 걷고, 부딪힌 동적 몸을 민다)
	//==============================================================================
	/**
	 * @param { number } direction
	 * @param { boolean } isDropping
	 */
	moveCharacter(direction, isDropping) {
		const world = this.#world;
		const controller = this.#controller;
		controller.setOneWayIgnored(isDropping);
		const isGrounded = controller.isGrounded();
		this.#fallSpeed = isGrounded ? 0 : this.#fallSpeed;
		if (this.#isJumpRequested && isGrounded) {
			this.#fallSpeed = -JUMP_SPEED;
		}
		this.#isJumpRequested = false;
		this.#fallSpeed += FALL_ACCELERATION * STEP_SECONDS;
		controller.moveBy(world, Vector2.create(direction * WALK_SPEED * STEP_SECONDS, this.#fallSpeed * STEP_SECONDS));
		if ((controller.getCollisions() & CharacterCollision2D.above) !== 0) {
			this.#fallSpeed = 0;
		}
		for (const hit of controller.getHits()) {
			const body = world.getBody(world.getShape(hit.shapeId).getBodyId());
			if (body.getType() !== BodyType2D.dynamic) {
				continue;
			}
			// 아래에 있는 것은 몸무게로 누르고, 옆에 있는 것은 걷는 쪽으로 민다.
			const force = hit.normal.y < -0.7 ? Vector2.create(0, CHARACTER_WEIGHT) : Vector2.create(direction * PUSH_FORCE, 0);
			body.applyForce(force, hit.point, true);
		}
	}

	//==============================================================================
	// 정해 둔 길. (목표 쪽으로 걷고, 높은 곳이나 막힌 곳에서 뛴다)
	//==============================================================================
	/**
	 * @returns { number } 걷는 쪽.
	 */
	readTour() {
		const foot = this.#controller.getFootPosition();
		const [pointX, targetY, isJumping] = TOUR_POINTS[this.#tourIndex];
		const platformX = this.#world.getBody(this.#platformId).getPosition().x;
		const targetX = pointX === 0 ? platformX : pointX;
		const distance = targetX - foot.x;
		const isGrounded = this.#controller.isGrounded();
		this.#tourStepCount += 1;
		if ((System.Math.abs(distance) < 10 && isGrounded && System.Math.abs(foot.y - targetY) < 40) || this.#tourStepCount > TOUR_TIMEOUT_STEPS) {
			this.#tourIndex = (this.#tourIndex + 1) % TOUR_POINTS.length;
			this.#tourStepCount = 0;
			return 0;
		}
		// 움직이는 발판은 가까이 올 때, 다이빙대는 발판이 다가갔을 때 건넌다.
		if (isGrounded && foot.y < 345 && ((pointX === 0 && foot.x < 765 && platformX > 860) || (pointX === 1190 && foot.x < 1060 && platformX < 950))) {
			return 0;
		}
		const isBlocked = (this.#controller.getCollisions() & CharacterCollision2D.sides) !== 0;
		if (isGrounded && (isBlocked || (isJumping && this.#tourStepCount < 130 && System.Math.abs(distance) < 190 && (foot.y > targetY + 20 || System.Math.abs(distance) > 60)))) {
			this.#isJumpRequested = true;
		}
		if (System.Math.abs(distance) < 6) {
			return 0;
		}
		return distance > 0 ? 1 : -1;
	}

	//==============================================================================
	// 갱신. (키와 손가락을 읽고, 고정 걸음으로 돈다)
	// - 손가락은 화면 왼쪽 반의 왼쪽과 오른쪽이 걷기, 오른쪽 반이 뛰기다.
	//==============================================================================
	/**
	 * @param { number } timeDelta
	 */
	tick(timeDelta) {
		if (this.#prestepCount === 0) {
			const inputManager = this.getEngine().getInputManager();
			let isLeft = inputManager.isKeyPressed("ArrowLeft") || inputManager.isKeyPressed("KeyA");
			let isRight = inputManager.isKeyPressed("ArrowRight") || inputManager.isKeyPressed("KeyD");
			let isJumping = inputManager.isKeyJustPressed("Space") || inputManager.isKeyJustPressed("ArrowUp") || inputManager.isKeyJustPressed("KeyW");
			const isDropping = inputManager.isKeyPressed("ArrowDown") || inputManager.isKeyPressed("KeyS");
			for (const touchPoint of inputManager.getTouchPoints()) {
				const x = touchPoint.viewPosition.x;
				isLeft ||= x < VIEW_WIDTH / 4;
				isRight ||= x >= VIEW_WIDTH / 4 && x < VIEW_WIDTH / 2;
				isJumping ||= x >= VIEW_WIDTH / 2;
			}
			if (isLeft || isRight || isJumping || isDropping) {
				this.#isTouring = false;
			}
			this.#isJumpRequested ||= isJumping;
			const direction = (isRight ? 1 : 0) - (isLeft ? 1 : 0);
			this.#stepper.advance(timeDelta, () => this.stepWorld(direction, isDropping));
		}
		super.tick(timeDelta);
	}

	//==============================================================================
	// 이전 출력. (배경)
	//==============================================================================
	/**
	 * @param { object } graphic
	 */
	preDraw(graphic) {
		super.preDraw(graphic);
		const engine = this.getEngine();
		const viewManager = engine.getViewManager();
		const canvasNativeSize = viewManager.getCanvasNativeSize();
		viewManager.applyCanvasNativeRect(graphic);
		graphic.setFillColor(BACKGROUND_COLOR);
		graphic.drawRect(Rect.create(0, 0, canvasNativeSize.x, canvasNativeSize.y));
		viewManager.applyViewRect(graphic);
	}

	//==============================================================================
	// 출력. (센서 칸, 물리 모양, 발판과 벨트의 표시, 캐릭터, 광선, 노드)
	//==============================================================================
	/**
	 * @param { object } graphic
	 */
	draw(graphic) {
		if (this.#sensorVisitorCount > 0) {
			graphic.setFillColor(SENSOR_ACTIVE_COLOR);
			graphic.drawRect(Rect.create(SENSOR_CENTER.x - SENSOR_HALF_SIZE.x, SENSOR_CENTER.y - SENSOR_HALF_SIZE.y, SENSOR_HALF_SIZE.x * 2, SENSOR_HALF_SIZE.y * 2));
		}
		PhysicsDebugDraw2D.draw(this.#world, graphic, 2);

		// 한쪽만 막는 발판의 받치는 면과, 벨트가 나르는 쪽으로 흐르는 눈금.
		graphic.setStrokeColor(ONE_WAY_COLOR);
		for (const [x, y, halfWidth] of ONE_WAY_PLATFORMS) {
			graphic.drawLine([Vector2.create(x - halfWidth, y - ONE_WAY_HALF_HEIGHT), Vector2.create(x + halfWidth, y - ONE_WAY_HALF_HEIGHT)], 3);
		}
		const flow = this.#stepCount * BELT_SPEED * STEP_SECONDS % 20;
		for (let offset = flow; offset < BELT_HALF_SIZE.x * 2; offset += 20) {
			const x = BELT_CENTER.x - BELT_HALF_SIZE.x + offset;
			graphic.drawLine([Vector2.create(x, BELT_CENTER.y - 5), Vector2.create(x, BELT_CENTER.y + 1)], 2);
		}

		// 캐릭터. (캡슐과 보는 쪽)
		const position = this.#controller.getPosition();
		const halfLength = CHARACTER_HEIGHT / 2 - CHARACTER_RADIUS;
		graphic.setFillColor(CHARACTER_COLOR);
		graphic.drawCircle(Vector2.create(position.x, position.y - halfLength), CHARACTER_RADIUS);
		graphic.drawCircle(Vector2.create(position.x, position.y + halfLength), CHARACTER_RADIUS);
		graphic.drawRect(Rect.create(position.x - CHARACTER_RADIUS, position.y - halfLength, CHARACTER_RADIUS * 2, halfLength * 2));

		// 광선. (맞은 점까지 선, 맞은 점의 원, 법선)
		const hit = this.#world.castRayClosest(RAY_ORIGIN, RAY_TRANSLATION, new QueryFilter2D());
		graphic.setStrokeColor(RAY_COLOR);
		graphic.setFillColor(RAY_COLOR);
		if (hit === null) {
			graphic.drawLine([RAY_ORIGIN, Vector2.create(RAY_ORIGIN.x + RAY_TRANSLATION.x, RAY_ORIGIN.y + RAY_TRANSLATION.y)], 2);
		}
		else {
			graphic.drawLine([RAY_ORIGIN, hit.point], 2);
			graphic.drawCircle(hit.point, 5);
			graphic.drawLine([hit.point, Vector2.create(hit.point.x + hit.normal.x * 24, hit.point.y + hit.normal.y * 24)], 2);
		}
		super.draw(graphic);
	}

	//==============================================================================
	// 캐릭터의 자리와 상태. (확인용)
	//==============================================================================
	/**
	 * @returns { object }
	 */
	readReport() {
		const foot = this.#controller.getFootPosition();
		return { stepCount: this.#stepCount, foot: [foot.x, foot.y], isGrounded: this.#controller.isGrounded(), tourIndex: this.#tourIndex, sensorVisitorCount: this.#sensorVisitorCount, platformX: this.#world.getBody(this.#platformId).getPosition().x };
	}
}
