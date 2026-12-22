//==============================================================================
// UI 뒤 흐림 그리개. (Graphic.drawBackdropBlur 가 쓴다, 러스트 판 core/backdropblurrenderer.rs 와 같은 셈, 같은 셰이더)
// - 그릴 영역 아래를 떠 온 칸을 받아 줄인 해상도에서 분리 가우스로 흐린 칸을 돌려준다. 칸은 영역과 같은 방향(아래 줄이 0)이다.
// - 셈은 크롬 backdrop-filter: blur() 를 따른다. (블링크가 넘긴 시그마를 viz 가 스키아 이미지 필터로 흐린다)
//   - 시그마는 blur() 의 길이 그대로다. (Filter Effects 1 의 blur() 는 가우스 표준편차)
//   - 영역 밖은 영역 가장자리에서 거울로 비춘다. (viz SkiaRenderer 가 backdrop 을 요소 경계로 자르는 SkImageFilters::Crop(경계, SkTileMode::kMirror))
//   - 축마다 시그마가 4 텍셀(스키아 SkShaderBlurAlgorithm::kMaxLinearSigma)을 넘으면 줄여 흐린다. 줄이는 단계 수와 칸 크기는 스키아 FilterResult::rescale 과 같다.
//     단계 수는 downscale_step_count(4 / 시그마) 이고(1 / 배율을 올림한 수의 다음 2 의 거듭제곱 지수, 마지막 단계 배율이 0.9 이상이면 하나 줄임), 가운데를 기준으로 반씩 줄인다.
//     가운데 단계는 논리 경계를 올림한 화소에 한 화소씩 덧대고, 마지막 단계는 2 x ceil(길이 x 2^-단계 / 2) 화소로 영역을 꼭 채운다. 첫 단계는 거울, 그 뒤는 붙이기로 읽는다.
//     단계는 BACKDROP_BLUR_MAXIMUM_MERGED_STEP_COUNT(2) 개까지 한 패스로 몬다. 패스는 마지막 단계 칸의 텍셀에서 단계마다의 쌍선형 읽기(두 텍셀과 무게)를 거꾸로 따라가
//     첫 단계가 읽을 자리를 모으고, 그 자리를 원본에서 쌍선형으로 읽어 무게대로 더한다. (단계마다 따로 그린 것과 같은 셈, 가운데 단계 칸의 8 비트 반올림만 없다)
//     패스 하나는 렌더 패스 하나라 GPU 와 명령 버퍼의 고정 값이 들어, 단계를 따로 그리면 판마다 단계 수만큼 그 값이 붙는다.
//     줄인 칸의 시그마는 시그마 x 칸 크기 / 영역 크기를 4 로 자른 것이다. (FilterResult::blur 의 lowResSigma)
//   - 낟알은 3 시그마까지이고, 시그마가 0.03 이하인 축은 흐리지 않는다. (스키아 SkBlurEngine::SigmaToRadius, IsEffectivelyIdentity)
//   - 낟알은 이웃한 두 텍셀을 쌍선형 읽기 하나로 묶는다. (ScreenEffect 의 gaussianBlur 와 같은 셈)
// - 해상도 배율을 주면 줄이는 배율을 4 / 시그마 와 해상도 배율 가운데 작은 것으로 삼는다. (같은 단계 셈이라 2 의 거듭제곱 칸으로 내려간다)
// - 떠 온 칸을 쌍선형으로 읽을 수 없으면(RGBA32F 인데 OES_texture_float_linear 가 없음) 영역을 RGBA16F 칸에 blitFramebuffer 로 옮겨 그것을 읽는다.
// - 칸은 형식과 크기와 쓰임(옮김, 줄이기 둘, 가로, 결과)마다 담아 두고, 지난 프레임에 쓰지 않은 것은 프레임 첫머리에 지운다. (beginFrame)
//   결과 칸은 부르는 쪽이 준 결과 칸 번호마다 따로 둔다. 아직 그리지 않은 묶음이 앞 흐림의 결과를 읽는 동안 다음 흐림이 그 칸을 덮지 않게 한다.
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
// 줄이기 패스 하나가 몰아 셈하는 단계 수 한도. (화소마다 원본 읽기 4^(단계 - 1) 번)
// - 더 몰면 출력 칸의 화소는 적은데 화소마다 읽기가 많아 GPU 가 읽기 기다림을 숨기지 못한다. (맥 크롬 2560x1440 판 셋에서 넷을 몰면 둘보다 0.37 ms 더 듦, 1280x720 에서는 둘과 넷이 같음)
export const BACKDROP_BLUR_MAXIMUM_MERGED_STEP_COUNT = 2;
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

// 줄이기 패스의 셰이더 머리. (본문은 createDownsampleFragmentShaderSource 가 몬 단계 수마다 짓는다)
// - stepMappingList[j] 는 단계 j 가 짓는 칸의 텍셀 자리 t 를 그 단계가 읽는 칸의 자리 t x 배율 + 밀기로 옮기는 값이다. (가로 배율, 가로 밀기, 세로 배율, 세로 밀기)
// - levelSizeList[j] 는 단계 j 가 읽는 칸의 크기다. (j 가 1 이상일 때 쓴다, 그 칸을 붙여 읽는 쌍선형의 자리 자르기)
// - 원본은 첫 패스면 거울로, 그 뒤는 붙여 읽는다. (isMirrorSample)
const DOWNSAMPLE_FRAGMENTSHADER_HEAD_SOURCE = `#version 300 es
precision highp float;
${MIRROR_SAMPLE_SOURCE}
uniform int isMirrorSample;
out vec4 outputColor;
vec4 sampleSource(vec2 sourcePoint) {
	if (isMirrorSample == 1) {
		return sampleMirrored(sourcePoint);
	}
	return sampleClamped(sourcePoint);
}
`;

// 둥근 네모 덮임. (둥근 가리기 패스와 가린 가우스 패스가 함께 쓴다)
// - 화소 가운데 p(영역 텍셀, 아래 줄이 0)를 그리는 좌표 L = localFromPixel 행렬 x p + localOffset 으로 옮겨 둥근 네모의 부호 거리(roundRect 가운데와 반 크기, roundRadius)를 잰다.
// - 거리를 화소로 바꾸는 배율은 거리가 가장 빨리 느는 쪽(둥근 네모의 바깥 방향 n)으로 p 를 한 화소 옮길 때 L 이 움직이는 길이 |localFromPixel 의 전치 x n| 이다. (돌리기와 축마다 다른 배율도 받는다)
// - 덮임은 1 - smoothstep(-0.75, 0.75, 화소 거리)다. (옛 ScreenEffect 영역 합성의 둥근 모서리와 같은 셈)
const ROUND_RECT_COVERAGE_SOURCE = `
uniform vec4 localFromPixel;
uniform vec2 localOffset;
uniform vec4 roundRect;
uniform float roundRadius;
float calculateRoundRectCoverage(vec2 pixelPoint) {
	vec2 localPoint = vec2(dot(localFromPixel.xy, pixelPoint), dot(localFromPixel.zw, pixelPoint)) + localOffset;
	vec2 centerOffset = localPoint - roundRect.xy;
	vec2 cornerOffset = abs(centerOffset) - (roundRect.zw - roundRadius);
	float localDistance = length(max(cornerOffset, 0.0)) + min(max(cornerOffset.x, cornerOffset.y), 0.0) - roundRadius;
	vec2 normalDirection = vec2(0.0, 1.0);
	if (cornerOffset.x > 0.0 && cornerOffset.y > 0.0) {
		normalDirection = normalize(cornerOffset);
	}
	else if (cornerOffset.x > cornerOffset.y) {
		normalDirection = vec2(1.0, 0.0);
	}
	normalDirection *= vec2(centerOffset.x < 0.0 ? -1.0 : 1.0, centerOffset.y < 0.0 ? -1.0 : 1.0);
	vec2 pixelGradient = vec2(localFromPixel.x * normalDirection.x + localFromPixel.z * normalDirection.y, localFromPixel.y * normalDirection.x + localFromPixel.w * normalDirection.y);
	float pixelDistance = localDistance / length(pixelGradient);
	return 1.0 - smoothstep(-0.75, 0.75, pixelDistance);
}
`;

//==============================================================================
// 한 축 가우스 패스 셰이더 짓기. (목표 칸은 원본 영역과 같은 크기, 이웃 두 텍셀을 무게 자리 하나로 읽는다, 낟알은 ceil(3 시그마)까지)
// - 가리면 결과에 둥근 네모 덮임을 곱한다. (줄이지 않아 목표 칸이 영역 크기일 때 마지막 패스가 둥근 가리기를 겸한다)
//==============================================================================
/**
 * @param { boolean } isRoundMasked 둥근 네모 덮임을 곱할지.
 * @returns { string } 조각 셰이더 소스.
 */
function createGaussianFragmentShaderSource(isRoundMasked) {
	const coverageSource = isRoundMasked ? ROUND_RECT_COVERAGE_SOURCE : "";
	const coverageFactor = isRoundMasked ? " * calculateRoundRectCoverage(gl_FragCoord.xy)" : "";
	return `#version 300 es
precision highp float;
${MIRROR_SAMPLE_SOURCE}${coverageSource}
uniform vec2 blurDirection;
uniform float sigma;
out vec4 outputColor;
void main() {
	vec2 centerPoint = gl_FragCoord.xy;
	vec4 sum = sampleMirrored(centerPoint);
	if (sigma <= ${BACKDROP_BLUR_IDENTITY_SIGMA}) {
		outputColor = sum${coverageFactor};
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
	outputColor = sum / total${coverageFactor};
}
`;
}

// 둥근 가리기 패스. (줄여 흐린 칸을 영역 크기 칸에 쌍선형으로 늘려 읽고 둥근 네모 덮임을 곱한다, 미리 곱한 알파)
// - 흐린 칸이 영역보다 작을 때만 쓴다. 덮임은 화면 화소마다 재야 하는데, 화면에 깔 때는 모든 그리기가 함께 쓰는 묶음 셰이더(텍스처 하나 x 정점 색)를 지나므로 거기서는 잴 수 없다.
const ROUND_RECT_MASK_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
uniform sampler2D sourceTexture;
uniform vec2 regionSize;
${ROUND_RECT_COVERAGE_SOURCE}
out vec4 outputColor;
void main() {
	vec2 pixelPoint = gl_FragCoord.xy;
	outputColor = texture(sourceTexture, pixelPoint / regionSize) * calculateRoundRectCoverage(pixelPoint);
}
`;

// 둥근 판 바탕 섞기 패스. (섞기 모드 다섯에서 쓴다, 흐린 칸을 영역 크기로 읽어 떠 온 바탕과 그 모드로 섞고, 덮임 비율로 바탕과 잇는다)
// - 섞기 모드 다섯(source-in, destination-in, copy, source-out, destination-atop)은 덮임을 원본 알파로 곱해서는 앤티에일리어싱이 되지 않는다.
//   (바탕 쪽 계수가 0 이나 원본 알파라서 덮임이 작은 화소도 바탕을 지운다) 그래서 엔진 둥근 네모(멀티샘플)와 스키아처럼 결과 = 바탕과 섞은 값을 덮임 비율로 바탕과 잇는다.
// - 원본 색은 묶음 셰이더가 깔 때 내는 색과 같다. (틴트를 섞고 전역 투명도를 곱한다) 부르는 쪽은 결과를 copy 섞기로, 틴트와 전역 투명도 없이 깐다.
// - 바탕은 떠 온 칸(흐리기 전 화면 그대로)이다. 판을 깔 때 영역의 화면은 떠 온 때와 같다. (영역에 닿는 묶음은 떠 오기 전에 그렸다)
// - blendModeIndex: 1 source-in, 2 destination-in, 3 copy, 4 source-out, 5 destination-atop. (미리 곱한 알파의 포터 더프 식)
const ROUND_RECT_BLEND_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
uniform sampler2D sourceTexture;
uniform sampler2D backdropTexture;
uniform vec2 regionSize;
uniform ivec2 backdropOffset;
uniform vec4 tintColor;
uniform float globalAlpha;
uniform int blendModeIndex;
${ROUND_RECT_COVERAGE_SOURCE}
out vec4 outputColor;
void main() {
	vec2 pixelPoint = gl_FragCoord.xy;
	vec4 textureColor = texture(sourceTexture, pixelPoint / regionSize);
	vec4 sourceColor = vec4(mix(textureColor.rgb, tintColor.rgb * textureColor.a, tintColor.a) * globalAlpha, textureColor.a * globalAlpha);
	vec4 destinationColor = texelFetch(backdropTexture, backdropOffset + ivec2(pixelPoint), 0);
	vec4 blendedColor = sourceColor * (1.0 - destinationColor.a) + destinationColor * sourceColor.a;
	if (blendModeIndex == 1) {
		blendedColor = sourceColor * destinationColor.a;
	}
	else if (blendModeIndex == 2) {
		blendedColor = destinationColor * sourceColor.a;
	}
	else if (blendModeIndex == 3) {
		blendedColor = sourceColor;
	}
	else if (blendModeIndex == 4) {
		blendedColor = sourceColor * (1.0 - destinationColor.a);
	}
	outputColor = mix(destinationColor, blendedColor, calculateRoundRectCoverage(pixelPoint));
}
`;

// 칸 쓰임. (같은 크기라도 쓰임이 다르면 다른 칸을 쓴다, 한 패스가 읽는 칸과 쓰는 칸이 같지 않게, 줄이기는 단계마다 둘을 번갈아 쓴다)
// - 마지막 패스는 결과 칸(TARGET_USAGE_RESULT + 결과 칸 번호 x 2)에 쓴다. 세로를 건너뛰면 가로가 결과 칸에 쓴다.
// - 줄여 흐린 판의 둥근 가리기와 둥근 판 바탕 섞기는 그 다음 칸(TARGET_USAGE_RESULT + 결과 칸 번호 x 2 + 1)에 쓴다.
const TARGET_USAGE_DOWNSAMPLE_EVEN = 0;
const TARGET_USAGE_DOWNSAMPLE_ODD = 1;
const TARGET_USAGE_HORIZONTAL = 2;
const TARGET_USAGE_SOURCE_COPY = 4;
const TARGET_USAGE_RESULT = 5;
// 하나로 줄이지 않는 마지막 단계 배율 한도. (스키아 downscale_step_count 의 kMultiPassLimit 과 kNearIdentityLimit = 1 - kRoundEpsilon)
const MULTI_PASS_STEP_LIMIT = 0.9;
const NEAR_IDENTITY_STEP_LIMIT = 1 - 1e-3;


//==============================================================================
// 줄이기 패스 셰이더 짓기. (몬 단계 수마다 하나, 단계마다의 읽을 자리와 무게를 상수 이름의 변수로 풀어 쓴다)
// - 마지막 단계부터 단계 1 까지 축마다 읽을 자리를 두 텍셀(무게 1 - 소수, 소수)로 늘려 가고, 단계 0 은 그 자리마다 원본을 쌍선형으로 한 번 읽어 무게대로 더한다.
//   한 단계면 원본을 한 번 읽는 셰이더다. 두 단계면 축마다 자리 2 개, 원본 읽기 4 번이다.
// - 셰이더 안 배열을 변수 번호로 읽지 않는다. (GPU 에 따라 그 배열을 레지스터 밖에 둔다)
//==============================================================================
/**
 * @param { number } mergedStepCount 몬 단계 수. (1 ~ BACKDROP_BLUR_MAXIMUM_MERGED_STEP_COUNT)
 * @returns { string } 조각 셰이더 소스.
 */
export function createDownsampleFragmentShaderSource(mergedStepCount) {
	const axisList = [{ name: "X", coordinate: "x", ratio: "x", shift: "y" }, { name: "Y", coordinate: "y", ratio: "z", shift: "w" }];
	const lineList = [];
	for (const axis of axisList) {
		lineList.push(`\tfloat point${axis.name}_0_0 = gl_FragCoord.${axis.coordinate};`);
		lineList.push(`\tfloat weight${axis.name}_0_0 = 1.0;`);
	}
	let entryCount = 1;
	let stageIndex = 0;
	for (let stepIndex = mergedStepCount - 1; stepIndex >= 1; --stepIndex) {
		for (let entryIndex = 0; entryIndex < entryCount; ++entryIndex) {
			for (const axis of axisList) {
				const entryName = `${axis.name}_${stageIndex}_${entryIndex}`;
				const firstChildName = `${axis.name}_${stageIndex + 1}_${entryIndex * 2}`;
				const secondChildName = `${axis.name}_${stageIndex + 1}_${entryIndex * 2 + 1}`;
				lineList.push(`\tfloat sample${entryName} = clamp(point${entryName} * stepMappingList[${stepIndex}].${axis.ratio} + stepMappingList[${stepIndex}].${axis.shift}, 0.5, levelSizeList[${stepIndex}].${axis.coordinate} - 0.5) - 0.5;`);
				lineList.push(`\tfloat base${entryName} = floor(sample${entryName});`);
				lineList.push(`\tfloat fraction${entryName} = sample${entryName} - base${entryName};`);
				lineList.push(`\tfloat point${firstChildName} = base${entryName} + 0.5;`);
				lineList.push(`\tfloat weight${firstChildName} = weight${entryName} * (1.0 - fraction${entryName});`);
				lineList.push(`\tfloat point${secondChildName} = min(base${entryName} + 1.5, levelSizeList[${stepIndex}].${axis.coordinate} - 0.5);`);
				lineList.push(`\tfloat weight${secondChildName} = weight${entryName} * fraction${entryName};`);
			}
		}
		entryCount *= 2;
		stageIndex += 1;
	}
	lineList.push("\tvec4 sum = vec4(0.0);");
	for (let indexY = 0; indexY < entryCount; ++indexY) {
		for (let indexX = 0; indexX < entryCount; ++indexX) {
			const nameX = `X_${stageIndex}_${indexX}`;
			const nameY = `Y_${stageIndex}_${indexY}`;
			lineList.push(`\tsum += sampleSource(vec2(point${nameX} * stepMappingList[0].x + stepMappingList[0].y, point${nameY} * stepMappingList[0].z + stepMappingList[0].w)) * (weight${nameX} * weight${nameY});`);
		}
	}
	lineList.push("\toutputColor = sum;");
	return `${DOWNSAMPLE_FRAGMENTSHADER_HEAD_SOURCE}uniform vec4 stepMappingList[${mergedStepCount}];
uniform vec2 levelSizeList[${mergedStepCount}];
void main() {
${lineList.join("\n")}
}
`;
}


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
	/** @private @type { (FullscreenPass | null)[] } */ #downsamplePassList; // 몬 단계 수마다의 줄이기 패스. (칸 번호는 단계 수 - 1, 지연 생성)
	/** @private @type { FullscreenPass | null } */ #gaussianPass; // 한 축 가우스 패스. (지연 생성)
	/** @private @type { FullscreenPass | null } */ #roundMaskedGaussianPass; // 둥근 네모 덮임을 곱하는 한 축 가우스 패스. (지연 생성)
	/** @private @type { FullscreenPass | null } */ #roundRectMaskPass; // 둥근 가리기 패스. (지연 생성)
	/** @private @type { FullscreenPass | null } */ #roundRectBlendPass; // 둥근 판 바탕 섞기 패스. (지연 생성)
	/** @private @type { Map<string, object> } */ #targetTable; // 담아 둔 칸. ("형식:폭x높이:쓰임" → { texture, framebuffer, width, height, usedFrameSerial })
	/** @private @type { number } */ #frameSerial; // 프레임 번호. (beginFrame 마다 1 씩)
	/** @private @type { number } */ #lastPassCount; // 지난 blur 가 그린 패스 수.
	/** @private @type { number[] } */ #sourceRectValueList; // 패스가 읽을 영역. (x, y, 폭, 높이 텍셀, 고쳐 쓴다)
	/** @private @type { number[] } */ #currentLevelX; // 읽을 칸의 가로 단계. ([크기, offset, scale], describeBackdropBlurLevel, 고쳐 쓴다)
	/** @private @type { number[] } */ #currentLevelY; // 읽을 칸의 세로 단계.
	/** @private @type { number[] } */ #nextLevelX; // 쓸 칸의 가로 단계.
	/** @private @type { number[] } */ #nextLevelY; // 쓸 칸의 세로 단계.
	/** @private @type { Float32Array } */ #stepMappingValueList; // 줄이기 패스의 단계마다 자리 옮김. (stepMappingList 유니폼, 고쳐 쓴다)
	/** @private @type { Float32Array } */ #levelSizeValueList; // 줄이기 패스의 단계마다 읽는 칸 크기. (levelSizeList 유니폼, 고쳐 쓴다)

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
		this.#downsamplePassList = new System.Array(BACKDROP_BLUR_MAXIMUM_MERGED_STEP_COUNT).fill(null);
		this.#gaussianPass = null;
		this.#roundMaskedGaussianPass = null;
		this.#roundRectMaskPass = null;
		this.#roundRectBlendPass = null;
		this.#targetTable = new Map();
		this.#frameSerial = 0;
		this.#lastPassCount = 0;
		this.#sourceRectValueList = [0, 0, 0, 0];
		this.#currentLevelX = [0, 0, 1];
		this.#currentLevelY = [0, 0, 1];
		this.#nextLevelX = [0, 0, 1];
		this.#nextLevelY = [0, 0, 1];
		this.#stepMappingValueList = new System.Float32Array(BACKDROP_BLUR_MAXIMUM_MERGED_STEP_COUNT * 4);
		this.#levelSizeValueList = new System.Float32Array(BACKDROP_BLUR_MAXIMUM_MERGED_STEP_COUNT * 2);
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
	 * @param { number } [resultSlot=0] 결과 칸 번호. (0 이상의 정수, 번호가 다르면 다른 칸에 담는다, 아직 그리지 않은 앞 결과를 덮지 않게)
	 * @param { Float32Array | null } [maskValueList=null] 둥근 가리기 값 11 개. (localFromPixel 행렬 가로 행 둘, localOffset 둘, 둥근 네모 가운데 둘과 반 크기 둘, 모서리 반지름, 모두 그리는 좌표, 반지름은 반 크기를 넘지 않게 부르는 쪽이 자른다)
	 *   주면 결과에 둥근 네모 덮임을 곱한다. (미리 곱한 알파, 줄이지 않으면 마지막 가우스 패스가, 줄이면 영역 크기의 가리기 패스 하나가 한다, 결과는 영역 크기)
	 * @returns { object } 흐린 칸. ({ texture, framebuffer, width, height }, 영역 전체를 덮는다, 쌍선형 거르기, 가장자리 붙이기)
	 */
	blur(sourceTarget, sourceRect, sigmaX, sigmaY, resolutionScale, isFloatTarget, isSourceFilterable, resultSlot = 0, maskValueList = null) {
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

		// 줄이기. (BACKDROP_BLUR_MAXIMUM_MERGED_STEP_COUNT 단계까지 두 축을 한 패스로 몰아 셈한다, 첫 패스는 영역 밖을 거울로, 그 뒤는 붙여 읽는다)
		const stepCount = System.Math.max(stepCountX, stepCountY);
		const stepMappingValueList = this.#stepMappingValueList;
		const levelSizeValueList = this.#levelSizeValueList;
		let downsamplePassIndex = 0;
		for (let firstStepIndex = 1; firstStepIndex <= stepCount; firstStepIndex += BACKDROP_BLUR_MAXIMUM_MERGED_STEP_COUNT) {
			const mergedStepCount = System.Math.min(BACKDROP_BLUR_MAXIMUM_MERGED_STEP_COUNT, stepCount - firstStepIndex + 1);
			for (let mergedStepIndex = 0; mergedStepIndex < mergedStepCount; ++mergedStepIndex) {
				describeBackdropBlurLevel(regionWidth, stepCountX, firstStepIndex + mergedStepIndex, nextLevelX);
				describeBackdropBlurLevel(regionHeight, stepCountY, firstStepIndex + mergedStepIndex, nextLevelY);
				// 지을 칸의 텍셀 t 를 영역 자리 x = 지을 칸 offset + t x 지을 칸 scale 로, 다시 읽는 칸의 텍셀 (x - 읽는 칸 offset) / 읽는 칸 scale 로.
				stepMappingValueList[mergedStepIndex * 4] = nextLevelX[2] / currentLevelX[2];
				stepMappingValueList[mergedStepIndex * 4 + 1] = (nextLevelX[1] - currentLevelX[1]) / currentLevelX[2];
				stepMappingValueList[mergedStepIndex * 4 + 2] = nextLevelY[2] / currentLevelY[2];
				stepMappingValueList[mergedStepIndex * 4 + 3] = (nextLevelY[1] - currentLevelY[1]) / currentLevelY[2];
				levelSizeValueList[mergedStepIndex * 2] = currentLevelX[0];
				levelSizeValueList[mergedStepIndex * 2 + 1] = currentLevelY[0];
				currentLevelX[0] = nextLevelX[0];
				currentLevelX[1] = nextLevelX[1];
				currentLevelX[2] = nextLevelX[2];
				currentLevelY[0] = nextLevelY[0];
				currentLevelY[1] = nextLevelY[1];
				currentLevelY[2] = nextLevelY[2];
			}
			const usage = downsamplePassIndex % 2 === 0 ? TARGET_USAGE_DOWNSAMPLE_ODD : TARGET_USAGE_DOWNSAMPLE_EVEN;
			const target = this.ensureTarget(internalFormat, currentLevelX[0], currentLevelY[0], usage);
			const downsamplePass = this.ensureDownsamplePass(mergedStepCount);
			this.beginPass(downsamplePass, target, currentTexture, currentTextureWidth, currentTextureHeight, currentRect);
			webGL2RenderingContext.uniform4fv(downsamplePass.getUniformLocation("stepMappingList"), stepMappingValueList, 0, mergedStepCount * 4);
			webGL2RenderingContext.uniform2fv(downsamplePass.getUniformLocation("levelSizeList"), levelSizeValueList, 0, mergedStepCount * 2);
			webGL2RenderingContext.uniform1i(downsamplePass.getUniformLocation("isMirrorSample"), firstStepIndex === 1 ? 1 : 0);
			downsamplePass.draw();
			passCount += 1;
			downsamplePassIndex += 1;
			currentTexture = target.texture;
			currentTextureWidth = target.width;
			currentTextureHeight = target.height;
			currentRect[0] = 0;
			currentRect[1] = 0;
			currentRect[2] = target.width;
			currentRect[3] = target.height;
		}

		// 가로, 세로 가우스. (줄인 축의 시그마는 칸 크기 / 영역 크기를 곱해 4 로 자르고, 0.03 이하인 축은 건너뛴다)
		const blurWidth = currentRect[2];
		const blurHeight = currentRect[3];
		const passSigmaX = stepCountX > 0 ? System.Math.min(sigmaX * blurWidth / regionWidth, BACKDROP_BLUR_MAXIMUM_PASS_SIGMA) : sigmaX;
		const passSigmaY = stepCountY > 0 ? System.Math.min(sigmaY * blurHeight / regionHeight, BACKDROP_BLUR_MAXIMUM_PASS_SIGMA) : sigmaY;
		let resultTarget = null;
		const isHorizontalPassDrawn = passSigmaX > BACKDROP_BLUR_IDENTITY_SIGMA;
		const isVerticalPassDrawn = passSigmaY > BACKDROP_BLUR_IDENTITY_SIGMA || !isHorizontalPassDrawn;
		// 흐린 칸이 영역 크기면(줄이지 않았으면) 마지막 가우스 패스가 둥근 가리기를 겸한다.
		const isMaskFolded = maskValueList !== null && blurWidth === regionWidth && blurHeight === regionHeight;
		if (isHorizontalPassDrawn) {
			const horizontalUsage = isVerticalPassDrawn ? TARGET_USAGE_HORIZONTAL : TARGET_USAGE_RESULT + resultSlot * 2;
			const target = this.ensureTarget(internalFormat, blurWidth, blurHeight, horizontalUsage);
			const gaussianPass = this.ensureGaussianPass(isMaskFolded && !isVerticalPassDrawn);
			this.beginPass(gaussianPass, target, currentTexture, currentTextureWidth, currentTextureHeight, currentRect);
			if (isMaskFolded && !isVerticalPassDrawn) {
				this.setRoundRectMaskUniforms(gaussianPass, maskValueList);
			}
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
		if (isVerticalPassDrawn) {
			// 가로를 건너뛰었으면 결과를 제 칸에 담아야 하므로 세로를 늘 그린다. (시그마가 0.03 이하면 가운데 텍셀만 옮긴다)
			const target = this.ensureTarget(internalFormat, blurWidth, blurHeight, TARGET_USAGE_RESULT + resultSlot * 2);
			const gaussianPass = this.ensureGaussianPass(isMaskFolded);
			this.beginPass(gaussianPass, target, currentTexture, currentTextureWidth, currentTextureHeight, currentRect);
			if (isMaskFolded) {
				this.setRoundRectMaskUniforms(gaussianPass, maskValueList);
			}
			webGL2RenderingContext.uniform2f(gaussianPass.getUniformLocation("blurDirection"), 0, 1);
			webGL2RenderingContext.uniform1f(gaussianPass.getUniformLocation("sigma"), passSigmaY);
			gaussianPass.draw();
			passCount += 1;
			resultTarget = target;
		}
		// 줄였으면 영역 크기 칸에 늘려 읽으며 가린다.
		if (maskValueList !== null && !isMaskFolded) {
			resultTarget = this.drawRoundRectMask(resultTarget, regionWidth, regionHeight, maskValueList, internalFormat, resultSlot);
			passCount += 1;
		}
		this.#lastPassCount = passCount;
		return resultTarget;
	}

	//==============================================================================
	// 둥근 가리기 유니폼 올리기. (가리기 값 11 개, blur 의 maskValueList)
	//==============================================================================
	/**
	 * @private
	 * @param { FullscreenPass } pass 덮임 셈을 가진 패스. (프로그램을 쓰는 중)
	 * @param { Float32Array } maskValueList 가리기 값 11 개.
	 */
	setRoundRectMaskUniforms(pass, maskValueList) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		webGL2RenderingContext.uniform4f(pass.getUniformLocation("localFromPixel"), maskValueList[0], maskValueList[1], maskValueList[2], maskValueList[3]);
		webGL2RenderingContext.uniform2f(pass.getUniformLocation("localOffset"), maskValueList[4], maskValueList[5]);
		webGL2RenderingContext.uniform4f(pass.getUniformLocation("roundRect"), maskValueList[6], maskValueList[7], maskValueList[8], maskValueList[9]);
		webGL2RenderingContext.uniform1f(pass.getUniformLocation("roundRadius"), maskValueList[10]);
	}

	//==============================================================================
	// 줄여 흐린 칸에 둥근 네모 가리기. (blur 가 부른다, 영역 크기 칸에 늘려 읽은 흐린 값을 덮임만큼 곱해 담는다, 패스 하나)
	//==============================================================================
	/**
	 * @private
	 * @param { object } sourceTarget 줄여 흐린 칸.
	 * @param { number } regionWidth 영역 폭. (화소)
	 * @param { number } regionHeight 영역 높이. (화소)
	 * @param { Float32Array } maskValueList 가리기 값 11 개.
	 * @param { number } internalFormat 칸 형식.
	 * @param { number } resultSlot 결과 칸 번호.
	 * @returns { object } 가린 칸. (영역 크기, 미리 곱한 알파)
	 */
	drawRoundRectMask(sourceTarget, regionWidth, regionHeight, maskValueList, internalFormat, resultSlot) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const target = this.ensureTarget(internalFormat, regionWidth, regionHeight, TARGET_USAGE_RESULT + resultSlot * 2 + 1);
		if (this.#roundRectMaskPass === null) {
			this.#roundRectMaskPass = new FullscreenPass(webGL2RenderingContext, ROUND_RECT_MASK_FRAGMENTSHADER_SOURCE);
		}
		const roundRectMaskPass = this.#roundRectMaskPass;
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.framebuffer);
		webGL2RenderingContext.viewport(0, 0, target.width, target.height);
		roundRectMaskPass.useProgram();
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, sourceTarget.texture);
		webGL2RenderingContext.uniform1i(roundRectMaskPass.getUniformLocation("sourceTexture"), 0);
		webGL2RenderingContext.uniform2f(roundRectMaskPass.getUniformLocation("regionSize"), regionWidth, regionHeight);
		this.setRoundRectMaskUniforms(roundRectMaskPass, maskValueList);
		roundRectMaskPass.draw();
		return target;
	}

	//==============================================================================
	// 흐린 칸을 둥근 판 꼴로 떠 온 바탕과 섞기. (섞기 모드 다섯에서 blur 바로 뒤에 부른다, 영역 크기 칸에 바탕과 섞은 값을 덮임 비율로 바탕과 이어 담는다, 패스 하나)
	// - 부르는 쪽은 돌려준 칸을 copy 섞기로, 틴트와 전역 투명도 없이 덮임이 0 보다 큰 화소에만 깐다. (ROUND_RECT_BLEND_FRAGMENTSHADER_SOURCE)
	//==============================================================================
	/**
	 * @param { object } sourceTarget blur 가 가리기 없이 돌려준 흐린 칸.
	 * @param { object } backdropTarget 떠 온 칸. (blur 에 준 것)
	 * @param { object } sourceRect 칸 안의 영역. (blur 에 준 것, { x, y, width, height } 텍셀, 아래 줄이 0)
	 * @param { Float32Array } maskValueList 가리기 값 11 개. (blur 의 maskValueList)
	 * @param { number } blendModeIndex 섞기 모드 번호. (1 source-in, 2 destination-in, 3 copy, 4 source-out, 5 destination-atop)
	 * @param { Float32Array } tintValueList 틴트 색 넷. (빨강, 초록, 파랑, 알파, 틴트가 없으면 알파 0)
	 * @param { number } globalAlpha 전역 투명도.
	 * @param { boolean } isFloatTarget blur 에 준 것과 같은 값.
	 * @param { boolean } isSourceFilterable blur 에 준 것과 같은 값.
	 * @param { number } [resultSlot=0] blur 에 준 것과 같은 값.
	 * @returns { object } 섞은 칸. (영역 크기, 미리 곱한 알파)
	 */
	blendRoundRect(sourceTarget, backdropTarget, sourceRect, maskValueList, blendModeIndex, tintValueList, globalAlpha, isFloatTarget, isSourceFilterable, resultSlot = 0) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const internalFormat = isFloatTarget || !isSourceFilterable ? webGL2RenderingContext.RGBA16F : webGL2RenderingContext.RGBA8;
		const regionWidth = sourceRect.width;
		const regionHeight = sourceRect.height;
		const target = this.ensureTarget(internalFormat, regionWidth, regionHeight, TARGET_USAGE_RESULT + resultSlot * 2 + 1);
		if (this.#roundRectBlendPass === null) {
			this.#roundRectBlendPass = new FullscreenPass(webGL2RenderingContext, ROUND_RECT_BLEND_FRAGMENTSHADER_SOURCE);
		}
		const roundRectBlendPass = this.#roundRectBlendPass;
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.framebuffer);
		webGL2RenderingContext.viewport(0, 0, target.width, target.height);
		roundRectBlendPass.useProgram();
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE1);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, backdropTarget.texture);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, sourceTarget.texture);
		webGL2RenderingContext.uniform1i(roundRectBlendPass.getUniformLocation("sourceTexture"), 0);
		webGL2RenderingContext.uniform1i(roundRectBlendPass.getUniformLocation("backdropTexture"), 1);
		webGL2RenderingContext.uniform2f(roundRectBlendPass.getUniformLocation("regionSize"), regionWidth, regionHeight);
		webGL2RenderingContext.uniform2i(roundRectBlendPass.getUniformLocation("backdropOffset"), sourceRect.x, sourceRect.y);
		webGL2RenderingContext.uniform4f(roundRectBlendPass.getUniformLocation("tintColor"), tintValueList[0], tintValueList[1], tintValueList[2], tintValueList[3]);
		webGL2RenderingContext.uniform1f(roundRectBlendPass.getUniformLocation("globalAlpha"), globalAlpha);
		webGL2RenderingContext.uniform1i(roundRectBlendPass.getUniformLocation("blendModeIndex"), blendModeIndex);
		this.setRoundRectMaskUniforms(roundRectBlendPass, maskValueList);
		roundRectBlendPass.draw();
		this.#lastPassCount += 1;
		return target;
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
	// 줄이기 패스 반환. (몬 단계 수마다 하나, 처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @param { number } mergedStepCount 몬 단계 수. (1 ~ BACKDROP_BLUR_MAXIMUM_MERGED_STEP_COUNT)
	 * @returns { FullscreenPass } 줄이기 패스.
	 */
	ensureDownsamplePass(mergedStepCount) {
		const passIndex = mergedStepCount - 1;
		if (this.#downsamplePassList[passIndex] === null) {
			this.#downsamplePassList[passIndex] = new FullscreenPass(this.#webGL2RenderingContext, createDownsampleFragmentShaderSource(mergedStepCount));
		}
		return this.#downsamplePassList[passIndex];
	}

	//==============================================================================
	// 한 축 가우스 패스 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @param { boolean } [isRoundMasked=false] 둥근 네모 덮임을 곱하는 패스인지.
	 * @returns { FullscreenPass } 가우스 패스.
	 */
	ensureGaussianPass(isRoundMasked = false) {
		if (isRoundMasked) {
			if (this.#roundMaskedGaussianPass === null) {
				this.#roundMaskedGaussianPass = new FullscreenPass(this.#webGL2RenderingContext, createGaussianFragmentShaderSource(true));
			}
			return this.#roundMaskedGaussianPass;
		}
		if (this.#gaussianPass === null) {
			this.#gaussianPass = new FullscreenPass(this.#webGL2RenderingContext, createGaussianFragmentShaderSource(false));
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
		for (let passIndex = 0; passIndex < this.#downsamplePassList.length; ++passIndex) {
			if (this.#downsamplePassList[passIndex] !== null) {
				this.#downsamplePassList[passIndex].destroy();
				this.#downsamplePassList[passIndex] = null;
			}
		}
		if (this.#gaussianPass !== null) {
			this.#gaussianPass.destroy();
			this.#gaussianPass = null;
		}
		if (this.#roundMaskedGaussianPass !== null) {
			this.#roundMaskedGaussianPass.destroy();
			this.#roundMaskedGaussianPass = null;
		}
		if (this.#roundRectMaskPass !== null) {
			this.#roundRectMaskPass.destroy();
			this.#roundRectMaskPass = null;
		}
		if (this.#roundRectBlendPass !== null) {
			this.#roundRectBlendPass.destroy();
			this.#roundRectBlendPass = null;
		}
	}
}
