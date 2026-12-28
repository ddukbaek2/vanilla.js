//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector2 } from "../base/vector2.js";
import { PhysicsMath2D, chooseUsableNumber, isUsableNumber, isUsableVector2D } from "../base/physicsmath2d.js";
import { Capsule2D } from "./geometry2d.js";
import { BodyId2D, ShapeId2D } from "./physicsid2d.js";
import { QueryFilter2D, Shape2D, ShapeData2D, moveShape, setShapeGeometry } from "./shape2d.js";
import { MoverHit2D, PhysicsWorld2D } from "./physicsworld2d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 한 번 옮길 때 벽을 따라 미끄러지는 최대 수.
const MAXIMUM_SLIDE_COUNT = 6;
// 겹친 것에서 빠져나오기를 되풀이하는 최대 수.
const MAXIMUM_RECOVER_COUNT = 6;
// 겉면을 재려고 모서리 안쪽으로 들어가는 거리와 위에서 내려 보는 높이. (겉두께에 대한 비)
const PROBE_DEPTH = 1;
const PROBE_HEIGHT = 4;
// 위나 아래를 보는 면으로 치는 기울기. (법선의 가로 길이)
const ABOVE_ALIGNMENT = 0.01;
// 캡슐의 가장 작은 반지름. (0 이면 부딪힐 겉면이 없다)
const MINIMUM_RADIUS = 0.0001;


//==============================================================================
// 캐릭터가 막힌 쪽. (비트를 더해 쓴다)
//==============================================================================
/**
 * @class
 * @example <caption>위와 옆이 함께 막혔는지 보기</caption>
 * import { CharacterCollision2D } from "./vanilla.js";
 *
 * const collisions = CharacterCollision2D.sides | CharacterCollision2D.above;
 * console.log((collisions & CharacterCollision2D.above) !== 0); // true
 */
export class CharacterCollision2D extends Object {
	//==============================================================================
	// 전역 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ static none = 0; // 막히지 않았다.
	/** @type { number } */ static sides = 1; // 옆이 막혔다. (벽, 걸을 수 없는 비탈)
	/** @type { number } */ static above = 2; // 위가 막혔다. (천장)
	/** @type { number } */ static below = 4; // 걸을 수 있는 땅에 섰다.
}

//==============================================================================
// 캐릭터가 부딪힌 자리 하나.
//==============================================================================
/**
 * @class
 * @example <caption>부딪힌 동적 몸 밀기</caption>
 * import { BodyDefinition2D, BodyType2D, CharacterController2D, PhysicsWorld2D, Polygon2D, ShapeDefinition2D, Vector2 } from "./vanilla.js";
 *
 * const world = new PhysicsWorld2D();
 * const bodyDefinition = new BodyDefinition2D();
 * bodyDefinition.type = BodyType2D.dynamic;
 * bodyDefinition.position = Vector2.create(1, 0);
 * const bodyId = world.createBody(bodyDefinition);
 * world.createShape(bodyId, new ShapeDefinition2D(), Polygon2D.makeBox(0.5, 0.5));
 * const controller = new CharacterController2D(0.4, 1.8);
 * controller.moveBy(world, Vector2.create(0.5, 0));
 * for (const hit of controller.getHits()) {
 * 	const body = world.getBody(world.getShape(hit.shapeId).getBodyId());
 * 	body.applyLinearImpulse(hit.normal.multiplyScalar(-100), hit.point, true);
 * }
 * console.log(world.getBody(bodyId).getLinearVelocity().x > 0); // true
 */
export class CharacterHit2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId2D } */ shapeId; // 부딪힌 모양.
	/** @type { Vector2 } */ point; // 부딪힌 점. (월드)
	/** @type { Vector2 } */ normal; // 모양의 바깥 방향. (월드, 단위)
	/** @type { Vector2 } */ translation; // 부딪힐 때 가려던 이동. (월드)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId2D } shapeId 부딪힌 모양.
	 * @param { Vector2 } point 부딪힌 점.
	 * @param { Vector2 } normal 모양의 바깥 방향.
	 * @param { Vector2 } translation 부딪힐 때 가려던 이동.
	 */
	constructor(shapeId, point, normal, translation) {
		super();
		this.shapeId = shapeId;
		this.point = point;
		this.normal = normal;
		this.translation = translation;
	}
}

//==============================================================================
// 캐릭터 컨트롤러. (힘이 아니라 정한 이동으로 걷는 캡슐)
// - moveBy 에 이번 프레임의 이동을 넘기면 벽을 따라 미끄러지고, 계단을 오르내리고, 한도보다 가파른 비탈은 오르지 못하고 미끄러져 내리고, 내리막과 계단에서 땅에 붙는다.
// - 중력과 점프는 쓰는 쪽이 세로 속도로 셈해 이동에 더한다. 땅에 섰으면(isGrounded) 세로 속도를 0 으로 되돌린다. 위로 옮기는 동안은 땅에 붙지 않는다.
// - 월드에 몸을 만들지 않는다. 다른 몸이 캐릭터에 부딪히게 하려면 운동학 몸을 따로 만들어 함께 옮기고 setIgnoredBody 로 빼 준다.
// - 동적 몸은 벽처럼 막기만 한다. 밀려면 getHits 로 부딪힌 자리를 보고 힘이나 충격을 준다.
// - 움직이는 발판을 타려면 월드의 걸음 뒤, moveBy 앞에 followGround 를 부른다. 발판이 밀고 들어온 만큼은 moveBy 가 저절로 빠져나온다.
// - 한쪽만 막는 발판은 받치는 쪽에서 올 때만 딛는다. 아래에서 뛰어오르면 지나간다. 발판 아래로 내려가려면 setOneWayIgnored 를 잠깐 켠다.
// - 엔진 2D 화면은 y 가 아래로 크다. 그래서 위 방향은 (0, -1) 이고, 뛰어오르는 이동은 y 가 음수, 떨어지는 이동은 양수다.
// - 자리는 캡슐의 가운데다. 발끝은 getFootPosition 이고, 땅에서 겉두께만큼 떠 있다.
//==============================================================================
/**
 * @class
 * @example <caption>걷고 뛰어오르는 캐릭터</caption>
 * import { BodyDefinition2D, CharacterController2D, PhysicsWorld2D, Segment2D, ShapeDefinition2D, Vector2 } from "./vanilla.js";
 *
 * const world = new PhysicsWorld2D();
 * const groundId = world.createBody(new BodyDefinition2D());
 * world.createShape(groundId, new ShapeDefinition2D(), Segment2D.create(Vector2.create(-20, 0), Vector2.create(20, 0)));
 *
 * const controller = new CharacterController2D(0.4, 1.8);
 * controller.setFootPosition(Vector2.create(0, -0.1));
 * const timeStep = 1 / 60;
 * let fallSpeed = 0;
 * for (let index = 0; index < 60; ++index) {
 * 	fallSpeed = controller.isGrounded() ? 0 : fallSpeed + 10 * timeStep;
 * 	controller.moveBy(world, Vector2.create(3 * timeStep, fallSpeed * timeStep));
 * }
 * console.log(controller.isGrounded()); // true
 * console.log(controller.getPosition().x.toFixed(2)); // 3.00
 */
export class CharacterController2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #radius; // 캡슐의 반지름.
	/** @private @type { number } */ #height; // 캡슐의 온 키. (양 끝 반원까지)
	/** @private @type { number } */ #skinWidth; // 겉두께. (모양과 떼어 두는 거리)
	/** @private @type { number } */ #stepHeight; // 오를 수 있는 턱의 높이.
	/** @private @type { number } */ #slopeLimit; // 걸을 수 있는 비탈의 한도. (라디안)
	/** @private @type { number } */ #slopeCosine; // 비탈 한도의 코사인.
	/** @private @type { number } */ #groundSnapDistance; // 땅에 붙으려고 내려 보는 거리.
	/** @private @type { Vector2 } */ #upDirection; // 위 방향. (단위)
	/** @private @type { QueryFilter2D } */ #queryFilter; // 부딪힐 모양 거르기.
	/** @private @type { BodyId2D | null } */ #ignoredBodyId; // 부딪히지 않을 몸.
	/** @private @type { number } */ #ignoredBodyIndex; // 부딪히지 않을 몸의 칸 번호. (moveBy 동안)
	/** @private @type { boolean } */ #isOneWayIgnored; // 한쪽만 막는 발판을 지나갈지.
	/** @private @type { Vector2 } */ #position; // 캡슐 가운데 자리.
	/** @private @type { ShapeData2D } */ #moverData; // 겉두께까지 두른 캡슐.
	/** @private @type { boolean } */ #isShapeChanged; // 캡슐을 다시 지어야 하는지.
	/** @private @type { boolean } */ #isGrounded; // 걸을 수 있는 땅에 섰는지.
	/** @private @type { Vector2 } */ #groundNormal; // 선 땅의 법선.
	/** @private @type { Vector2 } */ #groundPoint; // 땅에 닿은 점.
	/** @private @type { ShapeId2D | null } */ #groundShapeId; // 선 땅의 모양.
	/** @private @type { number } */ #collisions; // 지난 moveBy 에서 막힌 쪽.
	/** @private @type { CharacterHit2D[] } */ #hitList; // 지난 moveBy 에서 부딪힌 자리.

	//==============================================================================
	// 생성. (겉두께는 반지름의 5%, 계단 높이와 땅 붙기는 키의 6 분의 1, 비탈 한도는 45 도에서 시작한다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { number } radius 캡슐의 반지름.
	 * @param { number } height 캡슐의 온 키. (양 끝 반원까지, 반지름의 두 배보다 작으면 원)
	 */
	constructor(radius = 0.4, height = 1.8) {
		super();
		this.#radius = System.Math.max(MINIMUM_RADIUS, chooseUsableNumber(radius, 0.4));
		this.#height = System.Math.max(2 * this.#radius, chooseUsableNumber(height, 1.8));
		this.#skinWidth = 0.05 * this.#radius;
		this.#stepHeight = this.#height / 6;
		this.#groundSnapDistance = this.#stepHeight;
		this.#slopeLimit = 0.25 * System.Math.PI;
		this.#slopeCosine = PhysicsMath2D.computeRotation(this.#slopeLimit).cosine;
		this.#upDirection = Vector2.create(0, -1);
		this.#queryFilter = new QueryFilter2D();
		this.#ignoredBodyId = null;
		this.#ignoredBodyIndex = -1;
		this.#isOneWayIgnored = false;
		this.#position = Vector2.zero();
		this.#moverData = new ShapeData2D();
		this.#isShapeChanged = true;
		this.#isGrounded = false;
		this.#groundNormal = this.#upDirection;
		this.#groundPoint = Vector2.zero();
		this.#groundShapeId = null;
		this.#collisions = CharacterCollision2D.none;
		this.#hitList = [];
	}

	//==============================================================================
	// 캡슐 크기 설정. (발끝 자리는 그대로 둔다, 웅크리기와 일어서기)
	// - 키울 때는 머리 위가 비었는지 PhysicsWorld2D.overlapShape 로 먼저 본다.
	//==============================================================================
	/**
	 * @param { number } radius 반지름.
	 * @param { number } height 온 키. (양 끝 반원까지)
	 */
	setSize(radius, height) {
		if (!isUsableNumber(radius) || !isUsableNumber(height)) {
			return;
		}
		const footPosition = this.getFootPosition();
		this.#radius = System.Math.max(MINIMUM_RADIUS, radius);
		this.#height = System.Math.max(2 * this.#radius, height);
		this.#isShapeChanged = true;
		this.setFootPosition(footPosition);
	}

	//==============================================================================
	// 캡슐 반지름 반환.
	//==============================================================================
	/**
	 * @returns { number } 반지름.
	 */
	getRadius() {
		return this.#radius;
	}

	//==============================================================================
	// 캡슐 키 반환.
	//==============================================================================
	/**
	 * @returns { number } 온 키. (양 끝 반원까지)
	 */
	getHeight() {
		return this.#height;
	}

	//==============================================================================
	// 겉두께 설정. (모양과 늘 떼어 두는 거리, 너무 얇으면 끼고 두꺼우면 떠 보인다)
	//==============================================================================
	/**
	 * @param { number } skinWidth 겉두께. (0 보다 커야 한다, 반지름의 5% 쯤)
	 */
	setSkinWidth(skinWidth) {
		if (!isUsableNumber(skinWidth)) {
			return;
		}
		this.#skinWidth = System.Math.max(0.0001 * this.#radius, skinWidth);
		this.#isShapeChanged = true;
	}

	//==============================================================================
	// 겉두께 반환.
	//==============================================================================
	/**
	 * @returns { number } 겉두께.
	 */
	getSkinWidth() {
		return this.#skinWidth;
	}

	//==============================================================================
	// 오를 수 있는 턱의 높이 설정.
	//==============================================================================
	/**
	 * @param { number } stepHeight 높이. (0 이면 턱을 오르지 않는다)
	 */
	setStepHeight(stepHeight) {
		if (!isUsableNumber(stepHeight)) {
			return;
		}
		this.#stepHeight = System.Math.max(0, stepHeight);
	}

	//==============================================================================
	// 오를 수 있는 턱의 높이 반환.
	//==============================================================================
	/**
	 * @returns { number } 높이.
	 */
	getStepHeight() {
		return this.#stepHeight;
	}

	//==============================================================================
	// 걸을 수 있는 비탈의 한도 설정. (이보다 가파르면 벽처럼 막히고, 그 위에서는 미끄러져 내린다)
	//==============================================================================
	/**
	 * @param { number } slopeLimit 기울기 한도. (라디안, 0 부터 반의 파이까지)
	 */
	setSlopeLimit(slopeLimit) {
		if (System.Number.isNaN(slopeLimit)) {
			return;
		}
		this.#slopeLimit = System.Math.min(System.Math.max(0, slopeLimit), 0.5 * System.Math.PI);
		this.#slopeCosine = PhysicsMath2D.computeRotation(this.#slopeLimit).cosine;
	}

	//==============================================================================
	// 걸을 수 있는 비탈의 한도 반환.
	//==============================================================================
	/**
	 * @returns { number } 기울기 한도. (라디안)
	 */
	getSlopeLimit() {
		return this.#slopeLimit;
	}

	//==============================================================================
	// 땅에 붙는 거리 설정. (땅에 서 있다가 이만큼 안에 땅이 있으면 내리막과 내려가는 계단에서 떨어지지 않고 붙는다)
	//==============================================================================
	/**
	 * @param { number } groundSnapDistance 거리. (0 이면 붙지 않는다)
	 */
	setGroundSnapDistance(groundSnapDistance) {
		if (!isUsableNumber(groundSnapDistance)) {
			return;
		}
		this.#groundSnapDistance = System.Math.max(0, groundSnapDistance);
	}

	//==============================================================================
	// 땅에 붙는 거리 반환.
	//==============================================================================
	/**
	 * @returns { number } 거리.
	 */
	getGroundSnapDistance() {
		return this.#groundSnapDistance;
	}

	//==============================================================================
	// 위 방향 설정. (캡슐이 서는 방향, 기본 (0, -1) 은 화면의 위)
	//==============================================================================
	/**
	 * @param { Vector2 } upDirection 위 방향. (길이는 맞추지 않아도 된다, 길이가 0 이면 그대로 둔다)
	 */
	setUpDirection(upDirection) {
		if (!(upDirection.length() > 0) || !isUsableVector2D(upDirection)) {
			return;
		}
		this.#upDirection = upDirection.normalize();
		this.#isShapeChanged = true;
	}

	//==============================================================================
	// 위 방향 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 위 방향. (단위)
	 */
	getUpDirection() {
		return this.#upDirection.clone();
	}

	//==============================================================================
	// 부딪힐 모양 거르기 설정.
	//==============================================================================
	/**
	 * @param { QueryFilter2D } queryFilter 질의 거르기. (값을 베껴 둔다)
	 */
	setQueryFilter(queryFilter) {
		this.#queryFilter.categoryBits = queryFilter.categoryBits;
		this.#queryFilter.maskBits = queryFilter.maskBits;
	}

	//==============================================================================
	// 부딪히지 않을 몸 설정. (캐릭터와 함께 옮기는 운동학 몸)
	//==============================================================================
	/**
	 * @param { BodyId2D | null } bodyId 몸 아이디. (없으면 null)
	 */
	setIgnoredBody(bodyId) {
		this.#ignoredBodyId = bodyId;
	}

	//==============================================================================
	// 한쪽만 막는 발판을 지나갈지 설정. (발판 아래로 내려가기)
	// - 아래로 내려가는 단추를 누른 동안 켜고, 발판에 몸이 들어간 뒤에 끈다. 끈 뒤에도 이미 지나가던 발판은 막지 않는다.
	//==============================================================================
	/**
	 * @param { boolean } isOneWayIgnored 지나가면 참.
	 */
	setOneWayIgnored(isOneWayIgnored) {
		this.#isOneWayIgnored = isOneWayIgnored;
	}

	//==============================================================================
	// 한쪽만 막는 발판을 지나가는지.
	//==============================================================================
	/**
	 * @returns { boolean } 지나가면 참.
	 */
	isOneWayIgnored() {
		return this.#isOneWayIgnored;
	}

	//==============================================================================
	// 자리 설정. (순간 이동, 부딪힘을 보지 않는다)
	//==============================================================================
	/**
	 * @param { Vector2 } position 캡슐 가운데 자리. (월드)
	 */
	setPosition(position) {
		if (!isUsableVector2D(position)) {
			return;
		}
		this.#position = Vector2.create(position.x, position.y);
	}

	//==============================================================================
	// 자리 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 캡슐 가운데 자리. (월드)
	 */
	getPosition() {
		return this.#position.clone();
	}

	//==============================================================================
	// 발끝 자리 설정. (순간 이동, 부딪힘을 보지 않는다)
	//==============================================================================
	/**
	 * @param { Vector2 } footPosition 캡슐 맨 아래 자리. (월드)
	 */
	setFootPosition(footPosition) {
		if (!isUsableVector2D(footPosition)) {
			return;
		}
		this.#position = footPosition.add(this.#upDirection.multiplyScalar(0.5 * this.#height));
	}

	//==============================================================================
	// 발끝 자리 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 캡슐 맨 아래 자리. (월드, 땅에 서면 땅에서 겉두께만큼 위다)
	 */
	getFootPosition() {
		return this.#position.subtract(this.#upDirection.multiplyScalar(0.5 * this.#height));
	}

	//==============================================================================
	// 걸을 수 있는 땅에 섰는지. (지난 moveBy 의 끝에서)
	//==============================================================================
	/**
	 * @returns { boolean } 섰으면 true.
	 */
	isGrounded() {
		return this.#isGrounded;
	}

	//==============================================================================
	// 선 땅의 법선 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 법선. (서 있지 않으면 위 방향)
	 */
	getGroundNormal() {
		return this.#isGrounded ? this.#groundNormal.clone() : this.#upDirection.clone();
	}

	//==============================================================================
	// 선 땅의 모양 반환.
	//==============================================================================
	/**
	 * @returns { ShapeId2D | null } 모양 아이디. (서 있지 않으면 null)
	 */
	getGroundShapeId() {
		return this.#isGrounded ? this.#groundShapeId : null;
	}

	//==============================================================================
	// 선 땅이 움직이는 속도 반환. (움직이는 발판에서 뛰어오를 때 이 속도를 물려받는다, 벨트의 표면 속도도 든다)
	//==============================================================================
	/**
	 * @param { PhysicsWorld2D } world 월드.
	 * @returns { Vector2 } 땅에 닿은 점의 속도. (서 있지 않거나 땅이 없어졌으면 0)
	 */
	getGroundVelocity(world) {
		if (!this.#isGrounded || this.#groundShapeId === null) {
			return Vector2.zero();
		}
		const shape = world.getShape(this.#groundShapeId);
		if (shape === null) {
			return Vector2.zero();
		}
		const body = world.getBody(shape.getBodyId());
		return body.getWorldPointVelocity(this.#groundPoint).add(this.#computeBeltVelocity(shape));
	}

	//==============================================================================
	// 지난 moveBy 에서 막힌 쪽 반환.
	//==============================================================================
	/**
	 * @returns { number } CharacterCollision2D 의 비트.
	 */
	getCollisions() {
		return this.#collisions;
	}

	//==============================================================================
	// 벨트가 나르는 속도. (겉면이 화면에서 시계 방향으로 돈다)
	//==============================================================================
	/**
	 * @private
	 * @param { Shape2D } shape 선 땅의 모양.
	 * @returns { Vector2 } 속도.
	 */
	#computeBeltVelocity(shape) {
		const surfaceSpeed = shape.getSurfaceSpeed();
		return Vector2.create(-this.#groundNormal.y * surfaceSpeed, this.#groundNormal.x * surfaceSpeed);
	}

	//==============================================================================
	// 선 점이 땅과 함께 움직인 거리. (월드가 걸은 뒤의 몸에서 거꾸로 셈한다)
	// - 도는 발판에서는 속도에 시간을 곱하면 원의 접선으로 나가 조금씩 바깥으로 밀린다. 돈 만큼 돌려서 옮긴다.
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world 월드.
	 * @param { number } timeStep 월드가 걸은 시간. (초)
	 * @returns { Vector2 } 옮길 거리.
	 */
	#computeGroundTranslation(world, timeStep) {
		const shape = this.#isGrounded && this.#groundShapeId !== null ? world.getShape(this.#groundShapeId) : null;
		if (shape === null) {
			return Vector2.zero();
		}
		const body = world.getBody(shape.getBodyId());
		const belt = this.#computeBeltVelocity(shape).multiplyScalar(timeStep);
		const movement = body.getLinearVelocity().multiplyScalar(timeStep);
		const turn = body.getAngularVelocity() * timeStep;
		if (turn === 0 || !isUsableNumber(turn)) {
			return movement.add(belt);
		}
		const center = body.getWorldCenterOfMass();
		const lever = this.#groundPoint.subtract(center.subtract(movement));
		const rotation = PhysicsMath2D.computeRotation(turn);
		const turned = Vector2.create(rotation.cosine * lever.x - rotation.sine * lever.y, rotation.sine * lever.x + rotation.cosine * lever.y);
		return center.add(turned).subtract(this.#groundPoint).add(belt);
	}

	//==============================================================================
	// 지난 moveBy 에서 부딪힌 자리 반환. (부딪힌 차례, 선 땅도 든다)
	//==============================================================================
	/**
	 * @returns { CharacterHit2D[] } 부딪힌 자리 목록.
	 */
	getHits() {
		return this.#hitList;
	}

	//==============================================================================
	// 선 땅이 움직인 만큼 함께 옮기기. (움직이는 발판, 프레임마다 월드의 걸음 뒤, moveBy 앞에 부른다)
	// - 땅에 선 채로 옮기고, 사이에 벽이나 천장이 있으면 막힌다. 내려가는 발판은 moveBy 의 땅 붙기가 따라간다.
	//==============================================================================
	/**
	 * @param { PhysicsWorld2D } world 월드.
	 * @param { number } timeStep 월드가 걸은 시간. (초)
	 */
	followGround(world, timeStep) {
		const translation = this.#computeGroundTranslation(world, timeStep);
		if (!(translation.lengthSquared() > 0) || !isUsableVector2D(translation)) {
			return;
		}
		this.#prepare(world);
		const collisions = this.#collisions;
		const hitList = this.#hitList;
		const groundNormal = this.#groundNormal;
		const startPosition = this.#position;
		const up = this.#upDirection;
		const rise = translation.dot(up);
		this.#hitList = [];
		if (rise > 0) {
			this.#moveUp(world, rise);
		}
		this.#moveSideways(world, translation.subtract(up.multiplyScalar(rise)), false);
		this.#groundPoint = this.#groundPoint.add(this.#position.subtract(startPosition));
		this.#groundNormal = groundNormal;
		this.#collisions = collisions;
		this.#hitList = hitList;
	}

	//==============================================================================
	// 옮기기. (월드의 걸음과 따로, 프레임마다 한 번 부른다)
	// - 가로 이동은 벽과 가파른 비탈을 따라 미끄러지고, 땅에 서 있었으면 비탈을 따라 오르내리고 턱을 오른다.
	// - 세로 이동이 위로면 천장까지 오르고, 아니면 땅까지 내려가 선다.
	//==============================================================================
	/**
	 * @param { PhysicsWorld2D } world 월드.
	 * @param { Vector2 } translation 이번에 옮길 이동. (속도 x 시간)
	 * @returns { number } 막힌 쪽. (CharacterCollision2D 의 비트)
	 */
	moveBy(world, translation) {
		this.#prepare(world);
		const wasGrounded = this.#isGrounded;
		const startPosition = this.#position;
		this.#collisions = CharacterCollision2D.none;
		this.#hitList = [];
		this.#recover(world);
		const up = this.#upDirection;
		const usableTranslation = isUsableVector2D(translation) ? translation : Vector2.zero();
		const rise = usableTranslation.dot(up);
		const horizontal = usableTranslation.subtract(up.multiplyScalar(rise));
		const isWalking = wasGrounded && rise <= 0;
		if (!isWalking) {
			this.#isGrounded = false;
			this.#groundNormal = up;
		}
		if (rise > 0) {
			this.#moveUp(world, rise);
		}
		this.#moveSideways(world, horizontal, isWalking);
		if (rise <= 0) {
			this.#moveDown(world, -rise, isWalking);
		}
		// 셈할 수 없는 자리로 가면 옮기지 않은 것으로 둔다.
		if (!isUsableVector2D(this.#position)) {
			this.#position = startPosition;
		}
		return this.#collisions;
	}

	//==============================================================================
	// 옮길 캡슐 준비하기.
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world
	 */
	#prepare(world) {
		if (this.#isShapeChanged) {
			this.#isShapeChanged = false;
			const offset = this.#upDirection.multiplyScalar(0.5 * this.#height - this.#radius);
			setShapeGeometry(this.#moverData, Capsule2D.create(offset.multiplyScalar(-1), offset, this.#radius + this.#skinWidth));
		}
		this.#ignoredBodyIndex = this.#ignoredBodyId === null ? -1 : world.resolveBodyIndex(this.#ignoredBodyId);
	}

	//==============================================================================
	// 지금 자리에서 쓸어 처음 막는 것 찾기.
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world
	 * @param { Vector2 } translation
	 * @returns { MoverHit2D | null }
	 */
	#cast(world, translation) {
		if (!(translation.lengthSquared() > 0)) {
			return null;
		}
		moveShape(this.#moverData, this.#position.x, this.#position.y, 1, 0);
		return world.castMover(this.#moverData, translation, this.#queryFilter, this.#ignoredBodyIndex, this.#isOneWayIgnored);
	}

	//==============================================================================
	// 부딪힌 자리 적기.
	//==============================================================================
	/**
	 * @private
	 * @param { MoverHit2D } hit
	 * @param { Vector2 } translation
	 * @param { number } collision
	 */
	#recordHit(hit, translation, collision) {
		this.#collisions |= collision;
		this.#hitList.push(new CharacterHit2D(hit.shapeId, hit.point, hit.normal, translation));
	}

	//==============================================================================
	// 겹친 모양에서 빠져나오기. (움직이는 발판과 몸이 밀고 들어온 만큼)
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world
	 */
	#recover(world) {
		const tolerance = 0.000001 * (this.#radius + this.#skinWidth);
		for (let index = 0; index < MAXIMUM_RECOVER_COUNT; ++index) {
			moveShape(this.#moverData, this.#position.x, this.#position.y, 1, 0);
			const hit = world.findMoverPenetration(this.#moverData, this.#queryFilter, this.#ignoredBodyIndex, this.#isOneWayIgnored);
			if (hit === null || hit.amount <= tolerance) {
				return;
			}
			this.#position = this.#position.add(hit.normal.multiplyScalar(hit.amount));
		}
	}

	//==============================================================================
	// 닿은 자리의 땅 법선. (걸을 수 없으면 null)
	// - 캡슐의 둥근 끝이 모서리에 닿으면 닿은 법선이 기운다. 그때는 모서리 바로 안쪽의 겉면을 재고, 턱 높이 안의 모서리만 디딘다.
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world
	 * @param { MoverHit2D } hit
	 * @param { Vector2 } position 닿을 때의 자리.
	 * @returns { Vector2 | null }
	 */
	#findWalkableNormal(world, hit, position) {
		const up = this.#upDirection;
		const alignment = hit.normal.dot(up);
		if (alignment >= this.#slopeCosine) {
			return hit.normal;
		}
		if (alignment <= 0) {
			return null;
		}
		const edgeHeight = hit.point.subtract(position).dot(up) + 0.5 * this.#height;
		if (edgeHeight > this.#stepHeight + this.#skinWidth) {
			return null;
		}
		const inward = up.multiplyScalar(alignment).subtract(hit.normal).normalize();
		const origin = hit.point.add(inward.multiplyScalar(PROBE_DEPTH * this.#skinWidth)).add(up.multiplyScalar(PROBE_HEIGHT * this.#skinWidth));
		const normal = world.probeShapeNormal(hit.shapeId, origin, up.multiplyScalar(-2 * PROBE_HEIGHT * this.#skinWidth));
		if (normal === null || normal.dot(up) < this.#slopeCosine) {
			return null;
		}
		return normal;
	}

	//==============================================================================
	// 위로 옮기기. (천장에 닿으면 멈춘다)
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world
	 * @param { number } distance
	 */
	#moveUp(world, distance) {
		const translation = this.#upDirection.multiplyScalar(distance);
		const hit = this.#cast(world, translation);
		if (hit === null) {
			this.#position = this.#position.add(translation);
			return;
		}
		this.#position = this.#position.add(translation.multiplyScalar(hit.amount));
		this.#recordHit(hit, translation, CharacterCollision2D.above);
	}

	//==============================================================================
	// 옆으로 옮기기. (땅을 따라 걷고, 벽을 따라 미끄러지고, 턱을 오른다)
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world
	 * @param { Vector2 } translation 가로 이동. (위 방향과 직각)
	 * @param { boolean } isWalking 땅에 서서 걷는지. (턱을 오를 수 있는지)
	 */
	#moveSideways(world, translation, isWalking) {
		const up = this.#upDirection;
		let remaining = translation;
		let previousWall = null;
		for (let index = 0; index < MAXIMUM_SLIDE_COUNT; ++index) {
			if (!(remaining.lengthSquared() > 0)) {
				return;
			}
			// 가로 빠르기를 지키며 땅의 기울기를 따른다.
			const slope = -remaining.dot(this.#groundNormal) / this.#groundNormal.dot(up);
			const step = remaining.add(up.multiplyScalar(slope));
			const hit = this.#cast(world, step);
			if (hit === null) {
				this.#position = this.#position.add(step);
				return;
			}
			this.#position = this.#position.add(step.multiplyScalar(hit.amount));
			remaining = remaining.multiplyScalar(1 - hit.amount);
			const alignment = hit.normal.dot(up);
			if (alignment >= this.#slopeCosine) {
				// 걸을 수 있는 비탈이면 그 비탈을 따라 이어 간다.
				this.#groundNormal = hit.normal;
				this.#recordHit(hit, step, CharacterCollision2D.none);
				continue;
			}
			if (isWalking) {
				const climbed = this.#climbStep(world, remaining);
				if (climbed > 0) {
					remaining = remaining.multiplyScalar(System.Math.max(0, 1 - climbed));
					continue;
				}
			}
			this.#recordHit(hit, step, CharacterCollision2D.sides);
			// 벽과 가파른 비탈은 곧게 선 벽으로 보고 따라 미끄러진다.
			const wall = hit.normal.subtract(up.multiplyScalar(alignment));
			const wallLength = wall.length();
			if (wallLength <= ABOVE_ALIGNMENT) {
				return;
			}
			const wallNormal = wall.multiplyScalar(1 / wallLength);
			const push = remaining.dot(wallNormal);
			remaining = remaining.subtract(wallNormal.multiplyScalar(System.Math.min(0, push)));
			if (previousWall !== null && remaining.dot(previousWall) < 0) {
				// 두 벽이 만든 귀퉁이.
				return;
			}
			if (push >= 0) {
				// 비탈을 오르다 머리나 발이 걸린 자리.
				return;
			}
			previousWall = wallNormal;
		}
	}

	//==============================================================================
	// 턱 오르기. (턱 높이만큼 올라가 앞으로 가고 다시 내려와 걸을 수 있는 땅이면 그 자리로)
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world
	 * @param { Vector2 } remaining 남은 가로 이동.
	 * @returns { number } 나아간 몫. (오르지 못하면 0, 남은 이동보다 더 갔으면 1 을 넘는다)
	 */
	#climbStep(world, remaining) {
		if (!(this.#stepHeight > 0)) {
			return 0;
		}
		const up = this.#upDirection;
		const startPosition = this.#position;
		const rise = up.multiplyScalar(this.#stepHeight);
		const ceilingHit = this.#cast(world, rise);
		const riseAmount = ceilingHit === null ? 1 : ceilingHit.amount;
		if (!(riseAmount * this.#stepHeight > this.#skinWidth)) {
			return 0;
		}
		this.#position = this.#position.add(rise.multiplyScalar(riseAmount));

		// 천천히 걸어도 발이 턱 위에 걸치게 적어도 겉두께의 두 배는 나아간다.
		const length = remaining.length();
		const reach = System.Math.max(1, 2 * this.#skinWidth / length);
		const forward = remaining.multiplyScalar(reach);
		const wallHit = this.#cast(world, forward);
		const forwardAmount = wallHit === null ? 1 : wallHit.amount;
		if (!(forwardAmount * reach * length > this.#skinWidth)) {
			this.#position = startPosition;
			return 0;
		}
		this.#position = this.#position.add(forward.multiplyScalar(forwardAmount));

		const fall = up.multiplyScalar(-riseAmount * this.#stepHeight);
		const groundHit = this.#cast(world, fall);
		if (groundHit === null) {
			this.#position = this.#position.add(fall);
			return forwardAmount * reach;
		}
		// 턱의 높이는 디딜 점에서 지금 딛고 있는 점까지다. (둥근 발끝이 모서리에 걸치면 발끝은 턱보다 낮다)
		const landing = this.#position.add(fall.multiplyScalar(groundHit.amount));
		const footHeight = startPosition.dot(up) - 0.5 * this.#height;
		const climbHeight = groundHit.point.dot(up) - System.Math.max(footHeight, this.#groundPoint.dot(up));
		const normal = this.#findWalkableNormal(world, groundHit, landing);
		if (normal === null || climbHeight > this.#stepHeight + this.#skinWidth) {
			this.#position = startPosition;
			return 0;
		}
		this.#position = landing;
		this.#groundNormal = normal;
		this.#groundPoint = groundHit.point;
		return forwardAmount * reach;
	}

	//==============================================================================
	// 아래로 옮기기. (땅에 서거나, 가파른 비탈을 따라 미끄러지거나, 떨어진다)
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world
	 * @param { number } distance 떨어질 거리.
	 * @param { boolean } isWalking 땅에 서 있었는지. (땅에 붙을지)
	 */
	#moveDown(world, distance, isWalking) {
		this.#isGrounded = false;
		this.#groundNormal = this.#upDirection;
		const landed = this.#slideDown(world, distance, true);
		if (landed) {
			return;
		}
		// 바로 밑(걷고 있었으면 붙는 거리 안)에 걸을 수 있는 땅이 있으면 선다. 없으면 제자리다.
		const position = this.#position;
		const snap = System.Math.max(this.#skinWidth, isWalking ? this.#groundSnapDistance : 0);
		const snapped = this.#slideDown(world, snap, false);
		if (!snapped) {
			this.#position = position;
		}
	}

	//==============================================================================
	// 걸을 수 있는 땅에 닿을 때까지 내려가기. (걸을 수 없는 자리는 겉면을 따라 미끄러진다)
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world
	 * @param { number } distance 내려갈 거리.
	 * @param { boolean } isRecorded 미끄러진 자리를 적을지.
	 * @returns { boolean } 땅에 섰으면 true.
	 */
	#slideDown(world, distance, isRecorded) {
		const up = this.#upDirection;
		let remaining = up.multiplyScalar(-distance);
		let previousNormal = null;
		for (let index = 0; index < MAXIMUM_SLIDE_COUNT; ++index) {
			const hit = this.#cast(world, remaining);
			if (hit === null) {
				this.#position = this.#position.add(remaining);
				return false;
			}
			const landed = this.#land(world, hit, remaining);
			if (landed) {
				return true;
			}
			this.#position = this.#position.add(remaining.multiplyScalar(hit.amount));
			if (isRecorded) {
				this.#recordHit(hit, remaining, CharacterCollision2D.sides);
			}
			remaining = remaining.multiplyScalar(1 - hit.amount);
			const next = remaining.subtract(hit.normal.multiplyScalar(remaining.dot(hit.normal)));
			if (previousNormal !== null && next.dot(previousNormal) < 0) {
				// 두 면이 만든 골에 끼었다.
				return false;
			}
			if (!(next.dot(up) < 0)) {
				return false;
			}
			remaining = next;
			previousNormal = hit.normal;
		}
		return false;
	}

	//==============================================================================
	// 닿은 자리가 걸을 수 있는 땅이면 서기.
	//==============================================================================
	/**
	 * @private
	 * @param { PhysicsWorld2D } world
	 * @param { MoverHit2D } hit
	 * @param { Vector2 } translation
	 * @returns { boolean }
	 */
	#land(world, hit, translation) {
		const landing = this.#position.add(translation.multiplyScalar(hit.amount));
		const normal = this.#findWalkableNormal(world, hit, landing);
		if (normal === null) {
			return false;
		}
		this.#position = landing;
		this.#isGrounded = true;
		this.#groundNormal = normal;
		this.#groundPoint = hit.point;
		this.#groundShapeId = hit.shapeId;
		this.#recordHit(hit, translation, CharacterCollision2D.below);
		return true;
	}
}
