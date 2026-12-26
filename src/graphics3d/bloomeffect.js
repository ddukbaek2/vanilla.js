//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { RenderTarget } from "./rendertarget.js";
import { FullscreenPass } from "../core/fullscreenpass.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 판을 덮어쓰기 앞에 비울 값. (옛 내용을 읽어 들이지 않게 하는 비우기. invalidateFramebuffer 는 아이패드와 아이폰 사파리에서 프레임마다 수 ~ 수십 ms 가 붙어 쓰지 않는다)
const ZERO_CLEAR_FLOAT_VALUE = new System.Float32Array(4);
// 밝은 영역 추출 패스. (씬 → 하프 해상도)
const BRIGHTPASS_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D sceneTexture;
uniform vec2 thresholdRange;
out vec4 outputColor;
void main() {
	vec3 sceneColor = texture(sceneTexture, fragmentTextureCoordinate).rgb;
	float brightness = max(max(sceneColor.r, sceneColor.g), sceneColor.b);
	float extractFactor = smoothstep(thresholdRange.x, thresholdRange.y, brightness);
	outputColor = vec4(sceneColor * extractFactor, 1.0);
}
`;
// 넓게 읽는 밝은 영역 추출 패스. (시작 해상도가 반보다 작을 때, 판 화소 하나가 덮는 씬 화소 묶음을 쌍선형 네 번으로 고르게 읽어 평균한 뒤 문턱을 건다)
// - 한 번 읽기는 쌍선형이라 씬 2 x 2 만 덮어, 1/4 해상도면 4 x 4 묶음 가운데 넷만 읽혀 작은 빛점이 깜빡인다. 네 귀를 sceneTexelOffset 만큼 벌려 읽어 묶음 전체를 덮는다.
const WIDE_BRIGHTPASS_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D sceneTexture;
uniform vec2 thresholdRange;
uniform vec2 sceneTexelOffset;
out vec4 outputColor;
vec3 readScene(vec2 offset) {
	return texture(sceneTexture, fragmentTextureCoordinate + sceneTexelOffset * offset).rgb;
}
void main() {
	vec3 sceneColor = (readScene(vec2(-1.0, -1.0)) + readScene(vec2(1.0, -1.0)) + readScene(vec2(-1.0, 1.0)) + readScene(vec2(1.0, 1.0))) * 0.25;
	float brightness = max(max(sceneColor.r, sceneColor.g), sceneColor.b);
	float extractFactor = smoothstep(thresholdRange.x, thresholdRange.y, brightness);
	outputColor = vec4(sceneColor * extractFactor, 1.0);
}
`;
// 시작 해상도 배율의 범위와 기본값. (유니티 URP Bloom 의 Downscale 은 반과 사분의 일, 1 은 씬 판 그대로)
const RESOLUTION_SCALE_MINIMUM = 0.25;
const RESOLUTION_SCALE_MAXIMUM = 1;
const RESOLUTION_SCALE_DEFAULT = 0.5;

// 9탭 가우시안 블러 패스. (가로/세로 분리)
const BLUR_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D sourceTexture;
uniform vec2 blurDirection; // (1/width, 0) 또는 (0, 1/height)
out vec4 outputColor;
void main() {
	float weights[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
	vec3 color = texture(sourceTexture, fragmentTextureCoordinate).rgb * weights[0];
	for (int tapIndex = 1; tapIndex < 5; ++tapIndex) {
		vec2 tapOffset = blurDirection * float(tapIndex) * 1.6;
		color += textureLod(sourceTexture, fragmentTextureCoordinate + tapOffset, 0.0).rgb * weights[tapIndex];
		color += textureLod(sourceTexture, fragmentTextureCoordinate - tapOffset, 0.0).rgb * weights[tapIndex];
	}
	outputColor = vec4(color, 1.0);
}
`;


//==============================================================================
// 블룸 이펙트. (밝은 영역 추출 → 하프 해상도 가우시안 블러 핑퐁)
// - render() 결과 텍스처를 최종 합성 패스에서 가산하는 방식으로 사용한다.
// - 주고받는 판은 기본 RGBA8 이라 1 을 넘는 밝은 값이 잘린다. setUseFloatColor(true) 면 RGBA16F 로 지어 HDR 값을 그대로 흐린다.
// - 시작 해상도: setResolutionScale(배율) 로 주고받는 판을 씬 x 배율로 짓는다. (0.25 ~ 1, 기본 0.5 반 해상도, 유니티 URP Bloom 의 Downscale)
//   반보다 작으면 밝은 영역 추출이 판 화소 하나가 덮는 씬 화소 묶음을 네 번 읽어 고르게 줄인다. (기본 0.5 는 지금까지와 같은 프로그램과 판 크기)
//==============================================================================
/**
 * @example <caption>씬 텍스처에서 블룸을 뽑아 화면에 더하기</caption>
 * import { BloomEffect, RenderTarget, FullscreenPass } from "./build/vanilla.js";
 *
 * const width = 320;
 * const height = 180;
 * const canvas = document.createElement("canvas");
 * canvas.width = width;
 * canvas.height = height;
 * document.body.appendChild(canvas);
 * const webGL2RenderingContext = canvas.getContext("webgl2");
 * const sceneRenderTarget = new RenderTarget(webGL2RenderingContext, width, height, true);
 * sceneRenderTarget.bind();
 * webGL2RenderingContext.clearColor(1.0, 0.9, 0.6, 1.0);
 * webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
 *
 * const bloomEffect = new BloomEffect(webGL2RenderingContext);
 * bloomEffect.resize(width, height);
 * bloomEffect.setThreshold(0.6, 0.9);
 * bloomEffect.setIterationCount(3);
 * const sceneColorTexture = sceneRenderTarget.getColorTexture();
 * bloomEffect.render(sceneColorTexture);
 * const bloomTexture = bloomEffect.getResultTexture();
 *
 * const compositeShaderSource = `#version 300 es
 * precision highp float;
 * in vec2 fragmentTextureCoordinate;
 * uniform sampler2D sceneTexture;
 * uniform sampler2D bloomTexture;
 * out vec4 outputColor;
 * void main() {
 * 	vec3 sceneColor = texture(sceneTexture, fragmentTextureCoordinate).rgb;
 * 	vec3 bloomColor = texture(bloomTexture, fragmentTextureCoordinate).rgb;
 * 	outputColor = vec4(sceneColor + bloomColor * 0.8, 1.0);
 * }
 * `;
 * const compositePass = new FullscreenPass(webGL2RenderingContext, compositeShaderSource);
 * webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
 * webGL2RenderingContext.viewport(0, 0, width, height);
 * compositePass.useProgram();
 * const sceneTextureLocation = compositePass.getUniformLocation("sceneTexture");
 * const bloomTextureLocation = compositePass.getUniformLocation("bloomTexture");
 * webGL2RenderingContext.uniform1i(sceneTextureLocation, 0);
 * webGL2RenderingContext.uniform1i(bloomTextureLocation, 1);
 * webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
 * webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, sceneColorTexture);
 * webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE1);
 * webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, bloomTexture);
 * compositePass.draw();
 * webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
 */
export class BloomEffect extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { FullscreenPass } */ #brightPass;
	/** @private @type { FullscreenPass } */ #blurPass;
	/** @private @type { RenderTarget } */ #pingRenderTarget;
	/** @private @type { RenderTarget } */ #pongRenderTarget;
	/** @private @type { number } */ #thresholdStart;
	/** @private @type { number } */ #thresholdEnd;
	/** @private @type { number } */ #iterationCount;
	/** @private @type { number } */ #resolutionScale; // 주고받는 판의 씬에 대한 배율. (0.25 ~ 1, 기본 0.5)
	/** @private @type { number } */ #sceneWidth; // resize 로 받은 씬 크기. (0 이면 아직 받지 않음)
	/** @private @type { number } */ #sceneHeight;
	/** @private @type { FullscreenPass | null } */ #wideBrightPass; // 넓게 읽는 밝은 영역 추출 패스. (배율이 반보다 작을 때 처음 쓸 때 짓는다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#brightPass = new FullscreenPass(webGL2RenderingContext, BRIGHTPASS_FRAGMENTSHADER_SOURCE);
		this.#blurPass = new FullscreenPass(webGL2RenderingContext, BLUR_FRAGMENTSHADER_SOURCE);
		this.#pingRenderTarget = new RenderTarget(webGL2RenderingContext, 2, 2, false);
		this.#pongRenderTarget = new RenderTarget(webGL2RenderingContext, 2, 2, false);
		this.#thresholdStart = 0.5;
		this.#thresholdEnd = 0.95;
		this.#iterationCount = 2;
		this.#resolutionScale = RESOLUTION_SCALE_DEFAULT;
		this.#sceneWidth = 0;
		this.#sceneHeight = 0;
		this.#wideBrightPass = null;
	}

	//==============================================================================
	// 크기 변경. (씬 해상도 기준, 내부는 씬 x 시작 해상도 배율, 기본 하프 해상도)
	//==============================================================================
	/**
	 * @param { number } sceneWidth 씬 가로 크기. (픽셀, 내부 판은 그 x 배율을 내림하고 최소 1)
	 * @param { number } sceneHeight 씬 세로 크기. (픽셀, 내부 판은 그 x 배율을 내림하고 최소 1)
	 */
	resize(sceneWidth, sceneHeight) {
		this.#sceneWidth = sceneWidth;
		this.#sceneHeight = sceneHeight;
		const resolutionScale = this.#resolutionScale;
		const targetWidth = System.Math.max(1, System.Math.floor(sceneWidth * resolutionScale));
		const targetHeight = System.Math.max(1, System.Math.floor(sceneHeight * resolutionScale));
		this.#pingRenderTarget.resize(targetWidth, targetHeight);
		this.#pongRenderTarget.resize(targetWidth, targetHeight);
	}

	//==============================================================================
	// 시작 해상도 배율 설정. (주고받는 판 = 씬 x 배율, 0.25 ~ 1, 기본 0.5, 유니티 URP Bloom 의 Downscale 반과 사분의 일)
	// - 판 화소가 1/4 로 줄어 추출과 흐림 값이 준다. 흐림 걸음은 판 화소라 같은 반복 수면 화면에 견준 번짐이 넓어진다.
	// - 받은 씬 크기가 있으면 판을 바로 다시 짓는다.
	//==============================================================================
	/**
	 * @param { number } resolutionScale 씬에 대한 배율. (0.25 ~ 1, 기본 0.5)
	 * @example <caption>가벼운 기기에서 사분의 일 해상도로 시작하기</caption>
	 * import { BloomEffect } from "./vanilla.js";
	 * const bloomEffect = new BloomEffect(document.createElement("canvas").getContext("webgl2"));
	 * bloomEffect.resize(1280, 720);
	 * bloomEffect.setResolutionScale(0.25);
	 * const width = bloomEffect.getPingRenderTarget().getWidth();
	 * if (width !== 320) {
	 * 	throw new Error("bloom width is not 320");
	 * }
	 */
	setResolutionScale(resolutionScale) {
		const safeResolutionScale = System.Math.max(RESOLUTION_SCALE_MINIMUM, System.Math.min(RESOLUTION_SCALE_MAXIMUM, resolutionScale));
		if (safeResolutionScale === this.#resolutionScale) {
			return;
		}
		this.#resolutionScale = safeResolutionScale;
		if (this.#sceneWidth > 0 && this.#sceneHeight > 0) {
			this.resize(this.#sceneWidth, this.#sceneHeight);
		}
	}

	//==============================================================================
	// 시작 해상도 배율 반환.
	//==============================================================================
	/**
	 * @returns { number } 씬에 대한 배율. (0.25 ~ 1)
	 */
	getResolutionScale() {
		return this.#resolutionScale;
	}

	//==============================================================================
	// 블룸 렌더링. (호출 후 결과는 getResultTexture())
	// - 부수 효과: 깊이/블렌드 비활성, TEXTURE0 활성, 프레임버퍼 바인드가 변경된다.
	//==============================================================================
	/**
	 * @param { WebGLTexture } sceneColorTexture 밝은 영역을 뽑을 씬 컬러 텍스처.
	 */
	render(sceneColorTexture) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);

		// 1. 밝은 영역 추출. (씬 → 핑)
		const pingRenderTarget = this.getPingRenderTarget();
		const pongRenderTarget = this.getPongRenderTarget();
		// 밝은 몫 뽑기와 흐림은 판을 통째로 덮어쓰므로 앞에 판을 비운다. (타일 GPU 의 판 불러오기를 없앰)
		pingRenderTarget.bind();
		webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
		const resolutionScale = this.#resolutionScale;
		const isWideBrightPass = resolutionScale < RESOLUTION_SCALE_DEFAULT && this.#sceneWidth > 0 && this.#sceneHeight > 0;
		const brightPass = isWideBrightPass ? this.readWideBrightPass() : this.getBrightPass();
		brightPass.useProgram();
		const brightSceneTextureLocation = brightPass.getUniformLocation("sceneTexture");
		webGL2RenderingContext.uniform1i(brightSceneTextureLocation, 0);
		const brightThresholdRangeLocation = brightPass.getUniformLocation("thresholdRange");
		webGL2RenderingContext.uniform2f(brightThresholdRangeLocation, this.#thresholdStart, this.#thresholdEnd);
		if (isWideBrightPass) {
			// 판 화소 하나가 덮는 씬 화소 묶음(한 변 1 / 배율)의 네 귀 쪽을 쌍선형으로 읽는다. (묶음 4 면 1 씬 화소, 2 면 0.5 씬 화소 벌림)
			const offsetTexelCount = 0.25 / resolutionScale;
			webGL2RenderingContext.uniform2f(brightPass.getUniformLocation("sceneTexelOffset"), offsetTexelCount / this.#sceneWidth, offsetTexelCount / this.#sceneHeight);
		}
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, sceneColorTexture);
		brightPass.draw();

		// 2. 가로/세로 가우시안 블러 핑퐁.
		const blurPass = this.getBlurPass();
		blurPass.useProgram();
		const blurSourceTextureLocation = blurPass.getUniformLocation("sourceTexture");
		webGL2RenderingContext.uniform1i(blurSourceTextureLocation, 0);
		const blurDirectionLocation = blurPass.getUniformLocation("blurDirection");
		const iterationCount = this.getIterationCount();
		for (let blurIndex = 0; blurIndex < iterationCount; ++blurIndex) {
			// 가로. (핑 → 퐁)
			pongRenderTarget.bind();
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
			const pingWidth = pingRenderTarget.getWidth();
			webGL2RenderingContext.uniform2f(blurDirectionLocation, 1 / pingWidth, 0);
			const pingColorTexture = pingRenderTarget.getColorTexture();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, pingColorTexture);
			blurPass.draw();

			// 세로. (퐁 → 핑)
			pingRenderTarget.bind();
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
			const pongHeight = pongRenderTarget.getHeight();
			webGL2RenderingContext.uniform2f(blurDirectionLocation, 0, 1 / pongHeight);
			const pongColorTexture = pongRenderTarget.getColorTexture();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, pongColorTexture);
			blurPass.draw();
		}
	}

	//==============================================================================
	// 결과 텍스처 반환. (render() 이후)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 흐린 결과 텍스처. (핑 판의 컬러 텍스처)
	 */
	getResultTexture() {
		const pingRenderTarget = this.getPingRenderTarget();
		const resultTexture = pingRenderTarget.getColorTexture();
		return resultTexture;
	}

	//==============================================================================
	// 추출 임계값 설정. (씬 밝기 특성에 맞게 조정)
	//==============================================================================
	/**
	 * @param { number } thresholdStart 이 밝기부터 뽑기 시작한다. (세 채널 가운데 가장 큰 값, 기본 0.5)
	 * @param { number } thresholdEnd 이 밝기 이상은 그대로 뽑는다. (사이는 smoothstep, 기본 0.95)
	 */
	setThreshold(thresholdStart, thresholdEnd) {
		this.#thresholdStart = thresholdStart;
		this.#thresholdEnd = thresholdEnd;
	}

	//==============================================================================
	// 넓게 읽는 밝은 영역 추출 패스 꺼내기. (처음 쓸 때 짓는다)
	//==============================================================================
	/**
	 * @private
	 * @returns { FullscreenPass } 넓게 읽는 밝은 영역 추출 패스.
	 */
	readWideBrightPass() {
		if (this.#wideBrightPass === null) {
			this.#wideBrightPass = new FullscreenPass(this.getWebGL2RenderingContext(), WIDE_BRIGHTPASS_FRAGMENTSHADER_SOURCE);
		}
		return this.#wideBrightPass;
	}

	//==============================================================================
	// 블러 반복 횟수 설정.
	//==============================================================================
	/**
	 * @param { number } iterationCount 가로, 세로 블러 한 쌍을 되풀이할 횟수. (기본 2, 0 이면 뽑기만)
	 */
	setIterationCount(iterationCount) {
		this.#iterationCount = iterationCount;
	}

	//==============================================================================
	// 실수 컬러 설정. (true 면 주고받는 판을 RGBA16F 로 다시 지어 1 을 넘는 밝은 값이 잘리지 않는다, 기본 false 는 RGBA8, 같으면 그대로)
	//==============================================================================
	/**
	 * @param { boolean } useFloatColor 참이면 RGBA16F, 거짓이면 RGBA8.
	 */
	setUseFloatColor(useFloatColor) {
		if (this.getUseFloatColor() === useFloatColor) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const pingRenderTarget = this.getPingRenderTarget();
		const pongRenderTarget = this.getPongRenderTarget();
		const width = System.Math.max(1, pingRenderTarget.getWidth());
		const height = System.Math.max(1, pingRenderTarget.getHeight());
		pingRenderTarget.destroy();
		pongRenderTarget.destroy();
		this.#pingRenderTarget = new RenderTarget(webGL2RenderingContext, width, height, false, { useFloatColor: useFloatColor });
		this.#pongRenderTarget = new RenderTarget(webGL2RenderingContext, width, height, false, { useFloatColor: useFloatColor });
	}

	//==============================================================================
	// 실수 컬러 사용 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 주고받는 판이 RGBA16F 면 참.
	 */
	getUseFloatColor() {
		const pingRenderTarget = this.getPingRenderTarget();
		return pingRenderTarget.getUseFloatColor();
	}

	//==============================================================================
	// 블러 반복 횟수 반환.
	//==============================================================================
	/**
	 * @returns { number } 블러 반복 횟수.
	 */
	getIterationCount() {
		return this.#iterationCount;
	}

	//==============================================================================
	// 파괴. (GL 리소스 해제)
	//==============================================================================
	/**
	 * @override
	 */
	destroy() {
		this.#pingRenderTarget.destroy();
		this.#pongRenderTarget.destroy();
		this.#brightPass.destroy();
		this.#blurPass.destroy();
		if (this.#wideBrightPass !== null) {
			this.#wideBrightPass.destroy();
			this.#wideBrightPass = null;
		}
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
	// 밝은 영역 추출 패스 반환.
	//==============================================================================
	/**
	 * @returns { FullscreenPass } 밝은 영역 추출 패스.
	 */
	getBrightPass() {
		return this.#brightPass;
	}

	//==============================================================================
	// 블러 패스 반환.
	//==============================================================================
	/**
	 * @returns { FullscreenPass } 가우시안 블러 패스.
	 */
	getBlurPass() {
		return this.#blurPass;
	}

	//==============================================================================
	// 핑 렌더 타겟 반환. (최종 결과 보관)
	//==============================================================================
	/**
	 * @returns { RenderTarget } 핑 렌더 타겟. (결과를 담는다)
	 */
	getPingRenderTarget() {
		return this.#pingRenderTarget;
	}

	//==============================================================================
	// 퐁 렌더 타겟 반환.
	//==============================================================================
	/**
	 * @returns { RenderTarget } 퐁 렌더 타겟. (가로 블러 중간 결과)
	 */
	getPongRenderTarget() {
		return this.#pongRenderTarget;
	}
}
