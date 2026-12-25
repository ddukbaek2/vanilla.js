//==============================================================================
// 포함 모듈 목록.
//==============================================================================
// 옮긴 원문: 하위 걸음 풀이의 차례와 부드러운 구속은 Box2D 3 의 셈에서 옮김, MIT, THIRD_PARTY_LICENSES.md
const System = globalThis;
import { Object } from "../../base/object.js";
import { Softness } from "../physics2d/solver2d.js";
import { BodyData3D, MotionLock3D } from "./body3d.js";
import { writeRotationMatrix } from "./physicsmath3d.js";


//==============================================================================
// 3D 물리의 풀이기. (안에서 쓴다, 공개 API 아님)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 2D 물리와 같은 부드러운 걸음(Soft Step)이다. 하위 걸음마다 속도 적분, 웜 스타트, 부드러운 구속으로 풀기, 자리 적분, 이완을 하고 끝에 반발을 한 번 준다.
// - 몸과 닿음의 값은 걸음 동안 긴 수 배열 둘에 모아 둔다. (몸마다 BODY_STRIDE 칸, 매니폴드마다 MANIFOLD_STRIDE 칸) 몸 칸 0 은 정적 몸 자리다. 역질량이 0 이라 써도 바뀌지 않는다.
// - 법선 충격은 접점마다, 마찰은 매니폴드마다 접점들의 가운데에서 두 접선을 함께 푼다. (벡터 길이로 잘라 원뿔이 된다) 비틀림 마찰은 접점까지의 팔 길이로 한도를 둔다.
// - 러스트 vanilla-engine 의 experimental::physics3d::solver3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 층을 셈하며 닿음을 훑는 최대 수. (앞뒤로 번갈아 훑어 보통 두세 번이면 끝난다)
const MAXIMUM_LEVEL_SWEEPS = 32;
// 풀이 몸의 칸. (선속도 3, 각속도 3, 옮긴 거리 3, 축별 역질량 3, 월드 역관성 6, 걸음 처음부터의 회전 행렬 9, 그 쿼터니언 4)
export const BODY_STRIDE = 32;
export const BODY_ANGULAR = 3;
export const BODY_DELTA = 6;
export const BODY_INVERSE_MASS = 9;
export const BODY_INVERSE_INERTIA = 12;
export const BODY_MATRIX = 18;
export const BODY_ROTATION = 27;

// 매니폴드의 칸.
export const MANIFOLD_STRIDE = 128;
const MANIFOLD_FRICTION = 0;
const MANIFOLD_RESTITUTION = 1;
const MANIFOLD_BIAS_RATE = 2;
const MANIFOLD_MASS_SCALE = 3;
const MANIFOLD_IMPULSE_SCALE = 4;
const MANIFOLD_NORMAL = 5;
const MANIFOLD_TANGENT1 = 8;
const MANIFOLD_TANGENT2 = 11;
const MANIFOLD_ANCHOR_A = 14;
const MANIFOLD_ANCHOR_B = 17;
const MANIFOLD_TANGENT_MASS = 20;
const MANIFOLD_TWIST_MASS = 23;
const MANIFOLD_TANGENT_IMPULSE = 24;
const MANIFOLD_TWIST_IMPULSE = 26;
const MANIFOLD_ROLLING_RESISTANCE = 27;
const MANIFOLD_ROLLING_IMPULSE = 28;
const MANIFOLD_POINTS = 32;
// 접점의 칸. (팔 A 3, 팔 B 3, 팔 x 법선 A 3, B 3, 그것에 역관성을 곱한 A 3, B 3)
const POINT_STRIDE = 24;
const POINT_ANCHOR_A = 0;
const POINT_ANCHOR_B = 3;
const POINT_CROSS_A = 6;
const POINT_CROSS_B = 9;
const POINT_ANGULAR_A = 12;
const POINT_ANGULAR_B = 15;
const POINT_SEPARATION = 18;
const POINT_MASS = 19;
const POINT_IMPULSE = 20;
const POINT_MAXIMUM_IMPULSE = 21;
const POINT_VELOCITY = 22;
const POINT_LEVER = 23;


//==============================================================================
// 매니폴드. (법선 하나와 접점 넷까지)
//==============================================================================
export class Manifold3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.normalX = 0;
		this.normalY = 0;
		this.normalZ = 0;
		this.pointCount = 0;
		this.points = new System.Float64Array(12); // 월드 접점. (세 값씩)
		this.anchors = new System.Float64Array(12); // B 의 질량 중심에서 접점까지. (다음 걸음에 같은 점을 찾을 때)
		this.separations = new System.Float64Array(4);
		this.identifiers = new System.Float64Array(4);
		this.normalImpulses = new System.Float64Array(4);
		this.frictionX = 0; // 마찰 충격. (월드)
		this.frictionY = 0;
		this.frictionZ = 0;
		this.twistImpulse = 0;
		this.rollingX = 0; // 구름 저항의 각 충격. (월드)
		this.rollingY = 0;
		this.rollingZ = 0;
		this.approachSpeed = 0; // 지난 걸음에 다가오던 속력.
		this.hitImpulse = 0; // 지난 걸음의 가장 큰 법선 충격.
	}
}


//==============================================================================
// 닿음. (넓은 단계가 찾은 모양 짝 하나)
//==============================================================================
export class Contact3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.shapeIndexA = -1;
		this.shapeIndexB = -1;
		this.bodyIndexA = -1;
		this.bodyIndexB = -1;
		this.key = 0;
		this.isSensor = false;
		this.isTouching = false;
		this.isAlive = false;
		this.manifoldCount = 0;
		this.manifolds = [];
		this.constraintStart = -1; // 이번 걸음 풀이 배열의 첫 매니폴드. (풀지 않으면 -1)
		this.hasSeparatingAxis = false; // 지난번에 두 다면체를 갈라 놓은 축. (다음 걸음에 먼저 본다)
		this.separatingX = 0;
		this.separatingY = 0;
		this.separatingZ = 0;
		this.cachedFeature = 0; // 지난번에 고른 기준 면. (0 없음, 1 A 의 면, 2 B 의 면)
		this.cachedFace = 0;
		this.cachedMotion = 0; // 그때 두 몸이 움직인 거리의 합.
	}
}


//==============================================================================
// 걸음 값. (한 걸음 동안 같은 값)
//==============================================================================
export class StepContext3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.timeStep = 0;
		this.inverseTimeStep = 0;
		this.subStepTime = 0;
		this.inverseSubStepTime = 0;
		this.contactSoftness = new Softness();
		this.staticSoftness = new Softness();
		this.jointSoftness = new Softness();
		this.restitutionThreshold = 0;
		this.maximumBiasVelocity = 0;
		this.maximumLinearSpeed = 0;
		this.maximumAngularSpeed = 0;
		this.gravityX = 0;
		this.gravityY = 0;
		this.gravityZ = 0;
	}
}

//==============================================================================
// 풀이 몸 칸 채우기. (걸음 처음의 속도와 역질량)
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } offset
 * @param { BodyData3D } data
 */
export function loadSolverBody(bodies, offset, data) {
	bodies[offset] = data.linearVelocityX;
	bodies[offset + 1] = data.linearVelocityY;
	bodies[offset + 2] = data.linearVelocityZ;
	bodies[offset + 3] = data.angularVelocityX;
	bodies[offset + 4] = data.angularVelocityY;
	bodies[offset + 5] = data.angularVelocityZ;
	bodies[offset + 6] = 0;
	bodies[offset + 7] = 0;
	bodies[offset + 8] = 0;
	bodies[offset + 9] = (data.motionLocks & MotionLock3D.positionX) !== 0 ? 0 : data.inverseMass;
	bodies[offset + 10] = (data.motionLocks & MotionLock3D.positionY) !== 0 ? 0 : data.inverseMass;
	bodies[offset + 11] = (data.motionLocks & MotionLock3D.positionZ) !== 0 ? 0 : data.inverseMass;
	for (let index = 0; index < 6; ++index) {
		bodies[offset + BODY_INVERSE_INERTIA + index] = data.worldInverseInertia[index];
	}
	resetSolverRotation(bodies, offset);
}

//==============================================================================
// 풀이 몸의 걸음 회전을 없음으로.
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } offset
 */
function resetSolverRotation(bodies, offset) {
	for (let index = 0; index < 9; ++index) {
		bodies[offset + BODY_MATRIX + index] = index % 4 === 0 ? 1 : 0;
	}
	bodies[offset + BODY_ROTATION] = 0;
	bodies[offset + BODY_ROTATION + 1] = 0;
	bodies[offset + BODY_ROTATION + 2] = 0;
	bodies[offset + BODY_ROTATION + 3] = 1;
}

//==============================================================================
// 정적 몸 자리(칸 0) 채우기. (모두 0)
//==============================================================================
/**
 * @param { Float64Array } bodies
 */
export function loadStaticSolverBody(bodies) {
	for (let index = 0; index < BODY_STRIDE; ++index) {
		bodies[index] = 0;
	}
	resetSolverRotation(bodies, 0);
}

//==============================================================================
// 닿음을 푸는 차례 셈하기. (안 움직이는 몸에서 먼 닿음 먼저, 바닥에 닿은 것을 맨 끝에, 같은 층은 받은 차례 그대로)
// - 하나씩 차례로 푸는 풀이는 나중에 푼 것이 더 정확하다. 위의 무게가 다 모이는 바닥 쪽을 끝에 풀어야 쌓은 것이 떨지 않고 잠든다.
// - 층은 안 움직이는 몸에서 닿음을 몇 번 건너야 닿는 몸인지다. 안 움직이는 몸에 이어지지 않은 것은 가장 먼 층이다.
//==============================================================================
/**
 * @param { Int32Array } pairs 닿음마다 두 몸의 칸. (0 은 안 움직이는 몸)
 * @param { number } count 닿음 수.
 * @param { Int32Array } levels 몸마다의 층을 쓸 자리. (칸 수만큼)
 * @param { number } levelCount 몸 칸 수. (안 움직이는 몸의 칸 0 까지)
 * @param { Int32Array } starts 층마다의 첫 자리를 쓸 자리. (칸 수 + 1 만큼)
 * @param { Int32Array } order 답. (푸는 차례대로 닿음 번호)
 */
export function orderContacts(pairs, count, levels, levelCount, starts, order) {
	levels[0] = 0;
	for (let index = 1; index < levelCount; ++index) {
		levels[index] = levelCount;
	}
	let isChanged = true;
	for (let sweep = 0; sweep < MAXIMUM_LEVEL_SWEEPS && isChanged; ++sweep) {
		isChanged = false;
		for (let step = 0; step < count; ++step) {
			const index = sweep % 2 === 0 ? step : count - 1 - step;
			const bodyA = pairs[index * 2];
			const bodyB = pairs[index * 2 + 1];
			if (levels[bodyA] + 1 < levels[bodyB]) {
				levels[bodyB] = levels[bodyA] + 1;
				isChanged = true;
			}
			else if (levels[bodyB] + 1 < levels[bodyA]) {
				levels[bodyA] = levels[bodyB] + 1;
				isChanged = true;
			}
		}
	}
	// 층마다 세어 먼 층부터 자리를 잡는다.
	for (let level = 0; level <= levelCount; ++level) {
		starts[level] = 0;
	}
	for (let index = 0; index < count; ++index) {
		const level = System.Math.min(levels[pairs[index * 2]], levels[pairs[index * 2 + 1]]);
		starts[level] = starts[level] + 1;
	}
	let nextStart = 0;
	for (let step = 0; step <= levelCount; ++step) {
		const level = levelCount - step;
		const levelSize = starts[level];
		starts[level] = nextStart;
		nextStart += levelSize;
	}
	for (let index = 0; index < count; ++index) {
		const level = System.Math.min(levels[pairs[index * 2]], levels[pairs[index * 2 + 1]]);
		order[starts[level]] = index;
		starts[level] = starts[level] + 1;
	}
}

//==============================================================================
// 몸 하나의 속도 적분. (중력, 힘, 감쇠, 속력 한도, 동적 몸만)
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } offset
 * @param { BodyData3D } data
 * @param { StepContext3D } context
 */
export function integrateBodyVelocity(bodies, offset, data, context) {
	const subStepTime = context.subStepTime;
	const linearDampingFactor = 1 / (1 + subStepTime * data.linearDamping);
	const angularDampingFactor = 1 / (1 + subStepTime * data.angularDamping);
	const weight = data.mass * data.gravityScale;
	let velocityX = subStepTime * bodies[offset + 9] * (data.forceX + weight * context.gravityX) + linearDampingFactor * bodies[offset];
	let velocityY = subStepTime * bodies[offset + 10] * (data.forceY + weight * context.gravityY) + linearDampingFactor * bodies[offset + 1];
	let velocityZ = subStepTime * bodies[offset + 11] * (data.forceZ + weight * context.gravityZ) + linearDampingFactor * bodies[offset + 2];
	const inertia = offset + BODY_INVERSE_INERTIA;
	let angularX = subStepTime * (bodies[inertia] * data.torqueX + bodies[inertia + 3] * data.torqueY + bodies[inertia + 4] * data.torqueZ) + angularDampingFactor * bodies[offset + 3];
	let angularY = subStepTime * (bodies[inertia + 3] * data.torqueX + bodies[inertia + 1] * data.torqueY + bodies[inertia + 5] * data.torqueZ) + angularDampingFactor * bodies[offset + 4];
	let angularZ = subStepTime * (bodies[inertia + 4] * data.torqueX + bodies[inertia + 5] * data.torqueY + bodies[inertia + 2] * data.torqueZ) + angularDampingFactor * bodies[offset + 5];
	const speedSquared = velocityX * velocityX + velocityY * velocityY + velocityZ * velocityZ;
	if (speedSquared > context.maximumLinearSpeed * context.maximumLinearSpeed) {
		const ratio = context.maximumLinearSpeed / System.Math.sqrt(speedSquared);
		velocityX = velocityX * ratio;
		velocityY = velocityY * ratio;
		velocityZ = velocityZ * ratio;
	}
	const angularSquared = angularX * angularX + angularY * angularY + angularZ * angularZ;
	if (angularSquared > context.maximumAngularSpeed * context.maximumAngularSpeed) {
		const ratio = context.maximumAngularSpeed / System.Math.sqrt(angularSquared);
		angularX = angularX * ratio;
		angularY = angularY * ratio;
		angularZ = angularZ * ratio;
	}
	bodies[offset] = velocityX;
	bodies[offset + 1] = velocityY;
	bodies[offset + 2] = velocityZ;
	bodies[offset + 3] = angularX;
	bodies[offset + 4] = angularY;
	bodies[offset + 5] = angularZ;
}

//==============================================================================
// 몸 하나의 자리 적분. (옮긴 거리와 걸음 회전)
// - 관성이 축마다 다른 몸은 하위 걸음 가운데의 각속도로 돌리고, 각운동량이 그대로 남게 새 각속도를 구한다. (자이로 힘)
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } offset
 * @param { BodyData3D } data
 * @param { number } subStepTime
 * @param { number } maximumAngularSpeed
 * @param { Float64Array } matrix 셈 자리. (아홉 칸)
 */
export function integrateBodyPosition(bodies, offset, data, subStepTime, maximumAngularSpeed, matrix) {
	bodies[offset + 6] += subStepTime * bodies[offset];
	bodies[offset + 7] += subStepTime * bodies[offset + 1];
	bodies[offset + 8] += subStepTime * bodies[offset + 2];
	let angularX = bodies[offset + 3];
	let angularY = bodies[offset + 4];
	let angularZ = bodies[offset + 5];
	const angularSquared = angularX * angularX + angularY * angularY + angularZ * angularZ;
	if (angularSquared > maximumAngularSpeed * maximumAngularSpeed) {
		// 가는 몸이 세게 맞으면 한 하위 걸음에 몇 바퀴를 돌 만큼 빨라진다. 돌릴 수 있는 만큼으로 줄인다.
		const ratio = maximumAngularSpeed / System.Math.sqrt(angularSquared);
		angularX = angularX * ratio;
		angularY = angularY * ratio;
		angularZ = angularZ * ratio;
		bodies[offset + 3] = angularX;
		bodies[offset + 4] = angularY;
		bodies[offset + 5] = angularZ;
	}
	if (!data.isGyroscopic || (data.motionLocks & MotionLock3D.rotation) !== 0) {
		rotateSolverBody(bodies, offset, subStepTime * angularX, subStepTime * angularY, subStepTime * angularZ);
		return;
	}
	const inertia = data.localInertia;
	const inverse = data.localInverseInertia;
	writeSolverRotation(bodies, offset, data, matrix);
	const localX = matrix[0] * angularX + matrix[3] * angularY + matrix[6] * angularZ;
	const localY = matrix[1] * angularX + matrix[4] * angularY + matrix[7] * angularZ;
	const localZ = matrix[2] * angularX + matrix[5] * angularY + matrix[8] * angularZ;
	const momentumX = inertia[0] * localX + inertia[3] * localY + inertia[4] * localZ;
	const momentumY = inertia[3] * localX + inertia[1] * localY + inertia[5] * localZ;
	const momentumZ = inertia[4] * localX + inertia[5] * localY + inertia[2] * localZ;
	const torqueX = momentumY * localZ - momentumZ * localY;
	const torqueY = momentumZ * localX - momentumX * localZ;
	const torqueZ = momentumX * localY - momentumY * localX;
	const half = 0.5 * subStepTime;
	const middleX = localX + half * (inverse[0] * torqueX + inverse[3] * torqueY + inverse[4] * torqueZ);
	const middleY = localY + half * (inverse[3] * torqueX + inverse[1] * torqueY + inverse[5] * torqueZ);
	const middleZ = localZ + half * (inverse[4] * torqueX + inverse[5] * torqueY + inverse[2] * torqueZ);
	const worldMomentumX = matrix[0] * momentumX + matrix[1] * momentumY + matrix[2] * momentumZ;
	const worldMomentumY = matrix[3] * momentumX + matrix[4] * momentumY + matrix[5] * momentumZ;
	const worldMomentumZ = matrix[6] * momentumX + matrix[7] * momentumY + matrix[8] * momentumZ;
	rotateSolverBody(
		bodies, offset,
		subStepTime * (matrix[0] * middleX + matrix[1] * middleY + matrix[2] * middleZ),
		subStepTime * (matrix[3] * middleX + matrix[4] * middleY + matrix[5] * middleZ),
		subStepTime * (matrix[6] * middleX + matrix[7] * middleY + matrix[8] * middleZ)
	);
	writeSolverRotation(bodies, offset, data, matrix);
	const newMomentumX = matrix[0] * worldMomentumX + matrix[3] * worldMomentumY + matrix[6] * worldMomentumZ;
	const newMomentumY = matrix[1] * worldMomentumX + matrix[4] * worldMomentumY + matrix[7] * worldMomentumZ;
	const newMomentumZ = matrix[2] * worldMomentumX + matrix[5] * worldMomentumY + matrix[8] * worldMomentumZ;
	const newX = inverse[0] * newMomentumX + inverse[3] * newMomentumY + inverse[4] * newMomentumZ;
	const newY = inverse[3] * newMomentumX + inverse[1] * newMomentumY + inverse[5] * newMomentumZ;
	const newZ = inverse[4] * newMomentumX + inverse[5] * newMomentumY + inverse[2] * newMomentumZ;
	bodies[offset + 3] = matrix[0] * newX + matrix[1] * newY + matrix[2] * newZ;
	bodies[offset + 4] = matrix[3] * newX + matrix[4] * newY + matrix[5] * newZ;
	bodies[offset + 5] = matrix[6] * newX + matrix[7] * newY + matrix[8] * newZ;
}

//==============================================================================
// 풀이 몸의 지금 월드 회전 행렬 쓰기. (걸음 회전 x 걸음 처음 돌림)
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } offset
 * @param { BodyData3D } data
 * @param { Float64Array } target
 */
function writeSolverRotation(bodies, offset, data, target) {
	const x = bodies[offset + BODY_ROTATION];
	const y = bodies[offset + BODY_ROTATION + 1];
	const z = bodies[offset + BODY_ROTATION + 2];
	const w = bodies[offset + BODY_ROTATION + 3];
	writeRotationMatrix(
		w * data.rotationX + x * data.rotationW + y * data.rotationZ - z * data.rotationY,
		w * data.rotationY - x * data.rotationZ + y * data.rotationW + z * data.rotationX,
		w * data.rotationZ + x * data.rotationY - y * data.rotationX + z * data.rotationW,
		w * data.rotationW - x * data.rotationX - y * data.rotationY - z * data.rotationZ,
		target, 0
	);
}

//==============================================================================
// 풀이 몸의 걸음 회전을 회전 벡터만큼 돌리기. (사인과 코사인은 급수, 반각이 작아 끝자리까지 맞는다)
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } offset
 * @param { number } vectorX
 * @param { number } vectorY
 * @param { number } vectorZ
 */
function rotateSolverBody(bodies, offset, vectorX, vectorY, vectorZ) {
	const square = 0.25 * (vectorX * vectorX + vectorY * vectorY + vectorZ * vectorZ);
	const sineRatio = 0.5 * (1 + square * (-1 / 6 + square * (1 / 120 + square * (-1 / 5040 + square * (1 / 362880)))));
	const cosine = 1 + square * (-0.5 + square * (1 / 24 + square * (-1 / 720 + square * (1 / 40320 + square * (-1 / 3628800)))));
	const deltaX = sineRatio * vectorX;
	const deltaY = sineRatio * vectorY;
	const deltaZ = sineRatio * vectorZ;
	const base = offset + BODY_ROTATION;
	const x = bodies[base];
	const y = bodies[base + 1];
	const z = bodies[base + 2];
	const w = bodies[base + 3];
	const newX = cosine * x + deltaX * w + deltaY * z - deltaZ * y;
	const newY = cosine * y - deltaX * z + deltaY * w + deltaZ * x;
	const newZ = cosine * z + deltaX * y - deltaY * x + deltaZ * w;
	const newW = cosine * w - deltaX * x - deltaY * y - deltaZ * z;
	const scale = 1 / System.Math.sqrt(newX * newX + newY * newY + newZ * newZ + newW * newW);
	bodies[base] = newX * scale;
	bodies[base + 1] = newY * scale;
	bodies[base + 2] = newZ * scale;
	bodies[base + 3] = newW * scale;
	writeRotationMatrix(newX * scale, newY * scale, newZ * scale, newW * scale, bodies, offset + BODY_MATRIX);
}

//==============================================================================
// 매니폴드 풀이 준비. (접점의 팔, 유효 질량, 마찰 바탕, 웜 스타트 충격)
//==============================================================================
/**
 * @param { Float64Array } constraints
 * @param { number } base 이 매니폴드의 첫 칸.
 * @param { Manifold3D } manifold
 * @param { number } friction
 * @param { number } restitution
 * @param { number } rollingResistance 구름 저항의 길이. (계수 x 반지름, 0 이면 없음)
 * @param { Softness } softness
 * @param { BodyData3D } bodyA
 * @param { BodyData3D } bodyB
 * @param { Float64Array } bodies
 * @param { number } offsetA
 * @param { number } offsetB
 */
export function prepareManifold(constraints, base, manifold, friction, restitution, rollingResistance, softness, bodyA, bodyB, bodies, offsetA, offsetB) {
	const normalX = manifold.normalX;
	const normalY = manifold.normalY;
	const normalZ = manifold.normalZ;
	constraints[base + MANIFOLD_FRICTION] = friction;
	constraints[base + MANIFOLD_RESTITUTION] = restitution;
	constraints[base + MANIFOLD_BIAS_RATE] = softness.biasRate;
	constraints[base + MANIFOLD_MASS_SCALE] = softness.massScale;
	constraints[base + MANIFOLD_IMPULSE_SCALE] = softness.impulseScale;
	constraints[base + MANIFOLD_NORMAL] = normalX;
	constraints[base + MANIFOLD_NORMAL + 1] = normalY;
	constraints[base + MANIFOLD_NORMAL + 2] = normalZ;
	// 접선 둘.
	const isUpright = System.Math.abs(normalY) > 0.7;
	let tangent1X = isUpright ? 0 : normalZ;
	let tangent1Y = isUpright ? -normalZ : 0;
	let tangent1Z = isUpright ? normalY : -normalX;
	const tangentLength = System.Math.sqrt(tangent1X * tangent1X + tangent1Y * tangent1Y + tangent1Z * tangent1Z);
	tangent1X = tangent1X / tangentLength;
	tangent1Y = tangent1Y / tangentLength;
	tangent1Z = tangent1Z / tangentLength;
	const tangent2X = normalY * tangent1Z - normalZ * tangent1Y;
	const tangent2Y = normalZ * tangent1X - normalX * tangent1Z;
	const tangent2Z = normalX * tangent1Y - normalY * tangent1X;
	constraints[base + MANIFOLD_TANGENT1] = tangent1X;
	constraints[base + MANIFOLD_TANGENT1 + 1] = tangent1Y;
	constraints[base + MANIFOLD_TANGENT1 + 2] = tangent1Z;
	constraints[base + MANIFOLD_TANGENT2] = tangent2X;
	constraints[base + MANIFOLD_TANGENT2 + 1] = tangent2Y;
	constraints[base + MANIFOLD_TANGENT2 + 2] = tangent2Z;

	const massAX = bodies[offsetA + 9];
	const massAY = bodies[offsetA + 10];
	const massAZ = bodies[offsetA + 11];
	const massBX = bodies[offsetB + 9];
	const massBY = bodies[offsetB + 10];
	const massBZ = bodies[offsetB + 11];
	const linearMass = (massAX + massBX) * normalX * normalX + (massAY + massBY) * normalY * normalY + (massAZ + massBZ) * normalZ * normalZ;
	const inertiaA = offsetA + BODY_INVERSE_INERTIA;
	const inertiaB = offsetB + BODY_INVERSE_INERTIA;
	const velocityX = bodies[offsetB] - bodies[offsetA];
	const velocityY = bodies[offsetB + 1] - bodies[offsetA + 1];
	const velocityZ = bodies[offsetB + 2] - bodies[offsetA + 2];
	const linearVelocity = normalX * velocityX + normalY * velocityY + normalZ * velocityZ;
	let middleX = 0;
	let middleY = 0;
	let middleZ = 0;
	for (let index = 0; index < manifold.pointCount; ++index) {
		const point = base + MANIFOLD_POINTS + index * POINT_STRIDE;
		const pointX = manifold.points[index * 3];
		const pointY = manifold.points[index * 3 + 1];
		const pointZ = manifold.points[index * 3 + 2];
		middleX += pointX;
		middleY += pointY;
		middleZ += pointZ;
		const anchorAX = pointX - bodyA.centerX;
		const anchorAY = pointY - bodyA.centerY;
		const anchorAZ = pointZ - bodyA.centerZ;
		const anchorBX = pointX - bodyB.centerX;
		const anchorBY = pointY - bodyB.centerY;
		const anchorBZ = pointZ - bodyB.centerZ;
		const crossAX = anchorAY * normalZ - anchorAZ * normalY;
		const crossAY = anchorAZ * normalX - anchorAX * normalZ;
		const crossAZ = anchorAX * normalY - anchorAY * normalX;
		const crossBX = anchorBY * normalZ - anchorBZ * normalY;
		const crossBY = anchorBZ * normalX - anchorBX * normalZ;
		const crossBZ = anchorBX * normalY - anchorBY * normalX;
		const angularAX = bodies[inertiaA] * crossAX + bodies[inertiaA + 3] * crossAY + bodies[inertiaA + 4] * crossAZ;
		const angularAY = bodies[inertiaA + 3] * crossAX + bodies[inertiaA + 1] * crossAY + bodies[inertiaA + 5] * crossAZ;
		const angularAZ = bodies[inertiaA + 4] * crossAX + bodies[inertiaA + 5] * crossAY + bodies[inertiaA + 2] * crossAZ;
		const angularBX = bodies[inertiaB] * crossBX + bodies[inertiaB + 3] * crossBY + bodies[inertiaB + 4] * crossBZ;
		const angularBY = bodies[inertiaB + 3] * crossBX + bodies[inertiaB + 1] * crossBY + bodies[inertiaB + 5] * crossBZ;
		const angularBZ = bodies[inertiaB + 4] * crossBX + bodies[inertiaB + 5] * crossBY + bodies[inertiaB + 2] * crossBZ;
		constraints[point + POINT_ANCHOR_A] = anchorAX;
		constraints[point + POINT_ANCHOR_A + 1] = anchorAY;
		constraints[point + POINT_ANCHOR_A + 2] = anchorAZ;
		constraints[point + POINT_ANCHOR_B] = anchorBX;
		constraints[point + POINT_ANCHOR_B + 1] = anchorBY;
		constraints[point + POINT_ANCHOR_B + 2] = anchorBZ;
		constraints[point + POINT_CROSS_A] = crossAX;
		constraints[point + POINT_CROSS_A + 1] = crossAY;
		constraints[point + POINT_CROSS_A + 2] = crossAZ;
		constraints[point + POINT_CROSS_B] = crossBX;
		constraints[point + POINT_CROSS_B + 1] = crossBY;
		constraints[point + POINT_CROSS_B + 2] = crossBZ;
		constraints[point + POINT_ANGULAR_A] = angularAX;
		constraints[point + POINT_ANGULAR_A + 1] = angularAY;
		constraints[point + POINT_ANGULAR_A + 2] = angularAZ;
		constraints[point + POINT_ANGULAR_B] = angularBX;
		constraints[point + POINT_ANGULAR_B + 1] = angularBY;
		constraints[point + POINT_ANGULAR_B + 2] = angularBZ;
		constraints[point + POINT_SEPARATION] = manifold.separations[index] - ((anchorBX - anchorAX) * normalX + (anchorBY - anchorAY) * normalY + (anchorBZ - anchorAZ) * normalZ);
		const inverseMass = linearMass + (crossAX * angularAX + crossAY * angularAY + crossAZ * angularAZ) + (crossBX * angularBX + crossBY * angularBY + crossBZ * angularBZ);
		constraints[point + POINT_MASS] = inverseMass > 0 ? 1 / inverseMass : 0;
		constraints[point + POINT_IMPULSE] = manifold.normalImpulses[index];
		constraints[point + POINT_MAXIMUM_IMPULSE] = 0;
		constraints[point + POINT_VELOCITY] = linearVelocity
			+ (crossBX * bodies[offsetB + 3] + crossBY * bodies[offsetB + 4] + crossBZ * bodies[offsetB + 5])
			- (crossAX * bodies[offsetA + 3] + crossAY * bodies[offsetA + 4] + crossAZ * bodies[offsetA + 5]);
	}

	// 마찰은 접점들의 가운데에서.
	const scale = 1 / manifold.pointCount;
	middleX = middleX * scale;
	middleY = middleY * scale;
	middleZ = middleZ * scale;
	for (let index = 0; index < manifold.pointCount; ++index) {
		const offsetX = manifold.points[index * 3] - middleX;
		const offsetY = manifold.points[index * 3 + 1] - middleY;
		const offsetZ = manifold.points[index * 3 + 2] - middleZ;
		constraints[base + MANIFOLD_POINTS + index * POINT_STRIDE + POINT_LEVER] = System.Math.sqrt(offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ);
	}
	const anchorAX = middleX - bodyA.centerX;
	const anchorAY = middleY - bodyA.centerY;
	const anchorAZ = middleZ - bodyA.centerZ;
	const anchorBX = middleX - bodyB.centerX;
	const anchorBY = middleY - bodyB.centerY;
	const anchorBZ = middleZ - bodyB.centerZ;
	constraints[base + MANIFOLD_ANCHOR_A] = anchorAX;
	constraints[base + MANIFOLD_ANCHOR_A + 1] = anchorAY;
	constraints[base + MANIFOLD_ANCHOR_A + 2] = anchorAZ;
	constraints[base + MANIFOLD_ANCHOR_B] = anchorBX;
	constraints[base + MANIFOLD_ANCHOR_B + 1] = anchorBY;
	constraints[base + MANIFOLD_ANCHOR_B + 2] = anchorBZ;
	const mass11 = computeTangentMass(bodies, offsetA, anchorAX, anchorAY, anchorAZ, tangent1X, tangent1Y, tangent1Z, tangent1X, tangent1Y, tangent1Z) + computeTangentMass(bodies, offsetB, anchorBX, anchorBY, anchorBZ, tangent1X, tangent1Y, tangent1Z, tangent1X, tangent1Y, tangent1Z);
	const mass22 = computeTangentMass(bodies, offsetA, anchorAX, anchorAY, anchorAZ, tangent2X, tangent2Y, tangent2Z, tangent2X, tangent2Y, tangent2Z) + computeTangentMass(bodies, offsetB, anchorBX, anchorBY, anchorBZ, tangent2X, tangent2Y, tangent2Z, tangent2X, tangent2Y, tangent2Z);
	const mass12 = computeTangentMass(bodies, offsetA, anchorAX, anchorAY, anchorAZ, tangent1X, tangent1Y, tangent1Z, tangent2X, tangent2Y, tangent2Z) + computeTangentMass(bodies, offsetB, anchorBX, anchorBY, anchorBZ, tangent1X, tangent1Y, tangent1Z, tangent2X, tangent2Y, tangent2Z);
	const determinant = mass11 * mass22 - mass12 * mass12;
	const inverseDeterminant = determinant > 0 ? 1 / determinant : 0;
	constraints[base + MANIFOLD_TANGENT_MASS] = mass22 * inverseDeterminant;
	constraints[base + MANIFOLD_TANGENT_MASS + 1] = mass11 * inverseDeterminant;
	constraints[base + MANIFOLD_TANGENT_MASS + 2] = -mass12 * inverseDeterminant;
	const twistInverseMass = computeAxisInertia(bodies, inertiaA, normalX, normalY, normalZ) + computeAxisInertia(bodies, inertiaB, normalX, normalY, normalZ);
	constraints[base + MANIFOLD_TWIST_MASS] = twistInverseMass > 0 && manifold.pointCount > 1 ? 1 / twistInverseMass : 0;
	constraints[base + MANIFOLD_TANGENT_IMPULSE] = manifold.frictionX * tangent1X + manifold.frictionY * tangent1Y + manifold.frictionZ * tangent1Z;
	constraints[base + MANIFOLD_TANGENT_IMPULSE + 1] = manifold.frictionX * tangent2X + manifold.frictionY * tangent2Y + manifold.frictionZ * tangent2Z;
	constraints[base + MANIFOLD_TWIST_IMPULSE] = manifold.pointCount > 1 ? manifold.twistImpulse : 0;
	constraints[base + MANIFOLD_ROLLING_RESISTANCE] = rollingResistance;
	constraints[base + MANIFOLD_ROLLING_IMPULSE] = rollingResistance > 0 ? manifold.rollingX : 0;
	constraints[base + MANIFOLD_ROLLING_IMPULSE + 1] = rollingResistance > 0 ? manifold.rollingY : 0;
	constraints[base + MANIFOLD_ROLLING_IMPULSE + 2] = rollingResistance > 0 ? manifold.rollingZ : 0;
}

//==============================================================================
// 몸 하나가 두 방향 사이에 더하는 역질량. (첫 방향으로 준 충격이 둘째 방향에 내는 속도)
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } offset
 * @param { number } anchorX
 * @param { number } anchorY
 * @param { number } anchorZ
 * @param { number } firstX
 * @param { number } firstY
 * @param { number } firstZ
 * @param { number } secondX
 * @param { number } secondY
 * @param { number } secondZ
 * @returns { number }
 */
export function computeTangentMass(bodies, offset, anchorX, anchorY, anchorZ, firstX, firstY, firstZ, secondX, secondY, secondZ) {
	const cross1X = anchorY * firstZ - anchorZ * firstY;
	const cross1Y = anchorZ * firstX - anchorX * firstZ;
	const cross1Z = anchorX * firstY - anchorY * firstX;
	const cross2X = anchorY * secondZ - anchorZ * secondY;
	const cross2Y = anchorZ * secondX - anchorX * secondZ;
	const cross2Z = anchorX * secondY - anchorY * secondX;
	const inertia = offset + BODY_INVERSE_INERTIA;
	const angularX = bodies[inertia] * cross1X + bodies[inertia + 3] * cross1Y + bodies[inertia + 4] * cross1Z;
	const angularY = bodies[inertia + 3] * cross1X + bodies[inertia + 1] * cross1Y + bodies[inertia + 5] * cross1Z;
	const angularZ = bodies[inertia + 4] * cross1X + bodies[inertia + 5] * cross1Y + bodies[inertia + 2] * cross1Z;
	return bodies[offset + 9] * firstX * secondX + bodies[offset + 10] * firstY * secondY + bodies[offset + 11] * firstZ * secondZ + (cross2X * angularX + cross2Y * angularY + cross2Z * angularZ);
}

//==============================================================================
// 축에 대한 역관성.
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } inertia 역관성의 첫 칸.
 * @param { number } axisX
 * @param { number } axisY
 * @param { number } axisZ
 * @returns { number }
 */
export function computeAxisInertia(bodies, inertia, axisX, axisY, axisZ) {
	const angularX = bodies[inertia] * axisX + bodies[inertia + 3] * axisY + bodies[inertia + 4] * axisZ;
	const angularY = bodies[inertia + 3] * axisX + bodies[inertia + 1] * axisY + bodies[inertia + 5] * axisZ;
	const angularZ = bodies[inertia + 4] * axisX + bodies[inertia + 5] * axisY + bodies[inertia + 2] * axisZ;
	return axisX * angularX + axisY * angularY + axisZ * angularZ;
}

//==============================================================================
// 몸에 충격 주기. (sign 이 -1 이면 거꾸로, 팔은 질량 중심에서)
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } offset
 * @param { number } sign
 * @param { number } impulseX
 * @param { number } impulseY
 * @param { number } impulseZ
 * @param { number } angularX 각 충격.
 * @param { number } angularY
 * @param { number } angularZ
 */
export function applySolverImpulse(bodies, offset, sign, impulseX, impulseY, impulseZ, angularX, angularY, angularZ) {
	const inertia = offset + BODY_INVERSE_INERTIA;
	bodies[offset] += sign * bodies[offset + 9] * impulseX;
	bodies[offset + 1] += sign * bodies[offset + 10] * impulseY;
	bodies[offset + 2] += sign * bodies[offset + 11] * impulseZ;
	bodies[offset + 3] += sign * (bodies[inertia] * angularX + bodies[inertia + 3] * angularY + bodies[inertia + 4] * angularZ);
	bodies[offset + 4] += sign * (bodies[inertia + 3] * angularX + bodies[inertia + 1] * angularY + bodies[inertia + 5] * angularZ);
	bodies[offset + 5] += sign * (bodies[inertia + 4] * angularX + bodies[inertia + 5] * angularY + bodies[inertia + 2] * angularZ);
}

//==============================================================================
// 매니폴드 웜 스타트. (앞 걸음의 충격을 먼저 준다)
//==============================================================================
/**
 * @param { Float64Array } constraints
 * @param { number } base
 * @param { number } pointCount
 * @param { Float64Array } bodies
 * @param { number } offsetA
 * @param { number } offsetB
 */
export function warmStartManifold(constraints, base, pointCount, bodies, offsetA, offsetB) {
	const normalX = constraints[base + MANIFOLD_NORMAL];
	const normalY = constraints[base + MANIFOLD_NORMAL + 1];
	const normalZ = constraints[base + MANIFOLD_NORMAL + 2];
	const tangentImpulse1 = constraints[base + MANIFOLD_TANGENT_IMPULSE];
	const tangentImpulse2 = constraints[base + MANIFOLD_TANGENT_IMPULSE + 1];
	const frictionX = tangentImpulse1 * constraints[base + MANIFOLD_TANGENT1] + tangentImpulse2 * constraints[base + MANIFOLD_TANGENT2];
	const frictionY = tangentImpulse1 * constraints[base + MANIFOLD_TANGENT1 + 1] + tangentImpulse2 * constraints[base + MANIFOLD_TANGENT2 + 1];
	const frictionZ = tangentImpulse1 * constraints[base + MANIFOLD_TANGENT1 + 2] + tangentImpulse2 * constraints[base + MANIFOLD_TANGENT2 + 2];
	const twistImpulse = constraints[base + MANIFOLD_TWIST_IMPULSE];
	let impulse = 0;
	// 각 충격은 팔 x 충격을 모아 한 번에 준다.
	let crossAX = 0;
	let crossAY = 0;
	let crossAZ = 0;
	let crossBX = 0;
	let crossBY = 0;
	let crossBZ = 0;
	for (let index = 0; index < pointCount; ++index) {
		const point = base + MANIFOLD_POINTS + index * POINT_STRIDE;
		const normalImpulse = constraints[point + POINT_IMPULSE];
		impulse += normalImpulse;
		crossAX += normalImpulse * constraints[point + POINT_CROSS_A];
		crossAY += normalImpulse * constraints[point + POINT_CROSS_A + 1];
		crossAZ += normalImpulse * constraints[point + POINT_CROSS_A + 2];
		crossBX += normalImpulse * constraints[point + POINT_CROSS_B];
		crossBY += normalImpulse * constraints[point + POINT_CROSS_B + 1];
		crossBZ += normalImpulse * constraints[point + POINT_CROSS_B + 2];
	}
	const anchorAX = constraints[base + MANIFOLD_ANCHOR_A];
	const anchorAY = constraints[base + MANIFOLD_ANCHOR_A + 1];
	const anchorAZ = constraints[base + MANIFOLD_ANCHOR_A + 2];
	const anchorBX = constraints[base + MANIFOLD_ANCHOR_B];
	const anchorBY = constraints[base + MANIFOLD_ANCHOR_B + 1];
	const anchorBZ = constraints[base + MANIFOLD_ANCHOR_B + 2];
	const totalX = impulse * normalX + frictionX;
	const totalY = impulse * normalY + frictionY;
	const totalZ = impulse * normalZ + frictionZ;
	applySolverImpulse(
		bodies, offsetA, -1, totalX, totalY, totalZ,
		crossAX + (anchorAY * frictionZ - anchorAZ * frictionY) + twistImpulse * normalX,
		crossAY + (anchorAZ * frictionX - anchorAX * frictionZ) + twistImpulse * normalY,
		crossAZ + (anchorAX * frictionY - anchorAY * frictionX) + twistImpulse * normalZ
	);
	applySolverImpulse(
		bodies, offsetB, 1, totalX, totalY, totalZ,
		crossBX + (anchorBY * frictionZ - anchorBZ * frictionY) + twistImpulse * normalX,
		crossBY + (anchorBZ * frictionX - anchorBX * frictionZ) + twistImpulse * normalY,
		crossBZ + (anchorBX * frictionY - anchorBY * frictionX) + twistImpulse * normalZ
	);
	if (constraints[base + MANIFOLD_ROLLING_RESISTANCE] > 0) {
		applySolverAngularImpulse(bodies, offsetA, offsetB, constraints[base + MANIFOLD_ROLLING_IMPULSE], constraints[base + MANIFOLD_ROLLING_IMPULSE + 1], constraints[base + MANIFOLD_ROLLING_IMPULSE + 2]);
	}
}

//==============================================================================
// 두 몸에 각 충격만 주기. (A 에는 거꾸로)
//==============================================================================
/**
 * @param { Float64Array } bodies
 * @param { number } offsetA
 * @param { number } offsetB
 * @param { number } angularX 각 충격.
 * @param { number } angularY
 * @param { number } angularZ
 */
function applySolverAngularImpulse(bodies, offsetA, offsetB, angularX, angularY, angularZ) {
	const inertiaA = offsetA + BODY_INVERSE_INERTIA;
	const inertiaB = offsetB + BODY_INVERSE_INERTIA;
	bodies[offsetA + 3] -= bodies[inertiaA] * angularX + bodies[inertiaA + 3] * angularY + bodies[inertiaA + 4] * angularZ;
	bodies[offsetA + 4] -= bodies[inertiaA + 3] * angularX + bodies[inertiaA + 1] * angularY + bodies[inertiaA + 5] * angularZ;
	bodies[offsetA + 5] -= bodies[inertiaA + 4] * angularX + bodies[inertiaA + 5] * angularY + bodies[inertiaA + 2] * angularZ;
	bodies[offsetB + 3] += bodies[inertiaB] * angularX + bodies[inertiaB + 3] * angularY + bodies[inertiaB + 4] * angularZ;
	bodies[offsetB + 4] += bodies[inertiaB + 3] * angularX + bodies[inertiaB + 1] * angularY + bodies[inertiaB + 5] * angularZ;
	bodies[offsetB + 5] += bodies[inertiaB + 4] * angularX + bodies[inertiaB + 5] * angularY + bodies[inertiaB + 2] * angularZ;
}

//==============================================================================
// 구름 저항 풀기. (두 몸의 각속도 차이를 없애되 각 충격의 크기를 저항 x 누르는 충격으로 자른다)
// - 밀어내기를 푼 뒤에 푼다. (먼저 풀면 겹침을 밀어내는 몫까지 누르는 충격으로 세어 저항이 속력에 따라 커진다)
// - 각속도 차이를 없애는 각 충격은 두 역관성의 합을 거꾸로 푼 것이다. 회전축을 잠가 거꾸로 풀 수 없으면 도는 방향의 유효 관성으로 푼다.
//==============================================================================
/**
 * @param { Float64Array } constraints
 * @param { number } base
 * @param { number } pointCount
 * @param { Float64Array } bodies
 * @param { number } offsetA
 * @param { number } offsetB
 */
function solveRollingResistance(constraints, base, pointCount, bodies, offsetA, offsetB) {
	let totalImpulse = 0;
	for (let index = 0; index < pointCount; ++index) {
		totalImpulse += constraints[base + MANIFOLD_POINTS + index * POINT_STRIDE + POINT_IMPULSE];
	}
	const inertiaA = offsetA + BODY_INVERSE_INERTIA;
	const inertiaB = offsetB + BODY_INVERSE_INERTIA;
	const inverseXX = bodies[inertiaA] + bodies[inertiaB];
	const inverseYY = bodies[inertiaA + 1] + bodies[inertiaB + 1];
	const inverseZZ = bodies[inertiaA + 2] + bodies[inertiaB + 2];
	const inverseXY = bodies[inertiaA + 3] + bodies[inertiaB + 3];
	const inverseXZ = bodies[inertiaA + 4] + bodies[inertiaB + 4];
	const inverseYZ = bodies[inertiaA + 5] + bodies[inertiaB + 5];
	const velocityX = bodies[offsetB + 3] - bodies[offsetA + 3];
	const velocityY = bodies[offsetB + 4] - bodies[offsetA + 4];
	const velocityZ = bodies[offsetB + 5] - bodies[offsetA + 5];
	const cofactorXX = inverseYY * inverseZZ - inverseYZ * inverseYZ;
	const cofactorXY = inverseXZ * inverseYZ - inverseXY * inverseZZ;
	const cofactorXZ = inverseXY * inverseYZ - inverseXZ * inverseYY;
	const determinant = inverseXX * cofactorXX + inverseXY * cofactorXY + inverseXZ * cofactorXZ;
	let stopX = 0;
	let stopY = 0;
	let stopZ = 0;
	if (determinant > 0) {
		const cofactorYY = inverseXX * inverseZZ - inverseXZ * inverseXZ;
		const cofactorYZ = inverseXY * inverseXZ - inverseXX * inverseYZ;
		const cofactorZZ = inverseXX * inverseYY - inverseXY * inverseXY;
		const inverseDeterminant = 1 / determinant;
		stopX = inverseDeterminant * (cofactorXX * velocityX + cofactorXY * velocityY + cofactorXZ * velocityZ);
		stopY = inverseDeterminant * (cofactorXY * velocityX + cofactorYY * velocityY + cofactorYZ * velocityZ);
		stopZ = inverseDeterminant * (cofactorXZ * velocityX + cofactorYZ * velocityY + cofactorZZ * velocityZ);
	}
	else {
		const changeX = inverseXX * velocityX + inverseXY * velocityY + inverseXZ * velocityZ;
		const changeY = inverseXY * velocityX + inverseYY * velocityY + inverseYZ * velocityZ;
		const changeZ = inverseXZ * velocityX + inverseYZ * velocityY + inverseZZ * velocityZ;
		const denominator = velocityX * changeX + velocityY * changeY + velocityZ * changeZ;
		const scale = denominator > 0 ? (velocityX * velocityX + velocityY * velocityY + velocityZ * velocityZ) / denominator : 0;
		stopX = scale * velocityX;
		stopY = scale * velocityY;
		stopZ = scale * velocityZ;
	}
	const oldX = constraints[base + MANIFOLD_ROLLING_IMPULSE];
	const oldY = constraints[base + MANIFOLD_ROLLING_IMPULSE + 1];
	const oldZ = constraints[base + MANIFOLD_ROLLING_IMPULSE + 2];
	let newX = oldX - stopX;
	let newY = oldY - stopY;
	let newZ = oldZ - stopZ;
	const maximumImpulse = constraints[base + MANIFOLD_ROLLING_RESISTANCE] * totalImpulse;
	const lengthSquared = newX * newX + newY * newY + newZ * newZ;
	if (lengthSquared > maximumImpulse * maximumImpulse) {
		const ratio = maximumImpulse / System.Math.sqrt(lengthSquared);
		newX = newX * ratio;
		newY = newY * ratio;
		newZ = newZ * ratio;
	}
	constraints[base + MANIFOLD_ROLLING_IMPULSE] = newX;
	constraints[base + MANIFOLD_ROLLING_IMPULSE + 1] = newY;
	constraints[base + MANIFOLD_ROLLING_IMPULSE + 2] = newZ;
	applySolverAngularImpulse(bodies, offsetA, offsetB, newX - oldX, newY - oldY, newZ - oldZ);
}

//==============================================================================
// 매니폴드 풀기. (useBias 면 겹침을 부드럽게 밀어내고, 아니면 속도만 맞춘다(이완))
//==============================================================================
/**
 * @param { Float64Array } constraints
 * @param { number } base
 * @param { number } pointCount
 * @param { Float64Array } bodies
 * @param { number } offsetA
 * @param { number } offsetB
 * @param { number } inverseSubStepTime
 * @param { number } maximumBiasVelocity
 * @param { boolean } useBias
 */
export function solveManifold(constraints, base, pointCount, bodies, offsetA, offsetB, inverseSubStepTime, maximumBiasVelocity, useBias) {
	const normalX = constraints[base + MANIFOLD_NORMAL];
	const normalY = constraints[base + MANIFOLD_NORMAL + 1];
	const normalZ = constraints[base + MANIFOLD_NORMAL + 2];
	const massAX = bodies[offsetA + 9];
	const massAY = bodies[offsetA + 10];
	const massAZ = bodies[offsetA + 11];
	const massBX = bodies[offsetB + 9];
	const massBY = bodies[offsetB + 10];
	const massBZ = bodies[offsetB + 11];
	let velocityAX = bodies[offsetA];
	let velocityAY = bodies[offsetA + 1];
	let velocityAZ = bodies[offsetA + 2];
	let angularAX = bodies[offsetA + 3];
	let angularAY = bodies[offsetA + 4];
	let angularAZ = bodies[offsetA + 5];
	let velocityBX = bodies[offsetB];
	let velocityBY = bodies[offsetB + 1];
	let velocityBZ = bodies[offsetB + 2];
	let angularBX = bodies[offsetB + 3];
	let angularBY = bodies[offsetB + 4];
	let angularBZ = bodies[offsetB + 5];

	// 마찰의 한도는 지금까지 모은 밀어내는 충격으로. (마찰을 먼저 풀고 밀어내기를 뒤에 풀어야 겹치지 않는 쪽이 더 정확하다)
	let totalImpulse = 0;
	let totalTwist = 0;
	for (let index = 0; index < pointCount; ++index) {
		const point = base + MANIFOLD_POINTS + index * POINT_STRIDE;
		totalImpulse += constraints[point + POINT_IMPULSE];
		totalTwist += constraints[point + POINT_IMPULSE] * constraints[point + POINT_LEVER];
	}
	const friction = constraints[base + MANIFOLD_FRICTION];
	const inertiaA = offsetA + BODY_INVERSE_INERTIA;
	const inertiaB = offsetB + BODY_INVERSE_INERTIA;

	// 비틀림 마찰.
	const twistMass = constraints[base + MANIFOLD_TWIST_MASS];
	if (twistMass > 0) {
		const twistVelocity = (angularBX - angularAX) * normalX + (angularBY - angularAY) * normalY + (angularBZ - angularAZ) * normalZ;
		const maximumTwist = friction * totalTwist;
		const oldImpulse = constraints[base + MANIFOLD_TWIST_IMPULSE];
		let newImpulse = oldImpulse - twistMass * twistVelocity;
		if (newImpulse > maximumTwist) {
			newImpulse = maximumTwist;
		}
		else if (newImpulse < -maximumTwist) {
			newImpulse = -maximumTwist;
		}
		constraints[base + MANIFOLD_TWIST_IMPULSE] = newImpulse;
		const impulse = newImpulse - oldImpulse;
		const twistX = impulse * normalX;
		const twistY = impulse * normalY;
		const twistZ = impulse * normalZ;
		angularAX -= bodies[inertiaA] * twistX + bodies[inertiaA + 3] * twistY + bodies[inertiaA + 4] * twistZ;
		angularAY -= bodies[inertiaA + 3] * twistX + bodies[inertiaA + 1] * twistY + bodies[inertiaA + 5] * twistZ;
		angularAZ -= bodies[inertiaA + 4] * twistX + bodies[inertiaA + 5] * twistY + bodies[inertiaA + 2] * twistZ;
		angularBX += bodies[inertiaB] * twistX + bodies[inertiaB + 3] * twistY + bodies[inertiaB + 4] * twistZ;
		angularBY += bodies[inertiaB + 3] * twistX + bodies[inertiaB + 1] * twistY + bodies[inertiaB + 5] * twistZ;
		angularBZ += bodies[inertiaB + 4] * twistX + bodies[inertiaB + 5] * twistY + bodies[inertiaB + 2] * twistZ;
	}

	// 미끄럼 마찰.
	const anchorAX = constraints[base + MANIFOLD_ANCHOR_A];
	const anchorAY = constraints[base + MANIFOLD_ANCHOR_A + 1];
	const anchorAZ = constraints[base + MANIFOLD_ANCHOR_A + 2];
	const anchorBX = constraints[base + MANIFOLD_ANCHOR_B];
	const anchorBY = constraints[base + MANIFOLD_ANCHOR_B + 1];
	const anchorBZ = constraints[base + MANIFOLD_ANCHOR_B + 2];
	const tangent1X = constraints[base + MANIFOLD_TANGENT1];
	const tangent1Y = constraints[base + MANIFOLD_TANGENT1 + 1];
	const tangent1Z = constraints[base + MANIFOLD_TANGENT1 + 2];
	const tangent2X = constraints[base + MANIFOLD_TANGENT2];
	const tangent2Y = constraints[base + MANIFOLD_TANGENT2 + 1];
	const tangent2Z = constraints[base + MANIFOLD_TANGENT2 + 2];
	const relativeX = velocityBX + (angularBY * anchorBZ - angularBZ * anchorBY) - velocityAX - (angularAY * anchorAZ - angularAZ * anchorAY);
	const relativeY = velocityBY + (angularBZ * anchorBX - angularBX * anchorBZ) - velocityAY - (angularAZ * anchorAX - angularAX * anchorAZ);
	const relativeZ = velocityBZ + (angularBX * anchorBY - angularBY * anchorBX) - velocityAZ - (angularAX * anchorAY - angularAY * anchorAX);
	const slide1 = relativeX * tangent1X + relativeY * tangent1Y + relativeZ * tangent1Z;
	const slide2 = relativeX * tangent2X + relativeY * tangent2Y + relativeZ * tangent2Z;
	const oldImpulse1 = constraints[base + MANIFOLD_TANGENT_IMPULSE];
	const oldImpulse2 = constraints[base + MANIFOLD_TANGENT_IMPULSE + 1];
	let newImpulse1 = oldImpulse1 - (constraints[base + MANIFOLD_TANGENT_MASS] * slide1 + constraints[base + MANIFOLD_TANGENT_MASS + 2] * slide2);
	let newImpulse2 = oldImpulse2 - (constraints[base + MANIFOLD_TANGENT_MASS + 2] * slide1 + constraints[base + MANIFOLD_TANGENT_MASS + 1] * slide2);
	const maximumFriction = friction * totalImpulse;
	const frictionSquared = newImpulse1 * newImpulse1 + newImpulse2 * newImpulse2;
	if (frictionSquared > maximumFriction * maximumFriction) {
		const ratio = maximumFriction / System.Math.sqrt(frictionSquared);
		newImpulse1 = newImpulse1 * ratio;
		newImpulse2 = newImpulse2 * ratio;
	}
	constraints[base + MANIFOLD_TANGENT_IMPULSE] = newImpulse1;
	constraints[base + MANIFOLD_TANGENT_IMPULSE + 1] = newImpulse2;
	const change1 = newImpulse1 - oldImpulse1;
	const change2 = newImpulse2 - oldImpulse2;
	const impulseX = change1 * tangent1X + change2 * tangent2X;
	const impulseY = change1 * tangent1Y + change2 * tangent2Y;
	const impulseZ = change1 * tangent1Z + change2 * tangent2Z;
	const crossAX = anchorAY * impulseZ - anchorAZ * impulseY;
	const crossAY = anchorAZ * impulseX - anchorAX * impulseZ;
	const crossAZ = anchorAX * impulseY - anchorAY * impulseX;
	const crossBX = anchorBY * impulseZ - anchorBZ * impulseY;
	const crossBY = anchorBZ * impulseX - anchorBX * impulseZ;
	const crossBZ = anchorBX * impulseY - anchorBY * impulseX;
	velocityAX -= massAX * impulseX;
	velocityAY -= massAY * impulseY;
	velocityAZ -= massAZ * impulseZ;
	angularAX -= bodies[inertiaA] * crossAX + bodies[inertiaA + 3] * crossAY + bodies[inertiaA + 4] * crossAZ;
	angularAY -= bodies[inertiaA + 3] * crossAX + bodies[inertiaA + 1] * crossAY + bodies[inertiaA + 5] * crossAZ;
	angularAZ -= bodies[inertiaA + 4] * crossAX + bodies[inertiaA + 5] * crossAY + bodies[inertiaA + 2] * crossAZ;
	velocityBX += massBX * impulseX;
	velocityBY += massBY * impulseY;
	velocityBZ += massBZ * impulseZ;
	angularBX += bodies[inertiaB] * crossBX + bodies[inertiaB + 3] * crossBY + bodies[inertiaB + 4] * crossBZ;
	angularBY += bodies[inertiaB + 3] * crossBX + bodies[inertiaB + 1] * crossBY + bodies[inertiaB + 5] * crossBZ;
	angularBZ += bodies[inertiaB + 4] * crossBX + bodies[inertiaB + 5] * crossBY + bodies[inertiaB + 2] * crossBZ;

	// 걸음 회전을 거꾸로 돌린 법선. (돌아간 팔의 법선 몫을 팔마다 곱 셋으로 셈한다)
	const matrixA = offsetA + BODY_MATRIX;
	const matrixB = offsetB + BODY_MATRIX;
	const normalAX = bodies[matrixA] * normalX + bodies[matrixA + 3] * normalY + bodies[matrixA + 6] * normalZ;
	const normalAY = bodies[matrixA + 1] * normalX + bodies[matrixA + 4] * normalY + bodies[matrixA + 7] * normalZ;
	const normalAZ = bodies[matrixA + 2] * normalX + bodies[matrixA + 5] * normalY + bodies[matrixA + 8] * normalZ;
	const normalBX = bodies[matrixB] * normalX + bodies[matrixB + 3] * normalY + bodies[matrixB + 6] * normalZ;
	const normalBY = bodies[matrixB + 1] * normalX + bodies[matrixB + 4] * normalY + bodies[matrixB + 7] * normalZ;
	const normalBZ = bodies[matrixB + 2] * normalX + bodies[matrixB + 5] * normalY + bodies[matrixB + 8] * normalZ;
	const deltaDistance = (bodies[offsetB + 6] - bodies[offsetA + 6]) * normalX + (bodies[offsetB + 7] - bodies[offsetA + 7]) * normalY + (bodies[offsetB + 8] - bodies[offsetA + 8]) * normalZ;
	const biasRate = constraints[base + MANIFOLD_BIAS_RATE];

	// 밀어내기.
	for (let index = 0; index < pointCount; ++index) {
		const point = base + MANIFOLD_POINTS + index * POINT_STRIDE;
		const separation = deltaDistance
			+ (normalBX * constraints[point + POINT_ANCHOR_B] + normalBY * constraints[point + POINT_ANCHOR_B + 1] + normalBZ * constraints[point + POINT_ANCHOR_B + 2])
			- (normalAX * constraints[point + POINT_ANCHOR_A] + normalAY * constraints[point + POINT_ANCHOR_A + 1] + normalAZ * constraints[point + POINT_ANCHOR_A + 2])
			+ constraints[point + POINT_SEPARATION];
		let velocityBias = 0;
		let massScale = 1;
		let impulseScale = 0;
		if (separation > 0) {
			// 앞질러 보기. (닿기 전이면 닿을 만큼만 다가가게 한다)
			velocityBias = separation * inverseSubStepTime;
		}
		else if (useBias) {
			velocityBias = biasRate * separation;
			if (velocityBias < -maximumBiasVelocity) {
				velocityBias = -maximumBiasVelocity;
			}
			massScale = constraints[base + MANIFOLD_MASS_SCALE];
			impulseScale = constraints[base + MANIFOLD_IMPULSE_SCALE];
		}
		const normalVelocity = (velocityBX - velocityAX) * normalX + (velocityBY - velocityAY) * normalY + (velocityBZ - velocityAZ) * normalZ
			+ (angularBX * constraints[point + POINT_CROSS_B] + angularBY * constraints[point + POINT_CROSS_B + 1] + angularBZ * constraints[point + POINT_CROSS_B + 2])
			- (angularAX * constraints[point + POINT_CROSS_A] + angularAY * constraints[point + POINT_CROSS_A + 1] + angularAZ * constraints[point + POINT_CROSS_A + 2]);
		const oldImpulse = constraints[point + POINT_IMPULSE];
		let newImpulse = oldImpulse - constraints[point + POINT_MASS] * massScale * (normalVelocity + velocityBias) - impulseScale * oldImpulse;
		if (!(newImpulse > 0)) {
			newImpulse = 0;
		}
		const impulse = newImpulse - oldImpulse;
		constraints[point + POINT_IMPULSE] = newImpulse;
		if (newImpulse > constraints[point + POINT_MAXIMUM_IMPULSE]) {
			constraints[point + POINT_MAXIMUM_IMPULSE] = newImpulse;
		}
		velocityAX -= massAX * impulse * normalX;
		velocityAY -= massAY * impulse * normalY;
		velocityAZ -= massAZ * impulse * normalZ;
		angularAX -= impulse * constraints[point + POINT_ANGULAR_A];
		angularAY -= impulse * constraints[point + POINT_ANGULAR_A + 1];
		angularAZ -= impulse * constraints[point + POINT_ANGULAR_A + 2];
		velocityBX += massBX * impulse * normalX;
		velocityBY += massBY * impulse * normalY;
		velocityBZ += massBZ * impulse * normalZ;
		angularBX += impulse * constraints[point + POINT_ANGULAR_B];
		angularBY += impulse * constraints[point + POINT_ANGULAR_B + 1];
		angularBZ += impulse * constraints[point + POINT_ANGULAR_B + 2];
	}
	bodies[offsetA] = velocityAX;
	bodies[offsetA + 1] = velocityAY;
	bodies[offsetA + 2] = velocityAZ;
	bodies[offsetA + 3] = angularAX;
	bodies[offsetA + 4] = angularAY;
	bodies[offsetA + 5] = angularAZ;
	bodies[offsetB] = velocityBX;
	bodies[offsetB + 1] = velocityBY;
	bodies[offsetB + 2] = velocityBZ;
	bodies[offsetB + 3] = angularBX;
	bodies[offsetB + 4] = angularBY;
	bodies[offsetB + 5] = angularBZ;
	if (constraints[base + MANIFOLD_ROLLING_RESISTANCE] > 0) {
		solveRollingResistance(constraints, base, pointCount, bodies, offsetA, offsetB);
	}
}

//==============================================================================
// 반발. (하위 걸음이 끝난 뒤 한 번, 처음 다가오던 속력이 문턱보다 크고 실제로 밀어낸 점만)
//==============================================================================
/**
 * @param { Float64Array } constraints
 * @param { number } base
 * @param { number } pointCount
 * @param { Float64Array } bodies
 * @param { number } offsetA
 * @param { number } offsetB
 * @param { number } threshold
 */
export function applyManifoldRestitution(constraints, base, pointCount, bodies, offsetA, offsetB, threshold) {
	const restitution = constraints[base + MANIFOLD_RESTITUTION];
	if (restitution === 0) {
		return;
	}
	const normalX = constraints[base + MANIFOLD_NORMAL];
	const normalY = constraints[base + MANIFOLD_NORMAL + 1];
	const normalZ = constraints[base + MANIFOLD_NORMAL + 2];
	for (let index = 0; index < pointCount; ++index) {
		const point = base + MANIFOLD_POINTS + index * POINT_STRIDE;
		if (constraints[point + POINT_VELOCITY] > -threshold || constraints[point + POINT_MAXIMUM_IMPULSE] === 0) {
			continue;
		}
		const normalVelocity = (bodies[offsetB] - bodies[offsetA]) * normalX + (bodies[offsetB + 1] - bodies[offsetA + 1]) * normalY + (bodies[offsetB + 2] - bodies[offsetA + 2]) * normalZ
			+ (bodies[offsetB + 3] * constraints[point + POINT_CROSS_B] + bodies[offsetB + 4] * constraints[point + POINT_CROSS_B + 1] + bodies[offsetB + 5] * constraints[point + POINT_CROSS_B + 2])
			- (bodies[offsetA + 3] * constraints[point + POINT_CROSS_A] + bodies[offsetA + 4] * constraints[point + POINT_CROSS_A + 1] + bodies[offsetA + 5] * constraints[point + POINT_CROSS_A + 2]);
		const oldImpulse = constraints[point + POINT_IMPULSE];
		let newImpulse = oldImpulse - constraints[point + POINT_MASS] * (normalVelocity + restitution * constraints[point + POINT_VELOCITY]);
		if (!(newImpulse > 0)) {
			newImpulse = 0;
		}
		const impulse = newImpulse - oldImpulse;
		constraints[point + POINT_IMPULSE] = newImpulse;
		if (newImpulse > constraints[point + POINT_MAXIMUM_IMPULSE]) {
			constraints[point + POINT_MAXIMUM_IMPULSE] = newImpulse;
		}
		bodies[offsetA] -= bodies[offsetA + 9] * impulse * normalX;
		bodies[offsetA + 1] -= bodies[offsetA + 10] * impulse * normalY;
		bodies[offsetA + 2] -= bodies[offsetA + 11] * impulse * normalZ;
		bodies[offsetA + 3] -= impulse * constraints[point + POINT_ANGULAR_A];
		bodies[offsetA + 4] -= impulse * constraints[point + POINT_ANGULAR_A + 1];
		bodies[offsetA + 5] -= impulse * constraints[point + POINT_ANGULAR_A + 2];
		bodies[offsetB] += bodies[offsetB + 9] * impulse * normalX;
		bodies[offsetB + 1] += bodies[offsetB + 10] * impulse * normalY;
		bodies[offsetB + 2] += bodies[offsetB + 11] * impulse * normalZ;
		bodies[offsetB + 3] += impulse * constraints[point + POINT_ANGULAR_B];
		bodies[offsetB + 4] += impulse * constraints[point + POINT_ANGULAR_B + 1];
		bodies[offsetB + 5] += impulse * constraints[point + POINT_ANGULAR_B + 2];
	}
}

//==============================================================================
// 푼 충격을 매니폴드에 되적기. (다음 걸음의 웜 스타트와 맞은 세기 사건)
//==============================================================================
/**
 * @param { Float64Array } constraints
 * @param { number } base
 * @param { Manifold3D } manifold
 */
export function storeManifoldImpulses(constraints, base, manifold) {
	const tangentImpulse1 = constraints[base + MANIFOLD_TANGENT_IMPULSE];
	const tangentImpulse2 = constraints[base + MANIFOLD_TANGENT_IMPULSE + 1];
	manifold.frictionX = tangentImpulse1 * constraints[base + MANIFOLD_TANGENT1] + tangentImpulse2 * constraints[base + MANIFOLD_TANGENT2];
	manifold.frictionY = tangentImpulse1 * constraints[base + MANIFOLD_TANGENT1 + 1] + tangentImpulse2 * constraints[base + MANIFOLD_TANGENT2 + 1];
	manifold.frictionZ = tangentImpulse1 * constraints[base + MANIFOLD_TANGENT1 + 2] + tangentImpulse2 * constraints[base + MANIFOLD_TANGENT2 + 2];
	manifold.twistImpulse = constraints[base + MANIFOLD_TWIST_IMPULSE];
	manifold.rollingX = constraints[base + MANIFOLD_ROLLING_IMPULSE];
	manifold.rollingY = constraints[base + MANIFOLD_ROLLING_IMPULSE + 1];
	manifold.rollingZ = constraints[base + MANIFOLD_ROLLING_IMPULSE + 2];
	manifold.approachSpeed = 0;
	manifold.hitImpulse = 0;
	for (let index = 0; index < manifold.pointCount; ++index) {
		const point = base + MANIFOLD_POINTS + index * POINT_STRIDE;
		manifold.normalImpulses[index] = constraints[point + POINT_IMPULSE];
		if (constraints[point + POINT_MAXIMUM_IMPULSE] > 0) {
			manifold.hitImpulse += constraints[point + POINT_MAXIMUM_IMPULSE];
			manifold.approachSpeed = System.Math.max(manifold.approachSpeed, -constraints[point + POINT_VELOCITY]);
		}
	}
}
