//==============================================================================
// 3D 스프링 본. (머리카락, 치마, 꼬리가 몸을 뒤따라 흔들리게 하는 가벼운 물리)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 값의 뜻은 VRM 1.0 의 VRMC_springBone 명세(vrm-c/vrm-specification)와 같다. 한 걸음은 관성, 뻣뻣함, 중력을 더하고, 뼈 길이를 지키고, 충돌체 밖으로 민다.
// - 명세의 걸음은 프레임마다 한 번이라 프레임 간격에 따라 달라진다. 여기서는 1/60 초 고정 걸음으로 돌리고, 남은 시간은 다음 걸음 쪽으로 그만큼만 간 자리를 보여 준다.
// - 충돌은 뼈 길이를 지킨 채 충돌체에 딱 닿는 각까지 돌린다. (밀고 길이를 다시 맞추면 조금 파고드는 것을 없앤다)
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { Vector3 } from "../../base/vector3.js";
import { POSE3D_JOINT_VALUE_COUNT } from "./skeleton3d.js";
import { POSE_MATH_EPSILON, multiplyQuaternion, rotateVector, rotateVectorInverse, normalizeVector, writePerpendicularVector, writeRotationBetween } from "./posemath3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 고정 걸음. (초, 명세의 값은 초당 60 프레임에서 맞춘 것으로 본다)
const STEP_TIME = 1 / 60;

// 한 갱신에 많아야 이만큼 걷는다. (넘는 시간은 버린다)
const MAXIMUM_STEP_COUNT = 8;

// 걸음 수를 셀 때의 여유. (1/60 을 더해 쌓은 시간이 끝자리 때문에 한 걸음 모자라지 않게)
const STEP_COUNT_TOLERANCE = 1e-9;

// 충돌체 하나의 칸 수. (첫 점 3, 끝 점 3, 반지름)
const COLLIDER_VALUE_COUNT = 7;

// 충돌체들을 되풀이해 보는 횟수와, 캡슐 하나에서 가장 가까운 점을 다시 찾는 횟수.
const COLLISION_PASS_COUNT = 3;
const CAPSULE_ITERATION_COUNT = 4;


//==============================================================================
// 전역 변수 목록.
//==============================================================================
// 셈에 잠깐 쓰는 칸. (다시 쓴다)
const VECTORS = new System.Float64Array(24);
const ROTATIONS = new System.Float64Array(12);


//==============================================================================
// 스프링 본 관절의 값. (VRMC_springBone 의 joints 원소와 같은 뜻)
//==============================================================================
/**
 * @example <caption>축 늘어진 긴 머리카락</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const settings = new Experimental.SpringBoneSettings3D();
 * settings.stiffness = 0.4;
 * settings.gravityPower = 0.3;
 * settings.gravityDirection = Vector3.create(0, -1, 0);
 * settings.dragForce = 0.3;
 * settings.hitRadius = 0.02;
 * console.log(settings.stiffness, settings.dragForce);
 */
export class SpringBoneSettings3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ stiffness; // 뻣뻣함. (원래 방향으로 돌아가려는 힘, 0 이상, 초당 미터, 기본 1)
	/** @type { number } */ gravityPower; // 중력의 세기. (초당 미터, 기본 0)
	/** @type { Vector3 } */ gravityDirection; // 중력의 방향. (월드 공간, 기본 아래)
	/** @type { number } */ dragForce; // 감쇠. (0 이면 관성이 그대로, 1 이면 관성 없음, 기본 0.5)
	/** @type { number } */ hitRadius; // 충돌 반지름. (관절 끝에 놓인 공, 모델 공간의 길이, 기본 0)

	//==============================================================================
	// 생성. (명세의 기본값)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.stiffness = 1;
		this.gravityPower = 0;
		this.gravityDirection = Vector3.create(0, -1, 0);
		this.dragForce = 0.5;
		this.hitRadius = 0;
	}
}


//==============================================================================
// 스프링 본 충돌체. (관절에 붙은 공이나 캡슐)
//==============================================================================
/**
 * @example <caption>머리의 공과 팔의 캡슐</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const headCollider = Experimental.SpringBoneCollider3D.createSphere(3, Vector3.create(0, 0.1, 0), 0.12);
 * const armCollider = Experimental.SpringBoneCollider3D.createCapsule(5, Vector3.zero(), Vector3.create(0.25, 0, 0), 0.05);
 * console.log(headCollider.getJointIndex(), headCollider.isCapsule(), armCollider.isCapsule(), armCollider.getRadius());
 */
export class SpringBoneCollider3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #jointIndex;
	/** @private @type { Vector3 } */ #offset;
	/** @private @type { Vector3 | null } */ #tail;
	/** @private @type { number } */ #radius;

	//==============================================================================
	// 생성. (createSphere, createCapsule 을 쓴다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { number } jointIndex 붙을 관절 번호.
	 * @param { Vector3 } offset 공의 가운데나 캡슐의 첫 점. (관절 기준)
	 * @param { Vector3 | null } tail 캡슐의 끝 점. (관절 기준, 공이면 null)
	 * @param { number } radius 반지름. (관절 기준, 관절의 크기를 곱한다)
	 */
	constructor(jointIndex, offset, tail, radius) {
		super();
		this.#jointIndex = jointIndex;
		this.#offset = offset;
		this.#tail = tail;
		this.#radius = radius;
	}

	//==============================================================================
	// 공 짓기. (정적)
	//==============================================================================
	/**
	 * @param { number } jointIndex 붙을 관절 번호.
	 * @param { Vector3 } offset 가운데. (관절 기준)
	 * @param { number } radius 반지름.
	 * @returns { SpringBoneCollider3D } 새 충돌체.
	 */
	static createSphere(jointIndex, offset, radius) {
		return new SpringBoneCollider3D(jointIndex, offset, null, radius);
	}

	//==============================================================================
	// 캡슐 짓기. (정적)
	//==============================================================================
	/**
	 * @param { number } jointIndex 붙을 관절 번호.
	 * @param { Vector3 } offset 첫 점. (관절 기준)
	 * @param { Vector3 } tail 끝 점. (관절 기준)
	 * @param { number } radius 반지름.
	 * @returns { SpringBoneCollider3D } 새 충돌체.
	 */
	static createCapsule(jointIndex, offset, tail, radius) {
		return new SpringBoneCollider3D(jointIndex, offset, tail, radius);
	}

	//==============================================================================
	// 관절 번호 반환.
	//==============================================================================
	/**
	 * @returns { number } 붙은 관절 번호.
	 */
	getJointIndex() {
		return this.#jointIndex;
	}

	//==============================================================================
	// 첫 점 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 공의 가운데나 캡슐의 첫 점. (관절 기준)
	 */
	getOffset() {
		return this.#offset;
	}

	//==============================================================================
	// 끝 점 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 | null } 캡슐의 끝 점. (관절 기준, 공이면 null)
	 */
	getTail() {
		return this.#tail;
	}

	//==============================================================================
	// 반지름 반환.
	//==============================================================================
	/**
	 * @returns { number } 반지름.
	 */
	getRadius() {
		return this.#radius;
	}

	//==============================================================================
	// 캡슐인지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 캡슐이면 참.
	 */
	isCapsule() {
		return this.#tail !== null;
	}
}


//==============================================================================
// 한 갱신에 사슬들이 나눠 쓰는 값. (안쪽용)
//==============================================================================
class SpringBoneFrame3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ stepCount = 0; // 걸을 걸음 수.
	/** @type { number } */ remainRatio = 0; // 남은 시간을 한 걸음으로 나눈 것.
	/** @type { Float64Array } */ colliderValues = new System.Float64Array(0); // 충돌체마다 일곱 칸. (모델 공간)
	/** @type { number } */ colliderCount = 0; // 충돌체 수.
	/** @type { Float64Array } */ previousPosition = new System.Float64Array(3); // 앞 갱신의 물체 자리.
	/** @type { Float64Array } */ previousRotation = new System.Float64Array([0, 0, 0, 1]); // 앞 갱신의 물체 돌림.
	/** @type { number } */ previousScale = 1; // 앞 갱신의 물체 크기.
	/** @type { Float64Array } */ currentPosition = new System.Float64Array(3); // 지금 물체 자리.
	/** @type { Float64Array } */ currentRotation = new System.Float64Array([0, 0, 0, 1]); // 지금 물체 돌림.
	/** @type { number } */ currentScale = 1; // 지금 물체 크기.
}


//==============================================================================
// 스프링 본 사슬. (뿌리에서 끝으로 이어진 관절들)
// - 마지막 관절은 앞 관절의 끝자리로만 쓰고 돌지 않는다. (명세와 같다) 끝 뼈가 따로 없는 뼈대는 setEndLength 로 마지막 관절도 흔든다.
// - 쉬는 방향은 이번에 받은 자세다. 클립이 꼬리를 움직이면 그 움직임을 중심으로 흔들리고, 클립에 없으면 처음 자세(명세의 initialLocalRotation)다.
// - 가운데 관절(setCenterJoint)을 두면 그 관절의 움직임은 관성에 넣지 않는다. (걷거나 달릴 때 너무 흔들리는 것을 막는다, 명세의 center)
//==============================================================================
/**
 * @example <caption>꼬리 관절 셋을 흔들기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const createJoint = (name, parentIndex) => ({ name: name, parentIndex: parentIndex, translation: Vector3.create(0, 0, -0.2), rotation: Quaternion.identity(), scale: Vector3.one() });
 * const skeleton = new Experimental.Skeleton3D([createJoint("tail0", null), createJoint("tail1", 0), createJoint("tail2", 1)]);
 * const tailChain = new Experimental.SpringBoneChain3D(skeleton, skeleton.getJointChain(0, 2));
 * const settings = new Experimental.SpringBoneSettings3D();
 * settings.stiffness = 0.2;
 * settings.gravityPower = 1;
 * tailChain.setSettings(settings);
 * const springBoneSystem = new Experimental.SpringBoneSystem3D(skeleton);
 * springBoneSystem.addChain(tailChain);
 * const pose = new Experimental.Pose3D(skeleton);
 * for (let frameIndex = 0; frameIndex < 120; ++frameIndex) {
 * 	pose.setToBind();
 * 	springBoneSystem.update(pose, 1 / 60);
 * }
 * console.log(pose.getModelPosition(2).y < -0.3);
 */
export class SpringBoneChain3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number[] } */ #jointIndexList;
	/** @private @type { boolean } */ #isValid; // 관절이 차례로 자손인지.
	/** @private @type { number[] } */ #pathJointList; // 첫 관절의 부모에서 마지막 관절까지. (사이 관절 포함, 부모가 없으면 첫 관절부터)
	/** @private @type { number[] } */ #pathPositionList; // 길의 관절마다 사슬에서의 자리. (사슬 관절이 아니면 -1)
	/** @private @type { number } */ #rootDepth; // 첫 관절의 깊이.
	/** @private @type { number | null } */ #rootParentIndex; // 첫 관절의 부모.
	/** @private @type { SpringBoneSettings3D[] } */ #settingsList;
	/** @private @type { number[] | null } */ #colliderIndexList; // 부딪힐 충돌체. (null 이면 모두)
	/** @private @type { number | null } */ #centerJointIndex;
	/** @private @type { number } */ #endLength;
	/** @private @type { boolean } */ #isStarted; // 끝자리를 잡았는지.
	/** @private @type { Float64Array } */ #previousTails; // 관절마다 앞 걸음의 끝자리. (모델 공간)
	/** @private @type { Float64Array } */ #currentTails; // 관절마다 지금 걸음의 끝자리. (모델 공간)
	/** @private @type { Float64Array } */ #restDirections; // 관절마다 받은 자세의 끝 방향. (모델 공간)
	/** @private @type { Float64Array } */ #restRotations; // 관절마다 받은 자세의 모델 공간 돌림.
	/** @private @type { Float64Array } */ #lengthList; // 관절마다 끝까지의 길이.
	/** @private @type { Float64Array } */ #gravityVectors; // 관절마다 한 걸음의 중력 옮김. (모델 공간)
	/** @private @type { Float64Array } */ #turnRotations; // 관절마다 받은 자세에서 돈 돌림. (모델 공간)
	/** @private @type { Float64Array } */ #centerValues; // 앞 갱신의 가운데 관절 자리(3)와 돌림(4).

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Skeleton3D } skeleton 뼈대.
	 * @param { number[] } jointIndexList 뿌리 쪽에서 끝 쪽 차례의 관절 번호. (뒤의 것이 앞의 것의 자손, 사이를 건너뛰어도 된다. Skeleton3D.getJointChain 으로 얻는다)
	 */
	constructor(skeleton, jointIndexList) {
		super();
		const jointCount = jointIndexList.length;
		this.#jointIndexList = jointIndexList.slice();
		this.#isValid = jointCount > 0;
		for (let position = 0; position < jointCount; ++position) {
			const isJoint = jointIndexList[position] >= 0 && jointIndexList[position] < skeleton.getJointCount();
			this.#isValid = this.#isValid && isJoint && (position === 0 || (jointIndexList[position - 1] !== jointIndexList[position] && skeleton.isAncestor(jointIndexList[position - 1], jointIndexList[position])));
		}
		this.#pathJointList = this.#isValid ? skeleton.getJointChain(jointIndexList[0], jointIndexList[jointCount - 1]) : [];
		this.#pathPositionList = this.#pathJointList.map((jointIndex) => jointIndexList.indexOf(jointIndex));
		this.#rootParentIndex = this.#isValid ? skeleton.getParentIndex(jointIndexList[0]) : null;
		this.#rootDepth = 0;
		let ancestorIndex = this.#rootParentIndex;
		while (ancestorIndex !== null) {
			this.#rootDepth += 1;
			ancestorIndex = skeleton.getParentIndex(ancestorIndex);
		}
		this.#settingsList = jointIndexList.map(() => new SpringBoneSettings3D());
		this.#colliderIndexList = null;
		this.#centerJointIndex = null;
		this.#endLength = 0;
		this.#isStarted = false;
		this.#previousTails = new System.Float64Array(jointCount * 3);
		this.#currentTails = new System.Float64Array(jointCount * 3);
		this.#restDirections = new System.Float64Array(jointCount * 3);
		this.#restRotations = new System.Float64Array(jointCount * 4);
		this.#lengthList = new System.Float64Array(jointCount);
		this.#gravityVectors = new System.Float64Array(jointCount * 3);
		this.#turnRotations = new System.Float64Array(jointCount * 4);
		this.#centerValues = new System.Float64Array(7);
	}

	//==============================================================================
	// 관절 목록 반환.
	//==============================================================================
	/**
	 * @returns { number[] } 뿌리 쪽에서 끝 쪽 차례의 관절 번호. (복사본이 아니다)
	 */
	getJointIndices() {
		return this.#jointIndexList;
	}

	//==============================================================================
	// 첫 관절의 깊이 반환. (안쪽용, 조상 쪽 사슬부터 돌리려고 본다)
	//==============================================================================
	/**
	 * @private
	 * @returns { number } 뿌리에서 첫 관절까지의 관절 수.
	 */
	getRootDepth() {
		return this.#rootDepth;
	}

	//==============================================================================
	// 모든 관절의 값 설정.
	//==============================================================================
	/**
	 * @param { SpringBoneSettings3D } settings 값. (베껴 둔다)
	 */
	setSettings(settings) {
		for (let position = 0; position < this.#settingsList.length; ++position) {
			this.setJointSettings(position, settings);
		}
	}

	//==============================================================================
	// 관절 하나의 값 설정.
	//==============================================================================
	/**
	 * @param { number } position 사슬에서의 자리. (0 부터, 없는 자리면 무시한다)
	 * @param { SpringBoneSettings3D } settings 값. (베껴 둔다)
	 */
	setJointSettings(position, settings) {
		const jointSettings = this.#settingsList[position];
		if (jointSettings === undefined) {
			return;
		}
		jointSettings.stiffness = settings.stiffness;
		jointSettings.gravityPower = settings.gravityPower;
		jointSettings.gravityDirection = Vector3.create(settings.gravityDirection.x, settings.gravityDirection.y, settings.gravityDirection.z);
		jointSettings.dragForce = settings.dragForce;
		jointSettings.hitRadius = settings.hitRadius;
	}

	//==============================================================================
	// 관절 하나의 값 반환.
	//==============================================================================
	/**
	 * @param { number } position 사슬에서의 자리.
	 * @returns { SpringBoneSettings3D | null } 값. (복사본이 아니라 고치면 다음 갱신부터 걸린다, 없는 자리면 null)
	 */
	getJointSettings(position) {
		const jointSettings = this.#settingsList[position];
		return jointSettings !== undefined ? jointSettings : null;
	}

	//==============================================================================
	// 부딪힐 충돌체 설정.
	//==============================================================================
	/**
	 * @param { number[] | null } colliderIndexList 충돌체 번호 목록. (SpringBoneSystem3D.addCollider 가 돌려준 것, 빈 목록이면 부딪히지 않는다, null 이면 모두, 기본 null)
	 */
	setColliderIndices(colliderIndexList) {
		this.#colliderIndexList = colliderIndexList !== null ? colliderIndexList.slice() : null;
	}

	//==============================================================================
	// 가운데 관절 설정.
	//==============================================================================
	/**
	 * @param { number | null } jointIndex 가운데 관절 번호. (사슬의 첫 관절이나 그 조상. null 이면 월드 공간에서 센다, 기본 null)
	 */
	setCenterJoint(jointIndex) {
		this.#centerJointIndex = jointIndex;
		this.#isStarted = false;
	}

	//==============================================================================
	// 마지막 관절의 끝 길이 설정.
	//==============================================================================
	/**
	 * @param { number } endLength 마지막 관절 뒤로 둘 길이. (모델 공간, 앞 뼈의 방향으로 잇는다, 0 이면 마지막 관절은 돌지 않는다, 기본 0)
	 */
	setEndLength(endLength) {
		this.#endLength = System.Math.max(endLength, 0);
		this.#isStarted = false;
	}

	//==============================================================================
	// 멈춘 자리에서 다시 시작. (다음 갱신이 받은 자세에서 시작한다)
	//==============================================================================
	reset() {
		this.#isStarted = false;
	}

	//==============================================================================
	// 갱신. (안쪽용, SpringBoneSystem3D.update 가 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { Pose3D } pose 고칠 자세.
	 * @param { SpringBoneFrame3D } frame 이번 갱신의 값.
	 */
	update(pose, frame) {
		const simulatedCount = this.#endLength > 0 ? this.#jointIndexList.length : this.#jointIndexList.length - 1;
		if (!this.#isValid || simulatedCount < 1) {
			return;
		}
		this.#readRest(pose, frame, simulatedCount);
		if (!this.#isStarted) {
			// 받은 자세에서 멈춘 채로 시작한다.
			for (let position = 0; position < simulatedCount; ++position) {
				for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
					const headValue = position === 0 ? pose.getModelValues()[this.#jointIndexList[0] * POSE3D_JOINT_VALUE_COUNT + componentIndex] : this.#currentTails[(position - 1) * 3 + componentIndex];
					this.#currentTails[position * 3 + componentIndex] = headValue + this.#restDirections[position * 3 + componentIndex] * this.#lengthList[position];
				}
			}
			this.#previousTails.set(this.#currentTails);
			this.#isStarted = true;
		}
		else {
			this.#carryTails(pose, frame, simulatedCount);
		}
		this.#storeCenter(pose);
		const rootOffset = this.#jointIndexList[0] * POSE3D_JOINT_VALUE_COUNT;
		for (let stepIndex = 0; stepIndex < frame.stepCount; ++stepIndex) {
			this.#step(pose.getModelValues(), rootOffset, frame, simulatedCount, 1, true);
		}
		this.#step(pose.getModelValues(), rootOffset, frame, simulatedCount, frame.remainRatio, false);

		// 돈 만큼 관절 회전을 적는다. (사이 관절의 모델 공간 값도 맞춰 간다)
		for (let pathIndex = 0; pathIndex < this.#pathJointList.length; ++pathIndex) {
			const jointIndex = this.#pathJointList[pathIndex];
			const position = this.#pathPositionList[pathIndex];
			pose.updateModelTransform(jointIndex);
			if (position >= 0 && position < simulatedCount) {
				multiplyQuaternion(ROTATIONS, 0, this.#turnRotations, position * 4, this.#restRotations, position * 4);
				pose.writeModelRotation(jointIndex, ROTATIONS, 0);
			}
		}
	}

	//==============================================================================
	// 받은 자세의 방향, 길이, 돌림과 중력 읽기.
	//==============================================================================
	#readRest(pose, frame, simulatedCount) {
		if (this.#rootParentIndex !== null) {
			pose.updateModelTransformPath(this.#rootParentIndex);
		}
		for (const jointIndex of this.#pathJointList) {
			pose.updateModelTransform(jointIndex);
		}
		const modelValues = pose.getModelValues();
		for (let position = 0; position < simulatedCount; ++position) {
			const jointOffset = this.#jointIndexList[position] * POSE3D_JOINT_VALUE_COUNT;
			const directionOffset = position * 3;
			for (let componentIndex = 0; componentIndex < 4; ++componentIndex) {
				this.#restRotations[position * 4 + componentIndex] = modelValues[jointOffset + 3 + componentIndex];
			}
			if (position + 1 < this.#jointIndexList.length) {
				const nextOffset = this.#jointIndexList[position + 1] * POSE3D_JOINT_VALUE_COUNT;
				for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
					this.#restDirections[directionOffset + componentIndex] = modelValues[nextOffset + componentIndex] - modelValues[jointOffset + componentIndex];
				}
				this.#lengthList[position] = normalizeVector(this.#restDirections, directionOffset);
			}
			else {
				// 마지막 관절의 끝은 앞 뼈의 방향으로 잇는다. (관절이 하나면 부모에서 오는 방향)
				if (position > 0) {
					for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
						this.#restDirections[directionOffset + componentIndex] = this.#restDirections[directionOffset - 3 + componentIndex];
					}
				}
				else {
					for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
						const parentValue = this.#rootParentIndex !== null ? modelValues[this.#rootParentIndex * POSE3D_JOINT_VALUE_COUNT + componentIndex] : 0;
						this.#restDirections[directionOffset + componentIndex] = modelValues[jointOffset + componentIndex] - parentValue;
					}
				}
				this.#lengthList[position] = normalizeVector(this.#restDirections, directionOffset) > 0 ? this.#endLength : 0;
			}

			// 중력은 월드 방향이라 물체의 돌림을 되돌린다. (세기는 월드 길이라 크기로 나눈다)
			const settings = this.#settingsList[position];
			const gravityScale = STEP_TIME * settings.gravityPower / frame.currentScale;
			rotateVectorInverse(this.#gravityVectors, directionOffset, frame.currentRotation, 0, settings.gravityDirection.x * gravityScale, settings.gravityDirection.y * gravityScale, settings.gravityDirection.z * gravityScale);
		}
	}

	//==============================================================================
	// 가운데 관절의 자리와 돌림 적어 두기.
	//==============================================================================
	#storeCenter(pose) {
		if (this.#centerJointIndex === null) {
			return;
		}
		pose.updateModelTransformPath(this.#centerJointIndex);
		const centerOffset = this.#centerJointIndex * POSE3D_JOINT_VALUE_COUNT;
		for (let valueIndex = 0; valueIndex < 7; ++valueIndex) {
			this.#centerValues[valueIndex] = pose.getModelValues()[centerOffset + valueIndex];
		}
	}

	//==============================================================================
	// 끝자리를 이번 갱신의 모델 공간으로 옮기기. (가운데 관절이 있으면 그것을 따라, 없으면 월드에서 제자리)
	//==============================================================================
	#carryTails(pose, frame, simulatedCount) {
		if (this.#centerJointIndex !== null) {
			pose.updateModelTransformPath(this.#centerJointIndex);
		}
		this.#carryTailList(this.#previousTails, pose.getModelValues(), frame, simulatedCount);
		this.#carryTailList(this.#currentTails, pose.getModelValues(), frame, simulatedCount);
	}

	//==============================================================================
	// 끝자리 목록 하나 옮기기.
	//==============================================================================
	#carryTailList(tails, modelValues, frame, simulatedCount) {
		for (let offset = 0; offset < simulatedCount * 3; offset += 3) {
			if (this.#centerJointIndex !== null) {
				const centerOffset = this.#centerJointIndex * POSE3D_JOINT_VALUE_COUNT;
				rotateVectorInverse(VECTORS, 0, this.#centerValues, 3, tails[offset] - this.#centerValues[0], tails[offset + 1] - this.#centerValues[1], tails[offset + 2] - this.#centerValues[2]);
				rotateVector(VECTORS, 0, modelValues, centerOffset + 3, VECTORS[0], VECTORS[1], VECTORS[2]);
				for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
					tails[offset + componentIndex] = modelValues[centerOffset + componentIndex] + VECTORS[componentIndex];
				}
				continue;
			}
			rotateVector(VECTORS, 0, frame.previousRotation, 0, tails[offset] * frame.previousScale, tails[offset + 1] * frame.previousScale, tails[offset + 2] * frame.previousScale);
			rotateVectorInverse(VECTORS, 0, frame.currentRotation, 0, frame.previousPosition[0] + VECTORS[0] - frame.currentPosition[0], frame.previousPosition[1] + VECTORS[1] - frame.currentPosition[1], frame.previousPosition[2] + VECTORS[2] - frame.currentPosition[2]);
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				tails[offset + componentIndex] = VECTORS[componentIndex] / frame.currentScale;
			}
		}
	}

	//==============================================================================
	// 한 걸음. (뿌리에서 끝으로, 다음 끝자리 쪽으로 ratio 만큼 간다. 적어 두는 걸음이면 끝자리를 바꾼다)
	//==============================================================================
	#step(modelValues, rootOffset, frame, simulatedCount, ratio, isStored) {
		// 관절 자리(0). 첫 관절은 받은 자세에서, 다음부터는 앞 관절의 끝이다.
		VECTORS[0] = modelValues[rootOffset];
		VECTORS[1] = modelValues[rootOffset + 1];
		VECTORS[2] = modelValues[rootOffset + 2];
		ROTATIONS[4] = 0;
		ROTATIONS[5] = 0;
		ROTATIONS[6] = 0;
		ROTATIONS[7] = 1;
		for (let position = 0; position < simulatedCount; ++position) {
			const settings = this.#settingsList[position];
			const tailOffset = position * 3;
			const length = this.#lengthList[position];
			const isBone = length >= POSE_MATH_EPSILON;
			if (isBone) {
				// 앞 관절이 돈 만큼 돌린 쉬는 방향(3).
				rotateVector(VECTORS, 3, ROTATIONS, 4, this.#restDirections[tailOffset], this.#restDirections[tailOffset + 1], this.#restDirections[tailOffset + 2]);
				const stiffnessScale = STEP_TIME * settings.stiffness / frame.currentScale;
				for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
					const currentTail = this.#currentTails[tailOffset + componentIndex];
					const inertia = (currentTail - this.#previousTails[tailOffset + componentIndex]) * (1 - settings.dragForce);
					const move = inertia + VECTORS[3 + componentIndex] * stiffnessScale + this.#gravityVectors[tailOffset + componentIndex];
					VECTORS[6 + componentIndex] = currentTail + move * ratio - VECTORS[componentIndex];
				}

				// 끝 방향(6). 길이를 지키고 충돌체 밖으로 돌린다.
				if (normalizeVector(VECTORS, 6) < POSE_MATH_EPSILON) {
					VECTORS[6] = VECTORS[3];
					VECTORS[7] = VECTORS[4];
					VECTORS[8] = VECTORS[5];
				}
				this.#resolveCollisions(frame, length, settings.hitRadius);
				writeRotationBetween(ROTATIONS, 0, VECTORS, 3, VECTORS, 6, null, 0);
				multiplyQuaternion(ROTATIONS, 4, ROTATIONS, 0, ROTATIONS, 4);
			}
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				const tailValue = isBone ? VECTORS[componentIndex] + VECTORS[6 + componentIndex] * length : VECTORS[componentIndex];
				if (isStored) {
					this.#previousTails[tailOffset + componentIndex] = this.#currentTails[tailOffset + componentIndex];
					this.#currentTails[tailOffset + componentIndex] = tailValue;
				}
				VECTORS[componentIndex] = tailValue;
			}
			for (let componentIndex = 0; componentIndex < 4; ++componentIndex) {
				this.#turnRotations[position * 4 + componentIndex] = ROTATIONS[4 + componentIndex];
			}
		}
	}

	//==============================================================================
	// 충돌체 밖으로 끝 방향(6) 돌리기. (관절 자리는 0)
	//==============================================================================
	#resolveCollisions(frame, length, hitRadius) {
		const colliderCount = this.#colliderIndexList !== null ? this.#colliderIndexList.length : frame.colliderCount;
		for (let passIndex = 0; passIndex < COLLISION_PASS_COUNT; ++passIndex) {
			let isPushed = false;
			for (let position = 0; position < colliderCount; ++position) {
				const colliderIndex = this.#colliderIndexList !== null ? this.#colliderIndexList[position] : position;
				if (colliderIndex >= 0 && colliderIndex < frame.colliderCount) {
					isPushed = SpringBoneChain3D.#pushFromCollider(frame.colliderValues, colliderIndex * COLLIDER_VALUE_COUNT, length, hitRadius) || isPushed;
				}
			}
			if (!isPushed) {
				return;
			}
		}
	}

	//==============================================================================
	// 충돌체 하나 밖으로 끝 방향(6) 돌리기. (밀었으면 참)
	// - 끝은 관절을 가운데로 한 뼈 길이의 구 위에 있다. 충돌체의 가장 가까운 점과의 거리가 반지름의 합이 되는 각까지 돌린다.
	//==============================================================================
	static #pushFromCollider(colliderValues, colliderOffset, length, hitRadius) {
		const radius = colliderValues[colliderOffset + 6] + hitRadius;
		if (!(radius > 0)) {
			return false;
		}
		const segmentX = colliderValues[colliderOffset + 3] - colliderValues[colliderOffset];
		const segmentY = colliderValues[colliderOffset + 4] - colliderValues[colliderOffset + 1];
		const segmentZ = colliderValues[colliderOffset + 5] - colliderValues[colliderOffset + 2];
		const segmentSquared = segmentX * segmentX + segmentY * segmentY + segmentZ * segmentZ;
		let isPushed = false;
		for (let iterationIndex = 0; iterationIndex < CAPSULE_ITERATION_COUNT; ++iterationIndex) {
			// 충돌체의 축에서 끝에 가장 가까운 점까지의 옮김. (관절 자리 기준 9)
			const differenceX = VECTORS[0] + VECTORS[6] * length - colliderValues[colliderOffset];
			const differenceY = VECTORS[1] + VECTORS[7] * length - colliderValues[colliderOffset + 1];
			const differenceZ = VECTORS[2] + VECTORS[8] * length - colliderValues[colliderOffset + 2];
			const along = segmentSquared > 0 ? System.Math.min(System.Math.max((differenceX * segmentX + differenceY * segmentY + differenceZ * segmentZ) / segmentSquared, 0), 1) : 0;
			const gapX = differenceX - segmentX * along;
			const gapY = differenceY - segmentY * along;
			const gapZ = differenceZ - segmentZ * along;
			if (gapX * gapX + gapY * gapY + gapZ * gapZ >= radius * radius * (1 - POSE_MATH_EPSILON)) {
				return isPushed;
			}
			VECTORS[9] = colliderValues[colliderOffset] + segmentX * along - VECTORS[0];
			VECTORS[10] = colliderValues[colliderOffset + 1] + segmentY * along - VECTORS[1];
			VECTORS[11] = colliderValues[colliderOffset + 2] + segmentZ * along - VECTORS[2];
			const distance = normalizeVector(VECTORS, 9);
			if (distance < POSE_MATH_EPSILON) {
				// 관절이 충돌체의 가운데에 있어 돌려도 거리가 같다.
				return isPushed;
			}
			isPushed = true;
			const cosine = (length * length + distance * distance - radius * radius) / (2 * length * distance);
			if (cosine <= -1) {
				// 어느 쪽으로 돌려도 닿는다. (가장 먼 쪽)
				VECTORS[6] = -VECTORS[9];
				VECTORS[7] = -VECTORS[10];
				VECTORS[8] = -VECTORS[11];
				return isPushed;
			}
			const sine = System.Math.sqrt(System.Math.max(1 - cosine * cosine, 0));
			const towards = VECTORS[6] * VECTORS[9] + VECTORS[7] * VECTORS[10] + VECTORS[8] * VECTORS[11];
			VECTORS[12] = VECTORS[6] - VECTORS[9] * towards;
			VECTORS[13] = VECTORS[7] - VECTORS[10] * towards;
			VECTORS[14] = VECTORS[8] - VECTORS[11] * towards;
			if (normalizeVector(VECTORS, 12) < POSE_MATH_EPSILON) {
				writePerpendicularVector(VECTORS, 12, VECTORS[9], VECTORS[10], VECTORS[11]);
			}
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				VECTORS[6 + componentIndex] = VECTORS[9 + componentIndex] * cosine + VECTORS[12 + componentIndex] * sine;
			}
		}
		return isPushed;
	}
}


//==============================================================================
// 스프링 본 모음. (모델 하나의 사슬과 충돌체)
// - 프레임마다 애니메이션과 IK 로 셈한 자세를 받아 사슬 관절의 회전을 고친다. 자세는 프레임마다 새로 셈한 것이어야 한다.
//   (고친 자세를 다시 주면 흔들린 자리가 새 쉬는 방향이 된다. Animator3D.update 는 늘 새로 셈한다)
// - 물체가 월드에서 움직이면 setModelTransform 을 update 앞에 부른다. 부르지 않으면 물체의 움직임은 흔들림에 들지 않는다.
//   순간 이동을 했으면 reset 을 부른다.
// - 조상 쪽 사슬부터 돌린다. (사슬 끝에 다른 사슬이 매달려도 된다)
//==============================================================================
/**
 * @example <caption>머리카락이 머리의 공에 걸려 흘러내리기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const createJoint = (name, parentIndex, x, y) => ({ name: name, parentIndex: parentIndex, translation: Vector3.create(x, y, 0), rotation: Quaternion.identity(), scale: Vector3.one() });
 * const skeleton = new Experimental.Skeleton3D([createJoint("head", null, 0, 1.5), createJoint("hair0", 0, 0.05, 0.12), createJoint("hair1", 1, 0.1, 0), createJoint("hair2", 2, 0.1, 0)]);
 * const springBoneSystem = new Experimental.SpringBoneSystem3D(skeleton);
 * springBoneSystem.addCollider(Experimental.SpringBoneCollider3D.createSphere(0, Vector3.zero(), 0.12));
 * const hairChain = new Experimental.SpringBoneChain3D(skeleton, [1, 2, 3]);
 * const settings = new Experimental.SpringBoneSettings3D();
 * settings.stiffness = 0.05;
 * settings.gravityPower = 0.5;
 * settings.hitRadius = 0.01;
 * hairChain.setSettings(settings);
 * springBoneSystem.addChain(hairChain);
 *
 * const pose = new Experimental.Pose3D(skeleton);
 * for (let frameIndex = 0; frameIndex < 300; ++frameIndex) {
 * 	pose.setToBind();
 * 	springBoneSystem.update(pose, 1 / 60);
 * }
 * const headPosition = pose.getModelPosition(0);
 * const hairPosition = pose.getModelPosition(3);
 * console.log(hairPosition.y < 1.5, hairPosition.distance(headPosition) >= 0.13 - 1e-6);
 */
export class SpringBoneSystem3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { SpringBoneCollider3D[] } */ #colliderList;
	/** @private @type { SpringBoneChain3D[] } */ #chainList; // 더한 차례.
	/** @private @type { SpringBoneChain3D[] } */ #orderedChainList; // 조상 쪽부터.
	/** @private @type { SpringBoneFrame3D } */ #frame;
	/** @private @type { number } */ #remainTime; // 걷고 남은 시간. (초)
	/** @private @type { number } */ #jointCount; // 관절 수. (없는 관절의 충돌체를 거른다)
	/** @private @type { boolean } */ #isTransformSet; // 물체의 자리를 한 번이라도 받았는지.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Skeleton3D } skeleton 뼈대. (사슬과 충돌체도 같은 뼈대의 관절 번호를 쓴다)
	 */
	constructor(skeleton) {
		super();
		this.#colliderList = [];
		this.#chainList = [];
		this.#orderedChainList = [];
		this.#frame = new SpringBoneFrame3D();
		this.#remainTime = 0;
		this.#isTransformSet = false;
		this.#jointCount = skeleton.getJointCount();
	}

	//==============================================================================
	// VRM 의 glTF JSON 에서 짓기. (정적, extensions.VRMC_springBone 1.0 의 공과 캡슐 충돌체, 충돌체 묶음, 스프링, center)
	//==============================================================================
	/**
	 * @param { Skeleton3D } skeleton 그 파일의 모델에서 지은 뼈대. (Skeleton3D.createFromModel, 노드 번호 = 관절 번호)
	 * @param { object } json glTF JSON. (SkinnedModel.readGlbChunks 의 json)
	 * @returns { SpringBoneSystem3D | null } 새 모음. (확장이 없으면 null, 관절이 차례로 자손이 아닌 스프링은 돌지 않는다)
	 */
	static createFromVrmJson(skeleton, json) {
		const extension = json.extensions ? json.extensions.VRMC_springBone : undefined;
		if (!extension) {
			return null;
		}
		const readVector = (values) => (values ? Vector3.create(values[0], values[1], values[2]) : Vector3.zero());
		const readNumber = (value, defaultValue) => (value !== undefined ? value : defaultValue);
		const springBoneSystem = new SpringBoneSystem3D(skeleton);
		for (const collider of extension.colliders || []) {
			const shape = collider.shape || {};
			if (shape.capsule) {
				springBoneSystem.addCollider(SpringBoneCollider3D.createCapsule(collider.node, readVector(shape.capsule.offset), readVector(shape.capsule.tail), readNumber(shape.capsule.radius, 0)));
			}
			else {
				const sphere = shape.sphere || {};
				springBoneSystem.addCollider(SpringBoneCollider3D.createSphere(collider.node, readVector(sphere.offset), readNumber(sphere.radius, 0)));
			}
		}
		for (const spring of extension.springs || []) {
			const jointList = spring.joints || [];
			const chain = new SpringBoneChain3D(skeleton, jointList.map((joint) => joint.node));
			for (let position = 0; position < jointList.length; ++position) {
				const joint = jointList[position];
				const settings = new SpringBoneSettings3D();
				settings.stiffness = readNumber(joint.stiffness, settings.stiffness);
				settings.gravityPower = readNumber(joint.gravityPower, settings.gravityPower);
				settings.gravityDirection = joint.gravityDir ? readVector(joint.gravityDir) : settings.gravityDirection;
				settings.dragForce = readNumber(joint.dragForce, settings.dragForce);
				settings.hitRadius = readNumber(joint.hitRadius, settings.hitRadius);
				chain.setJointSettings(position, settings);
			}
			const colliderIndexList = [];
			for (const groupIndex of spring.colliderGroups || []) {
				const colliderGroup = (extension.colliderGroups || [])[groupIndex];
				for (const colliderIndex of colliderGroup ? colliderGroup.colliders : []) {
					if (!colliderIndexList.includes(colliderIndex)) {
						colliderIndexList.push(colliderIndex);
					}
				}
			}
			chain.setColliderIndices(colliderIndexList);
			if (spring.center !== undefined && spring.center >= 0 && spring.center < skeleton.getJointCount()) {
				chain.setCenterJoint(spring.center);
			}
			springBoneSystem.addChain(chain);
		}
		return springBoneSystem;
	}

	//==============================================================================
	// 충돌체 더하기.
	//==============================================================================
	/**
	 * @param { SpringBoneCollider3D } collider 충돌체.
	 * @returns { number } 충돌체 번호. (0 부터)
	 */
	addCollider(collider) {
		this.#colliderList.push(collider);
		this.#frame.colliderValues = new System.Float64Array(this.#colliderList.length * COLLIDER_VALUE_COUNT);
		this.#frame.colliderCount = this.#colliderList.length;
		return this.#colliderList.length - 1;
	}

	//==============================================================================
	// 충돌체 목록 반환.
	//==============================================================================
	/**
	 * @returns { SpringBoneCollider3D[] } 충돌체 목록. (복사본이 아니니 고치지 않는다)
	 */
	getColliders() {
		return this.#colliderList;
	}

	//==============================================================================
	// 사슬 더하기.
	//==============================================================================
	/**
	 * @param { SpringBoneChain3D } chain 사슬.
	 * @returns { number } 사슬 번호. (0 부터)
	 */
	addChain(chain) {
		this.#chainList.push(chain);
		let insertIndex = this.#orderedChainList.length;
		while (insertIndex > 0 && this.#orderedChainList[insertIndex - 1].getRootDepth() > chain.getRootDepth()) {
			insertIndex -= 1;
		}
		this.#orderedChainList.splice(insertIndex, 0, chain);
		return this.#chainList.length - 1;
	}

	//==============================================================================
	// 사슬 목록 반환.
	//==============================================================================
	/**
	 * @returns { SpringBoneChain3D[] } 더한 차례의 사슬 목록. (복사본이 아니니 넣고 빼지 않는다)
	 */
	getChains() {
		return this.#chainList;
	}

	//==============================================================================
	// 물체의 월드 자리 설정. (update 앞에, 움직일 때마다)
	//==============================================================================
	/**
	 * @param { Vector3 } position 월드 자리.
	 * @param { Quaternion } rotation 월드 돌림. (단위 쿼터니언)
	 * @param { number } scale 크기. (세 축이 같은 크기, 0 보다 커야 한다, 기본 1)
	 */
	setModelTransform(position, rotation, scale = 1) {
		const frame = this.#frame;
		frame.currentPosition[0] = position.x;
		frame.currentPosition[1] = position.y;
		frame.currentPosition[2] = position.z;
		frame.currentRotation[0] = rotation.x;
		frame.currentRotation[1] = rotation.y;
		frame.currentRotation[2] = rotation.z;
		frame.currentRotation[3] = rotation.w;
		frame.currentScale = scale > 0 ? scale : 1;
		if (!this.#isTransformSet) {
			// 처음 받은 자리까지는 움직인 것이 아니다.
			this.#isTransformSet = true;
			this.#storeModelTransform();
		}
	}

	//==============================================================================
	// 물체의 지금 자리를 앞 자리로 적어 두기.
	//==============================================================================
	#storeModelTransform() {
		const frame = this.#frame;
		frame.previousPosition.set(frame.currentPosition);
		frame.previousRotation.set(frame.currentRotation);
		frame.previousScale = frame.currentScale;
	}

	//==============================================================================
	// 멈춘 자리에서 다시 시작. (순간 이동이나 장면을 바꾼 뒤, 다음 갱신이 받은 자세에서 시작한다)
	//==============================================================================
	reset() {
		this.#remainTime = 0;
		for (const chain of this.#chainList) {
			chain.reset();
		}
	}

	//==============================================================================
	// 갱신. (자세의 사슬 관절 회전을 고친다)
	//==============================================================================
	/**
	 * @param { Pose3D } pose 이번 프레임에 셈한 자세.
	 * @param { number } deltaTime 지난 프레임부터의 시간. (초, 음수면 0 으로 본다)
	 */
	update(pose, deltaTime) {
		const frame = this.#frame;
		this.#remainTime += deltaTime > 0 ? deltaTime : 0;
		let stepCount = System.Math.floor(this.#remainTime / STEP_TIME + STEP_COUNT_TOLERANCE);
		if (stepCount > MAXIMUM_STEP_COUNT) {
			stepCount = MAXIMUM_STEP_COUNT;
			this.#remainTime = 0;
		}
		else {
			this.#remainTime = System.Math.max(this.#remainTime - stepCount * STEP_TIME, 0);
		}
		frame.stepCount = stepCount;
		frame.remainRatio = System.Math.min(this.#remainTime / STEP_TIME, 1);
		this.#updateColliders(pose);
		for (const chain of this.#orderedChainList) {
			chain.update(pose, frame);
		}
		this.#storeModelTransform();
	}

	//==============================================================================
	// 충돌체의 모델 공간 자리 셈하기.
	//==============================================================================
	#updateColliders(pose) {
		const colliderValues = this.#frame.colliderValues;
		const modelValues = pose.getModelValues();
		for (let colliderIndex = 0; colliderIndex < this.#colliderList.length; ++colliderIndex) {
			const collider = this.#colliderList[colliderIndex];
			const jointIndex = collider.getJointIndex();
			const valueOffset = colliderIndex * COLLIDER_VALUE_COUNT;
			if (!(jointIndex >= 0 && jointIndex < this.#jointCount)) {
				// 없는 관절의 충돌체는 닿지 않게 한다.
				colliderValues.fill(0, valueOffset, valueOffset + 6);
				colliderValues[valueOffset + 6] = -System.Infinity;
				continue;
			}
			pose.updateModelTransformPath(jointIndex);
			const jointOffset = jointIndex * POSE3D_JOINT_VALUE_COUNT;
			const scaleX = modelValues[jointOffset + 7];
			const scaleY = modelValues[jointOffset + 8];
			const scaleZ = modelValues[jointOffset + 9];
			const offset = collider.getOffset();
			const tail = collider.getTail();
			rotateVector(colliderValues, valueOffset, modelValues, jointOffset + 3, scaleX * offset.x, scaleY * offset.y, scaleZ * offset.z);
			if (tail !== null) {
				rotateVector(colliderValues, valueOffset + 3, modelValues, jointOffset + 3, scaleX * tail.x, scaleY * tail.y, scaleZ * tail.z);
			}
			else {
				colliderValues.copyWithin(valueOffset + 3, valueOffset, valueOffset + 3);
			}
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				colliderValues[valueOffset + componentIndex] += modelValues[jointOffset + componentIndex];
				colliderValues[valueOffset + 3 + componentIndex] += modelValues[jointOffset + componentIndex];
			}
			colliderValues[valueOffset + 6] = collider.getRadius() * System.Math.max(System.Math.abs(scaleX), System.Math.abs(scaleY), System.Math.abs(scaleZ));
		}
	}
}
