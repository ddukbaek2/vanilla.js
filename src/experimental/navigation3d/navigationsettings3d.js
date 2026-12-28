//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 구역 값의 수. (0 부터 63 까지)
export const NAVIGATION3D_MAXIMUM_AREAS = 64;
// 칸 한 변의 최소 길이.
const MINIMUM_CELL_SIZE = 0.0001;
// 길이로 받는 값의 한도.
const MAXIMUM_LENGTH = 1000000;
// 반지름이 차지할 수 있는 칸 수의 한도. (타일 둘레로 더 굽는 폭이 이만큼 는다)
const MAXIMUM_RADIUS_CELLS = 256;


//==============================================================================
// 구역 값. (면마다 붙는 번호, 찾기 필터가 번호마다 비용과 막기를 정한다)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 2 부터 NAVIGATION3D_MAXIMUM_AREAS - 1 까지는 게임이 뜻을 정한다. (물, 길, 덤불)
//==============================================================================
/**
 * @class
 * @example <caption>물 구역을 더 비싸게</caption>
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const water = 2;
 * const filter = new Experimental.NavigationQueryFilter3D();
 * filter.setAreaCost(water, 4);
 * console.log(filter.getAreaCost(Experimental.NavigationArea3D.walkable), filter.getAreaCost(water)); // 1 4
 */
export class NavigationArea3D extends Object {
	//==============================================================================
	// 전역 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ static notWalkable = 0; // 걸을 수 없다. (이 값의 모양은 막기만 한다)
	/** @type { number } */ static walkable = 1; // 보통 땅.
}


//==============================================================================
// 내비게이션 메시를 굽는 설정.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 처음 값은 CharacterController3D 의 처음 값(반지름 0.4, 키 1.8, 턱 0.3, 비탈 45 도)과 맞다. 길이의 단위는 월드 단위다.
// - 칸이 작을수록 좁은 틈과 모퉁이가 정확해지고 굽는 시간은 칸 크기의 제곱에 반비례해 는다. 반지름의 2 분의 1 에서 3 분의 1 이 알맞다.
// - 틈의 폭이 지름보다 좁으면 지나가지 못하고, 지름에 칸 둘을 더한 것보다 넓으면 늘 지나간다. (그 사이는 칸의 자리에 달렸다)
//==============================================================================
/**
 * @example <caption>작은 캐릭터의 설정</caption>
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const settings = new Experimental.NavigationMeshSettings3D();
 * settings.agentRadius = 0.25;
 * settings.agentHeight = 1;
 * settings.cellSize = 0.1;
 * console.log(settings.stepHeight, settings.tileSize);
 */
export class NavigationMeshSettings3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ cellSize; // 칸 한 변의 길이.
	/** @type { number } */ tileSize; // 타일 한 변의 칸 수. (16 부터 256 까지)
	/** @type { number } */ agentRadius; // 에이전트의 반지름. (벽과 낭떠러지에서 이만큼 깎는다, 칸 256 개 폭까지)
	/** @type { number } */ agentHeight; // 에이전트의 키. (머리 위가 이보다 낮으면 지나가지 못한다)
	/** @type { number } */ stepHeight; // 오를 수 있는 턱의 높이.
	/** @type { number } */ slopeLimit; // 걸을 수 있는 비탈의 한도. (라디안)
	/** @type { number } */ minimumRegionArea; // 남길 외딴 덩이의 최소 넓이. (타일 끝에 닿은 덩이는 남긴다)
	/** @type { number } */ edgeMaximumError; // 외곽선을 줄일 때 원래 선에서 벗어나도 되는 거리. (칸 수)
	/** @type { number } */ detailSampleDistance; // 높이를 맞춰 볼 점의 간격. (0 이면 다각형의 꼭짓점 높이만 쓴다)
	/** @type { number } */ detailMaximumError; // 높이가 실제 땅과 달라도 되는 한도.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.cellSize = 0.2;
		this.tileSize = 64;
		this.agentRadius = 0.4;
		this.agentHeight = 1.8;
		this.stepHeight = 0.3;
		this.slopeLimit = 0.25 * System.Math.PI;
		this.minimumRegionArea = 1;
		this.edgeMaximumError = 1.3;
		this.detailSampleDistance = 1.2;
		this.detailMaximumError = 0.1;
	}

	//==============================================================================
	// 복사본 반환. (쓸 수 없는 값은 가까운 값으로, 수가 아닌 값은 처음 값으로 고친다)
	//==============================================================================
	/**
	 * @returns { NavigationMeshSettings3D } 새 설정.
	 */
	clone() {
		const settings = new NavigationMeshSettings3D();
		settings.cellSize = this.cellSize > 0 ? limitSetting(this.cellSize, MINIMUM_CELL_SIZE, MAXIMUM_LENGTH, settings.cellSize) : settings.cellSize;
		settings.tileSize = System.Math.floor(limitSetting(this.tileSize, 16, 256, settings.tileSize));
		settings.agentRadius = limitSetting(this.agentRadius, 0, settings.cellSize * MAXIMUM_RADIUS_CELLS, settings.agentRadius);
		settings.agentHeight = limitSetting(this.agentHeight, settings.cellSize * 0.5, MAXIMUM_LENGTH, settings.agentHeight);
		settings.stepHeight = System.Math.min(limitSetting(this.stepHeight, 0, MAXIMUM_LENGTH, settings.stepHeight), settings.agentHeight * 0.9);
		settings.slopeLimit = limitSetting(this.slopeLimit, 0, 0.5 * System.Math.PI, settings.slopeLimit);
		settings.minimumRegionArea = limitSetting(this.minimumRegionArea, 0, MAXIMUM_LENGTH * MAXIMUM_LENGTH, settings.minimumRegionArea);
		settings.edgeMaximumError = limitSetting(this.edgeMaximumError, 0, MAXIMUM_LENGTH, settings.edgeMaximumError);
		settings.detailSampleDistance = limitSetting(this.detailSampleDistance, 0, MAXIMUM_LENGTH, settings.detailSampleDistance);
		settings.detailMaximumError = limitSetting(this.detailMaximumError, 0, MAXIMUM_LENGTH, settings.detailMaximumError);
		return settings;
	}

	//==============================================================================
	// 타일 둘레로 더 굽는 칸 수 반환. (안에서 쓴다, 깎기와 이웃 견주기가 타일 밖의 모양까지 보는 폭)
	//==============================================================================
	/**
	 * @private
	 * @returns { number }
	 */
	getBorderSize() {
		return System.Math.ceil(this.agentRadius / this.cellSize - 0.000001) + 3;
	}
}

//==============================================================================
// 설정 하나를 쓸 수 있는 범위로 맞추기. (수가 아니면 대신할 값)
//==============================================================================
/**
 * @param { number } value
 * @param { number } minimum
 * @param { number } maximum
 * @param { number } fallback
 * @returns { number }
 */
function limitSetting(value, minimum, maximum, fallback) {
	const usable = System.Number.isNaN(value) ? fallback : value;
	return System.Math.min(maximum, System.Math.max(minimum, usable));
}
