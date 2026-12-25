//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Vector3 } from "../base/vector3.js";
import { FrontHairShadowPath } from "../core/qualitysettings.js";
import { createDepthTarget } from "./shadowmap.js";


//==============================================================================
// 앞머리 그림자. (DrawQueue3D.setHairShadow 의 속, 설정 다듬기와 화면에서 미는 거리와 머리카락 깊이 판, 게임은 그리기 줄로만 쓴다)
// - 머리카락 실루엣을 화면에서 해가 나아가는 쪽으로 정한 픽셀만큼 밀어, 그 자리에서 머리카락이 앞에 있는 얼굴 화소에 그늘 색을 곱한다.
// - 길은 둘이고 자리와 색의 셈이 같다. 화면 공간 길은 머리카락만 담은 깊이 판을 얼굴을 덮어 그릴 때 읽고, 메시 길은 머리카락 모형을 밀어 얼굴 화소에만 그린다. (스텐실의 맨 위 비트로 고른다)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 앞머리 그림자 기본값. (setHairShadow 에서 빠진 칸, 색은 가짜 그림자의 fakeShadowColor 와 같다)
const HAIR_SHADOW_DEFAULT_SETTINGS = System.Object.freeze({ offset: 8, strength: 1, softness: 2, resolutionScale: 1 });
const HAIR_SHADOW_DEFAULT_COLOR = System.Object.freeze([0.8, 0.7, 0.75]);
// 깊이 판 해상도 배율의 범위.
const HAIR_SHADOW_MINIMUM_RESOLUTION_SCALE = 0.25;
const HAIR_SHADOW_MAXIMUM_RESOLUTION_SCALE = 1;
// 메시 길이 얼굴 화소를 적는 스텐실 비트. (그린 뒤 0 으로 비운다, 아래 일곱 비트는 게임의 것)
export const HAIR_SHADOW_STENCIL_BIT = 128;


//==============================================================================
// 앞머리 그림자 설정 다듬기. (빠진 칸과 수가 아닌 칸은 기본값, 범위 밖은 자른다)
//==============================================================================
/**
 * @param { object | null | undefined } options - setHairShadow 의 인자.
 * @returns { object } { offset, color, strength, softness, resolutionScale, lightDirection, path } (새 객체)
 */
export function readHairShadowSettings(options) {
	const source = options !== null && options !== undefined ? options : {};
	const readNumber = (name, minimum, maximum) => {
		const value = source[name];
		const number = typeof value === "number" && System.Number.isFinite(value) ? value : HAIR_SHADOW_DEFAULT_SETTINGS[name];
		return System.Math.max(minimum, System.Math.min(maximum, number));
	};
	const readVector = (value, defaultValue) => {
		return value !== undefined && value !== null && [value[0], value[1], value[2]].every(System.Number.isFinite) ? [value[0], value[1], value[2]] : defaultValue;
	};
	return {
		offset: readNumber("offset", 0, System.Number.MAX_VALUE),
		color: readVector(source.color, HAIR_SHADOW_DEFAULT_COLOR.slice()).map((value) => System.Math.max(0, System.Math.min(1, value))),
		strength: readNumber("strength", 0, 1),
		softness: readNumber("softness", 0, System.Number.MAX_VALUE),
		resolutionScale: readNumber("resolutionScale", HAIR_SHADOW_MINIMUM_RESOLUTION_SCALE, HAIR_SHADOW_MAXIMUM_RESOLUTION_SCALE),
		lightDirection: readVector(source.lightDirection instanceof Vector3 ? source.lightDirection.toArray() : source.lightDirection, null),
		path: System.Object.values(FrontHairShadowPath).includes(source.path) ? source.path : null,
	};
}

//==============================================================================
// 그림자가 화면에서 밀리는 거리. (해가 나아가는 쪽을 화면에 내린 길이 1 의 쪽 x 거리, 해가 시선과 나란하면 화면에서 쪽이 없어 0)
//==============================================================================
/**
 * @param { ArrayLike<number> } viewElements - 보기 행렬의 원소.
 * @param { ArrayLike<number> } lightDirection - 해가 나아가는 쪽. ([x, y, z], 월드)
 * @param { number } distance - 거리. (픽셀)
 * @returns { Array<number> } [오른쪽, 위쪽] 픽셀.
 */
export function readHairShadowShift(viewElements, lightDirection, distance) {
	const viewX = viewElements[0] * lightDirection[0] + viewElements[4] * lightDirection[1] + viewElements[8] * lightDirection[2];
	const viewY = viewElements[1] * lightDirection[0] + viewElements[5] * lightDirection[1] + viewElements[9] * lightDirection[2];
	const screenLength = System.Math.sqrt(viewX * viewX + viewY * viewY);
	return screenLength > 0.000001 ? [viewX / screenLength * distance, viewY / screenLength * distance] : [0, 0];
}


//==============================================================================
// 머리카락 깊이 판. (화면 보기로 머리카락만 그린 깊이, 하드웨어 비교로 읽는다, 렌더러가 하나를 쥐고 크기가 바뀔 때만 다시 짓는다)
// - 깊이는 24 비트다. 16 비트는 가까운 면 0.1, 먼 면 100 인 보기에서 20 m 앞의 한 칸이 6 cm 라 머리카락과 얼굴의 앞뒤가 섞인다.
//==============================================================================
/**
 * @private
 */
export class HairShadowTarget {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { object | null } */ #depthTarget = null; // { framebuffer, depthTexture } (처음 그릴 때 짓는다)
	/** @private @type { number } */ #width = 0;
	/** @private @type { number } */ #height = 0;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더러와 같은 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
	}

	//==============================================================================
	// 크기 맞추기. (다를 때만 다시 짓는다)
	//==============================================================================
	/**
	 * @param { number } width - 너비. (픽셀)
	 * @param { number } height - 높이. (픽셀)
	 */
	resize(width, height) {
		if (this.#depthTarget !== null && this.#width === width && this.#height === height) {
			return;
		}
		this.destroy();
		this.#depthTarget = createDepthTarget(this.#webGL2RenderingContext, width, height, 24);
		this.#width = width;
		this.#height = height;
	}

	//==============================================================================
	// 깊이 패스 시작. (프레임버퍼와 뷰포트를 묶고 판 전체를 비운다, resize 뒤에)
	//==============================================================================
	beginRender() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, this.#depthTarget.framebuffer);
		webGL2RenderingContext.viewport(0, 0, this.#width, this.#height);
		webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.depthMask(true);
		webGL2RenderingContext.clear(webGL2RenderingContext.DEPTH_BUFFER_BIT);
	}

	//==============================================================================
	// 깊이 텍스처 반환. (sampler2DShadow, 짓기 전이면 null)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 깊이 텍스처.
	 */
	getDepthTexture() {
		return this.#depthTarget !== null ? this.#depthTarget.depthTexture : null;
	}

	//==============================================================================
	// 지우기.
	//==============================================================================
	destroy() {
		if (this.#depthTarget !== null) {
			this.#webGL2RenderingContext.deleteFramebuffer(this.#depthTarget.framebuffer);
			this.#webGL2RenderingContext.deleteTexture(this.#depthTarget.depthTexture);
			this.#depthTarget = null;
		}
	}
}
