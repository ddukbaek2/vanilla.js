//==============================================================================
// 3D 블렌드 트리. (매개변수로 클립 여럿의 무게를 정한다: 1 차원, 2 차원, 직접)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 트리 안의 트리는 무게를 곱해 잎 클립의 목록으로 펼친 뒤 한 번에 섞는다.
// - 모든 잎이 같은 정규화 시간을 쓴다. 길이가 다른 걷기와 달리기를 섞어도 발이 맞고, 한 바퀴 길이는 잎마다의 길이를 무게로 평균한 것이다.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 삼각형 짓기에서 0 으로 보는 상대 오차.
const TRIANGULATION_TOLERANCE = 1e-9;

// 삼각형 안으로 보는 무게중심 좌표의 여유.
const BARYCENTRIC_TOLERANCE = 1e-12;


//==============================================================================
// 블렌드 트리의 종류.
//==============================================================================
/** @enum { number } */
export const BlendTreeType3D = System.Object.freeze({
	oneDimensional: 0, // 1 차원. (매개변수 하나, 기준 값이 이웃한 둘을 섞는다. 속도로 걷기와 달리기)
	twoDimensional: 1, // 2 차원. (매개변수 둘, 점 셋이 이루는 삼각형 안의 자리로 섞는다. 방향과 속도)
	direct: 2, // 직접. (자식마다 매개변수 하나가 무게다, 합이 1 이 되게 나눈다)
});


//==============================================================================
// 펼친 클립 목록. (안쪽용, 상태 하나가 이번 프레임에 섞을 잎 클립과 무게, 배열을 다시 쓴다)
//==============================================================================
export class BlendClipList3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { AnimationClip3D[] } */ clipList = []; // 잎 클립. (count 까지만 쓴다)
	/** @type { number[] } */ weightList = []; // 잎마다의 무게.
	/** @type { number } */ count = 0; // 잎 수.
	/** @type { number } */ weightSum = 0; // 무게의 합.
	/** @type { number } */ durationSum = 0; // 무게 x (길이 / 속도) 의 합.

	//==============================================================================
	// 비우기.
	//==============================================================================
	clear() {
		this.count = 0;
		this.weightSum = 0;
		this.durationSum = 0;
	}

	//==============================================================================
	// 잎 더하기.
	//==============================================================================
	/**
	 * @param { AnimationClip3D } clip 클립.
	 * @param { number } weight 무게. (0 이하면 무시한다)
	 * @param { number } speed 트리를 내려오며 곱한 속도.
	 */
	add(clip, weight, speed) {
		if (!(weight > 0)) {
			return;
		}
		this.clipList[this.count] = clip;
		this.weightList[this.count] = weight;
		this.count += 1;
		this.weightSum += weight;
		this.durationSum += weight * (clip.getDuration() / speed);
	}

	//==============================================================================
	// 한 바퀴 길이 반환. (무게 평균)
	//==============================================================================
	/**
	 * @returns { number } 길이. (초, 잎이 없으면 0)
	 */
	getDuration() {
		return this.weightSum > 0 ? this.durationSum / this.weightSum : 0;
	}

	//==============================================================================
	// 동작을 펼쳐 더하기.
	//==============================================================================
	/**
	 * @param { AnimationClip3D | BlendTree3D | null } motion 클립이나 트리. (null 이면 아무것도 더하지 않는다)
	 * @param { { getFloat: function(string): number } } parameters 매개변수를 읽을 곳. (Animator3D 가 든 Animator)
	 * @param { number } weight 이 동작의 무게.
	 * @param { number } speed 여기까지 곱한 속도.
	 */
	addMotion(motion, parameters, weight, speed) {
		if (motion === null) {
			return;
		}
		if (motion instanceof BlendTree3D) {
			motion.collectClips(parameters, weight, speed, this);
		}
		else {
			this.add(motion, weight, speed);
		}
	}
}


//==============================================================================
// 3D 블렌드 트리.
// - 1 차원: 기준 값이 이웃한 두 자식을 섞고, 맨 끝 기준 값 밖에서는 끝 자식만 쓴다.
// - 2 차원: 자식의 점을 들로네 삼각형으로 잇고, 매개변수의 점이 든 삼각형의 세 자식을 무게중심 좌표로 섞는다.
//   바깥이면 가장 가까운 테두리 위의 두 자식이다. 점이 움직여도 무게가 끊기지 않는다. (언리얼의 블렌드 스페이스, 고도의 BlendSpace2D 와 같은 꼴)
//   점이 겹치면 먼저 더한 자식만 쓰고, 모두 한 줄에 있으면 그 줄 위에서 이웃 둘을 섞는다.
// - 직접: 자식마다의 매개변수를 0 아래를 버리고 합이 1 이 되게 나눈다. 모두 0 이면 동작이 없는 것과 같다.
//==============================================================================
/**
 * @example <caption>속도로 서기, 걷기, 달리기 섞기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const skeleton = new Experimental.Skeleton3D([{ name: "root", parentIndex: null, translation: Vector3.zero(), rotation: Quaternion.identity(), scale: Vector3.one() }]);
 * const createClip = (name, duration) => new Experimental.AnimationClip3D(skeleton, name, duration, []);
 * const moveTree = new Experimental.BlendTree3D(Experimental.BlendTreeType3D.oneDimensional);
 * moveTree.setParameterNames("speed");
 * moveTree.addChild(createClip("idle", 2), 0);
 * moveTree.addChild(createClip("walk", 1.2), 1.5);
 * moveTree.addChild(createClip("run", 0.8), 4.5);
 * console.log(moveTree.calculateWeights([0.75]).join(" "), moveTree.calculateWeights([6]).join(" "));
 * @example <caption>방향과 속도로 네 방향 걷기 섞기</caption>
 * import { Vector3, Quaternion } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const skeleton = new Experimental.Skeleton3D([{ name: "root", parentIndex: null, translation: Vector3.zero(), rotation: Quaternion.identity(), scale: Vector3.one() }]);
 * const createClip = (name) => new Experimental.AnimationClip3D(skeleton, name, 1, []);
 * const strafeTree = new Experimental.BlendTree3D(Experimental.BlendTreeType3D.twoDimensional);
 * strafeTree.setParameterNames("moveX", "moveZ");
 * strafeTree.addChild(createClip("idle"), 0, 0);
 * strafeTree.addChild(createClip("forward"), 0, 1);
 * strafeTree.addChild(createClip("back"), 0, -1);
 * strafeTree.addChild(createClip("right"), 1, 0);
 * strafeTree.addChild(createClip("left"), -1, 0);
 * console.log(strafeTree.calculateWeights([0.25, 0.5]).join(" "));
 */
export class BlendTree3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #type;
	/** @private @type { string } */ #parameterNameX;
	/** @private @type { string } */ #parameterNameY;
	/** @private @type { { motion: AnimationClip3D | BlendTree3D, x: number, y: number, parameterName: string, speed: number }[] } */ #childList;
	/** @private @type { number[] } */ #sortedChildList; // 기준 값 차례의 자식 번호. (1 차원)
	/** @private @type { number[] } */ #triangleList; // 삼각형마다 자식 번호 셋. (2 차원, 반시계)
	/** @private @type { number[] } */ #edgeList; // 테두리 모서리마다 자식 번호 둘. (2 차원)
	/** @private @type { number[] } */ #parameterValueList; // 읽은 매개변수. (다시 쓴다)
	/** @private @type { number[] } */ #weightList; // 자식마다의 무게. (다시 쓴다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { number } type 종류. (BlendTreeType3D 의 값)
	 */
	constructor(type) {
		super();
		this.#type = type;
		this.#parameterNameX = "";
		this.#parameterNameY = "";
		this.#childList = [];
		this.#sortedChildList = [];
		this.#triangleList = [];
		this.#edgeList = [];
		this.#parameterValueList = [];
		this.#weightList = [];
	}

	//==============================================================================
	// 종류 반환.
	//==============================================================================
	/**
	 * @returns { number } 종류. (BlendTreeType3D 의 값)
	 */
	getType() {
		return this.#type;
	}

	//==============================================================================
	// 매개변수 이름 설정. (1 차원은 첫째만, 직접은 쓰지 않는다)
	//==============================================================================
	/**
	 * @param { string } parameterNameX 첫 실수 매개변수의 이름. (Animator3D.setFloat 로 넣는 것)
	 * @param { string } parameterNameY 둘째 실수 매개변수의 이름. (2 차원만, 기본 빈 글)
	 */
	setParameterNames(parameterNameX, parameterNameY = "") {
		this.#parameterNameX = parameterNameX;
		this.#parameterNameY = parameterNameY;
	}

	//==============================================================================
	// 자식 더하기. (1 차원과 2 차원)
	//==============================================================================
	/**
	 * @param { AnimationClip3D | BlendTree3D } motion 클립이나 트리.
	 * @param { number } x 기준 값이나 점의 x. (이 값일 때 이 자식만 나온다)
	 * @param { number } y 점의 y. (2 차원만, 기본 0)
	 * @returns { number } 자식 번호. (0 부터)
	 */
	addChild(motion, x, y = 0) {
		return this.#addChildEntry({ motion: motion, x: x, y: y, parameterName: "", speed: 1 });
	}

	//==============================================================================
	// 직접 무게 자식 더하기.
	//==============================================================================
	/**
	 * @param { AnimationClip3D | BlendTree3D } motion 클립이나 트리.
	 * @param { string } parameterName 무게로 쓸 실수 매개변수의 이름.
	 * @returns { number } 자식 번호. (0 부터)
	 */
	addDirectChild(motion, parameterName) {
		return this.#addChildEntry({ motion: motion, x: 0, y: 0, parameterName: parameterName, speed: 1 });
	}

	//==============================================================================
	// 자식을 넣고 차례와 삼각형 다시 짓기.
	//==============================================================================
	#addChildEntry(child) {
		this.#childList.push(child);
		const childIndex = this.#childList.length - 1;
		if (this.#type === BlendTreeType3D.oneDimensional) {
			let insertIndex = this.#sortedChildList.length;
			while (insertIndex > 0 && this.#childList[this.#sortedChildList[insertIndex - 1]].x > child.x) {
				insertIndex -= 1;
			}
			this.#sortedChildList.splice(insertIndex, 0, childIndex);
		}
		else if (this.#type === BlendTreeType3D.twoDimensional) {
			this.#buildTriangles();
		}
		return childIndex;
	}

	//==============================================================================
	// 자식의 속도 설정. (한 바퀴 길이를 잴 때 클립 길이를 나눈다)
	//==============================================================================
	/**
	 * @param { number } childIndex 자식 번호. (없는 번호면 무시한다)
	 * @param { number } speed 속도. (기본 1, 0 이하면 무시한다)
	 */
	setChildSpeed(childIndex, speed) {
		const child = this.#childList[childIndex];
		if (child !== undefined && speed > 0) {
			child.speed = speed;
		}
	}

	//==============================================================================
	// 자식 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 자식 수.
	 */
	getChildCount() {
		return this.#childList.length;
	}

	//==============================================================================
	// 되풀이하는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 되풀이하는 클립이 하나라도 있으면 참.
	 */
	isLoop() {
		return this.#childList.some((child) => child.motion.isLoop());
	}

	//==============================================================================
	// 매개변수 값으로 자식마다의 무게 셈하기.
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } parameterValues 매개변수 값. (1 차원은 하나, 2 차원은 x 와 y, 직접은 자식마다 하나)
	 * @returns { number[] } 자식마다의 무게. (합이 1, 자식이 없거나 직접의 값이 모두 0 이면 모두 0)
	 */
	calculateWeights(parameterValues) {
		const weightList = this.#childList.map(() => 0);
		this.#writeWeights(parameterValues, weightList);
		return weightList;
	}

	//==============================================================================
	// 잎 클립을 펼쳐 목록에 더하기. (안쪽용, 목록이 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { { getFloat: function(string): number } } parameters 매개변수를 읽을 곳.
	 * @param { number } weight 이 트리의 무게.
	 * @param { number } speed 여기까지 곱한 속도.
	 * @param { BlendClipList3D } clipList 더할 목록.
	 */
	collectClips(parameters, weight, speed, clipList) {
		const childCount = this.#childList.length;
		if (this.#type === BlendTreeType3D.direct) {
			for (let childIndex = 0; childIndex < childCount; ++childIndex) {
				this.#parameterValueList[childIndex] = parameters.getFloat(this.#childList[childIndex].parameterName);
			}
		}
		else {
			this.#parameterValueList[0] = parameters.getFloat(this.#parameterNameX);
			this.#parameterValueList[1] = this.#type === BlendTreeType3D.twoDimensional ? parameters.getFloat(this.#parameterNameY) : 0;
		}
		for (let childIndex = 0; childIndex < childCount; ++childIndex) {
			this.#weightList[childIndex] = 0;
		}
		this.#writeWeights(this.#parameterValueList, this.#weightList);
		for (let childIndex = 0; childIndex < childCount; ++childIndex) {
			const childWeight = this.#weightList[childIndex];
			if (childWeight > 0) {
				const child = this.#childList[childIndex];
				clipList.addMotion(child.motion, parameters, weight * childWeight, speed * child.speed);
			}
		}
	}

	//==============================================================================
	// 무게 적기. (weightList 는 0 으로 채워 준다)
	//==============================================================================
	#writeWeights(parameterValues, weightList) {
		if (this.#childList.length === 0) {
			return;
		}
		if (this.#type === BlendTreeType3D.oneDimensional) {
			this.#writeOneDimensionalWeights(parameterValues[0], weightList);
		}
		else if (this.#type === BlendTreeType3D.twoDimensional) {
			this.#writeTwoDimensionalWeights(parameterValues[0], parameterValues[1], weightList);
		}
		else {
			let weightSum = 0;
			for (let childIndex = 0; childIndex < this.#childList.length; ++childIndex) {
				const value = parameterValues[childIndex];
				weightList[childIndex] = value > 0 ? value : 0;
				weightSum += weightList[childIndex];
			}
			if (weightSum > 0) {
				for (let childIndex = 0; childIndex < this.#childList.length; ++childIndex) {
					weightList[childIndex] = weightList[childIndex] / weightSum;
				}
			}
		}
	}

	//==============================================================================
	// 1 차원 무게.
	//==============================================================================
	#writeOneDimensionalWeights(x, weightList) {
		const sortedChildList = this.#sortedChildList;
		const lastPosition = sortedChildList.length - 1;
		if (!(x > this.#childList[sortedChildList[0]].x)) {
			weightList[sortedChildList[0]] = 1;
			return;
		}
		for (let position = 0; position < lastPosition; ++position) {
			const lowIndex = sortedChildList[position];
			const highIndex = sortedChildList[position + 1];
			const highValue = this.#childList[highIndex].x;
			if (x < highValue) {
				const lowValue = this.#childList[lowIndex].x;
				const ratio = (x - lowValue) / (highValue - lowValue);
				weightList[lowIndex] = 1 - ratio;
				weightList[highIndex] = ratio;
				return;
			}
		}
		weightList[sortedChildList[lastPosition]] = 1;
	}

	//==============================================================================
	// 2 차원 무게. (든 삼각형의 무게중심 좌표, 밖이면 가장 가까운 테두리)
	//==============================================================================
	#writeTwoDimensionalWeights(x, y, weightList) {
		const childList = this.#childList;
		const triangleList = this.#triangleList;
		for (let triangleOffset = 0; triangleOffset < triangleList.length; triangleOffset += 3) {
			const firstIndex = triangleList[triangleOffset];
			const secondIndex = triangleList[triangleOffset + 1];
			const thirdIndex = triangleList[triangleOffset + 2];
			const first = childList[firstIndex];
			const second = childList[secondIndex];
			const third = childList[thirdIndex];
			const area = (second.x - first.x) * (third.y - first.y) - (second.y - first.y) * (third.x - first.x);
			const secondWeight = ((x - first.x) * (third.y - first.y) - (y - first.y) * (third.x - first.x)) / area;
			const thirdWeight = ((second.x - first.x) * (y - first.y) - (second.y - first.y) * (x - first.x)) / area;
			const firstWeight = 1 - secondWeight - thirdWeight;
			if (firstWeight >= -BARYCENTRIC_TOLERANCE && secondWeight >= -BARYCENTRIC_TOLERANCE && thirdWeight >= -BARYCENTRIC_TOLERANCE) {
				weightList[firstIndex] = System.Math.max(firstWeight, 0);
				weightList[secondIndex] = System.Math.max(secondWeight, 0);
				weightList[thirdIndex] = System.Math.max(thirdWeight, 0);
				return;
			}
		}

		// 바깥이면 가장 가까운 테두리 위의 점.
		const edgeList = this.#edgeList;
		let nearestEdgeOffset = -1;
		let nearestRatio = 0;
		let nearestDistanceSquared = 0;
		for (let edgeOffset = 0; edgeOffset < edgeList.length; edgeOffset += 2) {
			const from = childList[edgeList[edgeOffset]];
			const to = childList[edgeList[edgeOffset + 1]];
			const directionX = to.x - from.x;
			const directionY = to.y - from.y;
			const ratio = System.Math.min(System.Math.max(((x - from.x) * directionX + (y - from.y) * directionY) / (directionX * directionX + directionY * directionY), 0), 1);
			const differenceX = x - (from.x + directionX * ratio);
			const differenceY = y - (from.y + directionY * ratio);
			const distanceSquared = differenceX * differenceX + differenceY * differenceY;
			if (nearestEdgeOffset < 0 || distanceSquared < nearestDistanceSquared) {
				nearestEdgeOffset = edgeOffset;
				nearestRatio = ratio;
				nearestDistanceSquared = distanceSquared;
			}
		}
		if (nearestEdgeOffset < 0) {
			// 점이 하나뿐이다. (모두 겹친 것도 같다)
			weightList[0] = 1;
			return;
		}
		weightList[edgeList[nearestEdgeOffset]] = 1 - nearestRatio;
		weightList[edgeList[nearestEdgeOffset + 1]] = nearestRatio;
	}

	//==============================================================================
	// 들로네 삼각형과 테두리 짓기.
	// - 외접원 안에 다른 점이 없는 세 점을 번호 차례로 보며, 이미 넣은 삼각형과 겹치지 않으면 넣는다.
	//   네 점 넘게 한 원 위에 있어(네 방향, 여덟 방향 격자) 답이 여럿이어도 겹치거나 빈 곳 없이 하나로 정해진다.
	//==============================================================================
	#buildTriangles() {
		const childList = this.#childList;
		this.#triangleList = [];
		this.#edgeList = [];

		// 겹친 점은 먼저 더한 것만 쓴다.
		const pointList = [];
		for (let childIndex = 0; childIndex < childList.length; ++childIndex) {
			if (!pointList.some((pointIndex) => childList[pointIndex].x === childList[childIndex].x && childList[pointIndex].y === childList[childIndex].y)) {
				pointList.push(childIndex);
			}
		}
		const pointCount = pointList.length;
		for (let firstPosition = 0; firstPosition < pointCount; ++firstPosition) {
			for (let secondPosition = firstPosition + 1; secondPosition < pointCount; ++secondPosition) {
				for (let thirdPosition = secondPosition + 1; thirdPosition < pointCount; ++thirdPosition) {
					this.#tryAddTriangle(pointList, pointList[firstPosition], pointList[secondPosition], pointList[thirdPosition]);
				}
			}
		}

		// 삼각형 하나에만 든 모서리가 테두리다.
		const triangleList = this.#triangleList;
		for (let triangleOffset = 0; triangleOffset < triangleList.length; triangleOffset += 3) {
			for (let cornerIndex = 0; cornerIndex < 3; ++cornerIndex) {
				const fromIndex = triangleList[triangleOffset + cornerIndex];
				const toIndex = triangleList[triangleOffset + (cornerIndex + 1) % 3];
				if (!this.#hasTriangleEdge(toIndex, fromIndex)) {
					this.#edgeList.push(fromIndex, toIndex);
				}
			}
		}

		// 모두 한 줄이면 줄 위의 이웃끼리 잇는다.
		if (triangleList.length === 0) {
			const sortedPointList = pointList.slice().sort((leftIndex, rightIndex) => {
				if (childList[leftIndex].x !== childList[rightIndex].x) {
					return childList[leftIndex].x - childList[rightIndex].x;
				}
				return childList[leftIndex].y - childList[rightIndex].y;
			});
			for (let position = 0; position + 1 < sortedPointList.length; ++position) {
				this.#edgeList.push(sortedPointList[position], sortedPointList[position + 1]);
			}
		}
	}

	//==============================================================================
	// 그 방향의 모서리를 가진 삼각형이 있는지 반환.
	//==============================================================================
	#hasTriangleEdge(fromIndex, toIndex) {
		const triangleList = this.#triangleList;
		for (let triangleOffset = 0; triangleOffset < triangleList.length; triangleOffset += 3) {
			for (let cornerIndex = 0; cornerIndex < 3; ++cornerIndex) {
				if (triangleList[triangleOffset + cornerIndex] === fromIndex && triangleList[triangleOffset + (cornerIndex + 1) % 3] === toIndex) {
					return true;
				}
			}
		}
		return false;
	}

	//==============================================================================
	// 세 점이 들로네 삼각형이면 넣기.
	//==============================================================================
	#tryAddTriangle(pointList, firstIndex, secondIndex, thirdIndex) {
		const childList = this.#childList;
		const first = childList[firstIndex];
		const secondX = childList[secondIndex].x - first.x;
		const secondY = childList[secondIndex].y - first.y;
		const thirdX = childList[thirdIndex].x - first.x;
		const thirdY = childList[thirdIndex].y - first.y;
		const secondSquared = secondX * secondX + secondY * secondY;
		const thirdSquared = thirdX * thirdX + thirdY * thirdY;
		const area = secondX * thirdY - secondY * thirdX;
		if (System.Math.abs(area) <= TRIANGULATION_TOLERANCE * System.Math.max(secondSquared, thirdSquared)) {
			return;
		}

		// 외접원 안에 다른 점이 있으면 들로네 삼각형이 아니다.
		const centerX = (thirdY * secondSquared - secondY * thirdSquared) / (2 * area);
		const centerY = (secondX * thirdSquared - thirdX * secondSquared) / (2 * area);
		const radiusSquared = centerX * centerX + centerY * centerY;
		for (const pointIndex of pointList) {
			if (pointIndex === firstIndex || pointIndex === secondIndex || pointIndex === thirdIndex) {
				continue;
			}
			const differenceX = childList[pointIndex].x - first.x - centerX;
			const differenceY = childList[pointIndex].y - first.y - centerY;
			if (differenceX * differenceX + differenceY * differenceY < radiusSquared * (1 - TRIANGULATION_TOLERANCE)) {
				return;
			}
		}
		const triangle = area > 0 ? [firstIndex, secondIndex, thirdIndex] : [firstIndex, thirdIndex, secondIndex];
		for (let triangleOffset = 0; triangleOffset < this.#triangleList.length; triangleOffset += 3) {
			const otherTriangle = [this.#triangleList[triangleOffset], this.#triangleList[triangleOffset + 1], this.#triangleList[triangleOffset + 2]];
			if (!this.#isSeparatedByEdge(triangle, otherTriangle) && !this.#isSeparatedByEdge(otherTriangle, triangle)) {
				return;
			}
		}
		this.#triangleList.push(triangle[0], triangle[1], triangle[2]);
	}

	//==============================================================================
	// 한 삼각형의 모서리 하나가 다른 삼각형을 모두 바깥에 두는지 반환. (반시계, 닿는 것은 바깥으로 본다)
	//==============================================================================
	#isSeparatedByEdge(triangle, otherTriangle) {
		const childList = this.#childList;
		for (let cornerIndex = 0; cornerIndex < 3; ++cornerIndex) {
			const from = childList[triangle[cornerIndex]];
			const to = childList[triangle[(cornerIndex + 1) % 3]];
			const directionX = to.x - from.x;
			const directionY = to.y - from.y;
			let isSeparated = true;
			for (let otherCornerIndex = 0; otherCornerIndex < 3; ++otherCornerIndex) {
				const other = childList[otherTriangle[otherCornerIndex]];
				const differenceX = other.x - from.x;
				const differenceY = other.y - from.y;
				const side = directionX * differenceY - directionY * differenceX;
				const tolerance = TRIANGULATION_TOLERANCE * System.Math.max(directionX * directionX + directionY * directionY, differenceX * differenceX + differenceY * differenceY);
				if (side > tolerance) {
					isSeparated = false;
					break;
				}
			}
			if (isSeparated) {
				return true;
			}
		}
		return false;
	}
}
