//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Matrix4 } from "../base/matrix4.js";
import { Vector3 } from "../base/vector3.js";
import { readFilterableDepthBits } from "../core/graphic/browsergraphiclimit.js";
import { QualityItem, ShadowFilter, readEngineQualitySettings } from "../core/qualitysettings.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 그림자 아틀라스가 받는 점광과 스포트라이트 수의 상한. (셰이더의 유니폼 배열 크기)
export const SHADOW_ATLAS_MAXIMUM_LIGHTS = 4;

// 해 그림자 치우침의 기본값. (그림자 텍셀 단위, 유니티 URP 애셋의 Depth Bias 1, Normal Bias 1 과 같은 단위와 값)
export const DEFAULT_SHADOW_DEPTH_BIAS = 1;
export const DEFAULT_SHADOW_NORMAL_BIAS = 1;

// 해 그림자 맵과 아틀라스의 처음 해상도. (품질 항목을 따르지 않거나 엔진이 없을 때, 보통 단계와 같다)
const DEFAULT_SHADOW_MAP_RESOLUTION = 2048;
const DEFAULT_SHADOW_ATLAS_RESOLUTION = 2048;
const DEFAULT_SHADOW_ATLAS_TILE_RESOLUTION = 1024;

// 캐릭터 그림자 칸의 처음 해상도와 가장 작은 해상도. (품질 항목 characterShadowResolution 을 따르는데 엔진이 없을 때, 높음 단계와 같다, 이보다 작아지면 칸을 두지 않는다)
const DEFAULT_CHARACTER_SHADOW_RESOLUTION = 1024;
const CHARACTER_SHADOW_RESOLUTION_MINIMUM = 16;

// 캐릭터 칸을 맞추는 도우미(fitCharacterLightMatrix)가 덮는 너비에 곱해 앞뒤로 덮는 깊이의 배수. (깊이가 24 비트라 넓혀도 정밀도가 남고, 캐릭터 아래 땅까지 받는다)
const CHARACTER_SHADOW_DEPTH_SCALE = 8;

// 해 그림자 거르기의 치우침 반지름. (텍셀, ShadowMap.setBias 의 텍셀 단위 치우침에 곱한다, readShadowFilterRadius)
// - 거르기가 받는 자리에서 멀리 읽을수록 치우침도 키운다. 유니티 URP ShadowUtils.GetShadowBias 는 부드러운 그림자일 때만 깊이와 노멀 치우침에
//   커널 반지름(Low 3x3 1.5, Medium 5x5 2.5, High 7x7 3.5)을 곱하고, 부드러운 그림자를 끄면 곱하지 않는다. (1 배)
// - hard 는 1, pcf3x3 은 1.5 다. PCSS 는 거르기 반지름이 반그림자 폭을 따라 바뀌어 pcf3x3 과 같은 1.5 를 바탕으로 두고, 기울기 비례 치우침이 나머지를 맡는다.
const SHADOW_FILTER_HARD_RADIUS = 1;
const SHADOW_FILTER_SOFT_RADIUS = 1.5;

// 해 그림자의 기울기 비례 치우침의 텍셀 배수와 기울기 상한. (readShadowBias)
// - 기울기 비례 치우침은 텍셀 하나 안에서 면의 깊이가 바뀌는 몫(텍셀 크기 x tan(빛과 노멀 사이 각))에 2.5 를 곱한다. (URP 가 HDRP 기본값과 같다고 적은 slope scale 2.5)
// - 기울기는 10(약 84 도)에서 자른다. (빛과 거의 나란한 면에서 치우침이 끝없이 커지지 않게, 언리얼의 MaxSlopeDepthBias 와 같은 자리)
const SHADOW_SLOPE_BIAS = 2.5;
const SHADOW_MAXIMUM_SLOPE = 10;

/**
 * PCSS 빛의 처음 각반지름. (라디안, 0.4.1 설계 C D1 의 기본값, ShadowMap.setLightAngularRadius)
 * - 해는 평행광이라 빛의 크기를 각도로 받는다. 반그림자 폭 = (받는 깊이 - 가린 깊이) x tan(각반지름). (유니티 HDRP 방향광의 Angular Diameter 와 같은 뜻, 그 값의 반)
 */
export const DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS = 0.02;

// PCSS 가린 것 찾기와 거르기 반지름의 상한. (텍셀, 0.4.1 설계 C D1 의 maximumRadius)
const SHADOW_PCSS_MAXIMUM_RADIUS = 16;

// 해 그림자 거르기 셈 번호. (readShadowFilterSettings 의 첫 칸, 셰이더가 읽는 값)
const SHADOW_FILTER_MODE_HARD = 0;
const SHADOW_FILTER_MODE_PCF = 1;
const SHADOW_FILTER_MODE_PCSS = 2;

/**
 * PCSS 셰이더 조각. (툰 렌더러와 스킨 모델 렌더러가 같이 쓴다, 날 깊이를 읽는 highp sampler2D 로 손으로 견준다)
 * - 셈은 Fernando 2005 NVIDIA "Percentage-Closer Soft Shadows" 의 세 걸음이다. 1 가린 것 찾기(받는 깊이보다 앞인 깊이의 평균),
 *   2 반그림자 폭 = (받는 깊이 - 가린 깊이) x 깊이 범위 x tan(빛 각반지름) / 텍셀 월드 크기(평행광의 기하), 3 그 폭으로 거르기(손으로 견준 비율).
 * - 표본은 보겔 원판(황금각 나선)이고 화소마다 인터리브드 그래디언트 잡음(Jimenez 2014)으로 돌린다. 표본 수가 16 이든 32 든 원판을 고르게 덮는다. (멈춘 화면은 실행마다 같다)
 * - filterSettings 는 readShadowFilterSettings 의 값이다. (x 셈 번호, y 표본 수, z 깊이 1 의 반그림자 텍셀, w 반지름 상한 텍셀)
 * - projected 는 0 ~ 1 의 그림자 판 자리와 치우침을 건 받는 깊이다. 판 밖은 부르는 쪽이 거른다.
 */
export const SHADOW_PCSS_GLSL = `float readShadowRotationNoise(vec2 fragmentCoordinate) {
	return fract(52.9829189 * fract(dot(fragmentCoordinate, vec2(0.06711056, 0.00583715))));
}
vec2 readShadowVogelOffset(int sampleIndex, int sampleCount, float rotation) {
	float radius = sqrt((float(sampleIndex) + 0.5) / float(sampleCount));
	float angle = float(sampleIndex) * 2.39996323 + rotation;
	return vec2(cos(angle), sin(angle)) * radius;
}
float readPercentageCloserSoftShadow(highp sampler2D depthTexture, vec3 projected, float texelSize, vec4 filterSettings, vec2 fragmentCoordinate) {
	int sampleCount = int(filterSettings.y);
	float rotation = readShadowRotationNoise(fragmentCoordinate) * 6.28318531;
	float searchRadius = clamp(projected.z * filterSettings.z, 1.0, filterSettings.w) * texelSize;
	float blockerDepthSum = 0.0;
	float blockerCount = 0.0;
	for (int sampleIndex = 0; sampleIndex < 32; ++sampleIndex) {
		if (sampleIndex >= sampleCount) {
			break;
		}
		float depth = textureLod(depthTexture, projected.xy + readShadowVogelOffset(sampleIndex, sampleCount, rotation) * searchRadius, 0.0).r;
		if (depth < projected.z) {
			blockerDepthSum += depth;
			blockerCount += 1.0;
		}
	}
	if (blockerCount < 0.5) {
		return 1.0;
	}
	float blockerDepth = blockerDepthSum / blockerCount;
	float filterRadius = clamp((projected.z - blockerDepth) * filterSettings.z, 1.0, filterSettings.w) * texelSize;
	float lit = 0.0;
	for (int sampleIndex = 0; sampleIndex < 32; ++sampleIndex) {
		if (sampleIndex >= sampleCount) {
			break;
		}
		float depth = textureLod(depthTexture, projected.xy + readShadowVogelOffset(sampleIndex, sampleCount, rotation) * filterRadius, 0.0).r;
		lit += projected.z <= depth ? 1.0 : 0.0;
	}
	return lit / float(max(sampleCount, 1));
}
`;

/**
 * 점광과 스포트라이트 그림자 받기 셰이더 조각. (readLocalShadow(칸 번호, 월드 자리, 월드 노멀) 는 받는 몫 0 ~ 1, 툰 몸과 Lit 이 같은 글을 쓴다)
 * - 부르는 셰이더가 localShadowTexture(sampler2DShadow)와 칸 자리(localShadowAtlas, localShadowPositions, localShadowForwards, localShadowUps, localShadowTiles)를 먼저 선언한다. (렌더러의 프레임 블록이나 유니폼, 값은 ShadowAtlas.getLights)
 * - 점광은 큐브 여섯 면 가운데 노멀 쪽으로 민 자리의 가장 큰 축의 면을 고르고, 스포트라이트는 원근 한 칸이다. 거르기는 3x3 PCF 다.
 * - 칸 밖이면 그림자 없음은 스포트라이트만이다. 점광은 고른 면이 늘 맞고, 두 축이 같은 면 모서리에서 나눈 값이 GPU 에 따라 1 을 아주 조금 넘어 빛이 새므로 보지 않는다. (읽는 자리는 칸 안으로 막는다)
 */
export const LOCAL_SHADOW_GLSL = `float readLocalShadow(int slot, vec3 position, vec3 normal) {
	vec4 lightPosition = localShadowPositions[slot];
	vec4 forwardFar = localShadowForwards[slot];
	vec4 upTangent = localShadowUps[slot];
	float tile = localShadowTiles[slot];
	vec3 toPoint = position - lightPosition.xyz;
	vec3 forward = forwardFar.xyz;
	vec3 up = upTangent.xyz;
	float tangent = upTangent.w;
	float near = lightPosition.w;
	float far = forwardFar.w;
	float tileSize = localShadowAtlas.y;
	float texel = localShadowAtlas.z;
	bool isPointLight = tangent <= 0.0;
	float along = dot(forward, toPoint);
	if (isPointLight) {
		vec3 magnitude = abs(toPoint);
		along = max(magnitude.x, max(magnitude.y, magnitude.z));
		tangent = 1.0;
	}
	if (along <= near || along >= far) {
		return 1.0;
	}
	float slope = 1.0 - clamp(dot(normal, -normalize(toPoint)), 0.0, 1.0);
	vec3 offsetPoint = toPoint + normal * (2.0 * along * tangent * texel / tileSize) * (1.0 + 3.0 * slope);
	if (isPointLight) {
		vec3 magnitude = abs(offsetPoint);
		if (magnitude.x >= magnitude.y && magnitude.x >= magnitude.z) {
			forward = vec3(offsetPoint.x >= 0.0 ? 1.0 : -1.0, 0.0, 0.0);
			up = vec3(0.0, 1.0, 0.0);
			tile += offsetPoint.x >= 0.0 ? 0.0 : 1.0;
		}
		else if (magnitude.y >= magnitude.z) {
			forward = vec3(0.0, offsetPoint.y >= 0.0 ? 1.0 : -1.0, 0.0);
			up = vec3(0.0, 0.0, 1.0);
			tile += offsetPoint.y >= 0.0 ? 2.0 : 3.0;
		}
		else {
			forward = vec3(0.0, 0.0, offsetPoint.z >= 0.0 ? 1.0 : -1.0);
			up = vec3(0.0, 1.0, 0.0);
			tile += offsetPoint.z >= 0.0 ? 4.0 : 5.0;
		}
	}
	along = max(dot(forward, offsetPoint), near);
	vec3 right = cross(forward, up);
	vec2 projected = vec2(dot(right, offsetPoint), dot(up, offsetPoint)) / (along * tangent);
	if (!isPointLight && (abs(projected.x) > 1.0 || abs(projected.y) > 1.0)) {
		return 1.0;
	}
	float depth = ((far + near) / (far - near) - 2.0 * far * near / ((far - near) * along)) * 0.5 + 0.5 - 0.0005;
	float grid = localShadowAtlas.x;
	vec2 origin = vec2(mod(tile, grid), floor(tile / grid)) * tileSize;
	vec2 center = origin + (projected * 0.5 + 0.5) * tileSize;
	vec2 low = origin + vec2(texel * 1.5);
	vec2 high = origin + vec2(tileSize - texel * 1.5);
	float lit = 0.0;
	for (int offsetY = -1; offsetY <= 1; ++offsetY) {
		for (int offsetX = -1; offsetX <= 1; ++offsetX) {
			lit += textureLod(localShadowTexture, vec3(clamp(center + vec2(float(offsetX), float(offsetY)) * texel, low, high), depth), 0.0);
		}
	}
	return mix(1.0, lit / 9.0, localShadowAtlas.w);
}
`;

// 점광 큐브 여섯 면의 앞쪽과 위쪽. (+x, -x, +y, -y, +z, -z 차례, 오른쪽은 앞쪽 x 위쪽, 셰이더의 면 고르기와 같다)
const CUBE_FACE_FORWARDS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const CUBE_FACE_UPS = [[0, 1, 0], [0, 1, 0], [0, 0, 1], [0, 0, 1], [0, 1, 0], [0, 1, 0]];

// 점광과 스포트라이트 그림자의 기본 가까운 거리와, 빛이 닿는 거리가 끝없음(0)일 때의 먼 거리. (readPointLightShadowNear, readPointLightShadowFar)
const POINT_LIGHT_SHADOW_DEFAULT_NEAR = 0.05;
const POINT_LIGHT_SHADOW_DEFAULT_FAR = 30;

// 원점. (빛의 자리를 원점에 둔 아틀라스 칸 행렬)
const ZERO_POSITION = System.Object.freeze([0, 0, 0]);

/**
 * 그림자 깊이를 다시 그리는 방식. (ShadowMap 과 ShadowAtlas 의 setUpdateMode, ToonDrawQueue.drawShadows 와 drawLocalShadows 가 따른다)
 * - everyFrame: 매 프레임 드리우개 전부를 다시 그린다.
 * - onChange: 빛과 드리우개가 그대로면 다시 그리지 않는다. 오래 그대로인 드리우개는 따로 구워 두고, 움직이는 것만 매 프레임 그 위에 덧그린다. (기본, 화면은 매 프레임 그린 것과 같다)
 * - interval: N 프레임마다 한 번 전부 다시 그린다. (사이의 프레임은 앞의 그림자를 그대로 써서, 움직이는 것의 그림자가 늦게 따라온다)
 * @example <caption>해 그림자는 바뀔 때만, 점광 그림자는 네 프레임마다</caption>
 * import { ShadowMap, ShadowAtlas, ShadowUpdateMode } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
 * shadowMap.setUpdateMode(ShadowUpdateMode.onChange);
 * const shadowAtlas = new ShadowAtlas(webGL2RenderingContext, 1024);
 * shadowAtlas.setUpdateMode(ShadowUpdateMode.interval, 4);
 * console.log(shadowMap.getUpdateMode(), shadowAtlas.getUpdateMode(), shadowAtlas.getUpdateInterval());
 * shadowMap.destroy();
 * shadowAtlas.destroy();
 */
export const ShadowUpdateMode = System.Object.freeze({
	everyFrame: "everyFrame", // 매 프레임 전부.
	onChange: "onChange", // 바뀔 때만. (기본)
	interval: "interval", // N 프레임마다.
});


//==============================================================================
// 깊이 판 짓기. (하드웨어 비교 샘플링 sampler2DShadow 의 깊이 텍스처와 컬러 없는 프레임버퍼, 앞의 텍스처와 프레임버퍼 묶음은 돌린다)
// - 깊이는 24 비트다. 빛에서 본 깊이는 24 비트를 비교 거르기(2x2 PCF)로 거르지 못하는 기기(애플 모바일 GPU)에서 16 비트로 짓는다. 거르지 않으면 그림자 가장자리가 텍셀 계단으로 각진다. (readFilterableDepthBits)
//   해 그림자는 직교 깊이라 40 m 범위의 한 칸이 0.6 mm 이고, 점광과 스포트라이트는 치우침 0.0005 가 한 칸의 33 배라 16 비트로 넉넉하다.
// - 깊이 텍스처를 묶은 채로 두면, 그 유닛을 읽는 프로그램이 이 프레임버퍼에 그릴 때 WebGL 이 되먹임 고리로 보고 INVALID_OPERATION 을 낸다.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @param { number } width - 너비. (픽셀)
 * @param { number } [height] - 높이. (픽셀, 주지 않으면 너비와 같은 정사각형)
 * @param { number } [depthBits] - 깊이 비트 수. (24 나 16, 주지 않으면 비교 거르기가 되는 것)
 * @returns { object } { framebuffer, depthTexture }
 */
export function createDepthTarget(webGL2RenderingContext, width, height = width, depthBits = readFilterableDepthBits(webGL2RenderingContext)) {
	const previousTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D);
	const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
	const depthTexture = webGL2RenderingContext.createTexture();
	webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, depthTexture);
	const depthFormat = depthBits === 16 ? webGL2RenderingContext.DEPTH_COMPONENT16 : webGL2RenderingContext.DEPTH_COMPONENT24;
	webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, depthFormat, width, height, 0, webGL2RenderingContext.DEPTH_COMPONENT, webGL2RenderingContext.UNSIGNED_INT, null);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_COMPARE_MODE, webGL2RenderingContext.COMPARE_REF_TO_TEXTURE);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_COMPARE_FUNC, webGL2RenderingContext.LEQUAL);
	const framebuffer = webGL2RenderingContext.createFramebuffer();
	webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
	webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.DEPTH_ATTACHMENT, webGL2RenderingContext.TEXTURE_2D, depthTexture, 0);
	webGL2RenderingContext.drawBuffers([webGL2RenderingContext.NONE]);
	webGL2RenderingContext.readBuffer(webGL2RenderingContext.NONE);
	webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
	webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, previousTexture);
	return { framebuffer: framebuffer, depthTexture: depthTexture };
}


//==============================================================================
// 그림자 깊이 캐시 짓기. (ShadowMap 과 ShadowAtlas 가 하나씩 갖는다, 갱신 방식, 움직이지 않는 드리우개를 구운 판, ToonDrawQueue 가 드리우개를 견준 기록)
// - 유니티 HDRP 의 빛마다의 그림자 갱신 방식(매 프레임, 요청할 때)과 언리얼의 캐시된 그림자 맵(움직이지 않는 것을 구워 두고 움직이는 것만 매 프레임 덧그린다) 꼴이다.
// - renderTarget 은 다음 beginRender 가 그릴 곳이다. live (판을 비움), cache (구운 판을 비움), copy (구운 판을 판에 옮겨 그 위에 덧그림). beginRender 가 쓰고 live 로 되돌린다.
// - 캐릭터 칸을 켠 ShadowMap 은 칸마다 캐시를 하나씩 갖는다. isRegion 이면 판의 칸(originX 부터 resolution 만큼)만 비우고 옮기고 그려 옆 칸을 건드리지 않는다. 구운 판은 칸 크기로 따로 짓는다.
//==============================================================================
/**
 * @param { number } resolution - 한 변의 크기. (픽셀)
 * @returns { object } { resolution, originX, isRegion, updateMode, updateInterval, isUpdateRequested, frameCount, renderTarget, cacheTarget, lightKey, casterRecords, hasCache, isDepthCurrent }
 */
function createShadowCache(resolution) {
	return { resolution: resolution, originX: 0, isRegion: false, updateMode: ShadowUpdateMode.onChange, updateInterval: 1, isUpdateRequested: true, frameCount: 0, renderTarget: "live", cacheTarget: null, lightKey: null, casterRecords: [], hasCache: false, isDepthCurrent: false };
}

//==============================================================================
// 그림자 깊이 판 묶기. (캐시의 renderTarget 대로 판이나 구운 판을 묶고 비우거나, 구운 판을 판에 옮긴다, 뷰포트는 판 전체)
// - 가위 시험을 끈다. (2D 자르기 안의 바깥 패스에서 불려도 판 전체를 비우고 옮기고 그린다, 해 그림자 판과 점광 판이 같다)
// - 칸을 나눈 판(isRegion)은 그 칸만 가위로 잘라 비우고 가위 상자를 앞의 값으로 돌린다.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @param { object } shadowCache - createShadowCache 의 결과.
 * @param { WebGLFramebuffer } framebuffer - 판의 프레임버퍼.
 */
function bindShadowTarget(webGL2RenderingContext, shadowCache, framebuffer) {
	const renderTarget = shadowCache.renderTarget;
	const resolution = shadowCache.resolution;
	const originX = shadowCache.originX;
	shadowCache.renderTarget = "live";
	shadowCache.isDepthCurrent = false;
	if (renderTarget === "cache" && shadowCache.cacheTarget === null) {
		shadowCache.cacheTarget = createDepthTarget(webGL2RenderingContext, resolution);
	}
	// 비우기와 깊이 옮기기는 가위 시험을 받는다.
	webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
	if (renderTarget === "copy" && shadowCache.cacheTarget !== null) {
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, shadowCache.cacheTarget.framebuffer);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.blitFramebuffer(0, 0, resolution, resolution, originX, 0, originX + resolution, resolution, webGL2RenderingContext.DEPTH_BUFFER_BIT, webGL2RenderingContext.NEAREST);
	}
	webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, renderTarget === "cache" ? shadowCache.cacheTarget.framebuffer : framebuffer);
	webGL2RenderingContext.viewport(renderTarget === "cache" ? 0 : originX, 0, resolution, resolution);
	webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
	webGL2RenderingContext.depthMask(true);
	if (renderTarget !== "copy" || shadowCache.cacheTarget === null) {
		if (shadowCache.isRegion && renderTarget !== "cache") {
			// 칸 하나만 비운다. (옆 칸의 깊이는 그대로)
			const scissorBox = webGL2RenderingContext.getParameter(webGL2RenderingContext.SCISSOR_BOX);
			webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
			webGL2RenderingContext.scissor(originX, 0, resolution, resolution);
			webGL2RenderingContext.clear(webGL2RenderingContext.DEPTH_BUFFER_BIT);
			webGL2RenderingContext.scissor(scissorBox[0], scissorBox[1], scissorBox[2], scissorBox[3]);
			webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		}
		else {
			webGL2RenderingContext.clear(webGL2RenderingContext.DEPTH_BUFFER_BIT);
		}
	}
}

//==============================================================================
// 그림자 깊이 캐시 지우기. (구운 판의 프레임버퍼와 텍스처)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @param { object } shadowCache - createShadowCache 의 결과.
 */
function deleteShadowCache(webGL2RenderingContext, shadowCache) {
	if (shadowCache.cacheTarget !== null) {
		webGL2RenderingContext.deleteFramebuffer(shadowCache.cacheTarget.framebuffer);
		webGL2RenderingContext.deleteTexture(shadowCache.cacheTarget.depthTexture);
		shadowCache.cacheTarget = null;
	}
	shadowCache.casterRecords.length = 0;
	shadowCache.lightKey = null;
	shadowCache.hasCache = false;
	shadowCache.isDepthCurrent = false;
}

//==============================================================================
// 앞쪽, 위쪽, 자리로 보기 행렬 짓기. (오른쪽은 앞쪽 x 위쪽, 카메라는 앞쪽을 본다, 셰이더가 같은 바탕으로 칸 자리를 셈한다)
//==============================================================================
/**
 * @param { Array<number> } position - 눈의 자리. [x, y, z]
 * @param { Array<number> } forward - 보는 쪽. (길이 1)
 * @param { Array<number> } up - 위쪽. (길이 1, 앞쪽에 수직)
 * @returns { Matrix4 } 보기 행렬.
 */
function createBasisViewMatrix(position, forward, up) {
	const right = [forward[1] * up[2] - forward[2] * up[1], forward[2] * up[0] - forward[0] * up[2], forward[0] * up[1] - forward[1] * up[0]];
	const back = [-forward[0], -forward[1], -forward[2]];
	const dot = (axis) => {
		return axis[0] * position[0] + axis[1] * position[1] + axis[2] * position[2];
	};
	const matrix = Matrix4.createIdentity();
	const elements = matrix.getElements();
	elements[0] = right[0];
	elements[4] = right[1];
	elements[8] = right[2];
	elements[12] = -dot(right);
	elements[1] = up[0];
	elements[5] = up[1];
	elements[9] = up[2];
	elements[13] = -dot(up);
	elements[2] = back[0];
	elements[6] = back[1];
	elements[10] = back[2];
	elements[14] = -dot(back);
	elements[3] = 0;
	elements[7] = 0;
	elements[11] = 0;
	elements[15] = 1;
	return matrix;
}

//==============================================================================
// 광원 행렬의 바탕 짓기. (투영, 보기의 돌림, 64 비트 이동, 초점)
// - 보기의 돌림은 32 비트 보기 행렬의 칸 그대로다. 이동은 눈의 64 비트 자리와 그 돌림으로 다시 셈하고 x, y 를 텍셀 크기로 맞춘다. (updateLightMatrix 의 텍셀 스냅과 같은 셈)
// - eye 가 null 이면 보기 행렬의 32 비트 이동을 그대로 쓴다. (updateLightMatrix 전)
//==============================================================================
/**
 * @param { Matrix4 } projectionMatrix - 광원 투영.
 * @param { Matrix4 } viewMatrix - 광원 보기. (텍셀 맞춤을 한 것)
 * @param { object | null } eye - { position (Vector3, 64 비트), unitsPerTexel } 이나 null.
 * @param { Array<number> } focusPosition - 초점. [x, y, z]
 * @returns { object } { projectionMatrix, rotation (Float32Array 9, 열 차례), translation ([x, y, z] 64 비트), focusPosition }
 */
function createLightBasis(projectionMatrix, viewMatrix, eye, focusPosition) {
	const viewElements = viewMatrix.getElements();
	const rotation = new System.Float32Array([viewElements[0], viewElements[1], viewElements[2], viewElements[4], viewElements[5], viewElements[6], viewElements[8], viewElements[9], viewElements[10]]);
	let translation = [viewElements[12], viewElements[13], viewElements[14]];
	if (eye !== null) {
		const position = eye.position;
		const unitsPerTexel = eye.unitsPerTexel;
		const translationX = -(rotation[0] * position.x + rotation[3] * position.y + rotation[6] * position.z);
		const translationY = -(rotation[1] * position.x + rotation[4] * position.y + rotation[7] * position.z);
		const translationZ = -(rotation[2] * position.x + rotation[5] * position.y + rotation[8] * position.z);
		translation = [System.Math.round(translationX / unitsPerTexel) * unitsPerTexel, System.Math.round(translationY / unitsPerTexel) * unitsPerTexel, translationZ];
	}
	return System.Object.freeze({ projectionMatrix: projectionMatrix.clone(), rotation: rotation, translation: translation, focusPosition: System.Object.freeze(focusPosition) });
}

//==============================================================================
// 광원 바탕으로 카메라 상대 뷰 투영 행렬 짓기. (투영 x [돌림 | 이동 + 돌림 x 원점], 64 비트 수로 셈하고 32 비트 행렬에 담는다)
//==============================================================================
/**
 * @param { object } lightBasis - createLightBasis 의 결과.
 * @param { Array<number> } renderOrigin - 원점으로 삼을 월드 자리. [x, y, z]
 * @returns { Matrix4 } 새 행렬.
 */
export function createRelativeLightViewProjectionMatrix(lightBasis, renderOrigin) {
	const rotation = lightBasis.rotation;
	const translation = lightBasis.translation;
	const originX = renderOrigin[0];
	const originY = renderOrigin[1];
	const originZ = renderOrigin[2];
	const viewMatrix = Matrix4.createIdentity();
	const viewElements = viewMatrix.getElements();
	viewElements[0] = rotation[0];
	viewElements[1] = rotation[1];
	viewElements[2] = rotation[2];
	viewElements[4] = rotation[3];
	viewElements[5] = rotation[4];
	viewElements[6] = rotation[5];
	viewElements[8] = rotation[6];
	viewElements[9] = rotation[7];
	viewElements[10] = rotation[8];
	viewElements[12] = translation[0] + (rotation[0] * originX + rotation[3] * originY + rotation[6] * originZ);
	viewElements[13] = translation[1] + (rotation[1] * originX + rotation[4] * originY + rotation[7] * originZ);
	viewElements[14] = translation[2] + (rotation[2] * originX + rotation[5] * originY + rotation[8] * originZ);
	const viewProjectionMatrix = lightBasis.projectionMatrix.clone();
	viewProjectionMatrix.multiply(viewMatrix);
	return viewProjectionMatrix;
}

//==============================================================================
// 두 수 묶음의 값이 같은지. (길이가 같은 것)
//==============================================================================
/**
 * @param { ArrayLike<number> } first - 수 묶음.
 * @param { ArrayLike<number> } second - 견줄 수 묶음.
 * @returns { boolean } 모두 같으면 true.
 */
function isSameNumbers(first, second) {
	for (let index = 0; index < first.length; ++index) {
		if (first[index] !== second[index]) {
			return false;
		}
	}
	return true;
}

//==============================================================================
// 받는 쪽이 읽을 칸의 빛에 행렬과 바탕 쓰기. (받는 렌더러가 읽는 값이 달라졌는지 돌려준다)
//==============================================================================
/**
 * @param { object } receivedLight - { lightViewProjectionMatrix, lightBasis, isDrawn }.
 * @param { Matrix4 } lightViewProjectionMatrix - 빛 보기 투영 행렬.
 * @param { object } lightBasis - createLightBasis 의 결과.
 * @returns { boolean } 값이 하나라도 바뀌었으면 true.
 */
function writeReceivedLight(receivedLight, lightViewProjectionMatrix, lightBasis) {
	const previousMatrix = receivedLight.lightViewProjectionMatrix;
	const previousBasis = receivedLight.lightBasis;
	if (previousMatrix === lightViewProjectionMatrix && previousBasis === lightBasis) {
		return false;
	}
	receivedLight.lightViewProjectionMatrix = lightViewProjectionMatrix;
	receivedLight.lightBasis = lightBasis;
	return !isSameNumbers(previousMatrix.getElements(), lightViewProjectionMatrix.getElements())
		|| !isSameNumbers(previousBasis.translation, lightBasis.translation)
		|| !isSameNumbers(previousBasis.rotation, lightBasis.rotation)
		|| !isSameNumbers(previousBasis.projectionMatrix.getElements(), lightBasis.projectionMatrix.getElements());
}

//==============================================================================
// 해 그림자 칸의 광원 행렬과 바탕 짓기. (초점을 가운데에 둔 직교 투영과 텍셀 맞춤, 장면 칸과 캐릭터 칸이 같은 셈)
//==============================================================================
/**
 * @param { Vector3 } focusPosition - 덮을 가운데 월드 자리.
 * @param { Vector3 } lightDirection - 빛이 나아가는 방향.
 * @param { number } eyeDistance - 광원 눈이 초점에서 빛 반대쪽으로 떨어진 거리.
 * @param { number } extent - 초점 기준 절반 커버 범위.
 * @param { number } nearDistance - 광원 직교 투영의 가까운 거리.
 * @param { number } farDistance - 광원 직교 투영의 먼 거리.
 * @param { number } resolution - 칸 한 변의 텍셀 수.
 * @returns { object } { lightViewProjectionMatrix, lightBasis (createLightBasis 의 결과) }
 */
function createDirectionalLightMatrix(focusPosition, lightDirection, eyeDistance, extent, nearDistance, farDistance, resolution) {
	const normalizedDirection = lightDirection.normalize();
	const upDirection = System.Math.abs(normalizedDirection.y) > 0.99 ? Vector3.create(0, 0, 1) : Vector3.up();
	const eyeOffset = normalizedDirection.multiply(-eyeDistance);
	const eyePosition = focusPosition.add(eyeOffset);
	const viewMatrix = Matrix4.createLookAt(eyePosition, focusPosition, upDirection);

	// 텍셀 스냅. (광원 공간 이동 성분을 텍셀 크기로 양자화, 떨림 방지)
	const worldUnitsPerTexel = (extent * 2) / resolution;
	const viewElements = viewMatrix.getElements();
	viewElements[12] = System.Math.round(viewElements[12] / worldUnitsPerTexel) * worldUnitsPerTexel;
	viewElements[13] = System.Math.round(viewElements[13] / worldUnitsPerTexel) * worldUnitsPerTexel;

	const orthographicMatrix = Matrix4.createOrthographic(-extent, extent, -extent, extent, nearDistance, farDistance);
	const lightViewProjectionMatrix = orthographicMatrix.clone();
	lightViewProjectionMatrix.multiply(viewMatrix);
	return { lightViewProjectionMatrix: lightViewProjectionMatrix, lightBasis: createLightBasis(orthographicMatrix, viewMatrix, { position: eyePosition, unitsPerTexel: worldUnitsPerTexel }, [focusPosition.x, focusPosition.y, focusPosition.z]) };
}

//==============================================================================
// 구 여럿을 덮는 구 하나. (모두를 덮는 상자의 가운데에서 가장 먼 구의 끝까지, 구가 둘 이상이면 반지름을 두 배마다 여덟 걸음으로 올려 캐릭터가 움직여도 텍셀 크기가 떨리지 않게)
//==============================================================================
/**
 * @param { Array<object> } boundsList - 구 목록. ({ center [x, y, z], radius }, 하나 이상)
 * @returns { object } { center [x, y, z], radius }
 */
function readEnclosingSphere(boundsList) {
	const minimum = [System.Number.POSITIVE_INFINITY, System.Number.POSITIVE_INFINITY, System.Number.POSITIVE_INFINITY];
	const maximum = [System.Number.NEGATIVE_INFINITY, System.Number.NEGATIVE_INFINITY, System.Number.NEGATIVE_INFINITY];
	for (const bounds of boundsList) {
		for (let axis = 0; axis < 3; ++axis) {
			minimum[axis] = System.Math.min(minimum[axis], bounds.center[axis] - bounds.radius);
			maximum[axis] = System.Math.max(maximum[axis], bounds.center[axis] + bounds.radius);
		}
	}
	const center = [(minimum[0] + maximum[0]) * 0.5, (minimum[1] + maximum[1]) * 0.5, (minimum[2] + maximum[2]) * 0.5];
	let radius = 0;
	for (const bounds of boundsList) {
		const offsetX = bounds.center[0] - center[0];
		const offsetY = bounds.center[1] - center[1];
		const offsetZ = bounds.center[2] - center[2];
		radius = System.Math.max(radius, System.Math.sqrt(offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ) + bounds.radius);
	}
	radius = System.Math.max(radius, 0.001);
	if (boundsList.length > 1) {
		let octave = 0.001;
		while (octave * 2 <= radius) {
			octave *= 2;
		}
		const step = octave / 8;
		radius = System.Math.ceil(radius / step) * step;
	}
	return { center: center, radius: radius };
}

//==============================================================================
// 점광과 스포트라이트 그림자의 가까운 거리. (ToonLightSet.setPointLights 가 담고 ShadowAtlas.updateLights 가 칸을 지을 때 같은 셈)
// - 유니티 빛의 그림자 Near Plane 처럼 하한을 0.001 과 빛이 닿는 거리 x 0.01 가운데 작은 쪽으로 묶는다. (유니티는 0.1 단위와 Range 의 1% 가운데 작은 쪽)
//   빛이 닿는 거리가 아주 작은 빛(0.1 아래)도 그 거리에 견준 가까운 거리를 받아 빛 둘레가 잘리지 않는다.
// - 주지 않으면 0.05 와 빛이 닿는 거리 x 0.05 가운데 작은 쪽이다. (빛이 닿는 거리 1 이상이면 0.05, 작은 빛에서 가까운 거리가 먼 거리를 넘어 그림자가 통째로 사라지지 않게)
// - 빛이 닿는 거리가 0 이하(끝없음)면 그림자의 먼 거리 30 으로 셈한다. (readPointLightShadowFar 와 같다)
// - 한 번 셈한 값을 다시 넣어도 같은 값이다. (빛 묶음이 담은 값을 아틀라스가 다시 셈한다)
//==============================================================================
/**
 * @param { number | undefined } shadowNear - 빛이 준 가까운 거리. (없으면 undefined)
 * @param { number | undefined } range - 빛이 닿는 거리. (0 이나 undefined 면 끝없음)
 * @returns { number } 그림자 칸의 가까운 거리.
 */
export function readPointLightShadowNear(shadowNear, range) {
	const shadowRange = range !== undefined && range > 0 ? range : POINT_LIGHT_SHADOW_DEFAULT_FAR;
	if (shadowNear === undefined) {
		return System.Math.min(POINT_LIGHT_SHADOW_DEFAULT_NEAR, shadowRange * 0.05);
	}
	return System.Math.max(System.Math.min(0.001, shadowRange * 0.01), shadowNear);
}

//==============================================================================
// 점광과 스포트라이트 그림자의 먼 거리. (빛이 닿는 거리, 가까운 거리에 닿아도 빛이 닿는 거리 x 0.01 만큼은 남긴다)
//==============================================================================
/**
 * @param { number } shadowNear - readPointLightShadowNear 의 가까운 거리.
 * @param { number | undefined } range - 빛이 닿는 거리. (0 이나 undefined 면 30)
 * @returns { number } 그림자 칸의 먼 거리.
 */
export function readPointLightShadowFar(shadowNear, range) {
	const shadowRange = range !== undefined && range > 0 ? range : POINT_LIGHT_SHADOW_DEFAULT_FAR;
	return System.Math.max(shadowNear + shadowRange * 0.01, shadowRange);
}

//==============================================================================
// 해 그림자 거르기의 치우침 반지름. (텍셀, ShadowMap.setBias 의 텍셀 단위 치우침에 곱하는 값, 툰 렌더러와 스킨 모델 렌더러가 같이 쓴다)
// - hard 는 1(유니티 URP 의 부드러운 그림자를 끈 것), 나머지는 1.5(3x3 PCF 가 가운데에서 1.5 텍셀까지 읽는다, URP Low 3x3 의 커널 반지름)다.
//==============================================================================
/**
 * @param { string } shadowFilter - ShadowFilter.
 * @returns { number } 반지름. (텍셀)
 * @example <caption>거르기마다의 치우침 반지름</caption>
 * import { ShadowFilter, readShadowFilterRadius } from "./vanilla.js";
 * console.log(readShadowFilterRadius(ShadowFilter.hard), readShadowFilterRadius(ShadowFilter.pcf3x3));
 */
export function readShadowFilterRadius(shadowFilter) {
	return shadowFilter === ShadowFilter.hard ? SHADOW_FILTER_HARD_RADIUS : SHADOW_FILTER_SOFT_RADIUS;
}

//==============================================================================
// 해 그림자 거르기 셰이더 값. (툰 렌더러 프레임 블록의 shadowFilterSettings, 스킨 모델 렌더러의 같은 이름 유니폼)
// - [셈 번호 (0 hard, 1 pcf3x3, 2 PCSS), 표본 수, 깊이 1 의 반그림자 텍셀, 반지름 상한 텍셀].
// - PCSS 의 반그림자 텍셀은 깊이 범위(깊이 0 ~ 1 의 월드 거리) x tan(빛 각반지름) / 텍셀 월드 크기다. 깊이 범위와 텍셀 크기는 직교 빛 행렬에서 읽는다. (readShadowBias 와 같은 셈)
//==============================================================================
/**
 * @param { Float32Array | Array<number> } lightViewProjectionElements - 빛 보기 투영 행렬 칸. (열 우선 4x4, 직교)
 * @param { number } resolution - 그림자 판 한 변의 텍셀 수.
 * @param { string } shadowFilter - ShadowFilter.
 * @param { number } [lightAngularRadius] - 빛 각반지름. (라디안, 기본 DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS)
 * @returns { Array<number> } [셈 번호, 표본 수, 깊이 1 의 반그림자 텍셀, 반지름 상한 텍셀]
 * @example <caption>PCSS 16 의 셰이더 값</caption>
 * import { Matrix4, ShadowFilter, readShadowFilterSettings } from "./vanilla.js";
 * const lightMatrix = Matrix4.createOrthographic(-4, 4, -4, 4, 0.5, 20);
 * const settings = readShadowFilterSettings(lightMatrix.getElements(), 2048, ShadowFilter.pcss16);
 * console.log(settings[0], settings[1], settings[3]);
 */
export function readShadowFilterSettings(lightViewProjectionElements, resolution, shadowFilter, lightAngularRadius = DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS) {
	return writeShadowFilterSettings([0, 0, 0, 0], lightViewProjectionElements, resolution, shadowFilter, lightAngularRadius);
}

//==============================================================================
// 해 그림자 거르기 셰이더 값을 받은 칸에 쓰기. (readShadowFilterSettings 와 같은 셈, 빛이 프레임마다 움직여도 칸을 다시 쓴다)
//==============================================================================
/**
 * @param { Array<number> } target - 쓸 칸. (수 넷)
 * @param { Float32Array | Array<number> } lightViewProjectionElements - 빛 보기 투영 행렬 칸. (열 우선 4x4, 직교)
 * @param { number } resolution - 그림자 판 한 변의 텍셀 수.
 * @param { string } shadowFilter - ShadowFilter.
 * @param { number } lightAngularRadius - 빛 각반지름. (라디안)
 * @returns { Array<number> } target.
 */
export function writeShadowFilterSettings(target, lightViewProjectionElements, resolution, shadowFilter, lightAngularRadius) {
	switch (shadowFilter) {
		case ShadowFilter.hard: {
			target[0] = SHADOW_FILTER_MODE_HARD;
			target[1] = 1;
			target[2] = 0;
			target[3] = 0;
			return target;
		}
		case ShadowFilter.pcss16:
		case ShadowFilter.pcss32: {
			const elements = lightViewProjectionElements;
			const widthScale = System.Math.hypot(elements[0], elements[4], elements[8]);
			const depthScale = System.Math.hypot(elements[2], elements[6], elements[10]) * 0.5;
			const texelWorldSize = 2 / (System.Math.max(widthScale, 1e-6) * System.Math.max(1, resolution));
			const depthRange = 1 / System.Math.max(depthScale, 1e-6);
			const angularRadius = System.Math.max(0, System.Math.min(0.5, lightAngularRadius));
			target[0] = SHADOW_FILTER_MODE_PCSS;
			target[1] = shadowFilter === ShadowFilter.pcss32 ? 32 : 16;
			target[2] = depthRange * System.Math.tan(angularRadius) / texelWorldSize;
			target[3] = SHADOW_PCSS_MAXIMUM_RADIUS;
			return target;
		}
		default: {
			target[0] = SHADOW_FILTER_MODE_PCF;
			target[1] = 9;
			target[2] = 0;
			target[3] = 0;
			return target;
		}
	}
}

//==============================================================================
// 해 그림자 치우침 셈하기. (ShadowMap 의 텍셀 단위 치우침을 셰이더가 쓰는 깊이와 월드 거리로)
// - 텍셀 하나의 월드 크기는 2 / (빛 행렬 첫 줄의 길이 x 해상도), 월드 1 의 깊이(0 ~ 1)는 셋째 줄의 길이 / 2. (직교 빛 행렬, 보기 부분은 강체)
//   유니티 URP 가 방향광의 텍셀 크기를 2 / 투영 m00 / 해상도로 셈하는 것과 같다.
//==============================================================================
/**
 * @param { Matrix4 } lightViewProjectionMatrix - 빛 보기 투영 행렬.
 * @param { number } resolution - 그림자 판 한 변의 텍셀 수.
 * @param { number } depthBias - 깊이 치우침. (텍셀 단위)
 * @param { number } normalBias - 노멀 치우침. (텍셀 단위)
 * @param { number } [filterRadius] - 거르기 반지름. (텍셀, 기본 1.5 는 3x3 PCF, readShadowFilterRadius)
 * @returns { Array<number> } [깊이 치우침 (0 ~ 1 깊이), 노멀 치우침 (월드 거리), 기울기 1 의 치우침 (0 ~ 1 깊이), 기울기 상한]
 */
export function readShadowBias(lightViewProjectionMatrix, resolution, depthBias, normalBias, filterRadius = SHADOW_FILTER_SOFT_RADIUS) {
	return writeShadowBias([0, 0, 0, 0], lightViewProjectionMatrix, resolution, depthBias, normalBias, filterRadius);
}

//==============================================================================
// 해 그림자 치우침을 받은 칸에 쓰기. (readShadowBias 와 같은 셈, 빛이 프레임마다 움직여도 칸을 다시 쓴다)
//==============================================================================
/**
 * @param { Array<number> } target - 쓸 칸. (수 넷)
 * @param { Matrix4 } lightViewProjectionMatrix - 빛 보기 투영 행렬.
 * @param { number } resolution - 그림자 판 한 변의 텍셀 수.
 * @param { number } depthBias - 깊이 치우침. (텍셀 단위)
 * @param { number } normalBias - 노멀 치우침. (텍셀 단위)
 * @param { number } filterRadius - 거르기 반지름. (텍셀)
 * @returns { Array<number> } target.
 */
export function writeShadowBias(target, lightViewProjectionMatrix, resolution, depthBias, normalBias, filterRadius) {
	const elements = lightViewProjectionMatrix.getElements();
	const widthScale = System.Math.hypot(elements[0], elements[4], elements[8]);
	const depthScale = System.Math.hypot(elements[2], elements[6], elements[10]) * 0.5;
	const texelWorldSize = 2 / (System.Math.max(widthScale, 1e-6) * System.Math.max(1, resolution));
	target[0] = depthBias * filterRadius * texelWorldSize * depthScale;
	target[1] = normalBias * filterRadius * texelWorldSize;
	target[2] = SHADOW_SLOPE_BIAS * texelWorldSize * depthScale;
	target[3] = SHADOW_MAXIMUM_SLOPE;
	return target;
}

//==============================================================================
// 그림자 칸의 깊이 1 이 담는 월드 거리. (직교 빛 행렬 셋째 줄의 길이에서, 그림자 꿰뚫음이 깊이 차이를 두께로 바꾼다)
//==============================================================================
/**
 * @param { Float32Array } elements - 빛 보기 투영 행렬 칸. (열 우선 4x4)
 * @returns { number } 깊이 0 ~ 1 의 월드 거리.
 */
export function readShadowDepthRange(elements) {
	return 1 / System.Math.max(System.Math.hypot(elements[2], elements[6], elements[10]) * 0.5, 1e-6);
}

//==============================================================================
// 날 깊이 읽기 샘플러 객체 짓기. (비교를 끄고 가장 가까운 텍셀, PCSS 가 비교 깊이 텍스처를 sampler2D 로 읽을 때 그 유닛에 묶는다)
// - 깊이 형식(DEPTH_COMPONENT24, DEPTH_COMPONENT16)은 비교를 끄면 선형 거르기를 받지 않아 NEAREST 다. (OpenGL ES 3.0 3.8.13, 거르기를 받지 않는 형식에 LINEAR 면 불완전 텍스처)
// - 샘플러 객체는 텍스처의 비교 설정을 덮어쓴다. 쓴 뒤 bindSampler(유닛, null) 로 풀어 다른 프로그램의 비교 읽기를 지킨다.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @returns { WebGLSampler } 샘플러 객체.
 */
export function createShadowDepthSampler(webGL2RenderingContext) {
	const sampler = webGL2RenderingContext.createSampler();
	webGL2RenderingContext.samplerParameteri(sampler, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
	webGL2RenderingContext.samplerParameteri(sampler, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
	webGL2RenderingContext.samplerParameteri(sampler, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
	webGL2RenderingContext.samplerParameteri(sampler, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
	webGL2RenderingContext.samplerParameteri(sampler, webGL2RenderingContext.TEXTURE_COMPARE_MODE, webGL2RenderingContext.NONE);
	return sampler;
}

//==============================================================================
// 품질 설정의 그림자 해상도 읽기. (기기 한도로 줄인 값)
//==============================================================================
/**
 * @param { object } qualitySettings - QualitySettings.
 * @param { string } item - 품질 항목.
 * @returns { number } 해상도. (정수 픽셀)
 */
function readQualityShadowResolution(qualitySettings, item) {
	return System.Math.max(1, System.Math.floor(qualitySettings.readEffectiveValue(item)));
}


//==============================================================================
// 섀도우 맵. (방향광 실시간 그림자, 깊이 텍스처 + 직교 광원 행렬)
// - beginRender() 로 깊이 패스를 시작하고, 결과 텍스처를 본 패스에서 샘플링한다.
// - 광원 행렬은 텍셀 단위로 스냅해 이동 시 그림자 가장자리 떨림을 줄인다.
// - 지을 때 앞의 텍스처와 프레임버퍼 묶음을 돌린다. (모형을 지은 뒤에 지어도 깊이 텍스처가 텍스처 유닛에 남아 그리기가 INVALID_OPERATION 이 되지 않게)
// - 캐릭터 그림자 칸(setCharacterShadowEnabled, 처음 꺼짐): 캐릭터만 담는 촘촘한 칸을 장면 칸 오른쪽에 붙인다. 장면 전체를 덮는 칸은 텍셀 하나가 커서 캐릭터의 그림자가 계단지는데, 캐릭터 둘레만 덮는 칸은 같은 해상도로 훨씬 촘촘하다.
//   언리얼 프리미티브의 cast_inset_shadow (https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/PrimitiveComponent, 물체마다의 그림자로 해상도를 올린다) 와 같은 자리의 기능이다. 깊이 텍스처 하나에 같이 두어 받는 셰이더의 샘플러가 늘지 않는다.
//   칸마다 빛 행렬(updateLightMatrix, updateCharacterLightMatrix 나 fitCharacterLightMatrix)과 드리우개, 구운 판이 따로라 한 칸이 바뀌어도 다른 칸은 다시 그리지 않는다. (갱신 방식은 같이 쓴다)
//   드리우기는 그리기 꼴 castsCharacterShadow, 받기는 receivesCharacterShadow 다. (DrawQueue3D.drawShadows 가 두 칸을 그린다, 줄 없이는 Renderer3D.beginCharacterShadowPass)
//   칸 크기는 품질 항목 characterShadowResolution 을 따른다. (낮음과 보통은 0 이라 칸이 없다, setCharacterResolution 으로 정하면 그 값)
//   칸을 켠 판은 ToonRenderer 로 그리는 툰과 LitMaterial, SkinnedModelRenderer 와 HumanSkinRenderer 가 setShadow(이 객체)로 받는다. 깊이 텍스처를 직접 넘기는 SkinnedModelRenderer.setShadowMap 은 텍스처 전체를 한 칸으로 읽으므로 칸을 켜지 않은 판에만 쓴다.
// - 받는 쪽 따라가기: setShadow 는 한 번만 걸면 된다. 판의 값(빛 행렬, 치우침, 빛 각반지름, 해상도, 캐릭터 칸)을 바꾸면 받는 렌더러가 다음 프레임을 시작할 때 따라간다.
//   빛 행렬은 깊이를 마지막으로 그린 때(beginRender, beginCharacterRender)의 것으로 읽는다. 빛을 옮기고 깊이를 다시 그리지 않은 프레임(ShadowUpdateMode.interval 의 사이 프레임 같은)에도 깊이 판과 읽는 자리가 어긋나지 않는다.
//   판을 지은 뒤(해상도를 바꾼 뒤도) 깊이를 그린 적이 없으면 지금 빛 행렬로 읽는다.
//==============================================================================
/**
 * @example <caption>깊이 패스로 그림자를 굽고 본 패스에서 받기</caption>
 * import { ShadowMap, SkinnedModel, SkinnedModelRenderer, Camera3D, Matrix4, Vector3 } from "./build/vanilla.js";
 *
 * const width = 640;
 * const height = 360;
 * const canvas = document.createElement("canvas");
 * canvas.width = width;
 * canvas.height = height;
 * document.body.appendChild(canvas);
 * const webGL2RenderingContext = canvas.getContext("webgl2");
 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
 * const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", skinnedModelRenderer);
 * skinnedModel.update(0);
 * const modelMatrix = Matrix4.createIdentity();
 * const modelMatrixElements = modelMatrix.getElements();
 *
 * const focusPosition = Vector3.create(0, 40, 0);
 * const lightDirection = Vector3.create(-0.45, -0.76, -0.47);
 * shadowMap.updateLightMatrix(focusPosition, lightDirection, 150, 1, 600);
 * const lightViewProjectionMatrix = shadowMap.getLightViewProjectionMatrix();
 * const lightViewProjectionElements = lightViewProjectionMatrix.getElements();
 * shadowMap.beginRender();
 * skinnedModelRenderer.drawDepth(skinnedModel, lightViewProjectionElements, modelMatrixElements);
 *
 * const depthTexture = shadowMap.getDepthTexture();
 * const resolution = shadowMap.getResolution();
 * skinnedModelRenderer.setShadowMap(depthTexture, lightViewProjectionElements, 1 / resolution);
 * skinnedModelRenderer.setShadowStrength(0.8);
 * skinnedModelRenderer.setSunDirection(0.45, 0.76, 0.47);
 * const cameraX = 0;
 * const cameraY = 80;
 * const cameraZ = 220;
 * const camera = new Camera3D();
 * camera.setPerspective(Math.PI / 3, 1, 2000);
 * camera.setAspectRatio(width / height);
 * const eyePosition = Vector3.create(cameraX, cameraY, cameraZ);
 * const targetPosition = Vector3.create(0, 45, 0);
 * camera.lookAt(eyePosition, targetPosition);
 * const viewProjectionMatrix = camera.getViewProjectionMatrix();
 * const viewProjectionElements = viewProjectionMatrix.getElements();
 * webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
 * webGL2RenderingContext.viewport(0, 0, width, height);
 * webGL2RenderingContext.clearColor(0.16, 0.2, 0.26, 1);
 * webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
 * skinnedModelRenderer.draw(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ);
 */
export class ShadowMap extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { WebGLFramebuffer } */ #framebuffer;
	/** @private @type { WebGLTexture } */ #depthTexture;
	/** @private @type { number } */ #resolution;
	/** @private @type { Matrix4 } */ #lightViewProjectionMatrix;
	/** @private @type { object } */ #shadowCache; // 갱신 방식과 구운 판. (createShadowCache)
	/** @private @type { number } */ #depthBias; // 깊이 치우침. (그림자 텍셀 단위)
	/** @private @type { number } */ #normalBias; // 노멀 치우침. (그림자 텍셀 단위)
	/** @private @type { number } */ #focusStep; // 초점을 끊어 옮기는 월드 칸. (0 이면 끊지 않고 텍셀 맞춤만)
	/** @private @type { object } */ #lightBasis; // 64 비트로 든 광원 행렬의 바탕. (createLightBasis, 갱신마다 새 객체)
	/** @private @type { number } */ #lightAngularRadius; // PCSS 빛 각반지름. (라디안)
	/** @private @type { boolean } */ #isResolutionQualityFollowing; // 해상도가 품질 항목 shadowResolution 을 따르는지. (해상도를 주지 않고 지으면 따름, setResolution 을 부르면 끈다)
	/** @private @type { number } */ #appliedQualityChangeSerial; // 마지막으로 건 품질 설정의 바뀜 차례 번호. (-1 이면 다음에 건다)
	/** @private @type { boolean } */ #isCharacterShadowEnabled; // 캐릭터 칸을 쓸지. (처음 거짓)
	/** @private @type { number } */ #characterRequestedResolution; // 바라는 캐릭터 칸 한 변. (0 이면 칸 없음)
	/** @private @type { number } */ #characterResolution; // 지금 판에 있는 캐릭터 칸 한 변. (0 이면 칸 없음)
	/** @private @type { boolean } */ #isCharacterResolutionQualityFollowing; // 캐릭터 칸이 품질 항목 characterShadowResolution 을 따르는지. (처음 참, setCharacterResolution 을 부르면 끈다)
	/** @private @type { number } */ #appliedCharacterQualityChangeSerial; // 캐릭터 칸에 마지막으로 건 품질 설정의 바뀜 차례 번호. (-1 이면 다음에 건다)
	/** @private @type { object } */ #characterShadowCache; // 캐릭터 칸의 갱신 방식과 구운 판.
	/** @private @type { Matrix4 } */ #characterLightViewProjectionMatrix; // 캐릭터 칸의 빛 행렬.
	/** @private @type { object } */ #characterLightBasis; // 64 비트로 든 캐릭터 칸 빛 행렬의 바탕.
	/** @private @type { object } */ #receivedLight; // 받는 쪽이 읽을 장면 칸의 빛. ({ lightViewProjectionMatrix, lightBasis, isDrawn }, 깊이를 마지막으로 그린 때의 것, 그린 적이 없으면 지금 것)
	/** @private @type { object } */ #receivedCharacterLight; // 받는 쪽이 읽을 캐릭터 칸의 빛. (같은 꼴)
	/** @private @type { number } */ #receivedVersion; // 받는 쪽이 읽는 값이 바뀔 때마다 오르는 번호.

	//==============================================================================
	// 생성.
	// - 해상도를 주지 않으면 품질 항목 shadowResolution 을 따른다. (엔진이 없으면 2048, 주면 따르지 않고 그 값)
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { number } [resolution] 깊이 텍스처 한 변의 크기. (픽셀, 주지 않으면 품질 항목 shadowResolution, 엔진이 없으면 2048)
	 */
	constructor(webGL2RenderingContext, resolution = undefined) {
		super();

		this.#isResolutionQualityFollowing = resolution === undefined;
		this.#appliedQualityChangeSerial = -1;
		if (resolution === undefined) {
			const qualitySettings = readEngineQualitySettings();
			resolution = qualitySettings !== null ? readQualityShadowResolution(qualitySettings, QualityItem.shadowResolution) : DEFAULT_SHADOW_MAP_RESOLUTION;
			this.#appliedQualityChangeSerial = qualitySettings !== null ? qualitySettings.getChangeSerial() : -1;
		}
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#resolution = resolution;
		this.#lightAngularRadius = DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS;
		this.#lightViewProjectionMatrix = Matrix4.createIdentity();
		const depthTarget = createDepthTarget(webGL2RenderingContext, resolution);
		this.#framebuffer = depthTarget.framebuffer;
		this.#depthTexture = depthTarget.depthTexture;
		this.#shadowCache = createShadowCache(resolution);
		this.#depthBias = DEFAULT_SHADOW_DEPTH_BIAS;
		this.#normalBias = DEFAULT_SHADOW_NORMAL_BIAS;
		this.#focusStep = 0;
		this.#lightBasis = createLightBasis(Matrix4.createIdentity(), Matrix4.createIdentity(), null, [0, 0, 0]);
		this.#isCharacterShadowEnabled = false;
		this.#characterRequestedResolution = DEFAULT_CHARACTER_SHADOW_RESOLUTION;
		this.#characterResolution = 0;
		this.#isCharacterResolutionQualityFollowing = true;
		this.#appliedCharacterQualityChangeSerial = -1;
		this.#characterShadowCache = createShadowCache(0);
		this.#characterLightViewProjectionMatrix = Matrix4.createIdentity();
		this.#characterLightBasis = this.#lightBasis;
		this.#receivedLight = { lightViewProjectionMatrix: this.#lightViewProjectionMatrix, lightBasis: this.#lightBasis, isDrawn: false };
		this.#receivedCharacterLight = { lightViewProjectionMatrix: this.#characterLightViewProjectionMatrix, lightBasis: this.#characterLightBasis, isDrawn: false };
		this.#receivedVersion = 0;
	}

	//==============================================================================
	// 광원 행렬 갱신. (초점 주변을 덮는 직교 투영, 텍셀 스냅, 빛이 거의 바로 위나 아래로 나아가면 위쪽을 z 축으로 잡아 행렬이 깨지지 않게)
	// - 이 판을 받는 렌더러(ToonRenderer.setShadow, SkinnedModelRenderer.setShadow, LightEnvironment.setShadowMap)는 다시 걸지 않아도 된다. 이 행렬로 깊이를 그린 다음 프레임부터 스스로 따라간다.
	// - 깊이를 그리기(DrawQueue3D.drawShadows, Renderer3D.beginShadowPass, beginRender) 전에 부른다.
	//==============================================================================
	/**
	 * @param { Vector3 | Array<number> } focusPosition 그림자를 덮을 가운데 월드 자리. (Vector3 나 [x, y, z])
	 * @param { Vector3 | Array<number> } lightDirection 빛이 나아가는 방향. (Vector3 나 [x, y, z], LightEnvironment.getSunDirection 의 값을 그대로 넘긴다)
	 * @param { number } extent 초점 기준 절반 커버 범위.
	 * @param { number } nearDistance 광원 직교 투영의 가까운 거리. (월드 단위)
	 * @param { number } farDistance 광원 직교 투영의 먼 거리. (월드 단위, 광원 눈은 초점에서 빛 반대쪽으로 (가까운 거리 + 먼 거리) / 2 만큼 떨어진다)
	 * @example <caption>움직이는 초점을 따라가는 광원 행렬</caption>
	 * import { ShadowMap, Vector3 } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 2048);
	 * const playerPosition = Vector3.create(12, 0, -4);
	 * const sunTravelDirection = Vector3.create(-0.4, -1.0, -0.3);
	 * shadowMap.updateLightMatrix(playerPosition, sunTravelDirection, 30, 0.5, 200);
	 * const lightViewProjectionMatrix = shadowMap.getLightViewProjectionMatrix();
	 * const clipPoint = lightViewProjectionMatrix.transformPoint(12, 0, -4);
	 * console.log(clipPoint.x, clipPoint.y, clipPoint.z);
	 * shadowMap.destroy();
	 */
	updateLightMatrix(focusPosition, lightDirection, extent, nearDistance, farDistance) {
		focusPosition = Vector3.from(focusPosition);
		const eyeDistance = (nearDistance + farDistance) * 0.5;

		// 초점 끊어 옮기기. (focusStep > 0 일 때만, 초점을 월드 칸의 배수로 옮겨 칸 안에서는 행렬을 그대로 둔다. 어긋남은 축마다 칸의 절반이라 빛 공간으로는 칸의 0.87 배 안, 덮는 너비와 깊이에 칸만큼 여유)
		const focusStep = this.#focusStep;
		if (focusStep > 0) {
			focusPosition = Vector3.create(
				System.Math.round(focusPosition.x / focusStep) * focusStep,
				System.Math.round(focusPosition.y / focusStep) * focusStep,
				System.Math.round(focusPosition.z / focusStep) * focusStep);
			extent += focusStep;
			farDistance += focusStep;
			nearDistance = System.Math.max(nearDistance - focusStep, nearDistance * 0.1);
		}
		const lightMatrix = createDirectionalLightMatrix(focusPosition, Vector3.from(lightDirection), eyeDistance, extent, nearDistance, farDistance, this.getResolution());
		this.#lightViewProjectionMatrix = lightMatrix.lightViewProjectionMatrix;
		this.#lightBasis = lightMatrix.lightBasis;
		if (!this.#receivedLight.isDrawn) {
			this.followReceivedLights();
		}
	}

	//==============================================================================
	// 캐릭터 칸의 광원 행렬 갱신. (updateLightMatrix 와 같은 셈을 캐릭터 칸의 텍셀 크기로, 초점 끊어 옮기기 setFocusStep 은 걸지 않는다)
	// - 빛 방향은 장면 칸과 달라도 된다. (얼굴에 그림자가 예쁘게 지게 카메라를 따라 돌린 빛으로 드리우는 연출)
	// - 캐릭터 둘레에 저절로 맞추려면 fitCharacterLightMatrix 를 쓴다.
	//==============================================================================
	/**
	 * @param { Vector3 | Array<number> } focusPosition - 덮을 가운데 월드 자리. (캐릭터의 가운데, Vector3 나 [x, y, z])
	 * @param { Vector3 | Array<number> } lightDirection - 빛이 나아가는 방향. (Vector3 나 [x, y, z])
	 * @param { number } extent - 초점 기준 절반 커버 범위. (작을수록 텍셀이 촘촘하다)
	 * @param { number } nearDistance - 광원 직교 투영의 가까운 거리. (월드 단위)
	 * @param { number } farDistance - 광원 직교 투영의 먼 거리. (월드 단위, 광원 눈은 초점에서 빛 반대쪽으로 (가까운 거리 + 먼 거리) / 2 만큼 떨어진다)
	 * @example <caption>장면은 40 미터, 캐릭터는 1.2 미터 둘레를 덮기</caption>
	 * import { ShadowMap, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 2048);
	 * shadowMap.setCharacterShadowEnabled(true);
	 * shadowMap.setCharacterResolution(1024);
	 * const sunDirection = Vector3.create(-0.4, -1, -0.3);
	 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), sunDirection, 40, 0.5, 200);
	 * shadowMap.updateCharacterLightMatrix(Vector3.create(2, 0.9, 1), sunDirection, 1.2, 0.1, 20);
	 * console.log(shadowMap.getCharacterFocusPosition());
	 * shadowMap.destroy();
	 */
	updateCharacterLightMatrix(focusPosition, lightDirection, extent, nearDistance, farDistance) {
		const resolution = this.#characterResolution > 0 ? this.#characterResolution : DEFAULT_CHARACTER_SHADOW_RESOLUTION;
		const lightMatrix = createDirectionalLightMatrix(Vector3.from(focusPosition), Vector3.from(lightDirection), (nearDistance + farDistance) * 0.5, extent, nearDistance, farDistance, resolution);
		this.#characterLightViewProjectionMatrix = lightMatrix.lightViewProjectionMatrix;
		this.#characterLightBasis = lightMatrix.lightBasis;
		if (!this.#receivedCharacterLight.isDrawn) {
			this.followReceivedLights();
		}
	}

	//==============================================================================
	// 캐릭터 칸을 캐릭터 둘레에 맞추기. (주어진 구들을 모두 덮는 둘레와 앞뒤 깊이로 updateCharacterLightMatrix 를 부른다, 프레임마다 캐릭터 자리로 부른다)
	// - 구 하나는 캐릭터 하나의 가운데와 반지름이다. (키 1.8 이면 허리 자리와 1 쯤) 칸에 드리울 것(castsCharacterShadow)을 모두 덮게 준다. 밖으로 나간 몫은 그림자가 잘린다.
	// - 여럿을 주면 모두를 덮는다. 멀리 떨어질수록 텍셀이 커지니 주인공처럼 크게 보이는 것만 준다.
	// - 깊이는 덮는 너비의 8 배씩 앞뒤로 둔다. 그보다 멀리 떨어진 받는 면(아주 높이 뛴 캐릭터 아래의 땅)은 이 칸의 그림자를 받지 않는다.
	// - 이 판을 받는 렌더러는 다시 걸지 않아도 된다. 옮긴 칸에 깊이를 그린 다음 프레임부터 스스로 따라간다. (updateLightMatrix 와 같다)
	//==============================================================================
	/**
	 * @param { Array<object> } boundsList - 덮을 구 목록. ({ center 월드 자리([x, y, z] 나 Vector3), radius 반지름 }, 비었으면 아무것도 하지 않는다)
	 * @param { Vector3 | Array<number> } lightDirection - 빛이 나아가는 방향. (Vector3 나 [x, y, z])
	 * @param { number } [margin] - 반지름에 더할 여유의 비율. (0 이상, 기본 0.1 은 한 할)
	 * @example <caption>주인공과 상대를 같이 덮기</caption>
	 * import { ShadowMap, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 2048);
	 * shadowMap.setCharacterShadowEnabled(true);
	 * shadowMap.fitCharacterLightMatrix([{ center: [0, 0.9, 0], radius: 1 }, { center: [1.5, 0.9, 0.4], radius: 1 }], Vector3.create(-0.4, -1, -0.3));
	 * const clipPoint = shadowMap.getCharacterLightViewProjectionMatrix().transformPoint(0, 0.9, 0);
	 * if (Math.abs(clipPoint.x) > 1 || Math.abs(clipPoint.y) > 1) {
	 * 	throw new Error("the character is outside of the region");
	 * }
	 * shadowMap.destroy();
	 */
	fitCharacterLightMatrix(boundsList, lightDirection, margin = 0.1) {
		if (boundsList.length === 0) {
			return;
		}
		const sphere = readEnclosingSphere(boundsList.map((bounds) => {
			return { center: Vector3.from(bounds.center).toArray(), radius: bounds.radius };
		}));
		const extent = sphere.radius * (1 + System.Math.max(0, margin));
		const nearDistance = extent * 0.1;
		this.updateCharacterLightMatrix(Vector3.create(sphere.center[0], sphere.center[1], sphere.center[2]), lightDirection, extent, nearDistance, nearDistance + extent * 2 * CHARACTER_SHADOW_DEPTH_SCALE);
	}

	//==============================================================================
	// 캐릭터 칸의 광원 뷰 투영 행렬 반환.
	//==============================================================================
	/**
	 * @returns { Matrix4 } 캐릭터 칸의 광원 뷰 투영 행렬. (updateCharacterLightMatrix 전에는 단위 행렬, 칸 안을 -1 ~ 1 로 잰다)
	 */
	getCharacterLightViewProjectionMatrix() {
		return this.#characterLightViewProjectionMatrix;
	}

	//==============================================================================
	// 캐릭터 칸의 카메라 상대 광원 뷰 투영 행렬 반환. (getRelativeLightViewProjectionMatrix 와 같은 꼴)
	//==============================================================================
	/**
	 * @param { Array<number> } renderOrigin - 원점으로 삼을 월드 자리. [x, y, z] (64 비트 수)
	 * @returns { Matrix4 } 카메라 상대 행렬. (새 행렬)
	 */
	getRelativeCharacterLightViewProjectionMatrix(renderOrigin) {
		return createRelativeLightViewProjectionMatrix(this.#characterLightBasis, renderOrigin);
	}

	//==============================================================================
	// 캐릭터 칸의 초점 자리 반환. (마지막 updateCharacterLightMatrix 의 초점, 64 비트 수)
	//==============================================================================
	/**
	 * @returns { Array<number> } [x, y, z] (담아 둔 배열, 고치지 않는다)
	 */
	getCharacterFocusPosition() {
		return this.#characterLightBasis.focusPosition;
	}

	//==============================================================================
	// 64 비트로 든 캐릭터 칸 광원 행렬의 바탕 반환. (DrawQueue3D 가 빛 열쇠를 지을 때 읽는다)
	//==============================================================================
	/**
	 * @returns { object } createLightBasis 의 결과. (고치지 않는다)
	 * @private
	 */
	getCharacterLightBasis() {
		return this.#characterLightBasis;
	}

	//==============================================================================
	// 초점 자리 반환. (마지막 updateLightMatrix 의 초점, 칸으로 끊어 옮겼으면 옮긴 자리, 64 비트 수)
	//==============================================================================
	/**
	 * @returns { Array<number> } [x, y, z] (담아 둔 배열, 고치지 않는다, updateLightMatrix 전에는 원점)
	 */
	getFocusPosition() {
		return this.#lightBasis.focusPosition;
	}

	//==============================================================================
	// 카메라 상대 광원 뷰 투영 행렬 반환. (월드 자리에서 renderOrigin 을 뺀 점을 받는다, 64 비트 수로 셈한다)
	// - 광원 보기의 이동(텍셀 맞춤을 한 것)을 64 비트로 들고 renderOrigin 만큼 옮긴 뒤 32 비트 행렬로 짓는다.
	//   원점에서 먼 장면에서도 getLightViewProjectionMatrix 처럼 이동 칸이 32 비트 걸음으로 끊기지 않는다. (ToonRenderer 의 카메라 상대 렌더링)
	//==============================================================================
	/**
	 * @param { Array<number> } renderOrigin - 원점으로 삼을 월드 자리. [x, y, z] (64 비트 수)
	 * @returns { Matrix4 } 카메라 상대 광원 뷰 투영 행렬. (새 행렬)
	 * @example <caption>원점에서 백만 떨어진 초점의 광원 행렬을 초점 상대로</caption>
	 * import { ShadowMap, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.updateLightMatrix(Vector3.create(1000000, 0, 1000000), Vector3.create(-0.4, -1, -0.3), 20, 0.5, 100);
	 * const focusPosition = shadowMap.getFocusPosition();
	 * const relativeMatrix = shadowMap.getRelativeLightViewProjectionMatrix(focusPosition);
	 * const clipPoint = relativeMatrix.transformPoint(0.5, 0, 0);
	 * console.log(clipPoint.x, clipPoint.y, clipPoint.z);
	 * shadowMap.destroy();
	 */
	getRelativeLightViewProjectionMatrix(renderOrigin) {
		return createRelativeLightViewProjectionMatrix(this.#lightBasis, renderOrigin);
	}

	//==============================================================================
	// 64 비트로 든 광원 행렬의 바탕 반환. (DrawQueue3D 가 빛 열쇠를 지을 때 읽는다)
	//==============================================================================
	/**
	 * @returns { object } createLightBasis 의 결과. (고치지 않는다)
	 * @private
	 */
	getLightBasis() {
		return this.#lightBasis;
	}

	//==============================================================================
	// 받는 쪽이 읽을 장면 칸의 빛 반환. (깊이를 마지막으로 그린 때의 행렬과 바탕, 판을 지은 뒤 그린 적이 없으면 지금 것)
	//==============================================================================
	/**
	 * @returns { object } { lightViewProjectionMatrix, lightBasis }. (담아 둔 객체, 고치지 않는다)
	 * @private
	 */
	getReceivedLight() {
		return this.#receivedLight;
	}

	//==============================================================================
	// 받는 쪽이 읽을 캐릭터 칸의 빛 반환. (getReceivedLight 와 같은 꼴)
	//==============================================================================
	/**
	 * @returns { object } { lightViewProjectionMatrix, lightBasis }. (담아 둔 객체, 고치지 않는다)
	 * @private
	 */
	getReceivedCharacterLight() {
		return this.#receivedCharacterLight;
	}

	//==============================================================================
	// 받는 쪽이 읽는 값의 번호 반환. (두 칸의 빛, 치우침, 빛 각반지름, 깊이 텍스처와 칸 자리가 바뀔 때마다 오른다, 렌더러가 다시 읽을지 가른다)
	//==============================================================================
	/**
	 * @returns { number } 번호.
	 * @private
	 */
	getReceivedVersion() {
		return this.#receivedVersion;
	}

	//==============================================================================
	// 깊이를 그린 적이 없는 칸의 받는 빛을 지금 빛으로 맞추기. (빛 행렬을 정한 때와 판을 다시 지은 때, 그린 적이 있는 칸은 다음 깊이 패스까지 그대로 둔다)
	// - 캐릭터 칸이 없는 동안의 캐릭터 빛은 아무도 읽지 않으므로 번호를 올리지 않는다.
	//==============================================================================
	/**
	 * @private
	 */
	followReceivedLights() {
		if (!this.#receivedLight.isDrawn && writeReceivedLight(this.#receivedLight, this.#lightViewProjectionMatrix, this.#lightBasis)) {
			this.#receivedVersion += 1;
		}
		if (!this.#receivedCharacterLight.isDrawn && writeReceivedLight(this.#receivedCharacterLight, this.#characterLightViewProjectionMatrix, this.#characterLightBasis) && this.#characterResolution > 0) {
			this.#receivedVersion += 1;
		}
	}

	//==============================================================================
	// 깊이 패스 시작. (프레임버퍼 바인드 + 뷰포트 + 깊이 클리어, ToonDrawQueue 가 캐시를 쓸 때는 구운 판에 그리거나 구운 판을 옮겨 그 위에 덧그린다)
	// - 이 판을 받는 렌더러는 이때의 빛 행렬로 깊이를 읽는다. updateLightMatrix 를 먼저 부르고 이 함수를 부른다.
	//==============================================================================
	beginRender() {
		this.followQualitySettings();
		bindShadowTarget(this.getWebGL2RenderingContext(), this.#shadowCache, this.getFramebuffer());
		this.#receivedLight.isDrawn = true;
		if (writeReceivedLight(this.#receivedLight, this.#lightViewProjectionMatrix, this.#lightBasis)) {
			this.#receivedVersion += 1;
		}
	}

	//==============================================================================
	// 캐릭터 칸의 깊이 패스 시작. (beginRender 와 같은 일을 캐릭터 칸에만, 장면 칸의 깊이는 그대로, 칸이 없으면 아무것도 하지 않는다)
	//==============================================================================
	/**
	 * @returns { boolean } 시작했으면 true. (캐릭터 칸이 없으면 false)
	 */
	beginCharacterRender() {
		this.followQualitySettings();
		if (this.#characterResolution <= 0) {
			return false;
		}
		bindShadowTarget(this.getWebGL2RenderingContext(), this.#characterShadowCache, this.getFramebuffer());
		this.#receivedCharacterLight.isDrawn = true;
		if (writeReceivedLight(this.#receivedCharacterLight, this.#characterLightViewProjectionMatrix, this.#characterLightBasis)) {
			this.#receivedVersion += 1;
		}
		return true;
	}

	//==============================================================================
	// 캐릭터 그림자 칸 켜고 끄기. (처음 꺼짐, 켜면 판을 다시 지어 장면 칸 오른쪽에 캐릭터 칸을 붙인다)
	// - 칸 한 변은 품질 항목 characterShadowResolution 을 따른다. (낮음과 보통은 0 이라 켜도 칸이 없다, 높음 1024, 최고 2048, 엔진이 없으면 1024)
	//   단계와 상관없이 쓰려면 setCharacterResolution 으로 정한다. 칸이 없는 동안 receivesCharacterShadow 는 장면 칸만 받는다.
	// - 켜고 끄면 깊이 텍스처가 새것이 된다. 이 판을 받는 렌더러는 다음 프레임을 시작할 때 새 텍스처와 칸 자리로 바꿔 든다.
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 켤지.
	 * @example <caption>캐릭터만 촘촘한 칸에 드리우고 받기</caption>
	 * import { ToonRenderer, DrawQueue3D, MeshBuilder, createBoxGeometry, createSphereGeometry, ShadowMap, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const groundBuilder = new MeshBuilder();
	 * groundBuilder.addPart(createBoxGeometry(20, 0.2, 20), Matrix4.createTranslation(0, -0.1, 0), "#a0b0a0", { hasOutline: false });
	 * const ground = renderer.createMesh(groundBuilder.readArrays());
	 * const characterBuilder = new MeshBuilder();
	 * characterBuilder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createTranslation(0, 0.8, 0), "#e0c0a0", { hasOutline: false });
	 * const character = renderer.createMesh(characterBuilder.readArrays());
	 * const sunDirection = Vector3.create(-0.4, -1, -0.3);
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.setCharacterShadowEnabled(true);
	 * shadowMap.setCharacterResolution(1024);
	 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), sunDirection, 14, 0.5, 60);
	 * shadowMap.fitCharacterLightMatrix([{ center: [0, 0.8, 0], radius: 0.5 }], sunDirection);
	 * renderer.setShadow(shadowMap, 0.8);
	 * const queue = new DrawQueue3D();
	 * queue.addMesh(ground, Matrix4.createIdentity(), { receivesCharacterShadow: true });
	 * queue.addMesh(character, Matrix4.createIdentity(), { castsShadow: false, castsCharacterShadow: true, receivesCharacterShadow: true });
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.9, 0.1, 50);
	 * camera.lookAt(Vector3.create(0, 2, 4), Vector3.create(0, 0.5, 0), Vector3.create(0, 1, 0));
	 * queue.drawShadows(renderer, shadowMap);
	 * queue.draw(renderer, camera);
	 * console.log(shadowMap.isCharacterShadowEnabled(), shadowMap.getCharacterResolution());
	 * shadowMap.destroy();
	 */
	setCharacterShadowEnabled(isEnabled) {
		this.#isCharacterShadowEnabled = isEnabled === true;
		this.#appliedCharacterQualityChangeSerial = -1;
		this.followQualitySettings();
		this.applyResolution(this.#resolution);
	}

	//==============================================================================
	// 캐릭터 그림자 칸을 켰는지 반환. (칸 크기가 0 이면 켜도 칸이 없다, getCharacterResolution)
	//==============================================================================
	/**
	 * @returns { boolean } 켰으면 true.
	 */
	isCharacterShadowEnabled() {
		return this.#isCharacterShadowEnabled;
	}

	//==============================================================================
	// 캐릭터 칸 해상도 정하기. (부르면 품질 항목 characterShadowResolution 을 따르지 않고 이 값을 쓴다, 다시 따르게 하려면 setQualityFollowing)
	// - 16 보다 작으면 칸을 두지 않는다. 장면 칸과 나란히 두므로 두 칸의 합이 기기의 텍스처 한도를 넘으면 한도까지 줄인다.
	//==============================================================================
	/**
	 * @param { number } resolution - 캐릭터 칸 한 변의 크기. (픽셀, 소수는 버린다, 0 이면 칸 없음)
	 * @example <caption>품질 단계와 상관없이 캐릭터 칸 512</caption>
	 * import { ShadowMap } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.setCharacterShadowEnabled(true);
	 * shadowMap.setCharacterResolution(512);
	 * console.log(shadowMap.getResolution(), shadowMap.getCharacterResolution());
	 * shadowMap.destroy();
	 */
	setCharacterResolution(resolution) {
		this.#isCharacterResolutionQualityFollowing = false;
		this.#characterRequestedResolution = typeof resolution === "number" && System.Number.isFinite(resolution) ? System.Math.max(0, System.Math.floor(resolution)) : DEFAULT_CHARACTER_SHADOW_RESOLUTION;
		this.applyResolution(this.#resolution);
	}

	//==============================================================================
	// 지금 판에 있는 캐릭터 칸의 해상도 반환.
	//==============================================================================
	/**
	 * @returns { number } 캐릭터 칸 한 변의 크기. (픽셀, 칸이 없으면 0)
	 */
	getCharacterResolution() {
		return this.#characterResolution;
	}

	//==============================================================================
	// 두 칸의 텍스처 안 자리. (ToonRenderer 가 셰이더의 sceneShadowRegion, characterShadowRegion 으로 올린다)
	//==============================================================================
	/**
	 * @returns { Array<number> } 장면 칸과 캐릭터 칸의 [옮김 x, 옮김 y, 배 x, 배 y] 여덟 수. (텍스처 0 ~ 1)
	 * @private
	 */
	readShadowRegions() {
		const width = this.#resolution + this.#characterResolution;
		const height = System.Math.max(this.#resolution, this.#characterResolution);
		return [0, 0, this.#resolution / width, this.#resolution / height, this.#resolution / width, 0, this.#characterResolution / width, this.#characterResolution / height];
	}

	//==============================================================================
	// 켜기와 바라는 크기, 기기 한도로 정한 캐릭터 칸 한 변.
	//==============================================================================
	/**
	 * @param { number } resolution - 장면 칸 한 변.
	 * @returns { number } 캐릭터 칸 한 변. (0 이면 칸 없음)
	 * @private
	 */
	readCharacterRegionResolution(resolution) {
		if (!this.#isCharacterShadowEnabled || this.#characterRequestedResolution < CHARACTER_SHADOW_RESOLUTION_MINIMUM) {
			return 0;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const limitedResolution = System.Math.min(this.#characterRequestedResolution, webGL2RenderingContext.getParameter(webGL2RenderingContext.MAX_TEXTURE_SIZE) - resolution);
		return limitedResolution >= CHARACTER_SHADOW_RESOLUTION_MINIMUM ? limitedResolution : 0;
	}

	//==============================================================================
	// 해상도 바꾸기. (깊이 판과 구운 판을 지운 뒤 새 크기로 다시 짓고, 다음 그리기에서 전부 다시 그린다, 갱신 방식은 그대로)
	// - 부르면 품질 항목 shadowResolution 을 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	// - 깊이 텍스처가 새것이 된다. setShadow 로 이 판을 받은 렌더러는 다음 프레임을 시작할 때 새 텍스처로 바꿔 든다. 텍스처를 직접 넘긴 곳(SkinnedModelRenderer.setShadowMap)은 다시 넘긴다.
	//==============================================================================
	/**
	 * @param { number } resolution - 깊이 텍스처 한 변의 크기. (픽셀, 소수는 버리고 1 이상)
	 * @example <caption>그림자 판을 1024 로 줄이기</caption>
	 * import { ShadowMap } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 2048);
	 * shadowMap.setResolution(1024);
	 * console.log(shadowMap.getResolution());
	 * shadowMap.destroy();
	 */
	setResolution(resolution) {
		this.#isResolutionQualityFollowing = false;
		this.applyResolution(resolution);
	}

	//==============================================================================
	// 해상도 걸기. (따름을 건드리지 않는다, setResolution 과 품질 따름이 같이 쓴다)
	//==============================================================================
	/**
	 * @param { number } resolution - 깊이 텍스처 한 변의 크기.
	 * @private
	 */
	applyResolution(resolution) {
		const nextResolution = System.Math.max(1, System.Math.floor(typeof resolution === "number" && System.Number.isFinite(resolution) ? resolution : DEFAULT_SHADOW_MAP_RESOLUTION));
		const nextCharacterResolution = this.readCharacterRegionResolution(nextResolution);
		if (nextResolution === this.#resolution && nextCharacterResolution === this.#characterResolution) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.deleteFramebuffer(this.#framebuffer);
		webGL2RenderingContext.deleteTexture(this.#depthTexture);
		// 칸을 나눈 판은 장면 칸 오른쪽에 캐릭터 칸을 붙인다. (칸이 하나면 전과 같은 정사각형)
		const depthTarget = createDepthTarget(webGL2RenderingContext, nextResolution + nextCharacterResolution, System.Math.max(nextResolution, nextCharacterResolution));
		this.#framebuffer = depthTarget.framebuffer;
		this.#depthTexture = depthTarget.depthTexture;
		this.#resolution = nextResolution;
		this.#characterResolution = nextCharacterResolution;
		for (const [shadowCache, regionResolution, originX] of [[this.#shadowCache, nextResolution, 0], [this.#characterShadowCache, nextCharacterResolution, nextResolution]]) {
			deleteShadowCache(webGL2RenderingContext, shadowCache);
			shadowCache.resolution = regionResolution;
			shadowCache.originX = originX;
			shadowCache.isRegion = nextCharacterResolution > 0;
			shadowCache.isUpdateRequested = true;
		}
		// 새 텍스처에는 그린 깊이가 없다. 받는 쪽은 다음 깊이 패스까지 지금 빛으로 읽는다.
		this.#receivedLight.isDrawn = false;
		this.#receivedCharacterLight.isDrawn = false;
		this.#receivedVersion += 1;
		this.followReceivedLights();
	}

	//==============================================================================
	// 품질 항목을 따를지 설정. (유니티 빛의 'Use settings from Render Pipeline Asset' 꼴)
	// - 해 그림자 맵이 따르는 항목은 shadowResolution 과 characterShadowResolution(캐릭터 칸) 둘이다. 다른 항목은 무시한다.
	// - true 면 다음 그리기 입구에서 품질 설정의 지금 값을 다시 건다. false 면 지금 값을 그대로 둔다. 엔진이 없으면 따르지 않고 지금 값을 쓴다.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목. (QualityItem.shadowResolution, characterShadowResolution)
	 * @param { boolean } isFollowing - 따를지.
	 * @example <caption>해상도를 품질 단계에 다시 맡기기</caption>
	 * import { ShadowMap, QualityItem } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.setQualityFollowing(QualityItem.shadowResolution, true);
	 * console.log(shadowMap.isQualityFollowing(QualityItem.shadowResolution));
	 * shadowMap.destroy();
	 */
	setQualityFollowing(item, isFollowing) {
		if (item === QualityItem.characterShadowResolution) {
			this.#isCharacterResolutionQualityFollowing = isFollowing === true;
			this.#appliedCharacterQualityChangeSerial = -1;
			return;
		}
		if (item !== QualityItem.shadowResolution) {
			return;
		}
		this.#isResolutionQualityFollowing = isFollowing === true;
		if (this.#isResolutionQualityFollowing) {
			this.#appliedQualityChangeSerial = -1;
		}
	}

	//==============================================================================
	// 품질 항목을 따르는지 반환.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목.
	 * @returns { boolean } 따르면 true. (해 그림자 맵이 따르지 않는 항목이면 false)
	 */
	isQualityFollowing(item) {
		if (item === QualityItem.characterShadowResolution) {
			return this.#isCharacterResolutionQualityFollowing;
		}
		if (item !== QualityItem.shadowResolution) {
			return false;
		}
		return this.#isResolutionQualityFollowing;
	}

	//==============================================================================
	// 품질 설정 따르기. (그리기 입구에서 부른다, 엔진이 있고 바뀜 차례 번호가 달라졌을 때만 건다, ToonDrawQueue.drawShadows 와 beginRender 가 부른다)
	//==============================================================================
	/**
	 * @private
	 */
	followQualitySettings() {
		const isCharacterFollowing = this.#isCharacterShadowEnabled && this.#isCharacterResolutionQualityFollowing;
		if (!this.#isResolutionQualityFollowing && !isCharacterFollowing) {
			return;
		}
		const qualitySettings = readEngineQualitySettings();
		if (qualitySettings === null) {
			return;
		}
		const changeSerial = qualitySettings.getChangeSerial();
		const isResolutionDue = this.#isResolutionQualityFollowing && changeSerial !== this.#appliedQualityChangeSerial;
		const isCharacterDue = isCharacterFollowing && changeSerial !== this.#appliedCharacterQualityChangeSerial;
		if (!isResolutionDue && !isCharacterDue) {
			return;
		}
		if (isCharacterDue) {
			this.#appliedCharacterQualityChangeSerial = changeSerial;
			this.#characterRequestedResolution = System.Math.max(0, System.Math.floor(qualitySettings.readEffectiveValue(QualityItem.characterShadowResolution)));
		}
		if (isResolutionDue) {
			this.#appliedQualityChangeSerial = changeSerial;
		}
		this.applyResolution(isResolutionDue ? readQualityShadowResolution(qualitySettings, QualityItem.shadowResolution) : this.#resolution);
	}

	//==============================================================================
	// PCSS 빛 각반지름 설정. (라디안, 해의 겉보기 크기의 반, 클수록 가린 것에서 멀어질수록 그림자가 넓게 흐려진다)
	// - 품질 항목 shadowFilter 가 pcss16, pcss32 일 때만 쓴다. 0 ~ 0.5 로 자른다. (기본 DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS)
	//==============================================================================
	/**
	 * @param { number } lightAngularRadius - 각반지름. (라디안)
	 * @example <caption>해를 조금 더 크게</caption>
	 * import { ShadowMap } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.setLightAngularRadius(0.04);
	 * console.log(shadowMap.getLightAngularRadius());
	 * shadowMap.destroy();
	 */
	setLightAngularRadius(lightAngularRadius) {
		const nextLightAngularRadius = typeof lightAngularRadius === "number" && System.Number.isFinite(lightAngularRadius) ? System.Math.max(0, System.Math.min(0.5, lightAngularRadius)) : DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS;
		if (nextLightAngularRadius !== this.#lightAngularRadius) {
			this.#lightAngularRadius = nextLightAngularRadius;
			this.#receivedVersion += 1;
		}
	}

	//==============================================================================
	// PCSS 빛 각반지름 반환.
	//==============================================================================
	/**
	 * @returns { number } 각반지름. (라디안)
	 */
	getLightAngularRadius() {
		return this.#lightAngularRadius;
	}

	//==============================================================================
	// 그림자를 다시 그리는 방식 정하기. (ToonDrawQueue 가 따른다, 기본 ShadowUpdateMode.onChange, 정하면 다음 그리기에서 전부 다시 그린다)
	//==============================================================================
	/**
	 * @param { string } updateMode - ShadowUpdateMode.
	 * @param { number } [updateInterval] - interval 일 때 몇 프레임마다 그릴지. (기본 1, 1 보다 작으면 1)
	 * @example <caption>해 그림자를 세 프레임마다 그리기</caption>
	 * import { ShadowMap, ShadowUpdateMode } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowTarget = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowTarget.setUpdateMode(ShadowUpdateMode.interval, 3);
	 * console.log(shadowTarget.getUpdateMode(), shadowTarget.getUpdateInterval());
	 * shadowTarget.setUpdateMode(ShadowUpdateMode.everyFrame);
	 * shadowTarget.destroy();
	 */
	setUpdateMode(updateMode, updateInterval = 1) {
		for (const shadowCache of [this.#shadowCache, this.#characterShadowCache]) {
			shadowCache.updateMode = updateMode;
			shadowCache.updateInterval = System.Math.max(1, System.Math.floor(updateInterval));
			shadowCache.frameCount = 0;
			shadowCache.isUpdateRequested = true;
		}
	}

	//==============================================================================
	// 그림자를 다시 그리는 방식 반환.
	//==============================================================================
	/**
	 * @returns { string } ShadowUpdateMode.
	 */
	getUpdateMode() {
		return this.#shadowCache.updateMode;
	}

	//==============================================================================
	// interval 의 프레임 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 몇 프레임마다 그리는지. (1 이상)
	 */
	getUpdateInterval() {
		return this.#shadowCache.updateInterval;
	}

	//==============================================================================
	// 다음 그리기에서 전부 다시 그리게 하기. (드리우개 기록이 못 보는 바뀜, 예를 들어 모형의 꼭짓점을 고쳤을 때)
	//==============================================================================
	requestUpdate() {
		this.#shadowCache.isUpdateRequested = true;
		this.#characterShadowCache.isUpdateRequested = true;
	}

	//==============================================================================
	// 그림자 깊이 캐시 반환. (ToonDrawQueue 가 쓴다)
	//==============================================================================
	/**
	 * @returns { object } 캐시.
	 * @private
	 */
	getShadowCache() {
		return this.#shadowCache;
	}

	//==============================================================================
	// 캐릭터 칸의 그림자 깊이 캐시 반환. (DrawQueue3D 가 쓴다, 장면 칸과 따로라 한 칸이 바뀌어도 다른 칸을 다시 그리지 않는다)
	//==============================================================================
	/**
	 * @returns { object } 캐시.
	 * @private
	 */
	getCharacterShadowCache() {
		return this.#characterShadowCache;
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
	// 프레임버퍼 반환.
	//==============================================================================
	/**
	 * @returns { WebGLFramebuffer } 깊이 전용 프레임버퍼.
	 */
	getFramebuffer() {
		return this.#framebuffer;
	}

	//==============================================================================
	// 깊이 텍스처 반환.
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 비교 샘플링(sampler2DShadow)용 깊이 텍스처. (DEPTH_COMPONENT24, 24 비트를 비교 거르기로 거르지 못하는 기기는 DEPTH_COMPONENT16, 캐릭터 칸이 있으면 왼쪽 아래가 장면 칸이고 그 오른쪽이 캐릭터 칸이다)
	 */
	getDepthTexture() {
		return this.#depthTexture;
	}

	//==============================================================================
	// 해상도 반환.
	//==============================================================================
	/**
	 * @returns { number } 깊이 텍스처 한 변의 크기. (픽셀, 캐릭터 칸이 있으면 장면 칸 한 변)
	 */
	getResolution() {
		return this.#resolution;
	}

	//==============================================================================
	// 초점을 끊어 옮기는 월드 칸 정하기. (해 그림자 캐시용, 기본 0 은 끊지 않고 텍셀 맞춤만)
	// - 카메라를 따라 초점이 움직이면 텍셀 하나만 넘어도 빛 행렬이 바뀌어 ShadowUpdateMode.onChange 캐시가 프레임마다 다시 그린다.
	// - 칸을 주면 초점을 월드 칸(x, y, z 각각)의 배수에 맞춰 옮겨, 한 칸 안에서는 행렬이 같아 구운 판을 다시 쓴다. 덮는 너비와 깊이에 칸만큼 여유를 더해 초점 둘레가 판 밖으로 나가지 않는다.
	// - 유니티와 언리얼의 캐시드 섀도, 가상 섀도 맵의 고정 칸에 초점을 붙이는 꼴과 같은 생각이다. (원문은 읽지 못해 짐작)
	// - 텍셀 맞춤은 그 위에 그대로 걸린다. 여유가 늘어 텍셀 하나의 월드 크기는 조금 커진다.
	//==============================================================================
	/**
	 * @param { number } worldStep - 월드 칸. (월드 단위, 0 이하면 끔)
	 * @example <caption>초점을 1 미터 칸으로 끊어 옮기기</caption>
	 * import { ShadowMap, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.setFocusStep(1);
	 * shadowMap.updateLightMatrix(Vector3.create(0.2, 0, 0), Vector3.create(-0.4, -1, -0.3), 20, 0.5, 100);
	 * console.log(shadowMap.getFocusStep());
	 * shadowMap.destroy();
	 */
	setFocusStep(worldStep) {
		this.#focusStep = worldStep > 0 ? worldStep : 0;
	}

	//==============================================================================
	// 초점을 끊어 옮기는 월드 칸 반환.
	//==============================================================================
	/**
	 * @returns { number } 월드 칸. (0 이면 끔)
	 */
	getFocusStep() {
		return this.#focusStep;
	}

	//==============================================================================
	// 광원 뷰 투영 행렬 반환.
	//==============================================================================
	/**
	 * @returns { Matrix4 } 광원 뷰 투영 행렬. (updateLightMatrix 전에는 단위 행렬)
	 */
	getLightViewProjectionMatrix() {
		return this.#lightViewProjectionMatrix;
	}

	//==============================================================================
	// 그림자 치우침 정하기. (그림자 텍셀 단위, 기본 깊이 1, 노멀 1, 받는 쪽이 읽을 때 쓴다)
	// - 텍셀 하나의 월드 크기(빛 행렬의 가로 폭 / 해상도)를 곱해 월드 거리로 바꾸므로 extent 와 해상도가 바뀌어도 같은 몫으로 걸린다. (유니티 URP 의 Depth Bias, Normal Bias 와 같은 단위)
	// - 깊이 치우침은 빛 쪽으로 견줄 깊이를 당긴다. 노멀 치우침은 받는 점을 면의 노멀 쪽으로 밀어 읽는다. 둘 다 3x3 PCF 의 반지름 1.5 텍셀을 곱한다.
	// - ToonRenderer 는 여기에 기울기 비례 치우침(빛과 면이 스칠수록 커짐, 텍셀 2.5 x 기울기, 기울기는 10 까지)을 더한다.
	// - 줄이면 그림자가 붙고 제 그림자 여드름이 생기기 쉽다. 늘리면 여드름은 없어지고 그림자가 떠 보인다(피터 패닝).
	//==============================================================================
	/**
	 * @param { number } depthBias - 깊이 치우침. (텍셀 단위, 0 이상)
	 * @param { number } normalBias - 노멀 치우침. (텍셀 단위, 0 이상)
	 * @example <caption>텍셀 단위로 그림자 치우침 정하기</caption>
	 * import { ShadowMap, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.3, -1, -0.2), 20, 1, 100);
	 * shadowMap.setBias(0.5, 1.5);
	 * console.log(shadowMap.getDepthBias(), shadowMap.getNormalBias());
	 * shadowMap.destroy();
	 */
	setBias(depthBias, normalBias) {
		const nextDepthBias = System.Math.max(0, depthBias);
		const nextNormalBias = System.Math.max(0, normalBias);
		if (nextDepthBias !== this.#depthBias || nextNormalBias !== this.#normalBias) {
			this.#depthBias = nextDepthBias;
			this.#normalBias = nextNormalBias;
			this.#receivedVersion += 1;
		}
	}

	//==============================================================================
	// 깊이 치우침 반환.
	//==============================================================================
	/**
	 * @returns { number } 깊이 치우침. (그림자 텍셀 단위, 기본 1)
	 */
	getDepthBias() {
		return this.#depthBias;
	}

	//==============================================================================
	// 노멀 치우침 반환.
	//==============================================================================
	/**
	 * @returns { number } 노멀 치우침. (그림자 텍셀 단위, 기본 1)
	 */
	getNormalBias() {
		return this.#normalBias;
	}

	//==============================================================================
	// 파괴. (프레임버퍼와 깊이 텍스처, 구운 판을 지운다)
	//==============================================================================
	destroy() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.deleteFramebuffer(this.#framebuffer);
		webGL2RenderingContext.deleteTexture(this.#depthTexture);
		deleteShadowCache(webGL2RenderingContext, this.#shadowCache);
		deleteShadowCache(webGL2RenderingContext, this.#characterShadowCache);
	}
}


//==============================================================================
// 그림자 아틀라스. (점광과 스포트라이트의 실시간 그림자를 깊이 텍스처 한 장에 칸으로 나눠 담는다)
// - 유니티 URP 의 추가 빛 그림자 아틀라스 꼴이다. 스포트라이트는 원근 그림자 맵 한 칸, 점광은 큐브 여섯 면을 칸 여섯에 (면마다 90 도 원근) 그린다.
// - updateLights(빛 목록) 이 castsShadow 가 true 인 빛을 SHADOW_ATLAS_MAXIMUM_LIGHTS 까지 골라 칸을 나누고 칸마다 보기와 투영을 셈한다.
//   빛은 ToonLightSet.setPointLights 의 꼴이다. { position, direction (있으면 스포트라이트), outerConeAngle, range (먼 거리, 0 이면 30), shadowNear (가까운 거리, readPointLightShadowNear), castsShadow }
//   가까운 거리의 하한은 0.001 과 range x 0.01 가운데 작은 쪽, 주지 않으면 0.05 와 range x 0.05 가운데 작은 쪽, 먼 거리는 range 와 가까운 거리 + range x 0.01 가운데 큰 쪽이다. (유니티 그림자 Near Plane 꼴, 아주 작은 빛도 둘레가 잘리지 않는다)
//   목록에서의 차례(lightIndex)를 적어 두어, ToonRenderer 가 그 점광에 이 그림자를 붙인다. (아틀라스는 기본 빛 묶음의 점광 목록으로 짓는다)
// - 칸 크기는 유니티 URP 기본과 같이 정한다. 칸마다 tileResolution(기본 1024, URP 추가 빛 그림자 해상도 단계 High 의 기본값이고 빛의 기본 단계가 High)을 바라고,
//   아틀라스(기본 2048, URP 기본)에 다 들어가지 않으면 다 들어갈 때까지 칸 한 변을 반씩 줄인다. (URP 의 shadowSlicesScaleFactor 를 두 배씩)
//   칸은 한 변 gridSize 의 격자에 차례로 놓는다. (gridSize = 내림(해상도 / 칸 한 변)) 점광 하나(여섯 칸)면 512, 스포트라이트 하나면 1024 다.
// - 그리기: beginRender() 로 판을 비우고, 칸마다 beginTile(칸 번호) 로 뷰포트를 그 칸에 건 뒤 getTile(칸 번호).viewProjectionMatrix 로 깊이를 그린다. (ToonRenderer.beginShadowAtlasPass 와 setShadowAtlasTile 이 이 차례를 한다)
// - 받기: 셰이더는 빛의 자리에서 면으로의 쪽으로 점광의 면을 고르고(가장 큰 축), 앞쪽, 위쪽, 오른쪽 바탕과 가까운 거리, 먼 거리로 칸 안 자리와 깊이를 셈해 3x3 PCF 로 견준다.
//   받는 자리는 노멀 쪽으로 그 거리의 칸 텍셀 (1 + 3 x (1 - dot(N, L))) 개만큼 밀어 견준다. (빛에 비스듬한 면일수록 크게, 빛과 그늘 경계의 톱니 같은 그림자 여드름을 막는다)
// - 받는 쪽 따라가기: 아틀라스도 ShadowMap 처럼 한 번만 걸면 된다. updateLights 로 빛을 옮기면 받는 렌더러가 그 칸에 깊이를 그린 다음 프레임부터 따라간다.
//   빛의 자리와 칸 나눔은 깊이를 마지막으로 그린 때의 것으로 읽고, 빛 목록에서의 차례(lightIndex)는 지금 목록을 따른다.
//   빛의 수나 종류가 바뀌어 칸 나눔이 달라지면 갱신 방식과 상관없이 다음 그리기에서 다시 그린다. 그때까지는 자리가 그대로인 빛의 그림자만 읽는다.
//==============================================================================
/**
 * @example <caption>점광 하나와 스포트라이트 하나의 그림자 칸 짓기</caption>
 * import { ShadowAtlas } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const shadowAtlas = new ShadowAtlas(webGL2RenderingContext, 2048);
 * shadowAtlas.updateLights([
 * 	{ position: [0, 3, 0], range: 8, castsShadow: true },
 * 	{ position: [2, 4, 1], direction: [0, -1, 0], outerConeAngle: 0.5, range: 10, castsShadow: true },
 * ]);
 * const tileCount = shadowAtlas.getTileCount();
 * const firstTile = shadowAtlas.getTile(0);
 * console.log(tileCount, shadowAtlas.getGridSize(), firstTile.size);
 * shadowAtlas.destroy();
 */
export class ShadowAtlas extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { WebGLFramebuffer } */ #framebuffer;
	/** @private @type { WebGLTexture } */ #depthTexture;
	/** @private @type { number } */ #resolution;
	/** @private @type { number } */ #tileResolution; // 칸마다 바라는 한 변. (픽셀)
	/** @private @type { number } */ #gridSize; // 격자 한 변의 칸 수.
	/** @private @type { number } */ #tileSize; // 칸 한 변. (픽셀)
	/** @private @type { Array<object> } */ #lights; // { lightIndex, position, forward, up, tangent (0 이면 점광), near, far, firstTile }
	/** @private @type { Array<object> } */ #tiles; // { viewProjectionMatrix, relativeViewProjectionMatrix, position, x, y, size }
	/** @private @type { object } */ #shadowCache; // 갱신 방식과 구운 판. (createShadowCache)
	/** @private @type { object } */ #receivedLayout; // 받는 쪽이 읽을 빛과 칸 나눔. ({ lights, gridSize, tileSize, isDrawn }, 깊이를 마지막으로 그린 때의 것, 그린 적이 없으면 지금 것)
	/** @private @type { number } */ #receivedVersion; // 받는 쪽이 읽는 값이 바뀔 때마다 오르는 번호.
	/** @private @type { boolean } */ #isResolutionQualityFollowing; // 한 변이 품질 항목 localShadowResolution 을 따르는지. (주지 않고 지으면 따름, setResolution 을 부르면 끈다)
	/** @private @type { boolean } */ #isTileResolutionQualityFollowing; // 칸 한 변이 품질 항목 localShadowTileResolution 을 따르는지.
	/** @private @type { number } */ #appliedQualityChangeSerial; // 마지막으로 건 품질 설정의 바뀜 차례 번호. (-1 이면 다음에 건다)

	//==============================================================================
	// 생성. (깊이 텍스처와 컬러 없는 프레임버퍼, 앞의 묶음은 돌린다)
	// - 한 변과 칸 한 변을 주지 않으면 품질 항목 localShadowResolution, localShadowTileResolution 을 따른다. (엔진이 없으면 2048, 1024, 주면 따르지 않고 그 값)
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { number } [resolution] - 아틀라스 한 변의 크기. (픽셀, 주지 않으면 품질 항목 localShadowResolution, 엔진이 없으면 2048)
	 * @param { number } [tileResolution] - 칸마다 바라는 한 변. (픽셀, 주지 않으면 품질 항목 localShadowTileResolution, 엔진이 없으면 1024, 다 들어가지 않으면 반씩 줄인다)
	 */
	constructor(webGL2RenderingContext, resolution = undefined, tileResolution = undefined) {
		super();
		this.#isResolutionQualityFollowing = resolution === undefined;
		this.#isTileResolutionQualityFollowing = tileResolution === undefined;
		this.#appliedQualityChangeSerial = -1;
		const qualitySettings = resolution === undefined || tileResolution === undefined ? readEngineQualitySettings() : null;
		if (resolution === undefined) {
			resolution = qualitySettings !== null ? readQualityShadowResolution(qualitySettings, QualityItem.localShadowResolution) : DEFAULT_SHADOW_ATLAS_RESOLUTION;
		}
		if (tileResolution === undefined) {
			tileResolution = qualitySettings !== null ? readQualityShadowResolution(qualitySettings, QualityItem.localShadowTileResolution) : DEFAULT_SHADOW_ATLAS_TILE_RESOLUTION;
		}
		if (qualitySettings !== null) {
			this.#appliedQualityChangeSerial = qualitySettings.getChangeSerial();
		}
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#resolution = resolution;
		this.#tileResolution = System.Math.max(1, System.Math.min(tileResolution, resolution));
		const depthTarget = createDepthTarget(webGL2RenderingContext, resolution);
		this.#framebuffer = depthTarget.framebuffer;
		this.#depthTexture = depthTarget.depthTexture;
		this.#gridSize = 1;
		this.#tileSize = resolution;
		this.#lights = [];
		this.#tiles = [];
		this.#shadowCache = createShadowCache(resolution);
		this.#receivedLayout = { lights: this.#lights, gridSize: this.#gridSize, tileSize: this.#tileSize, isDrawn: false };
		this.#receivedVersion = 0;
	}

	//==============================================================================
	// 빛 목록으로 칸 나누기. (castsShadow 가 true 인 것을 SHADOW_ATLAS_MAXIMUM_LIGHTS 까지, 스포트라이트 한 칸, 점광 여섯 칸)
	// - 이 아틀라스를 받는 렌더러(ToonRenderer.setLocalShadows, LightEnvironment.setShadowAtlas)는 다시 걸지 않아도 된다. 이 칸에 깊이를 그린 다음 프레임부터 스스로 따라간다.
	// - 깊이를 그리기(DrawQueue3D.drawLocalShadows, Renderer3D.beginShadowAtlasPass, beginRender) 전에 부른다.
	//==============================================================================
	/**
	 * @param { Array<object> } pointLights - ToonLightSet.setPointLights 의 꼴의 배열. (getPointLights 를 그대로 주면 된다)
	 */
	updateLights(pointLights) {
		this.#lights = [];
		let tileCount = 0;
		for (let lightIndex = 0; lightIndex < pointLights.length; ++lightIndex) {
			const pointLight = pointLights[lightIndex];
			if (pointLight.castsShadow !== true || this.#lights.length >= SHADOW_ATLAS_MAXIMUM_LIGHTS) {
				continue;
			}
			const near = readPointLightShadowNear(pointLight.shadowNear, pointLight.range);
			const far = readPointLightShadowFar(near, pointLight.range);
			const direction = pointLight.direction !== undefined && pointLight.direction !== null ? normalizeDirection(pointLight.direction) : null;
			const light = { lightIndex: lightIndex, position: pointLight.position.slice(), forward: [0, 0, 1], up: [0, 1, 0], tangent: 0, near: near, far: far, firstTile: tileCount };
			if (direction !== null) {
				const outerConeAngle = pointLight.outerConeAngle !== undefined ? pointLight.outerConeAngle : System.Math.PI / 4;
				const helper = System.Math.abs(direction[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0];
				const along = helper[0] * direction[0] + helper[1] * direction[1] + helper[2] * direction[2];
				light.forward = direction;
				light.up = normalizeDirection([helper[0] - direction[0] * along, helper[1] - direction[1] * along, helper[2] - direction[2] * along]);
				light.tangent = System.Math.tan(System.Math.min(System.Math.max(0.01, outerConeAngle) + 0.05, 1.45));
				tileCount += 1;
			}
			else {
				tileCount += 6;
			}
			this.#lights.push(light);
		}
		this.layoutTiles();
	}

	//==============================================================================
	// 빛 목록으로 칸 크기와 자리 셈하기. (updateLights 와 해상도를 바꿀 때)
	//==============================================================================
	/**
	 * @private
	 */
	layoutTiles() {
		let tileCount = 0;
		for (const light of this.#lights) {
			tileCount += light.tangent > 0 ? 1 : 6;
		}
		let tileSize = this.#tileResolution;
		while (tileSize > 1 && tileCount > System.Math.floor(this.#resolution / tileSize) * System.Math.floor(this.#resolution / tileSize)) {
			tileSize = System.Math.floor(tileSize / 2);
		}
		this.#tileSize = tileSize;
		this.#gridSize = System.Math.max(1, System.Math.floor(this.#resolution / tileSize));
		this.#tiles = [];
		for (const light of this.#lights) {
			if (light.tangent > 0) {
				this.#tiles.push(this.createTile(light.position, light.forward, light.up, light.tangent, light.near, light.far));
				continue;
			}
			for (let faceIndex = 0; faceIndex < 6; ++faceIndex) {
				this.#tiles.push(this.createTile(light.position, CUBE_FACE_FORWARDS[faceIndex], CUBE_FACE_UPS[faceIndex], 1, light.near, light.far));
			}
		}
		this.followReceivedLayout();
	}

	//==============================================================================
	// 칸을 다시 나눈 뒤 받는 빛 맞추기. (깊이를 그린 적이 없으면 지금 칸 나눔 그대로, 있으면 그린 때의 자리를 두고 빛 목록에서의 차례만 지금 것으로)
	// - 칸 나눔이 같으면 같은 차례의 칸이 같은 빛이다. 다르면 자리와 꼴이 그대로인 빛만 남기고 다음 그리기에서 다시 그리게 한다. (옛 깊이를 다른 빛의 그림자로 읽지 않게)
	//==============================================================================
	/**
	 * @private
	 */
	followReceivedLayout() {
		const receivedLayout = this.#receivedLayout;
		const lights = this.#lights;
		if (!receivedLayout.isDrawn) {
			if (!this.isReceivedLayoutCurrent()) {
				this.#receivedVersion += 1;
			}
			receivedLayout.lights = lights;
			receivedLayout.gridSize = this.#gridSize;
			receivedLayout.tileSize = this.#tileSize;
			return;
		}
		const drawnLights = receivedLayout.lights;
		if (drawnLights.length === lights.length && receivedLayout.gridSize === this.#gridSize && receivedLayout.tileSize === this.#tileSize && drawnLights.every((drawnLight, slot) => drawnLight.firstTile === lights[slot].firstTile && (drawnLight.tangent > 0) === (lights[slot].tangent > 0))) {
			for (let slot = 0; slot < drawnLights.length; ++slot) {
				if (drawnLights[slot].lightIndex !== lights[slot].lightIndex) {
					drawnLights[slot].lightIndex = lights[slot].lightIndex;
					this.#receivedVersion += 1;
				}
			}
			return;
		}
		this.#shadowCache.isUpdateRequested = true;
		let isChanged = false;
		const keptLights = drawnLights.filter((drawnLight) => {
			const light = lights.find((candidate) => isSameAtlasLightView(drawnLight, candidate));
			isChanged = isChanged || light === undefined || light.lightIndex !== drawnLight.lightIndex;
			if (light !== undefined) {
				drawnLight.lightIndex = light.lightIndex;
			}
			return light !== undefined;
		});
		if (isChanged) {
			receivedLayout.lights = keptLights;
			this.#receivedVersion += 1;
		}
	}

	//==============================================================================
	// 받는 쪽이 읽는 빛과 칸 나눔이 지금 것과 같은지.
	//==============================================================================
	/**
	 * @returns { boolean } 모두 같으면 true.
	 * @private
	 */
	isReceivedLayoutCurrent() {
		const receivedLayout = this.#receivedLayout;
		const lights = this.#lights;
		return receivedLayout.gridSize === this.#gridSize && receivedLayout.tileSize === this.#tileSize && receivedLayout.lights.length === lights.length
			&& (receivedLayout.lights === lights || receivedLayout.lights.every((receivedLight, slot) => receivedLight.lightIndex === lights[slot].lightIndex && receivedLight.firstTile === lights[slot].firstTile && isSameAtlasLightView(receivedLight, lights[slot])));
	}

	//==============================================================================
	// 칸 하나 짓기. (지금까지 지은 칸 수로 격자 자리를 정하고, 바탕 보기 행렬과 원근 투영을 곱한다)
	//==============================================================================
	/**
	 * @param { Array<number> } position - 빛의 자리.
	 * @param { Array<number> } forward - 보는 쪽.
	 * @param { Array<number> } up - 위쪽.
	 * @param { number } tangent - 반각의 탄젠트. (점광 면은 1, 90 도)
	 * @param { number } near - 가까운 거리.
	 * @param { number } far - 먼 거리.
	 * @returns { object } { viewProjectionMatrix, relativeViewProjectionMatrix (빛의 자리를 원점에 둔 것, 카메라 상대 렌더링), position (빛의 64 비트 자리), x, y, size }
	 */
	createTile(position, forward, up, tangent, near, far) {
		const tileIndex = this.#tiles.length;
		const projectionMatrix = Matrix4.createPerspective(2 * System.Math.atan(tangent), 1, near, far);
		const viewProjectionMatrix = projectionMatrix.clone();
		viewProjectionMatrix.multiply(createBasisViewMatrix(position, forward, up));
		const relativeViewProjectionMatrix = projectionMatrix;
		relativeViewProjectionMatrix.multiply(createBasisViewMatrix(ZERO_POSITION, forward, up));
		return { viewProjectionMatrix: viewProjectionMatrix, relativeViewProjectionMatrix: relativeViewProjectionMatrix, position: position.slice(), x: (tileIndex % this.#gridSize) * this.#tileSize, y: System.Math.floor(tileIndex / this.#gridSize) * this.#tileSize, size: this.#tileSize };
	}

	//==============================================================================
	// 깊이 패스 시작. (프레임버퍼를 묶고 판 전체를 비운다, 칸마다 beginTile, ToonDrawQueue 가 캐시를 쓸 때는 구운 판에 그리거나 구운 판을 옮겨 그 위에 덧그린다)
	// - 이 아틀라스를 받는 렌더러는 이때의 빛 자리와 칸 나눔으로 깊이를 읽는다. updateLights 를 먼저 부르고 이 함수를 부른다.
	//==============================================================================
	beginRender() {
		this.followQualitySettings();
		bindShadowTarget(this.#webGL2RenderingContext, this.#shadowCache, this.#framebuffer);
		const receivedLayout = this.#receivedLayout;
		if (!this.isReceivedLayoutCurrent()) {
			this.#receivedVersion += 1;
		}
		receivedLayout.lights = this.#lights;
		receivedLayout.gridSize = this.#gridSize;
		receivedLayout.tileSize = this.#tileSize;
		receivedLayout.isDrawn = true;
	}

	//==============================================================================
	// 받는 쪽이 읽을 빛과 칸 나눔 반환. (깊이를 마지막으로 그린 때의 것, 판을 지은 뒤 그린 적이 없으면 지금 것)
	//==============================================================================
	/**
	 * @returns { object } { lights (getLights 와 같은 꼴), gridSize, tileSize (픽셀) }. (담아 둔 객체, 고치지 않는다)
	 * @private
	 */
	getReceivedLayout() {
		return this.#receivedLayout;
	}

	//==============================================================================
	// 받는 쪽이 읽는 값의 번호 반환. (빛, 칸 나눔, 깊이 텍스처가 바뀔 때마다 오른다, 렌더러가 다시 읽을지 가른다)
	//==============================================================================
	/**
	 * @returns { number } 번호.
	 * @private
	 */
	getReceivedVersion() {
		return this.#receivedVersion;
	}

	//==============================================================================
	// 한 변과 칸 한 변 바꾸기. (깊이 판과 구운 판을 지운 뒤 새 크기로 다시 짓고 지금 빛 목록으로 칸을 다시 나눈다, 다음 그리기에서 전부 다시 그린다)
	// - 부르면 품질 항목 localShadowResolution, localShadowTileResolution 을 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	// - 깊이 텍스처가 새것이 된다. 이 아틀라스를 받는 렌더러는 다음 프레임을 시작할 때 새 텍스처와 칸으로 바꿔 든다.
	//==============================================================================
	/**
	 * @param { number } resolution - 아틀라스 한 변의 크기. (픽셀, 소수는 버리고 1 이상)
	 * @param { number } [tileResolution] - 칸마다 바라는 한 변. (픽셀, 기본은 지금 값, 한 변을 넘으면 한 변)
	 * @example <caption>점광 그림자 아틀라스를 1024 와 512 로 줄이기</caption>
	 * import { ShadowAtlas } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowAtlas = new ShadowAtlas(webGL2RenderingContext, 2048, 1024);
	 * shadowAtlas.updateLights([{ position: [0, 3, 0], range: 8, castsShadow: true }]);
	 * shadowAtlas.setResolution(1024, 512);
	 * console.log(shadowAtlas.getResolution(), shadowAtlas.getTileResolution(), shadowAtlas.getTileSize());
	 * shadowAtlas.destroy();
	 */
	setResolution(resolution, tileResolution = this.#tileResolution) {
		this.#isResolutionQualityFollowing = false;
		this.#isTileResolutionQualityFollowing = false;
		this.applyResolution(resolution, tileResolution);
	}

	//==============================================================================
	// 한 변과 칸 한 변 걸기. (따름을 건드리지 않는다, setResolution 과 품질 따름이 같이 쓴다)
	//==============================================================================
	/**
	 * @param { number } resolution - 아틀라스 한 변.
	 * @param { number } tileResolution - 칸마다 바라는 한 변.
	 * @private
	 */
	applyResolution(resolution, tileResolution) {
		const nextResolution = System.Math.max(1, System.Math.floor(typeof resolution === "number" && System.Number.isFinite(resolution) ? resolution : DEFAULT_SHADOW_ATLAS_RESOLUTION));
		const requestedTileResolution = System.Math.floor(typeof tileResolution === "number" && System.Number.isFinite(tileResolution) ? tileResolution : DEFAULT_SHADOW_ATLAS_TILE_RESOLUTION);
		const nextTileResolution = System.Math.max(1, System.Math.min(requestedTileResolution, nextResolution));
		if (nextResolution === this.#resolution && nextTileResolution === this.#tileResolution) {
			return;
		}
		if (nextResolution !== this.#resolution) {
			const webGL2RenderingContext = this.#webGL2RenderingContext;
			webGL2RenderingContext.deleteFramebuffer(this.#framebuffer);
			webGL2RenderingContext.deleteTexture(this.#depthTexture);
			deleteShadowCache(webGL2RenderingContext, this.#shadowCache);
			const depthTarget = createDepthTarget(webGL2RenderingContext, nextResolution);
			this.#framebuffer = depthTarget.framebuffer;
			this.#depthTexture = depthTarget.depthTexture;
			this.#resolution = nextResolution;
			this.#shadowCache.resolution = nextResolution;
			// 새 텍스처에는 그린 깊이가 없다. 받는 쪽은 다음 깊이 패스까지 지금 칸 나눔으로 읽는다.
			this.#receivedLayout.isDrawn = false;
			this.#receivedVersion += 1;
		}
		this.#tileResolution = nextTileResolution;
		this.#shadowCache.isUpdateRequested = true;
		this.layoutTiles();
	}

	//==============================================================================
	// 품질 항목을 따를지 설정. (유니티 빛의 'Use settings from Render Pipeline Asset' 꼴)
	// - 점광 그림자 아틀라스가 따르는 항목은 localShadowResolution, localShadowTileResolution 둘이다. 다른 항목은 무시한다.
	// - true 면 다음 그리기 입구에서 품질 설정의 지금 값을 다시 건다. false 면 지금 값을 그대로 둔다. 엔진이 없으면 따르지 않고 지금 값을 쓴다.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목. (QualityItem.localShadowResolution, QualityItem.localShadowTileResolution)
	 * @param { boolean } isFollowing - 따를지.
	 * @example <caption>아틀라스 크기를 품질 단계에 다시 맡기기</caption>
	 * import { ShadowAtlas, QualityItem } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowAtlas = new ShadowAtlas(webGL2RenderingContext, 1024, 512);
	 * shadowAtlas.setQualityFollowing(QualityItem.localShadowResolution, true);
	 * shadowAtlas.setQualityFollowing(QualityItem.localShadowTileResolution, true);
	 * console.log(shadowAtlas.isQualityFollowing(QualityItem.localShadowResolution));
	 * shadowAtlas.destroy();
	 */
	setQualityFollowing(item, isFollowing) {
		if (item === QualityItem.localShadowResolution) {
			this.#isResolutionQualityFollowing = isFollowing === true;
		}
		else if (item === QualityItem.localShadowTileResolution) {
			this.#isTileResolutionQualityFollowing = isFollowing === true;
		}
		else {
			return;
		}
		if (isFollowing === true) {
			this.#appliedQualityChangeSerial = -1;
		}
	}

	//==============================================================================
	// 품질 항목을 따르는지 반환.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목.
	 * @returns { boolean } 따르면 true. (아틀라스가 따르지 않는 항목이면 false)
	 */
	isQualityFollowing(item) {
		if (item === QualityItem.localShadowResolution) {
			return this.#isResolutionQualityFollowing;
		}
		if (item === QualityItem.localShadowTileResolution) {
			return this.#isTileResolutionQualityFollowing;
		}
		return false;
	}

	//==============================================================================
	// 품질 설정 따르기. (그리기 입구에서 부른다, 엔진이 있고 바뀜 차례 번호가 달라졌을 때만 건다, ToonDrawQueue.drawLocalShadows 와 beginRender 가 부른다)
	//==============================================================================
	/**
	 * @private
	 */
	followQualitySettings() {
		if (!this.#isResolutionQualityFollowing && !this.#isTileResolutionQualityFollowing) {
			return;
		}
		const qualitySettings = readEngineQualitySettings();
		if (qualitySettings === null) {
			return;
		}
		const changeSerial = qualitySettings.getChangeSerial();
		if (changeSerial === this.#appliedQualityChangeSerial) {
			return;
		}
		this.#appliedQualityChangeSerial = changeSerial;
		const resolution = this.#isResolutionQualityFollowing ? readQualityShadowResolution(qualitySettings, QualityItem.localShadowResolution) : this.#resolution;
		const tileResolution = this.#isTileResolutionQualityFollowing ? readQualityShadowResolution(qualitySettings, QualityItem.localShadowTileResolution) : this.#tileResolution;
		this.applyResolution(resolution, tileResolution);
	}

	//==============================================================================
	// 그림자를 다시 그리는 방식 정하기. (ToonDrawQueue 가 따른다, 기본 ShadowUpdateMode.onChange, 정하면 다음 그리기에서 전부 다시 그린다)
	//==============================================================================
	/**
	 * @param { string } updateMode - ShadowUpdateMode.
	 * @param { number } [updateInterval] - interval 일 때 몇 프레임마다 그릴지. (기본 1, 1 보다 작으면 1)
	 * @example <caption>점광 그림자를 세 프레임마다 그리기</caption>
	 * import { ShadowAtlas, ShadowUpdateMode } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const shadowTarget = new ShadowAtlas(webGL2RenderingContext, 1024);
	 * shadowTarget.setUpdateMode(ShadowUpdateMode.interval, 3);
	 * console.log(shadowTarget.getUpdateMode(), shadowTarget.getUpdateInterval());
	 * shadowTarget.setUpdateMode(ShadowUpdateMode.everyFrame);
	 * shadowTarget.destroy();
	 */
	setUpdateMode(updateMode, updateInterval = 1) {
		const shadowCache = this.#shadowCache;
		shadowCache.updateMode = updateMode;
		shadowCache.updateInterval = System.Math.max(1, System.Math.floor(updateInterval));
		shadowCache.frameCount = 0;
		shadowCache.isUpdateRequested = true;
	}

	//==============================================================================
	// 그림자를 다시 그리는 방식 반환.
	//==============================================================================
	/**
	 * @returns { string } ShadowUpdateMode.
	 */
	getUpdateMode() {
		return this.#shadowCache.updateMode;
	}

	//==============================================================================
	// interval 의 프레임 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 몇 프레임마다 그리는지. (1 이상)
	 */
	getUpdateInterval() {
		return this.#shadowCache.updateInterval;
	}

	//==============================================================================
	// 다음 그리기에서 전부 다시 그리게 하기. (드리우개 기록이 못 보는 바뀜, 예를 들어 모형의 꼭짓점을 고쳤을 때)
	//==============================================================================
	requestUpdate() {
		this.#shadowCache.isUpdateRequested = true;
	}

	//==============================================================================
	// 그림자 깊이 캐시 반환. (ToonDrawQueue 가 쓴다)
	//==============================================================================
	/**
	 * @returns { object } 캐시.
	 * @private
	 */
	getShadowCache() {
		return this.#shadowCache;
	}

	//==============================================================================
	// 칸 하나에 뷰포트 걸기.
	//==============================================================================
	/**
	 * @param { number } tileIndex - 칸 번호. (0 ~ getTileCount() - 1)
	 */
	beginTile(tileIndex) {
		const tile = this.#tiles[tileIndex];
		this.#webGL2RenderingContext.viewport(tile.x, tile.y, tile.size, tile.size);
	}

	//==============================================================================
	// 그림자를 받는 빛 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 칸을 받은 빛 수. (0 ~ SHADOW_ATLAS_MAXIMUM_LIGHTS)
	 */
	getLightCount() {
		return this.#lights.length;
	}

	//==============================================================================
	// 그림자를 받는 빛 반환. (셰이더에 올릴 값)
	//==============================================================================
	/**
	 * @returns { Array<object> } { lightIndex (빛 목록의 차례), position, forward, up, tangent (0 이면 점광), near, far, firstTile } 의 배열.
	 */
	getLights() {
		return this.#lights;
	}

	//==============================================================================
	// 칸 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 지은 칸 수. (스포트라이트 하나, 점광 여섯)
	 */
	getTileCount() {
		return this.#tiles.length;
	}

	//==============================================================================
	// 칸 반환.
	//==============================================================================
	/**
	 * @param { number } tileIndex - 칸 번호.
	 * @returns { object } { viewProjectionMatrix (Matrix4), relativeViewProjectionMatrix (Matrix4, 빛의 자리 position 을 원점에 둔 것), position ([x, y, z] 64 비트), x, y, size (픽셀) }
	 */
	getTile(tileIndex) {
		return this.#tiles[tileIndex];
	}

	//==============================================================================
	// 격자 한 변의 칸 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 격자 한 변의 칸 수.
	 */
	getGridSize() {
		return this.#gridSize;
	}

	//==============================================================================
	// 칸마다 바라는 한 변 반환. (픽셀, 생성 때 준 값)
	//==============================================================================
	/**
	 * @returns { number } 칸마다 바라는 한 변. (픽셀)
	 */
	getTileResolution() {
		return this.#tileResolution;
	}

	//==============================================================================
	// 칸 한 변 반환. (픽셀)
	//==============================================================================
	/**
	 * @returns { number } 칸 한 변. (픽셀)
	 */
	getTileSize() {
		return this.#tileSize;
	}

	//==============================================================================
	// 해상도 반환.
	//==============================================================================
	/**
	 * @returns { number } 아틀라스 한 변. (픽셀)
	 */
	getResolution() {
		return this.#resolution;
	}

	//==============================================================================
	// 깊이 텍스처 반환. (비교 샘플링 sampler2DShadow)
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 아틀라스의 깊이 텍스처.
	 */
	getDepthTexture() {
		return this.#depthTexture;
	}

	//==============================================================================
	// 프레임버퍼 반환.
	//==============================================================================
	/**
	 * @returns { WebGLFramebuffer } 아틀라스의 깊이 프레임버퍼.
	 */
	getFramebuffer() {
		return this.#framebuffer;
	}

	//==============================================================================
	// 파괴. (프레임버퍼와 깊이 텍스처, 구운 판을 지운다)
	//==============================================================================
	destroy() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		webGL2RenderingContext.deleteFramebuffer(this.#framebuffer);
		webGL2RenderingContext.deleteTexture(this.#depthTexture);
		deleteShadowCache(webGL2RenderingContext, this.#shadowCache);
	}
}


//==============================================================================
// 아틀라스의 두 빛이 같은 깊이를 그리는지. (자리, 보는 쪽, 위쪽, 반각, 가깝고 먼 거리, 빛 목록에서의 차례와 칸 번호는 보지 않는다)
//==============================================================================
/**
 * @param { object } first - ShadowAtlas.getLights 의 빛.
 * @param { object } second - 견줄 빛.
 * @returns { boolean } 같으면 true.
 */
function isSameAtlasLightView(first, second) {
	return first.tangent === second.tangent && first.near === second.near && first.far === second.far && isSameNumbers(first.position, second.position) && isSameNumbers(first.forward, second.forward) && isSameNumbers(first.up, second.up);
}

//==============================================================================
// 3 수 벡터 길이를 1 로. (길이 0 이면 아래쪽)
//==============================================================================
/**
 * @param { Array<number> } direction - [x, y, z]
 * @returns { Array<number> } 길이 1 인 [x, y, z].
 */
function normalizeDirection(direction) {
	const length = System.Math.hypot(direction[0], direction[1], direction[2]);
	if (length <= 0) {
		return [0, -1, 0];
	}
	return [direction[0] / length, direction[1] / length, direction[2] / length];
}
