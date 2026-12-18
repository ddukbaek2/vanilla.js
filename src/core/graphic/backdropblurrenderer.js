//==============================================================================
// UI 뒤 흐림 그리개. (Graphic.drawBackdropBlur 가 쓴다, 러스트 판 core/backdropblurrenderer.rs 와 같은 셈, 같은 셰이더)
// - 그릴 영역 아래를 떠 온 칸을 받아 줄인 해상도에서 분리 가우스로 흐린 칸을 돌려준다. 칸은 영역과 같은 방향(아래 줄이 0)이다.
// - 셈은 크롬 backdrop-filter: blur() 를 따른다. (블링크가 넘긴 시그마를 viz 가 스키아 이미지 필터로 흐린다)
//   - 시그마는 blur() 의 길이 그대로다. (Filter Effects 1 의 blur() 는 가우스 표준편차)
//   - 영역 밖은 영역 가장자리에서 거울로 비춘다. (viz SkiaRenderer 가 backdrop 을 요소 경계로 자르는 SkImageFilters::Crop(경계, SkTileMode::kMirror))
//   - 축마다 시그마가 4 텍셀(스키아 SkShaderBlurAlgorithm::kMaxLinearSigma)을 넘으면 줄여 흐린다. 줄이는 단계 수와 칸 크기는 스키아 FilterResult::rescale 과 같다.
//     단계 수는 downscale_step_count(4 / 시그마) 이고(1 / 배율을 올림한 수의 다음 2 의 거듭제곱 지수, 마지막 단계 배율이 0.9 이상이면 하나 줄임), 가운데를 기준으로 반씩 줄인다.
//     가운데 단계는 논리 경계를 올림한 화소에 한 화소씩 덧대고, 마지막 단계는 2 x ceil(길이 x 2^-단계 / 2) 화소로 영역을 꼭 채운다. 첫 단계는 거울, 그 뒤는 붙이기로 읽는다.
//     줄인 칸의 시그마는 시그마 x 칸 크기 / 영역 크기를 4 로 자른 것이다. (FilterResult::blur 의 lowResSigma)
//   - 낟알은 3 시그마까지이고, 시그마가 0.03 이하인 축은 흐리지 않는다. (스키아 SkBlurEngine::SigmaToRadius, IsEffectivelyIdentity)
//   - 낟알은 이웃한 두 텍셀을 쌍선형 읽기 하나로 묶는다. (ScreenEffect 의 gaussianBlur 와 같은 셈)
// - 해상도 배율을 주면 줄이는 배율을 4 / 시그마 와 해상도 배율 가운데 작은 것으로 삼는다. (같은 단계 셈이라 2 의 거듭제곱 칸으로 내려간다)
// - 떠 온 칸을 쌍선형으로 읽을 수 없으면(RGBA32F 인데 OES_texture_float_linear 가 없음) 영역을 RGBA16F 칸에 blitFramebuffer 로 옮겨 그것을 읽는다.
// - 칸은 형식과 크기와 쓰임(옮김, 줄이기 둘, 가로, 세로)마다 담아 두고, 지난 프레임에 쓰지 않은 것은 프레임 첫머리에 지운다. (beginFrame)
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { FullscreenPass } from "../fullscreenpass.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 한 패스의 시그마 한도. (텍셀, 넘으면 반씩 줄인다, 스키아 kMaxLinearSigma)
export const BACKDROP_BLUR_MAXIMUM_PASS_SIGMA = 4;
// 흐리지 않는 것과 같은 시그마. (이 값 이하인 축은 흐리지 않는다, 스키아 IsEffectivelyIdentity)
export const BACKDROP_BLUR_IDENTITY_SIGMA = 0.03;

// 거울 읽기와 붙여 읽기. (영역 sourceRect = (x, y, 폭, 높이) 텍셀 밖의 자리를 가장자리에서 비추거나 붙이고 반 텍셀 안으로 붙인다)
// - 비춤은 텍셀 가운데를 텍셀 가운데로 옮기므로 쌍선형 읽기 하나가 비춘 두 텍셀의 섞음과 같다.
const MIRROR_SAMPLE_SOURCE = `
uniform sampler2D sourceTexture;
uniform vec4 sourceRect;
uniform vec2 sourceTextureSize;
vec4 sampleMirrored(vec2 localPoint) {
	vec2 size = sourceRect.zw;
	vec2 period = size * 2.0;
	vec2 mirroredPoint = mod(localPoint, period);
	mirroredPoint = min(mirroredPoint, period - mirroredPoint);
	mirroredPoint = clamp(mirroredPoint, vec2(0.5), size - vec2(0.5));
	return texture(sourceTexture, (sourceRect.xy + mirroredPoint) / sourceTextureSize);
}
vec4 sampleClamped(vec2 localPoint) {
	vec2 clampedPoint = clamp(localPoint, vec2(0.5), sourceRect.zw - vec2(0.5));
	return texture(sourceTexture, (sourceRect.xy + clampedPoint) / sourceTextureSize);
}
`;

// 줄이기 패스. (목표 칸 화소 가운데를 원본 영역 안 자리로 옮겨 쌍선형으로 읽는다, 뷰포트는 목표 칸 전체, 첫 단계는 거울 그 뒤는 붙이기)
const DOWNSAMPLE_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
${MIRROR_SAMPLE_SOURCE}
uniform vec2 targetToSourceScale;
uniform vec2 targetToSourceOffset;
uniform int isMirrorSample;
out vec4 outputColor;
void main() {
	vec2 sourcePoint = gl_FragCoord.xy * targetToSourceScale + targetToSourceOffset;
	if (isMirrorSample == 1) {
		outputColor = sampleMirrored(sourcePoint);
	}
	else {
		outputColor = sampleClamped(sourcePoint);
	}
}
`;

// 한 축 가우스 패스. (목표 칸은 원본 영역과 같은 크기, 이웃 두 텍셀을 무게 자리 하나로 읽는다, 낟알은 ceil(3 시그마)까지)
const GAUSSIAN_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
${MIRROR_SAMPLE_SOURCE}
uniform vec2 blurDirection;
uniform float sigma;
out vec4 outputColor;
void main() {
	vec2 centerPoint = gl_FragCoord.xy;
	vec4 sum = sampleMirrored(centerPoint);
	if (sigma <= ${BACKDROP_BLUR_IDENTITY_SIGMA}) {
		outputColor = sum;
		return;
	}
	float tapRadius = ceil(sigma * 3.0);
	float inverseTwoVariance = -0.5 / (sigma * sigma);
	float total = 1.0;
	for (int pairIndex = 0; pairIndex < 16; ++pairIndex) {
		float firstOffset = float(pairIndex * 2 + 1);
		if (firstOffset > tapRadius) {
			break;
		}
		float secondOffset = firstOffset + 1.0;
		float firstWeight = exp(firstOffset * firstOffset * inverseTwoVariance);
		float secondWeight = secondOffset <= tapRadius ? exp(secondOffset * secondOffset * inverseTwoVariance) : 0.0;
		float pairWeight = firstWeight + secondWeight;
		vec2 sampleOffset = blurDirection * ((firstOffset * firstWeight + secondOffset * secondWeight) / pairWeight);
		sum += (sampleMirrored(centerPoint + sampleOffset) + sampleMirrored(centerPoint - sampleOffset)) * pairWeight;
		total += 2.0 * pairWeight;
	}
	outputColor = sum / total;
}
`;

// 칸 쓰임. (같은 크기라도 쓰임이 다르면 다른 칸을 쓴다, 한 패스가 읽는 칸과 쓰는 칸이 같지 않게, 줄이기는 단계마다 둘을 번갈아 쓴다)
const TARGET_USAGE_DOWNSAMPLE_EVEN = 0;
const TARGET_USAGE_DOWNSAMPLE_ODD = 1;
const TARGET_USAGE_HORIZONTAL = 2;
const TARGET_USAGE_VERTICAL = 3;
const TARGET_USAGE_SOURCE_COPY = 4;
// 하나로 줄이지 않는 마지막 단계 배율 한도. (스키아 downscale_step_count 의 kMultiPassLimit 과 kNearIdentityLimit = 1 - kRoundEpsilon)
const MULTI_PASS_STEP_LIMIT = 0.9;
const NEAR_IDENTITY_STEP_LIMIT = 1 - 1e-3;


//==============================================================================
// 한 축을 줄이는 단계 수. (스키아 downscale_step_count, 배율은 시그마가 4 텍셀을 넘으면 4 / 시그마, 해상도 배율이 더 작으면 그것)
// - 단계 수는 ceil(1 / 배율) 이상인 가장 작은 2 의 거듭제곱의 지수다. 마지막 단계의 배율(배율 x 2^(단계 - 1))이 한도 이상이면 하나 줄인다.
//   (한도는 단계가 하나면 1 - 0.001, 여럿이면 0.9)
//==============================================================================
/**
 * @param { number } sigma 시그마. (화소)
 * @param { number } resolutionScale 해상도 배율. (0 보다 크고 1 이하)
 * @returns { number } 반씩 줄이는 단계 수. (0 이면 줄이지 않는다)
 */
export function calculateBackdropBlurStepCount(sigma, resolutionScale) {
	let netScale = sigma > BACKDROP_BLUR_MAXIMUM_PASS_SIGMA ? BACKDROP_BLUR_MAXIMUM_PASS_SIGMA / sigma : 1;
	netScale = System.Math.min(netScale, resolutionScale);
	const inverseScaleCeiling = System.Math.ceil(1 / netScale);
	let stepCount = 0;
	while ((1 << stepCount) < inverseScaleCeiling) {
		stepCount += 1;
	}
	if (stepCount > 0) {
		const finalStepScale = netScale * (1 << (stepCount - 1));
		const limit = stepCount === 1 ? NEAR_IDENTITY_STEP_LIMIT : MULTI_PASS_STEP_LIMIT;
		if (finalStepScale >= limit) {
			stepCount -= 1;
		}
	}
	return stepCount;
}


//==============================================================================
// 한 축의 줄인 단계 칸. (칸 크기와, 칸 텍셀 자리 t 를 영역 안 자리 x 로 옮기는 x = offset + t x scale)
// - 줄이지 않는 축: 영역 그대로. (크기 = 길이, offset 0, scale 1)
// - 가운데 단계(단계 < 단계 수): 가운데 기준 논리 경계 반 길이 h = 길이 x 2^-단계 / 2 를 올림한 P 에 한 화소씩 덧댄 2P + 2 화소. (x = 길이 / 2 + (t - P - 1) x 2^단계)
// - 마지막 단계(와 그 뒤, 다른 축이 아직 줄 때): 2 x ceil(길이 x 2^-단계 수 / 2) 화소가 영역을 꼭 채운다. (x = t x 길이 / 크기)
//==============================================================================
/**
 * @param { number } length 영역 길이. (화소)
 * @param { number } stepCount 단계 수.
 * @param { number } stepIndex 지금 단계. (1 부터)
 * @param { number[] } level 적을 곳. ([크기, offset, scale])
 */
export function describeBackdropBlurLevel(length, stepCount, stepIndex, level) {
	if (stepCount === 0) {
		level[0] = length;
		level[1] = 0;
		level[2] = 1;
		return;
	}
	if (stepIndex < stepCount) {
		const stepScale = 1 << stepIndex;
		const halfPixelCount = System.Math.ceil(length / stepScale / 2);
		level[0] = halfPixelCount * 2 + 2;
		level[1] = length / 2 - (halfPixelCount + 1) * stepScale;
		level[2] = stepScale;
		return;
	}
	const finalSize = System.Math.ceil(length / (1 << stepCount) / 2) * 2;
	level[0] = finalSize;
	level[1] = 0;
	level[2] = length / finalSize;
}


//==============================================================================
// UI 뒤 흐림 그리개.
//==============================================================================
export class BackdropBlurRenderer extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { FullscreenPass | null } */ #downsamplePass; // 줄이기 패스. (지연 생성)
	/** @private @type { FullscreenPass | null } */ #gaussianPass; // 한 축 가우스 패스. (지연 생성)
	/** @private @type { Map<string, object> } */ #targetTable; // 담아 둔 칸. ("형식:폭x높이:쓰임" → { texture, framebuffer, width, height, usedFrameSerial })
	/** @private @type { number } */ #frameSerial; // 프레임 번호. (beginFrame 마다 1 씩)
	/** @private @type { number } */ #lastPassCount; // 지난 blur 가 그린 패스 수.
	/** @private @type { number[] } */ #sourceRectValueList; // 패스가 읽을 영역. (x, y, 폭, 높이 텍셀, 고쳐 쓴다)
	/** @private @type { number[] } */ #currentLevelX; // 읽을 칸의 가로 단계. ([크기, offset, scale], describeBackdropBlurLevel, 고쳐 쓴다)
	/** @private @type { number[] } */ #currentLevelY; // 읽을 칸의 세로 단계.
	/** @private @type { number[] } */ #nextLevelX; // 쓸 칸의 가로 단계.
	/** @private @type { number[] } */ #nextLevelY; // 쓸 칸의 세로 단계.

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
		this.#downsamplePass = null;
		this.#gaussianPass = null;
		this.#targetTable = new Map();
		this.#frameSerial = 0;
		this.#lastPassCount = 0;
		this.#sourceRectValueList = [0, 0, 0, 0];
		this.#currentLevelX = [0, 0, 1];
		this.#currentLevelY = [0, 0, 1];
		this.#nextLevelX = [0, 0, 1];
		this.#nextLevelY = [0, 0, 1];
	}

	//==============================================================================
	// 프레임 시작. (지난 프레임에 쓰지 않은 칸을 지운다)
	//==============================================================================
	beginFrame() {
		this.#frameSerial += 1;
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const frameSerial = this.#frameSerial;
		for (const [targetKey, target] of this.#targetTable) {
			if (target.usedFrameSerial < frameSerial - 1) {
				webGL2RenderingContext.deleteFramebuffer(target.framebuffer);
				webGL2RenderingContext.deleteTexture(target.texture);
				this.#targetTable.delete(targetKey);
			}
		}
	}

	//==============================================================================
	// 떠 온 영역 흐리기.
	// - 부르는 쪽이 묶음을 내보내고 영역을 떠 온 뒤 부른다. 프레임버퍼, 뷰포트, 프로그램, 버텍스 어레이, 섞기, 가위, 0 번 유닛 묶음을 바꾸고 되돌리지 않는다.
	//   (부르는 쪽이 프레임버퍼를 다시 묶고 Graphic.restoreRenderState 로 되살린다)
	//==============================================================================
	/**
	 * @param { object } sourceTarget 떠 온 칸. ({ texture, framebuffer, width, height }, 멀티샘플이 아닌 것)
	 * @param { object } sourceRect 칸 안의 영역. ({ x, y, width, height } 텍셀, 아래 줄이 0)
	 * @param { number } sigmaX 가로 시그마. (텍셀)
	 * @param { number } sigmaY 세로 시그마. (텍셀)
	 * @param { number } resolutionScale 해상도 배율. (0 보다 크고 1 이하)
	 * @param { boolean } isFloatTarget 실수 칸(RGBA16F)에 흐릴지. (거짓이면 RGBA8)
	 * @param { boolean } isSourceFilterable 떠 온 칸을 쌍선형으로 읽을 수 있는지. (거짓이면 영역을 RGBA16F 칸에 옮겨 읽는다)
	 * @returns { object } 흐린 칸. ({ texture, framebuffer, width, height }, 영역 전체를 덮는다, 쌍선형 거르기, 가장자리 붙이기)
	 */
	blur(sourceTarget, sourceRect, sigmaX, sigmaY, resolutionScale, isFloatTarget, isSourceFilterable) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const internalFormat = isFloatTarget || !isSourceFilterable ? webGL2RenderingContext.RGBA16F : webGL2RenderingContext.RGBA8;
		const regionWidth = sourceRect.width;
		const regionHeight = sourceRect.height;
		const stepCountX = calculateBackdropBlurStepCount(sigmaX, resolutionScale);
		const stepCountY = calculateBackdropBlurStepCount(sigmaY, resolutionScale);
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);

		let passCount = 0;
		let currentTexture = sourceTarget.texture;
		let currentTextureWidth = sourceTarget.width;
		let currentTextureHeight = sourceTarget.height;
		const currentRect = this.#sourceRectValueList;
		currentRect[0] = sourceRect.x;
		currentRect[1] = sourceRect.y;
		currentRect[2] = regionWidth;
		currentRect[3] = regionHeight;
		if (isSourceFilterable) {
			// 떠 온 칸은 NEAREST 로 지어졌으므로 쌍선형으로 읽게 바꾼다. (다른 쓰임은 texelFetch 라 거르기를 보지 않는다)
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, currentTexture);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
		}
		else {
			// 쌍선형으로 읽을 수 없는 실수 칸은 영역을 RGBA16F 칸으로 옮긴다. (실수끼리의 blitFramebuffer)
			const copyTarget = this.ensureTarget(internalFormat, regionWidth, regionHeight, TARGET_USAGE_SOURCE_COPY);
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, sourceTarget.framebuffer);
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, copyTarget.framebuffer);
			webGL2RenderingContext.blitFramebuffer(sourceRect.x, sourceRect.y, sourceRect.x + regionWidth, sourceRect.y + regionHeight, 0, 0, regionWidth, regionHeight, webGL2RenderingContext.COLOR_BUFFER_BIT, webGL2RenderingContext.NEAREST);
			currentTexture = copyTarget.texture;
			currentTextureWidth = regionWidth;
			currentTextureHeight = regionHeight;
			currentRect[0] = 0;
			currentRect[1] = 0;
		}
		const currentLevelX = this.#currentLevelX;
		const currentLevelY = this.#currentLevelY;
		const nextLevelX = this.#nextLevelX;
		const nextLevelY = this.#nextLevelY;
		describeBackdropBlurLevel(regionWidth, 0, 0, currentLevelX);
		describeBackdropBlurLevel(regionHeight, 0, 0, currentLevelY);

		// 줄이기. (단계마다 두 축을 한 패스로, 첫 단계는 영역 밖을 거울로, 그 뒤는 붙여 읽는다)
		const stepCount = System.Math.max(stepCountX, stepCountY);
		for (let stepIndex = 1; stepIndex <= stepCount; ++stepIndex) {
			describeBackdropBlurLevel(regionWidth, stepCountX, stepIndex, nextLevelX);
			describeBackdropBlurLevel(regionHeight, stepCountY, stepIndex, nextLevelY);
			const usage = stepIndex % 2 === 0 ? TARGET_USAGE_DOWNSAMPLE_EVEN : TARGET_USAGE_DOWNSAMPLE_ODD;
			const target = this.ensureTarget(internalFormat, nextLevelX[0], nextLevelY[0], usage);
			const downsamplePass = this.ensureDownsamplePass();
			this.beginPass(downsamplePass, target, currentTexture, currentTextureWidth, currentTextureHeight, currentRect);
			// 목표 텍셀 t 를 영역 자리 x = 목표 offset + t x 목표 scale 로, 다시 원본 텍셀 (x - 원본 offset) / 원본 scale 로.
			webGL2RenderingContext.uniform2f(downsamplePass.getUniformLocation("targetToSourceScale"), nextLevelX[2] / currentLevelX[2], nextLevelY[2] / currentLevelY[2]);
			webGL2RenderingContext.uniform2f(downsamplePass.getUniformLocation("targetToSourceOffset"), (nextLevelX[1] - currentLevelX[1]) / currentLevelX[2], (nextLevelY[1] - currentLevelY[1]) / currentLevelY[2]);
			webGL2RenderingContext.uniform1i(downsamplePass.getUniformLocation("isMirrorSample"), stepIndex === 1 ? 1 : 0);
			downsamplePass.draw();
			passCount += 1;
			currentTexture = target.texture;
			currentTextureWidth = target.width;
			currentTextureHeight = target.height;
			currentRect[0] = 0;
			currentRect[1] = 0;
			currentRect[2] = target.width;
			currentRect[3] = target.height;
			currentLevelX[0] = nextLevelX[0];
			currentLevelX[1] = nextLevelX[1];
			currentLevelX[2] = nextLevelX[2];
			currentLevelY[0] = nextLevelY[0];
			currentLevelY[1] = nextLevelY[1];
			currentLevelY[2] = nextLevelY[2];
		}

		// 가로, 세로 가우스. (줄인 축의 시그마는 칸 크기 / 영역 크기를 곱해 4 로 자르고, 0.03 이하인 축은 건너뛴다)
		const blurWidth = currentRect[2];
		const blurHeight = currentRect[3];
		const passSigmaX = stepCountX > 0 ? System.Math.min(sigmaX * blurWidth / regionWidth, BACKDROP_BLUR_MAXIMUM_PASS_SIGMA) : sigmaX;
		const passSigmaY = stepCountY > 0 ? System.Math.min(sigmaY * blurHeight / regionHeight, BACKDROP_BLUR_MAXIMUM_PASS_SIGMA) : sigmaY;
		let resultTarget = null;
		const gaussianPass = this.ensureGaussianPass();
		if (passSigmaX > BACKDROP_BLUR_IDENTITY_SIGMA) {
			const target = this.ensureTarget(internalFormat, blurWidth, blurHeight, TARGET_USAGE_HORIZONTAL);
			this.beginPass(gaussianPass, target, currentTexture, currentTextureWidth, currentTextureHeight, currentRect);
			webGL2RenderingContext.uniform2f(gaussianPass.getUniformLocation("blurDirection"), 1, 0);
			webGL2RenderingContext.uniform1f(gaussianPass.getUniformLocation("sigma"), passSigmaX);
			gaussianPass.draw();
			passCount += 1;
			resultTarget = target;
			currentTexture = target.texture;
			currentTextureWidth = blurWidth;
			currentTextureHeight = blurHeight;
			currentRect[0] = 0;
			currentRect[1] = 0;
		}
		if (passSigmaY > BACKDROP_BLUR_IDENTITY_SIGMA || resultTarget === null) {
			// 가로를 건너뛰었으면 결과를 제 칸에 담아야 하므로 세로를 늘 그린다. (시그마가 0.03 이하면 가운데 텍셀만 옮긴다)
			const target = this.ensureTarget(internalFormat, blurWidth, blurHeight, TARGET_USAGE_VERTICAL);
			this.beginPass(gaussianPass, target, currentTexture, currentTextureWidth, currentTextureHeight, currentRect);
			webGL2RenderingContext.uniform2f(gaussianPass.getUniformLocation("blurDirection"), 0, 1);
			webGL2RenderingContext.uniform1f(gaussianPass.getUniformLocation("sigma"), passSigmaY);
			gaussianPass.draw();
			passCount += 1;
			resultTarget = target;
		}
		this.#lastPassCount = passCount;
		return resultTarget;
	}

	//==============================================================================
	// 패스 하나 시작. (목표 칸을 묶고 뷰포트를 맞추고, 프로그램과 읽을 칸, 영역 유니폼을 건다)
	//==============================================================================
	/**
	 * @param { FullscreenPass } pass 그릴 패스.
	 * @param { object } target 목표 칸.
	 * @param { WebGLTexture } sourceTexture 읽을 칸의 텍스처.
	 * @param { number } sourceTextureWidth 읽을 칸의 폭.
	 * @param { number } sourceTextureHeight 읽을 칸의 높이.
	 * @param { number[] } sourceRect 읽을 영역. (x, y, 폭, 높이 텍셀)
	 */
	beginPass(pass, target, sourceTexture, sourceTextureWidth, sourceTextureHeight, sourceRect) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.framebuffer);
		webGL2RenderingContext.viewport(0, 0, target.width, target.height);
		pass.useProgram();
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, sourceTexture);
		webGL2RenderingContext.uniform1i(pass.getUniformLocation("sourceTexture"), 0);
		webGL2RenderingContext.uniform4f(pass.getUniformLocation("sourceRect"), sourceRect[0], sourceRect[1], sourceRect[2], sourceRect[3]);
		webGL2RenderingContext.uniform2f(pass.getUniformLocation("sourceTextureSize"), sourceTextureWidth, sourceTextureHeight);
	}

	//==============================================================================
	// 칸 준비. (형식, 크기, 쓰임이 같은 칸을 다시 쓰고, 없으면 쌍선형 거르기와 가장자리 붙이기로 만든다)
	//==============================================================================
	/**
	 * @param { number } internalFormat 텍스처 형식. (RGBA8, RGBA16F)
	 * @param { number } width 폭. (텍셀)
	 * @param { number } height 높이. (텍셀)
	 * @param { number } usage 쓰임. (TARGET_USAGE_*)
	 * @returns { object } 칸. ({ texture, framebuffer, width, height, usedFrameSerial })
	 */
	ensureTarget(internalFormat, width, height, usage) {
		const targetKey = internalFormat + ":" + width + "x" + height + ":" + usage;
		let target = this.#targetTable.get(targetKey);
		if (target === undefined) {
			const webGL2RenderingContext = this.#webGL2RenderingContext;
			const isFloatTarget = internalFormat === webGL2RenderingContext.RGBA16F;
			const texture = webGL2RenderingContext.createTexture();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, internalFormat, width, height, 0, webGL2RenderingContext.RGBA, isFloatTarget ? webGL2RenderingContext.HALF_FLOAT : webGL2RenderingContext.UNSIGNED_BYTE, null);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
			const framebuffer = webGL2RenderingContext.createFramebuffer();
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
			webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, texture, 0);
			target = { texture: texture, framebuffer: framebuffer, width: width, height: height, usedFrameSerial: 0 };
			this.#targetTable.set(targetKey, target);
		}
		target.usedFrameSerial = this.#frameSerial;
		return target;
	}

	//==============================================================================
	// 줄이기 패스 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @returns { FullscreenPass } 줄이기 패스.
	 */
	ensureDownsamplePass() {
		if (this.#downsamplePass === null) {
			this.#downsamplePass = new FullscreenPass(this.#webGL2RenderingContext, DOWNSAMPLE_FRAGMENTSHADER_SOURCE);
		}
		return this.#downsamplePass;
	}

	//==============================================================================
	// 한 축 가우스 패스 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @returns { FullscreenPass } 가우스 패스.
	 */
	ensureGaussianPass() {
		if (this.#gaussianPass === null) {
			this.#gaussianPass = new FullscreenPass(this.#webGL2RenderingContext, GAUSSIAN_FRAGMENTSHADER_SOURCE);
		}
		return this.#gaussianPass;
	}

	//==============================================================================
	// 지난 blur 가 그린 패스 수 반환. (줄이기와 가로, 세로를 센다)
	//==============================================================================
	/**
	 * @returns { number } 패스 수.
	 */
	getLastPassCount() {
		return this.#lastPassCount;
	}

	//==============================================================================
	// 담아 둔 칸 수 반환. (시험용)
	//==============================================================================
	/**
	 * @returns { number } 칸 수.
	 */
	getTargetCount() {
		return this.#targetTable.size;
	}

	//==============================================================================
	// 파괴. (패스와 칸을 모두 지운다)
	//==============================================================================
	destroy() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		for (const target of this.#targetTable.values()) {
			webGL2RenderingContext.deleteFramebuffer(target.framebuffer);
			webGL2RenderingContext.deleteTexture(target.texture);
		}
		this.#targetTable.clear();
		if (this.#downsamplePass !== null) {
			this.#downsamplePass.destroy();
			this.#downsamplePass = null;
		}
		if (this.#gaussianPass !== null) {
			this.#gaussianPass.destroy();
			this.#gaussianPass = null;
		}
	}
}
