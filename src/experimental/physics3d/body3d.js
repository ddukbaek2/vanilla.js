//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { Vector3 } from "../../base/vector3.js";
import { Quaternion } from "../../base/quaternion.js";
import { PhysicsMath2D } from "../physics2d/physicsmath2d.js";
import { InertiaTensor3D, isUsableNumber, isUsableRotation, isUsableVector, writeRotationMatrix, rotateSymmetric, invertSymmetric } from "./physicsmath3d.js";
import { BodyId3D, ShapeId3D } from "./physicsid3d.js";


//==============================================================================
// 몸의 종류.
//==============================================================================
/** @enum { number } */
export const BodyType3D = System.Object.freeze({
	static: 0, // 정적. (움직이지 않고 질량이 무한한 것처럼 군다, 땅과 벽)
	kinematic: 1, // 운동학. (속도대로만 움직이고 힘과 부딪힘에 밀리지 않는다, 움직이는 발판)
	dynamic: 2, // 동적. (힘, 중력, 부딪힘으로 움직인다)
});


//==============================================================================
// 축 잠금. (비트를 더해 쓴다, 월드 축)
//==============================================================================
/** @enum { number } */
export const MotionLock3D = System.Object.freeze({
	none: 0, // 잠그지 않는다.
	positionX: 1, // x 로 옮겨 가지 않는다.
	positionY: 2, // y 로 옮겨 가지 않는다.
	positionZ: 4, // z 로 옮겨 가지 않는다.
	position: 7, // 어디로도 옮겨 가지 않는다.
	rotationX: 8, // x 축으로 돌지 않는다.
	rotationY: 16, // y 축으로 돌지 않는다.
	rotationZ: 32, // z 축으로 돌지 않는다.
	rotation: 56, // 돌지 않는다.
});


//==============================================================================
// 몸 정의. (createBody 에 넘기는 값)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
//==============================================================================
/**
 * @example <caption>떨어지는 동적 몸 정의</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const bodyDefinition = new Experimental.BodyDefinition3D();
 * bodyDefinition.type = Experimental.BodyType3D.dynamic;
 * bodyDefinition.position = Vector3.create(0, 5, 0);
 * bodyDefinition.rotation = Experimental.PhysicsMath3D.computeRotation(Vector3.create(0, 0, 1), 0.3);
 * bodyDefinition.motionLocks = Experimental.MotionLock3D.rotationX | Experimental.MotionLock3D.rotationZ;
 * console.log(bodyDefinition.gravityScale, bodyDefinition.enableSleep);
 */
export class BodyDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ type; // BodyType3D 값. (기본 정적)
	/** @type { Vector3 } */ position; // 몸의 원점 자리. (월드)
	/** @type { Quaternion } */ rotation; // 돌림. (단위 쿼터니언)
	/** @type { Vector3 } */ linearVelocity; // 처음 선속도. (원점의 속도가 아니라 질량 중심의 속도)
	/** @type { Vector3 } */ angularVelocity; // 처음 각속도. (월드, 초당 라디안)
	/** @type { number } */ linearDamping; // 선속도 감쇠. (기본 0)
	/** @type { number } */ angularDamping; // 각속도 감쇠. (기본 0)
	/** @type { number } */ gravityScale; // 중력 배율. (기본 1)
	/** @type { boolean } */ enableSleep; // 잠들 수 있는지. (기본 참)
	/** @type { boolean } */ isAwake; // 깨어 있는 채로 시작할지. (기본 참)
	/** @type { boolean } */ isBullet; // 총알인지. (기본 거짓, 참이면 움직이는 몸도 뚫지 않게 본다. 정적 모양은 모든 동적 몸이 본다)
	/** @type { number } */ motionLocks; // 축 잠금. (MotionLock3D 비트의 합, 기본 0)
	/** @type { any } */ userData; // 사용자 값.

	//==============================================================================
	// 생성. (원점의 정적 몸)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.type = BodyType3D.static;
		this.position = Vector3.zero();
		this.rotation = Quaternion.identity();
		this.linearVelocity = Vector3.zero();
		this.angularVelocity = Vector3.zero();
		this.linearDamping = 0;
		this.angularDamping = 0;
		this.gravityScale = 1;
		this.enableSleep = true;
		this.isAwake = true;
		this.isBullet = false;
		this.motionLocks = MotionLock3D.none;
		this.userData = null;
	}
}


//==============================================================================
// 몸 자료. (월드가 셈에 쓰는 값, 안에서 쓴다)
//==============================================================================
export class BodyData3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.id = null;
		this.type = BodyType3D.static;
		this.positionX = 0;
		this.positionY = 0;
		this.positionZ = 0;
		this.rotationX = 0;
		this.rotationY = 0;
		this.rotationZ = 0;
		this.rotationW = 1;
		this.matrix = new System.Float64Array(9); // 회전 행렬. (줄 먼저)
		this.centerX = 0;
		this.centerY = 0;
		this.centerZ = 0;
		this.localCenterX = 0;
		this.localCenterY = 0;
		this.localCenterZ = 0;
		this.previousPositionX = 0;
		this.previousPositionY = 0;
		this.previousPositionZ = 0;
		this.previousRotationX = 0;
		this.previousRotationY = 0;
		this.previousRotationZ = 0;
		this.previousRotationW = 1;
		this.linearVelocityX = 0;
		this.linearVelocityY = 0;
		this.linearVelocityZ = 0;
		this.angularVelocityX = 0;
		this.angularVelocityY = 0;
		this.angularVelocityZ = 0;
		this.forceX = 0;
		this.forceY = 0;
		this.forceZ = 0;
		this.torqueX = 0;
		this.torqueY = 0;
		this.torqueZ = 0;
		this.mass = 0;
		this.inverseMass = 0;
		this.localInertia = new System.Float64Array(6); // 몸 기준 관성. (xx yy zz xy xz yz)
		this.localInverseInertia = new System.Float64Array(6);
		this.worldInverseInertia = new System.Float64Array(6); // 지금 돌림의 월드 역관성. (잠근 축은 0)
		this.isGyroscopic = false; // 관성이 축마다 달라 저절로 축이 흔들리는지.
		this.linearDamping = 0;
		this.angularDamping = 0;
		this.gravityScale = 1;
		this.motionLocks = 0;
		this.isBullet = false;
		this.isAwake = true;
		this.enableSleep = true;
		this.sleepTime = 0;
		this.isTransformDirty = false;
		this.maximumExtent = 0; // 질량 중심에서 가장 먼 곳까지.
		this.motion = 0; // 만들어진 뒤로 움직인 거리의 합. (모양의 가장 먼 곳이 움직인 만큼을 넉넉하게)
		this.coreRadius = 0; // 모양 속에 드는 가장 작은 공의 반지름.
		this.shapeIdList = [];
		this.jointIndexList = [];
		this.userData = null;
		this.solverIndex = -1;
		this.islandParent = -1;
	}
}

//==============================================================================
// 몸의 회전 행렬, 질량 중심, 월드 역관성을 지금 자리와 돌림에서 다시 셈. (안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData3D } data
 */
export function updateBodyTransform(data) {
	const matrix = data.matrix;
	writeRotationMatrix(data.rotationX, data.rotationY, data.rotationZ, data.rotationW, matrix, 0);
	data.centerX = matrix[0] * data.localCenterX + matrix[1] * data.localCenterY + matrix[2] * data.localCenterZ + data.positionX;
	data.centerY = matrix[3] * data.localCenterX + matrix[4] * data.localCenterY + matrix[5] * data.localCenterZ + data.positionY;
	data.centerZ = matrix[6] * data.localCenterX + matrix[7] * data.localCenterY + matrix[8] * data.localCenterZ + data.positionZ;
	updateWorldInertia(data);
}

//==============================================================================
// 월드 역관성 셈하기. (축을 잠갔으면 풀린 축만 남긴 관성을 뒤집는다, 안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData3D } data
 */
export function updateWorldInertia(data) {
	const lockBits = data.motionLocks & MotionLock3D.rotation;
	if (lockBits === 0) {
		rotateSymmetric(data.matrix, 0, data.localInverseInertia, data.worldInverseInertia, 0);
		return;
	}
	const target = data.worldInverseInertia;
	if (lockBits === MotionLock3D.rotation || data.localInverseInertia[0] === 0) {
		for (let index = 0; index < 6; ++index) {
			target[index] = 0;
		}
		return;
	}
	const inertia = new System.Float64Array(6);
	rotateSymmetric(data.matrix, 0, data.localInertia, inertia, 0);
	const isLockedX = (lockBits & MotionLock3D.rotationX) !== 0;
	const isLockedY = (lockBits & MotionLock3D.rotationY) !== 0;
	const isLockedZ = (lockBits & MotionLock3D.rotationZ) !== 0;
	if (isLockedX) {
		inertia[0] = 1;
	}
	if (isLockedY) {
		inertia[1] = 1;
	}
	if (isLockedZ) {
		inertia[2] = 1;
	}
	if (isLockedX || isLockedY) {
		inertia[3] = 0;
	}
	if (isLockedX || isLockedZ) {
		inertia[4] = 0;
	}
	if (isLockedY || isLockedZ) {
		inertia[5] = 0;
	}
	invertSymmetric(inertia, target);
	if (isLockedX) {
		target[0] = 0;
	}
	if (isLockedY) {
		target[1] = 0;
	}
	if (isLockedZ) {
		target[2] = 0;
	}
}


//==============================================================================
// 몸. (강체 하나)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - PhysicsWorld3D.createBody 로 만들고 getBody(bodyId) 로 얻는다. 직접 만들지 않는다.
// - 자리는 몸의 원점, 속도는 질량 중심의 속도다. (유니티 Rigidbody 와 같다)
// - 속도, 힘, 자리를 바꾸면 몸이 깬다. 잠든 섬의 다른 몸도 다음 걸음에 같이 깬다.
//==============================================================================
/**
 * @example <caption>몸에 힘과 충격 주기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
 * const bodyDefinition = new Experimental.BodyDefinition3D();
 * bodyDefinition.type = Experimental.BodyType3D.dynamic;
 * const bodyId = world.createBody(bodyDefinition);
 * world.createShape(bodyId, new Experimental.ShapeDefinition3D(), Experimental.Box3D.makeBox(0.5, 0.5, 0.5));
 * const body = world.getBody(bodyId);
 * body.applyLinearImpulseToCenter(Vector3.create(2, 0, 0), true);
 * world.step(1 / 60, 4);
 * console.log(body.getMass(), body.getLinearVelocity().x.toFixed(3), body.getPosition().y.toFixed(4));
 */
export class Body3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { BodyData3D } */ #data;

	//==============================================================================
	// 생성. (월드가 만든다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { BodyData3D } data 몸 자료.
	 */
	constructor(data) {
		super();
		this.#data = data;
	}

	//==============================================================================
	// 몸 자료 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { BodyData3D }
	 */
	getData() {
		return this.#data;
	}

	//==============================================================================
	// 아이디 반환.
	//==============================================================================
	/**
	 * @returns { BodyId3D } 이 몸의 아이디.
	 */
	getId() {
		const data = this.getData();
		return data.id;
	}

	//==============================================================================
	// 종류 반환.
	//==============================================================================
	/**
	 * @returns { number } BodyType3D 값.
	 */
	getType() {
		const data = this.getData();
		return data.type;
	}

	//==============================================================================
	// 원점 자리 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 몸 원점의 월드 자리.
	 */
	getPosition() {
		const data = this.getData();
		return Vector3.create(data.positionX, data.positionY, data.positionZ);
	}

	//==============================================================================
	// 돌림 반환.
	//==============================================================================
	/**
	 * @returns { Quaternion } 몸의 돌림. (단위 쿼터니언)
	 */
	getRotation() {
		const data = this.getData();
		return Quaternion.create(data.rotationX, data.rotationY, data.rotationZ, data.rotationW);
	}

	//==============================================================================
	// 자리와 돌림을 바로 옮기기. (순간 이동, 몸을 깨운다)
	//==============================================================================
	/**
	 * @param { Vector3 } position 원점의 새 자리.
	 * @param { Quaternion } rotation 새 돌림. (길이를 맞춰 넣는다)
	 */
	setTransform(position, rotation) {
		if (!isUsableVector(position) || !isUsableRotation(rotation)) {
			return;
		}
		const data = this.getData();
		setBodyRotation(data, rotation.x, rotation.y, rotation.z, rotation.w);
		data.positionX = position.x;
		data.positionY = position.y;
		data.positionZ = position.z;
		data.previousPositionX = data.positionX;
		data.previousPositionY = data.positionY;
		data.previousPositionZ = data.positionZ;
		data.previousRotationX = data.rotationX;
		data.previousRotationY = data.rotationY;
		data.previousRotationZ = data.rotationZ;
		data.previousRotationW = data.rotationW;
		updateBodyTransform(data);
		data.isTransformDirty = true;
		this.wake();
	}

	//==============================================================================
	// 운동학 몸을 다음 걸음에 목표 자리로 옮길 속도 정하기. (유니티 MovePosition, MoveRotation 과 같은 쓰임)
	//==============================================================================
	/**
	 * @param { Vector3 } position 목표 원점 자리.
	 * @param { Quaternion } rotation 목표 돌림. (단위 쿼터니언)
	 * @param { number } timeStep 다음 걸음의 시간. (초)
	 */
	setTargetTransform(position, rotation, timeStep) {
		const data = this.getData();
		if (data.type === BodyType3D.static || !(timeStep > 0) || !isUsableNumber(1 / timeStep) || !isUsableVector(position) || !isUsableRotation(rotation)) {
			return;
		}
		const matrix = new System.Float64Array(9);
		writeRotationMatrix(rotation.x, rotation.y, rotation.z, rotation.w, matrix, 0);
		const targetCenterX = matrix[0] * data.localCenterX + matrix[1] * data.localCenterY + matrix[2] * data.localCenterZ + position.x;
		const targetCenterY = matrix[3] * data.localCenterX + matrix[4] * data.localCenterY + matrix[5] * data.localCenterZ + position.y;
		const targetCenterZ = matrix[6] * data.localCenterX + matrix[7] * data.localCenterY + matrix[8] * data.localCenterZ + position.z;
		const inverseTimeStep = 1 / timeStep;
		data.linearVelocityX = inverseTimeStep * (targetCenterX - data.centerX);
		data.linearVelocityY = inverseTimeStep * (targetCenterY - data.centerY);
		data.linearVelocityZ = inverseTimeStep * (targetCenterZ - data.centerZ);
		// 목표까지 남은 회전. (목표 x 지금의 켤레, 짧은 쪽)
		let deltaX = -rotation.w * data.rotationX + rotation.x * data.rotationW - rotation.y * data.rotationZ + rotation.z * data.rotationY;
		let deltaY = -rotation.w * data.rotationY + rotation.x * data.rotationZ + rotation.y * data.rotationW - rotation.z * data.rotationX;
		let deltaZ = -rotation.w * data.rotationZ - rotation.x * data.rotationY + rotation.y * data.rotationX + rotation.z * data.rotationW;
		let deltaW = rotation.w * data.rotationW + rotation.x * data.rotationX + rotation.y * data.rotationY + rotation.z * data.rotationZ;
		if (deltaW < 0) {
			deltaX = -deltaX;
			deltaY = -deltaY;
			deltaZ = -deltaZ;
			deltaW = -deltaW;
		}
		const sine = System.Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ);
		const angle = 2 * PhysicsMath2D.computeAtan2(sine, deltaW);
		const scale = sine > 0 ? inverseTimeStep * angle / sine : 0;
		data.angularVelocityX = scale * deltaX;
		data.angularVelocityY = scale * deltaY;
		data.angularVelocityZ = scale * deltaZ;
		applyMotionLocks(data);
		this.wake();
	}

	//==============================================================================
	// 질량 중심의 월드 자리 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 질량 중심. (월드)
	 */
	getWorldCenterOfMass() {
		const data = this.getData();
		return Vector3.create(data.centerX, data.centerY, data.centerZ);
	}

	//==============================================================================
	// 질량 중심의 몸 기준 자리 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 질량 중심. (몸 기준)
	 */
	getLocalCenterOfMass() {
		const data = this.getData();
		return Vector3.create(data.localCenterX, data.localCenterY, data.localCenterZ);
	}

	//==============================================================================
	// 선속도 설정. (정적 몸은 무시, 0 이 아니면 깨운다, 잠근 축은 0)
	//==============================================================================
	/**
	 * @param { Vector3 } linearVelocity 질량 중심의 새 속도.
	 */
	setLinearVelocity(linearVelocity) {
		const data = this.getData();
		if (data.type === BodyType3D.static || !isUsableVector(linearVelocity)) {
			return;
		}
		if (linearVelocity.x * linearVelocity.x + linearVelocity.y * linearVelocity.y + linearVelocity.z * linearVelocity.z > 0) {
			this.wake();
		}
		data.linearVelocityX = linearVelocity.x;
		data.linearVelocityY = linearVelocity.y;
		data.linearVelocityZ = linearVelocity.z;
		applyMotionLocks(data);
	}

	//==============================================================================
	// 선속도 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 질량 중심의 속도.
	 */
	getLinearVelocity() {
		const data = this.getData();
		return Vector3.create(data.linearVelocityX, data.linearVelocityY, data.linearVelocityZ);
	}

	//==============================================================================
	// 각속도 설정. (정적 몸은 무시, 0 이 아니면 깨운다, 잠근 축은 0)
	//==============================================================================
	/**
	 * @param { Vector3 } angularVelocity 새 각속도. (월드, 초당 라디안)
	 */
	setAngularVelocity(angularVelocity) {
		const data = this.getData();
		if (data.type === BodyType3D.static || !isUsableVector(angularVelocity)) {
			return;
		}
		if (angularVelocity.x * angularVelocity.x + angularVelocity.y * angularVelocity.y + angularVelocity.z * angularVelocity.z > 0) {
			this.wake();
		}
		data.angularVelocityX = angularVelocity.x;
		data.angularVelocityY = angularVelocity.y;
		data.angularVelocityZ = angularVelocity.z;
		applyMotionLocks(data);
	}

	//==============================================================================
	// 각속도 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 각속도. (월드, 초당 라디안)
	 */
	getAngularVelocity() {
		const data = this.getData();
		return Vector3.create(data.angularVelocityX, data.angularVelocityY, data.angularVelocityZ);
	}

	//==============================================================================
	// 월드 점의 속도 반환. (선속도 + 각속도 x 질량 중심에서 그 점까지)
	//==============================================================================
	/**
	 * @param { Vector3 } worldPoint 월드 점.
	 * @returns { Vector3 } 그 점의 속도.
	 */
	getWorldPointVelocity(worldPoint) {
		const data = this.getData();
		const offsetX = worldPoint.x - data.centerX;
		const offsetY = worldPoint.y - data.centerY;
		const offsetZ = worldPoint.z - data.centerZ;
		return Vector3.create(
			data.linearVelocityX + data.angularVelocityY * offsetZ - data.angularVelocityZ * offsetY,
			data.linearVelocityY + data.angularVelocityZ * offsetX - data.angularVelocityX * offsetZ,
			data.linearVelocityZ + data.angularVelocityX * offsetY - data.angularVelocityY * offsetX
		);
	}

	//==============================================================================
	// 힘을 월드 점에 주기. (동적 몸만, 다음 걸음 동안 걸리고 걸음 뒤에 지운다)
	// - wake 가 거짓이고 몸이 잠들어 있으면 주지 않는다.
	//==============================================================================
	/**
	 * @param { Vector3 } force 힘. (월드)
	 * @param { Vector3 } worldPoint 힘을 주는 월드 점.
	 * @param { boolean } wake 몸을 깨울지.
	 */
	applyForce(force, worldPoint, wake) {
		if (!isUsableVector(force) || !isUsableVector(worldPoint)) {
			return;
		}
		const data = this.getData();
		const isApplied = this.prepareApply(wake);
		if (!isApplied) {
			return;
		}
		const offsetX = worldPoint.x - data.centerX;
		const offsetY = worldPoint.y - data.centerY;
		const offsetZ = worldPoint.z - data.centerZ;
		data.forceX += force.x;
		data.forceY += force.y;
		data.forceZ += force.z;
		data.torqueX += offsetY * force.z - offsetZ * force.y;
		data.torqueY += offsetZ * force.x - offsetX * force.z;
		data.torqueZ += offsetX * force.y - offsetY * force.x;
	}

	//==============================================================================
	// 힘을 질량 중심에 주기. (동적 몸만)
	//==============================================================================
	/**
	 * @param { Vector3 } force 힘. (월드)
	 * @param { boolean } wake 몸을 깨울지.
	 */
	applyForceToCenter(force, wake) {
		if (!isUsableVector(force)) {
			return;
		}
		const data = this.getData();
		const isApplied = this.prepareApply(wake);
		if (!isApplied) {
			return;
		}
		data.forceX += force.x;
		data.forceY += force.y;
		data.forceZ += force.z;
	}

	//==============================================================================
	// 돌림힘 주기. (동적 몸만)
	//==============================================================================
	/**
	 * @param { Vector3 } torque 돌림힘. (월드)
	 * @param { boolean } wake 몸을 깨울지.
	 */
	applyTorque(torque, wake) {
		if (!isUsableVector(torque)) {
			return;
		}
		const data = this.getData();
		const isApplied = this.prepareApply(wake);
		if (!isApplied) {
			return;
		}
		data.torqueX += torque.x;
		data.torqueY += torque.y;
		data.torqueZ += torque.z;
	}

	//==============================================================================
	// 충격을 월드 점에 주기. (동적 몸만, 속도를 바로 바꾼다)
	//==============================================================================
	/**
	 * @param { Vector3 } impulse 충격. (월드)
	 * @param { Vector3 } worldPoint 충격을 주는 월드 점.
	 * @param { boolean } wake 몸을 깨울지.
	 */
	applyLinearImpulse(impulse, worldPoint, wake) {
		if (!isUsableVector(impulse) || !isUsableVector(worldPoint)) {
			return;
		}
		const data = this.getData();
		const isApplied = this.prepareApply(wake);
		if (!isApplied) {
			return;
		}
		const offsetX = worldPoint.x - data.centerX;
		const offsetY = worldPoint.y - data.centerY;
		const offsetZ = worldPoint.z - data.centerZ;
		data.linearVelocityX += data.inverseMass * impulse.x;
		data.linearVelocityY += data.inverseMass * impulse.y;
		data.linearVelocityZ += data.inverseMass * impulse.z;
		addAngularImpulse(data, offsetY * impulse.z - offsetZ * impulse.y, offsetZ * impulse.x - offsetX * impulse.z, offsetX * impulse.y - offsetY * impulse.x);
		applyMotionLocks(data);
	}

	//==============================================================================
	// 충격을 질량 중심에 주기. (동적 몸만)
	//==============================================================================
	/**
	 * @param { Vector3 } impulse 충격. (월드)
	 * @param { boolean } wake 몸을 깨울지.
	 */
	applyLinearImpulseToCenter(impulse, wake) {
		if (!isUsableVector(impulse)) {
			return;
		}
		const data = this.getData();
		const isApplied = this.prepareApply(wake);
		if (!isApplied) {
			return;
		}
		data.linearVelocityX += data.inverseMass * impulse.x;
		data.linearVelocityY += data.inverseMass * impulse.y;
		data.linearVelocityZ += data.inverseMass * impulse.z;
		applyMotionLocks(data);
	}

	//==============================================================================
	// 각 충격 주기. (동적 몸만)
	//==============================================================================
	/**
	 * @param { Vector3 } impulse 각 충격. (월드)
	 * @param { boolean } wake 몸을 깨울지.
	 */
	applyAngularImpulse(impulse, wake) {
		if (!isUsableVector(impulse)) {
			return;
		}
		const data = this.getData();
		const isApplied = this.prepareApply(wake);
		if (!isApplied) {
			return;
		}
		addAngularImpulse(data, impulse.x, impulse.y, impulse.z);
	}

	//==============================================================================
	// 힘이나 충격을 줄 수 있는지 보고 필요하면 깨우기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { boolean } wake
	 * @returns { boolean }
	 */
	prepareApply(wake) {
		const data = this.getData();
		if (data.type !== BodyType3D.dynamic) {
			return false;
		}
		if (wake) {
			this.wake();
		}
		return data.isAwake;
	}

	//==============================================================================
	// 질량 반환.
	//==============================================================================
	/**
	 * @returns { number } 질량. (정적, 운동학 몸은 0)
	 */
	getMass() {
		const data = this.getData();
		return data.mass;
	}

	//==============================================================================
	// 질량 중심에 대한 몸 기준 관성 텐서 반환.
	//==============================================================================
	/**
	 * @returns { InertiaTensor3D } 관성 텐서. (몸 기준 축, 정적, 운동학 몸은 0)
	 */
	getLocalInertiaTensor() {
		const data = this.getData();
		const inertia = data.localInertia;
		return InertiaTensor3D.create(inertia[0], inertia[1], inertia[2], inertia[3], inertia[4], inertia[5]);
	}

	//==============================================================================
	// 질량 중심에 대한 각운동량 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 각운동량. (월드)
	 */
	getAngularMomentum() {
		const data = this.getData();
		const inertia = new System.Float64Array(6);
		rotateSymmetric(data.matrix, 0, data.localInertia, inertia, 0);
		return Vector3.create(
			inertia[0] * data.angularVelocityX + inertia[3] * data.angularVelocityY + inertia[4] * data.angularVelocityZ,
			inertia[3] * data.angularVelocityX + inertia[1] * data.angularVelocityY + inertia[5] * data.angularVelocityZ,
			inertia[4] * data.angularVelocityX + inertia[5] * data.angularVelocityY + inertia[2] * data.angularVelocityZ
		);
	}

	//==============================================================================
	// 선속도 감쇠 설정.
	//==============================================================================
	/**
	 * @param { number } linearDamping 선속도 감쇠. (0 이상)
	 */
	setLinearDamping(linearDamping) {
		const data = this.getData();
		if (System.Number.isNaN(linearDamping)) {
			return;
		}
		data.linearDamping = System.Math.max(0, linearDamping);
	}

	//==============================================================================
	// 선속도 감쇠 반환.
	//==============================================================================
	/**
	 * @returns { number } 선속도 감쇠.
	 */
	getLinearDamping() {
		const data = this.getData();
		return data.linearDamping;
	}

	//==============================================================================
	// 각속도 감쇠 설정.
	//==============================================================================
	/**
	 * @param { number } angularDamping 각속도 감쇠. (0 이상)
	 */
	setAngularDamping(angularDamping) {
		const data = this.getData();
		if (System.Number.isNaN(angularDamping)) {
			return;
		}
		data.angularDamping = System.Math.max(0, angularDamping);
	}

	//==============================================================================
	// 각속도 감쇠 반환.
	//==============================================================================
	/**
	 * @returns { number } 각속도 감쇠.
	 */
	getAngularDamping() {
		const data = this.getData();
		return data.angularDamping;
	}

	//==============================================================================
	// 중력 배율 설정.
	//==============================================================================
	/**
	 * @param { number } gravityScale 중력 배율.
	 */
	setGravityScale(gravityScale) {
		const data = this.getData();
		if (!isUsableNumber(gravityScale)) {
			return;
		}
		data.gravityScale = gravityScale;
	}

	//==============================================================================
	// 중력 배율 반환.
	//==============================================================================
	/**
	 * @returns { number } 중력 배율.
	 */
	getGravityScale() {
		const data = this.getData();
		return data.gravityScale;
	}

	//==============================================================================
	// 축 잠금 설정. (잠근 축의 속도를 지우고 몸을 깨운다)
	//==============================================================================
	/**
	 * @param { number } motionLocks MotionLock3D 비트의 합.
	 */
	setMotionLocks(motionLocks) {
		const data = this.getData();
		data.motionLocks = motionLocks & 63;
		updateWorldInertia(data);
		applyMotionLocks(data);
		this.wake();
	}

	//==============================================================================
	// 축 잠금 반환.
	//==============================================================================
	/**
	 * @returns { number } MotionLock3D 비트의 합.
	 */
	getMotionLocks() {
		const data = this.getData();
		return data.motionLocks;
	}

	//==============================================================================
	// 총알인지 설정. (움직이는 몸도 뚫지 않게 보는지)
	//==============================================================================
	/**
	 * @param { boolean } isBullet 총알이면 참.
	 */
	setBullet(isBullet) {
		const data = this.getData();
		data.isBullet = isBullet;
	}

	//==============================================================================
	// 총알인지.
	//==============================================================================
	/**
	 * @returns { boolean } 총알이면 참.
	 */
	isBullet() {
		const data = this.getData();
		return data.isBullet;
	}

	//==============================================================================
	// 깨어 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } 깨어 있으면 참.
	 */
	isAwake() {
		const data = this.getData();
		return data.isAwake;
	}

	//==============================================================================
	// 깨우거나 재우기. (재우면 속도를 0 으로 두고, 섬의 다른 몸이 깨어 있으면 다음 걸음에 다시 깬다)
	//==============================================================================
	/**
	 * @param { boolean } isAwake 깨울지.
	 */
	setAwake(isAwake) {
		const data = this.getData();
		if (data.type === BodyType3D.static) {
			return;
		}
		if (isAwake) {
			this.wake();
			return;
		}
		data.isAwake = false;
		data.sleepTime = 0;
		data.linearVelocityX = 0;
		data.linearVelocityY = 0;
		data.linearVelocityZ = 0;
		data.angularVelocityX = 0;
		data.angularVelocityY = 0;
		data.angularVelocityZ = 0;
		data.forceX = 0;
		data.forceY = 0;
		data.forceZ = 0;
		data.torqueX = 0;
		data.torqueY = 0;
		data.torqueZ = 0;
	}

	//==============================================================================
	// 깨우기. (잠든 시간을 지운다, 안에서도 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	wake() {
		const data = this.getData();
		if (data.type === BodyType3D.static) {
			return;
		}
		data.isAwake = true;
		data.sleepTime = 0;
	}

	//==============================================================================
	// 잠들 수 있게 할지 설정. (끄면 깨운다)
	//==============================================================================
	/**
	 * @param { boolean } enableSleep 잠들 수 있게 할지.
	 */
	setSleepEnabled(enableSleep) {
		const data = this.getData();
		data.enableSleep = enableSleep;
		if (!enableSleep) {
			this.wake();
		}
	}

	//==============================================================================
	// 잠들 수 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } 잠들 수 있으면 참.
	 */
	isSleepEnabled() {
		const data = this.getData();
		return data.enableSleep;
	}

	//==============================================================================
	// 붙은 모양 아이디 목록 반환. (복사본, 붙인 차례)
	//==============================================================================
	/**
	 * @returns { ShapeId3D[] } 모양 아이디 목록.
	 */
	getShapeIds() {
		const data = this.getData();
		return data.shapeIdList.slice();
	}

	//==============================================================================
	// 몸 기준 점을 월드 점으로.
	//==============================================================================
	/**
	 * @param { Vector3 } localPoint 몸 기준 점.
	 * @returns { Vector3 } 월드 점.
	 */
	getWorldPoint(localPoint) {
		const data = this.getData();
		const matrix = data.matrix;
		return Vector3.create(
			matrix[0] * localPoint.x + matrix[1] * localPoint.y + matrix[2] * localPoint.z + data.positionX,
			matrix[3] * localPoint.x + matrix[4] * localPoint.y + matrix[5] * localPoint.z + data.positionY,
			matrix[6] * localPoint.x + matrix[7] * localPoint.y + matrix[8] * localPoint.z + data.positionZ
		);
	}

	//==============================================================================
	// 월드 점을 몸 기준 점으로.
	//==============================================================================
	/**
	 * @param { Vector3 } worldPoint 월드 점.
	 * @returns { Vector3 } 몸 기준 점.
	 */
	getLocalPoint(worldPoint) {
		const data = this.getData();
		const matrix = data.matrix;
		const offsetX = worldPoint.x - data.positionX;
		const offsetY = worldPoint.y - data.positionY;
		const offsetZ = worldPoint.z - data.positionZ;
		return Vector3.create(
			matrix[0] * offsetX + matrix[3] * offsetY + matrix[6] * offsetZ,
			matrix[1] * offsetX + matrix[4] * offsetY + matrix[7] * offsetZ,
			matrix[2] * offsetX + matrix[5] * offsetY + matrix[8] * offsetZ
		);
	}

	//==============================================================================
	// 몸 기준 방향을 월드 방향으로.
	//==============================================================================
	/**
	 * @param { Vector3 } localVector 몸 기준 방향.
	 * @returns { Vector3 } 월드 방향.
	 */
	getWorldVector(localVector) {
		const data = this.getData();
		const matrix = data.matrix;
		return Vector3.create(
			matrix[0] * localVector.x + matrix[1] * localVector.y + matrix[2] * localVector.z,
			matrix[3] * localVector.x + matrix[4] * localVector.y + matrix[5] * localVector.z,
			matrix[6] * localVector.x + matrix[7] * localVector.y + matrix[8] * localVector.z
		);
	}

	//==============================================================================
	// 월드 방향을 몸 기준 방향으로.
	//==============================================================================
	/**
	 * @param { Vector3 } worldVector 월드 방향.
	 * @returns { Vector3 } 몸 기준 방향.
	 */
	getLocalVector(worldVector) {
		const data = this.getData();
		const matrix = data.matrix;
		return Vector3.create(
			matrix[0] * worldVector.x + matrix[3] * worldVector.y + matrix[6] * worldVector.z,
			matrix[1] * worldVector.x + matrix[4] * worldVector.y + matrix[7] * worldVector.z,
			matrix[2] * worldVector.x + matrix[5] * worldVector.y + matrix[8] * worldVector.z
		);
	}

	//==============================================================================
	// 앞 걸음과 지금 걸음 사이의 원점 자리. (그리기 보간, alpha 는 PhysicsWorld3D.advance 가 돌려준 몫)
	//==============================================================================
	/**
	 * @param { number } alpha 섞는 몫. (0 이면 앞 걸음, 1 이면 지금 걸음)
	 * @returns { Vector3 } 보간한 자리.
	 */
	getInterpolatedPosition(alpha) {
		const data = this.getData();
		return Vector3.create(
			data.previousPositionX + alpha * (data.positionX - data.previousPositionX),
			data.previousPositionY + alpha * (data.positionY - data.previousPositionY),
			data.previousPositionZ + alpha * (data.positionZ - data.previousPositionZ)
		);
	}

	//==============================================================================
	// 앞 걸음과 지금 걸음 사이의 돌림. (짧은 쪽으로 섞어 길이를 맞춘다)
	//==============================================================================
	/**
	 * @param { number } alpha 섞는 몫. (0 이면 앞 걸음, 1 이면 지금 걸음)
	 * @returns { Quaternion } 보간한 돌림.
	 */
	getInterpolatedRotation(alpha) {
		const data = this.getData();
		const alignment = data.previousRotationX * data.rotationX + data.previousRotationY * data.rotationY + data.previousRotationZ * data.rotationZ + data.previousRotationW * data.rotationW;
		const sign = alignment < 0 ? -1 : 1;
		const x = data.previousRotationX + alpha * (sign * data.rotationX - data.previousRotationX);
		const y = data.previousRotationY + alpha * (sign * data.rotationY - data.previousRotationY);
		const z = data.previousRotationZ + alpha * (sign * data.rotationZ - data.previousRotationZ);
		const w = data.previousRotationW + alpha * (sign * data.rotationW - data.previousRotationW);
		const length = System.Math.sqrt(x * x + y * y + z * z + w * w);
		return Quaternion.create(x / length, y / length, z / length, w / length);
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
// 몸의 돌림을 길이를 맞춰 넣기. (길이가 0 이거나 셈할 수 없으면 회전 없음, 안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData3D } data
 * @param { number } x
 * @param { number } y
 * @param { number } z
 * @param { number } w
 */
export function setBodyRotation(data, x, y, z, w) {
	const length = System.Math.sqrt(x * x + y * y + z * z + w * w);
	if (!(length > 0) || !isUsableNumber(length)) {
		data.rotationX = 0;
		data.rotationY = 0;
		data.rotationZ = 0;
		data.rotationW = 1;
		return;
	}
	data.rotationX = x / length;
	data.rotationY = y / length;
	data.rotationZ = z / length;
	data.rotationW = w / length;
}

//==============================================================================
// 각 충격을 각속도로. (월드 역관성, 안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData3D } data
 * @param { number } impulseX
 * @param { number } impulseY
 * @param { number } impulseZ
 */
function addAngularImpulse(data, impulseX, impulseY, impulseZ) {
	const inverse = data.worldInverseInertia;
	data.angularVelocityX += inverse[0] * impulseX + inverse[3] * impulseY + inverse[4] * impulseZ;
	data.angularVelocityY += inverse[3] * impulseX + inverse[1] * impulseY + inverse[5] * impulseZ;
	data.angularVelocityZ += inverse[4] * impulseX + inverse[5] * impulseY + inverse[2] * impulseZ;
}

//==============================================================================
// 잠근 축의 속도 지우기. (안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData3D } data
 */
export function applyMotionLocks(data) {
	const locks = data.motionLocks;
	if (locks === 0) {
		return;
	}
	if ((locks & MotionLock3D.positionX) !== 0) {
		data.linearVelocityX = 0;
	}
	if ((locks & MotionLock3D.positionY) !== 0) {
		data.linearVelocityY = 0;
	}
	if ((locks & MotionLock3D.positionZ) !== 0) {
		data.linearVelocityZ = 0;
	}
	if ((locks & MotionLock3D.rotationX) !== 0) {
		data.angularVelocityX = 0;
	}
	if ((locks & MotionLock3D.rotationY) !== 0) {
		data.angularVelocityY = 0;
	}
	if ((locks & MotionLock3D.rotationZ) !== 0) {
		data.angularVelocityZ = 0;
	}
}
