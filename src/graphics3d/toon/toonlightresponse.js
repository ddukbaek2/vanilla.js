//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


/**
 * @example <caption>그늘 색 두 단계와 단단한 하이라이트, 림을 건 툰 빛 반응</caption>
 * import { ToonLightResponse } from "./vanilla.js";
 * const lightResponse = new ToonLightResponse();
 * lightResponse.setShade({ step: 0.5, feather: 0.02, color: [0.55, 0.52, 0.7], secondStep: 0.25, secondFeather: 0.02, secondColor: [0.36, 0.33, 0.52] });
 * lightResponse.setSpecular(0.6, 64, 0);
 * lightResponse.setRimLight([0.5, 0.55, 0.7], 3, 0.2, 1);
 * if (lightResponse.getShadeRamp().positions.length !== 3) {
 * 	throw new Error("unexpected shade ramp");
 * }
 */


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 그늘 램프 칸 수의 상한. (셰이더의 유니폼 배열 크기)
export const TOON_MAXIMUM_BAND_STEPS = 8;

// 반사 램프 칸 수의 상한. (셰이더의 유니폼 배열 크기, setSpecularRamp)
export const TOON_MAXIMUM_SPECULAR_RAMP_STEPS = 4;

// 툰 빛 반응마다 다른 번호를 주는 셈.
let nextLightResponseId = 1;

//==============================================================================
// 빛 색 쓰기 몫 읽기. (0 ~ 1 로 자르고 NaN 은 0)
//==============================================================================
/**
 * @param { number } value - 받은 수.
 * @returns { number } 0 ~ 1 몫.
 */
function readLightColorUsageAmount(value) {
	return System.Number.isNaN(value) ? 0 : System.Math.min(1, System.Math.max(0, value));
}


//==============================================================================
// 툰 빛 반응. (툰 재질이 장면 빛에 어떻게 반응하는지, 장면 빛 LightEnvironment 와 따로 든다)
// - 지금은 ToonLightSet 이 장면 빛 하나와 이 빛 반응 하나를 쥐는 겉이고, 툰 렌더러가 그 겉에서 이것을 꺼내 읽는다. (유니티 툰 셰이더의 재질 값 자리)
// - 그늘 램프(셀 셰이딩): 빛을 받는 몫 x 를 램프에 대어 색을 고른다. x 는 반 램버트면 dot(N, L) x 0.5 + 0.5, 아니면 max(dot(N, L), 0) 이고,
//   그리기의 shadeOffset 을 더한 뒤 해는 그림자(받는 몫 0 ~ 1)를 곱한다. (그림자가 검정이 아니라 그늘 색으로 들어간다, 유니티 툰 셰이더의 System Shadows)
//   램프는 칸(stop)마다 자리, 색(선형 배), 부드러움이다. 칸 i 의 색은 x 가 (자리 - 부드러움) 에서 자리까지 오를 때 앞 칸 색에서 넘어간다. (유니티 툰 셰이더의 Step 과 Feather)
//   부드러움이 화소 하나 너비(fwidth)보다 작으면 그 너비로 막아 경계가 계단지지 않는다.
//   setShade 는 바탕, 1 차 그늘, 2 차 그늘 셋(유니티 툰 셰이더의 Base, 1st Shade, 2nd Shade)으로, setShadeRamp 는 칸을 바로, setBandCount 는 고른 칸으로, setBandRamp 는 회색 칸으로 램프를 짓는다.
//   setRampTexture 를 주면 칸 대신 그 텍스처의 가로(x 를 u 로, v 는 0.5)를 읽는다. (팀 포트리스 2 의 warp, 원신과 붕괴의 램프 텍스처)
//   칸이 없으면(clearShadeRamp, setBandCount(0)) 부드러운 램버트다.
// - 여러 줄 램프: setRampTexture 의 셋째 인자 { rowCount, hasSpecularRows } 로 한 장에 램프 여러 줄을 둔다. (붕괴3rd 의 Multi-Channel 2D Ramp, "For both diffuse & highlight")
//   텍스처 줄 수는 rowCount x (반사 줄이 있으면 2) 이고 줄 i 가 확산, rowCount + i 가 반사 램프다. 줄 r 은 v = (r + 0.5) / 전체 줄 수로 읽는다.
//   그리기의 rampRow 가 줄을 고르고, rampRowFromControl 이면 컨트롤 텍스처 G x (rowCount - 1) 을 반올림한 줄이다. (한 재질에 피부, 옷, 머리카락의 램프를 섞는다)
//   붕괴3rd (https://docswell.com/s/UnityJapan/KWLQP5-unite-tokyo-20183rd) 23 쪽 "Multi-Channel 2D Ramp", 25 쪽 "For both diffuse & highlight"
// - 반사 램프: 하이라이트의 블린 퐁 값을 램프 좌표로 읽어 색을 고른다. (붕괴3rd 23 쪽 "Specular ramp", 언리얼 툰 프로필의 specular_ramp "Defines the specular ramp.")
//   램프는 setSpecularRamp 의 칸(TOON_MAXIMUM_SPECULAR_RAMP_STEPS 까지, 그늘 램프 칸과 같은 셈)이나 램프 텍스처의 반사 줄이다. 둘 다 있으면 텍스처가 먼저다.
//   반사 = 램프(블린 퐁 + 좌표 옮김).rgb x 세기 x 빛 색 x 빛을 받는 단계다. 0.5 문턱과 하이라이트 색(setSpecular 의 색)을 대신한다. (부드러움은 램프의 칸이 정한다)
//   좌표 옮김은 그리기의 specularRampOffsetStrength x (마스크 텍스처 A x 2 - 1) 이다. (언리얼 툰 프로필의 specular_ramp_offset_texture, A 는 그늘 경계 옮김과 같은 채널을 세기만 따로 받는다)
//   언리얼 툰 프로필 (https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/ToonProfileStruct)
// - 빛마다: 해는 램프 색을 통째로 받아 그늘도 해의 색으로 물든다. 채움 빛, 점광, 스포트라이트는 램프의 밝기 단계(바닥 칸이 0, 맨 위 칸이 1)를 받아 등진 면을 밝히지 않는다.
// - 하이라이트(정반사): 블린 퐁 pow(max(dot(N, H), 0), exponent) 를 0.5 에서 가른 단단한 점(부드러움 0)에서 그대로의 부드러운 빛(부드러움 1)까지. 색 x 세기 x 빛 색 x 빛을 받는 단계.
//   해와 점광, 스포트라이트 모두에 선다. 기본 세기 0 이면 없다.
// - 림 빛(rim): pow(1 - max(dot(N, V), 0), power) 를 0.5 에서 가른 단단한 테(부드러움 0)에서 부드러운 테(1)까지. lightMask 가 1 이면 해를 받는 쪽에만. 바탕색과 상관없이 더한다.
//   림 들기(setRimLift)는 1 - dot(N, V) 에 값을 더해 0 ~ 1 로 자른 뒤 거듭제곱한다. 테가 면 안쪽까지 들어오고 1 이면 면 전체가 림이다. (VRM MToon 의 parametricRimLiftFactor, 그늘 쪽 림에는 걸리지 않는다)
//   그늘 쪽 림(setShadeRimLight)은 같은 테를 해와 등진 쪽에 (테 - (dot(N, L) x 0.5 + 0.5)) 만큼 더한다. (유니티 툰 셰이더의 Antipodean(Ap) Rim Light)
// - 림 그늘(setRimShade): 림을 그늘로 쓴다. 프레넬 f = pow(1 - max(dot(N, V), 0), fresnelPower) 를 border 에서 feather 너비로 가른 값 x 세기 x 림 마스크(마스크 텍스처 G 와 그리기의 rimScale)만큼
//   확산(해, 바탕빛, 채움 빛, 점광)에 림 그늘 색을 곱한다. N 은 모형 노멀과 노멀 맵을 얹은 노멀을 normalStrength 로 섞은 것이다. 기본 세기 0 이면 없다.
//   lilToon RimShade (https://lilxyzw.github.io/lilToon/ja_JP/color/rimshade.html) "挙動としてはリムライトがそのまま影として動作するようになったもの"
// - 역광(setBacklight): 해가 뒤에 있을 때 가장자리에 드는 빛을 림에 더한다. (T 는 해 쪽, V 는 카메라 쪽)
//   범위 값 e = mix(dot(N, -T) x 0.5 + 0.5, 1 - max(dot(N, V), 0), viewInfluence) 를 border 에서 feather 너비로 가르고, mix(1, max(dot(-T, V), 0), directivity) 를 곱한다.
//   receivesShadow 면 해 그림자를 곱하고, isBackfaceDisabled 면 뒷면(gl_FrontFacing 이 거짓)에서 끈다. 색 x 해 빛 색(림의 빛 색 쓰기) x 림 마스크로 더한다. 기본 색 0 이면 없다.
//   lilToon 逆光ライト (https://lilxyzw.github.io/lilToon/ja_JP/reflections/backlight.html) "光が後ろから当たった状態（逆光）で特に効果が出るようになっています。" (문서에 셈이 없어 칸 이름과 뜻으로 지은 셈이다)
// - 빛 색 쓰기(setLightColorUsage): 색마다 빛 색을 곱할지 고른다. 끄면 그 색은 빛의 세기(0.299 R + 0.587 G + 0.114 B)만 받고, 림과 매트캡과 천사 고리와 바깥선은 빛을 받지 않는다. (유니티 툰 셰이더의 Is_LightColor_*, 기본 모두 켬)
//   참 거짓 말고 0 ~ 1 수도 받아 그 몫만큼 섞는다. (true 는 1, false 는 0 과 같은 화면, lilToon 의 ライトのモノクロ化 를 색마다 둔 꼴)
//   바탕, 그늘, 하이라이트는 mix(빛의 세기, 빛 색, 몫), 나머지는 mix(흰색, 빛 색, 몫)이다. 흑백 값은 엔진의 세기 가중 그대로다. (lilToon 은 (R + G + B) / 3)
//   lilToon ライトのモノクロ化 (https://lilxyzw.github.io/lilToon/ja_JP/base/lighting.html) "ライトの彩度です。", 셈 "RGB = lerp(RGB, Mono, _MonochromeLighting);",
//   유니티 툰 셰이더 씬 빛 (https://docs.unity3d.com/Packages/com.unity.toonshader@0.16/manual/SceneLight.html)
// - 빛 세기 막기(setLightIntensityLimited): 빛마다 받은 몫을 1 로 막는다. 해와 채움 빛은 채널마다 1 로 자르고, 점광과 스포트라이트는 감쇠까지 곱한 색의 세기가 1 을 넘으면 세기로 나눈다.
//   (유니티 툰 셰이더의 Limit Light Intensity, 기본 켬) HDR 블룸에 센 빛을 쓰려면 끈다.
// - 빛 꼴: setLightModel({ isEnergyNormalized }) 가 true 면 바탕색 x 빛을 π 로 나누고 하이라이트에 (exponent + 8) / 8π 를 곱한다. (물리 빛 세기를 조도로 주는 약속)
// - 색은 모두 선형 색이다. (HDR 이면 1 을 넘어도 된다) 램프 텍스처는 sRGB 로 보고 선형으로 바꿔 읽는다. (감마 색 공간은 셰이더가 pow 2.2 로, 선형 색 공간은 sRGB 텍스처라 GPU 가)
// - 고치면 판 번호(getVersion)가 오른다.
//==============================================================================
/**
 * @example <caption>빛 묶음이 쥔 툰 빛 반응을 바로 고치기</caption>
 * import { ToonLightSet } from "./vanilla.js";
 * const lightSet = new ToonLightSet();
 * const firstVersion = lightSet.getVersion();
 * lightSet.getLightResponse().setSpecular(0.5, 40, 0);
 * if (lightSet.getVersion() <= firstVersion || lightSet.getSpecular().strength !== 0.5) {
 * 	throw new Error("unexpected light response");
 * }
 */
export class ToonLightResponse {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #id;
	/** @private @type { number } */ #version;
	/** @private @type { Array<number> } */ #rimColor;
	/** @private @type { number } */ #rimPower;
	/** @private @type { number } */ #rimFeather;
	/** @private @type { number } */ #rimLightMask;
	/** @private @type { number } */ #rimLift = 0;
	/** @private @type { Array<number> } */ #shadeRimColor;
	/** @private @type { number } */ #shadeRimPower;
	/** @private @type { object } */ #lightColorUsage; // { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline } (준 꼴 그대로, 참 거짓이나 0 ~ 1 수)
	/** @private @type { boolean } */ #isLightIntensityLimited; // 빛마다 받은 몫을 1 로 막는지.
	/** @private @type { number } */ #specularStrength;
	/** @private @type { number } */ #specularExponent;
	/** @private @type { number } */ #specularFeather;
	/** @private @type { Array<number> } */ #specularColor;
	/** @private @type { Array<number> } */ #shadePositions; // 램프 칸의 자리. (첫 칸은 쓰지 않는다)
	/** @private @type { Array<Array<number>> } */ #shadeColors; // 램프 칸의 색. (선형 배)
	/** @private @type { Array<number> } */ #shadeFeathers; // 램프 칸의 부드러움. (첫 칸은 쓰지 않는다)
	/** @private @type { boolean } */ #isShadeHalfLambert;
	/** @private @type { WebGLTexture | null } */ #rampTexture;
	/** @private @type { number } */ #rampRowCount; // 램프 텍스처의 확산 줄 수. (1 이상)
	/** @private @type { boolean } */ #hasSpecularRampRows; // 램프 텍스처가 확산 줄 아래에 반사 줄을 같은 수만큼 가졌는지.
	/** @private @type { Array<number> } */ #specularRampPositions; // 반사 램프 칸의 자리. (첫 칸은 쓰지 않는다)
	/** @private @type { Array<Array<number>> } */ #specularRampColors; // 반사 램프 칸의 색. (선형 배)
	/** @private @type { Array<number> } */ #specularRampFeathers; // 반사 램프 칸의 부드러움. (첫 칸은 쓰지 않는다)
	/** @private @type { boolean } */ #isEnergyNormalized;
	/** @private @type { Array<number> } */ #rimShadeColor; // 림 그늘 색. (선형 배)
	/** @private @type { number } */ #rimShadeStrength; // 림 그늘 세기. (0 ~ 1, 0 이면 없음)
	/** @private @type { number } */ #rimShadeBorder; // 림 그늘이 갈리는 프레넬 값.
	/** @private @type { number } */ #rimShadeFeather; // 림 그늘 경계의 반 너비. (0 이상)
	/** @private @type { number } */ #rimShadeFresnelPower; // 림 그늘 프레넬 거듭제곱. (클수록 가늘다)
	/** @private @type { number } */ #rimShadeNormalStrength; // 림 그늘이 노멀 맵을 따르는 몫. (0 ~ 1)
	/** @private @type { boolean } */ #isEnvironmentDiffuse; // 바탕빛을 장면 빛의 환경맵으로 받을지. (기본 false, 하늘과 땅 반구)
	/** @private @type { boolean } */ #isLightProbeDiffuse; // 바탕빛을 라이트 프로브로 받을지.
	/** @private @type { boolean } */ #isLightmapDiffuse; // 바탕빛을 라이트맵으로 받을지.
	/** @private @type { object } */ #backlight; // 역광. { color, border, feather, directivity, viewInfluence, receivesShadow, isBackfaceDisabled }

	//==============================================================================
	// 생성. (기본은 반 램버트 0.5 에서 갈리는 두 단계 그늘, 그늘 색은 서늘한 보라)
	//==============================================================================
	constructor() {
		this.#id = nextLightResponseId;
		nextLightResponseId += 1;
		this.#version = 0;
		this.#rimColor = [0, 0, 0];
		this.#rimPower = 0;
		this.#rimFeather = 1;
		this.#rimLightMask = 0;
		this.#shadeRimColor = [0, 0, 0];
		this.#shadeRimPower = 0;
		this.#lightColorUsage = { base: true, shade: true, highlight: true, rim: true, shadeRim: true, matcap: true, angelRing: true, outline: true };
		this.#isLightIntensityLimited = true;
		this.#specularStrength = 0;
		this.#specularExponent = 48;
		this.#specularFeather = 0;
		this.#specularColor = [1, 1, 1];
		this.#shadePositions = [];
		this.#shadeColors = [];
		this.#shadeFeathers = [];
		this.#isShadeHalfLambert = true;
		this.#rampTexture = null;
		this.#rampRowCount = 1;
		this.#hasSpecularRampRows = false;
		this.#specularRampPositions = [];
		this.#specularRampColors = [];
		this.#specularRampFeathers = [];
		this.#isEnergyNormalized = false;
		this.#rimShadeColor = [0.5, 0.5, 0.5];
		this.#rimShadeStrength = 0;
		this.#rimShadeBorder = 0.5;
		this.#rimShadeFeather = 0.1;
		this.#rimShadeFresnelPower = 1;
		this.#rimShadeNormalStrength = 1;
		this.#isEnvironmentDiffuse = false;
		this.#isLightProbeDiffuse = false;
		this.#isLightmapDiffuse = false;
		this.#backlight = { color: [0, 0, 0], border: 0.35, feather: 0.05, directivity: 1, viewInfluence: 1, receivesShadow: true, isBackfaceDisabled: true };
		this.setShade({});
	}

	//==============================================================================
	// 고친 판 올리기.
	//==============================================================================
	markChanged() {
		this.#version += 1;
	}

	//==============================================================================
	// 번호 반환. (빛 반응마다 다르다)
	//==============================================================================
	/**
	 * @returns { number } 빛 반응 번호.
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
	// 림 빛 설정. (선형 색, 거듭제곱, 부드러움 0 ~ 1, 해를 받는 쪽에만 둘 몫 0 ~ 1, 거듭제곱이 0 이하면 없음)
	//==============================================================================
	/**
	 * @param { Array<number> } rimColor - 더할 선형 색. [r, g, b]
	 * @param { number } rimPower - 거듭제곱. (클수록 테가 가늘다, 0 이면 없음)
	 * @param { number } [rimFeather] - 0 이면 단단한 테, 1 이면 부드러운 테. (기본 1)
	 * @param { number } [rimLightMask] - 1 이면 해를 받는 쪽에만 테를 둔다. (기본 0)
	 * @example <caption>해 쪽에만 서는 단단한 테</caption>
	 * import { ToonLightResponse } from "./vanilla.js";
	 * const lightResponse = new ToonLightResponse();
	 * lightResponse.setRimLight([0.6, 0.65, 0.8], 2.5, 0, 1);
	 * console.log(lightResponse.getRimLight());
	 */
	setRimLight(rimColor, rimPower, rimFeather = 1, rimLightMask = 0) {
		this.#rimColor = rimColor.slice();
		this.#rimPower = System.Math.max(0, rimPower);
		this.#rimFeather = System.Math.max(0, System.Math.min(1, rimFeather));
		this.#rimLightMask = System.Math.max(0, System.Math.min(1, rimLightMask));
		this.markChanged();
	}

	//==============================================================================
	// 림 들기 설정. (림의 거듭제곱에 드는 1 - N.V 에 더할 값, 유한하지 않거나 0 이면 끔)
	// - setRimLight 와 따로 기억한다. 0 이 아니고 림 빛이 있는 빛 묶음만 빛 기능 비트 rimLift 로 그린다. (끈 빛 묶음은 셰이더와 화면이 그대로다)
	//==============================================================================
	/**
	 * @param { number } rimLift - 더할 값. (0 보다 크면 림이 면 안쪽까지 들어온다)
	 * @example <caption>면 안쪽까지 들어오는 림</caption>
	 * import { ToonLightResponse } from "./vanilla.js";
	 * const lightResponse = new ToonLightResponse();
	 * lightResponse.setRimLight([0.6, 0.65, 0.8], 2.5);
	 * lightResponse.setRimLift(0.2);
	 * console.log(lightResponse.getRimLift());
	 */
	setRimLift(rimLift) {
		this.#rimLift = System.Number.isFinite(rimLift) ? rimLift : 0;
		this.markChanged();
	}

	//==============================================================================
	// 림 들기 반환.
	//==============================================================================
	/**
	 * @returns { number } 림의 1 - N.V 에 더하는 값.
	 */
	getRimLift() {
		return this.#rimLift;
	}

	//==============================================================================
	// 림 빛 반환.
	//==============================================================================
	/**
	 * @returns { object } { color, power, feather, lightMask }
	 */
	getRimLight() {
		return { color: this.#rimColor, power: this.#rimPower, feather: this.#rimFeather, lightMask: this.#rimLightMask };
	}

	//==============================================================================
	// 그늘 쪽 림 빛 설정. (해와 등진 쪽의 테, 선형 색, 거듭제곱, 부드러움은 setRimLight 의 것을 같이 쓴다, 거듭제곱이 0 이하면 없음)
	//==============================================================================
	/**
	 * @param { Array<number> } shadeRimColor - 더할 선형 색. [r, g, b]
	 * @param { number } shadeRimPower - 거듭제곱. (0 이면 없음)
	 */
	setShadeRimLight(shadeRimColor, shadeRimPower) {
		this.#shadeRimColor = shadeRimColor.slice();
		this.#shadeRimPower = System.Math.max(0, shadeRimPower);
		this.markChanged();
	}

	//==============================================================================
	// 그늘 쪽 림 빛 반환.
	//==============================================================================
	/**
	 * @returns { object } { color, power }
	 */
	getShadeRimLight() {
		return { color: this.#shadeRimColor, power: this.#shadeRimPower };
	}

	//==============================================================================
	// 림 그늘 설정. (림을 그늘로, 가장자리의 확산에 색을 곱한다, 세기가 0 이하면 없음)
	// - 셈은 mix(1, color, smoothstep(border - feather, border + feather, pow(1 - max(dot(N, V), 0), fresnelPower)) x strength x 림 마스크) 를 확산에 곱한다.
	//   feather 가 화소 하나 너비(fwidth)보다 작으면 그 너비로 막는다. (림 마스크는 마스크 텍스처 G 와 그리기의 rimScale)
	//==============================================================================
	/**
	 * @param { Array<number> } color - 곱할 선형 색. [r, g, b] (검정에 가까울수록 진한 그늘)
	 * @param { number } strength - 세기. (0 ~ 1, 0 이면 없음)
	 * @param { number } [border] - 그늘이 갈리는 프레넬 값. (기본 0.5, 작을수록 넓다)
	 * @param { number } [feather] - 경계의 반 너비. (기본 0.1, 0 이상)
	 * @param { number } [fresnelPower] - 프레넬 거듭제곱. (기본 1, 클수록 가늘다, 0.0001 아래는 0.0001)
	 * @param { number } [normalStrength] - 노멀 맵을 따르는 몫. (기본 1, 0 이면 모형 노멀만, 0 ~ 1)
	 * @example <caption>가장자리를 푸른 그늘로 어둡게</caption>
	 * import { ToonLightResponse } from "./vanilla.js";
	 * const lightResponse = new ToonLightResponse();
	 * lightResponse.setRimShade([0.35, 0.38, 0.55], 0.8, 0.6, 0.15, 2);
	 * if (lightResponse.getRimShade().strength !== 0.8 || lightResponse.getRimShade().normalStrength !== 1) {
	 * 	throw new Error("unexpected rim shade");
	 * }
	 */
	setRimShade(color, strength, border = 0.5, feather = 0.1, fresnelPower = 1, normalStrength = 1) {
		this.#rimShadeColor = [color[0], color[1], color[2]];
		this.#rimShadeStrength = System.Math.max(0, System.Math.min(1, strength));
		this.#rimShadeBorder = border;
		this.#rimShadeFeather = System.Math.max(0, feather);
		this.#rimShadeFresnelPower = System.Math.max(0.0001, fresnelPower);
		this.#rimShadeNormalStrength = System.Math.max(0, System.Math.min(1, normalStrength));
		this.markChanged();
	}

	//==============================================================================
	// 림 그늘 반환. (기본 세기 0 은 없음)
	//==============================================================================
	/**
	 * @returns { object } { color, strength, border, feather, fresnelPower, normalStrength }
	 */
	getRimShade() {
		return { color: this.#rimShadeColor, strength: this.#rimShadeStrength, border: this.#rimShadeBorder, feather: this.#rimShadeFeather, fresnelPower: this.#rimShadeFresnelPower, normalStrength: this.#rimShadeNormalStrength };
	}

	//==============================================================================
	// 역광 설정. (해가 뒤에 있을 때 가장자리에 드는 빛, 주지 않은 칸은 기본값, 색이 모두 0 이하면 없음)
	// - 셈은 smoothstep(border - feather, border + feather, e) x mix(1, max(dot(-T, V), 0), directivity) 에 그림자 받기와 뒷면 끄기를 곱한 몫으로 색 x 해 빛 색을 림에 더한다.
	//   e = mix(dot(N, -T) x 0.5 + 0.5, 1 - max(dot(N, V), 0), viewInfluence), T 는 해 쪽, V 는 카메라 쪽이다. feather 가 화소 하나 너비보다 작으면 그 너비로 막는다.
	//==============================================================================
	/**
	 * @param { object } backlight - { color (선형 [r, g, b], 기본 [0, 0, 0] 끔), border (기본 0.35), feather (기본 0.05, 0 이상), directivity (해가 뒤에 있는 몫을 따르는 몫, 0 ~ 1, 기본 1),
	 *   viewInfluence (범위 값이 프레넬을 따르는 몫, 0 ~ 1, 기본 1), receivesShadow (해 그림자를 받는지, 기본 true), isBackfaceDisabled (뒷면에서 끄는지, 기본 true) }
	 * @example <caption>해가 뒤에 있을 때 가장자리에 서는 따뜻한 역광</caption>
	 * import { ToonLightResponse } from "./vanilla.js";
	 * const lightResponse = new ToonLightResponse();
	 * lightResponse.setBacklight({ color: [0.9, 0.7, 0.45], border: 0.4, feather: 0.08 });
	 * if (lightResponse.getBacklight().directivity !== 1 || !lightResponse.getBacklight().isBackfaceDisabled) {
	 * 	throw new Error("unexpected backlight");
	 * }
	 */
	setBacklight(backlight) {
		const given = backlight !== undefined && backlight !== null ? backlight : {};
		const color = given.color !== undefined ? given.color : [0, 0, 0];
		this.#backlight = {
			color: [color[0], color[1], color[2]],
			border: given.border !== undefined ? given.border : 0.35,
			feather: System.Math.max(0, given.feather !== undefined ? given.feather : 0.05),
			directivity: System.Math.max(0, System.Math.min(1, given.directivity !== undefined ? given.directivity : 1)),
			viewInfluence: System.Math.max(0, System.Math.min(1, given.viewInfluence !== undefined ? given.viewInfluence : 1)),
			receivesShadow: given.receivesShadow !== false,
			isBackfaceDisabled: given.isBackfaceDisabled !== false,
		};
		this.markChanged();
	}

	//==============================================================================
	// 역광 반환. (기본 색 [0, 0, 0] 은 없음)
	//==============================================================================
	/**
	 * @returns { object } { color, border, feather, directivity, viewInfluence, receivesShadow, isBackfaceDisabled }
	 */
	getBacklight() {
		return this.#backlight;
	}

	//==============================================================================
	// 바탕빛을 환경맵으로 받을지 설정. (켜면 하늘과 땅 반구 대신 장면 빛의 환경맵(구면 조화 함수)을 바탕빛 자리에 더한다)
	// - 장면 빛에 환경맵이 없으면(LightEnvironment.setEnvironmentMap) 반구 그대로다. 그늘 램프, 림, 하이라이트는 바뀌지 않는다. 환경 반사는 받지 않는다. (매트캡 자리)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 환경맵으로 받을지.
	 * @example <caption>툰 캐릭터도 PBR 소품과 같은 하늘의 바탕빛 받기</caption>
	 * import { ToonRenderer, EnvironmentMap, ProceduralSky } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.getLightSet().getLightEnvironment().setEnvironmentMap(EnvironmentMap.createFromSky(webGL2RenderingContext, new ProceduralSky()));
	 * renderer.getLightSet().getLightResponse().setEnvironmentDiffuse(true);
	 * if (!renderer.getLightSet().getLightResponse().isEnvironmentDiffuse()) {
	 * 	throw new Error("unexpected light response");
	 * }
	 */
	setEnvironmentDiffuse(isEnabled) {
		this.#isEnvironmentDiffuse = isEnabled === true;
		this.markChanged();
	}

	//==============================================================================
	// 바탕빛을 환경맵으로 받는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 받으면 true. (처음 false)
	 */
	isEnvironmentDiffuse() {
		return this.#isEnvironmentDiffuse;
	}

	//==============================================================================
	// 바탕빛을 라이트 프로브로 받을지 설정. (켜면 하늘과 땅 반구나 환경맵 대신 물체 자리의 라이트 프로브를 바탕빛 자리에 더한다)
	// - 장면 빛에 라이트 프로브가 없으면(LightEnvironment.setLightProbes) setEnvironmentDiffuse 가 고른 것 그대로다. 그늘 램프, 림, 하이라이트는 바뀌지 않는다.
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 라이트 프로브로 받을지.
	 * @example <caption>툰 캐릭터도 방마다 다른 바탕빛 받기</caption>
	 * import { ToonRenderer, LightProbeGroup } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.getLightSet().getLightEnvironment().setLightProbes(new LightProbeGroup({ minimum: [-2, 0, -2], maximum: [2, 2, 2], spacing: 1 }));
	 * renderer.getLightSet().getLightResponse().setLightProbeDiffuse(true);
	 * if (!renderer.getLightSet().getLightResponse().isLightProbeDiffuse()) {
	 * 	throw new Error("unexpected light response");
	 * }
	 */
	setLightProbeDiffuse(isEnabled) {
		this.#isLightProbeDiffuse = isEnabled === true;
		this.markChanged();
	}

	//==============================================================================
	// 바탕빛을 라이트 프로브로 받는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 받으면 true. (처음 false)
	 */
	isLightProbeDiffuse() {
		return this.#isLightProbeDiffuse;
	}

	//==============================================================================
	// 바탕빛을 라이트맵으로 받을지 설정. (켜면 라이트맵 자리를 가진 그리기가 하늘과 땅 반구나 환경맵이나 프로브 대신 라이트맵을 바탕빛 자리에 더한다)
	// - 그리기 꼴의 lightmapIndex 가 없거나 장면 빛에 그 라이트맵이 없으면(LightEnvironment.setLightmaps) 다른 고름 그대로다. 쌍삼차 읽기는 LitMaterial 만 한다.
	// - 띠 그늘은 직접 빛에서 난다. 그래서 툰 장면의 해는 굽지 않거나 간접만 굽는다. (LightBakeMode.mixed) 직접까지 구운 해는 이 그리기에서 빠져 띠도 사라진다.
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 라이트맵으로 받을지.
	 * @example <caption>툰 배경이 구운 간접광 받기</caption>
	 * import { ToonRenderer, Lightmap } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.getLightSet().getLightEnvironment().setLightmaps([Lightmap.createFromPixels(webGL2RenderingContext, 1, 1, new Float32Array([0.4, 0.35, 0.3, 1]))]);
	 * renderer.getLightSet().getLightResponse().setLightmapDiffuse(true);
	 * if (!renderer.getLightSet().getLightResponse().isLightmapDiffuse()) {
	 * 	throw new Error("unexpected light response");
	 * }
	 */
	setLightmapDiffuse(isEnabled) {
		this.#isLightmapDiffuse = isEnabled === true;
		this.markChanged();
	}

	//==============================================================================
	// 바탕빛을 라이트맵으로 받는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 받으면 true. (처음 false)
	 */
	isLightmapDiffuse() {
		return this.#isLightmapDiffuse;
	}

	//==============================================================================
	// 빛 색 쓰기 설정. (색마다 빛 색을 곱할지, 주지 않은 것은 그대로)
	// - base 바탕, shade 그늘, highlight 하이라이트, rim 림, shadeRim 그늘 쪽 림, matcap 매트캡, angelRing 천사 고리, outline 껍데기 바깥선.
	// - 바탕, 그늘, 하이라이트는 끄면 빛의 휘도(회색)를 받고, 나머지는 끄면 빛을 받지 않는다. (유니티 툰 셰이더 소스의 lightIntensity 와 1)
	// - 참 거짓 말고 0 ~ 1 수도 받는다. 그 몫만큼 빛 색을 섞는다. (true 는 1, false 는 0 과 같다, 0 ~ 1 밖은 자르고 NaN 은 0, lilToon 의 ライトのモノクロ化)
	//==============================================================================
	/**
	 * @param { object } lightColorUsage - { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline } 의 참 거짓이나 0 ~ 1 수.
	 * @example <caption>그늘은 빛 색을 반만, 바깥선은 빛을 받지 않게</caption>
	 * import { ToonLightResponse } from "./vanilla.js";
	 * const lightResponse = new ToonLightResponse();
	 * lightResponse.setLightColorUsage({ shade: 0.5, outline: false });
	 * const usage = lightResponse.getLightColorUsage();
	 * if (usage.shade !== 0.5 || usage.outline !== false || lightResponse.getLightColorUsageAmount().outline !== 0) {
	 * 	throw new Error("unexpected light color usage");
	 * }
	 */
	setLightColorUsage(lightColorUsage) {
		for (const key of System.Object.keys(this.#lightColorUsage)) {
			const value = lightColorUsage[key];
			if (value !== undefined) {
				this.#lightColorUsage[key] = typeof value === "number" ? readLightColorUsageAmount(value) : value === true;
			}
		}
		this.markChanged();
	}

	//==============================================================================
	// 빛 색 쓰기 반환. (준 꼴 그대로, 참 거짓을 준 칸은 참 거짓, 수를 준 칸은 0 ~ 1 수)
	//==============================================================================
	/**
	 * @returns { object } { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline }
	 */
	getLightColorUsage() {
		return System.Object.assign({}, this.#lightColorUsage);
	}

	//==============================================================================
	// 빛 색 쓰기를 0 ~ 1 수로 설정. (setLightColorUsage 에 수를 준 것과 같다, 주지 않은 것은 그대로)
	//==============================================================================
	/**
	 * @param { object } lightColorUsageAmount - { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline } 의 0 ~ 1 수. (참 거짓도 받는다)
	 */
	setLightColorUsageAmount(lightColorUsageAmount) {
		this.setLightColorUsage(lightColorUsageAmount);
	}

	//==============================================================================
	// 빛 색 쓰기를 0 ~ 1 수로 반환. (true 는 1, false 는 0, 셰이더가 쓰는 값)
	//==============================================================================
	/**
	 * @returns { object } { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline } 의 0 ~ 1 수.
	 */
	getLightColorUsageAmount() {
		const amount = {};
		for (const key of System.Object.keys(this.#lightColorUsage)) {
			const value = this.#lightColorUsage[key];
			amount[key] = typeof value === "number" ? value : (value === true ? 1 : 0);
		}
		return amount;
	}

	//==============================================================================
	// 빛 세기 막기 설정. (true 면 빛마다 받은 몫을 1 로 막아 하얗게 날지 않게 한다, 기본 true, 유니티 툰 셰이더의 Limit Light Intensity)
	// - 해와 채움 빛은 색의 채널마다 1 로 자른다. (주광의 saturate)
	// - 점광과 스포트라이트는 감쇠까지 곱한 색의 세기(0.299 R + 0.587 G + 0.114 B)가 1 을 넘으면 세기로 나눈다. (추가 빛의 min(색, 색 / 세기))
	// - 빛 꼴이 isEnergyNormalized 면 π 로 나눈 뒤의 몫을 1 로 막는다.
	//==============================================================================
	/**
	 * @param { boolean } isLimited - true 면 막는다.
	 */
	setLightIntensityLimited(isLimited) {
		this.#isLightIntensityLimited = isLimited === true;
		this.markChanged();
	}

	//==============================================================================
	// 빛 세기를 막는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 막으면 true.
	 */
	isLightIntensityLimited() {
		return this.#isLightIntensityLimited;
	}

	//==============================================================================
	// 하이라이트(정반사) 설정. (세기 0 이면 없음, 지수가 클수록 작은 점, 부드러움 0 이면 단단한 툰 점, 1 이면 부드러운 블린 퐁)
	//==============================================================================
	/**
	 * @param { number } specularStrength - 세기. (0 이면 없음)
	 * @param { number } [specularExponent] - 블린 퐁 지수. (기본 48)
	 * @param { number } [specularFeather] - 0 ~ 1. (기본 0, 단단한 점)
	 * @param { Array<number> } [specularColor] - 선형 [r, g, b]. (기본 흰색)
	 */
	setSpecular(specularStrength, specularExponent = 48, specularFeather = 0, specularColor = [1, 1, 1]) {
		this.#specularStrength = System.Math.max(0, specularStrength);
		this.#specularExponent = System.Math.max(1, specularExponent);
		this.#specularFeather = System.Math.max(0, System.Math.min(1, specularFeather));
		this.#specularColor = specularColor.slice();
		this.markChanged();
	}

	//==============================================================================
	// 하이라이트 반환.
	//==============================================================================
	/**
	 * @returns { object } { strength, exponent, feather, color }
	 */
	getSpecular() {
		return { strength: this.#specularStrength, exponent: this.#specularExponent, feather: this.#specularFeather, color: this.#specularColor };
	}

	//==============================================================================
	// 그늘 셋 설정. (유니티 툰 셰이더의 바탕, 1 차 그늘, 2 차 그늘과 그 경계의 Step, Feather)
	// - step 은 바탕과 1 차 그늘의 경계, secondStep 은 1 차와 2 차 그늘의 경계다. (빛을 받는 몫 x 의 자리, 반 램버트면 0.5 가 해와 직각인 면)
	// - 색은 바탕색과 빛에 곱하는 선형 배다. 바탕은 흰색 [1, 1, 1].
	// - secondStep 이 0 이하면 2 차 그늘이 없다. (기본 0)
	//==============================================================================
	/**
	 * @param { object } shade - { step (기본 0.5), feather (기본 0.02), color (기본 [0.5, 0.48, 0.66]), secondStep (기본 0), secondFeather (기본 0.02), secondColor (기본 [0.32, 0.3, 0.48]), isHalfLambert (기본 true) }
	 */
	setShade(shade) {
		const step = shade.step !== undefined ? shade.step : 0.5;
		const feather = shade.feather !== undefined ? shade.feather : 0.02;
		const color = shade.color !== undefined ? shade.color : [0.5, 0.48, 0.66];
		const secondStep = shade.secondStep !== undefined ? shade.secondStep : 0;
		const secondFeather = shade.secondFeather !== undefined ? shade.secondFeather : 0.02;
		const secondColor = shade.secondColor !== undefined ? shade.secondColor : [0.32, 0.3, 0.48];
		const isHalfLambert = shade.isHalfLambert !== undefined ? shade.isHalfLambert === true : true;
		if (secondStep > 0) {
			this.setShadeRamp([0, secondStep, step], [secondColor, color, [1, 1, 1]], [0, secondFeather, feather], isHalfLambert);
			return;
		}
		this.setShadeRamp([0, step], [color, [1, 1, 1]], [0, feather], isHalfLambert);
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
	 */
	setShadeRamp(positions, colors, feathers, isHalfLambert) {
		const stopCount = System.Math.min(positions.length, colors.length, TOON_MAXIMUM_BAND_STEPS);
		if (stopCount < 2) {
			this.#shadePositions = [];
			this.#shadeColors = [];
			this.#shadeFeathers = [];
		}
		else {
			this.#shadePositions = positions.slice(0, stopCount);
			this.#shadeColors = colors.slice(0, stopCount).map((color) => {
				return [color[0], color[1], color[2]];
			});
			this.#shadeFeathers = [];
			for (let stopIndex = 0; stopIndex < stopCount; ++stopIndex) {
				this.#shadeFeathers.push(feathers[stopIndex] !== undefined ? System.Math.max(0, feathers[stopIndex]) : 0);
			}
		}
		this.#isShadeHalfLambert = isHalfLambert === true;
		this.markChanged();
	}

	//==============================================================================
	// 그늘 램프 끄기. (부드러운 램버트)
	//==============================================================================
	clearShadeRamp() {
		this.setShadeRamp([], [], [], false);
	}

	//==============================================================================
	// 그늘 램프 반환. (칸이 비면 부드러운 램버트)
	//==============================================================================
	/**
	 * @returns { object } { positions, colors, feathers, isHalfLambert }
	 */
	getShadeRamp() {
		return { positions: this.#shadePositions, colors: this.#shadeColors, feathers: this.#shadeFeathers, isHalfLambert: this.#isShadeHalfLambert };
	}

	//==============================================================================
	// 고른 칸 설정. (max(dot(N, L), 0) 을 칸 수로 반올림한 회색 칸, 1 ~ TOON_MAXIMUM_BAND_STEPS - 1, 0 이면 부드러운 램버트)
	//==============================================================================
	/**
	 * @param { number } bandCount - 칸 수. (0 이면 부드럽게)
	 */
	setBandCount(bandCount) {
		const count = System.Math.max(0, System.Math.min(TOON_MAXIMUM_BAND_STEPS - 1, System.Math.floor(bandCount)));
		if (count === 0) {
			this.clearShadeRamp();
			return;
		}
		const positions = [0];
		const colors = [[0, 0, 0]];
		const feathers = [0];
		for (let bandIndex = 1; bandIndex <= count; ++bandIndex) {
			const value = bandIndex / count;
			positions.push((bandIndex - 0.5) / count);
			colors.push([value, value, value]);
			feathers.push(0);
		}
		this.setShadeRamp(positions, colors, feathers, false);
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
		const valueCount = System.Math.min(values.length, TOON_MAXIMUM_BAND_STEPS);
		const positions = [0];
		const colors = [];
		const feathers = [0];
		for (let valueIndex = 0; valueIndex < valueCount; ++valueIndex) {
			colors.push([values[valueIndex], values[valueIndex], values[valueIndex]]);
			if (valueIndex > 0) {
				positions.push(thresholds[valueIndex - 1] !== undefined ? thresholds[valueIndex - 1] : 1e9);
				feathers.push(0);
			}
		}
		this.setShadeRamp(positions, colors, feathers, isHalfLambert);
	}

	//==============================================================================
	// 램프 텍스처 설정. (칸 대신 텍스처의 가로를 읽는다, null 이면 칸으로, ToonRenderer.createTexture 로 지은 것)
	// - x 를 u 로 v 0.5 를 읽는다. 왼쪽이 그늘, 오른쪽이 빛. sRGB 로 보고 선형으로 바꾼다. 늘이지 않게 isRepeated: false 로 짓는다.
	// - options 로 여러 줄을 둔다. 줄 수는 rowCount x (hasSpecularRows 면 2) 이고, 줄 i 가 확산, rowCount + i 가 반사 램프다. (줄 r 은 v = (r + 0.5) / 전체 줄 수)
	//   줄 사이가 번지지 않게 isFiltered: false 로 짓거나 줄마다 높이를 여러 텍셀로 둔다. 주지 않으면 줄 하나다.
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } rampTexture - 램프 텍스처나 null.
	 * @param { boolean } [isHalfLambert] - x 를 반 램버트로 셀지. (기본 true)
	 * @param { object } [options] - { rowCount (확산 줄 수, 기본 1, 1 보다 작거나 수가 아니면 1, 소수는 버림), hasSpecularRows (확산 줄 아래에 반사 줄을 같은 수만큼 두었는지, 기본 false) }
	 * @example <caption>확산 두 줄과 반사 두 줄을 담은 네 줄 램프 텍스처</caption>
	 * import { ToonLightResponse } from "./vanilla.js";
	 * const lightResponse = new ToonLightResponse();
	 * lightResponse.setRampTexture(null, true, { rowCount: 2, hasSpecularRows: true });
	 * const rampTextureOptions = lightResponse.getRampTextureOptions();
	 * if (rampTextureOptions.rowCount !== 2 || rampTextureOptions.hasSpecularRows !== true) {
	 * 	throw new Error("unexpected ramp texture options");
	 * }
	 */
	setRampTexture(rampTexture, isHalfLambert = true, options = undefined) {
		const rowCount = options !== undefined && options !== null ? options.rowCount : undefined;
		this.#rampTexture = rampTexture;
		this.#isShadeHalfLambert = isHalfLambert === true;
		this.#rampRowCount = typeof rowCount === "number" && System.Number.isFinite(rowCount) && rowCount >= 1 ? System.Math.floor(rowCount) : 1;
		this.#hasSpecularRampRows = options !== undefined && options !== null && options.hasSpecularRows === true;
		this.markChanged();
	}

	//==============================================================================
	// 램프 텍스처의 줄 꼴 반환. (setRampTexture 의 options, 주지 않았으면 줄 하나)
	//==============================================================================
	/**
	 * @returns { object } { rowCount, hasSpecularRows }
	 */
	getRampTextureOptions() {
		return { rowCount: this.#rampRowCount, hasSpecularRows: this.#hasSpecularRampRows };
	}

	//==============================================================================
	// 반사 램프 설정. (칸마다 자리, 선형 색, 부드러움, 칸은 2 ~ TOON_MAXIMUM_SPECULAR_RAMP_STEPS, 둘보다 적으면 비운다, 그늘 램프 칸과 같은 셈)
	// - 칸은 자리(블린 퐁 값 0 ~ 1)의 오름차순이다. 첫 칸의 자리와 부드러움은 쓰지 않는다. (블린 퐁이 둘째 칸 밑이면 첫 칸 색, 보통 검정)
	// - 반사 = 칸 색 x 세기 x 빛 색 x 빛을 받는 단계라 setSpecular 의 색과 부드러움은 쓰지 않는다. 세기와 지수는 그대로 쓴다. (세기가 0 이면 없다)
	// - 램프 텍스처에 반사 줄이 있으면 그것이 먼저다. (setRampTexture 의 hasSpecularRows)
	//==============================================================================
	/**
	 * @param { object } specularRamp - { positions (칸마다의 자리), colors (칸마다의 선형 [r, g, b]), feathers (칸마다의 부드러움, 없는 칸은 0) }
	 * @example <caption>검정에서 따뜻한 빛, 흰 점으로 넘어가는 세 칸 반사 램프</caption>
	 * import { ToonLightResponse, TOON_MAXIMUM_SPECULAR_RAMP_STEPS } from "./vanilla.js";
	 * const lightResponse = new ToonLightResponse();
	 * lightResponse.setSpecular(0.8, 32);
	 * lightResponse.setSpecularRamp({ positions: [0, 0.35, 0.7], colors: [[0, 0, 0], [0.9, 0.6, 0.4], [1, 1, 1]], feathers: [0, 0.05, 0.02] });
	 * if (lightResponse.getSpecularRamp().positions.length !== 3 || TOON_MAXIMUM_SPECULAR_RAMP_STEPS !== 4) {
	 * 	throw new Error("unexpected specular ramp");
	 * }
	 */
	setSpecularRamp(specularRamp) {
		const positions = specularRamp !== undefined && specularRamp !== null && specularRamp.positions !== undefined ? specularRamp.positions : [];
		const colors = specularRamp !== undefined && specularRamp !== null && specularRamp.colors !== undefined ? specularRamp.colors : [];
		const feathers = specularRamp !== undefined && specularRamp !== null && specularRamp.feathers !== undefined ? specularRamp.feathers : [];
		const stopCount = System.Math.min(positions.length, colors.length, TOON_MAXIMUM_SPECULAR_RAMP_STEPS);
		this.#specularRampPositions = [];
		this.#specularRampColors = [];
		this.#specularRampFeathers = [];
		if (stopCount >= 2) {
			for (let stopIndex = 0; stopIndex < stopCount; ++stopIndex) {
				const color = colors[stopIndex];
				this.#specularRampPositions.push(positions[stopIndex]);
				this.#specularRampColors.push([color[0], color[1], color[2]]);
				this.#specularRampFeathers.push(feathers[stopIndex] !== undefined ? System.Math.max(0, feathers[stopIndex]) : 0);
			}
		}
		this.markChanged();
	}

	//==============================================================================
	// 반사 램프 끄기. (램프 텍스처의 반사 줄이 없으면 0.5 문턱의 하이라이트)
	//==============================================================================
	clearSpecularRamp() {
		this.setSpecularRamp({ positions: [], colors: [], feathers: [] });
	}

	//==============================================================================
	// 반사 램프 반환. (칸이 비면 없음)
	//==============================================================================
	/**
	 * @returns { object } { positions, colors, feathers }
	 */
	getSpecularRamp() {
		return { positions: this.#specularRampPositions, colors: this.#specularRampColors, feathers: this.#specularRampFeathers };
	}

	//==============================================================================
	// 램프 텍스처 반환. (없으면 null)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 램프 텍스처. (없으면 null)
	 */
	getRampTexture() {
		return this.#rampTexture;
	}

	//==============================================================================
	// 빛 꼴 설정. ({ isEnergyNormalized } 바탕색 x 빛을 π 로 나눌지)
	//==============================================================================
	/**
	 * @param { object } lightModel - { isEnergyNormalized }
	 */
	setLightModel(lightModel) {
		this.#isEnergyNormalized = lightModel.isEnergyNormalized === true;
		this.markChanged();
	}

	//==============================================================================
	// 빛 꼴 반환.
	//==============================================================================
	/**
	 * @returns { object } { isEnergyNormalized }
	 */
	getLightModel() {
		return { isEnergyNormalized: this.#isEnergyNormalized };
	}
}
