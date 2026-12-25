//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
/**
 * 셰이더가 내는 패스. (유니티 셰이더의 LightMode 태그, 언리얼 메시 패스 자리)
 * - forward 는 화면에 그리는 몸, outline 은 재질이 고르는 추가 패스(툰의 바깥선 껍데기), shadowCaster 는 그림자 판에 드리우는 깊이, depthNormals 는 깊이와 노멀 판, meta 는 굽는 도구가 재질의 알베도와 빛남을 라이트맵 UV 공간에 그려 받는 패스다.
 * - 셰이더마다 가진 패스만 소스를 낸다. (Shader.hasPass, 없는 패스는 readProgramSources 가 null)
 * @example <caption>툰 셰이더가 내는 패스 보기</caption>
 * import { ShaderLibrary, ShaderPass } from "./vanilla.js";
 * const toonShader = ShaderLibrary.find("vanilla/toon");
 * if (!toonShader.hasPass(ShaderPass.forward) || !toonShader.hasPass(ShaderPass.shadowCaster) || toonShader.hasPass(ShaderPass.meta)) {
 * 	throw new Error("unexpected toon passes");
 * }
 */
export const ShaderPass = System.Object.freeze({
	forward: "forward", // 화면에 그리는 몸. (유니티 UniversalForward)
	outline: "outline", // 재질이 고르는 추가 패스. (툰 바깥선 껍데기, 유니티 툰 셰이더의 Outline 패스)
	shadowCaster: "shadowCaster", // 그림자 판에 드리우는 깊이. (유니티 ShadowCaster, 알파 시험은 요청의 isAlphaTested)
	fakeShadow: "fakeShadow", // 가짜 그림자. (모형을 해가 나아가는 쪽으로 밀어 한 색으로 곱한다, 머리카락이 얼굴에 드리우는 그림자, lilToon 의 FakeShadow 셰이더)
	hairShadow: "hairShadow", // 화면 공간 앞머리 그림자. (받는 모형을 한 번 더 그려, 해 쪽으로 옮긴 자리의 머리카락 깊이가 앞이면 그늘 색을 곱한다)
	depthNormals: "depthNormals", // 깊이와 노멀 판. (화면 공간 바깥선과 모서리 어둠이 읽는 판, 유니티 DepthNormals)
	subsurface: "subsurface", // 표면 아래 흐림. (재질의 확산 조도와 바탕색을 나눠 그린다, 후처리가 조도를 흐려 씬에 더한다, 유니티 HDRP 의 SSS 버퍼 자리)
	meta: "meta", // 라이트맵 굽기 패스. (재질의 알베도와 빛남을 라이트맵 UV 공간에 그린다, 유니티 Meta)
});

/**
 * 간접광(바탕빛)을 셰이더에 넣는 길. (장면 키워드, 렌더러가 장면을 보고 정한다)
 * - hemisphere 는 하늘과 땅 반구, sphericalHarmonics 는 장면 바탕빛 SH, lightProbe 는 물체마다 섞은 라이트 프로브 SH, lightmap 은 구운 라이트맵, directionalLightmap 은 방향 라이트맵이다.
 * - 모든 셰이딩 모형이 같은 간접광 자리 하나로 받는다. 셰이더가 갖추지 않은 길은 hemisphere 로 그린다. (Shader.readIndirectMode)
 * @example <caption>셰이더가 갖춘 간접광 길 보기</caption>
 * import { ShaderLibrary, IndirectMode } from "./vanilla.js";
 * const toonShader = ShaderLibrary.find("vanilla/toon");
 * if (toonShader.readIndirectMode(IndirectMode.lightmap) !== IndirectMode.hemisphere) {
 * 	throw new Error("lightmap is not built yet");
 * }
 */
export const IndirectMode = System.Object.freeze({
	hemisphere: "hemisphere", // 하늘과 땅 반구. (처음 값, 지금 모든 셰이더가 갖춘 길)
	sphericalHarmonics: "sphericalHarmonics", // 장면 바탕빛 SH. (유니티 Environment Lighting 의 Skybox 바탕빛)
	lightProbe: "lightProbe", // 물체마다 섞은 라이트 프로브 SH. (움직이는 물체)
	lightmap: "lightmap", // 구운 라이트맵. (정적 물체, 두 번째 UV)
	directionalLightmap: "directionalLightmap", // 방향 라이트맵. (빛 쪽을 함께 구워 노멀 맵이 간접광에도 걸린다)
});

/**
 * 조각 셰이더 하나가 쓸 수 있는 샘플러 수.
 * - WebGL2 가 보장하는 MAX_TEXTURE_IMAGE_UNITS 최솟값이 16 이다. (러스트 판의 GL 3.3 도 같은 최솟값) 데스크탑 GPU 는 32 라 넘어도 돌지만 16 인 기기(맥의 크롬, 모바일)는 링크에 실패하니, 렌더러는 기기와 상관없이 이 값으로 센다.
 * @example <caption>재질 텍스처를 몇 개까지 더할 수 있는지 세기</caption>
 * import { ShaderLibrary, SHADER_MAXIMUM_SAMPLERS } from "./vanilla.js";
 * const toonShader = ShaderLibrary.find("vanilla/toon");
 * const builtinCount = toonShader.readSamplerCount(toonShader.readMaterialKeywordMask(["baseTexture", "normalMap", "shadow"]), toonShader.readSceneKeywordMask(["pointLights"]));
 * const roomCount = SHADER_MAXIMUM_SAMPLERS - builtinCount;
 * if (roomCount !== 12) {
 * 	throw new Error("unexpected sampler room " + roomCount);
 * }
 */
export const SHADER_MAXIMUM_SAMPLERS = 16;
let nextShaderId = 1; // 다음에 지을 셰이더 번호. (프로그램 캐시 열쇠의 셰이더 자리)
// 키워드 마스크 두 낱말의 크기. (재질 낱말은 비트 0 ~ 30, 장면 낱말은 비트 0 ~ 21)
// - 두 낱말은 따로 32 비트 정수 연산을 한다. (자바스크립트 비트 연산이 32 비트라 부호 칸 31 은 쓰지 않는다)
// - 변형 열쇠는 재질 낱말 x SHADER_VARIANT_KEY_SCALE + 장면 낱말이다. 재질 낱말 31 비트에 22 비트를 곱해 2^53 안이라 자바스크립트 수로 정확하다. (Shader.readVariantKey)
const SHADER_MATERIAL_KEYWORD_BIT_COUNT = 31;
const SHADER_SCENE_KEYWORD_BIT_COUNT = 22;
export const SHADER_VARIANT_KEY_SCALE = 4194304; // 2^SHADER_SCENE_KEYWORD_BIT_COUNT.

//==============================================================================
// 내장 샘플러 칸 하나를 두 마스크가 켰는지. (그 키워드가 켜지고 requires 키워드도 켜졌으면 참)
//==============================================================================
/**
 * @param { object } sampler - Shader 가 지은 샘플러 칸. ({ name, materialBit, sceneBit, requiredMaterialBit, requiredSceneBit })
 * @param { number } materialKeywordMask - 재질 키워드 마스크. (-1 이면 모두 켬)
 * @param { number } sceneKeywordMask - 장면 키워드 마스크. (-1 이면 모두 켬)
 * @returns { boolean } 켰으면 참.
 */
function isSamplerEnabled(sampler, materialKeywordMask, sceneKeywordMask) {
	return (sampler.isAlwaysEnabled || (materialKeywordMask & sampler.materialBit) !== 0 || (sceneKeywordMask & sampler.sceneBit) !== 0) && (materialKeywordMask & sampler.requiredMaterialBit) === sampler.requiredMaterialBit && (sceneKeywordMask & sampler.requiredSceneBit) === sampler.requiredSceneBit;
}

//==============================================================================
// 이어 붙일 재질의 셰이더 조각 읽기. (안쪽용, 없으면 처음 글)
// - 줄바꿈 없이 끝난 조각은 줄을 닫아 준다. 바로 뒤에 붙는 글이 #ifdef 로 시작하거나 조각이 // 주석으로 끝나면 셰이더가 지어지지 않는다.
//==============================================================================
/**
 * @param { string } chunk - 재질의 조각. (비었으면 fallback 을 쓴다)
 * @param { string } [fallback] - 조각이 없을 때 쓰는 글. (기본 빈 글)
 * @returns { string } 이어 붙일 글.
 * @private
 */
export function readMaterialChunk(chunk, fallback = "") {
	if (chunk === "") {
		return fallback;
	}
	return chunk.endsWith("\n") ? chunk : chunk + "\n";
}

//==============================================================================
// 셰이더. (셰이딩 모형 하나의 패스와 키워드와 소스 짓기, 유니티 Shader + 키워드 변형, three.js 프로그램 캐시 꼴)
// - 키워드는 두 갈래다. 재질 키워드는 재질과 그리기 꼴이 정하고(유니티 shader_feature), 장면 키워드는 렌더러가 장면을 보고 정한다(유니티 multi_compile).
//   키워드 마스크의 비트 i 는 그 갈래 목록의 자리 i 다. -1 은 모든 키워드를 켠 것이다.
//   재질 낱말에 렌더러가 프로그램 칸을 고르는 비트(툰의 모프, LOD 교차 페이드)를 같이 두면 reservedMaterialKeywordMask 로 남겨 둔다. 재질 키워드는 남긴 비트를 건너뛰고 차례로 비트를 받는다.
//   (남긴 비트가 없으면 자리 i 가 비트 i 그대로다, readMaterialKeywordBit)
// - 두 낱말은 따로 든다. 재질 낱말은 비트 31 개(남긴 비트 포함), 장면 낱말은 비트 22 개까지이고 넘으면 지을 때 던진다. (말없이 32 비트를 넘지 않는다)
//   변형 하나의 열쇠는 두 낱말을 한 수로 엮은 readVariantKey 다. (2^53 안의 정수, readVariantKeywordMasks 로 되푼다)
// - 샘플러 목록은 키워드가 켜면 셰이더가 쓰는 내장 샘플러다. 재질 텍스처를 더해 SHADER_MAXIMUM_SAMPLERS 를 넘는 조합은 렌더러가 짓지 않는다.
//   여러 키워드가 쓰는 한 샘플러는 같은 이름의 칸을 키워드마다 두고, 셀 때는 이름마다 한 번 센다. (셰이더에 한 번 선언되니)
// - 소스 짓기는 셰이더를 지을 때 받은 함수가 한다. 공통 조각(머리, 프레임 블록, 꼭짓점 꼴, 모프, 뼈대, 인스턴스, 색 공간)과 모형 조각을 패스마다 잇는다.
// - 간접광 길(IndirectMode)은 장면 키워드 자리다. 셰이더가 갖춘 길만 소스에 들어가고, 나머지는 hemisphere 로 그린다.
// - 셰이더는 ShaderLibrary 에 이름으로 등록해 꺼내 쓴다. 엔진 셰이더는 "vanilla/toon", "vanilla/lit"(스킨 모형의 PBR), "vanilla/skin"(사람 피부의 스킨 모형 꼴), "vanilla/litMesh"(LitMaterial 의 메시 꼴), "vanilla/skinMesh"(SkinMaterial 의 메시 꼴), "vanilla/unlit"(UnlitMaterial) 이다.
//==============================================================================
/**
 * @class
 * @example <caption>게임이 새 셰이더를 지어 등록하고 소스 받기</caption>
 * import { Shader, ShaderLibrary, ShaderPass } from "./vanilla.js";
 * const vertexShader = "#version 300 es\nin vec3 vertexPosition;\nvoid main() {\n\tgl_Position = vec4(vertexPosition, 1.0);\n}\n";
 * const shader = new Shader({
 * 	name: "game/flat",
 * 	passList: [ShaderPass.forward],
 * 	materialKeywordList: ["tint"],
 * 	composeSources: (request) => {
 * 		const color = (request.materialKeywordMask & 1) !== 0 ? "vec4(1.0, 0.5, 0.2, 1.0)" : "vec4(1.0)";
 * 		return { vertexShader: vertexShader, fragmentShader: "#version 300 es\nprecision mediump float;\nout vec4 outputColor;\nvoid main() {\n\toutputColor = " + color + ";\n}\n", attributeLocationTable: { vertexPosition: 0 } };
 * 	},
 * });
 * ShaderLibrary.register(shader);
 * const sources = ShaderLibrary.find("game/flat").readProgramSources({ pass: ShaderPass.forward, materialKeywordMask: 0 });
 * if (sources === null || !sources.fragmentShader.includes("vec4(1.0)")) {
 * 	throw new Error("flat shader sources are wrong");
 * }
 */
export class Shader extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #id;
	/** @private @type { string } */ #name;
	/** @private @type { Array<string> } */ #passList;
	/** @private @type { Array<string> } */ #materialKeywordList; // 재질 키워드 이름. (자리 i 가 비트 i)
	/** @private @type { Array<string> } */ #sceneKeywordList; // 장면 키워드 이름. (자리 i 가 비트 i)
	/** @private @type { Array<string> } */ #keywordOrder; // 꺼진 키워드 이름을 내는 차례. (소스의 정의 차례, 처음은 재질 키워드 뒤 장면 키워드)
	/** @private @type { Array<object> } */ #samplerList; // 내장 샘플러. ({ name, isAlwaysEnabled, materialBit, sceneBit, requiredMaterialBit, requiredSceneBit })
	/** @private @type { Array<string> } */ #indirectModeList; // 갖춘 간접광 길.
	/** @private @type { Function } */ #composeSources; // (요청) → { vertexShader, fragmentShader, attributeLocationTable } 이나 null.
	/** @private @type { Map<string, number> } */ #materialKeywordBitTable;
	/** @private @type { Map<string, number> } */ #sceneKeywordBitTable;
	/** @private @type { number } */ #fullMaterialKeywordMask;
	/** @private @type { number } */ #fullSceneKeywordMask;
	/** @private @type { number } */ #reservedMaterialKeywordMask; // 재질 낱말에서 키워드가 받지 않는 비트. (렌더러의 프로그램 칸 비트)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } description - 셰이더 서술.
	 * @param { string } description.name - 이름. (ShaderLibrary 에 등록할 이름, 엔진 셰이더는 "vanilla/" 로 시작한다)
	 * @param { Array<string> } description.passList - 내는 패스. (ShaderPass 의 값)
	 * @param { Function } description.composeSources - 소스 짓기. ((요청) → { vertexShader, fragmentShader, attributeLocationTable } 이나 null, 요청은 readProgramSources 의 꼴에 키워드 마스크와 간접광 길을 푼 것)
	 * @param { Array<string> } [description.materialKeywordList] - 재질 키워드 이름. (기본 없음, reservedMaterialKeywordMask 의 비트와 합쳐 31 개까지)
	 * @param { Array<string> } [description.sceneKeywordList] - 장면 키워드 이름. (기본 없음, 22 개까지)
	 * @param { number } [description.reservedMaterialKeywordMask] - 재질 낱말에서 키워드에 주지 않을 비트. (기본 0, 렌더러가 프로그램 칸을 고르는 비트를 재질 낱말에 같이 둘 때, 비트 31 은 쓸 수 없다)
	 * @param { Array<string> } [description.keywordOrder] - 꺼진 키워드 이름을 내는 차례. (기본은 재질 키워드 뒤 장면 키워드, 담지 않은 키워드는 꺼져도 readDisabledKeywordList 에 나오지 않는다. 켤 때만 소스에 글을 더하는 키워드는 빼 둔다)
	 * @param { Array<object> } [description.samplerList] - 내장 샘플러. ({ name 셰이더의 샘플러 이름, keyword 켜면 쓰는 키워드나 null (늘 쓴다), requires 함께 켜져야 하는 키워드나 null }, 기본 없음, 여러 키워드가 쓰는 샘플러는 같은 이름의 칸을 키워드마다 둔다, 셀 때는 이름마다 한 번)
	 * @param { Array<string> } [description.indirectModeList] - 갖춘 간접광 길. (IndirectMode 의 값, 기본 [hemisphere])
	 */
	constructor(description) {
		super();

		this.#id = nextShaderId;
		nextShaderId += 1;
		this.#name = typeof description.name === "string" ? description.name : "";
		this.#passList = System.Array.isArray(description.passList) ? description.passList.slice() : [];
		this.#materialKeywordList = System.Array.isArray(description.materialKeywordList) ? description.materialKeywordList.slice() : [];
		this.#sceneKeywordList = System.Array.isArray(description.sceneKeywordList) ? description.sceneKeywordList.slice() : [];
		const reservedMaterialKeywordMask = typeof description.reservedMaterialKeywordMask === "number" && System.Number.isInteger(description.reservedMaterialKeywordMask) ? description.reservedMaterialKeywordMask : 0;
		if (reservedMaterialKeywordMask < 0 || reservedMaterialKeywordMask >= 2 ** SHADER_MATERIAL_KEYWORD_BIT_COUNT) {
			throw new System.Error(`Shader ${this.#name}: 남겨 둘 재질 비트는 비트 0 ~ ${SHADER_MATERIAL_KEYWORD_BIT_COUNT - 1} 안이다`);
		}
		this.#reservedMaterialKeywordMask = reservedMaterialKeywordMask;
		// 재질 키워드는 남긴 비트를 건너뛰고 낮은 비트부터 차례로 받는다. (비트가 모자라면 던진다, 32 비트를 넘겨 말없이 겹치지 않게)
		const materialBitList = [];
		for (let bitIndex = 0; bitIndex < SHADER_MATERIAL_KEYWORD_BIT_COUNT && materialBitList.length < this.#materialKeywordList.length; ++bitIndex) {
			const bit = 2 ** bitIndex;
			if ((reservedMaterialKeywordMask & bit) === 0) {
				materialBitList.push(bit);
			}
		}
		if (materialBitList.length < this.#materialKeywordList.length || this.#sceneKeywordList.length > SHADER_SCENE_KEYWORD_BIT_COUNT) {
			throw new System.Error(`Shader ${this.#name}: 키워드가 낱말에 담기지 않는다 (재질 ${this.#materialKeywordList.length} 개, 남은 비트 ${materialBitList.length} 개, 장면 ${this.#sceneKeywordList.length} 개, 장면 한도 ${SHADER_SCENE_KEYWORD_BIT_COUNT} 개)`);
		}
		this.#keywordOrder = System.Array.isArray(description.keywordOrder) ? description.keywordOrder.slice() : this.#materialKeywordList.concat(this.#sceneKeywordList);
		this.#materialKeywordBitTable = new System.Map(this.#materialKeywordList.map((name, index) => [name, materialBitList[index]]));
		this.#sceneKeywordBitTable = new System.Map(this.#sceneKeywordList.map((name, index) => [name, 1 << index]));
		this.#fullMaterialKeywordMask = materialBitList.reduce((mask, bit) => mask | bit, 0);
		this.#fullSceneKeywordMask = this.#sceneKeywordList.length > 0 ? (2 ** this.#sceneKeywordList.length) - 1 : 0;
		for (const name of this.#keywordOrder) {
			if (!this.#materialKeywordBitTable.has(name) && !this.#sceneKeywordBitTable.has(name)) {
				throw new System.Error(`Shader ${this.#name}: 정의 차례에 모르는 키워드 ${name}`);
			}
		}
		const samplerList = System.Array.isArray(description.samplerList) ? description.samplerList : [];
		this.#samplerList = samplerList.map((sampler) => {
			const requires = sampler.requires !== undefined ? sampler.requires : null;
			return {
				name: sampler.name,
				isAlwaysEnabled: sampler.keyword === null,
				materialBit: this.readMaterialKeywordBit(sampler.keyword),
				sceneBit: this.readSceneKeywordBit(sampler.keyword),
				requiredMaterialBit: requires !== null ? this.readMaterialKeywordBit(requires) : 0,
				requiredSceneBit: requires !== null ? this.readSceneKeywordBit(requires) : 0,
			};
		});
		this.#indirectModeList = System.Array.isArray(description.indirectModeList) && description.indirectModeList.length > 0 ? description.indirectModeList.slice() : [IndirectMode.hemisphere];
		this.#composeSources = description.composeSources;
	}

	//==============================================================================
	// 번호 반환. (지은 차례, 프로그램 캐시 열쇠의 셰이더 자리)
	//==============================================================================
	/**
	 * @returns { number } 1 부터 오르는 번호.
	 */
	getId() {
		return this.#id;
	}

	//==============================================================================
	// 이름 반환.
	//==============================================================================
	/**
	 * @returns { string } 이름. (ShaderLibrary 의 이름)
	 */
	getName() {
		return this.#name;
	}

	//==============================================================================
	// 내는 패스 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<string> } ShaderPass 의 값. (사본)
	 */
	getPassList() {
		return this.#passList.slice();
	}

	//==============================================================================
	// 패스를 내는지.
	//==============================================================================
	/**
	 * @param { string } pass - ShaderPass 의 값.
	 * @returns { boolean } 내면 true.
	 */
	hasPass(pass) {
		return this.#passList.includes(pass);
	}

	//==============================================================================
	// 재질 키워드 이름 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<string> } 자리 i 의 비트는 readMaterialKeywordBit. (남긴 비트가 없으면 비트 i, 사본)
	 */
	getMaterialKeywordList() {
		return this.#materialKeywordList.slice();
	}

	//==============================================================================
	// 장면 키워드 이름 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<string> } 자리 i 가 마스크 비트 i. (사본)
	 */
	getSceneKeywordList() {
		return this.#sceneKeywordList.slice();
	}

	//==============================================================================
	// 재질 키워드 하나의 비트. (모르는 이름이면 0)
	//==============================================================================
	/**
	 * @param { string } name - 키워드 이름.
	 * @returns { number } 비트. (모르는 이름이면 0)
	 */
	readMaterialKeywordBit(name) {
		const bit = this.#materialKeywordBitTable.get(name);
		return bit !== undefined ? bit : 0;
	}

	//==============================================================================
	// 장면 키워드 하나의 비트. (모르는 이름이면 0)
	//==============================================================================
	/**
	 * @param { string } name - 키워드 이름.
	 * @returns { number } 비트. (모르는 이름이면 0)
	 */
	readSceneKeywordBit(name) {
		const bit = this.#sceneKeywordBitTable.get(name);
		return bit !== undefined ? bit : 0;
	}

	//==============================================================================
	// 이름 목록의 재질 키워드 마스크. (모르는 이름이면 던진다)
	//==============================================================================
	/**
	 * @param { Array<string> } nameList - 켤 키워드 이름.
	 * @returns { number } 마스크.
	 * @example <caption>바탕 텍스처와 그림자 받기만 켠 툰 몸의 소스 받기</caption>
	 * import { ShaderLibrary, ShaderPass } from "./vanilla.js";
	 * const toonShader = ShaderLibrary.find("vanilla/toon");
	 * const materialKeywordMask = toonShader.readMaterialKeywordMask(["baseTexture", "shadow"]);
	 * const sources = toonShader.readProgramSources({ pass: ShaderPass.forward, materialKeywordMask: materialKeywordMask, sceneKeywordMask: -1 });
	 * if (materialKeywordMask !== 33 || !sources.fragmentShader.includes("#define TOON_NO_MATCAP")) {
	 * 	throw new Error("unexpected variant " + materialKeywordMask);
	 * }
	 */
	readMaterialKeywordMask(nameList) {
		let mask = 0;
		for (const name of nameList) {
			const bit = this.#materialKeywordBitTable.get(name);
			if (bit === undefined) {
				throw new System.Error(`Shader ${this.#name}: 모르는 재질 키워드 ${name} (${this.#materialKeywordList.join(", ")})`);
			}
			mask |= bit;
		}
		return mask;
	}

	//==============================================================================
	// 이름 목록의 장면 키워드 마스크. (모르는 이름이면 던진다)
	//==============================================================================
	/**
	 * @param { Array<string> } nameList - 켤 키워드 이름.
	 * @returns { number } 마스크.
	 */
	readSceneKeywordMask(nameList) {
		let mask = 0;
		for (const name of nameList) {
			const bit = this.#sceneKeywordBitTable.get(name);
			if (bit === undefined) {
				throw new System.Error(`Shader ${this.#name}: 모르는 장면 키워드 ${name} (${this.#sceneKeywordList.join(", ")})`);
			}
			mask |= bit;
		}
		return mask;
	}

	//==============================================================================
	// 모든 재질 키워드를 켠 마스크.
	//==============================================================================
	/**
	 * @returns { number } 마스크. (키워드가 없으면 0)
	 */
	getFullMaterialKeywordMask() {
		return this.#fullMaterialKeywordMask;
	}

	//==============================================================================
	// 모든 장면 키워드를 켠 마스크.
	//==============================================================================
	/**
	 * @returns { number } 마스크. (키워드가 없으면 0)
	 */
	getFullSceneKeywordMask() {
		return this.#fullSceneKeywordMask;
	}

	//==============================================================================
	// 두 마스크가 모든 키워드를 켰는지. (그렇면 키워드를 지우지 않은 기본 변형이다, 목록 밖 비트는 보지 않는다)
	//==============================================================================
	/**
	 * @param { number } materialKeywordMask - 재질 키워드 마스크. (-1 이면 모두 켬)
	 * @param { number } sceneKeywordMask - 장면 키워드 마스크. (-1 이면 모두 켬)
	 * @returns { boolean } 모두 켰으면 true.
	 */
	isFullKeywordMask(materialKeywordMask, sceneKeywordMask) {
		return (materialKeywordMask & this.#fullMaterialKeywordMask) === this.#fullMaterialKeywordMask && (sceneKeywordMask & this.#fullSceneKeywordMask) === this.#fullSceneKeywordMask;
	}

	//==============================================================================
	// 재질 낱말에서 키워드에 주지 않은 비트 반환. (생성 때 받은 reservedMaterialKeywordMask)
	//==============================================================================
	/**
	 * @returns { number } 남긴 비트. (없으면 0)
	 */
	getReservedMaterialKeywordMask() {
		return this.#reservedMaterialKeywordMask;
	}

	//==============================================================================
	// 두 낱말을 변형 하나의 열쇠로 엮기. (재질 낱말 x 4194304 + 장면 낱말, 2^53 안의 정수)
	// - 두 낱말은 0 이상이다. (-1 같은 '모두 켬' 은 열쇠로 엮지 않는다) 재질 낱말은 비트 31 개, 장면 낱말은 비트 22 개 안이어야 되풀 수 있다.
	// - 렌더러의 변형 표 열쇠와 품질 항목 toonFeatureMask 의 값이 이 꼴이다.
	//==============================================================================
	/**
	 * @static
	 * @param { number } materialKeywordMask - 재질 낱말. (0 이상, 비트 31 개 안)
	 * @param { number } sceneKeywordMask - 장면 낱말. (0 이상, 비트 22 개 안)
	 * @returns { number } 열쇠.
	 * @example <caption>툰 몸 변형의 두 낱말을 열쇠로 엮고 되풀기</caption>
	 * import { Shader, ShaderLibrary } from "./vanilla.js";
	 * const toonShader = ShaderLibrary.find("vanilla/toon");
	 * const materialKeywordMask = toonShader.readMaterialKeywordMask(["baseTexture", "shadow"]);
	 * const sceneKeywordMask = toonShader.readSceneKeywordMask(["rim"]);
	 * const variantKey = Shader.readVariantKey(materialKeywordMask, sceneKeywordMask);
	 * const masks = Shader.readVariantKeywordMasks(variantKey);
	 * if (variantKey !== 33 * 4194304 + 4 || masks.materialKeywordMask !== materialKeywordMask || masks.sceneKeywordMask !== sceneKeywordMask) {
	 * 	throw new Error("unexpected variant key " + variantKey);
	 * }
	 */
	static readVariantKey(materialKeywordMask, sceneKeywordMask) {
		return materialKeywordMask * SHADER_VARIANT_KEY_SCALE + sceneKeywordMask;
	}

	//==============================================================================
	// 변형 열쇠를 두 낱말로 되풀기. (readVariantKey 의 거꾸로, 0 이상의 정수가 아니면 두 낱말 0)
	//==============================================================================
	/**
	 * @static
	 * @param { number } variantKey - readVariantKey 의 열쇠.
	 * @returns { { materialKeywordMask: number, sceneKeywordMask: number } } 두 낱말.
	 */
	static readVariantKeywordMasks(variantKey) {
		if (!System.Number.isSafeInteger(variantKey) || variantKey < 0) {
			return { materialKeywordMask: 0, sceneKeywordMask: 0 };
		}
		return { materialKeywordMask: System.Math.floor(variantKey / SHADER_VARIANT_KEY_SCALE), sceneKeywordMask: variantKey % SHADER_VARIANT_KEY_SCALE };
	}

	//==============================================================================
	// 두 마스크에서 꺼진 키워드 이름. (keywordOrder 차례, 소스에서 지울 갈래)
	//==============================================================================
	/**
	 * @param { number } materialKeywordMask - 재질 키워드 마스크. (-1 이면 모두 켬)
	 * @param { number } sceneKeywordMask - 장면 키워드 마스크. (-1 이면 모두 켬)
	 * @returns { Array<string> } 꺼진 키워드 이름.
	 */
	readDisabledKeywordList(materialKeywordMask, sceneKeywordMask) {
		const disabledList = [];
		for (const name of this.#keywordOrder) {
			const sceneBit = this.#sceneKeywordBitTable.get(name);
			const isEnabled = sceneBit !== undefined ? (sceneKeywordMask & sceneBit) !== 0 : (materialKeywordMask & this.#materialKeywordBitTable.get(name)) !== 0;
			if (!isEnabled) {
				disabledList.push(name);
			}
		}
		return disabledList;
	}

	//==============================================================================
	// 두 마스크가 켠 내장 샘플러 이름. (샘플러 목록 차례, 같은 이름은 한 번)
	// - 한 샘플러를 여러 키워드가 쓰면 칸을 키워드마다 두고 이름을 같게 한다. (그 가운데 하나라도 켜지면 셰이더에 한 번 선언된다)
	//==============================================================================
	/**
	 * @param { number } materialKeywordMask - 재질 키워드 마스크. (-1 이면 모두 켬)
	 * @param { number } sceneKeywordMask - 장면 키워드 마스크. (-1 이면 모두 켬)
	 * @returns { Array<string> } 셰이더의 샘플러 이름.
	 */
	readSamplerNameList(materialKeywordMask, sceneKeywordMask) {
		const nameList = [];
		for (const sampler of this.#samplerList) {
			if (isSamplerEnabled(sampler, materialKeywordMask, sceneKeywordMask) && !nameList.includes(sampler.name)) {
				nameList.push(sampler.name);
			}
		}
		return nameList;
	}

	//==============================================================================
	// 두 마스크가 켠 내장 샘플러 수. (같은 이름은 한 번 센다, readSamplerNameList 의 길이)
	//==============================================================================
	/**
	 * @param { number } materialKeywordMask - 재질 키워드 마스크. (-1 이면 모두 켬)
	 * @param { number } sceneKeywordMask - 장면 키워드 마스크. (-1 이면 모두 켬)
	 * @returns { number } 내장 샘플러 수.
	 */
	readSamplerCount(materialKeywordMask, sceneKeywordMask) {
		// 그리기마다 부르니 배열을 짓지 않고 센다. (앞 칸에 같은 이름이 이미 켜졌으면 세지 않는다)
		const samplerList = this.#samplerList;
		let count = 0;
		for (let index = 0; index < samplerList.length; ++index) {
			const sampler = samplerList[index];
			if (!isSamplerEnabled(sampler, materialKeywordMask, sceneKeywordMask)) {
				continue;
			}
			let isCounted = false;
			for (let previousIndex = 0; previousIndex < index; ++previousIndex) {
				const previous = samplerList[previousIndex];
				if (previous.name === sampler.name && isSamplerEnabled(previous, materialKeywordMask, sceneKeywordMask)) {
					isCounted = true;
					break;
				}
			}
			if (!isCounted) {
				count += 1;
			}
		}
		return count;
	}

	//==============================================================================
	// 갖춘 간접광 길 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<string> } IndirectMode 의 값. (사본)
	 */
	getIndirectModeList() {
		return this.#indirectModeList.slice();
	}

	//==============================================================================
	// 셰이더가 그릴 간접광 길. (갖춘 길이면 그대로, 아니면 hemisphere)
	//==============================================================================
	/**
	 * @param { string } indirectMode - 렌더러가 고른 IndirectMode.
	 * @returns { string } 셰이더가 그릴 IndirectMode.
	 */
	readIndirectMode(indirectMode) {
		return this.#indirectModeList.includes(indirectMode) ? indirectMode : IndirectMode.hemisphere;
	}

	//==============================================================================
	// 패스 하나의 소스 짓기. (GL 없이, 렌더러가 그 요청으로 짓는 프로그램과 같은 소스)
	//==============================================================================
	/**
	 * @param { object } request - 소스 요청.
	 * @param { string } request.pass - ShaderPass 의 값.
	 * @param { MaterialBase | null } [request.material] - 셰이더 조각을 끼울 재질. (기본 null)
	 * @param { object | null } [request.instanceLayout] - 사용자 어트리뷰트를 선언할 인스턴스 꼴. (ToonInstanceLayout, 기본 null)
	 * @param { number } [request.materialKeywordMask] - 재질 키워드 마스크. (기본 -1, 모두 켬)
	 * @param { number } [request.sceneKeywordMask] - 장면 키워드 마스크. (기본 -1, 모두 켬)
	 * @param { boolean } [request.isMorphed] - 정점 셰이더에 모프 타깃을 넣을지. (기본 false)
	 * @param { boolean } [request.isLodFaded] - 조각 셰이더에 LOD 교차 페이드 디더를 넣을지. (기본 false, 셰이더가 받는 경우만, vanilla/toon)
	 * @param { boolean } [request.isAmbientOcclusion] - 모서리 어둠 텍스처를 받는 몸인지. (기본 false)
	 * @param { boolean } [request.isAlphaTested] - shadowCaster 와 depthNormals 패스가 알파 시험을 하는지. (기본 false)
	 * @param { string } [request.colorSpace] - 색 공간. (ColorSpace, 기본은 셰이더가 엔진의 색 공간을 쓴다)
	 * @param { string } [request.indirectMode] - 간접광 길. (IndirectMode, 기본 hemisphere, 갖추지 않은 길은 hemisphere)
	 * @returns { object | null } { vertexShader, fragmentShader, attributeLocationTable } (패스를 내지 않으면 null)
	 * @example <caption>툰 그림자 깊이의 알파 시험 소스 받기</caption>
	 * import { ShaderLibrary, ShaderPass } from "./vanilla.js";
	 * const toonShader = ShaderLibrary.find("vanilla/toon");
	 * const sources = toonShader.readProgramSources({ pass: ShaderPass.shadowCaster, isAlphaTested: true });
	 * if (sources === null || !sources.fragmentShader.includes("discard") || toonShader.readProgramSources({ pass: ShaderPass.meta }) !== null) {
	 * 	throw new Error("unexpected shadow caster sources");
	 * }
	 */
	readProgramSources(request) {
		if (!this.hasPass(request.pass)) {
			return null;
		}
		const resolvedRequest = {
			pass: request.pass,
			material: request.material !== undefined ? request.material : null,
			instanceLayout: request.instanceLayout !== undefined ? request.instanceLayout : null,
			materialKeywordMask: typeof request.materialKeywordMask === "number" ? request.materialKeywordMask : -1,
			sceneKeywordMask: typeof request.sceneKeywordMask === "number" ? request.sceneKeywordMask : -1,
			isMorphed: request.isMorphed === true,
			isLodFaded: request.isLodFaded === true,
			isAmbientOcclusion: request.isAmbientOcclusion === true,
			isAlphaTested: request.isAlphaTested === true,
			colorSpace: request.colorSpace,
			indirectMode: this.readIndirectMode(request.indirectMode !== undefined ? request.indirectMode : IndirectMode.hemisphere),
		};
		return this.#composeSources(resolvedRequest);
	}
}


//==============================================================================
// 셰이더 모음. (이름으로 등록하고 꺼낸다, 유니티 Shader.Find 꼴)
// - 엔진 셰이더 "vanilla/toon", "vanilla/lit", "vanilla/skin" 은 그 렌더러 모듈을 불러오면 등록된다.
// - 게임이 지은 새 셰이딩 모형도 같은 길로 등록한다. 같은 이름을 다시 등록하면 새 것으로 바뀐다.
//==============================================================================
/**
 * @class
 * @example <caption>엔진 셰이더 이름 보기</caption>
 * import { ShaderLibrary } from "./vanilla.js";
 * const nameList = ShaderLibrary.readNameList();
 * if (!nameList.includes("vanilla/toon") || !nameList.includes("vanilla/lit") || !nameList.includes("vanilla/skin")) {
 * 	throw new Error("engine shaders are missing " + nameList.join(", "));
 * }
 */
export class ShaderLibrary {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Map<string, Shader> } */ static #shaderTable = new System.Map();

	//==============================================================================
	// 셰이더 등록. (같은 이름이 있으면 바꾼다)
	//==============================================================================
	/**
	 * @param { Shader } shader - 등록할 셰이더.
	 */
	static register(shader) {
		ShaderLibrary.#shaderTable.set(shader.getName(), shader);
	}

	//==============================================================================
	// 이름으로 셰이더 꺼내기.
	//==============================================================================
	/**
	 * @param { string } name - 셰이더 이름.
	 * @returns { Shader | null } 셰이더. (없으면 null)
	 */
	static find(name) {
		const shader = ShaderLibrary.#shaderTable.get(name);
		return shader !== undefined ? shader : null;
	}

	//==============================================================================
	// 등록한 이름 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<string> } 등록한 차례의 이름.
	 */
	static readNameList() {
		return System.Array.from(ShaderLibrary.#shaderTable.keys());
	}
}
