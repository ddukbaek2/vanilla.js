//==============================================================================
// 포함 모듈 목록.
//==============================================================================
// 옮긴 원문: 걸음의 차례와 기본값은 Box2D 3 의 셈에서 옮김, MIT, THIRD_PARTY_LICENSES.md
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector3 } from "../base/vector3.js";
import { Quaternion } from "../base/quaternion.js";
import { FixedStepper } from "../misc/fixedstepper.js";
import { AABB3D } from "../base/aabb3d.js";
import { DynamicTree3D } from "../base/dynamictree3d.js";
import { makeSoftness } from "../base/softness.js";
import { ShapeType3D, Sphere3D, Capsule3D, Box3D, ConvexHull3D, TriangleMesh3D, HeightField3D } from "./geometry3d.js";
import { BodyId3D, JointId3D, ShapeId3D } from "./physicsid3d.js";
import { BodyType3D, MotionLock3D, BodyDefinition3D, BodyData3D, Body3D, applyMotionLocks, setBodyRotation, updateBodyTransform } from "./body3d.js";
import { chooseNumber, chooseUsableNumber, invertSymmetric, isUsableNumber, isUsableRotation, isUsableVector, writeRotationMatrix } from "./physicsmath3d.js";
import { ShapeDefinition3D, QueryFilter3D, ShapeData3D, Shape3D, setShapeGeometry, computeShapeMass, computeShapeExtent, computeShapeCoreRadius, moveShape, queryShapeTriangles, loadShapeTriangle, findClosestPointOnShape, shouldFiltersCollide } from "./shape3d.js";
import { CollisionWork3D, CONTACT_POINT_STRIDE, collideConvexShapes, reduceContactPoints } from "./narrowphase3d.js";
import { TriangleWork3D, appendToCluster, collideTriangle, compactCluster, getClusterBase } from "./trianglecollision3d.js";
import { BODY_ROTATION, BODY_STRIDE, MANIFOLD_STRIDE, Contact3D, Manifold3D, StepContext3D, applyManifoldRestitution, integrateBodyPosition, integrateBodyVelocity, loadSolverBody, loadStaticSolverBody, orderContacts, prepareManifold, solveManifold, storeManifoldImpulses, warmStartManifold } from "./solver3d.js";
import { JOINT_MODE_RELAX, JOINT_MODE_SOLVE, JOINT_MODE_WARM_START, BallJointDefinition3D, DistanceJointDefinition3D, HingeJointDefinition3D, Joint3D, JointData3D, JointType3D, MotorJointDefinition3D, MouseJointDefinition3D, SliderJointDefinition3D, WeldJointDefinition3D, WheelJointDefinition3D, computeAnchorDistance, computeAxisTranslation, computeHingeAngle, computeSteeringAngle, computeTwistAngle, measureJoint, prepareJoint, solveJoint } from "./joint3d.js";
import { BodySweep3D, QueryWork3D, castShapeOnShape, computeShapeImpact, computeShapePenetration, isShapeOverlapped, rayCastShape } from "./query3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 닿음 짝 열쇠의 위쪽 배수. (작은 모양 번호 x 이 값 + 큰 모양 번호)
const CONTACT_KEY_MULTIPLIER = 4294967296;
// 한 하위 걸음에 도는 가장 큰 각도.
const MAXIMUM_ROTATION = 0.25 * System.Math.PI;
// 잠들기 전에 가만히 있어야 하는 시간. (초)
const TIME_TO_SLEEP = 0.5;
// 앞 걸음의 매니폴드와 이어 보는 법선 기울기의 코사인.
const MATCH_ALIGNMENT = 0.9;
// 두 몸이 이만큼(허용 오차에 대한 비) 넘게 움직이기 전에는 지난번에 고른 기준 면을 다시 쓴다.
const CACHE_MOTION = 0.5;
// 순간 이동한 몸의 움직인 거리에 더하는 값. (고른 면을 다시 쓰지 않게)
const TELEPORT_MOTION = 1000;
// 한 걸음을 나누는 하위 걸음의 최대 수. (이보다 많이 청하면 이 수로 나눈다)
const MAXIMUM_SUB_STEP_COUNT = 256;


//==============================================================================
// 월드 정의. (PhysicsWorld3D 에 넘기는 값)
// - lengthUnitsPerMeter 는 1 미터가 몇 길이 단위인지다. 허용 오차(0.005 m), 앞질러 보기 거리, 뚱뚱한 상자 여유, 잠들 속력 같은 안쪽 길이와 아래 기본값이 이 값에 맞춰진다.
// - 3D 는 y 가 위라서 기본 중력은 (0, -10 x lengthUnitsPerMeter, 0) 이다.
//==============================================================================
/**
 * @example <caption>1 미터가 1 인 월드 정의</caption>
 * import { WorldDefinition3D } from "./vanilla.js";
 *
 * const worldDefinition = new WorldDefinition3D(1);
 * console.log(worldDefinition.gravity.y, worldDefinition.restitutionThreshold, worldDefinition.contactHertz);
 */
export class WorldDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ lengthUnitsPerMeter; // 1 미터의 길이 단위 수.
	/** @type { Vector3 } */ gravity; // 중력 가속도. (길이 단위 / 초의 제곱)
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
	// 생성. (2D 물리와 같은 기본값을 lengthUnitsPerMeter 에 맞춘다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { number } lengthUnitsPerMeter 1 미터의 길이 단위 수. (기본 1, 0 보다 커야 한다)
	 */
	constructor(lengthUnitsPerMeter = 1) {
		super();
		const unitsPerMeter = lengthUnitsPerMeter > 0 && isUsableNumber(lengthUnitsPerMeter) ? lengthUnitsPerMeter : 1;
		this.lengthUnitsPerMeter = unitsPerMeter;
		this.gravity = Vector3.create(0, -10 * unitsPerMeter, 0);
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
 * @example <caption>닿기 시작한 짝 세기</caption>
 * import { BodyDefinition3D, BodyType3D, Box3D, PhysicsWorld3D, ShapeDefinition3D, Sphere3D, Vector3, WorldDefinition3D } from "./vanilla.js";
 *
 * const world = new PhysicsWorld3D(new WorldDefinition3D(1));
 * const groundId = world.createBody(new BodyDefinition3D());
 * world.createShape(groundId, new ShapeDefinition3D(), Box3D.makeBox(5, 0.5, 5));
 * const ballDefinition = new BodyDefinition3D();
 * ballDefinition.type = BodyType3D.dynamic;
 * ballDefinition.position = Vector3.create(0, 1, 0);
 * const ballId = world.createBody(ballDefinition);
 * world.createShape(ballId, new ShapeDefinition3D(), Sphere3D.create(Vector3.zero(), 0.25));
 * let beginCount = 0;
 * for (let index = 0; index < 60; ++index) {
 * 	world.step(1 / 60, 4);
 * 	beginCount += world.getContactBeginEvents().length;
 * }
 * console.log(beginCount);
 */
export class ContactEvent3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId3D } */ shapeIdA; // 첫 모양.
	/** @type { ShapeId3D } */ shapeIdB; // 둘째 모양.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId3D } shapeIdA 첫 모양.
	 * @param { ShapeId3D } shapeIdB 둘째 모양.
	 */
	constructor(shapeIdA, shapeIdB) {
		super();
		this.shapeIdA = shapeIdA;
		this.shapeIdB = shapeIdB;
	}
}


//==============================================================================
// 세게 부딪힌 사건. (소리나 파편을 낼 때)
// - ShapeDefinition3D.enableHitEvents 를 켠 모양이 WorldDefinition3D.hitEventThreshold 보다 빠르게 부딪힌 걸음에 난다.
//==============================================================================
/**
 * @example <caption>맞은 속력 읽기</caption>
 * import { ContactHitEvent3D, ShapeId3D, Vector3 } from "./vanilla.js";
 *
 * const hitEvent = new ContactHitEvent3D(new ShapeId3D(0, 0), new ShapeId3D(1, 0), Vector3.zero(), Vector3.create(0, 1, 0), 4.5, 9);
 * console.log(hitEvent.approachSpeed, hitEvent.impulse);
 */
export class ContactHitEvent3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId3D } */ shapeIdA; // 첫 모양.
	/** @type { ShapeId3D } */ shapeIdB; // 둘째 모양.
	/** @type { Vector3 } */ point; // 부딪힌 자리. (월드, 접점들의 가운데)
	/** @type { Vector3 } */ normal; // 첫 모양에서 둘째 모양으로 가는 법선.
	/** @type { number } */ approachSpeed; // 다가오던 속력.
	/** @type { number } */ impulse; // 그 걸음의 법선 충격.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId3D } shapeIdA 첫 모양.
	 * @param { ShapeId3D } shapeIdB 둘째 모양.
	 * @param { Vector3 } point 부딪힌 자리.
	 * @param { Vector3 } normal 법선.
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
 * import { SensorEvent3D, ShapeId3D } from "./vanilla.js";
 *
 * const sensorEvent = new SensorEvent3D(new ShapeId3D(0, 0), new ShapeId3D(1, 0));
 * console.log(sensorEvent.sensorShapeId.getIndex(), sensorEvent.visitorShapeId.getIndex());
 */
export class SensorEvent3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId3D } */ sensorShapeId; // 센서 모양.
	/** @type { ShapeId3D } */ visitorShapeId; // 들어오거나 나간 모양.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId3D } sensorShapeId 센서 모양.
	 * @param { ShapeId3D } visitorShapeId 들어오거나 나간 모양.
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
 * import { RayResult3D, ShapeId3D, Vector3 } from "./vanilla.js";
 *
 * const rayResult = new RayResult3D(new ShapeId3D(0, 0), Vector3.create(1, 2, 3), Vector3.create(0, 1, 0), 0.5);
 * console.log(rayResult.point.x, rayResult.normal.y, rayResult.fraction);
 */
export class RayResult3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId3D } */ shapeId; // 맞은 모양.
	/** @type { Vector3 } */ point; // 맞은 점. (월드)
	/** @type { Vector3 } */ normal; // 맞은 겉면의 바깥쪽 법선.
	/** @type { number } */ fraction; // 광선 위 몫. (0 이면 시작점, 1 이면 끝점)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId3D } shapeId 맞은 모양.
	 * @param { Vector3 } point 맞은 점.
	 * @param { Vector3 } normal 법선.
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
 * import { ShapeCastResult3D, ShapeId3D, Vector3 } from "./vanilla.js";
 *
 * const castResult = new ShapeCastResult3D(new ShapeId3D(0, 0), Vector3.create(1, 2, 3), Vector3.create(0, 1, 0), 0.25);
 * console.log(castResult.fraction);
 */
export class ShapeCastResult3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId3D } */ shapeId; // 맞은 모양.
	/** @type { Vector3 } */ point; // 맞닿은 점. (맞은 모양 위, 월드)
	/** @type { Vector3 } */ normal; // 맞은 겉면의 바깥쪽 법선.
	/** @type { number } */ fraction; // 옮긴 거리의 몫. (이 몫만큼 옮기면 맞닿는다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId3D } shapeId 맞은 모양.
	 * @param { Vector3 } point 맞닿은 점.
	 * @param { Vector3 } normal 법선.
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
 * import { ClosestPointResult3D, ShapeId3D, Vector3 } from "./vanilla.js";
 *
 * const closestResult = new ClosestPointResult3D(new ShapeId3D(0, 0), Vector3.create(1, 0, 0), 2);
 * console.log(closestResult.point.x, closestResult.distance);
 */
export class ClosestPointResult3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { ShapeId3D } */ shapeId; // 가장 가까운 모양.
	/** @type { Vector3 } */ point; // 그 모양에서 가장 가까운 점. (월드, 물은 점이 속에 들었으면 그 점)
	/** @type { number } */ distance; // 물은 점까지의 거리. (속에 들었으면 0)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeId3D } shapeId 가장 가까운 모양.
	 * @param { Vector3 } point 가장 가까운 점.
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
export class MoverHit3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { ShapeId3D } shapeId 모양 아이디.
	 * @param { number } amount 쓸기면 몫, 겹침이면 깊이.
	 * @param { Vector3 } point 모양 위의 점.
	 * @param { Vector3 } normal 모양의 바깥 방향.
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
class WorldState3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.lengthUnitsPerMeter = 1;
		this.gravityX = 0;
		this.gravityY = 0;
		this.gravityZ = 0;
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
		this.tree = new DynamicTree3D();
		this.moveBuffer = [];
		this.shapeMovedList = [];
		this.pairKeyList = [];
		// 걸음 동안 쓰는 자리. (걸음마다 새로 만들지 않는다)
		this.context = new StepContext3D();
		this.collisionWork = new CollisionWork3D();
		this.triangleWork = new TriangleWork3D();
		this.queryWork = new QueryWork3D();
		this.sweep = new BodySweep3D();
		this.oldManifoldCount = 0;
		this.oldManifolds = [];
		this.solverBodyCount = 0;
		this.solverBodyIndexList = [];
		this.solverBodies = new System.Float64Array(BODY_STRIDE);
		this.constraintCount = 0;
		this.constraints = new System.Float64Array(0);
		this.constraintBodies = new System.Int32Array(0); // 매니폴드마다 두 몸의 첫 칸.
		this.constraintPointCounts = new System.Int32Array(0);
		this.touchingContactList = []; // 이번 걸음에 풀 닿음. (닿음 칸 차례)
		this.activeContactList = []; // 이번 걸음에 풀 닿음. (푸는 차례)
		this.contactPairs = new System.Int32Array(0); // 풀 닿음마다 두 몸의 풀이 칸.
		this.contactOrder = new System.Int32Array(0);
		this.bodyLevels = new System.Int32Array(0); // 풀이 칸마다 안 움직이는 몸에서의 층.
		this.levelStarts = new System.Int32Array(0);
		this.activeJointList = [];
		this.fastBodyList = [];
		this.islandAwakeList = new System.Uint8Array(0);
		this.islandSleepTimeList = new System.Float64Array(0);
		this.matrix = new System.Float64Array(9);
		this.contactBeginEventList = [];
		this.contactEndEventList = [];
		this.pendingContactEndEventList = []; // 다음 step 이 끝날 때 보일 닿기 끝 사건. (걸음 사이에 모양을 없애 끝난 것부터)
		this.contactHitEventList = [];
		this.sensorBeginEventList = [];
		this.sensorEndEventList = [];
		this.pendingSensorEndEventList = [];
		this.fixedStepper = new FixedStepper(1 / 60, 5);
		this.subStepCount = 4;
		this.interpolationAlpha = 1;
	}
}


//==============================================================================
// 3D 물리 월드.
// - 강체(정적, 운동학, 동적), 모양(공, 캡슐, 상자, 볼록 다면체, 삼각형 메시, 높이판), 이음매(거리, 공, 경첩, 미닫이, 고정, 바퀴, 모터, 마우스)를 들고 걸음을 돌린다. 메시와 높이판은 동적 몸에 붙이지 못한다.
//   기능은 유니티 Rigidbody 와 Collider, 언리얼 Chaos 강체, 고도 RigidBody3D 의 바닥을 기준으로 했다.
// - 넓은 단계는 동적 AABB 나무(DynamicTree3D), 좁은 단계는 거리(GJK)와 분리축, 면 자르기, 풀이기는 2D 물리와 같은 부드러운 걸음이다.
//   붙어 있는 몸끼리 섬으로 묶어 가만히 있으면 섬째 재운다. 빠른 몸은 정적 모양을 뚫지 않게 맞닿는 때를 찾아 멈춘다.
// - 결정론: 셈은 모두 f64 이고 삼각 함수는 직접 짰다. 같은 차례로 만들고 같은 step 을 부르면 러스트 vanilla-engine 의 같은 월드와 결과가 비트까지 같다.
// - step(timeStep, subStepCount) 는 그 시간만큼 한 걸음, advance(timeDelta) 는 고정 걸음(FixedStepper)으로 쌓아 돌리고 그리기 보간 몫을 돌려준다.
// - 사건(닿음 시작과 끝, 세게 부딪힘, 센서 들어옴과 나감)은 step 마다 새로 모이고 다음 step 까지 읽을 수 있다.
//==============================================================================
/**
 * @example <caption>상자를 떨어뜨려 땅에 쌓기</caption>
 * import { BodyDefinition3D, BodyType3D, Box3D, PhysicsWorld3D, ShapeDefinition3D, Vector3, WorldDefinition3D } from "./vanilla.js";
 *
 * const world = new PhysicsWorld3D(new WorldDefinition3D(1));
 * const groundDefinition = new BodyDefinition3D();
 * groundDefinition.position = Vector3.create(0, -0.5, 0);
 * const groundId = world.createBody(groundDefinition);
 * world.createShape(groundId, new ShapeDefinition3D(), Box3D.makeBox(10, 0.5, 10));
 * const boxIdList = [];
 * for (let index = 0; index < 3; ++index) {
 * 	const bodyDefinition = new BodyDefinition3D();
 * 	bodyDefinition.type = BodyType3D.dynamic;
 * 	bodyDefinition.position = Vector3.create(0, 0.5 + index * 1.1, 0);
 * 	const bodyId = world.createBody(bodyDefinition);
 * 	world.createShape(bodyId, new ShapeDefinition3D(), Box3D.makeBox(0.5, 0.5, 0.5));
 * 	boxIdList.push(bodyId);
 * }
 * for (let index = 0; index < 180; ++index) {
 * 	world.step(1 / 60, 4);
 * }
 * const topBody = world.getBody(boxIdList[2]);
 * console.log(topBody.getPosition().y.toFixed(2), topBody.isAwake());
 */
export class PhysicsWorld3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WorldState3D } */ #state;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WorldDefinition3D } worldDefinition 월드 정의. (없으면 기본값)
	 */
	constructor(worldDefinition = new WorldDefinition3D()) {
		super();
		const state = new WorldState3D();
		this.#state = state;
		const unitsPerMeter = worldDefinition.lengthUnitsPerMeter > 0 && isUsableNumber(worldDefinition.lengthUnitsPerMeter) ? worldDefinition.lengthUnitsPerMeter : 1;
		const fallback = new WorldDefinition3D(unitsPerMeter);
		const gravity = isUsableVector(worldDefinition.gravity) ? worldDefinition.gravity : fallback.gravity;
		state.lengthUnitsPerMeter = unitsPerMeter;
		state.gravityX = gravity.x;
		state.gravityY = gravity.y;
		state.gravityZ = gravity.z;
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
		loadStaticSolverBody(state.solverBodies);
	}

	//==============================================================================
	// 월드 상태 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { WorldState3D }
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
	 * @param { Vector3 } gravity 중력 가속도.
	 */
	setGravity(gravity) {
		if (!isUsableVector(gravity)) {
			return;
		}
		const state = this.getState();
		state.gravityX = gravity.x;
		state.gravityY = gravity.y;
		state.gravityZ = gravity.z;
	}

	//==============================================================================
	// 중력 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 중력 가속도.
	 */
	getGravity() {
		const state = this.getState();
		return Vector3.create(state.gravityX, state.gravityY, state.gravityZ);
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
			for (let bodyIndex = 0; bodyIndex < state.bodyDataList.length; ++bodyIndex) {
				if (state.bodyDataList[bodyIndex] !== null) {
					this.wakeBodyIndex(bodyIndex);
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
	 * @returns { DynamicTree3D } 모양의 뚱뚱한 상자를 든 나무.
	 */
	getBroadPhaseTree() {
		const state = this.getState();
		return state.tree;
	}

	//==============================================================================
	// 몸 만들기.
	//==============================================================================
	/**
	 * @param { BodyDefinition3D } bodyDefinition 몸 정의.
	 * @returns { BodyId3D } 새 몸의 아이디.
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
		const data = new BodyData3D();
		data.id = new BodyId3D(index, generation);
		data.type = bodyDefinition.type;
		const position = isUsableVector(bodyDefinition.position) ? bodyDefinition.position : Vector3.zero();
		data.positionX = position.x;
		data.positionY = position.y;
		data.positionZ = position.z;
		setBodyRotation(data, bodyDefinition.rotation.x, bodyDefinition.rotation.y, bodyDefinition.rotation.z, bodyDefinition.rotation.w);
		savePreviousTransform(data);
		updateBodyTransform(data);
		data.motionLocks = bodyDefinition.motionLocks & 63;
		if (data.type !== BodyType3D.static) {
			const linearVelocity = isUsableVector(bodyDefinition.linearVelocity) ? bodyDefinition.linearVelocity : Vector3.zero();
			const angularVelocity = isUsableVector(bodyDefinition.angularVelocity) ? bodyDefinition.angularVelocity : Vector3.zero();
			data.linearVelocityX = linearVelocity.x;
			data.linearVelocityY = linearVelocity.y;
			data.linearVelocityZ = linearVelocity.z;
			data.angularVelocityX = angularVelocity.x;
			data.angularVelocityY = angularVelocity.y;
			data.angularVelocityZ = angularVelocity.z;
			applyMotionLocks(data);
		}
		data.linearDamping = System.Math.max(0, chooseNumber(bodyDefinition.linearDamping, 0));
		data.angularDamping = System.Math.max(0, chooseNumber(bodyDefinition.angularDamping, 0));
		data.gravityScale = chooseUsableNumber(bodyDefinition.gravityScale, 1);
		data.enableSleep = bodyDefinition.enableSleep;
		data.isAwake = data.type !== BodyType3D.static && bodyDefinition.isAwake;
		data.isBullet = bodyDefinition.isBullet;
		data.userData = bodyDefinition.userData;
		state.bodyDataList[index] = data;
		state.bodyList[index] = new Body3D(data);
		this.updateBodyMass(index);
		return data.id;
	}

	//==============================================================================
	// 몸 없애기. (붙은 이음매와 모양도 없앤다)
	//==============================================================================
	/**
	 * @param { BodyId3D } bodyId 없앨 몸.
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
	 * - 삼각형 메시나 높이맵이 붙은 몸은 동적 몸이 되지 못한다. (createShape 와 같은 한도)
	 * @param { BodyId3D } bodyId 몸 아이디.
	 * @param { number } type BodyType3D 값.
	 * @returns { boolean } 그 종류가 되었으면 참. (이미 그 종류여도 참, 몸이 없거나 될 수 없는 종류면 거짓)
	 * @example
	 * import { BodyDefinition3D, BodyType3D, Box3D, PhysicsWorld3D, ShapeDefinition3D, WorldDefinition3D } from "./vanilla.js";
	 *
	 * const world = new PhysicsWorld3D(new WorldDefinition3D());
	 * const crateId = world.createBody(new BodyDefinition3D());
	 * world.createShape(crateId, new ShapeDefinition3D(), Box3D.makeBox(0.5, 0.5, 0.5));
	 * world.advance(0.5);
	 * console.log(world.getBody(crateId).getPosition().y); // 0
	 * world.setBodyType(crateId, BodyType3D.dynamic);
	 * world.advance(0.5);
	 * console.log(world.getBody(crateId).getPosition().y < 0); // true
	 */
	setBodyType(bodyId, type) {
		const state = this.getState();
		const index = this.resolveBodyIndex(bodyId);
		if (index < 0 || (type !== BodyType3D.static && type !== BodyType3D.kinematic && type !== BodyType3D.dynamic)) {
			return false;
		}
		const data = state.bodyDataList[index];
		if (data.type === type) {
			return true;
		}
		if (type === BodyType3D.dynamic && data.shapeIdList.some((shapeId) => isStaticOnlyShape(state.shapeDataList[shapeId.getIndex()].type))) {
			return false;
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
		data.isAwake = type !== BodyType3D.static;
		data.sleepTime = 0;
		if (type === BodyType3D.static) {
			data.linearVelocityX = 0;
			data.linearVelocityY = 0;
			data.linearVelocityZ = 0;
			data.angularVelocityX = 0;
			data.angularVelocityY = 0;
			data.angularVelocityZ = 0;
		}
		if (type !== BodyType3D.dynamic) {
			data.forceX = 0;
			data.forceY = 0;
			data.forceZ = 0;
			data.torqueX = 0;
			data.torqueY = 0;
			data.torqueZ = 0;
		}
		this.updateBodyMass(index);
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
	 * @param { BodyId3D } bodyId
	 * @returns { number }
	 */
	resolveBodyIndex(bodyId) {
		const state = this.getState();
		if (!(bodyId instanceof BodyId3D)) {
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
	 * @param { BodyId3D } bodyId 몸 아이디.
	 * @returns { Body3D | null } 몸. (없으면 null)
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
	 * @returns { BodyId3D[] } 몸 아이디 목록.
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
	// 몸의 질량, 질량 중심, 관성 텐서 다시 셈. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } bodyIndex
	 */
	updateBodyMass(bodyIndex) {
		const state = this.getState();
		const data = state.bodyDataList[bodyIndex];
		data.mass = 0;
		data.inverseMass = 0;
		for (let index = 0; index < 6; ++index) {
			data.localInertia[index] = 0;
			data.localInverseInertia[index] = 0;
		}
		data.isGyroscopic = false;
		data.maximumExtent = 0;
		data.coreRadius = System.Number.MAX_VALUE;
		const oldCenterX = data.centerX;
		const oldCenterY = data.centerY;
		const oldCenterZ = data.centerZ;
		data.localCenterX = 0;
		data.localCenterY = 0;
		data.localCenterZ = 0;
		if (data.type === BodyType3D.dynamic) {
			const massList = [];
			let mass = 0;
			let centerX = 0;
			let centerY = 0;
			let centerZ = 0;
			for (const shapeId of data.shapeIdList) {
				const shapeData = state.shapeDataList[shapeId.getIndex()];
				if (shapeData.density === 0) {
					continue;
				}
				const massData = computeShapeMass(shapeData);
				massList.push(massData);
				mass += massData[0];
				centerX += massData[0] * massData[1];
				centerY += massData[0] * massData[2];
				centerZ += massData[0] * massData[3];
			}
			if (mass > 0) {
				data.mass = mass;
				data.inverseMass = 1 / mass;
				centerX = centerX * data.inverseMass;
				centerY = centerY * data.inverseMass;
				centerZ = centerZ * data.inverseMass;
				// 모양마다의 관성을 몸의 질량 중심으로 옮겨 더한다. (평행축)
				const inertia = data.localInertia;
				for (const massData of massList) {
					const offsetX = massData[1] - centerX;
					const offsetY = massData[2] - centerY;
					const offsetZ = massData[3] - centerZ;
					inertia[0] += massData[4] + massData[0] * (offsetY * offsetY + offsetZ * offsetZ);
					inertia[1] += massData[5] + massData[0] * (offsetX * offsetX + offsetZ * offsetZ);
					inertia[2] += massData[6] + massData[0] * (offsetX * offsetX + offsetY * offsetY);
					inertia[3] += massData[7] - massData[0] * offsetX * offsetY;
					inertia[4] += massData[8] - massData[0] * offsetX * offsetZ;
					inertia[5] += massData[9] - massData[0] * offsetY * offsetZ;
				}
				invertSymmetric(inertia, data.localInverseInertia);
				const average = (inertia[0] + inertia[1] + inertia[2]) / 3;
				let difference = 0;
				for (let index = 0; index < 6; ++index) {
					difference = System.Math.max(difference, System.Math.abs(index < 3 ? inertia[index] - average : inertia[index]));
				}
				data.isGyroscopic = difference > 0.000001 * average;
				data.localCenterX = centerX;
				data.localCenterY = centerY;
				data.localCenterZ = centerZ;
			}
			else {
				// 질량이 없는 동적 몸은 1 로 둔다. (떨어지기는 하되 돌지 않는다)
				data.mass = 1;
				data.inverseMass = 1;
			}
		}
		updateBodyTransform(data);
		// 질량 중심이 옮겨졌으면 원점의 속도가 그대로이게 질량 중심 속도를 고친다.
		const shiftX = data.centerX - oldCenterX;
		const shiftY = data.centerY - oldCenterY;
		const shiftZ = data.centerZ - oldCenterZ;
		data.linearVelocityX += data.angularVelocityY * shiftZ - data.angularVelocityZ * shiftY;
		data.linearVelocityY += data.angularVelocityZ * shiftX - data.angularVelocityX * shiftZ;
		data.linearVelocityZ += data.angularVelocityX * shiftY - data.angularVelocityY * shiftX;
		for (const shapeId of data.shapeIdList) {
			const shapeData = state.shapeDataList[shapeId.getIndex()];
			data.maximumExtent = System.Math.max(data.maximumExtent, computeShapeExtent(shapeData, data.localCenterX, data.localCenterY, data.localCenterZ));
			if (!shapeData.isSensor) {
				data.coreRadius = System.Math.min(data.coreRadius, computeShapeCoreRadius(shapeData));
			}
		}
	}

	//==============================================================================
	// 모양 만들기.
	//==============================================================================
	/**
	 * @param { BodyId3D } bodyId 붙일 몸.
	 * @param { ShapeDefinition3D } shapeDefinition 모양 정의.
	 * @param { Sphere3D | Capsule3D | Box3D | ConvexHull3D | TriangleMesh3D | HeightField3D } geometry 모양. (몸 기준)
	 * @returns { ShapeId3D | null } 새 모양 아이디. (몸이 없거나, 모양이 잘못됐거나, 동적 몸에 메시나 높이판을 붙이면 null)
	 */
	createShape(bodyId, shapeDefinition, geometry) {
		const state = this.getState();
		const bodyIndex = this.resolveBodyIndex(bodyId);
		if (bodyIndex < 0) {
			return null;
		}
		const data = new ShapeData3D();
		const isValid = setShapeGeometry(data, geometry);
		if (!isValid) {
			return null;
		}
		const bodyData = state.bodyDataList[bodyIndex];
		if (bodyData.type === BodyType3D.dynamic && isStaticOnlyShape(data.type)) {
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
		data.id = new ShapeId3D(index, generation);
		data.bodyIndex = bodyIndex;
		data.density = System.Math.max(0, chooseUsableNumber(shapeDefinition.density, 1));
		data.friction = System.Math.max(0, chooseUsableNumber(shapeDefinition.friction, 0.6));
		data.restitution = System.Math.max(0, chooseUsableNumber(shapeDefinition.restitution, 0));
		data.rollingResistance = System.Math.max(0, chooseUsableNumber(shapeDefinition.rollingResistance, 0));
		data.categoryBits = shapeDefinition.filter.categoryBits >>> 0;
		data.maskBits = shapeDefinition.filter.maskBits >>> 0;
		data.groupIndex = shapeDefinition.filter.groupIndex;
		data.isSensor = shapeDefinition.isSensor;
		data.enableSensorEvents = shapeDefinition.enableSensorEvents;
		data.enableContactEvents = shapeDefinition.enableContactEvents;
		data.enableHitEvents = shapeDefinition.enableHitEvents;
		data.userData = shapeDefinition.userData;
		state.shapeDataList[index] = data;
		state.shapeList[index] = new Shape3D(data, bodyData.id);
		bodyData.shapeIdList.push(data.id);

		moveShape(data, bodyData.positionX, bodyData.positionY, bodyData.positionZ, bodyData.matrix);
		const margin = bodyData.type === BodyType3D.static ? 0 : state.aabbMargin;
		data.fatAabb.set(data.aabb.minX - margin, data.aabb.minY - margin, data.aabb.minZ - margin, data.aabb.maxX + margin, data.aabb.maxY + margin, data.aabb.maxZ + margin);
		data.proxyId = state.tree.createProxy(data.fatAabb, 0xffffffff, index);
		state.shapeMovedList[index] = false;
		this.pushMovedShape(index);
		this.updateBodyMass(bodyIndex);
		return data.id;
	}

	//==============================================================================
	// 모양 없애기. (닿음을 지우고 몸의 질량을 다시 셈한다)
	//==============================================================================
	/**
	 * @param { ShapeId3D } shapeId 없앨 모양.
	 */
	destroyShape(shapeId) {
		this.destroyShapeInternal(shapeId, true);
	}

	//==============================================================================
	// 모양 없애기. (updateMass 가 거짓이면 질량을 다시 셈하지 않는다, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeId3D } shapeId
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
	 * @param { ShapeId3D } shapeId
	 * @returns { number }
	 */
	resolveShapeIndex(shapeId) {
		const state = this.getState();
		if (!(shapeId instanceof ShapeId3D)) {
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
	 * @param { ShapeId3D } shapeId 모양 아이디.
	 * @returns { Shape3D | null } 모양. (없으면 null)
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
		if (data === null || data.type === BodyType3D.static) {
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
	 * @param { Vector3 } localAnchorA 첫 몸 기준 닻. (마우스 이음매는 정의에 없다)
	 * @returns { JointData3D | null }
	 */
	createJointInternal(type, definition, localAnchorA = definition.localAnchorA) {
		const state = this.getState();
		const bodyIndexA = this.resolveBodyIndex(definition.bodyIdA);
		const bodyIndexB = this.resolveBodyIndex(definition.bodyIdB);
		if (bodyIndexA < 0 || bodyIndexB < 0 || bodyIndexA === bodyIndexB || !isUsableVector(localAnchorA) || !isUsableVector(definition.localAnchorB)) {
			return null;
		}
		const hasRotation = type !== JointType3D.distance && type !== JointType3D.mouse;
		if (hasRotation && (!isUsableRotation(definition.localRotationA) || !isUsableRotation(definition.localRotationB))) {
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
		const bodyA = state.bodyDataList[bodyIndexA];
		const bodyB = state.bodyDataList[bodyIndexB];
		const data = new JointData3D();
		data.id = new JointId3D(index, state.jointGenerationList[index]);
		data.type = type;
		data.bodyIndexA = bodyIndexA;
		data.bodyIndexB = bodyIndexB;
		data.bodyIdA = bodyA.id;
		data.bodyIdB = bodyB.id;
		data.localAnchorAX = localAnchorA.x;
		data.localAnchorAY = localAnchorA.y;
		data.localAnchorAZ = localAnchorA.z;
		data.localAnchorBX = definition.localAnchorB.x;
		data.localAnchorBY = definition.localAnchorB.y;
		data.localAnchorBZ = definition.localAnchorB.z;
		if (hasRotation) {
			data.localRotationAX = definition.localRotationA.x;
			data.localRotationAY = definition.localRotationA.y;
			data.localRotationAZ = definition.localRotationA.z;
			data.localRotationAW = definition.localRotationA.w;
			data.localRotationBX = definition.localRotationB.x;
			data.localRotationBY = definition.localRotationB.y;
			data.localRotationBZ = definition.localRotationB.z;
			data.localRotationBW = definition.localRotationB.w;
		}
		data.collideConnected = definition.collideConnected;
		data.userData = definition.userData;
		state.jointDataList[index] = data;
		state.jointList[index] = new Joint3D(data);
		bodyA.jointIndexList.push(index);
		bodyB.jointIndexList.push(index);

		// 서로 부딪히지 않는 이음매면 이미 있는 두 몸 사이 닿음을 지운다.
		if (!data.collideConnected) {
			for (let contactIndex = 0; contactIndex < state.contactList.length; ++contactIndex) {
				const contact = state.contactList[contactIndex];
				const isPair = (contact.bodyIndexA === bodyIndexA && contact.bodyIndexB === bodyIndexB) || (contact.bodyIndexA === bodyIndexB && contact.bodyIndexB === bodyIndexA);
				if (contact.isAlive && isPair) {
					this.destroyContact(contactIndex);
				}
			}
		}
		this.wakeBodyIndex(bodyIndexA);
		this.wakeBodyIndex(bodyIndexB);
		return data;
	}

	//==============================================================================
	// 거리 이음매 만들기.
	//==============================================================================
	/**
	 * @param { DistanceJointDefinition3D } definition 거리 이음매 정의.
	 * @returns { JointId3D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createDistanceJoint(definition) {
		const data = this.createJointInternal(JointType3D.distance, definition);
		if (data === null) {
			return null;
		}
		const state = this.getState();
		data.restLength = System.Math.max(state.linearSlop, chooseUsableNumber(definition.length, 1));
		data.minLength = System.Math.max(0, System.Math.min(chooseNumber(definition.minLength, 0), chooseNumber(definition.maxLength, 0)));
		data.maxLength = System.Math.max(chooseNumber(definition.minLength, 0), chooseNumber(definition.maxLength, 0));
		data.enableSpring = definition.enableSpring;
		data.hertz = System.Math.max(0, chooseUsableNumber(definition.hertz, 0));
		data.dampingRatio = System.Math.max(0, chooseUsableNumber(definition.dampingRatio, 0));
		data.enableLimit = definition.enableLimit;
		return data.id;
	}

	//==============================================================================
	// 공 이음매 만들기.
	//==============================================================================
	/**
	 * @param { BallJointDefinition3D } definition 공 이음매 정의.
	 * @returns { JointId3D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createBallJoint(definition) {
		const data = this.createJointInternal(JointType3D.ball, definition);
		if (data === null) {
			return null;
		}
		data.enableConeLimit = definition.enableConeLimit;
		data.coneAngle = System.Math.max(0, chooseNumber(definition.coneAngle, 0));
		data.enableLimit = definition.enableTwistLimit;
		data.lowerLimit = System.Math.min(chooseNumber(definition.lowerTwistAngle, 0), chooseNumber(definition.upperTwistAngle, 0));
		data.upperLimit = System.Math.max(chooseNumber(definition.lowerTwistAngle, 0), chooseNumber(definition.upperTwistAngle, 0));
		return data.id;
	}

	//==============================================================================
	// 경첩 이음매 만들기.
	//==============================================================================
	/**
	 * @param { HingeJointDefinition3D } definition 경첩 이음매 정의.
	 * @returns { JointId3D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createHingeJoint(definition) {
		const data = this.createJointInternal(JointType3D.hinge, definition);
		if (data === null) {
			return null;
		}
		data.enableSpring = definition.enableSpring;
		data.hertz = System.Math.max(0, chooseUsableNumber(definition.hertz, 0));
		data.dampingRatio = System.Math.max(0, chooseUsableNumber(definition.dampingRatio, 0));
		data.springTarget = chooseUsableNumber(definition.targetAngle, 0);
		data.enableMotor = definition.enableMotor;
		data.maxMotorTorque = System.Math.max(0, chooseNumber(definition.maxMotorTorque, 0));
		data.motorSpeed = chooseUsableNumber(definition.motorSpeed, 0);
		data.enableLimit = definition.enableLimit;
		data.lowerLimit = System.Math.min(chooseNumber(definition.lowerAngle, 0), chooseNumber(definition.upperAngle, 0));
		data.upperLimit = System.Math.max(chooseNumber(definition.lowerAngle, 0), chooseNumber(definition.upperAngle, 0));
		return data.id;
	}

	//==============================================================================
	// 미닫이 이음매 만들기.
	//==============================================================================
	/**
	 * @param { SliderJointDefinition3D } definition 미닫이 이음매 정의.
	 * @returns { JointId3D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createSliderJoint(definition) {
		const data = this.createJointInternal(JointType3D.slider, definition);
		if (data === null) {
			return null;
		}
		data.enableSpring = definition.enableSpring;
		data.hertz = System.Math.max(0, chooseUsableNumber(definition.hertz, 0));
		data.dampingRatio = System.Math.max(0, chooseUsableNumber(definition.dampingRatio, 0));
		data.springTarget = chooseUsableNumber(definition.targetTranslation, 0);
		data.enableMotor = definition.enableMotor;
		data.maxMotorTorque = System.Math.max(0, chooseNumber(definition.maxMotorForce, 0));
		data.motorSpeed = chooseUsableNumber(definition.motorSpeed, 0);
		data.enableLimit = definition.enableLimit;
		data.lowerLimit = System.Math.min(chooseNumber(definition.lowerTranslation, 0), chooseNumber(definition.upperTranslation, 0));
		data.upperLimit = System.Math.max(chooseNumber(definition.lowerTranslation, 0), chooseNumber(definition.upperTranslation, 0));
		return data.id;
	}

	//==============================================================================
	// 고정 이음매 만들기.
	//==============================================================================
	/**
	 * @param { WeldJointDefinition3D } definition 고정 이음매 정의.
	 * @returns { JointId3D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createWeldJoint(definition) {
		const data = this.createJointInternal(JointType3D.weld, definition);
		if (data === null) {
			return null;
		}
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
	 * @param { WheelJointDefinition3D } definition 바퀴 이음매 정의. (A 가 차체, B 가 바퀴)
	 * @returns { JointId3D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createWheelJoint(definition) {
		const data = this.createJointInternal(JointType3D.wheel, definition);
		if (data === null) {
			return null;
		}
		data.enableSpring = definition.enableSpring;
		data.hertz = System.Math.max(0, chooseUsableNumber(definition.hertz, 0));
		data.dampingRatio = System.Math.max(0, chooseUsableNumber(definition.dampingRatio, 0));
		data.enableLimit = definition.enableLimit;
		data.lowerLimit = System.Math.min(chooseNumber(definition.lowerTranslation, 0), chooseNumber(definition.upperTranslation, 0));
		data.upperLimit = System.Math.max(chooseNumber(definition.lowerTranslation, 0), chooseNumber(definition.upperTranslation, 0));
		data.enableMotor = definition.enableMotor;
		data.maxMotorTorque = System.Math.max(0, chooseNumber(definition.maxMotorTorque, 0));
		data.motorSpeed = chooseUsableNumber(definition.motorSpeed, 0);
		data.steeringAngle = chooseUsableNumber(definition.steeringAngle, 0);
		data.angularHertz = System.Math.max(0, chooseUsableNumber(definition.steeringHertz, 0));
		data.angularDampingRatio = System.Math.max(0, chooseUsableNumber(definition.steeringDampingRatio, 0));
		return data.id;
	}

	//==============================================================================
	// 모터 이음매 만들기.
	//==============================================================================
	/**
	 * @param { MotorJointDefinition3D } definition 모터 이음매 정의.
	 * @returns { JointId3D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createMotorJoint(definition) {
		const data = this.createJointInternal(JointType3D.motor, definition);
		if (data === null) {
			return null;
		}
		data.motorVelocityX = chooseUsableNumber(definition.linearVelocity.x, 0);
		data.motorVelocityY = chooseUsableNumber(definition.linearVelocity.y, 0);
		data.motorVelocityZ = chooseUsableNumber(definition.linearVelocity.z, 0);
		data.maxMotorForce = System.Math.max(0, chooseNumber(definition.maxMotorForce, 0));
		data.motorAngularVelocityX = chooseUsableNumber(definition.angularVelocity.x, 0);
		data.motorAngularVelocityY = chooseUsableNumber(definition.angularVelocity.y, 0);
		data.motorAngularVelocityZ = chooseUsableNumber(definition.angularVelocity.z, 0);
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
	 * @param { MouseJointDefinition3D } definition 마우스 이음매 정의.
	 * @returns { JointId3D | null } 새 이음매 아이디. (몸이 없으면 null)
	 */
	createMouseJoint(definition) {
		if (!isUsableVector(definition.target)) {
			return null;
		}
		const data = this.createJointInternal(JointType3D.mouse, definition, Vector3.zero());
		if (data === null) {
			return null;
		}
		data.targetX = definition.target.x;
		data.targetY = definition.target.y;
		data.targetZ = definition.target.z;
		data.linearHertz = System.Math.max(0, chooseUsableNumber(definition.hertz, 0));
		data.linearDampingRatio = System.Math.max(0, chooseUsableNumber(definition.dampingRatio, 0));
		data.maxSpringForce = System.Math.max(0, chooseNumber(definition.maxForce, 0));
		return data.id;
	}

	//==============================================================================
	// 이음매 없애기. (두 몸을 깨우고, 서로 부딪히지 않던 이음매면 다시 짝을 찾는다)
	//==============================================================================
	/**
	 * @param { JointId3D } jointId 없앨 이음매.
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
	 * @param { JointId3D } jointId
	 * @returns { number }
	 */
	resolveJointIndex(jointId) {
		const state = this.getState();
		if (!(jointId instanceof JointId3D)) {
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
	 * @param { JointId3D } jointId 이음매 아이디.
	 * @returns { Joint3D | null } 이음매. (없으면 null)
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
	 * @returns { JointId3D[] } 이음매 아이디 목록.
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
	// 이음매의 지금 각도 반환. (경첩은 도는 각도, 공은 비틀림, 바퀴는 꺾임)
	//==============================================================================
	/**
	 * @param { JointId3D } jointId 이음매 아이디.
	 * @returns { number } 각도. (라디안, 각도가 없는 이음매거나 없으면 0)
	 */
	getJointAngle(jointId) {
		const data = this.measureJointInternal(jointId);
		if (data === null) {
			return 0;
		}
		if (data.type === JointType3D.hinge) {
			return computeHingeAngle(data.work);
		}
		if (data.type === JointType3D.ball) {
			return computeTwistAngle(data.work);
		}
		if (data.type === JointType3D.wheel) {
			return computeSteeringAngle(data.work);
		}
		return 0;
	}

	//==============================================================================
	// 이음매의 지금 자리 반환. (미닫이와 바퀴는 x 축 위 거리, 거리 이음매는 두 닻 사이 길이)
	//==============================================================================
	/**
	 * @param { JointId3D } jointId 이음매 아이디.
	 * @returns { number } 자리. (자리가 없는 이음매거나 없으면 0)
	 */
	getJointTranslation(jointId) {
		const data = this.measureJointInternal(jointId);
		if (data === null) {
			return 0;
		}
		if (data.type === JointType3D.slider || data.type === JointType3D.wheel) {
			return computeAxisTranslation(data.work);
		}
		if (data.type === JointType3D.distance) {
			return computeAnchorDistance(data.work);
		}
		return 0;
	}

	//==============================================================================
	// 이음매의 틀을 두 몸의 지금 자리로 셈하기. (없으면 null, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { JointId3D } jointId
	 * @returns { JointData3D | null }
	 */
	measureJointInternal(jointId) {
		const state = this.getState();
		const index = this.resolveJointIndex(jointId);
		if (index < 0) {
			return null;
		}
		const data = state.jointDataList[index];
		measureJoint(data, state.bodyDataList[data.bodyIndexA], state.bodyDataList[data.bodyIndexB]);
		return data;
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
			if (data !== null && data.type !== BodyType3D.static && data.isAwake) {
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
	 * @returns { ContactEvent3D[] } 닿기 시작 사건.
	 */
	getContactBeginEvents() {
		const state = this.getState();
		return state.contactBeginEventList;
	}

	//==============================================================================
	// 지난 걸음의 닿기 끝 사건 목록. (걸음 사이에 모양을 없애 끝난 것은 그다음 걸음의 목록에 든다)
	//==============================================================================
	/**
	 * @returns { ContactEvent3D[] } 닿기 끝 사건.
	 */
	getContactEndEvents() {
		const state = this.getState();
		return state.contactEndEventList;
	}

	//==============================================================================
	// 지난 걸음의 센서 들어옴 사건 목록. (다음 step 이나 advance 까지 쓴다)
	//==============================================================================
	/**
	 * @returns { SensorEvent3D[] } 센서 들어옴 사건.
	 */
	getSensorBeginEvents() {
		const state = this.getState();
		return state.sensorBeginEventList;
	}

	//==============================================================================
	// 지난 걸음의 센서 나감 사건 목록. (걸음 사이에 센서나 모양을 없애 나간 것은 그다음 걸음의 목록에 든다)
	//==============================================================================
	/**
	 * @returns { SensorEvent3D[] } 센서 나감 사건.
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
	 * @returns { number } 앞 걸음과 지금 걸음 사이 몫. (0 ~ 1, Body3D.getInterpolatedPosition 에 준다)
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
	// 지난 걸음의 세게 부딪힌 사건 목록. (ShapeDefinition3D.enableHitEvents 를 켠 모양만, 다음 step 까지 쓴다)
	//==============================================================================
	/**
	 * @returns { ContactHitEvent3D[] } 세게 부딪힌 사건.
	 */
	getContactHitEvents() {
		const state = this.getState();
		return state.contactHitEventList;
	}

	//==============================================================================
	// 한 걸음. (짝 찾기, 접점, 섬과 깨우기, 풀이, 연속 충돌, 잠자기)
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
		this.applyPendingChanges();
		this.updatePairs();
		this.collide();
		// 끝 사건은 모두 여기까지에서 난다. (앞 걸음 뒤에 없앤 것, 거르기, 짝과 접점)
		state.contactEndEventList = state.pendingContactEndEventList;
		state.sensorEndEventList = state.pendingSensorEndEventList;
		state.pendingContactEndEventList = [];
		state.pendingSensorEndEventList = [];
		if (!(timeStep > 0) || !isUsableNumber(timeStep) || !isUsableNumber(1 / timeStep)) {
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
		context.gravityZ = state.gravityZ;
		this.buildIslands();
		this.prepareSolver();
		this.solveSubSteps(stepCount);
		this.finishSolver();
		this.finalizeBodies();
		this.updateSleep();
	}

	//==============================================================================
	// 걸음 사이에 바뀐 것 반영. (이음매 깨우기, 거르기, 순간 이동, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	applyPendingChanges() {
		const state = this.getState();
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
		const touchTable = this.collectMovedTouches();
		for (let bodyIndex = 0; bodyIndex < state.bodyDataList.length; ++bodyIndex) {
			const data = state.bodyDataList[bodyIndex];
			if (data === null || !data.isTransformDirty) {
				continue;
			}
			data.isTransformDirty = false;
			data.motion += TELEPORT_MOTION * state.lengthUnitsPerMeter;
			for (const shapeId of data.shapeIdList) {
				const shapeIndex = shapeId.getIndex();
				moveShape(state.shapeDataList[shapeIndex], data.positionX, data.positionY, data.positionZ, data.matrix);
				this.synchronizeProxy(shapeIndex, true);
			}
			// 닿아 있던 몸은 디디던 것을 잃었을 수 있다.
			for (const contact of touchTable.get(bodyIndex)) {
				this.wakeBodyIndex(contact.bodyIndexA);
				this.wakeBodyIndex(contact.bodyIndexB);
			}
		}
	}

	//==============================================================================
	// 순간 이동한 몸마다 닿아 있던 것 모으기. (옮긴 몸이 많아도 닿기는 한 번만 훑는다, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { Map<number, Array<object>> } 몸의 칸 번호 → 닿기.
	 */
	collectMovedTouches() {
		const state = this.getState();
		const touchTable = new System.Map();
		for (let bodyIndex = 0; bodyIndex < state.bodyDataList.length; ++bodyIndex) {
			const data = state.bodyDataList[bodyIndex];
			if (data !== null && data.isTransformDirty) {
				touchTable.set(bodyIndex, []);
			}
		}
		if (touchTable.size === 0) {
			return touchTable;
		}
		for (const contact of state.contactList) {
			if (!contact.isAlive || !contact.isTouching || contact.isSensor) {
				continue;
			}
			for (const bodyIndex of [contact.bodyIndexA, contact.bodyIndexB]) {
				const touchList = touchTable.get(bodyIndex);
				if (touchList !== undefined) {
					touchList.push(contact);
				}
			}
		}
		return touchTable;
	}

	//==============================================================================
	// 모양의 상자가 뚱뚱한 상자를 벗어났으면 나무에서 옮기기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } shapeIndex
	 * @param { boolean } isForced 벗어나지 않아도 다시 넣을지.
	 */
	synchronizeProxy(shapeIndex, isForced) {
		const state = this.getState();
		const shapeData = state.shapeDataList[shapeIndex];
		const isContained = shapeData.fatAabb.contains(shapeData.aabb);
		if (isContained && !isForced) {
			return;
		}
		const bodyData = state.bodyDataList[shapeData.bodyIndex];
		const margin = bodyData.type === BodyType3D.static ? 0 : state.aabbMargin;
		const aabb = shapeData.aabb;
		shapeData.fatAabb.set(aabb.minX - margin, aabb.minY - margin, aabb.minZ - margin, aabb.maxX + margin, aabb.maxY + margin, aabb.maxZ + margin);
		state.tree.moveProxy(shapeData.proxyId, shapeData.fatAabb);
		this.pushMovedShape(shapeIndex);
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
		if (shapeA.type >= ShapeType3D.triangleMesh && shapeB.type >= ShapeType3D.triangleMesh) {
			return false;
		}
		const bodyA = state.bodyDataList[shapeA.bodyIndex];
		const bodyB = state.bodyDataList[shapeB.bodyIndex];
		if (shapeA.isSensor || shapeB.isSensor) {
			// 센서는 운동학 몸이 드나드는 것도 본다. (정적끼리만 보지 않는다)
			if (bodyA.type === BodyType3D.static && bodyB.type === BodyType3D.static) {
				return false;
			}
			if (shapeA.isSensor && shapeB.isSensor) {
				return false;
			}
			if ((shapeA.isSensor && !shapeB.enableSensorEvents) || (shapeB.isSensor && !shapeA.enableSensorEvents)) {
				return false;
			}
		}
		else if (bodyA.type !== BodyType3D.dynamic && bodyB.type !== BodyType3D.dynamic) {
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
		const keyList = state.pairKeyList;
		keyList.length = 0;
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
				const minimumIndex = shapeIndex < otherIndex ? shapeIndex : otherIndex;
				const maximumIndex = shapeIndex < otherIndex ? otherIndex : shapeIndex;
				keyList.push(minimumIndex * CONTACT_KEY_MULTIPLIER + maximumIndex);
				return true;
			});
		}
		for (const shapeIndex of state.moveBuffer) {
			state.shapeMovedList[shapeIndex] = false;
		}
		state.moveBuffer.length = 0;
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
	// 닿음 만들기. (종류 번호가 큰 모양이 늘 A 쪽, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } shapeIndex1
	 * @param { number } shapeIndex2
	 * @param { number } key
	 */
	createContact(shapeIndex1, shapeIndex2, key) {
		const state = this.getState();
		const isSwapped = state.shapeDataList[shapeIndex1].type < state.shapeDataList[shapeIndex2].type;
		const shapeIndexA = isSwapped ? shapeIndex2 : shapeIndex1;
		const shapeIndexB = isSwapped ? shapeIndex1 : shapeIndex2;
		let index = state.contactList.length;
		if (state.contactFreeList.length > 0) {
			index = state.contactFreeList.pop();
		}
		else {
			state.contactList.push(new Contact3D());
		}
		const contact = state.contactList[index];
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
		contact.manifoldCount = 0;
		contact.constraintStart = -1;
		contact.hasSeparatingAxis = false;
		contact.cachedFeature = 0;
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
		contact.manifoldCount = 0;
		state.contactFreeList.push(contactIndex);
	}

	//==============================================================================
	// 닿음이 끝난 사건 넣기. (센서면 센서 나감, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { Contact } contact
	 */
	pushEndEvent(contact) {
		const state = this.getState();
		const shapeA = state.shapeDataList[contact.shapeIndexA];
		const shapeB = state.shapeDataList[contact.shapeIndexB];
		if (contact.isSensor) {
			const sensorShape = shapeA.isSensor ? shapeA : shapeB;
			const visitorShape = shapeA.isSensor ? shapeB : shapeA;
			if (visitorShape.enableSensorEvents) {
				state.pendingSensorEndEventList.push(new SensorEvent3D(sensorShape.id, visitorShape.id));
			}
			return;
		}
		if (shapeA.enableContactEvents || shapeB.enableContactEvents) {
			state.pendingContactEndEventList.push(new ContactEvent3D(shapeA.id, shapeB.id));
		}
	}

	//==============================================================================
	// 접점 고치기. (깨어 있는 몸이 낀 닿음만, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	collide() {
		const state = this.getState();
		for (let contactIndex = 0; contactIndex < state.contactList.length; ++contactIndex) {
			const contact = state.contactList[contactIndex];
			if (!contact.isAlive) {
				continue;
			}
			const shapeA = state.shapeDataList[contact.shapeIndexA];
			const shapeB = state.shapeDataList[contact.shapeIndexB];
			const bodyA = state.bodyDataList[contact.bodyIndexA];
			const bodyB = state.bodyDataList[contact.bodyIndexB];
			const isActiveA = bodyA.type !== BodyType3D.static && bodyA.isAwake;
			const isActiveB = bodyB.type !== BodyType3D.static && bodyB.isAwake;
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
				const aabb = shapeB.aabb;
				const isInside = isShapeOverlapped(shapeA, shapeB.worldShape, aabb.minX, aabb.minY, aabb.minZ, aabb.maxX, aabb.maxY, aabb.maxZ, state.queryWork);
				contact.isTouching = isInside;
				if (isInside && !wasTouching) {
					const sensorShape = shapeA.isSensor ? shapeA : shapeB;
					const visitorShape = shapeA.isSensor ? shapeB : shapeA;
					if (visitorShape.enableSensorEvents) {
						state.sensorBeginEventList.push(new SensorEvent3D(sensorShape.id, visitorShape.id));
					}
				}
				else if (!isInside && wasTouching) {
					this.pushEndEvent(contact);
				}
				continue;
			}

			// 앞 걸음의 매니폴드를 빼 두고 새로 짓는다.
			const oldManifolds = contact.manifolds;
			state.oldManifoldCount = contact.manifoldCount;
			contact.manifolds = state.oldManifolds;
			state.oldManifolds = oldManifolds;
			contact.manifoldCount = 0;
			if (shapeA.type >= ShapeType3D.triangleMesh) {
				collideTriangles(contact, shapeA, shapeB, bodyB, state.speculativeDistance, state.linearSlop, state.collisionWork, state.triangleWork);
			}
			else {
				const work = state.collisionWork;
				work.hasSeparatingAxis = contact.hasSeparatingAxis;
				work.separatingX = contact.separatingX;
				work.separatingY = contact.separatingY;
				work.separatingZ = contact.separatingZ;
				const motion = bodyA.motion + bodyB.motion;
				work.cachedFeature = motion - contact.cachedMotion < CACHE_MOTION * state.linearSlop ? contact.cachedFeature : 0;
				work.cachedFace = contact.cachedFace;
				work.isFeatureFresh = false;
				collideConvexShapes(shapeA.worldShape, shapeB.worldShape, state.speculativeDistance, state.linearSlop, work);
				if (work.isFeatureFresh) {
					contact.cachedFeature = work.cachedFeature;
					contact.cachedFace = work.cachedFace;
					contact.cachedMotion = motion;
				}
				contact.hasSeparatingAxis = work.hasSeparatingAxis;
				contact.separatingX = work.separatingX;
				contact.separatingY = work.separatingY;
				contact.separatingZ = work.separatingZ;
				storeConvexManifold(contact, bodyB, state.linearSlop, work);
			}
			for (let index = 0; index < contact.manifoldCount; ++index) {
				matchManifold(contact.manifolds[index], state.oldManifolds, state.oldManifoldCount, 4 * state.speculativeDistance * state.speculativeDistance);
			}

			const isTouching = contact.manifoldCount > 0;
			contact.isTouching = isTouching;
			if (isTouching && !wasTouching) {
				if (shapeA.enableContactEvents || shapeB.enableContactEvents) {
					state.contactBeginEventList.push(new ContactEvent3D(shapeA.id, shapeB.id));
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
	// 섬 짓기와 깨우기. (닿은 닿음과 이음매로 이은 정적 아닌 몸들, 깨어 있는 몸이 하나라도 있으면 모두 깨운다, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	buildIslands() {
		const state = this.getState();
		const bodyDataList = state.bodyDataList;
		const bodyCount = bodyDataList.length;
		if (state.islandAwakeList.length < bodyCount) {
			state.islandAwakeList = new System.Uint8Array(bodyCount * 2);
			state.islandSleepTimeList = new System.Float64Array(bodyCount * 2);
		}
		for (let bodyIndex = 0; bodyIndex < bodyCount; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			state.islandAwakeList[bodyIndex] = 0;
			if (data !== null) {
				data.islandParent = data.type === BodyType3D.static ? -1 : bodyIndex;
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
			if (jointData === null || bodyDataList[jointData.bodyIndexA].islandParent < 0 || bodyDataList[jointData.bodyIndexB].islandParent < 0) {
				continue;
			}
			this.linkIslands(jointData.bodyIndexA, jointData.bodyIndexB);
		}
		for (let bodyIndex = 0; bodyIndex < bodyCount; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data !== null && data.islandParent >= 0 && data.isAwake) {
				const root = this.findIslandRoot(bodyIndex);
				state.islandAwakeList[root] = 1;
			}
		}
		for (let bodyIndex = 0; bodyIndex < bodyCount; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data !== null && data.islandParent >= 0 && !data.isAwake) {
				const root = this.findIslandRoot(bodyIndex);
				if (state.islandAwakeList[root] !== 0) {
					data.isAwake = true;
					data.sleepTime = 0;
				}
			}
		}
	}

	//==============================================================================
	// 풀이 배열 채우기. (깨어 있는 몸, 이음매, 닿은 매니폴드, 안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	prepareSolver() {
		const state = this.getState();
		const bodyDataList = state.bodyDataList;
		const context = state.context;
		state.solverBodyIndexList.length = 0;
		for (let bodyIndex = 0; bodyIndex < bodyDataList.length; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data === null) {
				continue;
			}
			data.solverIndex = -1;
			if (data.type !== BodyType3D.static && data.isAwake) {
				data.solverIndex = state.solverBodyIndexList.length;
				state.solverBodyIndexList.push(bodyIndex);
			}
		}
		const solverBodyCount = state.solverBodyIndexList.length;
		state.solverBodyCount = solverBodyCount;
		if (state.solverBodies.length < (solverBodyCount + 1) * BODY_STRIDE) {
			state.solverBodies = new System.Float64Array((solverBodyCount * 2 + 1) * BODY_STRIDE);
			loadStaticSolverBody(state.solverBodies);
		}
		for (let solverIndex = 0; solverIndex < solverBodyCount; ++solverIndex) {
			loadSolverBody(state.solverBodies, (solverIndex + 1) * BODY_STRIDE, bodyDataList[state.solverBodyIndexList[solverIndex]]);
		}

		// 풀 이음매.
		state.activeJointList.length = 0;
		for (let jointIndex = 0; jointIndex < state.jointDataList.length; ++jointIndex) {
			const jointData = state.jointDataList[jointIndex];
			if (jointData === null) {
				continue;
			}
			const bodyA = bodyDataList[jointData.bodyIndexA];
			const bodyB = bodyDataList[jointData.bodyIndexB];
			if (bodyA.solverIndex < 0 && bodyB.solverIndex < 0) {
				continue;
			}
			prepareJoint(jointData, bodyA, bodyB, context);
			state.activeJointList.push(jointIndex);
		}

		// 풀 닿음과 매니폴드 수.
		const activeContactList = state.activeContactList;
		activeContactList.length = 0;
		state.touchingContactList.length = 0;
		let constraintCount = 0;
		for (let contactIndex = 0; contactIndex < state.contactList.length; ++contactIndex) {
			const contact = state.contactList[contactIndex];
			contact.constraintStart = -1;
			if (!contact.isAlive || contact.isSensor || !contact.isTouching) {
				continue;
			}
			if (bodyDataList[contact.bodyIndexA].solverIndex < 0 && bodyDataList[contact.bodyIndexB].solverIndex < 0) {
				continue;
			}
			state.touchingContactList.push(contactIndex);
		}
		// 바닥에서 먼 닿음부터 푸는 차례로.
		const touchingCount = state.touchingContactList.length;
		if (state.contactOrder.length < touchingCount) {
			state.contactPairs = new System.Int32Array(touchingCount * 4);
			state.contactOrder = new System.Int32Array(touchingCount * 2);
		}
		if (state.bodyLevels.length < solverBodyCount + 1) {
			state.bodyLevels = new System.Int32Array(solverBodyCount * 2 + 1);
			state.levelStarts = new System.Int32Array(solverBodyCount * 2 + 2);
		}
		for (let index = 0; index < touchingCount; ++index) {
			const contact = state.contactList[state.touchingContactList[index]];
			const bodyA = bodyDataList[contact.bodyIndexA];
			const bodyB = bodyDataList[contact.bodyIndexB];
			state.contactPairs[index * 2] = bodyA.type === BodyType3D.dynamic ? bodyA.solverIndex + 1 : 0;
			state.contactPairs[index * 2 + 1] = bodyB.type === BodyType3D.dynamic ? bodyB.solverIndex + 1 : 0;
		}
		orderContacts(state.contactPairs, touchingCount, state.bodyLevels, solverBodyCount + 1, state.levelStarts, state.contactOrder);
		for (let index = 0; index < touchingCount; ++index) {
			const contactIndex = state.touchingContactList[state.contactOrder[index]];
			const contact = state.contactList[contactIndex];
			contact.constraintStart = constraintCount;
			constraintCount += contact.manifoldCount;
			activeContactList.push(contactIndex);
		}
		state.constraintCount = constraintCount;
		if (state.constraintPointCounts.length < constraintCount) {
			state.constraints = new System.Float64Array(constraintCount * 2 * MANIFOLD_STRIDE);
			state.constraintBodies = new System.Int32Array(constraintCount * 4);
			state.constraintPointCounts = new System.Int32Array(constraintCount * 2);
		}
		for (const contactIndex of activeContactList) {
			const contact = state.contactList[contactIndex];
			const bodyA = bodyDataList[contact.bodyIndexA];
			const bodyB = bodyDataList[contact.bodyIndexB];
			const shapeA = state.shapeDataList[contact.shapeIndexA];
			const shapeB = state.shapeDataList[contact.shapeIndexB];
			const friction = System.Math.sqrt(shapeA.friction * shapeB.friction);
			const restitution = System.Math.max(shapeA.restitution, shapeB.restitution);
			const rollingResistance = calculateRollingResistance(shapeA, shapeB);
			const softness = bodyA.inverseMass === 0 || bodyB.inverseMass === 0 ? context.staticSoftness : context.contactSoftness;
			const offsetA = (bodyA.solverIndex + 1) * BODY_STRIDE;
			const offsetB = (bodyB.solverIndex + 1) * BODY_STRIDE;
			for (let index = 0; index < contact.manifoldCount; ++index) {
				const constraint = contact.constraintStart + index;
				const manifold = contact.manifolds[index];
				state.constraintBodies[constraint * 2] = offsetA;
				state.constraintBodies[constraint * 2 + 1] = offsetB;
				state.constraintPointCounts[constraint] = manifold.pointCount;
				prepareManifold(state.constraints, constraint * MANIFOLD_STRIDE, manifold, friction, restitution, rollingResistance, softness, bodyA, bodyB, state.solverBodies, offsetA, offsetB);
			}
		}
	}

	//==============================================================================
	// 하위 걸음 돌리기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } subStepCount
	 */
	solveSubSteps(subStepCount) {
		const state = this.getState();
		const context = state.context;
		const bodies = state.solverBodies;
		const constraints = state.constraints;
		const constraintBodies = state.constraintBodies;
		const pointCounts = state.constraintPointCounts;
		const constraintCount = state.constraintCount;
		for (let subStepIndex = 0; subStepIndex < subStepCount; ++subStepIndex) {
			for (let solverIndex = 0; solverIndex < state.solverBodyCount; ++solverIndex) {
				const data = state.bodyDataList[state.solverBodyIndexList[solverIndex]];
				if (data.type === BodyType3D.dynamic) {
					integrateBodyVelocity(bodies, (solverIndex + 1) * BODY_STRIDE, data, context);
				}
			}
			this.solveJoints(JOINT_MODE_WARM_START);
			for (let constraint = 0; constraint < constraintCount; ++constraint) {
				warmStartManifold(constraints, constraint * MANIFOLD_STRIDE, pointCounts[constraint], bodies, constraintBodies[constraint * 2], constraintBodies[constraint * 2 + 1]);
			}
			this.solveJoints(JOINT_MODE_SOLVE);
			for (let constraint = 0; constraint < constraintCount; ++constraint) {
				solveManifold(constraints, constraint * MANIFOLD_STRIDE, pointCounts[constraint], bodies, constraintBodies[constraint * 2], constraintBodies[constraint * 2 + 1], context.inverseSubStepTime, context.maximumBiasVelocity, true);
			}
			for (let solverIndex = 0; solverIndex < state.solverBodyCount; ++solverIndex) {
				integrateBodyPosition(bodies, (solverIndex + 1) * BODY_STRIDE, state.bodyDataList[state.solverBodyIndexList[solverIndex]], context.subStepTime, context.maximumAngularSpeed, state.matrix);
			}
			this.solveJoints(JOINT_MODE_RELAX);
			for (let constraint = 0; constraint < constraintCount; ++constraint) {
				solveManifold(constraints, constraint * MANIFOLD_STRIDE, pointCounts[constraint], bodies, constraintBodies[constraint * 2], constraintBodies[constraint * 2 + 1], context.inverseSubStepTime, context.maximumBiasVelocity, false);
			}
		}
		for (let constraint = 0; constraint < constraintCount; ++constraint) {
			applyManifoldRestitution(constraints, constraint * MANIFOLD_STRIDE, pointCounts[constraint], bodies, constraintBodies[constraint * 2], constraintBodies[constraint * 2 + 1], context.restitutionThreshold);
		}
	}

	//==============================================================================
	// 풀 이음매를 모두 한 번 풀기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } mode
	 */
	solveJoints(mode) {
		const state = this.getState();
		for (const jointIndex of state.activeJointList) {
			solveJoint(state.jointDataList[jointIndex], state.solverBodies, state.context, mode);
		}
	}

	//==============================================================================
	// 충격 되적기와 세게 부딪힌 사건. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	finishSolver() {
		const state = this.getState();
		for (const contactIndex of state.activeContactList) {
			const contact = state.contactList[contactIndex];
			let hardest = -1;
			let hardestSpeed = state.hitEventThreshold;
			for (let index = 0; index < contact.manifoldCount; ++index) {
				const manifold = contact.manifolds[index];
				storeManifoldImpulses(state.constraints, (contact.constraintStart + index) * MANIFOLD_STRIDE, manifold);
				if (manifold.approachSpeed > hardestSpeed) {
					hardestSpeed = manifold.approachSpeed;
					hardest = index;
				}
			}
			if (hardest < 0) {
				continue;
			}
			const shapeA = state.shapeDataList[contact.shapeIndexA];
			const shapeB = state.shapeDataList[contact.shapeIndexB];
			if (!shapeA.enableHitEvents && !shapeB.enableHitEvents) {
				continue;
			}
			const manifold = contact.manifolds[hardest];
			let pointX = 0;
			let pointY = 0;
			let pointZ = 0;
			for (let index = 0; index < manifold.pointCount; ++index) {
				pointX += manifold.points[index * 3];
				pointY += manifold.points[index * 3 + 1];
				pointZ += manifold.points[index * 3 + 2];
			}
			const scale = 1 / manifold.pointCount;
			state.contactHitEventList.push(new ContactHitEvent3D(shapeA.id, shapeB.id, Vector3.create(pointX * scale, pointY * scale, pointZ * scale), Vector3.create(manifold.normalX, manifold.normalY, manifold.normalZ), manifold.approachSpeed, manifold.hitImpulse));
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
		const bodies = state.solverBodies;
		const fastBodyList = state.fastBodyList;
		fastBodyList.length = 0;
		for (let solverIndex = 0; solverIndex < state.solverBodyCount; ++solverIndex) {
			const bodyIndex = state.solverBodyIndexList[solverIndex];
			const data = state.bodyDataList[bodyIndex];
			const offset = (solverIndex + 1) * BODY_STRIDE;
			data.linearVelocityX = bodies[offset];
			data.linearVelocityY = bodies[offset + 1];
			data.linearVelocityZ = bodies[offset + 2];
			data.angularVelocityX = bodies[offset + 3];
			data.angularVelocityY = bodies[offset + 4];
			data.angularVelocityZ = bodies[offset + 5];
			const deltaX = bodies[offset + 6];
			const deltaY = bodies[offset + 7];
			const deltaZ = bodies[offset + 8];
			const x = bodies[offset + BODY_ROTATION];
			const y = bodies[offset + BODY_ROTATION + 1];
			const z = bodies[offset + BODY_ROTATION + 2];
			const w = bodies[offset + BODY_ROTATION + 3];
			const centerX = data.centerX + deltaX;
			const centerY = data.centerY + deltaY;
			const centerZ = data.centerZ + deltaZ;
			setBodyRotation(
				data,
				w * data.rotationX + x * data.rotationW + y * data.rotationZ - z * data.rotationY,
				w * data.rotationY - x * data.rotationZ + y * data.rotationW + z * data.rotationX,
				w * data.rotationZ + x * data.rotationY - y * data.rotationX + z * data.rotationW,
				w * data.rotationW - x * data.rotationX - y * data.rotationY - z * data.rotationZ
			);
			placeBodyCenter(data, centerX, centerY, centerZ);
			data.forceX = 0;
			data.forceY = 0;
			data.forceZ = 0;
			data.torqueX = 0;
			data.torqueY = 0;
			data.torqueZ = 0;

			const speed = System.Math.sqrt(data.linearVelocityX * data.linearVelocityX + data.linearVelocityY * data.linearVelocityY + data.linearVelocityZ * data.linearVelocityZ);
			const angularSpeed = System.Math.sqrt(data.angularVelocityX * data.angularVelocityX + data.angularVelocityY * data.angularVelocityY + data.angularVelocityZ * data.angularVelocityZ);
			const maximumVelocity = speed + angularSpeed * data.maximumExtent;
			const deltaLength = System.Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ);
			const halfSine = System.Math.sqrt(x * x + y * y + z * z);
			const maximumDelta = deltaLength + 2 * halfSine * data.maximumExtent;
			data.motion += maximumDelta;
			// 밀어내기로 움직인 것도 본다. (다른 구속이 계속 밀고 있을 수 있다)
			const sleepVelocity = System.Math.max(maximumVelocity, 0.5 * context.inverseTimeStep * maximumDelta);
			if (!state.enableSleep || !data.enableSleep || sleepVelocity > state.sleepThreshold) {
				data.sleepTime = 0;
			}
			else {
				data.sleepTime += context.timeStep;
			}
			if (state.enableContinuous && data.type === BodyType3D.dynamic && maximumDelta > 0.5 * data.coreRadius) {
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
			moveShape(state.shapeDataList[shapeIndex], data.positionX, data.positionY, data.positionZ, data.matrix);
			this.synchronizeProxy(shapeIndex, false);
		}
	}

	//==============================================================================
	// 빠른 몸이 지나온 길에서 맞닿는 때를 찾아 거기에 세우기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } bodyIndex
	 * @param { boolean } isBullet 참이면 움직이는 몸도 본다. (총알끼리는 보지 않는다)
	 */
	solveContinuous(bodyIndex, isBullet) {
		const state = this.getState();
		const data = state.bodyDataList[bodyIndex];
		const sweep = state.sweep;
		writeRotationMatrix(data.previousRotationX, data.previousRotationY, data.previousRotationZ, data.previousRotationW, state.matrix, 0);
		writeBodySweep(sweep, data, state.matrix);
		let fraction = 1;
		for (const shapeId of data.shapeIdList) {
			const shapeIndex = shapeId.getIndex();
			const shapeData = state.shapeDataList[shapeIndex];
			// 처음 상자와 끝 상자를 함께 담은 상자.
			const startMinX = shapeData.aabb.minX;
			const startMinY = shapeData.aabb.minY;
			const startMinZ = shapeData.aabb.minZ;
			const startMaxX = shapeData.aabb.maxX;
			const startMaxY = shapeData.aabb.maxY;
			const startMaxZ = shapeData.aabb.maxZ;
			moveShape(shapeData, data.positionX, data.positionY, data.positionZ, data.matrix);
			if (shapeData.isSensor) {
				continue;
			}
			const sweptAabb = AABB3D.create(
				System.Math.min(startMinX, shapeData.aabb.minX), System.Math.min(startMinY, shapeData.aabb.minY), System.Math.min(startMinZ, shapeData.aabb.minZ),
				System.Math.max(startMaxX, shapeData.aabb.maxX), System.Math.max(startMaxY, shapeData.aabb.maxY), System.Math.max(startMaxZ, shapeData.aabb.maxZ)
			);
			const extent = computeShapeExtent(shapeData, data.localCenterX, data.localCenterY, data.localCenterZ);
			const coreRadius = computeShapeCoreRadius(shapeData);
			const tree = state.tree;
			tree.query(sweptAabb, 0xffffffff, (proxyId) => {
				const otherIndex = tree.getUserData(proxyId);
				const otherData = state.shapeDataList[otherIndex];
				const otherBody = state.bodyDataList[otherData.bodyIndex];
				if (otherData.isSensor || otherData.bodyIndex === bodyIndex) {
					return true;
				}
				if (otherBody.type !== BodyType3D.static && (!isBullet || otherBody.isBullet)) {
					return true;
				}
				const shouldCollide = this.shouldShapesCollide(shapeIndex, otherIndex);
				if (!shouldCollide) {
					return true;
				}
				fraction = computeShapeImpact(otherData, shapeData.worldShape, sweep, extent, coreRadius, state.linearSlop, fraction, sweptAabb.minX, sweptAabb.minY, sweptAabb.minZ, sweptAabb.maxX, sweptAabb.maxY, sweptAabb.maxZ, state.queryWork);
				return true;
			});
		}
		if (fraction < 1) {
			placeSweptBody(data, sweep, fraction);
		}
		this.synchronizeBodyShapes(bodyIndex);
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
		const sleepTimeList = state.islandSleepTimeList;
		for (let bodyIndex = 0; bodyIndex < bodyDataList.length; ++bodyIndex) {
			sleepTimeList[bodyIndex] = System.Number.MAX_VALUE;
		}
		for (let bodyIndex = 0; bodyIndex < bodyDataList.length; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data === null || data.islandParent < 0) {
				continue;
			}
			const root = this.findIslandRoot(bodyIndex);
			sleepTimeList[root] = System.Math.min(sleepTimeList[root], data.sleepTime);
		}
		for (let bodyIndex = 0; bodyIndex < bodyDataList.length; ++bodyIndex) {
			const data = bodyDataList[bodyIndex];
			if (data === null || data.islandParent < 0 || !data.isAwake) {
				continue;
			}
			const root = this.findIslandRoot(bodyIndex);
			if (sleepTimeList[root] >= TIME_TO_SLEEP) {
				data.isAwake = false;
				data.linearVelocityX = 0;
				data.linearVelocityY = 0;
				data.linearVelocityZ = 0;
				data.angularVelocityX = 0;
				data.angularVelocityY = 0;
				data.angularVelocityZ = 0;
			}
		}
	}

	//==============================================================================
	// 모양이 질의 거르기를 지나는지. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeData3D } shapeData
	 * @param { QueryFilter3D } queryFilter
	 * @returns { boolean }
	 */
	isQueryPassed(shapeData, queryFilter) {
		return (shapeData.categoryBits & queryFilter.maskBits) !== 0 && (shapeData.maskBits & queryFilter.categoryBits) !== 0;
	}

	//==============================================================================
	// 광선 쏘기. (지나는 모양마다 callback, 센서는 맞지 않는다, 모양 속에서 시작하면 그 모양은 맞지 않는다)
	// - callback(shapeId, point, normal, fraction) 이 돌려주는 값: 0 이면 멈춘다, 음수면 그 모양을 무시한다,
	//   그 밖에는 그 몫으로 광선을 줄인다. 가장 가까운 것만 원하면 fraction 을, 모두 원하면 1 을 돌려준다.
	//==============================================================================
	/**
	 * @param { Vector3 } origin 시작점.
	 * @param { Vector3 } translation 끝점까지의 이동.
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @param { Function } callback (shapeId, point, normal, fraction) => number
	 */
	castRay(origin, translation, queryFilter, callback) {
		if (!isUsableVector(origin) || !isUsableVector(translation)) {
			return;
		}
		const state = this.getState();
		this.synchronizeTransformChanges();
		const work = state.queryWork;
		const tree = state.tree;
		tree.rayCast(origin.x, origin.y, origin.z, translation.x, translation.y, translation.z, 0xffffffff, (proxyId, maximumFraction) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (shapeData.isSensor || !isPassed) {
				return -1;
			}
			const isHit = rayCastShape(shapeData, origin.x, origin.y, origin.z, translation.x, translation.y, translation.z, maximumFraction, work);
			if (!isHit) {
				return -1;
			}
			const point = Vector3.create(work.pointX, work.pointY, work.pointZ);
			const normal = Vector3.create(work.normalX, work.normalY, work.normalZ);
			return callback(shapeData.id, point, normal, work.fraction);
		});
	}

	//==============================================================================
	// 가장 가까운 맞음 찾기.
	//==============================================================================
	/**
	 * @param { Vector3 } origin 시작점.
	 * @param { Vector3 } translation 끝점까지의 이동.
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @returns { RayResult3D | null } 가장 가까운 맞음. (없으면 null)
	 */
	castRayClosest(origin, translation, queryFilter) {
		let closestResult = null;
		this.castRay(origin, translation, queryFilter, (shapeId, point, normal, fraction) => {
			closestResult = new RayResult3D(shapeId, point, normal, fraction);
			return fraction;
		});
		return closestResult;
	}

	//==============================================================================
	// 광선이 지나는 모든 맞음 찾기. (모양마다 처음 맞은 하나, 가까운 것부터)
	//==============================================================================
	/**
	 * @param { Vector3 } origin 시작점.
	 * @param { Vector3 } translation 끝점까지의 이동.
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @returns { RayResult3D[] } 맞음 목록.
	 */
	castRayAll(origin, translation, queryFilter) {
		const resultList = [];
		this.castRay(origin, translation, queryFilter, (shapeId, point, normal, fraction) => {
			resultList.push(new RayResult3D(shapeId, point, normal, fraction));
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
	 * @param { Sphere3D | Capsule3D | Box3D | ConvexHull3D } geometry 옮길 모양. (position, rotation 기준)
	 * @param { Vector3 } position 옮길 모양의 처음 자리.
	 * @param { Quaternion } rotation 옮길 모양의 돌림. (단위 쿼터니언)
	 * @param { Vector3 } translation 옮길 거리.
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @param { Function } callback (shapeId, point, normal, fraction) => number
	 */
	castShape(geometry, position, rotation, translation, queryFilter, callback) {
		if (!isUsableVector(translation)) {
			return;
		}
		const state = this.getState();
		this.synchronizeTransformChanges();
		const queryData = createQueryShape(geometry, position, rotation);
		if (queryData === null) {
			return;
		}
		const work = state.queryWork;
		const skin = 0.01 * state.linearSlop;
		const tree = state.tree;
		tree.boxCast(queryData.aabb, translation.x, translation.y, translation.z, 0xffffffff, (proxyId, maximumFraction) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (shapeData.isSensor || !isPassed) {
				return -1;
			}
			const isHit = castShapeOnShape(shapeData, queryData.worldShape, translation.x, translation.y, translation.z, maximumFraction, skin, false, work);
			if (!isHit) {
				return -1;
			}
			const point = Vector3.create(work.pointX, work.pointY, work.pointZ);
			const normal = Vector3.create(work.normalX, work.normalY, work.normalZ);
			return callback(shapeData.id, point, normal, work.fraction);
		});
	}

	//==============================================================================
	// 모양을 옮겨 가장 먼저 맞닿는 것 찾기.
	//==============================================================================
	/**
	 * @param { Sphere3D | Capsule3D | Box3D | ConvexHull3D } geometry 옮길 모양.
	 * @param { Vector3 } position 옮길 모양의 처음 자리.
	 * @param { Quaternion } rotation 옮길 모양의 돌림.
	 * @param { Vector3 } translation 옮길 거리.
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @returns { ShapeCastResult3D | null } 가장 먼저 맞닿는 것. (없으면 null)
	 */
	castShapeClosest(geometry, position, rotation, translation, queryFilter) {
		let closestResult = null;
		this.castShape(geometry, position, rotation, translation, queryFilter, (shapeId, point, normal, fraction) => {
			closestResult = new ShapeCastResult3D(shapeId, point, normal, fraction);
			return fraction;
		});
		return closestResult;
	}

	//==============================================================================
	// 모양을 옮기며 맞닿는 모든 것 찾기. (모양마다 처음 맞닿는 하나, 가까운 것부터)
	//==============================================================================
	/**
	 * @param { Sphere3D | Capsule3D | Box3D | ConvexHull3D } geometry 옮길 모양.
	 * @param { Vector3 } position 옮길 모양의 처음 자리.
	 * @param { Quaternion } rotation 옮길 모양의 돌림.
	 * @param { Vector3 } translation 옮길 거리.
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @returns { ShapeCastResult3D[] } 맞닿음 목록.
	 */
	castShapeAll(geometry, position, rotation, translation, queryFilter) {
		const resultList = [];
		this.castShape(geometry, position, rotation, translation, queryFilter, (shapeId, point, normal, fraction) => {
			resultList.push(new ShapeCastResult3D(shapeId, point, normal, fraction));
			return 1;
		});
		resultList.sort((first, second) => compareHits(first.fraction, first.shapeId.getIndex(), second.fraction, second.shapeId.getIndex()));
		return resultList;
	}

	//==============================================================================
	// 상자와 겹치는 모양 찾기. (모양의 경계 상자로 본다, callback 이 거짓이면 멈춘다)
	//==============================================================================
	/**
	 * @param { AABB3D } aabb 찾을 상자.
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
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
	// 점을 담은 모양 찾기. (메시와 높이판은 속이 없어 찾지 않는다, callback 이 거짓이면 멈춘다)
	//==============================================================================
	/**
	 * @param { Vector3 } point 월드 점.
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @param { Function } callback (shapeId) => boolean
	 */
	overlapPoint(point, queryFilter, callback) {
		if (!isUsableVector(point)) {
			return;
		}
		const state = this.getState();
		this.synchronizeTransformChanges();
		const tree = state.tree;
		const pointAabb = AABB3D.create(point.x, point.y, point.z, point.x, point.y, point.z);
		tree.query(pointAabb, 0xffffffff, (proxyId) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (!isPassed || shapeData.type >= ShapeType3D.triangleMesh) {
				return true;
			}
			const isInside = findClosestPointOnShape(shapeData, point.x, point.y, point.z, 0, state.triangleWork, state.queryWork.distance);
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
	 * @param { Sphere3D | Capsule3D | Box3D | ConvexHull3D } geometry 질의 모양. (position, rotation 기준)
	 * @param { Vector3 } position 질의 모양의 자리.
	 * @param { Quaternion } rotation 질의 모양의 돌림. (단위 쿼터니언)
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @param { Function } callback (shapeId) => boolean
	 */
	overlapShape(geometry, position, rotation, queryFilter, callback) {
		const state = this.getState();
		this.synchronizeTransformChanges();
		const queryData = createQueryShape(geometry, position, rotation);
		if (queryData === null) {
			return;
		}
		const aabb = queryData.aabb;
		const tree = state.tree;
		tree.query(aabb, 0xffffffff, (proxyId) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (!isPassed) {
				return true;
			}
			const isOverlapped = isShapeOverlapped(shapeData, queryData.worldShape, aabb.minX, aabb.minY, aabb.minZ, aabb.maxX, aabb.maxY, aabb.maxZ, state.queryWork);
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
	 * @param { Vector3 } point 월드 점.
	 * @param { number } maximumDistance 찾을 거리. (0 이상)
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @returns { ClosestPointResult3D | null } 가장 가까운 것. (없으면 null)
	 */
	findClosestPoint(point, maximumDistance, queryFilter) {
		if (!isUsableVector(point) || System.Number.isNaN(maximumDistance)) {
			return null;
		}
		const state = this.getState();
		this.synchronizeTransformChanges();
		const tree = state.tree;
		const work = state.queryWork.distance;
		const reach = System.Math.max(0, maximumDistance);
		const searchAabb = AABB3D.create(point.x - reach, point.y - reach, point.z - reach, point.x + reach, point.y + reach, point.z + reach);
		let bestDistance = reach;
		let closestResult = null;
		tree.query(searchAabb, 0xffffffff, (proxyId) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (shapeData.isSensor || !isPassed) {
				return true;
			}
			const isFound = findClosestPointOnShape(shapeData, point.x, point.y, point.z, bestDistance, state.triangleWork, work);
			if (isFound && (closestResult === null || work.distance < bestDistance)) {
				bestDistance = work.distance;
				closestResult = new ClosestPointResult3D(shapeData.id, Vector3.create(work.pointAX, work.pointAY, work.pointAZ), work.distance);
			}
			return true;
		});
		return closestResult;
	}
	//==============================================================================
	// 걸어 다니는 모양을 옮기며 처음 막는 모양 찾기. (캐릭터 컨트롤러가 쓴다, 센서와 그 몸은 뺀다)
	// - 이미 닿았거나 겹친 모양은 더 파고들 때만 막는다.
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeData3D } moverData 옮길 볼록 모양. (자리까지 옮겨 둔 것)
	 * @param { Vector3 } translation 이동.
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @param { number } ignoredBodyIndex 뺄 몸의 칸 번호. (없으면 -1)
	 * @returns { MoverHit3D | null }
	 */
	castMover(moverData, translation, queryFilter, ignoredBodyIndex) {
		const state = this.getState();
		this.synchronizeTransformChanges();
		const work = state.queryWork;
		const skin = 0.01 * state.linearSlop;
		const tree = state.tree;
		let closestHit = null;
		tree.boxCast(moverData.aabb, translation.x, translation.y, translation.z, 0xffffffff, (proxyId, maximumFraction) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (shapeData.isSensor || !isPassed || shapeData.bodyIndex === ignoredBodyIndex) {
				return -1;
			}
			const isHit = castShapeOnShape(shapeData, moverData.worldShape, translation.x, translation.y, translation.z, maximumFraction, skin, true, work);
			if (!isHit || (closestHit !== null && work.fraction >= closestHit.amount)) {
				return -1;
			}
			closestHit = new MoverHit3D(shapeData.id, work.fraction, Vector3.create(work.pointX, work.pointY, work.pointZ), Vector3.create(work.normalX, work.normalY, work.normalZ));
			return work.fraction;
		});
		return closestHit;
	}

	//==============================================================================
	// 걸어 다니는 모양이 가장 깊이 겹친 모양 찾기. (캐릭터 컨트롤러가 쓴다, 센서와 그 몸은 뺀다)
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeData3D } moverData 볼록 모양. (자리까지 옮겨 둔 것)
	 * @param { QueryFilter3D } queryFilter 질의 거르기.
	 * @param { number } ignoredBodyIndex 뺄 몸의 칸 번호. (없으면 -1)
	 * @returns { MoverHit3D | null } 겹친 깊이(amount)와 밀어낼 방향(normal). (없으면 null)
	 */
	findMoverPenetration(moverData, queryFilter, ignoredBodyIndex) {
		const state = this.getState();
		this.synchronizeTransformChanges();
		const work = state.queryWork;
		const aabb = moverData.aabb;
		const tree = state.tree;
		let deepestHit = null;
		tree.query(aabb, 0xffffffff, (proxyId) => {
			const shapeIndex = tree.getUserData(proxyId);
			const shapeData = state.shapeDataList[shapeIndex];
			const isPassed = this.isQueryPassed(shapeData, queryFilter);
			if (shapeData.isSensor || !isPassed || shapeData.bodyIndex === ignoredBodyIndex) {
				return true;
			}
			const isPenetrated = computeShapePenetration(shapeData, moverData.worldShape, aabb.minX, aabb.minY, aabb.minZ, aabb.maxX, aabb.maxY, aabb.maxZ, work);
			if (isPenetrated && (deepestHit === null || work.fraction > deepestHit.amount)) {
				deepestHit = new MoverHit3D(shapeData.id, work.fraction, Vector3.create(work.pointX, work.pointY, work.pointZ), Vector3.create(work.normalX, work.normalY, work.normalZ));
			}
			return true;
		});
		return deepestHit;
	}

	//==============================================================================
	// 모양 하나에만 광선을 쏘아 겉면의 법선 얻기. (캐릭터 컨트롤러가 모서리에 닿았을 때 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { ShapeId3D } shapeId 모양 아이디.
	 * @param { Vector3 } origin 시작점.
	 * @param { Vector3 } translation 끝점까지의 이동.
	 * @returns { Vector3 | null } 법선. (맞지 않으면 null)
	 */
	probeShapeNormal(shapeId, origin, translation) {
		const state = this.getState();
		const shapeIndex = this.resolveShapeIndex(shapeId);
		if (shapeIndex === -1) {
			return null;
		}
		const work = state.queryWork;
		const isHit = rayCastShape(state.shapeDataList[shapeIndex], origin.x, origin.y, origin.z, translation.x, translation.y, translation.z, 1, work);
		if (!isHit) {
			return null;
		}
		return Vector3.create(work.normalX, work.normalY, work.normalZ);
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
// 질의 모양 만들기. (볼록 모양만, 메시와 높이판이거나 잘못된 모양이면 null, 안에서 쓴다)
//==============================================================================
/**
 * @param { object } geometry
 * @param { Vector3 } position
 * @param { Quaternion } rotation
 * @returns { ShapeData3D | null }
 */
function createQueryShape(geometry, position, rotation) {
	const queryData = new ShapeData3D();
	const isValid = setShapeGeometry(queryData, geometry);
	if (!isValid || !isUsableVector(position) || !isUsableRotation(rotation) || queryData.type >= ShapeType3D.triangleMesh) {
		return null;
	}
	const matrix = new System.Float64Array(9);
	writeRotationMatrix(rotation.x, rotation.y, rotation.z, rotation.w, matrix, 0);
	moveShape(queryData, position.x, position.y, position.z, matrix);
	return queryData;
}

//==============================================================================
// 동적 몸에 붙지 못하는 모양인지. (속이 비어 질량이 없는 삼각형 메시와 높이맵, 안에서 쓴다)
//==============================================================================
/**
 * @param { number } type ShapeType3D 값.
 * @returns { boolean }
 */
function isStaticOnlyShape(type) {
	return type === ShapeType3D.triangleMesh || type === ShapeType3D.heightField;
}

//==============================================================================
// 몸의 지금 자리를 앞 자리로 적어 두기. (안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData3D } data
 */
function savePreviousTransform(data) {
	data.previousPositionX = data.positionX;
	data.previousPositionY = data.positionY;
	data.previousPositionZ = data.positionZ;
	data.previousRotationX = data.rotationX;
	data.previousRotationY = data.rotationY;
	data.previousRotationZ = data.rotationZ;
	data.previousRotationW = data.rotationW;
}

//==============================================================================
// 지금 돌림에서 질량 중심이 그 자리에 오게 몸을 놓기. (안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData3D } data
 * @param { number } centerX
 * @param { number } centerY
 * @param { number } centerZ
 */
function placeBodyCenter(data, centerX, centerY, centerZ) {
	updateBodyTransform(data);
	const matrix = data.matrix;
	data.positionX = centerX - (matrix[0] * data.localCenterX + matrix[1] * data.localCenterY + matrix[2] * data.localCenterZ);
	data.positionY = centerY - (matrix[3] * data.localCenterX + matrix[4] * data.localCenterY + matrix[5] * data.localCenterZ);
	data.positionZ = centerZ - (matrix[6] * data.localCenterX + matrix[7] * data.localCenterY + matrix[8] * data.localCenterZ);
	data.centerX = centerX;
	data.centerY = centerY;
	data.centerZ = centerZ;
}

//==============================================================================
// 몸이 걸음 동안 지나온 길 적기. (안에서 쓴다)
//==============================================================================
/**
 * @param { BodySweep3D } sweep
 * @param { BodyData3D } data
 * @param { Float64Array } previousMatrix 앞 돌림의 회전 행렬.
 */
function writeBodySweep(sweep, data, previousMatrix) {
	sweep.localCenterX = data.localCenterX;
	sweep.localCenterY = data.localCenterY;
	sweep.localCenterZ = data.localCenterZ;
	sweep.startX = previousMatrix[0] * data.localCenterX + previousMatrix[1] * data.localCenterY + previousMatrix[2] * data.localCenterZ + data.previousPositionX;
	sweep.startY = previousMatrix[3] * data.localCenterX + previousMatrix[4] * data.localCenterY + previousMatrix[5] * data.localCenterZ + data.previousPositionY;
	sweep.startZ = previousMatrix[6] * data.localCenterX + previousMatrix[7] * data.localCenterY + previousMatrix[8] * data.localCenterZ + data.previousPositionZ;
	sweep.endX = data.centerX;
	sweep.endY = data.centerY;
	sweep.endZ = data.centerZ;
	// 짧은 쪽으로 돌게 끝 돌림의 부호를 맞춘다.
	const alignment = data.previousRotationX * data.rotationX + data.previousRotationY * data.rotationY + data.previousRotationZ * data.rotationZ + data.previousRotationW * data.rotationW;
	const sign = alignment < 0 ? -1 : 1;
	sweep.startRotation[0] = data.previousRotationX;
	sweep.startRotation[1] = data.previousRotationY;
	sweep.startRotation[2] = data.previousRotationZ;
	sweep.startRotation[3] = data.previousRotationW;
	sweep.endRotation[0] = sign * data.rotationX;
	sweep.endRotation[1] = sign * data.rotationY;
	sweep.endRotation[2] = sign * data.rotationZ;
	sweep.endRotation[3] = sign * data.rotationW;
	// 돈 각도의 넉넉한 어림. (반각의 사인에 파이를 곱하면 각도보다 작지 않다)
	const cosine = System.Math.min(1, System.Math.abs(alignment));
	const halfSine = System.Math.sqrt(System.Math.max(0, 1 - cosine * cosine));
	sweep.angle = (halfSine < 0.5 ? 2.2 : System.Math.PI) * halfSine;
}

//==============================================================================
// 지나온 길의 그 몫에 몸 세우기. (안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData3D } data
 * @param { BodySweep3D } sweep
 * @param { number } fraction
 */
function placeSweptBody(data, sweep, fraction) {
	const rest = 1 - fraction;
	const start = sweep.startRotation;
	const end = sweep.endRotation;
	setBodyRotation(data, rest * start[0] + fraction * end[0], rest * start[1] + fraction * end[1], rest * start[2] + fraction * end[2], rest * start[3] + fraction * end[3]);
	placeBodyCenter(data, rest * sweep.startX + fraction * sweep.endX, rest * sweep.startY + fraction * sweep.endY, rest * sweep.startZ + fraction * sweep.endZ);
}

//==============================================================================
// 두 모양의 구름 저항 길이. (두 계수 가운데 큰 것 x 두 반지름 가운데 큰 것, 안에서 쓴다. 반지름은 공과 캡슐만 있고, 이 길이에 누르는 힘을 곱한 것이 버티는 돌림힘의 한도다)
//==============================================================================
/**
 * @param { ShapeData3D } shapeA
 * @param { ShapeData3D } shapeB
 * @returns { number }
 */
function calculateRollingResistance(shapeA, shapeB) {
	const rollingResistance = System.Math.max(shapeA.rollingResistance, shapeB.rollingResistance);
	if (!(rollingResistance > 0)) {
		return 0;
	}
	const radiusA = shapeA.type === ShapeType3D.sphere || shapeA.type === ShapeType3D.capsule ? shapeA.worldShape.radius : 0;
	const radiusB = shapeB.type === ShapeType3D.sphere || shapeB.type === ShapeType3D.capsule ? shapeB.worldShape.radius : 0;
	return rollingResistance * System.Math.max(radiusA, radiusB);
}

//==============================================================================
// 닿음에 매니폴드 하나 더하고 고른 접점을 적기. (안에서 쓴다)
//==============================================================================
/**
 * @param { Contact3D } contact
 * @param { BodyData3D } bodyB
 * @param { number } normalX
 * @param { number } normalY
 * @param { number } normalZ
 * @param { Float64Array } points
 * @param { number } base
 * @param { Int32Array } selected
 * @param { number } count
 */
function appendManifold(contact, bodyB, normalX, normalY, normalZ, points, base, selected, count) {
	if (contact.manifolds.length <= contact.manifoldCount) {
		contact.manifolds.push(new Manifold3D());
	}
	const manifold = contact.manifolds[contact.manifoldCount];
	contact.manifoldCount += 1;
	manifold.normalX = normalX;
	manifold.normalY = normalY;
	manifold.normalZ = normalZ;
	manifold.pointCount = count;
	manifold.frictionX = 0;
	manifold.frictionY = 0;
	manifold.frictionZ = 0;
	manifold.twistImpulse = 0;
	manifold.rollingX = 0;
	manifold.rollingY = 0;
	manifold.rollingZ = 0;
	for (let index = 0; index < count; ++index) {
		const source = base + selected[index] * CONTACT_POINT_STRIDE;
		manifold.points[index * 3] = points[source];
		manifold.points[index * 3 + 1] = points[source + 1];
		manifold.points[index * 3 + 2] = points[source + 2];
		manifold.anchors[index * 3] = points[source] - bodyB.centerX;
		manifold.anchors[index * 3 + 1] = points[source + 1] - bodyB.centerY;
		manifold.anchors[index * 3 + 2] = points[source + 2] - bodyB.centerZ;
		manifold.separations[index] = points[source + 3];
		manifold.identifiers[index] = points[source + 4];
		manifold.normalImpulses[index] = 0;
	}
}

//==============================================================================
// 볼록 모양끼리의 접점을 매니폴드 하나로. (안에서 쓴다)
//==============================================================================
/**
 * @param { Contact3D } contact
 * @param { BodyData3D } bodyB
 * @param { number } linearSlop
 * @param { CollisionWork3D } work
 */
function storeConvexManifold(contact, bodyB, linearSlop, work) {
	if (work.pointCount === 0) {
		return;
	}
	let count = work.pointCount;
	if (count > 4) {
		count = reduceContactPoints(work.points, 0, work.pointCount, work.normalX, work.normalY, work.normalZ, linearSlop, work.selected);
	}
	else {
		for (let index = 0; index < count; ++index) {
			work.selected[index] = index;
		}
	}
	appendManifold(contact, bodyB, work.normalX, work.normalY, work.normalZ, work.points, 0, work.selected, count);
}

//==============================================================================
// 메시나 높이판과 볼록 모양의 매니폴드들 짓기. (안에서 쓴다)
//==============================================================================
/**
 * @param { Contact3D } contact
 * @param { ShapeData3D } shapeA 메시나 높이판.
 * @param { ShapeData3D } shapeB 볼록 모양.
 * @param { BodyData3D } bodyB
 * @param { number } speculativeDistance
 * @param { number } linearSlop
 * @param { CollisionWork3D } work
 * @param { TriangleWork3D } triangle
 */
function collideTriangles(contact, shapeA, shapeB, bodyB, speculativeDistance, linearSlop, work, triangle) {
	const aabb = shapeB.aabb;
	queryShapeTriangles(shapeA, aabb.minX - speculativeDistance, aabb.minY - speculativeDistance, aabb.minZ - speculativeDistance, aabb.maxX + speculativeDistance, aabb.maxY + speculativeDistance, aabb.maxZ + speculativeDistance, triangle);
	const isDoubleSided = shapeA.type === ShapeType3D.triangleMesh && shapeA.mesh.isDoubleSided;
	triangle.clusterCount = 0;
	const triangleCount = triangle.triangleList.length;
	for (let listIndex = 0; listIndex < triangleCount; ++listIndex) {
		loadShapeTriangle(shapeA, triangle.triangleList[listIndex], triangle);
		collideTriangle(triangle, isDoubleSided, shapeB.worldShape, speculativeDistance, linearSlop, work);
		appendToCluster(triangle, linearSlop, work);
	}
	for (let cluster = 0; cluster < triangle.clusterCount; ++cluster) {
		compactCluster(triangle, cluster, linearSlop, work);
		const count = triangle.clusterPointCounts[cluster];
		for (let index = 0; index < count; ++index) {
			work.selected[index] = index;
		}
		appendManifold(contact, bodyB, triangle.clusterNormals[cluster * 3], triangle.clusterNormals[cluster * 3 + 1], triangle.clusterNormals[cluster * 3 + 2], triangle.clusterPoints, getClusterBase(cluster), work.selected, count);
	}
}

//==============================================================================
// 앞 걸음의 매니폴드에서 충격 이어 오기. (법선이 가장 비슷한 것, 점은 번호로, 없으면 가까운 점으로, 안에서 쓴다)
//==============================================================================
/**
 * @param { Manifold3D } manifold
 * @param { Manifold3D[] } oldManifolds
 * @param { number } oldManifoldCount
 * @param { number } maximumDistanceSquared
 */
function matchManifold(manifold, oldManifolds, oldManifoldCount, maximumDistanceSquared) {
	let bestAlignment = MATCH_ALIGNMENT;
	let bestIndex = -1;
	for (let index = 0; index < oldManifoldCount; ++index) {
		const old = oldManifolds[index];
		const alignment = manifold.normalX * old.normalX + manifold.normalY * old.normalY + manifold.normalZ * old.normalZ;
		if (alignment > bestAlignment) {
			bestAlignment = alignment;
			bestIndex = index;
		}
	}
	if (bestIndex < 0) {
		return;
	}
	const old = oldManifolds[bestIndex];
	manifold.frictionX = old.frictionX;
	manifold.frictionY = old.frictionY;
	manifold.frictionZ = old.frictionZ;
	manifold.twistImpulse = old.twistImpulse;
	manifold.rollingX = old.rollingX;
	manifold.rollingY = old.rollingY;
	manifold.rollingZ = old.rollingZ;
	let usedBits = 0;
	let unmatchedBits = 0;
	for (let index = 0; index < manifold.pointCount; ++index) {
		let isMatched = false;
		for (let oldIndex = 0; oldIndex < old.pointCount; ++oldIndex) {
			if ((usedBits & (1 << oldIndex)) === 0 && old.identifiers[oldIndex] === manifold.identifiers[index]) {
				manifold.normalImpulses[index] = old.normalImpulses[oldIndex];
				usedBits = usedBits | (1 << oldIndex);
				isMatched = true;
				break;
			}
		}
		if (!isMatched) {
			unmatchedBits = unmatchedBits | (1 << index);
		}
	}
	for (let index = 0; index < manifold.pointCount; ++index) {
		if ((unmatchedBits & (1 << index)) === 0) {
			continue;
		}
		let bestDistance = maximumDistanceSquared;
		let bestOld = -1;
		for (let oldIndex = 0; oldIndex < old.pointCount; ++oldIndex) {
			if ((usedBits & (1 << oldIndex)) !== 0) {
				continue;
			}
			const deltaX = manifold.anchors[index * 3] - old.anchors[oldIndex * 3];
			const deltaY = manifold.anchors[index * 3 + 1] - old.anchors[oldIndex * 3 + 1];
			const deltaZ = manifold.anchors[index * 3 + 2] - old.anchors[oldIndex * 3 + 2];
			const distanceSquared = deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ;
			if (distanceSquared < bestDistance) {
				bestDistance = distanceSquared;
				bestOld = oldIndex;
			}
		}
		if (bestOld >= 0) {
			manifold.normalImpulses[index] = old.normalImpulses[bestOld];
			usedBits = usedBits | (1 << bestOld);
		}
	}
}

//==============================================================================
// 하위 걸음 수를 1 부터 최대 수까지로 맞추기.
//==============================================================================
/**
 * @param { number } subStepCount
 * @returns { number }
 */
function limitSubStepCount(subStepCount) {
	return subStepCount >= 1 ? System.Math.min(MAXIMUM_SUB_STEP_COUNT, System.Math.floor(subStepCount)) : 1;
}
