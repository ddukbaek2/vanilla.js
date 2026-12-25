//==============================================================================
// 3D 애니메이터. (상태 기계로 클립과 블렌드 트리를 고르고 층으로 겹쳐 자세 하나를 낸다)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 매개변수, 조건, 종료 시각의 뜻은 2D 의 Animator 와 같다. (매개변수는 Animator 를 속에 들고 그대로 쓴다)
// - 한 프레임의 차례: 층마다 시간 흘리기 → 사건과 뿌리 옮김 → 섞기 끝내기 → 전이 하나 찾기 → 자세 셈 → 층 겹치기.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { Vector3 } from "../../base/vector3.js";
import { Quaternion } from "../../base/quaternion.js";
import { Animator } from "../../animation/animator.js";
import { Pose3D } from "./pose3d.js";
import { BlendClipList3D } from "./blendtree3d.js";
import { RootMotionExtractor3D } from "./rootmotion3d.js";


//==============================================================================
// 층을 겹치는 법.
//==============================================================================
/** @enum { number } */
export const AnimatorLayerBlendMode = System.Object.freeze({
	override: 0, // 덮어쓰기. (무게만큼 아래 층의 자세를 이 층의 자세로 바꾼다)
	additive: 1, // 더하기. (아래 층의 자세에 이 층의 차이를 무게만큼 얹는다)
});


//==============================================================================
// 3D 애니메이션 상태. (동작 하나를 속도와 함께 튼다)
// - 상태 시간은 정규화 시간으로 쌓는다. 한 바퀴 길이는 클립의 길이거나, 블렌드 트리면 지금 무게로 평균한 길이다.
// - 동작이 없는(null) 상태는 위 층에서는 비친다. (아래 층이 그대로 보인다, 상체 층의 "없음" 상태) 바탕 층에서는 처음 자세다.
// - 길이가 0 이면 정규화 시간은 시간이 흐르기 전 0, 흐른 뒤 1 이다.
//==============================================================================
/**
 * @example <caption>매개변수로 빠르기를 바꾸는 걷기 상태</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const skeleton = new Experimental.Skeleton3D([{ name: "root", parentIndex: null, translation: Vector3.zero(), rotation: Quaternion.identity(), scale: Vector3.one() }]);
 * const walkState = new Experimental.AnimationState3D("walk", new Experimental.AnimationClip3D(skeleton, "walk", 1, []));
 * walkState.setSpeed(0.5);
 * walkState.setSpeedParameterName("walkSpeed");
 * const animator = new Experimental.Animator3D(skeleton);
 * animator.getLayer(0).addState(walkState);
 * animator.setFloat("walkSpeed", 2);
 * animator.update(0.25);
 * console.log(animator.getLayer(0).getCurrentNormalizedTime(), walkState.isLoop());
 */
export class AnimationState3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { string } */ #name;
	/** @private @type { AnimationClip3D | BlendTree3D | null } */ #motion;
	/** @private @type { number } */ #speed;
	/** @private @type { string | null } */ #speedParameterName;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { string } name 상태 이름.
	 * @param { AnimationClip3D | BlendTree3D | null } motion 틀 동작. (기본 null)
	 */
	constructor(name, motion = null) {
		super();
		this.#name = name;
		this.#motion = motion;
		this.#speed = 1;
		this.#speedParameterName = null;
	}

	//==============================================================================
	// 이름 반환.
	//==============================================================================
	/**
	 * @returns { string } 상태 이름.
	 */
	getName() {
		return this.#name;
	}

	//==============================================================================
	// 동작 설정.
	//==============================================================================
	/**
	 * @param { AnimationClip3D | BlendTree3D | null } motion 틀 동작. (null 이면 비운다)
	 */
	setMotion(motion) {
		this.#motion = motion;
	}

	//==============================================================================
	// 동작 반환.
	//==============================================================================
	/**
	 * @returns { AnimationClip3D | BlendTree3D | null } 동작.
	 */
	getMotion() {
		return this.#motion;
	}

	//==============================================================================
	// 속도 설정.
	//==============================================================================
	/**
	 * @param { number } speed 재생 속도. (기본 1, 0 이면 멈추고 음수면 거꾸로)
	 */
	setSpeed(speed) {
		this.#speed = speed;
	}

	//==============================================================================
	// 속도 반환.
	//==============================================================================
	/**
	 * @returns { number } 재생 속도.
	 */
	getSpeed() {
		return this.#speed;
	}

	//==============================================================================
	// 속도에 곱할 매개변수 설정.
	//==============================================================================
	/**
	 * @param { string | null } parameterName 실수 매개변수의 이름. (null 이면 곱하지 않는다, 기본 null)
	 */
	setSpeedParameterName(parameterName) {
		this.#speedParameterName = parameterName;
	}

	//==============================================================================
	// 속도에 곱할 매개변수 반환.
	//==============================================================================
	/**
	 * @returns { string | null } 실수 매개변수의 이름. (없으면 null)
	 */
	getSpeedParameterName() {
		return this.#speedParameterName;
	}

	//==============================================================================
	// 되풀이하는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 동작이 되풀이하면 참. (블렌드 트리는 되풀이하는 클립이 하나라도 있으면 참, 동작이 없으면 거짓)
	 */
	isLoop() {
		return this.#motion !== null && this.#motion.isLoop();
	}
}


//==============================================================================
// 3D 애니메이션 전이. (조건이 맞으면 대상 상태로 넘어가는 상태 사이의 연결)
// - from 이 null 이면 어느 상태에서나(Any State) 넘어간다. to 가 null 이거나 상태 목록 밖이면 쓰지 않는다.
// - 종료 시각은 나가는 상태의 정규화 시간이다. 정해 두면 그 시각을 지나는 갱신에서만 넘어갈 수 있다.
//   되풀이하는 상태에서 1 보다 작은 종료 시각은 바퀴마다 본다. 그 밖은 한 번만 본다. 종료 시각도 조건도 없는 전이는 쓰지 않는다.
// - 겹치는 시간(duration) 동안 두 상태가 함께 흐르며 무게가 선형으로 옮겨 간다.
// - 끼어들기: 기본은 섞는 동안 새 전이를 보지 않는다. setInterruptible(true) 인 전이로 섞는 중이면
//   어느 상태에서나 넘어가는 전이와 들어가는 상태에서 나가는 전이(이 차례)가 끊을 수 있다. (같은 전이가 스스로를 끊지는 않는다)
//   끊으면 그 순간의 섞인 자세를 얼려 거기서 새 상태로 섞고, 들어가던 상태가 지금 상태가 된다.
//==============================================================================
/**
 * @example <caption>공격이 90% 지나면 서기로 돌아가는 전이</caption>
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const attackToIdle = new Experimental.AnimationTransition3D(1, 0);
 * attackToIdle.setExitTime(0.9);
 * attackToIdle.setDuration(0.2);
 * attackToIdle.setInterruptible(true);
 * console.log(attackToIdle.isExitTimeReached(false, 1, 0.88, 0.92), attackToIdle.isExitTimeReached(false, 1, 0.92, 0.96));
 */
export class AnimationTransition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number | null } */ #from;
	/** @private @type { number | null } */ #to;
	/** @private @type { number | null } */ #exitTime;
	/** @private @type { number } */ #duration;
	/** @private @type { number } */ #offset;
	/** @private @type { boolean } */ #canTransitionToSelf;
	/** @private @type { boolean } */ #isInterruptible;
	/** @private @type { { parameterName: string, mode: string, threshold: number }[] } */ #conditions;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { number | null } from 나가는 상태의 번호. (AnimatorLayer3D.addState 가 돌려준 것, null 이면 어느 상태에서나)
	 * @param { number | null } to 들어가는 상태의 번호.
	 */
	constructor(from, to) {
		super();
		this.#from = from;
		this.#to = to;
		this.#exitTime = null;
		this.#duration = 0;
		this.#offset = 0;
		this.#canTransitionToSelf = true;
		this.#isInterruptible = false;
		this.#conditions = [];
	}

	//==============================================================================
	// 나가는 상태 반환.
	//==============================================================================
	/**
	 * @returns { number | null } 나가는 상태의 번호. 어느 상태에서나 넘어가면 null.
	 */
	getFrom() {
		return this.#from;
	}

	//==============================================================================
	// 들어가는 상태 반환.
	//==============================================================================
	/**
	 * @returns { number | null } 들어가는 상태의 번호.
	 */
	getTo() {
		return this.#to;
	}

	//==============================================================================
	// 종료 시각 설정.
	//==============================================================================
	/**
	 * @param { number | null } exitTime 나가는 상태의 정규화 시간. (1 이면 한 바퀴 끝, null 이면 조건만 본다, 기본 null)
	 */
	setExitTime(exitTime) {
		this.#exitTime = exitTime;
	}

	//==============================================================================
	// 종료 시각 반환.
	//==============================================================================
	/**
	 * @returns { number | null } 종료 시각. (정규화 시간, 없으면 null)
	 */
	getExitTime() {
		return this.#exitTime;
	}

	//==============================================================================
	// 겹치는 시간 설정.
	//==============================================================================
	/**
	 * @param { number } duration 두 상태를 섞는 시간. (초, 0 이하이면 바로 넘어간다, 기본 0)
	 */
	setDuration(duration) {
		this.#duration = duration;
	}

	//==============================================================================
	// 겹치는 시간 반환.
	//==============================================================================
	/**
	 * @returns { number } 겹치는 시간. (초)
	 */
	getDuration() {
		return this.#duration;
	}

	//==============================================================================
	// 들어가는 상태의 시작 자리 설정.
	//==============================================================================
	/**
	 * @param { number } offset 들어가는 상태가 시작할 정규화 시간. (기본 0)
	 */
	setOffset(offset) {
		this.#offset = offset;
	}

	//==============================================================================
	// 들어가는 상태의 시작 자리 반환.
	//==============================================================================
	/**
	 * @returns { number } 시작할 정규화 시간.
	 */
	getOffset() {
		return this.#offset;
	}

	//==============================================================================
	// 지금 상태로 가는 것을 허락할지 설정.
	//==============================================================================
	/**
	 * @param { boolean } canTransitionToSelf 참이면 어느 상태에서나 넘어가는 전이가 지금 상태로도 간다. (기본 참)
	 */
	setCanTransitionToSelf(canTransitionToSelf) {
		this.#canTransitionToSelf = canTransitionToSelf;
	}

	//==============================================================================
	// 지금 상태로 가는 것을 허락하는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 어느 상태에서나 넘어가는 전이가 지금 상태로도 가면 참.
	 */
	canTransitionToSelf() {
		return this.#canTransitionToSelf;
	}

	//==============================================================================
	// 섞는 중에 끊을 수 있는지 설정.
	//==============================================================================
	/**
	 * @param { boolean } isInterruptible 참이면 이 전이로 섞는 동안 다른 전이가 끊을 수 있다. (기본 거짓)
	 */
	setInterruptible(isInterruptible) {
		this.#isInterruptible = isInterruptible;
	}

	//==============================================================================
	// 섞는 중에 끊을 수 있는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 섞는 동안 다른 전이가 끊을 수 있으면 참.
	 */
	isInterruptible() {
		return this.#isInterruptible;
	}

	//==============================================================================
	// 조건 추가. (모두 맞아야 넘어간다)
	//==============================================================================
	/**
	 * @param { string } parameterName 견줄 매개변수 이름.
	 * @param { string } mode 견주는 법. (AnimationConditionMode 의 값)
	 * @param { number } threshold 기준 값. (greater, less, equals, notEqual 에서 쓴다, 기본 0)
	 */
	addCondition(parameterName, mode, threshold = 0) {
		this.#conditions.push({ parameterName: parameterName, mode: mode, threshold: threshold });
	}

	//==============================================================================
	// 조건 목록 반환.
	//==============================================================================
	/**
	 * @returns { { parameterName: string, mode: string, threshold: number }[] } 넣은 차례의 조건 목록. (복사본이 아니다)
	 */
	getConditions() {
		return this.#conditions;
	}

	//==============================================================================
	// 종료 시각을 지났는지 반환.
	//==============================================================================
	/**
	 * @param { boolean } isLoop 나가는 상태가 되풀이하는지.
	 * @param { number } duration 나가는 상태의 한 바퀴 길이. (초)
	 * @param { number } previousTime 이번 갱신 앞의 정규화 시간.
	 * @param { number } currentTime 이번 갱신 뒤의 정규화 시간.
	 * @returns { boolean } 종료 시각이 없거나, 이번 갱신에서 종료 시각을 지났으면 참. (길이가 0 인 상태는 들어온 뒤 첫 갱신에서 지난다)
	 */
	isExitTimeReached(isLoop, duration, previousTime, currentTime) {
		const exitTime = this.getExitTime();
		if (exitTime === null) {
			return true;
		}
		if (duration <= 0) {
			return previousTime <= 0 && currentTime > 0;
		}
		if (currentTime <= previousTime) {
			return false;
		}

		// 되풀이하는 상태에서 1 보다 작은 종료 시각은 바퀴마다 본다.
		let crossingTime = exitTime;
		if (isLoop && exitTime < 1) {
			crossingTime = exitTime + System.Math.max(0, System.Math.ceil(previousTime - exitTime));
		}
		return previousTime <= crossingTime && crossingTime < currentTime;
	}
}


//==============================================================================
// 난 사건 하나. (Animator3D.takeEvents 가 돌려준다)
//==============================================================================
/**
 * @example <caption>걷기의 발 디딤 사건 받기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const skeleton = new Experimental.Skeleton3D([{ name: "root", parentIndex: null, translation: Vector3.zero(), rotation: Quaternion.identity(), scale: Vector3.one() }]);
 * const walkClip = new Experimental.AnimationClip3D(skeleton, "walk", 1, []);
 * walkClip.addEvent("footstep", 0.25);
 * const animator = new Experimental.Animator3D(skeleton);
 * animator.getLayer(0).addState(new Experimental.AnimationState3D("walk", walkClip));
 * animator.update(0.5);
 * for (const event of animator.takeEvents()) {
 * 	console.log(event.getName(), event.getClipName(), event.getLayerIndex(), event.getWeight());
 * }
 */
export class AnimatorEvent3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { string } */ #name;
	/** @private @type { string } */ #clipName;
	/** @private @type { number } */ #layerIndex;
	/** @private @type { number } */ #weight;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { string } name 사건 이름.
	 * @param { string } clipName 사건을 가진 클립의 이름.
	 * @param { number } layerIndex 난 층의 번호.
	 * @param { number } weight 그때 그 클립의 몫. (층 무게 x 상태 무게 x 트리 무게, 0 ~ 1)
	 */
	constructor(name, clipName, layerIndex, weight) {
		super();
		this.#name = name;
		this.#clipName = clipName;
		this.#layerIndex = layerIndex;
		this.#weight = weight;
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
	// 클립 이름 반환.
	//==============================================================================
	/**
	 * @returns { string } 사건을 가진 클립의 이름.
	 */
	getClipName() {
		return this.#clipName;
	}

	//==============================================================================
	// 층 번호 반환.
	//==============================================================================
	/**
	 * @returns { number } 난 층의 번호.
	 */
	getLayerIndex() {
		return this.#layerIndex;
	}

	//==============================================================================
	// 몫 반환.
	//==============================================================================
	/**
	 * @returns { number } 그때 그 클립의 몫. (걷기와 달리기를 섞을 때 0.5 넘는 것만 발소리로 쓰면 두 번 나지 않는다)
	 */
	getWeight() {
		return this.#weight;
	}
}


//==============================================================================
// 층을 돌리는 데 드는 것. (안쪽용, 애니메이터 하나가 들고 층들이 돌려 쓴다)
//==============================================================================
class AnimatorContext3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Skeleton3D } */ skeleton; // 뼈대.
	/** @type { Animator } */ parameters; // 매개변수. (2D 애니메이터의 것을 그대로)
	/** @type { Pose3D } */ clipPose; // 클립 하나를 푸는 자세.
	/** @type { Pose3D } */ nextPose; // 들어가는 상태의 자세.
	/** @type { BlendClipList3D } */ clipList; // 펼친 잎 클립.
	/** @type { AnimatorEvent3D[] } */ eventList; // 난 사건.
	/** @type { string[] } */ usedTriggerNameList; // 이번 갱신에 탄 전이가 조건으로 쓴 트리거. (층이 모두 흐른 뒤 푼다)
	/** @type { RootMotionExtractor3D | null } */ rootMotionExtractor; // 뿌리 옮김 꺼내기. (켜지 않았으면 null)
	/** @type { Float64Array } */ rootMotion; // 이번 갱신의 뿌리 옮김. (x y z, 위 축 돌림)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Skeleton3D } skeleton 뼈대.
	 */
	constructor(skeleton) {
		super();
		this.skeleton = skeleton;
		this.parameters = new Animator();
		this.clipPose = new Pose3D(skeleton);
		this.nextPose = new Pose3D(skeleton);
		this.clipList = new BlendClipList3D();
		this.eventList = [];
		this.usedTriggerNameList = [];
		this.rootMotionExtractor = null;
		this.rootMotion = new System.Float64Array(4);
	}
}


//==============================================================================
// 3D 애니메이터 층. (상태 기계 하나와 겹치는 법)
// - 0 번 층은 바탕이다. 무게는 늘 1 이고 마스크와 겹치는 법은 쓰지 않는다.
// - 위 층은 무게 x 마스크 만큼 아래 결과를 덮거나(override) 차이를 얹는다(additive). 상체만 총을 쏘거나 몸 전체에 숨쉬기를 얹는 데 쓴다.
//   덮어쓰는 층의 클립에 없는 관절은 처음 자세로 본다. (닿지 않게 하려면 마스크로 가린다)
// - 더하기 층의 보통 클립은 제 첫 자세와의 차이로 바꿔 쓴다. 기준이 다르면 AnimationClip3D.createAdditive 로 지은 클립을 넣는다.
//==============================================================================
/**
 * @example <caption>상체 층에서 던지고 돌아오기</caption>
 * import { Vector3, Quaternion, AnimationConditionMode } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const createJoint = (name, parentIndex) => ({ name: name, parentIndex: parentIndex, translation: Vector3.create(0, 1, 0), rotation: Quaternion.identity(), scale: Vector3.one() });
 * const skeleton = new Experimental.Skeleton3D([createJoint("hips", null), createJoint("spine", 0), createJoint("leg", 0)]);
 * const throwClip = new Experimental.AnimationClip3D(skeleton, "throw", 0.5, [{ nodeIndex: 1, path: "translation", times: [0, 0.5], values: [0, 1, 0, 0, 1, 1] }]);
 * throwClip.setLoop(false);
 *
 * const upperMask = new Experimental.PoseMask3D(skeleton);
 * upperMask.setBranchWeight(skeleton.findJointIndex("spine"), 1);
 * const upperLayer = new Experimental.AnimatorLayer3D("upper");
 * upperLayer.setMask(upperMask);
 * const noneIndex = upperLayer.addState(new Experimental.AnimationState3D("none"));
 * const throwIndex = upperLayer.addState(new Experimental.AnimationState3D("throw", throwClip));
 * const toThrow = new Experimental.AnimationTransition3D(noneIndex, throwIndex);
 * toThrow.addCondition("throw", AnimationConditionMode.if);
 * upperLayer.addTransition(toThrow);
 * const toNone = new Experimental.AnimationTransition3D(throwIndex, noneIndex);
 * toNone.setExitTime(1);
 * toNone.setDuration(0.1);
 * upperLayer.addTransition(toNone);
 *
 * const animator = new Experimental.Animator3D(skeleton);
 * animator.addLayer(upperLayer);
 * animator.setTrigger("throw");
 * animator.update(0.01);
 * animator.update(0.25);
 * console.log(upperLayer.getStates()[upperLayer.getCurrentStateIndex()].getName(), animator.getPose().getJointTranslation(1).z);
 */
export class AnimatorLayer3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { string } */ #name;
	/** @private @type { number } */ #weight;
	/** @private @type { PoseMask3D | null } */ #mask;
	/** @private @type { number } */ #blendMode;
	/** @private @type { AnimationState3D[] } */ #states;
	/** @private @type { AnimationTransition3D[] } */ #transitions;
	/** @private @type { number | null } */ #currentStateIndex; // 지금 상태. (상태가 없으면 null)
	/** @private @type { number } */ #currentTime; // 지금 상태의 정규화 시간.
	/** @private @type { boolean } */ #isCurrentStarted; // 지금 상태가 한 번이라도 흘렀는지. (첫 갱신은 시작 시각의 사건도 낸다)
	/** @private @type { number | null } */ #nextStateIndex; // 섞으며 들어가는 상태. (섞는 중이 아니면 null)
	/** @private @type { number } */ #nextTime; // 들어가는 상태의 정규화 시간.
	/** @private @type { boolean } */ #isNextStarted; // 들어가는 상태가 한 번이라도 흘렀는지.
	/** @private @type { number } */ #transitionElapsed; // 섞은 시간. (초)
	/** @private @type { number } */ #transitionDuration; // 섞는 시간. (초)
	/** @private @type { number | null } */ #activeTransitionIndex; // 타고 있는 전이. (crossFade 로 섞는 중이면 null)
	/** @private @type { boolean } */ #isFrozen; // 나가는 쪽이 얼린 자세인지.
	/** @private @type { Pose3D | null } */ #frozenPose; // 얼린 자세. (처음 끊길 때 짓는다)
	/** @private @type { number } */ #frozenCoverage; // 얼린 자세의 덮는 몫.
	/** @private @type { number } */ #flowDuration; // 막 흘린 상태의 한 바퀴 길이.
	/** @private @type { Float64Array } */ #currentMotion; // 지금 상태의 뿌리 옮김.
	/** @private @type { Float64Array } */ #nextMotion; // 들어가는 상태의 뿌리 옮김.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { string } name 층 이름.
	 */
	constructor(name) {
		super();
		this.#name = name;
		this.#weight = 1;
		this.#mask = null;
		this.#blendMode = AnimatorLayerBlendMode.override;
		this.#states = [];
		this.#transitions = [];
		this.#currentStateIndex = null;
		this.#currentTime = 0;
		this.#isCurrentStarted = false;
		this.#nextStateIndex = null;
		this.#nextTime = 0;
		this.#isNextStarted = false;
		this.#transitionElapsed = 0;
		this.#transitionDuration = 0;
		this.#activeTransitionIndex = null;
		this.#isFrozen = false;
		this.#frozenPose = null;
		this.#frozenCoverage = 0;
		this.#flowDuration = 0;
		this.#currentMotion = new System.Float64Array(4);
		this.#nextMotion = new System.Float64Array(4);
	}

	//==============================================================================
	// 이름 반환.
	//==============================================================================
	/**
	 * @returns { string } 층 이름.
	 */
	getName() {
		return this.#name;
	}

	//==============================================================================
	// 무게 설정.
	//==============================================================================
	/**
	 * @param { number } weight 무게. (0 ~ 1 로 자른다, 기본 1, 0 이어도 상태 시간은 흐른다)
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
	// 뼈 마스크 설정.
	//==============================================================================
	/**
	 * @param { PoseMask3D | null } mask 관절마다의 몫. (null 이면 모든 관절, 기본 null)
	 */
	setMask(mask) {
		this.#mask = mask;
	}

	//==============================================================================
	// 뼈 마스크 반환.
	//==============================================================================
	/**
	 * @returns { PoseMask3D | null } 관절마다의 몫. (없으면 null)
	 */
	getMask() {
		return this.#mask;
	}

	//==============================================================================
	// 겹치는 법 설정.
	//==============================================================================
	/**
	 * @param { number } blendMode 겹치는 법. (AnimatorLayerBlendMode 의 값, 기본 override)
	 */
	setBlendMode(blendMode) {
		this.#blendMode = blendMode;
	}

	//==============================================================================
	// 겹치는 법 반환.
	//==============================================================================
	/**
	 * @returns { number } 겹치는 법. (AnimatorLayerBlendMode 의 값)
	 */
	getBlendMode() {
		return this.#blendMode;
	}

	//==============================================================================
	// 상태 더하기. (처음 더한 상태에서 시작한다)
	//==============================================================================
	/**
	 * @param { AnimationState3D } state 더할 상태.
	 * @returns { number } 상태 번호. (0 부터)
	 */
	addState(state) {
		this.#states.push(state);
		if (this.#currentStateIndex === null) {
			this.startState(0, 0);
		}
		return this.#states.length - 1;
	}

	//==============================================================================
	// 상태 목록 반환.
	//==============================================================================
	/**
	 * @returns { AnimationState3D[] } 상태 목록. (복사본이 아니다)
	 */
	getStates() {
		return this.#states;
	}

	//==============================================================================
	// 이름으로 상태 찾기.
	//==============================================================================
	/**
	 * @param { string } name 상태 이름.
	 * @returns { number | null } 처음 맞는 상태의 번호. (없으면 null)
	 */
	findStateIndex(name) {
		const stateIndex = this.#states.findIndex((state) => state.getName() === name);
		return stateIndex >= 0 ? stateIndex : null;
	}

	//==============================================================================
	// 전이 더하기.
	//==============================================================================
	/**
	 * @param { AnimationTransition3D } transition 더할 전이.
	 * @returns { number } 전이 번호. (0 부터, 번호 차례로 본다)
	 */
	addTransition(transition) {
		this.#transitions.push(transition);
		return this.#transitions.length - 1;
	}

	//==============================================================================
	// 전이 목록 반환.
	//==============================================================================
	/**
	 * @returns { AnimationTransition3D[] } 전이 목록. (복사본이 아니다)
	 */
	getTransitions() {
		return this.#transitions;
	}

	//==============================================================================
	// 지금 상태 반환.
	//==============================================================================
	/**
	 * @returns { number | null } 지금 상태의 번호. (섞는 중이면 나가는 상태, 상태가 없으면 null)
	 */
	getCurrentStateIndex() {
		return this.#currentStateIndex;
	}

	//==============================================================================
	// 지금 상태의 정규화 시간 반환.
	//==============================================================================
	/**
	 * @returns { number } 정규화 시간. (되풀이하면 1 을 넘어 쌓인다, 상태가 없으면 0)
	 */
	getCurrentNormalizedTime() {
		return this.#currentTime;
	}

	//==============================================================================
	// 섞는 중인지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 두 상태를 섞는 중이면 참.
	 */
	isInTransition() {
		return this.#nextStateIndex !== null;
	}

	//==============================================================================
	// 들어가는 상태 반환.
	//==============================================================================
	/**
	 * @returns { number | null } 들어가는 상태의 번호. (섞는 중이 아니면 null)
	 */
	getNextStateIndex() {
		return this.#nextStateIndex;
	}

	//==============================================================================
	// 들어가는 상태의 정규화 시간 반환.
	//==============================================================================
	/**
	 * @returns { number } 정규화 시간. (섞는 중이 아니면 0)
	 */
	getNextNormalizedTime() {
		return this.#nextStateIndex !== null ? this.#nextTime : 0;
	}

	//==============================================================================
	// 들어가는 상태의 무게 반환.
	//==============================================================================
	/**
	 * @returns { number } 섞은 시간 / 섞는 시간. (0 ~ 1, 섞는 중이 아니면 0)
	 */
	getTransitionWeight() {
		if (this.#nextStateIndex === null || this.#transitionDuration <= 0) {
			return 0;
		}
		return System.Math.min(this.#transitionElapsed / this.#transitionDuration, 1);
	}

	//==============================================================================
	// 상태 바로 틀기. (안쪽용, Animator3D.play 가 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } stateIndex 상태 번호. (목록 안의 것)
	 * @param { number } normalizedTime 시작할 정규화 시간.
	 */
	startState(stateIndex, normalizedTime) {
		this.#currentStateIndex = stateIndex;
		this.#currentTime = normalizedTime;
		this.#isCurrentStarted = false;
		this.#nextStateIndex = null;
		this.#nextTime = 0;
		this.#isNextStarted = false;
		this.#transitionElapsed = 0;
		this.#transitionDuration = 0;
		this.#activeTransitionIndex = null;
		this.#isFrozen = false;
	}

	//==============================================================================
	// 상태로 섞어 들어가기 시작. (안쪽용, 섞는 중이면 지금 자세를 얼려 거기서 섞는다)
	//==============================================================================
	/**
	 * @private
	 * @param { AnimatorContext3D } context 층을 돌리는 데 드는 것.
	 * @param { number } stateIndex 상태 번호. (목록 안의 것)
	 * @param { number } duration 섞는 시간. (초, 0 이하이면 바로)
	 * @param { number } normalizedTime 시작할 정규화 시간.
	 * @param { number | null } transitionIndex 탄 전이의 번호. (직접 부른 것이면 null)
	 * @param { boolean } isBase 바탕 층인지.
	 */
	startCrossFade(context, stateIndex, duration, normalizedTime, transitionIndex, isBase) {
		if (!(duration > 0) || this.#currentStateIndex === null) {
			this.startState(stateIndex, normalizedTime);
			return;
		}
		if (this.#nextStateIndex !== null) {
			if (this.#frozenPose === null) {
				this.#frozenPose = new Pose3D(context.skeleton);
			}
			this.#frozenCoverage = this.evaluate(context, this.#frozenPose, isBase);
			this.#isFrozen = true;
			this.#currentStateIndex = this.#nextStateIndex;
			this.#currentTime = this.#nextTime;
			this.#isCurrentStarted = this.#isNextStarted;
		}
		this.#nextStateIndex = stateIndex;
		this.#nextTime = normalizedTime;
		this.#isNextStarted = false;
		this.#transitionElapsed = 0;
		this.#transitionDuration = duration;
		this.#activeTransitionIndex = transitionIndex;
	}

	//==============================================================================
	// 시간 흘리기. (안쪽용, 사건과 뿌리 옮김을 모으고 전이 하나를 찾아 탄다)
	//==============================================================================
	/**
	 * @private
	 * @param { AnimatorContext3D } context 층을 돌리는 데 드는 것.
	 * @param { number } deltaTime 흐른 시간. (초, 0 이상)
	 * @param { number } layerIndex 이 층의 번호.
	 */
	tick(context, deltaTime, layerIndex) {
		if (this.#currentStateIndex === null) {
			return;
		}
		const isBase = layerIndex === 0;
		const layerWeight = isBase ? 1 : this.#weight;
		let transitionWeight = 0;
		if (this.#nextStateIndex !== null) {
			this.#transitionElapsed += deltaTime;
			transitionWeight = this.getTransitionWeight();
		}

		// 두 상태의 시간을 흘린다. (얼린 자세로 나가는 중이면 지금 상태는 뿌리 옮김만 이어 준다)
		let stateIndex = this.#currentStateIndex;
		let previousTime = this.#currentTime;
		const currentEventWeight = this.#isFrozen ? 0 : layerWeight * (1 - transitionWeight);
		this.#currentTime = this.#flowState(context, stateIndex, previousTime, this.#isCurrentStarted, deltaTime, layerIndex, currentEventWeight, this.#currentMotion);
		this.#isCurrentStarted = this.#isCurrentStarted || deltaTime > 0;
		if (this.#nextStateIndex !== null) {
			stateIndex = this.#nextStateIndex;
			previousTime = this.#nextTime;
			this.#nextTime = this.#flowState(context, stateIndex, previousTime, this.#isNextStarted, deltaTime, layerIndex, layerWeight * transitionWeight, this.#nextMotion);
			this.#isNextStarted = this.#isNextStarted || deltaTime > 0;
		}
		if (isBase) {
			for (let valueIndex = 0; valueIndex < 4; ++valueIndex) {
				context.rootMotion[valueIndex] = this.#nextStateIndex !== null ? this.#currentMotion[valueIndex] * (1 - transitionWeight) + this.#nextMotion[valueIndex] * transitionWeight : this.#currentMotion[valueIndex];
			}
		}

		// 섞는 시간을 다 채우면 들어가는 상태가 지금 상태가 된다.
		let currentTime = this.#currentTime;
		if (this.#nextStateIndex !== null) {
			currentTime = this.#nextTime;
			if (this.#transitionElapsed >= this.#transitionDuration) {
				const isStarted = this.#isNextStarted;
				this.startState(this.#nextStateIndex, this.#nextTime);
				this.#isCurrentStarted = isStarted;
			}
			else if (this.#activeTransitionIndex === null || !this.#transitions[this.#activeTransitionIndex].isInterruptible()) {
				return;
			}
		}

		// 탈 전이 찾기. (섞는 중이면 들어가는 상태에서 본다)
		const transitionIndex = this.#findTransition(context, stateIndex, previousTime, currentTime);
		if (transitionIndex !== null) {
			const transition = this.#transitions[transitionIndex];
			for (const condition of transition.getConditions()) {
				if (context.parameters.getTrigger(condition.parameterName)) {
					context.usedTriggerNameList.push(condition.parameterName);
				}
			}
			this.startCrossFade(context, transition.getTo(), transition.getDuration(), transition.getOffset(), transitionIndex, isBase);
		}
	}

	//==============================================================================
	// 상태 하나의 시간 흘리기. (새 정규화 시간을 돌려준다, 한 바퀴 길이는 #flowDuration 에)
	//==============================================================================
	#flowState(context, stateIndex, previousTime, isStarted, deltaTime, layerIndex, eventWeight, motion) {
		const state = this.#states[stateIndex];
		const clipList = context.clipList;
		clipList.clear();
		clipList.addMotion(state.getMotion(), context.parameters, 1, 1);
		const duration = clipList.getDuration();
		this.#flowDuration = duration;
		const speedParameterName = state.getSpeedParameterName();
		const speed = speedParameterName !== null ? state.getSpeed() * context.parameters.getFloat(speedParameterName) : state.getSpeed();
		const advance = deltaTime * speed;
		let currentTime = previousTime;
		if (duration > 0) {
			currentTime = previousTime + advance / duration;
		}
		else if (advance !== 0) {
			currentTime = 1;
		}

		// 뿌리 옮김. (바탕 층만, 클립마다의 옮김을 무게로 평균한다)
		motion.fill(0);
		const rootMotionExtractor = context.rootMotionExtractor;
		if (layerIndex === 0 && rootMotionExtractor !== null && clipList.weightSum > 0) {
			for (let clipIndex = 0; clipIndex < clipList.count; ++clipIndex) {
				const ratio = clipList.weightList[clipIndex] / clipList.weightSum;
				rootMotionExtractor.calculateMotion(clipList.clipList[clipIndex], previousTime, currentTime);
				for (let valueIndex = 0; valueIndex < 4; ++valueIndex) {
					motion[valueIndex] += rootMotionExtractor.motion[valueIndex] * ratio;
				}
			}
		}

		// 사건.
		if (deltaTime > 0 && eventWeight > 0) {
			for (let clipIndex = 0; clipIndex < clipList.count; ++clipIndex) {
				AnimatorLayer3D.#fireEvents(context, clipList.clipList[clipIndex], previousTime, currentTime, !isStarted, layerIndex, eventWeight * clipList.weightList[clipIndex]);
			}
		}
		return currentTime;
	}

	//==============================================================================
	// 두 정규화 시간 사이의 사건 내기. (앞 시각은 빼고 지금 시각은 넣는다, isInclusive 면 앞 시각도 넣는다)
	//==============================================================================
	static #fireEvents(context, clip, previousTime, currentTime, isInclusive, layerIndex, weight) {
		const eventList = clip.getEvents();
		if (eventList.length === 0) {
			return;
		}
		const duration = clip.getDuration();
		const isLoop = clip.isLoop();
		const startTime = isLoop ? previousTime + clip.getCycleOffset() : previousTime;
		const endTime = isLoop ? currentTime + clip.getCycleOffset() : currentTime;
		const isForward = endTime >= startTime;
		const step = isForward ? 1 : -1;
		const lastLoopIndex = isLoop ? System.Math.floor(endTime) : 0;
		for (let loopIndex = isLoop ? System.Math.floor(startTime) : 0; isForward ? loopIndex <= lastLoopIndex : loopIndex >= lastLoopIndex; loopIndex += step) {
			for (let position = 0; position < eventList.length; ++position) {
				const event = eventList[isForward ? position : eventList.length - 1 - position];
				const eventTime = loopIndex + (duration > 0 ? event.getTime() / duration : 0);
				const isAfterStart = isForward ? eventTime > startTime : eventTime < startTime;
				const isBeforeEnd = isForward ? eventTime <= endTime : eventTime >= endTime;
				if ((isAfterStart || (isInclusive && eventTime === startTime)) && isBeforeEnd) {
					context.eventList.push(new AnimatorEvent3D(event.getName(), clip.getName(), layerIndex, weight));
				}
			}
		}
	}

	//==============================================================================
	// 탈 전이 찾기. (어느 상태에서나 넘어가는 전이 먼저, 그다음 그 상태에서 나가는 전이, 넣은 차례)
	//==============================================================================
	#findTransition(context, stateIndex, previousTime, currentTime) {
		const isLoop = this.#states[stateIndex].isLoop();
		for (let passIndex = 0; passIndex < 2; ++passIndex) {
			for (let transitionIndex = 0; transitionIndex < this.#transitions.length; ++transitionIndex) {
				const transition = this.#transitions[transitionIndex];
				const from = transition.getFrom();
				const to = transition.getTo();
				if (to === null || to < 0 || to >= this.#states.length || transitionIndex === this.#activeTransitionIndex) {
					continue;
				}
				if (passIndex === 0) {
					if (from !== null || (to === stateIndex && !transition.canTransitionToSelf())) {
						continue;
					}
				}
				else if (from !== stateIndex) {
					continue;
				}

				// 종료 시각도 조건도 없는 전이는 쓰지 않는다.
				const conditions = transition.getConditions();
				if (transition.getExitTime() === null && conditions.length === 0) {
					continue;
				}
				if (!transition.isExitTimeReached(isLoop, this.#flowDuration, previousTime, currentTime)) {
					continue;
				}
				if (conditions.every((condition) => context.parameters.isConditionSatisfied(condition))) {
					return transitionIndex;
				}
			}
		}
		return null;
	}

	//==============================================================================
	// 지금 자세 셈하기. (안쪽용)
	//==============================================================================
	/**
	 * @private
	 * @param { AnimatorContext3D } context 층을 돌리는 데 드는 것.
	 * @param { Pose3D } pose 결과 자세. (더하기 층이면 더하기 자세)
	 * @param { boolean } isBase 바탕 층인지.
	 * @returns { number } 이 층이 덮는 몫. (0 ~ 1, 동작이 없는 상태는 0, 바탕 층은 늘 1. 0 이면 pose 는 쓰지 않는다)
	 */
	evaluate(context, pose, isBase) {
		if (this.#currentStateIndex === null) {
			if (isBase) {
				pose.setToBind();
				return 1;
			}
			return 0;
		}
		if (this.#nextStateIndex === null) {
			return this.#evaluateState(context, this.#currentStateIndex, this.#currentTime, pose, isBase);
		}
		const transitionWeight = this.getTransitionWeight();
		let currentCoverage = 0;
		if (this.#isFrozen) {
			currentCoverage = this.#frozenCoverage;
			if (pose !== this.#frozenPose) {
				pose.copyFrom(this.#frozenPose);
			}
		}
		else {
			currentCoverage = this.#evaluateState(context, this.#currentStateIndex, this.#currentTime, pose, isBase);
		}
		if (transitionWeight <= 0) {
			return currentCoverage;
		}
		const nextCoverage = this.#evaluateState(context, this.#nextStateIndex, this.#nextTime, context.nextPose, isBase);
		const coverage = (1 - transitionWeight) * currentCoverage + transitionWeight * nextCoverage;
		if (nextCoverage <= 0) {
			return coverage;
		}
		if (currentCoverage <= 0) {
			pose.copyFrom(context.nextPose);
		}
		else {
			pose.blend(context.nextPose, transitionWeight * nextCoverage / coverage);
		}
		return coverage;
	}

	//==============================================================================
	// 상태 하나의 자세 셈하기. (덮는 몫을 돌려준다)
	//==============================================================================
	#evaluateState(context, stateIndex, normalizedTime, pose, isBase) {
		const clipList = context.clipList;
		clipList.clear();
		clipList.addMotion(this.#states[stateIndex].getMotion(), context.parameters, 1, 1);
		if (clipList.count === 0) {
			if (isBase) {
				pose.setToBind();
				return 1;
			}
			return 0;
		}
		const isAdditive = !isBase && this.#blendMode === AnimatorLayerBlendMode.additive;
		if (clipList.count === 1) {
			AnimatorLayer3D.#sampleClip(context, clipList.clipList[0], normalizedTime, pose, isAdditive);
			return 1;
		}
		pose.beginAccumulation();
		for (let clipIndex = 0; clipIndex < clipList.count; ++clipIndex) {
			AnimatorLayer3D.#sampleClip(context, clipList.clipList[clipIndex], normalizedTime, context.clipPose, isAdditive);
			pose.accumulate(context.clipPose, clipList.weightList[clipIndex]);
		}
		pose.finishAccumulation();
		return 1;
	}

	//==============================================================================
	// 클립 하나 풀기. (더하기 층이면 더하기 클립으로, 아니면 뿌리 옮김을 빼 제자리에)
	//==============================================================================
	static #sampleClip(context, clip, normalizedTime, pose, isAdditive) {
		if (isAdditive) {
			clip.getAdditiveClip().sample(normalizedTime, pose);
			return;
		}
		clip.sample(normalizedTime, pose);
		if (context.rootMotionExtractor !== null) {
			context.rootMotionExtractor.removeMotion(clip, pose);
		}
	}
}


//==============================================================================
// 3D 애니메이터.
// - 지으면 이름이 "base" 인 바탕 층(0 번)이 있다. getLayer(0) 에 상태와 전이를 넣는다.
// - update 뒤 getPose 의 자세를 IK 와 스프링 본으로 더 고치고 Pose3D.applyTo 로 모델에 건다. 다음 update 가 처음부터 다시 셈하므로 고친 것이 쌓이지 않는다.
// - 난 사건은 takeEvents 로 꺼낼 때까지 모인다.
// - 뿌리 옮김(setRootMotionJoint)을 켜면 뿌리 관절의 가로 옮김과 위 축 돌림이 자세에서 빠지고, 이번 갱신의 옮김을 getRootMotionTranslation, getRootMotionRotation 으로 준다.
//   게임은 제 물체에 자리 += 방향.돌리기(옮김), 방향 = 방향 x 돌림 으로 더한다. 옮김은 바탕 층의 것만이다.
//==============================================================================
/**
 * @example <caption>여우의 걷기와 달리기를 속도로 섞어 모델에 걸기</caption>
 * import { SkinnedModel } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
 * const arrayBuffer = await response.arrayBuffer();
 * const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
 * const skinnedModel = SkinnedModel.createWithoutShaderProgram();
 * skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
 *
 * const skeleton = Experimental.Skeleton3D.createFromModel(skinnedModel);
 * const moveTree = new Experimental.BlendTree3D(Experimental.BlendTreeType3D.oneDimensional);
 * moveTree.setParameterNames("speed");
 * moveTree.addChild(Experimental.AnimationClip3D.createFromModel(skeleton, skinnedModel, "Walk"), 1);
 * moveTree.addChild(Experimental.AnimationClip3D.createFromModel(skeleton, skinnedModel, "Run"), 4);
 *
 * const animator = new Experimental.Animator3D(skeleton);
 * animator.getLayer(0).addState(new Experimental.AnimationState3D("move", moveTree));
 * animator.setFloat("speed", 2.5);
 * for (let frameIndex = 0; frameIndex < 30; ++frameIndex) {
 * 	animator.update(1 / 60);
 * 	animator.getPose().applyTo(skinnedModel);
 * }
 * console.log(animator.getLayer(0).getCurrentNormalizedTime().toFixed(3));
 * @example <caption>뿌리 옮김으로 물체를 옮기기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const skeleton = new Experimental.Skeleton3D([{ name: "root", parentIndex: null, translation: Vector3.zero(), rotation: Quaternion.identity(), scale: Vector3.one() }]);
 * const walkClip = new Experimental.AnimationClip3D(skeleton, "walk", 1, [{ nodeIndex: 0, path: "translation", times: [0, 1], values: [0, 0, 0, 0, 0, 1.5] }]);
 * const animator = new Experimental.Animator3D(skeleton);
 * animator.getLayer(0).addState(new Experimental.AnimationState3D("walk", walkClip));
 * animator.setRootMotionJoint(0);
 * let positionZ = 0;
 * for (let frameIndex = 0; frameIndex < 120; ++frameIndex) {
 * 	animator.update(1 / 60);
 * 	positionZ += animator.getRootMotionTranslation().z;
 * }
 * console.log(positionZ.toFixed(3), animator.getPose().getJointTranslation(0).z.toFixed(3));
 */
export class Animator3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { AnimatorContext3D } */ #context;
	/** @private @type { AnimatorLayer3D[] } */ #layerList;
	/** @private @type { Pose3D } */ #pose; // 층을 겹친 결과.
	/** @private @type { Pose3D } */ #layerPose; // 위 층의 자세를 셈하는 자리.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Skeleton3D } skeleton 뼈대. (넣는 클립도 같은 뼈대로 지은 것이어야 한다)
	 */
	constructor(skeleton) {
		super();
		this.#context = new AnimatorContext3D(skeleton);
		this.#layerList = [new AnimatorLayer3D("base")];
		this.#pose = new Pose3D(skeleton);
		this.#layerPose = new Pose3D(skeleton);
	}

	//==============================================================================
	// 뼈대 반환.
	//==============================================================================
	/**
	 * @returns { Skeleton3D } 뼈대.
	 */
	getSkeleton() {
		return this.#context.skeleton;
	}

	//==============================================================================
	// 층 더하기. (맨 위에 겹친다)
	//==============================================================================
	/**
	 * @param { AnimatorLayer3D } layer 더할 층.
	 * @returns { number } 층 번호. (1 부터, 0 은 바탕 층)
	 */
	addLayer(layer) {
		this.#layerList.push(layer);
		return this.#layerList.length - 1;
	}

	//==============================================================================
	// 층 반환.
	//==============================================================================
	/**
	 * @param { number } layerIndex 층 번호. (0 이 바탕)
	 * @returns { AnimatorLayer3D | null } 층. (없는 번호면 null)
	 */
	getLayer(layerIndex) {
		const layer = this.#layerList[layerIndex];
		return layer !== undefined ? layer : null;
	}

	//==============================================================================
	// 층 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 바탕 층까지 센 수.
	 */
	getLayerCount() {
		return this.#layerList.length;
	}

	//==============================================================================
	// 갱신. (층의 상태를 흘리고 자세를 셈한다)
	//==============================================================================
	/**
	 * @param { number } deltaTime 지난 프레임부터의 시간. (초, 음수면 0 으로 본다)
	 */
	update(deltaTime) {
		const context = this.#context;
		const flowTime = deltaTime > 0 ? deltaTime : 0;
		context.rootMotion.fill(0);
		for (let layerIndex = 0; layerIndex < this.#layerList.length; ++layerIndex) {
			this.#layerList[layerIndex].tick(context, flowTime, layerIndex);
		}

		// 탄 전이가 쓴 트리거는 층이 모두 본 뒤에 푼다. (같은 트리거로 여러 층이 함께 넘어갈 수 있다)
		while (context.usedTriggerNameList.length > 0) {
			context.parameters.resetTrigger(context.usedTriggerNameList.pop());
		}
		this.#layerList[0].evaluate(context, this.#pose, true);
		for (let layerIndex = 1; layerIndex < this.#layerList.length; ++layerIndex) {
			const layer = this.#layerList[layerIndex];
			if (!(layer.getWeight() > 0)) {
				continue;
			}
			const coverage = layer.evaluate(context, this.#layerPose, false);
			if (!(coverage > 0)) {
				continue;
			}
			if (layer.getBlendMode() === AnimatorLayerBlendMode.additive) {
				this.#pose.addAdditive(this.#layerPose, layer.getWeight() * coverage, layer.getMask());
			}
			else {
				this.#pose.blend(this.#layerPose, layer.getWeight() * coverage, layer.getMask());
			}
		}
	}

	//==============================================================================
	// 자세 반환.
	//==============================================================================
	/**
	 * @returns { Pose3D } 마지막 update 가 낸 자세. (복사본이 아니다, IK 와 스프링 본으로 고쳐도 된다)
	 */
	getPose() {
		return this.#pose;
	}

	//==============================================================================
	// 상태 바로 틀기. (섞지 않는다)
	//==============================================================================
	/**
	 * @param { number } layerIndex 층 번호.
	 * @param { number } stateIndex 상태 번호. (층이나 상태가 없으면 무시한다)
	 * @param { number } normalizedTime 시작할 정규화 시간. (기본 0)
	 */
	play(layerIndex, stateIndex, normalizedTime = 0) {
		const layer = this.getLayer(layerIndex);
		if (layer !== null && layer.getStates()[stateIndex] !== undefined) {
			layer.startState(stateIndex, normalizedTime);
		}
	}

	//==============================================================================
	// 상태로 섞어 들어가기. (전이 없이 직접, 섞는 중이면 지금 자세를 얼려 거기서 섞는다)
	//==============================================================================
	/**
	 * @param { number } layerIndex 층 번호.
	 * @param { number } stateIndex 상태 번호. (층이나 상태가 없으면 무시한다)
	 * @param { number } duration 섞는 시간. (초, 0 이하이면 바로)
	 * @param { number } normalizedTime 시작할 정규화 시간. (기본 0)
	 */
	crossFade(layerIndex, stateIndex, duration, normalizedTime = 0) {
		const layer = this.getLayer(layerIndex);
		if (layer !== null && layer.getStates()[stateIndex] !== undefined) {
			layer.startCrossFade(this.#context, stateIndex, duration, normalizedTime, null, layerIndex === 0);
		}
	}

	//==============================================================================
	// 모인 사건 꺼내기.
	//==============================================================================
	/**
	 * @returns { AnimatorEvent3D[] } 난 차례의 사건 목록. (꺼내면 비운다)
	 */
	takeEvents() {
		const eventList = this.#context.eventList;
		this.#context.eventList = [];
		return eventList;
	}

	//==============================================================================
	// 뿌리 옮김을 꺼낼 관절 설정.
	//==============================================================================
	/**
	 * @param { number | null } jointIndex 뿌리 관절 번호. (null 이면 끈다, 기본 꺼짐. 그 부모들은 움직이지 않는다고 본다)
	 */
	setRootMotionJoint(jointIndex) {
		const context = this.#context;
		if (jointIndex === null || jointIndex < 0 || jointIndex >= context.skeleton.getJointCount()) {
			context.rootMotionExtractor = null;
			return;
		}
		const rootMotionExtractor = new RootMotionExtractor3D(new Pose3D(context.skeleton), jointIndex);
		if (context.rootMotionExtractor !== null) {
			rootMotionExtractor.isHorizontal = context.rootMotionExtractor.isHorizontal;
			rootMotionExtractor.isVertical = context.rootMotionExtractor.isVertical;
			rootMotionExtractor.isRotation = context.rootMotionExtractor.isRotation;
		}
		context.rootMotionExtractor = rootMotionExtractor;
	}

	//==============================================================================
	// 뿌리 옮김 가운데 꺼낼 것 설정. (setRootMotionJoint 뒤에 부른다, 끄면 그 몫은 자세에 남는다)
	//==============================================================================
	/**
	 * @param { boolean } isHorizontal 가로(xz) 옮김을 꺼내면 참. (기본 참)
	 * @param { boolean } isVertical 세로(y) 옮김을 꺼내면 참. (기본 거짓, 뛰어오르기처럼 높이도 물체가 가져갈 때)
	 * @param { boolean } isRotation 위 축 돌림을 꺼내면 참. (기본 참)
	 */
	setRootMotionParts(isHorizontal, isVertical, isRotation) {
		const rootMotionExtractor = this.#context.rootMotionExtractor;
		if (rootMotionExtractor !== null) {
			rootMotionExtractor.isHorizontal = isHorizontal;
			rootMotionExtractor.isVertical = isVertical;
			rootMotionExtractor.isRotation = isRotation;
		}
	}

	//==============================================================================
	// 이번 갱신의 뿌리 옮김 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 옮김. (갱신 앞의 몸 방향이 기준인 모델 공간, 꺼져 있으면 0)
	 */
	getRootMotionTranslation() {
		const rootMotion = this.#context.rootMotion;
		return Vector3.create(rootMotion[0], rootMotion[1], rootMotion[2]);
	}

	//==============================================================================
	// 이번 갱신의 뿌리 돌림 반환.
	//==============================================================================
	/**
	 * @returns { Quaternion } 위 축(y) 둘레의 돌림. (꺼져 있으면 돌지 않음)
	 */
	getRootMotionRotation() {
		const halfAngle = this.#context.rootMotion[3] * 0.5;
		return Quaternion.create(0, System.Math.sin(halfAngle), 0, System.Math.cos(halfAngle));
	}

	//==============================================================================
	// 실수 매개변수 설정.
	//==============================================================================
	/**
	 * @param { string } name 매개변수 이름.
	 * @param { number } value 값. (같은 이름이 있으면 종류째 바꾼다)
	 */
	setFloat(name, value) {
		this.#context.parameters.setFloat(name, value);
	}

	//==============================================================================
	// 실수 매개변수 반환.
	//==============================================================================
	/**
	 * @param { string } name 매개변수 이름.
	 * @returns { number } 값. (없거나 실수가 아니면 0)
	 */
	getFloat(name) {
		return this.#context.parameters.getFloat(name);
	}

	//==============================================================================
	// 정수 매개변수 설정.
	//==============================================================================
	/**
	 * @param { string } name 매개변수 이름.
	 * @param { number } value 값. (소수점 아래는 버린다, 같은 이름이 있으면 종류째 바꾼다)
	 */
	setInteger(name, value) {
		this.#context.parameters.setInteger(name, value);
	}

	//==============================================================================
	// 정수 매개변수 반환.
	//==============================================================================
	/**
	 * @param { string } name 매개변수 이름.
	 * @returns { number } 값. (없거나 정수가 아니면 0)
	 */
	getInteger(name) {
		return this.#context.parameters.getInteger(name);
	}

	//==============================================================================
	// 참 거짓 매개변수 설정.
	//==============================================================================
	/**
	 * @param { string } name 매개변수 이름.
	 * @param { boolean } value 값. (같은 이름이 있으면 종류째 바꾼다)
	 */
	setBool(name, value) {
		this.#context.parameters.setBool(name, value);
	}

	//==============================================================================
	// 참 거짓 매개변수 반환.
	//==============================================================================
	/**
	 * @param { string } name 매개변수 이름.
	 * @returns { boolean } 값. (없거나 참 거짓이 아니면 거짓)
	 */
	getBool(name) {
		return this.#context.parameters.getBool(name);
	}

	//==============================================================================
	// 트리거 걸기. (그 트리거를 조건으로 쓴 전이가 타면 풀린다)
	//==============================================================================
	/**
	 * @param { string } name 매개변수 이름.
	 */
	setTrigger(name) {
		this.#context.parameters.setTrigger(name);
	}

	//==============================================================================
	// 트리거 풀기.
	//==============================================================================
	/**
	 * @param { string } name 매개변수 이름.
	 */
	resetTrigger(name) {
		this.#context.parameters.resetTrigger(name);
	}

	//==============================================================================
	// 트리거가 걸려 있는지 반환.
	//==============================================================================
	/**
	 * @param { string } name 매개변수 이름.
	 * @returns { boolean } 걸려 있으면 참.
	 */
	getTrigger(name) {
		return this.#context.parameters.getTrigger(name);
	}
}
