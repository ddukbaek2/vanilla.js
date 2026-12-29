//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { LightEnvironment, LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS } from "../lightenvironment.js";
import { ToonLightResponse, TOON_MAXIMUM_BAND_STEPS } from "./toonlightresponse.js";


/**
 * @example <caption>그늘 색 두 단계와 단단한 하이라이트, 림, 스포트라이트를 건 빛 묶음</caption>
 * import { ToonLightSet } from "./vanilla.js";
 * const lightSet = new ToonLightSet();
 * lightSet.setLight([-0.4, -1, -0.3], [0.85, 0.82, 0.78], [0.3, 0.33, 0.42], [0.16, 0.15, 0.14]);
 * lightSet.setShade({ step: 0.5, feather: 0.02, color: [0.55, 0.52, 0.7], secondStep: 0.25, secondFeather: 0.02, secondColor: [0.36, 0.33, 0.52] });
 * lightSet.setSpecular(0.6, 64, 0);
 * lightSet.setRimLight([0.5, 0.55, 0.7], 3, 0.2, 1);
 * lightSet.setPointLights([{ position: [0, 3, 0], color: [1, 0.8, 0.6], intensity: 3, range: 6, direction: [0, -1, 0], innerConeAngle: 0.3, outerConeAngle: 0.6 }]);
 */


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 한 그리기에 받는 점광과 스포트라이트 수의 상한. (셰이더의 유니폼 배열 크기, LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 와 같다, 장면이 드는 수의 상한은 LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS)
export const TOON_MAXIMUM_POINT_LIGHTS = LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS;

// 그늘 램프 칸 수의 상한. (셰이더의 유니폼 배열 크기, ToonLightResponse 에 있다)
export { TOON_MAXIMUM_BAND_STEPS };

// 빛 묶음마다 다른 번호를 주는 셈. (렌더러가 프로그램마다 마지막으로 올린 묶음을 가린다)
let nextLightSetId = 1;


//==============================================================================
// 툰 빛 묶음. (ToonRenderer 가 몸을 칠할 빛과 툰 빛 반응을 한 덩어리로 든다)
// - 장면 빛(해, 바탕빛, 채움 빛, 점광과 스포트라이트, 점광 수의 한도)은 LightEnvironment 가, 툰 빛 반응(그늘 램프, 램프 텍스처, 하이라이트, 림, 그늘 쪽 림, 빛 색 쓰기, 빛 세기 막기, 빛 꼴)은 ToonLightResponse 가 쥔다.
//   이 묶음은 둘을 하나씩 쥐는 겉이고 아래 함수는 그 둘에 그대로 넘긴다. getLightEnvironment, getLightResponse 로 둘을 꺼내 바로 고쳐도 된다. 툰 렌더러는 둘을 꺼내 읽는다.
//   판 번호는 겉과 둘의 판 번호를 더한 것이라 어느 쪽을 고쳐도 오른다.
// - 렌더러는 기본 묶음 하나를 들고, setLight 같은 렌더러의 빛 설정은 그 묶음을 고친다. 그리기마다 options.lightSet 으로 다른 묶음을 줄 수 있다. (재질마다 그늘 색이 다를 때)
// - 해(주광): 방향(sunDirection)은 빛이 나아가는 쪽이다. 면에서 해 쪽을 가리키는 방향의 반대다. (위에서 내리쬐면 [0, -1, 0]) 그림자를 받는다.
// - 바탕빛: 하늘색과 땅색을 노멀의 위아래(N.y x 0.5 + 0.5)로 섞는다. (반구 빛)
// - 그늘 램프(셀 셰이딩): 빛을 받는 몫 x 를 램프에 대어 색을 고른다. x 는 반 램버트면 dot(N, L) x 0.5 + 0.5, 아니면 max(dot(N, L), 0) 이고,
//   그리기의 shadeOffset 을 더한 뒤 해는 그림자(받는 몫 0 ~ 1)를 곱한다. (그림자가 검정이 아니라 그늘 색으로 들어간다, 유니티 툰 셰이더의 System Shadows)
//   램프는 칸(stop)마다 자리, 색(선형 배), 부드러움이다. 칸 i 의 색은 x 가 (자리 - 부드러움) 에서 자리까지 오를 때 앞 칸 색에서 넘어간다. (유니티 툰 셰이더의 Step 과 Feather)
//   부드러움이 화소 하나 너비(fwidth)보다 작으면 그 너비로 막아 경계가 계단지지 않는다.
//   setShade 는 바탕, 1 차 그늘, 2 차 그늘 셋(유니티 툰 셰이더의 Base, 1st Shade, 2nd Shade)으로, setShadeRamp 는 칸을 바로, setBandCount 는 고른 칸으로, setBandRamp 는 회색 칸으로 램프를 짓는다.
//   setRampTexture 를 주면 칸 대신 그 텍스처의 가로(x 를 u 로, v 는 0.5)를 읽는다. (팀 포트리스 2 의 warp, 원신과 붕괴의 램프 텍스처)
//   칸이 없으면(clearShadeRamp, setBandCount(0)) 부드러운 램버트다.
//   setRampTexture 의 셋째 인자 { rowCount, hasSpecularRows } 로 한 장에 확산 램프 여러 줄과 반사 램프 줄을 둔다. (그리기의 rampRow, rampRowFromControl 이 줄을 고른다, ToonLightResponse 머리말)
// - 빛마다: 해는 램프 색을 통째로 받아 그늘도 해의 색으로 물든다. 채움 빛, 점광, 스포트라이트는 램프의 밝기 단계(바닥 칸이 0, 맨 위 칸이 1)를 받아 등진 면을 밝히지 않는다.
// - 채움 빛(fill): 그림자를 받지 않는 둘째 방향광. 방향의 뜻은 해와 같다. 기본 색 0 이면 없다.
// - 하이라이트(정반사): 블린 퐁 pow(max(dot(N, H), 0), exponent) 를 0.5 에서 가른 단단한 점(부드러움 0)에서 그대로의 부드러운 빛(부드러움 1)까지. 색 x 세기 x 빛 색 x 빛을 받는 단계.
//   해와 점광, 스포트라이트 모두에 선다. 기본 세기 0 이면 없다.
//   반사 램프(setSpecularRamp 의 칸이나 램프 텍스처의 반사 줄)가 있으면 0.5 문턱과 색 대신 블린 퐁 값을 램프 좌표로 읽은 색이다. (ToonLightResponse 머리말)
// - 림 빛(rim): pow(1 - max(dot(N, V), 0), power) 를 0.5 에서 가른 단단한 테(부드러움 0)에서 부드러운 테(1)까지. lightMask 가 1 이면 해를 받는 쪽에만. 바탕색과 상관없이 더한다.
//   그늘 쪽 림(setShadeRimLight)은 같은 테를 해와 등진 쪽에 (테 - (dot(N, L) x 0.5 + 0.5)) 만큼 더한다. (유니티 툰 셰이더의 Antipodean(Ap) Rim Light)
// - 림 그늘(setRimShade): 프레넬로 가른 가장자리의 확산에 림 그늘 색을 곱한다. (lilToon 의 RimShade, 기본 세기 0 이면 없다, ToonLightResponse 머리말)
// - 역광(setBacklight): 해가 뒤에 있을 때 가장자리에 드는 빛을 림에 더한다. (lilToon 의 逆光ライト, 기본 색 0 이면 없다, ToonLightResponse 머리말)
// - 빛 색 쓰기(setLightColorUsage): 색마다 빛 색을 곱할지 고른다. 끄면 그 색은 빛의 세기(0.299 R + 0.587 G + 0.114 B)만 받고, 림과 매트캡과 천사 고리와 바깥선은 빛을 받지 않는다. (유니티 툰 셰이더의 Is_LightColor_*, 기본 모두 켬)
//   참 거짓 말고 0 ~ 1 수도 받아 그 몫만큼 빛 색을 섞는다. (true 는 1, false 는 0, lilToon 의 ライトのモノクロ化 를 색마다 둔 꼴, getLightColorUsageAmount 는 늘 수로 준다)
// - 빛 세기 막기(setLightIntensityLimited): 빛마다 받은 몫을 1 로 막는다. 해와 채움 빛은 채널마다 1 로 자르고, 점광과 스포트라이트는 감쇠까지 곱한 색의 세기가 1 을 넘으면 세기로 나눈다.
//   (유니티 툰 셰이더의 Limit Light Intensity, 기본 켬) HDR 블룸에 센 빛을 쓰려면 끈다.
//   옛 게임 셰이더(빛 세기를 막지 않던 것)를 옮길 때나 세기 1 을 넘는 점광, HDR 블룸을 쓸 때는 setLightIntensityLimited(false).
// - 점광과 스포트라이트: 장면에 LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS 까지, 물체 하나에는 닿는 빛 가운데 센 것부터 TOON_MAXIMUM_POINT_LIGHTS 까지. (LightEnvironment 의 설명) { position, color(선형), intensity, range, decay, rangeExponent, wrap, direction, innerConeAngle, outerConeAngle, castsShadow, shadowNear }
//   castsShadow 가 true 인 빛은 ShadowAtlas.updateLights 가 그림자 칸을 준다. (점광은 큐브 여섯 면, 스포트라이트는 원근 한 칸, 먼 거리는 range, 가까운 거리는 shadowNear 기본 0.05, 아주 작은 빛은 range 에 견줘 줄인다, readPointLightShadowNear)
//   감쇠는 창 x 거리 감쇠다. 창은 range 가 0 보다 크면 (1 - (거리 / range)^rangeExponent) 를 0 ~ 1 로 막아 제곱, 0 이면 1. 거리 감쇠는 decay 가 0 보다 크면 1 / max(거리^decay, 0.01), 0 이면 1.
//   기본(decay 2, rangeExponent 4)은 three.js 와 언리얼, 고도 4 의 점광 꼴이다.
//   direction(빛이 나아가는 쪽)을 주면 스포트라이트다. 각 감쇠는 glTF KHR_lights_punctual 꼴로 clamp(cos 각 x scale + offset, 0, 1) 의 제곱이다. (innerConeAngle 기본 0, outerConeAngle 기본 π/4, 라디안)
//   받는 몫은 감싸기(wrap) (dot(N, L) + wrap) / (1 + wrap) 이다. (0 이면 램버트, GPU Gems 1 의 wrap lighting)
// - 빛 꼴: setLightModel({ isEnergyNormalized }) 가 true 면 바탕색 x 빛을 π 로 나누고 하이라이트에 (exponent + 8) / 8π 를 곱한다. (물리 빛 세기를 조도로 주는 약속)
// - 색은 모두 선형 색이다. (HDR 이면 1 을 넘어도 된다) 램프 텍스처는 sRGB 로 보고 선형으로 바꿔 읽는다. (감마 색 공간은 셰이더가 pow 2.2 로, 선형 색 공간은 sRGB 텍스처라 GPU 가)
// - 고치면 판 번호(getVersion)가 오른다. 렌더러는 묶음과 판 번호가 같으면 다시 올리지 않는다.
//==============================================================================
/**
 * @example <caption>재질마다 다른 그늘 색을 빛 묶음으로 주기</caption>
 * import { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const skinLightSet = renderer.createLightSet();
 * skinLightSet.setShade({ step: 0.55, feather: 0.04, color: [0.86, 0.6, 0.6] });
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 32, 20), Matrix4.createIdentity(), "#f0d0c0", { hasOutline: false });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 10));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { lightSet: skinLightSet });
 * renderer.endFrame();
 */
export class ToonLightSet {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #id;
	/** @private @type { number } */ #version; // 겉이 따로 올린 판. (markChanged)
	/** @private @type { LightEnvironment } */ #lightEnvironment; // 장면 빛.
	/** @private @type { ToonLightResponse } */ #lightResponse; // 툰 빛 반응.

	//==============================================================================
	// 생성. (기본은 반 램버트 0.5 에서 갈리는 두 단계 그늘, 그늘 색은 서늘한 보라)
	//==============================================================================
	constructor() {
		this.#id = nextLightSetId;
		nextLightSetId += 1;
		this.#version = 0;
		this.#lightEnvironment = new LightEnvironment();
		this.#lightResponse = new ToonLightResponse();
	}

	//==============================================================================
	// 고친 판 올리기.
	//==============================================================================
	markChanged() {
		this.#version += 1;
	}

	//==============================================================================
	// 번호 반환. (묶음마다 다르다)
	//==============================================================================
	/**
	 * @returns { number } 묶음 번호.
	 */
	getId() {
		return this.#id;
	}

	//==============================================================================
	// 판 번호 반환. (고칠 때마다 오른다, 겉과 장면 빛과 툰 빛 반응의 판 번호를 더한 것)
	//==============================================================================
	/**
	 * @returns { number } 판 번호.
	 */
	getVersion() {
		return this.#version + this.#lightEnvironment.getVersion() + this.#lightResponse.getVersion();
	}

	//==============================================================================
	// 장면 빛 반환. (해, 바탕빛, 채움 빛, 점광, 고치면 이 묶음의 판 번호도 오른다)
	//==============================================================================
	/**
	 * @returns { LightEnvironment } 이 묶음이 쥔 장면 빛.
	 * @example <caption>빛 묶음의 장면 빛을 바로 고치기</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * const firstVersion = lightSet.getVersion();
	 * lightSet.getLightEnvironment().setFillLight([0.4, -0.2, 0.7], [0.1, 0.12, 0.18]);
	 * if (lightSet.getVersion() <= firstVersion || lightSet.getFillLight().color[2] !== 0.18) {
	 * 	throw new Error("unexpected light environment");
	 * }
	 */
	getLightEnvironment() {
		return this.#lightEnvironment;
	}

	//==============================================================================
	// 툰 빛 반응 반환. (그늘 램프, 하이라이트, 림, 빛 색 쓰기, 빛 세기 막기, 빛 꼴, 고치면 이 묶음의 판 번호도 오른다)
	//==============================================================================
	/**
	 * @returns { ToonLightResponse } 이 묶음이 쥔 툰 빛 반응.
	 */
	getLightResponse() {
		return this.#lightResponse;
	}

	//==============================================================================
	// 해와 바탕빛 설정. (해가 비추는 방향, 해의 색, 하늘색, 땅색, 모두 선형)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } sunDirection - 빛이 나아가는 쪽. ([x, y, z] 나 Vector3)
	 * @param { Array<number> } sunColor - 해의 선형 색과 세기. [r, g, b]
	 * @param { Array<number> } skyColor - 위를 보는 면의 바탕빛. [r, g, b]
	 * @param { Array<number> } groundColor - 아래를 보는 면의 바탕빛. [r, g, b]
	 */
	setLight(sunDirection, sunColor, skyColor, groundColor) {
		this.#lightEnvironment.setLight(sunDirection, sunColor, skyColor, groundColor);
	}

	//==============================================================================
	// 해가 비추는 방향 설정. (빛이 나아가는 쪽, 면에서 해 쪽 방향이면 부호를 뒤집어 준다)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } sunDirection - [x, y, z] 나 Vector3. (SkinnedModelRenderer.setSunDirection(x, y, z)은 반대로 면에서 해 쪽이라 부호를 뒤집는다)
	 */
	setSunDirection(sunDirection) {
		this.#lightEnvironment.setSunDirection(sunDirection);
	}

	//==============================================================================
	// 해가 비추는 방향 반환. (ShadowMap.updateLightMatrix 에 그대로 넘긴다)
	//==============================================================================
	/**
	 * @returns { Array<number> } [x, y, z]
	 */
	getSunDirection() {
		return this.#lightEnvironment.getSunDirection();
	}

	//==============================================================================
	// 해의 색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	getSunColor() {
		return this.#lightEnvironment.getSunColor();
	}

	//==============================================================================
	// 하늘색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	getSkyColor() {
		return this.#lightEnvironment.getSkyColor();
	}

	//==============================================================================
	// 땅색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	getGroundColor() {
		return this.#lightEnvironment.getGroundColor();
	}

	//==============================================================================
	// 채움 빛 설정. (빛이 나아가는 방향과 선형 색, 색이 0 이면 없음, 그림자를 받지 않음)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } fillDirection - 빛이 나아가는 쪽. ([x, y, z] 나 Vector3)
	 * @param { Array<number> } fillColor - 선형 [r, g, b].
	 */
	setFillLight(fillDirection, fillColor) {
		this.#lightEnvironment.setFillLight(fillDirection, fillColor);
	}

	//==============================================================================
	// 채움 빛 반환.
	//==============================================================================
	/**
	 * @returns { object } { direction, color }
	 */
	getFillLight() {
		return this.#lightEnvironment.getFillLight();
	}

	//==============================================================================
	// 림 빛 설정. (선형 색, 거듭제곱, 부드러움 0 ~ 1, 해를 받는 쪽에만 둘 몫 0 ~ 1, 거듭제곱이 0 이하면 없음)
	//==============================================================================
	/**
	 * @param { Array<number> } rimColor - 더할 선형 색. [r, g, b]
	 * @param { number } rimPower - 거듭제곱. (클수록 테가 가늘다, 0 이면 없음)
	 * @param { number } [rimFeather] - 0 이면 단단한 테, 1 이면 부드러운 테. (기본 1)
	 * @param { number } [rimLightMask] - 1 이면 해를 받는 쪽에만 테를 둔다. (기본 0)
	 * @example <caption>해 쪽에만 서는 단단한 테</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setRimLight([0.6, 0.65, 0.8], 2.5, 0, 1);
	 */
	setRimLight(rimColor, rimPower, rimFeather = 1, rimLightMask = 0) {
		this.#lightResponse.setRimLight(rimColor, rimPower, rimFeather, rimLightMask);
	}

	//==============================================================================
	// 림 들기 설정. (림의 거듭제곱에 드는 1 - N.V 에 더할 값, 0 이면 끔, ToonLightResponse.setRimLift)
	//==============================================================================
	/**
	 * @param { number } rimLift - 더할 값. (0 보다 크면 림이 면 안쪽까지 들어온다)
	 * @example <caption>면 안쪽까지 들어오는 림</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setRimLight([0.6, 0.65, 0.8], 2.5);
	 * lightSet.setRimLift(0.2);
	 */
	setRimLift(rimLift) {
		this.#lightResponse.setRimLift(rimLift);
	}

	//==============================================================================
	// 림 들기 반환.
	//==============================================================================
	/**
	 * @returns { number } 림의 1 - N.V 에 더하는 값.
	 */
	getRimLift() {
		return this.#lightResponse.getRimLift();
	}

	//==============================================================================
	// 림 빛 반환.
	//==============================================================================
	/**
	 * @returns { object } { color, power, feather, lightMask }
	 */
	getRimLight() {
		return this.#lightResponse.getRimLight();
	}

	//==============================================================================
	// 그늘 쪽 림 빛 설정. (해와 등진 쪽의 테, 선형 색, 거듭제곱, 부드러움은 setRimLight 의 것을 같이 쓴다, 거듭제곱이 0 이하면 없음)
	//==============================================================================
	/**
	 * @param { Array<number> } shadeRimColor - 더할 선형 색. [r, g, b]
	 * @param { number } shadeRimPower - 거듭제곱. (0 이면 없음)
	 * @example <caption>그늘 쪽에 푸른 테</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setRimLight([0.8, 0.75, 0.6], 3, 0.1, 1);
	 * lightSet.setShadeRimLight([0.2, 0.3, 0.6], 2.5);
	 */
	setShadeRimLight(shadeRimColor, shadeRimPower) {
		this.#lightResponse.setShadeRimLight(shadeRimColor, shadeRimPower);
	}

	//==============================================================================
	// 그늘 쪽 림 빛 반환.
	//==============================================================================
	/**
	 * @returns { object } { color, power }
	 */
	getShadeRimLight() {
		return this.#lightResponse.getShadeRimLight();
	}

	//==============================================================================
	// 림 그늘 설정. (림을 그늘로, 가장자리의 확산에 색을 곱한다, 세기가 0 이하면 없음, ToonLightResponse.setRimShade)
	//==============================================================================
	/**
	 * @param { Array<number> } color - 곱할 선형 색. [r, g, b]
	 * @param { number } strength - 세기. (0 ~ 1, 0 이면 없음)
	 * @param { number } [border] - 그늘이 갈리는 프레넬 값. (기본 0.5)
	 * @param { number } [feather] - 경계의 반 너비. (기본 0.1)
	 * @param { number } [fresnelPower] - 프레넬 거듭제곱. (기본 1)
	 * @param { number } [normalStrength] - 노멀 맵을 따르는 몫. (기본 1)
	 * @example <caption>가장자리를 어둡게 하는 림 그늘</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setRimShade([0.4, 0.4, 0.5], 1, 0.55, 0.1, 1.5, 0.5);
	 * if (lightSet.getRimShade().fresnelPower !== 1.5) {
	 * 	throw new Error("unexpected rim shade");
	 * }
	 */
	setRimShade(color, strength, border = 0.5, feather = 0.1, fresnelPower = 1, normalStrength = 1) {
		this.#lightResponse.setRimShade(color, strength, border, feather, fresnelPower, normalStrength);
	}

	//==============================================================================
	// 림 그늘 반환.
	//==============================================================================
	/**
	 * @returns { object } { color, strength, border, feather, fresnelPower, normalStrength }
	 */
	getRimShade() {
		return this.#lightResponse.getRimShade();
	}

	//==============================================================================
	// 역광 설정. (해가 뒤에 있을 때 가장자리에 드는 빛, 주지 않은 칸은 기본값, ToonLightResponse.setBacklight)
	//==============================================================================
	/**
	 * @param { object } backlight - { color, border, feather, directivity, viewInfluence, receivesShadow, isBackfaceDisabled }
	 * @example <caption>그림자를 받지 않는 역광</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setBacklight({ color: [1, 0.8, 0.6], receivesShadow: false });
	 * if (lightSet.getBacklight().receivesShadow || lightSet.getBacklight().border !== 0.35) {
	 * 	throw new Error("unexpected backlight");
	 * }
	 */
	setBacklight(backlight) {
		this.#lightResponse.setBacklight(backlight);
	}

	//==============================================================================
	// 역광 반환.
	//==============================================================================
	/**
	 * @returns { object } { color, border, feather, directivity, viewInfluence, receivesShadow, isBackfaceDisabled }
	 */
	getBacklight() {
		return this.#lightResponse.getBacklight();
	}

	//==============================================================================
	// 빛 색 쓰기 설정. (색마다 빛 색을 곱할지, 주지 않은 것은 그대로)
	// - base 바탕, shade 그늘, highlight 하이라이트, rim 림, shadeRim 그늘 쪽 림, matcap 매트캡, angelRing 천사 고리, outline 껍데기 바깥선.
	// - 바탕, 그늘, 하이라이트는 끄면 빛의 휘도(회색)를 받고, 나머지는 끄면 빛을 받지 않는다. (유니티 툰 셰이더 소스의 lightIntensity 와 1)
	// - 참 거짓 말고 0 ~ 1 수도 받는다. 그 몫만큼 빛 색을 섞는다. (true 는 1, false 는 0 과 같다, 0 ~ 1 밖은 자르고 NaN 은 0)
	//   바탕, 그늘, 하이라이트는 mix(빛의 세기, 빛 색, 몫), 나머지는 mix(흰색, 빛 색, 몫)이다. (lilToon ライトのモノクロ化 "RGB = lerp(RGB, Mono, _MonochromeLighting);")
	//==============================================================================
	/**
	 * @param { object } lightColorUsage - { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline } 의 참 거짓이나 0 ~ 1 수.
	 * @example <caption>그늘과 바깥선은 빛 색에 물들지 않게</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setLightColorUsage({ shade: false, outline: false });
	 * @example <caption>바탕은 빛 색을 반만 받게</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setLightColorUsage({ base: 0.5 });
	 * if (lightSet.getLightColorUsageAmount().base !== 0.5) {
	 * 	throw new Error("unexpected light color usage amount");
	 * }
	 */
	setLightColorUsage(lightColorUsage) {
		this.#lightResponse.setLightColorUsage(lightColorUsage);
	}

	//==============================================================================
	// 빛 색 쓰기 반환. (준 꼴 그대로, 참 거짓을 준 칸은 참 거짓, 수를 준 칸은 0 ~ 1 수)
	//==============================================================================
	/**
	 * @returns { object } { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline }
	 */
	getLightColorUsage() {
		return this.#lightResponse.getLightColorUsage();
	}

	//==============================================================================
	// 빛 색 쓰기를 0 ~ 1 수로 설정. (setLightColorUsage 에 수를 준 것과 같다, 주지 않은 것은 그대로)
	//==============================================================================
	/**
	 * @param { object } lightColorUsageAmount - { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline } 의 0 ~ 1 수. (참 거짓도 받는다)
	 * @example <caption>그늘 쪽 림은 빛 색을 4 분의 1 만</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setLightColorUsageAmount({ shadeRim: 0.25 });
	 * if (lightSet.getLightColorUsageAmount().shadeRim !== 0.25 || lightSet.getLightColorUsageAmount().base !== 1) {
	 * 	throw new Error("unexpected light color usage amount");
	 * }
	 */
	setLightColorUsageAmount(lightColorUsageAmount) {
		this.#lightResponse.setLightColorUsageAmount(lightColorUsageAmount);
	}

	//==============================================================================
	// 빛 색 쓰기를 0 ~ 1 수로 반환. (true 는 1, false 는 0, 셰이더가 쓰는 값)
	//==============================================================================
	/**
	 * @returns { object } { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline } 의 0 ~ 1 수.
	 */
	getLightColorUsageAmount() {
		return this.#lightResponse.getLightColorUsageAmount();
	}

	//==============================================================================
	// 빛 세기 막기 설정. (true 면 빛마다 받은 몫을 1 로 막아 하얗게 날지 않게 한다, 기본 true, 유니티 툰 셰이더의 Limit Light Intensity)
	// - 해와 채움 빛은 색의 채널마다 1 로 자른다. (주광의 saturate)
	// - 점광과 스포트라이트는 감쇠까지 곱한 색의 세기(0.299 R + 0.587 G + 0.114 B)가 1 을 넘으면 세기로 나눈다. (추가 빛의 min(색, 색 / 세기))
	// - 빛 꼴이 isEnergyNormalized 면 π 로 나눈 뒤의 몫을 1 로 막는다.
	// - 옛 게임 셰이더(빛 세기를 막지 않던 것)를 옮길 때나 세기 1 을 넘는 점광, HDR 블룸을 쓸 때는 setLightIntensityLimited(false).
	//==============================================================================
	/**
	 * @param { boolean } isLimited - true 면 막는다.
	 * @example <caption>센 해로 HDR 블룸을 내려고 막기를 끄기</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setLight([-0.4, -1, -0.3], [4, 3.8, 3.5], [0.4, 0.45, 0.55], [0.2, 0.18, 0.16]);
	 * lightSet.setLightIntensityLimited(false);
	 * if (lightSet.isLightIntensityLimited()) {
	 * 	throw new Error("unexpected limit");
	 * }
	 */
	setLightIntensityLimited(isLimited) {
		this.#lightResponse.setLightIntensityLimited(isLimited);
	}

	//==============================================================================
	// 빛 세기를 막는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 막으면 true.
	 */
	isLightIntensityLimited() {
		return this.#lightResponse.isLightIntensityLimited();
	}

	//==============================================================================
	// 하이라이트(정반사) 설정. (세기 0 이면 없음, 지수가 클수록 작은 점, 부드러움 0 이면 단단한 툰 점, 1 이면 부드러운 블린 퐁)
	//==============================================================================
	/**
	 * @param { number } specularStrength - 세기. (0 이면 없음)
	 * @param { number } [specularExponent] - 블린 퐁 지수. (기본 48)
	 * @param { number } [specularFeather] - 0 ~ 1. (기본 0, 단단한 점)
	 * @param { Array<number> } [specularColor] - 선형 [r, g, b]. (기본 흰색)
	 * @example <caption>부드러운 하이라이트</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setSpecular(0.4, 32, 1, [1, 0.95, 0.9]);
	 */
	setSpecular(specularStrength, specularExponent = 48, specularFeather = 0, specularColor = [1, 1, 1]) {
		this.#lightResponse.setSpecular(specularStrength, specularExponent, specularFeather, specularColor);
	}

	//==============================================================================
	// 하이라이트 반환.
	//==============================================================================
	/**
	 * @returns { object } { strength, exponent, feather, color }
	 */
	getSpecular() {
		return this.#lightResponse.getSpecular();
	}

	//==============================================================================
	// 점광과 스포트라이트 설정. (LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS 를 넘는 것은 버린다, direction 을 주면 스포트라이트)
	// - TOON_MAXIMUM_POINT_LIGHTS 보다 많으면 물체마다 닿는 빛 가운데 센 것부터 한도(setPointLightLimit)까지 받는다.
	//==============================================================================
	/**
	 * @param { Array<object> } pointLights - { position [x, y, z], color [r, g, b] 선형, intensity (기본 1), range (기본 0 = 끝없음), decay (기본 2), rangeExponent (기본 4), wrap (기본 0),
	 *   direction [x, y, z] (빛이 나아가는 쪽, 주면 스포트라이트), innerConeAngle (기본 0), outerConeAngle (기본 π/4), castsShadow (기본 false), shadowNear (그림자의 가까운 거리, 기본 0.05 와 range x 0.05 가운데 작은 쪽, 하한은 0.001 과 range x 0.01 가운데 작은 쪽, range 0 은 30 으로 셈) } 의 배열.
	 * @example <caption>아래를 비추는 스포트라이트 하나</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setPointLights([{ position: [0, 4, 0], color: [1, 0.9, 0.7], intensity: 4, range: 8, direction: [0, -1, 0], innerConeAngle: 0.25, outerConeAngle: 0.5 }]);
	 */
	setPointLights(pointLights) {
		this.#lightEnvironment.setPointLights(pointLights);
	}

	//==============================================================================
	// 점광 반환. (설정한 것 그대로, 한도로 자르기 전)
	//==============================================================================
	/**
	 * @returns { Array<object> } setPointLights 가 채운 꼴의 배열.
	 */
	getPointLights() {
		return this.#lightEnvironment.getPointLights();
	}

	//==============================================================================
	// 셰이더에 넣을 점광 수의 한도 설정. (0 ~ TOON_MAXIMUM_POINT_LIGHTS, 가벼운 길에서 줄인다, 점광이 TOON_MAXIMUM_POINT_LIGHTS 보다 많은 장면에서는 물체마다의 한도)
	// - 부르면 품질 항목 pointLightLimit 을 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { number } pointLightLimit - 한도.
	 */
	setPointLightLimit(pointLightLimit) {
		this.#lightEnvironment.setPointLightLimit(pointLightLimit);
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
		return this.#lightEnvironment.applyPointLightLimit(pointLightLimit);
	}

	//==============================================================================
	// 점광 수의 한도 반환.
	//==============================================================================
	/**
	 * @returns { number } 한도. (0 ~ TOON_MAXIMUM_POINT_LIGHTS)
	 */
	getPointLightLimit() {
		return this.#lightEnvironment.getPointLightLimit();
	}

	//==============================================================================
	// 품질 항목을 따를지 설정. (유니티 URP 의 Per Object Limit 를 렌더 파이프라인 애셋에서 받는 꼴)
	// - 빛 묶음이 따르는 항목은 pointLightLimit 하나다. 다른 항목은 무시한다.
	// - true 면 다음 그리기에서 품질 설정의 지금 값을 다시 건다. false 면 지금 값을 그대로 둔다. 엔진이 없으면 따르지 않고 지금 값을 쓴다.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목. (QualityItem.pointLightLimit)
	 * @param { boolean } isFollowing - 따를지.
	 * @example <caption>점광 수의 한도를 품질 단계에 다시 맡기기</caption>
	 * import { ToonLightSet, QualityItem } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setPointLightLimit(2);
	 * lightSet.setQualityFollowing(QualityItem.pointLightLimit, true);
	 * console.log(lightSet.isQualityFollowing(QualityItem.pointLightLimit), lightSet.getPointLightLimit());
	 */
	setQualityFollowing(item, isFollowing) {
		this.#lightEnvironment.setQualityFollowing(item, isFollowing);
	}

	//==============================================================================
	// 품질 항목을 따르는지 반환.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목.
	 * @returns { boolean } 따르면 true. (빛 묶음이 따르지 않는 항목이면 false)
	 */
	isQualityFollowing(item) {
		return this.#lightEnvironment.isQualityFollowing(item);
	}

	//==============================================================================
	// 품질 설정 따르기. (ToonRenderer 가 그리기 입구에서 부른다, 엔진이 있고 바뀜 차례 번호가 달라졌을 때만 걸고, 한도가 바뀌었을 때만 판 번호를 올린다)
	//==============================================================================
	/**
	 * @private
	 */
	followQualitySettings() {
		this.#lightEnvironment.followQualitySettings();
	}

	//==============================================================================
	// 셰이더에 넣을 점광 수. (설정한 수와 한도 가운데 작은 것, 점광이 더 많은 장면에서는 물체 하나가 받는 수의 한도)
	//==============================================================================
	/**
	 * @returns { number } 셰이더에 넣을 점광 수.
	 */
	getPointLightCount() {
		return this.#lightEnvironment.getPointLightCount();
	}

	//==============================================================================
	// 그늘 셋 설정. (유니티 툰 셰이더의 바탕, 1 차 그늘, 2 차 그늘과 그 경계의 Step, Feather)
	// - step 은 바탕과 1 차 그늘의 경계, secondStep 은 1 차와 2 차 그늘의 경계다. (빛을 받는 몫 x 의 자리, 반 램버트면 0.5 가 해와 직각인 면)
	// - 색은 바탕색과 빛에 곱하는 선형 배다. 바탕은 흰색 [1, 1, 1].
	// - secondStep 이 0 이하면 2 차 그늘이 없다. (기본 0)
	//==============================================================================
	/**
	 * @param { object } shade - { step (기본 0.5), feather (기본 0.02), color (기본 [0.5, 0.48, 0.66]), secondStep (기본 0), secondFeather (기본 0.02), secondColor (기본 [0.32, 0.3, 0.48]), isHalfLambert (기본 true) }
	 * @example <caption>따뜻한 1 차 그늘과 짙은 2 차 그늘</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setShade({ step: 0.5, feather: 0.03, color: [0.8, 0.62, 0.6], secondStep: 0.2, secondFeather: 0.03, secondColor: [0.5, 0.36, 0.42] });
	 */
	setShade(shade) {
		this.#lightResponse.setShade(shade);
	}

	//==============================================================================
	// 그늘 램프 설정. (칸마다 자리, 선형 색, 부드러움, 칸은 2 ~ TOON_MAXIMUM_BAND_STEPS, 비우면 부드러운 램버트)
	// - 칸은 자리의 오름차순이다. 첫 칸의 자리와 부드러움은 쓰지 않는다. (x 가 둘째 칸 밑이면 첫 칸 색)
	//==============================================================================
	/**
	 * @param { Array<number> } positions - 칸마다의 자리. (빛을 받는 몫 x)
	 * @param { Array<Array<number>> } colors - 칸마다의 선형 [r, g, b] 배.
	 * @param { Array<number> } feathers - 칸마다의 부드러움. (그 칸으로 넘어가는 너비)
	 * @param { boolean } isHalfLambert - x 를 dot x 0.5 + 0.5 로 셀지. (아니면 max(dot, 0))
	 * @example <caption>세 칸 램프를 바로 주기</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setShadeRamp([0, 0.4, 0.62], [[0.3, 0.3, 0.45], [0.62, 0.6, 0.75], [1, 1, 1]], [0, 0.05, 0.02], true);
	 */
	setShadeRamp(positions, colors, feathers, isHalfLambert) {
		this.#lightResponse.setShadeRamp(positions, colors, feathers, isHalfLambert);
	}

	//==============================================================================
	// 그늘 램프 끄기. (부드러운 램버트)
	//==============================================================================
	clearShadeRamp() {
		this.#lightResponse.clearShadeRamp();
	}

	//==============================================================================
	// 그늘 램프 반환. (칸이 비면 부드러운 램버트)
	//==============================================================================
	/**
	 * @returns { object } { positions, colors, feathers, isHalfLambert }
	 */
	getShadeRamp() {
		return this.#lightResponse.getShadeRamp();
	}

	//==============================================================================
	// 고른 칸 설정. (max(dot(N, L), 0) 을 칸 수로 반올림한 회색 칸, 1 ~ TOON_MAXIMUM_BAND_STEPS - 1, 0 이면 부드러운 램버트)
	//==============================================================================
	/**
	 * @param { number } bandCount - 칸 수. (0 이면 부드럽게)
	 */
	setBandCount(bandCount) {
		this.#lightResponse.setBandCount(bandCount);
	}

	//==============================================================================
	// 회색 칸 램프 설정. (문턱은 값보다 하나 적다, 값은 TOON_MAXIMUM_BAND_STEPS 까지, 첫 문턱 밑이 첫 값, 마지막 문턱 위가 마지막 값)
	//==============================================================================
	/**
	 * @param { Array<number> } thresholds - 오름차순 문턱.
	 * @param { Array<number> } values - 칸마다의 받는 몫.
	 * @param { boolean } isHalfLambert - dot x 0.5 + 0.5 를 문턱에 댈지.
	 */
	setBandRamp(thresholds, values, isHalfLambert) {
		this.#lightResponse.setBandRamp(thresholds, values, isHalfLambert);
	}

	//==============================================================================
	// 램프 텍스처 설정. (칸 대신 텍스처의 가로를 읽는다, null 이면 칸으로, ToonRenderer.createTexture 로 지은 것)
	// - x 를 u 로 v 0.5 를 읽는다. 왼쪽이 그늘, 오른쪽이 빛. sRGB 로 보고 선형으로 바꾼다. 늘이지 않게 isRepeated: false 로 짓는다.
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } rampTexture - 램프 텍스처나 null.
	 * @param { boolean } [isHalfLambert] - x 를 반 램버트로 셀지. (기본 true)
	 * @param { object } [options] - { rowCount (확산 줄 수, 기본 1), hasSpecularRows (확산 줄 아래에 반사 줄을 같은 수만큼 두었는지, 기본 false) } (ToonLightResponse.setRampTexture)
	 * @example <caption>코드로 그린 네 칸 램프 텍스처</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const data = new Uint8Array([70, 60, 120, 255, 120, 110, 170, 255, 200, 190, 220, 255, 255, 255, 255, 255]);
	 * const rampTexture = renderer.createTexture({ width: 4, height: 1, data: data }, { isMipmapped: false, isRepeated: false, isFiltered: false });
	 * renderer.getLightSet().setRampTexture(rampTexture);
	 */
	setRampTexture(rampTexture, isHalfLambert = true, options = undefined) {
		this.#lightResponse.setRampTexture(rampTexture, isHalfLambert, options);
	}

	//==============================================================================
	// 램프 텍스처 반환. (없으면 null)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 램프 텍스처. (없으면 null)
	 */
	getRampTexture() {
		return this.#lightResponse.getRampTexture();
	}

	//==============================================================================
	// 램프 텍스처의 줄 꼴 반환. (setRampTexture 의 options, 주지 않았으면 줄 하나)
	//==============================================================================
	/**
	 * @returns { object } { rowCount, hasSpecularRows }
	 */
	getRampTextureOptions() {
		return this.#lightResponse.getRampTextureOptions();
	}

	//==============================================================================
	// 반사 램프 설정. (칸마다 자리, 선형 색, 부드러움, 칸은 2 ~ TOON_MAXIMUM_SPECULAR_RAMP_STEPS, 둘보다 적으면 비운다, ToonLightResponse.setSpecularRamp)
	//==============================================================================
	/**
	 * @param { object } specularRamp - { positions (칸마다의 자리, 블린 퐁 값), colors (칸마다의 선형 [r, g, b]), feathers (칸마다의 부드러움) }
	 * @example <caption>두 칸 반사 램프로 하이라이트를 따뜻한 색 띠로</caption>
	 * import { ToonLightSet } from "./vanilla.js";
	 * const lightSet = new ToonLightSet();
	 * lightSet.setSpecular(0.6, 24);
	 * lightSet.setSpecularRamp({ positions: [0, 0.5], colors: [[0, 0, 0], [1, 0.8, 0.6]], feathers: [0, 0.04] });
	 * if (lightSet.getSpecularRamp().colors.length !== 2) {
	 * 	throw new Error("unexpected specular ramp");
	 * }
	 */
	setSpecularRamp(specularRamp) {
		this.#lightResponse.setSpecularRamp(specularRamp);
	}

	//==============================================================================
	// 반사 램프 끄기.
	//==============================================================================
	clearSpecularRamp() {
		this.#lightResponse.clearSpecularRamp();
	}

	//==============================================================================
	// 반사 램프 반환. (칸이 비면 없음)
	//==============================================================================
	/**
	 * @returns { object } { positions, colors, feathers }
	 */
	getSpecularRamp() {
		return this.#lightResponse.getSpecularRamp();
	}

	//==============================================================================
	// 빛 꼴 설정. ({ isEnergyNormalized } 바탕색 x 빛을 π 로 나눌지)
	//==============================================================================
	/**
	 * @param { object } lightModel - { isEnergyNormalized }
	 */
	setLightModel(lightModel) {
		this.#lightResponse.setLightModel(lightModel);
	}

	//==============================================================================
	// 빛 꼴 반환.
	//==============================================================================
	/**
	 * @returns { object } { isEnergyNormalized }
	 */
	getLightModel() {
		return this.#lightResponse.getLightModel();
	}
}
