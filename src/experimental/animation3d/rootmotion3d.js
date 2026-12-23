//==============================================================================
// 뿌리 옮김 꺼내기. (안쪽용, 뿌리 관절의 옮김과 위 축 돌림을 클립에서 떼어 낸다)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 클립의 자취는 첫 자세를 기준으로 한 변환 C(t) = (위 축 돌림, 옮김)이다. 자세에서는 C(t) 를 거꾸로 걸어 몸을 제자리에 두고,
//   프레임마다의 옮김은 C(앞 시각)의 역 x C(지금 시각)이다. 다 이으면 클립의 자취와 같다.
// - 돌림은 반각의 사인과 코사인으로 들어, 잇고 뒤집는 데 삼각 함수를 쓰지 않는다.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { POSE3D_JOINT_VALUE_COUNT } from "./skeleton3d.js";
import { multiplyQuaternion, multiplyConjugateQuaternion, normalizeQuaternion, rotateVector, rotateVectorInverse } from "./posemath3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 자취 변환 하나의 칸 수. (옮김 x y z, 반각 사인, 반각 코사인)
const TRACE_VALUE_COUNT = 5;

// 셈에 쓰는 자리. (자취 변환들)
const TRACE_PREVIOUS = 0;
const TRACE_CURRENT = 5;
const TRACE_LOOP = 10;
const TRACE_POWER = 15;
const TRACE_RESULT = 20;
const TRACE_SCRATCH = 25;


//==============================================================================
// 뿌리 옮김 꺼내기.
//==============================================================================
export class RootMotionExtractor3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #jointIndex;
	/** @private @type { Float64Array } */ #parentValues; // 뿌리 관절 부모의 모델 공간 값. (처음 자세)
	/** @type { boolean } */ isHorizontal; // 가로(xz)를 꺼내는지.
	/** @type { boolean } */ isVertical; // 세로(y)를 꺼내는지.
	/** @type { boolean } */ isRotation; // 위 축 돌림을 꺼내는지.
	/** @private @type { Float64Array } */ #localValues; // 푼 관절 값. (다시 쓴다)
	/** @private @type { Float64Array } */ #startValues; // 첫 자세의 모델 공간 자리(3)와 돌림(4).
	/** @private @type { Float64Array } */ #modelValues; // 지금 자세의 모델 공간 자리(3)와 돌림(4).
	/** @private @type { Float64Array } */ #traceValues; // 자취 변환들.
	/** @type { Float64Array } */ motion; // calculateMotion 의 결과. (옮김 x y z, 위 축 돌림 라디안)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Pose3D } bindPose 처음 자세. (부모의 모델 공간 값을 읽는다)
	 * @param { number } jointIndex 뿌리 관절 번호.
	 */
	constructor(bindPose, jointIndex) {
		super();
		this.#jointIndex = jointIndex;
		this.#parentValues = new System.Float64Array(POSE3D_JOINT_VALUE_COUNT);
		this.#parentValues[6] = 1;
		this.#parentValues.fill(1, 7, 10);
		const parentIndex = bindPose.getSkeleton().getParentIndex(jointIndex);
		if (parentIndex !== null) {
			bindPose.updateModelTransformPath(parentIndex);
			const parentOffset = parentIndex * POSE3D_JOINT_VALUE_COUNT;
			this.#parentValues.set(bindPose.getModelValues().subarray(parentOffset, parentOffset + POSE3D_JOINT_VALUE_COUNT));
		}
		this.isHorizontal = true;
		this.isVertical = false;
		this.isRotation = true;
		this.#localValues = new System.Float64Array(POSE3D_JOINT_VALUE_COUNT);
		this.#startValues = new System.Float64Array(7);
		this.#modelValues = new System.Float64Array(7);
		this.#traceValues = new System.Float64Array(TRACE_VALUE_COUNT * 6);
		this.motion = new System.Float64Array(4);
	}

	//==============================================================================
	// 뿌리 관절 번호 반환.
	//==============================================================================
	/**
	 * @returns { number } 관절 번호.
	 */
	getJointIndex() {
		return this.#jointIndex;
	}

	//==============================================================================
	// 부모 기준 값을 모델 공간으로. (자리 3, 돌림 4)
	//==============================================================================
	#writeModelValues(out, values, offset) {
		const parentValues = this.#parentValues;
		rotateVector(out, 0, parentValues, 3, parentValues[7] * values[offset], parentValues[8] * values[offset + 1], parentValues[9] * values[offset + 2]);
		out[0] = parentValues[0] + out[0];
		out[1] = parentValues[1] + out[1];
		out[2] = parentValues[2] + out[2];
		multiplyQuaternion(out, 3, parentValues, 3, values, offset + 3);
	}

	//==============================================================================
	// 클립 첫 자세의 모델 공간 값 읽기.
	//==============================================================================
	#readStart(clip) {
		clip.sampleJoint(0, this.#jointIndex, this.#localValues, 0);
		this.#writeModelValues(this.#startValues, this.#localValues, 0);
	}

	//==============================================================================
	// 지금 모델 공간 값에서 자취 변환 셈하기. (첫 자세의 값은 읽어 둔 것)
	//==============================================================================
	#writeTrace(traceOffset) {
		const startValues = this.#startValues;
		const modelValues = this.#modelValues;
		const traceValues = this.#traceValues;

		// 첫 자세에서 지금 자세로 가는 돌림의 위 축 비틀림.
		let sine = 0;
		let cosine = 1;
		if (this.isRotation) {
			sine = modelValues[4] * startValues[6] - modelValues[6] * startValues[4] + modelValues[3] * startValues[5] - modelValues[5] * startValues[3];
			cosine = modelValues[6] * startValues[6] + modelValues[3] * startValues[3] + modelValues[4] * startValues[4] + modelValues[5] * startValues[5];
			const length = System.Math.sqrt(sine * sine + cosine * cosine);
			if (length > 0) {
				sine = sine / length;
				cosine = cosine / length;
			}
			else {
				sine = 0;
				cosine = 1;
			}
		}
		traceValues[traceOffset + 3] = sine;
		traceValues[traceOffset + 4] = cosine;
		traceValues[traceOffset] = 0;
		traceValues[traceOffset + 2] = 0;
		if (this.isHorizontal) {
			const turnCosine = cosine * cosine - sine * sine;
			const turnSine = 2 * sine * cosine;
			traceValues[traceOffset] = modelValues[0] - (startValues[0] * turnCosine + startValues[2] * turnSine);
			traceValues[traceOffset + 2] = modelValues[2] - (startValues[2] * turnCosine - startValues[0] * turnSine);
		}
		traceValues[traceOffset + 1] = this.isVertical ? modelValues[1] - startValues[1] : 0;
	}

	//==============================================================================
	// 클립 안의 몫에서 자취 변환 읽기.
	//==============================================================================
	#readTrace(clip, cycleRatio, traceOffset) {
		clip.sampleJoint(cycleRatio, this.#jointIndex, this.#localValues, 0);
		this.#writeModelValues(this.#modelValues, this.#localValues, 0);
		this.#writeTrace(traceOffset);
	}

	//==============================================================================
	// 자취 변환 잇기. (결과 = 왼쪽 x 오른쪽)
	//==============================================================================
	#multiplyTrace(outOffset, leftOffset, rightOffset) {
		const traceValues = this.#traceValues;
		const leftSine = traceValues[leftOffset + 3];
		const leftCosine = traceValues[leftOffset + 4];
		const rightSine = traceValues[rightOffset + 3];
		const rightCosine = traceValues[rightOffset + 4];
		const turnCosine = leftCosine * leftCosine - leftSine * leftSine;
		const turnSine = 2 * leftSine * leftCosine;
		const x = traceValues[leftOffset] + (traceValues[rightOffset] * turnCosine + traceValues[rightOffset + 2] * turnSine);
		const y = traceValues[leftOffset + 1] + traceValues[rightOffset + 1];
		const z = traceValues[leftOffset + 2] + (traceValues[rightOffset + 2] * turnCosine - traceValues[rightOffset] * turnSine);
		traceValues[outOffset] = x;
		traceValues[outOffset + 1] = y;
		traceValues[outOffset + 2] = z;
		traceValues[outOffset + 3] = leftSine * rightCosine + leftCosine * rightSine;
		traceValues[outOffset + 4] = leftCosine * rightCosine - leftSine * rightSine;
	}

	//==============================================================================
	// 자취 변환 뒤집기. (제자리)
	//==============================================================================
	#invertTrace(offset) {
		const traceValues = this.#traceValues;
		const sine = -traceValues[offset + 3];
		const cosine = traceValues[offset + 4];
		const turnCosine = cosine * cosine - sine * sine;
		const turnSine = 2 * sine * cosine;
		const x = -traceValues[offset];
		const z = -traceValues[offset + 2];
		traceValues[offset] = x * turnCosine + z * turnSine;
		traceValues[offset + 1] = -traceValues[offset + 1];
		traceValues[offset + 2] = z * turnCosine - x * turnSine;
		traceValues[offset + 3] = sine;
	}

	//==============================================================================
	// 변환 하나를 단위 변환으로.
	//==============================================================================
	#clearTrace(offset) {
		this.#traceValues.fill(0, offset, offset + TRACE_VALUE_COUNT);
		this.#traceValues[offset + 4] = 1;
	}

	//==============================================================================
	// 두 정규화 시간 사이의 옮김 셈하기. (결과는 motion, 앞 시각의 몸 방향이 기준)
	//==============================================================================
	/**
	 * @param { AnimationClip3D } clip 클립.
	 * @param { number } previousTime 앞 정규화 시간.
	 * @param { number } currentTime 지금 정규화 시간. (앞보다 작으면 거꾸로 간 것)
	 */
	calculateMotion(clip, previousTime, currentTime) {
		this.#readStart(clip);
		this.#readTrace(clip, clip.calculateCycleRatio(previousTime), TRACE_PREVIOUS);
		this.#readTrace(clip, clip.calculateCycleRatio(currentTime), TRACE_CURRENT);
		this.#invertTrace(TRACE_PREVIOUS);

		// 넘은 바퀴 수만큼 한 바퀴의 변환을 곱한다.
		let loopCount = clip.isLoop() ? System.Math.floor(currentTime + clip.getCycleOffset()) - System.Math.floor(previousTime + clip.getCycleOffset()) : 0;
		this.#clearTrace(TRACE_RESULT);
		if (loopCount !== 0) {
			this.#readTrace(clip, 1, TRACE_LOOP);
			if (loopCount < 0) {
				this.#invertTrace(TRACE_LOOP);
				loopCount = -loopCount;
			}
			this.#multiplyLoopPower(loopCount);
		}
		this.#multiplyTrace(TRACE_RESULT, TRACE_PREVIOUS, TRACE_RESULT);
		this.#multiplyTrace(TRACE_RESULT, TRACE_RESULT, TRACE_CURRENT);
		const traceValues = this.#traceValues;
		const sine = traceValues[TRACE_RESULT + 3];
		const cosine = traceValues[TRACE_RESULT + 4];
		this.motion[0] = traceValues[TRACE_RESULT];
		this.motion[1] = traceValues[TRACE_RESULT + 1];
		this.motion[2] = traceValues[TRACE_RESULT + 2];
		this.motion[3] = cosine < 0 ? 2 * System.Math.atan2(-sine, -cosine) : 2 * System.Math.atan2(sine, cosine);
	}

	//==============================================================================
	// 한 바퀴의 변환을 여러 번 곱해 결과 자리에 적기. (두 배씩)
	//==============================================================================
	#multiplyLoopPower(loopCount) {
		const traceValues = this.#traceValues;
		traceValues.copyWithin(TRACE_POWER, TRACE_LOOP, TRACE_LOOP + TRACE_VALUE_COUNT);
		let remainingCount = loopCount;
		while (remainingCount >= 1) {
			if (remainingCount % 2 >= 1) {
				this.#multiplyTrace(TRACE_RESULT, TRACE_RESULT, TRACE_POWER);
			}
			remainingCount = System.Math.floor(remainingCount / 2);
			this.#multiplyTrace(TRACE_SCRATCH, TRACE_POWER, TRACE_POWER);
			traceValues.copyWithin(TRACE_POWER, TRACE_SCRATCH, TRACE_SCRATCH + TRACE_VALUE_COUNT);
		}
	}

	//==============================================================================
	// 푼 자세에서 옮김을 빼 제자리에 두기.
	//==============================================================================
	/**
	 * @param { AnimationClip3D } clip 자세를 푼 클립.
	 * @param { Pose3D } pose 그 클립에서 막 푼 자세. (뿌리 관절만 고친다)
	 */
	removeMotion(clip, pose) {
		const values = pose.getValues();
		const offset = this.#jointIndex * POSE3D_JOINT_VALUE_COUNT;
		const parentValues = this.#parentValues;
		const modelValues = this.#modelValues;
		const localValues = this.#localValues;
		this.#readStart(clip);
		this.#writeModelValues(modelValues, values, offset);
		this.#writeTrace(TRACE_CURRENT);
		const traceValues = this.#traceValues;

		// 자취를 거꾸로 건 모델 공간 자리와 돌림.
		const sine = -traceValues[TRACE_CURRENT + 3];
		const cosine = traceValues[TRACE_CURRENT + 4];
		const turnCosine = cosine * cosine - sine * sine;
		const turnSine = 2 * sine * cosine;
		const x = modelValues[0] - traceValues[TRACE_CURRENT];
		const y = modelValues[1] - traceValues[TRACE_CURRENT + 1];
		const z = modelValues[2] - traceValues[TRACE_CURRENT + 2];
		localValues[0] = 0;
		localValues[1] = sine;
		localValues[2] = 0;
		localValues[3] = cosine;
		multiplyQuaternion(modelValues, 3, localValues, 0, modelValues, 3);

		// 부모 기준으로 되돌린다.
		rotateVectorInverse(modelValues, 0, parentValues, 3, x * turnCosine + z * turnSine - parentValues[0], y - parentValues[1], z * turnCosine - x * turnSine - parentValues[2]);
		for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
			const parentScale = parentValues[7 + componentIndex];
			values[offset + componentIndex] = parentScale !== 0 ? modelValues[componentIndex] / parentScale : 0;
		}
		multiplyConjugateQuaternion(values, offset + 3, parentValues, 3, modelValues, 3);
		normalizeQuaternion(values, offset + 3);
	}
}
