//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Vector3 } from "../base/vector3.js";
import { readHypot } from "./toon/toonrenderer.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 기준 크기의 기본 값. (경계 구 반지름, 유니티 LODGroup 기본 크기 1 의 반)
const DEFAULT_SIZE = 0.5;
// 단계가 바뀌는 문턱의 기본 여유. (문턱의 비율, 문턱을 이만큼 넘어야 바뀐다)
const DEFAULT_TRANSITION_MARGIN = 0.05;


//==============================================================================
// 눈에서 기준 점까지 거리.
//==============================================================================
/**
 * @param { object } camera - Camera3D.
 * @param { Vector3 } referencePoint - 기준 점. (월드)
 * @returns { number } 거리.
 */
function readEyeDistance(camera, referencePoint) {
	const eyePosition = camera.getEyePosition();
	return readHypot(referencePoint.x - eyePosition.x, referencePoint.y - eyePosition.y, referencePoint.z - eyePosition.z);
}

//==============================================================================
// 거리에서 화면 높이 비율 셈하기. (LodGroup.calculateScreenRelativeHeight 머리말)
//==============================================================================
/**
 * @param { object } camera - Camera3D.
 * @param { number } distance - 눈에서 기준 점까지 거리.
 * @param { number } size - 기준 크기. (경계 구 반지름)
 * @param { number } lodBias - LOD 배율.
 * @returns { number } 화면 높이 비율.
 */
function readScreenRelativeHeight(camera, distance, size, lodBias) {
	const projectionMatrix = camera.getProjectionMatrix();
	const projectionElements = projectionMatrix.getElements();
	const projectionScale = System.Math.abs(projectionElements[5]);
	if (camera.isOrthographic()) {
		return size * projectionScale * lodBias;
	}
	if (distance <= 0) {
		return System.Infinity;
	}
	return size * projectionScale / distance * lodBias;
}

//==============================================================================
// 문턱 배율을 건 단계 찾기. (앞에서부터 화면 높이 비율이 문턱 x 배율 이상인 첫 단계, 없으면 단계 수 = 끔)
//==============================================================================
/**
 * @param { Array<object> } levelList - 단계 목록. ({ screenRelativeHeight, nodes })
 * @param { number } screenRelativeHeight - 화면 높이 비율.
 * @param { number } thresholdScale - 문턱에 곱할 배율.
 * @returns { number } 단계 번호. (단계 수면 끔)
 */
function findLevel(levelList, screenRelativeHeight, thresholdScale) {
	const levelCount = levelList.length;
	for (let levelIndex = 0; levelIndex < levelCount; ++levelIndex) {
		const threshold = levelList[levelIndex].screenRelativeHeight * thresholdScale;
		if (screenRelativeHeight >= threshold) {
			return levelIndex;
		}
	}
	return levelCount;
}

//==============================================================================
// 여유를 둔 단계 고르기. (앞 단계가 없으면 여유 없이, 있으면 문턱을 여유만큼 넘어야 바꾼다)
// - 더 거친 쪽(작아짐)은 문턱 x (1 - 여유) 밑으로, 더 고운 쪽(커짐)은 문턱 x (1 + 여유) 위로 가야 바뀐다. (고도 visibility range margin 꼴)
//==============================================================================
/**
 * @param { Array<object> } levelList - 단계 목록.
 * @param { number } screenRelativeHeight - 화면 높이 비율.
 * @param { number } previousLevel - 앞 단계. (-1 이면 없음)
 * @param { number } transitionMargin - 여유. (문턱의 비율)
 * @returns { number } 고른 단계. (단계 수면 끔)
 */
function selectLevel(levelList, screenRelativeHeight, previousLevel, transitionMargin) {
	if (previousLevel < 0) {
		return findLevel(levelList, screenRelativeHeight, 1);
	}
	const coarserLevel = findLevel(levelList, screenRelativeHeight, 1 - transitionMargin);
	if (coarserLevel > previousLevel) {
		return coarserLevel;
	}
	const finerLevel = findLevel(levelList, screenRelativeHeight, 1 + transitionMargin);
	if (finerLevel < previousLevel) {
		return finerLevel;
	}
	return previousLevel;
}


//==============================================================================
// 거리에 따라 단계를 바꾸고 멀면 끄는 LOD 그룹. (유니티 LODGroup 꼴, 러스트 판 LodGroup 과 같다)
// - 단계: setLevels([{ screenRelativeHeight, nodes }, ...]). 앞이 가장 고운 단계다. 문턱은 앞에서 뒤로 줄어드는 화면 높이 비율(0 ~ 1, 1 이면 화면 높이만큼)이다.
//   화면 높이 비율이 그 단계 문턱 이상인 첫 단계를 고르고, 마지막 문턱 밑이면 모두 끈다. (단계 번호 = 단계 수)
// - 화면 높이 비율: 기준 구(기준 점 setReferencePoint, 반지름 setSize)의 지름이 화면 높이에서 차지하는 몫이다. (calculateScreenRelativeHeight)
//   원근은 반지름 x 투영 행렬의 세로 배율(1 / tan(세로 시야각 / 2)) / 눈에서 기준 점까지 거리, 직교는 반지름 x 2 / 보이는 높이다.
//   엔진 전역 LOD 배율(Engine.setLodBias, 유니티 QualitySettings.lodBias, 기본 1)을 곱한다. 배율이 크면 멀리까지 고운 단계를 쓴다.
// - 여유(setTransitionMargin, 기본 0.05): 앞 단계에서 바뀌려면 문턱을 그 비율만큼 넘어야 한다. 문턱 언저리에서 단계가 깜빡이지 않는다.
// - update(camera): 엔진 프레임마다 한 번 고른다. 같은 프레임에 다시 부르면 고르지 않고 그 단계를 쓴다.
//   그래서 그 프레임에 처음 넘긴 카메라가 주 카메라다. (그림자 패스, 작은 지도, 둘째 보기는 같은 단계를 쓴다, 엔진이 없으면 부를 때마다 고른다)
// - 노드 켜고 끄기: 단계가 바뀔 때만 노드의 setVisible 로 앞 단계 노드를 끄고 새 단계 노드를 켠다. 처음 고를 때(setLevels 뒤에도)는 모든 단계의 노드를 끄고 고른 단계 노드만 켠다.
//   한 노드를 여러 단계에 넣어도 된다. 단계가 바뀌지 않는 동안 게임이 바꾼 보이기는 그대로 둔다.
// - 툰 3D 처럼 프레임마다 그리기 줄에 담는 그리기는 getCurrentLevel 로 단계 번호를 읽어 그 단계의 모형을 담는다. (끔이면 담지 않는다)
// - 강제 단계: forceLevel(번호) 는 카메라와 상관없이 그 단계를 쓴다. (단계 수 이상이면 끔, 음수면 풀고 카메라로 고른다, 유니티 ForceLOD)
// - 교차 페이드(디더)는 아직 없다. 단계가 바뀌는 프레임에 바로 바뀐다.
//==============================================================================
/**
 * @example <caption>나무 세 단계, 멀면 끄기</caption>
 * import { LodGroup, Camera3D, Vector3, WorldNode } from "./vanilla.js";
 * const highNode = new WorldNode();
 * const middleNode = new WorldNode();
 * const lowNode = new WorldNode();
 * const lodGroup = new LodGroup();
 * lodGroup.setLevels([
 * 	{ screenRelativeHeight: 0.5, nodes: [highNode] },
 * 	{ screenRelativeHeight: 0.2, nodes: [middleNode] },
 * 	{ screenRelativeHeight: 0.05, nodes: [lowNode] },
 * ]);
 * lodGroup.setReferencePoint(0, 1, 0);
 * lodGroup.setSize(1);
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 1000);
 * camera.lookAt(Vector3.create(0, 1, 30), Vector3.create(0, 1, 0), Vector3.up());
 * const levelIndex = lodGroup.update(camera);
 * console.log(levelIndex, highNode.isVisible(), middleNode.isVisible(), lowNode.isVisible());
 */
/**
 * @example <caption>툰 그리기 줄에 고른 단계의 모형 담기</caption>
 * import { LodGroup, ToonDrawQueue, Matrix4 } from "./vanilla.js";
 * const lodGroup = new LodGroup();
 * lodGroup.setLevels([{ screenRelativeHeight: 0.3 }, { screenRelativeHeight: 0.08 }]);
 * const queue = new ToonDrawQueue();
 * const modelMatrix = Matrix4.createTranslation(0, 0, -20);
 * const drawLevel = (camera, meshList) => {
 * 	lodGroup.setBoundsFromMesh(meshList[0], modelMatrix);
 * 	const levelIndex = lodGroup.update(camera);
 * 	if (levelIndex < meshList.length) {
 * 		queue.addMesh(meshList[levelIndex], modelMatrix);
 * 	}
 * };
 * console.log(typeof drawLevel, lodGroup.getLevelCount());
 */
export class LodGroup {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Array<object> } */ #levelList; // 단계 목록. ({ screenRelativeHeight, nodes }, 받은 것의 사본)
	/** @private @type { Vector3 } */ #referencePoint; // 기준 점. (월드)
	/** @private @type { number } */ #size; // 기준 크기. (경계 구 반지름, 월드 단위)
	/** @private @type { number } */ #transitionMargin; // 단계가 바뀌는 문턱의 여유. (문턱의 비율)
	/** @private @type { number } */ #currentLevel; // 지금 단계. (-1 이면 아직 고르지 않음, 단계 수면 끔)
	/** @private @type { number } */ #forcedLevel; // 강제 단계. (-1 이면 카메라로 고름)
	/** @private @type { number } */ #selectedFrameNumber; // 마지막으로 고른 엔진 프레임 번호. (-1 이면 없음)
	/** @private @type { number } */ #distance; // 마지막으로 잰 눈에서 기준 점까지 거리.
	/** @private @type { number } */ #screenRelativeHeight; // 마지막으로 잰 화면 높이 비율. (LOD 배율을 곱한 것)

	//==============================================================================
	// 생성. (단계 없음, 기준 점 원점, 기준 크기 0.5, 여유 0.05)
	//==============================================================================
	constructor() {
		this.#levelList = [];
		this.#referencePoint = Vector3.create(0, 0, 0);
		this.#size = DEFAULT_SIZE;
		this.#transitionMargin = DEFAULT_TRANSITION_MARGIN;
		this.#currentLevel = -1;
		this.#forcedLevel = -1;
		this.#selectedFrameNumber = -1;
		this.#distance = 0;
		this.#screenRelativeHeight = 0;
	}

	//==============================================================================
	// 화면 높이 비율 셈하기. (기준 구의 지름이 화면 높이에서 차지하는 몫 x LOD 배율)
	// - 원근: 반지름 x 투영 행렬의 세로 배율 / 눈에서 기준 점까지 거리. (세로 배율은 1 / tan(세로 시야각 / 2), 거리가 0 이면 무한)
	// - 직교: 반지름 x 투영 행렬의 세로 배율. (세로 배율은 2 / 보이는 높이)
	// - 투영 행렬에서 읽어 원 행렬(setMatrices)을 쓴 카메라도 같게 셈한다.
	//==============================================================================
	/**
	 * @param { object } camera - Camera3D.
	 * @param { Vector3 } referencePoint - 기준 점. (월드)
	 * @param { number } size - 기준 크기. (경계 구 반지름, 월드 단위)
	 * @param { number } [lodBias] - LOD 배율. (기본 1)
	 * @returns { number } 화면 높이 비율.
	 * @example <caption>반지름 1 인 구가 10 떨어져 있을 때 화면 높이 비율</caption>
	 * import { LodGroup, Camera3D, Vector3 } from "./vanilla.js";
	 * const camera = new Camera3D();
	 * camera.setPerspective(Math.PI / 2, 0.1, 100);
	 * camera.lookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.up());
	 * const screenRelativeHeight = LodGroup.calculateScreenRelativeHeight(camera, Vector3.create(0, 0, 0), 1);
	 * console.log(screenRelativeHeight.toFixed(3));
	 */
	static calculateScreenRelativeHeight(camera, referencePoint, size, lodBias = 1) {
		const distance = readEyeDistance(camera, referencePoint);
		return readScreenRelativeHeight(camera, distance, size, lodBias);
	}

	//==============================================================================
	// 단계 목록 설정. (앞이 가장 고운 단계, 다음 update 에서 다시 고르고 모든 단계 노드의 보이기를 맞춘다)
	//==============================================================================
	/**
	 * @param { Array<object> } levelList - 단계 목록. ({ screenRelativeHeight: 문턱, nodes: 그 단계에서 켤 노드 배열(없으면 빈 배열) }, 문턱은 앞에서 뒤로 줄어들게 준다)
	 */
	setLevels(levelList) {
		const copiedLevelList = [];
		for (const level of levelList) {
			const nodes = level.nodes === undefined || level.nodes === null ? [] : level.nodes.slice();
			copiedLevelList.push({ screenRelativeHeight: level.screenRelativeHeight, nodes: nodes });
		}
		this.#levelList = copiedLevelList;
		this.#currentLevel = -1;
		this.#selectedFrameNumber = -1;
	}

	//==============================================================================
	// 단계 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 단계 수. (getCurrentLevel 이 이 값이면 끔)
	 */
	getLevelCount() {
		return this.#levelList.length;
	}

	//==============================================================================
	// 단계 반환.
	//==============================================================================
	/**
	 * @param { number } levelIndex - 단계 번호.
	 * @returns { object | null } { screenRelativeHeight, nodes }. (담아 둔 것, 고치지 않는다, 번호가 범위 밖이면 null)
	 */
	getLevel(levelIndex) {
		if (!(levelIndex >= 0 && levelIndex < this.#levelList.length)) {
			return null;
		}
		return this.#levelList[levelIndex];
	}

	//==============================================================================
	// 기준 점 설정. (거리를 재는 월드 자리, 보통 경계 구의 가운데)
	//==============================================================================
	/**
	 * @param { number } x - 월드 x.
	 * @param { number } y - 월드 y.
	 * @param { number } z - 월드 z.
	 */
	setReferencePoint(x, y, z) {
		this.#referencePoint.x = x;
		this.#referencePoint.y = y;
		this.#referencePoint.z = z;
	}

	//==============================================================================
	// 기준 점 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 기준 점. (담아 둔 벡터, 고치지 않는다)
	 */
	getReferencePoint() {
		return this.#referencePoint;
	}

	//==============================================================================
	// 기준 크기 설정. (경계 구 반지름, 0 이상의 유한한 수가 아니면 무시한다)
	//==============================================================================
	/**
	 * @param { number } size - 경계 구 반지름. (월드 단위)
	 */
	setSize(size) {
		if (!(size >= 0) || size === System.Infinity) {
			return;
		}
		this.#size = size;
	}

	//==============================================================================
	// 기준 크기 반환.
	//==============================================================================
	/**
	 * @returns { number } 경계 구 반지름. (기본 0.5)
	 */
	getSize() {
		return this.#size;
	}

	//==============================================================================
	// 툰 모형의 경계로 기준 점과 크기 정하기. (모형의 경계 구를 모형 행렬로 옮긴 구, 반지름은 세 축 길이 가운데 큰 것을 곱한다)
	// - 보통 가장 고운 단계의 모형을 준다. 움직이는 것은 행렬이 바뀔 때마다 다시 부른다.
	//==============================================================================
	/**
	 * @param { object } mesh - ToonRenderer.createMesh 의 결과.
	 * @param { Matrix4 } modelMatrix - 모형 행렬.
	 */
	setBoundsFromMesh(mesh, modelMatrix) {
		const center = mesh.boundingCenter;
		const elements = modelMatrix.getElements();
		const centerX = elements[0] * center[0] + elements[4] * center[1] + elements[8] * center[2] + elements[12];
		const centerY = elements[1] * center[0] + elements[5] * center[1] + elements[9] * center[2] + elements[13];
		const centerZ = elements[2] * center[0] + elements[6] * center[1] + elements[10] * center[2] + elements[14];
		const scaleX = readHypot(elements[0], elements[1], elements[2]);
		const scaleY = readHypot(elements[4], elements[5], elements[6]);
		const scaleZ = readHypot(elements[8], elements[9], elements[10]);
		const maximumScale = System.Math.max(scaleX, scaleY, scaleZ);
		this.setReferencePoint(centerX, centerY, centerZ);
		this.setSize(mesh.boundingRadius * maximumScale);
	}

	//==============================================================================
	// 단계가 바뀌는 문턱의 여유 설정. (0 이상 1 미만, 아니면 무시한다)
	//==============================================================================
	/**
	 * @param { number } transitionMargin - 문턱의 비율. (0 이면 여유 없음, 기본 0.05)
	 */
	setTransitionMargin(transitionMargin) {
		if (!(transitionMargin >= 0 && transitionMargin < 1)) {
			return;
		}
		this.#transitionMargin = transitionMargin;
	}

	//==============================================================================
	// 단계가 바뀌는 문턱의 여유 반환.
	//==============================================================================
	/**
	 * @returns { number } 문턱의 비율.
	 */
	getTransitionMargin() {
		return this.#transitionMargin;
	}

	//==============================================================================
	// 강제 단계 설정. (다음 update 부터 카메라와 상관없이 그 단계, 유니티 ForceLOD)
	//==============================================================================
	/**
	 * @param { number } levelIndex - 단계 번호. (단계 수 이상이면 끔, 음수면 풀고 카메라로 고른다)
	 */
	forceLevel(levelIndex) {
		if (!(levelIndex >= 0)) {
			this.#forcedLevel = -1;
			return;
		}
		this.#forcedLevel = System.Math.floor(levelIndex);
	}

	//==============================================================================
	// 강제 단계 반환.
	//==============================================================================
	/**
	 * @returns { number } 강제 단계. (-1 이면 카메라로 고름)
	 */
	getForcedLevel() {
		return this.#forcedLevel;
	}

	//==============================================================================
	// 단계 고르기와 노드 켜고 끄기. (엔진 프레임마다 처음 부를 때만 카메라로 재고 고른다, 머리말)
	//==============================================================================
	/**
	 * @param { object } camera - 주 카메라. (Camera3D)
	 * @returns { number } 지금 단계. (단계 수면 끔)
	 * @example <caption>카메라가 멀어지면 거친 단계로, 더 멀면 끔</caption>
	 * import { LodGroup, Camera3D, Vector3 } from "./vanilla.js";
	 * const lodGroup = new LodGroup();
	 * lodGroup.setLevels([{ screenRelativeHeight: 0.4 }, { screenRelativeHeight: 0.1 }]);
	 * lodGroup.setSize(1);
	 * const camera = new Camera3D();
	 * camera.setPerspective(Math.PI / 2, 0.1, 1000);
	 * const levelList = [];
	 * for (const distance of [2, 5, 50]) {
	 * 	camera.lookAt(Vector3.create(0, 0, distance), Vector3.create(0, 0, 0), Vector3.up());
	 * 	levelList.push(lodGroup.update(camera));
	 * }
	 * console.log(levelList.join(","), lodGroup.isCulled());
	 */
	update(camera) {
		const engine = System.vanillaEngine;
		let lodBias = 1;
		let frameNumber = -1;
		if (engine !== undefined && engine !== null) {
			lodBias = engine.getLodBias();
			frameNumber = engine.getFrameNumber();
		}
		let level = this.#currentLevel;
		const isSelectedThisFrame = frameNumber >= 0 && frameNumber === this.#selectedFrameNumber;
		if (!isSelectedThisFrame) {
			this.#selectedFrameNumber = frameNumber;
			const distance = readEyeDistance(camera, this.#referencePoint);
			this.#distance = distance;
			this.#screenRelativeHeight = readScreenRelativeHeight(camera, distance, this.#size, lodBias);
			level = selectLevel(this.#levelList, this.#screenRelativeHeight, this.#currentLevel, this.#transitionMargin);
		}
		if (this.#forcedLevel >= 0) {
			level = System.Math.min(this.#forcedLevel, this.#levelList.length);
		}
		this.applyLevel(level);
		return this.#currentLevel;
	}

	//==============================================================================
	// 단계 바꾸기와 노드 보이기 맞추기. (바뀔 때만, 처음이면 모든 단계 노드를 끄고 새 단계 노드를 켠다)
	//==============================================================================
	/**
	 * @param { number } level - 새 단계. (단계 수면 끔)
	 * @private
	 */
	applyLevel(level) {
		const previousLevel = this.#currentLevel;
		if (level === previousLevel) {
			return;
		}
		const levelList = this.#levelList;
		const nextNodes = level < levelList.length ? levelList[level].nodes : [];
		if (previousLevel < 0) {
			for (const otherLevel of levelList) {
				for (const node of otherLevel.nodes) {
					if (!nextNodes.includes(node)) {
						node.setVisible(false);
					}
				}
			}
		}
		else if (previousLevel < levelList.length) {
			for (const node of levelList[previousLevel].nodes) {
				if (!nextNodes.includes(node)) {
					node.setVisible(false);
				}
			}
		}
		for (const node of nextNodes) {
			node.setVisible(true);
		}
		this.#currentLevel = level;
	}

	//==============================================================================
	// 지금 단계 반환.
	//==============================================================================
	/**
	 * @returns { number } 지금 단계. (-1 이면 아직 고르지 않음, 단계 수면 끔)
	 */
	getCurrentLevel() {
		return this.#currentLevel;
	}

	//==============================================================================
	// 꺼졌는지. (마지막 단계 문턱 밑이거나 강제로 끔)
	//==============================================================================
	/**
	 * @returns { boolean } 지금 단계가 단계 수면 참.
	 */
	isCulled() {
		return this.#currentLevel >= this.#levelList.length;
	}

	//==============================================================================
	// 마지막으로 잰 거리 반환.
	//==============================================================================
	/**
	 * @returns { number } 주 카메라 눈에서 기준 점까지 거리. (아직 재지 않았으면 0)
	 */
	getDistance() {
		return this.#distance;
	}

	//==============================================================================
	// 마지막으로 잰 화면 높이 비율 반환.
	//==============================================================================
	/**
	 * @returns { number } 화면 높이 비율. (LOD 배율을 곱한 것, 아직 재지 않았으면 0)
	 */
	getScreenRelativeHeight() {
		return this.#screenRelativeHeight;
	}
}
