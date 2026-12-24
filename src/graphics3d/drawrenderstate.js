//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { WebGLStateCache } from "../core/graphic/webglstatecache.js";
import { COMPARE_FUNCTION_LESS_EQUAL_INDEX, isStencilWriting, readCompareFunctionGlValue, readStencilGlValue } from "./stencilstate.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const RENDER_STATE_STENCIL = 1; // 그리기마다 건 렌더 상태: 스텐실. (apply 가 돌려주는 비트)
const RENDER_STATE_DEPTH_COMPARE = 2; // 깊이 비교. (걸기 전의 비교는 RENDER_STATE_PREVIOUS_COMPARE_SHIFT 부터의 세 비트)
const RENDER_STATE_DEPTH_WRITE_ON = 4; // 깊이 쓰기를 켰다. (풀 때 끈다)
const RENDER_STATE_DEPTH_WRITE_OFF = 8; // 깊이 쓰기를 껐다. (풀 때 켠다)
const RENDER_STATE_PREVIOUS_COMPARE_SHIFT = 4;
const STENCIL_VALUE_MASK = 255;
const COMPARE_FUNCTION_COUNT = 8;


//==============================================================================
// 그리기마다의 렌더 상태 걸기. (스텐실, 깊이 비교, 깊이 쓰기, Renderer3D 와 SkinnedModelRenderer 가 하나씩 들고 같은 규칙으로 건다)
// - 상태 캐시(WebGLStateCache)가 이미 그렇다고 기억하는 것은 다시 걸지 않는다.
// - 스텐실이 없는 판이나 2D 스텐실 자르기 안이면 스텐실을 걸지 않고 까닭마다 한 번 알린다.
//==============================================================================
/**
 * @private
 */
export class DrawRenderState {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { WebGLStateCache } */ #stateCache;
	/** @private @type { string } */ #ownerName; // 알림 글의 앞에 붙일 렌더러 이름.
	/** @private @type { boolean } */ #isStencilMissingReported = false; // 스텐실이 없는 판에 그린 것을 알렸는지.
	/** @private @type { boolean } */ #isStencilClipReported = false; // 2D 스텐실 자르기 안에서 그린 것을 알렸는지.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { string } ownerName - 알림 글의 앞에 붙일 렌더러 이름.
	 */
	constructor(webGL2RenderingContext, ownerName) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#stateCache = WebGLStateCache.attach(webGL2RenderingContext);
		this.#ownerName = ownerName;
	}

	//==============================================================================
	// 그리기 하나의 스텐실, 깊이 비교, 깊이 쓰기 걸기. (그리기 바로 앞에 부르고, 그린 뒤 release 로 푼다)
	// - 깊이 먼저 그리기 동안은 스텐실을 견주기만 하고(쓰기 마스크 0) 깊이 쓰기는 건드리지 않는다. 색을 칠하는 그리기가 스텐실을 한 번만 바꾸게.
	//==============================================================================
	/**
	 * @param { number } stencilOperationBits - 스텐실 견주기와 연산. (readStencilOperationBits, -1 이면 스텐실을 켜지 않음)
	 * @param { number } stencilValueBits - 스텐실 기준값과 두 마스크. (readStencilValueBits)
	 * @param { number } depthCompareIndex - 깊이 비교 번호. (readCompareFunctionIndex, lessEqual 이면 지금 그대로)
	 * @param { number } depthWrite - 깊이 쓰기. (1 켬, 0 끔, -1 이면 지금 그대로)
	 * @param { boolean } isDepthPrepass - 깊이 먼저 그리기 중인지.
	 * @returns { number } 건 것의 비트. (release 에 그대로 넘긴다, 0 이면 건 것이 없다)
	 */
	apply(stencilOperationBits, stencilValueBits, depthCompareIndex, depthWrite, isDepthPrepass) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const stateCache = this.#stateCache;
		let appliedBits = 0;
		if (stencilOperationBits >= 0 && this.isStencilDrawable()) {
			const reference = stencilValueBits & STENCIL_VALUE_MASK;
			const readMask = (stencilValueBits >> 8) & STENCIL_VALUE_MASK;
			const writeMask = isDepthPrepass ? 0 : (stencilValueBits >> 16) & STENCIL_VALUE_MASK;
			const compare = readStencilGlValue(stencilOperationBits, 0);
			const failOperation = readStencilGlValue(stencilOperationBits, 1);
			const depthFailOperation = readStencilGlValue(stencilOperationBits, 2);
			const passOperation = readStencilGlValue(stencilOperationBits, 3);
			if (!stateCache.isCapabilitySet(webGL2RenderingContext.STENCIL_TEST, true)) {
				webGL2RenderingContext.enable(webGL2RenderingContext.STENCIL_TEST);
			}
			if (!stateCache.isStencilFunction(compare, reference, readMask)) {
				webGL2RenderingContext.stencilFunc(compare, reference, readMask);
			}
			if (!stateCache.isStencilOperation(failOperation, depthFailOperation, passOperation)) {
				webGL2RenderingContext.stencilOp(failOperation, depthFailOperation, passOperation);
			}
			if (!stateCache.isStencilMask(writeMask)) {
				webGL2RenderingContext.stencilMask(writeMask);
			}
			if (writeMask !== 0 && isStencilWriting(stencilOperationBits, stencilValueBits)) {
				stateCache.markStencilWritten();
			}
			appliedBits |= RENDER_STATE_STENCIL;
		}
		if (depthCompareIndex !== COMPARE_FUNCTION_LESS_EQUAL_INDEX) {
			const previousCompareIndex = webGL2RenderingContext.getParameter(webGL2RenderingContext.DEPTH_FUNC) - webGL2RenderingContext.NEVER;
			webGL2RenderingContext.depthFunc(readCompareFunctionGlValue(depthCompareIndex));
			appliedBits |= RENDER_STATE_DEPTH_COMPARE | (previousCompareIndex << RENDER_STATE_PREVIOUS_COMPARE_SHIFT);
		}
		if (depthWrite >= 0 && !isDepthPrepass) {
			const isDepthWritten = webGL2RenderingContext.getParameter(webGL2RenderingContext.DEPTH_WRITEMASK);
			if (depthWrite === 1 && !isDepthWritten) {
				webGL2RenderingContext.depthMask(true);
				appliedBits |= RENDER_STATE_DEPTH_WRITE_ON;
			}
			else if (depthWrite === 0 && isDepthWritten) {
				webGL2RenderingContext.depthMask(false);
				appliedBits |= RENDER_STATE_DEPTH_WRITE_OFF;
			}
		}
		return appliedBits;
	}

	//==============================================================================
	// 그리기 하나의 렌더 상태 풀기. (걸기 전의 깊이 비교와 깊이 쓰기로, 스텐실은 끄고 쓰기 마스크를 모두 켠다, 비우기가 마스크를 따른다)
	//==============================================================================
	/**
	 * @param { number } appliedBits - apply 가 돌려준 비트.
	 */
	release(appliedBits) {
		if (appliedBits === 0) {
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if ((appliedBits & RENDER_STATE_STENCIL) !== 0) {
			webGL2RenderingContext.disable(webGL2RenderingContext.STENCIL_TEST);
			if (!this.#stateCache.isStencilMask(STENCIL_VALUE_MASK)) {
				webGL2RenderingContext.stencilMask(STENCIL_VALUE_MASK);
			}
		}
		if ((appliedBits & RENDER_STATE_DEPTH_COMPARE) !== 0) {
			webGL2RenderingContext.depthFunc(readCompareFunctionGlValue((appliedBits >> RENDER_STATE_PREVIOUS_COMPARE_SHIFT) % COMPARE_FUNCTION_COUNT));
		}
		if ((appliedBits & RENDER_STATE_DEPTH_WRITE_ON) !== 0) {
			webGL2RenderingContext.depthMask(false);
		}
		if ((appliedBits & RENDER_STATE_DEPTH_WRITE_OFF) !== 0) {
			webGL2RenderingContext.depthMask(true);
		}
	}

	//==============================================================================
	// 지금 그리는 판에 스텐실을 쓸 수 있는지. (쓸 수 없으면 까닭 하나에 한 번 알린다)
	//==============================================================================
	/**
	 * @returns { boolean } 쓸 수 있으면 true.
	 */
	isStencilDrawable() {
		if (!this.#stateCache.hasStencilAttachment()) {
			if (!this.#isStencilMissingReported) {
				this.#isStencilMissingReported = true;
				System.console.warn(`${this.#ownerName}: 스텐실이 없는 판에 스텐실을 준 그리기를 했습니다. 스텐실 없이 그립니다. (RenderTarget, PostProcessStack 은 생성 옵션 useStencil, ToonView3D 는 setStencilEnabled(true), 직접 지은 컨텍스트는 stencil: true)`);
			}
			return false;
		}
		// 렌더러는 그리기마다 스텐실을 풀므로, 켜져 있으면 바깥(2D 스텐실 자르기)이 켠 것이다.
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (webGL2RenderingContext.isEnabled(webGL2RenderingContext.STENCIL_TEST)) {
			if (!this.#isStencilClipReported) {
				this.#isStencilClipReported = true;
				System.console.warn(`${this.#ownerName}: 2D 스텐실 자르기 안에서 스텐실을 준 그리기를 했습니다. 판의 스텐실은 자르기 것이라 스텐실 없이 그립니다. (useStencil 을 켠 RenderTarget 이나 PostProcessStack 에 그려 얹습니다)`);
			}
			return false;
		}
		return true;
	}

	//==============================================================================
	// 지금의 스텐실 견주기, 연산, 쓰기 마스크 적어 두기. (프레임 밖에서 그리는 렌더러가 그리기 앞에 적고 끝에 restoreStencil 로 돌린다)
	//==============================================================================
	/**
	 * @returns { Array<number> } WebGLStateCache.readStencilState 의 값.
	 */
	saveStencil() {
		return this.#stateCache.readStencilState();
	}

	//==============================================================================
	// 적어 둔 스텐실 상태로 돌리기.
	//==============================================================================
	/**
	 * @param { Array<number> } stencilState - saveStencil 의 값.
	 */
	restoreStencil(stencilState) {
		this.#stateCache.applyStencilState(stencilState);
	}
}
