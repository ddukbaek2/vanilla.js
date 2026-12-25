//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Matrix4 } from "../base/matrix4.js";
import { FullscreenPass } from "../core/fullscreenpass.js";
import { SCREEN_OUTLINE_MAXIMUM_LINE_ID, readReflectorTextures } from "./screenoutline.js";


//==============================================================================
// 화면 공간 반사. (PostProcessStack.setScreenReflection 의 속, 셰이더와 선 번호마다의 반사 표와 판을 쥔다, 게임은 PostProcessStack 과 그리기 꼴로만 쓴다)
// - 광선 걷기는 McGuire, Mara 2014 "Efficient GPU Screen-Space Ray Tracing"(JCGT 3(4), https://jcgt.org/published/0003/04/04/) 의 꼴이다. 보기 공간의 광선을 화면의 선분으로 내려 화소 걸음으로 걷고, 자리 / w 와 1 / w 를 화면에서 곧게 섞어 깊이를 되찾는다.
// - 섞는 자리는 유니티 URP 의 화면 공간 반사 기능에서 불투명 뒤에 그리는 길(afterOpaque)과 같다. 몸이 이미 더한 환경 반사를 지우고 그 자리에 놓는다. 섞는 길은 둘이다.
//   덮기: 씬 x (1 - 덮는 몫) + 비친 색 x 반사율. 세기를 준 그리기와 알파를 나르는 후처리가 쓴다. (URP 의 afterOpaque 와 같은 SrcAlpha, OneMinusSrcAlpha 섞기)
//   바꾸기: 씬 - 환경 반사 + 비친 색 x 반사율. 재질의 금속과 거칠기로 반사하는 LitMaterial 이 쓴다. 몸이 화소마다 환경 반사의 몫을 씬 판의 알파에 적어 두고(meshshaders.js 의 reflectionShare), 섞기가 그 몫을 지운 뒤 알파를 1 로 돌린다.
//   포워드에는 재질의 반사만 따로 둔 판이 없어 그 몫을 알파로 나른다. (URP 와 HDRP 의 보통 길은 앞 프레임의 색으로 몸 앞에 미리 비춰 두고 몸이 환경 반사 대신 읽는다, 앞 프레임의 색과 움직임 벡터가 있어야 한다)
// - 거칠기, 금속, 스페큘러 텍스처가 있는 재질은 화소마다 반사가 다르다. 그런 것이 있는 프레임만 선의 판이 재질 판(정면 반사율과 거칠기)을 색 판 하나 더로 같이 그리고, 패스들은 표 대신 그 판을 읽는 갈래로 바뀐다.
//   디퍼드의 재질 판(HDRP 의 노멀과 거칠기 판, 언리얼의 GBuffer)에서 반사에 드는 것만 둔 꼴이다. 텍스처가 없는 장면은 판도 셰이더도 그대로다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 화면 공간 반사 기본값. (setScreenReflection 에서 빠진 칸)
const SCREEN_REFLECTION_DEFAULT_SETTINGS = System.Object.freeze({ isEnabled: false, resolutionScale: 0.5, maximumSteps: 48, thickness: 0.1, maximumDistance: 10, quantizeSteps: 0, edgeFade: 0.1, maximumRoughness: 0.6 });
// 걸음 수의 범위. (품질 항목 screenSpaceReflectionStepCount 와 같다)
const SCREEN_REFLECTION_MINIMUM_STEPS = 1;
const SCREEN_REFLECTION_MAXIMUM_STEPS = 256;
// 판 해상도 배율의 범위. (품질 항목 screenSpaceReflectionResolutionScale 과 같다)
const SCREEN_REFLECTION_MINIMUM_RESOLUTION_SCALE = 0.25;
const SCREEN_REFLECTION_MAXIMUM_RESOLUTION_SCALE = 1;
// 툰 계단 수의 위 끝. (0 이면 끊지 않는다)
const SCREEN_REFLECTION_MAXIMUM_QUANTIZE_STEPS = 256;
// 반사 표의 크기. (선 번호 하나에 두 텍셀, 한 줄에 128 번호씩 128 줄)
const REFLECTOR_TABLE_LINE_WIDTH = 128;
const REFLECTOR_TABLE_WIDTH = REFLECTOR_TABLE_LINE_WIDTH * 2;
const REFLECTOR_TABLE_HEIGHT = 128;
// 흐린 씬 판을 쓰는 거칠기의 아래 끝. (0 ~ 255, 이보다 매끈하면 비친 그림이 한 화소보다 퍼지지 않는다, Lit 셰이더의 거칠기 아래 끝 0.045)
const REFLECTOR_SHARP_ROUGHNESS = 12;
// 흐린 씬 판의 밉 단 수의 위 끝.
const BLUR_MAXIMUM_LEVEL_COUNT = 7;
// 비금속의 정면 반사율. (Lit 셰이더의 값)
const DIELECTRIC_REFLECTANCE = 0.04;
// 반사 꼴이 재질 판을 읽는 정도. (표의 넷째 칸에 적는다)
const REFLECTOR_TEXTURE_MODE_NONE = 0; // 표의 값만.
const REFLECTOR_TEXTURE_MODE_ROUGHNESS = 0.5; // 거칠기만 재질 판에서.
const REFLECTOR_TEXTURE_MODE_ALL = 1; // 반사율과 거칠기를 모두 재질 판에서.
// 판을 덮어쓰기 앞에 비울 값.
const ZERO_CLEAR_FLOAT_VALUE = new System.Float32Array(4);
const ZERO_CLEAR_INTEGER_VALUE = new System.Uint32Array(4);

// 패스들의 공용 머리. (선의 판의 노멀과 선 번호, 깊이, 반사 표를 읽는다)
// - 노멀은 8 비트 팔면체라 축에 나란한 면의 0 이 0.004 로 읽힌다. 양자화 한 칸보다 작은 성분은 0 으로 본다. (평평한 바닥과 벽의 반사가 기울지 않는다)
// - projectionDepth 는 투영 행렬에서 깊이와 w 를 내는 네 수다. (clip.z = x * z + y, clip.w = z * z + w, 원근과 직교를 함께 받는다)
// - pixelScale 은 w 가 1 인 곳에서 선의 판 화소 하나의 월드 길이다.
const SCREEN_REFLECTION_COMMON_CHUNK = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D lineTexture;
uniform highp sampler2D depthTexture;
uniform highp sampler2D reflectorTexture;
uniform mat4 inverseProjectionMatrix;
uniform mat3 viewRotation;
uniform vec4 projectionDepth;
uniform vec2 sourceSize;
uniform vec2 sourceScale;
uniform float pixelScale;
struct Reflector {
	vec3 reflectance;
	float roughness;
	float coverage;
	float grazing;
	bool isExchanged;
};
int readLineId(vec4 line) {
	return int(line.b * 255.0 + 0.5) + (int(line.a * 255.0 + 0.5) & 63) * 256;
}
Reflector readReflector(int id) {
	ivec2 texel = ivec2((id % ${REFLECTOR_TABLE_LINE_WIDTH}) * 2, id / ${REFLECTOR_TABLE_LINE_WIDTH});
	vec4 first = texelFetch(reflectorTexture, texel, 0);
	vec4 second = texelFetch(reflectorTexture, texel + ivec2(1, 0), 0);
	return Reflector(first.rgb, first.a, second.r, second.g, second.b > 0.5);
}
bool isReflecting(Reflector reflector) {
	return max(reflector.coverage, reflector.grazing) > 0.0;
}
vec3 readViewPosition(ivec2 pixel, float depth) {
	vec2 point = (vec2(pixel) + 0.5) / sourceSize;
	vec4 position = inverseProjectionMatrix * vec4(point * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
	return position.xyz / position.w;
}
vec3 readViewNormal(vec2 encoded) {
	vec2 folded = encoded * 2.0 - 1.0;
	folded *= step(vec2(0.0045), abs(folded));
	vec3 normal = vec3(folded.x, 1.0 - abs(folded.x) - abs(folded.y), folded.y);
	float fold = max(-normal.y, 0.0);
	normal.x += normal.x >= 0.0 ? -fold : fold;
	normal.z += normal.z >= 0.0 ? -fold : fold;
	return normalize(viewRotation * normal);
}
vec3 readViewDirection(vec3 position) {
	return abs(projectionDepth.z) > 0.5 ? normalize(position) : vec3(0.0, 0.0, -1.0);
}
float readPixelLength(float viewDepth) {
	return (projectionDepth.z * viewDepth + projectionDepth.w) * pixelScale;
}
ivec2 readSourcePixel(ivec2 cell) {
	return min(ivec2(floor(vec2(cell) * sourceScale + 0.5)), ivec2(sourceSize) - 1);
}
`;

// 광선의 공용 셈. (광선 걷기와 되찾기가 같이 쓴다)
// - 광선은 클립 공간의 여섯 면 가운데 가까운 면과 화면의 네 변에서 먼저 자른다. 클립 공간의 선분은 곧아서 나누기 없이 자르고, 0 ~ 1 로 나눈 값을 화면 끝과 견주지 않아 GPU 의 나눗셈 오차가 끼지 않는다.
// - 넘은 자리는 두 화소의 깊이 차로 한 화소 안까지 나눈다. 두 화소가 이어진 면이 아니면(윤곽) 넘은 쪽 화소의 가운데를 읽는다. (뒤의 색이 섞이지 않는다)
// - 면을 넘은 깊이가 두께보다 크면 그 뒤로 지나간 것이라 맞지 않은 것으로 보고 계속 간다. 한 화소 안에서 광선과 그 면이 움직이는 깊이만큼은 봐주고, 그것을 넘으면 두께 끝까지 옅어진다. (둥근 물체의 가려진 밑에 닿는 광선이 톱니를 내지 않는다) 면의 뒤쪽에 맞은 것도 화면에 없는 면이라 버린다.
// - 거칠기는 비친 그림을 흐린다. 맞은 거리 x 거칠기 제곱을 반지름으로 보고 그 넓이의 밉을 읽는다. (닿은 곳은 또렷하고 멀수록 흐리다, 반사 로브의 폭으로 본 어림이다)
// - 맞은 자리의 색은 이웃 화소와 이어 읽고, 멀티샘플을 푼 씬의 윤곽 화소에는 두 면의 색이 섞여 있다. 그래서 광선이 맞은 면의 첫 화소면(앞 화소의 선 번호가 다르면) 한 화소 안쪽의 색을 읽는다. (물체가 바닥에 닿는 선에서 바닥의 색이 도로 비치지 않는다)
const SCREEN_REFLECTION_RAY_CHUNK = `
uniform highp sampler2D sceneTexture;
uniform highp sampler2D blurTexture;
uniform vec4 sceneRect;
uniform mat4 projectionMatrix;
uniform float thickness;
uniform float maximumDistance;
uniform float edgeScale;
uniform float blurScale;
struct Ray {
	vec3 position;
	vec3 direction;
	vec2 startPixel;
	vec2 pixelDelta;
	vec2 inverseW;
	vec2 depthOverW;
	float range;
	float pixelCount;
};
float clipRange(float range, float start, float delta) {
	return delta < 0.0 ? min(range, max(start, 0.0) / -delta) : range;
}
float readSceneDepth(float depth) {
	float clipDepth = depth * 2.0 - 1.0;
	return (projectionDepth.y - clipDepth * projectionDepth.w) / (clipDepth * projectionDepth.z - projectionDepth.x);
}
float readRayDepth(Ray ray, float offset) {
	float ratio = offset / ray.pixelCount;
	return mix(ray.depthOverW.x, ray.depthOverW.y, ratio) / mix(ray.inverseW.x, ray.inverseW.y, ratio);
}
float readRayRatio(Ray ray, float offset) {
	float ratio = offset / ray.pixelCount;
	return ratio * ray.inverseW.y / mix(ray.inverseW.x, ray.inverseW.y, ratio);
}
ivec2 readRayPixel(Ray ray, float offset) {
	return clamp(ivec2(floor(ray.startPixel + ray.pixelDelta * (offset / ray.pixelCount))), ivec2(0), ivec2(sourceSize) - 1);
}
float readGap(Ray ray, float offset) {
	float depth = texelFetch(depthTexture, readRayPixel(ray, offset), 0).r;
	float rayDepth = readRayDepth(ray, offset);
	return depth < 1.0 ? readSceneDepth(depth) - rayDepth - readPixelLength(rayDepth) * 0.05 : -1.0e9;
}
bool createRay(ivec2 pixel, float depth, vec4 line, out Ray ray) {
	vec3 position = readViewPosition(pixel, depth);
	vec3 normal = readViewNormal(line.rg);
	vec3 direction = reflect(readViewDirection(position), normal);
	if (dot(direction, normal) <= 0.0) {
		return false;
	}
	vec4 startClip = projectionMatrix * vec4(position, 1.0);
	vec4 rangeClip = projectionMatrix * vec4(direction * maximumDistance, 0.0);
	float range = clipRange(1.0, startClip.w + startClip.z, rangeClip.w + rangeClip.z);
	range = clipRange(range, startClip.w + startClip.x, rangeClip.w + rangeClip.x);
	range = clipRange(range, startClip.w - startClip.x, rangeClip.w - rangeClip.x);
	range = clipRange(range, startClip.w + startClip.y, rangeClip.w + rangeClip.y);
	range = clipRange(range, startClip.w - startClip.y, rangeClip.w - rangeClip.y);
	vec4 endClip = startClip + rangeClip * range;
	if (endClip.w <= 0.0) {
		return false;
	}
	ray.position = position;
	ray.direction = direction;
	ray.range = range;
	ray.startPixel = vec2(pixel) + 0.5;
	ray.inverseW = 1.0 / vec2(startClip.w, endClip.w);
	ray.pixelDelta = (endClip.xy * ray.inverseW.y * 0.5 + 0.5) * sourceSize - ray.startPixel;
	ray.depthOverW = vec2(position.z, position.z + direction.z * maximumDistance * range) * ray.inverseW;
	ray.pixelCount = max(abs(ray.pixelDelta.x), abs(ray.pixelDelta.y));
	return floor(ray.pixelCount) >= 1.0;
}
bool readHit(Ray ray, float lower, float upper, float upperGap, out float hitOffset, out float confidence) {
	vec3 upperPosition = ray.position + ray.direction * (maximumDistance * ray.range * readRayRatio(ray, upper));
	vec3 upperNormal = readViewNormal(texelFetch(lineTexture, readRayPixel(ray, upper), 0).rg);
	float facing = max(abs(dot(upperNormal, readViewDirection(upperPosition))), 0.2);
	float planeStep = readPixelLength(upperPosition.z) * sqrt(max(1.0 - facing * facing, 0.0)) / facing;
	float rayStep = abs(upperPosition.z - readRayDepth(ray, lower));
	float lowerGap = min(readGap(ray, lower), 0.0);
	float gapStep = upperGap - lowerGap;
	bool isContinuous = gapStep <= 2.0 * (rayStep + planeStep);
	float excess = isContinuous ? 0.0 : upperGap - rayStep;
	hitOffset = isContinuous ? lower + (upper - lower) * clamp(-lowerGap / gapStep, 0.0, 1.0) : upper;
	confidence = excess > 0.0 ? 1.0 - smoothstep(0.0, 1.0, excess / thickness) : 1.0;
	return excess < max(thickness, 0.00001) && dot(upperNormal, ray.direction) < 0.05;
}
int readRayLineId(Ray ray, float offset) {
	return readLineId(texelFetch(lineTexture, readRayPixel(ray, offset), 0));
}
vec4 readHitColor(Ray ray, float roughness, float hitOffset, float hitConfidence) {
	float hitDistance = maximumDistance * ray.range * readRayRatio(ray, hitOffset);
	vec2 hitCoordinate = (ray.startPixel + ray.pixelDelta * (hitOffset / ray.pixelCount)) / sourceSize;
	float confidence = hitConfidence;
	confidence *= 1.0 - smoothstep(0.5, 1.0, hitDistance / maximumDistance);
	if (edgeScale > 0.0) {
		vec2 edge = smoothstep(vec2(0.0), vec2(1.0), min(hitCoordinate, 1.0 - hitCoordinate) * edgeScale);
		confidence *= edge.x * edge.y;
	}
	float upper = ceil(hitOffset);
	int upperId = readRayLineId(ray, upper);
	float colorOffset = hitOffset;
	if (readRayLineId(ray, upper - 1.0) != upperId) {
		colorOffset = readRayLineId(ray, upper + 1.0) == upperId ? upper + 1.0 : upper;
	}
	else if (readRayLineId(ray, upper - 2.0) != upperId) {
		colorOffset = upper;
	}
	hitCoordinate = (ray.startPixel + ray.pixelDelta * (min(colorOffset, ray.pixelCount) / ray.pixelCount)) / sourceSize;
	vec2 sampleCoordinate = clamp(hitCoordinate, 0.5 / sourceSize, 1.0 - 0.5 / sourceSize);
	vec3 color = textureLod(sceneTexture, sceneRect.xy + sampleCoordinate * sceneRect.zw, 0.0).rgb;
	if (blurScale > 0.0) {
		float footprint = 2.0 * hitDistance * roughness * roughness * blurScale / readPixelLength(readRayDepth(ray, hitOffset));
		float level = log2(max(footprint, 1.0));
		if (level > 0.0) {
			color = mix(color, textureLod(blurTexture, sampleCoordinate, max(level - 1.0, 0.0)).rgb, min(level, 1.0));
		}
	}
	return vec4(color * confidence, confidence);
}
`;

// 광선 걷기 패스. (판의 칸마다 광선 하나, 온 해상도면 미리 곱한 색과 맞은 몫을, 줄인 판이면 맞은 화소의 자리만 낸다)
// - 걸음은 화소의 정수배다. (긴 축의 자리가 늘 화소 가운데라 바닥에서 떠난 광선이 자기 바닥에 다시 맞지 않는다) 광선이 걸음 수보다 길면 보폭을 늘려 끝까지 가고, 면을 넘은 걸음 안을 반씩 나눠 한 화소까지 좁힌다.
const SCREEN_REFLECTION_TRACE_BODY_CHUNK = `
uniform int maximumSteps;
#ifdef REFLECTION_HIT_PIXEL
out uvec4 fragmentHit;
#else
out vec4 fragmentColor;
#endif
void main() {
#ifdef REFLECTION_HIT_PIXEL
	fragmentHit = uvec4(0u);
#else
	fragmentColor = vec4(0.0);
#endif
	ivec2 pixel = readSourcePixel(ivec2(gl_FragCoord.xy));
	float depth = texelFetch(depthTexture, pixel, 0).r;
	if (depth >= 1.0) {
		return;
	}
	vec4 line = texelFetch(lineTexture, pixel, 0);
	Reflector reflector = readReflector(readLineId(line));
	if (!isReflecting(reflector)) {
#ifdef REFLECTION_HIT_PIXEL
		fragmentHit = uvec4(0u, 1u, 0u, 0u);
#endif
		return;
	}
	Ray ray;
	if (!createRay(pixel, depth, line, ray)) {
		return;
	}
	float lastOffset = floor(ray.pixelCount);
	float stride = max(1.0, ceil(ray.pixelCount / float(maximumSteps)));
	float offset = 0.0;
	float hitOffset = -1.0;
	float confidence = 0.0;
	bool isBehind = false;
	for (int stepIndex = 0; stepIndex < maximumSteps && offset < lastOffset; ++stepIndex) {
		float nextOffset = min(offset + stride, lastOffset);
		float gap = readGap(ray, nextOffset);
		if (gap > 0.0 && !isBehind) {
			float lower = offset;
			float upper = nextOffset;
			float upperGap = gap;
			for (int splitIndex = 0; splitIndex < 12 && upper - lower > 1.0; ++splitIndex) {
				float middle = floor((lower + upper) * 0.5);
				float middleGap = readGap(ray, middle);
				if (middleGap > 0.0) {
					upper = middle;
					upperGap = middleGap;
				}
				else {
					lower = middle;
				}
			}
			float foundOffset;
			float foundConfidence;
			if (readHit(ray, lower, upper, upperGap, foundOffset, foundConfidence)) {
				hitOffset = foundOffset;
				confidence = foundConfidence;
				break;
			}
		}
		isBehind = gap > 0.0;
		offset = nextOffset;
	}
	if (hitOffset < 0.0) {
		return;
	}
#ifdef REFLECTION_HIT_PIXEL
	fragmentHit = uvec4(uvec2(readRayPixel(ray, ceil(hitOffset))) + 1u, 0u, 0u);
#else
	fragmentColor = readHitColor(ray, reflector.roughness, hitOffset, confidence);
#endif
}
`;
const SCREEN_REFLECTION_TRACE_FRAGMENT_SHADER = SCREEN_REFLECTION_COMMON_CHUNK + SCREEN_REFLECTION_RAY_CHUNK + SCREEN_REFLECTION_TRACE_BODY_CHUNK;
const SCREEN_REFLECTION_HIT_FRAGMENT_SHADER = SCREEN_REFLECTION_TRACE_FRAGMENT_SHADER.replace("#version 300 es\n", "#version 300 es\n#define REFLECTION_HIT_PIXEL\n");

// 되찾기 패스. (줄인 판이 찾은 맞은 화소로 온 해상도의 화소마다 제 광선이 맞은 자리를 다시 찾아 색을 읽는다)
// - 광선은 줄인 판에서 걷고 색은 온 해상도에서 읽는 꼴이다. 유니티 HDRP 의 화면 공간 반사도 맞은 자리의 판(_SsrHitPointTexture)을 따로 두고 다음 패스가 색을 읽는다.
//   (https://github.com/Unity-Technologies/Graphics/blob/master/Packages/com.unity.render-pipelines.high-definition/Runtime/Lighting/ScreenSpaceLighting/ScreenSpaceReflections.compute)
//   반 해상도로 걷고 온 해상도 화소가 둘레 칸의 맞은 자리를 다시 쓰는 것은 EA SEED 2018 "DD18 - SEED - Raytracing in Hybrid Real-Time Rendering" 의 "For every full-res pixel, use 16 half-res ray hits" 와 같은 생각이다.
//   (https://media.contentapi.ea.com/content/dam/ea/seed/presentations/dd18-seed-raytracing-in-hybrid-real-time-rendering.pdf)
// - 둘레 네 칸이 맞은 화소의 면(깊이와 노멀)을 평면으로 보고 이 화소의 광선과 만나는 자리를 셈한 뒤, 그 앞뒤 몇 화소의 깊이로 광선이 정말 면을 넘는지 본다. 넘지 않으면 그 칸의 것은 버린다.
//   그래서 비친 윤곽이 칸이 아니라 화소마다 갈린다. 네 칸이 서로 먼 자리에 맞았으면 (비친 물체의 윤곽) 저마다 보고 가까운 것을 쓴다.
// - 맞은 칸이 하나도 없는데 둘레에 반사하지 않는 칸이 있으면 닿은 물체 바로 옆의 화소다. (그 물체에 맞을 광선의 칸이 물체 위에 놓였다) 그 화소는 제 광선의 처음 몇 화소를 본다.
const SCREEN_REFLECTION_RESOLVE_FRAGMENT_SHADER = SCREEN_REFLECTION_COMMON_CHUNK + SCREEN_REFLECTION_RAY_CHUNK + `
uniform highp usampler2D hitTexture;
uniform vec2 cellCount;
out vec4 fragmentColor;
float readPlaneOffset(Ray ray, ivec2 hitPixel) {
	vec3 hitPosition = readViewPosition(hitPixel, texelFetch(depthTexture, hitPixel, 0).r);
	vec3 hitNormal = readViewNormal(texelFetch(lineTexture, hitPixel, 0).rg);
	vec3 between = hitPosition - ray.position;
	float facing = dot(hitNormal, ray.direction);
	float hitDistance = facing < -0.05 ? dot(hitNormal, between) / facing : dot(between, ray.direction);
	float ratio = clamp(hitDistance / (maximumDistance * ray.range), 0.0, 1.0);
	return ratio * ray.inverseW.x / mix(ray.inverseW.y, ray.inverseW.x, ratio) * ray.pixelCount;
}
bool findHit(Ray ray, float planeOffset, out float hitOffset, out float confidence) {
	float lastOffset = floor(ray.pixelCount);
	float lower = clamp(floor(planeOffset) - 1.0, 0.0, lastOffset - 1.0);
	float upper = min(lower + 3.0, lastOffset);
	float upperGap = readGap(ray, upper);
	float reach = 2.0;
	for (int index = 0; index < 3 && upperGap <= 0.0 && upper < lastOffset; ++index) {
		lower = upper;
		upper = min(upper + reach, lastOffset);
		upperGap = readGap(ray, upper);
		reach *= 2.0;
	}
	if (upperGap <= 0.0) {
		return false;
	}
	for (int index = 0; index < 3 && lower > 0.0; ++index) {
		float lowerGap = readGap(ray, lower);
		if (lowerGap <= 0.0) {
			break;
		}
		upper = lower;
		upperGap = lowerGap;
		lower = max(lower - reach, 0.0);
		reach *= 2.0;
	}
	for (int splitIndex = 0; splitIndex < 5 && upper - lower > 1.0; ++splitIndex) {
		float middle = floor((lower + upper) * 0.5);
		float middleGap = readGap(ray, middle);
		if (middleGap > 0.0) {
			upper = middle;
			upperGap = middleGap;
		}
		else {
			lower = middle;
		}
	}
	return readHit(ray, lower, upper, upperGap, hitOffset, confidence);
}
void main() {
	fragmentColor = vec4(0.0);
	ivec2 pixel = ivec2(gl_FragCoord.xy);
	ivec2 baseCell = ivec2(floor(vec2(pixel) / sourceScale));
	ivec2 hitPixels[4];
	int hitCount = 0;
	bool isBorder = false;
	for (int index = 0; index < 4; ++index) {
		uvec2 hit = texelFetch(hitTexture, clamp(baseCell + ivec2(index & 1, index >> 1), ivec2(0), ivec2(cellCount) - 1), 0).rg;
		if (hit.x > 0u) {
			hitPixels[hitCount] = ivec2(hit) - 1;
			hitCount += 1;
		}
		else if (hit.y > 0u) {
			isBorder = true;
		}
	}
	if (hitCount == 0 && !isBorder) {
		return;
	}
	float depth = texelFetch(depthTexture, pixel, 0).r;
	vec4 line = texelFetch(lineTexture, pixel, 0);
	Reflector reflector = readReflector(readLineId(line));
	Ray ray;
	if (depth >= 1.0 || !isReflecting(reflector) || !createRay(pixel, depth, line, ray)) {
		return;
	}
	float hitOffset = -1.0;
	float confidence = 0.0;
	ivec2 foundPixel = ivec2(-1000);
	if (hitCount == 0 && !findHit(ray, 0.0, hitOffset, confidence)) {
		return;
	}
	for (int index = 0; index < hitCount; ++index) {
		ivec2 between = abs(hitPixels[index] - foundPixel);
		if (max(between.x, between.y) <= 8) {
			continue;
		}
		float foundOffset;
		float foundConfidence;
		if (findHit(ray, readPlaneOffset(ray, hitPixels[index]), foundOffset, foundConfidence)) {
			foundPixel = hitPixels[index];
			if (hitOffset < 0.0 || foundOffset < hitOffset) {
				hitOffset = foundOffset;
				confidence = foundConfidence;
			}
		}
	}
	if (hitOffset >= 0.0) {
		fragmentColor = readHitColor(ray, reflector.roughness, hitOffset, confidence);
	}
}
`;

// 섞기 패스. (한 프로그램을 blendStep 으로 세 번까지 그린다, 저마다 제 길의 화소만 칠한다)
// - 0 은 덮기다. (색 = 비친 색 x 반사율, 알파 = 덮는 몫, 섞기 ONE, ONE_MINUS_SRC_ALPHA)
// - 1 과 2 는 바꾸기다. 1 은 알파만 칠해 몸이 적은 남길 몫 a 를 맞은 몫 c 로 (1 - c) + a x c 로 바꾸고(섞기 ONE, ONE_MINUS_SRC_ALPHA), 2 는 씬에 그 알파를 곱하며 비친 색을 더하고 알파를 1 로 돌린다. (섞기 ONE, DST_ALPHA)
//   맞지 않은 화소도 그려 알파를 돌린다. 표본마다 섞이니 멀티샘플 가장자리도 맞는다.
// - 세기와 프레넬은 화소마다 선의 판에서 다시 읽는다.
// - 깊이는 한 화소 안에서 그 면이 움직이는 만큼 앞으로 당겨 쓰고 깊이 시험(LEQUAL)을 켠다. 선의 판에 없는 것이 앞에 있으면 그 위에 덮이지 않는다.
// - 멀티샘플 윤곽: 선의 판은 화소마다 값이 하나라, 가운데를 반사하지 않는 것이 덮은 화소의 나머지 표본(바닥 같은 반사하는 면)에는 반사가 걸리지 않고 원래 하늘 반사가 남는다. (물체가 바닥에 닿는 선에 밝은 한 화소 줄로 보인다)
//   그런 화소는 0 에서 이웃한 반사하는 화소의 것을 그 면이 덮은 몫만큼 섞는다. 몫은 푼 씬의 이 화소 색(과 알파)이 두 면의 색 사이 어디인지로 잰다. (가운데를 덮은 면이 적어도 사분의 일은 덮은 것으로 본다) 이웃이 여럿이면 두 면의 색이 가장 다른 쪽을 고른다. (윤곽을 가로지르는 쪽이다) 표본을 하나씩 고르는 길은 WebGL2 에 없어 화소의 평균이 맞게 모든 표본에 같이 섞는다.
//   반대로 가운데가 반사하는 면인 화소의 나머지 표본에 닿은 물체가 있으면(깊이가 이어져 깊이 시험이 가르지 못한다) 바꾸기의 더하는 색을 그 면이 덮은 몫으로 줄인다. (0 ~ 1 로 자르는 판이면 닿은 물체의 표본이 잘리는 만큼 덜 줄인다)
const SCREEN_REFLECTION_BLEND_FRAGMENT_SHADER = SCREEN_REFLECTION_COMMON_CHUNK + `
in vec2 fragmentTextureCoordinate;
uniform highp sampler2D reflectionTexture;
uniform highp sampler2D sceneTexture;
uniform vec4 sceneRect;
uniform float quantizeSteps;
uniform int blendStep;
uniform bool isMultisampled;
uniform bool isAlphaOutput;
uniform bool isColorClamped;
out vec4 fragmentColor;
struct Reflection {
	vec3 color;
	float alpha;
	float nearDepth;
};
float readNearDepth(vec3 position, float facing) {
	float slopeFacing = max(facing, 0.05);
	float nearDepth = position.z + readPixelLength(position.z) * (1.0 + sqrt(max(1.0 - slopeFacing * slopeFacing, 0.0)) / slopeFacing);
	float nearW = projectionDepth.z * nearDepth + projectionDepth.w;
	return nearW > 0.0 ? clamp((projectionDepth.x * nearDepth + projectionDepth.y) / nearW * 0.5 + 0.5, 0.0, 1.0) : 0.0;
}
Reflection readReflection(ivec2 pixel, float depth, vec4 line, Reflector reflector) {
	vec4 traced = texelFetch(reflectionTexture, pixel, 0);
	vec3 color = traced.rgb / max(traced.a, 0.00001);
	float confidence = traced.a;
	if (quantizeSteps > 0.0) {
		float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
		color *= floor(luminance * quantizeSteps + 0.5) / quantizeSteps / max(luminance, 0.00001);
	}
	vec3 position = readViewPosition(pixel, depth);
	float facing = clamp(-dot(readViewDirection(position), readViewNormal(line.rg)), 0.0, 1.0);
	float fresnel = pow(1.0 - facing, 5.0);
	vec3 reflectance = mix(reflector.reflectance, vec3(reflector.grazing), fresnel);
	float coverage = reflector.isExchanged ? reflector.coverage : mix(reflector.coverage, max(reflector.grazing, reflector.coverage), fresnel);
	return Reflection(color * reflectance * confidence, coverage * confidence, readNearDepth(position, facing));
}
vec4 readScene(ivec2 side) {
	return textureLod(sceneTexture, sceneRect.xy + clamp(fragmentTextureCoordinate + vec2(side) / sourceSize, 0.5 / sourceSize, 1.0 - 0.5 / sourceSize) * sceneRect.zw, 0.0);
}
int readPixelLineId(ivec2 pixel) {
	return readLineId(texelFetch(lineTexture, clamp(pixel, ivec2(0), ivec2(sourceSize) - 1), 0));
}
vec4 readColorWeight(vec4 color, vec4 other) {
	vec3 largest = max(max(color.rgb, other.rgb), vec3(0.0001));
	return vec4(vec3(1.0 / max(max(largest.r, largest.g), largest.b)), 2.0);
}
float readSurfaceShare(vec4 mixedColor, vec4 surfaceColor, vec4 otherColor) {
	vec4 weight = readColorWeight(surfaceColor, otherColor);
	vec4 difference = (surfaceColor - otherColor) * weight;
	float lengthSquared = dot(difference, difference);
	return lengthSquared > 0.0001 ? clamp(dot((mixedColor - otherColor) * weight, difference) / lengthSquared, 0.0, 1.0) : 0.0;
}
float readContrast(vec4 surfaceColor, vec4 otherColor) {
	vec4 difference = (surfaceColor - otherColor) * readColorWeight(surfaceColor, otherColor);
	return dot(difference, difference);
}
vec4 readOtherColor(ivec2 pixel, ivec2 side, int id, vec4 surfaceColor) {
	vec4 otherColor = readScene(side);
	float largest = -1.0;
	for (int index = -1; index <= 1; ++index) {
		ivec2 step = side * 2 + side.yx * index * 2;
		if (readPixelLineId(pixel + step) == id) {
			vec4 color = readScene(step);
			float contrast = readContrast(surfaceColor, color);
			if (contrast > largest) {
				largest = contrast;
				otherColor = color;
			}
		}
	}
	return otherColor;
}
vec4 shareReflection(Reflection reflection, float lostShare, vec4 mixedColor, vec4 surfaceColor, float share) {
	vec3 lost = surfaceColor.rgb * (reflection.alpha * lostShare * share);
	vec3 lostRatio = lost / max(mixedColor.rgb, vec3(0.00001));
	float alpha = clamp(max(max(lostRatio.r, lostRatio.g), lostRatio.b), 0.0, 1.0);
	return vec4(max(reflection.color * share + mixedColor.rgb * alpha - lost, vec3(0.0)), alpha);
}
ivec2 readSide(int index) {
	return index < 2 ? ivec2(0, index * 2 - 1) : ivec2(index * 2 - 5, 0);
}
void drawEdge(ivec2 pixel, float depth, vec4 line, int id) {
	vec4 mixedColor = readScene(ivec2(0));
	vec4 surfaceColor = vec4(0.0);
	vec4 otherColor = vec4(0.0);
	ivec2 surfacePixel = pixel;
	float largest = 0.0;
	for (int index = 0; index < 4; ++index) {
		ivec2 side = readSide(index);
		int sideId = readPixelLineId(pixel + side);
		if (sideId == id || !isReflecting(readReflector(sideId)) || readPixelLineId(pixel - side) != id) {
			continue;
		}
		vec4 sideColor = readScene(readPixelLineId(pixel + side * 2) == sideId ? side * 2 : side);
		vec4 oppositeColor = readScene(-side);
		float contrast = readContrast(sideColor, oppositeColor);
		if (contrast > largest) {
			largest = contrast;
			surfaceColor = sideColor;
			otherColor = oppositeColor;
			surfacePixel = clamp(pixel + side, ivec2(0), ivec2(sourceSize) - 1);
		}
	}
	if (largest <= 0.0 || texelFetch(reflectionTexture, surfacePixel, 0).a <= 0.0) {
		discard;
	}
	vec4 surfaceLine = texelFetch(lineTexture, surfacePixel, 0);
	Reflector surfaceReflector = readReflector(readLineId(surfaceLine));
	Reflection reflection = readReflection(surfacePixel, texelFetch(depthTexture, surfacePixel, 0).r, surfaceLine, surfaceReflector);
	gl_FragDepth = reflection.nearDepth;
	if (depth < 1.0) {
		vec3 position = readViewPosition(pixel, depth);
		gl_FragDepth = min(reflection.nearDepth, readNearDepth(position, clamp(-dot(readViewDirection(position), readViewNormal(line.rg)), 0.0, 1.0)));
	}
	else if (isAlphaOutput) {
		fragmentColor = vec4(reflection.color, reflection.alpha);
		return;
	}
	float share = min(readSurfaceShare(mixedColor, surfaceColor, otherColor), 0.75);
	fragmentColor = shareReflection(reflection, surfaceReflector.isExchanged ? 1.0 - surfaceColor.a : 1.0, mixedColor, surfaceColor, share);
}
vec4 drawSurface(ivec2 pixel, int id, Reflection reflection) {
	for (int index = 0; index < 4 && isMultisampled && blendStep != 1 && reflection.alpha > 0.0; ++index) {
		ivec2 side = readSide(index);
		ivec2 otherPixel = clamp(pixel + side, ivec2(0), ivec2(sourceSize) - 1);
		int otherId = readPixelLineId(otherPixel);
		if (otherId == id || otherId == 0 || texelFetch(depthTexture, otherPixel, 0).r < reflection.nearDepth || readPixelLineId(pixel - side) != id) {
			continue;
		}
		vec4 mixedColor = readScene(ivec2(0));
		vec4 surfaceColor = readScene(-side);
		vec4 otherColor = readOtherColor(pixel, side, otherId, surfaceColor);
		float share = max(readSurfaceShare(mixedColor, surfaceColor, otherColor), 0.25);
		if (blendStep == 0) {
			return shareReflection(reflection, 1.0, mixedColor, surfaceColor, share);
		}
		vec3 color = reflection.color * share;
		if (isColorClamped) {
			color = max(color, reflection.color - (1.0 - otherColor.rgb) * (1.0 - share) / share);
		}
		return vec4(color, reflection.alpha);
	}
	return vec4(reflection.color, reflection.alpha);
}
void main() {
	ivec2 pixel = clamp(ivec2(fragmentTextureCoordinate * sourceSize), ivec2(0), ivec2(sourceSize) - 1);
	bool isEdgePossible = false;
	if (blendStep == 0 && texelFetch(reflectionTexture, pixel, 0).a <= 0.0) {
		for (int index = 0; index < 4 && isMultisampled; ++index) {
			isEdgePossible = isEdgePossible || texelFetch(reflectionTexture, clamp(pixel + readSide(index), ivec2(0), ivec2(sourceSize) - 1), 0).a > 0.0;
		}
		if (!isEdgePossible) {
			discard;
		}
	}
	float depth = texelFetch(depthTexture, pixel, 0).r;
	vec4 line = texelFetch(lineTexture, pixel, 0);
	int id = readLineId(line);
	Reflector reflector = readReflector(id);
	if (!isReflecting(reflector)) {
		if (!isEdgePossible) {
			discard;
		}
		drawEdge(pixel, depth, line, id);
		return;
	}
	if (isEdgePossible || reflector.isExchanged != (blendStep > 0)) {
		discard;
	}
	Reflection reflection = readReflection(pixel, depth, line, reflector);
	gl_FragDepth = reflection.nearDepth;
	vec4 drawn = drawSurface(pixel, id, reflection);
	fragmentColor = vec4(drawn.rgb, blendStep == 0 ? drawn.a : (blendStep == 1 ? 1.0 - drawn.a : 1.0));
}
`;


// 재질 판을 읽는 갈래의 반사 꼴 읽기. (표의 둘째 텍셀 a 가 0 이면 표 그대로, 0.5 면 거칠기만, 1 이면 반사율과 거칠기를 모두 재질 판에서 읽는다)
// - 재질 판에서 읽는 번호의 표에는 반사율과 두 몫 자리에 보이는 몫(LOD 교차 페이드)만 들어 있다. 셈은 readDrawReflector 와 같다.
const TEXTURED_REFLECTOR_ANCHOR = `	return Reflector(first.rgb, first.a, second.r, second.g, second.b > 0.5);
}
`;
const TEXTURED_REFLECTOR_GLSL = `	Reflector reflector = Reflector(first.rgb, first.a, second.r, second.g, second.b > 0.5);
	if (second.a > 0.25) {
		vec4 material = texelFetch(materialTexture, pixel, 0);
		int packedRoughness = int(material.a * 255.0 + 0.5);
		reflector.roughness = float(packedRoughness & 127) / 127.0;
		if (second.a > 0.75) {
			float fade = clamp(2.0 - 2.0 * reflector.roughness / max(maximumRoughness, 0.0001), 0.0, 1.0);
			reflector.reflectance *= material.rgb * fade;
			reflector.coverage *= fade * (reflector.isExchanged || packedRoughness > 127 ? 1.0 : ${DIELECTRIC_REFLECTANCE});
			reflector.grazing *= fade * max(1.0 - reflector.roughness, max(max(material.r, material.g), material.b));
		}
	}
	return reflector;
}
`;

//==============================================================================
// 재질 판을 읽는 갈래의 셰이더 글 짓기. (반사 꼴을 화소마다 읽게 바꾼다, 바탕 글은 그대로 둔다)
// - 바꾸기 길의 화소가 거칠기 때문에 비추지 않아도 섞기는 그 화소를 그려야 한다. (몸이 알파에 적은 몫을 1 로 돌린다)
//==============================================================================
/**
 * @param { string } source - 바탕 조각 셰이더.
 * @returns { string } 재질 판을 읽는 조각 셰이더.
 */
function composeTexturedShader(source) {
	return source.replace("uniform highp sampler2D reflectorTexture;\n", "uniform highp sampler2D reflectorTexture;\nuniform highp sampler2D materialTexture;\nuniform float maximumRoughness;\n")
		.replace("Reflector readReflector(int id) {", "Reflector readReflector(int id, ivec2 pixel) {")
		.replace(TEXTURED_REFLECTOR_ANCHOR, () => TEXTURED_REFLECTOR_GLSL)
		.replace("readReflector(readLineId(line))", "readReflector(readLineId(line), pixel)")
		.replace("readReflector(sideId)", "readReflector(sideId, clamp(pixel + side, ivec2(0), ivec2(sourceSize) - 1))")
		.replace("readReflector(readLineId(surfaceLine))", "readReflector(readLineId(surfaceLine), surfacePixel)")
		.replace("readReflector(id)", "readReflector(id, pixel)")
		.replace("	if (!isReflecting(reflector)) {\n		if (!isEdgePossible) {", "	if (!isReflecting(reflector) && !reflector.isExchanged) {\n		if (!isEdgePossible) {");
}


//==============================================================================
// 화면 공간 반사 설정 다듬기. (빠진 칸과 수가 아닌 칸은 기본값, 범위 밖은 자른다)
//==============================================================================
/**
 * @param { object | null | undefined } options - setScreenReflection 의 인자.
 * @returns { object } { isEnabled, resolutionScale, maximumSteps, thickness, maximumDistance, quantizeSteps, edgeFade, maximumRoughness } (새 객체)
 */
export function readScreenReflectionSettings(options) {
	const source = options !== null && options !== undefined ? options : {};
	const readNumber = (name, minimum, maximum) => {
		const value = source[name];
		const number = typeof value === "number" && System.Number.isFinite(value) ? value : SCREEN_REFLECTION_DEFAULT_SETTINGS[name];
		return System.Math.max(minimum, System.Math.min(maximum, number));
	};
	return {
		isEnabled: typeof source.isEnabled === "boolean" ? source.isEnabled : SCREEN_REFLECTION_DEFAULT_SETTINGS.isEnabled,
		resolutionScale: readNumber("resolutionScale", SCREEN_REFLECTION_MINIMUM_RESOLUTION_SCALE, SCREEN_REFLECTION_MAXIMUM_RESOLUTION_SCALE),
		maximumSteps: System.Math.floor(readNumber("maximumSteps", SCREEN_REFLECTION_MINIMUM_STEPS, SCREEN_REFLECTION_MAXIMUM_STEPS)),
		thickness: readNumber("thickness", 0, System.Number.MAX_VALUE),
		maximumDistance: readNumber("maximumDistance", 0, System.Number.MAX_VALUE),
		quantizeSteps: System.Math.floor(readNumber("quantizeSteps", 0, SCREEN_REFLECTION_MAXIMUM_QUANTIZE_STEPS)),
		edgeFade: readNumber("edgeFade", 0, 0.5),
		maximumRoughness: readNumber("maximumRoughness", 0, 1),
	};
}

//==============================================================================
// 준 세기로 반사 꼴 짓기. (보는 각과 상관없이 그 몫으로 섞는다)
//==============================================================================
/**
 * @param { number } strength - 세기 0 ~ 1.
 * @param { number } roughness - 거칠기 0 ~ 1. (비친 그림을 흐리는 데만 쓴다)
 * @returns { object } { reflectance [r, g, b], roughness, coverage, grazing, fade, isExchanged, textureMode }
 */
export function createStrengthReflector(strength, roughness) {
	return { reflectance: [strength, strength, strength], roughness: roughness, coverage: strength, grazing: strength, fade: 0, isExchanged: false, textureMode: REFLECTOR_TEXTURE_MODE_NONE };
}

//==============================================================================
// 그리기 하나의 반사 꼴 읽기. (꼴의 screenReflection 을 주었으면 그 세기, 아니면 Lit 재질의 금속과 거칠기, 반사하지 않으면 null)
// - 재질에서 정하는 셈은 Lit 셰이더와 같다. 정면 반사율은 비금속 0.04, 금속은 바탕색이고 비스듬할수록 1 - 거칠기까지 오른다. (슐릭)
//   덮는 몫(coverage)은 비금속이면 그 반사율, 금속이면 1 이다. 금속은 화면 색이 다 비친 빛이라 다 덮고, 비금속은 확산 빛이 남는다. fade 는 바꾸기 길에서 환경 반사를 지울 몫이다. (그리기 줄이 길을 고른다)
// - 거칠기가 maximumRoughness 의 반부터 옅어져 그 값에서 사라진다. (언리얼 화면 공간 반사의 Max Roughness 자리, 기본 0.6)
// - 반사에 드는 텍스처(금속과 거칠기, 글로시니스, 스페큘러, 금속의 바탕색)가 있으면 이 셈을 셰이더가 화소마다 한다. (textureMode, 표에는 1 만 적는다) 거칠기는 텍스처가 재질의 값보다 줄이기만 하니 표의 거칠기는 가장 거친 값이다.
//   세기를 준 그리기는 비친 그림의 흐림만 거칠기 텍스처를 따른다.
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @param { object | null } material - 그리기의 재질. (툰이면 null)
 * @param { number } maximumRoughness - 이 거칠기부터 재질의 반사를 그리지 않는다.
 * @returns { object | null } { reflectance [r, g, b], roughness, coverage, grazing, fade, isExchanged, textureMode } 이나 null.
 */
export function readDrawReflector(options, material, maximumRoughness) {
	const screenReflection = options.screenReflection;
	const isStrengthGiven = typeof screenReflection === "number" && !System.Number.isNaN(screenReflection);
	if (isStrengthGiven && screenReflection <= 0) {
		return null;
	}
	const surface = material !== null && material !== undefined ? material.readLightBakeMaterial() : null;
	const isLit = surface !== null && surface.model === "lit";
	const textures = isLit ? readReflectorTextures(material) : null;
	if (isStrengthGiven) {
		const reflector = createStrengthReflector(System.Math.min(1, screenReflection), isLit ? surface.roughness : 0);
		if (isLit && textures.isRoughnessTextured) {
			reflector.textureMode = REFLECTOR_TEXTURE_MODE_ROUGHNESS;
		}
		return reflector;
	}
	if (!isLit) {
		return null;
	}
	const roughness = System.Math.max(0, System.Math.min(1, surface.roughness));
	const fade = maximumRoughness > 0 ? System.Math.max(0, System.Math.min(1, 2 - 2 * roughness / maximumRoughness)) : 0;
	if (maximumRoughness <= 0 || (fade <= 0 && !textures.isRoughnessTextured)) {
		return null;
	}
	if (textures.isTextured) {
		return { reflectance: [1, 1, 1], roughness: roughness, coverage: 1, grazing: 1, fade: 1, isExchanged: false, textureMode: REFLECTOR_TEXTURE_MODE_ALL };
	}
	const metallic = System.Math.max(0, System.Math.min(1, surface.metallic));
	const reflectance = surface.baseColor.map((value) => (DIELECTRIC_REFLECTANCE + (System.Math.max(0, System.Math.min(1, value)) - DIELECTRIC_REFLECTANCE) * metallic) * fade);
	return { reflectance: reflectance, roughness: roughness, coverage: (DIELECTRIC_REFLECTANCE + (1 - DIELECTRIC_REFLECTANCE) * metallic) * fade, grazing: System.Math.max((1 - roughness) * fade, reflectance[0], reflectance[1], reflectance[2]), fade: fade, isExchanged: false, textureMode: REFLECTOR_TEXTURE_MODE_NONE };
}


//==============================================================================
// 화면 공간 반사 효과. (패스, 선 번호마다의 반사 표, 판, PostProcessStack 이 하나를 쥔다)
//==============================================================================
/**
 * @private
 */
export class ScreenReflectionEffect {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { object | null } */ #passes = null; // { tracePass, hitPass, resolvePass, blendPass } (처음 그릴 때 쓰는 것만 짓는다)
	/** @private @type { object | null } */ #texturedPasses = null; // 재질 판을 읽는 갈래의 같은 패스. (반사에 드는 텍스처가 있는 것을 처음 그릴 때 짓는다)
	/** @private @type { object | null } */ #target = null; // 비친 색의 판. (선의 판과 같은 크기, { texture, framebuffer, width, height, useFloatColor })
	/** @private @type { object | null } */ #hitTarget = null; // 줄인 판이 찾은 맞은 화소의 판. (RG16UI, { texture, framebuffer, width, height, useFloatColor }, 배율이 1 보다 작을 때만 짓는다)
	/** @private @type { object | null } */ #blurTarget = null; // 흐린 씬 판. ({ texture, framebuffer, width, height, useFloatColor }, 거친 것이 있을 때만 짓는다)
	/** @private @type { Uint8Array } */ #table = new System.Uint8Array(REFLECTOR_TABLE_WIDTH * REFLECTOR_TABLE_HEIGHT * 4); // 선 번호마다 여덟 바이트. (반사율 r, g, b, 거칠기, 덮거나 지울 몫, 비스듬한 끝의 반사율, 바꾸기 길이면 255, 재질 판을 읽는 정도 0 이나 128 이나 255)
	/** @private @type { Uint32Array } */ #tableWords; // 같은 표를 네 바이트씩 본 것.
	/** @private @type { Uint32Array | null } */ #uploadedWords = null; // 텍스처에 올린 표.
	/** @private @type { WebGLTexture | null } */ #tableTexture = null; // 표의 텍스처. (RGBA8, 256 x 128)
	/** @private @type { number } */ #dirtyRowStart = REFLECTOR_TABLE_HEIGHT; // 바뀐 줄의 처음. (바뀐 것이 없으면 끝보다 크다)
	/** @private @type { number } */ #dirtyRowEnd = -1; // 바뀐 줄의 끝.
	/** @private @type { number } */ #lineCount = 0; // 반사하는 번호 수.
	/** @private @type { number } */ #roughLineCount = 0; // 그 가운데 흐린 씬 판을 읽는 번호 수.
	/** @private @type { number } */ #exchangedLineCount = 0; // 그 가운데 바꾸기 길의 번호 수.
	/** @private @type { number } */ #texturedLineCount = 0; // 그 가운데 재질 판을 읽는 번호 수.
	/** @private @type { Array<number> } */ #heldValues = []; // 그리기 줄이 덮어쓴 번호와 앞의 값을 셋씩.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 후처리와 같은 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#tableWords = new System.Uint32Array(this.#table.buffer);
	}

	//==============================================================================
	// 선 번호 하나의 반사 꼴 적기. (null 이면 반사하지 않는다)
	//==============================================================================
	/**
	 * @param { number } lineId - 선 번호. (범위 밖이면 하지 않는다)
	 * @param { object | null } reflector - { reflectance, roughness, coverage, grazing, isExchanged, textureMode } 이나 null.
	 */
	setLineReflector(lineId, reflector) {
		if (!System.Number.isInteger(lineId) || lineId < 1 || lineId > SCREEN_OUTLINE_MAXIMUM_LINE_ID) {
			return;
		}
		const readByte = (value) => System.Math.round(System.Math.max(0, System.Math.min(1, value)) * 255);
		const wordIndex = lineId * 2;
		const words = this.#tableWords;
		const firstWord = words[wordIndex];
		const secondWord = words[wordIndex + 1];
		this.countLine(lineId, -1);
		const table = this.#table;
		const byteIndex = wordIndex * 4;
		if (reflector === null) {
			words[wordIndex] = 0;
			words[wordIndex + 1] = 0;
		}
		else {
			table[byteIndex] = readByte(reflector.reflectance[0]);
			table[byteIndex + 1] = readByte(reflector.reflectance[1]);
			table[byteIndex + 2] = readByte(reflector.reflectance[2]);
			table[byteIndex + 3] = readByte(reflector.roughness);
			table[byteIndex + 4] = readByte(reflector.coverage);
			table[byteIndex + 5] = readByte(reflector.grazing);
			table[byteIndex + 6] = reflector.isExchanged ? 255 : 0;
			table[byteIndex + 7] = readByte(reflector.textureMode);
		}
		this.countLine(lineId, 1);
		if (words[wordIndex] !== firstWord || words[wordIndex + 1] !== secondWord) {
			this.markRow(lineId);
		}
	}

	//==============================================================================
	// 그리기 줄이 이번 프레임에만 적기. (앞의 값을 적어 두고 releaseHeldLines 가 되돌린다)
	//==============================================================================
	/**
	 * @param { number } lineId - 선 번호.
	 * @param { object | null } reflector - 반사 꼴이나 null.
	 */
	holdLineReflector(lineId, reflector) {
		if (!System.Number.isInteger(lineId) || lineId < 1 || lineId > SCREEN_OUTLINE_MAXIMUM_LINE_ID) {
			return;
		}
		this.#heldValues.push(lineId, this.#tableWords[lineId * 2], this.#tableWords[lineId * 2 + 1]);
		this.setLineReflector(lineId, reflector);
	}

	//==============================================================================
	// 그리기 줄이 적은 것 되돌리기. (나중에 적은 것부터)
	//==============================================================================
	releaseHeldLines() {
		const heldValues = this.#heldValues;
		const words = this.#tableWords;
		for (let index = heldValues.length - 3; index >= 0; index -= 3) {
			const lineId = heldValues[index];
			this.countLine(lineId, -1);
			words[lineId * 2] = heldValues[index + 1];
			words[lineId * 2 + 1] = heldValues[index + 2];
			this.countLine(lineId, 1);
			this.markRow(lineId);
		}
		heldValues.length = 0;
	}

	//==============================================================================
	// 번호 하나를 센 수에 더하거나 빼기. (반사하는 수와 흐린 씬 판을 읽는 수)
	//==============================================================================
	/**
	 * @param { number } lineId - 선 번호.
	 * @param { number } amount - 1 이나 -1.
	 * @private
	 */
	countLine(lineId, amount) {
		const byteIndex = lineId * 8;
		const table = this.#table;
		if (table[byteIndex + 4] === 0 && table[byteIndex + 5] === 0) {
			return;
		}
		this.#lineCount += amount;
		if (table[byteIndex + 3] > REFLECTOR_SHARP_ROUGHNESS) {
			this.#roughLineCount += amount;
		}
		if (table[byteIndex + 6] !== 0) {
			this.#exchangedLineCount += amount;
		}
		if (table[byteIndex + 7] !== 0) {
			this.#texturedLineCount += amount;
		}
	}

	//==============================================================================
	// 번호가 든 줄을 바뀐 줄로 적기.
	//==============================================================================
	/**
	 * @param { number } lineId - 선 번호.
	 * @private
	 */
	markRow(lineId) {
		const row = System.Math.floor(lineId / REFLECTOR_TABLE_LINE_WIDTH);
		this.#dirtyRowStart = System.Math.min(this.#dirtyRowStart, row);
		this.#dirtyRowEnd = System.Math.max(this.#dirtyRowEnd, row);
	}

	//==============================================================================
	// 선 번호 하나의 세기 읽기. (정면에서 덮는 몫)
	//==============================================================================
	/**
	 * @param { number } lineId - 선 번호.
	 * @returns { number } 0 ~ 1. (8 비트로 담은 값, 범위 밖이면 0)
	 */
	getLineStrength(lineId) {
		return System.Number.isInteger(lineId) && lineId >= 1 && lineId <= SCREEN_OUTLINE_MAXIMUM_LINE_ID ? this.#table[lineId * 8 + 4] / 255 : 0;
	}

	//==============================================================================
	// 모든 번호 비우기.
	//==============================================================================
	clearLines() {
		this.#heldValues.length = 0;
		if (this.#lineCount === 0) {
			return;
		}
		this.#tableWords.fill(0);
		this.#lineCount = 0;
		this.#roughLineCount = 0;
		this.#exchangedLineCount = 0;
		this.#texturedLineCount = 0;
		this.#dirtyRowStart = 0;
		this.#dirtyRowEnd = REFLECTOR_TABLE_HEIGHT - 1;
	}

	//==============================================================================
	// 반사하는 번호 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 수. (0 이면 그리지 않는다)
	 */
	getLineCount() {
		return this.#lineCount;
	}

	//==============================================================================
	// 쓸 패스를 다 지었는지. (미리 짓기가 본다)
	//==============================================================================
	/**
	 * @param { boolean } isReduced - 광선을 줄인 판에서 걷는지. (배율이 1 보다 작음)
	 * @param { boolean } [isTextured] - 재질 판을 읽는 갈래인지. (기본 false)
	 * @returns { boolean } 지었으면 true.
	 */
	isBuilt(isReduced, isTextured = false) {
		const passes = isTextured ? this.#texturedPasses : this.#passes;
		return passes !== null && passes.blendPass !== null && (isReduced ? passes.hitPass !== null && passes.resolvePass !== null : passes.tracePass !== null);
	}

	//==============================================================================
	// 패스 꺼내기. (처음 부를 때 짓는다, 줄인 판에서 걸으면 맞은 화소를 찾는 것과 되찾기, 아니면 색까지 내는 광선 걷기 하나, 섞기는 늘)
	//==============================================================================
	/**
	 * @param { boolean } isReduced - 광선을 줄인 판에서 걷는지.
	 * @param { boolean } [isTextured] - 재질 판을 읽는 갈래인지. (기본 false)
	 * @returns { object } { tracePass, hitPass, resolvePass, blendPass } (쓰지 않는 것은 null 일 수 있다)
	 */
	readPasses(isReduced, isTextured = false) {
		if (this.#passes === null) {
			this.#passes = { tracePass: null, hitPass: null, resolvePass: null, blendPass: null };
		}
		if (isTextured && this.#texturedPasses === null) {
			this.#texturedPasses = { tracePass: null, hitPass: null, resolvePass: null, blendPass: null };
		}
		const passes = isTextured ? this.#texturedPasses : this.#passes;
		const createPass = (source) => new FullscreenPass(this.#webGL2RenderingContext, isTextured ? composeTexturedShader(source) : source);
		if (isReduced && passes.hitPass === null) {
			passes.hitPass = createPass(SCREEN_REFLECTION_HIT_FRAGMENT_SHADER);
		}
		if (isReduced && passes.resolvePass === null) {
			passes.resolvePass = createPass(SCREEN_REFLECTION_RESOLVE_FRAGMENT_SHADER);
		}
		if (!isReduced && passes.tracePass === null) {
			passes.tracePass = createPass(SCREEN_REFLECTION_TRACE_FRAGMENT_SHADER);
		}
		if (passes.blendPass === null) {
			passes.blendPass = createPass(SCREEN_REFLECTION_BLEND_FRAGMENT_SHADER);
		}
		return passes;
	}

	//==============================================================================
	// 판 하나 짓기. (텍스처와 프레임버퍼, 묶음은 부르는 쪽이 되돌린다)
	//==============================================================================
	/**
	 * @param { number } width - 너비.
	 * @param { number } height - 높이.
	 * @param { boolean } useFloatColor - RGBA16F 인지. (아니면 RGBA8)
	 * @param { number } levelCount - 밉 단 수. (1 이면 가장 가까운 텍셀로만 읽는다)
	 * @param { boolean } [isHitPixel=false] - 맞은 화소의 자리를 담는 RG16UI 판인지. (useFloatColor 는 보지 않는다)
	 * @returns { object | null } { texture, framebuffer, width, height, useFloatColor } (짓지 못했으면 null)
	 * @private
	 */
	createTarget(width, height, useFloatColor, levelCount, isHitPixel = false) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const texture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
		if (isHitPixel) {
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RG16UI, width, height, 0, webGL2RenderingContext.RG_INTEGER, webGL2RenderingContext.UNSIGNED_SHORT, null);
		}
		else {
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, useFloatColor ? webGL2RenderingContext.RGBA16F : webGL2RenderingContext.RGBA8, width, height, 0, webGL2RenderingContext.RGBA, useFloatColor ? webGL2RenderingContext.HALF_FLOAT : webGL2RenderingContext.UNSIGNED_BYTE, null);
		}
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAX_LEVEL, levelCount - 1);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, levelCount > 1 ? webGL2RenderingContext.LINEAR_MIPMAP_LINEAR : webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, levelCount > 1 ? webGL2RenderingContext.LINEAR : webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		const framebuffer = webGL2RenderingContext.createFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, texture, 0);
		const target = { texture: texture, framebuffer: framebuffer, width: width, height: height, useFloatColor: useFloatColor };
		if (webGL2RenderingContext.checkFramebufferStatus(webGL2RenderingContext.FRAMEBUFFER) !== webGL2RenderingContext.FRAMEBUFFER_COMPLETE) {
			this.deleteTarget(target);
			return null;
		}
		return target;
	}

	//==============================================================================
	// 판 하나 지우기.
	//==============================================================================
	/**
	 * @param { object | null } target - createTarget 의 결과.
	 * @private
	 */
	deleteTarget(target) {
		if (target !== null) {
			this.#webGL2RenderingContext.deleteTexture(target.texture);
			this.#webGL2RenderingContext.deleteFramebuffer(target.framebuffer);
		}
	}

	//==============================================================================
	// 있던 판이 그대로 쓸 것인지. (크기와 색 꼴이 같을 때)
	//==============================================================================
	/**
	 * @param { object | null } target - 있던 판.
	 * @param { number } width - 너비.
	 * @param { number } height - 높이.
	 * @param { boolean } useFloatColor - RGBA16F 인지.
	 * @returns { boolean } 그대로 쓰면 true.
	 * @private
	 */
	isTargetReusable(target, width, height, useFloatColor) {
		return target !== null && target.width === width && target.height === height && target.useFloatColor === useFloatColor;
	}

	//==============================================================================
	// 바뀐 줄을 표의 텍스처에 올리기. (유닛 2 에 묶은 채로 둔다, 그리기 줄이 프레임마다 적고 되돌려도 올린 것과 같은 줄은 올리지 않는다)
	//==============================================================================
	/**
	 * @private
	 */
	uploadTable() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE2);
		const isCreated = this.#tableTexture === null;
		if (isCreated) {
			this.#tableTexture = webGL2RenderingContext.createTexture();
			this.#uploadedWords = new System.Uint32Array(this.#tableWords.length);
		}
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, this.#tableTexture);
		const words = this.#tableWords;
		const uploadedWords = this.#uploadedWords;
		const isRowChanged = (row) => {
			for (let index = row * REFLECTOR_TABLE_WIDTH; index < (row + 1) * REFLECTOR_TABLE_WIDTH; ++index) {
				if (words[index] !== uploadedWords[index]) {
					return true;
				}
			}
			return false;
		};
		let rowStart = isCreated ? 0 : this.#dirtyRowStart;
		let rowEnd = isCreated ? REFLECTOR_TABLE_HEIGHT - 1 : this.#dirtyRowEnd;
		this.#dirtyRowStart = REFLECTOR_TABLE_HEIGHT;
		this.#dirtyRowEnd = -1;
		while (!isCreated && rowStart <= rowEnd && !isRowChanged(rowStart)) {
			rowStart += 1;
		}
		while (!isCreated && rowEnd >= rowStart && !isRowChanged(rowEnd)) {
			rowEnd -= 1;
		}
		if (rowStart > rowEnd) {
			return;
		}
		uploadedWords.set(words.subarray(rowStart * REFLECTOR_TABLE_WIDTH, (rowEnd + 1) * REFLECTOR_TABLE_WIDTH), rowStart * REFLECTOR_TABLE_WIDTH);
		const isFlipped = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL);
		const isPremultiplied = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
		const unpackAlignment = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_ALIGNMENT);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_ALIGNMENT, 4);
		if (isCreated) {
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA8, REFLECTOR_TABLE_WIDTH, REFLECTOR_TABLE_HEIGHT, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, this.#table);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		}
		else {
			const rowByteCount = REFLECTOR_TABLE_WIDTH * 4;
			webGL2RenderingContext.texSubImage2D(webGL2RenderingContext.TEXTURE_2D, 0, 0, rowStart, REFLECTOR_TABLE_WIDTH, rowEnd - rowStart + 1, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, this.#table.subarray(rowStart * rowByteCount, (rowEnd + 1) * rowByteCount));
		}
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isPremultiplied);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_ALIGNMENT, unpackAlignment);
	}

	//==============================================================================
	// 그리기. (씬 판을 풀고, 거친 것이 있으면 흐린 씬 판을 짓고, 광선을 걷고, 지금 묶인 씬 판에 섞는다)
	// - 프레임버퍼, 뷰포트, 프로그램, 버텍스 어레이, 고른 유닛, 섞기, 깊이, 면 버리기, 가위 상태는 부르기 전으로 돌린다. 유닛 0 ~ 6 의 2D 텍스처 묶음은 푼다.
	//==============================================================================
	/**
	 * @param { object } lineTarget - ScreenOutline.getLineTarget() 의 결과.
	 * @param { Matrix4 } viewMatrix - 선의 판을 그린 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 선의 판을 그린 투영 행렬.
	 * @param { RenderTarget } sceneRenderTarget - 씬 판.
	 * @param { object } settings - readScreenReflectionSettings 의 결과.
	 * @param { boolean } isAlphaOutputEnabled - 장면의 알파를 나르는지.
	 * @returns { boolean } 그렸으면 true.
	 */
	draw(lineTarget, viewMatrix, projectionMatrix, sceneRenderTarget, settings, isAlphaOutputEnabled) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const useFloatColor = sceneRenderTarget.getUseFloatColor();
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		const viewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
		const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
		const previousVertexArray = webGL2RenderingContext.getParameter(webGL2RenderingContext.VERTEX_ARRAY_BINDING);
		const previousActiveTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE);
		const previousDepthMask = webGL2RenderingContext.getParameter(webGL2RenderingContext.DEPTH_WRITEMASK);
		const previousDepthFunction = webGL2RenderingContext.getParameter(webGL2RenderingContext.DEPTH_FUNC);
		const previousBlendFunction = [webGL2RenderingContext.BLEND_SRC_RGB, webGL2RenderingContext.BLEND_DST_RGB, webGL2RenderingContext.BLEND_SRC_ALPHA, webGL2RenderingContext.BLEND_DST_ALPHA].map((name) => webGL2RenderingContext.getParameter(name));
		const capabilityList = [webGL2RenderingContext.DEPTH_TEST, webGL2RenderingContext.BLEND, webGL2RenderingContext.CULL_FACE, webGL2RenderingContext.SCISSOR_TEST].map((capability) => [capability, webGL2RenderingContext.isEnabled(capability)]);
		const setCapability = (capability, isEnabled) => {
			if (isEnabled) {
				webGL2RenderingContext.enable(capability);
			}
			else {
				webGL2RenderingContext.disable(capability);
			}
		};
		for (const [capability] of capabilityList) {
			webGL2RenderingContext.disable(capability);
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);

		// 1. 판. (비친 색은 선의 판 크기, 맞은 화소는 선의 판 x 해상도 배율, 짓지 못하면 그리지 않는다)
		const width = lineTarget.width;
		const height = lineTarget.height;
		const cellWidth = System.Math.max(1, System.Math.ceil(width * settings.resolutionScale));
		const cellHeight = System.Math.max(1, System.Math.ceil(height * settings.resolutionScale));
		const isReduced = cellWidth !== width || cellHeight !== height;
		if (!this.isTargetReusable(this.#target, width, height, useFloatColor)) {
			this.deleteTarget(this.#target);
			this.#target = this.createTarget(width, height, useFloatColor, 1);
		}
		if (isReduced && !this.isTargetReusable(this.#hitTarget, cellWidth, cellHeight, false)) {
			this.deleteTarget(this.#hitTarget);
			this.#hitTarget = this.createTarget(cellWidth, cellHeight, false, 1, true);
		}
		const target = this.#target;
		const hitTarget = this.#hitTarget;
		const isDrawn = target !== null && (!isReduced || hitTarget !== null);
		if (isDrawn) {
			// 2. 지금까지 그린 씬. (멀티샘플이면 푼다, 이어 그리니 멀티샘플 판을 버리지 않는다)
			sceneRenderTarget.resolve(true);
			const isMultisampled = sceneRenderTarget.getSampleCount() > 1;
			const blurTarget = this.#roughLineCount > 0 ? this.drawBlur(sceneRenderTarget, viewport, useFloatColor) : null;

			// 3. 광선 걷기. (줄인 판이면 맞은 화소만 찾고, 온 해상도의 되찾기가 색을 읽는다)
			// 재질 판을 읽는 번호가 있으면 그 갈래의 패스를 쓴다.
			const isTextured = this.#texturedLineCount > 0 && lineTarget.isMaterialDrawn === true;
			const passes = this.readPasses(isReduced, isTextured);
			this.uploadTable();
			const viewElements = viewMatrix.getElements();
			const projectionElements = projectionMatrix.getElements();
			const inverseProjectionElements = Matrix4.createInverse(projectionMatrix).getElements();
			const sceneTexture = sceneRenderTarget.getColorTexture(0);
			const sceneWidth = sceneRenderTarget.getWidth();
			const sceneHeight = sceneRenderTarget.getHeight();
			const bindCommon = (pass, textureList) => {
				pass.useProgram();
				const allTextureList = [["lineTexture", lineTarget.lineTexture], ["depthTexture", lineTarget.depthTexture], ["reflectorTexture", this.#tableTexture], ...textureList];
				if (isTextured) {
					allTextureList.push(["materialTexture", lineTarget.materialTexture]);
					webGL2RenderingContext.uniform1f(pass.getUniformLocation("maximumRoughness"), settings.maximumRoughness);
				}
				for (let unit = 0; unit < allTextureList.length; ++unit) {
					webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + unit);
					webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, allTextureList[unit][1]);
					webGL2RenderingContext.uniform1i(pass.getUniformLocation(allTextureList[unit][0]), unit);
				}
				webGL2RenderingContext.uniformMatrix4fv(pass.getUniformLocation("inverseProjectionMatrix"), false, inverseProjectionElements);
				webGL2RenderingContext.uniformMatrix3fv(pass.getUniformLocation("viewRotation"), false, [viewElements[0], viewElements[1], viewElements[2], viewElements[4], viewElements[5], viewElements[6], viewElements[8], viewElements[9], viewElements[10]]);
				webGL2RenderingContext.uniform4f(pass.getUniformLocation("projectionDepth"), projectionElements[10], projectionElements[14], projectionElements[11], projectionElements[15]);
				webGL2RenderingContext.uniform2f(pass.getUniformLocation("sourceSize"), width, height);
				webGL2RenderingContext.uniform2f(pass.getUniformLocation("sourceScale"), width / cellWidth, height / cellHeight);
				webGL2RenderingContext.uniform1f(pass.getUniformLocation("pixelScale"), 2 / (System.Math.max(System.Math.abs(projectionElements[0]), 0.000001) * width));
				webGL2RenderingContext.uniform4f(pass.getUniformLocation("sceneRect"), viewport[0] / sceneWidth, viewport[1] / sceneHeight, viewport[2] / sceneWidth, viewport[3] / sceneHeight);
			};
			const bindRay = (pass, textureList) => {
				bindCommon(pass, [["sceneTexture", sceneTexture], ["blurTexture", blurTarget !== null ? blurTarget.texture : sceneTexture], ...textureList]);
				webGL2RenderingContext.uniformMatrix4fv(pass.getUniformLocation("projectionMatrix"), false, projectionElements);
				webGL2RenderingContext.uniform1i(pass.getUniformLocation("maximumSteps"), settings.maximumSteps);
				webGL2RenderingContext.uniform1f(pass.getUniformLocation("thickness"), System.Math.min(settings.thickness, 1000000));
				webGL2RenderingContext.uniform1f(pass.getUniformLocation("maximumDistance"), System.Math.min(settings.maximumDistance, 1000000));
				webGL2RenderingContext.uniform1f(pass.getUniformLocation("edgeScale"), settings.edgeFade > 0 ? 1 / settings.edgeFade : 0);
				webGL2RenderingContext.uniform1f(pass.getUniformLocation("blurScale"), blurTarget !== null ? viewport[2] / width : 0);
			};
			if (isReduced) {
				webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, hitTarget.framebuffer);
				webGL2RenderingContext.clearBufferuiv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_INTEGER_VALUE);
				webGL2RenderingContext.viewport(0, 0, cellWidth, cellHeight);
				bindRay(passes.hitPass, []);
				passes.hitPass.draw();
			}
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.framebuffer);
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
			webGL2RenderingContext.viewport(0, 0, width, height);
			if (isReduced) {
				bindRay(passes.resolvePass, [["hitTexture", hitTarget.texture]]);
				webGL2RenderingContext.uniform2f(passes.resolvePass.getUniformLocation("cellCount"), cellWidth, cellHeight);
				passes.resolvePass.draw();
			}
			else {
				bindRay(passes.tracePass, []);
				passes.tracePass.draw();
			}

			// 4. 씬 판에 섞기. (덮는 번호나 멀티샘플 윤곽이 있으면 덮기, 바꾸는 번호가 있으면 바꾸기 두 걸음)
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
			webGL2RenderingContext.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
			const blendPass = passes.blendPass;
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE5);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
			// 씬은 멀티샘플 윤곽에서만 읽는다. (멀티샘플이 아니면 그 텍스처가 지금 그리는 판이라 묶지 않는다)
			bindCommon(blendPass, [["reflectionTexture", target.texture], ["sceneTexture", isMultisampled ? sceneTexture : lineTarget.lineTexture]]);
			webGL2RenderingContext.uniform1f(blendPass.getUniformLocation("quantizeSteps"), settings.quantizeSteps);
			webGL2RenderingContext.uniform1i(blendPass.getUniformLocation("isMultisampled"), isMultisampled ? 1 : 0);
			webGL2RenderingContext.uniform1i(blendPass.getUniformLocation("isAlphaOutput"), isAlphaOutputEnabled ? 1 : 0);
			webGL2RenderingContext.uniform1i(blendPass.getUniformLocation("isColorClamped"), useFloatColor ? 0 : 1);
			setCapability(webGL2RenderingContext.SCISSOR_TEST, capabilityList[3][1]);
			webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
			webGL2RenderingContext.depthFunc(webGL2RenderingContext.LEQUAL);
			webGL2RenderingContext.depthMask(false);
			webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
			const blendStepLocation = blendPass.getUniformLocation("blendStep");
			if (this.#lineCount > this.#exchangedLineCount || isMultisampled) {
				// 알파를 나르면 덮은 몫을 곱한다. (빈 곳과 멀티샘플 가장자리의 빈 표본에는 더하지 않는다) 알파는 그대로다.
				webGL2RenderingContext.uniform1i(blendStepLocation, 0);
				webGL2RenderingContext.blendFuncSeparate(isAlphaOutputEnabled ? webGL2RenderingContext.DST_ALPHA : webGL2RenderingContext.ONE, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA, webGL2RenderingContext.ZERO, webGL2RenderingContext.ONE);
				blendPass.draw();
			}
			if (this.#exchangedLineCount > 0) {
				webGL2RenderingContext.uniform1i(blendStepLocation, 1);
				webGL2RenderingContext.blendFuncSeparate(webGL2RenderingContext.ZERO, webGL2RenderingContext.ONE, webGL2RenderingContext.ONE, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA);
				blendPass.draw();
				webGL2RenderingContext.uniform1i(blendStepLocation, 2);
				webGL2RenderingContext.blendFuncSeparate(webGL2RenderingContext.ONE, webGL2RenderingContext.DST_ALPHA, webGL2RenderingContext.ONE, webGL2RenderingContext.ZERO);
				blendPass.draw();
			}
		}

		// 5. 되돌리기.
		for (let unit = 6; unit >= 0; --unit) {
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + unit);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		}
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
		webGL2RenderingContext.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
		webGL2RenderingContext.blendFuncSeparate(previousBlendFunction[0], previousBlendFunction[1], previousBlendFunction[2], previousBlendFunction[3]);
		webGL2RenderingContext.depthMask(previousDepthMask);
		webGL2RenderingContext.depthFunc(previousDepthFunction);
		for (const [capability, isEnabled] of capabilityList) {
			setCapability(capability, isEnabled);
		}
		webGL2RenderingContext.useProgram(previousProgram);
		webGL2RenderingContext.bindVertexArray(previousVertexArray);
		webGL2RenderingContext.activeTexture(previousActiveTexture);
		return isDrawn;
	}

	//==============================================================================
	// 흐린 씬 판 짓기. (씬 판의 그리는 영역을 반으로 줄여 옮기고 밉을 짓는다, 짓지 못하면 null 이고 흐리지 않는다)
	//==============================================================================
	/**
	 * @param { RenderTarget } sceneRenderTarget - 푼 씬 판.
	 * @param { Int32Array } viewport - 씬 판에서 그리는 영역.
	 * @param { boolean } useFloatColor - RGBA16F 인지.
	 * @returns { object | null } 흐린 씬 판.
	 * @private
	 */
	drawBlur(sceneRenderTarget, viewport, useFloatColor) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const width = System.Math.max(1, System.Math.floor(viewport[2] / 2));
		const height = System.Math.max(1, System.Math.floor(viewport[3] / 2));
		if (!this.isTargetReusable(this.#blurTarget, width, height, useFloatColor)) {
			this.deleteTarget(this.#blurTarget);
			this.#blurTarget = this.createTarget(width, height, useFloatColor, System.Math.max(2, System.Math.min(BLUR_MAXIMUM_LEVEL_COUNT, System.Math.floor(System.Math.log2(System.Math.max(width, height))) + 1)));
		}
		const blurTarget = this.#blurTarget;
		if (blurTarget === null) {
			return null;
		}
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, sceneRenderTarget.getResolveFramebuffer());
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, blurTarget.framebuffer);
		webGL2RenderingContext.blitFramebuffer(viewport[0], viewport[1], viewport[0] + viewport[2], viewport[1] + viewport[3], 0, 0, width, height, webGL2RenderingContext.COLOR_BUFFER_BIT, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, blurTarget.texture);
		webGL2RenderingContext.generateMipmap(webGL2RenderingContext.TEXTURE_2D);
		return blurTarget;
	}

	//==============================================================================
	// 지우기.
	//==============================================================================
	destroy() {
		for (const passes of [this.#passes, this.#texturedPasses]) {
			for (const pass of passes !== null ? System.Object.values(passes) : []) {
				if (pass !== null) {
					pass.destroy();
				}
			}
		}
		this.#passes = null;
		this.#texturedPasses = null;
		this.deleteTarget(this.#target);
		this.#target = null;
		this.deleteTarget(this.#hitTarget);
		this.#hitTarget = null;
		this.deleteTarget(this.#blurTarget);
		this.#blurTarget = null;
		if (this.#tableTexture !== null) {
			this.#webGL2RenderingContext.deleteTexture(this.#tableTexture);
			this.#tableTexture = null;
			this.#uploadedWords = null;
			this.#dirtyRowStart = 0;
			this.#dirtyRowEnd = REFLECTOR_TABLE_HEIGHT - 1;
		}
	}
}
