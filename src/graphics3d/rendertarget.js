//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { RenderTargetImage } from "../core/graphic/rendertargetimage.js";
import { chooseSampleCount, readSupportedSampleCountList } from "../core/graphic/samplecount.js";


//==============================================================================
// 위 줄부터 놓은 미리 곱한 알파 RGBA 픽셀을 캔버스에 담기. (캔버스는 곧은 알파를 받는다)
// - 알파보다 밝은 색(더하기 섞기로 그린 빛)은 알파를 그 색의 가장 밝은 값까지 올린다. (캔버스는 알파보다 밝은 색을 담지 못해, 두면 빛이 사라진다)
// - 곧은 값 round(255 * 색 / 알파) 에 다시 알파를 곱해 반올림하면 늘 원래 값이라, 텍스처에 올린 바이트가 읽은 바이트와 같다.
//==============================================================================
/**
 * @param { number } width 너비. (픽셀)
 * @param { number } height 높이. (픽셀)
 * @param { Uint8Array } pixels 위 줄부터 놓은 미리 곱한 알파 RGBA.
 * @returns { HTMLCanvasElement | OffscreenCanvas | null } 새 캔버스. (2D 컨텍스트를 얻지 못하면 null)
 */
function createCanvasFromPremultipliedPixels(width, height, pixels) {
	const straightPixels = new System.Uint8ClampedArray(pixels.length);
	for (let offset = 0; offset < pixels.length; offset += 4) {
		const red = pixels[offset];
		const green = pixels[offset + 1];
		const blue = pixels[offset + 2];
		const alpha = System.Math.max(pixels[offset + 3], red, green, blue);
		if (alpha === 0) {
			continue;
		}
		straightPixels[offset] = System.Math.floor((red * 510 + alpha) / (alpha * 2));
		straightPixels[offset + 1] = System.Math.floor((green * 510 + alpha) / (alpha * 2));
		straightPixels[offset + 2] = System.Math.floor((blue * 510 + alpha) / (alpha * 2));
		straightPixels[offset + 3] = alpha;
	}
	let canvas = null;
	if (System.document === undefined) {
		canvas = new System.OffscreenCanvas(width, height);
	}
	else {
		canvas = System.document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
	}
	const canvasRenderingContext = canvas.getContext("2d", { willReadFrequently: true });
	if (canvasRenderingContext === null) {
		return null;
	}
	const imageData = new System.ImageData(straightPixels, width, height);
	canvasRenderingContext.putImageData(imageData, 0, 0);
	return canvas;
}


const ZERO_STENCIL_VALUE_LIST = new System.Int32Array([0]); // 스텐실을 비울 값.


//==============================================================================
// 렌더 타겟. (오프스크린 프레임버퍼 + 컬러 텍스처 [+ 깊이 렌더버퍼 / 깊이 텍스처])
// - 포스트 프로세싱 체인의 기본 단위.
// - 옵션으로 다중 컬러 어태치먼트(MRT) / 반정밀 실수 컬러(HDR) / 깊이 텍스처 / 멀티샘플 / 깊이 비트를 켤 수 있다.
//   { colorAttachmentCount: 1, useFloatColor: false, useDepthTexture: false, sampleCount: 0, depthBits: 16, useStencil: false }
// - sampleCount 가 2 이상이면 멀티샘플(MSAA) 렌더버퍼에 그리고 resolve() 가 컬러 텍스처(와 깊이 텍스처)로 푼다.
//   색과 깊이 포맷이 모두 받는 수 가운데 청한 수보다 크거나 같은 가장 작은 수로 짓고, 그런 수가 없으면 가장 큰 받는 수로 짓는다. (GL 이 정하는 규칙과 같다, 4 만 받는 기기에서 2 를 청하면 4)
//   받는 수가 없거나 프레임버퍼가 완성되지 않으면 멀티샘플 없이 짓는다. (getSampleCount)
//   멀티샘플이면 getFramebuffer 는 그리는 멀티샘플 프레임버퍼, getResolveFramebuffer 는 텍스처가 붙은 프레임버퍼다. 텍스처를 읽기 전에 resolve() 를 부른다.
// - resolve() 는 푼 뒤에도 멀티샘플 색과 깊이를 그대로 둔다. (invalidateFramebuffer 로 버리는 것은 아이패드와 아이폰 사파리에서 프레임마다 수 ~ 수십 ms 가 붙고 이득이 재어지지 않아 하지 않는다, 풀고 나서 이어 그리는 것도 된다)
//   setMultisampleDiscardedAfterResolve(true) 면 푼 뒤 푼 것(색 어태치먼트, 깊이 텍스처를 쓰면 깊이)을 invalidateFramebuffer 로 버린다. (기본 꺼짐, 기기에서 이득을 잰 뒤에만 켠다)
// - depthBits 는 깊이 렌더버퍼의 비트 수(16 이나 24)다. 깊이 텍스처는 늘 24 비트다. 멀티샘플이면서 깊이 텍스처를 쓰면 멀티샘플 깊이도 24 비트로 지어 그대로 푼다.
// - useStencil 은 스텐실 8 비트다. (그리기 꼴이나 재질의 StencilState 를 이 판에 그릴 때 켠다) 켜면 깊이와 스텐실을 한 포맷(DEPTH24_STENCIL8)으로 지어 depthBits 와 상관없이 깊이가 24 비트가 되고, 깊이를 붙이지 않은 판(useDepth false)에는 붙지 않는다.
//   깊이 텍스처를 같이 켜도 셰이더는 깊이만 읽는다. resolve 는 깊이 텍스처로 풀 때 스텐실도 같이 푼다. render 는 스텐실도 0 으로 비운다. 직접 bind 해 그리면 STENCIL_BUFFER_BIT 도 같이 비운다.
//   2D 스텐실 자르기 안에서 직접 bind 하면 자르기의 스텐실 시험이 이 판에 걸리니, 그런 자리에서는 render 로 그린다.
// - 2D 의 그림으로 쓰기: getColorImage 가 색 텍스처를 복사하지 않는 살아 있는 그림(RenderTargetImage)으로 준다. Sprite, UIImageView, Graphic 의 그림 그리기가 받는다.
//   render 가 2D 그리기 사이에서 이 타깃에 한 번 그리고 푼다. 매 프레임 부르지 않으면 마지막에 그린 것이 그대로 남는다. (유니티 Camera.Render, 언리얼 SceneCapture 의 CaptureScene 자리)
// - 굽기: readImage 가 지금 픽셀을 보통 2D 그림(캔버스)으로 굽고, bakeImage 는 타깃을 짓고 한 번 그려 굽고 지우는 것까지 한 번에 한다. (유니티 Texture2D.ReadPixels 자리)
//   픽셀을 읽는 동안 GPU 를 기다리므로 씬을 불러올 때 부른다.
//==============================================================================
/**
 * @example <caption>멀티샘플 렌더 타겟에 그리고 텍스처로 풀기</caption>
 * import { RenderTarget } from "./build/vanilla.js";
 *
 * const canvas = document.createElement("canvas");
 * const webGL2RenderingContext = canvas.getContext("webgl2");
 * const renderTarget = new RenderTarget(webGL2RenderingContext, 256, 256, true, { useDepthTexture: true, sampleCount: 4 });
 * renderTarget.bind();
 * webGL2RenderingContext.clearColor(0.2, 0.4, 0.8, 1.0);
 * webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
 * renderTarget.resolve();
 * webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
 * const sampleCount = renderTarget.getSampleCount();
 * const colorTexture = renderTarget.getColorTexture();
 * const depthTexture = renderTarget.getDepthTexture();
 * console.log(sampleCount, colorTexture !== null, depthTexture !== null);
 * renderTarget.destroy();
 */
export class RenderTarget extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { WebGLFramebuffer | null } */ #framebuffer;
	/** @private @type { WebGLTexture[] } */ #colorTextureList;
	/** @private @type { WebGLRenderbuffer | null } */ #depthRenderbuffer;
	/** @private @type { WebGLTexture | null } */ #depthTexture;
	/** @private @type { number } */ #width;
	/** @private @type { number } */ #height;
	/** @private @type { boolean } */ #useDepth;
	/** @private @type { number } */ #colorAttachmentCount;
	/** @private @type { boolean } */ #useFloatColor;
	/** @private @type { boolean } */ #useDepthTexture;
	/** @private @type { number } */ #requestedSampleCount; // 옵션으로 받은 표본 수.
	/** @private @type { number } */ #sampleCount; // 실제로 지은 표본 수. (0 이면 멀티샘플 없음)
	/** @private @type { number } */ #depthBits;
	/** @private @type { boolean } */ #useStencil; // 깊이와 함께 스텐실 8 비트를 붙이는지. (DEPTH24_STENCIL8)
	/** @private @type { WebGLFramebuffer | null } */ #multisampleFramebuffer;
	/** @private @type { WebGLRenderbuffer[] } */ #multisampleColorRenderbufferList;
	/** @private @type { WebGLRenderbuffer | null } */ #multisampleDepthRenderbuffer;
	/** @private @type { boolean } */ #isMultisampleDiscardedAfterResolve; // resolve 가 푼 뒤 멀티샘플 색과 깊이를 버리는지. (기본 false)
	/** @private @type { Array<RenderTargetImage | undefined> } */ #colorImageList; // 어태치먼트마다 돌려쓰는 살아 있는 그림. (getColorImage 가 처음 부를 때 짓는다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { number } width 가로 크기. (픽셀)
	 * @param { number } height 세로 크기. (픽셀)
	 * @param { boolean } useDepth 깊이 어태치먼트를 붙일지.
	 * @param { object | null } options { colorAttachmentCount = 1, useFloatColor = false, useDepthTexture = false, sampleCount = 0, depthBits = 16, useStencil = false } (null 이면 모두 기본값)
	 * @example <caption>컬러 어태치먼트 둘(MRT)과 실수 컬러</caption>
	 * import { RenderTarget } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const renderTarget = new RenderTarget(webGL2RenderingContext, 320, 180, true, { colorAttachmentCount: 2, useFloatColor: true });
	 * const firstTexture = renderTarget.getColorTexture(0);
	 * const secondTexture = renderTarget.getColorTexture(1);
	 * console.log(firstTexture !== null, secondTexture !== null);
	 * renderTarget.resize(640, 360);
	 * const width = renderTarget.getWidth();
	 * const height = renderTarget.getHeight();
	 * console.log(width, height);
	 * renderTarget.destroy();
	 */
	constructor(webGL2RenderingContext, width, height, useDepth, options = null) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#framebuffer = null;
		this.#colorTextureList = [];
		this.#depthRenderbuffer = null;
		this.#depthTexture = null;
		this.#width = 0;
		this.#height = 0;
		this.#useDepth = useDepth;
		this.#colorAttachmentCount = options && options.colorAttachmentCount ? options.colorAttachmentCount : 1;
		this.#useFloatColor = options ? options.useFloatColor === true : false;
		this.#useDepthTexture = options ? options.useDepthTexture === true : false;
		this.#requestedSampleCount = options && options.sampleCount ? System.Math.max(0, System.Math.floor(options.sampleCount)) : 0;
		this.#sampleCount = 0;
		this.#useStencil = useDepth && options !== null && options !== undefined && options.useStencil === true;
		this.#depthBits = this.#useStencil || (options && options.depthBits === 24) ? 24 : 16;
		this.#isMultisampleDiscardedAfterResolve = false;
		this.#colorImageList = [];
		this.#multisampleFramebuffer = null;
		this.#multisampleColorRenderbufferList = [];
		this.#multisampleDepthRenderbuffer = null;

		// 실수 컬러 렌더링 확장. (RGBA16F 를 컬러 어태치먼트로 쓰려면 필요)
		if (this.#useFloatColor) {
			webGL2RenderingContext.getExtension("EXT_color_buffer_float");
		}

		this.resize(width, height);
	}

	//==============================================================================
	// 크기 변경. (같은 크기면 무시, 다르면 리소스 재생성, 묶여 있던 프레임버퍼로 돌림)
	// - 같은 프레임에 이 타깃의 그림(getColorImage)을 이미 그렸으면 바꾸지 않는다. 쌓아 둔 2D 묶음이 지운 텍스처를 읽는다. (그리기 앞이나 tick 에서 바꾼다)
	//==============================================================================
	/**
	 * @param { number } width 새 가로 크기. (픽셀)
	 * @param { number } height 새 세로 크기. (픽셀)
	 */
	resize(width, height) {
		const currentWidth = this.getWidth();
		const currentHeight = this.getHeight();
		if (width === currentWidth && height === currentHeight) {
			return;
		}

		this.destroy();

		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		const useFloatColor = this.getUseFloatColor();
		const internalFormat = useFloatColor ? webGL2RenderingContext.RGBA16F : webGL2RenderingContext.RGBA8;
		const componentType = useFloatColor ? webGL2RenderingContext.HALF_FLOAT : webGL2RenderingContext.UNSIGNED_BYTE;
		const colorAttachmentCount = this.getColorAttachmentCount();
		const depthRenderbufferFormat = this.getDepthInternalFormat();
		const depthAttachmentPoint = this.#useStencil ? webGL2RenderingContext.DEPTH_STENCIL_ATTACHMENT : webGL2RenderingContext.DEPTH_ATTACHMENT;

		// 멀티샘플 프레임버퍼. (컬러 렌더버퍼 개수만큼과 깊이 렌더버퍼, 완성되지 않으면 지우고 멀티샘플 없이)
		const multisampleDepthFormat = this.getUseDepthTexture() && !this.#useStencil ? webGL2RenderingContext.DEPTH_COMPONENT24 : depthRenderbufferFormat;
		const formatList = this.#useDepth ? [internalFormat, multisampleDepthFormat] : [internalFormat];
		let sampleCount = this.readSupportedSampleCount(this.#requestedSampleCount, formatList);
		if (sampleCount > 0) {
			const multisampleFramebuffer = webGL2RenderingContext.createFramebuffer();
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, multisampleFramebuffer);
			const multisampleColorRenderbufferList = [];
			const multisampleDrawBufferList = [];
			for (let attachmentIndex = 0; attachmentIndex < colorAttachmentCount; ++attachmentIndex) {
				const colorRenderbuffer = webGL2RenderingContext.createRenderbuffer();
				webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, colorRenderbuffer);
				webGL2RenderingContext.renderbufferStorageMultisample(webGL2RenderingContext.RENDERBUFFER, sampleCount, internalFormat, width, height);
				const attachmentPoint = webGL2RenderingContext.COLOR_ATTACHMENT0 + attachmentIndex;
				webGL2RenderingContext.framebufferRenderbuffer(webGL2RenderingContext.FRAMEBUFFER, attachmentPoint, webGL2RenderingContext.RENDERBUFFER, colorRenderbuffer);
				multisampleColorRenderbufferList.push(colorRenderbuffer);
				multisampleDrawBufferList.push(attachmentPoint);
			}
			if (colorAttachmentCount > 1) {
				webGL2RenderingContext.drawBuffers(multisampleDrawBufferList);
			}
			let multisampleDepthRenderbuffer = null;
			if (this.#useDepth) {
				multisampleDepthRenderbuffer = webGL2RenderingContext.createRenderbuffer();
				webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, multisampleDepthRenderbuffer);
				webGL2RenderingContext.renderbufferStorageMultisample(webGL2RenderingContext.RENDERBUFFER, sampleCount, multisampleDepthFormat, width, height);
				webGL2RenderingContext.framebufferRenderbuffer(webGL2RenderingContext.FRAMEBUFFER, depthAttachmentPoint, webGL2RenderingContext.RENDERBUFFER, multisampleDepthRenderbuffer);
			}
			webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, null);
			this.#multisampleFramebuffer = multisampleFramebuffer;
			this.#multisampleColorRenderbufferList = multisampleColorRenderbufferList;
			this.#multisampleDepthRenderbuffer = multisampleDepthRenderbuffer;
			const framebufferStatus = webGL2RenderingContext.checkFramebufferStatus(webGL2RenderingContext.FRAMEBUFFER);
			if (framebufferStatus !== webGL2RenderingContext.FRAMEBUFFER_COMPLETE) {
				this.destroyMultisample();
				sampleCount = 0;
			}
		}
		this.#sampleCount = sampleCount;

		const framebuffer = webGL2RenderingContext.createFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);

		// 컬러 어태치먼트. (개수만큼 텍스처 생성, 실수 컬러는 RGBA16F)
		const colorTextureList = [];
		const drawBufferList = [];
		for (let attachmentIndex = 0; attachmentIndex < colorAttachmentCount; ++attachmentIndex) {
			const colorTexture = webGL2RenderingContext.createTexture();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, colorTexture);
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, internalFormat, width, height, 0, webGL2RenderingContext.RGBA, componentType, null);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
			const attachmentPoint = webGL2RenderingContext.COLOR_ATTACHMENT0 + attachmentIndex;
			webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, attachmentPoint, webGL2RenderingContext.TEXTURE_2D, colorTexture, 0);
			colorTextureList.push(colorTexture);
			drawBufferList.push(attachmentPoint);
		}
		if (colorAttachmentCount > 1) {
			webGL2RenderingContext.drawBuffers(drawBufferList);
		}

		// 깊이 어태치먼트. (텍스처, 이후 패스에서 샘플링 가능 / 렌더버퍼, 깊이 테스트 전용, 멀티샘플이면 깊이 시험은 멀티샘플 쪽이 맡아 렌더버퍼는 짓지 않는다)
		let depthRenderbuffer = null;
		let depthTexture = null;
		if (this.#useDepth && (this.getUseDepthTexture() || sampleCount === 0)) {
			if (this.getUseDepthTexture()) {
				depthTexture = webGL2RenderingContext.createTexture();
				webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, depthTexture);
				if (this.#useStencil) {
					webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.DEPTH24_STENCIL8, width, height, 0, webGL2RenderingContext.DEPTH_STENCIL, webGL2RenderingContext.UNSIGNED_INT_24_8, null);
				}
				else {
					webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.DEPTH_COMPONENT24, width, height, 0, webGL2RenderingContext.DEPTH_COMPONENT, webGL2RenderingContext.UNSIGNED_INT, null);
				}
				webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
				webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
				webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
				webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
				webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, depthAttachmentPoint, webGL2RenderingContext.TEXTURE_2D, depthTexture, 0);
			}
			else {
				depthRenderbuffer = webGL2RenderingContext.createRenderbuffer();
				webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, depthRenderbuffer);
				webGL2RenderingContext.renderbufferStorage(webGL2RenderingContext.RENDERBUFFER, depthRenderbufferFormat, width, height);
				webGL2RenderingContext.framebufferRenderbuffer(webGL2RenderingContext.FRAMEBUFFER, depthAttachmentPoint, webGL2RenderingContext.RENDERBUFFER, depthRenderbuffer);
			}
		}

		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);

		this.#framebuffer = framebuffer;
		this.#colorTextureList = colorTextureList;
		this.#depthRenderbuffer = depthRenderbuffer;
		this.#depthTexture = depthTexture;
		this.#width = width;
		this.#height = height;
	}

	//==============================================================================
	// 기기가 받는 표본 수. (포맷이 모두 받는 수 가운데 요청 수보다 크거나 같은 가장 작은 수, 없으면 가장 큰 수, 요청이 2 밑이면 0)
	//==============================================================================
	/**
	 * @param { number } requestedSampleCount 요청한 표본 수.
	 * @param { Array<number> } internalFormatList 렌더버퍼 내부 포맷 목록. (모든 포맷이 받는 수에서 고른다)
	 * @returns { number } 지을 표본 수. (요청이 2 밑이거나 받는 수가 없으면 0)
	 */
	readSupportedSampleCount(requestedSampleCount, internalFormatList) {
		if (requestedSampleCount < 2) {
			return 0;
		}
		const supportedSampleCountList = readSupportedSampleCountList(this.getWebGL2RenderingContext(), internalFormatList);
		return chooseSampleCount(requestedSampleCount, supportedSampleCountList);
	}

	//==============================================================================
	// 멀티샘플을 텍스처로 풀기. (컬러 어태치먼트마다와 깊이 텍스처, 묶여 있던 프레임버퍼로 돌림)
	// - 푼 뒤에도 멀티샘플 색과 깊이는 그대로 남는다. (기본은 invalidateFramebuffer 로 버리지 않는다, 아이패드와 아이폰 사파리에서 프레임마다 수 ~ 수십 ms 가 붙고 이득이 재어지지 않았다)
	// - setMultisampleDiscardedAfterResolve(true) 면 푼 색과(깊이 텍스처로 풀었으면) 깊이를 버린다. isAttachmentKept 가 true 면 그래도 버리지 않는다.
	//==============================================================================
	/**
	 * @param { boolean } isAttachmentKept true 면 setMultisampleDiscardedAfterResolve 를 켰어도 이번에는 버리지 않는다. (푼 뒤 같은 판에 이어 그릴 때, 기본 false)
	 * @example <caption>풀고 나서 같은 판에 이어 그리기</caption>
	 * import { RenderTarget } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const renderTarget = new RenderTarget(webGL2RenderingContext, 128, 128, true, { sampleCount: 4 });
	 * renderTarget.bind();
	 * webGL2RenderingContext.clearColor(0.1, 0.2, 0.3, 1.0);
	 * webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
	 * renderTarget.resolve(true);
	 * renderTarget.bind();
	 * renderTarget.resolve();
	 * webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
	 * console.log(renderTarget.getSampleCount());
	 */
	resolve(isAttachmentKept = false) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const multisampleFramebuffer = this.#multisampleFramebuffer;
		if (multisampleFramebuffer === null) {
			return;
		}
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		const width = this.getWidth();
		const height = this.getHeight();
		const colorAttachmentCount = this.getColorAttachmentCount();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, multisampleFramebuffer);
		const resolveFramebuffer = this.getResolveFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, resolveFramebuffer);
		if (colorAttachmentCount > 1) {
			const drawBufferList = [];
			for (let attachmentIndex = 0; attachmentIndex < colorAttachmentCount; ++attachmentIndex) {
				for (let bufferIndex = 0; bufferIndex < colorAttachmentCount; ++bufferIndex) {
					drawBufferList[bufferIndex] = bufferIndex === attachmentIndex ? webGL2RenderingContext.COLOR_ATTACHMENT0 + bufferIndex : webGL2RenderingContext.NONE;
				}
				webGL2RenderingContext.readBuffer(webGL2RenderingContext.COLOR_ATTACHMENT0 + attachmentIndex);
				webGL2RenderingContext.drawBuffers(drawBufferList);
				webGL2RenderingContext.blitFramebuffer(0, 0, width, height, 0, 0, width, height, webGL2RenderingContext.COLOR_BUFFER_BIT, webGL2RenderingContext.NEAREST);
			}
			for (let bufferIndex = 0; bufferIndex < colorAttachmentCount; ++bufferIndex) {
				drawBufferList[bufferIndex] = webGL2RenderingContext.COLOR_ATTACHMENT0 + bufferIndex;
			}
			webGL2RenderingContext.readBuffer(webGL2RenderingContext.COLOR_ATTACHMENT0);
			webGL2RenderingContext.drawBuffers(drawBufferList);
		}
		else {
			webGL2RenderingContext.blitFramebuffer(0, 0, width, height, 0, 0, width, height, webGL2RenderingContext.COLOR_BUFFER_BIT, webGL2RenderingContext.NEAREST);
		}
		const depthTexture = this.getDepthTexture();
		if (depthTexture !== null) {
			webGL2RenderingContext.blitFramebuffer(0, 0, width, height, 0, 0, width, height, webGL2RenderingContext.DEPTH_BUFFER_BIT | (this.#useStencil ? webGL2RenderingContext.STENCIL_BUFFER_BIT : 0), webGL2RenderingContext.NEAREST);
		}
		if (this.#isMultisampleDiscardedAfterResolve && isAttachmentKept !== true) {
			// 푼 것만 버린다. 깊이 텍스처 없이 멀티샘플 깊이를 쓰는 길(뒤에서 깊이만 따로 푸는 것)이 있어 깊이는 깊이 텍스처로 풀었을 때만 버린다.
			const attachmentList = [];
			for (let attachmentIndex = 0; attachmentIndex < colorAttachmentCount; ++attachmentIndex) {
				attachmentList.push(webGL2RenderingContext.COLOR_ATTACHMENT0 + attachmentIndex);
			}
			if (depthTexture !== null) {
				attachmentList.push(this.#useStencil ? webGL2RenderingContext.DEPTH_STENCIL_ATTACHMENT : webGL2RenderingContext.DEPTH_ATTACHMENT);
			}
			webGL2RenderingContext.invalidateFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, attachmentList);
		}
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
	}

	//==============================================================================
	// 푼 뒤 멀티샘플 판을 버릴지 설정. (기본 false, true 면 resolve 가 블릿 뒤 invalidateFramebuffer 로 푼 것을 버린다)
	// - 판의 내용이 더는 필요 없다고 GL 에 알려(OpenGL ES 3.0 의 glInvalidateFramebuffer) 타일 GPU 가 멀티샘플 판을 메모리에 내려 쓰지 않아도 되게 한다. (Metal 의 MTLStoreActionDontCare, Vulkan 의 VK_ATTACHMENT_STORE_OP_DONT_CARE 와 같은 뜻)
	// - 아이패드와 아이폰 사파리에서 프레임마다 수 ~ 수십 ms 가 붙은 일이 있어 기본은 꺼짐이다. 기기에서 켜고 끈 값을 재어 이득일 때만 켠다.
	// - 켜면 푼 뒤 같은 판에 이어 그리면 앞서 그린 것이 남는다고 기대할 수 없다. (다음 프레임처럼 처음부터 비우고 그리는 판에만 켠다)
	//==============================================================================
	/**
	 * @param { boolean } isDiscarded 버리면 true.
	 * @example <caption>멀티샘플 씬 판을 푼 뒤 버리기</caption>
	 * import { RenderTarget } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderTarget = new RenderTarget(webGL2RenderingContext, 128, 128, true, { sampleCount: 4 });
	 * renderTarget.setMultisampleDiscardedAfterResolve(true);
	 * renderTarget.bind();
	 * webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
	 * renderTarget.resolve();
	 * console.log(renderTarget.isMultisampleDiscardedAfterResolve());
	 * renderTarget.destroy();
	 */
	setMultisampleDiscardedAfterResolve(isDiscarded) {
		this.#isMultisampleDiscardedAfterResolve = isDiscarded === true;
	}

	//==============================================================================
	// 푼 뒤 멀티샘플 판을 버리는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 버리면 true.
	 */
	isMultisampleDiscardedAfterResolve() {
		return this.#isMultisampleDiscardedAfterResolve;
	}

	//==============================================================================
	// 렌더링 대상으로 바인드. (프레임버퍼 + 뷰포트)
	//==============================================================================
	bind() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const framebuffer = this.getFramebuffer();
		const width = this.getWidth();
		const height = this.getHeight();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.viewport(0, 0, width, height);
	}

	//==============================================================================
	// 2D 그리기 사이에서 이 타깃에 한 번 그리기. (앞의 2D 묶음을 그리고, 타깃을 묶어 비우고, 콜백 뒤 멀티샘플을 풀고 앞의 프레임버퍼로 돌린다)
	// - 콜백 앞에서 뷰포트를 타깃 전체로 맞추고 2D 자르기의 가위와 스텐실을 끈다. 3D 렌더러를 그대로 부르면 타깃 전체에 그린다. 콜백 안에서 2D(Graphic)는 그리지 않는다.
	// - 앞에 그린 이 타깃의 그림은 앞 내용으로, 뒤에 그린 그림은 새 내용으로 나온다.
	// - 비우는 색은 미리 곱한 알파다. 기본 (0, 0, 0, 0) 이면 그리지 않은 곳이 비쳐 2D 위에 그대로 얹힌다. 깊이도 함께 비운다. (useStencil 을 켰으면 스텐실도 0 으로)
	// - PostProcessStack 은 불투명(알파 1)으로 마무리한다. 후처리를 건 채 바탕이 비치는 그림이 필요하면 PostProcessStack.setAlphaOutput(true) 를 켠다.
	// - 콜백이 던지면 상태를 되돌린 뒤 다시 던진다. 지운 타깃이면 콜백을 부르지 않는다.
	//==============================================================================
	/**
	 * @param { Graphic } graphic 엔진의 그래픽.
	 * @param { Function } drawCallback (webGL2RenderingContext) => any. 타깃이 묶인 채로 불린다.
	 * @param { Array<number> | null } clearColor 그리기 앞에 비우는 색. ([빨강, 초록, 파랑, 알파], 0 ~ 1, 미리 곱한 알파, null 이면 색도 깊이도 비우지 않고 이어 그린다)
	 * @returns { any } 콜백이 돌려준 것. (지운 타깃이면 null)
	 * @example <caption>3D 를 타깃에 그려 UI 의 그림으로 보이기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Vector3, Matrix4, WorldNode, UIImageView, RenderTarget, Camera3D, ToonRenderer, ToonDrawQueue, MeshBuilder, createSphereGeometry } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	initialize(engine) {
	 * 		super.initialize(engine);
	 * 		const webGL2RenderingContext = engine.getGraphic().getWebGL2RenderingContext();
	 * 		this.renderer = new ToonRenderer(webGL2RenderingContext);
	 * 		this.renderTarget = new RenderTarget(webGL2RenderingContext, 256, 256, true, { sampleCount: 4, depthBits: 24 });
	 * 		this.camera = new Camera3D();
	 * 		this.camera.setPerspective(0.8, 0.1, 100);
	 * 		this.camera.setAspectRatio(1);
	 * 		this.camera.lookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * 		const builder = new MeshBuilder();
	 * 		builder.addPart(createSphereGeometry(0.8, 32, 20), Matrix4.createIdentity(), "#f0b080");
	 * 		this.mesh = this.renderer.createMesh(builder.readArrays());
	 * 		this.queue = new ToonDrawQueue();
	 * 		const imageNode = new WorldNode();
	 * 		imageNode.setContentSize(Vector2.create(128, 128));
	 * 		imageNode.setLocalPosition(Vector2.create(320, 180));
	 * 		imageNode.setLocalOpacity(0.5);
	 * 		const imageView = imageNode.addComponent(UIImageView);
	 * 		imageView.setImage(this.renderTarget.getColorImage());
	 * 		this.getRoot().addChild(imageNode);
	 * 	}
	 *
	 * 	draw(graphic) {
	 * 		this.renderTarget.render(graphic, () => {
	 * 			this.queue.clear();
	 * 			this.queue.addMesh(this.mesh, Matrix4.createIdentity());
	 * 			this.queue.draw(this.renderer, this.camera);
	 * 		});
	 * 		super.draw(graphic);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	render(graphic, drawCallback, clearColor = [0, 0, 0, 0]) {
		return graphic.runExternalPass((webGL2RenderingContext) => {
			if (this.getFramebuffer() === null) {
				return null;
			}
			const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
			const isStencilTestEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.STENCIL_TEST);
			const isScissorTestEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST);
			const previousClearColor = webGL2RenderingContext.getParameter(webGL2RenderingContext.COLOR_CLEAR_VALUE);
			const colorWriteMask = webGL2RenderingContext.getParameter(webGL2RenderingContext.COLOR_WRITEMASK);
			webGL2RenderingContext.disable(webGL2RenderingContext.STENCIL_TEST);
			webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
			this.bind();
			webGL2RenderingContext.colorMask(true, true, true, true);
			webGL2RenderingContext.depthMask(true);
			if (clearColor !== null) {
				webGL2RenderingContext.clearColor(clearColor[0], clearColor[1], clearColor[2], clearColor[3]);
				webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
				if (this.#useStencil) {
					this.clearStencil();
				}
				webGL2RenderingContext.clearColor(previousClearColor[0], previousClearColor[1], previousClearColor[2], previousClearColor[3]);
			}
			try {
				return drawCallback(webGL2RenderingContext);
			}
			finally {
				this.resolve();
				webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
				webGL2RenderingContext.colorMask(colorWriteMask[0], colorWriteMask[1], colorWriteMask[2], colorWriteMask[3]);
				if (isStencilTestEnabled) {
					webGL2RenderingContext.enable(webGL2RenderingContext.STENCIL_TEST);
				}
				if (isScissorTestEnabled) {
					webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
				}
			}
		}, { clearDepth: false });
	}

	//==============================================================================
	// 색 텍스처를 2D 그림으로 반환. (복사하지 않는 살아 있는 그림, 어태치먼트마다 늘 같은 객체)
	// - 타깃에 다시 그리면 그림도 바뀌고, 크기를 바꾸면 그림 크기도 바뀐다. 지우면 크기가 0 이 되어 아무것도 그리지 않는다. (RenderTargetImage 머리말)
	//==============================================================================
	/**
	 * @param { number } attachmentIndex 컬러 어태치먼트 번호. (기본 0)
	 * @returns { RenderTargetImage | null } 살아 있는 그림. (번호가 범위 밖이면 null)
	 * @example <caption>렌더 타깃을 스프라이트에 걸기</caption>
	 * import { RenderTarget, Sprite } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderTarget = new RenderTarget(webGL2RenderingContext, 128, 64, true);
	 * const colorImage = renderTarget.getColorImage();
	 * const sprite = new Sprite();
	 * sprite.setImage(colorImage);
	 * console.log(sprite.getImage() === renderTarget.getColorImage(), colorImage.width, colorImage.height);
	 * renderTarget.resize(256, 128);
	 * console.log(colorImage.width, colorImage.height);
	 * renderTarget.destroy();
	 * console.log(colorImage.width, renderTarget.getColorImage(1) === null);
	 */
	getColorImage(attachmentIndex = 0) {
		if (!(attachmentIndex >= 0 && attachmentIndex < this.getColorAttachmentCount())) {
			return null;
		}
		let colorImage = this.#colorImageList[attachmentIndex];
		if (colorImage === undefined) {
			colorImage = new RenderTargetImage(this, attachmentIndex);
			this.#colorImageList[attachmentIndex] = colorImage;
		}
		return colorImage;
	}

	//==============================================================================
	// 색 픽셀 읽기. (위 줄부터 놓인 미리 곱한 알파 RGBA, 그린 그대로)
	// - GPU 가 끝나기를 기다린다. 멀티샘플 타깃은 푼 것을 읽는다. (render 가 풀고, 직접 bind 해서 그렸으면 resolve 를 먼저 부른다)
	// - 실수 색(RGBA16F) 타깃은 0 ~ 1 로 자르고 255 를 곱해 반올림한다.
	//==============================================================================
	/**
	 * @param { number } attachmentIndex 컬러 어태치먼트 번호. (기본 0)
	 * @returns { { width: number, height: number, pixels: Uint8Array } } 픽셀. (위 줄부터 RGBA, 지운 타깃이거나 번호가 범위 밖이면 크기 0 과 빈 배열)
	 * @example <caption>왼쪽 위 화소 읽기</caption>
	 * import { RenderTarget } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderTarget = new RenderTarget(webGL2RenderingContext, 4, 4, false);
	 * renderTarget.bind();
	 * webGL2RenderingContext.clearColor(1, 0, 0, 1);
	 * webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT);
	 * const { width, height, pixels } = renderTarget.readPixels();
	 * console.log(width, height, pixels[0], pixels[1], pixels[2], pixels[3]);
	 * renderTarget.destroy();
	 */
	readPixels(attachmentIndex = 0) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const framebuffer = this.getResolveFramebuffer();
		if (framebuffer === null || this.getColorTexture(attachmentIndex) === null) {
			return { width: 0, height: 0, pixels: new System.Uint8Array(0) };
		}
		const width = this.getWidth();
		const height = this.getHeight();
		const rowValueCount = width * 4;
		const useFloatColor = this.getUseFloatColor();
		const bottomUpValues = useFloatColor ? new System.Float32Array(rowValueCount * height) : new System.Uint8Array(rowValueCount * height);
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.readBuffer(webGL2RenderingContext.COLOR_ATTACHMENT0 + attachmentIndex);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.PACK_ALIGNMENT, 1);
		webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, useFloatColor ? webGL2RenderingContext.FLOAT : webGL2RenderingContext.UNSIGNED_BYTE, bottomUpValues);
		webGL2RenderingContext.readBuffer(webGL2RenderingContext.COLOR_ATTACHMENT0);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
		const pixels = new System.Uint8Array(rowValueCount * height);
		for (let rowIndex = 0; rowIndex < height; ++rowIndex) {
			const sourceStart = (height - 1 - rowIndex) * rowValueCount;
			const destinationStart = rowIndex * rowValueCount;
			if (useFloatColor) {
				for (let valueIndex = 0; valueIndex < rowValueCount; ++valueIndex) {
					const value = System.Math.max(0, System.Math.min(1, bottomUpValues[sourceStart + valueIndex]));
					pixels[destinationStart + valueIndex] = System.Math.floor(value * 255 + 0.5);
				}
			}
			else {
				pixels.set(bottomUpValues.subarray(sourceStart, sourceStart + rowValueCount), destinationStart);
			}
		}
		return { width: width, height: height, pixels: pixels };
	}

	//==============================================================================
	// 지금 픽셀을 보통 2D 그림으로 굽기. (캔버스에 담은 사본, 뒤에 타깃을 다시 그리거나 지워도 그대로다)
	// - 캔버스라 Sprite, UIImageView, ShadowImage, Canvas2D 어디에나 쓰고 밉맵도 걸린다. 컨텍스트를 잃었다 되살려도 남는다.
	// - 텍스처에 올리면 readPixels 의 바이트와 같다. 알파보다 밝은 색(더하기 섞기로 그린 빛)만 알파를 그 색의 가장 밝은 값까지 올린다. (러스트 판과 같은 셈)
	// - readPixels 로 읽으므로 GPU 가 끝나기를 기다린다. 씬을 불러올 때 부른다.
	//==============================================================================
	/**
	 * @param { number } attachmentIndex 컬러 어태치먼트 번호. (기본 0)
	 * @returns { HTMLCanvasElement | OffscreenCanvas | null } 구운 그림. (지운 타깃이거나 번호가 범위 밖이면 null)
	 * @example <caption>타깃 하나로 그림 둘 굽기</caption>
	 * import { RenderTarget } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderTarget = new RenderTarget(webGL2RenderingContext, 32, 32, false);
	 * const imageList = [[1, 0, 0, 1], [0, 0, 1, 1]].map((color) => {
	 * 	renderTarget.bind();
	 * 	webGL2RenderingContext.clearColor(...color);
	 * 	webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT);
	 * 	return renderTarget.readImage();
	 * });
	 * renderTarget.destroy();
	 * console.log(imageList.length, imageList[0].width, imageList[1].height);
	 */
	readImage(attachmentIndex = 0) {
		const { width, height, pixels } = this.readPixels(attachmentIndex);
		if (width === 0 || height === 0) {
			return null;
		}
		return createCanvasFromPremultipliedPixels(width, height, pixels);
	}

	//==============================================================================
	// 한 번 그려 2D 그림으로 굽기. (타깃을 짓고, 투명하게 비워 그리고, 픽셀을 읽어 그림에 담고, 타깃을 지운다, 3D 아이콘 굽기)
	// - 여럿을 구울 때는 RenderTarget 하나를 지어 render 와 readImage 를 되풀이하면 타깃을 다시 짓지 않는다.
	//==============================================================================
	/**
	 * @static
	 * @param { Graphic } graphic 엔진의 그래픽.
	 * @param { number } width 그림 너비. (픽셀)
	 * @param { number } height 그림 높이. (픽셀)
	 * @param { Function } drawCallback (webGL2RenderingContext) => void. 뷰포트가 그림 전체로 맞춰진 채로 불린다.
	 * @param { object | null } options RenderTarget 의 옵션. (null 이면 화면과 같은 표본 수와 24 비트 깊이)
	 * @returns { HTMLCanvasElement | OffscreenCanvas | null } 구운 그림. (캔버스의 2D 컨텍스트를 얻지 못하면 null)
	 * @example <caption>씬을 불러올 때 3D 아이콘 굽기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Vector3, Matrix4, WorldNode, Sprite, RenderTarget, Camera3D, ToonRenderer, ToonDrawQueue, MeshBuilder, createSphereGeometry } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		const graphic = engine.getGraphic();
	 * 		const renderer = new ToonRenderer(graphic.getWebGL2RenderingContext());
	 * 		const camera = new Camera3D();
	 * 		camera.setPerspective(0.8, 0.1, 100);
	 * 		camera.setAspectRatio(1);
	 * 		camera.lookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * 		const builder = new MeshBuilder();
	 * 		builder.addPart(createSphereGeometry(0.8, 32, 20), Matrix4.createIdentity(), "#f0b080");
	 * 		const mesh = renderer.createMesh(builder.readArrays());
	 * 		const iconImage = RenderTarget.bakeImage(graphic, 128, 128, () => {
	 * 			const queue = new ToonDrawQueue();
	 * 			queue.addMesh(mesh, Matrix4.createIdentity());
	 * 			queue.draw(renderer, camera);
	 * 		});
	 * 		const iconNode = new WorldNode();
	 * 		iconNode.setContentSize(Vector2.create(128, 128));
	 * 		iconNode.setLocalPosition(Vector2.create(320, 180));
	 * 		const sprite = iconNode.addComponent(Sprite);
	 * 		sprite.setImage(iconImage);
	 * 		this.getRoot().addChild(iconNode);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	static bakeImage(graphic, width, height, drawCallback, options = null) {
		const targetOptions = options === null ? { sampleCount: graphic.getScreenSampleCount(), depthBits: 24 } : options;
		const renderTarget = new RenderTarget(graphic.getWebGL2RenderingContext(), width, height, true, targetOptions);
		try {
			renderTarget.render(graphic, drawCallback);
			return renderTarget.readImage();
		}
		finally {
			renderTarget.destroy();
		}
	}

	//==============================================================================
	// 파괴. (GL 리소스 해제)
	// - 이 타깃의 그림(getColorImage)은 크기가 0 이 되어 아무것도 그리지 않는다. 같은 프레임에 그 그림을 이미 그렸으면 다음 프레임 앞에서 지운다.
	//==============================================================================
	/**
	 * @override
	 */
	destroy() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (this.#framebuffer) {
			webGL2RenderingContext.deleteFramebuffer(this.#framebuffer);
			this.#framebuffer = null;
		}
		for (const colorTexture of this.#colorTextureList) {
			webGL2RenderingContext.deleteTexture(colorTexture);
		}
		this.#colorTextureList = [];
		if (this.#depthRenderbuffer) {
			webGL2RenderingContext.deleteRenderbuffer(this.#depthRenderbuffer);
			this.#depthRenderbuffer = null;
		}
		if (this.#depthTexture) {
			webGL2RenderingContext.deleteTexture(this.#depthTexture);
			this.#depthTexture = null;
		}
		this.destroyMultisample();
		this.#width = 0;
		this.#height = 0;
	}

	//==============================================================================
	// 멀티샘플 프레임버퍼와 렌더버퍼 지우기.
	//==============================================================================
	destroyMultisample() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (this.#multisampleFramebuffer) {
			webGL2RenderingContext.deleteFramebuffer(this.#multisampleFramebuffer);
			this.#multisampleFramebuffer = null;
		}
		for (const colorRenderbuffer of this.#multisampleColorRenderbufferList) {
			webGL2RenderingContext.deleteRenderbuffer(colorRenderbuffer);
		}
		this.#multisampleColorRenderbufferList = [];
		if (this.#multisampleDepthRenderbuffer) {
			webGL2RenderingContext.deleteRenderbuffer(this.#multisampleDepthRenderbuffer);
			this.#multisampleDepthRenderbuffer = null;
		}
		this.#sampleCount = 0;
	}

	//==============================================================================
	// 렌더링 컨텍스트 반환.
	//==============================================================================
	/**
	 * @returns { WebGL2RenderingContext } 렌더링 컨텍스트.
	 */
	getWebGL2RenderingContext() {
		return this.#webGL2RenderingContext;
	}

	//==============================================================================
	// 프레임버퍼 반환. (그리는 프레임버퍼, 멀티샘플이면 멀티샘플 프레임버퍼)
	//==============================================================================
	/**
	 * @returns { WebGLFramebuffer | null } 그리는 프레임버퍼. (멀티샘플이면 멀티샘플 프레임버퍼, 파괴 뒤면 null)
	 */
	getFramebuffer() {
		return this.#multisampleFramebuffer !== null ? this.#multisampleFramebuffer : this.#framebuffer;
	}

	//==============================================================================
	// 텍스처가 붙은 프레임버퍼 반환. (멀티샘플이 아니면 getFramebuffer 와 같음)
	//==============================================================================
	/**
	 * @returns { WebGLFramebuffer | null } 컬러 텍스처가 붙은 프레임버퍼. (파괴 뒤면 null)
	 */
	getResolveFramebuffer() {
		return this.#framebuffer;
	}

	//==============================================================================
	// 실제로 지은 표본 수 반환. (0 이면 멀티샘플 없음)
	//==============================================================================
	/**
	 * @returns { number } 실제로 지은 표본 수. (0 이면 멀티샘플 없음)
	 */
	getSampleCount() {
		return this.#sampleCount;
	}

	//==============================================================================
	// 깊이 렌더버퍼 비트 수 반환. (16 이나 24)
	//==============================================================================
	/**
	 * @returns { number } 깊이 렌더버퍼 비트 수. (16 이나 24)
	 */
	getDepthBits() {
		return this.#depthBits;
	}

	//==============================================================================
	// 깊이 어태치먼트의 내부 포맷. (useStencil 이면 DEPTH24_STENCIL8, 아니면 depthBits 의 깊이 포맷)
	//==============================================================================
	/**
	 * @returns { number } 내부 포맷.
	 * @private
	 */
	getDepthInternalFormat() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (this.#useStencil) {
			return webGL2RenderingContext.DEPTH24_STENCIL8;
		}
		return this.getDepthBits() === 24 ? webGL2RenderingContext.DEPTH_COMPONENT24 : webGL2RenderingContext.DEPTH_COMPONENT16;
	}

	//==============================================================================
	// 스텐실이 붙었는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 생성 옵션 useStencil 로 스텐실 8 비트를 붙였으면 true. (깊이를 붙이지 않은 판은 늘 false)
	 * @example <caption>스텐실을 붙인 렌더 타겟</caption>
	 * import { RenderTarget } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderTarget = new RenderTarget(webGL2RenderingContext, 64, 64, true, { useStencil: true, sampleCount: 4 });
	 * if (!renderTarget.getUseStencil() || renderTarget.getDepthBits() !== 24) {
	 * 	throw new Error("stencil is missing");
	 * }
	 * renderTarget.destroy();
	 */
	getUseStencil() {
		return this.#useStencil;
	}

	//==============================================================================
	// 묶인 판의 스텐실을 0 으로 비우기. (쓰기 마스크를 모두 켠다, 스텐실이 없으면 아무것도 하지 않는다)
	//==============================================================================
	/**
	 * @private
	 */
	clearStencil() {
		if (!this.#useStencil) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.stencilMask(0xFF);
		webGL2RenderingContext.clearBufferiv(webGL2RenderingContext.STENCIL, 0, ZERO_STENCIL_VALUE_LIST);
	}

	//==============================================================================
	// 컬러 텍스처 반환. (어태치먼트 인덱스, 기본 0)
	//==============================================================================
	/**
	 * @param { number } attachmentIndex 컬러 어태치먼트 번호. (기본 0)
	 * @returns { WebGLTexture | null } 컬러 텍스처. (번호가 범위 밖이면 null)
	 */
	getColorTexture(attachmentIndex = 0) {
		const colorTexture = this.#colorTextureList[attachmentIndex];
		return colorTexture ? colorTexture : null;
	}

	//==============================================================================
	// 깊이 텍스처 반환. (useDepthTexture 옵션일 때만 존재)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 깊이 텍스처. (useDepth 와 useDepthTexture 를 함께 켰을 때만, 아니면 null)
	 */
	getDepthTexture() {
		return this.#depthTexture;
	}

	//==============================================================================
	// 깊이 렌더버퍼 반환. (멀티샘플 없이 깊이 텍스처를 쓰지 않을 때만 존재)
	// - 다른 프레임버퍼에 같은 깊이를 붙여 그 깊이로 가리며 그릴 때 쓴다. (PostProcessStack 의 후처리 뒤 그리기 자리 같은 것)
	// - 크기를 바꾸거나 지우면 새 렌더버퍼로 바뀌므로 쥐어 두지 않고 쓸 때마다 꺼낸다.
	//==============================================================================
	/**
	 * @returns { WebGLRenderbuffer | null } 깊이 렌더버퍼. (useDepth 를 켜고 useDepthTexture 를 끄고 멀티샘플이 없을 때만, 아니면 null)
	 * @example <caption>렌더 타겟의 깊이를 다른 프레임버퍼에 붙이기</caption>
	 * import { RenderTarget } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const sceneTarget = new RenderTarget(webGL2RenderingContext, 256, 256, true, { depthBits: 24 });
	 * const overlayTarget = new RenderTarget(webGL2RenderingContext, 256, 256, false);
	 * const overlayColorTexture = overlayTarget.getColorTexture();
	 * const sceneDepthRenderbuffer = sceneTarget.getDepthRenderbuffer();
	 * const framebuffer = webGL2RenderingContext.createFramebuffer();
	 * webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
	 * webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, overlayColorTexture, 0);
	 * webGL2RenderingContext.framebufferRenderbuffer(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.DEPTH_ATTACHMENT, webGL2RenderingContext.RENDERBUFFER, sceneDepthRenderbuffer);
	 * const status = webGL2RenderingContext.checkFramebufferStatus(webGL2RenderingContext.FRAMEBUFFER);
	 * console.log(status === webGL2RenderingContext.FRAMEBUFFER_COMPLETE);
	 * webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
	 * webGL2RenderingContext.deleteFramebuffer(framebuffer);
	 * overlayTarget.destroy();
	 * sceneTarget.destroy();
	 */
	getDepthRenderbuffer() {
		return this.#depthRenderbuffer;
	}

	//==============================================================================
	// 컬러 어태치먼트 개수 반환.
	//==============================================================================
	/**
	 * @returns { number } 컬러 어태치먼트 개수.
	 */
	getColorAttachmentCount() {
		return this.#colorAttachmentCount;
	}

	//==============================================================================
	// 실수 컬러 사용 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 컬러가 RGBA16F 면 참.
	 */
	getUseFloatColor() {
		return this.#useFloatColor;
	}

	//==============================================================================
	// 깊이 텍스처 사용 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 깊이 텍스처를 쓰면 참.
	 */
	getUseDepthTexture() {
		return this.#useDepthTexture;
	}

	//==============================================================================
	// 가로 크기 반환.
	//==============================================================================
	/**
	 * @returns { number } 가로 크기. (픽셀, 파괴 뒤면 0)
	 */
	getWidth() {
		return this.#width;
	}

	//==============================================================================
	// 세로 크기 반환.
	//==============================================================================
	/**
	 * @returns { number } 세로 크기. (픽셀, 파괴 뒤면 0)
	 */
	getHeight() {
		return this.#height;
	}
}
