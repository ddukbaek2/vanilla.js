//==============================================================================
// 포함 모듈 목록.
//==============================================================================
// 옮긴 원문: Box2D 3 의 셈에서 옮김, MIT, THIRD_PARTY_LICENSES.md
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector2 } from "../base/vector2.js";
import { FixedStepper } from "../misc/fixedstepper.js";
import { AABB2D } from "../base/aabb2d.js";
import { DynamicTree2D } from "../base/dynamictree2d.js";
import { PhysicsMath2D, chooseNumber, chooseUsableNumber, isUsableNumber, isUsableVector2D } from "../base/physicsmath2d.js";
import { ShapeType2D, Segment2D, Circle2D, Capsule2D, Polygon2D } from "./geometry2d.js";
import { BodyId2D, ShapeId2D, JointId2D } from "./physicsid2d.js";
import { BodyType2D, MotionLock2D, BodyDefinition2D, BodyData2D, Body2D, applyMotionLocks, updateBodyCenter } from "./body2d.js";
import { ShapeDefinition2D, ChainDefinition2D, QueryFilter2D, ShapeData2D, Shape2D, setOneWayDirection, setShapeGeometry, computeShapeMass, computeShapeExtent, computeShapeCoreRadius, moveShape, shouldFiltersCollide } from "./shape2d.js";
import { WorldShape2D, collideShapes, testPointInWorldShape } from "./narrowphase2d.js";
import { computeDistance } from "./distance2d.js";
import { QueryWork2D, BodySweep2D, rayCastShape, castShapeOnShape, isShapeOverlapped, computeShapePenetration, computeShapeImpact } from "./query2d.js";
import { StepContext2D, SolverBody2D, OneWayState2D, Contact2D, prepareContact, warmStartContact, solveContact, applyContactRestitution, integrateRotation } from "./solver2d.js";
import { makeSoftness } from "../base/softness.js";
import { JointType2D, DistanceJointDefinition2D, HingeJointDefinition2D, SliderJointDefinition2D, WeldJointDefinition2D, WheelJointDefinition2D, MotorJointDefinition2D, MouseJointDefinition2D, JointData2D, Joint2D, computeRelativeAngle, prepareJoint, setJointLimits, warmStartJoint, solveJoint } from "./joint2d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 닿음 짝 열쇠의 위쪽 배수. (작은 모양 번호 x 이 값 + 큰 모양 번호)
const CONTACT_KEY_MULTIPLIER = 4294967296;
// 한 하위 걸음에 도는 가장 큰 각도. (Box2D 의 B2_MAX_ROTATION = 0.25 파이)
const MAXIMUM_ROTATION = 0.25 * System.Math.PI;
// 잠들기 전에 가만히 있어야 하는 시간. (초, Box2D 의 B2_TIME_TO_SLEEP)
const TIME_TO_SLEEP = 0.5;
// 한 걸음의 최대 하위 걸음 수. (잘못된 값으로 멈추지 않게)
const MAXIMUM_SUB_STEP_COUNT = 256;
// 한쪽만 막는 발판이 받치는 면으로 볼 법선의 기울기. (받치는 쪽과 이루는 각의 코사인, 약 66 도)
const ONE_WAY_ALIGNMENT = 0.4;


//==============================================================================
// 월드 정의. (PhysicsWorld2D 에 넘기는 값)
// - lengthUnitsPerMeter 는 1 미터가 몇 길이 단위인지다. 화소로 쓰면 50 처럼 준다. 허용 오차(0.005 m), 앞질러 보기 거리, 뚱뚱한 상자 여유,
//   잠들 속력 같은 안쪽 길이와 아래 기본값이 이 값에 맞춰진다. (Box2D 의 b2SetLengthUnitsPerMeter 와 같은 뜻)
// - 엔진 화면은 y 가 아래로 커서 기본 중력은 (0, 10 x lengthUnitsPerMeter) 다.
//==============================================================================
/**
 * @example <caption>화소 단위 월드 정의</caption>
 * import { WorldDefinition2D } from "./vanilla.js";
 *
 * const worldDefinition = new WorldDefinition2D(50);
 * console.log(worldDefinition.gravity.y, worldDefinition.restitutionThreshold, worldDefinition.contactHertz);
 */
export class WorldDefinition2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ lengthUnitsPerMeter; // 1 미터의 길이 단위 수.
	/** @type { Vector2 } */ gravity; // 중력 가속도. (길이 단위 / 초의 제곱)
	/** @type { boolean } */ enableSleep; // 잠자기를 쓸지. (기본 참)
	/** @type { boolean } */ enableContinuous; // 빠른 몸이 정적 모양을 뚫지 않게 볼지. (기본 참)
	/** @type { number } */ contactHertz; // 닿음의 부드러움 진동수. (기본 30)
	/** @type { number } */ contactDampingRatio; // 닿음의 감쇠비. (기본 10)
	/** @type { number } */ jointHertz; // 이음매의 부드러움 진동수. (기본 60)
	/** @type { number } */ jointDampingRatio; // 이음매의 감쇠비. (기본 2)
	/** @type { number } */ restitutionThreshold; // 이 속력보다 느리게 부딪히면 튀지 않는다. (기본 1 m/s)
	/** @type { number } */ hitEventThreshold; // 이 속력보다 빠르게 부딪히면 세게 부딪힌 사건을 낸다. (기본 1 m/s)
	/** @type { number } */ maximumContactPushSpeed; // 겹침을 밀어내는 가장 큰 속력. (기본 3 m/s)
	/** @type { number } */ maximumLinearSpeed; // 몸의 가장 큰 속력. (기본 400 m/s)

	//==============================================================================
	// 생성. (Box2D 3.0 의 기본값을 lengthUnitsPerMeter 에 맞춘다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { number } lengthUnitsPerMeter 1 미터의 길이 단위 수. (기본 1, 0 보다 커야 한다)
	 */
	constructor(lengthUnitsPerMeter = 1) {
		super();
		const unitsPerMeter = lengthUnitsPerMeter > 0 && isUsableNumber(lengthUnitsPerMeter) ? lengthUnitsPerMeter : 1;
		this.lengthUnitsPerMeter = unitsPerMeter;
		this.gravity = Vector2.create(0, 10 * unitsPerMeter);
		this.enableSleep = true;
		this.enableContinuous = true;
		this.contactHertz = 30;
		this.contactDampingRatio = 10;
		this.jointHertz = 60;
		this.jointDampingRatio = 2;
		this.restitutionThreshold = 1 * unitsPerMeter;
		this.hitEventThreshold = 1 * unitsPerMeter;
		this.maximumContactPushSpeed = 3 * unitsPerMeter;
		this.maximumLinearSpeed = 400 * unitsPerMeter;
	}
}


//==============================================================================
// 닿음 사건. (닿기 시작하거나 끝난 모양 짝)
//==============================================================================
/**
 * @example <caption>닿기 시작한 짝 읽기</caption>
 * import { BodyDefinition2D, BodyType2D, Circle2D, PhysicsWorld2D, Polygon2D, ShapeDefinition2D, Vector2, WorldDefinition2D } from "./vanilla.js";
 *
 * const world = new PhysicsWorld2D(new WorldDefinition2D(1));
 * const groundId = world.createBody(new BodyDefinition2D());
 * world.createShape(groundId, new ShapeDefinition2D(), Polygon2D.makeBox(5, 0.5));
 * const ballDefinition = new BodyDefinition2D();
 * ballDefinition.type = BodyType2D.dynamic;
 * ballDefinition.position = Vector2.create(0, -1);
 * const ballId = world.createBody(ballDefinition);
 * world.createShape(ballId, new ShapeDefinition2D(), Circle2D.create(Vector2.zero(), 0.25));
 * let beginCount = 0;
 * for (let index = 0; index < 60; ++index) {
 * 	world.step(1 / 60, 4);
 * 	beginCount += world.getContactBeginEvents().length;
 * }
 * console.log(beginCount);
 */
export class ContactEvent2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId2D } */ shapeIdA; // 첫 모양.
	/** @type { ShapeId2D } */ shapeIdB; // 둘째 모양.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId2D } shapeIdA 첫 모양.
	 * @param { ShapeId2D } shapeIdB 둘째 모양.
	 */
	constructor(shapeIdA, shapeIdB) {
		super();
		this.shapeIdA = shapeIdA;
		this.shapeIdB = shapeIdB;
	}
}


//==============================================================================
// 세게 부딪힌 사건. (소리나 파편을 낼 때)
// - ShapeDefinition2D.enableHitEvents 를 켠 모양이 WorldDefinition2D.hitEventThreshold 보다 빠르게 부딪힌 걸음에 난다.
//==============================================================================
/**
 * @example <caption>맞은 속력 읽기</caption>
 * import { ContactHitEvent2D, ShapeId2D, Vector2 } from "./vanilla.js";
 *
 * const hitEvent = new ContactHitEvent2D(new ShapeId2D(0, 0), new ShapeId2D(1, 0), Vector2.zero(), Vector2.create(0, -1), 4.5, 9);
 * console.log(hitEvent.approachSpeed, hitEvent.impulse);
 */
export class ContactHitEvent2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId2D } */ shapeIdA; // 첫 모양.
	/** @type { ShapeId2D } */ shapeIdB; // 둘째 모양.
	/** @type { Vector2 } */ point; // 부딪힌 자리. (월드, 접점들의 가운데)
	/** @type { Vector2 } */ normal; // 첫 모양에서 둘째 모양으로 가는 법선.
	/** @type { number } */ approachSpeed; // 다가오던 속력.
	/** @type { number } */ impulse; // 그 걸음의 법선 충격.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId2D } shapeIdA 첫 모양.
	 * @param { ShapeId2D } shapeIdB 둘째 모양.
	 * @param { Vector2 } point 부딪힌 자리.
	 * @param { Vector2 } normal 법선.
	 * @param { number } approachSpeed 다가오던 속력.
	 * @param { number } impulse 법선 충격.
	 */
	constructor(shapeIdA, shapeIdB, point, normal, approachSpeed, impulse) {
		super();
		this.shapeIdA = shapeIdA;
		this.shapeIdB = shapeIdB;
		this.point = point;
		this.normal = normal;
		this.approachSpeed = approachSpeed;
		this.impulse = impulse;
	}
}


//==============================================================================
// 센서 사건. (센서에 들어오거나 나간 모양)
//==============================================================================
/**
 * @example <caption>센서 사건 만들기</caption>
 * import { SensorEvent2D, ShapeId2D } from "./vanilla.js";
 *
 * const sensorEvent = new SensorEvent2D(new ShapeId2D(0, 0), new ShapeId2D(1, 0));
 * console.log(sensorEvent.sensorShapeId.getIndex(), sensorEvent.visitorShapeId.getIndex());
 */
export class SensorEvent2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId2D } */ sensorShapeId; // 센서 모양.
	/** @type { ShapeId2D } */ visitorShapeId; // 들어오거나 나간 모양.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId2D } sensorShapeId 센서 모양.
	 * @param { ShapeId2D } visitorShapeId 들어오거나 나간 모양.
	 */
	constructor(sensorShapeId, visitorShapeId) {
		super();
		this.sensorShapeId = sensorShapeId;
		this.visitorShapeId = visitorShapeId;
	}
}


//==============================================================================
// 광선 결과.
//==============================================================================
/**
 * @example <caption>광선 결과 만들기</caption>
 * import { RayResult2D, ShapeId2D, Vector2 } from "./vanilla.js";
 *
 * const rayResult = new RayResult2D(new ShapeId2D(0, 0), Vector2.create(1, 2), Vector2.create(0, -1), 0.5);
 * console.log(rayResult.point.x, rayResult.normal.y, rayResult.fraction);
 */
export class RayResult2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId2D } */ shapeId; // 맞은 모양.
	/** @type { Vector2 } */ point; // 맞은 점. (월드)
	/** @type { Vector2 } */ normal; // 맞은 겉면의 바깥쪽 법선.
	/** @type { number } */ fraction; // 광선 위 몫. (0 이면 시작점, 1 이면 끝점)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId2D } shapeId 맞은 모양.
	 * @param { Vector2 } point 맞은 점.
	 * @param { Vector2 } normal 법선.
	 * @param { number } fraction 광선 위 몫.
	 */
	constructor(shapeId, point, normal, fraction) {
		super();
		this.shapeId = shapeId;
		this.point = point;
		this.normal = normal;
		this.fraction = fraction;
	}
}


//==============================================================================
// 모양 쓸기 결과.
// - 처음부터 겹쳐 있었으면 fraction 이 0 이고 법선은 옮기는 방향의 반대다.
//==============================================================================
/**
 * @example <caption>쓸기 결과 만들기</caption>
 * import { ShapeCastResult2D, ShapeId2D, Vector2 } from "./vanilla.js";
 *
 * const castResult = new ShapeCastResult2D(new ShapeId2D(0, 0), Vector2.create(1, 2), Vector2.create(0, -1), 0.25);
 * console.log(castResult.fraction);
 */
export class ShapeCastResult2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId2D } */ shapeId; // 맞은 모양.
	/** @type { Vector2 } */ point; // 맞닿은 점. (맞은 모양 위, 월드)
	/** @type { Vector2 } */ normal; // 맞은 겉면의 바깥쪽 법선.
	/** @type { number } */ fraction; // 옮긴 거리의 몫. (이 몫만큼 옮기면 맞닿는다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId2D } shapeId 맞은 모양.
	 * @param { Vector2 } point 맞닿은 점.
	 * @param { Vector2 } normal 법선.
	 * @param { number } fraction 옮긴 거리의 몫.
	 */
	constructor(shapeId, point, normal, fraction) {
		super();
		this.shapeId = shapeId;
		this.point = point;
		this.normal = normal;
		this.fraction = fraction;
	}
}


//==============================================================================
// 가장 가까운 점 결과.
//==============================================================================
/**
 * @example <caption>가장 가까운 점 결과 만들기</caption>
 * import { ClosestPointResult2D, ShapeId2D, Vector2 } from "./vanilla.js";
 *
 * const closestResult = new ClosestPointResult2D(new ShapeId2D(0, 0), Vector2.create(1, 0), 2);
 * console.log(closestResult.point.x, closestResult.distance);
 */
export class ClosestPointResult2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId2D } */ shapeId; // 가장 가까운 모양.
	/** @type { Vector2 } */ point; // 그 모양에서 가장 가까운 점. (월드, 물은 점이 속에 들었으면 그 점)
	/** @type { number } */ distance; // 물은 점까지의 거리. (속에 들었으면 0)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId2D } shapeId 가장 가까운 모양.
	 * @param { Vector2 } point 가장 가까운 점.
	 * @param { number } distance 거리.
	 */
	constructor(shapeId, point, distance) {
		super();
		this.shapeId = shapeId;
		this.point = point;
		this.distance = distance;
	}
}


//==============================================================================
// 걸어 다니는 모양이 막힌 자리 하나. (안에서 쓴다, 캐릭터 컨트롤러)
//==============================================================================
export class MoverHit2D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { ShapeId2D } shapeId 모양 아이디.
	 * @param { number } amount 쓸기면 몫, 겹침이면 깊이.
	 * @param { Vector2 } point 모양 위의 점.
	 * @param { Vector2 } normal 모양의 바깥 방향.
	 */
	constructor(shapeId, amount, point, normal) {
		super();
		this.shapeId = shapeId;
		this.amount = amount;
		this.point = point;
		this.normal = normal;
	}
}


//==============================================================================
// 월드 상태. (안에서 쓴다)
//==============================================================================
class WorldState2D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.lengthUnitsPerMeter = 1;
		this.gravityX = 0;
		this.gravityY = 0;
		this.enableSleep = true;
		this.enableContinuous = true;
		this.contactHertz = 30;
		this.contactDampingRatio = 10;
		this.jointHertz = 60;
		this.jointDampingRatio = 2;
		this.restitutionThreshold = 1;
		this.hitEventThreshold = 1;
		this.maximumContactPushSpeed = 3;
		this.maximumLinearSpeed = 400;
		this.linearSlop = 0.005;
		this.speculativeDistance = 0.02;
		this.aabbMargin = 0.05;
		this.sleepThreshold = 0.05;
		this.bodyDataList = [];
		this.bodyList = [];
		this.bodyGenerationList = [];
		this.bodyFreeList = [];
		this.shapeDataList = [];
		this.shapeList = [];
		this.shapeGenerationList = [];
		this.shapeFreeList = [];
		this.jointDataList = [];
		this.jointList = [];
		this.jointGenerationList = [];
		this.jointFreeList = [];
		this.contactList = [];
		this.contactFreeList = [];
		this.contactTable = new System.Map();
		this.tree = new DynamicTree2D();
		this.moveBuffer = [];
		this.shapeMovedList = [];
		this.solverBodyList = [];
		this.solverBodyCount = 0;
		this.activeContactList = [];
		this.activeJointList = [];
		this.fastBodyList = [];
		this.context = new StepContext2D();
		this.queryWork = new QueryWork2D();
		this.queryPoint = new WorldShape2D();
		this.sweep = new BodySweep2D();
		this.contactBeginEventList = [];
		this.contactEndEventList = [];
		this.contactHitEventList = [];
		this.sensorBeginEventList = [];
		this.sensorEndEventList = [];
		this.pendingContactEndEventList = [];
		this.pendingSensorEndEventList = [];
		this.fixedStepper = new FixedStepper(1 / 60, 5);
		this.subStepCount = 4;
		this.interpolationAlpha = 1;
		this.lastTimeStep = 0;
	}
}


//==============================================================================
// 2D 물리 월드.
// - 강체(정적, 운동학, 동적), 모양(원, 캡슐, 선분, 볼록 다각형, 사슬), 이음매(거리, 경첩, 미닫이, 고정, 바퀴, 모터, 마우스)를 들고 걸음을 돌린다.
//   기능은 Box2D 3(Erin Catto)와 유니티 2D 물리(Rigidbody2D, Collider2D)를 기준으로 했다.
// - 넓은 단계는 동적 AABB 나무(DynamicTree2D), 좁은 단계는 분리축과 변 자르기, 풀이기는 부드러운 걸음(하위 걸음, 웜 스타트, 부드러운 구속, 이완, 반발),
//   붙어 있는 몸끼리 섬으로 묶어 가만히 있으면 섬째 재운다.
// - 결정론: 셈은 모두 f64 이고 삼각 함수는 직접 짰다. 같은 차례로 만들고 같은 step 을 부르면 러스트 vanilla-engine 의 같은 월드와 결과가 비트까지 같다.
// - step(timeStep, subStepCount) 는 그 시간만큼 한 걸음, advance(timeDelta) 는 고정 걸음(FixedStepper)으로 쌓아 돌리고 그리기 보간 몫을 돌려준다.
// - 사건(닿음 시작과 끝, 센서 들어옴과 나감)은 step 마다 새로 모이고 다음 step 까지 읽을 수 있다.
// - 좌표는 엔진 2D 화면과 같다. x 는 오른쪽, y 는 아래로 크고, 각도는 라디안이며 양수가 화면에서 시계 방향이다. (3D 물리는 y 가 위다)
//   길이 단위는 WorldDefinition2D.lengthUnitsPerMeter 로 정한다. 화소로 쓰면 1 미터를 몇 화소로 볼지 준다. (50 ~ 100 이 흔하다)
// - 빠른 몸은 지나온 길을 되짚어 정적 모양을 뚫지 않게 하고, BodyDefinition2D.isBullet 이면 움직이는 몸도 뚫지 않는다.
// - 아직 없는 것: 몸 종류 바꾸기, 여러 스레드.
//==============================================================================
/**
 * @example <caption>상자를 떨어뜨려 땅에 쌓기</caption>
 * import { BodyDefinition2D, BodyType2D, PhysicsWorld2D, Polygon2D, Segment2D, ShapeDefinition2D, Vector2, WorldDefinition2D } from "./vanilla.js";
 *
 * const world = new PhysicsWorld2D(new WorldDefinition2D(1));
 * const groundId = world.createBody(new BodyDefinition2D());
 * world.createShape(groundId, new ShapeDefinition2D(), Segment2D.create(Vector2.create(-10, 0), Vector2.create(10, 0)));
 * const boxIdList = [];
 * for (let index = 0; index < 3; ++index) {
 * 	const bodyDefinition = new BodyDefinition2D();
 * 	bodyDefinition.type = BodyType2D.dynamic;
 * 	bodyDefinition.position = Vector2.create(0, -0.5 - index * 1.1);
 * 	const bodyId = world.createBody(bodyDefinition);
 * 	world.createShape(bodyId, new ShapeDefinition2D(), Polygon2D.makeBox(0.5, 0.5));
 * 	boxIdList.push(bodyId);
 * }
 * for (let index = 0; index < 180; ++index) {
 * 	world.step(1 / 60, 4);
 * }
 * const topBody = world.getBody(boxIdList[2]);
 * console.log(topBody.getPosition().y.toFixed(2), topBody.isAwake());
 */
export class PhysicsWorld2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WorldState2D } */ #state;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WorldDefinition2D } worldDefinition 월드 정의. (없으면 기본값)
	 */
	constructor(worldDefinition = new WorldDefinition2D()) {
		super();
		const state = new WorldState2D();
		this.#state = state;
		const unitsPerMeter = worldDefinition.lengthUnitsPerMeter > 0 && isUsableNumber(worldDefinition.lengthUnitsPerMeter) ? worldDefinition.lengthUnitsPerMeter : 1;
		const fallback = new WorldDefinition2D(unitsPerMeter);
		const gravity = isUsableVector2D(worldDefinition.gravity) ? worldDefinition.gravity : fallback.gravity;
		state.lengthUnitsPerMeter = unitsPerMeter;
		state.gravityX = gravity.x;
		state.gravityY = gravity.y;
		state.enableSleep = worldDefinition.enableSleep;
		state.enableContinuous = worldDefinition.enableContinuous;
		state.contactHertz = System.Math.max(0, chooseUsableNumber(worldDefinition.contactHertz, fallback.contactHertz));
		state.contactDampingRatio = System.Math.max(0, chooseUsableNumber(worldDefinition.contactDampingRatio, fallback.contactDampingRatio));
		state.jointHertz = System.Math.max(0, chooseUsableNumber(worldDefinition.jointHertz, fallback.jointHertz));
		state.jointDampingRatio = System.Math.max(0, chooseUsableNumber(worldDefinition.jointDampingRatio, fallback.jointDampingRatio));
		state.restitutionThreshold = System.Math.max(0, chooseNumber(worldDefinition.restitutionThreshold, fallback.restitutionThreshold));
		state.hitEventThreshold = System.Math.max(0, chooseNumber(worldDefinition.hitEventThreshold, fallback.hitEventThreshold));
		state.maximumContactPushSpeed = System.Math.max(0, chooseNumber(worldDefinition.maximumContactPushSpeed, fallback.maximumContactPushSpeed));
		state.maximumLinearSpeed = System.Math.max(0, chooseNumber(worldDefinition.maximumLinearSpeed, fallback.maximumLinearSpeed));
		state.linearSlop = 0.005 * unitsPerMeter;
		state.speculativeDistance = 4 * state.linearSlop;
		state.aabbMargin = 0.05 * unitsPerMeter;
		state.sleepThreshold = 0.05 * unitsPerMeter;
	}

	//==============================================================================
	// 월드 상태 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { WorldState2D }
	 */
	getState() {
		return this.#state;
	}

	//==============================================================================
	// 1 미터의 길이 단위 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 1 미터의 길이 단위 수.
	 */
	getLengthUnitsPerMeter() {
		const state = this.getState();
		return state.lengthUnitsPerMeter;
	}

	//==============================================================================
	// 중력 설정. (잠든 몸은 깨우지 않는다)
	//==============================================================================
	/**
	 * @param { Vector2 } gravity 중력 가속도.
	 */
	setGravity(gravity) {
		if (!isUsableVector2D(gravity)) {
			return;
		}
		const state = this.getState();
		state.gravityX = gravity.x;
		state.gravityY = gravity.y;
	}

	//==============================================================================
	// 중력 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 중력 가속도.
	 */
	getGravity() {
		const state = this.getState();
		return Vector2.create(state.gravityX, state.gravityY);
	}

	//==============================================================================
	// 잠자기를 쓸지 설정. (끄면 모든 몸을 깨운다)
	//==============================================================================
	/**
	 * @param { boolean } enableSleep 잠자기를 쓸지.
	 */
	setSleepEnabled(enableSleep) {
		const state = this.getState();
		state.enableSleep = enableSleep;
		if (!enableSleep) {
			for (const bodyData of state.bodyDataList) {
				if (bodyData !== null && bodyData.type !== BodyType2D.static) {
					bodyData.isAwake = true;
					bodyData.sleepTime = 0;
				}
			}
		}
	}

	//==============================================================================
	// 잠자기를 쓰는지.
	//==============================================================================
	/**
	 * @returns { boolean } 잠자기를 쓰면 참.
	 */
	isSleepEnabled() {
		const state = this.getState();
		return state.enableSleep;
	}

	//==============================================================================
	// 빠른 몸이 정적 모양을 뚫지 않게 볼지 설정. (연속 충돌)
	//==============================================================================
	/**
	 * @param { boolean } enableContinuous 볼지.
	 */
	setContinuousEnabled(enableContinuous) {
		const state = this.getState();
		state.enableContinuous = enableContinuous;
	}

	//==============================================================================
	// 연속 충돌을 쓰는지.
	//==============================================================================
	/**
	 * @returns { boolean } 쓰면 참.
	 */
	isContinuousEnabled() {
		const state = this.getState();
		return state.enableContinuous;
	}

	//==============================================================================
	// 넓은 단계 나무 반환. (살펴보기용, 바꾸지 않는다)
	//==============================================================================
	/**
	 * @returns { DynamicTree2D } 모양의 뚱뚱한 상자를 든 나무.
	 */
	getBroadPhaseTree() {
		const state = this.getState();
		return state.tree;
	}

	//==============================================================================
	// 몸 만들기.
	//==============================================================================
	/**
	 * @param { BodyDefinition2D } bodyDefinition 몸 정의.
	 * @returns { BodyId2D } 새 몸의 아이디.
	 */
	createBody(bodyDefinition) {
		const state = this.getState();
		let index = state.bodyDataList.length;
		if (state.bodyFreeList.length > 0) {
			index = state.bodyFreeList.pop();
		}
		else {
			state.bodyDataList.push(null);
			state.bodyList.push(null);
			state.bodyGenerationList.push(0);
		}
		const generation = state.bodyGenerationList[index];
		const data = new BodyData2D();
		data.id = new BodyId2D(index, generation);
		data.type = bodyDefinition.type;
		const position = isUsableVector2D(bodyDefinition.position) ? bodyDefinition.position : Vector2.zero();
		const rotation = PhysicsMath2D.computeRotation(chooseUsableNumber(bodyDefinition.angle, 0));
		data.positionX = position.x;
		data.positionY = position.y;
		data.rotationCosine = rotation.cosine;
		data.rotationSine = rotation.sine;
		savePreviousTransform(data);
		updateBodyCenter(data);
		data.motionLocks = bodyDefinition.motionLocks & 7;
		if (data.type !== BodyType2D.static) {
			const linearVelocity = isUsableVector2D(bodyDefinition.linearVelocity) ? bodyDefinition.linearVelocity : Vector2.zero();
			data.linearVelocityX = linearVelocity.x;
			data.linearVelocityY = linearVelocity.y;
			data.angularVelocity = chooseUsableNumber(bodyDefinition.angularVelocity, 0);
			applyMotionLocks(data);
		}
		data.linearDamping = System.Math.max(0, chooseNumber(bodyDefinition.linearDamping, 0));
		data.angularDamping = System.Math.max(0, chooseNumber(bodyDefinition.angularDamping, 0));
		data.gravityScale = chooseUsableNumber(bodyDefinition.gravityScale, 1);
		data.enableSleep = bodyDefinition.enableSleep;
		data.isAwake = data.type !== BodyType2D.static && bodyDefinition.isAwake;
		data.isBullet = bodyDefinition.isBullet;
		data.userData = bodyDefinition.userData;
		state.bodyDataList[index] = data;
		state.bodyList[index] = new Body2D(data);
		this.updateBodyMass(index);
		return data.id;
	}

	//==============================================================================
	// 몸 없애기. (붙은 이음매와 모양도 없앤다)
	//==============================================================================
	/**
	 * @param { BodyId2D } bodyId 없앨 몸.
	 */
	destroyBody(bodyId) {
		const state = this.getState();
		const index = this.resolveBodyIndex(bodyId);
		if (index < 0) {
			return;
		}
		const data = state.bodyDataList[index];
		const jointIndexList = data.jointIndexList.slice();
		for (const jointIndex of jointIndexList) {
			this.destroyJoint(state.jointDataList[jointIndex].id);
		}
		const shapeIdList = data.shapeIdList.slice();
		for (const shapeId of shapeIdList) {
			this.destroyShapeInternal(shapeId, false);
		}
		state.bodyDataList[index] = null;
		state.bodyList[index] = null;
		state.bodyGenerationList[index] += 1;
		state.bodyFreeList.push(index);
	}

	//==============================================================================
	// 몸 종류 바꾸기. (부서져 떨어지는 문, 손에 들었다 놓는 물건, 멈춰 세운 상자)
	//==============================================================================
	/**
	 * 만든 뒤에 몸의 종류를 바꾼다. 모양, 이음매, 아이디, 자리는 그대로다.
	 * - 질량을 바로 다시 셈하고, 닿아 있거나 이음매로 이은 몸을 깨운다.
	 * - 정적 몸이 되면 속도와 힘이 0 이 된다. 다른 종류가 되면 깨어나고, 움직이던 속도를 이어 간다.
	 * - 새 종류로는 부딪히지 않는 짝의 닿음은 끝난다. (끝 사건을 낸다)
	 * @param { BodyId2D } bodyId 몸 아이디.
	 * @param { number } type BodyType2D 값.
	 * @returns { boolean } 그 종류가 되었으면 참. (이미 그 종류여도 참, 몸이 없거나 될 수 없는 종류면 거짓)
	 * @example
	 * import { BodyDefinition2D, BodyType2D, Polygon2D, PhysicsWorld2D, ShapeDefinition2D, WorldDefinition2D } from "./vanilla.js";
	 *
	 * const world = new PhysicsWorld2D(new WorldDefinition2D());
	 * const crateId = world.createBody(new BodyDefinition2D());
	 * world.createShape(crateId, new ShapeDefinition2D(), Polygon2D.makeBox(0.5, 0.5));
	 * world.advance(0.5);
	 * console.log(world.getBody(crateId).getPosition().y); // 0
	 * world.setBodyType(crateId, BodyType2D.dynamic);
	 * world.advance(0.5);
	 * console.log(world.getBody(crateId).getPosition().y !== 0); // true
	 */
	setBodyType(bodyId, type) {
		const state = this.getState();
		const index = this.resolveBodyIndex(bodyId);
		if (index < 0 || (type !== BodyType2D.static && type !== BodyType2D.kinematic && type !== BodyType2D.dynamic)) {
			return false;
		}
		const data = state.bodyDataList[index];
		if (data.type === type) {
			return true;
		}
		// 기대거나 디디던 몸은 잠들어 있어도 다시 셈해야 한다.
		for (const contact of state.contactList) {
			if (contact.isAlive && contact.isTouching && !contact.isSensor && (contact.bodyIndexA === index || contact.bodyIndexB === index)) {
				this.wakeBodyIndex(contact.bodyIndexA);
				this.wakeBodyIndex(contact.bodyIndexB);
			}
		}
		for (const jointIndex of data.jointIndexList) {
			const jointData = state.jointDataList[jointIndex];
			this.wakeBodyIndex(jointData.bodyIndexA);
			this.wakeBodyIndex(jointData.bodyIndexB);
		}
		data.type = type;
		data.isAwake = type !== BodyType2D.static;
		data.sleepTime = 0;
		if (type === BodyType2D.static) {
			data.linearVelocityX = 0;
			data.linearVelocityY = 0;
			data.angularVelocity = 0;
		}
		if (type !== BodyType2D.dynamic) {
			data.forceX = 0;
			data.forceY = 0;
			data.torque = 0;
		}
		const [oldCenterX, oldCenterY] = [data.centerX, data.centerY];
		this.updateBodyMass(index);
		if (type !== BodyType2D.dynamic) {
			// 질량 중심이 원점으로 돌아왔으니 원점의 속도가 그대로이게 고친다. (동적 몸은 updateBodyMass 가 고친다)
			data.linearVelocityX += -data.angularVelocity * (data.centerY - oldCenterY);
			data.linearVelocityY += data.angularVelocity * (data.centerX - oldCenterX);
		}
		applyMotionLocks(data);
		for (let contactIndex = 0; contactIndex < state.contactList.length; ++contactIndex) {
			const contact = state.contactList[contactIndex];
			if (contact.isAlive && (contact.bodyIndexA === index || contact.bodyIndexB === index) && !this.shouldShapesCollide(contact.shapeIndexA, contact.shapeIndexB)) {
				this.destroyContact(contactIndex);
			}
		}
		// 상자의 여유가 종류마다 다르고, 새로 부딪히게 된 짝을 찾아야 한다.
		for (const shapeId of data.shapeIdList) {
			this.synchronizeProxy(shapeId.getIndex(), true);
		}
		return true;
	}

	//==============================================================================
	// 몸 아이디의 칸 번호. (없거나 세대가 다르면 -1, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { BodyId2D } bodyId
	 * @returns { number }
	 */
	resolveBodyIndex(bodyId) {
		const state = this.getState();
		if (!(bodyId instanceof BodyId2D)) {
			return -1;
		}
		const index = bodyId.getIndex();
		const generation = bodyId.getGeneration();
		if (index < 0 || index >= state.bodyDataList.length || state.bodyDataList[index] === null || state.bodyGenerationList[index] !== generation) {
			return -1;
		}
		return index;
	}

	//==============================================================================
	// 몸 반환.
	//==============================================================================
	/**
	 * @param { BodyId2D } bodyId 몸 아이디.
	 * @returns { Body2D | null } 몸. (없으면 null)
	 */
	getBody(bodyId) {
		const state = this.getState();
		const index = this.resolveBodyIndex(bodyId);
		if (index < 0) {
			return null;
		}
		return state.bodyList[index];
	}

	//==============================================================================
	// 살아 있는 몸 아이디 목록. (칸 차례)
	//==============================================================================
	/**
	 * @returns { BodyId2D[] } 몸 아이디 목록.
	 */
	getBodyIds() {
		const state = this.getState();
		const bodyIdList = [];
		for (const data of state.bodyDataList) {
			if (data !== null) {
				bodyIdList.push(data.id);
			}
		}
		return bodyIdList;
	}

	//==============================================================================
	// 몸의 질량, 질량 중심, 회전 관성 다시 셈. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } bodyIndex
	 */
	updateBodyMass(bodyIndex) {
		const state = this.getState();
		const data = state.bodyDataList[bodyIndex];
		data.isMassDirty = false;
		data.mass = 0;
		data.inverseMass = 0;
		data.rotationalInertia = 0;
		data.inverseInertia = 0;
		data.maximumExtent = 0;
		data.coreRadius = System.Number.MAX_VALUE;
		const oldCenterX = data.centerX;
		const oldCenterY = data.centerY;
		data.localCenterX = 0;
		data.localCenterY = 0;
		if (data.type !== BodyType2D.dynamic) {
			updateBodyCenter(data);
			for (const shapeId of data.shapeIdList) {
				const shapeData = state.shapeDataList[shapeId.getIndex()];
				data.maximumExtent = System.Math.max(data.maximumExtent, computeShapeExtent(shapeData, 0, 0));
			}
			return;
		}
		let mass = 0;
		let localCenterX = 0;
		let localCenterY = 0;
		let rotationalInertia = 0;
		for (const shapeId of data.shapeIdList) {
			const shapeData = state.shapeDataList[shapeId.getIndex()];
			if (shapeData.density === 0) {
				continue;
			}
			const massData = computeShapeMass(shapeData);
			mass += massData[0];
			localCenterX += massData[0] * massData[1];
			localCenterY += massData[0] * massData[2];
			rotationalInertia += massData[3] + massData[0] * (massData[1] * massData[1] + massData[2] * massData[2]);
		}
		if (mass > 0) {
			data.mass = mass;
			data.inverseMass = 1 / mass;
			localCenterX = localCenterX * data.inverseMass;
			localCenterY = localCenterY * data.inverseMass;
		}
		else {
			// 질량이 없는 동적 몸은 1 로 둔다. (떨어지기는 하되 돌지 않는다)
			data.mass = 1;
			data.inverseMass = 1;
			rotationalInertia = 0;
		}
		if (rotationalInertia > 0 && (data.motionLocks & MotionLock2D.rotation) === 0) {
			data.rotationalInertia = rotationalInertia - data.mass * (localCenterX * localCenterX + localCenterY * localCenterY);
			data.inverseInertia = data.rotationalInertia > 0 ? 1 / data.rotationalInertia : 0;
		}
		data.localCenterX = localCenterX;
		data.localCenterY = localCenterY;
		updateBodyCenter(data);
		// 질량 중심이 옮겨졌으면 원점의 속도가 그대로이게 질량 중심 속도를 고친다.
		data.linearVelocityX += -data.angularVelocity * (data.centerY - oldCenterY);
		data.linearVelocityY += data.angularVelocity * (data.centerX - oldCenterX);
		applyMotionLocks(data);
		for (const shapeId of data.shapeIdList) {
			const shapeData = state.shapeDataList[shapeId.getIndex()];
			data.maximumExtent = System.Math.max(data.maximumExtent, computeShapeExtent(shapeData, localCenterX, localCenterY));
			if (!shapeData.isSensor) {
				data.coreRadius = System.Math.min(data.coreRadius, computeShapeCoreRadius(shapeData));
			}
		}
	}

	//==============================================================================
	// 모양 만들기.
	//==============================================================================
	/**
	 * @param { BodyId2D } bodyId 붙일 몸.
	 * @param { ShapeDefinition2D } shapeDefinition 모양 정의.
	 * @param { Circle2D | Capsule2D | Segment2D | Polygon2D } geometry 모양. (몸 기준)
	 * @returns { ShapeId2D | null } 새 모양 아이디. (몸이 없거나 모양이 잘못되면 null)
	 */
	createShape(bodyId, shapeDefinition, geometry) {
		return this.createShapeInternal(bodyId, shapeDefinition, geometry, null);
	}

	//==============================================================================
	// 모양 만들기. (link 는 사슬의 선분이면 이웃한 점과 막는 쪽, 아니면 null, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { BodyId2D } bodyId 붙일 몸.
	 * @param { ShapeDefinition2D } shapeDefinition 모양 정의.
	 * @param { Circle2D | Capsule2D | Segment2D | Polygon2D } geometry 기하.
	 * @param { object | null } link { isOneSided, previous, next } (previous 와 next 는 Vector2 나 null)
	 * @returns { ShapeId2D | null }
	 */
	createShapeInternal(bodyId, shapeDefinition, geometry, link) {
		const state = this.getState();
		const bodyIndex = this.resolveBodyIndex(bodyId);
		if (bodyIndex < 0) {
			return null;
		}
		const data = new ShapeData2D();
		const isValid = setShapeGeometry(data, geometry);
		if (!isValid) {
			return null;
		}
		let index = state.shapeDataList.length;
		if (state.shapeFreeList.length > 0) {
			index = state.shapeFreeList.pop();
		}
		else {
			state.shapeDataList.push(null);
			state.shapeList.push(null);
			state.shapeGenerationList.push(0);
			state.shapeMovedList.push(false);
		}
		const generation = state.shapeGenerationList[index];
		const bodyData = state.bodyDataList[bodyIndex];
		data.id = new ShapeId2D(index, generation);
		data.bodyIndex = bodyIndex;
		data.density = System.Math.max(0, chooseUsableNumber(shapeDefinition.density, 1));
		data.friction = System.Math.max(0, chooseUsableNumber(shapeDefinition.friction, 0.6));
		data.restitution = System.Math.max(0, chooseUsableNumber(shapeDefinition.restitution, 0));
		data.rollingResistance = System.Math.max(0, chooseUsableNumber(shapeDefinition.rollingResistance, 0));
		data.surfaceSpeed = chooseUsableNumber(shapeDefinition.surfaceSpeed, 0);
		data.isOneWay = shapeDefinition.isOneWay;
		setOneWayDirection(data, shapeDefinition.oneWayDirection);
		if (link !== null) {
			data.isChain = true;
			data.isOneSided = link.isOneSided;
			if (link.previous !== null) {
				data.hasPrevious = true;
				data.previousX = link.previous.x;
				data.previousY = link.previous.y;
			}
			if (link.next !== null) {
				data.hasNext = true;
				data.nextX = link.next.x;
				data.nextY = link.next.y;
			}
		}
		data.categoryBits = shapeDefinition.filter.categoryBits >>> 0;
		data.maskBits = shapeDefinition.filter.maskBits >>> 0;
		data.groupIndex = shapeDefinition.filter.groupIndex;
		data.isSensor = shapeDefinition.isSensor;
		data.enableSensorEvents = shapeDefinition.enableSensorEvents;
		data.enableContactEvents = shapeDefinition.enableContactEvents;
		data.enableHitEvents = shapeDefinition.enableHitEvents;
		data.userData = shapeDefinition.userData;
		state.shapeDataList[index] = data;
		state.shapeList[index] = new Shape2D(data, bodyData.id);
		bodyData.shapeIdList.push(data.id);

		moveShape(data, bodyData.positionX, bodyData.positionY, bodyData.rotationCosine, bodyData.rotationSine);
		const margin = bodyData.type === BodyType2D.static ? 0 : state.aabbMargin;
		data.fatAabb.set(data.aabb.minX - margin, data.aabb.minY - margin, data.aabb.maxX + margin, data.aabb.maxY + margin);
		data.proxyId = state.tree.createProxy(data.fatAabb, 0xffffffff, index);
		state.shapeMovedList[index] = false;
		this.pushMovedShape(index);
		this.updateBodyMass(bodyIndex);
		return data.id;
	}

	//==============================================================================
	// 사슬 만들기. (이은 선분 모양들, 선분마다 모양 아이디)
	//==============================================================================
	/**
	 * @param { BodyId2D } bodyId 붙일 몸.
	 * @param { ChainDefinition2D } chainDefinition 사슬 정의.
	 * @returns { ShapeId2D[] } 선분 모양 아이디 목록. (몸이 없거나 점이 2 개보다 적으면 빈 목록)
	 */
	createChain(bodyId, chainDefinition) {
		const shapeIdList = [];
		// 겹친 점은 하나로 본다. (길이가 없는 선분을 만들지 않게)
		const points = [];
		for (const point of chainDefinition.points) {
			if (!isUsableVector2D(point)) {
				return shapeIdList;
			}
			const isRepeated = points.length > 0 && isSamePoint(points[points.length - 1], point);
			if (!isRepeated) {
				points.push(point);
			}
		}
		if (chainDefinition.isLoop && points.length > 1 && isSamePoint(points[0], points[points.length - 1])) {
			points.pop();
		}
		const pointCount = points.length;
		if (pointCount < 2) {
			return shapeIdList;
		}
		const shapeDefinition = new ShapeDefinition2D();
		shapeDefinition.density = 0;
		shapeDefinition.friction = chainDefinition.friction;
		shapeDefinition.restitution = chainDefinition.restitution;
		shapeDefinition.rollingResistance = chainDefinition.rollingResistance;
		shapeDefinition.surfaceSpeed = chainDefinition.surfaceSpeed;
		shapeDefinition.filter = chainDefinition.filter.clone();
		shapeDefinition.userData = chainDefinition.userData;
		const isLoop = chainDefinition.isLoop && pointCount > 2;
		const segmentCount = isLoop ? pointCount : pointCount - 1;
		for (let index = 0; index < segmentCount; ++index) {
			const segment = Segment2D.create(points[index], points[(index + 1) % pointCount]);
			const link = { isOneSided: chainDefinition.isOneSided, previous: null, next: null };
			if (isLoop || index > 0) {
				link.previous = points[(index + pointCount - 1) % pointCount];
			}
			if (isLoop || index + 2 < pointCount) {
				link.next = points[(index + 2) % pointCount];
			}
			const shapeId = this.createShapeInternal(bodyId, shapeDefinition, segment, link);
			if (shapeId !== null) {
				shapeIdList.push(shapeId);
			}
		}
		return shapeIdList;
	}

	//==============================================================================
	// 모양 없애기. (닿음을 지우고 몸의 질량을 다시 셈한다)
	//==============================================================================
	/**
	 * @param { ShapeId2D } shapeId 없앨 모양.
	 */
	destroyShape(shapeId) {
		this.destroyShapeInternal(shapeId, true);
	}

	//==============================================================================
	// 모양 없애기. (updateMass 가 거짓이면 질량을 다시 셈하지 않는다, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeId2D } shapeId
	 * @param { boolean } updateMass
	 */
	destroyShapeInternal(shapeId, updateMass) {
		const state = this.getState();
		const index = this.resolveShapeIndex(shapeId);
		if (index < 0) {
			return;
		}
		const data = state.shapeDataList[index];
		for (let contactIndex = 0; contactIndex < state.contactList.length; ++contactIndex) {
			const contact = state.contactList[contactIndex];
			if (contact.isAlive && (contact.shapeIndexA === index || contact.shapeIndexB === index)) {
				this.wakeBodyIndex(contact.bodyIndexA);
				this.wakeBodyIndex(contact.bodyIndexB);
				this.destroyContact(contactIndex);
			}
		}
		state.tree.destroyProxy(data.proxyId);
		const bodyData = state.bodyDataList[data.bodyIndex];
		const listIndex = bodyData.shapeIdList.indexOf(data.id);
		if (listIndex >= 0) {
			bodyData.shapeIdList.splice(listIndex, 1);
		}
		state.shapeDataList[index] = null;
		state.shapeList[index] = null;
		state.shapeGenerationList[index] += 1;
		state.shapeMovedList[index] = false;
		state.shapeFreeList.push(index);
		if (updateMass) {
			this.updateBodyMass(data.bodyIndex);
		}
	}

	//==============================================================================
	// 모양 아이디의 칸 번호. (없거나 세대가 다르면 -1, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeId2D } shapeId
	 * @returns { number }
	 */
	resolveShapeIndex(shapeId) {
		const state = this.getState();
		if (!(shapeId instanceof ShapeId2D)) {
			return -1;
		}
		const index = shapeId.getIndex();
		const generation = shapeId.getGeneration();
		if (index < 0 || index >= state.shapeDataList.length || state.shapeDataList[index] === null || state.shapeGenerationList[index] !== generation) {
			return -1;
		}
		return index;
	}

	//==============================================================================
	// 모양 반환.
	//==============================================================================
	/**
	 * @param { ShapeId2D } shapeId 모양 아이디.
	 * @returns { Shape2D | null } 모양. (없으면 null)
	 */
	getShape(shapeId) {
		const state = this.getState();
		const index = this.resolveShapeIndex(shapeId);
		if (index < 0) {
			return null;
		}
		return state.shapeList[index];
	}

	//==============================================================================
	// 옮겨진 모양을 짝 찾기 목록에 넣기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } shapeIndex
	 */
	pushMovedShape(shapeIndex) {
		const state = this.getState();
		if (state.shapeMovedList[shapeIndex]) {
			return;
		}
		state.shapeMovedList[shapeIndex] = true;
		state.moveBuffer.push(shapeIndex);
	}

	//==============================================================================
	// 몸 깨우기. (칸 번호, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } bodyIndex
	 */
	wakeBodyIndex(bodyIndex) {
		const state = this.getState();
		const data = state.bodyDataList[bodyIndex];
		if (data === null || data.type === BodyType2D.static) {
			return;
		}
		data.isAwake = true;
		data.sleepTime = 0;
	}

	//==============================================================================
	// 이음매 만들기. (공통, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } type
	 * @param { object } definition
	 * @param { Vector2 } localAnchorA 첫 몸 기준 닻. (마우스 이음매는 정의에 없다)
	 * @returns { JointData2D | null }
	 */
	createJointInternal(type, definition, localAnchorA = definition.localAnchorA) {
		const state = this.getState();
		const bodyIndexA = this.resolveBodyIndex(definition.bodyIdA);
		const bodyIndexB = this.resolveBodyIndex(definition.bodyIdB);
		if (bodyIndexA < 0 || bodyIndexB < 0 || bodyIndexA === bodyIndexB || !isUsableVector2D(localAnchorA) || !isUsableVector2D(definition.localAnchorB)) {
			return null;
		}
		let index = state.jointDataList.length;
		if (state.jointFreeList.length > 0) {
			index = state.jointFreeList.pop();
		}
		else {
			state.jointDataList.push(null);
			state.jointList.push(null);
			state.jointGenerationList.push(0);
		}
		const generation = state.jointGenerationList[index];
		const data = new JointData2D();
		data.id = new JointId2D(index, generation);
		data.type = type;
		data.bodyIndexA = bodyIndexA;
		data.bodyIndexB = bodyIndexB;
		data.bodyIdA = state.bodyDataList[bodyIndexA].id;
		data.bodyIdB = state.bodyDataList[bodyIndexB].id;
		data.localAnchorAX = localAnchorA.x;
		data.localAnchorAY = localAnchorA.y;
		data.localAnchorBX = definition.localAnchorB.x;
		data.localAnchorBY = definition.localAnchorB.y;
		data.collideConnected = definition.collideConnected;
		data.userData = definition.userData;
		state.jointDataList[index] = data;
		state.jointList[index] = new Joint2D(data);
		state.bodyDataList[bodyIndexA].jointIndexList.push(index);
		state.bodyDataList[bodyIndexB].jointIndexList.push(index);

		// 서로 부딪히지 않는 이음매면 이미 있는 두 몸 사이 닿음을 지운다.
		if (!data.collideConnected) {
			for (let contactIndex = 0; contactIndex < state.contactList.length; ++contactIndex) {
				const contact = state.contactList[contactIndex];
				if (!contact.isAlive) {
					continue;
				}
				const isPair = (contact.bodyIndexA === bodyIndexA && contact.bodyIndexB === bodyIndexB) || (contact.bodyIndexA === bodyIndexB && contact.bodyIndexB === bodyIndexA);
				if (isPair) {
					this.destroyContact(contactIndex);
				}
			}
		}
		this.wakeBodyIndex(bodyIndexA);
		this.wakeBodyIndex(bodyIndexB);
		return data;
	}

	//==============================================================================
	// 축이 있는 이음매 만들기. (미닫이와 바퀴, 축이 0 이면 null, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } type 이음매 종류. (JointType2D)
	 * @param { SliderJointDefinition2D | WheelJointDefinition2D } definition 이음매 정의.
	 * @returns { JointData2D | null }
	 */
	createAxisJointInternal(type, definition) {
		if (!isUsableVector2D(definition.localAxisA)) {
			return null;
		}
		const axisLength = System.Math.sqrt(definition.localAxisA.x * definition.localAxisA.x + definition.localAxisA.y * definition.localAxisA.y);
		if (!(axisLength > 0)) {
			return null;
		}
		const data = this.createJointInternal(type, definition);
		if (data === null) {
			return null;
		}
		data.localAxisAX = definition.localAxisA.x / axisLength;
		data.localAxisAY = definition.localAxisA.y / axisLength;
		return data;
	}

	//==============================================================================
	// 거리 이음매 만들기.
	//==============================================================================
	/**
	 * @param { DistanceJointDefinition2D } definition 거리 이음매 정의.
	 * @returns { JointId2D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createDistanceJoint(definition) {
		const data = this.createJointInternal(JointType2D.distance, definition);
		if (data === null) {
			return null;
		}
		const state = this.getState();
		data.length = System.Math.max(state.linearSlop, chooseUsableNumber(definition.length, 1));
		setJointLimits(data, definition.minLength, definition.maxLength);
		data.enableSpring = definition.enableSpring;
		data.hertz = System.Math.max(0, chooseUsableNumber(definition.hertz, 0));
		data.dampingRatio = System.Math.max(0, chooseUsableNumber(definition.dampingRatio, 0));
		data.enableLimit = definition.enableLimit;
		return data.id;
	}

	//==============================================================================
	// 경첩 이음매 만들기.
	//==============================================================================
	/**
	 * @param { HingeJointDefinition2D } definition 경첩 이음매 정의.
	 * @returns { JointId2D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createHingeJoint(definition) {
		const data = this.createJointInternal(JointType2D.hinge, definition);
		if (data === null) {
			return null;
		}
		data.referenceAngle = PhysicsMath2D.unwindAngle(chooseUsableNumber(definition.referenceAngle, 0));
		data.enableSpring = definition.enableSpring;
		data.hertz = System.Math.max(0, chooseUsableNumber(definition.hertz, 0));
		data.dampingRatio = System.Math.max(0, chooseUsableNumber(definition.dampingRatio, 0));
		data.springTarget = chooseUsableNumber(definition.targetAngle, 0);
		data.enableMotor = definition.enableMotor;
		data.maxMotorTorque = System.Math.max(0, chooseNumber(definition.maxMotorTorque, 0));
		data.motorSpeed = chooseUsableNumber(definition.motorSpeed, 0);
		data.enableLimit = definition.enableLimit;
		setJointLimits(data, definition.lowerAngle, definition.upperAngle);
		return data.id;
	}

	//==============================================================================
	// 미닫이 이음매 만들기.
	//==============================================================================
	/**
	 * @param { SliderJointDefinition2D } definition 미닫이 이음매 정의.
	 * @returns { JointId2D | null } 새 이음매 아이디. (몸이 없거나 축이 0 이면 null)
	 */
	createSliderJoint(definition) {
		const data = this.createAxisJointInternal(JointType2D.slider, definition);
		if (data === null) {
			return null;
		}
		data.referenceAngle = PhysicsMath2D.unwindAngle(chooseUsableNumber(definition.referenceAngle, 0));
		data.enableSpring = definition.enableSpring;
		data.hertz = System.Math.max(0, chooseUsableNumber(definition.hertz, 0));
		data.dampingRatio = System.Math.max(0, chooseUsableNumber(definition.dampingRatio, 0));
		data.springTarget = chooseUsableNumber(definition.targetTranslation, 0);
		data.enableMotor = definition.enableMotor;
		data.maxMotorTorque = System.Math.max(0, chooseNumber(definition.maxMotorForce, 0));
		data.motorSpeed = chooseUsableNumber(definition.motorSpeed, 0);
		data.enableLimit = definition.enableLimit;
		setJointLimits(data, definition.lowerTranslation, definition.upperTranslation);
		return data.id;
	}

	//==============================================================================
	// 고정 이음매 만들기.
	//==============================================================================
	/**
	 * @param { WeldJointDefinition2D } definition 고정 이음매 정의.
	 * @returns { JointId2D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createWeldJoint(definition) {
		const data = this.createJointInternal(JointType2D.weld, definition);
		if (data === null) {
			return null;
		}
		data.referenceAngle = PhysicsMath2D.unwindAngle(chooseUsableNumber(definition.referenceAngle, 0));
		data.linearHertz = System.Math.max(0, chooseUsableNumber(definition.linearHertz, 0));
		data.linearDampingRatio = System.Math.max(0, chooseUsableNumber(definition.linearDampingRatio, 0));
		data.angularHertz = System.Math.max(0, chooseUsableNumber(definition.angularHertz, 0));
		data.angularDampingRatio = System.Math.max(0, chooseUsableNumber(definition.angularDampingRatio, 0));
		return data.id;
	}

	//==============================================================================
	// 바퀴 이음매 만들기.
	//==============================================================================
	/**
	 * @param { WheelJointDefinition2D } definition 바퀴 이음매 정의.
	 * @returns { JointId2D | null } 새 이음매 아이디. (몸이 없거나 축 길이가 0 이면 null)
	 */
	createWheelJoint(definition) {
		const data = this.createAxisJointInternal(JointType2D.wheel, definition);
		if (data === null) {
			return null;
		}
		data.enableSpring = definition.enableSpring;
		data.hertz = System.Math.max(0, chooseUsableNumber(definition.hertz, 0));
		data.dampingRatio = System.Math.max(0, chooseUsableNumber(definition.dampingRatio, 0));
		data.enableMotor = definition.enableMotor;
		data.maxMotorTorque = System.Math.max(0, chooseNumber(definition.maxMotorTorque, 0));
		data.motorSpeed = chooseUsableNumber(definition.motorSpeed, 0);
		data.enableLimit = definition.enableLimit;
		setJointLimits(data, definition.lowerTranslation, definition.upperTranslation);
		return data.id;
	}

	//==============================================================================
	// 모터 이음매 만들기.
	//==============================================================================
	/**
	 * @param { MotorJointDefinition2D } definition 모터 이음매 정의.
	 * @returns { JointId2D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createMotorJoint(definition) {
		const data = this.createJointInternal(JointType2D.motor, definition);
		if (data === null) {
			return null;
		}
		data.referenceAngle = PhysicsMath2D.unwindAngle(chooseUsableNumber(definition.referenceAngle, 0));
		data.motorVelocityX = chooseUsableNumber(definition.linearVelocity.x, 0);
		data.motorVelocityY = chooseUsableNumber(definition.linearVelocity.y, 0);
		data.maxMotorForce = System.Math.max(0, chooseNumber(definition.maxMotorForce, 0));
		data.motorSpeed = chooseUsableNumber(definition.motorSpeed, 0);
		data.maxMotorTorque = System.Math.max(0, chooseNumber(definition.maxMotorTorque, 0));
		data.linearHertz = System.Math.max(0, chooseUsableNumber(definition.linearHertz, 0));
		data.linearDampingRatio = System.Math.max(0, chooseUsableNumber(definition.linearDampingRatio, 0));
		data.maxSpringForce = System.Math.max(0, chooseNumber(definition.maxSpringForce, 0));
		data.angularHertz = System.Math.max(0, chooseUsableNumber(definition.angularHertz, 0));
		data.angularDampingRatio = System.Math.max(0, chooseUsableNumber(definition.angularDampingRatio, 0));
		data.maxSpringTorque = System.Math.max(0, chooseNumber(definition.maxSpringTorque, 0));
		return data.id;
	}

	//==============================================================================
	// 마우스 이음매 만들기.
	//==============================================================================
	/**
	 * @param { MouseJointDefinition2D } definition 마우스 이음매 정의.
	 * @returns { JointId2D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createMouseJoint(definition) {
		if (!isUsableVector2D(definition.target)) {
			return null;
		}
		const data = this.createJointInternal(JointType2D.mouse, definition, Vector2.zero());
		if (data === null) {
			return null;
		}
		data.targetX = definition.target.x;
		data.targetY = definition.target.y;
		data.linearHertz = System.Math.max(0, chooseUsableNumber(definition.hertz, 0));
		data.linearDampingRatio = System.Math.max(0, chooseUsableNumber(definition.dampingRatio, 0));
		data.maxSpringForce = System.Math.max(0, chooseNumber(definition.maxForce, 0));
		return data.id;
	}

	//==============================================================================
	// 이음매 없애기. (두 몸을 깨우고, 서로 부딪히지 않던 이음매면 다시 짝을 찾는다)
	//==============================================================================
	/**
	 * @param { JointId2D } jointId 없앨 이음매.
	 */
	destroyJoint(jointId) {
		const state = this.getState();
		const index = this.resolveJointIndex(jointId);
		if (index < 0) {
			return;
		}
		const data = state.jointDataList[index];
		this.wakeBodyIndex(data.bodyIndexA);
		this.wakeBodyIndex(data.bodyIndexB);
		for (let side = 0; side < 2; ++side) {
			const bodyData = state.bodyDataList[side === 0 ? data.bodyIndexA : data.bodyIndexB];
			bodyData.jointIndexList.splice(bodyData.jointIndexList.indexOf(index), 1);
			if (!data.collideConnected) {
				for (const shapeId of bodyData.shapeIdList) {
					this.pushMovedShape(shapeId.getIndex());
				}
			}
		}
		state.jointDataList[index] = null;
		state.jointList[index] = null;
		state.jointGenerationList[index] += 1;
		state.jointFreeList.push(index);
	}

	//==============================================================================
	// 이음매 아이디의 칸 번호. (없거나 세대가 다르면 -1, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { JointId2D } jointId
	 * @returns { number }
	 */
	resolveJointIndex(jointId) {
		const state = this.getState();
		if (!(jointId instanceof JointId2D)) {
			return -1;
		}
		const index = jointId.getIndex();
		const generation = jointId.getGeneration();
		if (index < 0 || index >= state.jointDataList.length || state.jointDataList[index] === null || state.jointGenerationList[index] !== generation) {
			return -1;
		}
		return index;
	}

	//==============================================================================
	// 이음매 반환.
	//==============================================================================
	/**
	 * @param { JointId2D } jointId 이음매 아이디.
	 * @returns { Joint2D | null } 이음매. (없으면 null)
	 */
	getJoint(jointId) {
		const state = this.getState();
		const index = this.resolveJointIndex(jointId);
		if (index < 0) {
			return null;
		}
		return state.jointList[index];
	}

	//==============================================================================
	// 살아 있는 이음매 아이디 목록. (칸 차례)
	//==============================================================================
	/**
	 * @returns { JointId2D[] } 이음매 아이디 목록.
	 */
	getJointIds() {
		const state = this.getState();
		const jointIdList = [];
		for (const data of state.jointDataList) {
			if (data !== null) {
				jointIdList.push(data.id);
			}
		}
		return jointIdList;
	}

	//==============================================================================
	// 이음매의 지금 각도 반환. (경첩이 처음 각도에서 돈 만큼)
	//==============================================================================
	/**
	 * @param { JointId2D } jointId 이음매 아이디.
	 * @returns { number } 각도. (라디안, 경첩이 아니거나 없으면 0)
	 */
	getJointAngle(jointId) {
		const state = this.getState();
		const index = this.resolveJointIndex(jointId);
		if (index < 0 || state.jointDataList[index].type !== JointType2D.hinge) {
			return 0;
		}
		const data = state.jointDataList[index];
		const bodyA = state.bodyDataList[data.bodyIndexA];
		const bodyB = state.bodyDataList[data.bodyIndexB];
		return PhysicsMath2D.unwindAngle(computeRelativeAngle(bodyB.rotationCosine, bodyB.rotationSine, bodyA.rotationCosine, bodyA.rotationSine) - data.referenceAngle);
	}

	//==============================================================================
	// 이음매의 지금 자리 반환. (미닫이와 바퀴는 축 위 거리, 거리 이음매는 두 닻 사이 길이)
	//==============================================================================
	/**
	 * @param { JointId2D } jointId 이음매 아이디.
	 * @returns { number } 자리. (자리가 없는 이음매거나 없으면 0)
	 */
	getJointTranslation(jointId) {
		const state = this.getState();
		const index = this.resolveJointIndex(jointId);
		if (index < 0) {
			return 0;
		}
		const data = state.jointDataList[index];
		const bodyA = state.bodyDataList[data.bodyIndexA];
		const bodyB = state.bodyDataList[data.bodyIndexB];
		const anchorAX = bodyA.rotationCosine * data.localAnchorAX - bodyA.rotationSine * data.localAnchorAY + bodyA.positionX;
		const anchorAY = bodyA.rotationSine * data.localAnchorAX + bodyA.rotationCosine * data.localAnchorAY + bodyA.positionY;
		const deltaX = bodyB.rotationCosine * data.localAnchorBX - bodyB.rotationSine * data.localAnchorBY + bodyB.positionX - anchorAX;
		const deltaY = bodyB.rotationSine * data.localAnchorBX + bodyB.rotationCosine * data.localAnchorBY + bodyB.positionY - anchorAY;
		if (data.type === JointType2D.distance) {
			return System.Math.sqrt(deltaX * deltaX + deltaY * deltaY);
		}
		if (data.type === JointType2D.slider || data.type === JointType2D.wheel) {
			const axisX = bodyA.rotationCosine * data.localAxisAX - bodyA.rotationSine * data.localAxisAY;
			const axisY = bodyA.rotationSine * data.localAxisAX + bodyA.rotationCosine * data.localAxisAY;
			return axisX * deltaX + axisY * deltaY;
		}
		return 0;
	}

	//==============================================================================
	// 몸 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 살아 있는 몸 수.
	 */
	getBodyCount() {
		const state = this.getState();
		return state.bodyDataList.length - state.bodyFreeList.length;
	}

	//==============================================================================
	// 깨어 있는 몸 수 반환. (정적 몸 빼고)
	//==============================================================================
	/**
	 * @returns { number } 깨어 있는 몸 수.
	 */
	getAwakeBodyCount() {
		const state = this.getState();
		let count = 0;
		for (const data of state.bodyDataList) {
			if (data !== null && data.type !== BodyType2D.static && data.isAwake) {
				count += 1;
			}
		}
		return count;
	}

	//==============================================================================
	// 모양 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 살아 있는 모양 수.
	 */
	getShapeCount() {
		const state = this.getState();
		return state.shapeDataList.length - state.shapeFreeList.length;
	}

	//==============================================================================
	// 이음매 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 살아 있는 이음매 수.
	 */
	getJointCount() {
		const state = this.getState();
		return state.jointDataList.length - state.jointFreeList.length;
	}

	//==============================================================================
	// 닿음 수 반환. (뚱뚱한 상자가 겹친 짝, 닿지 않은 것과 센서 포함)
	//==============================================================================
	/**
	 * @returns { number } 닿음 수.
	 */
	getContactCount() {
		const state = this.getState();
		return state.contactList.length - state.contactFreeList.length;
	}

	//==============================================================================
	// 지난 걸음의 닿기 시작 사건 목록. (다음 step 이나 advance 까지 쓴다)
	//==============================================================================
	/**
	 * @returns { ContactEvent2D[] } 닿기 시작 사건.
	 */
	getContactBeginEvents() {
		const state = this.getState();
		return state.contactBeginEventList;
	}

	//==============================================================================
	// 지난 걸음의 닿기 끝 사건 목록. (모양을 없애 끝난 것 포함)
	//==============================================================================
	/**
	 * @returns { ContactEvent2D[] } 닿기 끝 사건.
	 */
	getContactEndEvents() {
		const state = this.getState();
		return state.contactEndEventList;
	}

	//==============================================================================
	// 지난 걸음의 세게 부딪힌 사건 목록. (ShapeDefinition2D.enableHitEvents 를 켠 모양만, 다음 step 까지 쓴다)
	//==============================================================================
	/**
	 * @returns { ContactHitEvent2D[] } 세게 부딪힌 사건.
	 */
	getContactHitEvents() {
		const state = this.getState();
		return state.contactHitEventList;
	}

	//==============================================================================
	// 지난 걸음의 센서 들어옴 사건 목록. (다음 step 이나 advance 까지 쓴다)
	//==============================================================================
	/**
	 * @returns { SensorEvent2D[] } 센서 들어옴 사건.
	 */
	getSensorBeginEvents() {
		const state = this.getState();
		return state.sensorBeginEventList;
	}

	//==============================================================================
	// 지난 걸음의 센서 나감 사건 목록. (센서나 모양을 없애 나간 것 포함)
	//==============================================================================
	/**
	 * @returns { SensorEvent2D[] } 센서 나감 사건.
	 */
	getSensorEndEvents() {
		const state = this.getState();
		return state.sensorEndEventList;
	}

	//==============================================================================
	// 고정 걸음 시간 설정. (advance 가 쓴다, 기본 1 / 60)
	//==============================================================================
	/**
	 * @param { number } stepSeconds 한 걸음의 시간. (초)
	 */
	setFixedStepSeconds(stepSeconds) {
		const state = this.getState();
		state.fixedStepper.setStepSeconds(stepSeconds);
	}

	//==============================================================================
	// 고정 걸음 시간 반환.
	//==============================================================================
	/**
	 * @returns { number } 한 걸음의 시간. (초)
	 */
	getFixedStepSeconds() {
		const state = this.getState();
		return state.fixedStepper.getStepSeconds();
	}

	//==============================================================================
	// 하위 걸음 수 설정. (advance 가 쓴다, 기본 4, 1 이상)
	//==============================================================================
	/**
	 * @param { number } subStepCount 한 걸음의 하위 걸음 수.
	 */
	setSubStepCount(subStepCount) {
		const state = this.getState();
		state.subStepCount = limitSubStepCount(subStepCount);
	}

	//==============================================================================
	// 하위 걸음 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 한 걸음의 하위 걸음 수.
	 */
	getSubStepCount() {
		const state = this.getState();
		return state.subStepCount;
	}

	//==============================================================================
	// 프레임 시간만큼 고정 걸음으로 나아가기. (그리기 보간 몫을 돌려준다)
	// - 사건 목록은 이번에 돈 걸음 모두의 것이다. 걸음이 없던 프레임에는 비어 있다.
	//==============================================================================
	/**
	 * @param { number } timeDelta 이번 프레임의 시간. (초)
	 * @returns { number } 앞 걸음과 지금 걸음 사이 몫. (0 ~ 1, Body2D.getInterpolatedPosition 에 준다)
	 */
	advance(timeDelta) {
		const state = this.getState();
		const subStepCount = state.subStepCount;
		// step 은 앞 걸음의 사건을 비운다. 여러 걸음의 사건을 모두 모으고, 걸음이 없으면 비워 지난 사건을 다시 읽지 않게 한다.
		let contactBeginEventList = [];
		let contactEndEventList = [];
		let contactHitEventList = [];
		let sensorBeginEventList = [];
		let sensorEndEventList = [];
		state.interpolationAlpha = state.fixedStepper.advance(timeDelta, (stepSeconds) => {
			this.step(stepSeconds, subStepCount);
			contactBeginEventList = contactBeginEventList.concat(state.contactBeginEventList);
			contactEndEventList = contactEndEventList.concat(state.contactEndEventList);
			contactHitEventList = contactHitEventList.concat(state.contactHitEventList);
			sensorBeginEventList = sensorBeginEventList.concat(state.sensorBeginEventList);
			sensorEndEventList = sensorEndEventList.concat(state.sensorEndEventList);
		});
		state.contactBeginEventList = contactBeginEventList;
		state.contactEndEventList = contactEndEventList;
		state.contactHitEventList = contactHitEventList;
		state.sensorBeginEventList = sensorBeginEventList;
		state.sensorEndEventList = sensorEndEventList;
		return state.interpolationAlpha;
	}

	//==============================================================================
	// 지난 advance 의 보간 몫 반환.
	//==============================================================================
	/**
	 * @returns { number } 보간 몫. (0 ~ 1)
	 */
	getInterpolationAlpha() {
		const state = this.getState();
		return state.interpolationAlpha;
	}

	//==============================================================================
	// 한 걸음. (짝 찾기, 닿음점, 섬과 깨우기, 풀이, 잠자기)
	//==============================================================================
	/**
	 * @param { number } timeStep 걸음 시간. (초, 0 이면 닿음만 고친다)
	 * @param { number } subStepCount 하위 걸음 수. (1 이상, 보통 4)
	 */
	step(timeStep, subStepCount) {
		const state = this.getState();
		state.contactBeginEventList = [];
		state.contactHitEventList = [];
		state.sensorBeginEventList = [];
		for (const data of state.bodyDataList) {
			if (data !== null) {
				savePreviousTransform(data);
			}
		}
		const isRunning = timeStep > 0 && isUsableNumber(timeStep) && isUsableNumber(1 / timeStep);
		this.applyPendingChanges();
		this.updatePairs();
		this.collide(isRunning ? timeStep : 0);
		// 끝 사건은 모두 여기까지에서 난다. (앞 걸음 뒤에 없앤 것, 거르기, 짝과 닿음점)
		state.contactEndEventList = state.pendingContactEndEventList;
		state.sensorEndEventList = state.pendingSensorEndEventList;
		state.pendingContactEndEventList = [];
		state.pendingSensorEndEventList = [];
		if (!isRunning) {
			return;
		}
		const stepCount = limitSubStepCount(subStepCount);
		const context = state.context;
		context.timeStep = timeStep;
		context.inverseTimeStep = 1 / timeStep;
		context.subStepTime = timeStep / stepCount;
		context.inverseSubStepTime = stepCount * context.inverseTimeStep;
		const contactHertz = System.Math.min(state.contactHertz, 0.25 * context.inverseSubStepTime);
		const jointHertz = System.Math.min(state.jointHertz, 0.125 * context.inverseSubStepTime);
		context.contactSoftness = makeSoftness(contactHertz, state.contactDampingRatio, context.subStepTime);
		context.staticSoftness = makeSoftness(2 * contactHertz, state.contactDampingRatio, context.subStepTime);
		context.jointSoftness = makeSoftness(jointHertz, state.jointDampingRatio, context.subStepTime);
		context.restitutionThreshold = state.restitutionThreshold;
		context.maximumBiasVelocity = state.maximumContactPushSpeed;
		context.maximumLinearSpeed = state.maximumLinearSpeed;
		context.maximumAngularSpeed = MAXIMUM_ROTATION * context.inverseSubStepTime;
		context.gravityX = state.gravityX;
		context.gravityY = state.gravityY;
		context.contactHertz = contactHertz;
		context.jointDampingRatio = state.jointDampingRatio;
		this.buildIslands();
		this.prepareSolver();
		this.solveSubSteps(stepCount);
		this.finishSolver();
		this.finalizeBodies();
		this.updateSleep();
	}

	//==============================================================================
	// 걸음 사이에 바뀐 것 반영. (질량, 이음매 깨우기, 거르기, 순간 이동, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	applyPendingChanges() {
		const state = this.getState();
		for (let bodyIndex = 0; bodyIndex < state.bodyDataList.length; ++bodyIndex) {
			const data = state.bodyDataList[bodyIndex];
			if (data !== null && data.isMassDirty) {
				this.updateBodyMass(bodyIndex);
			}
		}
		for (const jointData of state.jointDataList) {
			if (jointData !== null && jointData.isWakeRequested) {
				jointData.isWakeRequested = false;
				this.wakeBodyIndex(jointData.bodyIndexA);
				this.wakeBodyIndex(jointData.bodyIndexB);
			}
		}
		for (let shapeIndex = 0; shapeIndex < state.shapeDataList.length; ++shapeIndex) {
			const shapeData = state.shapeDataList[shapeIndex];
			if (shapeData === null || !shapeData.isFilterDirty) {
				continue;
			}
			shapeData.isFilterDirty = false;
			for (let contactIndex = 0; contactIndex < state.contactList.length; ++contactIndex) {
				const contact = state.contactList[contactIndex];
				if (contact.isAlive && (contact.shapeIndexA === shapeIndex || contact.shapeIndexB === shapeIndex)) {
					const shouldCollide = this.shouldShapesCollide(contact.shapeIndexA, contact.shapeIndexB);
					if (!shouldCollide) {
						// 디디던 것이 막지 않게 되면 잠든 몸도 떨어져야 한다.
						this.wakeBodyIndex(contact.bodyIndexA);
						this.wakeBodyIndex(contact.bodyIndexB);
						this.destroyContact(contactIndex);
					}
				}
			}
			this.pushMovedShape(shapeIndex);
		}
		for (const contact of state.contactList) {
			if (!contact.isAlive || contact.isSensor) {
				continue;
			}
			// 표면 속도나 막는 쪽이 바뀌면 잠든 몸도 다시 본다.
			if (state.shapeDataList[contact.shapeIndexA].isSurfaceDirty || state.shapeDataList[contact.shapeIndexB].isSurfaceDirty) {
				this.wakeBodyIndex(contact.bodyIndexA);
				this.wakeBodyIndex(contact.bodyIndexB);
			}
		}
		for (const shapeData of state.shapeDataList) {
			if (shapeData !== null) {
				shapeData.isSurfaceDirty = false;
			}
		}
		this.synchronizeTransformChanges();
	}

	//==============================================================================
	// 순간 이동한 몸의 모양 상자와 나무 고치기. (닿아 있던 몸을 깨운다, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	synchronizeTransformChanges() {
		const state = this.getState();
		// 닿아 있던 몸은 디디던 것을 잃었을 수 있다. (옮긴 몸이 많아도 닿기는 한 번만 훑는다)
		if (state.bodyDataList.some((data) => data !== null && data.isTransformDirty)) {
			for (const contact of state.contactList) {
				if (contact.isAlive && contact.isTouching && !contact.isSensor && (state.bodyDataList[contact.bodyIndexA].isTransformDirty || state.bodyDataList[contact.bodyIndexB].isTransformDirty)) {
					this.wakeBodyIndex(contact.bodyIndexA);
					this.wakeBodyIndex(contact.bodyIndexB);
				}
			}
		}
		for (let bodyIndex = 0; bodyIndex < state.bodyDataList.length; ++bodyIndex) {
			const data = state.bodyDataList[bodyIndex];
			if (data === null || !data.isTransformDirty) {
				continue;
			}
			data.isTransformDirty = false;
			for (const shapeId of data.shapeIdList) {
				const shapeIndex = shapeId.getIndex();
				moveShape(state.shapeDataList[shapeIndex], data.positionX, data.positionY, data.rotationCosine, data.rotationSine);
				this.synchronizeProxy(shapeIndex, true);
			}
		}
	}

	//==============================================================================
	// 모양의 상자가 뚱뚱한 상자를 벗어났으면 나무에서 옮기기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } shapeIndex 모양 칸 번호.
	 * @param { boolean } isForced 참이면 벗어나지 않았어도 옮긴다.
	 */
	synchronizeProxy(shapeIndex, isForced) {
		const state = this.getState();
		const shapeData = state.shapeDataList[shapeIndex];
		const isContained = shapeData.fatAabb.contains(shapeData.aabb);
		if (isContained && !isForced) {
			return;
		}
		const bodyData = state.bodyDataList[shapeData.bodyIndex];
		const margin = bodyData.type === BodyType2D.static ? 0 : state.aabbMargin;
		const aabb = shapeData.aabb;
		shapeData.fatAabb.set(aabb.minX - margin, aabb.minY - margin, aabb.maxX + margin, aabb.maxY + margin);
		state.tree.moveProxy(shapeData.proxyId, shapeData.fatAabb);
		this.pushMovedShape(shapeIndex);
	}

	//==============================================================================
	// 몸의 모든 모양을 지금 자리로 옮기기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } bodyIndex
	 */
	synchronizeBodyShapes(bodyIndex) {
		const state = this.getState();
		const data = state.bodyDataList[bodyIndex];
		for (const shapeId of data.shapeIdList) {
			const shapeIndex = shapeId.getIndex();
			moveShape(state.shapeDataList[shapeIndex], data.positionX, data.positionY, data.rotationCosine, data.rotationSine);
			this.synchronizeProxy(shapeIndex, false);
		}
	}

	//==============================================================================
	// 두 모양이 닿음을 가질 수 있는지. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } shapeIndexA
	 * @param { number } shapeIndexB
	 * @returns { boolean }
	 */
	shouldShapesCollide(shapeIndexA, shapeIndexB) {
		const state = this.getState();
		const shapeA = state.shapeDataList[shapeIndexA];
		const shapeB = state.shapeDataList[shapeIndexB];
		if (shapeA.bodyIndex === shapeB.bodyIndex) {
			return false;
		}
		const bodyA = state.bodyDataList[shapeA.bodyIndex];
		const bodyB = state.bodyDataList[shapeB.bodyIndex];
		if (shapeA.isSensor || shapeB.isSensor) {
			// 센서는 운동학 몸이 드나드는 것도 본다. (정적끼리만 보지 않는다)
			if (bodyA.type === BodyType2D.static && bodyB.type === BodyType2D.static) {
				return false;
			}
			if (shapeA.isSensor && shapeB.isSensor) {
				return false;
			}
			if ((shapeA.isSensor && !shapeB.enableSensorEvents) || (shapeB.isSensor && !shapeA.enableSensorEvents)) {
				return false;
			}
		}
		else if ((bodyA.type !== BodyType2D.dynamic && bodyB.type !== BodyType2D.dynamic) || (shapeA.type === ShapeType2D.segment && shapeB.type === ShapeType2D.segment)) {
			return false;
		}
		// 서로 부딪히지 않는 이음매로 이은 두 몸.
		for (const jointIndex of bodyA.jointIndexList) {
			const jointData = state.jointDataList[jointIndex];
			if (!jointData.collideConnected && (jointData.bodyIndexA === shapeB.bodyIndex || jointData.bodyIndexB === shapeB.bodyIndex)) {
				return false;
			}
		}
		return shouldFiltersCollide(shapeA.categoryBits, shapeA.maskBits, shapeA.groupIndex, shapeB.categoryBits, shapeB.maskBits, shapeB.groupIndex);
	}

	//==============================================================================
	// 옮겨진 모양의 새 짝 찾기. (나무 질의, 열쇠 차례로 닿음을 만든다, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	updatePairs() {
		const state = this.getState();
		const tree = state.tree;
		const keyList = [];
		for (const shapeIndex of state.moveBuffer) {
			const shapeData = state.shapeDataList[shapeIndex];
			if (shapeData === null || !state.shapeMovedList[shapeIndex]) {
				continue;
			}
			tree.query(shapeData.fatAabb, 0xffffffff, (proxyId) => {
				const otherIndex = tree.getUserData(proxyId);
				if (otherIndex === shapeIndex) {
					return true;
				}
				// 둘 다 옮겨졌으면 번호가 작은 쪽에서 한 번만 넣는다.
				if (state.shapeMovedList[otherIndex] && otherIndex < shapeIndex) {
					return true;
				}
				const minimumIndex = System.Math.min(shapeIndex, otherIndex);
				const maximumIndex = System.Math.max(shapeIndex, otherIndex);
				keyList.push(minimumIndex * CONTACT_KEY_MULTIPLIER + maximumIndex);
				return true;
			});
		}
		for (const shapeIndex of state.moveBuffer) {
			state.shapeMovedList[shapeIndex] = false;
		}
		state.moveBuffer = [];
		keyList.sort((first, second) => first - second);
		let previousKey = -1;
		for (const key of keyList) {
			if (key === previousKey) {
				continue;
			}
			previousKey = key;
			if (state.contactTable.has(key)) {
				continue;
			}
			const shapeIndexA = System.Math.floor(key / CONTACT_KEY_MULTIPLIER);
			const shapeIndexB = key - shapeIndexA * CONTACT_KEY_MULTIPLIER;
			const shouldCollide = this.shouldShapesCollide(shapeIndexA, shapeIndexB);
			if (!shouldCollide) {
				continue;
			}
			this.createContact(shapeIndexA, shapeIndexB, key);
		}
	}

	//==============================================================================
	// 닿음 만들기. (원은 늘 B 쪽, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } shapeIndex1
	 * @param { number } shapeIndex2
	 * @param { number } key
	 */
	createContact(shapeIndex1, shapeIndex2, key) {
		const state = this.getState();
		let shapeIndexA = shapeIndex1;
		let shapeIndexB = shapeIndex2;
		if (state.shapeDataList[shapeIndexA].type === ShapeType2D.circle && state.shapeDataList[shapeIndexB].type !== ShapeType2D.circle) {
			shapeIndexA = shapeIndex2;
			shapeIndexB = shapeIndex1;
		}
		let index = state.contactList.length;
		let contact = null;
		if (state.contactFreeList.length > 0) {
			index = state.contactFreeList.pop();
			contact = state.contactList[index];
		}
		else {
			contact = new Contact2D();
			state.contactList.push(contact);
		}
		const shapeA = state.shapeDataList[shapeIndexA];
		const shapeB = state.shapeDataList[shapeIndexB];
		contact.shapeIndexA = shapeIndexA;
		contact.shapeIndexB = shapeIndexB;
		contact.bodyIndexA = shapeA.bodyIndex;
		contact.bodyIndexB = shapeB.bodyIndex;
		contact.key = key;
		contact.isSensor = shapeA.isSensor || shapeB.isSensor;
		contact.isTouching = false;
		contact.isAlive = true;
		contact.oneWayState = OneWayState2D.none;
		contact.manifold.pointCount = 0;
		state.contactTable.set(key, index);
	}

	//==============================================================================
	// 닿음 지우기. (닿아 있었으면 끝 사건을 낸다, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } contactIndex
	 */
	destroyContact(contactIndex) {
		const state = this.getState();
		const contact = state.contactList[contactIndex];
		if (contact.isTouching) {
			this.pushEndEvent(contact);
		}
		state.contactTable.delete(contact.key);
		contact.isAlive = false;
		contact.isTouching = false;
		contact.manifold.pointCount = 0;
		state.contactFreeList.push(contactIndex);
	}

	//==============================================================================
	// 닿음이 끝난 사건 넣기. (센서면 센서 나감, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { Contact2D } contact
	 */
	pushEndEvent(contact) {
		const state = this.getState();
		const shapeA = state.shapeDataList[contact.shapeIndexA];
		const shapeB = state.shapeDataList[contact.shapeIndexB];
		if (contact.isSensor) {
			const sensorShape = shapeA.isSensor ? shapeA : shapeB;
			const visitorShape = shapeA.isSensor ? shapeB : shapeA;
			if (visitorShape.enableSensorEvents) {
				state.pendingSensorEndEventList.push(new SensorEvent2D(sensorShape.id, visitorShape.id));
			}
			return;
		}
		if (shapeA.enableContactEvents || shapeB.enableContactEvents) {
			state.pendingContactEndEventList.push(new ContactEvent2D(shapeA.id, shapeB.id));
		}
	}

	//==============================================================================
	// 닿음점 고치기. (깨어 있는 몸이 낀 닿음만, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } timeStep
	 */
	collide(timeStep) {
		const state = this.getState();
		const oldIdList = [0, 0];
		const oldNormalImpulseList = [0, 0];
		const oldTangentImpulseList = [0, 0];
		for (let contactIndex = 0; contactIndex < state.contactList.length; ++contactIndex) {
			const contact = state.contactList[contactIndex];
			if (!contact.isAlive) {
				continue;
			}
			const shapeA = state.shapeDataList[contact.shapeIndexA];
			const shapeB = state.shapeDataList[contact.shapeIndexB];
			const bodyA = state.bodyDataList[contact.bodyIndexA];
			const bodyB = state.bodyDataList[contact.bodyIndexB];
			const isActiveA = bodyA.type !== BodyType2D.static && bodyA.isAwake;
			const isActiveB = bodyB.type !== BodyType2D.static && bodyB.isAwake;
			if (!isActiveA && !isActiveB) {
				continue;
			}
			const isOverlapped = shapeA.fatAabb.overlaps(shapeB.fatAabb);
			if (!isOverlapped) {
				this.destroyContact(contactIndex);
				continue;
			}
			const wasTouching = contact.isTouching;
			if (contact.isSensor) {
				const isInside = isShapeOverlapped(shapeA.worldShape, shapeB.worldShape, state.queryWork);
				contact.isTouching = isInside;
				if (isInside && !wasTouching) {
					const sensorShape = shapeA.isSensor ? shapeA : shapeB;
					const visitorShape = shapeA.isSensor ? shapeB : shapeA;
					if (visitorShape.enableSensorEvents) {
						state.sensorBeginEventList.push(new SensorEvent2D(sensorShape.id, visitorShape.id));
					}
				}
				else if (!isInside && wasTouching) {
					this.pushEndEvent(contact);
				}
				continue;
			}
			const manifold = contact.manifold;
			const oldPointCount = manifold.pointCount;
			if (oldPointCount === 0) {
				contact.rollingImpulse = 0;
			}
			for (let pointIndex = 0; pointIndex < oldPointCount; ++pointIndex) {
				oldIdList[pointIndex] = manifold.points[pointIndex].id;
				oldNormalImpulseList[pointIndex] = manifold.points[pointIndex].normalImpulse;
				oldTangentImpulseList[pointIndex] = manifold.points[pointIndex].tangentImpulse;
			}
			collideShapes(shapeA.worldShape, shapeB.worldShape, state.speculativeDistance, state.linearSlop, manifold);
			if (shapeA.isOneWay || shapeB.isOneWay) {
				updateOneWay(contact, shapeA, shapeB, bodyA, bodyB, timeStep, state.speculativeDistance);
			}
			else {
				contact.oneWayState = OneWayState2D.none;
			}
			for (let pointIndex = 0; pointIndex < manifold.pointCount; ++pointIndex) {
				const manifoldPoint = manifold.points[pointIndex];
				manifoldPoint.normalImpulse = 0;
				manifoldPoint.tangentImpulse = 0;
				for (let oldIndex = 0; oldIndex < oldPointCount; ++oldIndex) {
					if (oldIdList[oldIndex] === manifoldPoint.id) {
						manifoldPoint.normalImpulse = oldNormalImpulseList[oldIndex];
						manifoldPoint.tangentImpulse = oldTangentImpulseList[oldIndex];
						break;
					}
				}
			}
			const isTouching = manifold.pointCount > 0;
			contact.isTouching = isTouching;
			if (isTouching && !wasTouching) {
				if (shapeA.enableContactEvents || shapeB.enableContactEvents) {
					state.contactBeginEventList.push(new ContactEvent2D(shapeA.id, shapeB.id));
				}
			}
			else if (!isTouching && wasTouching) {
				this.pushEndEvent(contact);
			}
		}
	}

	//==============================================================================
	// 섬의 뿌리 찾기. (경로 반 줄이기, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } bodyIndex
	 * @returns { number }
	 */
	findIslandRoot(bodyIndex) {
		const state = this.getState();
		const bodyDataList = state.bodyDataList;
		let index = bodyIndex;
		while (bodyDataList[index].islandParent !== index) {
			const parent = bodyDataList[index].islandParent;
			bodyDataList[index].islandParent = bodyDataList[parent].islandParent;
			index = bodyDataList[index].islandParent;
		}
		return index;
	}

	//==============================================================================
	// 두 몸의 섬 잇기. (번호가 작은 뿌리 쪽으로, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } bodyIndexA
	 * @param { number } bodyIndexB
	 */
	linkIslands(bodyIndexA, bodyIndexB) {
		const state = this.getState();
		const rootA = this.findIslandRoot(bodyIndexA);
		const rootB = this.findIslandRoot(bodyIndexB);
		if (rootA === rootB) {
			return;
		}
		if (rootA < rootB) {
			state.bodyDataList[rootB].islandParent = rootA;
		}
		else {
			state.bodyDataList[rootA].islandParent = rootB;
		}
	}

	//==============================================================================
	// 섬 짓기와 깨우기. (닿은 닿음과 이음매로 이은 정적 아닌 몸들, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	buildIslands() {
		const state = this.getState();
		const bodyDataList = state.bodyDataList;
		for (let bodyIndex = 0; bodyIndex < bodyDataList.length; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data !== null) {
				data.islandParent = data.type === BodyType2D.static ? -1 : bodyIndex;
			}
		}
		for (const contact of state.contactList) {
			if (!contact.isAlive || contact.isSensor || !contact.isTouching) {
				continue;
			}
			if (bodyDataList[contact.bodyIndexA].islandParent < 0 || bodyDataList[contact.bodyIndexB].islandParent < 0) {
				continue;
			}
			this.linkIslands(contact.bodyIndexA, contact.bodyIndexB);
		}
		for (const jointData of state.jointDataList) {
			if (jointData === null) {
				continue;
			}
			if (bodyDataList[jointData.bodyIndexA].islandParent < 0 || bodyDataList[jointData.bodyIndexB].islandParent < 0) {
				continue;
			}
			this.linkIslands(jointData.bodyIndexA, jointData.bodyIndexB);
		}
		// 깨어 있는 몸이 하나라도 있는 섬은 모두 깨운다.
		const islandAwakeList = new System.Array(bodyDataList.length).fill(false);
		for (let bodyIndex = 0; bodyIndex < bodyDataList.length; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data !== null && data.islandParent >= 0 && data.isAwake) {
				const root = this.findIslandRoot(bodyIndex);
				islandAwakeList[root] = true;
			}
		}
		for (let bodyIndex = 0; bodyIndex < bodyDataList.length; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data !== null && data.islandParent >= 0 && !data.isAwake) {
				const root = this.findIslandRoot(bodyIndex);
				if (islandAwakeList[root]) {
					data.isAwake = true;
					data.sleepTime = 0;
				}
			}
		}
	}

	//==============================================================================
	// 풀이 몸과 닿음, 이음매 준비. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	prepareSolver() {
		const state = this.getState();
		const bodyDataList = state.bodyDataList;
		const context = state.context;

		// 풀이 몸.
		const solverBodyList = state.solverBodyList;
		let solverBodyCount = 0;
		for (let bodyIndex = 0; bodyIndex < bodyDataList.length; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data === null) {
				continue;
			}
			data.solverIndex = -1;
			if (data.type === BodyType2D.static || !data.isAwake) {
				continue;
			}
			if (solverBodyCount >= solverBodyList.length) {
				solverBodyList.push(new SolverBody2D());
			}
			const solverBody = solverBodyList[solverBodyCount];
			solverBody.bodyIndex = bodyIndex;
			solverBody.linearVelocityX = data.linearVelocityX;
			solverBody.linearVelocityY = data.linearVelocityY;
			solverBody.angularVelocity = data.angularVelocity;
			solverBody.deltaPositionX = 0;
			solverBody.deltaPositionY = 0;
			solverBody.deltaRotationCosine = 1;
			solverBody.deltaRotationSine = 0;
			solverBody.inverseMassX = (data.motionLocks & MotionLock2D.positionX) !== 0 ? 0 : data.inverseMass;
			solverBody.inverseMassY = (data.motionLocks & MotionLock2D.positionY) !== 0 ? 0 : data.inverseMass;
			solverBody.inverseInertia = data.inverseInertia;
			data.solverIndex = solverBodyCount;
			solverBodyCount += 1;
		}
		state.solverBodyCount = solverBodyCount;

		// 닿음과 이음매 준비.
		const activeContactList = state.activeContactList;
		activeContactList.length = 0;
		for (const contact of state.contactList) {
			if (!contact.isAlive || contact.isSensor || !contact.isTouching) {
				continue;
			}
			const bodyA = bodyDataList[contact.bodyIndexA];
			const bodyB = bodyDataList[contact.bodyIndexB];
			if (bodyA.solverIndex < 0 && bodyB.solverIndex < 0) {
				continue;
			}
			const shapeA = state.shapeDataList[contact.shapeIndexA];
			const shapeB = state.shapeDataList[contact.shapeIndexB];
			contact.friction = System.Math.sqrt(shapeA.friction * shapeB.friction);
			contact.restitution = System.Math.max(shapeA.restitution, shapeB.restitution);
			contact.rollingResistance = System.Math.max(shapeA.rollingResistance, shapeB.rollingResistance) * System.Math.max(shapeA.radius, shapeB.radius);
			contact.surfaceSpeed = shapeA.surfaceSpeed + shapeB.surfaceSpeed;
			prepareContact(contact, bodyA, bodyB, solverBodyList, context);
			activeContactList.push(contact);
		}
		const activeJointList = state.activeJointList;
		activeJointList.length = 0;
		for (const jointData of state.jointDataList) {
			if (jointData === null) {
				continue;
			}
			const bodyA = bodyDataList[jointData.bodyIndexA];
			const bodyB = bodyDataList[jointData.bodyIndexB];
			if (bodyA.solverIndex < 0 && bodyB.solverIndex < 0) {
				continue;
			}
			prepareJoint(jointData, bodyA, bodyB, solverBodyList, context);
			activeJointList.push(jointData);
		}
	}

	//==============================================================================
	// 하위 걸음과 반발. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } subStepCount
	 */
	solveSubSteps(subStepCount) {
		const state = this.getState();
		const context = state.context;
		const solverBodyList = state.solverBodyList;
		const solverBodyCount = state.solverBodyCount;
		const activeContactList = state.activeContactList;
		const activeJointList = state.activeJointList;
		const subStepTime = context.subStepTime;
		for (let subStepIndex = 0; subStepIndex < subStepCount; ++subStepIndex) {
			this.integrateVelocities();
			for (const jointData of activeJointList) {
				warmStartJoint(jointData, solverBodyList);
			}
			for (const contact of activeContactList) {
				warmStartContact(contact, solverBodyList);
			}
			for (const jointData of activeJointList) {
				solveJoint(jointData, solverBodyList, context, true);
			}
			for (const contact of activeContactList) {
				solveContact(contact, solverBodyList, context, true);
			}
			for (let solverIndex = 0; solverIndex < solverBodyCount; ++solverIndex) {
				const solverBody = solverBodyList[solverIndex];
				const rotation = integrateRotation(solverBody.deltaRotationCosine, solverBody.deltaRotationSine, subStepTime * solverBody.angularVelocity);
				solverBody.deltaRotationCosine = rotation[0];
				solverBody.deltaRotationSine = rotation[1];
				solverBody.deltaPositionX = solverBody.deltaPositionX + subStepTime * solverBody.linearVelocityX;
				solverBody.deltaPositionY = solverBody.deltaPositionY + subStepTime * solverBody.linearVelocityY;
			}
			for (const jointData of activeJointList) {
				solveJoint(jointData, solverBodyList, context, false);
			}
			for (const contact of activeContactList) {
				solveContact(contact, solverBodyList, context, false);
			}
		}
		for (const contact of activeContactList) {
			applyContactRestitution(contact, solverBodyList, context);
		}
	}

	//==============================================================================
	// 풀이 마무리. (세게 부딪힌 사건, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	finishSolver() {
		const state = this.getState();
		for (const contact of state.activeContactList) {
			const shapeA = state.shapeDataList[contact.shapeIndexA];
			const shapeB = state.shapeDataList[contact.shapeIndexB];
			if (!shapeA.enableHitEvents && !shapeB.enableHitEvents) {
				continue;
			}
			const manifold = contact.manifold;
			let approachSpeed = 0;
			let impulse = 0;
			let pointX = 0;
			let pointY = 0;
			for (let pointIndex = 0; pointIndex < manifold.pointCount; ++pointIndex) {
				const manifoldPoint = manifold.points[pointIndex];
				pointX += manifoldPoint.pointX;
				pointY += manifoldPoint.pointY;
				if (manifoldPoint.maximumNormalImpulse > 0) {
					impulse += manifoldPoint.maximumNormalImpulse;
					approachSpeed = System.Math.max(approachSpeed, -manifoldPoint.relativeVelocity);
				}
			}
			if (!(approachSpeed > state.hitEventThreshold)) {
				continue;
			}
			const scale = 1 / manifold.pointCount;
			state.contactHitEventList.push(new ContactHitEvent2D(shapeA.id, shapeB.id, Vector2.create(pointX * scale, pointY * scale), Vector2.create(manifold.normalX, manifold.normalY), approachSpeed, impulse));
		}
	}

	//==============================================================================
	// 몸 마무리. (자리, 돌림, 연속 충돌, 상자, 잠들 시간, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	finalizeBodies() {
		const state = this.getState();
		const context = state.context;
		const fastBodyList = state.fastBodyList;
		fastBodyList.length = 0;
		for (let solverIndex = 0; solverIndex < state.solverBodyCount; ++solverIndex) {
			const solverBody = state.solverBodyList[solverIndex];
			const bodyIndex = solverBody.bodyIndex;
			const data = state.bodyDataList[bodyIndex];
			data.linearVelocityX = solverBody.linearVelocityX;
			data.linearVelocityY = solverBody.linearVelocityY;
			data.angularVelocity = solverBody.angularVelocity;
			const cosine = solverBody.deltaRotationCosine * data.rotationCosine - solverBody.deltaRotationSine * data.rotationSine;
			const sine = solverBody.deltaRotationSine * data.rotationCosine + solverBody.deltaRotationCosine * data.rotationSine;
			placeBody(data, data.centerX + solverBody.deltaPositionX, data.centerY + solverBody.deltaPositionY, cosine, sine);
			data.forceX = 0;
			data.forceY = 0;
			data.torque = 0;

			const speed = System.Math.sqrt(data.linearVelocityX * data.linearVelocityX + data.linearVelocityY * data.linearVelocityY);
			const maximumVelocity = speed + System.Math.abs(data.angularVelocity) * data.maximumExtent;
			const deltaLength = System.Math.sqrt(solverBody.deltaPositionX * solverBody.deltaPositionX + solverBody.deltaPositionY * solverBody.deltaPositionY);
			const turn = solverBody.deltaRotationCosine < 0 ? 1 : System.Math.abs(solverBody.deltaRotationSine);
			const maximumDelta = deltaLength + turn * data.maximumExtent;
			// 밀어내기로 움직인 것도 본다. (다른 구속이 계속 밀고 있을 수 있다)
			const sleepVelocity = System.Math.max(maximumVelocity, 0.5 * context.inverseTimeStep * maximumDelta);
			if (!state.enableSleep || !data.enableSleep || sleepVelocity > state.sleepThreshold) {
				data.sleepTime = 0;
			}
			else {
				data.sleepTime += context.timeStep;
			}
			if (state.enableContinuous && data.type === BodyType2D.dynamic && maximumDelta > 0.5 * data.coreRadius) {
				fastBodyList.push(bodyIndex);
				continue;
			}
			this.synchronizeBodyShapes(bodyIndex);
		}
		// 총알은 다른 몸이 모두 자리를 잡은 뒤에 본다.
		for (const bodyIndex of fastBodyList) {
			if (!state.bodyDataList[bodyIndex].isBullet) {
				this.solveContinuous(bodyIndex, false);
			}
		}
		for (const bodyIndex of fastBodyList) {
			if (state.bodyDataList[bodyIndex].isBullet) {
				this.solveContinuous(bodyIndex, true);
			}
		}
	}

	//==============================================================================
	// 빠른 몸이 지나온 길에서 맞닿는 때를 찾아 거기에 세우기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } bodyIndex
	 * @param { boolean } isBullet
	 */
	solveContinuous(bodyIndex, isBullet) {
		const state = this.getState();
		const data = state.bodyDataList[bodyIndex];
		const sweep = state.sweep;
		writeBodySweep(sweep, data);
		let fraction = 1;
		for (const shapeId of data.shapeIdList) {
			const shapeIndex = shapeId.getIndex();
			const shapeData = state.shapeDataList[shapeIndex];
			// 처음 상자와 끝 상자를 함께 담은 상자.
			const startMinX = shapeData.aabb.minX;
			const startMinY = shapeData.aabb.minY;
			const startMaxX = shapeData.aabb.maxX;
			const startMaxY = shapeData.aabb.maxY;
			moveShape(shapeData, data.positionX, data.positionY, data.rotationCosine, data.rotationSine);
			if (shapeData.isSensor) {
				continue;
			}
			const sweptAabb = AABB2D.create(System.Math.min(startMinX, shapeData.aabb.minX), System.Math.min(startMinY, shapeData.aabb.minY), System.Math.max(startMaxX, shapeData.aabb.maxX), System.Math.max(startMaxY, shapeData.aabb.maxY));
			const extent = computeShapeExtent(shapeData, data.localCenterX, data.localCenterY);
			const coreRadius = computeShapeCoreRadius(shapeData);
			const tree = state.tree;
			tree.query(sweptAabb, 0xffffffff, (proxyId) => {
				const otherIndex = tree.getUserData(proxyId);
				const otherData = state.shapeDataList[otherIndex];
				const otherBody = state.bodyDataList[otherData.bodyIndex];
				if (otherData.isSensor || otherData.bodyIndex === bodyIndex) {
					return true;
				}
				if (otherBody.type !== BodyType2D.static && (!isBullet || otherBody.isBullet)) {
					return true;
				}
				const shouldCollide = this.shouldShapesCollide(shapeIndex, otherIndex);
				if (!shouldCollide) {
					return true;
				}
				const isOneWay = shapeData.isOneWay || otherData.isOneWay;
				if (isOneWay && this.isPassingOneWay(shapeIndex, otherIndex)) {
					return true;
				}
				const work = state.queryWork;
				const impact = computeShapeImpact(otherData.worldShape, shapeData, sweep, extent, coreRadius, state.linearSlop, fraction, work);
				if (impact < fraction && (!isOneWay || isOneWayBlocked(otherData, shapeData, otherBody, data, work.distance.normalX, work.distance.normalY))) {
					fraction = impact;
				}
				return true;
			});
		}
		if (fraction < 1) {
			const rest = 1 - fraction;
			placeBody(data, rest * sweep.startX + fraction * sweep.endX, rest * sweep.startY + fraction * sweep.endY, rest * sweep.startCosine + fraction * sweep.endCosine, rest * sweep.startSine + fraction * sweep.endSine);
		}
		this.synchronizeBodyShapes(bodyIndex);
	}

	//==============================================================================
	// 두 모양이 한쪽만 막는 발판을 지나는 중인지. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } shapeIndexA
	 * @param { number } shapeIndexB
	 * @returns { boolean }
	 */
	isPassingOneWay(shapeIndexA, shapeIndexB) {
		const state = this.getState();
		const key = System.Math.min(shapeIndexA, shapeIndexB) * CONTACT_KEY_MULTIPLIER + System.Math.max(shapeIndexA, shapeIndexB);
		const contactIndex = state.contactTable.get(key);
		return contactIndex !== undefined && state.contactList[contactIndex].oneWayState === OneWayState2D.passing;
	}

	//==============================================================================
	// 잠자기. (섬의 모든 몸이 충분히 가만히 있었으면 섬째 재운다, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	updateSleep() {
		const state = this.getState();
		if (!state.enableSleep) {
			return;
		}
		const bodyDataList = state.bodyDataList;
		const islandSleepTimeList = new System.Array(bodyDataList.length).fill(System.Number.POSITIVE_INFINITY);
		for (let bodyIndex = 0; bodyIndex < bodyDataList.length; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data === null || data.islandParent < 0) {
				continue;
			}
			const root = this.findIslandRoot(bodyIndex);
			islandSleepTimeList[root] = System.Math.min(islandSleepTimeList[root], data.sleepTime);
		}
		for (let bodyIndex = 0; bodyIndex < bodyDataList.length; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data === null || data.islandParent < 0 || !data.isAwake) {
				continue;
			}
			const root = this.findIslandRoot(bodyIndex);
			if (islandSleepTimeList[root] >= TIME_TO_SLEEP) {
				data.isAwake = false;
				data.linearVelocityX = 0;
				data.linearVelocityY = 0;
				data.angularVelocity = 0;
			}
		}
	}

	//==============================================================================
	// 속도 적분. (중력, 힘, 감쇠, 속력 한도, 동적 몸만, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	integrateVelocities() {
		const state = this.getState();
		const context = state.context;
		const subStepTime = context.subStepTime;
		const maximumLinearSpeed = context.maximumLinearSpeed;
		const maximumAngularSpeed = context.maximumAngularSpeed;
		for (let solverIndex = 0; solverIndex < state.solverBodyCount; ++solverIndex) {
			const solverBody = state.solverBodyList[solverIndex];
			const data = state.bodyDataList[solverBody.bodyIndex];
			if (data.type !== BodyType2D.dynamic) {
				continue;
			}
			const linearDampingFactor = 1 / (1 + subStepTime * data.linearDamping);
			const angularDampingFactor = 1 / (1 + subStepTime * data.angularDamping);
			const linearVelocityDeltaX = subStepTime * solverBody.inverseMassX * (data.forceX + data.mass * data.gravityScale * context.gravityX);
			const linearVelocityDeltaY = subStepTime * solverBody.inverseMassY * (data.forceY + data.mass * data.gravityScale * context.gravityY);
			const angularVelocityDelta = subStepTime * solverBody.inverseInertia * data.torque;
			let velocityX = linearVelocityDeltaX + linearDampingFactor * solverBody.linearVelocityX;
			let velocityY = linearVelocityDeltaY + linearDampingFactor * solverBody.linearVelocityY;
			let angularVelocity = angularVelocityDelta + angularDampingFactor * solverBody.angularVelocity;
			const speedSquared = velocityX * velocityX + velocityY * velocityY;
			if (speedSquared > maximumLinearSpeed * maximumLinearSpeed) {
				const ratio = maximumLinearSpeed / System.Math.sqrt(speedSquared);
				velocityX = velocityX * ratio;
				velocityY = velocityY * ratio;
			}
			if (angularVelocity * angularVelocity > maximumAngularSpeed * maximumAngularSpeed) {
				angularVelocity = angularVelocity > 0 ? maximumAngularSpeed : -maximumAngularSpeed;
			}
			solverBody.linearVelocityX = velocityX;
			solverBody.linearVelocityY = velocityY;
			solverBody.angularVelocity = angularVelocity;
		}
	}

	//==============================================================================
	// 모양이 질의 거르기를 지나는지. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeData2D } shapeData
	 * @param { QueryFilter2D } queryFilter
	 * @returns { boolean }
	 */
	isQueryPassed(shapeData, queryFilter) {
		return (shapeData.categoryBits & queryFilter.maskBits) !== 0 && (shapeData.maskBits & queryFilter.categoryBits) !== 0;
	}

	//==============================================================================
	// 광선 쏘기. (지나는 모양마다 callback, 센서는 맞지 않는다, 모양 속에서 시작하면 그 모양은 맞지 않는다, 한쪽만 막는 발판은 어느 쪽에서나 맞는다)
	// - callback(shapeId, point, normal, fraction) 이 돌려주는 값: 0 이면 멈춘다, 음수면 그 모양을 무시한다,
	//   그 밖에는 그 몫으로 광선을 줄인다. 가장 가까운 것만 원하면 fraction 을, 모두 원하면 1 을 돌려준다.
	//==============================================================================
	/**
	 * @param { Vector2 } origin 시작점.
	 * @param { Vector2 } translation 끝점까지의 이동.
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @param { Function } callback (shapeId, point, normal, fraction) => number
	 */
	castRay(origin, translation, queryFilter, callback) {
		if (!isUsableVector2D(origin) || !isUsableVector2D(translation)) {
			return;
		}
		const state = this.getState();
		this.synchronizeTransformChanges();
		const work = state.queryWork;
		const tree = state.tree;
		tree.rayCast(origin.x, origin.y, translation.x, translation.y, 0xffffffff, (proxyId, maximumFraction) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (shapeData.isSensor || !isPassed) {
				return -1;
			}
			const isHit = rayCastShape(shapeData.worldShape, origin.x, origin.y, translation.x, translation.y, maximumFraction, work);
			if (!isHit) {
				return -1;
			}
			const point = Vector2.create(work.pointX, work.pointY);
			const normal = Vector2.create(work.normalX, work.normalY);
			return callback(shapeData.id, point, normal, work.fraction);
		});
	}

	//==============================================================================
	// 가장 가까운 맞음 찾기.
	//==============================================================================
	/**
	 * @param { Vector2 } origin 시작점.
	 * @param { Vector2 } translation 끝점까지의 이동.
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @returns { RayResult2D | null } 가장 가까운 맞음. (없으면 null)
	 */
	castRayClosest(origin, translation, queryFilter) {
		let closestResult = null;
		this.castRay(origin, translation, queryFilter, (shapeId, point, normal, fraction) => {
			closestResult = new RayResult2D(shapeId, point, normal, fraction);
			return fraction;
		});
		return closestResult;
	}

	//==============================================================================
	// 광선이 지나는 모든 맞음 찾기. (모양마다 처음 맞은 하나, 가까운 것부터)
	//==============================================================================
	/**
	 * @param { Vector2 } origin 시작점.
	 * @param { Vector2 } translation 끝점까지의 이동.
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @returns { RayResult2D[] } 맞음 목록.
	 */
	castRayAll(origin, translation, queryFilter) {
		const resultList = [];
		this.castRay(origin, translation, queryFilter, (shapeId, point, normal, fraction) => {
			resultList.push(new RayResult2D(shapeId, point, normal, fraction));
			return 1;
		});
		resultList.sort((first, second) => compareHits(first.fraction, first.shapeId.getIndex(), second.fraction, second.shapeId.getIndex()));
		return resultList;
	}

	//==============================================================================
	// 모양을 옮기며 맞닿는 모양 찾기. (돌지 않고 곧게, 센서는 맞지 않는다)
	// - callback 이 돌려주는 값은 castRay 와 같다. 처음부터 겹친 모양은 몫 0 으로 맞는다.
	//==============================================================================
	/**
	 * @param { Circle2D | Capsule2D | Segment2D | Polygon2D } geometry 옮길 모양. (position, angle 기준)
	 * @param { Vector2 } position 옮길 모양의 처음 자리.
	 * @param { number } angle 옮길 모양의 돌림. (라디안)
	 * @param { Vector2 } translation 옮길 거리.
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @param { Function } callback (shapeId, point, normal, fraction) => number
	 */
	castShape(geometry, position, angle, translation, queryFilter, callback) {
		if (!isUsableVector2D(translation)) {
			return;
		}
		const state = this.getState();
		this.synchronizeTransformChanges();
		const queryData = createQueryShape(geometry, position, angle);
		if (queryData === null) {
			return;
		}
		const work = state.queryWork;
		const skin = 0.01 * state.linearSlop;
		const tree = state.tree;
		tree.boxCast(queryData.aabb, translation.x, translation.y, 0xffffffff, (proxyId, maximumFraction) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (shapeData.isSensor || !isPassed) {
				return -1;
			}
			const isHit = castShapeOnShape(shapeData.worldShape, queryData.worldShape, translation.x, translation.y, maximumFraction, skin, false, work);
			if (!isHit) {
				return -1;
			}
			const point = Vector2.create(work.pointX, work.pointY);
			const normal = Vector2.create(work.normalX, work.normalY);
			return callback(shapeData.id, point, normal, work.fraction);
		});
	}

	//==============================================================================
	// 모양을 옮겨 가장 먼저 맞닿는 것 찾기.
	//==============================================================================
	/**
	 * @param { Circle2D | Capsule2D | Segment2D | Polygon2D } geometry 옮길 모양. (position, angle 기준)
	 * @param { Vector2 } position 옮길 모양의 처음 자리.
	 * @param { number } angle 옮길 모양의 돌림. (라디안)
	 * @param { Vector2 } translation 옮길 거리.
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @returns { ShapeCastResult2D | null } 가장 먼저 맞닿는 것. (없으면 null)
	 */
	castShapeClosest(geometry, position, angle, translation, queryFilter) {
		let closestResult = null;
		this.castShape(geometry, position, angle, translation, queryFilter, (shapeId, point, normal, fraction) => {
			closestResult = new ShapeCastResult2D(shapeId, point, normal, fraction);
			return fraction;
		});
		return closestResult;
	}

	//==============================================================================
	// 모양을 옮기며 맞닿는 모든 것 찾기. (모양마다 처음 맞닿는 하나, 가까운 것부터)
	//==============================================================================
	/**
	 * @param { Circle2D | Capsule2D | Segment2D | Polygon2D } geometry 옮길 모양. (position, angle 기준)
	 * @param { Vector2 } position 옮길 모양의 처음 자리.
	 * @param { number } angle 옮길 모양의 돌림. (라디안)
	 * @param { Vector2 } translation 옮길 거리.
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @returns { ShapeCastResult2D[] } 맞닿음 목록.
	 */
	castShapeAll(geometry, position, angle, translation, queryFilter) {
		const resultList = [];
		this.castShape(geometry, position, angle, translation, queryFilter, (shapeId, point, normal, fraction) => {
			resultList.push(new ShapeCastResult2D(shapeId, point, normal, fraction));
			return 1;
		});
		resultList.sort((first, second) => compareHits(first.fraction, first.shapeId.getIndex(), second.fraction, second.shapeId.getIndex()));
		return resultList;
	}

	//==============================================================================
	// 상자와 겹치는 모양 찾기. (모양의 경계 상자로 본다, callback 이 거짓이면 멈춘다)
	//==============================================================================
	/**
	 * @param { AABB2D } aabb 찾을 상자.
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @param { Function } callback (shapeId) => boolean
	 */
	overlapAabb(aabb, queryFilter, callback) {
		const state = this.getState();
		this.synchronizeTransformChanges();
		const tree = state.tree;
		tree.query(aabb, 0xffffffff, (proxyId) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			const isOverlapped = shapeData.aabb.overlaps(aabb);
			if (!isPassed || !isOverlapped) {
				return true;
			}
			return callback(shapeData.id) !== false;
		});
	}

	//==============================================================================
	// 점을 담은 모양 찾기. (선분과 사슬은 속이 없어 찾지 않는다, callback 이 거짓이면 멈춘다)
	//==============================================================================
	/**
	 * @param { Vector2 } point 월드 점.
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @param { Function } callback (shapeId) => boolean
	 */
	overlapPoint(point, queryFilter, callback) {
		if (!isUsableVector2D(point)) {
			return;
		}
		const state = this.getState();
		this.synchronizeTransformChanges();
		const tree = state.tree;
		const pointAabb = AABB2D.create(point.x, point.y, point.x, point.y);
		tree.query(pointAabb, 0xffffffff, (proxyId) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (!isPassed) {
				return true;
			}
			const isInside = testPointInWorldShape(shapeData.worldShape, point.x, point.y);
			if (!isInside) {
				return true;
			}
			return callback(shapeData.id) !== false;
		});
	}

	//==============================================================================
	// 모양과 겹치는 모양 찾기. (닿기만 한 것은 빼고 파고든 것만, callback 이 거짓이면 멈춘다)
	//==============================================================================
	/**
	 * @param { Circle2D | Capsule2D | Segment2D | Polygon2D } geometry 질의 모양. (position, angle 기준)
	 * @param { Vector2 } position 질의 모양의 자리.
	 * @param { number } angle 질의 모양의 돌림. (라디안)
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @param { Function } callback (shapeId) => boolean
	 */
	overlapShape(geometry, position, angle, queryFilter, callback) {
		const state = this.getState();
		this.synchronizeTransformChanges();
		const queryData = createQueryShape(geometry, position, angle);
		if (queryData === null) {
			return;
		}
		const tree = state.tree;
		tree.query(queryData.aabb, 0xffffffff, (proxyId) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (!isPassed) {
				return true;
			}
			const isOverlapped = isShapeOverlapped(shapeData.worldShape, queryData.worldShape, state.queryWork);
			if (!isOverlapped) {
				return true;
			}
			return callback(shapeData.id) !== false;
		});
	}

	//==============================================================================
	// 점에서 가장 가까운 모양과 그 위의 점 찾기. (센서는 보지 않는다)
	//==============================================================================
	/**
	 * @param { Vector2 } point 월드 점.
	 * @param { number } maximumDistance 찾을 거리. (0 이상)
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @returns { ClosestPointResult2D | null } 가장 가까운 것. (없으면 null)
	 */
	findClosestPoint(point, maximumDistance, queryFilter) {
		if (!isUsableVector2D(point) || System.Number.isNaN(maximumDistance)) {
			return null;
		}
		const state = this.getState();
		this.synchronizeTransformChanges();
		const tree = state.tree;
		const work = state.queryWork.distance;
		const queryPoint = state.queryPoint;
		queryPoint.vertexX[0] = point.x;
		queryPoint.vertexY[0] = point.y;
		const reach = System.Math.max(0, maximumDistance);
		const searchAabb = AABB2D.create(point.x - reach, point.y - reach, point.x + reach, point.y + reach);
		let bestDistance = reach;
		let closestResult = null;
		tree.query(searchAabb, 0xffffffff, (proxyId) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (shapeData.isSensor || !isPassed) {
				return true;
			}
			const worldShape = shapeData.worldShape;
			computeDistance(worldShape, queryPoint, 0, 0, work);
			const distance = System.Math.max(0, work.distance - worldShape.radius);
			if (distance > bestDistance || (closestResult !== null && distance === bestDistance)) {
				return true;
			}
			bestDistance = distance;
			const closestPoint = distance > 0 ? Vector2.create(work.pointAX + worldShape.radius * work.normalX, work.pointAY + worldShape.radius * work.normalY) : Vector2.create(point.x, point.y);
			closestResult = new ClosestPointResult2D(shapeData.id, closestPoint, distance);
			return true;
		});
		return closestResult;
	}

	//==============================================================================
	// 걸어 다니는 모양을 옮기며 처음 막는 모양 찾기. (캐릭터 컨트롤러가 쓴다, 센서와 그 몸은 뺀다)
	// - 이미 닿았거나 겹친 모양은 더 파고들 때만 막는다. 한쪽만 막는 발판은 받치는 쪽에서 올 때만 막는다.
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeData2D } moverData 옮길 볼록 모양. (자리까지 옮겨 둔 것)
	 * @param { Vector2 } translation 이동.
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @param { number } ignoredBodyIndex 뺄 몸의 칸 번호. (없으면 -1)
	 * @param { boolean } isOneWayIgnored 한쪽만 막는 모양을 지나갈지.
	 * @returns { MoverHit2D | null }
	 */
	castMover(moverData, translation, queryFilter, ignoredBodyIndex, isOneWayIgnored) {
		const state = this.getState();
		this.synchronizeTransformChanges();
		const work = state.queryWork;
		const skin = 0.01 * state.linearSlop;
		const tree = state.tree;
		let closestHit = null;
		tree.boxCast(moverData.aabb, translation.x, translation.y, 0xffffffff, (proxyId, maximumFraction) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (shapeData.isSensor || !isPassed || shapeData.bodyIndex === ignoredBodyIndex || (shapeData.isOneWay && isOneWayIgnored)) {
				return -1;
			}
			if (shapeData.isOneWay) {
				// 이미 지나가는 중인 발판은 막지 않는다.
				const isDeep = computeShapePenetration(shapeData.worldShape, moverData.worldShape, work) && work.fraction > state.speculativeDistance;
				if (isDeep) {
					return -1;
				}
			}
			const isHit = castShapeOnShape(shapeData.worldShape, moverData.worldShape, translation.x, translation.y, maximumFraction, skin, true, work);
			if (!isHit || (closestHit !== null && work.fraction >= closestHit.amount)) {
				return -1;
			}
			if (shapeData.isOneWay && !isOneWaySide(shapeData, state.bodyDataList[shapeData.bodyIndex], work.normalX, work.normalY)) {
				return -1;
			}
			closestHit = new MoverHit2D(shapeData.id, work.fraction, Vector2.create(work.pointX, work.pointY), Vector2.create(work.normalX, work.normalY));
			return work.fraction;
		});
		return closestHit;
	}

	//==============================================================================
	// 걸어 다니는 모양이 가장 깊이 겹친 모양 찾기. (캐릭터 컨트롤러가 쓴다, 센서와 그 몸은 뺀다)
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeData2D } moverData 옮길 볼록 모양. (자리까지 옮겨 둔 것)
	 * @param { QueryFilter2D } queryFilter 질의 거르기.
	 * @param { number } ignoredBodyIndex 뺄 몸의 칸 번호. (없으면 -1)
	 * @param { boolean } isOneWayIgnored 한쪽만 막는 모양을 지나갈지.
	 * @returns { MoverHit2D | null }
	 */
	findMoverPenetration(moverData, queryFilter, ignoredBodyIndex, isOneWayIgnored) {
		const state = this.getState();
		this.synchronizeTransformChanges();
		const work = state.queryWork;
		const tree = state.tree;
		let deepestHit = null;
		tree.query(moverData.aabb, 0xffffffff, (proxyId) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (shapeData.isSensor || !isPassed || shapeData.bodyIndex === ignoredBodyIndex || (shapeData.isOneWay && isOneWayIgnored)) {
				return true;
			}
			const isPenetrated = computeShapePenetration(shapeData.worldShape, moverData.worldShape, work);
			if (!isPenetrated || (deepestHit !== null && work.fraction <= deepestHit.amount)) {
				return true;
			}
			if (shapeData.isOneWay && (work.fraction > state.speculativeDistance || !isOneWaySide(shapeData, state.bodyDataList[shapeData.bodyIndex], work.normalX, work.normalY))) {
				return true;
			}
			deepestHit = new MoverHit2D(shapeData.id, work.fraction, Vector2.create(work.pointX, work.pointY), Vector2.create(work.normalX, work.normalY));
			return true;
		});
		return deepestHit;
	}

	//==============================================================================
	// 모양 하나에만 광선을 쏘아 겉면의 법선 얻기. (캐릭터 컨트롤러가 모서리에 닿았을 때 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeId2D } shapeId 모양 아이디.
	 * @param { Vector2 } origin 시작점.
	 * @param { Vector2 } translation 이동.
	 * @returns { Vector2 | null } 법선. (맞지 않으면 null)
	 */
	probeShapeNormal(shapeId, origin, translation) {
		const state = this.getState();
		const shapeIndex = this.resolveShapeIndex(shapeId);
		if (shapeIndex < 0) {
			return null;
		}
		const work = state.queryWork;
		const isHit = rayCastShape(state.shapeDataList[shapeIndex].worldShape, origin.x, origin.y, translation.x, translation.y, 1, work);
		if (!isHit) {
			return null;
		}
		return Vector2.create(work.normalX, work.normalY);
	}
}

//==============================================================================
// 맞음 둘의 차례. (몫이 작은 것, 같으면 모양 번호가 작은 것 먼저, 안에서 쓴다)
//==============================================================================
/**
 * @param { number } fraction1
 * @param { number } index1
 * @param { number } fraction2
 * @param { number } index2
 * @returns { number }
 */
function compareHits(fraction1, index1, fraction2, index2) {
	if (fraction1 !== fraction2) {
		return fraction1 < fraction2 ? -1 : 1;
	}
	return index1 - index2;
}

//==============================================================================
// 같은 자리의 점인지. (안에서 쓴다)
//==============================================================================
/**
 * @param { Vector2 } point1
 * @param { Vector2 } point2
 * @returns { boolean }
 */
function isSamePoint(point1, point2) {
	return point1.x === point2.x && point1.y === point2.y;
}

//==============================================================================
// 질의 모양 만들기. (잘못된 모양이면 null, 안에서 쓴다)
//==============================================================================
/**
 * @param { Circle2D | Capsule2D | Segment2D | Polygon2D } geometry
 * @param { Vector2 } position
 * @param { number } angle
 * @returns { ShapeData2D | null }
 */
function createQueryShape(geometry, position, angle) {
	const queryData = new ShapeData2D();
	const isValid = setShapeGeometry(queryData, geometry);
	if (!isValid || !isUsableVector2D(position) || !isUsableNumber(angle)) {
		return null;
	}
	const rotation = PhysicsMath2D.computeRotation(angle);
	moveShape(queryData, position.x, position.y, rotation.cosine, rotation.sine);
	return queryData;
}

//==============================================================================
// 몸의 지금 자리를 앞 자리로 적어 두기. (안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData2D } data
 */
function savePreviousTransform(data) {
	data.previousPositionX = data.positionX;
	data.previousPositionY = data.positionY;
	data.previousRotationCosine = data.rotationCosine;
	data.previousRotationSine = data.rotationSine;
}

//==============================================================================
// 질량 중심이 그 자리에 오게 몸을 돌려 놓기. (돌림의 길이는 1 로 맞춘다, 안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData2D } data
 * @param { number } centerX
 * @param { number } centerY
 * @param { number } cosine
 * @param { number } sine
 */
function placeBody(data, centerX, centerY, cosine, sine) {
	const magnitude = System.Math.sqrt(cosine * cosine + sine * sine);
	if (magnitude > 0) {
		const inverseMagnitude = 1 / magnitude;
		data.rotationCosine = cosine * inverseMagnitude;
		data.rotationSine = sine * inverseMagnitude;
	}
	data.centerX = centerX;
	data.centerY = centerY;
	data.positionX = centerX - (data.rotationCosine * data.localCenterX - data.rotationSine * data.localCenterY);
	data.positionY = centerY - (data.rotationSine * data.localCenterX + data.rotationCosine * data.localCenterY);
}

//==============================================================================
// 몸이 걸음 동안 지나온 길 적기. (안에서 쓴다)
//==============================================================================
/**
 * @param { BodySweep2D } sweep
 * @param { BodyData2D } data
 */
function writeBodySweep(sweep, data) {
	sweep.localCenterX = data.localCenterX;
	sweep.localCenterY = data.localCenterY;
	sweep.startX = data.previousRotationCosine * data.localCenterX - data.previousRotationSine * data.localCenterY + data.previousPositionX;
	sweep.startY = data.previousRotationSine * data.localCenterX + data.previousRotationCosine * data.localCenterY + data.previousPositionY;
	sweep.endX = data.centerX;
	sweep.endY = data.centerY;
	sweep.startCosine = data.previousRotationCosine;
	sweep.startSine = data.previousRotationSine;
	sweep.endCosine = data.rotationCosine;
	sweep.endSine = data.rotationSine;
	// 돌림을 곧게 섞을 때 가장 빠른 각속도. (현의 길이 / 반각의 코사인)
	const chordX = sweep.endCosine - sweep.startCosine;
	const chordY = sweep.endSine - sweep.startSine;
	const chordSquared = chordX * chordX + chordY * chordY;
	sweep.angle = System.Math.sqrt(chordSquared) / System.Math.max(0.25, System.Math.sqrt(System.Math.max(0, 1 - 0.25 * chordSquared)));
}

//==============================================================================
// 그 법선이 한쪽만 막는 발판이 받치는 쪽인지. (법선은 발판의 바깥쪽, 안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData2D } shapeData
 * @param { BodyData2D } bodyData
 * @param { number } normalX
 * @param { number } normalY
 * @returns { boolean }
 */
function isOneWaySide(shapeData, bodyData, normalX, normalY) {
	const directionX = bodyData.rotationCosine * shapeData.oneWayX - bodyData.rotationSine * shapeData.oneWayY;
	const directionY = bodyData.rotationSine * shapeData.oneWayX + bodyData.rotationCosine * shapeData.oneWayY;
	return directionX * normalX + directionY * normalY > ONE_WAY_ALIGNMENT;
}

//==============================================================================
// 한쪽만 막는 발판이 낀 짝이 막히는 쪽으로 닿았는지. (법선은 A 에서 B 로, 안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData2D } shapeA
 * @param { ShapeData2D } shapeB
 * @param { BodyData2D } bodyA
 * @param { BodyData2D } bodyB
 * @param { number } normalX
 * @param { number } normalY
 * @returns { boolean }
 */
function isOneWayBlocked(shapeA, shapeB, bodyA, bodyB, normalX, normalY) {
	const isBlockedA = !shapeA.isOneWay || isOneWaySide(shapeA, bodyA, normalX, normalY);
	const isBlockedB = !shapeB.isOneWay || isOneWaySide(shapeB, bodyB, -normalX, -normalY);
	return isBlockedA && isBlockedB;
}

//==============================================================================
// 한쪽만 막는 발판이 이 짝을 막는지 정하고, 지나는 중이면 닿음점을 지우기. (안에서 쓴다)
// - 닿기 시작할 때 받치는 쪽에서 왔으면 막고, 떨어질 때까지 그대로 둔다. 지나던 것도 받치는 쪽으로 다 빠져나오면 그때부터 막는다.
//==============================================================================
/**
 * @param { Contact2D } contact
 * @param { ShapeData2D } shapeA
 * @param { ShapeData2D } shapeB
 * @param { BodyData2D } bodyA
 * @param { BodyData2D } bodyB
 * @param { number } timeStep
 * @param { number } tolerance
 */
function updateOneWay(contact, shapeA, shapeB, bodyA, bodyB, timeStep, tolerance) {
	const manifold = contact.manifold;
	if (manifold.pointCount === 0) {
		contact.oneWayState = OneWayState2D.none;
		return;
	}
	const normalX = manifold.normalX;
	const normalY = manifold.normalY;
	let deepest = manifold.points[0];
	if (manifold.pointCount > 1 && manifold.points[1].separation < deepest.separation) {
		deepest = manifold.points[1];
	}
	const isBlocked = isOneWayBlocked(shapeA, shapeB, bodyA, bodyB, normalX, normalY);
	if (!isBlocked) {
		contact.oneWayState = OneWayState2D.passing;
	}
	else if (contact.oneWayState === OneWayState2D.none) {
		// 앞 걸음에 받치는 쪽 바깥에 있었는지.
		const velocityAX = bodyA.linearVelocityX - bodyA.angularVelocity * (deepest.pointY - bodyA.centerY);
		const velocityAY = bodyA.linearVelocityY + bodyA.angularVelocity * (deepest.pointX - bodyA.centerX);
		const velocityBX = bodyB.linearVelocityX - bodyB.angularVelocity * (deepest.pointY - bodyB.centerY);
		const velocityBY = bodyB.linearVelocityY + bodyB.angularVelocity * (deepest.pointX - bodyB.centerX);
		const normalVelocity = normalX * (velocityBX - velocityAX) + normalY * (velocityBY - velocityAY);
		const isOutside = deepest.separation - normalVelocity * timeStep >= -tolerance;
		contact.oneWayState = isOutside ? OneWayState2D.solid : OneWayState2D.passing;
	}
	else if (deepest.separation >= 0) {
		contact.oneWayState = OneWayState2D.solid;
	}
	if (contact.oneWayState === OneWayState2D.passing) {
		manifold.pointCount = 0;
	}
}

//==============================================================================
// 하위 걸음 수를 1 부터 최대 수까지로 맞추기. (안에서 쓴다)
//==============================================================================
/**
 * @param { number } subStepCount
 * @returns { number }
 */
function limitSubStepCount(subStepCount) {
	return subStepCount >= 1 ? System.Math.min(MAXIMUM_SUB_STEP_COUNT, System.Math.floor(subStepCount)) : 1;
}
