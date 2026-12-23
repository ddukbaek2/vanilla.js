//==============================================================================
// 3D 뼈대. (관절 이름, 부모, 처음 자세, 모프 자리, 자세와 클립과 애니메이터가 나눠 쓰는 바뀌지 않는 자료)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - SkinnedModel 에서 지으면 관절 번호가 모델의 노드 번호와 같다. 스킨이 쓰지 않는 노드도 관절로 친다.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 관절 하나가 자세에서 차지하는 칸 수. (이동 x y z, 회전 x y z w, 크기 x y z)
export const POSE3D_JOINT_VALUE_COUNT = 10;


//==============================================================================
// 3D 뼈대.
// - 처음 자세(bind)는 지을 때의 값이다. 클립에 없는 관절은 이 값을 쓴다.
// - 같은 자산의 모델 여럿이 뼈대 하나를 나눠 써도 된다. (자세만 따로 둔다)
//==============================================================================
/**
 * @example <caption>관절 셋짜리 팔을 손으로 짓기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const createJoint = (name, parentIndex, y) => ({ name: name, parentIndex: parentIndex, translation: Vector3.create(0, y, 0), rotation: Quaternion.identity(), scale: Vector3.one() });
 * const skeleton = new Experimental.Skeleton3D([createJoint("shoulder", null, 1.4), createJoint("elbow", 0, 0.3), createJoint("hand", 1, 0.25)]);
 * console.log(skeleton.getJointCount(), skeleton.findJointIndex("elbow"), skeleton.getParentIndex(2), skeleton.getJointChain(0, 2).join(" "));
 * @example <caption>모델에서 짓기</caption>
 * import { SkinnedModel } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
 * const arrayBuffer = await response.arrayBuffer();
 * const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
 * const skinnedModel = SkinnedModel.createWithoutShaderProgram();
 * skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
 * const skeleton = Experimental.Skeleton3D.createFromModel(skinnedModel);
 * console.log(skeleton.getJointCount(), skeleton.getJointName(8));
 */
export class Skeleton3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { string[] } */ #jointNameList;
	/** @private @type { (number | null)[] } */ #parentIndexList;
	/** @private @type { number[] } */ #jointOrderList; // 부모가 늘 먼저 오는 관절 차례.
	/** @private @type { Float64Array } */ #bindValues; // 처음 자세. (관절마다 열 칸)
	/** @private @type { { jointIndex: number, offset: number, count: number }[] } */ #morphSlotList; // 모프 가중치를 가진 관절마다의 자리.
	/** @private @type { Float64Array } */ #bindMorphWeights; // 처음 모프 가중치.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { { name: string, parentIndex: number | null, translation: Vector3, rotation: Quaternion, scale: Vector3 }[] } jointList 관절 목록. (부모가 뒤에 있어도 된다, 뿌리는 부모가 null)
	 * @param { { jointIndex: number, weights: ArrayLike<number> }[] } morphList 모프 가중치를 가진 관절과 처음 가중치. (기본 없음)
	 */
	constructor(jointList, morphList = []) {
		super();
		const jointCount = jointList.length;
		this.#jointNameList = [];
		this.#parentIndexList = [];
		this.#bindValues = new System.Float64Array(jointCount * POSE3D_JOINT_VALUE_COUNT);
		for (let jointIndex = 0; jointIndex < jointCount; ++jointIndex) {
			const joint = jointList[jointIndex];
			const isParentValid = joint.parentIndex !== null && joint.parentIndex >= 0 && joint.parentIndex < jointCount && joint.parentIndex !== jointIndex;
			this.#jointNameList.push(joint.name);
			this.#parentIndexList.push(isParentValid ? joint.parentIndex : null);
			const offset = jointIndex * POSE3D_JOINT_VALUE_COUNT;
			this.#bindValues[offset] = joint.translation.x;
			this.#bindValues[offset + 1] = joint.translation.y;
			this.#bindValues[offset + 2] = joint.translation.z;
			this.#bindValues[offset + 3] = joint.rotation.x;
			this.#bindValues[offset + 4] = joint.rotation.y;
			this.#bindValues[offset + 5] = joint.rotation.z;
			this.#bindValues[offset + 6] = joint.rotation.w;
			this.#bindValues[offset + 7] = joint.scale.x;
			this.#bindValues[offset + 8] = joint.scale.y;
			this.#bindValues[offset + 9] = joint.scale.z;
		}

		// 부모가 먼저 오는 차례. (번호 차례로 보며 아직 안 넣은 조상부터 넣는다)
		this.#jointOrderList = [];
		const isAddedList = new System.Uint8Array(jointCount);
		for (let jointIndex = 0; jointIndex < jointCount; ++jointIndex) {
			const pendingList = [];
			let ancestorIndex = jointIndex;
			while (ancestorIndex !== null && isAddedList[ancestorIndex] === 0) {
				isAddedList[ancestorIndex] = 1;
				pendingList.push(ancestorIndex);
				ancestorIndex = this.#parentIndexList[ancestorIndex];
			}
			if (ancestorIndex !== null && pendingList.includes(ancestorIndex)) {
				// 부모가 고리를 이루면 거기서 끊어 뿌리로 본다.
				this.#parentIndexList[pendingList[pendingList.length - 1]] = null;
			}
			while (pendingList.length > 0) {
				this.#jointOrderList.push(pendingList.pop());
			}
		}

		// 모프 자리.
		this.#morphSlotList = [];
		let morphWeightCount = 0;
		for (const morph of morphList) {
			this.#morphSlotList.push({ jointIndex: morph.jointIndex, offset: morphWeightCount, count: morph.weights.length });
			morphWeightCount += morph.weights.length;
		}
		this.#bindMorphWeights = new System.Float64Array(morphWeightCount);
		for (let slotIndex = 0; slotIndex < morphList.length; ++slotIndex) {
			this.#bindMorphWeights.set(morphList[slotIndex].weights, this.#morphSlotList[slotIndex].offset);
		}
	}

	//==============================================================================
	// 모델에서 짓기. (정적, 관절 번호 = 노드 번호, 처음 자세 = 노드의 기본 포즈)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel 노드를 해석한 모델. (GL 없이 지은 모델도 된다. 모프 자리는 올린 드로어블에서 읽으므로 올린 뒤에 짓는다)
	 * @returns { Skeleton3D } 새 뼈대. (모델을 지워도 쓸 수 있다)
	 */
	static createFromModel(skinnedModel) {
		const nodeList = skinnedModel.getNodeList();
		const jointList = nodeList.map((node) => ({
			name: node.name,
			parentIndex: null,
			translation: { x: node.baseTranslation[0], y: node.baseTranslation[1], z: node.baseTranslation[2] },
			rotation: node.baseRotation,
			scale: { x: node.baseScale[0], y: node.baseScale[1], z: node.baseScale[2] },
		}));
		for (let nodeIndex = 0; nodeIndex < nodeList.length; ++nodeIndex) {
			for (const childIndex of nodeList[nodeIndex].childIndices) {
				if (childIndex >= 0 && childIndex < jointList.length) {
					jointList[childIndex].parentIndex = nodeIndex;
				}
			}
		}
		const morphList = [];
		for (const drawable of skinnedModel.getDrawableList()) {
			const nodeIndex = drawable.nodeIndex;
			if (nodeIndex === undefined || nodeIndex === null || nodeIndex < 0 || drawable.morphWeights.length === 0) {
				continue;
			}
			if (morphList.some((morph) => morph.jointIndex === nodeIndex)) {
				continue;
			}
			morphList.push({ jointIndex: nodeIndex, weights: drawable.morphWeights });
		}
		return new Skeleton3D(jointList, morphList);
	}

	//==============================================================================
	// 관절 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 관절 수.
	 */
	getJointCount() {
		return this.#jointNameList.length;
	}

	//==============================================================================
	// 관절 이름 반환.
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @returns { string } 관절 이름. (번호가 없으면 빈 글)
	 */
	getJointName(jointIndex) {
		const jointName = this.#jointNameList[jointIndex];
		return jointName !== undefined ? jointName : "";
	}

	//==============================================================================
	// 이름으로 관절 찾기.
	//==============================================================================
	/**
	 * @param { string } jointName 관절 이름. (전부 같아야 한다)
	 * @returns { number | null } 처음 맞는 관절의 번호. (없으면 null)
	 */
	findJointIndex(jointName) {
		const jointIndex = this.#jointNameList.indexOf(jointName);
		return jointIndex >= 0 ? jointIndex : null;
	}

	//==============================================================================
	// 부모 관절 반환.
	//==============================================================================
	/**
	 * @param { number } jointIndex 관절 번호.
	 * @returns { number | null } 부모의 번호. (뿌리거나 번호가 없으면 null)
	 */
	getParentIndex(jointIndex) {
		const parentIndex = this.#parentIndexList[jointIndex];
		return parentIndex !== undefined ? parentIndex : null;
	}

	//==============================================================================
	// 부모가 먼저 오는 관절 차례 반환.
	//==============================================================================
	/**
	 * @returns { number[] } 관절 번호 목록. (복사본이 아니니 고치지 않는다)
	 */
	getJointOrder() {
		return this.#jointOrderList;
	}

	//==============================================================================
	// 처음 자세의 값 반환.
	//==============================================================================
	/**
	 * @returns { Float64Array } 관절마다 POSE3D_JOINT_VALUE_COUNT 칸. (이동, 회전, 크기 차례, 복사본이 아니니 고치지 않는다)
	 */
	getBindValues() {
		return this.#bindValues;
	}

	//==============================================================================
	// 모프 자리 목록 반환.
	//==============================================================================
	/**
	 * @returns { { jointIndex: number, offset: number, count: number }[] } 모프 가중치를 가진 관절마다 자세의 모프 배열에서 차지하는 첫 칸과 칸 수.
	 */
	getMorphSlots() {
		return this.#morphSlotList;
	}

	//==============================================================================
	// 처음 모프 가중치 반환.
	//==============================================================================
	/**
	 * @returns { Float64Array } 모프 자리 차례로 이은 처음 가중치. (복사본이 아니니 고치지 않는다)
	 */
	getBindMorphWeights() {
		return this.#bindMorphWeights;
	}

	//==============================================================================
	// 조상인지 반환.
	//==============================================================================
	/**
	 * @param { number } ancestorIndex 조상으로 볼 관절 번호.
	 * @param { number } jointIndex 관절 번호.
	 * @returns { boolean } jointIndex 의 부모를 거슬러 가면 ancestorIndex 가 나오면 참. (자기 자신도 참)
	 */
	isAncestor(ancestorIndex, jointIndex) {
		let currentIndex = jointIndex;
		while (currentIndex !== null) {
			if (currentIndex === ancestorIndex) {
				return true;
			}
			currentIndex = this.getParentIndex(currentIndex);
		}
		return false;
	}

	//==============================================================================
	// 두 관절 사이의 사슬 반환.
	//==============================================================================
	/**
	 * @param { number } rootJointIndex 사슬의 첫 관절.
	 * @param { number } tipJointIndex 사슬의 끝 관절. (첫 관절의 자손)
	 * @returns { number[] } 첫 관절에서 끝 관절까지의 번호. (자손이 아니면 빈 목록)
	 */
	getJointChain(rootJointIndex, tipJointIndex) {
		if (!this.isAncestor(rootJointIndex, tipJointIndex)) {
			return [];
		}
		const chainList = [];
		let currentIndex = tipJointIndex;
		while (currentIndex !== rootJointIndex) {
			chainList.push(currentIndex);
			currentIndex = this.getParentIndex(currentIndex);
		}
		chainList.push(rootJointIndex);
		chainList.reverse();
		return chainList;
	}
}
