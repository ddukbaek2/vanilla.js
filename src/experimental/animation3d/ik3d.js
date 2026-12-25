//==============================================================================
// 3D 역운동학. (자세를 셈한 뒤 끝 관절이 목표에 닿게 관절 회전을 고친다: 두 뼈, 보기, 사슬)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 목표와 방향은 모두 모델 공간이다. 월드 자리는 모델 행렬의 역으로 바꿔 넣는다. (Matrix4.createInverse(modelMatrix).transformPoint)
// - 관절의 회전만 고친다. 뼈 길이는 그대로다. 부모의 크기가 축마다 다르면 정확히 닿지 않을 수 있다.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { POSE3D_JOINT_VALUE_COUNT } from "./skeleton3d.js";
import { Pose3D } from "./pose3d.js";
import { POSE_MATH_EPSILON, multiplyQuaternion, lerpQuaternion, slerpQuaternion, rotateVector, rotateVectorInverse, normalizeVector, writePerpendicularVector, writeRotationBetween } from "./posemath3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 돌지 않는 쿼터니언.
const IDENTITY_ROTATION = new System.Float64Array([0, 0, 0, 1]);

// 모델 공간의 위 방향.
const UP_DIRECTION = new System.Float64Array([0, 1, 0]);

// 두 방향의 외적이 이보다 짧으면 나란하다고 본다.
const PARALLEL_TOLERANCE = 1e-6;


//==============================================================================
// 전역 변수 목록.
//==============================================================================
// 셈에 잠깐 쓰는 칸. (다시 쓴다, 벡터는 세 칸씩, 쿼터니언은 네 칸씩)
const VECTORS = new System.Float64Array(36);
const ROTATIONS = new System.Float64Array(16);


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 두 관절 사이의 방향 적기. (길이를 돌려준다)
//==============================================================================
function writeJointDirection(out, outOffset, modelValues, fromJointIndex, toJointIndex) {
	const fromOffset = fromJointIndex * POSE3D_JOINT_VALUE_COUNT;
	const toOffset = toJointIndex * POSE3D_JOINT_VALUE_COUNT;
	out[outOffset] = modelValues[toOffset] - modelValues[fromOffset];
	out[outOffset + 1] = modelValues[toOffset + 1] - modelValues[fromOffset + 1];
	out[outOffset + 2] = modelValues[toOffset + 2] - modelValues[fromOffset + 2];
	return normalizeVector(out, outOffset);
}

//==============================================================================
// 축에 수직인 몫을 정규화해 적기. (길이를 돌려준다)
//==============================================================================
function writePerpendicularPart(out, outOffset, vector, vectorOffset, axis, axisOffset) {
	const x = vector[vectorOffset];
	const y = vector[vectorOffset + 1];
	const z = vector[vectorOffset + 2];
	const along = x * axis[axisOffset] + y * axis[axisOffset + 1] + z * axis[axisOffset + 2];
	out[outOffset] = x - axis[axisOffset] * along;
	out[outOffset + 1] = y - axis[axisOffset + 1] * along;
	out[outOffset + 2] = z - axis[axisOffset + 2] * along;
	return normalizeVector(out, outOffset);
}

//==============================================================================
// 외적 적기. (결과 칸은 입력과 겹치지 않는다)
//==============================================================================
function writeCross(out, outOffset, left, leftOffset, right, rightOffset) {
	out[outOffset] = left[leftOffset + 1] * right[rightOffset + 2] - left[leftOffset + 2] * right[rightOffset + 1];
	out[outOffset + 1] = left[leftOffset + 2] * right[rightOffset] - left[leftOffset] * right[rightOffset + 2];
	out[outOffset + 2] = left[leftOffset] * right[rightOffset + 1] - left[leftOffset + 1] * right[rightOffset];
}

//==============================================================================
// 모델 공간 돌림을 관절의 지금 돌림에 덧걸기. (관절의 모델 공간 값은 맞다고 본다)
//==============================================================================
function rotateJoint(pose, jointIndex, rotations, rotationOffset) {
	multiplyQuaternion(ROTATIONS, 12, rotations, rotationOffset, pose.getModelValues(), jointIndex * POSE3D_JOINT_VALUE_COUNT + 3);
	pose.writeModelRotation(jointIndex, ROTATIONS, 12);
}


//==============================================================================
// 두 뼈 IK. (어깨, 팔꿈치, 손이나 엉덩이, 무릎, 발)
// - 안쪽 각을 코사인 법칙으로 맞추고, 첫 관절을 목표 쪽으로 돌린 뒤, 극 방향으로 비튼다. 뼈의 비틀림은 애니메이션 것을 지킨다.
// - 닿지 않으면 곧게 뻗어 목표를 가리키고, 너무 가까우면 다 접는다.
// - 끝 관절의 모델 공간 돌림은 그대로 두거나(발바닥이 눕지 않는다) 목표 돌림으로 맞춘다.
// - 첫 관절과 가운데, 가운데와 끝 사이에 비틀림 뼈가 더 있어도 된다. (고치는 것은 셋뿐이다)
//==============================================================================
/**
 * @example <caption>손을 목표에 두고 팔꿈치는 아래로</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const createJoint = (name, parentIndex, x) => ({ name: name, parentIndex: parentIndex, translation: Vector3.create(x, 0, 0), rotation: Quaternion.identity(), scale: Vector3.one() });
 * const skeleton = new Experimental.Skeleton3D([createJoint("shoulder", null, 0), createJoint("elbow", 0, 0.3), createJoint("hand", 1, 0.25)]);
 * const armIk = new Experimental.TwoBoneIk3D(skeleton, 0, 1, 2);
 * armIk.setTargetPosition(Vector3.create(0.3, 0.1, 0.2));
 * armIk.setPoleDirection(Vector3.create(0, -1, 0));
 * const pose = new Experimental.Pose3D(skeleton);
 * const isReached = armIk.solve(pose);
 * const handPosition = pose.getModelPosition(2);
 * console.log(isReached, handPosition.x.toFixed(3), handPosition.y.toFixed(3), handPosition.z.toFixed(3), pose.getModelPosition(1).y < 0);
 */
export class TwoBoneIk3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #rootJointIndex;
	/** @private @type { number } */ #middleJointIndex;
	/** @private @type { number } */ #tipJointIndex;
	/** @private @type { boolean } */ #isValid; // 세 관절이 차례로 자손인지.
	/** @private @type { number } */ #weight;
	/** @private @type { Float64Array } */ #targetPosition;
	/** @private @type { Float64Array | null } */ #targetRotation;
	/** @private @type { Float64Array | null } */ #poleDirection;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Skeleton3D } skeleton 뼈대.
	 * @param { number } rootJointIndex 첫 관절. (어깨, 엉덩이)
	 * @param { number } middleJointIndex 가운데 관절. (팔꿈치, 무릎, 첫 관절의 자손)
	 * @param { number } tipJointIndex 끝 관절. (손, 발, 가운데 관절의 자손. 자손이 아니면 solve 가 아무것도 하지 않는다)
	 */
	constructor(skeleton, rootJointIndex, middleJointIndex, tipJointIndex) {
		super();
		this.#rootJointIndex = rootJointIndex;
		this.#middleJointIndex = middleJointIndex;
		this.#tipJointIndex = tipJointIndex;
		this.#isValid = rootJointIndex !== middleJointIndex && middleJointIndex !== tipJointIndex && skeleton.isAncestor(rootJointIndex, middleJointIndex) && skeleton.isAncestor(middleJointIndex, tipJointIndex);
		this.#weight = 1;
		this.#targetPosition = new System.Float64Array(3);
		this.#targetRotation = null;
		this.#poleDirection = null;
	}

	//==============================================================================
	// 무게 설정.
	//==============================================================================
	/**
	 * @param { number } weight 무게. (0 이면 애니메이션 그대로, 1 이면 목표까지, 사이면 그만큼만 간다, 0 ~ 1 로 자른다, 기본 1)
	 */
	setWeight(weight) {
		this.#weight = System.Math.min(System.Math.max(weight, 0), 1);
	}

	//==============================================================================
	// 무게 반환.
	//==============================================================================
	/**
	 * @returns { number } 무게.
	 */
	getWeight() {
		return this.#weight;
	}

	//==============================================================================
	// 목표 자리 설정.
	//==============================================================================
	/**
	 * @param { Vector3 } position 끝 관절이 갈 자리. (모델 공간)
	 */
	setTargetPosition(position) {
		this.#targetPosition[0] = position.x;
		this.#targetPosition[1] = position.y;
		this.#targetPosition[2] = position.z;
	}

	//==============================================================================
	// 목표 돌림 설정.
	//==============================================================================
	/**
	 * @param { Quaternion | null } rotation 끝 관절의 모델 공간 돌림. (null 이면 애니메이션의 모델 공간 돌림을 지킨다, 기본 null)
	 */
	setTargetRotation(rotation) {
		this.#targetRotation = rotation !== null ? new System.Float64Array([rotation.x, rotation.y, rotation.z, rotation.w]) : null;
	}

	//==============================================================================
	// 극 방향 설정.
	//==============================================================================
	/**
	 * @param { Vector3 | null } direction 가운데 관절이 튀어나갈 방향. (모델 공간, 무릎은 앞, 팔꿈치는 뒤나 아래. null 이면 애니메이션이 굽은 쪽을 지킨다, 기본 null)
	 */
	setPoleDirection(direction) {
		this.#poleDirection = direction !== null ? new System.Float64Array([direction.x, direction.y, direction.z]) : null;
	}

	//==============================================================================
	// 풀기.
	//==============================================================================
	/**
	 * @param { Pose3D } pose 고칠 자세. (세 관절의 회전만 바뀐다)
	 * @returns { boolean } 목표가 닿는 거리 안이면 참. (무게가 0 이거나 관절이 맞지 않으면 거짓이고 자세는 그대로)
	 */
	solve(pose) {
		const weight = this.#weight;
		if (!this.#isValid || !(weight > 0)) {
			return false;
		}
		const rootJointIndex = this.#rootJointIndex;
		const middleJointIndex = this.#middleJointIndex;
		const tipJointIndex = this.#tipJointIndex;
		pose.updateModelTransformPath(tipJointIndex);
		const modelValues = pose.getModelValues();
		const rootOffset = rootJointIndex * POSE3D_JOINT_VALUE_COUNT;
		const tipOffset = tipJointIndex * POSE3D_JOINT_VALUE_COUNT;

		// 윗뼈(0)와 아랫뼈(3)의 방향과 길이.
		const upperLength = writeJointDirection(VECTORS, 0, modelValues, rootJointIndex, middleJointIndex);
		const lowerLength = writeJointDirection(VECTORS, 3, modelValues, middleJointIndex, tipJointIndex);
		if (upperLength < POSE_MATH_EPSILON || lowerLength < POSE_MATH_EPSILON) {
			return false;
		}
		for (let componentIndex = 0; componentIndex < 4; ++componentIndex) {
			ROTATIONS[componentIndex] = modelValues[tipOffset + 3 + componentIndex];
		}

		// 첫 관절에서 목표로 가는 방향(6)과 거리.
		for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
			const tipValue = modelValues[tipOffset + componentIndex];
			VECTORS[6 + componentIndex] = tipValue + (this.#targetPosition[componentIndex] - tipValue) * weight - modelValues[rootOffset + componentIndex];
		}
		const targetDistance = normalizeVector(VECTORS, 6);
		const reachDistance = System.Math.min(System.Math.max(targetDistance, System.Math.abs(upperLength - lowerLength)), upperLength + lowerLength);

		// 1. 안쪽 각. (굽은 평면에서 아랫뼈가 갈 방향을 코사인 법칙으로)
		writeCross(VECTORS, 9, VECTORS, 0, VECTORS, 3);
		if (normalizeVector(VECTORS, 9) < PARALLEL_TOLERANCE) {
			// 곧게 펴져 있으면 가운데가 극 방향으로 튀어나오게 아랫뼈를 반대쪽으로 접는다.
			let sideLength = 0;
			if (this.#poleDirection !== null) {
				sideLength = writePerpendicularPart(VECTORS, 12, this.#poleDirection, 0, VECTORS, 0);
			}
			if (sideLength < POSE_MATH_EPSILON) {
				writePerpendicularVector(VECTORS, 12, VECTORS[0], VECTORS[1], VECTORS[2]);
			}
			VECTORS[12] = -VECTORS[12];
			VECTORS[13] = -VECTORS[13];
			VECTORS[14] = -VECTORS[14];
			writeCross(VECTORS, 9, VECTORS, 0, VECTORS, 12);
		}
		else {
			writeCross(VECTORS, 12, VECTORS, 9, VECTORS, 0);
		}
		const bendCosine = System.Math.min(System.Math.max((reachDistance * reachDistance - upperLength * upperLength - lowerLength * lowerLength) / (2 * upperLength * lowerLength), -1), 1);
		const bendSine = System.Math.sqrt(1 - bendCosine * bendCosine);
		for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
			VECTORS[15 + componentIndex] = VECTORS[componentIndex] * bendCosine + VECTORS[12 + componentIndex] * bendSine;
		}
		writeRotationBetween(ROTATIONS, 4, VECTORS, 3, VECTORS, 15, VECTORS, 9);
		rotateJoint(pose, middleJointIndex, ROTATIONS, 4);
		pose.updateModelTransformPath(tipJointIndex);

		// 2. 끝 관절이 목표 쪽을 보게 첫 관절을 돌린다.
		const tipDistance = writeJointDirection(VECTORS, 18, modelValues, rootJointIndex, tipJointIndex);
		if (tipDistance >= POSE_MATH_EPSILON && targetDistance >= POSE_MATH_EPSILON) {
			writeRotationBetween(ROTATIONS, 4, VECTORS, 18, VECTORS, 6, VECTORS, 9);
			rotateJoint(pose, rootJointIndex, ROTATIONS, 4);
			pose.updateModelTransformPath(tipJointIndex);

			// 3. 목표 축 둘레로 비틀어 가운데 관절을 극 방향으로.
			if (this.#poleDirection !== null) {
				writeJointDirection(VECTORS, 21, modelValues, rootJointIndex, middleJointIndex);
				const bendLength = writePerpendicularPart(VECTORS, 24, VECTORS, 21, VECTORS, 6);
				const poleLength = writePerpendicularPart(VECTORS, 27, this.#poleDirection, 0, VECTORS, 6);
				if (bendLength >= PARALLEL_TOLERANCE && poleLength >= POSE_MATH_EPSILON) {
					writeRotationBetween(ROTATIONS, 4, VECTORS, 24, VECTORS, 27, VECTORS, 6);
					lerpQuaternion(ROTATIONS, 4, IDENTITY_ROTATION, 0, ROTATIONS, 4, weight);
					rotateJoint(pose, rootJointIndex, ROTATIONS, 4);
					pose.updateModelTransformPath(tipJointIndex);
				}
			}
		}

		// 4. 끝 관절의 돌림.
		if (this.#targetRotation !== null) {
			slerpQuaternion(ROTATIONS, 0, ROTATIONS, 0, this.#targetRotation, 0, weight);
		}
		pose.writeModelRotation(tipJointIndex, ROTATIONS, 0);
		return targetDistance <= upperLength + lowerLength && targetDistance >= System.Math.abs(upperLength - lowerLength);
	}
}


//==============================================================================
// 보기 IK. (머리와 몸통 여러 관절에 나눠 앞 방향이 목표를 보게)
// - 관절은 몸통 쪽에서 머리 쪽 차례로 주고, 마지막 관절의 앞 방향이 목표를 겨눈다. 앞의 관절은 몫만큼만 돌고 나머지는 뒤가 채운다.
// - 좌우와 위아래로만 돌려 고개가 옆으로 기울지 않는다. (모델 공간의 y 가 위)
// - 한도(setMaximumAngle)는 애니메이션의 앞 방향에서 벗어나는 각이다. 목표가 더 벗어나 있으면 한도까지만 간다.
//==============================================================================
/**
 * @example <caption>척추와 목, 머리가 1 : 1 : 2 로 나눠 옆을 보기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const createJoint = (name, parentIndex) => ({ name: name, parentIndex: parentIndex, translation: Vector3.create(0, 0.3, 0), rotation: Quaternion.identity(), scale: Vector3.one() });
 * const skeleton = new Experimental.Skeleton3D([createJoint("spine", null), createJoint("neck", 0), createJoint("head", 1)]);
 * const lookAt = new Experimental.LookAtIk3D(skeleton, [0, 1, 2], [1, 1, 2]);
 * lookAt.setTargetPosition(Vector3.create(5, 0.9, 5));
 * const pose = new Experimental.Pose3D(skeleton);
 * lookAt.solve(pose);
 * console.log(pose.getModelRotation(0).y.toFixed(3), pose.getModelRotation(1).y.toFixed(3), pose.getModelRotation(2).y.toFixed(3));
 */
export class LookAtIk3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Skeleton3D } */ #skeleton;
	/** @private @type { number[] } */ #jointIndexList;
	/** @private @type { number[] } */ #jointWeightList;
	/** @private @type { boolean } */ #isValid; // 관절이 차례로 자손인지.
	/** @private @type { number } */ #weight;
	/** @private @type { number } */ #maximumAngle;
	/** @private @type { Float64Array } */ #targetPosition;
	/** @private @type { Float64Array } */ #localForward; // 마지막 관절 기준의 앞 방향.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Skeleton3D } skeleton 뼈대.
	 * @param { number[] } jointIndexList 돌릴 관절. (몸통 쪽에서 머리 쪽 차례, 뒤의 것이 앞의 것의 자손. 머리 하나만 주어도 된다)
	 * @param { number[] | null } jointWeightList 관절마다 나눌 몫. (합은 아무래도 좋다, null 이면 똑같이, 기본 null)
	 */
	constructor(skeleton, jointIndexList, jointWeightList = null) {
		super();
		this.#skeleton = skeleton;
		this.#jointIndexList = jointIndexList.slice();
		this.#jointWeightList = jointIndexList.map((jointIndex, position) => {
			const jointWeight = jointWeightList !== null ? jointWeightList[position] : 1;
			return jointWeight > 0 ? jointWeight : 0;
		});
		this.#isValid = jointIndexList.length > 0 && this.#jointWeightList.some((jointWeight) => jointWeight > 0);
		for (let position = 0; position < jointIndexList.length; ++position) {
			const isJoint = jointIndexList[position] >= 0 && jointIndexList[position] < skeleton.getJointCount();
			this.#isValid = this.#isValid && isJoint && (position === 0 || skeleton.isAncestor(jointIndexList[position - 1], jointIndexList[position]));
		}
		this.#weight = 1;
		this.#maximumAngle = System.Math.PI;
		this.#targetPosition = new System.Float64Array(3);
		this.#localForward = new System.Float64Array(3);
		this.setForwardDirection({ x: 0, y: 0, z: 1 });
	}

	//==============================================================================
	// 앞 방향 설정.
	//==============================================================================
	/**
	 * @param { Vector3 } direction 뼈대의 처음 자세에서 마지막 관절이 보는 방향. (모델 공간, 기본 +z)
	 */
	setForwardDirection(direction) {
		if (!this.#isValid) {
			return;
		}
		const bindPose = new Pose3D(this.#skeleton);
		const tipJointIndex = this.#jointIndexList[this.#jointIndexList.length - 1];
		bindPose.updateModelTransformPath(tipJointIndex);
		rotateVectorInverse(this.#localForward, 0, bindPose.getModelValues(), tipJointIndex * POSE3D_JOINT_VALUE_COUNT + 3, direction.x, direction.y, direction.z);
		normalizeVector(this.#localForward, 0);
	}

	//==============================================================================
	// 무게 설정.
	//==============================================================================
	/**
	 * @param { number } weight 무게. (0 이면 애니메이션 그대로, 1 이면 목표를 본다, 0 ~ 1 로 자른다, 기본 1)
	 */
	setWeight(weight) {
		this.#weight = System.Math.min(System.Math.max(weight, 0), 1);
	}

	//==============================================================================
	// 무게 반환.
	//==============================================================================
	/**
	 * @returns { number } 무게.
	 */
	getWeight() {
		return this.#weight;
	}

	//==============================================================================
	// 가장 큰 각 설정.
	//==============================================================================
	/**
	 * @param { number } maximumAngle 애니메이션의 앞 방향에서 벗어날 수 있는 각. (라디안, 0 ~ π 로 자른다, 기본 π 로 한도 없음)
	 */
	setMaximumAngle(maximumAngle) {
		this.#maximumAngle = System.Math.min(System.Math.max(maximumAngle, 0), System.Math.PI);
	}

	//==============================================================================
	// 목표 자리 설정.
	//==============================================================================
	/**
	 * @param { Vector3 } position 볼 자리. (모델 공간)
	 */
	setTargetPosition(position) {
		this.#targetPosition[0] = position.x;
		this.#targetPosition[1] = position.y;
		this.#targetPosition[2] = position.z;
	}

	//==============================================================================
	// 풀기.
	//==============================================================================
	/**
	 * @param { Pose3D } pose 고칠 자세. (준 관절의 회전만 바뀐다)
	 * @returns { boolean } 목표를 정확히 보면 참. (한도에 걸리거나 무게가 1 보다 작거나 풀 수 없으면 거짓)
	 */
	solve(pose) {
		if (!this.#isValid || !(this.#weight > 0)) {
			return false;
		}
		const tipJointIndex = this.#jointIndexList[this.#jointIndexList.length - 1];
		const tipOffset = tipJointIndex * POSE3D_JOINT_VALUE_COUNT;
		const localForward = this.#localForward;
		const modelValues = pose.getModelValues();
		pose.updateModelTransformPath(tipJointIndex);

		// 애니메이션의 앞 방향(0).
		rotateVector(VECTORS, 0, modelValues, tipOffset + 3, localForward[0], localForward[1], localForward[2]);
		let remainingWeight = 0;
		for (const jointWeight of this.#jointWeightList) {
			remainingWeight += jointWeight;
		}
		let isAimed = false;
		for (let position = 0; position < this.#jointIndexList.length; ++position) {
			const jointWeight = this.#jointWeightList[position];
			if (!(jointWeight > 0)) {
				continue;
			}

			// 지금 앞 방향(3)과 마지막 관절에서 목표로 가는 방향(6).
			rotateVector(VECTORS, 3, modelValues, tipOffset + 3, localForward[0], localForward[1], localForward[2]);
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				VECTORS[6 + componentIndex] = this.#targetPosition[componentIndex] - modelValues[tipOffset + componentIndex];
			}
			if (normalizeVector(VECTORS, 6) < POSE_MATH_EPSILON) {
				return false;
			}

			// 한도와 무게만큼만 간 방향.
			const angle = System.Math.acos(System.Math.min(System.Math.max(VECTORS[0] * VECTORS[6] + VECTORS[1] * VECTORS[7] + VECTORS[2] * VECTORS[8], -1), 1));
			const angleRatio = angle > this.#maximumAngle ? this.#maximumAngle / angle : 1;
			const directionRatio = this.#weight * angleRatio;
			isAimed = directionRatio >= 1;
			if (!isAimed) {
				writeRotationBetween(ROTATIONS, 0, VECTORS, 0, VECTORS, 6, UP_DIRECTION, 0);
				slerpQuaternion(ROTATIONS, 0, IDENTITY_ROTATION, 0, ROTATIONS, 0, directionRatio);
				rotateVector(VECTORS, 6, ROTATIONS, 0, VECTORS[0], VECTORS[1], VECTORS[2]);
			}

			// 남은 돌림에서 이 관절의 몫.
			LookAtIk3D.#writeLookRotation(ROTATIONS, 0, VECTORS, 3, VECTORS, 6, jointWeight / remainingWeight);
			remainingWeight -= jointWeight;
			rotateJoint(pose, this.#jointIndexList[position], ROTATIONS, 0);
			pose.updateModelTransformPath(tipJointIndex);
		}
		return isAimed;
	}

	//==============================================================================
	// 한 방향을 다른 방향 쪽으로 몫만큼 옮기는, 옆으로 기울지 않는 돌림 적기. (좌우 각과 위아래 각을 따로 나눈다)
	//==============================================================================
	static #writeLookRotation(out, outOffset, from, fromOffset, to, toOffset, ratio) {
		const fromHorizontal = System.Math.sqrt(from[fromOffset] * from[fromOffset] + from[fromOffset + 2] * from[fromOffset + 2]);
		const toHorizontal = System.Math.sqrt(to[toOffset] * to[toOffset] + to[toOffset + 2] * to[toOffset + 2]);
		let fromYaw = System.Math.atan2(from[fromOffset], from[fromOffset + 2]);
		let toYaw = System.Math.atan2(to[toOffset], to[toOffset + 2]);

		// 똑바로 위나 아래를 보면 좌우가 없으니 다른 쪽의 것을 쓴다.
		if (fromHorizontal < PARALLEL_TOLERANCE) {
			fromYaw = toYaw;
		}
		if (toHorizontal < PARALLEL_TOLERANCE) {
			toYaw = fromYaw;
		}
		let turnYaw = toYaw - fromYaw;
		if (turnYaw > System.Math.PI) {
			turnYaw -= 2 * System.Math.PI;
		}
		else if (turnYaw < -System.Math.PI) {
			turnYaw += 2 * System.Math.PI;
		}

		// 좌우를 되돌리고, 위아래로 돌리고, 새 좌우로 돌린다.
		const halfPitch = (System.Math.atan2(from[fromOffset + 1], fromHorizontal) - System.Math.atan2(to[toOffset + 1], toHorizontal)) * ratio * 0.5;
		const halfFromYaw = -fromYaw * 0.5;
		const halfToYaw = (fromYaw + turnYaw * ratio) * 0.5;
		const yawSine = System.Math.sin(halfFromYaw);
		const yawCosine = System.Math.cos(halfFromYaw);
		const pitchSine = System.Math.sin(halfPitch);
		const pitchCosine = System.Math.cos(halfPitch);
		out[outOffset] = pitchSine * yawCosine;
		out[outOffset + 1] = pitchCosine * yawSine;
		out[outOffset + 2] = pitchSine * yawSine;
		out[outOffset + 3] = pitchCosine * yawCosine;
		ROTATIONS[8] = 0;
		ROTATIONS[9] = System.Math.sin(halfToYaw);
		ROTATIONS[10] = 0;
		ROTATIONS[11] = System.Math.cos(halfToYaw);
		multiplyQuaternion(out, outOffset, ROTATIONS, 8, out, outOffset);
	}
}


//==============================================================================
// 사슬 IK. (FABRIK, 관절이 여럿인 꼬리, 촉수, 척추)
// - 끝에서 뿌리로, 뿌리에서 끝으로 점을 번갈아 당기며 뼈 길이를 지킨다. 목표가 닿지 않으면 곧게 펴 목표를 가리킨다.
// - 관절 한도(setJointLimit)는 들어온 자세에서 벗어나는 각의 원뿔이다. (부모가 돈 만큼은 빼고 센다) 한도가 있으면 다 닿지 못할 수 있다.
// - 곧게 펴진 사슬이 제 줄 위의 가까운 목표를 받으면 굽을 쪽이 없으므로 한쪽으로 조금 굽혀 시작한다.
//==============================================================================
/**
 * @example <caption>관절 넷의 사슬 끝을 목표에 두기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const createJoint = (name, parentIndex) => ({ name: name, parentIndex: parentIndex, translation: Vector3.create(0, 0, parentIndex === null ? 0 : 0.5), rotation: Quaternion.identity(), scale: Vector3.one() });
 * const skeleton = new Experimental.Skeleton3D([createJoint("tail0", null), createJoint("tail1", 0), createJoint("tail2", 1), createJoint("tail3", 2)]);
 * const tailIk = new Experimental.ChainIk3D(skeleton, 0, 3);
 * tailIk.setTargetPosition(Vector3.create(0.6, 0.6, 0.4));
 * const pose = new Experimental.Pose3D(skeleton);
 * const isReached = tailIk.solve(pose);
 * const tipPosition = pose.getModelPosition(3);
 * console.log(isReached, tipPosition.x.toFixed(2), tipPosition.y.toFixed(2), tipPosition.z.toFixed(2));
 */
export class ChainIk3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number[] } */ #jointIndexList; // 뿌리에서 끝까지.
	/** @private @type { number } */ #weight;
	/** @private @type { Float64Array } */ #targetPosition;
	/** @private @type { Float64Array | null } */ #targetRotation;
	/** @private @type { number } */ #iterationCount;
	/** @private @type { number } */ #tolerance; // 사슬 길이에 대한 비율.
	/** @private @type { Float64Array } */ #limitList; // 뼈마다의 한도. (라디안, π 면 없음)
	/** @private @type { boolean } */ #hasLimit;
	/** @private @type { Float64Array } */ #positions; // 관절마다의 점.
	/** @private @type { Float64Array } */ #originalDirections; // 뼈마다 들어온 자세의 방향.
	/** @private @type { Float64Array } */ #lengthList; // 뼈마다의 길이.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Skeleton3D } skeleton 뼈대.
	 * @param { number } rootJointIndex 사슬의 첫 관절.
	 * @param { number } tipJointIndex 사슬의 끝 관절. (첫 관절의 자손, 아니면 solve 가 아무것도 하지 않는다)
	 */
	constructor(skeleton, rootJointIndex, tipJointIndex) {
		super();
		this.#jointIndexList = skeleton.getJointChain(rootJointIndex, tipJointIndex);
		const jointCount = this.#jointIndexList.length;
		this.#weight = 1;
		this.#targetPosition = new System.Float64Array(3);
		this.#targetRotation = null;
		this.#iterationCount = 32;
		this.#tolerance = 1e-4;
		this.#limitList = new System.Float64Array(jointCount);
		this.#limitList.fill(System.Math.PI);
		this.#hasLimit = false;
		this.#positions = new System.Float64Array(jointCount * 3);
		this.#originalDirections = new System.Float64Array(jointCount * 3);
		this.#lengthList = new System.Float64Array(jointCount);
	}

	//==============================================================================
	// 사슬의 관절 목록 반환.
	//==============================================================================
	/**
	 * @returns { number[] } 첫 관절에서 끝 관절까지의 번호. (자손이 아니면 빈 목록)
	 */
	getJointChain() {
		return this.#jointIndexList;
	}

	//==============================================================================
	// 무게 설정.
	//==============================================================================
	/**
	 * @param { number } weight 무게. (0 이면 애니메이션 그대로, 1 이면 목표까지, 0 ~ 1 로 자른다, 기본 1)
	 */
	setWeight(weight) {
		this.#weight = System.Math.min(System.Math.max(weight, 0), 1);
	}

	//==============================================================================
	// 무게 반환.
	//==============================================================================
	/**
	 * @returns { number } 무게.
	 */
	getWeight() {
		return this.#weight;
	}

	//==============================================================================
	// 목표 자리 설정.
	//==============================================================================
	/**
	 * @param { Vector3 } position 끝 관절이 갈 자리. (모델 공간)
	 */
	setTargetPosition(position) {
		this.#targetPosition[0] = position.x;
		this.#targetPosition[1] = position.y;
		this.#targetPosition[2] = position.z;
	}

	//==============================================================================
	// 목표 돌림 설정.
	//==============================================================================
	/**
	 * @param { Quaternion | null } rotation 끝 관절의 모델 공간 돌림. (null 이면 마지막 뼈를 따라간다, 기본 null)
	 */
	setTargetRotation(rotation) {
		this.#targetRotation = rotation !== null ? new System.Float64Array([rotation.x, rotation.y, rotation.z, rotation.w]) : null;
	}

	//==============================================================================
	// 되풀이 설정.
	//==============================================================================
	/**
	 * @param { number } iterationCount 많아야 몇 번 당길지. (기본 32, 닿으면 먼저 멈춘다)
	 * @param { number } tolerance 멈출 거리. (사슬 길이에 대한 비율, 기본 0.0001)
	 */
	setIteration(iterationCount, tolerance = 1e-4) {
		this.#iterationCount = System.Math.max(System.Math.trunc(iterationCount), 1);
		this.#tolerance = System.Math.max(tolerance, 0);
	}

	//==============================================================================
	// 관절 한도 설정.
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호. (사슬에 없거나 끝 관절이면 무시한다)
	 * @param { number } maximumAngle 들어온 자세에서 벗어날 수 있는 각. (라디안, 0 ~ π 로 자른다, π 면 한도 없음, 기본 π)
	 */
	setJointLimit(jointIndex, maximumAngle) {
		const position = this.#jointIndexList.indexOf(jointIndex);
		if (position < 0) {
			return;
		}
		this.#limitList[position] = System.Math.min(System.Math.max(maximumAngle, 0), System.Math.PI);
		this.#hasLimit = this.#limitList.some((limit) => limit < System.Math.PI);
	}

	//==============================================================================
	// 풀기.
	//==============================================================================
	/**
	 * @param { Pose3D } pose 고칠 자세. (사슬 관절의 회전만 바뀐다)
	 * @returns { boolean } 끝 관절이 목표에 닿으면 참. (무게가 0 이거나 사슬이 아니면 거짓이고 자세는 그대로)
	 */
	solve(pose) {
		const jointIndexList = this.#jointIndexList;
		const boneCount = jointIndexList.length - 1;
		if (boneCount < 1 || !(this.#weight > 0)) {
			return false;
		}
		const positions = this.#positions;
		const originalDirections = this.#originalDirections;
		const lengthList = this.#lengthList;
		const modelValues = pose.getModelValues();
		pose.updateModelTransformPath(jointIndexList[boneCount]);
		let totalLength = 0;
		for (let position = 0; position <= boneCount; ++position) {
			const jointOffset = jointIndexList[position] * POSE3D_JOINT_VALUE_COUNT;
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				positions[position * 3 + componentIndex] = modelValues[jointOffset + componentIndex];
			}
			if (position < boneCount) {
				lengthList[position] = writeJointDirection(originalDirections, position * 3, modelValues, jointIndexList[position], jointIndexList[position + 1]);
				totalLength += lengthList[position];
			}
		}
		if (totalLength < POSE_MATH_EPSILON) {
			return false;
		}

		// 뿌리에서 목표(0)로 가는 방향(3)과 거리.
		for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
			const tipValue = positions[boneCount * 3 + componentIndex];
			VECTORS[componentIndex] = tipValue + (this.#targetPosition[componentIndex] - tipValue) * this.#weight;
			VECTORS[3 + componentIndex] = VECTORS[componentIndex] - positions[componentIndex];
		}
		const targetDistance = normalizeVector(VECTORS, 3);
		if (!this.#hasLimit && targetDistance >= totalLength) {
			// 닿지 않으면 곧게.
			for (let position = 0; position < boneCount; ++position) {
				for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
					positions[(position + 1) * 3 + componentIndex] = positions[position * 3 + componentIndex] + VECTORS[3 + componentIndex] * lengthList[position];
				}
			}
		}
		else {
			this.#bendStraightChain(totalLength, targetDistance);
			const stopDistance = this.#tolerance * totalLength;
			for (let iterationIndex = 0; iterationIndex < this.#iterationCount; ++iterationIndex) {
				if (this.#measureTipError() <= stopDistance) {
					break;
				}
				this.#pullBackward();
				this.#pullForward();
			}
		}

		// 뼈마다 새 방향으로 돌린다.
		for (let position = 0; position < boneCount; ++position) {
			const jointIndex = jointIndexList[position];
			pose.updateModelTransform(jointIndex);
			pose.updateModelTransform(jointIndexList[position + 1]);
			if (lengthList[position] < POSE_MATH_EPSILON) {
				continue;
			}
			writeJointDirection(VECTORS, 6, modelValues, jointIndex, jointIndexList[position + 1]);
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				VECTORS[9 + componentIndex] = positions[(position + 1) * 3 + componentIndex] - positions[position * 3 + componentIndex];
			}
			normalizeVector(VECTORS, 9);
			writeRotationBetween(ROTATIONS, 0, VECTORS, 6, VECTORS, 9, null, 0);
			rotateJoint(pose, jointIndex, ROTATIONS, 0);
		}
		const tipJointIndex = jointIndexList[boneCount];
		pose.updateModelTransform(tipJointIndex);
		if (this.#targetRotation !== null) {
			slerpQuaternion(ROTATIONS, 0, modelValues, tipJointIndex * POSE3D_JOINT_VALUE_COUNT + 3, this.#targetRotation, 0, this.#weight);
			pose.writeModelRotation(tipJointIndex, ROTATIONS, 0);
		}
		return this.#measureTipError() <= System.Math.max(this.#tolerance, POSE_MATH_EPSILON) * totalLength;
	}

	//==============================================================================
	// 끝 점과 목표의 거리. (목표는 VECTORS 의 0 자리)
	//==============================================================================
	#measureTipError() {
		const tipOffset = this.#positions.length - 3;
		const differenceX = this.#positions[tipOffset] - VECTORS[0];
		const differenceY = this.#positions[tipOffset + 1] - VECTORS[1];
		const differenceZ = this.#positions[tipOffset + 2] - VECTORS[2];
		return System.Math.sqrt(differenceX * differenceX + differenceY * differenceY + differenceZ * differenceZ);
	}

	//==============================================================================
	// 목표와 한 줄로 곧은 사슬을 조금 굽히기. (굽을 쪽이 없으면 당겨도 줄 위에만 머문다)
	//==============================================================================
	#bendStraightChain(totalLength, targetDistance) {
		const positions = this.#positions;
		const originalDirections = this.#originalDirections;
		const boneCount = this.#jointIndexList.length - 1;
		if (targetDistance >= totalLength) {
			return;
		}
		const axisOffset = targetDistance >= POSE_MATH_EPSILON ? 3 : 6;
		if (axisOffset === 6) {
			VECTORS[6] = originalDirections[0];
			VECTORS[7] = originalDirections[1];
			VECTORS[8] = originalDirections[2];
		}
		for (let position = 0; position < boneCount; ++position) {
			writeCross(VECTORS, 9, originalDirections, position * 3, VECTORS, axisOffset);
			if (normalizeVector(VECTORS, 9) >= PARALLEL_TOLERANCE) {
				return;
			}
		}
		writePerpendicularVector(VECTORS, 9, VECTORS[axisOffset], VECTORS[axisOffset + 1], VECTORS[axisOffset + 2]);
		for (let position = 1; position < boneCount; ++position) {
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				positions[position * 3 + componentIndex] += VECTORS[9 + componentIndex] * totalLength * 0.05;
			}
		}
	}

	//==============================================================================
	// 끝을 목표에 두고 뿌리 쪽으로 당기기.
	//==============================================================================
	#pullBackward() {
		const positions = this.#positions;
		const boneCount = this.#jointIndexList.length - 1;
		for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
			positions[boneCount * 3 + componentIndex] = VECTORS[componentIndex];
		}
		// 뿌리 점은 앞으로 당길 때 제자리로 돌아오므로 움직이지 않는다.
		for (let position = boneCount - 1; position >= 1; --position) {
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				VECTORS[6 + componentIndex] = positions[position * 3 + componentIndex] - positions[(position + 1) * 3 + componentIndex];
			}
			if (normalizeVector(VECTORS, 6) < POSE_MATH_EPSILON) {
				for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
					VECTORS[6 + componentIndex] = -this.#originalDirections[position * 3 + componentIndex];
				}
			}
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				positions[position * 3 + componentIndex] = positions[(position + 1) * 3 + componentIndex] + VECTORS[6 + componentIndex] * this.#lengthList[position];
			}
		}
	}

	//==============================================================================
	// 뿌리에서 끝 쪽으로 당기기. (관절 한도를 여기서 지킨다)
	//==============================================================================
	#pullForward() {
		const positions = this.#positions;
		const originalDirections = this.#originalDirections;
		const boneCount = this.#jointIndexList.length - 1;
		ROTATIONS.set(IDENTITY_ROTATION, 4);
		for (let position = 0; position < boneCount; ++position) {
			const directionOffset = position * 3;
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				VECTORS[6 + componentIndex] = positions[(position + 1) * 3 + componentIndex] - positions[directionOffset + componentIndex];
			}
			if (normalizeVector(VECTORS, 6) < POSE_MATH_EPSILON) {
				for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
					VECTORS[6 + componentIndex] = originalDirections[directionOffset + componentIndex];
				}
			}
			if (this.#hasLimit && this.#lengthList[position] >= POSE_MATH_EPSILON) {
				// 부모가 돈 만큼 돌린 들어온 방향(9)이 원뿔의 축이다.
				rotateVector(VECTORS, 9, ROTATIONS, 4, originalDirections[directionOffset], originalDirections[directionOffset + 1], originalDirections[directionOffset + 2]);
				const limit = this.#limitList[position];
				const limitCosine = System.Math.cos(limit);
				const directionCosine = VECTORS[6] * VECTORS[9] + VECTORS[7] * VECTORS[10] + VECTORS[8] * VECTORS[11];
				if (limit < System.Math.PI && directionCosine < limitCosine) {
					if (writePerpendicularPart(VECTORS, 12, VECTORS, 6, VECTORS, 9) < POSE_MATH_EPSILON) {
						writePerpendicularVector(VECTORS, 12, VECTORS[9], VECTORS[10], VECTORS[11]);
					}
					const limitSine = System.Math.sin(limit);
					for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
						VECTORS[6 + componentIndex] = VECTORS[9 + componentIndex] * limitCosine + VECTORS[12 + componentIndex] * limitSine;
					}
				}
				writeRotationBetween(ROTATIONS, 0, VECTORS, 9, VECTORS, 6, null, 0);
				multiplyQuaternion(ROTATIONS, 4, ROTATIONS, 0, ROTATIONS, 4);
			}
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				positions[(position + 1) * 3 + componentIndex] = positions[directionOffset + componentIndex] + VECTORS[6 + componentIndex] * this.#lengthList[position];
			}
		}
	}
}
