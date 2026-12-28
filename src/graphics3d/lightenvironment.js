//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { IndirectMode } from "./shader.js";
import { readPointLightShadowNear } from "./shadowmap.js";
import { rotateIrradianceVectors } from "./sphericalharmonics.js";
import { QualityItem, readEngineQualitySettings } from "../core/qualitysettings.js";
import { Vector3 } from "../base/vector3.js";


/**
 * @example <caption>해와 반구 바탕빛, 채움 빛, 스포트라이트 하나를 건 장면 빛</caption>
 * import { LightEnvironment } from "./vanilla.js";
 * const lightEnvironment = new LightEnvironment();
 * lightEnvironment.setLight([-0.4, -1, -0.3], [0.85, 0.82, 0.78], [0.3, 0.33, 0.42], [0.16, 0.15, 0.14]);
 * lightEnvironment.setFillLight([0.5, -0.2, 0.6], [0.12, 0.14, 0.2]);
 * lightEnvironment.setPointLights([{ position: [0, 3, 0], color: [1, 0.8, 0.6], intensity: 3, range: 6, direction: [0, -1, 0], innerConeAngle: 0.3, outerConeAngle: 0.6 }]);
 * if (lightEnvironment.getPointLightCount() !== 1) {
 * 	throw new Error("unexpected point light count");
 * }
 */


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 한 그리기에 받는 점광과 스포트라이트 수의 상한. (셰이더의 유니폼 배열 크기, 모든 셰이딩 모형이 같다)
export const LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS = 8;

/**
 * 장면 빛 하나가 드는 점광과 스포트라이트 수의 상한. (넘는 것은 버린다)
 * - 물체 하나에는 그 물체에 닿는 빛 가운데 센 것부터 LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 개까지 걸린다.
 * @example <caption>장면에 등 백 개 걸기</caption>
 * import { LightEnvironment, LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS, LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS } from "./vanilla.js";
 * const lightEnvironment = new LightEnvironment();
 * lightEnvironment.setPointLights(Array.from({ length: 100 }, (unused, index) => ({ position: [index % 10 * 4, 2, Math.floor(index / 10) * 4], color: [1, 0.8, 0.6], intensity: 2, range: 5 })));
 * if (lightEnvironment.getPointLights().length !== 100 || lightEnvironment.getPointLightCount() !== LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS || LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS !== 512) {
 * 	throw new Error("unexpected point light count");
 * }
 */
export const LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS = 512;

/**
 * 빛의 굽기 꼴. (라이트맵과 라이트 프로브를 굽는 도구가 무엇을 굽고, 구운 것을 받는 그리기가 무엇을 빼는지 정한다)
 * - realtime 은 굽지 않는다. (움직이거나 켜고 끄는 빛, 유니티 Realtime, 언리얼 Movable)
 * - mixed 는 튕긴 빛만 굽는다. 직접 빛과 그림자는 실시간이다. (유니티 Mixed 의 Baked Indirect, 언리얼 Stationary, 고도 Dynamic)
 * - baked 는 직접 빛까지 굽는다. 구운 것을 받는 그리기에는 실시간으로 더하지 않는다. (유니티 Baked, 언리얼 Static)
 * @example <caption>방 안의 등을 통째로 굽기</caption>
 * import { LightEnvironment, LightBakeMode } from "./vanilla.js";
 * const lightEnvironment = new LightEnvironment();
 * lightEnvironment.setPointLights([{ position: [0, 2.5, 0], color: [1, 0.9, 0.7], intensity: 2, bakeMode: LightBakeMode.baked }]);
 * if (lightEnvironment.getPointLights()[0].bakeMode !== LightBakeMode.baked) {
 * 	throw new Error("unexpected bake mode");
 * }
 */
export const LightBakeMode = System.Object.freeze({
	realtime: "realtime", // 굽지 않는다. (처음 값)
	mixed: "mixed", // 튕긴 빛만 굽는다.
	baked: "baked", // 직접 빛까지 굽는다.
});

// 직접 빛까지 구운 빛의 비트 가운데 해와 채움 빛의 자리. (점광은 비트 0 ~ 7)
export const BAKED_SUN_BIT = 256;
export const BAKED_FILL_BIT = 512;
const BAKED_LISTED_POINT_BIT = 1024; // 물체마다 점광을 고르는 장면에 구운 점광이 있다. (빛 올리기의 열쇠로만 쓴다)

// 장면 빛마다 다른 번호를 주는 셈.
let nextLightEnvironmentId = 1;


//==============================================================================
// 3 수 벡터 길이를 1 로. (길이 0 이면 아래쪽)
//==============================================================================
/**
 * @param { Array<number> } direction - [x, y, z].
 * @returns { Array<number> } 길이 1 인 [x, y, z].
 */
function normalizeDirection(direction) {
	const length = System.Math.hypot(direction[0], direction[1], direction[2]);
	if (length <= 0) {
		return [0, -1, 0];
	}
	return [direction[0] / length, direction[1] / length, direction[2] / length];
}


//==============================================================================
// 장면 빛. (한 조명 체계, 재질 종류와 상관없이 장면이 드는 빛)
// - 장면 빛은 장면 것이고 빛에 어떻게 반응할지는 재질 것이다. (툰의 그늘 램프, 림, 하이라이트는 ToonLightResponse)
//   지금은 ToonLightSet 이 이 장면 빛 하나와 툰 빛 반응 하나를 쥐는 겉이고, 툰 렌더러가 그 겉에서 이것을 꺼내 읽는다.
// - 해(주광): 방향(sunDirection)은 빛이 나아가는 쪽이다. 면에서 해 쪽을 가리키는 방향의 반대다. (위에서 내리쬐면 [0, -1, 0]) 그림자를 받는다.
// - 바탕빛: 하늘색과 땅색을 노멀의 위아래(N.y x 0.5 + 0.5)로 섞는다. (반구 빛, IndirectMode.hemisphere)
// - 채움 빛(fill): 그림자를 받지 않는 둘째 방향광. 방향의 뜻은 해와 같다. 기본 색 0 이면 없다.
// - 점광과 스포트라이트: 장면에 LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS 까지, 물체 하나에는 닿는 빛 가운데 센 것부터 LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 까지. { position, color(선형), intensity, range, decay, rangeExponent, wrap, direction, innerConeAngle, outerConeAngle, castsShadow, shadowNear }
//   castsShadow 가 true 인 빛은 ShadowAtlas.updateLights 가 그림자 칸을 준다. (점광은 큐브 여섯 면, 스포트라이트는 원근 한 칸, 먼 거리는 range, 가까운 거리는 shadowNear 기본 0.05, 아주 작은 빛은 range 에 견줘 줄인다, readPointLightShadowNear)
//   감쇠는 창 x 거리 감쇠다. 창은 range 가 0 보다 크면 (1 - (거리 / range)^rangeExponent) 를 0 ~ 1 로 막아 제곱, 0 이면 1. 거리 감쇠는 decay 가 0 보다 크면 1 / max(거리^decay, 0.01), 0 이면 1.
//   기본(decay 2, rangeExponent 4)은 three.js 와 언리얼, 고도 4 의 점광 꼴이다.
//   direction(빛이 나아가는 쪽)을 주면 스포트라이트다. 각 감쇠는 glTF KHR_lights_punctual 꼴로 clamp(cos 각 x scale + offset, 0, 1) 의 제곱이다. (innerConeAngle 기본 0, outerConeAngle 기본 π/4, 라디안)
//   받는 몫은 감싸기(wrap) (dot(N, L) + wrap) / (1 + wrap) 이다. (0 이면 램버트, GPU Gems 1 의 wrap lighting)
// - 점광 수의 한도: 품질 항목 pointLightLimit 을 따른다. (유니티 URP 의 Per Object Limit, setPointLightLimit 을 부르면 따르지 않는다)
//   장면의 점광이 LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 이하면 앞에서부터 한도까지 모든 물체가 같은 빛을 받는다. 그보다 많으면 물체(인스턴스)마다 닿는 빛을 골라 센 것부터 한도까지 받는다.
//   세기는 밝기 x 범위 창 x 거리 감쇠를 물체의 경계 구로 셈한 것이다. range 를 주어야 멀리 있는 빛을 거르고, 빛이 물체에서 멀어질 때 밝기가 0 이 된 뒤에 빠진다.
//   지형 조각, 바닥 평면, 영구 인스턴스 버퍼는 통째로 물체 하나다. 한 물체에 한도보다 많은 빛이 닿으면 약한 빛이 빠져 이웃 물체와의 경계에서 밝기가 갈릴 수 있다. (작게 나누거나 range 를 줄인다)
// - 색은 모두 선형 색이다. (HDR 이면 1 을 넘어도 된다)
// - 고치면 판 번호(getVersion)가 오른다.
// - 받는 그림자: 해 그림자 판(ShadowMap)과 점광, 스포트라이트 그림자 아틀라스(ShadowAtlas)를 세기와 함께 쥔다. (setShadowMap, setShadowAtlas)
//   판과 아틀라스는 쥐기만 한다. (짓고 그리고 지우는 것은 부르는 쪽) 바꾸면 빛 판 번호(getVersion)가 아니라 그림자 판 번호(getShadowVersion)가 오른다. (빛 값을 다시 올리지 않는다)
//   렌더러는 기본 빛 묶음의 장면 빛에서 프레임마다 하나를 읽는다. (ToonRenderer.setShadow, setLocalShadows 는 이것을 고치는 겉, 그리기마다 준 빛 묶음의 받는 그림자는 읽지 않는다)
// - 안개(setFog): 카메라에서의 거리로 색을 섞는다. 안개를 받는 재질(MaterialBase.getReceivesFog)이 메시 꼴 셰이더를 든 것(LitMaterial, UnlitMaterial)이면 받는다. 기본은 없다.
// - 환경(setEnvironmentMap): 장면을 둘러싼 빛이다. (EnvironmentMap, .hdr 그림이나 여섯 장이나 절차 하늘) 받으면 LitMaterial 의 바탕빛이 하늘과 땅 반구 대신 환경의 구면 조화 함수가 되고, 거칠기마다 거른 환경을 비춘다.
//   돌림(setEnvironmentRotation, 가로 각), 노출(setEnvironmentExposure), 반사 세기(setReflectionIntensity)는 장면 빛의 값이다. 노출은 바탕빛과 반사와 배경 하늘에 같이 걸린다.
//   반사는 품질 항목 environmentReflection 을 따른다. (setReflectionEnabled 를 부르면 따르지 않는다) 끄거나 아직 짓는 중이면 반사 방향의 바탕빛으로 대신한다.
//   툰은 빛 반응에서 고른 것(ToonLightResponse.setEnvironmentDiffuse)만 바탕빛으로 받는다. 재질이 간접광 받는 길을 hemisphere 로 정하면(MaterialBase.setReceivesIndirect) 그 재질의 바탕빛은 반구 그대로다.
//   환경맵은 렌더러의 기본 빛 묶음이 받은 것을 프레임 시작에 짓는다. 그리기마다 준 빛 묶음의 환경맵은 EnvironmentMap.build 나 update 로 먼저 짓는다.
// - 배경 하늘(setSkyVisible): 환경을 배경으로 그린다. 불투명한 것 다음, 비치는 것 앞에 가장 먼 깊이로 그린다. (DrawQueue3D 가 저절로, 바로 그릴 때는 ToonRenderer.drawSky)
//   흐림(setSkyBlur)은 0 이면 원본 그대로 또렷하고 1 이면 가장 거친 반사만큼 흐리다.
// - 환경의 값을 고치면 빛 판 번호가 아니라 환경 판 번호(getEnvironmentVersion)가 오른다.
// - 반사 프로브(setReflectionProbes): 상자 구역 안의 물체가 비추는 그 자리의 둘레다. (ReflectionProbeGroup) 구역 밖과 두 프로브가 남긴 몫은 환경이고, 환경맵이 없으면 하늘과 땅 반구다.
//   반사를 끄면(품질 낮음의 environmentReflection) 프로브도 비추지 않는다. 화소마다 섞기와 상자 투영은 품질 항목 reflectionProbeBlending, reflectionProbeBoxProjection 을 따른다. (setReflectionProbeBlending, setReflectionProbeBoxProjection 을 부르면 따르지 않는다)
// - 라이트 프로브(setLightProbes): 격자에 담은 자리마다의 바탕빛이다. (LightProbeGroup) 있으면 LitMaterial 의 바탕빛이 환경이나 반구 대신 물체 자리의 프로브가 된다. 재질의 IndirectSource 가 hemisphere 나 environment 면 받지 않는다.
//   툰은 빛 반응에서 고른 것(ToonLightResponse.setLightProbeDiffuse)만 받는다.
// - 라이트맵(setLightmaps): 굽는 도구(tools/lightbaker)가 낸 구운 빛의 목록이다. (Lightmap) 그리기 꼴의 lightmapIndex 가 목록의 자리, lightmapScaleOffset 이 그 안의 자리이고, 두 번째 UV 로 읽는다.
//   LitMaterial 은 바탕빛이 반구나 환경이나 프로브 대신 라이트맵이 된다. 재질의 IndirectSource 가 auto 나 lightmap 일 때다. 툰은 빛 반응에서 고른 것(ToonLightResponse.setLightmapDiffuse)만 받는다.
//   방향 라이트맵과 쌍삼차 읽기는 품질 항목 lightmapDirectional, lightmapBicubic 을 따른다. (setLightmapDirectional, setLightmapBicubic 을 부르면 따르지 않는다)
// - 빛마다의 굽기 꼴(LightBakeMode): realtime 은 굽지 않는 빛, mixed 는 간접만 굽고 직접은 실시간인 빛, baked 는 직접까지 구운 빛이다. (해는 setSunBakeMode, 채움 빛은 setFillBakeMode, 점광은 bakeMode 칸)
//   baked 인 빛은 구운 것을 받는 그리기(라이트맵이나 라이트 프로브)에서 빠진다. (라이트맵과 프로브에 이미 들어 있어 두 번 더하지 않는다) 구운 것을 받지 않는 그리기는 실시간으로 비춘다.
//==============================================================================
/**
 * @example <caption>빛 묶음이 쥔 장면 빛 꺼내 보기</caption>
 * import { ToonLightSet } from "./vanilla.js";
 * const lightSet = new ToonLightSet();
 * lightSet.setSunDirection([0, -1, 0]);
 * const lightEnvironment = lightSet.getLightEnvironment();
 * if (lightEnvironment.getSunDirection()[1] !== -1) {
 * 	throw new Error("unexpected sun direction");
 * }
 */
export class LightEnvironment {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #id;
	/** @private @type { number } */ #version;
	/** @private @type { Array<number> } */ #sunDirection;
	/** @private @type { Array<number> } */ #sunColor;
	/** @private @type { Array<number> } */ #skyColor;
	/** @private @type { Array<number> } */ #groundColor;
	/** @private @type { Array<number> } */ #fillDirection;
	/** @private @type { Array<number> } */ #fillColor;
	/** @private @type { Array<object> } */ #pointLights;
	/** @private @type { number } */ #pointLightLimit;
	/** @private @type { boolean } */ #isPointLightLimitQualityFollowing; // 점광 수의 한도가 품질 항목 pointLightLimit 을 따르는지. (처음 따름, setPointLightLimit 을 부르면 끈다)
	/** @private @type { number } */ #appliedQualityChangeSerial; // 마지막으로 건 품질 설정의 바뀜 차례 번호. (-1 이면 다음에 건다)
	/** @private @type { object | null } */ #shadowMap; // 받을 해 그림자 판. (ShadowMap, 없으면 null)
	/** @private @type { number } */ #shadowStrength; // 해 그림자 세기.
	/** @private @type { object | null } */ #shadowAtlas; // 받을 점광과 스포트라이트 그림자 아틀라스. (ShadowAtlas, 없으면 null)
	/** @private @type { number } */ #shadowAtlasStrength; // 아틀라스 그림자 세기.
	/** @private @type { number } */ #shadowVersion; // 받는 그림자를 바꿀 때마다 오르는 번호.
	/** @private @type { object | null } */ #fog; // 거리 안개. ({ color, startDistance, endDistance }, 없으면 null)
	/** @private @type { EnvironmentMap | null } */ #environmentMap; // 받을 환경맵. (없으면 null)
	/** @private @type { string } */ #indirectMode; // 환경맵이 있을 때의 바탕빛 길. (IndirectMode, sphericalHarmonics 나 hemisphere)
	/** @private @type { number } */ #environmentRotation; // 환경의 가로 돌림. (라디안, 위에서 보아 시계 반대쪽)
	/** @private @type { number } */ #environmentExposure; // 환경의 밝기 배.
	/** @private @type { number } */ #reflectionIntensity; // 환경 반사의 세기.
	/** @private @type { boolean } */ #isReflectionEnabled; // 환경 반사를 읽을지.
	/** @private @type { boolean } */ #isReflectionQualityFollowing; // 환경 반사가 품질 항목 environmentReflection 을 따르는지. (처음 따름, setReflectionEnabled 를 부르면 끈다)
	/** @private @type { ReflectionProbeGroup | null } */ #reflectionProbes; // 받을 반사 프로브 무리. (없으면 null)
	/** @private @type { boolean } */ #isReflectionProbeBlending; // 반사 프로브를 화소마다 섞을지.
	/** @private @type { boolean } */ #isReflectionProbeBlendingQualityFollowing; // 섞기가 품질 항목을 따르는지.
	/** @private @type { boolean } */ #isReflectionProbeBoxProjection; // 반사 프로브의 상자 투영을 받을지.
	/** @private @type { boolean } */ #isReflectionProbeBoxProjectionQualityFollowing; // 상자 투영이 품질 항목을 따르는지.
	/** @private @type { LightProbeGroup | null } */ #lightProbes; // 받을 라이트 프로브 무리. (없으면 null)
	/** @private @type { Array<Lightmap> } */ #lightmaps; // 받을 라이트맵 목록. (그리기 꼴의 lightmapIndex 가 자리)
	/** @private @type { boolean } */ #isLightmapDirectional; // 방향 라이트맵을 읽을지.
	/** @private @type { boolean } */ #isLightmapDirectionalQualityFollowing; // 그것이 품질 항목을 따르는지.
	/** @private @type { boolean } */ #isLightmapBicubic; // 라이트맵을 쌍삼차로 읽을지.
	/** @private @type { boolean } */ #isLightmapBicubicQualityFollowing; // 그것이 품질 항목을 따르는지.
	/** @private @type { string } */ #sunBakeMode; // 해의 굽기 꼴. (LightBakeMode)
	/** @private @type { string } */ #fillBakeMode; // 채움 빛의 굽기 꼴. (LightBakeMode)
	/** @private @type { Float64Array } */ #baseIrradianceVectors; // 장면의 바탕빛을 확산 벡터로 옮긴 것. (라이트 프로브가 없는 자리의 빛)
	/** @private @type { Array<number> } */ #baseIrradianceKey; // 그것을 셈한 때의 판 번호와 배.
	/** @private @type { boolean } */ #isSkyVisible; // 환경을 배경으로 그릴지.
	/** @private @type { number } */ #skyBlur; // 배경 하늘의 흐림. (0 ~ 1)
	/** @private @type { number } */ #environmentVersion; // 환경의 값을 바꿀 때마다 오르는 번호.

	//==============================================================================
	// 생성. (기본은 비스듬히 내리쬐는 따뜻한 해, 서늘한 하늘과 어두운 땅의 반구 바탕빛)
	//==============================================================================
	constructor() {
		this.#id = nextLightEnvironmentId;
		nextLightEnvironmentId += 1;
		this.#version = 0;
		this.#sunDirection = [-0.4, -1.0, -0.3];
		this.#sunColor = [0.84, 0.8, 0.74];
		this.#skyColor = [0.3, 0.33, 0.42];
		this.#groundColor = [0.17, 0.16, 0.15];
		this.#fillDirection = [0, -1, 0];
		this.#fillColor = [0, 0, 0];
		this.#pointLights = [];
		this.#pointLightLimit = LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS;
		this.#isPointLightLimitQualityFollowing = true;
		this.#appliedQualityChangeSerial = -1;
		this.#shadowMap = null;
		this.#shadowStrength = 0.6;
		this.#shadowAtlas = null;
		this.#shadowAtlasStrength = 1;
		this.#shadowVersion = 0;
		this.#fog = null;
		this.#environmentMap = null;
		this.#indirectMode = IndirectMode.sphericalHarmonics;
		this.#environmentRotation = 0;
		this.#environmentExposure = 1;
		this.#reflectionIntensity = 1;
		this.#isReflectionEnabled = true;
		this.#isReflectionQualityFollowing = true;
		this.#reflectionProbes = null;
		this.#isReflectionProbeBlending = true;
		this.#isReflectionProbeBlendingQualityFollowing = true;
		this.#isReflectionProbeBoxProjection = true;
		this.#isReflectionProbeBoxProjectionQualityFollowing = true;
		this.#lightProbes = null;
		this.#lightmaps = [];
		this.#isLightmapDirectional = true;
		this.#isLightmapDirectionalQualityFollowing = true;
		this.#isLightmapBicubic = false;
		this.#isLightmapBicubicQualityFollowing = true;
		this.#sunBakeMode = LightBakeMode.realtime;
		this.#fillBakeMode = LightBakeMode.realtime;
		this.#baseIrradianceVectors = new System.Float64Array(36);
		this.#baseIrradianceKey = [-1, -1, -1, 0];
		this.#isSkyVisible = false;
		this.#skyBlur = 0;
		this.#environmentVersion = 0;
	}

	//==============================================================================
	// 고친 판 올리기.
	//==============================================================================
	markChanged() {
		this.#version += 1;
	}

	//==============================================================================
	// 번호 반환. (장면 빛마다 다르다)
	//==============================================================================
	/**
	 * @returns { number } 장면 빛 번호.
	 */
	getId() {
		return this.#id;
	}

	//==============================================================================
	// 판 번호 반환. (고칠 때마다 오른다)
	//==============================================================================
	/**
	 * @returns { number } 판 번호.
	 */
	getVersion() {
		return this.#version;
	}

	//==============================================================================
	// 다른 장면 빛의 값을 모두 베끼기. (값과 품질 따름, 그림자 판과 환경맵과 프로브와 라이트맵은 같은 것을 함께 쓴다)
	// - 물체마다 조금 다른 빛을 줄 때, 장면 빛을 베낀 뒤 다른 값만 고친다. 번호는 그대로이고 판 번호가 오른다.
	//==============================================================================
	/**
	 * @param { LightEnvironment } source - 베낄 장면 빛. (고치지 않는다)
	 * @example <caption>장면 빛을 베껴 하늘색만 바꾸기</caption>
	 * import { LightEnvironment } from "./vanilla.js";
	 * const sceneLight = new LightEnvironment();
	 * sceneLight.setLight([0, -1, 0], [1, 0.9, 0.8], [0.3, 0.3, 0.4], [0.1, 0.1, 0.1]);
	 * const objectLight = new LightEnvironment();
	 * objectLight.copyFrom(sceneLight);
	 * objectLight.setLight(objectLight.getSunDirection(), objectLight.getSunColor(), [0.5, 0.2, 0.2], objectLight.getGroundColor());
	 * if (objectLight.getSunColor()[1] !== 0.9 || sceneLight.getSkyColor()[0] !== 0.3) {
	 * 	throw new Error("unexpected light");
	 * }
	 */
	copyFrom(source) {
		if (source === this) {
			return;
		}
		const fillLight = source.getFillLight();
		this.setLight(source.getSunDirection(), source.getSunColor(), source.getSkyColor(), source.getGroundColor());
		this.setFillLight(fillLight.direction, fillLight.color);
		this.setPointLights(source.getPointLights());
		this.setPointLightLimit(source.getPointLightLimit());
		this.setShadowMap(source.getShadowMap(), source.getShadowStrength());
		this.setShadowAtlas(source.getShadowAtlas(), source.getShadowAtlasStrength());
		const fog = source.getFog();
		if (fog === null) {
			this.clearFog();
		}
		else {
			this.setFog(fog.color, fog.startDistance, fog.endDistance);
		}
		this.setEnvironmentMap(source.getEnvironmentMap());
		this.setIndirectMode(source.getIndirectMode());
		this.setEnvironmentRotation(source.getEnvironmentRotation());
		this.setEnvironmentExposure(source.getEnvironmentExposure());
		this.setReflectionIntensity(source.getReflectionIntensity());
		this.setReflectionEnabled(source.isReflectionEnabled());
		this.setReflectionProbes(source.getReflectionProbes());
		this.setReflectionProbeBlending(source.isReflectionProbeBlending());
		this.setReflectionProbeBoxProjection(source.isReflectionProbeBoxProjection());
		this.setLightProbes(source.getLightProbes());
		this.setLightmaps(source.getLightmaps());
		this.setLightmapDirectional(source.isLightmapDirectional());
		this.setLightmapBicubic(source.isLightmapBicubic());
		this.setSunBakeMode(source.getSunBakeMode());
		this.setFillBakeMode(source.getFillBakeMode());
		this.setSkyVisible(source.isSkyVisible());
		this.setSkyBlur(source.getSkyBlur());
		const itemList = [QualityItem.pointLightLimit, QualityItem.environmentReflection, QualityItem.reflectionProbeBlending, QualityItem.reflectionProbeBoxProjection, QualityItem.lightmapDirectional, QualityItem.lightmapBicubic];
		for (const item of itemList) {
			this.setQualityFollowing(item, source.isQualityFollowing(item));
		}
	}

	//==============================================================================
	// 해와 바탕빛 설정. (해가 비추는 방향, 해의 색, 하늘색, 땅색, 모두 선형)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } sunDirection - 빛이 나아가는 쪽. ([x, y, z] 나 Vector3)
	 * @param { Array<number> } sunColor - 해의 선형 색과 세기. [r, g, b]
	 * @param { Array<number> } skyColor - 위를 보는 면의 바탕빛. [r, g, b]
	 * @param { Array<number> } groundColor - 아래를 보는 면의 바탕빛. [r, g, b]
	 * @example <caption>저녁 해와 붉은 하늘</caption>
	 * import { LightEnvironment } from "./vanilla.js";
	 * const lightEnvironment = new LightEnvironment();
	 * lightEnvironment.setLight([-0.8, -0.3, 0.2], [1, 0.62, 0.4], [0.42, 0.3, 0.36], [0.12, 0.1, 0.1]);
	 * console.log(lightEnvironment.getSunColor(), lightEnvironment.getSkyColor(), lightEnvironment.getGroundColor());
	 */
	setLight(sunDirection, sunColor, skyColor, groundColor) {
		this.#sunDirection = Vector3.from(sunDirection).toArray();
		this.#sunColor = sunColor.slice();
		this.#skyColor = skyColor.slice();
		this.#groundColor = groundColor.slice();
		this.markChanged();
	}

	//==============================================================================
	// 해가 비추는 방향 설정. (빛이 나아가는 쪽, 면에서 해 쪽 방향이면 부호를 뒤집어 준다)
	// - 이름이 같은 SkinnedModelRenderer.setSunDirection(x, y, z)은 반대로 면에서 해 쪽을 받는다.
	//   바꾸는 법: lightEnvironment.setSunDirection([-x, -y, -z]) 와 skinnedModelRenderer.setSunDirection(x, y, z) 가 같은 해다.
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } sunDirection - [x, y, z] 나 Vector3.
	 */
	setSunDirection(sunDirection) {
		this.#sunDirection = Vector3.from(sunDirection).toArray();
		this.markChanged();
	}

	//==============================================================================
	// 해가 비추는 방향 반환. (ShadowMap.updateLightMatrix 에 그대로 넘긴다)
	//==============================================================================
	/**
	 * @returns { Array<number> } [x, y, z]
	 */
	getSunDirection() {
		return this.#sunDirection;
	}

	//==============================================================================
	// 해의 색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	getSunColor() {
		return this.#sunColor;
	}

	//==============================================================================
	// 하늘색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	getSkyColor() {
		return this.#skyColor;
	}

	//==============================================================================
	// 땅색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	getGroundColor() {
		return this.#groundColor;
	}

	//==============================================================================
	// 채움 빛 설정. (빛이 나아가는 방향과 선형 색, 색이 0 이면 없음, 그림자를 받지 않음)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } fillDirection - 빛이 나아가는 쪽. ([x, y, z] 나 Vector3)
	 * @param { Array<number> } fillColor - 선형 [r, g, b].
	 */
	setFillLight(fillDirection, fillColor) {
		this.#fillDirection = normalizeDirection(Vector3.from(fillDirection).toArray());
		this.#fillColor = fillColor.slice();
		this.markChanged();
	}

	//==============================================================================
	// 채움 빛 반환.
	//==============================================================================
	/**
	 * @returns { object } { direction, color }
	 */
	getFillLight() {
		return { direction: this.#fillDirection, color: this.#fillColor };
	}

	//==============================================================================
	// 점광과 스포트라이트 설정. (LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS 를 넘는 것은 버린다, direction 을 주면 스포트라이트)
	// - LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 보다 많으면 물체마다 닿는 빛 가운데 센 것부터 한도(setPointLightLimit)까지 받는다.
	//==============================================================================
	/**
	 * @param { Array<object> } pointLights - { position [x, y, z], color [r, g, b] 선형, intensity (기본 1), range (기본 0 = 끝없음), decay (기본 2), rangeExponent (기본 4), wrap (기본 0),
	 *   direction [x, y, z] (빛이 나아가는 쪽, 주면 스포트라이트), innerConeAngle (기본 0), outerConeAngle (기본 π/4), bakeMode (LightBakeMode, 기본 realtime), castsShadow (기본 false), shadowNear (그림자의 가까운 거리, 기본 0.05 와 range x 0.05 가운데 작은 쪽, 하한은 0.001 과 range x 0.01 가운데 작은 쪽, range 0 은 30 으로 셈) } 의 배열.
	 * @example <caption>점광 둘과 그림자를 드리우는 스포트라이트 하나</caption>
	 * import { LightEnvironment } from "./vanilla.js";
	 * const lightEnvironment = new LightEnvironment();
	 * lightEnvironment.setPointLights([
	 * 	{ position: [-2, 1, 0], color: [1, 0.5, 0.3], intensity: 2, range: 4 },
	 * 	{ position: [2, 1, 0], color: [0.3, 0.5, 1], intensity: 2, range: 4 },
	 * 	{ position: [0, 4, 0], color: [1, 0.95, 0.85], intensity: 4, range: 8, direction: [0, -1, 0], innerConeAngle: 0.25, outerConeAngle: 0.5, castsShadow: true },
	 * ]);
	 * if (lightEnvironment.getPointLights()[2].shadowNear <= 0) {
	 * 	throw new Error("unexpected shadow near");
	 * }
	 */
	setPointLights(pointLights) {
		this.#pointLights = pointLights.slice(0, LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS).map((pointLight) => {
			return {
				position: Vector3.from(pointLight.position).toArray(),
				color: pointLight.color !== undefined ? pointLight.color.slice() : [1, 1, 1],
				intensity: pointLight.intensity !== undefined ? pointLight.intensity : 1,
				range: pointLight.range !== undefined ? System.Math.max(0, pointLight.range) : 0,
				decay: pointLight.decay !== undefined ? System.Math.max(0, pointLight.decay) : 2,
				rangeExponent: pointLight.rangeExponent !== undefined ? System.Math.max(0.0001, pointLight.rangeExponent) : 4,
				wrap: pointLight.wrap !== undefined ? System.Math.max(0, pointLight.wrap) : 0,
				direction: pointLight.direction !== undefined && pointLight.direction !== null ? normalizeDirection(Vector3.from(pointLight.direction).toArray()) : null,
				bakeMode: pointLight.bakeMode !== undefined ? pointLight.bakeMode : LightBakeMode.realtime,
				innerConeAngle: pointLight.innerConeAngle !== undefined ? System.Math.max(0, pointLight.innerConeAngle) : 0,
				outerConeAngle: pointLight.outerConeAngle !== undefined ? System.Math.max(0.0001, pointLight.outerConeAngle) : System.Math.PI / 4,
				castsShadow: pointLight.castsShadow === true,
				shadowNear: readPointLightShadowNear(pointLight.shadowNear, pointLight.range),
			};
		});
		this.markChanged();
	}

	//==============================================================================
	// 점광 반환. (설정한 것 그대로, 한도로 자르기 전)
	//==============================================================================
	/**
	 * @returns { Array<object> } setPointLights 가 채운 꼴의 배열.
	 */
	getPointLights() {
		return this.#pointLights;
	}

	//==============================================================================
	// 셰이더에 넣을 점광 수의 한도 설정. (0 ~ LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS, 가벼운 길에서 줄인다)
	// - 장면의 점광이 LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 보다 많으면 물체마다의 한도다. (물체마다 닿는 빛 가운데 센 것부터)
	// - 부르면 품질 항목 pointLightLimit 을 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { number } pointLightLimit - 한도.
	 */
	setPointLightLimit(pointLightLimit) {
		this.#isPointLightLimitQualityFollowing = false;
		this.applyPointLightLimit(pointLightLimit);
		this.markChanged();
	}

	//==============================================================================
	// 점광 수의 한도 걸기. (따름을 건드리지 않는다, 값이 바뀌었으면 참)
	//==============================================================================
	/**
	 * @param { number } pointLightLimit - 한도.
	 * @returns { boolean } 한도가 바뀌었으면 참.
	 * @private
	 */
	applyPointLightLimit(pointLightLimit) {
		const nextPointLightLimit = System.Math.max(0, System.Math.min(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS, System.Math.floor(pointLightLimit)));
		const isChanged = nextPointLightLimit !== this.#pointLightLimit;
		this.#pointLightLimit = nextPointLightLimit;
		return isChanged;
	}

	//==============================================================================
	// 점광 수의 한도 반환.
	//==============================================================================
	/**
	 * @returns { number } 한도. (0 ~ LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS)
	 */
	getPointLightLimit() {
		return this.#pointLightLimit;
	}

	//==============================================================================
	// 품질 항목을 따를지 설정. (유니티 URP 의 Per Object Limit 를 렌더 파이프라인 애셋에서 받는 꼴)
	// - 장면 빛이 따르는 항목은 pointLightLimit, environmentReflection, reflectionProbeBlending, reflectionProbeBoxProjection, lightmapDirectional, lightmapBicubic 이다. 다른 항목은 무시한다.
	// - true 면 다음 그리기에서 품질 설정의 지금 값을 다시 건다. false 면 지금 값을 그대로 둔다. 엔진이 없으면 따르지 않고 지금 값을 쓴다.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목. (QualityItem.pointLightLimit, environmentReflection, reflectionProbeBlending, reflectionProbeBoxProjection, lightmapDirectional, lightmapBicubic)
	 * @param { boolean } isFollowing - 따를지.
	 * @example <caption>점광 수의 한도를 품질 단계에 다시 맡기기</caption>
	 * import { LightEnvironment, QualityItem } from "./vanilla.js";
	 * const lightEnvironment = new LightEnvironment();
	 * lightEnvironment.setPointLightLimit(2);
	 * lightEnvironment.setQualityFollowing(QualityItem.pointLightLimit, true);
	 * if (!lightEnvironment.isQualityFollowing(QualityItem.pointLightLimit)) {
	 * 	throw new Error("unexpected quality following");
	 * }
	 */
	setQualityFollowing(item, isFollowing) {
		if (item === QualityItem.pointLightLimit) {
			this.#isPointLightLimitQualityFollowing = isFollowing === true;
		}
		else if (item === QualityItem.environmentReflection) {
			this.#isReflectionQualityFollowing = isFollowing === true;
		}
		else if (item === QualityItem.reflectionProbeBlending) {
			this.#isReflectionProbeBlendingQualityFollowing = isFollowing === true;
		}
		else if (item === QualityItem.reflectionProbeBoxProjection) {
			this.#isReflectionProbeBoxProjectionQualityFollowing = isFollowing === true;
		}
		else if (item === QualityItem.lightmapDirectional) {
			this.#isLightmapDirectionalQualityFollowing = isFollowing === true;
		}
		else if (item === QualityItem.lightmapBicubic) {
			this.#isLightmapBicubicQualityFollowing = isFollowing === true;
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
	 * @returns { boolean } 따르면 true. (장면 빛이 따르지 않는 항목이면 false)
	 */
	isQualityFollowing(item) {
		if (item === QualityItem.environmentReflection) {
			return this.#isReflectionQualityFollowing;
		}
		if (item === QualityItem.reflectionProbeBlending) {
			return this.#isReflectionProbeBlendingQualityFollowing;
		}
		if (item === QualityItem.reflectionProbeBoxProjection) {
			return this.#isReflectionProbeBoxProjectionQualityFollowing;
		}
		if (item === QualityItem.lightmapDirectional) {
			return this.#isLightmapDirectionalQualityFollowing;
		}
		if (item === QualityItem.lightmapBicubic) {
			return this.#isLightmapBicubicQualityFollowing;
		}
		return item === QualityItem.pointLightLimit && this.#isPointLightLimitQualityFollowing;
	}

	//==============================================================================
	// 품질 설정 따르기. (렌더러가 그리기 입구에서 부른다, 엔진이 있고 바뀜 차례 번호가 달라졌을 때만 걸고, 한도가 바뀌었을 때만 판 번호를 올린다)
	//==============================================================================
	/**
	 * @private
	 */
	followQualitySettings() {
		if (!this.#isPointLightLimitQualityFollowing && !this.#isReflectionQualityFollowing && !this.#isReflectionProbeBlendingQualityFollowing && !this.#isReflectionProbeBoxProjectionQualityFollowing && !this.#isLightmapDirectionalQualityFollowing && !this.#isLightmapBicubicQualityFollowing) {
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
		if (this.#isPointLightLimitQualityFollowing && this.applyPointLightLimit(qualitySettings.getValue(QualityItem.pointLightLimit))) {
			this.markChanged();
		}
		if (this.#isReflectionQualityFollowing) {
			this.#isReflectionEnabled = qualitySettings.getValue(QualityItem.environmentReflection);
		}
		if (this.#isReflectionProbeBlendingQualityFollowing) {
			this.#isReflectionProbeBlending = qualitySettings.getValue(QualityItem.reflectionProbeBlending);
		}
		if (this.#isReflectionProbeBoxProjectionQualityFollowing) {
			this.#isReflectionProbeBoxProjection = qualitySettings.getValue(QualityItem.reflectionProbeBoxProjection);
		}
		if (this.#isLightmapDirectionalQualityFollowing) {
			this.#isLightmapDirectional = qualitySettings.getValue(QualityItem.lightmapDirectional);
		}
		if (this.#isLightmapBicubicQualityFollowing) {
			this.#isLightmapBicubic = qualitySettings.getValue(QualityItem.lightmapBicubic);
		}
	}

	//==============================================================================
	// 셰이더에 넣을 점광 수. (설정한 수와 한도 가운데 작은 것, 점광이 더 많은 장면에서는 물체 하나가 받는 수의 한도)
	//==============================================================================
	/**
	 * @returns { number } 셰이더에 넣을 점광 수.
	 */
	getPointLightCount() {
		return System.Math.min(this.#pointLights.length, this.#pointLightLimit);
	}

	//==============================================================================
	// 물체마다 받을 점광을 고르는 장면인지. (점광이 LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 보다 많고 한도가 0 이 아닐 때)
	//==============================================================================
	/**
	 * @returns { boolean } 고르면 true. (아니면 모든 물체가 같은 점광을 받는다)
	 * @private
	 */
	isPointLightListed() {
		return this.#pointLights.length > LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS && this.#pointLightLimit > 0;
	}

	//==============================================================================
	// 거리 안개 설정. (카메라에서 startDistance 부터 endDistance 까지 부드럽게 안개 색으로, 원근 카메라에서만)
	// - 안개를 받는 LitMaterial, UnlitMaterial 이 받는다. ToonMaterial 과 재질 없는 툰 그리기는 받지 않는다. SkinnedModelRenderer 는 setFogColor 와 setFogRange 의 값을 제 장면 빛의 안개로 둔다. (늘 켠다)
	//==============================================================================
	/**
	 * @param { Array<number> } color - 안개 색. (선형)
	 * @param { number } startDistance - 안개가 시작하는 거리.
	 * @param { number } endDistance - 안개에 다 묻히는 거리.
	 * @example <caption>먼 소품이 하늘색에 묻히게</caption>
	 * import { LightEnvironment } from "./vanilla.js";
	 * const lightEnvironment = new LightEnvironment();
	 * lightEnvironment.setFog([0.62, 0.72, 0.86], 25, 80);
	 * if (lightEnvironment.getFog().endDistance !== 80) {
	 * 	throw new Error("fog not stored");
	 * }
	 */
	setFog(color, startDistance, endDistance) {
		this.#fog = { color: color.slice(), startDistance: startDistance, endDistance: endDistance };
		this.markChanged();
	}

	//==============================================================================
	// 거리 안개 끄기.
	//==============================================================================
	clearFog() {
		this.#fog = null;
		this.markChanged();
	}

	//==============================================================================
	// 거리 안개 반환. (없으면 null)
	//==============================================================================
	/**
	 * @returns { object | null } { color, startDistance, endDistance }.
	 */
	getFog() {
		return this.#fog;
	}

	//==============================================================================
	// 받을 환경맵 설정. (EnvironmentMap 이나 null, 환경맵은 부르는 쪽이 짓고 지운다)
	//==============================================================================
	/**
	 * @param { EnvironmentMap | null } environmentMap - 받을 환경맵. (null 이면 하늘과 땅 반구만 받는다)
	 * @example <caption>환경을 반 바퀴 돌리고 어둡게 받기</caption>
	 * import { ToonRenderer, EnvironmentMap, ProceduralSky } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const lightEnvironment = renderer.getLightSet().getLightEnvironment();
	 * const environmentVersion = lightEnvironment.getEnvironmentVersion();
	 * lightEnvironment.setEnvironmentMap(EnvironmentMap.createFromSky(webGL2RenderingContext, new ProceduralSky()));
	 * lightEnvironment.setEnvironmentRotation(Math.PI);
	 * lightEnvironment.setEnvironmentExposure(0.5);
	 * lightEnvironment.setReflectionIntensity(0.8);
	 * if (lightEnvironment.getEnvironmentVersion() === environmentVersion || lightEnvironment.getEnvironmentExposure() !== 0.5) {
	 * 	throw new Error("unexpected environment");
	 * }
	 */
	setEnvironmentMap(environmentMap) {
		this.#environmentMap = environmentMap;
		this.#environmentVersion += 1;
	}

	//==============================================================================
	// 받을 환경맵 반환.
	//==============================================================================
	/**
	 * @returns { EnvironmentMap | null } 환경맵. (없으면 null)
	 */
	getEnvironmentMap() {
		return this.#environmentMap;
	}

	//==============================================================================
	// 환경맵이 있을 때의 바탕빛 길 설정. (환경의 구면 조화 함수나 하늘과 땅 반구, 반구로 두면 환경맵은 반사와 배경만 맡는다)
	//==============================================================================
	/**
	 * @param { string } indirectMode - IndirectMode.sphericalHarmonics 나 IndirectMode.hemisphere. (다른 값은 무시한다)
	 */
	setIndirectMode(indirectMode) {
		if (indirectMode !== IndirectMode.sphericalHarmonics && indirectMode !== IndirectMode.hemisphere) {
			return;
		}
		this.#indirectMode = indirectMode;
		this.#environmentVersion += 1;
	}

	//==============================================================================
	// 환경맵이 있을 때의 바탕빛 길 반환.
	//==============================================================================
	/**
	 * @returns { string } IndirectMode. (처음 sphericalHarmonics)
	 */
	getIndirectMode() {
		return this.#indirectMode;
	}

	//==============================================================================
	// 지금 그리기가 받을 바탕빛 길. (환경맵이 없거나 아직 셈하지 않았으면 반구)
	//==============================================================================
	/**
	 * @returns { string } IndirectMode.
	 * @private
	 */
	readActiveIndirectMode() {
		return this.#environmentMap !== null && this.#environmentMap.getSphericalHarmonics() !== null ? this.#indirectMode : IndirectMode.hemisphere;
	}

	//==============================================================================
	// 환경의 가로 돌림 설정. (위에서 보아 시계 반대쪽, 바탕빛과 반사와 배경이 같이 돈다)
	//==============================================================================
	/**
	 * @param { number } rotation - 각. (라디안)
	 */
	setEnvironmentRotation(rotation) {
		this.#environmentRotation = System.Number.isFinite(rotation) ? rotation : 0;
		this.#environmentVersion += 1;
	}

	//==============================================================================
	// 환경의 가로 돌림 반환.
	//==============================================================================
	/**
	 * @returns { number } 각. (라디안, 처음 0)
	 */
	getEnvironmentRotation() {
		return this.#environmentRotation;
	}

	//==============================================================================
	// 환경의 노출 설정. (밝기 배, 바탕빛과 반사와 배경에 같이 곱한다)
	//==============================================================================
	/**
	 * @param { number } exposure - 배. (0 이상, 1 이 원본 그대로)
	 */
	setEnvironmentExposure(exposure) {
		this.#environmentExposure = System.Number.isFinite(exposure) ? System.Math.max(0, exposure) : 1;
		this.#environmentVersion += 1;
	}

	//==============================================================================
	// 환경의 노출 반환.
	//==============================================================================
	/**
	 * @returns { number } 배. (처음 1)
	 */
	getEnvironmentExposure() {
		return this.#environmentExposure;
	}

	//==============================================================================
	// 환경 반사의 세기 설정. (반사에만 곱한다, 유니티 Reflections 의 Intensity Multiplier)
	//==============================================================================
	/**
	 * @param { number } intensity - 세기. (0 이상, 1 이 환경 그대로)
	 */
	setReflectionIntensity(intensity) {
		this.#reflectionIntensity = System.Number.isFinite(intensity) ? System.Math.max(0, intensity) : 1;
		this.#environmentVersion += 1;
	}

	//==============================================================================
	// 환경 반사의 세기 반환.
	//==============================================================================
	/**
	 * @returns { number } 세기. (처음 1)
	 */
	getReflectionIntensity() {
		return this.#reflectionIntensity;
	}

	//==============================================================================
	// 환경 반사를 읽을지 설정. (부르면 품질 항목 environmentReflection 을 따르지 않는다, setQualityFollowing 으로 다시 따른다)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 읽을지. (끄면 반사 방향의 바탕빛으로 대신한다)
	 */
	setReflectionEnabled(isEnabled) {
		this.#isReflectionQualityFollowing = false;
		this.#isReflectionEnabled = isEnabled === true;
	}

	//==============================================================================
	// 환경 반사를 읽는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 읽으면 true. (품질을 따르면 마지막으로 건 값)
	 */
	isReflectionEnabled() {
		return this.#isReflectionEnabled;
	}

	//==============================================================================
	// 지금 그리기가 반사 큐브맵을 읽을지. (켜졌고 지은 반사가 있으면)
	//==============================================================================
	/**
	 * @returns { boolean } 읽으면 true.
	 * @private
	 */
	isReflectionActive() {
		return this.#isReflectionEnabled && this.#environmentMap !== null && this.#environmentMap.getReflectionTexture() !== null;
	}

	//==============================================================================
	// 받을 반사 프로브 무리 설정. (무리는 부르는 쪽이 짓고 찍고 지운다)
	//==============================================================================
	/**
	 * @param { ReflectionProbeGroup | null } reflectionProbes - 받을 무리. (null 이면 환경만 비춘다)
	 * @example <caption>반사 프로브를 걸고 화소마다 섞기 끄기</caption>
	 * import { LightEnvironment, ReflectionProbeGroup } from "./vanilla.js";
	 * const lightEnvironment = new LightEnvironment();
	 * const probeGroup = new ReflectionProbeGroup(document.createElement("canvas").getContext("webgl2"));
	 * lightEnvironment.setReflectionProbes(probeGroup);
	 * lightEnvironment.setReflectionProbeBlending(false);
	 * if (lightEnvironment.getReflectionProbes() !== probeGroup || lightEnvironment.isReflectionProbeBlending()) {
	 * 	throw new Error("unexpected reflection probes");
	 * }
	 */
	setReflectionProbes(reflectionProbes) {
		this.#reflectionProbes = reflectionProbes;
		this.#environmentVersion += 1;
	}

	//==============================================================================
	// 받을 반사 프로브 무리 반환.
	//==============================================================================
	/**
	 * @returns { ReflectionProbeGroup | null } 무리. (없으면 null)
	 */
	getReflectionProbes() {
		return this.#reflectionProbes;
	}

	//==============================================================================
	// 지금 그리기가 비출 반사 프로브 무리. (반사가 켜졌고 찍은 프로브가 있으면, 그 무리를 찍는 동안에는 null)
	//==============================================================================
	/**
	 * @returns { ReflectionProbeGroup | null } 무리.
	 * @private
	 */
	readActiveReflectionProbes() {
		return this.#isReflectionEnabled && this.#reflectionProbes !== null && this.#reflectionProbes.isReceivable() ? this.#reflectionProbes : null;
	}

	//==============================================================================
	// 반사 프로브를 화소마다 섞을지 설정. (부르면 품질 항목 reflectionProbeBlending 을 따르지 않는다)
	//==============================================================================
	/**
	 * @param { boolean } isBlending - 섞을지. (false 면 물체 가운데가 든 프로브 하나만 온전히 비춘다)
	 */
	setReflectionProbeBlending(isBlending) {
		this.#isReflectionProbeBlendingQualityFollowing = false;
		this.#isReflectionProbeBlending = isBlending === true;
	}

	//==============================================================================
	// 반사 프로브를 화소마다 섞는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 섞으면 true. (품질을 따르면 마지막으로 건 값)
	 */
	isReflectionProbeBlending() {
		return this.#isReflectionProbeBlending;
	}

	//==============================================================================
	// 반사 프로브의 상자 투영을 받을지 설정. (부르면 품질 항목 reflectionProbeBoxProjection 을 따르지 않는다)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 받을지. (true 여도 투영을 끈 프로브는 투영하지 않는다)
	 */
	setReflectionProbeBoxProjection(isEnabled) {
		this.#isReflectionProbeBoxProjectionQualityFollowing = false;
		this.#isReflectionProbeBoxProjection = isEnabled === true;
	}

	//==============================================================================
	// 반사 프로브의 상자 투영을 받는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 받으면 true. (품질을 따르면 마지막으로 건 값)
	 */
	isReflectionProbeBoxProjection() {
		return this.#isReflectionProbeBoxProjection;
	}

	//==============================================================================
	// 받을 라이트 프로브 무리 설정. (무리는 부르는 쪽이 짓고 찍고 지운다)
	//==============================================================================
	/**
	 * @param { LightProbeGroup | null } lightProbes - 받을 무리. (null 이면 환경이나 반구를 받는다)
	 * @example <caption>방의 라이트 프로브 걸기</caption>
	 * import { LightEnvironment, LightProbeGroup } from "./vanilla.js";
	 * const lightEnvironment = new LightEnvironment();
	 * const lightProbes = new LightProbeGroup({ minimum: [-2, 0, -2], maximum: [2, 2, 2], spacing: 1 });
	 * lightEnvironment.setLightProbes(lightProbes);
	 * if (lightEnvironment.getLightProbes() !== lightProbes) {
	 * 	throw new Error("unexpected light probes");
	 * }
	 */
	setLightProbes(lightProbes) {
		this.#lightProbes = lightProbes;
		this.#environmentVersion += 1;
	}

	//==============================================================================
	// 받을 라이트 프로브 무리 반환.
	//==============================================================================
	/**
	 * @returns { LightProbeGroup | null } 무리. (없으면 null)
	 */
	getLightProbes() {
		return this.#lightProbes;
	}

	//==============================================================================
	// 지금 그리기가 받을 라이트 프로브 무리. (값이 든 프로브가 있으면, 그 무리를 찍는 동안에는 null)
	//==============================================================================
	/**
	 * @returns { LightProbeGroup | null } 무리.
	 * @private
	 */
	readActiveLightProbes() {
		return this.#lightProbes !== null && this.#lightProbes.isReceivable() ? this.#lightProbes : null;
	}

	//==============================================================================
	// 받을 라이트맵 목록 설정. (텍스처는 부르는 쪽이 짓고 지운다, LightmapBake.getLightmaps 를 그대로 준다)
	//==============================================================================
	/**
	 * @param { Array<Lightmap> } lightmaps - 라이트맵. (그리기 꼴의 lightmapIndex 가 이 배열의 자리, 빈 배열이면 받지 않는다)
	 * @example <caption>구운 빛 걸기</caption>
	 * import { LightEnvironment, Lightmap } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const lightmap = Lightmap.createFromPixels(webGL2RenderingContext, 1, 1, new Float32Array([0.5, 0.4, 0.3, 1]));
	 * const lightEnvironment = new LightEnvironment();
	 * lightEnvironment.setLightmaps([lightmap]);
	 * if (lightEnvironment.getLightmaps().length !== 1) {
	 * 	throw new Error("unexpected lightmap count");
	 * }
	 */
	setLightmaps(lightmaps) {
		this.#lightmaps = lightmaps.slice();
		this.#environmentVersion += 1;
	}

	//==============================================================================
	// 받을 라이트맵 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<Lightmap> } 목록. (고치지 않는다)
	 */
	getLightmaps() {
		return this.#lightmaps;
	}

	//==============================================================================
	// 그리기 꼴의 자리로 라이트맵 찾기.
	//==============================================================================
	/**
	 * @param { number | null | undefined } lightmapIndex - 그리기 꼴의 lightmapIndex.
	 * @returns { Lightmap | null } 라이트맵. (주지 않았거나 목록에 없으면 null)
	 * @private
	 */
	readLightmap(lightmapIndex) {
		if (lightmapIndex === undefined || lightmapIndex === null || lightmapIndex < 0 || lightmapIndex >= this.#lightmaps.length) {
			return null;
		}
		return this.#lightmaps[lightmapIndex];
	}

	//==============================================================================
	// 방향 라이트맵을 읽을지 설정. (부르면 품질 항목 lightmapDirectional 을 따르지 않는다)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 읽을지. (true 여도 방향 라이트맵이 없는 것은 색만 읽는다)
	 */
	setLightmapDirectional(isEnabled) {
		this.#isLightmapDirectionalQualityFollowing = false;
		this.#isLightmapDirectional = isEnabled === true;
	}

	//==============================================================================
	// 방향 라이트맵을 읽는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 읽으면 true. (품질을 따르면 마지막으로 건 값)
	 */
	isLightmapDirectional() {
		return this.#isLightmapDirectional;
	}

	//==============================================================================
	// 라이트맵을 쌍삼차로 읽을지 설정. (부르면 품질 항목 lightmapBicubic 을 따르지 않는다)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 쌍삼차로 읽을지. (텍셀이 큰 라이트맵의 계단과 마름모 무늬를 지운다)
	 */
	setLightmapBicubic(isEnabled) {
		this.#isLightmapBicubicQualityFollowing = false;
		this.#isLightmapBicubic = isEnabled === true;
	}

	//==============================================================================
	// 라이트맵을 쌍삼차로 읽는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 쌍삼차면 true. (품질을 따르면 마지막으로 건 값)
	 */
	isLightmapBicubic() {
		return this.#isLightmapBicubic;
	}

	//==============================================================================
	// 해의 굽기 꼴 설정.
	//==============================================================================
	/**
	 * @param { string } bakeMode - LightBakeMode.
	 * @example <caption>해의 간접광만 굽기</caption>
	 * import { LightEnvironment, LightBakeMode } from "./vanilla.js";
	 * const lightEnvironment = new LightEnvironment();
	 * lightEnvironment.setSunBakeMode(LightBakeMode.mixed);
	 * if (lightEnvironment.getSunBakeMode() !== LightBakeMode.mixed) {
	 * 	throw new Error("unexpected bake mode");
	 * }
	 */
	setSunBakeMode(bakeMode) {
		this.#sunBakeMode = bakeMode;
		this.markChanged();
	}

	//==============================================================================
	// 해의 굽기 꼴 반환.
	//==============================================================================
	/**
	 * @returns { string } LightBakeMode. (처음 realtime)
	 */
	getSunBakeMode() {
		return this.#sunBakeMode;
	}

	//==============================================================================
	// 채움 빛의 굽기 꼴 설정.
	//==============================================================================
	/**
	 * @param { string } bakeMode - LightBakeMode.
	 */
	setFillBakeMode(bakeMode) {
		this.#fillBakeMode = bakeMode;
		this.markChanged();
	}

	//==============================================================================
	// 채움 빛의 굽기 꼴 반환.
	//==============================================================================
	/**
	 * @returns { string } LightBakeMode. (처음 realtime)
	 */
	getFillBakeMode() {
		return this.#fillBakeMode;
	}

	//==============================================================================
	// 직접 빛까지 구운 빛의 비트. (구운 것을 받는 그리기가 뺄 빛, 비트 0 ~ 7 은 점광, 비트 8 은 해, 비트 9 는 채움 빛)
	// - 점광이 LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 보다 많으면 비트 0 ~ 7 은 모두 구웠을 때만 함께 켠다. (일부만 구웠으면 물체마다 고를 때 구운 것을 뺀다, 비트 10 은 구운 점광이 있다는 표시)
	//==============================================================================
	/**
	 * @returns { number } 비트. (모두 실시간이나 혼합이면 0)
	 * @private
	 */
	readBakedLightMask() {
		let mask = (this.#sunBakeMode === LightBakeMode.baked ? BAKED_SUN_BIT : 0) | (this.#fillBakeMode === LightBakeMode.baked ? BAKED_FILL_BIT : 0);
		if (this.#pointLights.length > LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS) {
			const isBaked = (pointLight) => {
				return pointLight.bakeMode === LightBakeMode.baked;
			};
			if (this.#pointLights.some(isBaked)) {
				mask |= BAKED_LISTED_POINT_BIT | (this.#pointLights.every(isBaked) ? (1 << LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS) - 1 : 0);
			}
			return mask;
		}
		for (let index = 0; index < this.#pointLights.length; ++index) {
			mask |= this.#pointLights[index].bakeMode === LightBakeMode.baked ? 1 << index : 0;
		}
		return mask;
	}

	//==============================================================================
	// 장면의 바탕빛을 월드 방향의 확산 벡터 아홉으로 읽기. (라이트 프로브의 격자 밖과 막힌 자리가 받는 빛, 환경맵의 바탕빛에 돌림과 노출을 건 것이나 반구)
	//==============================================================================
	/**
	 * @param { number } hemisphereScale - 반구에 곱할 배. (빛 꼴이 ÷π 면 1 / π)
	 * @returns { Float64Array } vec4 아홉. (고치지 않는다, w 는 0)
	 * @private
	 */
	readBaseIrradianceVectors(hemisphereScale) {
		const environmentMap = this.readActiveIndirectMode() === IndirectMode.sphericalHarmonics ? this.#environmentMap : null;
		const mapVersion = environmentMap !== null ? environmentMap.getVersion() : -2;
		const key = this.#baseIrradianceKey;
		if (key[0] === this.#environmentVersion && key[1] === mapVersion && key[2] === this.#version && key[3] === hemisphereScale) {
			return this.#baseIrradianceVectors;
		}
		key[0] = this.#environmentVersion;
		key[1] = mapVersion;
		key[2] = this.#version;
		key[3] = hemisphereScale;
		if (environmentMap !== null) {
			environmentMap.getSphericalHarmonics().writeIrradianceVectors(this.#baseIrradianceVectors, this.#environmentExposure);
			rotateIrradianceVectors(this.#baseIrradianceVectors, this.#environmentRotation);
		}
		else {
			this.writeAmbientIrradianceVectors(this.#baseIrradianceVectors, hemisphereScale);
		}
		return this.#baseIrradianceVectors;
	}

	//==============================================================================
	// 환경맵이 없을 때의 바탕빛을 확산 벡터 아홉으로 쓰기. (하늘과 땅 반구는 노멀의 y 에 곧은 식이라 앞의 두 벡터로 꼭 맞는다)
	//==============================================================================
	/**
	 * @param { Float32Array | Float64Array } values - 쓸 곳. (vec4 아홉, w 는 고치지 않는다)
	 * @param { number } scale - 곱할 배.
	 * @private
	 */
	writeAmbientIrradianceVectors(values, scale) {
		for (let channel = 0; channel < 3; ++channel) {
			values[channel] = (this.#skyColor[channel] + this.#groundColor[channel]) * 0.5 * scale;
			values[4 + channel] = (this.#skyColor[channel] - this.#groundColor[channel]) * 0.5 * scale;
			for (let index = 2; index < 9; ++index) {
				values[index * 4 + channel] = 0;
			}
		}
	}

	//==============================================================================
	// 환경을 배경으로 그릴지 설정. (환경맵이 없으면 그리지 않는다)
	//==============================================================================
	/**
	 * @param { boolean } isVisible - 그릴지.
	 */
	setSkyVisible(isVisible) {
		this.#isSkyVisible = isVisible === true;
	}

	//==============================================================================
	// 환경을 배경으로 그리는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 그리면 true. (처음 false)
	 */
	isSkyVisible() {
		return this.#isSkyVisible;
	}

	//==============================================================================
	// 배경 하늘의 흐림 설정. (0 은 원본 그대로, 1 은 거칠기 1 의 반사만큼, 사이는 그 거칠기의 반사)
	//==============================================================================
	/**
	 * @param { number } blur - 흐림. (0 ~ 1)
	 */
	setSkyBlur(blur) {
		this.#skyBlur = System.Number.isFinite(blur) ? System.Math.max(0, System.Math.min(1, blur)) : 0;
	}

	//==============================================================================
	// 배경 하늘의 흐림 반환.
	//==============================================================================
	/**
	 * @returns { number } 흐림. (처음 0)
	 */
	getSkyBlur() {
		return this.#skyBlur;
	}

	//==============================================================================
	// 환경 판 번호 반환. (환경맵, 바탕빛 길, 돌림, 노출, 반사 세기를 고칠 때마다 오른다)
	//==============================================================================
	/**
	 * @returns { number } 환경 판 번호.
	 */
	getEnvironmentVersion() {
		return this.#environmentVersion;
	}

	//==============================================================================
	// 프레임 시작의 환경 짓기. (렌더러가 부른다, 품질을 먼저 따르고 환경맵이 있으면 짓는다)
	//==============================================================================
	/**
	 * @private
	 */
	prepareEnvironment() {
		if (this.#environmentMap === null) {
			return;
		}
		this.followQualitySettings();
		this.#environmentMap.prepareFrame(this);
	}

	//==============================================================================
	// 받을 해 그림자 판 설정. (ShadowMap 이나 null, 세기 0 ~ 1, 그림자 판 번호가 오른다)
	// - 한 번만 걸면 된다. 판의 빛 행렬이나 치우침, 해상도, 캐릭터 칸을 바꾸면 이 장면 빛을 읽는 렌더러가 다음 프레임을 시작할 때 따라간다.
	//==============================================================================
	/**
	 * @param { object | null } shadowMap - 받을 ShadowMap. (null 이면 해 그림자를 받지 않는다)
	 * @param { number } [strength] - 그림자 세기 0 ~ 1. (기본 0.6)
	 * @example <caption>렌더러의 기본 장면 빛에 해 그림자 판 걸기</caption>
	 * import { ToonRenderer, ShadowMap, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 512);
	 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.3, -1, -0.2), 4, 0.5, 20);
	 * const lightEnvironment = renderer.getLightSet().getLightEnvironment();
	 * lightEnvironment.setShadowMap(shadowMap, 0.8);
	 * if (!lightEnvironment.hasShadowMap() || lightEnvironment.getShadowStrength() !== 0.8) {
	 * 	throw new Error("unexpected shadow");
	 * }
	 * lightEnvironment.setShadowMap(null);
	 * shadowMap.destroy();
	 */
	setShadowMap(shadowMap, strength = 0.6) {
		this.#shadowMap = shadowMap;
		this.#shadowStrength = strength;
		this.#shadowVersion += 1;
	}

	//==============================================================================
	// 받을 해 그림자 판 반환. (없으면 null)
	//==============================================================================
	/**
	 * @returns { object | null } ShadowMap 이나 null.
	 * @private
	 */
	getShadowMap() {
		return this.#shadowMap;
	}

	//==============================================================================
	// 해 그림자 판을 받는지.
	//==============================================================================
	/**
	 * @returns { boolean } 받을 판이 있으면 true.
	 */
	hasShadowMap() {
		return this.#shadowMap !== null;
	}

	//==============================================================================
	// 해 그림자 세기 반환.
	//==============================================================================
	/**
	 * @returns { number } setShadowMap 의 세기.
	 */
	getShadowStrength() {
		return this.#shadowStrength;
	}

	//==============================================================================
	// 받을 점광과 스포트라이트 그림자 아틀라스 설정. (ShadowAtlas 나 null, 세기 0 ~ 1, 그림자 판 번호가 오른다)
	// - 아틀라스는 이 장면 빛의 점광 목록으로 지은 것이어야 한다. (ShadowAtlas.updateLights(getPointLights()))
	// - 한 번만 걸면 된다. updateLights 로 빛을 옮기거나 칸 나눔과 해상도를 바꾸면 이 장면 빛을 읽는 렌더러가 따라간다. (빛의 자리는 깊이를 마지막으로 그린 때의 것)
	//==============================================================================
	/**
	 * @param { object | null } shadowAtlas - 받을 ShadowAtlas. (null 이면 점광 그림자를 받지 않는다)
	 * @param { number } [strength] - 그림자 세기 0 ~ 1. (기본 1)
	 * @example <caption>스포트라이트 그림자 아틀라스를 장면 빛에 걸기</caption>
	 * import { LightEnvironment, ShadowAtlas } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const lightEnvironment = new LightEnvironment();
	 * lightEnvironment.setPointLights([{ position: [0, 3, 0], color: [1, 0.9, 0.8], intensity: 4, range: 8, direction: [0, -1, 0], innerConeAngle: 0.3, outerConeAngle: 0.6, castsShadow: true }]);
	 * const shadowAtlas = new ShadowAtlas(webGL2RenderingContext, 1024);
	 * shadowAtlas.updateLights(lightEnvironment.getPointLights());
	 * const shadowVersion = lightEnvironment.getShadowVersion();
	 * lightEnvironment.setShadowAtlas(shadowAtlas, 0.8);
	 * if (!lightEnvironment.hasShadowAtlas() || lightEnvironment.getShadowVersion() === shadowVersion) {
	 * 	throw new Error("unexpected shadow atlas");
	 * }
	 * lightEnvironment.setShadowAtlas(null);
	 */
	setShadowAtlas(shadowAtlas, strength = 1) {
		this.#shadowAtlas = shadowAtlas;
		this.#shadowAtlasStrength = strength;
		this.#shadowVersion += 1;
	}

	//==============================================================================
	// 받을 그림자 아틀라스 반환. (없으면 null)
	//==============================================================================
	/**
	 * @returns { object | null } ShadowAtlas 나 null.
	 * @private
	 */
	getShadowAtlas() {
		return this.#shadowAtlas;
	}

	//==============================================================================
	// 점광과 스포트라이트 그림자 아틀라스를 받는지.
	//==============================================================================
	/**
	 * @returns { boolean } 받을 아틀라스가 있으면 true.
	 */
	hasShadowAtlas() {
		return this.#shadowAtlas !== null;
	}

	//==============================================================================
	// 아틀라스 그림자 세기 반환.
	//==============================================================================
	/**
	 * @returns { number } setShadowAtlas 의 세기.
	 */
	getShadowAtlasStrength() {
		return this.#shadowAtlasStrength;
	}

	//==============================================================================
	// 그림자 판 번호 반환. (setShadowMap, setShadowAtlas 마다 오른다, 빛 판 번호 getVersion 과 따로)
	//==============================================================================
	/**
	 * @returns { number } 그림자 판 번호.
	 */
	getShadowVersion() {
		return this.#shadowVersion;
	}
}
