//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { chooseSampleCount, readSupportedSampleCountList } from "./graphic/samplecount.js";


//==============================================================================
// 품질 단계. (두 엔진 같은 이름, 러스트 판 QualityLevel)
// - 보통이 지금 엔진의 처음 값이다. 두 엔진 모두 보통으로 시작한다. (EngineConfiguration.qualityLevel)
//==============================================================================
export const QualityLevel = System.Object.freeze({
	low: "low", // 낮음. (그림자, 점광 그림자, 화면 MSAA 를 끄고 렌더 배율을 줄인다. 유니티 URP 템플릿 Mobile, 언리얼 단계 0 에서 1 쯤)
	medium: "medium", // 보통. (지금 엔진의 처음 값 그대로, 두 엔진 기본)
	high: "high", // 높음. (후처리 MSAA, 모서리 어둠, PCSS 를 켠다. 유니티 URP 템플릿 PC, 언리얼 Epic 쯤)
	ultra: "ultra", // 최고. (모두 켜고 가장 높은 값, 언리얼 Cinematic 쯤)
});


//==============================================================================
// 품질 항목. (QualitySettings 가 단계마다 값을 쥐는 설정 항목, 글 값은 항목 이름과 같고 JSON 키로도 쓴다)
//==============================================================================
export const QualityItem = System.Object.freeze({
	maxRenderPixelRatio: "maxRenderPixelRatio", // 기기 픽셀 비율 상한. (수, 0 이면 제한 없음, ViewManager.setMaxRenderPixelRatio 와 같은 뜻)
	renderScale: "renderScale", // 3D 렌더 배율. (수, 0.05 ~ 4, UI 는 그대로)
	screenMsaaSampleCount: "screenMsaaSampleCount", // 화면 MSAA 표본 수. (0, 2, 4, 8)
	postProcessMsaaSampleCount: "postProcessMsaaSampleCount", // 툰 후처리 장면 판 MSAA 표본 수. (0, 2, 4, 8)
	fxaa: "fxaa", // 툰 후처리 FXAA. (참, 거짓)
	shadowEnabled: "shadowEnabled", // 해 그림자를 그릴지. (참, 거짓. 게임이 지은 그림자를 그리고 끄는 것이고 그림자를 새로 짓지는 않는다)
	shadowResolution: "shadowResolution", // 해 그림자 맵 한 변. (정수 픽셀, 16 ~ 16384)
	shadowFilter: "shadowFilter", // 해 그림자 거르기. (ShadowFilter)
	localShadowEnabled: "localShadowEnabled", // 점광 그림자를 그릴지. (참, 거짓)
	localShadowResolution: "localShadowResolution", // 점광 그림자 아틀라스 한 변. (정수 픽셀, 16 ~ 16384)
	localShadowTileResolution: "localShadowTileResolution", // 점광 그림자 아틀라스 칸 한 변. (정수 픽셀, 16 ~ 16384)
	characterShadowResolution: "characterShadowResolution", // 캐릭터 그림자 맵 칸 한 변. (정수 픽셀, 0 이면 끔, 16 ~ 16384, 게임이 켠 칸(ShadowMap.setCharacterShadowEnabled)의 크기를 정하고 끄는 것이고 칸을 켜는 것은 게임 몫)
	pointLightLimit: "pointLightLimit", // 물체 하나가 받는 점광 수. (정수, 0 ~ 8, 장면이 드는 점광 수는 줄이지 않는다)
	environmentReflection: "environmentReflection", // 환경맵의 반사를 읽을지. (참, 거짓. 거짓이면 반사 큐브를 짓지 않고 환경의 확산 빛으로 대신한다. 환경맵을 거는 것은 게임 몫)
	environmentReflectionResolution: "environmentReflectionResolution", // 환경 반사 큐브 한 변. (정수 픽셀, 16 ~ 1024, 2 의 거듭제곱으로 내린다)
	reflectionProbeBlending: "reflectionProbeBlending", // 반사 프로브를 화소마다 섞을지. (참, 거짓. 거짓이면 물체 가운데가 든 프로브 하나만 비춘다)
	reflectionProbeBoxProjection: "reflectionProbeBoxProjection", // 반사 프로브의 상자 투영. (참, 거짓. 거짓이면 비친 벽이 물체의 자리를 따라 움직이지 않는다)
	lightmapHdr: "lightmapHdr", // 라이트맵을 반 정밀도 실수 파일로 읽을지. (참, 거짓. 거짓이면 RGBM 그림을 읽어 메모리가 반이다, 읽을 때의 값을 쓴다)
	lightmapDirectional: "lightmapDirectional", // 방향 라이트맵을 읽을지. (참, 거짓. 거짓이면 노멀 맵이 구운 빛에 걸리지 않는다)
	lightmapBicubic: "lightmapBicubic", // 라이트맵을 쌍삼차로 읽을지. (참, 거짓)
	ambientOcclusion: "ambientOcclusion", // 툰 후처리 모서리 어둠(GTAO). (참, 거짓)
	ambientOcclusionMethod: "ambientOcclusionMethod", // 모서리 어둠의 셈 방식. (AmbientOcclusionMethod)
	ambientOcclusionResolutionScale: "ambientOcclusionResolutionScale", // 모서리 어둠 판 해상도 배율. (수, 0.25 ~ 1)
	capsuleAmbientOcclusion: "capsuleAmbientOcclusion", // 캐릭터 캡슐 모서리 어둠. (참, 거짓)
	depthRim: "depthRim", // 툰 후처리 깊이 림을 켠 장면에 그릴지. (참, 거짓. 거짓이면 켜도 그리지 않는다. 깊이 림을 켜는 것은 게임 몫)
	bloomHighPrecision: "bloomHighPrecision", // 블룸 판을 실수 판으로 둘지. (참, 거짓. 블룸을 켜는 것과 세기는 게임 몫)
	bloomResolutionScale: "bloomResolutionScale", // 블룸 시작 해상도 배율. (수, 0.25 ~ 1, 0.5 반, 0.25 사분의 일, 유니티 URP Bloom 의 Downscale)
	bloomMaximumIterationCount: "bloomMaximumIterationCount", // 블룸 반복 수 상한. (정수, 0 ~ 16, 0 이면 제한 없음, 유니티 URP Bloom 의 Max Iterations)
	hdr: "hdr", // 툰 후처리 장면 판을 실수 판(HDR)으로 지을지. (참, 거짓)
	outlineResolutionScale: "outlineResolutionScale", // 화면 바깥선 선의 판 몫. (수, 0.25 ~ 1)
	particleCountRatio: "particleCountRatio", // 툰 파티클 수 몫. (수, 0 ~ 1)
	textureAnisotropy: "textureAnisotropy", // 텍스처 이방성. (정수, 0 이면 텍스처마다 준 대로, 1 이면 끔, 2 ~ 16 이면 그 값으로 강제)
	textureMipmapLimit: "textureMipmapLimit", // 텍스처 해상도 한계. (정수, 0 온 해상도, 1 반, 2 사분의 일, 3 팔분의 일)
	toonFeatureMask: "toonFeatureMask", // 툰 렌더러에서 덜어 낼 기능 비트. (0 이상 정수, 0 이면 덜지 않음)
	skinShadowSampleCount: "skinShadowSampleCount", // 사람 피부 그림자 표본 수. (정수, 1 ~ 24)
	screenSpaceReflection: "screenSpaceReflection", // 후처리 화면 공간 반사를 켠 장면에 그릴지. (참, 거짓. 거짓이면 켜도 그리지 않는다. 화면 공간 반사를 켜는 것은 게임 몫)
	screenSpaceReflectionResolutionScale: "screenSpaceReflectionResolutionScale", // 화면 공간 반사 판 해상도 배율. (수, 0.25 ~ 1)
	screenSpaceReflectionStepCount: "screenSpaceReflectionStepCount", // 화면 공간 반사 광선 걸음 수. (정수, 1 ~ 256)
	glareStreakCount: "glareStreakCount", // 렌즈 글레어 줄 수. (반올림한 정수, 2 ~ 8, PostProcessStack.setGlare 의 streakCount 와 같은 범위. 글레어를 켜는 것은 게임 몫)
	glarePassCount: "glarePassCount", // 렌즈 글레어 줄마다 흐림 패스 수. (반올림한 정수, 1 ~ 4, PostProcessStack.setGlare 의 passCount 와 같은 범위)
	viewNormalTarget: "viewNormalTarget", // 보기 노멀 판(MRT)을 쓸 때 지을지. (참, 거짓)
	frontHairShadowPath: "frontHairShadowPath", // 앞머리 그림자 길. (FrontHairShadowPath)
	shadowPenetration: "shadowPenetration", // 그림자 꿰뚫음 값(그리기 꼴 shadowExtinction, LitMaterial.setShadowExtinction)을 준 그리기에 걸지. (참, 거짓. 거짓이면 값을 줘도 무시한다)
	lodBias: "lodBias", // 전역 LOD 배율. (수, 0.1 ~ 8, Engine.setLodBias 와 같은 뜻, 유니티 QualitySettings.lodBias)
	foliageDensityScale: "foliageDensityScale", // 전역 뿌리기 밀도 배율. (수, 0 ~ 1, Engine.setFoliageDensityScale 과 같은 뜻, 밀도 배율을 받는 종류만 솎는다)
	backdropBlurEnabled: "backdropBlurEnabled", // UI 뒤 흐림을 그릴지. (참, 거짓, Graphic.setBackdropBlurEnabled 와 같은 뜻)
	backdropBlurResolutionScale: "backdropBlurResolutionScale", // UI 뒤 흐림 해상도 배율. (수, 1 / 16 ~ 1, Graphic.setBackdropBlurResolutionScale 과 같은 뜻)
});


//==============================================================================
// 해 그림자 거르기. (QualityItem.shadowFilter 의 값)
//==============================================================================
export const ShadowFilter = System.Object.freeze({
	hard: "hard", // 하드웨어 거르기 한 번. (유니티 URP 부드러운 그림자를 끈 것과 같다)
	pcf3x3: "pcf3x3", // 3x3 PCF. (지금 엔진의 거르기)
	pcss16: "pcss16", // PCSS, 가린 것 찾기 16 탭과 거르기 16 탭.
	pcss32: "pcss32", // PCSS, 가린 것 찾기 32 탭과 거르기 32 탭.
});


//==============================================================================
// 모서리 어둠의 셈 방식. (QualityItem.ambientOcclusionMethod 의 값, PostProcessStack.setAmbientOcclusionMethod 로 바로 정할 수도 있다)
//==============================================================================
export const AmbientOcclusionMethod = System.Object.freeze({
	standard: "standard", // 기본. (칸마다 표본 48 개, 노멀과 깊이를 읽는 가로 흐림과 세로 흐림)
	light: "light", // 가벼운 방식. (칸마다 표본 6 개, 깊이만 보는 흐림 한 번, 폰과 태블릿에서 모서리 어둠의 값이 기본의 3분의 1 안팎이다)
});


//==============================================================================
// 앞머리 그림자 길. (QualityItem.frontHairShadowPath 의 값, DrawQueue3D.setHairShadow 의 path 로 바로 정할 수도 있다)
//==============================================================================
export const FrontHairShadowPath = System.Object.freeze({
	mesh: "mesh", // 가짜 그림자 메시. (머리카락 모형을 화면에서 밀어 얼굴에 그린다, 가장자리가 또렷하고 깊이 판이 없다)
	screenSpace: "screenSpace", // 화면 공간. (머리카락의 깊이 판을 얼굴이 읽는다, 가장자리가 부드럽다)
});


//==============================================================================
// 화면 MSAA 길. (EngineConfiguration.screenMsaaPath 의 값)
//==============================================================================
export const ScreenMsaaPath = System.Object.freeze({
	engine: "engine", // 엔진이 화면 판을 지어 MSAA 를 맡는다. (실행 중 바꾼 표본 수가 다음 프레임부터 걸린다)
	canvas: "canvas", // 캔버스 antialias 로 맡는다. (기본, 만들 때의 값으로 정해지고, 실행 중 바꾸면 다음 실행부터 걸린다)
});


//==============================================================================
// 화면 판을 캔버스에 푸는 길. (Graphic.getScreenMsaaResolvePath 의 값)
//==============================================================================
export const ScreenMsaaResolvePath = System.Object.freeze({
	none: "none", // 화면 판이 없다. (캔버스에 바로 그린다)
	direct: "direct", // 멀티샘플 화면 판을 캔버스에 블릿 한 번으로 푼다. (두 판의 색 형식이 같을 때)
	twoPass: "twoPass", // 같은 형식의 판에 먼저 푼 뒤 캔버스로 옮긴다. (캔버스 색 형식이 다를 때, 블릿 두 번)
});


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 단계 차례. (낮음, 보통, 높음, 최고. 항목 표의 단계 값 차례와 같다)
const QUALITY_LEVEL_LIST = System.Object.freeze([QualityLevel.low, QualityLevel.medium, QualityLevel.high, QualityLevel.ultra]);

// 엔진 기본 단계. (EngineConfiguration.qualityLevel 이 비었을 때)
const DEFAULT_QUALITY_LEVEL = QualityLevel.medium;

// 항목 값의 꼴.
const VALUE_KIND_BOOLEAN = "boolean"; // 참, 거짓.
const VALUE_KIND_NUMBER = "number"; // 유한한 수. (범위로 자른다)
const VALUE_KIND_INTEGER = "integer"; // 정수. (내림한 뒤 범위로 자른다)
const VALUE_KIND_ROUNDED_INTEGER = "roundedInteger"; // 정수. (반올림한 뒤 범위로 자른다, 따르는 객체의 설정 함수가 반올림하는 항목)
const VALUE_KIND_SAMPLE_COUNT = "sampleCount"; // MSAA 표본 수. (2 보다 작으면 0, 아니면 2, 4, 8 가운데 그 값 이상인 가장 작은 것, 8 을 넘으면 8)
const VALUE_KIND_CHOICE = "choice"; // 정해진 글 가운데 하나.

// MSAA 표본 수 계단.
const SAMPLE_COUNT_STEP_LIST = System.Object.freeze([0, 2, 4, 8]);

// 그림자 맵 한 변의 범위. (픽셀, WebGL2 기기의 MAX_TEXTURE_SIZE 가 흔히 16384 까지다)
const SHADOW_RESOLUTION_MINIMUM = 16;
const SHADOW_RESOLUTION_MAXIMUM = 16384;

// 물체 하나가 받는 점광 수의 상한. (LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 와 같다)
const POINT_LIGHT_LIMIT_MAXIMUM = 8;

// 사람 피부 그림자 표본 수의 상한. (HumanSkinRenderer 의 표본 표 길이와 같다)
const SKIN_SHADOW_SAMPLE_COUNT_MAXIMUM = 24;

// 항목 표. (항목, 값 꼴, 범위나 고를 값, 단계 값: 낮음, 보통, 높음, 최고. 보통은 지금 엔진의 처음 값이다)
const QUALITY_ITEM_DESCRIPTION_LIST = System.Object.freeze([
	{ item: QualityItem.maxRenderPixelRatio, kind: VALUE_KIND_NUMBER, minimum: 0, maximum: System.Number.POSITIVE_INFINITY, levelValueList: [2, 0, 0, 0] },
	{ item: QualityItem.renderScale, kind: VALUE_KIND_NUMBER, minimum: 0.05, maximum: 4, levelValueList: [0.8, 1, 1, 1] },
	{ item: QualityItem.screenMsaaSampleCount, kind: VALUE_KIND_SAMPLE_COUNT, levelValueList: [0, 4, 4, 8] },
	{ item: QualityItem.postProcessMsaaSampleCount, kind: VALUE_KIND_SAMPLE_COUNT, levelValueList: [0, 0, 4, 8] },
	{ item: QualityItem.fxaa, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, false, false, true] },
	{ item: QualityItem.shadowEnabled, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, true, true, true] },
	{ item: QualityItem.shadowResolution, kind: VALUE_KIND_INTEGER, minimum: SHADOW_RESOLUTION_MINIMUM, maximum: SHADOW_RESOLUTION_MAXIMUM, levelValueList: [1024, 2048, 2048, 4096] },
	{ item: QualityItem.shadowFilter, kind: VALUE_KIND_CHOICE, choiceList: System.Object.values(ShadowFilter), levelValueList: [ShadowFilter.hard, ShadowFilter.pcf3x3, ShadowFilter.pcss16, ShadowFilter.pcss32] },
	{ item: QualityItem.localShadowEnabled, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, true, true, true] },
	{ item: QualityItem.localShadowResolution, kind: VALUE_KIND_INTEGER, minimum: SHADOW_RESOLUTION_MINIMUM, maximum: SHADOW_RESOLUTION_MAXIMUM, levelValueList: [1024, 2048, 2048, 4096] },
	{ item: QualityItem.localShadowTileResolution, kind: VALUE_KIND_INTEGER, minimum: SHADOW_RESOLUTION_MINIMUM, maximum: SHADOW_RESOLUTION_MAXIMUM, levelValueList: [512, 1024, 1024, 2048] },
	{ item: QualityItem.characterShadowResolution, kind: VALUE_KIND_INTEGER, minimum: 0, maximum: SHADOW_RESOLUTION_MAXIMUM, levelValueList: [0, 0, 1024, 2048] },
	{ item: QualityItem.pointLightLimit, kind: VALUE_KIND_INTEGER, minimum: 0, maximum: POINT_LIGHT_LIMIT_MAXIMUM, levelValueList: [4, 8, 8, 8] },
	{ item: QualityItem.environmentReflection, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, true, true, true] },
	{ item: QualityItem.environmentReflectionResolution, kind: VALUE_KIND_INTEGER, minimum: 16, maximum: 1024, levelValueList: [64, 128, 256, 256] },
	{ item: QualityItem.reflectionProbeBlending, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, true, true, true] },
	{ item: QualityItem.reflectionProbeBoxProjection, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, true, true, true] },
	{ item: QualityItem.lightmapHdr, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, true, true, true] },
	{ item: QualityItem.lightmapDirectional, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, true, true, true] },
	{ item: QualityItem.lightmapBicubic, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, false, true, true] },
	{ item: QualityItem.ambientOcclusion, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, false, true, true] },
	{ item: QualityItem.ambientOcclusionMethod, kind: VALUE_KIND_CHOICE, choiceList: System.Object.values(AmbientOcclusionMethod), levelValueList: [AmbientOcclusionMethod.standard, AmbientOcclusionMethod.standard, AmbientOcclusionMethod.standard, AmbientOcclusionMethod.standard] },
	{ item: QualityItem.ambientOcclusionResolutionScale, kind: VALUE_KIND_NUMBER, minimum: 0.25, maximum: 1, levelValueList: [0.5, 0.5, 0.5, 1] },
	{ item: QualityItem.capsuleAmbientOcclusion, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, false, true, true] },
	{ item: QualityItem.depthRim, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, true, true, true] },
	{ item: QualityItem.bloomHighPrecision, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, false, true, true] },
	{ item: QualityItem.bloomResolutionScale, kind: VALUE_KIND_NUMBER, minimum: 0.25, maximum: 1, levelValueList: [0.5, 0.5, 0.5, 0.5] },
	{ item: QualityItem.bloomMaximumIterationCount, kind: VALUE_KIND_INTEGER, minimum: 0, maximum: 16, levelValueList: [0, 0, 0, 0] },
	{ item: QualityItem.hdr, kind: VALUE_KIND_BOOLEAN, levelValueList: [true, true, true, true] },
	{ item: QualityItem.outlineResolutionScale, kind: VALUE_KIND_NUMBER, minimum: 0.25, maximum: 1, levelValueList: [0.5, 1, 1, 1] },
	{ item: QualityItem.particleCountRatio, kind: VALUE_KIND_NUMBER, minimum: 0, maximum: 1, levelValueList: [0.5, 1, 1, 1] },
	{ item: QualityItem.textureAnisotropy, kind: VALUE_KIND_INTEGER, minimum: 0, maximum: 16, levelValueList: [1, 0, 0, 8] },
	{ item: QualityItem.textureMipmapLimit, kind: VALUE_KIND_INTEGER, minimum: 0, maximum: 3, levelValueList: [1, 0, 0, 0] },
	{ item: QualityItem.toonFeatureMask, kind: VALUE_KIND_INTEGER, minimum: 0, maximum: System.Number.MAX_SAFE_INTEGER, levelValueList: [0, 0, 0, 0] },
	{ item: QualityItem.skinShadowSampleCount, kind: VALUE_KIND_INTEGER, minimum: 1, maximum: SKIN_SHADOW_SAMPLE_COUNT_MAXIMUM, levelValueList: [4, 12, 12, 24] },
	{ item: QualityItem.screenSpaceReflection, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, false, true, true] },
	{ item: QualityItem.screenSpaceReflectionResolutionScale, kind: VALUE_KIND_NUMBER, minimum: 0.25, maximum: 1, levelValueList: [0.5, 0.5, 0.5, 1] },
	{ item: QualityItem.screenSpaceReflectionStepCount, kind: VALUE_KIND_INTEGER, minimum: 1, maximum: 256, levelValueList: [48, 48, 48, 96] },
	{ item: QualityItem.glareStreakCount, kind: VALUE_KIND_ROUNDED_INTEGER, minimum: 2, maximum: 8, levelValueList: [4, 4, 4, 6] },
	{ item: QualityItem.glarePassCount, kind: VALUE_KIND_ROUNDED_INTEGER, minimum: 1, maximum: 4, levelValueList: [2, 3, 3, 3] },
	{ item: QualityItem.viewNormalTarget, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, false, true, true] },
	{ item: QualityItem.frontHairShadowPath, kind: VALUE_KIND_CHOICE, choiceList: System.Object.values(FrontHairShadowPath), levelValueList: [FrontHairShadowPath.mesh, FrontHairShadowPath.mesh, FrontHairShadowPath.screenSpace, FrontHairShadowPath.screenSpace] },
	{ item: QualityItem.shadowPenetration, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, true, true, true] },
	{ item: QualityItem.lodBias, kind: VALUE_KIND_NUMBER, minimum: 0.1, maximum: 8, levelValueList: [0.4, 1, 1, 2] },
	{ item: QualityItem.foliageDensityScale, kind: VALUE_KIND_NUMBER, minimum: 0, maximum: 1, levelValueList: [0.5, 1, 1, 1] },
	{ item: QualityItem.backdropBlurEnabled, kind: VALUE_KIND_BOOLEAN, levelValueList: [false, true, true, true] },
	{ item: QualityItem.backdropBlurResolutionScale, kind: VALUE_KIND_NUMBER, minimum: 0.0625, maximum: 1, levelValueList: [0.25, 1, 1, 1] },
]);

// 항목 이름 → 항목 표 줄.
const QUALITY_ITEM_DESCRIPTION_MAP = new System.Map(QUALITY_ITEM_DESCRIPTION_LIST.map((itemDescription) => [itemDescription.item, itemDescription]));

// 항목 차례. (readValues, toJson, 알림의 바뀐 항목 목록이 이 차례다)
const QUALITY_ITEM_LIST = System.Object.freeze(QUALITY_ITEM_DESCRIPTION_LIST.map((itemDescription) => itemDescription.item));


//==============================================================================
// 엔진 기본 단계 표 짓기. (단계 → { 항목: 값 }, 고칠 수 있는 새 객체)
//==============================================================================
/**
 * @returns { object } { low, medium, high, ultra } 단계마다 항목 이름을 키로 하는 값 객체.
 */
function createDefaultLevelValueTable() {
	const levelValueTable = {};
	for (let levelIndex = 0; levelIndex < QUALITY_LEVEL_LIST.length; ++levelIndex) {
		const level = QUALITY_LEVEL_LIST[levelIndex];
		const levelValues = {};
		for (const itemDescription of QUALITY_ITEM_DESCRIPTION_LIST) {
			levelValues[itemDescription.item] = itemDescription.levelValueList[levelIndex];
		}
		levelValueTable[level] = levelValues;
	}
	return levelValueTable;
}

// 엔진 기본 단계 표. (toJson 이 고친 단계 값만 적을 때 견준다)
const DEFAULT_LEVEL_VALUE_TABLE = createDefaultLevelValueTable();

//==============================================================================
// 단계 이름인지.
//==============================================================================
/**
 * @param { any } level 볼 값.
 * @returns { boolean } QualityLevel 의 값이면 참.
 */
function isQualityLevel(level) {
	return QUALITY_LEVEL_LIST.includes(level);
}

//==============================================================================
// 항목 값 읽기. (꼴이 맞으면 범위로 자른 값, 꼴이 틀리면 undefined)
// - 자른 값을 저장하고 돌려주므로 게임이 준 값과 엔진이 쥔 값이 몰래 다르지 않다. (getValue 가 자른 값을 돌려준다)
//==============================================================================
/**
 * @param { object } itemDescription 항목 표 줄.
 * @param { any } value 받은 값.
 * @returns { boolean | number | string | undefined } 쥘 값. 꼴이 틀리면 undefined.
 */
function readItemValue(itemDescription, value) {
	switch (itemDescription.kind) {
		case VALUE_KIND_BOOLEAN: {
			if (typeof value !== "boolean") {
				return undefined;
			}
			return value;
		}
		case VALUE_KIND_CHOICE: {
			if (!itemDescription.choiceList.includes(value)) {
				return undefined;
			}
			return value;
		}
		default: {
			break;
		}
	}
	if (typeof value !== "number" || !System.Number.isFinite(value)) {
		return undefined;
	}
	switch (itemDescription.kind) {
		case VALUE_KIND_NUMBER: {
			return System.Math.max(itemDescription.minimum, System.Math.min(itemDescription.maximum, value));
		}
		case VALUE_KIND_INTEGER: {
			const integerValue = System.Math.floor(value);
			return System.Math.max(itemDescription.minimum, System.Math.min(itemDescription.maximum, integerValue));
		}
		case VALUE_KIND_ROUNDED_INTEGER: {
			const roundedValue = System.Math.round(value);
			return System.Math.max(itemDescription.minimum, System.Math.min(itemDescription.maximum, roundedValue));
		}
		case VALUE_KIND_SAMPLE_COUNT: {
			if (value < 2) {
				return 0;
			}
			return readStepValue(SAMPLE_COUNT_STEP_LIST, value);
		}
		default: {
			return undefined;
		}
	}
}

//==============================================================================
// 계단 값 읽기. (그 값 이상인 가장 작은 계단, 가장 큰 계단을 넘으면 가장 큰 계단, 유니티 QualitySettings.antiAliasing 의 '다음 높은 값' 꼴)
//==============================================================================
/**
 * @param { number[] } stepList 작은 것부터 늘어놓은 계단.
 * @param { number } value 받은 값.
 * @returns { number } 고른 계단.
 */
function readStepValue(stepList, value) {
	for (const step of stepList) {
		if (value <= step) {
			return step;
		}
	}
	return stepList[stepList.length - 1];
}

//==============================================================================
// 실수 판(RGBA16F)에 그릴 수 있는지. (PostProcessStack.isFloatColorSupported 와 같은 시험, 묶음을 되돌린다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext 알아볼 컨텍스트.
 * @returns { boolean } RGBA16F 판이 완전하면 참.
 */
function readFloatColorSupport(webGL2RenderingContext) {
	const floatExtension = webGL2RenderingContext.getExtension("EXT_color_buffer_float");
	const halfFloatExtension = webGL2RenderingContext.getExtension("EXT_color_buffer_half_float");
	if (floatExtension === null && halfFloatExtension === null) {
		return false;
	}
	const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
	const previousTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D);
	const testTexture = webGL2RenderingContext.createTexture();
	webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, testTexture);
	webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA16F, 1, 1, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.HALF_FLOAT, null);
	const testFramebuffer = webGL2RenderingContext.createFramebuffer();
	webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, testFramebuffer);
	webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, testTexture, 0);
	const isComplete = webGL2RenderingContext.checkFramebufferStatus(webGL2RenderingContext.FRAMEBUFFER) === webGL2RenderingContext.FRAMEBUFFER_COMPLETE;
	webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
	webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, previousTexture);
	webGL2RenderingContext.deleteFramebuffer(testFramebuffer);
	webGL2RenderingContext.deleteTexture(testTexture);
	return isComplete;
}

//==============================================================================
// JSON 객체 칸인지. (null, 배열이 아닌 객체)
//==============================================================================
/**
 * @param { any } value 볼 값.
 * @returns { boolean } 키와 값을 담은 객체면 참.
 */
function isJsonObject(value) {
	return value !== null && typeof value === "object" && !System.Array.isArray(value);
}


//==============================================================================
// 품질 설정. (두 엔진 공통 품질 단계와 설정 항목, 러스트 판 QualitySettings)
// - 단계(QualityLevel)마다 항목(QualityItem) 값 표를 쥐고, 지금 값 = 덮어쓴 값이 있으면 그 값, 없으면 지금 단계 표의 값이다.
//   (언리얼 확장성 묶음 위에 게임 설정이 항목 하나만 덮어쓰는 꼴, 유니티 품질 단계와 URP 애셋 값)
// - 엔진 기본값은 엔진이 정한다. 보통이 지금 엔진의 처음 값이고 두 엔진 모두 보통으로 시작한다. 기기를 보고 몰래 깎는 값은 없다.
//   기기 한도(MAX_SAMPLES 같은 것)로 실제로 줄어드는 값은 readEffectiveValue 와 readDeviceLimits 로 보인다.
// - 단계를 고르거나(setLevel) 항목을 덮어써도(setValue) 덮어쓴 항목은 그대로다. 덮어쓰기를 풀려면 clearValue, clearAllValues.
// - 받는 값은 범위로 잘라 쥐고 getValue 가 자른 값을 돌려준다. 꼴이 틀린 값과 모르는 항목, 모르는 단계는 경고를 찍고 무시한다.
// - 바뀜 알림은 바꾼 그 자리에서 부르지 않고 다음 프레임 첫머리에 엔진이 한 번 모아 부른다. (dispatchChanges, 두 엔진 같음)
//   getValue 는 바꾼 바로 다음 줄부터 새 값을 돌려준다. 단계 값을 따르는 엔진 객체는 프레임 입구에서 getChangeSerial 이 달라졌을 때만 값을 다시 읽는다.
// - 자동 조절은 게임이 GraphicsQualityGovernor 를 지어 돌릴 때만 돈다. 엔진은 단계를 스스로 바꾸지 않는다.
// - JSON 꼴은 두 엔진이 같다: { "level": "medium", "values": { 항목: 값 }, "levelValues": { 단계: { 항목: 값 } } } (키는 camelCase)
//==============================================================================
/**
 * @example <caption>단계 고르고 항목 하나 덮어쓰기</caption>
 * import { QualitySettings, QualityLevel, QualityItem } from "./build/vanilla.js";
 *
 * const qualitySettings = new QualitySettings(QualityLevel.medium);
 * qualitySettings.setLevel(QualityLevel.high);
 * qualitySettings.setValue(QualityItem.screenMsaaSampleCount, 0);
 * const values = qualitySettings.readValues();
 * console.log(qualitySettings.getLevel(), qualitySettings.isCustom(), values.screenMsaaSampleCount, values.postProcessMsaaSampleCount);
 * qualitySettings.clearValue(QualityItem.screenMsaaSampleCount);
 * console.log(qualitySettings.getValue(QualityItem.screenMsaaSampleCount), qualitySettings.isCustom());
 * @example <caption>처음 실행이면 최고 화질로 맞추고 그 뒤로는 플레이어가 고른 것을 쓰기</caption>
 * import { Engine, EngineConfiguration, Scene, LocalStorage, QualityLevel, QualityItem } from "./build/vanilla.js";
 *
 * const engineConfiguration = new EngineConfiguration();
 * engineConfiguration.qualityLevel = QualityLevel.medium;
 * const engine = new Engine(engineConfiguration);
 * const qualitySettings = engine.getQualitySettings();
 * const savedQuality = LocalStorage.getJson("example.quality", null);
 * if (savedQuality === null) {
 * 	qualitySettings.setLevel(QualityLevel.ultra);
 * 	LocalStorage.setJson("example.quality", qualitySettings.toJson());
 * }
 * else {
 * 	qualitySettings.applyJson(savedQuality);
 * }
 * function onQualityLevelChosen(level) {
 * 	qualitySettings.setLevel(level);
 * 	LocalStorage.setJson("example.quality", qualitySettings.toJson());
 * }
 * function onScreenMsaaChosen(sampleCount) {
 * 	qualitySettings.setValue(QualityItem.screenMsaaSampleCount, sampleCount);
 * 	LocalStorage.setJson("example.quality", qualitySettings.toJson());
 * }
 * onQualityLevelChosen(QualityLevel.high);
 * onScreenMsaaChosen(2);
 * engine.run(new Scene());
 * console.log(qualitySettings.getLevel(), qualitySettings.getValue(QualityItem.screenMsaaSampleCount));
 * LocalStorage.remove("example.quality");
 */
export class QualitySettings extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { string } */ #level; // 지금 단계. (QualityLevel)
	/** @private @type { object } */ #levelValueTable; // 단계 → { 항목: 값 }. (setLevelValues 로 고칠 수 있다)
	/** @private @type { Map<string, any> } */ #overrideValueMap; // 덮어쓴 항목 → 값.
	/** @private @type { object | null } */ #valuesSnapshot; // 지금 값 모두의 얼린 사본. (바뀌면 null, readValues 가 다시 짓는다)
	/** @private @type { number } */ #changeSerial; // 바뀜 차례 번호. (지금 값이나 단계가 바뀔 때마다 하나씩 오른다)
	/** @private @type { string } */ #notifiedLevel; // 마지막으로 알린 단계.
	/** @private @type { object } */ #notifiedValues; // 마지막으로 알린 값 사본.
	/** @private @type { Array<object> } */ #listenerEntryList; // [{ id, listener }] 더한 차례.
	/** @private @type { number } */ #nextListenerId; // 다음 리스너 번호. (1 부터)
	/** @private @type { WebGL2RenderingContext | null } */ #webGL2RenderingContext; // 기기 한도를 읽을 컨텍스트. (없으면 null)
	/** @private @type { object | null } */ #deviceLimits; // 읽어 둔 기기 한도. (아직 못 읽었으면 null)
	/** @private @type { Array<number> } */ #screenSampleCountList; // 화면 판의 포맷이 받는 표본 수. (기기 한도와 같이 읽는다)
	/** @private @type { Array<number> } */ #postProcessSampleCountList; // 후처리 씬 판의 포맷이 받는 표본 수. (기기 한도와 같이 읽는다)

	//==============================================================================
	// 생성.
	// - 엔진은 EngineConfiguration 의 qualityLevel, qualityValues 와 그래픽 컨텍스트로 하나 짓는다. (Engine.getQualitySettings)
	// - 처음 값은 바뀜이 아니다. 알림을 부르지 않고 바뀜 차례 번호는 0 이다.
	//==============================================================================
	/**
	 * @constructor
	 * @param { string } level 처음 단계. (QualityLevel, 비었거나 모르는 값이면 보통, 모르는 값은 경고)
	 * @param { object | null } values 처음 덮어쓸 항목. ({ 항목: 값 }, 없으면 null. 모르는 항목과 꼴이 틀린 값은 경고를 찍고 뺀다)
	 * @param { WebGL2RenderingContext | null } webGL2RenderingContext 기기 한도를 읽을 컨텍스트. (없으면 readDeviceLimits 가 null, readEffectiveValue 가 값 그대로)
	 */
	constructor(level = DEFAULT_QUALITY_LEVEL, values = null, webGL2RenderingContext = null) {
		super();
		this.#level = DEFAULT_QUALITY_LEVEL;
		if (isQualityLevel(level)) {
			this.#level = level;
		}
		else if (level !== "" && level !== null && level !== undefined) {
			console.warn("QualitySettings: unknown quality level \"" + level + "\", using \"" + DEFAULT_QUALITY_LEVEL + "\".");
		}
		this.#levelValueTable = createDefaultLevelValueTable();
		this.#overrideValueMap = new System.Map();
		this.#valuesSnapshot = null;
		this.#changeSerial = 0;
		this.#listenerEntryList = [];
		this.#nextListenerId = 1;
		this.#webGL2RenderingContext = webGL2RenderingContext ?? null;
		this.#deviceLimits = null;
		this.#screenSampleCountList = [];
		this.#postProcessSampleCountList = [];
		if (values !== null && values !== undefined) {
			if (isJsonObject(values)) {
				for (const item of System.Object.keys(values)) {
					this.setValue(item, values[item]);
				}
			}
			else {
				console.warn("QualitySettings: initial values must be an object of { item: value }, ignored.");
			}
		}
		this.#changeSerial = 0;
		this.#notifiedLevel = this.#level;
		this.#notifiedValues = this.readValues();
	}

	//==============================================================================
	// 단계 고르기. (덮어쓴 항목은 그대로 둔다, 모르는 단계는 경고를 찍고 무시한다)
	//==============================================================================
	/**
	 * @param { string } level 고를 단계. (QualityLevel)
	 * @example <caption>설정 화면에서 단계 고르기</caption>
	 * import { QualitySettings, QualityLevel, QualityItem } from "./build/vanilla.js";
	 *
	 * const qualitySettings = new QualitySettings();
	 * qualitySettings.setLevel(QualityLevel.low);
	 * console.log(qualitySettings.getLevel(), qualitySettings.getValue(QualityItem.renderScale), qualitySettings.getValue(QualityItem.shadowEnabled));
	 */
	setLevel(level) {
		if (!isQualityLevel(level)) {
			console.warn("QualitySettings: unknown quality level \"" + level + "\" is ignored.");
			return;
		}
		if (level === this.#level) {
			return;
		}
		this.#level = level;
		this.markChanged();
	}

	//==============================================================================
	// 지금 단계 반환.
	//==============================================================================
	/**
	 * @returns { string } 지금 단계. (QualityLevel)
	 */
	getLevel() {
		return this.#level;
	}

	//==============================================================================
	// 덮어쓴 항목이 있는지. (언리얼 GameUserSettings 의 전체 단계가 섞였을 때 -1 을 돌려주는 것과 같은 뜻)
	//==============================================================================
	/**
	 * @returns { boolean } 단계 값과 다르게 덮어쓴 항목이 하나라도 있으면 참. (단계 표를 고친 것은 덮어쓰기가 아니다)
	 */
	isCustom() {
		return this.#overrideValueMap.size > 0;
	}

	//==============================================================================
	// 항목 하나 덮어쓰기. (범위로 잘라 쥔다, 모르는 항목과 꼴이 틀린 값은 경고를 찍고 무시한다)
	// - 단계를 바꿔도 덮어쓴 값이 남는다. 단계 값으로 되돌리려면 clearValue.
	//==============================================================================
	/**
	 * @param { string } item 항목. (QualityItem)
	 * @param { boolean | number | string } value 값. (항목마다 꼴과 범위는 QualityItem 의 설명)
	 * @example <caption>화면 MSAA 표본 수만 바꾸기</caption>
	 * import { QualitySettings, QualityItem } from "./build/vanilla.js";
	 *
	 * const qualitySettings = new QualitySettings();
	 * qualitySettings.setValue(QualityItem.screenMsaaSampleCount, 3);
	 * qualitySettings.setValue(QualityItem.renderScale, 10);
	 * console.log(qualitySettings.getValue(QualityItem.screenMsaaSampleCount), qualitySettings.getValue(QualityItem.renderScale));
	 */
	setValue(item, value) {
		const itemDescription = QUALITY_ITEM_DESCRIPTION_MAP.get(item);
		if (itemDescription === undefined) {
			console.warn("QualitySettings: unknown quality item \"" + item + "\" is ignored.");
			return;
		}
		const itemValue = readItemValue(itemDescription, value);
		if (itemValue === undefined) {
			console.warn("QualitySettings: invalid value " + System.String(value) + " for quality item \"" + item + "\" is ignored.");
			return;
		}
		if (this.#overrideValueMap.has(item) && this.#overrideValueMap.get(item) === itemValue) {
			return;
		}
		this.#overrideValueMap.set(item, itemValue);
		this.markChanged();
	}

	//==============================================================================
	// 항목 덮어쓰기 풀기. (그 항목은 지금 단계 값을 따른다)
	//==============================================================================
	/**
	 * @param { string } item 항목. (QualityItem, 덮어쓰지 않았으면 아무것도 하지 않는다)
	 */
	clearValue(item) {
		if (!QUALITY_ITEM_DESCRIPTION_MAP.has(item)) {
			console.warn("QualitySettings: unknown quality item \"" + item + "\" is ignored.");
			return;
		}
		if (!this.#overrideValueMap.has(item)) {
			return;
		}
		this.#overrideValueMap.delete(item);
		this.markChanged();
	}

	//==============================================================================
	// 모든 덮어쓰기 풀기. (모든 항목이 지금 단계 값을 따른다)
	//==============================================================================
	clearAllValues() {
		if (this.#overrideValueMap.size === 0) {
			return;
		}
		this.#overrideValueMap.clear();
		this.markChanged();
	}

	//==============================================================================
	// 항목을 덮어썼는지.
	//==============================================================================
	/**
	 * @param { string } item 항목. (QualityItem)
	 * @returns { boolean } 덮어썼으면 참. (모르는 항목이면 거짓)
	 */
	isValueOverridden(item) {
		return this.#overrideValueMap.has(item);
	}

	//==============================================================================
	// 지금 값 하나 반환. (덮어쓴 값이 있으면 그 값, 없으면 지금 단계 표의 값)
	//==============================================================================
	/**
	 * @param { string } item 항목. (QualityItem)
	 * @returns { boolean | number | string | undefined } 지금 값. (모르는 항목이면 경고를 찍고 undefined)
	 */
	getValue(item) {
		if (this.#overrideValueMap.has(item)) {
			return this.#overrideValueMap.get(item);
		}
		const levelValues = this.#levelValueTable[this.#level];
		if (!QUALITY_ITEM_DESCRIPTION_MAP.has(item)) {
			console.warn("QualitySettings: unknown quality item \"" + item + "\".");
			return undefined;
		}
		return levelValues[item];
	}

	//==============================================================================
	// 지금 값 모두 반환. (항목 이름을 키로 하는 얼린 사본, 바뀌지 않았으면 같은 객체를 다시 돌려준다)
	//==============================================================================
	/**
	 * @returns { object } { 항목: 값 } 얼린 객체. (항목 차례는 QualityItem 차례)
	 * @example <caption>지금 값 모두 읽기</caption>
	 * import { QualitySettings, QualityLevel } from "./build/vanilla.js";
	 *
	 * const qualitySettings = new QualitySettings(QualityLevel.ultra);
	 * const values = qualitySettings.readValues();
	 * console.log(values.screenMsaaSampleCount, values.shadowResolution, values.shadowFilter, Object.isFrozen(values));
	 */
	readValues() {
		if (this.#valuesSnapshot !== null) {
			return this.#valuesSnapshot;
		}
		const levelValues = this.#levelValueTable[this.#level];
		const values = {};
		for (const item of QUALITY_ITEM_LIST) {
			if (this.#overrideValueMap.has(item)) {
				values[item] = this.#overrideValueMap.get(item);
			}
			else {
				values[item] = levelValues[item];
			}
		}
		this.#valuesSnapshot = System.Object.freeze(values);
		return this.#valuesSnapshot;
	}

	//==============================================================================
	// 단계 표 하나 반환. (고친 것을 반영한 그 단계의 값, 얼린 사본)
	//==============================================================================
	/**
	 * @param { string } level 단계. (QualityLevel)
	 * @returns { object | null } { 항목: 값 } 얼린 객체. (모르는 단계면 경고를 찍고 null)
	 */
	readLevelValues(level) {
		if (!isQualityLevel(level)) {
			console.warn("QualitySettings: unknown quality level \"" + level + "\".");
			return null;
		}
		const levelValues = this.#levelValueTable[level];
		const copiedLevelValues = {};
		for (const item of QUALITY_ITEM_LIST) {
			copiedLevelValues[item] = levelValues[item];
		}
		return System.Object.freeze(copiedLevelValues);
	}

	//==============================================================================
	// 단계 표 고치기. (게임이 그 단계의 뜻을 자기 것으로 바꿀 때, 언리얼 DefaultScalability.ini 와 유니티 품질 창 편집의 꼴)
	// - 준 항목만 바꾸고 나머지는 그대로다. 범위로 잘라 쥐고, 모르는 항목과 꼴이 틀린 값은 경고를 찍고 뺀다.
	//==============================================================================
	/**
	 * @param { string } level 고칠 단계. (QualityLevel)
	 * @param { object } values 바꿀 항목. ({ 항목: 값 })
	 * @example <caption>낮음의 렌더 배율을 게임 값으로 바꾸기</caption>
	 * import { QualitySettings, QualityLevel, QualityItem } from "./build/vanilla.js";
	 *
	 * const qualitySettings = new QualitySettings(QualityLevel.low);
	 * qualitySettings.setLevelValues(QualityLevel.low, { renderScale: 0.75 });
	 * const lowValues = qualitySettings.readLevelValues(QualityLevel.low);
	 * console.log(lowValues.renderScale, qualitySettings.getValue(QualityItem.renderScale), qualitySettings.toJson());
	 */
	setLevelValues(level, values) {
		if (!isQualityLevel(level)) {
			console.warn("QualitySettings: unknown quality level \"" + level + "\" is ignored.");
			return;
		}
		if (!isJsonObject(values)) {
			console.warn("QualitySettings: level values must be an object of { item: value }, ignored.");
			return;
		}
		const levelValues = this.#levelValueTable[level];
		let isCurrentLevelChanged = false;
		for (const item of System.Object.keys(values)) {
			const itemDescription = QUALITY_ITEM_DESCRIPTION_MAP.get(item);
			if (itemDescription === undefined) {
				console.warn("QualitySettings: unknown quality item \"" + item + "\" is ignored.");
				continue;
			}
			const itemValue = readItemValue(itemDescription, values[item]);
			if (itemValue === undefined) {
				console.warn("QualitySettings: invalid value " + System.String(values[item]) + " for quality item \"" + item + "\" is ignored.");
				continue;
			}
			if (levelValues[item] === itemValue) {
				continue;
			}
			levelValues[item] = itemValue;
			if (level === this.#level && !this.#overrideValueMap.has(item)) {
				isCurrentLevelChanged = true;
			}
		}
		if (isCurrentLevelChanged) {
			this.markChanged();
		}
	}

	//==============================================================================
	// 기기 한도 반환. (처음 읽은 값을 쥐어 둔다)
	//==============================================================================
	/**
	 * @returns { object | null } { maximumSampleCount, maximumAnisotropy, maximumTextureSize, isFloatColorSupported } 얼린 객체.
	 * (컨텍스트 없이 지었거나 컨텍스트를 잃은 동안이면 null. maximumAnisotropy 는 이방성 확장이 없으면 1)
	 */
	readDeviceLimits() {
		if (this.#deviceLimits !== null) {
			return this.#deviceLimits;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (webGL2RenderingContext === null || webGL2RenderingContext.isContextLost()) {
			return null;
		}
		const maximumSampleCount = webGL2RenderingContext.getParameter(webGL2RenderingContext.MAX_SAMPLES);
		const maximumTextureSize = webGL2RenderingContext.getParameter(webGL2RenderingContext.MAX_TEXTURE_SIZE);
		const anisotropicExtension = webGL2RenderingContext.getExtension("EXT_texture_filter_anisotropic");
		let maximumAnisotropy = 1;
		if (anisotropicExtension !== null) {
			maximumAnisotropy = webGL2RenderingContext.getParameter(anisotropicExtension.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
		}
		const isFloatColorSupported = readFloatColorSupport(webGL2RenderingContext);
		const postProcessColorFormat = isFloatColorSupported ? webGL2RenderingContext.RGBA16F : webGL2RenderingContext.RGBA8;
		this.#screenSampleCountList = readSupportedSampleCountList(webGL2RenderingContext, [webGL2RenderingContext.RGB8, webGL2RenderingContext.DEPTH24_STENCIL8]);
		this.#postProcessSampleCountList = readSupportedSampleCountList(webGL2RenderingContext, [postProcessColorFormat, webGL2RenderingContext.DEPTH_COMPONENT24]);
		this.#deviceLimits = System.Object.freeze({
			maximumSampleCount: maximumSampleCount,
			maximumAnisotropy: maximumAnisotropy,
			maximumTextureSize: maximumTextureSize,
			isFloatColorSupported: isFloatColorSupported,
		});
		return this.#deviceLimits;
	}

	//==============================================================================
	// 기기 한도로 줄인 실제 값 반환. (기기 한도를 모르면 지금 값 그대로)
	// - MSAA 표본 수: 그 판의 포맷이 받는 수 가운데 값보다 크거나 같은 가장 작은 것, 없으면 가장 큰 것. (4 만 받는 기기에서 2 는 4)
	// - 이방성: 2 이상이면 기기 상한 아래로. (상한이 2 보다 작으면 1)
	// - 그림자 맵 한 변: MAX_TEXTURE_SIZE 아래로.
	// - hdr, bloomHighPrecision: 실수 판을 못 쓰는 기기면 거짓.
	//==============================================================================
	/**
	 * @param { string } item 항목. (QualityItem)
	 * @returns { boolean | number | string | undefined } 실제로 걸리는 값. (모르는 항목이면 경고를 찍고 undefined)
	 * @example <caption>이 기기에서 걸리는 MSAA 표본 수 보기</caption>
	 * import { Engine, EngineConfiguration, Scene, QualityLevel, QualityItem } from "./build/vanilla.js";
	 *
	 * const engine = new Engine(new EngineConfiguration());
	 * const qualitySettings = engine.getQualitySettings();
	 * qualitySettings.setLevel(QualityLevel.ultra);
	 * const sampleCount = qualitySettings.getValue(QualityItem.screenMsaaSampleCount);
	 * const effectiveSampleCount = qualitySettings.readEffectiveValue(QualityItem.screenMsaaSampleCount);
	 * console.log(sampleCount, effectiveSampleCount, qualitySettings.readDeviceLimits());
	 * engine.run(new Scene());
	 */
	readEffectiveValue(item) {
		const value = this.getValue(item);
		if (value === undefined) {
			return undefined;
		}
		const deviceLimits = this.readDeviceLimits();
		if (deviceLimits === null) {
			return value;
		}
		switch (item) {
			case QualityItem.screenMsaaSampleCount: {
				return chooseSampleCount(value, this.#screenSampleCountList);
			}
			case QualityItem.postProcessMsaaSampleCount: {
				return chooseSampleCount(value, this.#postProcessSampleCountList);
			}
			case QualityItem.textureAnisotropy: {
				if (value < 2) {
					return value;
				}
				const limitedAnisotropy = System.Math.min(value, System.Math.floor(deviceLimits.maximumAnisotropy));
				if (limitedAnisotropy < 2) {
					return 1;
				}
				return limitedAnisotropy;
			}
			case QualityItem.shadowResolution:
			case QualityItem.localShadowResolution:
			case QualityItem.localShadowTileResolution:
			case QualityItem.characterShadowResolution: {
				return System.Math.min(value, deviceLimits.maximumTextureSize);
			}
			case QualityItem.hdr:
			case QualityItem.bloomHighPrecision: {
				return value && deviceLimits.isFloatColorSupported;
			}
			default: {
				return value;
			}
		}
	}

	//==============================================================================
	// 바뀜 차례 번호 반환. (지금 값이나 단계가 바뀔 때마다 하나씩 오른다, 단계 값을 따르는 객체가 프레임 입구에서 견준다)
	//==============================================================================
	/**
	 * @returns { number } 바뀜 차례 번호. (지은 때 0)
	 */
	getChangeSerial() {
		return this.#changeSerial;
	}

	//==============================================================================
	// 바뀜 알림 리스너 더하기. ((values, changedItemList) => void)
	// - 바꾼 그 자리에서 부르지 않고, 다음 프레임 첫머리에 엔진이 dispatchChanges 로 한 번 모아 부른다.
	//   그 사이 여러 번 바꿔도 한 번이고, values 는 그때의 readValues(), changedItemList 는 지난 알림 뒤로 값이 달라진 항목(QualityItem 차례)이다.
	//   단계만 바뀌고 값이 같으면 changedItemList 가 빈 채로 부른다. 바꿨다 되돌려 단계와 값이 모두 같으면 부르지 않는다.
	//==============================================================================
	/**
	 * @param { Function } listener (values, changedItemList) => void.
	 * @returns { number } 리스너 번호. (removeChangeListener 에 넘긴다, 함수가 아니면 경고를 찍고 0)
	 * @example <caption>바뀐 항목을 다음 프레임 첫머리에 한 번 받기</caption>
	 * import { QualitySettings, QualityLevel, QualityItem } from "./build/vanilla.js";
	 *
	 * const qualitySettings = new QualitySettings();
	 * const listenerId = qualitySettings.addChangeListener((values, changedItemList) => {
	 * 	console.log(changedItemList.length, values.renderScale);
	 * });
	 * qualitySettings.setLevel(QualityLevel.low);
	 * qualitySettings.setValue(QualityItem.renderScale, 0.5);
	 * qualitySettings.dispatchChanges();
	 * qualitySettings.removeChangeListener(listenerId);
	 */
	addChangeListener(listener) {
		if (typeof listener !== "function") {
			console.warn("QualitySettings: change listener must be a function, ignored.");
			return 0;
		}
		const listenerId = this.#nextListenerId;
		++this.#nextListenerId;
		this.#listenerEntryList.push({ id: listenerId, listener: listener });
		return listenerId;
	}

	//==============================================================================
	// 바뀜 알림 리스너 빼기.
	//==============================================================================
	/**
	 * @param { number } listenerId addChangeListener 가 돌려준 번호.
	 * @returns { boolean } 뺐으면 참. (없는 번호면 거짓)
	 */
	removeChangeListener(listenerId) {
		const listenerIndex = this.#listenerEntryList.findIndex((listenerEntry) => listenerEntry.id === listenerId);
		if (listenerIndex < 0) {
			return false;
		}
		this.#listenerEntryList.splice(listenerIndex, 1);
		return true;
	}

	//==============================================================================
	// 모아 둔 바뀜 알리기. (엔진이 프레임 첫머리에 한 번 부른다, 엔진 없이 쓸 때는 부르는 쪽이 부른다)
	// - 지난 알림 뒤로 단계나 값이 달라졌을 때만 리스너를 더한 차례로 부른다. 리스너가 던진 예외는 console.error 로 찍고 다음 리스너를 부른다.
	// - 리스너 안에서 바꾼 것은 다음 알림에 간다. 리스너 안에서 더한 리스너는 이번에 부르지 않고, 뺀 리스너는 차례가 와도 부르지 않는다.
	//==============================================================================
	/**
	 * @returns { boolean } 리스너에 알렸으면 참. (바뀐 것이 없으면 거짓)
	 */
	dispatchChanges() {
		const values = this.readValues();
		const level = this.#level;
		const notifiedValues = this.#notifiedValues;
		const changedItemList = [];
		for (const item of QUALITY_ITEM_LIST) {
			if (values[item] !== notifiedValues[item]) {
				changedItemList.push(item);
			}
		}
		if (changedItemList.length === 0 && level === this.#notifiedLevel) {
			return false;
		}
		this.#notifiedValues = values;
		this.#notifiedLevel = level;
		System.Object.freeze(changedItemList);
		const listenerEntryList = this.#listenerEntryList.slice();
		for (const listenerEntry of listenerEntryList) {
			if (!this.#listenerEntryList.includes(listenerEntry)) {
				continue;
			}
			try {
				listenerEntry.listener(values, changedItemList);
			}
			catch (error) {
				console.error(error);
			}
		}
		return true;
	}

	//==============================================================================
	// JSON 객체로. (두 엔진 같은 꼴, JSON.stringify 로 바로 쓸 수 있는 새 객체)
	// - level 은 지금 단계, values 는 덮어쓴 항목 모두, levelValues 는 엔진 기본 표와 다르게 고친 단계 값만 담는다. (QualityItem 차례)
	//==============================================================================
	/**
	 * @returns { object } { level, values, levelValues }
	 * @example <caption>JSON 으로 저장하고 다른 품질 설정에 걸기</caption>
	 * import { QualitySettings, QualityLevel, QualityItem } from "./build/vanilla.js";
	 *
	 * const qualitySettings = new QualitySettings();
	 * qualitySettings.setLevel(QualityLevel.high);
	 * qualitySettings.setValue(QualityItem.screenMsaaSampleCount, 2);
	 * const jsonText = JSON.stringify(qualitySettings.toJson());
	 * const loadedQualitySettings = new QualitySettings();
	 * const isApplied = loadedQualitySettings.applyJson(jsonText);
	 * console.log(jsonText, isApplied, loadedQualitySettings.getLevel(), loadedQualitySettings.getValue(QualityItem.screenMsaaSampleCount));
	 */
	toJson() {
		const values = {};
		for (const item of QUALITY_ITEM_LIST) {
			if (this.#overrideValueMap.has(item)) {
				values[item] = this.#overrideValueMap.get(item);
			}
		}
		const levelValueTable = {};
		for (const level of QUALITY_LEVEL_LIST) {
			const levelValues = this.#levelValueTable[level];
			const defaultLevelValues = DEFAULT_LEVEL_VALUE_TABLE[level];
			let changedLevelValues = null;
			for (const item of QUALITY_ITEM_LIST) {
				if (levelValues[item] === defaultLevelValues[item]) {
					continue;
				}
				if (changedLevelValues === null) {
					changedLevelValues = {};
				}
				changedLevelValues[item] = levelValues[item];
			}
			if (changedLevelValues !== null) {
				levelValueTable[level] = changedLevelValues;
			}
		}
		return { level: this.#level, values: values, levelValues: levelValueTable };
	}

	//==============================================================================
	// JSON 걸기. (toJson 의 객체나 그 JSON 글, 템플릿과 저장에 같이 쓴다)
	// - 있는 키만 건다. 없는 키(level, values, levelValues)는 그대로 둔다.
	// - level: 그 단계를 고른다.
	// - levelValues: 모든 단계 표를 엔진 기본으로 되돌린 뒤 준 값을 고친다. (그 칸이 고친 것 모두를 담는다, toJson 과 맞물림)
	// - values: 덮어쓰기를 모두 푼 뒤 준 항목을 덮어쓴다. (그 칸이 덮어쓴 것 모두를 담는다, 없는 항목은 단계 값을 따른다)
	// - 모르는 키, 단계, 항목과 꼴이 틀린 값은 경고를 찍고 그것만 뺀다. 알림은 다른 바꿈처럼 다음 프레임 첫머리에 한 번 간다.
	//==============================================================================
	/**
	 * @param { object | string } json toJson() 이 돌려준 객체나 그 JSON 글.
	 * @returns { boolean } 걸었으면 참. (JSON 글을 풀 수 없거나 객체가 아니면 경고를 찍고 아무것도 바꾸지 않고 거짓)
	 * @example <caption>템플릿 설정 글 걸기</caption>
	 * import { QualitySettings, QualityItem } from "./build/vanilla.js";
	 *
	 * const qualitySettings = new QualitySettings();
	 * qualitySettings.applyJson("{ \"level\": \"low\", \"values\": { \"screenMsaaSampleCount\": 4 }, \"levelValues\": { \"low\": { \"renderScale\": 0.75 } } }");
	 * console.log(qualitySettings.getLevel(), qualitySettings.getValue(QualityItem.screenMsaaSampleCount), qualitySettings.getValue(QualityItem.renderScale));
	 */
	applyJson(json) {
		let data = json;
		if (typeof json === "string") {
			try {
				data = System.JSON.parse(json);
			}
			catch (error) {
				console.warn("QualitySettings: quality JSON text could not be parsed, ignored.", error);
				return false;
			}
		}
		if (!isJsonObject(data)) {
			console.warn("QualitySettings: quality JSON must be an object of { level, values, levelValues }, ignored.");
			return false;
		}
		for (const key of System.Object.keys(data)) {
			if (key !== "level" && key !== "values" && key !== "levelValues") {
				console.warn("QualitySettings: unknown quality JSON key \"" + key + "\" is ignored.");
			}
		}
		if ("level" in data) {
			this.setLevel(data.level);
		}
		if ("levelValues" in data) {
			const levelValueTable = data.levelValues;
			if (isJsonObject(levelValueTable)) {
				const defaultLevelValueTable = createDefaultLevelValueTable();
				for (const level of QUALITY_LEVEL_LIST) {
					this.setLevelValues(level, defaultLevelValueTable[level]);
				}
				for (const level of System.Object.keys(levelValueTable)) {
					this.setLevelValues(level, levelValueTable[level]);
				}
			}
			else {
				console.warn("QualitySettings: quality JSON \"levelValues\" must be an object, ignored.");
			}
		}
		if ("values" in data) {
			const values = data.values;
			if (isJsonObject(values)) {
				this.clearAllValues();
				for (const item of System.Object.keys(values)) {
					this.setValue(item, values[item]);
				}
			}
			else {
				console.warn("QualitySettings: quality JSON \"values\" must be an object, ignored.");
			}
		}
		return true;
	}

	//==============================================================================
	// 바뀜 표시. (값 사본을 버리고 바뀜 차례 번호를 올린다)
	//==============================================================================
	/**
	 * @private
	 */
	markChanged() {
		this.#valuesSnapshot = null;
		++this.#changeSerial;
	}
}

//==============================================================================
// 엔진의 품질 설정 반환. (품질 항목을 따르는 엔진 객체가 프레임 입구에서 쓴다, 러스트 판 read_global_quality_snapshot)
// - 엔진이 없는 페이지(엔진 없이 지은 헤드리스 툰 시험 같은 것)는 null 이다. 그때 객체는 따르지 않고 지금 값(= 보통)을 쓴다.
//==============================================================================
/**
 * @returns { QualitySettings | null } 엔진의 품질 설정. (엔진이 없으면 null)
 * @example <caption>엔진이 없는 페이지는 null</caption>
 * import { readEngineQualitySettings } from "./src/core/qualitysettings.js";
 * if (globalThis.vanillaEngine === undefined && readEngineQualitySettings() !== null) {
 * 	throw new Error("unexpected quality settings");
 * }
 */
export function readEngineQualitySettings() {
	const engine = System.vanillaEngine;
	if (engine === undefined || engine === null || typeof engine.getQualitySettings !== "function") {
		return null;
	}
	return engine.getQualitySettings();
}
