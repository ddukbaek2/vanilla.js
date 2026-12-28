//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { Vector3 } from "../../base/vector3.js";
import { Quaternion } from "../../base/quaternion.js";
import { PhysicsMath2D } from "../physics2d/physicsmath2d.js";
import { Softness, makeSoftness } from "../physics2d/solver2d.js";
import { BodyData3D } from "./body3d.js";
import { BodyId3D, JointId3D } from "./physicsid3d.js";
import { PhysicsMath3D, chooseNumber, chooseUsableNumber, invertSymmetric, isUsableNumber, writeRotationMatrix } from "./physicsmath3d.js";
import { BODY_DELTA, BODY_INVERSE_INERTIA, BODY_MATRIX, BODY_STRIDE, StepContext3D, applySolverImpulse, computeAxisInertia } from "./solver3d.js";


//==============================================================================
// 3D 물리의 이음매. (거리, 공, 경첩, 미닫이, 고정, 바퀴)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 이음매마다 두 몸에 틀(닻과 돌림)을 하나씩 둔다. 두 틀이 겹친 것이 각도 0, 자리 0 이고, 도는 축과 옮겨 가는 축은 틀의 x 축이다. (유니티 이음매의 기본 축과 같다)
//   정의의 setWorldFrame 이 월드의 닻과 축에서 두 틀을 셈해 준다.
// - 풀이는 하위 걸음마다 지금 자리에서 축을 다시 셈하는 부드러운 구속이다. 닻은 세 방향을 함께, 나머지는 한 줄씩 푼다. (Erin Catto, GDC 2011 Soft Constraints)
// - 러스트 vanilla-engine 의 experimental::physics3d::joint3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 푸는 때. (웜 스타트, 풀기, 이완)
export const JOINT_MODE_WARM_START = 0;
export const JOINT_MODE_SOLVE = 1;
export const JOINT_MODE_RELAX = 2;
// 셈 자리의 칸. (A 의 팔 3, A 의 세 축 9, B 의 팔 3, B 의 세 축 9, 두 닻 사이 3, 풀 줄 9)
const WORK_ARM_A = 0;
const WORK_AXIS_A = 3;
const WORK_ARM_B = 12;
const WORK_AXIS_B = 15;
const WORK_SEPARATION = 24;
const WORK_ROW = 27;


//==============================================================================
// 이음매의 종류.
//==============================================================================
/** @enum { number } */
export const JointType3D = System.Object.freeze({
	distance: 0, // 거리.
	ball: 1, // 공.
	hinge: 2, // 경첩.
	slider: 3, // 미닫이.
	weld: 4, // 고정.
	wheel: 5, // 바퀴.
});


//==============================================================================
// 거리 이음매 정의.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 두 닻 사이를 정한 길이로 잇는다. 막대거나, enableSpring 이면 용수철이고 한도를 둘 수 있다.
//==============================================================================
/**
 * @example <caption>천장에 막대로 매단 공</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
 * const ceilingId = world.createBody(new Experimental.BodyDefinition3D());
 * const ballDefinition = new Experimental.BodyDefinition3D();
 * ballDefinition.type = Experimental.BodyType3D.dynamic;
 * ballDefinition.position = Vector3.create(0, -2, 0);
 * const ballId = world.createBody(ballDefinition);
 * world.createShape(ballId, new Experimental.ShapeDefinition3D(), Experimental.Sphere3D.create(Vector3.zero(), 0.5));
 * const jointDefinition = new Experimental.DistanceJointDefinition3D();
 * jointDefinition.bodyIdA = ceilingId;
 * jointDefinition.bodyIdB = ballId;
 * jointDefinition.length = 2;
 * const jointId = world.createDistanceJoint(jointDefinition);
 * for (let index = 0; index < 60; ++index) {
 * 	world.step(1 / 60, 4);
 * }
 * console.log(jointId.getIndex(), world.getBody(ballId).getPosition().y.toFixed(2));
 */
export class DistanceJointDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { BodyId3D | null } */ bodyIdA; // 첫 몸.
	/** @type { BodyId3D | null } */ bodyIdB; // 둘째 몸.
	/** @type { Vector3 } */ localAnchorA; // 첫 몸 기준 닻.
	/** @type { Vector3 } */ localAnchorB; // 둘째 몸 기준 닻.
	/** @type { number } */ length; // 쉬는 길이. (기본 1)
	/** @type { boolean } */ enableSpring; // 용수철로 할지. (기본 거짓이면 막대)
	/** @type { number } */ hertz; // 용수철 진동수. (헤르츠, 기본 0)
	/** @type { number } */ dampingRatio; // 용수철 감쇠비. (기본 0)
	/** @type { boolean } */ enableLimit; // 길이 한도를 쓸지. (용수철일 때만, 기본 거짓)
	/** @type { number } */ minLength; // 가장 짧은 길이.
	/** @type { number } */ maxLength; // 가장 긴 길이.
	/** @type { boolean } */ collideConnected; // 두 몸끼리 부딪힐지. (기본 거짓)
	/** @type { any } */ userData; // 사용자 값.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.bodyIdA = null;
		this.bodyIdB = null;
		this.localAnchorA = Vector3.zero();
		this.localAnchorB = Vector3.zero();
		this.length = 1;
		this.enableSpring = false;
		this.hertz = 0;
		this.dampingRatio = 0;
		this.enableLimit = false;
		this.minLength = 0;
		this.maxLength = System.Number.MAX_VALUE;
		this.collideConnected = false;
		this.userData = null;
	}
}


//==============================================================================
// 공 이음매 정의.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 두 닻을 한 점에 묶고 어느 쪽으로든 돌게 한다. 어깨와 사슬에 쓴다. 원뿔 한도는 두 틀의 x 축 사이 각도, 비틀림 한도는 x 축 둘레 각도다.
//==============================================================================
/**
 * @example <caption>천장에 점으로 매단 공</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
 * const ceilingId = world.createBody(new Experimental.BodyDefinition3D());
 * const ballDefinition = new Experimental.BodyDefinition3D();
 * ballDefinition.type = Experimental.BodyType3D.dynamic;
 * ballDefinition.position = Vector3.create(0, -2, 0);
 * const ballId = world.createBody(ballDefinition);
 * world.createShape(ballId, new Experimental.ShapeDefinition3D(), Experimental.Sphere3D.create(Vector3.zero(), 0.5));
 * const jointDefinition = new Experimental.BallJointDefinition3D();
 * jointDefinition.bodyIdA = ceilingId;
 * jointDefinition.bodyIdB = ballId;
 * jointDefinition.setWorldFrame(world, Vector3.zero(), Vector3.create(0, -1, 0), null);
 * const jointId = world.createBallJoint(jointDefinition);
 * for (let index = 0; index < 60; ++index) {
 * 	world.step(1 / 60, 4);
 * }
 * console.log(jointId.getIndex(), world.getBody(ballId).getPosition().y.toFixed(2));
 */
export class BallJointDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { BodyId3D | null } */ bodyIdA; // 첫 몸.
	/** @type { BodyId3D | null } */ bodyIdB; // 둘째 몸.
	/** @type { Vector3 } */ localAnchorA; // 첫 몸 기준 닻.
	/** @type { Vector3 } */ localAnchorB; // 둘째 몸 기준 닻.
	/** @type { Quaternion } */ localRotationA; // 첫 몸 기준 틀의 돌림.
	/** @type { Quaternion } */ localRotationB; // 둘째 몸 기준 틀의 돌림.
	/** @type { boolean } */ enableConeLimit; // 원뿔 한도를 쓸지. (기본 거짓)
	/** @type { number } */ coneAngle; // x 축이 벌어질 수 있는 가장 큰 각도. (라디안)
	/** @type { boolean } */ enableTwistLimit; // 비틀림 한도를 쓸지. (기본 거짓)
	/** @type { number } */ lowerTwistAngle; // 가장 작은 비틀림 각도. (라디안)
	/** @type { number } */ upperTwistAngle; // 가장 큰 비틀림 각도. (라디안)
	/** @type { boolean } */ collideConnected; // 두 몸끼리 부딪힐지. (기본 거짓)
	/** @type { any } */ userData; // 사용자 값.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.bodyIdA = null;
		this.bodyIdB = null;
		this.localAnchorA = Vector3.zero();
		this.localAnchorB = Vector3.zero();
		this.localRotationA = Quaternion.identity();
		this.localRotationB = Quaternion.identity();
		this.enableConeLimit = false;
		this.coneAngle = 0;
		this.enableTwistLimit = false;
		this.lowerTwistAngle = 0;
		this.upperTwistAngle = 0;
		this.collideConnected = false;
		this.userData = null;
	}

	//==============================================================================
	// 월드의 닻과 축에서 두 몸의 틀 셈하기. (bodyIdA, bodyIdB 를 먼저 넣는다, 지금 두 몸의 자리에서 각도와 자리가 0 이 된다)
	//==============================================================================
	/**
	 * @param { PhysicsWorld3D } world 두 몸이 든 월드.
	 * @param { Vector3 } anchor 닻. (월드)
	 * @param { Vector3 } axis 틀의 x 축. (월드)
	 * @param { Vector3 | null } secondAxis 각도 0 을 정하는 틀의 z 축. (월드, null 이면 알아서 고른다)
	 */
	setWorldFrame(world, anchor, axis, secondAxis) {
		assignWorldFrame(this, world, anchor, axis, secondAxis);
	}
}


//==============================================================================
// 경첩 이음매 정의.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 두 닻을 한 점에 묶고 틀의 x 축으로만 돌게 한다. 문과 바퀴 축에 쓴다. 각도는 A 틀의 y 축에서 B 틀의 y 축까지다.
//==============================================================================
/**
 * @example <caption>z 축으로만 흔들리는 추</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
 * const ceilingId = world.createBody(new Experimental.BodyDefinition3D());
 * const ballDefinition = new Experimental.BodyDefinition3D();
 * ballDefinition.type = Experimental.BodyType3D.dynamic;
 * ballDefinition.position = Vector3.create(0, -2, 0);
 * const ballId = world.createBody(ballDefinition);
 * world.createShape(ballId, new Experimental.ShapeDefinition3D(), Experimental.Sphere3D.create(Vector3.zero(), 0.5));
 * const jointDefinition = new Experimental.HingeJointDefinition3D();
 * jointDefinition.bodyIdA = ceilingId;
 * jointDefinition.bodyIdB = ballId;
 * jointDefinition.setWorldFrame(world, Vector3.zero(), Vector3.create(0, 0, 1), null);
 * jointDefinition.enableLimit = true;
 * jointDefinition.lowerAngle = -0.5;
 * jointDefinition.upperAngle = 0.5;
 * const jointId = world.createHingeJoint(jointDefinition);
 * for (let index = 0; index < 60; ++index) {
 * 	world.step(1 / 60, 4);
 * }
 * console.log(jointId.getIndex(), world.getBody(ballId).getPosition().y.toFixed(2));
 */
export class HingeJointDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { BodyId3D | null } */ bodyIdA; // 첫 몸.
	/** @type { BodyId3D | null } */ bodyIdB; // 둘째 몸.
	/** @type { Vector3 } */ localAnchorA; // 첫 몸 기준 닻.
	/** @type { Vector3 } */ localAnchorB; // 둘째 몸 기준 닻.
	/** @type { Quaternion } */ localRotationA; // 첫 몸 기준 틀의 돌림.
	/** @type { Quaternion } */ localRotationB; // 둘째 몸 기준 틀의 돌림.
	/** @type { boolean } */ enableSpring; // 용수철을 쓸지. (기본 거짓)
	/** @type { number } */ hertz; // 용수철 진동수. (헤르츠, 기본 0)
	/** @type { number } */ dampingRatio; // 용수철 감쇠비. (기본 0)
	/** @type { number } */ targetAngle; // 용수철이 끄는 각도. (라디안, 기본 0)
	/** @type { boolean } */ enableMotor; // 모터를 쓸지. (기본 거짓)
	/** @type { number } */ maxMotorTorque; // 모터의 가장 큰 돌림힘.
	/** @type { number } */ motorSpeed; // 모터 각속도. (초당 라디안)
	/** @type { boolean } */ enableLimit; // 각도 한도를 쓸지. (기본 거짓)
	/** @type { number } */ lowerAngle; // 가장 작은 각도. (라디안, -파이 이상)
	/** @type { number } */ upperAngle; // 가장 큰 각도. (라디안, 파이 이하)
	/** @type { boolean } */ collideConnected; // 두 몸끼리 부딪힐지. (기본 거짓)
	/** @type { any } */ userData; // 사용자 값.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.bodyIdA = null;
		this.bodyIdB = null;
		this.localAnchorA = Vector3.zero();
		this.localAnchorB = Vector3.zero();
		this.localRotationA = Quaternion.identity();
		this.localRotationB = Quaternion.identity();
		this.enableSpring = false;
		this.hertz = 0;
		this.dampingRatio = 0;
		this.targetAngle = 0;
		this.enableMotor = false;
		this.maxMotorTorque = 0;
		this.motorSpeed = 0;
		this.enableLimit = false;
		this.lowerAngle = 0;
		this.upperAngle = 0;
		this.collideConnected = false;
		this.userData = null;
	}

	//==============================================================================
	// 월드의 닻과 축에서 두 몸의 틀 셈하기. (bodyIdA, bodyIdB 를 먼저 넣는다, 지금 두 몸의 자리에서 각도와 자리가 0 이 된다)
	//==============================================================================
	/**
	 * @param { PhysicsWorld3D } world 두 몸이 든 월드.
	 * @param { Vector3 } anchor 닻. (월드)
	 * @param { Vector3 } axis 틀의 x 축. (월드)
	 * @param { Vector3 | null } secondAxis 각도 0 을 정하는 틀의 z 축. (월드, null 이면 알아서 고른다)
	 */
	setWorldFrame(world, anchor, axis, secondAxis) {
		assignWorldFrame(this, world, anchor, axis, secondAxis);
	}
}


//==============================================================================
// 미닫이 이음매 정의.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 돌지 못하게 묶고 A 틀의 x 축으로만 옮겨 가게 한다. 서랍과 승강기에 쓴다.
//==============================================================================
/**
 * @example <caption>아래로만 미끄러지는 추</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
 * const ceilingId = world.createBody(new Experimental.BodyDefinition3D());
 * const ballDefinition = new Experimental.BodyDefinition3D();
 * ballDefinition.type = Experimental.BodyType3D.dynamic;
 * ballDefinition.position = Vector3.create(0, -2, 0);
 * const ballId = world.createBody(ballDefinition);
 * world.createShape(ballId, new Experimental.ShapeDefinition3D(), Experimental.Sphere3D.create(Vector3.zero(), 0.5));
 * const jointDefinition = new Experimental.SliderJointDefinition3D();
 * jointDefinition.bodyIdA = ceilingId;
 * jointDefinition.bodyIdB = ballId;
 * jointDefinition.setWorldFrame(world, Vector3.create(0, -2, 0), Vector3.create(0, -1, 0), null);
 * jointDefinition.enableLimit = true;
 * jointDefinition.upperTranslation = 1;
 * const jointId = world.createSliderJoint(jointDefinition);
 * for (let index = 0; index < 60; ++index) {
 * 	world.step(1 / 60, 4);
 * }
 * console.log(jointId.getIndex(), world.getBody(ballId).getPosition().y.toFixed(2));
 */
export class SliderJointDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { BodyId3D | null } */ bodyIdA; // 첫 몸.
	/** @type { BodyId3D | null } */ bodyIdB; // 둘째 몸.
	/** @type { Vector3 } */ localAnchorA; // 첫 몸 기준 닻.
	/** @type { Vector3 } */ localAnchorB; // 둘째 몸 기준 닻.
	/** @type { Quaternion } */ localRotationA; // 첫 몸 기준 틀의 돌림.
	/** @type { Quaternion } */ localRotationB; // 둘째 몸 기준 틀의 돌림.
	/** @type { boolean } */ enableSpring; // 용수철을 쓸지. (기본 거짓)
	/** @type { number } */ hertz; // 용수철 진동수. (헤르츠, 기본 0)
	/** @type { number } */ dampingRatio; // 용수철 감쇠비. (기본 0)
	/** @type { number } */ targetTranslation; // 용수철이 끄는 자리. (기본 0)
	/** @type { boolean } */ enableMotor; // 모터를 쓸지. (기본 거짓)
	/** @type { number } */ maxMotorForce; // 모터의 가장 큰 힘.
	/** @type { number } */ motorSpeed; // 모터 속력. (초당 길이)
	/** @type { boolean } */ enableLimit; // 자리 한도를 쓸지. (기본 거짓)
	/** @type { number } */ lowerTranslation; // 가장 작은 자리.
	/** @type { number } */ upperTranslation; // 가장 큰 자리.
	/** @type { boolean } */ collideConnected; // 두 몸끼리 부딪힐지. (기본 거짓)
	/** @type { any } */ userData; // 사용자 값.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.bodyIdA = null;
		this.bodyIdB = null;
		this.localAnchorA = Vector3.zero();
		this.localAnchorB = Vector3.zero();
		this.localRotationA = Quaternion.identity();
		this.localRotationB = Quaternion.identity();
		this.enableSpring = false;
		this.hertz = 0;
		this.dampingRatio = 0;
		this.targetTranslation = 0;
		this.enableMotor = false;
		this.maxMotorForce = 0;
		this.motorSpeed = 0;
		this.enableLimit = false;
		this.lowerTranslation = 0;
		this.upperTranslation = 0;
		this.collideConnected = false;
		this.userData = null;
	}

	//==============================================================================
	// 월드의 닻과 축에서 두 몸의 틀 셈하기. (bodyIdA, bodyIdB 를 먼저 넣는다, 지금 두 몸의 자리에서 각도와 자리가 0 이 된다)
	//==============================================================================
	/**
	 * @param { PhysicsWorld3D } world 두 몸이 든 월드.
	 * @param { Vector3 } anchor 닻. (월드)
	 * @param { Vector3 } axis 틀의 x 축. (월드)
	 * @param { Vector3 | null } secondAxis 각도 0 을 정하는 틀의 z 축. (월드, null 이면 알아서 고른다)
	 */
	setWorldFrame(world, anchor, axis, secondAxis) {
		assignWorldFrame(this, world, anchor, axis, secondAxis);
	}
}


//==============================================================================
// 고정 이음매 정의.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 두 몸을 자리와 돌림까지 붙인다. 진동수를 주면 용수철처럼 휜다.
//==============================================================================
/**
 * @example <caption>천장에 붙인 공</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
 * const ceilingId = world.createBody(new Experimental.BodyDefinition3D());
 * const ballDefinition = new Experimental.BodyDefinition3D();
 * ballDefinition.type = Experimental.BodyType3D.dynamic;
 * ballDefinition.position = Vector3.create(0, -2, 0);
 * const ballId = world.createBody(ballDefinition);
 * world.createShape(ballId, new Experimental.ShapeDefinition3D(), Experimental.Sphere3D.create(Vector3.zero(), 0.5));
 * const jointDefinition = new Experimental.WeldJointDefinition3D();
 * jointDefinition.bodyIdA = ceilingId;
 * jointDefinition.bodyIdB = ballId;
 * jointDefinition.setWorldFrame(world, Vector3.create(0, -1, 0), Vector3.create(1, 0, 0), null);
 * const jointId = world.createWeldJoint(jointDefinition);
 * for (let index = 0; index < 60; ++index) {
 * 	world.step(1 / 60, 4);
 * }
 * console.log(jointId.getIndex(), world.getBody(ballId).getPosition().y.toFixed(2));
 */
export class WeldJointDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { BodyId3D | null } */ bodyIdA; // 첫 몸.
	/** @type { BodyId3D | null } */ bodyIdB; // 둘째 몸.
	/** @type { Vector3 } */ localAnchorA; // 첫 몸 기준 닻.
	/** @type { Vector3 } */ localAnchorB; // 둘째 몸 기준 닻.
	/** @type { Quaternion } */ localRotationA; // 첫 몸 기준 틀의 돌림.
	/** @type { Quaternion } */ localRotationB; // 둘째 몸 기준 틀의 돌림.
	/** @type { number } */ linearHertz; // 자리 용수철 진동수. (0 이면 단단함)
	/** @type { number } */ linearDampingRatio; // 자리 용수철 감쇠비.
	/** @type { number } */ angularHertz; // 돌림 용수철 진동수. (0 이면 단단함)
	/** @type { number } */ angularDampingRatio; // 돌림 용수철 감쇠비.
	/** @type { boolean } */ collideConnected; // 두 몸끼리 부딪힐지. (기본 거짓)
	/** @type { any } */ userData; // 사용자 값.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.bodyIdA = null;
		this.bodyIdB = null;
		this.localAnchorA = Vector3.zero();
		this.localAnchorB = Vector3.zero();
		this.localRotationA = Quaternion.identity();
		this.localRotationB = Quaternion.identity();
		this.linearHertz = 0;
		this.linearDampingRatio = 0;
		this.angularHertz = 0;
		this.angularDampingRatio = 0;
		this.collideConnected = false;
		this.userData = null;
	}

	//==============================================================================
	// 월드의 닻과 축에서 두 몸의 틀 셈하기. (bodyIdA, bodyIdB 를 먼저 넣는다, 지금 두 몸의 자리에서 각도와 자리가 0 이 된다)
	//==============================================================================
	/**
	 * @param { PhysicsWorld3D } world 두 몸이 든 월드.
	 * @param { Vector3 } anchor 닻. (월드)
	 * @param { Vector3 } axis 틀의 x 축. (월드)
	 * @param { Vector3 | null } secondAxis 각도 0 을 정하는 틀의 z 축. (월드, null 이면 알아서 고른다)
	 */
	setWorldFrame(world, anchor, axis, secondAxis) {
		assignWorldFrame(this, world, anchor, axis, secondAxis);
	}
}


//==============================================================================
// 바퀴 이음매 정의.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 바퀴(B)가 차체(A) 틀의 x 축으로 오르내리고, 그 축 둘레로 꺾이고, B 틀의 z 축으로 구른다.
//==============================================================================
/**
 * @example <caption>위아래로 받치고 z 축으로 구르는 바퀴</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
 * const ceilingId = world.createBody(new Experimental.BodyDefinition3D());
 * const ballDefinition = new Experimental.BodyDefinition3D();
 * ballDefinition.type = Experimental.BodyType3D.dynamic;
 * ballDefinition.position = Vector3.create(0, -2, 0);
 * const ballId = world.createBody(ballDefinition);
 * world.createShape(ballId, new Experimental.ShapeDefinition3D(), Experimental.Sphere3D.create(Vector3.zero(), 0.5));
 * const jointDefinition = new Experimental.WheelJointDefinition3D();
 * jointDefinition.bodyIdA = ceilingId;
 * jointDefinition.bodyIdB = ballId;
 * jointDefinition.setWorldFrame(world, Vector3.create(0, -2, 0), Vector3.create(0, 1, 0), Vector3.create(0, 0, 1));
 * jointDefinition.hertz = 4;
 * jointDefinition.enableMotor = true;
 * jointDefinition.maxMotorTorque = 10;
 * jointDefinition.motorSpeed = 5;
 * const jointId = world.createWheelJoint(jointDefinition);
 * for (let index = 0; index < 60; ++index) {
 * 	world.step(1 / 60, 4);
 * }
 * console.log(jointId.getIndex(), world.getBody(ballId).getPosition().y.toFixed(2));
 */
export class WheelJointDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { BodyId3D | null } */ bodyIdA; // 첫 몸.
	/** @type { BodyId3D | null } */ bodyIdB; // 둘째 몸.
	/** @type { Vector3 } */ localAnchorA; // 첫 몸 기준 닻.
	/** @type { Vector3 } */ localAnchorB; // 둘째 몸 기준 닻.
	/** @type { Quaternion } */ localRotationA; // 첫 몸 기준 틀의 돌림.
	/** @type { Quaternion } */ localRotationB; // 둘째 몸 기준 틀의 돌림.
	/** @type { boolean } */ enableSpring; // 오르내림 용수철을 쓸지. (기본 참)
	/** @type { number } */ hertz; // 용수철 진동수. (기본 1)
	/** @type { number } */ dampingRatio; // 용수철 감쇠비. (기본 0.7)
	/** @type { boolean } */ enableLimit; // 오르내림 한도를 쓸지. (기본 거짓)
	/** @type { number } */ lowerTranslation; // 가장 작은 오르내림 자리.
	/** @type { number } */ upperTranslation; // 가장 큰 오르내림 자리.
	/** @type { boolean } */ enableMotor; // 구르는 모터를 쓸지. (기본 거짓)
	/** @type { number } */ maxMotorTorque; // 모터의 가장 큰 돌림힘.
	/** @type { number } */ motorSpeed; // 모터 각속도. (초당 라디안)
	/** @type { number } */ steeringAngle; // 꺾을 각도. (라디안, 기본 0)
	/** @type { number } */ steeringHertz; // 꺾임 용수철 진동수. (0 이면 단단하게 맞춘다)
	/** @type { number } */ steeringDampingRatio; // 꺾임 용수철 감쇠비. (기본 1)
	/** @type { boolean } */ collideConnected; // 두 몸끼리 부딪힐지. (기본 거짓)
	/** @type { any } */ userData; // 사용자 값.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.bodyIdA = null;
		this.bodyIdB = null;
		this.localAnchorA = Vector3.zero();
		this.localAnchorB = Vector3.zero();
		this.localRotationA = Quaternion.identity();
		this.localRotationB = Quaternion.identity();
		this.enableSpring = true;
		this.hertz = 1;
		this.dampingRatio = 0.7;
		this.enableLimit = false;
		this.lowerTranslation = 0;
		this.upperTranslation = 0;
		this.enableMotor = false;
		this.maxMotorTorque = 0;
		this.motorSpeed = 0;
		this.steeringAngle = 0;
		this.steeringHertz = 0;
		this.steeringDampingRatio = 1;
		this.collideConnected = false;
		this.userData = null;
	}

	//==============================================================================
	// 월드의 닻과 축에서 두 몸의 틀 셈하기. (bodyIdA, bodyIdB 를 먼저 넣는다, 지금 두 몸의 자리에서 각도와 자리가 0 이 된다)
	//==============================================================================
	/**
	 * @param { PhysicsWorld3D } world 두 몸이 든 월드.
	 * @param { Vector3 } anchor 닻. (월드)
	 * @param { Vector3 } axis 오르내리고 꺾이는 축. (월드)
	 * @param { Vector3 | null } secondAxis 구르는 축. (월드, null 이면 알아서 고른다)
	 */
	setWorldFrame(world, anchor, axis, secondAxis) {
		assignWorldFrame(this, world, anchor, axis, secondAxis);
	}
}


//==============================================================================
// 정의에 월드의 닻과 축으로 셈한 틀 넣기. (안에서 쓴다)
//==============================================================================
/**
 * @param { object } definition
 * @param { object } world PhysicsWorld3D.
 * @param { Vector3 } anchor
 * @param { Vector3 } axis
 * @param { Vector3 | null } secondAxis
 */
function assignWorldFrame(definition, world, anchor, axis, secondAxis) {
	const bodyA = world.getBody(definition.bodyIdA);
	const bodyB = world.getBody(definition.bodyIdB);
	if (bodyA === null || bodyB === null) {
		return;
	}
	const frameRotation = PhysicsMath3D.computeFrameRotation(axis, secondAxis);
	definition.localAnchorA = bodyA.getLocalPoint(anchor);
	definition.localAnchorB = bodyB.getLocalPoint(anchor);
	definition.localRotationA = PhysicsMath3D.computeRelativeRotation(bodyA.getRotation(), frameRotation);
	definition.localRotationB = PhysicsMath3D.computeRelativeRotation(bodyB.getRotation(), frameRotation);
}


//==============================================================================
// 이음매 자료. (월드가 셈에 쓰는 값, 안에서 쓴다)
//==============================================================================
export class JointData3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.id = null;
		this.type = JointType3D.distance;
		this.bodyIndexA = -1;
		this.bodyIndexB = -1;
		this.bodyIdA = null;
		this.bodyIdB = null;
		this.localAnchorAX = 0;
		this.localAnchorAY = 0;
		this.localAnchorAZ = 0;
		this.localAnchorBX = 0;
		this.localAnchorBY = 0;
		this.localAnchorBZ = 0;
		this.localRotationAX = 0;
		this.localRotationAY = 0;
		this.localRotationAZ = 0;
		this.localRotationAW = 1;
		this.localRotationBX = 0;
		this.localRotationBY = 0;
		this.localRotationBZ = 0;
		this.localRotationBW = 1;
		this.collideConnected = false;
		this.userData = null;
		// 종류마다 쓰는 값.
		this.restLength = 1;
		this.minLength = 0;
		this.maxLength = System.Number.MAX_VALUE;
		this.enableSpring = false;
		this.hertz = 0;
		this.dampingRatio = 0;
		this.springTarget = 0; // 용수철이 끄는 각도나 자리.
		this.enableMotor = false;
		this.maxMotorTorque = 0; // 미닫이면 힘.
		this.motorSpeed = 0;
		this.enableLimit = false; // 공이면 비틀림 한도.
		this.lowerLimit = 0;
		this.upperLimit = 0;
		this.enableConeLimit = false;
		this.coneAngle = 0;
		this.linearHertz = 0;
		this.linearDampingRatio = 0;
		this.angularHertz = 0; // 바퀴면 꺾임 용수철.
		this.angularDampingRatio = 0;
		this.steeringAngle = 0;
		// 셈 자리.
		this.solverOffsetA = 0;
		this.solverOffsetB = 0;
		this.frame = new System.Float64Array(27); // 걸음 처음의 틀. (work 의 앞 27 칸과 같은 꼴, 끝 셋은 질량 중심 사이)
		this.work = new System.Float64Array(36);
		this.mass = new System.Float64Array(6);
		this.inverseMass = new System.Float64Array(6);
		this.springSoftness = new Softness();
		this.linearSoftness = new Softness();
		this.angularSoftness = new Softness();
		this.impulses = new System.Float64Array(12); // 0 ~ 2 닻, 3 ~ 5 돌림, 6 용수철, 7 모터, 8 아래 한도, 9 위 한도, 10 원뿔.
		this.isWakeRequested = false;
	}
}


//==============================================================================
// 이음매. (두 몸을 잇는 구속 하나)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - PhysicsWorld3D 의 createDistanceJoint, createHingeJoint 같은 함수로 만들고 getJoint(jointId) 로 얻는다. 직접 만들지 않는다.
// - 값을 바꾸면 다음 걸음에 두 몸이 깬다.
//==============================================================================
/**
 * @example <caption>도는 문의 모터 바꾸기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
 * const ceilingId = world.createBody(new Experimental.BodyDefinition3D());
 * const ballDefinition = new Experimental.BodyDefinition3D();
 * ballDefinition.type = Experimental.BodyType3D.dynamic;
 * ballDefinition.position = Vector3.create(0, -2, 0);
 * const ballId = world.createBody(ballDefinition);
 * world.createShape(ballId, new Experimental.ShapeDefinition3D(), Experimental.Sphere3D.create(Vector3.zero(), 0.5));
 * const jointDefinition = new Experimental.HingeJointDefinition3D();
 * jointDefinition.bodyIdA = ceilingId;
 * jointDefinition.bodyIdB = ballId;
 * jointDefinition.setWorldFrame(world, Vector3.create(0, -2, 0), Vector3.create(0, 1, 0), null);
 * const joint = world.getJoint(world.createHingeJoint(jointDefinition));
 * joint.setMotorEnabled(true);
 * joint.setMaxMotorTorque(100);
 * joint.setMotorSpeed(2);
 * world.step(1 / 60, 4);
 * console.log(world.getBody(ballId).getAngularVelocity().y.toFixed(3));
 */
export class Joint3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { JointData3D } */ #data;

	//==============================================================================
	// 생성. (월드가 만든다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { JointData3D } data 이음매 자료.
	 */
	constructor(data) {
		super();
		this.#data = data;
	}

	//==============================================================================
	// 이음매 자료 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { JointData3D }
	 */
	getData() {
		return this.#data;
	}

	//==============================================================================
	// 아이디 반환.
	//==============================================================================
	/**
	 * @returns { JointId3D } 이 이음매의 아이디.
	 */
	getId() {
		const data = this.getData();
		return data.id;
	}

	//==============================================================================
	// 종류 반환.
	//==============================================================================
	/**
	 * @returns { number } JointType3D 값.
	 */
	getType() {
		const data = this.getData();
		return data.type;
	}

	//==============================================================================
	// 첫 몸의 아이디 반환.
	//==============================================================================
	/**
	 * @returns { BodyId3D } 몸 아이디.
	 */
	getBodyIdA() {
		const data = this.getData();
		return data.bodyIdA;
	}

	//==============================================================================
	// 둘째 몸의 아이디 반환.
	//==============================================================================
	/**
	 * @returns { BodyId3D } 몸 아이디.
	 */
	getBodyIdB() {
		const data = this.getData();
		return data.bodyIdB;
	}

	//==============================================================================
	// 첫 몸 기준 닻 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 닻.
	 */
	getLocalAnchorA() {
		const data = this.getData();
		return Vector3.create(data.localAnchorAX, data.localAnchorAY, data.localAnchorAZ);
	}

	//==============================================================================
	// 둘째 몸 기준 닻 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 닻.
	 */
	getLocalAnchorB() {
		const data = this.getData();
		return Vector3.create(data.localAnchorBX, data.localAnchorBY, data.localAnchorBZ);
	}

	//==============================================================================
	// 첫 몸 기준 틀의 돌림 반환.
	//==============================================================================
	/**
	 * @returns { Quaternion } 돌림.
	 */
	getLocalRotationA() {
		const data = this.getData();
		return Quaternion.create(data.localRotationAX, data.localRotationAY, data.localRotationAZ, data.localRotationAW);
	}

	//==============================================================================
	// 둘째 몸 기준 틀의 돌림 반환.
	//==============================================================================
	/**
	 * @returns { Quaternion } 돌림.
	 */
	getLocalRotationB() {
		const data = this.getData();
		return Quaternion.create(data.localRotationBX, data.localRotationBY, data.localRotationBZ, data.localRotationBW);
	}

	//==============================================================================
	// 쉬는 길이 설정. (거리 이음매)
	//==============================================================================
	/**
	 * @param { number } length 쉬는 길이. (0 보다 커야 한다)
	 */
	setLength(length) {
		const data = this.getData();
		if (length > 0 && isUsableNumber(length)) {
			data.restLength = length;
			data.isWakeRequested = true;
		}
	}

	//==============================================================================
	// 쉬는 길이 반환. (거리 이음매)
	//==============================================================================
	/**
	 * @returns { number } 쉬는 길이.
	 */
	getLength() {
		const data = this.getData();
		return data.restLength;
	}

	//==============================================================================
	// 용수철을 쓸지 설정. (거리, 경첩, 미닫이, 바퀴의 오르내림)
	//==============================================================================
	/**
	 * @param { boolean } enableSpring 쓸지.
	 */
	setSpringEnabled(enableSpring) {
		const data = this.getData();
		data.enableSpring = enableSpring;
		data.impulses[6] = 0;
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 용수철을 쓰는지.
	//==============================================================================
	/**
	 * @returns { boolean } 쓰면 참.
	 */
	isSpringEnabled() {
		const data = this.getData();
		return data.enableSpring;
	}

	//==============================================================================
	// 용수철 진동수 설정.
	//==============================================================================
	/**
	 * @param { number } hertz 진동수. (헤르츠, 0 이상)
	 */
	setSpringHertz(hertz) {
		const data = this.getData();
		data.hertz = System.Math.max(0, chooseUsableNumber(hertz, data.hertz));
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 용수철 감쇠비 설정.
	//==============================================================================
	/**
	 * @param { number } dampingRatio 감쇠비. (0 이상)
	 */
	setSpringDampingRatio(dampingRatio) {
		const data = this.getData();
		data.dampingRatio = System.Math.max(0, chooseUsableNumber(dampingRatio, data.dampingRatio));
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 용수철이 끄는 곳 설정. (경첩은 각도, 미닫이와 바퀴는 자리)
	//==============================================================================
	/**
	 * @param { number } springTarget 각도나 자리.
	 */
	setSpringTarget(springTarget) {
		const data = this.getData();
		data.springTarget = chooseUsableNumber(springTarget, data.springTarget);
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 용수철이 끄는 곳 반환.
	//==============================================================================
	/**
	 * @returns { number } 각도나 자리.
	 */
	getSpringTarget() {
		const data = this.getData();
		return data.springTarget;
	}

	//==============================================================================
	// 모터를 쓸지 설정. (경첩, 미닫이, 바퀴의 구름)
	//==============================================================================
	/**
	 * @param { boolean } enableMotor 쓸지.
	 */
	setMotorEnabled(enableMotor) {
		const data = this.getData();
		data.enableMotor = enableMotor;
		data.impulses[7] = 0;
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 모터를 쓰는지.
	//==============================================================================
	/**
	 * @returns { boolean } 쓰면 참.
	 */
	isMotorEnabled() {
		const data = this.getData();
		return data.enableMotor;
	}

	//==============================================================================
	// 모터 속력 설정.
	//==============================================================================
	/**
	 * @param { number } motorSpeed 초당 라디안. (미닫이는 초당 길이)
	 */
	setMotorSpeed(motorSpeed) {
		const data = this.getData();
		data.motorSpeed = chooseUsableNumber(motorSpeed, data.motorSpeed);
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 모터 속력 반환.
	//==============================================================================
	/**
	 * @returns { number } 모터 속력.
	 */
	getMotorSpeed() {
		const data = this.getData();
		return data.motorSpeed;
	}

	//==============================================================================
	// 모터의 가장 큰 돌림힘 설정.
	//==============================================================================
	/**
	 * @param { number } maxMotorTorque 돌림힘. (미닫이는 힘, 0 이상)
	 */
	setMaxMotorTorque(maxMotorTorque) {
		const data = this.getData();
		data.maxMotorTorque = System.Math.max(0, chooseNumber(maxMotorTorque, data.maxMotorTorque));
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 지난 하위 걸음에 모터가 준 돌림힘 반환.
	//==============================================================================
	/**
	 * @param { number } inverseSubStepTime 하위 걸음 시간의 역수. (걸음 1/60 초, 하위 걸음 4 면 240)
	 * @returns { number } 돌림힘. (미닫이는 힘)
	 */
	getMotorTorque(inverseSubStepTime) {
		const data = this.getData();
		return inverseSubStepTime * data.impulses[7];
	}

	//==============================================================================
	// 한도를 쓸지 설정. (거리는 길이, 공은 비틀림, 경첩은 각도, 미닫이와 바퀴는 자리)
	//==============================================================================
	/**
	 * @param { boolean } enableLimit 쓸지.
	 */
	setLimitEnabled(enableLimit) {
		const data = this.getData();
		data.enableLimit = enableLimit;
		data.impulses[8] = 0;
		data.impulses[9] = 0;
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 한도를 쓰는지.
	//==============================================================================
	/**
	 * @returns { boolean } 쓰면 참.
	 */
	isLimitEnabled() {
		const data = this.getData();
		return data.enableLimit;
	}

	//==============================================================================
	// 한도 설정. (거꾸로 주면 바꿔 넣는다)
	//==============================================================================
	/**
	 * @param { number } lower 아래 한도.
	 * @param { number } upper 위 한도.
	 */
	setLimits(lower, upper) {
		if (System.Number.isNaN(lower) || System.Number.isNaN(upper)) {
			return;
		}
		const data = this.getData();
		const low = System.Math.min(lower, upper);
		const high = System.Math.max(lower, upper);
		if (data.type === JointType3D.distance) {
			data.minLength = System.Math.max(0, low);
			data.maxLength = System.Math.max(0, high);
		}
		else {
			data.lowerLimit = low;
			data.upperLimit = high;
		}
		data.impulses[8] = 0;
		data.impulses[9] = 0;
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 아래 한도 반환.
	//==============================================================================
	/**
	 * @returns { number } 아래 한도.
	 */
	getLowerLimit() {
		const data = this.getData();
		if (data.type === JointType3D.distance) {
			return data.minLength;
		}
		return data.lowerLimit;
	}

	//==============================================================================
	// 위 한도 반환.
	//==============================================================================
	/**
	 * @returns { number } 위 한도.
	 */
	getUpperLimit() {
		const data = this.getData();
		if (data.type === JointType3D.distance) {
			return data.maxLength;
		}
		return data.upperLimit;
	}

	//==============================================================================
	// 원뿔 한도 설정. (공 이음매)
	//==============================================================================
	/**
	 * @param { boolean } enableConeLimit 쓸지.
	 * @param { number } coneAngle 벌어질 수 있는 가장 큰 각도. (라디안, 0 이상)
	 */
	setConeLimit(enableConeLimit, coneAngle) {
		const data = this.getData();
		data.enableConeLimit = enableConeLimit;
		data.coneAngle = System.Math.max(0, chooseNumber(coneAngle, data.coneAngle));
		data.impulses[10] = 0;
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 꺾을 각도 설정. (바퀴 이음매)
	//==============================================================================
	/**
	 * @param { number } steeringAngle 각도. (라디안)
	 */
	setSteeringAngle(steeringAngle) {
		const data = this.getData();
		data.steeringAngle = chooseUsableNumber(steeringAngle, data.steeringAngle);
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 꺾을 각도 반환. (바퀴 이음매)
	//==============================================================================
	/**
	 * @returns { number } 각도. (라디안)
	 */
	getSteeringAngle() {
		const data = this.getData();
		return data.steeringAngle;
	}

	//==============================================================================
	// 닻 용수철 설정. (고정 이음매, 진동수가 0 이면 단단함)
	//==============================================================================
	/**
	 * @param { number } hertz 진동수.
	 * @param { number } dampingRatio 감쇠비.
	 */
	setLinearSpring(hertz, dampingRatio) {
		const data = this.getData();
		data.linearHertz = System.Math.max(0, chooseUsableNumber(hertz, data.linearHertz));
		data.linearDampingRatio = System.Math.max(0, chooseUsableNumber(dampingRatio, data.linearDampingRatio));
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 돌림 용수철 설정. (고정 이음매의 돌림, 바퀴의 꺾임, 진동수가 0 이면 단단함)
	//==============================================================================
	/**
	 * @param { number } hertz 진동수.
	 * @param { number } dampingRatio 감쇠비.
	 */
	setAngularSpring(hertz, dampingRatio) {
		const data = this.getData();
		data.angularHertz = System.Math.max(0, chooseUsableNumber(hertz, data.angularHertz));
		data.angularDampingRatio = System.Math.max(0, chooseUsableNumber(dampingRatio, data.angularDampingRatio));
		data.isWakeRequested = true;
	}

	//==============================================================================
	// 사용자 값 설정.
	//==============================================================================
	/**
	 * @param { any } userData 사용자 값.
	 */
	setUserData(userData) {
		const data = this.getData();
		data.userData = userData;
	}

	//==============================================================================
	// 사용자 값 반환.
	//==============================================================================
	/**
	 * @returns { any } 사용자 값.
	 */
	getUserData() {
		const data = this.getData();
		return data.userData;
	}
}

//==============================================================================
// 이음매 풀이 준비. (닻의 팔과 이음매 축을 월드로, 용수철 부드러움, 안에서 쓴다)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { BodyData3D } bodyA
 * @param { BodyData3D } bodyB
 * @param { StepContext3D } context
 */
export function prepareJoint(joint, bodyA, bodyB, context) {
	joint.solverOffsetA = (bodyA.solverIndex + 1) * BODY_STRIDE;
	joint.solverOffsetB = (bodyB.solverIndex + 1) * BODY_STRIDE;
	const frame = joint.frame;
	writeJointFrame(frame, 0, joint.localAnchorAX, joint.localAnchorAY, joint.localAnchorAZ, joint.localRotationAX, joint.localRotationAY, joint.localRotationAZ, joint.localRotationAW, bodyA);
	writeJointFrame(frame, 12, joint.localAnchorBX, joint.localAnchorBY, joint.localAnchorBZ, joint.localRotationBX, joint.localRotationBY, joint.localRotationBZ, joint.localRotationBW, bodyB);
	frame[24] = bodyB.centerX - bodyA.centerX;
	frame[25] = bodyB.centerY - bodyA.centerY;
	frame[26] = bodyB.centerZ - bodyA.centerZ;
	joint.springSoftness = makeSoftness(joint.hertz, joint.dampingRatio, context.subStepTime);
	joint.linearSoftness = joint.linearHertz > 0 ? makeSoftness(joint.linearHertz, joint.linearDampingRatio, context.subStepTime) : context.jointSoftness;
	joint.angularSoftness = joint.angularHertz > 0 ? makeSoftness(joint.angularHertz, joint.angularDampingRatio, context.subStepTime) : context.jointSoftness;
}

//==============================================================================
// 몸 하나의 이음매 틀 쓰기. (질량 중심에서 닻까지 3, x 축 3, y 축 3, z 축 3, 안에서 쓴다)
//==============================================================================
/**
 * @param { Float64Array } target
 * @param { number } offset
 * @param { number } anchorX
 * @param { number } anchorY
 * @param { number } anchorZ
 * @param { number } rotationX
 * @param { number } rotationY
 * @param { number } rotationZ
 * @param { number } rotationW
 * @param { BodyData3D } body
 */
export function writeJointFrame(target, offset, anchorX, anchorY, anchorZ, rotationX, rotationY, rotationZ, rotationW, body) {
	const matrix = body.matrix;
	const armX = anchorX - body.localCenterX;
	const armY = anchorY - body.localCenterY;
	const armZ = anchorZ - body.localCenterZ;
	target[offset] = matrix[0] * armX + matrix[1] * armY + matrix[2] * armZ;
	target[offset + 1] = matrix[3] * armX + matrix[4] * armY + matrix[5] * armZ;
	target[offset + 2] = matrix[6] * armX + matrix[7] * armY + matrix[8] * armZ;
	const local = new System.Float64Array(9);
	writeRotationMatrix(rotationX, rotationY, rotationZ, rotationW, local, 0);
	for (let axis = 0; axis < 3; ++axis) {
		const x = local[axis];
		const y = local[axis + 3];
		const z = local[axis + 6];
		const slot = offset + 3 + axis * 3;
		target[slot] = matrix[0] * x + matrix[1] * y + matrix[2] * z;
		target[slot + 1] = matrix[3] * x + matrix[4] * y + matrix[5] * z;
		target[slot + 2] = matrix[6] * x + matrix[7] * y + matrix[8] * z;
	}
}

//==============================================================================
// 지금 하위 걸음의 이음매 틀. (걸음 처음의 틀을 걸음 회전으로 돌리고, 닻 사이 벡터를 셈한다)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 */
function updateJointFrame(joint, bodies) {
	const frame = joint.frame;
	const work = joint.work;
	for (let side = 0; side < 2; ++side) {
		const matrix = (side === 0 ? joint.solverOffsetA : joint.solverOffsetB) + BODY_MATRIX;
		for (let index = 0; index < 4; ++index) {
			const slot = side * 12 + index * 3;
			const x = frame[slot];
			const y = frame[slot + 1];
			const z = frame[slot + 2];
			work[slot] = bodies[matrix] * x + bodies[matrix + 1] * y + bodies[matrix + 2] * z;
			work[slot + 1] = bodies[matrix + 3] * x + bodies[matrix + 4] * y + bodies[matrix + 5] * z;
			work[slot + 2] = bodies[matrix + 6] * x + bodies[matrix + 7] * y + bodies[matrix + 8] * z;
		}
	}
	for (let axis = 0; axis < 3; ++axis) {
		work[WORK_SEPARATION + axis] = frame[24 + axis] + bodies[joint.solverOffsetB + BODY_DELTA + axis] - bodies[joint.solverOffsetA + BODY_DELTA + axis] + work[WORK_ARM_B + axis] - work[WORK_ARM_A + axis];
	}
}

//==============================================================================
// 곧은 줄 쓰기. (축을 따라 두 닻이 멀어지는 속도, 축은 A 에 붙어 돈다)
//==============================================================================
/**
 * @param { Float64Array } work
 * @param { number } axisX
 * @param { number } axisY
 * @param { number } axisZ
 */
function writeLinearRow(work, axisX, axisY, axisZ) {
	const armX = work[WORK_SEPARATION] + work[WORK_ARM_A];
	const armY = work[WORK_SEPARATION + 1] + work[WORK_ARM_A + 1];
	const armZ = work[WORK_SEPARATION + 2] + work[WORK_ARM_A + 2];
	work[WORK_ROW] = axisX;
	work[WORK_ROW + 1] = axisY;
	work[WORK_ROW + 2] = axisZ;
	work[WORK_ROW + 3] = armY * axisZ - armZ * axisY;
	work[WORK_ROW + 4] = armZ * axisX - armX * axisZ;
	work[WORK_ROW + 5] = armX * axisY - armY * axisX;
	work[WORK_ROW + 6] = work[WORK_ARM_B + 1] * axisZ - work[WORK_ARM_B + 2] * axisY;
	work[WORK_ROW + 7] = work[WORK_ARM_B + 2] * axisX - work[WORK_ARM_B] * axisZ;
	work[WORK_ROW + 8] = work[WORK_ARM_B] * axisY - work[WORK_ARM_B + 1] * axisX;
}

//==============================================================================
// 도는 줄 쓰기. (축을 두고 B 가 A 에 대해 도는 속도)
//==============================================================================
/**
 * @param { Float64Array } work
 * @param { number } axisX
 * @param { number } axisY
 * @param { number } axisZ
 */
function writeAngularRow(work, axisX, axisY, axisZ) {
	work[WORK_ROW] = 0;
	work[WORK_ROW + 1] = 0;
	work[WORK_ROW + 2] = 0;
	work[WORK_ROW + 3] = axisX;
	work[WORK_ROW + 4] = axisY;
	work[WORK_ROW + 5] = axisZ;
	work[WORK_ROW + 6] = axisX;
	work[WORK_ROW + 7] = axisY;
	work[WORK_ROW + 8] = axisZ;
}

//==============================================================================
// 줄 뒤집기. (위쪽 한도에 쓴다)
//==============================================================================
/**
 * @param { Float64Array } work
 */
function negateRow(work) {
	for (let index = 0; index < 9; ++index) {
		work[WORK_ROW + index] = -work[WORK_ROW + index];
	}
}

//==============================================================================
// 줄 하나 풀기. (웜 스타트면 쌓인 충격만 준다)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { number } mode
 * @param { number } slot 충격 칸.
 * @param { number } bias 더할 속도.
 * @param { number } massScale
 * @param { number } impulseScale
 * @param { number } lowerImpulse
 * @param { number } upperImpulse
 */
function solveRow(joint, bodies, mode, slot, bias, massScale, impulseScale, lowerImpulse, upperImpulse) {
	const work = joint.work;
	const offsetA = joint.solverOffsetA;
	const offsetB = joint.solverOffsetB;
	const linearX = work[WORK_ROW];
	const linearY = work[WORK_ROW + 1];
	const linearZ = work[WORK_ROW + 2];
	const angularAX = work[WORK_ROW + 3];
	const angularAY = work[WORK_ROW + 4];
	const angularAZ = work[WORK_ROW + 5];
	const angularBX = work[WORK_ROW + 6];
	const angularBY = work[WORK_ROW + 7];
	const angularBZ = work[WORK_ROW + 8];
	let impulse = joint.impulses[slot];
	if (mode !== JOINT_MODE_WARM_START) {
		const inverseMass = (bodies[offsetA + 9] + bodies[offsetB + 9]) * linearX * linearX + (bodies[offsetA + 10] + bodies[offsetB + 10]) * linearY * linearY + (bodies[offsetA + 11] + bodies[offsetB + 11]) * linearZ * linearZ
			+ computeAxisInertia(bodies, offsetA + BODY_INVERSE_INERTIA, angularAX, angularAY, angularAZ) + computeAxisInertia(bodies, offsetB + BODY_INVERSE_INERTIA, angularBX, angularBY, angularBZ);
		if (!(inverseMass > 0)) {
			return;
		}
		const velocity = (bodies[offsetB] - bodies[offsetA]) * linearX + (bodies[offsetB + 1] - bodies[offsetA + 1]) * linearY + (bodies[offsetB + 2] - bodies[offsetA + 2]) * linearZ
			+ (bodies[offsetB + 3] * angularBX + bodies[offsetB + 4] * angularBY + bodies[offsetB + 5] * angularBZ) - (bodies[offsetA + 3] * angularAX + bodies[offsetA + 4] * angularAY + bodies[offsetA + 5] * angularAZ);
		const oldImpulse = joint.impulses[slot];
		const newImpulse = System.Math.max(lowerImpulse, System.Math.min(upperImpulse, oldImpulse - massScale * (velocity + bias) / inverseMass - impulseScale * oldImpulse));
		joint.impulses[slot] = newImpulse;
		impulse = newImpulse - oldImpulse;
	}
	applySolverImpulse(bodies, offsetA, -1, impulse * linearX, impulse * linearY, impulse * linearZ, impulse * angularAX, impulse * angularAY, impulse * angularAZ);
	applySolverImpulse(bodies, offsetB, 1, impulse * linearX, impulse * linearY, impulse * linearZ, impulse * angularBX, impulse * angularBY, impulse * angularBZ);
}

//==============================================================================
// 어긋남을 없애는 줄 풀기. (이완 때는 속도만 맞춘다, 용수철로 묶은 것은 늘 부드럽게)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { number } mode
 * @param { number } slot
 * @param { number } error 어긋난 거리나 각도.
 * @param { number } biasRate
 * @param { number } massScale
 * @param { number } impulseScale
 * @param { boolean } isSoft
 */
function solveEqualityRow(joint, bodies, mode, slot, error, biasRate, massScale, impulseScale, isSoft) {
	if (mode === JOINT_MODE_RELAX && !isSoft) {
		solveRow(joint, bodies, mode, slot, 0, 1, 0, -System.Number.MAX_VALUE, System.Number.MAX_VALUE);
		return;
	}
	solveRow(joint, bodies, mode, slot, biasRate * error, massScale, impulseScale, -System.Number.MAX_VALUE, System.Number.MAX_VALUE);
}

//==============================================================================
// 한도 줄 풀기. (gap 이 양수면 닿을 만큼만 다가가게, 음수면 밀어낸다)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { StepContext3D } context
 * @param { number } mode
 * @param { number } slot
 * @param { number } gap
 */
function solveLimitRow(joint, bodies, context, mode, slot, gap) {
	if (gap > 0) {
		solveRow(joint, bodies, mode, slot, gap * context.inverseSubStepTime, 1, 0, 0, System.Number.MAX_VALUE);
		return;
	}
	if (mode === JOINT_MODE_RELAX) {
		solveRow(joint, bodies, mode, slot, 0, 1, 0, 0, System.Number.MAX_VALUE);
		return;
	}
	const softness = context.jointSoftness;
	const bias = System.Math.max(softness.biasRate * gap, -context.maximumBiasVelocity);
	solveRow(joint, bodies, mode, slot, bias, softness.massScale, softness.impulseScale, 0, System.Number.MAX_VALUE);
}

//==============================================================================
// 닻 묶음의 유효 질량 행렬 셈하기. (inverseMass 에, 뒤집을 수 없으면 0)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 */
function computePointMass(joint, bodies) {
	const work = joint.work;
	const mass = joint.mass;
	for (let index = 0; index < 6; ++index) {
		mass[index] = 0;
	}
	addPointMass(bodies, joint.solverOffsetA, work[WORK_ARM_A], work[WORK_ARM_A + 1], work[WORK_ARM_A + 2], mass);
	addPointMass(bodies, joint.solverOffsetB, work[WORK_ARM_B], work[WORK_ARM_B + 1], work[WORK_ARM_B + 2], mass);
	invertSymmetric(mass, joint.inverseMass);
}

//==============================================================================
// 돌림 묶음의 유효 관성 행렬 셈하기. (inverseMass 에, 뒤집을 수 없으면 0)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 */
function computeAngularMass(joint, bodies) {
	const mass = joint.mass;
	for (let index = 0; index < 6; ++index) {
		mass[index] = bodies[joint.solverOffsetA + BODY_INVERSE_INERTIA + index] + bodies[joint.solverOffsetB + BODY_INVERSE_INERTIA + index];
	}
	invertSymmetric(mass, joint.inverseMass);
}

//==============================================================================
// 줄을 풀어도 두 닻의 상대 속도가 바뀌지 않게 줄에 닻 충격을 섞기. (computePointMass 뒤에)
// - 한 줄씩 따로 풀면 팔이 긴 이음매에서 모터와 한도가 닻 묶음과 다투느라 더디게 모인다. 섞은 줄은 닻이 묶인 채 도는 진짜 관성을 본다.
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 */
function blendPointImpulse(joint, bodies) {
	const work = joint.work;
	const inverse = joint.inverseMass;
	const offsetA = joint.solverOffsetA;
	const offsetB = joint.solverOffsetB;
	const inertiaA = offsetA + BODY_INVERSE_INERTIA;
	const inertiaB = offsetB + BODY_INVERSE_INERTIA;
	const armAX = work[WORK_ARM_A];
	const armAY = work[WORK_ARM_A + 1];
	const armAZ = work[WORK_ARM_A + 2];
	const armBX = work[WORK_ARM_B];
	const armBY = work[WORK_ARM_B + 1];
	const armBZ = work[WORK_ARM_B + 2];
	const rowAX = work[WORK_ROW + 3];
	const rowAY = work[WORK_ROW + 4];
	const rowAZ = work[WORK_ROW + 5];
	const rowBX = work[WORK_ROW + 6];
	const rowBY = work[WORK_ROW + 7];
	const rowBZ = work[WORK_ROW + 8];
	const spinAX = bodies[inertiaA] * rowAX + bodies[inertiaA + 3] * rowAY + bodies[inertiaA + 4] * rowAZ;
	const spinAY = bodies[inertiaA + 3] * rowAX + bodies[inertiaA + 1] * rowAY + bodies[inertiaA + 5] * rowAZ;
	const spinAZ = bodies[inertiaA + 4] * rowAX + bodies[inertiaA + 5] * rowAY + bodies[inertiaA + 2] * rowAZ;
	const spinBX = bodies[inertiaB] * rowBX + bodies[inertiaB + 3] * rowBY + bodies[inertiaB + 4] * rowBZ;
	const spinBY = bodies[inertiaB + 3] * rowBX + bodies[inertiaB + 1] * rowBY + bodies[inertiaB + 5] * rowBZ;
	const spinBZ = bodies[inertiaB + 4] * rowBX + bodies[inertiaB + 5] * rowBY + bodies[inertiaB + 2] * rowBZ;
	// 줄의 단위 충격이 닻에 내는 상대 속도와, 그것을 지우는 닻 충격.
	const velocityX = (bodies[offsetA + 9] + bodies[offsetB + 9]) * work[WORK_ROW] + (spinBY * armBZ - spinBZ * armBY) + (spinAY * armAZ - spinAZ * armAY);
	const velocityY = (bodies[offsetA + 10] + bodies[offsetB + 10]) * work[WORK_ROW + 1] + (spinBZ * armBX - spinBX * armBZ) + (spinAZ * armAX - spinAX * armAZ);
	const velocityZ = (bodies[offsetA + 11] + bodies[offsetB + 11]) * work[WORK_ROW + 2] + (spinBX * armBY - spinBY * armBX) + (spinAX * armAY - spinAY * armAX);
	const impulseX = -(inverse[0] * velocityX + inverse[3] * velocityY + inverse[4] * velocityZ);
	const impulseY = -(inverse[3] * velocityX + inverse[1] * velocityY + inverse[5] * velocityZ);
	const impulseZ = -(inverse[4] * velocityX + inverse[5] * velocityY + inverse[2] * velocityZ);
	work[WORK_ROW] += impulseX;
	work[WORK_ROW + 1] += impulseY;
	work[WORK_ROW + 2] += impulseZ;
	work[WORK_ROW + 3] += armAY * impulseZ - armAZ * impulseY;
	work[WORK_ROW + 4] += armAZ * impulseX - armAX * impulseZ;
	work[WORK_ROW + 5] += armAX * impulseY - armAY * impulseX;
	work[WORK_ROW + 6] += armBY * impulseZ - armBZ * impulseY;
	work[WORK_ROW + 7] += armBZ * impulseX - armBX * impulseZ;
	work[WORK_ROW + 8] += armBX * impulseY - armBY * impulseX;
}

//==============================================================================
// 줄을 풀어도 두 몸의 상대 각속도가 바뀌지 않게 줄에 돌림 충격을 섞기. (computeAngularMass 뒤에, 미닫이가 쓴다)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 */
function blendAngularImpulse(joint, bodies) {
	const work = joint.work;
	const inverse = joint.inverseMass;
	const inertiaA = joint.solverOffsetA + BODY_INVERSE_INERTIA;
	const inertiaB = joint.solverOffsetB + BODY_INVERSE_INERTIA;
	const rowAX = work[WORK_ROW + 3];
	const rowAY = work[WORK_ROW + 4];
	const rowAZ = work[WORK_ROW + 5];
	const rowBX = work[WORK_ROW + 6];
	const rowBY = work[WORK_ROW + 7];
	const rowBZ = work[WORK_ROW + 8];
	const spinX = bodies[inertiaA] * rowAX + bodies[inertiaA + 3] * rowAY + bodies[inertiaA + 4] * rowAZ + (bodies[inertiaB] * rowBX + bodies[inertiaB + 3] * rowBY + bodies[inertiaB + 4] * rowBZ);
	const spinY = bodies[inertiaA + 3] * rowAX + bodies[inertiaA + 1] * rowAY + bodies[inertiaA + 5] * rowAZ + (bodies[inertiaB + 3] * rowBX + bodies[inertiaB + 1] * rowBY + bodies[inertiaB + 5] * rowBZ);
	const spinZ = bodies[inertiaA + 4] * rowAX + bodies[inertiaA + 5] * rowAY + bodies[inertiaA + 2] * rowAZ + (bodies[inertiaB + 4] * rowBX + bodies[inertiaB + 5] * rowBY + bodies[inertiaB + 2] * rowBZ);
	const torqueX = -(inverse[0] * spinX + inverse[3] * spinY + inverse[4] * spinZ);
	const torqueY = -(inverse[3] * spinX + inverse[1] * spinY + inverse[5] * spinZ);
	const torqueZ = -(inverse[4] * spinX + inverse[5] * spinY + inverse[2] * spinZ);
	work[WORK_ROW + 3] += torqueX;
	work[WORK_ROW + 4] += torqueY;
	work[WORK_ROW + 5] += torqueZ;
	work[WORK_ROW + 6] += torqueX;
	work[WORK_ROW + 7] += torqueY;
	work[WORK_ROW + 8] += torqueZ;
}

//==============================================================================
// 두 닻을 한 점에 묶기. (세 방향을 함께 푼다, computePointMass 뒤에, 충격 칸 0 ~ 2)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { number } mode
 */
function solvePointBlock(joint, bodies, mode) {
	const work = joint.work;
	const impulses = joint.impulses;
	const offsetA = joint.solverOffsetA;
	const offsetB = joint.solverOffsetB;
	const armAX = work[WORK_ARM_A];
	const armAY = work[WORK_ARM_A + 1];
	const armAZ = work[WORK_ARM_A + 2];
	const armBX = work[WORK_ARM_B];
	const armBY = work[WORK_ARM_B + 1];
	const armBZ = work[WORK_ARM_B + 2];
	let impulseX = impulses[0];
	let impulseY = impulses[1];
	let impulseZ = impulses[2];
	if (mode !== JOINT_MODE_WARM_START) {
		const softness = joint.linearSoftness;
		const isBiased = mode === JOINT_MODE_SOLVE || joint.linearHertz > 0;
		const biasRate = isBiased ? softness.biasRate : 0;
		const massScale = isBiased ? softness.massScale : 1;
		const impulseScale = isBiased ? softness.impulseScale : 0;
		const velocityX = bodies[offsetB] + (bodies[offsetB + 4] * armBZ - bodies[offsetB + 5] * armBY) - bodies[offsetA] - (bodies[offsetA + 4] * armAZ - bodies[offsetA + 5] * armAY) + biasRate * work[WORK_SEPARATION];
		const velocityY = bodies[offsetB + 1] + (bodies[offsetB + 5] * armBX - bodies[offsetB + 3] * armBZ) - bodies[offsetA + 1] - (bodies[offsetA + 5] * armAX - bodies[offsetA + 3] * armAZ) + biasRate * work[WORK_SEPARATION + 1];
		const velocityZ = bodies[offsetB + 2] + (bodies[offsetB + 3] * armBY - bodies[offsetB + 4] * armBX) - bodies[offsetA + 2] - (bodies[offsetA + 3] * armAY - bodies[offsetA + 4] * armAX) + biasRate * work[WORK_SEPARATION + 2];
		const inverse = joint.inverseMass;
		impulseX = -massScale * (inverse[0] * velocityX + inverse[3] * velocityY + inverse[4] * velocityZ) - impulseScale * impulses[0];
		impulseY = -massScale * (inverse[3] * velocityX + inverse[1] * velocityY + inverse[5] * velocityZ) - impulseScale * impulses[1];
		impulseZ = -massScale * (inverse[4] * velocityX + inverse[5] * velocityY + inverse[2] * velocityZ) - impulseScale * impulses[2];
		impulses[0] += impulseX;
		impulses[1] += impulseY;
		impulses[2] += impulseZ;
	}
	applySolverImpulse(bodies, offsetA, -1, impulseX, impulseY, impulseZ, armAY * impulseZ - armAZ * impulseY, armAZ * impulseX - armAX * impulseZ, armAX * impulseY - armAY * impulseX);
	applySolverImpulse(bodies, offsetB, 1, impulseX, impulseY, impulseZ, armBY * impulseZ - armBZ * impulseY, armBZ * impulseX - armBX * impulseZ, armBX * impulseY - armBY * impulseX);
}

//==============================================================================
// 몸 하나의 닻이 더하는 역질량 행렬. (역질량 + 팔 x 역관성 x 팔의 전치)
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } offset
 * @param { number } armX
 * @param { number } armY
 * @param { number } armZ
 * @param { Float64Array } target
 */
function addPointMass(bodies, offset, armX, armY, armZ, target) {
	const inertia = offset + BODY_INVERSE_INERTIA;
	const xx = bodies[inertia];
	const yy = bodies[inertia + 1];
	const zz = bodies[inertia + 2];
	const xy = bodies[inertia + 3];
	const xz = bodies[inertia + 4];
	const yz = bodies[inertia + 5];
	const a00 = armY * xz - armZ * xy;
	const a01 = armY * yz - armZ * yy;
	const a02 = armY * zz - armZ * yz;
	const a10 = armZ * xx - armX * xz;
	const a11 = armZ * xy - armX * yz;
	const a12 = armZ * xz - armX * zz;
	const a20 = armX * xy - armY * xx;
	const a21 = armX * yy - armY * xy;
	target[0] += bodies[offset + 9] + (a02 * armY - a01 * armZ);
	target[1] += bodies[offset + 10] + (a10 * armZ - a12 * armX);
	target[2] += bodies[offset + 11] + (a21 * armX - a20 * armY);
	target[3] += a00 * armZ - a02 * armX;
	target[4] += a01 * armX - a00 * armY;
	target[5] += a11 * armX - a10 * armY;
}

//==============================================================================
// 두 틀의 돌림을 묶기. (세 줄, isPinned 면 닻도 묶은 채로, 충격 칸 3 ~ 5)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { number } mode
 * @param { boolean } isPinned
 */
function solveAngularLock(joint, bodies, mode, isPinned) {
	const work = joint.work;
	// 어긋난 돌림. (세 축의 외적을 모은 것의 반, 축 x 사인)
	let errorX = 0;
	let errorY = 0;
	let errorZ = 0;
	for (let axis = 0; axis < 3; ++axis) {
		const first = WORK_AXIS_A + axis * 3;
		const second = WORK_AXIS_B + axis * 3;
		errorX += 0.5 * (work[first + 1] * work[second + 2] - work[first + 2] * work[second + 1]);
		errorY += 0.5 * (work[first + 2] * work[second] - work[first] * work[second + 2]);
		errorZ += 0.5 * (work[first] * work[second + 1] - work[first + 1] * work[second]);
	}
	const softness = joint.angularSoftness;
	for (let axis = 0; axis < 3; ++axis) {
		const slot = WORK_AXIS_A + axis * 3;
		const axisX = work[slot];
		const axisY = work[slot + 1];
		const axisZ = work[slot + 2];
		writeAngularRow(work, axisX, axisY, axisZ);
		if (isPinned) {
			blendPointImpulse(joint, bodies);
		}
		solveEqualityRow(joint, bodies, mode, 3 + axis, errorX * axisX + errorY * axisY + errorZ * axisZ, softness.biasRate, softness.massScale, softness.impulseScale, joint.angularHertz > 0);
	}
}

//==============================================================================
// 용수철, 모터, 한도 줄 풀기. (지금 줄에 대해, 충격 칸 6 용수철, 7 모터, 8 아래, 9 위)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { StepContext3D } context
 * @param { number } mode
 * @param { number } value 지금 각도나 자리.
 */
function solveDrive(joint, bodies, context, mode, value) {
	if (joint.enableSpring) {
		const softness = joint.springSoftness;
		solveRow(joint, bodies, mode, 6, softness.biasRate * (value - joint.springTarget), softness.massScale, softness.impulseScale, -System.Number.MAX_VALUE, System.Number.MAX_VALUE);
	}
	if (joint.enableMotor) {
		const maximumImpulse = context.subStepTime * joint.maxMotorTorque;
		solveRow(joint, bodies, mode, 7, -joint.motorSpeed, 1, 0, -maximumImpulse, maximumImpulse);
	}
	if (joint.enableLimit) {
		solveLimitRow(joint, bodies, context, mode, 8, value - joint.lowerLimit);
		negateRow(joint.work);
		solveLimitRow(joint, bodies, context, mode, 9, joint.upperLimit - value);
	}
}

//==============================================================================
// 이음매 풀기. (웜 스타트, 풀기, 이완을 mode 로 가른다, 안에서 쓴다)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { StepContext3D } context
 * @param { number } mode
 */
export function solveJoint(joint, bodies, context, mode) {
	updateJointFrame(joint, bodies);
	if (joint.type === JointType3D.distance) {
		solveDistanceJoint(joint, bodies, context, mode);
	}
	else if (joint.type === JointType3D.ball) {
		computePointMass(joint, bodies);
		solvePointBlock(joint, bodies, mode);
		solveBallLimits(joint, bodies, context, mode);
	}
	else if (joint.type === JointType3D.hinge) {
		solveHingeJoint(joint, bodies, context, mode);
	}
	else if (joint.type === JointType3D.slider) {
		solveSliderJoint(joint, bodies, context, mode);
	}
	else if (joint.type === JointType3D.weld) {
		computePointMass(joint, bodies);
		solvePointBlock(joint, bodies, mode);
		solveAngularLock(joint, bodies, mode, true);
	}
	else {
		solveWheelJoint(joint, bodies, context, mode);
	}
}

//==============================================================================
// 거리 이음매. (막대거나, 한도가 있는 용수철)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { StepContext3D } context
 * @param { number } mode
 */
function solveDistanceJoint(joint, bodies, context, mode) {
	const work = joint.work;
	const separationX = work[WORK_SEPARATION];
	const separationY = work[WORK_SEPARATION + 1];
	const separationZ = work[WORK_SEPARATION + 2];
	const distance = System.Math.sqrt(separationX * separationX + separationY * separationY + separationZ * separationZ);
	const scale = distance > 0 ? 1 / distance : 0;
	const axisX = separationX * scale;
	const axisY = separationY * scale;
	const axisZ = separationZ * scale;
	// 축이 두 닻을 잇는 선이라 A 의 팔은 닻까지다.
	writeLinearRow(work, axisX, axisY, axisZ);
	work[WORK_ROW + 3] = work[WORK_ARM_A + 1] * axisZ - work[WORK_ARM_A + 2] * axisY;
	work[WORK_ROW + 4] = work[WORK_ARM_A + 2] * axisX - work[WORK_ARM_A] * axisZ;
	work[WORK_ROW + 5] = work[WORK_ARM_A] * axisY - work[WORK_ARM_A + 1] * axisX;
	if (joint.enableSpring && joint.minLength < joint.maxLength) {
		if (joint.hertz > 0) {
			const softness = joint.springSoftness;
			solveRow(joint, bodies, mode, 6, softness.biasRate * (distance - joint.restLength), softness.massScale, softness.impulseScale, -System.Number.MAX_VALUE, System.Number.MAX_VALUE);
		}
		if (joint.enableLimit) {
			solveLimitRow(joint, bodies, context, mode, 8, distance - joint.minLength);
			negateRow(work);
			solveLimitRow(joint, bodies, context, mode, 9, joint.maxLength - distance);
		}
		return;
	}
	const softness = context.jointSoftness;
	solveEqualityRow(joint, bodies, mode, 0, distance - joint.restLength, softness.biasRate, softness.massScale, softness.impulseScale, false);
}

//==============================================================================
// 공 이음매의 원뿔 한도와 비틀림 한도.
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { StepContext3D } context
 * @param { number } mode
 */
function solveBallLimits(joint, bodies, context, mode) {
	const work = joint.work;
	const axisAX = work[WORK_AXIS_A];
	const axisAY = work[WORK_AXIS_A + 1];
	const axisAZ = work[WORK_AXIS_A + 2];
	const axisBX = work[WORK_AXIS_B];
	const axisBY = work[WORK_AXIS_B + 1];
	const axisBZ = work[WORK_AXIS_B + 2];
	const alignment = axisAX * axisBX + axisAY * axisBY + axisAZ * axisBZ;
	if (joint.enableConeLimit) {
		const crossX = axisAY * axisBZ - axisAZ * axisBY;
		const crossY = axisAZ * axisBX - axisAX * axisBZ;
		const crossZ = axisAX * axisBY - axisAY * axisBX;
		const sine = System.Math.sqrt(crossX * crossX + crossY * crossY + crossZ * crossZ);
		if (sine > 1e-9) {
			const angle = PhysicsMath2D.computeAtan2(sine, alignment);
			writeAngularRow(work, -crossX / sine, -crossY / sine, -crossZ / sine);
			blendPointImpulse(joint, bodies);
			solveLimitRow(joint, bodies, context, mode, 10, joint.coneAngle - angle);
		}
	}
	if (joint.enableLimit && alignment > -0.999) {
		// 비틀림. (상대 회전의 x 축 몫, 축은 두 x 축의 가운데)
		const angle = computeTwistAngle(work);
		const scale = 1 / (1 + alignment);
		writeAngularRow(work, scale * (axisAX + axisBX), scale * (axisAY + axisBY), scale * (axisAZ + axisBZ));
		blendPointImpulse(joint, bodies);
		solveLimitRow(joint, bodies, context, mode, 8, angle - joint.lowerLimit);
		negateRow(work);
		solveLimitRow(joint, bodies, context, mode, 9, joint.upperLimit - angle);
	}
}

//==============================================================================
// 두 틀의 비틀림 각도. (상대 회전 쿼터니언의 x 와 w 로, 안에서 쓴다)
//==============================================================================
/**
 * @param { Float64Array } work
 * @returns { number }
 */
export function computeTwistAngle(work) {
	const r00 = work[WORK_AXIS_A] * work[WORK_AXIS_B] + work[WORK_AXIS_A + 1] * work[WORK_AXIS_B + 1] + work[WORK_AXIS_A + 2] * work[WORK_AXIS_B + 2];
	const r11 = work[WORK_AXIS_A + 3] * work[WORK_AXIS_B + 3] + work[WORK_AXIS_A + 4] * work[WORK_AXIS_B + 4] + work[WORK_AXIS_A + 5] * work[WORK_AXIS_B + 5];
	const r22 = work[WORK_AXIS_A + 6] * work[WORK_AXIS_B + 6] + work[WORK_AXIS_A + 7] * work[WORK_AXIS_B + 7] + work[WORK_AXIS_A + 8] * work[WORK_AXIS_B + 8];
	const r21 = work[WORK_AXIS_A + 6] * work[WORK_AXIS_B + 3] + work[WORK_AXIS_A + 7] * work[WORK_AXIS_B + 4] + work[WORK_AXIS_A + 8] * work[WORK_AXIS_B + 5];
	const r12 = work[WORK_AXIS_A + 3] * work[WORK_AXIS_B + 6] + work[WORK_AXIS_A + 4] * work[WORK_AXIS_B + 7] + work[WORK_AXIS_A + 5] * work[WORK_AXIS_B + 8];
	return 2 * PhysicsMath2D.computeAtan2(r21 - r12, 1 + r00 + r11 + r22);
}

//==============================================================================
// 경첩 이음매. (x 축으로만 돈다)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { StepContext3D } context
 * @param { number } mode
 */
function solveHingeJoint(joint, bodies, context, mode) {
	const work = joint.work;
	computePointMass(joint, bodies);
	solvePointBlock(joint, bodies, mode);

	// 두 x 축을 맞춘다.
	const angle = computeHingeAngle(work);
	const hingeX = work[WORK_AXIS_A];
	const hingeY = work[WORK_AXIS_A + 1];
	const hingeZ = work[WORK_AXIS_A + 2];
	const errorX = hingeY * work[WORK_AXIS_B + 2] - hingeZ * work[WORK_AXIS_B + 1];
	const errorY = hingeZ * work[WORK_AXIS_B] - hingeX * work[WORK_AXIS_B + 2];
	const errorZ = hingeX * work[WORK_AXIS_B + 1] - hingeY * work[WORK_AXIS_B];
	const softness = context.jointSoftness;
	for (let axis = 1; axis < 3; ++axis) {
		const slot = WORK_AXIS_A + axis * 3;
		const axisX = work[slot];
		const axisY = work[slot + 1];
		const axisZ = work[slot + 2];
		writeAngularRow(work, axisX, axisY, axisZ);
		blendPointImpulse(joint, bodies);
		solveEqualityRow(joint, bodies, mode, 3 + axis, errorX * axisX + errorY * axisY + errorZ * axisZ, softness.biasRate, softness.massScale, softness.impulseScale, false);
	}
	writeAngularRow(work, hingeX, hingeY, hingeZ);
	blendPointImpulse(joint, bodies);
	solveDrive(joint, bodies, context, mode, angle);
}

//==============================================================================
// 경첩의 각도. (A 의 y 축에서 B 의 y 축까지, x 축 둘레로, 안에서 쓴다)
//==============================================================================
/**
 * @param { Float64Array } work
 * @returns { number }
 */
export function computeHingeAngle(work) {
	const sine = work[WORK_AXIS_B + 3] * work[WORK_AXIS_A + 6] + work[WORK_AXIS_B + 4] * work[WORK_AXIS_A + 7] + work[WORK_AXIS_B + 5] * work[WORK_AXIS_A + 8];
	const cosine = work[WORK_AXIS_B + 3] * work[WORK_AXIS_A + 3] + work[WORK_AXIS_B + 4] * work[WORK_AXIS_A + 4] + work[WORK_AXIS_B + 5] * work[WORK_AXIS_A + 5];
	return PhysicsMath2D.computeAtan2(sine, cosine);
}

//==============================================================================
// A 의 y, z 축 방향으로 어긋난 자리를 없애기. (축 하나만 남기는 이음매, isLocked 면 돌림도 묶은 채로, 충격 칸 1, 2)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { StepContext3D } context
 * @param { number } mode
 * @param { boolean } isLocked
 */
function solveSideRows(joint, bodies, context, mode, isLocked) {
	const work = joint.work;
	const softness = context.jointSoftness;
	for (let axis = 1; axis < 3; ++axis) {
		const slot = WORK_AXIS_A + axis * 3;
		const axisX = work[slot];
		const axisY = work[slot + 1];
		const axisZ = work[slot + 2];
		const error = work[WORK_SEPARATION] * axisX + work[WORK_SEPARATION + 1] * axisY + work[WORK_SEPARATION + 2] * axisZ;
		writeLinearRow(work, axisX, axisY, axisZ);
		if (isLocked) {
			blendAngularImpulse(joint, bodies);
		}
		solveEqualityRow(joint, bodies, mode, axis, error, softness.biasRate, softness.massScale, softness.impulseScale, false);
	}
}

//==============================================================================
// 두 닻의 x 축 위 거리. (안에서 쓴다)
//==============================================================================
/**
 * @param { Float64Array } work
 * @returns { number }
 */
export function computeAxisTranslation(work) {
	return work[WORK_SEPARATION] * work[WORK_AXIS_A] + work[WORK_SEPARATION + 1] * work[WORK_AXIS_A + 1] + work[WORK_SEPARATION + 2] * work[WORK_AXIS_A + 2];
}

//==============================================================================
// 두 닻 사이 거리. (안에서 쓴다)
//==============================================================================
/**
 * @param { Float64Array } work
 * @returns { number }
 */
export function computeAnchorDistance(work) {
	return System.Math.sqrt(work[WORK_SEPARATION] * work[WORK_SEPARATION] + work[WORK_SEPARATION + 1] * work[WORK_SEPARATION + 1] + work[WORK_SEPARATION + 2] * work[WORK_SEPARATION + 2]);
}

//==============================================================================
// 바퀴가 꺾인 각도. (A 의 z 축에서 B 의 z 축까지, A 의 x 축 둘레로, 안에서 쓴다)
//==============================================================================
/**
 * @param { Float64Array } work
 * @returns { number }
 */
export function computeSteeringAngle(work) {
	const sine = -(work[WORK_AXIS_B + 6] * work[WORK_AXIS_A + 3] + work[WORK_AXIS_B + 7] * work[WORK_AXIS_A + 4] + work[WORK_AXIS_B + 8] * work[WORK_AXIS_A + 5]);
	const cosine = work[WORK_AXIS_B + 6] * work[WORK_AXIS_A + 6] + work[WORK_AXIS_B + 7] * work[WORK_AXIS_A + 7] + work[WORK_AXIS_B + 8] * work[WORK_AXIS_A + 8];
	return PhysicsMath2D.computeAtan2(sine, cosine);
}

//==============================================================================
// 미닫이 이음매. (x 축으로만 옮겨 간다)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { StepContext3D } context
 * @param { number } mode
 */
function solveSliderJoint(joint, bodies, context, mode) {
	const work = joint.work;
	const translation = computeAxisTranslation(work);
	const axisX = work[WORK_AXIS_A];
	const axisY = work[WORK_AXIS_A + 1];
	const axisZ = work[WORK_AXIS_A + 2];
	solveAngularLock(joint, bodies, mode, false);
	computeAngularMass(joint, bodies);
	solveSideRows(joint, bodies, context, mode, true);
	writeLinearRow(work, axisX, axisY, axisZ);
	blendAngularImpulse(joint, bodies);
	solveDrive(joint, bodies, context, mode, translation);
}

//==============================================================================
// 바퀴 이음매. (A 의 x 축으로 오르내리고 그 둘레로 꺾이며, B 의 z 축으로 구른다)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { Float64Array } bodies
 * @param { StepContext3D } context
 * @param { number } mode
 */
function solveWheelJoint(joint, bodies, context, mode) {
	const work = joint.work;
	const axisX = work[WORK_AXIS_A];
	const axisY = work[WORK_AXIS_A + 1];
	const axisZ = work[WORK_AXIS_A + 2];
	const spinX = work[WORK_AXIS_B + 6];
	const spinY = work[WORK_AXIS_B + 7];
	const spinZ = work[WORK_AXIS_B + 8];

	// 구르는 모터.
	if (joint.enableMotor) {
		const maximumImpulse = context.subStepTime * joint.maxMotorTorque;
		writeAngularRow(work, spinX, spinY, spinZ);
		solveRow(joint, bodies, mode, 7, -joint.motorSpeed, 1, 0, -maximumImpulse, maximumImpulse);
	}

	// 꺾임. (A 의 z 축에서 구르는 축까지의 각도를 목표에 맞춘다)
	const steering = computeSteeringAngle(work);
	const steeringSoftness = joint.angularSoftness;
	writeAngularRow(work, axisX, axisY, axisZ);
	solveEqualityRow(joint, bodies, mode, 3, steering - joint.steeringAngle, steeringSoftness.biasRate, steeringSoftness.massScale, steeringSoftness.impulseScale, joint.angularHertz > 0);

	// 구르는 축은 오르내림 축에 수직이다.
	const softness = context.jointSoftness;
	const tilt = spinX * axisX + spinY * axisY + spinZ * axisZ;
	writeAngularRow(work, spinY * axisZ - spinZ * axisY, spinZ * axisX - spinX * axisZ, spinX * axisY - spinY * axisX);
	solveEqualityRow(joint, bodies, mode, 4, tilt, softness.biasRate, softness.massScale, softness.impulseScale, false);

	// 오르내림 용수철과 한도.
	const translation = computeAxisTranslation(work);
	writeLinearRow(work, axisX, axisY, axisZ);
	if (joint.enableSpring) {
		const springSoftness = joint.springSoftness;
		solveRow(joint, bodies, mode, 6, springSoftness.biasRate * (translation - joint.springTarget), springSoftness.massScale, springSoftness.impulseScale, -System.Number.MAX_VALUE, System.Number.MAX_VALUE);
	}
	if (joint.enableLimit) {
		solveLimitRow(joint, bodies, context, mode, 8, translation - joint.lowerLimit);
		negateRow(work);
		solveLimitRow(joint, bodies, context, mode, 9, joint.upperLimit - translation);
	}
	solveSideRows(joint, bodies, context, mode, false);
}

//==============================================================================
// 몸 둘의 지금 자리에서 이음매의 틀 셈하기. (걸음 밖에서 각도와 자리를 물을 때, 안에서 쓴다)
//==============================================================================
/**
 * @param { JointData3D } joint
 * @param { BodyData3D } bodyA
 * @param { BodyData3D } bodyB
 */
export function measureJoint(joint, bodyA, bodyB) {
	const work = joint.work;
	writeJointFrame(work, 0, joint.localAnchorAX, joint.localAnchorAY, joint.localAnchorAZ, joint.localRotationAX, joint.localRotationAY, joint.localRotationAZ, joint.localRotationAW, bodyA);
	writeJointFrame(work, 12, joint.localAnchorBX, joint.localAnchorBY, joint.localAnchorBZ, joint.localRotationBX, joint.localRotationBY, joint.localRotationBZ, joint.localRotationBW, bodyB);
	work[WORK_SEPARATION] = bodyB.centerX - bodyA.centerX + work[WORK_ARM_B] - work[WORK_ARM_A];
	work[WORK_SEPARATION + 1] = bodyB.centerY - bodyA.centerY + work[WORK_ARM_B + 1] - work[WORK_ARM_A + 1];
	work[WORK_SEPARATION + 2] = bodyB.centerZ - bodyA.centerZ + work[WORK_ARM_B + 2] - work[WORK_ARM_A + 2];
}
