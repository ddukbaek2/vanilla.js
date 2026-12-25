//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 전역 상수 목록.
//==============================================================================
/**
 * 견주기. (스텐실 비교와 깊이 비교가 같이 쓴다, 유니티 CompareFunction, WebGPU GPUCompareFunction 과 같은 여덟)
 * - 스텐실 비교는 (기준값 & 읽기 마스크) 를 왼쪽, (판의 값 & 읽기 마스크) 를 오른쪽에 둔다. less 는 기준값이 판의 값보다 작으면 통과한다.
 * - 깊이 비교는 그리는 화소의 깊이를 왼쪽, 판의 깊이를 오른쪽에 둔다. less 는 더 가까우면 통과하고, greater 는 가려진 자리만 통과한다.
 * @example <caption>가려진 자리만 그리는 재질</caption>
 * import { LitMaterial, CompareFunction } from "./vanilla.js";
 * const material = new LitMaterial({ name: "hidden" });
 * material.setDepthCompare(CompareFunction.greater);
 * if (material.getDepthCompare() !== CompareFunction.greater) {
 * 	throw new Error("depth compare " + material.getDepthCompare());
 * }
 */
export const CompareFunction = System.Object.freeze({
	never: "never", // 늘 떨어진다.
	less: "less", // 왼쪽이 작으면.
	equal: "equal", // 같으면.
	lessEqual: "lessEqual", // 왼쪽이 작거나 같으면. (깊이 비교의 처음 값)
	greater: "greater", // 왼쪽이 크면.
	notEqual: "notEqual", // 다르면.
	greaterEqual: "greaterEqual", // 왼쪽이 크거나 같으면.
	always: "always", // 늘 통과한다. (스텐실 비교의 처음 값)
});

/**
 * 스텐실 연산. (판의 스텐실 값을 바꾸는 법, 유니티 StencilOp, WebGPU GPUStencilOperation 과 같은 여덟)
 * @example <caption>지나간 자리의 스텐실에 기준값 쓰기</caption>
 * import { StencilState, StencilOperation } from "./vanilla.js";
 * const stencilState = new StencilState({ reference: 3, passOperation: StencilOperation.replace });
 * if (stencilState.passOperation !== StencilOperation.replace || stencilState.failOperation !== StencilOperation.keep) {
 * 	throw new Error("operations " + stencilState.passOperation + " " + stencilState.failOperation);
 * }
 */
export const StencilOperation = System.Object.freeze({
	keep: "keep", // 그대로 둔다. (처음 값)
	zero: "zero", // 0 으로.
	replace: "replace", // 기준값으로.
	increment: "increment", // 1 을 더한다. (255 에서 멈춤)
	decrement: "decrement", // 1 을 뺀다. (0 에서 멈춤)
	invert: "invert", // 비트를 뒤집는다.
	incrementWrap: "incrementWrap", // 1 을 더한다. (255 다음은 0)
	decrementWrap: "decrementWrap", // 1 을 뺀다. (0 다음은 255)
});

// 견주기의 차례. (번호 + 0x0200 이 GL 의 NEVER ~ ALWAYS 값이다)
const COMPARE_FUNCTION_LIST = System.Object.freeze(["never", "less", "equal", "lessEqual", "greater", "notEqual", "greaterEqual", "always"]);
const COMPARE_FUNCTION_GL_BASE = 0x0200;
export const COMPARE_FUNCTION_LESS_EQUAL_INDEX = 3;
export const COMPARE_FUNCTION_ALWAYS_INDEX = 7;

// 연산의 차례와 GL 값. (KEEP, ZERO, REPLACE, INCR, DECR, INVERT, INCR_WRAP, DECR_WRAP)
const STENCIL_OPERATION_LIST = System.Object.freeze(["keep", "zero", "replace", "increment", "decrement", "invert", "incrementWrap", "decrementWrap"]);
const STENCIL_OPERATION_GL_VALUES = System.Object.freeze([0x1E00, 0, 0x1E01, 0x1E02, 0x1E03, 0x150A, 0x8507, 0x8508]);
const STENCIL_MAXIMUM_VALUE = 255;


//==============================================================================
// 견주기의 번호 읽기. (CompareFunction 의 값이 아니면 -1)
//==============================================================================
/**
 * @param { any } compareFunction - CompareFunction 의 값.
 * @returns { number } 번호. (0 ~ 7, 아니면 -1)
 */
export function readCompareFunctionIndex(compareFunction) {
	return COMPARE_FUNCTION_LIST.indexOf(compareFunction);
}

//==============================================================================
// 견주기 번호의 GL 값.
//==============================================================================
/**
 * @param { number } index - readCompareFunctionIndex 의 번호. (0 ~ 7)
 * @returns { number } NEVER ~ ALWAYS.
 */
export function readCompareFunctionGlValue(index) {
	return COMPARE_FUNCTION_GL_BASE + index;
}

//==============================================================================
// 0 ~ 255 의 정수로 맞추기. (수가 아니면 기본값)
//==============================================================================
/**
 * @param { any } value - 받은 값.
 * @param { number } defaultValue - 수가 아닐 때의 값.
 * @returns { number } 0 ~ 255 의 정수.
 */
function readStencilValue(value, defaultValue) {
	return System.Number.isFinite(value) ? System.Math.max(0, System.Math.min(STENCIL_MAXIMUM_VALUE, System.Math.trunc(value))) : defaultValue;
}


//==============================================================================
// 스텐실 상태. (그리기 하나가 스텐실을 어떻게 견주고 바꾸는지, 고치지 않는 값 객체)
// - 재질(MaterialBase.setStencilState)이나 그리기 꼴(ToonRenderer.drawMesh 의 stencilState)에 건다. 둘 다 있으면 그리기 꼴이 먼저다.
// - 화소마다 (기준값 & 읽기 마스크) 와 (판의 값 & 읽기 마스크) 를 compare 로 견준다.
//   떨어지면 failOperation, 통과했는데 깊이 시험에 떨어지면 depthFailOperation, 둘 다 통과하면 passOperation 으로 판의 값을 바꾼다. 쓰기 마스크의 비트만 바뀐다.
// - 버린 화소(알파 시험, 디졸브, LOD 교차 페이드 디더)는 스텐실도 바꾸지 않는다. 그림자 깊이 판과 선의 판에는 걸지 않는다.
// - 판에 스텐실이 있어야 한다. 엔진 화면(캔버스와 엔진 화면 판)은 늘 있고, RenderTarget 과 PostProcessStack 은 생성 옵션 useStencil 을 켠 것만 있다.
//   스텐실이 없는 판이면 스텐실 없이 그리고 한 번 알린다. (GL 이 스텐실 없는 판에서 늘 통과시키는 것과 같다)
// - 2D 스텐실 자르기(돌아간 자르기, 둥근 자르기, 바깥 패스 동안의 자르기 사각형) 안의 화면에 바로 그리면 그 스텐실은 자르기 것이라 걸지 않고 한 번 알린다. 그런 자리는 useStencil 을 켠 판에 그려 얹는다.
// - 유니티 ShaderLab 의 Stencil { Ref, ReadMask, WriteMask, Comp, Pass, Fail, ZFail } 과 같은 칸이다.
//==============================================================================
/**
 * @example <caption>얼굴 자리에 51 을 쓰고, 그 자리에만 그리기</caption>
 * import { StencilState, StencilOperation, CompareFunction } from "./vanilla.js";
 * const faceStencil = new StencilState({ reference: 51, passOperation: StencilOperation.replace });
 * const insideFaceStencil = new StencilState({ reference: 51, compare: CompareFunction.equal });
 * if (faceStencil.compare !== CompareFunction.always || insideFaceStencil.readMask !== 255) {
 * 	throw new Error("unexpected defaults");
 * }
 */
export class StencilState {
	//==============================================================================
	// 생성. (주지 않은 칸은 늘 통과하고 아무것도 바꾸지 않는 값)
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } [options] - 스텐실 칸.
	 * @param { number } [options.reference] - 기준값. (0 ~ 255 의 정수, 기본 0)
	 * @param { string } [options.compare] - 견주기. (CompareFunction, 기본 always)
	 * @param { string } [options.passOperation] - 스텐실과 깊이를 모두 통과했을 때의 연산. (StencilOperation, 기본 keep)
	 * @param { string } [options.failOperation] - 스텐실에서 떨어졌을 때의 연산. (기본 keep)
	 * @param { string } [options.depthFailOperation] - 스텐실은 통과하고 깊이에서 떨어졌을 때의 연산. (기본 keep)
	 * @param { number } [options.readMask] - 견주기 앞에 두 값에 곱하는 비트. (0 ~ 255, 기본 255)
	 * @param { number } [options.writeMask] - 바꿀 수 있는 비트. (0 ~ 255, 기본 255)
	 */
	constructor(options = {}) {
		const readOperation = (operation) => {
			return STENCIL_OPERATION_LIST.includes(operation) ? operation : StencilOperation.keep;
		};
		/** @type { number } 기준값. */ this.reference = readStencilValue(options.reference, 0);
		/** @type { string } 견주기. */ this.compare = COMPARE_FUNCTION_LIST.includes(options.compare) ? options.compare : CompareFunction.always;
		/** @type { string } 스텐실과 깊이를 모두 통과했을 때의 연산. */ this.passOperation = readOperation(options.passOperation);
		/** @type { string } 스텐실에서 떨어졌을 때의 연산. */ this.failOperation = readOperation(options.failOperation);
		/** @type { string } 깊이에서 떨어졌을 때의 연산. */ this.depthFailOperation = readOperation(options.depthFailOperation);
		/** @type { number } 읽기 마스크. */ this.readMask = readStencilValue(options.readMask, STENCIL_MAXIMUM_VALUE);
		/** @type { number } 쓰기 마스크. */ this.writeMask = readStencilValue(options.writeMask, STENCIL_MAXIMUM_VALUE);
		System.Object.freeze(this);
	}
}

//==============================================================================
// 스텐실 상태가 판을 바꾸는지. (쓰기 마스크가 0 이 아니고 keep 이 아닌 연산이 있으면)
//==============================================================================
/**
 * @param { number } operationBits - readStencilOperationBits 의 값.
 * @param { number } valueBits - readStencilValueBits 의 값.
 * @returns { boolean } 바꾸면 true.
 */
export function isStencilWriting(operationBits, valueBits) {
	return (operationBits >> 3) !== 0 && (valueBits >> 16) !== 0;
}

//==============================================================================
// 스텐실 상태의 견주기와 연산을 수 하나로. (아래부터 3 비트씩 견주기, 떨어짐, 깊이 떨어짐, 통과, 견줄 것도 바꿀 것도 없으면 -1)
// - -1 은 스텐실을 켜지 않는 그리기다. 그리기 줄이 이 수와 readStencilValueBits 로 묶음을 가른다.
//==============================================================================
/**
 * @param { StencilState | null } stencilState - 스텐실 상태.
 * @returns { number } 비트. (0 ~ 4095, 스텐실을 켜지 않으면 -1)
 */
export function readStencilOperationBits(stencilState) {
	if (stencilState === null) {
		return -1;
	}
	const compareIndex = COMPARE_FUNCTION_LIST.indexOf(stencilState.compare);
	const operationBits = compareIndex | (STENCIL_OPERATION_LIST.indexOf(stencilState.failOperation) << 3) | (STENCIL_OPERATION_LIST.indexOf(stencilState.depthFailOperation) << 6) | (STENCIL_OPERATION_LIST.indexOf(stencilState.passOperation) << 9);
	if (compareIndex === COMPARE_FUNCTION_ALWAYS_INDEX && !isStencilWriting(operationBits, readStencilValueBits(stencilState))) {
		return -1;
	}
	return operationBits;
}

//==============================================================================
// 스텐실 상태의 세 수를 수 하나로. (아래부터 8 비트씩 기준값, 읽기 마스크, 쓰기 마스크)
//==============================================================================
/**
 * @param { StencilState | null } stencilState - 스텐실 상태.
 * @returns { number } 비트. (null 이면 0)
 */
export function readStencilValueBits(stencilState) {
	return stencilState === null ? 0 : stencilState.reference | (stencilState.readMask << 8) | (stencilState.writeMask << 16);
}

//==============================================================================
// 통과 연산만 바꾼 비트. (가짜 그림자가 겹친 자리를 한 번만 어둡게 하려고 쓴다)
//==============================================================================
/**
 * @param { number } operationBits - readStencilOperationBits 의 값.
 * @param { string } passOperation - StencilOperation 의 값.
 * @returns { number } 바꾼 비트.
 */
export function replaceStencilPassOperation(operationBits, passOperation) {
	return (operationBits & 511) | (STENCIL_OPERATION_LIST.indexOf(passOperation) << 9);
}

//==============================================================================
// 견주기와 연산 비트의 GL 값 하나. (자리 0 견주기, 1 떨어짐, 2 깊이 떨어짐, 3 통과)
//==============================================================================
/**
 * @param { number } operationBits - readStencilOperationBits 의 값. (0 이상)
 * @param { number } slot - 자리.
 * @returns { number } GL 의 열거 값.
 */
export function readStencilGlValue(operationBits, slot) {
	const index = (operationBits >> (slot * 3)) & 7;
	return slot === 0 ? COMPARE_FUNCTION_GL_BASE + index : STENCIL_OPERATION_GL_VALUES[index];
}
