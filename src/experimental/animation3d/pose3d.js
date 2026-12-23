//==============================================================================
// 3D 자세와 뼈 마스크. (관절마다의 이동, 회전, 크기와 모프 가중치, 섞기와 더하기)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 섞기는 이동과 크기는 선형, 회전은 가까운 쪽으로 도는 정규화 선형이다. (유니티, 언리얼의 블렌드 트리와 같은 꼴)
// - 배열을 지을 때 한 번만 할당하고, 섞고 얹고 푸는 동안에는 새로 할당하지 않는다.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { Vector3 } from "../../base/vector3.js";
import { Quaternion } from "../../base/quaternion.js";
import { POSE3D_JOINT_VALUE_COUNT } from "./skeleton3d.js";
import { multiplyQuaternion, multiplyConjugateQuaternion, normalizeQuaternion, lerpQuaternion, rotateVector } from "./posemath3d.js";


//==============================================================================
// 전역 변수 목록.
//==============================================================================
// 셈에 잠깐 쓰는 칸. (다시 쓴다)
const SCRATCH = new System.Float64Array(8);


//==============================================================================
// 뼈 마스크. (관절마다의 몫 0 ~ 1, 층이나 섞기가 닿는 뼈를 고른다)
// - 유니티의 아바타 마스크, 언리얼의 블렌드 마스크 자리다. 몫이 0 인 관절은 섞어도 그대로다.
//==============================================================================
/**
 * @example <caption>상체만 고르기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const createJoint = (name, parentIndex) => ({ name: name, parentIndex: parentIndex, translation: Vector3.create(0, 0.2, 0), rotation: Quaternion.identity(), scale: Vector3.one() });
 * const skeleton = new Experimental.Skeleton3D([createJoint("hips", null), createJoint("leg", 0), createJoint("spine", 0), createJoint("arm", 2)]);
 * const upperBodyMask = new Experimental.PoseMask3D(skeleton);
 * upperBodyMask.setBranchWeight(skeleton.findJointIndex("spine"), 1);
 * console.log(Array.from(upperBodyMask.getWeights()).join(" "));
 */
export class PoseMask3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Skeleton3D } */ #skeleton;
	/** @private @type { Float64Array } */ #weights; // 관절마다의 몫.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Skeleton3D } skeleton 뼈대.
	 * @param { number } defaultWeight 모든 관절의 처음 몫. (0 ~ 1, 기본 0)
	 */
	constructor(skeleton, defaultWeight = 0) {
		super();
		this.#skeleton = skeleton;
		this.#weights = new System.Float64Array(skeleton.getJointCount());
		this.#weights.fill(System.Math.min(System.Math.max(defaultWeight, 0), 1));
	}

	//==============================================================================
	// 관절 하나의 몫 설정.
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호. (없는 번호면 무시한다)
	 * @param { number } weight 몫. (0 ~ 1 로 자른다)
	 */
	setJointWeight(jointIndex, weight) {
		if (jointIndex >= 0 && jointIndex < this.#weights.length) {
			this.#weights[jointIndex] = System.Math.min(System.Math.max(weight, 0), 1);
		}
	}

	//==============================================================================
	// 관절과 그 자손의 몫 설정.
	//==============================================================================
	/**
	 * @param { number } jointIndex 가지의 첫 관절 번호.
	 * @param { number } weight 몫. (0 ~ 1 로 자른다)
	 */
	setBranchWeight(jointIndex, weight) {
		for (let index = 0; index < this.#weights.length; ++index) {
			if (this.#skeleton.isAncestor(jointIndex, index)) {
				this.setJointWeight(index, weight);
			}
		}
	}

	//==============================================================================
	// 관절 하나의 몫 반환.
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @returns { number } 몫. (없는 번호면 0)
	 */
	getJointWeight(jointIndex) {
		const weight = this.#weights[jointIndex];
		return weight !== undefined ? weight : 0;
	}

	//==============================================================================
	// 모든 몫 반환.
	//==============================================================================
	/**
	 * @returns { Float64Array } 관절마다의 몫. (복사본이 아니다)
	 */
	getWeights() {
		return this.#weights;
	}
}


//==============================================================================
// 3D 자세. (뼈대 하나의 관절마다 부모 기준 이동, 회전, 크기)
// - 지으면 뼈대의 처음 자세다. SkinnedModel 에는 applyTo 로 건다.
// - 더하기(additive) 자세는 기준 자세와의 차이다. 이동은 뺀 값, 회전은 기준을 거꾸로 돌린 것에 곱한 값, 크기는 나눈 값이고,
//   차이가 없는 자세(setToAdditiveIdentity)를 얹으면 아무것도 바뀌지 않는다.
// - 모델 공간 자리와 돌림은 getModelPosition, getModelRotation 이 부모를 거슬러 그때 셈한다.
//   부모의 크기가 축마다 다르고 돌아가 있을 때 생기는 기울임(shear)은 담지 않는다.
//==============================================================================
/**
 * @example <caption>두 자세를 반씩 섞고 그 위에 더하기 자세 얹기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const createJoint = (name, parentIndex) => ({ name: name, parentIndex: parentIndex, translation: Vector3.create(0, 1, 0), rotation: Quaternion.identity(), scale: Vector3.one() });
 * const skeleton = new Experimental.Skeleton3D([createJoint("body", null), createJoint("head", 0)]);
 * const standPose = new Experimental.Pose3D(skeleton);
 * const leanPose = new Experimental.Pose3D(skeleton);
 * leanPose.setJointRotation(0, Quaternion.createFromEuler(0, 0, 0.8));
 *
 * const nodPose = new Experimental.Pose3D(skeleton);
 * nodPose.setJointRotation(1, Quaternion.createFromEuler(0.3, 0, 0));
 * nodPose.makeAdditive(standPose);
 *
 * const pose = new Experimental.Pose3D(skeleton);
 * pose.blend(leanPose, 0.5);
 * pose.addAdditive(nodPose, 1);
 * const headPosition = pose.getModelPosition(1);
 * console.log(headPosition.x.toFixed(3), headPosition.y.toFixed(3), pose.getJointRotation(1).x.toFixed(3));
 */
export class Pose3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Skeleton3D } */ #skeleton;
	/** @private @type { Float64Array } */ #values; // 관절마다 열 칸. (부모 기준)
	/** @private @type { Float64Array } */ #modelValues; // 관절마다 열 칸. (모델 공간, updateModelTransform 이 채운다)
	/** @private @type { Float64Array } */ #morphWeights; // 모프 가중치.
	/** @private @type { Uint8Array } */ #isMorphDrivenList; // 모프 자리마다 클립이 움직였는지. (움직인 자리만 모델에 건다)
	/** @private @type { number } */ #accumulatedWeight; // 쌓은 무게의 합.

	//==============================================================================
	// 생성. (처음 자세)
	//==============================================================================
	/**
	 * @constructor
	 * @param { Skeleton3D } skeleton 뼈대.
	 */
	constructor(skeleton) {
		super();
		this.#skeleton = skeleton;
		this.#values = new System.Float64Array(skeleton.getJointCount() * POSE3D_JOINT_VALUE_COUNT);
		this.#modelValues = new System.Float64Array(this.#values.length);
		this.#morphWeights = new System.Float64Array(skeleton.getBindMorphWeights().length);
		this.#isMorphDrivenList = new System.Uint8Array(skeleton.getMorphSlots().length);
		this.#accumulatedWeight = 0;
		this.setToBind();
	}

	//==============================================================================
	// 뼈대 반환.
	//==============================================================================
	/**
	 * @returns { Skeleton3D } 뼈대.
	 */
	getSkeleton() {
		return this.#skeleton;
	}

	//==============================================================================
	// 값 배열 반환.
	//==============================================================================
	/**
	 * @returns { Float64Array } 관절마다 POSE3D_JOINT_VALUE_COUNT 칸. (이동 x y z, 회전 x y z w, 크기 x y z, 복사본이 아니라 고치면 자세가 바뀐다)
	 */
	getValues() {
		return this.#values;
	}

	//==============================================================================
	// 모프 가중치 배열 반환.
	//==============================================================================
	/**
	 * @returns { Float64Array } Skeleton3D.getMorphSlots 의 자리 차례. (복사본이 아니다)
	 */
	getMorphWeights() {
		return this.#morphWeights;
	}

	//==============================================================================
	// 모프 자리를 움직였는지 설정. (참인 자리만 섞기와 applyTo 에 든다)
	//==============================================================================
	/**
	 * @param { number } slotIndex 모프 자리 번호. (Skeleton3D.getMorphSlots 의 차례)
	 * @param { boolean } isDriven 움직였으면 참.
	 */
	setMorphDriven(slotIndex, isDriven) {
		if (slotIndex >= 0 && slotIndex < this.#isMorphDrivenList.length) {
			this.#isMorphDrivenList[slotIndex] = isDriven ? 1 : 0;
		}
	}

	//==============================================================================
	// 모프 자리를 움직였는지 반환.
	//==============================================================================
	/**
	 * @param { number } slotIndex 모프 자리 번호.
	 * @returns { boolean } 클립이나 setMorphDriven 이 움직인 자리면 참.
	 */
	isMorphDriven(slotIndex) {
		return this.#isMorphDrivenList[slotIndex] === 1;
	}

	//==============================================================================
	// 처음 자세로 되돌리기.
	//==============================================================================
	setToBind() {
		this.#values.set(this.#skeleton.getBindValues());
		this.#morphWeights.set(this.#skeleton.getBindMorphWeights());
		this.#isMorphDrivenList.fill(0);
	}

	//==============================================================================
	// 차이가 없는 더하기 자세로 되돌리기. (이동 0, 회전 없음, 크기 1, 모프 0)
	//==============================================================================
	setToAdditiveIdentity() {
		this.#values.fill(0);
		for (let offset = 0; offset < this.#values.length; offset += POSE3D_JOINT_VALUE_COUNT) {
			this.#values[offset + 6] = 1;
			this.#values[offset + 7] = 1;
			this.#values[offset + 8] = 1;
			this.#values[offset + 9] = 1;
		}
		this.#morphWeights.fill(0);
		this.#isMorphDrivenList.fill(0);
	}

	//==============================================================================
	// 다른 자세 베끼기.
	//==============================================================================
	/**
	 * @param { Pose3D } other 같은 뼈대의 자세.
	 */
	copyFrom(other) {
		this.#values.set(other.#values);
		this.#morphWeights.set(other.#morphWeights);
		this.#isMorphDrivenList.set(other.#isMorphDrivenList);
	}

	//==============================================================================
	// 관절 이동 반환. (부모 기준)
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @returns { Vector3 } 이동. (복사본)
	 */
	getJointTranslation(jointIndex) {
		const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT;
		return Vector3.create(this.#values[offset], this.#values[offset + 1], this.#values[offset + 2]);
	}

	//==============================================================================
	// 관절 이동 설정. (부모 기준)
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @param { Vector3 } translation 이동.
	 */
	setJointTranslation(jointIndex, translation) {
		const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT;
		this.#values[offset] = translation.x;
		this.#values[offset + 1] = translation.y;
		this.#values[offset + 2] = translation.z;
	}

	//==============================================================================
	// 관절 회전 반환. (부모 기준)
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @returns { Quaternion } 회전. (복사본)
	 */
	getJointRotation(jointIndex) {
		const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT + 3;
		return Quaternion.create(this.#values[offset], this.#values[offset + 1], this.#values[offset + 2], this.#values[offset + 3]);
	}

	//==============================================================================
	// 관절 회전 설정. (부모 기준)
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @param { Quaternion } rotation 회전. (단위 쿼터니언)
	 */
	setJointRotation(jointIndex, rotation) {
		const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT + 3;
		this.#values[offset] = rotation.x;
		this.#values[offset + 1] = rotation.y;
		this.#values[offset + 2] = rotation.z;
		this.#values[offset + 3] = rotation.w;
	}

	//==============================================================================
	// 관절 크기 반환. (부모 기준)
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @returns { Vector3 } 크기. (복사본)
	 */
	getJointScale(jointIndex) {
		const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT + 7;
		return Vector3.create(this.#values[offset], this.#values[offset + 1], this.#values[offset + 2]);
	}

	//==============================================================================
	// 관절 크기 설정. (부모 기준)
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @param { Vector3 } scale 크기.
	 */
	setJointScale(jointIndex, scale) {
		const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT + 7;
		this.#values[offset] = scale.x;
		this.#values[offset + 1] = scale.y;
		this.#values[offset + 2] = scale.z;
	}

	//==============================================================================
	// 다른 자세로 섞어 가기.
	//==============================================================================
	/**
	 * @param { Pose3D } other 같은 뼈대의 자세.
	 * @param { number } weight 다른 자세의 몫. (0 이면 그대로, 1 이면 다른 자세, 밖이면 자른다)
	 * @param { PoseMask3D | null } mask 관절마다 곱할 몫. (null 이면 모든 관절, 기본 null)
	 */
	blend(other, weight, mask = null) {
		const maskWeights = mask !== null ? mask.getWeights() : null;
		const values = this.#values;
		const otherValues = other.#values;
		const jointCount = values.length / POSE3D_JOINT_VALUE_COUNT;
		for (let jointIndex = 0; jointIndex < jointCount; ++jointIndex) {
			const jointWeight = maskWeights !== null ? weight * maskWeights[jointIndex] : weight;
			if (!(jointWeight > 0)) {
				continue;
			}
			const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT;
			if (jointWeight >= 1) {
				for (let valueIndex = 0; valueIndex < POSE3D_JOINT_VALUE_COUNT; ++valueIndex) {
					values[offset + valueIndex] = otherValues[offset + valueIndex];
				}
				continue;
			}
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				const translationOffset = offset + componentIndex;
				const scaleOffset = offset + 7 + componentIndex;
				values[translationOffset] = values[translationOffset] + (otherValues[translationOffset] - values[translationOffset]) * jointWeight;
				values[scaleOffset] = values[scaleOffset] + (otherValues[scaleOffset] - values[scaleOffset]) * jointWeight;
			}
			lerpQuaternion(values, offset + 3, values, offset + 3, otherValues, offset + 3, jointWeight);
		}
		const morphSlotList = this.#skeleton.getMorphSlots();
		for (let slotIndex = 0; slotIndex < morphSlotList.length; ++slotIndex) {
			const morphSlot = morphSlotList[slotIndex];
			const slotWeight = System.Math.min(maskWeights !== null ? weight * maskWeights[morphSlot.jointIndex] : weight, 1);
			if (!(slotWeight > 0) || other.#isMorphDrivenList[slotIndex] === 0) {
				continue;
			}
			this.#isMorphDrivenList[slotIndex] = 1;
			for (let morphIndex = morphSlot.offset; morphIndex < morphSlot.offset + morphSlot.count; ++morphIndex) {
				this.#morphWeights[morphIndex] = this.#morphWeights[morphIndex] + (other.#morphWeights[morphIndex] - this.#morphWeights[morphIndex]) * slotWeight;
			}
		}
	}

	//==============================================================================
	// 기준 자세와의 차이로 바꾸기. (더하기 자세)
	//==============================================================================
	/**
	 * @param { Pose3D } reference 기준 자세. (같은 뼈대)
	 */
	makeAdditive(reference) {
		const values = this.#values;
		const referenceValues = reference.#values;
		for (let offset = 0; offset < values.length; offset += POSE3D_JOINT_VALUE_COUNT) {
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				const referenceScale = referenceValues[offset + 7 + componentIndex];
				values[offset + componentIndex] = values[offset + componentIndex] - referenceValues[offset + componentIndex];
				values[offset + 7 + componentIndex] = referenceScale !== 0 ? values[offset + 7 + componentIndex] / referenceScale : 1;
			}
			multiplyConjugateQuaternion(values, offset + 3, referenceValues, offset + 3, values, offset + 3);
			normalizeQuaternion(values, offset + 3);
		}
		for (let morphIndex = 0; morphIndex < this.#morphWeights.length; ++morphIndex) {
			this.#morphWeights[morphIndex] = this.#morphWeights[morphIndex] - reference.#morphWeights[morphIndex];
		}
	}

	//==============================================================================
	// 더하기 자세 얹기.
	//==============================================================================
	/**
	 * @param { Pose3D } additive 더하기 자세. (makeAdditive 나 더하기 클립이 낸 것)
	 * @param { number } weight 얹는 몫. (0 이면 그대로, 1 이면 차이만큼, 1 을 넘으면 더 크게)
	 * @param { PoseMask3D | null } mask 관절마다 곱할 몫. (null 이면 모든 관절, 기본 null)
	 */
	addAdditive(additive, weight, mask = null) {
		const maskWeights = mask !== null ? mask.getWeights() : null;
		const values = this.#values;
		const additiveValues = additive.#values;
		const jointCount = values.length / POSE3D_JOINT_VALUE_COUNT;
		for (let jointIndex = 0; jointIndex < jointCount; ++jointIndex) {
			const jointWeight = maskWeights !== null ? weight * maskWeights[jointIndex] : weight;
			if (!(jointWeight > 0)) {
				continue;
			}
			const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT;
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				values[offset + componentIndex] = values[offset + componentIndex] + additiveValues[offset + componentIndex] * jointWeight;
				values[offset + 7 + componentIndex] = values[offset + 7 + componentIndex] * (1 + (additiveValues[offset + 7 + componentIndex] - 1) * jointWeight);
			}

			// 돌림의 차이를 몫만큼 줄인다. (단위 쿼터니언과 섞는다, w 가 음수면 가까운 쪽으로 뒤집는다)
			const direction = additiveValues[offset + 6] < 0 ? -1 : 1;
			SCRATCH[0] = additiveValues[offset + 3] * direction * jointWeight;
			SCRATCH[1] = additiveValues[offset + 4] * direction * jointWeight;
			SCRATCH[2] = additiveValues[offset + 5] * direction * jointWeight;
			SCRATCH[3] = 1 + (additiveValues[offset + 6] * direction - 1) * jointWeight;
			if (SCRATCH[0] === 0 && SCRATCH[1] === 0 && SCRATCH[2] === 0) {
				continue;
			}
			normalizeQuaternion(SCRATCH, 0);
			multiplyQuaternion(values, offset + 3, values, offset + 3, SCRATCH, 0);
			normalizeQuaternion(values, offset + 3);
		}
		const morphSlotList = this.#skeleton.getMorphSlots();
		for (let slotIndex = 0; slotIndex < morphSlotList.length; ++slotIndex) {
			const morphSlot = morphSlotList[slotIndex];
			const slotWeight = maskWeights !== null ? weight * maskWeights[morphSlot.jointIndex] : weight;
			if (!(slotWeight > 0) || additive.#isMorphDrivenList[slotIndex] === 0) {
				continue;
			}
			this.#isMorphDrivenList[slotIndex] = 1;
			for (let morphIndex = morphSlot.offset; morphIndex < morphSlot.offset + morphSlot.count; ++morphIndex) {
				this.#morphWeights[morphIndex] = this.#morphWeights[morphIndex] + additive.#morphWeights[morphIndex] * slotWeight;
			}
		}
	}

	//==============================================================================
	// 여럿 섞기 시작. (0 으로 비운다, accumulate 를 부른 뒤 finishAccumulation 으로 끝낸다)
	//==============================================================================
	/**
	 * @example <caption>세 자세를 2 : 1 : 1 로 섞기</caption>
	 * import { Vector3, Quaternion } from "./import.js";
	 * import * as Experimental from "./src/experimental/experimental.js";
	 *
	 * const skeleton = new Experimental.Skeleton3D([{ name: "root", parentIndex: null, translation: Vector3.zero(), rotation: Quaternion.identity(), scale: Vector3.one() }]);
	 * const poseList = [0, 4, 8].map((x) => {
	 * 	const pose = new Experimental.Pose3D(skeleton);
	 * 	pose.setJointTranslation(0, Vector3.create(x, 0, 0));
	 * 	return pose;
	 * });
	 * const blendedPose = new Experimental.Pose3D(skeleton);
	 * blendedPose.beginAccumulation();
	 * blendedPose.accumulate(poseList[0], 2);
	 * blendedPose.accumulate(poseList[1], 1);
	 * blendedPose.accumulate(poseList[2], 1);
	 * blendedPose.finishAccumulation();
	 * console.log(blendedPose.getJointTranslation(0).x);
	 */
	beginAccumulation() {
		this.#values.fill(0);
		this.#morphWeights.fill(0);
		this.#isMorphDrivenList.fill(0);
		this.#accumulatedWeight = 0;
	}

	//==============================================================================
	// 자세 하나를 무게만큼 쌓기.
	//==============================================================================
	/**
	 * @param { Pose3D } other 같은 뼈대의 자세.
	 * @param { number } weight 무게. (0 이하면 무시한다)
	 */
	accumulate(other, weight) {
		if (!(weight > 0)) {
			return;
		}
		const values = this.#values;
		const otherValues = other.#values;
		for (let offset = 0; offset < values.length; offset += POSE3D_JOINT_VALUE_COUNT) {
			const dotProduct = values[offset + 3] * otherValues[offset + 3] + values[offset + 4] * otherValues[offset + 4] + values[offset + 5] * otherValues[offset + 5] + values[offset + 6] * otherValues[offset + 6];
			const rotationWeight = dotProduct < 0 ? -weight : weight;
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				values[offset + componentIndex] = values[offset + componentIndex] + otherValues[offset + componentIndex] * weight;
				values[offset + 7 + componentIndex] = values[offset + 7 + componentIndex] + otherValues[offset + 7 + componentIndex] * weight;
			}
			for (let componentIndex = 3; componentIndex < 7; ++componentIndex) {
				values[offset + componentIndex] = values[offset + componentIndex] + otherValues[offset + componentIndex] * rotationWeight;
			}
		}
		for (let morphIndex = 0; morphIndex < this.#morphWeights.length; ++morphIndex) {
			this.#morphWeights[morphIndex] = this.#morphWeights[morphIndex] + other.#morphWeights[morphIndex] * weight;
		}
		for (let slotIndex = 0; slotIndex < this.#isMorphDrivenList.length; ++slotIndex) {
			this.#isMorphDrivenList[slotIndex] = this.#isMorphDrivenList[slotIndex] | other.#isMorphDrivenList[slotIndex];
		}
		this.#accumulatedWeight = this.#accumulatedWeight + weight;
	}

	//==============================================================================
	// 여럿 섞기 끝내기. (쌓은 무게의 합으로 나누고 회전을 정규화한다)
	//==============================================================================
	/**
	 * @returns { boolean } 쌓은 것이 있으면 참. (없으면 처음 자세로 되돌리고 거짓)
	 */
	finishAccumulation() {
		const totalWeight = this.#accumulatedWeight;
		if (!(totalWeight > 0)) {
			this.setToBind();
			return false;
		}
		const values = this.#values;
		for (let offset = 0; offset < values.length; offset += POSE3D_JOINT_VALUE_COUNT) {
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				values[offset + componentIndex] = values[offset + componentIndex] / totalWeight;
				values[offset + 7 + componentIndex] = values[offset + 7 + componentIndex] / totalWeight;
			}
			normalizeQuaternion(values, offset + 3);
		}
		for (let morphIndex = 0; morphIndex < this.#morphWeights.length; ++morphIndex) {
			this.#morphWeights[morphIndex] = this.#morphWeights[morphIndex] / totalWeight;
		}
		return true;
	}

	//==============================================================================
	// 모델에 걸기. (노드 자세, 월드 행렬, 관절 행렬, 움직인 모프 가중치)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel 뼈대를 지은 모델이나 같은 자산의 인스턴스. (이 모델의 update 는 부르지 않는다, 부르면 클립 자세로 덮인다)
	 */
	applyTo(skinnedModel) {
		const morphSlotList = this.#skeleton.getMorphSlots();
		for (let slotIndex = 0; slotIndex < morphSlotList.length; ++slotIndex) {
			if (this.#isMorphDrivenList[slotIndex] === 0) {
				continue;
			}
			const morphSlot = morphSlotList[slotIndex];
			for (const drawable of skinnedModel.getDrawableList()) {
				if (drawable.nodeIndex !== morphSlot.jointIndex) {
					continue;
				}
				const weightCount = System.Math.min(drawable.morphWeights.length, morphSlot.count);
				for (let weightIndex = 0; weightIndex < weightCount; ++weightIndex) {
					drawable.morphWeights[weightIndex] = this.#morphWeights[morphSlot.offset + weightIndex];
				}
			}
		}
		skinnedModel.applyPose(this.#values);
	}

	//==============================================================================
	// 모델 공간 값 배열 반환. (updateModelTransforms 가 채운다)
	//==============================================================================
	/**
	 * @returns { Float64Array } 관절마다 POSE3D_JOINT_VALUE_COUNT 칸. (모델 공간 자리, 돌림, 크기, 복사본이 아니다)
	 */
	getModelValues() {
		return this.#modelValues;
	}

	//==============================================================================
	// 관절 하나의 모델 공간 값 셈하기. (부모의 모델 공간 값은 맞다고 본다)
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 */
	updateModelTransform(jointIndex) {
		const values = this.#values;
		const modelValues = this.#modelValues;
		const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT;
		const parentIndex = this.#skeleton.getParentIndex(jointIndex);
		if (parentIndex === null) {
			for (let valueIndex = 0; valueIndex < POSE3D_JOINT_VALUE_COUNT; ++valueIndex) {
				modelValues[offset + valueIndex] = values[offset + valueIndex];
			}
			return;
		}
		const parentOffset = parentIndex * POSE3D_JOINT_VALUE_COUNT;
		rotateVector(modelValues, offset, modelValues, parentOffset + 3, modelValues[parentOffset + 7] * values[offset], modelValues[parentOffset + 8] * values[offset + 1], modelValues[parentOffset + 9] * values[offset + 2]);
		modelValues[offset] = modelValues[parentOffset] + modelValues[offset];
		modelValues[offset + 1] = modelValues[parentOffset + 1] + modelValues[offset + 1];
		modelValues[offset + 2] = modelValues[parentOffset + 2] + modelValues[offset + 2];
		multiplyQuaternion(modelValues, offset + 3, modelValues, parentOffset + 3, values, offset + 3);
		modelValues[offset + 7] = modelValues[parentOffset + 7] * values[offset + 7];
		modelValues[offset + 8] = modelValues[parentOffset + 8] * values[offset + 8];
		modelValues[offset + 9] = modelValues[parentOffset + 9] * values[offset + 9];
	}

	//==============================================================================
	// 모든 관절의 모델 공간 값 셈하기.
	//==============================================================================
	updateModelTransforms() {
		for (const jointIndex of this.#skeleton.getJointOrder()) {
			this.updateModelTransform(jointIndex);
		}
	}

	//==============================================================================
	// 뿌리에서 관절까지의 모델 공간 값 셈하기.
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호. (그 조상과 자신만 셈한다)
	 */
	updateModelTransformPath(jointIndex) {
		const parentIndex = this.#skeleton.getParentIndex(jointIndex);
		if (parentIndex !== null) {
			this.updateModelTransformPath(parentIndex);
		}
		this.updateModelTransform(jointIndex);
	}

	//==============================================================================
	// 관절의 모델 공간 자리 반환. (그때 셈한다)
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @returns { Vector3 } 모델 공간 자리. (렌더러의 모델 행렬을 곱하면 월드 자리)
	 */
	getModelPosition(jointIndex) {
		this.updateModelTransformPath(jointIndex);
		const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT;
		return Vector3.create(this.#modelValues[offset], this.#modelValues[offset + 1], this.#modelValues[offset + 2]);
	}

	//==============================================================================
	// 관절의 모델 공간 돌림 반환. (그때 셈한다)
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @returns { Quaternion } 모델 공간 돌림.
	 */
	getModelRotation(jointIndex) {
		this.updateModelTransformPath(jointIndex);
		const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT + 3;
		return Quaternion.create(this.#modelValues[offset], this.#modelValues[offset + 1], this.#modelValues[offset + 2], this.#modelValues[offset + 3]);
	}

	//==============================================================================
	// 모델 공간 돌림이 되게 관절 회전 설정.
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @param { Quaternion } rotation 바라는 모델 공간 돌림. (단위 쿼터니언)
	 */
	setModelRotation(jointIndex, rotation) {
		SCRATCH[4] = rotation.x;
		SCRATCH[5] = rotation.y;
		SCRATCH[6] = rotation.z;
		SCRATCH[7] = rotation.w;
		const parentIndex = this.#skeleton.getParentIndex(jointIndex);
		if (parentIndex !== null) {
			this.updateModelTransformPath(parentIndex);
		}
		this.writeModelRotation(jointIndex, SCRATCH, 4);
	}

	//==============================================================================
	// 배열의 모델 공간 돌림으로 관절 회전 적기. (안쪽용, 부모의 모델 공간 값은 맞다고 본다, 이 관절의 모델 공간 값도 고친다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } jointIndex 관절 번호.
	 * @param { Float64Array } rotations 모델 공간 돌림이 든 배열.
	 * @param { number } rotationOffset 첫 칸.
	 */
	writeModelRotation(jointIndex, rotations, rotationOffset) {
		const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT;
		const parentIndex = this.#skeleton.getParentIndex(jointIndex);
		if (parentIndex !== null) {
			multiplyConjugateQuaternion(this.#values, offset + 3, this.#modelValues, parentIndex * POSE3D_JOINT_VALUE_COUNT + 3, rotations, rotationOffset);
		}
		else {
			this.#values[offset + 3] = rotations[rotationOffset];
			this.#values[offset + 4] = rotations[rotationOffset + 1];
			this.#values[offset + 5] = rotations[rotationOffset + 2];
			this.#values[offset + 6] = rotations[rotationOffset + 3];
		}
		normalizeQuaternion(this.#values, offset + 3);
		this.updateModelTransform(jointIndex);
	}
}
