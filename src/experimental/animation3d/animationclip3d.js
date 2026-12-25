//==============================================================================
// 3D 애니메이션 클립. (모델의 클립을 정규화 시간으로 읽어 자세로 푼다, 사건, 더하기 클립)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 재생 상태를 갖지 않는다. 클립 하나를 애니메이터 여럿이 나눠 쓴다.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { CUBIC_SPLINE_GROUP_COUNT, sampleCubicSpline } from "../../graphics3d/cubicspline.js";
import { POSE3D_JOINT_VALUE_COUNT } from "./skeleton3d.js";
import { multiplyConjugateQuaternion, normalizeQuaternion, slerpQuaternion } from "./posemath3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 트랙의 종류. (값은 관절 칸에서의 첫 자리)
const TRACK_TRANSLATION = 0;
const TRACK_ROTATION = 3;
const TRACK_SCALE = 7;
const TRACK_MORPH = -1;

// 관절마다 이동, 회전, 크기 트랙을 찾는 표의 칸 수.
const TRACK_LOOKUP_COUNT = 3;


//==============================================================================
// 클립의 사건. (정한 시각에 낼 이름)
//==============================================================================
/**
 * @example <caption>걷기에 발 디딤 사건 둘 달기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const skeleton = new Experimental.Skeleton3D([{ name: "root", parentIndex: null, translation: Vector3.zero(), rotation: Quaternion.identity(), scale: Vector3.one() }]);
 * const walkClip = new Experimental.AnimationClip3D(skeleton, "walk", 1.2, []);
 * walkClip.addEvent("rightFoot", 0.7);
 * walkClip.addEvent("leftFoot", 0.1);
 * console.log(walkClip.getEvents().map((event) => event.getName() + " " + event.getTime()).join(", "));
 */
export class AnimationClipEvent3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { string } */ #name;
	/** @private @type { number } */ #time;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { string } name 사건 이름.
	 * @param { number } time 클립 시각. (초)
	 */
	constructor(name, time) {
		super();
		this.#name = name;
		this.#time = time;
	}

	//==============================================================================
	// 사건 이름 반환.
	//==============================================================================
	/**
	 * @returns { string } 사건 이름.
	 */
	getName() {
		return this.#name;
	}

	//==============================================================================
	// 사건 시각 반환.
	//==============================================================================
	/**
	 * @returns { number } 클립 시각. (초)
	 */
	getTime() {
		return this.#time;
	}
}


//==============================================================================
// 3D 애니메이션 클립.
// - 시각은 정규화 시간(1 이 한 바퀴)으로 준다. 되풀이하면(기본) 소수부만 쓰고, 아니면 0 ~ 1 로 자른다.
// - 키 사이는 SkinnedModel 의 재생과 같다. (LINEAR 는 이동과 크기가 선형이고 회전이 구면 선형, STEP 은 앞 키의 값, CUBICSPLINE 은 접선을 쓰는 에르미트이고 회전은 셈한 뒤 정규화) 트랙이 없는 관절은 뼈대의 처음 자세다.
// - 발을 맞추는 시작 어긋남(setCycleOffset): 왼발로 시작하는 클립과 오른발로 시작하는 클립을 섞을 때 한쪽을 반 바퀴 민다.
//==============================================================================
/**
 * @example <caption>관절 하나가 1 초에 2 만큼 가는 클립 읽기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const skeleton = new Experimental.Skeleton3D([{ name: "root", parentIndex: null, translation: Vector3.zero(), rotation: Quaternion.identity(), scale: Vector3.one() }]);
 * const slideClip = new Experimental.AnimationClip3D(skeleton, "slide", 1, [{ nodeIndex: 0, path: "translation", times: [0, 1], values: [0, 0, 0, 2, 0, 0] }]);
 * const pose = new Experimental.Pose3D(skeleton);
 * slideClip.sample(1.25, pose);
 * console.log(pose.getJointTranslation(0).x);
 * slideClip.setLoop(false);
 * slideClip.sample(1.25, pose);
 * console.log(pose.getJointTranslation(0).x);
 */
export class AnimationClip3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Skeleton3D } */ #skeleton;
	/** @private @type { string } */ #name;
	/** @private @type { number } */ #duration;
	/** @private @type { boolean } */ #isLoop;
	/** @private @type { number } */ #cycleOffset;
	/** @private @type { boolean } */ #isAdditive;
	/** @private @type { ArrayLike<number>[] } */ #timeTableList; // 서로 다른 키 시각 배열. (트랙들이 나눠 쓴다)
	/** @private @type { { jointIndex: number, kind: number, timeTableIndex: number, componentCount: number, slotIndex: number, values: ArrayLike<number>, interpolation: string }[] } */ #trackList; // 시각 배열 차례로 모은 트랙.
	/** @private @type { Int32Array } */ #trackLookup; // 관절마다 이동, 회전, 크기 트랙의 번호. (없으면 -1)
	/** @private @type { AnimationClipEvent3D[] } */ #eventList; // 시각 차례.
	/** @private @type { AnimationClip3D | null } */ #additiveClip; // 제 첫 자세를 기준으로 바꾼 더하기 클립. (처음 쓸 때 짓는다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Skeleton3D } skeleton 뼈대.
	 * @param { string } name 클립 이름.
	 * @param { number } duration 길이. (초)
	 * @param { { nodeIndex: number, path: string, times: ArrayLike<number>, values: ArrayLike<number>, interpolation?: string }[] } channelList 채널 목록. (SkinnedModel.getAnimationList 의 channels 와 같은 꼴, path 는 translation, rotation, scale, weights. interpolation 은 glTF 의 "LINEAR"(기본), "STEP", "CUBICSPLINE" 이고 CUBICSPLINE 의 values 는 키마다 들어오는 접선, 값, 나가는 접선. 배열을 베끼지 않는다. 같은 관절의 같은 path 가 여럿이면 마지막 것)
	 */
	constructor(skeleton, name, duration, channelList) {
		super();
		this.#skeleton = skeleton;
		this.#name = name;
		this.#duration = System.Math.max(duration, 0);
		this.#isLoop = true;
		this.#cycleOffset = 0;
		this.#isAdditive = false;
		this.#timeTableList = [];
		this.#trackList = [];
		this.#trackLookup = new System.Int32Array(skeleton.getJointCount() * TRACK_LOOKUP_COUNT);
		this.#eventList = [];
		this.#additiveClip = null;

		const morphSlotList = skeleton.getMorphSlots();
		const trackList = [];
		for (const channel of channelList) {
			if (channel.nodeIndex < 0 || channel.nodeIndex >= skeleton.getJointCount() || channel.times.length === 0) {
				continue;
			}
			let kind = TRACK_MORPH;
			let componentCount = 0;
			let slotIndex = -1;
			if (channel.path === "translation") {
				kind = TRACK_TRANSLATION;
				componentCount = 3;
			}
			else if (channel.path === "rotation") {
				kind = TRACK_ROTATION;
				componentCount = 4;
			}
			else if (channel.path === "scale") {
				kind = TRACK_SCALE;
				componentCount = 3;
			}
			else if (channel.path === "weights") {
				slotIndex = morphSlotList.findIndex((morphSlot) => morphSlot.jointIndex === channel.nodeIndex);
				componentCount = slotIndex >= 0 ? morphSlotList[slotIndex].count : 0;
			}
			const interpolation = channel.interpolation === "STEP" || channel.interpolation === "CUBICSPLINE" ? channel.interpolation : "LINEAR";
			const groupCount = interpolation === "CUBICSPLINE" ? CUBIC_SPLINE_GROUP_COUNT : 1;
			if (componentCount === 0 || channel.values.length < channel.times.length * componentCount * groupCount) {
				continue;
			}
			const track = { jointIndex: channel.nodeIndex, kind: kind, timeTableIndex: this.#findTimeTable(channel.times), componentCount: componentCount, slotIndex: slotIndex, values: channel.values, interpolation: interpolation };
			const sameTrackIndex = trackList.findIndex((other) => other.jointIndex === track.jointIndex && other.kind === track.kind);
			if (sameTrackIndex >= 0) {
				trackList[sameTrackIndex] = track;
			}
			else {
				trackList.push(track);
			}
		}

		// 시각 배열이 같은 트랙끼리 모은다. (키 찾기를 배열마다 한 번만 한다)
		for (let timeTableIndex = 0; timeTableIndex < this.#timeTableList.length; ++timeTableIndex) {
			for (const track of trackList) {
				if (track.timeTableIndex === timeTableIndex) {
					this.#trackList.push(track);
				}
			}
		}
		this.#trackLookup.fill(-1);
		for (let trackIndex = 0; trackIndex < this.#trackList.length; ++trackIndex) {
			const track = this.#trackList[trackIndex];
			if (track.kind !== TRACK_MORPH) {
				this.#trackLookup[track.jointIndex * TRACK_LOOKUP_COUNT + AnimationClip3D.#getLookupOffset(track.kind)] = trackIndex;
			}
		}
	}

	//==============================================================================
	// 모델의 클립 하나로 짓기. (정적)
	//==============================================================================
	/**
	 * @param { Skeleton3D } skeleton 그 모델에서 지은 뼈대.
	 * @param { SkinnedModel } skinnedModel 클립을 가진 모델.
	 * @param { string } animationName 클립 이름. (같은 이름이 여럿이면 마지막 것, SkinnedModel.playAnimation 과 같다)
	 * @returns { AnimationClip3D | null } 새 클립. (그 이름이 없으면 null)
	 * @example <caption>여우의 걷기를 반 바퀴 자리에서 읽어 모델에 걸기</caption>
	 * import { SkinnedModel } from "./import.js";
	 * import * as Experimental from "./src/experimental/experimental.js";
	 *
	 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
	 * const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	 * skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	 * const skeleton = Experimental.Skeleton3D.createFromModel(skinnedModel);
	 * const walkClip = Experimental.AnimationClip3D.createFromModel(skeleton, skinnedModel, "Walk");
	 * const pose = new Experimental.Pose3D(skeleton);
	 * walkClip.sample(0.5, pose);
	 * pose.applyTo(skinnedModel);
	 * console.log(walkClip.getDuration().toFixed(3), skinnedModel.getSkinList()[0].jointMatrixArray[12].toFixed(3));
	 */
	static createFromModel(skeleton, skinnedModel, animationName) {
		let foundAnimation = null;
		for (const animation of skinnedModel.getAnimationList()) {
			if (animation.name === animationName) {
				foundAnimation = animation;
			}
		}
		if (foundAnimation === null) {
			return null;
		}
		return new AnimationClip3D(skeleton, foundAnimation.name, foundAnimation.duration, foundAnimation.channels);
	}

	//==============================================================================
	// 표에서의 자리. (이동 0, 회전 1, 크기 2)
	//==============================================================================
	static #getLookupOffset(kind) {
		if (kind === TRACK_TRANSLATION) {
			return 0;
		}
		return kind === TRACK_ROTATION ? 1 : 2;
	}

	//==============================================================================
	// 같은 키 시각 배열 찾기. (없으면 넣고 그 번호)
	//==============================================================================
	#findTimeTable(times) {
		for (let timeTableIndex = 0; timeTableIndex < this.#timeTableList.length; ++timeTableIndex) {
			const timeTable = this.#timeTableList[timeTableIndex];
			if (timeTable.length !== times.length) {
				continue;
			}
			let isSame = true;
			for (let keyIndex = 0; keyIndex < times.length; ++keyIndex) {
				if (timeTable[keyIndex] !== times[keyIndex]) {
					isSame = false;
					break;
				}
			}
			if (isSame) {
				return timeTableIndex;
			}
		}
		this.#timeTableList.push(times);
		return this.#timeTableList.length - 1;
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
	// 이름 반환.
	//==============================================================================
	/**
	 * @returns { string } 클립 이름.
	 */
	getName() {
		return this.#name;
	}

	//==============================================================================
	// 길이 반환.
	//==============================================================================
	/**
	 * @returns { number } 길이. (초)
	 */
	getDuration() {
		return this.#duration;
	}

	//==============================================================================
	// 되풀이 여부 설정.
	//==============================================================================
	/**
	 * @param { boolean } isLoop 되풀이하면 참. (기본 참, 아니면 끝 자세에 머문다)
	 */
	setLoop(isLoop) {
		this.#isLoop = isLoop;
	}

	//==============================================================================
	// 되풀이 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 되풀이하면 참.
	 */
	isLoop() {
		return this.#isLoop;
	}

	//==============================================================================
	// 시작 어긋남 설정.
	//==============================================================================
	/**
	 * @param { number } cycleOffset 정규화 시간에 더할 값. (0.5 면 반 바퀴 앞에서 시작, 되풀이하는 클립에만 걸린다, 기본 0)
	 */
	setCycleOffset(cycleOffset) {
		this.#cycleOffset = cycleOffset;
	}

	//==============================================================================
	// 시작 어긋남 반환.
	//==============================================================================
	/**
	 * @returns { number } 시작 어긋남. (정규화 시간)
	 */
	getCycleOffset() {
		return this.#cycleOffset;
	}

	//==============================================================================
	// 더하기 클립인지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 자세 대신 기준과의 차이를 담은 클립이면 참. (createAdditive 가 지은 것)
	 */
	isAdditive() {
		return this.#isAdditive;
	}

	//==============================================================================
	// 사건 더하기.
	//==============================================================================
	/**
	 * @param { string } name 사건 이름.
	 * @param { number } time 클립 시각. (초, 0 ~ 길이로 자른다, 같은 시각이면 넣은 차례로 난다)
	 */
	addEvent(name, time) {
		const eventTime = System.Math.min(System.Math.max(time, 0), this.#duration);
		let insertIndex = this.#eventList.length;
		while (insertIndex > 0 && this.#eventList[insertIndex - 1].getTime() > eventTime) {
			insertIndex -= 1;
		}
		this.#eventList.splice(insertIndex, 0, new AnimationClipEvent3D(name, eventTime));
	}

	//==============================================================================
	// 사건 목록 반환.
	//==============================================================================
	/**
	 * @returns { AnimationClipEvent3D[] } 시각 차례의 사건 목록. (복사본이 아니다)
	 */
	getEvents() {
		return this.#eventList;
	}

	//==============================================================================
	// 클립 안의 몫으로 바꾸기. (되풀이하면 소수부, 아니면 0 ~ 1)
	//==============================================================================
	/**
	 * @param { number } normalizedTime 정규화 시간. (되풀이하면 1 을 넘어 쌓인 값)
	 * @returns { number } 클립 안의 몫. (0 ~ 1, 길이를 곱하면 클립 시각)
	 */
	calculateCycleRatio(normalizedTime) {
		if (this.#isLoop) {
			const shiftedTime = normalizedTime + this.#cycleOffset;
			return shiftedTime - System.Math.floor(shiftedTime);
		}
		return System.Math.min(System.Math.max(normalizedTime, 0), 1);
	}

	//==============================================================================
	// 자세로 풀기.
	//==============================================================================
	/**
	 * @param { number } normalizedTime 정규화 시간. (1 이 한 바퀴)
	 * @param { Pose3D } pose 결과 자세. (같은 뼈대, 모두 덮어쓴다. 트랙이 없는 관절은 처음 자세, 더하기 클립이면 차이 없음)
	 */
	sample(normalizedTime, pose) {
		if (this.#isAdditive) {
			pose.setToAdditiveIdentity();
		}
		else {
			pose.setToBind();
		}
		const time = this.calculateCycleRatio(normalizedTime) * this.#duration;
		const values = pose.getValues();
		const morphWeights = pose.getMorphWeights();
		const morphSlotList = this.#skeleton.getMorphSlots();
		let timeTableIndex = -1;
		let keyIndex = 0;
		let nextKeyIndex = 0;
		let ratio = 0;
		for (const track of this.#trackList) {
			if (track.timeTableIndex !== timeTableIndex) {
				timeTableIndex = track.timeTableIndex;
				const times = this.#timeTableList[timeTableIndex];
				keyIndex = AnimationClip3D.#findKeyIndex(times, time);
				nextKeyIndex = System.Math.min(keyIndex + 1, times.length - 1);
				ratio = AnimationClip3D.#calculateKeyRatio(times, keyIndex, nextKeyIndex, time);
			}
			if (track.kind === TRACK_MORPH) {
				AnimationClip3D.#writeTrack(track, this.#timeTableList[timeTableIndex], time, keyIndex, nextKeyIndex, ratio, morphWeights, morphSlotList[track.slotIndex].offset);
				pose.setMorphDriven(track.slotIndex, true);
			}
			else {
				AnimationClip3D.#writeTrack(track, this.#timeTableList[timeTableIndex], time, keyIndex, nextKeyIndex, ratio, values, track.jointIndex * POSE3D_JOINT_VALUE_COUNT + track.kind);
			}
		}
	}

	//==============================================================================
	// 관절 하나만 풀기. (부모 기준, 모프 제외)
	//==============================================================================
	/**
	 * @param { number } cycleRatio 클립 안의 몫. (0 ~ 1, calculateCycleRatio 의 결과)
	 * @param { number } jointIndex 관절 번호.
	 * @param { Float64Array } out 결과 배열. (POSE3D_JOINT_VALUE_COUNT 칸을 쓴다)
	 * @param { number } outOffset 첫 칸.
	 */
	sampleJoint(cycleRatio, jointIndex, out, outOffset) {
		const time = cycleRatio * this.#duration;
		const bindValues = this.#skeleton.getBindValues();
		const jointOffset = jointIndex * POSE3D_JOINT_VALUE_COUNT;
		for (let valueIndex = 0; valueIndex < POSE3D_JOINT_VALUE_COUNT; ++valueIndex) {
			out[outOffset + valueIndex] = bindValues[jointOffset + valueIndex];
		}
		for (let lookupOffset = 0; lookupOffset < TRACK_LOOKUP_COUNT; ++lookupOffset) {
			const trackIndex = this.#trackLookup[jointIndex * TRACK_LOOKUP_COUNT + lookupOffset];
			if (trackIndex < 0) {
				continue;
			}
			const track = this.#trackList[trackIndex];
			const times = this.#timeTableList[track.timeTableIndex];
			const keyIndex = AnimationClip3D.#findKeyIndex(times, time);
			const nextKeyIndex = System.Math.min(keyIndex + 1, times.length - 1);
			const ratio = AnimationClip3D.#calculateKeyRatio(times, keyIndex, nextKeyIndex, time);
			AnimationClip3D.#writeTrack(track, times, time, keyIndex, nextKeyIndex, ratio, out, outOffset + track.kind);
		}
	}

	//==============================================================================
	// 시각이 든 구간의 앞 키 찾기. (다음 키의 시각이 처음으로 time 이상인 자리, 반 나누기)
	//==============================================================================
	static #findKeyIndex(times, time) {
		let lowIndex = 0;
		let highIndex = System.Math.max(times.length - 2, 0);
		while (lowIndex < highIndex) {
			const middleIndex = (lowIndex + highIndex) >> 1;
			if (times[middleIndex + 1] >= time) {
				highIndex = middleIndex;
			}
			else {
				lowIndex = middleIndex + 1;
			}
		}
		return lowIndex;
	}

	//==============================================================================
	// 두 키 사이의 몫. (0 ~ 1)
	//==============================================================================
	static #calculateKeyRatio(times, keyIndex, nextKeyIndex, time) {
		const spanDuration = times[nextKeyIndex] - times[keyIndex];
		if (!(spanDuration > 0)) {
			return 0;
		}
		return System.Math.min(System.Math.max((time - times[keyIndex]) / spanDuration, 0), 1);
	}

	//==============================================================================
	// 트랙 하나를 두 키 사이에서 풀어 적기.
	//==============================================================================
	static #writeTrack(track, times, time, keyIndex, nextKeyIndex, ratio, out, outOffset) {
		const values = track.values;
		const componentCount = track.componentCount;
		if (track.interpolation === "CUBICSPLINE") {
			const spanDuration = times[nextKeyIndex] - times[keyIndex];
			for (let componentIndex = 0; componentIndex < componentCount; ++componentIndex) {
				out[outOffset + componentIndex] = sampleCubicSpline(values, keyIndex, nextKeyIndex, componentCount, componentIndex, spanDuration, ratio);
			}
			if (track.kind === TRACK_ROTATION) {
				normalizeQuaternion(out, outOffset);
			}
			return;
		}
		if (track.interpolation === "STEP") {
			// 다음 키의 시각부터는 다음 키, 그 앞은 앞 키의 값 그대로.
			keyIndex = time >= times[nextKeyIndex] ? nextKeyIndex : keyIndex;
			nextKeyIndex = keyIndex;
			ratio = 0;
		}
		const keyOffset = keyIndex * componentCount;
		const nextKeyOffset = nextKeyIndex * componentCount;
		if (track.kind === TRACK_ROTATION) {
			slerpQuaternion(out, outOffset, values, keyOffset, values, nextKeyOffset, ratio);
			return;
		}
		for (let componentIndex = 0; componentIndex < componentCount; ++componentIndex) {
			const fromValue = values[keyOffset + componentIndex];
			const toValue = values[nextKeyOffset + componentIndex];
			out[outOffset + componentIndex] = fromValue + (toValue - fromValue) * ratio;
		}
	}

	//==============================================================================
	// 더하기 클립 짓기. (기준 클립의 한 자세와의 차이로 키를 바꾼 새 클립)
	//==============================================================================
	/**
	 * @param { AnimationClip3D } referenceClip 기준 클립. (같은 뼈대, 자기 자신이어도 된다)
	 * @param { number } referenceTime 기준 시각. (초)
	 * @returns { AnimationClip3D } 새 더하기 클립. (이름, 길이, 되풀이, 시작 어긋남, 사건은 같다)
	 */
	createAdditive(referenceClip, referenceTime) {
		const referenceDuration = referenceClip.getDuration();
		const referenceRatio = referenceDuration > 0 ? System.Math.min(System.Math.max(referenceTime / referenceDuration, 0), 1) : 0;
		const pathNameTable = { [TRACK_TRANSLATION]: "translation", [TRACK_ROTATION]: "rotation", [TRACK_SCALE]: "scale", [TRACK_MORPH]: "weights" };
		const referenceValues = new System.Float64Array(POSE3D_JOINT_VALUE_COUNT);
		const channelList = [];
		for (const track of this.#trackList) {
			const values = System.Float64Array.from(track.values);
			let morphReferenceValues = null;
			if (track.kind === TRACK_MORPH) {
				morphReferenceValues = referenceClip.#sampleMorphSlot(referenceRatio, track.slotIndex);
			}
			else {
				referenceClip.sampleJoint(referenceRatio, track.jointIndex, referenceValues, 0);
			}
			const isCubicSpline = track.interpolation === "CUBICSPLINE";
			for (let valueOffset = 0; valueOffset + track.componentCount <= values.length; valueOffset += track.componentCount) {
				// CUBICSPLINE 의 접선은 값의 기울기다. (기준을 빼는 이동과 가중치는 그대로, 곱으로 바뀌는 돌림과 크기는 값과 같이 바뀐다)
				const isTangent = isCubicSpline && (valueOffset / track.componentCount) % CUBIC_SPLINE_GROUP_COUNT !== 1;
				if (track.kind === TRACK_ROTATION) {
					multiplyConjugateQuaternion(values, valueOffset, referenceValues, TRACK_ROTATION, values, valueOffset);
					if (!isCubicSpline) {
						normalizeQuaternion(values, valueOffset);
					}
					continue;
				}
				if (isTangent && track.kind !== TRACK_SCALE) {
					continue;
				}
				for (let componentIndex = 0; componentIndex < track.componentCount; ++componentIndex) {
					if (track.kind === TRACK_MORPH) {
						values[valueOffset + componentIndex] = values[valueOffset + componentIndex] - morphReferenceValues[componentIndex];
					}
					else if (track.kind === TRACK_TRANSLATION) {
						values[valueOffset + componentIndex] = values[valueOffset + componentIndex] - referenceValues[componentIndex];
					}
					else {
						const referenceScale = referenceValues[TRACK_SCALE + componentIndex];
						const zeroScaleValue = isTangent ? 0 : 1;
						values[valueOffset + componentIndex] = referenceScale !== 0 ? values[valueOffset + componentIndex] / referenceScale : zeroScaleValue;
					}
				}
			}
			channelList.push({ nodeIndex: track.jointIndex, path: pathNameTable[track.kind], times: this.#timeTableList[track.timeTableIndex], values: values, interpolation: track.interpolation });
		}
		const additiveClip = new AnimationClip3D(this.#skeleton, this.#name, this.#duration, channelList);
		additiveClip.#isAdditive = true;
		additiveClip.#isLoop = this.#isLoop;
		additiveClip.#cycleOffset = this.#cycleOffset;
		additiveClip.#eventList = this.#eventList.slice();
		return additiveClip;
	}

	//==============================================================================
	// 모프 자리 하나를 풀어 새 배열로. (트랙이 없으면 처음 가중치)
	//==============================================================================
	#sampleMorphSlot(cycleRatio, slotIndex) {
		const time = cycleRatio * this.#duration;
		const morphSlot = this.#skeleton.getMorphSlots()[slotIndex];
		const morphWeights = this.#skeleton.getBindMorphWeights().slice(morphSlot.offset, morphSlot.offset + morphSlot.count);
		for (const track of this.#trackList) {
			if (track.kind !== TRACK_MORPH || track.slotIndex !== slotIndex) {
				continue;
			}
			const times = this.#timeTableList[track.timeTableIndex];
			const keyIndex = AnimationClip3D.#findKeyIndex(times, time);
			const nextKeyIndex = System.Math.min(keyIndex + 1, times.length - 1);
			const ratio = AnimationClip3D.#calculateKeyRatio(times, keyIndex, nextKeyIndex, time);
			AnimationClip3D.#writeTrack(track, times, time, keyIndex, nextKeyIndex, ratio, morphWeights, 0);
		}
		return morphWeights;
	}

	//==============================================================================
	// 더하기 층이 쓸 더하기 클립 반환. (더하기 클립이면 자신, 아니면 제 첫 자세를 기준으로 한 번 지어 둔 것)
	//==============================================================================
	/**
	 * @returns { AnimationClip3D } 더하기 클립. (되풀이와 시작 어긋남은 부를 때마다 이 클립의 것으로 맞춘다)
	 */
	getAdditiveClip() {
		if (this.#isAdditive) {
			return this;
		}
		if (this.#additiveClip === null) {
			this.#additiveClip = this.createAdditive(this, 0);
		}
		this.#additiveClip.#isLoop = this.#isLoop;
		this.#additiveClip.#cycleOffset = this.#cycleOffset;
		return this.#additiveClip;
	}
}
