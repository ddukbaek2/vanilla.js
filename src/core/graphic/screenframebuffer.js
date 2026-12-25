//==============================================================================
// 엔진 화면 판. (EngineConfiguration.screenMsaaPath 가 ScreenMsaaPath.engine 일 때 Graphic 이 짓는다, 러스트 판 core/screenframebuffer.rs)
// - 캔버스는 antialias: false 로 짓고, 화면 MSAA 표본 수(QualityItem.screenMsaaSampleCount)가 2 이상이면 그리는 버퍼 크기의 멀티샘플 판
//   (색 RGB8, 깊이와 스텐실 DEPTH24_STENCIL8)에 그린 뒤 프레임 끝에 캔버스로 푼다. 표본 수를 바꾸면 다음 프레임 첫머리에서 판을 다시 짓는다.
// - 크롬이 antialias 캔버스를 그리는 꼴(멀티샘플 렌더버퍼에 그리고 블릿으로 명시 풀기)과 같아, 같은 표본 수면 캔버스 antialias 와 화소까지 같다.
//   다른 것은 표본 수를 실행 중 바꿀 수 있다는 것뿐이다.
// - 색은 캔버스(alpha: false)처럼 알파 없는 RGB8 이다. (대상 알파가 늘 1 이라는 Graphic 의 섞기 가정이 그대로 맞는다)
// - 판이 있는 동안 상태 캐시가 null 묶음(캔버스)을 이 판으로 돌리고 묶음을 읽으면 null 로 답한다. (WebGLStateCache.setScreenFramebuffer)
//   캔버스를 묶던 엔진, 게임 코드는 고치지 않고 화면 판에 그린다. 화면을 읽는 readPixels, copyTexSubImage2D 같은 것은 그 영역을 먼저 풀어 읽는다.
// - 표본 수가 2 보다 작으면 판을 짓지 않고 캔버스에 바로 그린다. (값이 들지 않는다)
// - preserveDrawingBuffer 가 거짓이면 프레임 첫머리에 판을 비운다. (크롬이 화면에 낸 뒤 드로잉 버퍼를 비우는 것과 같게, 색 0, 깊이 1, 스텐실 0)
//   판을 새로 지었을 때도 비운다.
// - 컨텍스트를 잃으면 판을 잊고(forget), 되살아난 뒤 다음 프레임 첫머리에서 다시 짓는다.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { ScreenMsaaResolvePath } from "../qualitysettings.js";
import { chooseSampleCount, readSupportedSampleCountList } from "./samplecount.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 판을 비우는 색. (크롬이 드로잉 버퍼를 비우는 값과 같다)
const SCREEN_CLEAR_COLOR = System.Object.freeze([0, 0, 0, 0]);


//==============================================================================
// 엔진 화면 판.
//==============================================================================
export class ScreenFramebuffer extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext; // 그릴 컨텍스트.
	/** @private @type { object } */ #webGLStateCache; // 컨텍스트의 상태 캐시. (WebGLStateCache, null 묶음을 이 판으로 돌린다)
	/** @private @type { boolean } */ #isPreserveDrawingBuffer; // 프레임 사이에 그린 것을 남기는지. (거짓이면 프레임 첫머리에 비운다)
	/** @private @type { number } */ #requestedSampleCount; // 바라는 표본 수. (0, 2, 4, 8)
	/** @private @type { Array<number> } */ #supportedSampleCountList; // 판의 색과 깊이 스텐실 포맷이 모두 받는 표본 수. (빈 목록이면 아직 못 읽었다)
	/** @private @type { WebGLFramebuffer | null } */ #framebuffer; // 멀티샘플 판. (없으면 null)
	/** @private @type { WebGLRenderbuffer | null } */ #colorRenderbuffer; // 색 렌더버퍼. (RGB8)
	/** @private @type { WebGLRenderbuffer | null } */ #depthStencilRenderbuffer; // 깊이와 스텐실 렌더버퍼. (DEPTH24_STENCIL8)
	/** @private @type { number } */ #width; // 판 너비. (픽셀)
	/** @private @type { number } */ #height; // 판 높이. (픽셀)
	/** @private @type { number } */ #sampleCount; // 판에 실제로 걸린 표본 수. (판이 없으면 0)
	/** @private @type { boolean } */ #isClearPending; // 다음 프레임 첫머리에 비울지. (판을 새로 지었을 때)
	/** @private @type { WebGLFramebuffer | null } */ #resolveFramebuffer; // 같은 형식으로 풀어 둘 판. (두 번 길과 화면 읽기에 쓴다, 처음 쓸 때 짓는다)
	/** @private @type { WebGLRenderbuffer | null } */ #resolveRenderbuffer; // 풀어 둘 판의 색 렌더버퍼. (RGB8)
	/** @private @type { number } */ #resolveWidth; // 풀어 둘 판 너비.
	/** @private @type { number } */ #resolveHeight; // 풀어 둘 판 높이.
	/** @private @type { string } */ #resolvePath; // 캔버스로 푸는 길. (ScreenMsaaResolvePath)
	/** @private @type { string } */ #canvasResolvePath; // 캔버스 색 형식으로 정한 길. (빈 글이면 아직 모른다, 판을 처음 지을 때 읽는다)
	/** @private @type { boolean } */ #isBuildFailureReported; // 판을 짓지 못했다고 이미 알렸는지. (한 번만 알린다)
	/** @private @type { Function } */ #screenReadResolver; // 상태 캐시에 넘기는 화면 읽기 풀이 함수.

	//==============================================================================
	// 생성. (판은 다음 beginFrame 에서 짓는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 그릴 컨텍스트. (antialias: false, alpha: false 로 지은 캔버스의 것)
	 * @param { object } webGLStateCache 컨텍스트의 상태 캐시. (WebGLStateCache)
	 * @param { boolean } isPreserveDrawingBuffer 프레임 사이에 그린 것을 남기는지.
	 */
	constructor(webGL2RenderingContext, webGLStateCache, isPreserveDrawingBuffer) {
		super();
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#webGLStateCache = webGLStateCache;
		this.#isPreserveDrawingBuffer = isPreserveDrawingBuffer === true;
		this.#requestedSampleCount = 0;
		this.#supportedSampleCountList = [];
		this.#framebuffer = null;
		this.#colorRenderbuffer = null;
		this.#depthStencilRenderbuffer = null;
		this.#width = 0;
		this.#height = 0;
		this.#sampleCount = 0;
		this.#isClearPending = false;
		this.#resolveFramebuffer = null;
		this.#resolveRenderbuffer = null;
		this.#resolveWidth = 0;
		this.#resolveHeight = 0;
		this.#resolvePath = ScreenMsaaResolvePath.none;
		this.#canvasResolvePath = "";
		this.#isBuildFailureReported = false;
		this.#screenReadResolver = (x, y, width, height) => {
			return this.resolveRegion(x, y, width, height);
		};
	}

	//==============================================================================
	// 바라는 표본 수 설정. (다음 beginFrame 에서 판을 다시 짓는다, 2 보다 작으면 판을 지운다)
	//==============================================================================
	/**
	 * @param { number } sampleCount 표본 수. (0, 2, 4, 8, 기기가 받는 수로 맞춰 짓는다)
	 */
	setRequestedSampleCount(sampleCount) {
		const requestedSampleCount = System.Number.isFinite(sampleCount) ? System.Math.max(0, System.Math.floor(sampleCount)) : 0;
		this.#requestedSampleCount = requestedSampleCount;
	}

	//==============================================================================
	// 바라는 표본 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 바라는 표본 수.
	 */
	getRequestedSampleCount() {
		return this.#requestedSampleCount;
	}

	//==============================================================================
	// 바라는 표본 수를 기기가 받는 수로 맞춘 값 반환. (2 보다 작으면 0, 받는 수 가운데 바라는 수보다 크거나 같은 가장 작은 것, 없으면 가장 큰 것)
	//==============================================================================
	/**
	 * @returns { number } 지을 표본 수.
	 */
	readLimitedSampleCount() {
		const requestedSampleCount = this.#requestedSampleCount;
		if (requestedSampleCount < 2) {
			return 0;
		}
		if (this.#supportedSampleCountList.length === 0) {
			const webGL2RenderingContext = this.#webGL2RenderingContext;
			this.#supportedSampleCountList = readSupportedSampleCountList(webGL2RenderingContext, [webGL2RenderingContext.RGB8, webGL2RenderingContext.DEPTH24_STENCIL8]);
		}
		return chooseSampleCount(requestedSampleCount, this.#supportedSampleCountList);
	}

	//==============================================================================
	// 판에 실제로 걸린 표본 수 반환. (판이 없으면 0)
	//==============================================================================
	/**
	 * @returns { number } 표본 수.
	 */
	getSampleCount() {
		return this.#sampleCount;
	}

	//==============================================================================
	// 멀티샘플 판 반환. (없으면 null)
	//==============================================================================
	/**
	 * @returns { WebGLFramebuffer | null } 판.
	 */
	getFramebuffer() {
		return this.#framebuffer;
	}

	//==============================================================================
	// 캔버스로 푸는 길 반환. (ScreenMsaaResolvePath, 판이 없으면 none)
	//==============================================================================
	/**
	 * @returns { string } 길.
	 */
	getResolvePath() {
		return this.#resolvePath;
	}

	//==============================================================================
	// 프레임 첫머리. (판을 크기와 표본 수에 맞춰 짓고 묶고, 남기지 않는 캔버스면 비운다)
	//==============================================================================
	/**
	 * @param { number } width 그리는 버퍼 너비. (픽셀)
	 * @param { number } height 그리는 버퍼 높이. (픽셀)
	 */
	beginFrame(width, height) {
		const sampleCount = this.readLimitedSampleCount();
		if (sampleCount < 2 || width <= 0 || height <= 0) {
			if (this.#framebuffer !== null) {
				this.destroyFramebuffer();
			}
			return;
		}
		if (this.#framebuffer === null || this.#width !== width || this.#height !== height || this.#sampleCount !== sampleCount) {
			this.buildFramebuffer(width, height, sampleCount);
			if (this.#framebuffer === null) {
				return;
			}
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const webGLStateCache = this.#webGLStateCache;
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.FRAMEBUFFER, this.#framebuffer);
		if (this.#isClearPending || !this.#isPreserveDrawingBuffer) {
			this.#isClearPending = false;
			this.clearFramebuffer();
		}
	}

	//==============================================================================
	// 프레임 끝. (그린 판을 캔버스로 풀고 판을 다시 묶는다)
	//==============================================================================
	present() {
		const framebuffer = this.#framebuffer;
		if (framebuffer === null) {
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const webGLStateCache = this.#webGLStateCache;
		const width = this.#width;
		const height = this.#height;
		// 블릿은 가위에 잘린다. (풀 때만 끈다)
		const isScissorEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST);
		if (isScissorEnabled) {
			webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		}
		let sourceFramebuffer = framebuffer;
		if (this.#resolvePath === ScreenMsaaResolvePath.twoPass) {
			const resolveFramebuffer = this.ensureResolveFramebuffer();
			webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, framebuffer);
			webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, resolveFramebuffer);
			webGL2RenderingContext.blitFramebuffer(0, 0, width, height, 0, 0, width, height, webGL2RenderingContext.COLOR_BUFFER_BIT, webGL2RenderingContext.NEAREST);
			sourceFramebuffer = resolveFramebuffer;
		}
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, sourceFramebuffer);
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, null);
		webGL2RenderingContext.blitFramebuffer(0, 0, width, height, 0, 0, width, height, webGL2RenderingContext.COLOR_BUFFER_BIT, webGL2RenderingContext.NEAREST);
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		if (isScissorEnabled) {
			webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		}
	}

	//==============================================================================
	// 화면 읽기 영역 풀기. (상태 캐시가 readPixels, copyTexSubImage2D 같은 것 앞에서 부른다)
	// - 멀티샘플 판은 바로 읽지 못해 그 영역을 같은 자리, 같은 형식(RGB8)의 판에 풀어 둔다. (블릿 풀기는 두 사각형이 같아야 한다)
	// - 그리는 묶음과 가위를 되돌린다. 읽는 묶음은 부른 쪽이 되돌린다.
	//==============================================================================
	/**
	 * @param { number } x 읽을 영역 왼쪽. (픽셀, 아래가 0)
	 * @param { number } y 읽을 영역 아래.
	 * @param { number } width 너비.
	 * @param { number } height 높이.
	 * @returns { WebGLFramebuffer | null } 풀어 둔 판. (판이 없으면 null)
	 */
	resolveRegion(x, y, width, height) {
		const framebuffer = this.#framebuffer;
		if (framebuffer === null) {
			return null;
		}
		const resolveFramebuffer = this.ensureResolveFramebuffer();
		const left = System.Math.max(0, System.Math.floor(x));
		const bottom = System.Math.max(0, System.Math.floor(y));
		const right = System.Math.min(this.#width, System.Math.floor(x) + System.Math.max(0, System.Math.floor(width)));
		const top = System.Math.min(this.#height, System.Math.floor(y) + System.Math.max(0, System.Math.floor(height)));
		if (right <= left || top <= bottom) {
			return resolveFramebuffer;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const webGLStateCache = this.#webGLStateCache;
		const previousDrawFramebuffer = webGLStateCache.getDrawFramebuffer();
		const isScissorEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST);
		if (isScissorEnabled) {
			webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		}
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, framebuffer);
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, resolveFramebuffer);
		webGL2RenderingContext.blitFramebuffer(left, bottom, right, top, left, bottom, right, top, webGL2RenderingContext.COLOR_BUFFER_BIT, webGL2RenderingContext.NEAREST);
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, previousDrawFramebuffer);
		if (isScissorEnabled) {
			webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		}
		return resolveFramebuffer;
	}

	//==============================================================================
	// 컨텍스트를 잃었을 때 판 잊기. (잃은 컨텍스트의 객체라 지우지 않는다, 다음 beginFrame 에서 다시 짓는다)
	//==============================================================================
	forget() {
		this.#webGLStateCache.setScreenFramebuffer(null, null);
		this.#framebuffer = null;
		this.#colorRenderbuffer = null;
		this.#depthStencilRenderbuffer = null;
		this.#resolveFramebuffer = null;
		this.#resolveRenderbuffer = null;
		this.#width = 0;
		this.#height = 0;
		this.#sampleCount = 0;
		this.#resolveWidth = 0;
		this.#resolveHeight = 0;
		this.#resolvePath = ScreenMsaaResolvePath.none;
		this.#canvasResolvePath = "";
	}

	//==============================================================================
	// 판 짓기. (있던 판은 지운다, 짓지 못하면 판 없이 캔버스에 바로 그리고 한 번 알린다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } width 너비.
	 * @param { number } height 높이.
	 * @param { number } sampleCount 표본 수. (기기가 받는 수로 맞춘 것)
	 */
	buildFramebuffer(width, height, sampleCount) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const webGLStateCache = this.#webGLStateCache;
		this.destroyFramebuffer();
		if (this.#canvasResolvePath === "") {
			this.#canvasResolvePath = this.readCanvasResolvePath();
		}
		const previousRenderbuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.RENDERBUFFER_BINDING);
		const colorRenderbuffer = webGL2RenderingContext.createRenderbuffer();
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, colorRenderbuffer);
		webGL2RenderingContext.renderbufferStorageMultisample(webGL2RenderingContext.RENDERBUFFER, sampleCount, webGL2RenderingContext.RGB8, width, height);
		const actualSampleCount = webGL2RenderingContext.getRenderbufferParameter(webGL2RenderingContext.RENDERBUFFER, webGL2RenderingContext.RENDERBUFFER_SAMPLES);
		const depthStencilRenderbuffer = webGL2RenderingContext.createRenderbuffer();
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, depthStencilRenderbuffer);
		webGL2RenderingContext.renderbufferStorageMultisample(webGL2RenderingContext.RENDERBUFFER, sampleCount, webGL2RenderingContext.DEPTH24_STENCIL8, width, height);
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, previousRenderbuffer);
		const framebuffer = webGL2RenderingContext.createFramebuffer();
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.framebufferRenderbuffer(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.RENDERBUFFER, colorRenderbuffer);
		webGL2RenderingContext.framebufferRenderbuffer(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.DEPTH_STENCIL_ATTACHMENT, webGL2RenderingContext.RENDERBUFFER, depthStencilRenderbuffer);
		const status = webGL2RenderingContext.checkFramebufferStatus(webGL2RenderingContext.FRAMEBUFFER);
		if (status !== webGL2RenderingContext.FRAMEBUFFER_COMPLETE || actualSampleCount < 2) {
			webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.deleteFramebuffer(framebuffer);
			webGL2RenderingContext.deleteRenderbuffer(colorRenderbuffer);
			webGL2RenderingContext.deleteRenderbuffer(depthStencilRenderbuffer);
			if (!this.#isBuildFailureReported) {
				this.#isBuildFailureReported = true;
				System.console.warn("ScreenFramebuffer: multisample screen framebuffer (" + sampleCount + " samples) is not complete, drawing to the canvas without MSAA.");
			}
			return;
		}
		this.#framebuffer = framebuffer;
		this.#colorRenderbuffer = colorRenderbuffer;
		this.#depthStencilRenderbuffer = depthStencilRenderbuffer;
		this.#width = width;
		this.#height = height;
		this.#sampleCount = actualSampleCount;
		this.#isClearPending = true;
		this.#resolvePath = this.#canvasResolvePath;
		webGLStateCache.setScreenFramebuffer(framebuffer, this.#screenReadResolver);
	}

	//==============================================================================
	// 판 지우기. (상태 캐시에서 거두고 캔버스를 묶는다)
	//==============================================================================
	/**
	 * @private
	 */
	destroyFramebuffer() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const webGLStateCache = this.#webGLStateCache;
		const framebuffer = this.#framebuffer;
		webGLStateCache.setScreenFramebuffer(null, null);
		if (framebuffer !== null) {
			if (webGLStateCache.getDrawFramebuffer() === framebuffer || webGLStateCache.getReadFramebuffer() === framebuffer) {
				webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			}
			webGL2RenderingContext.deleteFramebuffer(framebuffer);
			webGL2RenderingContext.deleteRenderbuffer(this.#colorRenderbuffer);
			webGL2RenderingContext.deleteRenderbuffer(this.#depthStencilRenderbuffer);
		}
		if (this.#resolveFramebuffer !== null) {
			webGL2RenderingContext.deleteFramebuffer(this.#resolveFramebuffer);
			webGL2RenderingContext.deleteRenderbuffer(this.#resolveRenderbuffer);
		}
		this.#framebuffer = null;
		this.#colorRenderbuffer = null;
		this.#depthStencilRenderbuffer = null;
		this.#resolveFramebuffer = null;
		this.#resolveRenderbuffer = null;
		this.#width = 0;
		this.#height = 0;
		this.#sampleCount = 0;
		this.#resolveWidth = 0;
		this.#resolveHeight = 0;
		this.#resolvePath = ScreenMsaaResolvePath.none;
	}

	//==============================================================================
	// 캔버스 색 형식으로 푸는 길 정하기. (캔버스가 알파 없는 8 비트 색이면 블릿 한 번, 아니면 두 번)
	// - 멀티샘플 풀기 블릿은 두 판의 색 형식이 같아야 한다. 화면 판은 RGB8 이다.
	//==============================================================================
	/**
	 * @private
	 * @returns { string } 길. (ScreenMsaaResolvePath.direct 나 twoPass)
	 */
	readCanvasResolvePath() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const webGLStateCache = this.#webGLStateCache;
		const previousReadFramebuffer = webGLStateCache.getReadFramebuffer();
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, null);
		const redSize = webGL2RenderingContext.getFramebufferAttachmentParameter(webGL2RenderingContext.READ_FRAMEBUFFER, webGL2RenderingContext.BACK, webGL2RenderingContext.FRAMEBUFFER_ATTACHMENT_RED_SIZE);
		const alphaSize = webGL2RenderingContext.getFramebufferAttachmentParameter(webGL2RenderingContext.READ_FRAMEBUFFER, webGL2RenderingContext.BACK, webGL2RenderingContext.FRAMEBUFFER_ATTACHMENT_ALPHA_SIZE);
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, previousReadFramebuffer);
		if (redSize === 8 && alphaSize === 0) {
			return ScreenMsaaResolvePath.direct;
		}
		return ScreenMsaaResolvePath.twoPass;
	}

	//==============================================================================
	// 풀어 둘 판 읽기. (판 크기와 같게 짓거나 고친다)
	//==============================================================================
	/**
	 * @private
	 * @returns { WebGLFramebuffer } 풀어 둘 판.
	 */
	ensureResolveFramebuffer() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const webGLStateCache = this.#webGLStateCache;
		if (this.#resolveFramebuffer !== null && this.#resolveWidth === this.#width && this.#resolveHeight === this.#height) {
			return this.#resolveFramebuffer;
		}
		if (this.#resolveFramebuffer !== null) {
			webGL2RenderingContext.deleteFramebuffer(this.#resolveFramebuffer);
			webGL2RenderingContext.deleteRenderbuffer(this.#resolveRenderbuffer);
		}
		const previousRenderbuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.RENDERBUFFER_BINDING);
		const previousDrawFramebuffer = webGLStateCache.getDrawFramebuffer();
		const previousReadFramebuffer = webGLStateCache.getReadFramebuffer();
		const resolveRenderbuffer = webGL2RenderingContext.createRenderbuffer();
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, resolveRenderbuffer);
		webGL2RenderingContext.renderbufferStorage(webGL2RenderingContext.RENDERBUFFER, webGL2RenderingContext.RGB8, this.#width, this.#height);
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, previousRenderbuffer);
		const resolveFramebuffer = webGL2RenderingContext.createFramebuffer();
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, resolveFramebuffer);
		webGL2RenderingContext.framebufferRenderbuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.RENDERBUFFER, resolveRenderbuffer);
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, previousDrawFramebuffer);
		webGLStateCache.bindExactFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, previousReadFramebuffer);
		this.#resolveFramebuffer = resolveFramebuffer;
		this.#resolveRenderbuffer = resolveRenderbuffer;
		this.#resolveWidth = this.#width;
		this.#resolveHeight = this.#height;
		return resolveFramebuffer;
	}

	//==============================================================================
	// 묶인 판 비우기. (색 0, 깊이 1, 스텐실 0. 가위를 끄고 색과 깊이 쓰기를 켠 채로 비운 뒤 되돌린다, 비우기 값 상태는 건드리지 않는다)
	//==============================================================================
	/**
	 * @private
	 */
	clearFramebuffer() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const isScissorEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST);
		if (isScissorEnabled) {
			webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		}
		const colorWriteMask = webGL2RenderingContext.getParameter(webGL2RenderingContext.COLOR_WRITEMASK);
		const isColorWriteMaskFull = colorWriteMask[0] && colorWriteMask[1] && colorWriteMask[2] && colorWriteMask[3];
		if (!isColorWriteMaskFull) {
			webGL2RenderingContext.colorMask(true, true, true, true);
		}
		const isDepthWriteEnabled = webGL2RenderingContext.getParameter(webGL2RenderingContext.DEPTH_WRITEMASK);
		if (!isDepthWriteEnabled) {
			webGL2RenderingContext.depthMask(true);
		}
		webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, SCREEN_CLEAR_COLOR);
		webGL2RenderingContext.clearBufferfi(webGL2RenderingContext.DEPTH_STENCIL, 0, 1, 0);
		if (!isDepthWriteEnabled) {
			webGL2RenderingContext.depthMask(false);
		}
		if (!isColorWriteMaskFull) {
			webGL2RenderingContext.colorMask(colorWriteMask[0], colorWriteMask[1], colorWriteMask[2], colorWriteMask[3]);
		}
		if (isScissorEnabled) {
			webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		}
	}
}
