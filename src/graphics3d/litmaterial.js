//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { decodeStraightImage, runWithFileColors } from "../core/graphic/browsergraphiclimit.js";
import { CompressedTexture, isTwoChannelTexture } from "../core/graphic/compressedtexture.js";
import { CullMode, MaterialBase } from "./materialbase.js";
import { isResponseSuccess } from "../resource/responsecheck.js";
import { ShaderLibrary } from "./shader.js";
import { TextureQualityTracker, applyBoundTextureQuality, readTextureLevelCount, readTextureQuality } from "./texturequality.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 텍스처 유닛 배치. (1번은 SkinnedModel 의 섀도우 맵 전용, 사용 금지)
const TEXTURE_UNIT_BASECOLOR = 0;
const TEXTURE_UNIT_NORMAL = 2;
const TEXTURE_UNIT_METALLICROUGHNESS = 3;
const TEXTURE_UNIT_GLOSSINESS = 4;
const TEXTURE_UNIT_OCCLUSION = 5;
const TEXTURE_UNIT_EMISSIVE = 6;
const TEXTURE_UNIT_SPECULAR = 7;
const TEXTURE_UNIT_OPACITY = 8;

// 알파 컷아웃(오파시티 맵)의 알파 시험 문턱. (알파 시험 문턱을 따로 정하지 않은 재질을 메시 꼴로 그릴 때, 스킨 모형 셰이더의 상수와 같다)
const ALPHA_CUTOUT_CUTOFF = 0.5;

// 텍스처를 주지 않은 슬롯에 묶는 1x1 텍스처. (컨텍스트마다 흰 것과 평평한 노멀 하나씩, 값으로 지은 머티리얼을 스킨 모형 셰이더에 적용할 때)
const fallbackTextureTable = new System.WeakMap();


//==============================================================================
// 텍스처를 주지 않은 슬롯의 1x1 텍스처 꺼내기. (컨텍스트마다 처음 한 번 짓는다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @param { boolean } isNormal - 평평한 노멀이면 true, 흰 것이면 false.
 * @returns { WebGLTexture } 1x1 텍스처.
 */
export function readFallbackTexture(webGL2RenderingContext, isNormal) {
	let fallbackTextures = fallbackTextureTable.get(webGL2RenderingContext);
	if (fallbackTextures === undefined || !webGL2RenderingContext.isTexture(fallbackTextures[0])) {
		const previousTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D); // 재질을 거는 중에 부르니 고른 유닛에 묶인 것을 되돌린다.
		fallbackTextures = [[255, 255, 255, 255], [128, 128, 255, 255]].map((color) => {
			const glTexture = webGL2RenderingContext.createTexture();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, glTexture);
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA8, 1, 1, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, new System.Uint8Array(color));
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
			return glTexture;
		});
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, previousTexture);
		fallbackTextureTable.set(webGL2RenderingContext, fallbackTextures);
	}
	return fallbackTextures[isNormal ? 1 : 0];
}

//==============================================================================
// 밉맵까지 든 RGBA8 텍스처 바이트 수. (바닥 단계부터 1x1 까지 가로, 세로를 반씩 줄여 더한다)
//==============================================================================
function computeMipmapByteCount(width, height) {
	let byteCount = 0;
	let levelWidth = System.Math.max(1, width);
	let levelHeight = System.Math.max(1, height);
	while (true) {
		byteCount += levelWidth * levelHeight * 4;
		if (levelWidth === 1 && levelHeight === 1) {
			break;
		}
		levelWidth = System.Math.max(1, System.Math.floor(levelWidth / 2));
		levelHeight = System.Math.max(1, System.Math.floor(levelHeight / 2));
	}
	return byteCount;
}


//==============================================================================
// Lit 머티리얼. (metallic-roughness PBR 재질, 유니티 URP Lit, 언리얼 Default Lit, 고도 StandardMaterial3D, three.js MeshStandardMaterial 의 자리, 옛 이름 Material)
// - 두 길로 그린다. 값과 텍스처, 셈(litshader.js)은 두 길이 같다.
//   메시 꼴: ToonRenderer 의 drawMesh, drawMeshInstanced, drawMeshInstanceBuffer 와 DrawQueue3D 의 그리기 꼴 material 에 준다. 셰이더 "vanilla/litMesh" 로 그려 툰, Unlit 재질과 한 장면에서 같은 빛(LightEnvironment), 같은 그림자를 받고 서로 드리운다.
//   스킨 모형: SkinnedModel 의 드로어블이 쥐고 SkinnedModelRenderer 가 apply 로 유니폼과 텍스처를 건다. (셰이더 "vanilla/lit" 이나 참조 셰이더)
// - 짓는 길도 둘이다. new LitMaterial({ ...값 }) 은 값으로 짓고, createFromDescription 은 임포터가 만든 중립 머티리얼 서술(팩터 + 이미지 바이트)로 GL 텍스처까지 짓는다.
//   new LitMaterial(webGL2RenderingContext, shaderProgram) 은 옛 생성자다. (팩터가 모두 1 이고 양면, 0.4.3 의 Material 그대로)
// - 텍스처를 주면 그 재질 키워드(baseTexture, normalMap, metallicRoughnessTexture, occlusionTexture, emissiveTexture, glossinessTexture, specularTexture, opacityTexture)를 스스로 켠다. 메시 꼴 셰이더는 켠 것만 읽는다.
// - FBX 의 스펙큘러/글로스 맵은 glossiness 경로로 러프니스를 근사한다.
// - 장면 빛에 환경맵이 있으면(LightEnvironment.setEnvironmentMap) 바탕빛과 반사를 환경에서 받는다. 금속은 환경맵이 있어야 둘레를 비추고, 없으면 바탕색에 하늘과 땅 반구만 곱한 색이다.
// - 재질 상태(그리기 차례, 섞기, 면 버리기, 깊이, 알파 시험 문턱, 키워드, 그림자, 간접광, 안개)는 MaterialBase 에서 받고 메시 꼴 그리기가 모두 읽는다. 스킨 모형 렌더러는 그리기 차례, 스텐실, 깊이 비교, 깊이 쓰기 끔만 읽는다. (양면, 불투명으로 그린다)
//   면 버리기 처음 값은 값으로 지으면 back, 옛 생성자로 지으면 off 다. 서술로 지으면 서술의 isDoubleSided 대로다. (createDefaultDescription 의 처음 값은 참이라 off)
// - 모형 파일의 재질(SkinnedModel)은 glTF 2.0 의 doubleSided, alphaMode, alphaCutoff, 바탕색의 알파대로 짓는다. (createFromDescription) 메시 꼴이 따르고 스킨 모형 렌더러는 전처럼 양면, 불투명으로 그린다.
//==============================================================================
/**
 * @example <caption>금속 공과 거친 바닥을 해 아래 그리기</caption>
 * import { LitMaterial, ToonRenderer, MeshBuilder, createSphereGeometry, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const sphereBuilder = new MeshBuilder();
 * sphereBuilder.addPart(createSphereGeometry(0.5, 32, 20), Matrix4.createTranslation(0, 0.5, 0), "#ffffff", {});
 * const sphere = renderer.createMesh(sphereBuilder.readArrays());
 * const floorBuilder = new MeshBuilder();
 * floorBuilder.addPart(createBoxGeometry(4, 0.1, 4), Matrix4.createTranslation(0, -0.05, 0), "#ffffff", {});
 * const floor = renderer.createMesh(floorBuilder.readArrays());
 * const metal = new LitMaterial({ name: "metal", baseColorFactor: [0.9, 0.6, 0.3], metallicFactor: 1, roughnessFactor: 0.25 });
 * const stone = new LitMaterial({ name: "stone", baseColorFactor: [0.4, 0.42, 0.45], roughnessFactor: 0.9 });
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0.4, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 2, 0.1, 50));
 * renderer.drawMesh(sphere, Matrix4.createIdentity(), { material: metal });
 * renderer.drawMesh(floor, Matrix4.createIdentity(), { material: stone });
 * renderer.endFrame();
 */
/**
 * @example <caption>외부 텍스처로 머티리얼을 지어 모델에 입히기</caption>
 * import { LitMaterial, SkinnedModel } from "./build/vanilla.js";
 *
 * const canvas = document.createElement("canvas");
 * const webGL2RenderingContext = canvas.getContext("webgl2");
 * const description = LitMaterial.createDefaultDescription();
 * description.baseColorFactor = [1.0, 0.8, 0.6];
 * description.roughnessFactor = 0.7;
 * description.baseColorImage = await LitMaterial.loadImageDescription("assets/icons/icon.png", { isColorData: true, anisotropy: 4 });
 * const material = await LitMaterial.createFromDescription(webGL2RenderingContext, null, description);
 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
 * skinnedModel.setMaterial(0, material);
 * const textureBindings = material.getTextureBindings();
 * console.log(textureBindings.length);
 */
export class LitMaterial extends MaterialBase {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { ShaderProgram | null } */ #shaderProgram; // 참조 셰이더 프로그램. (값으로 지었거나 렌더러 없이 지었으면 null)
	/** @private @type { number[] } */ #baseColorFactor;
	/** @private @type { number } */ #metallicFactor;
	/** @private @type { number } */ #roughnessFactor;
	/** @private @type { number[] } */ #emissiveFactor;
	/** @private @type { boolean } */ #useGlossiness;
	/** @private @type { boolean } */ #useAlphaCutout;
	/** @private @type { WebGLTexture } */ #baseColorTexture;
	/** @private @type { WebGLTexture } */ #normalTexture;
	/** @private @type { WebGLTexture } */ #metallicRoughnessTexture;
	/** @private @type { WebGLTexture } */ #glossinessTexture;
	/** @private @type { WebGLTexture } */ #occlusionTexture;
	/** @private @type { WebGLTexture } */ #emissiveTexture;
	/** @private @type { WebGLTexture } */ #specularTexture;
	/** @private @type { WebGLTexture } */ #opacityTexture;
	/** @private @type { Map<string, [number, WebGLTexture]> } */ #extraTextureBindings;
	/** @private @type { number } */ #subsurfaceFactor;
	/** @private @type { Set<WebGLTexture> } */ #ownedTextureSet; // 이 머티리얼이 지은 기본 슬롯 텍스처. (destroy 가 지운다, createInstance 로 갈라진 사본과 set*Texture 로 준 것은 빌려 쓴다)
	/** @private @type { boolean } */ #isFallbackTextured; // 비운 슬롯에 1x1 텍스처를 묶을지. (값으로 지은 것만, 옛 생성자는 0.4.3 처럼 비운 채 묶는다)
	/** @private @type { number } */ #opacity; // 불투명도. (메시 꼴)
	/** @private @type { number } */ #normalScale; // 노멀 맵의 xy 배. (메시 꼴)
	/** @private @type { number } */ #shadowExtinction; // 그림자 꿰뚫음 계수. (1 / 월드 거리, 0 이면 끔)
	/** @private @type { boolean } */ #isBaseColorTextureLinear; // 바탕색 텍스처가 선형으로 읽히는지. (서술로 지은 것, 메시 꼴이 감마 색 공간에서 풀지 가른다)
	/** @private @type { boolean } */ #isEmissiveTextureLinear; // 빛남 텍스처가 선형으로 읽히는지.
	/** @private @type { boolean } */ #isBaseColorTextureEncoded; // 바탕색 텍스처가 sRGB 값을 그대로 담은 것인지. (GPU 가 풀지 않아 메시 꼴이 어느 색 공간에서나 푼다, markEncodedColorTextures)
	/** @private @type { boolean } */ #isEmissiveTextureEncoded; // 빛남 텍스처가 sRGB 값을 그대로 담은 것인지.
	/** @private @type { boolean } */ #isAlphaIgnored; // 메시 꼴이 바탕색 텍스처와 꼭짓점 색의 알파를 읽지 않는지. (서술의 alphaMode 가 OPAQUE)
	/** @private @type { number } */ #maskOpacity; // 메시 꼴의 불투명도에 더 곱하는 값. (서술의 alphaMode 가 MASK 일 때의 바탕색 알파, 비치는 것으로 만들지 않고 문턱하고만 견준다)
	/** @private @type { number } */ #textureByteCount; // 이 머티리얼이 지은 기본 슬롯 텍스처의 GPU 바이트 수. (밉맵 포함)
	/** @private @type { TextureQualityTracker } */ #textureQualityTracker; // 기본 슬롯 그림 텍스처의 품질(이방성, 해상도 한계) 다시 걸기. (createInstance 사본과 같이 쓴다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } [options] 재질 값. ({ name, baseColorFactor = [1, 1, 1] (선형), opacity = 1, metallicFactor = 0, roughnessFactor = 1, emissiveFactor = [0, 0, 0] (선형), normalScale = 1, shadowExtinction = 0,
	 *   baseColorTexture, normalTexture, metallicRoughnessTexture (G 거칠기, B 금속), occlusionTexture (R), emissiveTexture, cullMode = CullMode.back, uniformChunk, surfaceChunk, lightChunk, vertexChunk })
	 *   옛 생성자면 WebGL2RenderingContext 다. (유니폼을 넣을 셰이더 프로그램을 둘째로 받는다, 팩터는 모두 1, 면 버리기 off)
	 * @param { ShaderProgram | null } [shaderProgram] 옛 생성자의 참조 셰이더 프로그램. (머티리얼 템플릿)
	 */
	constructor(options = {}, shaderProgram = undefined) {
		const isContextGiven = shaderProgram !== undefined || (options !== null && typeof options.createTexture === "function");
		super(isContextGiven ? {} : options);

		this.initializeDefaults(isContextGiven ? CullMode.off : CullMode.back, true);
		this.#webGL2RenderingContext = isContextGiven ? options : null;
		this.#shaderProgram = isContextGiven && shaderProgram !== undefined ? shaderProgram : null;
		this.#extraTextureBindings = new System.Map();
		this.#subsurfaceFactor = 1;
		this.#baseColorFactor = [1, 1, 1];
		this.#metallicFactor = isContextGiven ? 1 : 0;
		this.#roughnessFactor = 1;
		this.#emissiveFactor = [0, 0, 0];
		this.#useGlossiness = false;
		this.#useAlphaCutout = false;
		this.#baseColorTexture = null;
		this.#normalTexture = null;
		this.#metallicRoughnessTexture = null;
		this.#glossinessTexture = null;
		this.#occlusionTexture = null;
		this.#emissiveTexture = null;
		this.#specularTexture = null;
		this.#opacityTexture = null;
		this.#ownedTextureSet = new System.Set();
		this.#isFallbackTextured = !isContextGiven;
		this.#opacity = 1;
		this.#normalScale = 1;
		this.#shadowExtinction = 0;
		this.#isBaseColorTextureLinear = false;
		this.#isEmissiveTextureLinear = false;
		this.#isBaseColorTextureEncoded = false;
		this.#isEmissiveTextureEncoded = false;
		this.#isAlphaIgnored = false;
		this.#maskOpacity = 1;
		this.#textureByteCount = 0;
		this.#textureQualityTracker = new TextureQualityTracker();
		if (!isContextGiven) {
			this.applyOptions(options);
		}
	}

	//==============================================================================
	// 값으로 짓는 생성자의 재질 값 넣기. (주지 않은 칸은 처음 값 그대로)
	//==============================================================================
	/**
	 * @param { object } options 재질 값. (생성자의 options)
	 * @private
	 */
	applyOptions(options) {
		if (options.baseColorFactor !== undefined) {
			this.setBaseColorFactor(options.baseColorFactor);
		}
		if (options.opacity !== undefined) {
			this.setOpacity(options.opacity);
		}
		if (options.metallicFactor !== undefined) {
			this.setMetallicFactor(options.metallicFactor);
		}
		if (options.roughnessFactor !== undefined) {
			this.setRoughnessFactor(options.roughnessFactor);
		}
		if (options.emissiveFactor !== undefined) {
			this.setEmissiveFactor(options.emissiveFactor);
		}
		if (options.normalScale !== undefined) {
			this.setNormalScale(options.normalScale);
		}
		if (options.shadowExtinction !== undefined) {
			this.setShadowExtinction(options.shadowExtinction);
		}
		if (options.baseColorTexture !== undefined) {
			this.setBaseColorTexture(options.baseColorTexture);
		}
		if (options.normalTexture !== undefined) {
			this.setNormalTexture(options.normalTexture);
		}
		if (options.metallicRoughnessTexture !== undefined) {
			this.setMetallicRoughnessTexture(options.metallicRoughnessTexture);
		}
		if (options.occlusionTexture !== undefined) {
			this.setOcclusionTexture(options.occlusionTexture);
		}
		if (options.emissiveTexture !== undefined) {
			this.setEmissiveTexture(options.emissiveTexture);
		}
		if (options.cullMode !== undefined) {
			this.setCullMode(options.cullMode);
		}
	}

	//==============================================================================
	// 기본 머티리얼 서술 생성. (정적, 흰색 무광 비금속)
	//==============================================================================
	/**
	 * @returns { object } 기본 서술. ({ baseColorFactor, metallicFactor, roughnessFactor, emissiveFactor } 와 이미지 칸 8 개, 흰색, 메탈릭 0, 러프니스 1, 이미지는 모두 null)
	 *   면과 알파 칸은 opacity 1 (바탕색의 알파), alphaMode null ("OPAQUE" 알파를 읽지 않음, "MASK" 문턱으로 버림, "BLEND" 비침, null 이면 opacity 가 1 보다 작을 때 비침), alphaCutoff 0.5 (MASK 의 문턱), isDoubleSided true 다. glTF 2.0 의 뜻이고 메시 꼴 그리기만 읽는다.
	 */
	static createDefaultDescription() {
		const description = {
			baseColorFactor: [1, 1, 1],
			metallicFactor: 0,
			roughnessFactor: 1,
			emissiveFactor: [0, 0, 0],
			baseColorImage: null,
			normalImage: null,
			metallicRoughnessImage: null,
			glossinessImage: null,
			occlusionImage: null,
			emissiveImage: null,
			specularImage: null,
			opacityImage: null,
			opacity: 1,
			alphaMode: null,
			alphaCutoff: 0.5,
			isDoubleSided: true,
		};
		return description;
	}

	//==============================================================================
	// 중립 머티리얼 서술로부터 생성. (정적, 이미지 바이트 → GL 텍스처)
	// - 중간에 이미지를 풀지 못하면 그때까지 지은 텍스처를 지우고 오류를 던진다.
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { ShaderProgram | null } shaderProgram 참조할 셰이더 프로그램. (null 이면 렌더러 없이 짓는다, 메시 꼴 그리기와 SkinnedModelRenderer 는 참조 셰이더를 읽지 않는다)
	 * @param { object } description 중립 머티리얼 서술. (createDefaultDescription 꼴, 이미지 칸이 null 이면 1x1 단색 텍스처)
	 * @returns { Promise<LitMaterial> } 텍스처까지 올린 머티리얼. (이미지를 풀지 못하면 거절된다)
	 */
	static async createFromDescription(webGL2RenderingContext, shaderProgram, description) {
		return await LitMaterial.applyDescription(new LitMaterial(webGL2RenderingContext, shaderProgram), description);
	}

	//==============================================================================
	// 갓 지은 머티리얼에 서술의 값과 텍스처 넣기. (정적, createFromDescription 과 상속한 재질의 createFromDescription 이 부른다)
	//==============================================================================
	/**
	 * @param { LitMaterial } material 옛 생성자로 갓 지은 머티리얼. (컨텍스트를 쥔 것)
	 * @param { object } description 중립 머티리얼 서술.
	 * @returns { Promise<LitMaterial> } 받은 머티리얼. (이미지를 풀지 못하면 지우고 거절된다)
	 * @private
	 */
	static async applyDescription(material, description) {
		material.#baseColorFactor = description.baseColorFactor.slice();
		material.#metallicFactor = description.metallicFactor;
		material.#roughnessFactor = description.roughnessFactor;
		material.#emissiveFactor = description.emissiveFactor.slice();
		material.#useGlossiness = description.glossinessImage !== null;
		material.#useAlphaCutout = description.opacityImage !== null;
		material.#applySurfaceDescription(description);
		try {
			material.#baseColorTexture = await material.#createOwnedTexture(description.baseColorImage, [255, 255, 255, 255]);
			material.#normalTexture = await material.#createOwnedTexture(description.normalImage, [128, 128, 255, 255]);
			material.#metallicRoughnessTexture = await material.#createOwnedTexture(description.metallicRoughnessImage, [255, 255, 255, 255]);
			material.#glossinessTexture = await material.#createOwnedTexture(description.glossinessImage, [255, 255, 255, 255]);
			material.#occlusionTexture = await material.#createOwnedTexture(description.occlusionImage, [255, 255, 255, 255]);
			material.#emissiveTexture = await material.#createOwnedTexture(description.emissiveImage, [255, 255, 255, 255]);
			material.#specularTexture = await material.#createOwnedTexture(description.specularImage, [255, 255, 255, 255]);
			material.#opacityTexture = await material.#createOwnedTexture(description.opacityImage, [255, 255, 255, 255]);
			material.#enableImageKeywords(description);
		}
		catch (error) {
			material.destroy();
			throw error;
		}
		return material;
	}

	//==============================================================================
	// 서술의 면과 알파 칸 걸기. (isDoubleSided, alphaMode, alphaCutoff, opacity, 없는 칸은 createDefaultDescription 의 처음 값, glTF 2.0 의 뜻)
	// - https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#alpha-coverage , #double-sided , #reference-material
	// - OPAQUE 는 알파를 읽지 않는다. MASK 는 알파(바탕색의 알파 x 텍스처의 알파 x 꼭짓점 색의 알파)가 문턱 이상이면 불투명, 아니면 버린다. 문턱 0 은 모두 남으니 OPAQUE 와 같고 1 을 넘으면 모두 버린다. BLEND 는 비치는 것이다.
	// - alphaMode 가 null 이면 엔진의 규칙이다. (불투명도가 1 보다 작으면 비치는 것)
	// - 모두 메시 꼴만 읽는 값이다. 스킨 모형 렌더러는 깊이 쓰기 끔과 그리기 차례도 읽으므로 그 둘은 걸지 않는다. (옛 화면 그대로)
	//==============================================================================
	#applySurfaceDescription(description) {
		const opacity = description.opacity !== undefined ? description.opacity : 1;
		const alphaCutoff = description.alphaCutoff !== undefined ? description.alphaCutoff : 0.5;
		this.setCullMode(description.isDoubleSided === false ? CullMode.back : CullMode.off);
		switch (description.alphaMode) {
			case "OPAQUE": {
				this.#isAlphaIgnored = true;
				break;
			}
			case "MASK": {
				if (alphaCutoff <= 0) {
					this.#isAlphaIgnored = true;
				}
				else {
					this.setAlphaCutoff(alphaCutoff);
					this.#maskOpacity = alphaCutoff > 1 ? 0 : opacity;
				}
				break;
			}
			case "BLEND": {
				this.setOpacity(opacity);
				this.setBlendMode("alpha");
				break;
			}
			default: {
				this.setOpacity(opacity);
				break;
			}
		}
	}

	//==============================================================================
	// 텍스처 생성. (이미지 서술 → GL 텍스처, 없으면 1x1 단색 대체)
	// - 이미지 서술: { bytes, mimeType, flipY } 또는 { source(캔버스/비트맵), flipY }
	// - isColorData: sRGB 로 저장된 색 텍스처, 하드웨어 디코드(SRGB8_ALPHA8)로 선형 공간 샘플링.
	// - anisotropy: 이방성 필터 단계. (확장 미지원 시 무시)
	// - 품질 항목 textureAnisotropy(텍스처마다, 끔, 강제)와 textureMipmapLimit(TEXTURE_BASE_LEVEL)을 올릴 때의 값으로 건다. 돌려준 텍스처는 부른 쪽 것이라 뒤에 품질이 바뀌어도 다시 걸지 않는다.
	//   (기본 슬롯 텍스처는 머티리얼이 들고 있어 apply 에서 다시 건다)
	// - 바이트가 KTX2(GPU 압축 텍스처)면 풀지 않고 압축 꼴 그대로 올린다. (밉맵은 파일에 든 단계만, isColorData 면 sRGB 압축 형식, 곧은 알파만)
	//   압축 꼴은 뒤집을 수 없어, flipY 는 아래 줄부터 든 파일(KTXorientation ru)에만 켤 수 있다. 노멀 맵은 BC5(빨강과 초록)도 된다.
	// - 그림을 다 푼 뒤에 텍스처를 짓는다. (풀지 못하면 텍스처를 남기지 않고, 기다리는 동안 다른 텍스처가 묶여도 이 텍스처에 올린다)
	//==============================================================================
	/**
	 * @param { object | null } imageDescription 이미지 서술. ({ bytes, mimeType, flipY, isColorData, anisotropy } 나 { source, flipY, isColorData, anisotropy }, null 이거나 비면 단색)
	 * @param { number[] } fallbackColor 이미지가 없을 때 쓸 1x1 색. ([r, g, b, a], 0 ~ 255)
	 * @returns { Promise<WebGLTexture> } 지은 GL 텍스처. (이미지면 밉맵과 반복 감싸기, 이미지를 풀지 못하면 거절된다)
	 */
	async createTexture(imageDescription, fallbackColor) {
		const textureCreation = await this.#createTextureWithByteCount(imageDescription, fallbackColor);
		return textureCreation.glTexture;
	}

	//==============================================================================
	// 기본 슬롯 텍스처 생성. (createTexture 와 같고, 지은 GPU 바이트를 이 머티리얼의 텍스처 바이트 수에 더한다)
	//==============================================================================
	async #createOwnedTexture(imageDescription, fallbackColor) {
		const textureCreation = await this.#createTextureWithByteCount(imageDescription, fallbackColor);
		this.#textureByteCount += textureCreation.byteCount;
		this.#ownedTextureSet.add(textureCreation.glTexture);
		if (textureCreation.levelCount > 1) {
			this.#textureQualityTracker.add(textureCreation.glTexture, textureCreation.requestedAnisotropy, textureCreation.levelCount, textureCreation.qualityChangeSerial);
		}
		return textureCreation.glTexture;
	}

	//==============================================================================
	// 그림을 준 기본 슬롯의 재질 키워드 켜기. (주지 않은 슬롯은 1x1 단색이라 메시 꼴 셰이더가 읽지 않게 끈 채 둔다)
	//==============================================================================
	#enableImageKeywords(description) {
		const isImageGiven = (imageDescription) => {
			return Boolean(imageDescription) && (Boolean(imageDescription.source) || Boolean(imageDescription.bytes) && imageDescription.bytes.length > 0);
		};
		const imageKeywordList = [
			["baseTexture", description.baseColorImage],
			["normalMap", description.normalImage],
			["metallicRoughnessTexture", description.metallicRoughnessImage],
			["glossinessTexture", description.glossinessImage],
			["occlusionTexture", description.occlusionImage],
			["emissiveTexture", description.emissiveImage],
			["specularTexture", description.specularImage],
			["opacityTexture", description.opacityImage],
		];
		for (const [keyword, imageDescription] of imageKeywordList) {
			if (isImageGiven(imageDescription)) {
				this.enableKeyword(keyword);
			}
		}
		this.#isBaseColorTextureLinear = true;
		this.#isEmissiveTextureLinear = true;
	}

	//==============================================================================
	// 색 텍스처가 sRGB 값을 그대로 담은 것이라고 표시하기. (SkinnedModel 이 모형 파일의 그림으로 지은 재질에 부른다)
	// - 스킨 모형 렌더러는 값 그대로 읽으니 화면이 그대로다. 메시 꼴 셰이더는 감마 색 공간에서는 원래 있는 풀기로, 선형 색 공간에서는 encodedColorTexture 갈래로 푼다.
	//==============================================================================
	/**
	 * @param { boolean } isBaseColorEncoded 바탕색 텍스처가 그런지.
	 * @param { boolean } isEmissiveEncoded 빛남 텍스처가 그런지.
	 * @private
	 */
	markEncodedColorTextures(isBaseColorEncoded, isEmissiveEncoded) {
		this.#isBaseColorTextureEncoded = isBaseColorEncoded;
		this.#isEmissiveTextureEncoded = isEmissiveEncoded;
		this.markChanged();
	}

	//==============================================================================
	// 메시 꼴이 선형 색 공간에서도 풀어야 할 색 텍스처가 있는지.
	//==============================================================================
	/**
	 * @override
	 * @returns { boolean } 있으면 true.
	 * @private
	 */
	hasMeshEncodedColorTexture() {
		return this.#isBaseColorTextureEncoded || this.#isEmissiveTextureEncoded;
	}

	//==============================================================================
	// 기본 슬롯 텍스처의 품질 다시 걸기. (이방성과 밉 한계, 품질 설정이 바뀌었을 때만, 메시 꼴 그리기 앞에 렌더러가 부른다)
	//==============================================================================
	/**
	 * @override
	 * @param { WebGL2RenderingContext } webGL2RenderingContext GL 컨텍스트.
	 * @private
	 */
	applyMeshTextureQuality(webGL2RenderingContext) {
		this.#textureQualityTracker.applyIfChanged(webGL2RenderingContext);
	}

	//==============================================================================
	// 텍스처 생성 본문. (GL 텍스처와 GPU 바이트 수, 단색은 1x1 4 바이트, 그림은 밉맵까지)
	//==============================================================================
	async #createTextureWithByteCount(imageDescription, fallbackColor) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const hasBytes = imageDescription && imageDescription.bytes && imageDescription.bytes.length > 0;
		const hasSource = imageDescription && imageDescription.source;
		if (!hasBytes && !hasSource) {
			const fallbackTexture = webGL2RenderingContext.createTexture();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, fallbackTexture);
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA8, 1, 1, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, new System.Uint8Array(fallbackColor));
			return { glTexture: fallbackTexture, byteCount: 4, levelCount: 1, requestedAnisotropy: 0, qualityChangeSerial: -1 };
		}
		if (!hasSource && CompressedTexture.isCompressedTextureBytes(imageDescription.bytes)) {
			return await this.#createCompressedTextureWithByteCount(imageDescription);
		}
		let imageSource = imageDescription.source;
		if (!hasSource) {
			const blobOptions = imageDescription.mimeType ? { type: imageDescription.mimeType } : {};
			imageSource = new System.Blob([imageDescription.bytes], blobOptions);
		}
		// 픽셀은 파일 그대로 받는다. (브라우저 기본값은 알파를 곱하고 색 프로필을 바꾼다. 셰이더는 곧은 알파를 기대하므로
		// 그대로 두면 알파 0 텍셀 색이 검어져 머리카락 / 수염 카드 가장자리가 어두워진다)
		const bitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
		if (imageDescription.flipY) {
			bitmapOptions.imageOrientation = "flipY";
		}
		const imageBitmap = await decodeStraightImage(imageSource, bitmapOptions);
		const glTexture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, glTexture);
		const internalFormat = imageDescription.isColorData ? webGL2RenderingContext.SRGB8_ALPHA8 : webGL2RenderingContext.RGBA8;
		runWithFileColors(webGL2RenderingContext, imageBitmap, () => webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, internalFormat, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, imageBitmap), System.Boolean(imageDescription.flipY));
		webGL2RenderingContext.generateMipmap(webGL2RenderingContext.TEXTURE_2D);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR_MIPMAP_LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.REPEAT);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.REPEAT);
		const requestedAnisotropy = imageDescription.anisotropy ? imageDescription.anisotropy : 0;
		const levelCount = readTextureLevelCount(imageBitmap.width, imageBitmap.height);
		const textureQuality = readTextureQuality();
		applyBoundTextureQuality(webGL2RenderingContext, requestedAnisotropy, levelCount, textureQuality.anisotropyQuality, textureQuality.mipmapLimit, false);
		return { glTexture: glTexture, byteCount: computeMipmapByteCount(imageBitmap.width, imageBitmap.height), levelCount: levelCount, requestedAnisotropy: requestedAnisotropy, qualityChangeSerial: textureQuality.changeSerial };
	}

	//==============================================================================
	// KTX2 바이트의 텍스처 생성. (압축 꼴 그대로, GPU 바이트 수는 압축된 크기)
	//==============================================================================
	async #createCompressedTextureWithByteCount(imageDescription) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const compressedTexture = await CompressedTexture.createFromBytes(imageDescription.bytes);
		compressedTexture.checkSurfaceAlpha();
		if (imageDescription.flipY && !compressedTexture.isBottomUp()) {
			throw new System.Error("Material: 압축 텍스처는 뒤집을 수 없다 (flipY 를 쓰려면 ktx create --convert-texcoord-origin bottom-left 로 아래 줄부터 든 파일을 만든다)");
		}
		const levelCount = compressedTexture.getLevelCount();
		const requestedAnisotropy = imageDescription.anisotropy ? imageDescription.anisotropy : 0;
		const textureQuality = readTextureQuality();
		const glTexture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, glTexture);
		try {
			compressedTexture.uploadToBoundTexture(webGL2RenderingContext, imageDescription.isColorData === true);
		}
		catch (error) {
			webGL2RenderingContext.deleteTexture(glTexture);
			throw error;
		}
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, levelCount > 1 ? webGL2RenderingContext.LINEAR_MIPMAP_LINEAR : webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.REPEAT);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.REPEAT);
		if (levelCount > 1) {
			applyBoundTextureQuality(webGL2RenderingContext, requestedAnisotropy, levelCount, textureQuality.anisotropyQuality, textureQuality.mipmapLimit, false);
		}
		return { glTexture: glTexture, byteCount: compressedTexture.getByteCount(), levelCount: levelCount, requestedAnisotropy: requestedAnisotropy, qualityChangeSerial: textureQuality.changeSerial };
	}

	//==============================================================================
	// URL 로부터 이미지 서술 로드. (정적, 외부 텍스처 파일을 중립 이미지 서술로)
	// - options: { flipY, isColorData, anisotropy }
	//==============================================================================
	/**
	 * @param { string } url 텍스처 파일 주소.
	 * @param { object | null } options { flipY = false, isColorData = false, anisotropy = 0 } (null 이면 모두 기본값)
	 * @returns { Promise<object> } 이미지 서술. (응답이 실패면 오류를 던진다)
	 */
	static async loadImageDescription(url, options = null) {
		const response = await System.fetch(url);
		if (!isResponseSuccess(response, url)) {
			throw new Error(`Material image load failed: ${url}`);
		}
		const arrayBuffer = await response.arrayBuffer();
		const contentType = response.headers.get("content-type");
		const imageDescription = LitMaterial.createImageDescription(new System.Uint8Array(arrayBuffer), contentType ? contentType : null, options);
		return imageDescription;
	}

	//==============================================================================
	// 바이트로부터 이미지 서술 만들기. (정적, loadImageDescription 의 fetch 뒤 부분, 번들이나 BlobAsset 으로 이미 받은 바이트)
	// - options: { flipY, isColorData, anisotropy }
	//==============================================================================
	/**
	 * @param { Uint8Array } bytes 이미지 파일 바이트. (브라우저가 푸는 꼴이나 KTX2)
	 * @param { string | null } mimeType 이미지 MIME 꼴. (null 이면 꼴 없이 Blob 을 짓는다)
	 * @param { object | null } options { flipY = false, isColorData = false, anisotropy = 0 } (null 이면 모두 기본값)
	 * @returns { object } 이미지 서술. ({ bytes, mimeType, flipY, isColorData, anisotropy })
	 * @example <caption>이미 받은 바이트로 이미지 서술 만들기</caption>
	 * import { LitMaterial } from "./build/vanilla.js";
	 *
	 * const response = await fetch("assets/icons/icon.png");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const bytes = new Uint8Array(arrayBuffer);
	 * const imageDescription = LitMaterial.createImageDescription(bytes, "image/png", { flipY: true, isColorData: true });
	 * console.log(imageDescription.mimeType, imageDescription.flipY, imageDescription.anisotropy);
	 */
	static createImageDescription(bytes, mimeType = null, options = null) {
		const imageDescription = {
			bytes: bytes,
			mimeType: mimeType,
			flipY: options ? options.flipY === true : false,
			isColorData: options ? options.isColorData === true : false,
			anisotropy: options && options.anisotropy ? options.anisotropy : 0,
		};
		return imageDescription;
	}

	//==============================================================================
	// 추가 텍스처 설정. (셰이더 템플릿 고유 슬롯, 기본 슬롯 밖의 유니폼 이름 / 텍스처 유닛)
	// - 유닛 1 은 섀도우 맵 전용, 0 / 2~8 은 기본 슬롯이므로 9 이상을 사용한다.
	//==============================================================================
	/**
	 * @param { string } uniformName 셰이더의 sampler2D 유니폼 이름.
	 * @param { number } textureUnit 텍스처 유닛 번호. (9 이상)
	 * @param { WebGLTexture } glTexture 묶을 GL 텍스처. (destroy 가 지우지 않는다)
	 * @example <caption>셰이더 고유 슬롯에 텍스처 더하기</caption>
	 * import { LitMaterial, HumanSkinRenderer, SKIN_TEXTURE_UNIT_DETAILHEIGHT } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const humanSkinRenderer = new HumanSkinRenderer(webGL2RenderingContext);
	 * const shaderProgram = humanSkinRenderer.getShaderProgram();
	 * const description = LitMaterial.createDefaultDescription();
	 * const material = await LitMaterial.createFromDescription(webGL2RenderingContext, shaderProgram, description);
	 * const heightImageDescription = await LitMaterial.loadImageDescription("assets/icons/icon.png");
	 * const heightTexture = await material.createTexture(heightImageDescription, [128, 128, 128, 255]);
	 * material.setTexture("detailHeightTexture", SKIN_TEXTURE_UNIT_DETAILHEIGHT, heightTexture);
	 * const textureBindings = material.getTextureBindings();
	 * console.log(textureBindings.length);
	 */
	setTexture(uniformName, textureUnit, glTexture) {
		this.#extraTextureBindings.set(uniformName, [textureUnit, glTexture]);
		this.markChanged();
	}

	//==============================================================================
	// 적용. (참조 셰이더에 유니폼 설정 + 텍스처 유닛 바인드)
	// - 셰이더를 주면 그 셰이더에 넣는다. (렌더러가 같은 원본으로 지은 그림자 거르기 변형을 쓸 때, SkinnedModelRenderer.getActiveShaderProgram)
	//==============================================================================
	/**
	 * @param { ShaderProgram } [shaderProgram] 유니폼을 넣을 셰이더 프로그램. (use 한 것, 기본은 참조 셰이더, 참조 셰이더가 없는데 주지 않으면 오류를 던진다)
	 */
	apply(shaderProgram = this.getShaderProgram()) {
		if (shaderProgram === null) {
			throw new Error("LitMaterial: no reference shader program (pass the program in use).");
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext !== null ? this.#webGL2RenderingContext : shaderProgram.getWebGL2RenderingContext();
		this.#textureQualityTracker.applyIfChanged(webGL2RenderingContext);
		const baseColorFactor = this.getBaseColorFactor();
		const baseColorFactorLocation = shaderProgram.getUniformLocation("baseColorFactor");
		webGL2RenderingContext.uniform3f(baseColorFactorLocation, baseColorFactor[0], baseColorFactor[1], baseColorFactor[2]);
		const metallicFactor = this.getMetallicFactor();
		const metallicFactorLocation = shaderProgram.getUniformLocation("metallicFactor");
		webGL2RenderingContext.uniform1f(metallicFactorLocation, metallicFactor);
		const roughnessFactor = this.getRoughnessFactor();
		const roughnessFactorLocation = shaderProgram.getUniformLocation("roughnessFactor");
		webGL2RenderingContext.uniform1f(roughnessFactorLocation, roughnessFactor);
		const emissiveFactor = this.getEmissiveFactor();
		const emissiveFactorLocation = shaderProgram.getUniformLocation("emissiveFactor");
		webGL2RenderingContext.uniform3f(emissiveFactorLocation, emissiveFactor[0], emissiveFactor[1], emissiveFactor[2]);
		const useGlossiness = this.getUseGlossiness();
		const useGlossinessLocation = shaderProgram.getUniformLocation("useGlossiness");
		webGL2RenderingContext.uniform1i(useGlossinessLocation, useGlossiness ? 1 : 0);
		const useAlphaCutout = this.getUseAlphaCutout();
		const useAlphaCutoutLocation = shaderProgram.getUniformLocation("useAlphaCutout");
		webGL2RenderingContext.uniform1i(useAlphaCutoutLocation, useAlphaCutout ? 1 : 0);
		const isNormalMapTwoChannelLocation = shaderProgram.getUniformLocation("isNormalMapTwoChannel");
		webGL2RenderingContext.uniform1i(isNormalMapTwoChannelLocation, isTwoChannelTexture(this.#normalTexture) ? 1 : 0);
		const subsurfaceFactor = this.getSubsurfaceFactor();
		const subsurfaceFactorLocation = shaderProgram.getUniformLocation("subsurfaceFactor");
		webGL2RenderingContext.uniform1f(subsurfaceFactorLocation, subsurfaceFactor);

		const textureBindings = this.getTextureBindings();
		for (const binding of textureBindings) {
			const uniformLocation = shaderProgram.getUniformLocation(binding[0]);
			const glTexture = binding[2] === null && this.#isFallbackTextured ? readFallbackTexture(webGL2RenderingContext, binding[0] === "normalTexture") : binding[2];
			webGL2RenderingContext.uniform1i(uniformLocation, binding[1]);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + binding[1]);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, glTexture);
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
	}

	//==============================================================================
	// 참조 셰이더 프로그램 반환. (머티리얼 템플릿의 셰이더)
	//==============================================================================
	/**
	 * @returns { ShaderProgram | null } 참조 셰이더 프로그램. (값으로 지었거나 렌더러 없이 지었으면 null)
	 */
	getShaderProgram() {
		return this.#shaderProgram;
	}

	//==============================================================================
	// 참조 셰이더 프로그램 붙이기. (없을 때만, 렌더러 없이 읽은 자산을 렌더러가 찾아 쓸 때 SkinnedModelAsset 이 부른다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram 붙일 셰이더 프로그램.
	 * @private
	 */
	adoptShaderProgram(shaderProgram) {
		if (this.#shaderProgram === null) {
			this.#shaderProgram = shaderProgram;
		}
	}

	//==============================================================================
	// 베이스 컬러 팩터 반환.
	//==============================================================================
	/**
	 * @returns { number[] } 베이스 컬러 팩터. ([r, g, b])
	 */
	getBaseColorFactor() {
		return this.#baseColorFactor;
	}

	//==============================================================================
	// 메탈릭 팩터 반환.
	//==============================================================================
	/**
	 * @returns { number } 메탈릭 팩터.
	 */
	getMetallicFactor() {
		return this.#metallicFactor;
	}

	//==============================================================================
	// 러프니스 팩터 반환.
	//==============================================================================
	/**
	 * @returns { number } 러프니스 팩터.
	 */
	getRoughnessFactor() {
		return this.#roughnessFactor;
	}

	//==============================================================================
	// 이미시브 팩터 반환.
	//==============================================================================
	/**
	 * @returns { number[] } 이미시브 팩터. ([r, g, b])
	 */
	getEmissiveFactor() {
		return this.#emissiveFactor;
	}

	//==============================================================================
	// 굽는 도구가 쓸 재질 값 읽기. (LightBakeScene 이 부른다, 이 재질의 인자 값, 텍스처는 파일 이름으로 따로 준다)
	// - 게임이 넓힌 재질은 이 함수를 덮어써 조각이 바꾸는 색과 빛남을 굽기에도 전한다. (유니티 셰이더의 Meta 패스 자리)
	//==============================================================================
	/**
	 * @returns { object } { baseColor 선형 [r, g, b], emissive 선형 [r, g, b], metallic, roughness, model ("lit" 은 금속과 거칠기로 튕길 몫을 셈하고, "lambert" 는 바탕색을 그대로 튕기고, "unlit" 은 튕기지 않고 빛남만 낸다) }
	 */
	readLightBakeMaterial() {
		return { baseColor: this.#baseColorFactor.slice(), emissive: this.#emissiveFactor.slice(), metallic: this.#metallicFactor, roughness: this.#roughnessFactor, model: "lit" };
	}

	//==============================================================================
	// 글로시니스 경로 사용 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 글로시니스 텍스처로 러프니스를 구하면 참.
	 */
	getUseGlossiness() {
		return this.#useGlossiness;
	}

	//==============================================================================
	// 베이스 컬러 팩터 설정. (선형 rgb 배율, 나눠 쓰는 머티리얼이면 그것을 쓰는 모든 모델이 바뀐다)
	//==============================================================================
	/**
	 * @param { number[] } baseColorFactor 베이스 컬러 배율. ([r, g, b], 선형, 앞 세 값을 베껴 둔다)
	 * @example <caption>머티리얼 사본만 붉게 물들이기</caption>
	 * import { LitMaterial, SkinnedModelRenderer } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * const shaderProgram = skinnedModelRenderer.getShaderProgram();
	 * const description = LitMaterial.createDefaultDescription();
	 * const sharedMaterial = await LitMaterial.createFromDescription(webGL2RenderingContext, shaderProgram, description);
	 * const instanceMaterial = sharedMaterial.createInstance();
	 * instanceMaterial.setBaseColorFactor([1, 0.4, 0.4]);
	 * console.log(sharedMaterial.getBaseColorFactor().join(", "), instanceMaterial.getBaseColorFactor().join(", "));
	 * instanceMaterial.destroy();
	 * sharedMaterial.destroy();
	 */
	setBaseColorFactor(baseColorFactor) {
		this.#baseColorFactor = [baseColorFactor[0], baseColorFactor[1], baseColorFactor[2]];
		this.markChanged();
	}

	//==============================================================================
	// 메탈릭 팩터 설정. (0 비금속 ~ 1 금속, metallicRoughnessTexture 의 B 에 곱한다)
	//==============================================================================
	/**
	 * @param { number } metallicFactor 메탈릭 배율.
	 */
	setMetallicFactor(metallicFactor) {
		this.#metallicFactor = metallicFactor;
		this.markChanged();
	}

	//==============================================================================
	// 러프니스 팩터 설정. (0 매끈함 ~ 1 거침, metallicRoughnessTexture 의 G 에 곱한다, 셰이더가 0.045 아래로 내리지 않는다)
	//==============================================================================
	/**
	 * @param { number } roughnessFactor 러프니스 배율.
	 */
	setRoughnessFactor(roughnessFactor) {
		this.#roughnessFactor = roughnessFactor;
		this.markChanged();
	}

	//==============================================================================
	// 이미시브 팩터 설정. (선형 rgb 배율, emissiveTexture 에 곱한다, HDR 이면 1 을 넘어도 된다)
	//==============================================================================
	/**
	 * @param { number[] } emissiveFactor 이미시브 배율. ([r, g, b], 선형)
	 */
	setEmissiveFactor(emissiveFactor) {
		this.#emissiveFactor = [emissiveFactor[0], emissiveFactor[1], emissiveFactor[2]];
		this.markChanged();
	}

	//==============================================================================
	// 불투명도 설정. (0 ~ 1, 바탕색 텍스처의 알파와 그리기 꼴의 alpha 에 곱한다, 1 보다 작으면 비치는 것으로 그린다)
	// - 메시 꼴 그리기가 읽는다. 스킨 모형 렌더러는 불투명으로 그린다.
	//==============================================================================
	/**
	 * @param { number } opacity 불투명도.
	 */
	setOpacity(opacity) {
		this.#opacity = System.Number.isFinite(opacity) ? System.Math.max(0, System.Math.min(1, opacity)) : 1;
		this.markChanged();
	}

	//==============================================================================
	// 불투명도 반환.
	//==============================================================================
	/**
	 * @returns { number } 불투명도. (0 ~ 1, 처음 1)
	 */
	getOpacity() {
		return this.#opacity;
	}

	//==============================================================================
	// 노멀 맵의 세기 설정. (노멀 맵 노멀의 xy 배, glTF normalTexture.scale 과 같은 뜻, 메시 꼴 그리기가 읽는다)
	//==============================================================================
	/**
	 * @param { number } normalScale 노멀 맵의 xy 배. (처음 1)
	 */
	setNormalScale(normalScale) {
		this.#normalScale = normalScale;
		this.markChanged();
	}

	//==============================================================================
	// 노멀 맵의 세기 반환.
	//==============================================================================
	/**
	 * @returns { number } 노멀 맵의 xy 배.
	 */
	getNormalScale() {
		return this.#normalScale;
	}

	//==============================================================================
	// 그림자 꿰뚫음 설정. (해 그림자가 가린 것의 두께에 따라 옅어진다, 받는 몫은 exp(-계수 x 두께), 귀나 손가락처럼 얇은 곳의 그림자가 부드럽게 비친다)
	// - 메시 꼴과 스킨 모형 렌더러(SkinnedModelRenderer, HumanSkinRenderer)가 모두 읽는다. 메시 꼴은 그리기 꼴의 shadowExtinction 이 0 보다 크면 그 값이 먼저다. 툰의 그리기 꼴 shadowExtinction 과 같은 셈이다.
	// - 해 그림자의 거르기 셋과 캐릭터 칸에 걸리고, 점광과 스포트라이트 그림자에는 걸지 않는다. 품질 항목 shadowPenetration 이 거짓이면 값을 줘도 보통 그림자다.
	// - 언리얼은 툰 프로필(shadow_extinction_coefficient), 유니티 HDRP 는 확산 프로필(Transmission)처럼 재질이 드는 값이라 재질에 둔다.
	//==============================================================================
	/**
	 * @param { number } shadowExtinction 꿰뚫음 계수. (1 / 월드 거리, 0 이면 끔, 처음 0, 음수와 수가 아닌 값은 0)
	 * @example <caption>얇은 곳이 비치는 피부 재질</caption>
	 * import { LitMaterial } from "./vanilla.js";
	 * const material = new LitMaterial({ name: "ear", baseColorFactor: [0.9, 0.65, 0.55] });
	 * material.setShadowExtinction(40);
	 * if (material.getShadowExtinction() !== 40) {
	 * 	throw new Error("shadow extinction " + material.getShadowExtinction());
	 * }
	 */
	setShadowExtinction(shadowExtinction) {
		const safeShadowExtinction = typeof shadowExtinction === "number" && System.Number.isFinite(shadowExtinction) ? System.Math.max(0, shadowExtinction) : 0;
		if (safeShadowExtinction === this.#shadowExtinction) {
			return;
		}
		this.#shadowExtinction = safeShadowExtinction;
		this.markChanged();
	}

	//==============================================================================
	// 그림자 꿰뚫음 반환.
	//==============================================================================
	/**
	 * @returns { number } 꿰뚫음 계수. (1 / 월드 거리, 0 이면 끔)
	 */
	getShadowExtinction() {
		return this.#shadowExtinction;
	}

	//==============================================================================
	// 메시 꼴 그리기의 그림자 꿰뚫음 계수.
	//==============================================================================
	/**
	 * @override
	 * @returns { number } 계수.
	 * @private
	 */
	readMeshShadowExtinction() {
		return this.#shadowExtinction;
	}

	//==============================================================================
	// 바탕색 텍스처 설정. (null 이면 뺀다, 넣은 텍스처는 넣은 쪽 것이라 destroy 가 지우지 않는다)
	// - 메시 꼴은 렌더러의 createTexture(..., { isColorData: true }) 로 지은 텍스처를 받는다. (색 공간이 감마면 셰이더가, 선형이면 GPU 가 선형으로 푼다)
	// - 스킨 모형 렌더러는 읽은 값을 그대로 선형으로 본다. (createFromDescription 이 지은 텍스처처럼 SRGB8_ALPHA8 로 올린 것을 준다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } baseColorTexture 바탕색 텍스처. (알파는 불투명도)
	 * @example <caption>체크 무늬를 입힌 재질</caption>
	 * import { LitMaterial, ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const texture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([255, 255, 255, 255, 90, 90, 90, 255, 90, 90, 90, 255, 255, 255, 255, 255]) }, { isColorData: true, isMipmapped: false });
	 * const material = new LitMaterial({ roughnessFactor: 0.8 });
	 * material.setBaseColorTexture(texture);
	 * if (!material.isKeywordEnabled("baseTexture")) {
	 * 	throw new Error("base texture keyword is off");
	 * }
	 */
	setBaseColorTexture(baseColorTexture) {
		this.#baseColorTexture = baseColorTexture;
		this.#isBaseColorTextureLinear = false;
		this.#isBaseColorTextureEncoded = false;
		this.applyTextureKeyword("baseTexture", baseColorTexture);
	}

	//==============================================================================
	// 노멀 맵 설정. (null 이면 뺀다, 접선 공간, 두 채널 BC5 압축 텍스처도 받는다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } normalTexture 노멀 맵.
	 */
	setNormalTexture(normalTexture) {
		this.#normalTexture = normalTexture;
		this.applyTextureKeyword("normalMap", normalTexture);
	}

	//==============================================================================
	// 메탈릭 러프니스 텍스처 설정. (null 이면 뺀다, glTF 꼴: G 거칠기, B 금속, 팩터에 곱한다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } metallicRoughnessTexture 메탈릭 러프니스 텍스처.
	 */
	setMetallicRoughnessTexture(metallicRoughnessTexture) {
		this.#metallicRoughnessTexture = metallicRoughnessTexture;
		this.applyTextureKeyword("metallicRoughnessTexture", metallicRoughnessTexture);
	}

	//==============================================================================
	// 가림(모서리 어둠) 텍스처 설정. (null 이면 뺀다, R 을 간접광에 곱한다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } occlusionTexture 가림 텍스처.
	 */
	setOcclusionTexture(occlusionTexture) {
		this.#occlusionTexture = occlusionTexture;
		this.applyTextureKeyword("occlusionTexture", occlusionTexture);
	}

	//==============================================================================
	// 빛남 텍스처 설정. (null 이면 뺀다, emissiveFactor 를 곱한다, 색 공간은 setBaseColorTexture 와 같다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } emissiveTexture 빛남 텍스처.
	 */
	setEmissiveTexture(emissiveTexture) {
		this.#emissiveTexture = emissiveTexture;
		this.#isEmissiveTextureLinear = false;
		this.#isEmissiveTextureEncoded = false;
		this.applyTextureKeyword("emissiveTexture", emissiveTexture);
	}

	//==============================================================================
	// 스펙큘러 텍스처 설정. (null 이면 뺀다, 비금속의 정면 반사율에 rgb 를 곱한다, 피부는 R 이 매끈한 정도다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } specularTexture 스펙큘러 텍스처. (색이 아닌 값으로 올린 것)
	 */
	setSpecularTexture(specularTexture) {
		this.#specularTexture = specularTexture;
		this.applyTextureKeyword("specularTexture", specularTexture);
	}

	//==============================================================================
	// 오파시티 맵 설정. (null 이면 뺀다, R 이 불투명도다, 피부 재질은 A 를 읽는다, 주면 알파 컷아웃도 켠다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } opacityTexture 오파시티 맵.
	 */
	setOpacityTexture(opacityTexture) {
		this.#opacityTexture = opacityTexture;
		this.#useAlphaCutout = opacityTexture !== null;
		this.applyTextureKeyword("opacityTexture", opacityTexture);
	}

	//==============================================================================
	// 텍스처를 준 슬롯의 재질 키워드 켜고 끄기. (바뀜 차례 번호도 올린다)
	//==============================================================================
	/**
	 * @param { string } keyword 재질 키워드.
	 * @param { WebGLTexture | null } glTexture 슬롯에 넣은 텍스처.
	 * @private
	 */
	applyTextureKeyword(keyword, glTexture) {
		if (glTexture !== null) {
			this.enableKeyword(keyword);
		}
		else {
			this.disableKeyword(keyword);
		}
		this.markChanged();
	}

	//==============================================================================
	// 메시 꼴로 그리는 셰이더 반환. (ShaderLibrary 의 "vanilla/litMesh", ToonRenderer 를 불러오면 등록된다)
	//==============================================================================
	/**
	 * @returns { Shader | null } 셰이더. (등록 전이면 null)
	 */
	getShader() {
		return ShaderLibrary.find("vanilla/litMesh");
	}

	//==============================================================================
	// 메시 꼴 그리기의 재질 블록에 곱할 불투명도. (서술의 alphaMode 가 MASK 면 바탕색의 알파까지)
	//==============================================================================
	/**
	 * @override
	 * @returns { number } 불투명도.
	 * @private
	 */
	readMeshOpacity() {
		return this.#opacity * this.#maskOpacity;
	}

	//==============================================================================
	// 메시 꼴 그리기가 바탕색 텍스처와 꼭짓점 색의 알파를 읽지 않는지. (서술의 alphaMode 가 OPAQUE)
	// - 게임이 섞는 방식이나 알파 문턱을 정하면 그 알파를 읽는다. (렌더러의 readMeshDrawKeywordMask)
	//==============================================================================
	/**
	 * @override
	 * @returns { boolean } 읽지 않으면 true.
	 * @private
	 */
	isMeshAlphaIgnored() {
		return this.#isAlphaIgnored;
	}

	//==============================================================================
	// 메시 꼴 그리기의 알파 시험 문턱. (정한 문턱, 정하지 않았고 오파시티 맵이 있으면 0.5)
	//==============================================================================
	/**
	 * @returns { number } 알파 시험 문턱. (0 이면 끔)
	 * @private
	 */
	readMeshAlphaCutoff() {
		const alphaCutoff = this.getAlphaCutoff();
		return alphaCutoff === 0 && this.#useAlphaCutout ? ALPHA_CUTOUT_CUTOFF : alphaCutoff;
	}

	//==============================================================================
	// 메시 꼴 그리기가 묶을 텍스처 목록. (유니폼 이름과 텍스처, 키워드를 켠 슬롯과 setTexture 로 넣은 추가 텍스처)
	//==============================================================================
	/**
	 * @returns { Array<Array<any>> } [유니폼 이름, 텍스처] 의 목록.
	 * @private
	 */
	readMeshTextureList() {
		const slotList = [
			["baseTexture", "baseColorTexture", this.#baseColorTexture],
			["normalMap", "normalMapTexture", this.#normalTexture],
			["metallicRoughnessTexture", "metallicRoughnessTexture", this.#metallicRoughnessTexture],
			["glossinessTexture", "glossinessTexture", this.#glossinessTexture],
			["occlusionTexture", "occlusionTexture", this.#occlusionTexture],
			["emissiveTexture", "emissiveTexture", this.#emissiveTexture],
			["specularTexture", "specularTexture", this.#specularTexture],
			["opacityTexture", "opacityTexture", this.#opacityTexture],
		];
		const textureList = [];
		for (const [keyword, uniformName, glTexture] of slotList) {
			if (this.isKeywordEnabled(keyword)) {
				textureList.push([uniformName, glTexture]);
			}
		}
		for (const [uniformName, binding] of this.#extraTextureBindings) {
			textureList.push([uniformName, binding[1]]);
		}
		return textureList;
	}

	//==============================================================================
	// 메시 꼴 재질 블록의 재질 칸 쓰기. (meshshaders.js 의 MeshDrawMaterial, 바탕색, 빛남, 금속, 거칠기, 노멀 맵 세기, 텍스처 풀기)
	//==============================================================================
	/**
	 * @param { Float32Array } values 재질 블록 값. (그리기 꼴이 정하는 칸은 렌더러가 쓴다)
	 * @private
	 */
	writeMeshMaterialBlock(values) {
		values.set(this.#baseColorFactor, 12);
		values[15] = this.#normalScale;
		values.set(this.#emissiveFactor, 16);
		values[19] = isTwoChannelTexture(this.#normalTexture) ? 1 : 0;
		values[20] = this.#metallicFactor;
		values[21] = this.#roughnessFactor;
		// 텍스처 풀기. (0 선형으로 읽힘, 1 감마 색 공간에서만 셰이더가 품, 2 어느 색 공간에서나 셰이더가 품)
		values[22] = this.#isBaseColorTextureEncoded ? 2 : (this.#isBaseColorTextureLinear ? 0 : 1);
		values[23] = this.#isEmissiveTextureEncoded ? 2 : (this.#isEmissiveTextureLinear ? 0 : 1);
	}

	//==============================================================================
	// 머티리얼 사본 만들기. (유니티의 material 과 sharedMaterial 처럼 값만 갈라지고 텍스처는 원본 것을 빌려 쓴다)
	// - 팩터, 플래그, 기본 슬롯 텍스처, setTexture 로 넣은 추가 텍스처를 그대로 베낀다. GPU 텍스처는 새로 올리지 않는다.
	// - 사본의 destroy 는 빌린 텍스처를 지우지 않는다. 원본(텍스처를 지은 머티리얼)을 지우기 전에 사본을 다 쓴다.
	//==============================================================================
	/**
	 * @returns { LitMaterial } 같은 셰이더와 텍스처를 쓰고 값은 따로 바꿀 수 있는 사본. (텍스처 바이트 수는 0)
	 */
	createInstance() {
		const material = new LitMaterial(this.#webGL2RenderingContext, this.#shaderProgram);
		material.copyLitMaterialFrom(this);
		return material;
	}

	//==============================================================================
	// 다른 Lit 머티리얼의 값과 텍스처 베끼기. (createInstance 와 상속한 재질의 사본 만들기가 부른다, 텍스처는 빌려 쓴다)
	//==============================================================================
	/**
	 * @param { LitMaterial } source 베낄 머티리얼.
	 * @private
	 */
	copyLitMaterialFrom(source) {
		this.copyMaterialBaseFrom(source);
		this.#webGL2RenderingContext = source.#webGL2RenderingContext;
		this.#shaderProgram = source.#shaderProgram;
		this.#baseColorFactor = source.#baseColorFactor.slice();
		this.#metallicFactor = source.#metallicFactor;
		this.#roughnessFactor = source.#roughnessFactor;
		this.#emissiveFactor = source.#emissiveFactor.slice();
		this.#useGlossiness = source.#useGlossiness;
		this.#useAlphaCutout = source.#useAlphaCutout;
		this.#subsurfaceFactor = source.#subsurfaceFactor;
		this.#baseColorTexture = source.#baseColorTexture;
		this.#normalTexture = source.#normalTexture;
		this.#metallicRoughnessTexture = source.#metallicRoughnessTexture;
		this.#glossinessTexture = source.#glossinessTexture;
		this.#occlusionTexture = source.#occlusionTexture;
		this.#emissiveTexture = source.#emissiveTexture;
		this.#specularTexture = source.#specularTexture;
		this.#opacityTexture = source.#opacityTexture;
		this.#extraTextureBindings = new System.Map(source.#extraTextureBindings);
		this.#isFallbackTextured = source.#isFallbackTextured;
		this.#opacity = source.#opacity;
		this.#normalScale = source.#normalScale;
		this.#shadowExtinction = source.#shadowExtinction;
		this.#isBaseColorTextureLinear = source.#isBaseColorTextureLinear;
		this.#isEmissiveTextureLinear = source.#isEmissiveTextureLinear;
		this.#isBaseColorTextureEncoded = source.#isBaseColorTextureEncoded;
		this.#isEmissiveTextureEncoded = source.#isEmissiveTextureEncoded;
		this.#isAlphaIgnored = source.#isAlphaIgnored;
		this.#maskOpacity = source.#maskOpacity;
		this.#textureByteCount = 0;
		this.#textureQualityTracker = source.#textureQualityTracker;
	}

	//==============================================================================
	// 텍스처 바이트 수 반환. (이 머티리얼이 지은 기본 슬롯 텍스처의 GPU 바이트, 밉맵 포함, 사본은 0)
	//==============================================================================
	/**
	 * @returns { number } GPU 텍스처 바이트 수. (RGBA8 로 셈, 단색 1x1 은 4)
	 */
	getTextureByteCount() {
		return this.#textureByteCount;
	}

	//==============================================================================
	// 서브서피스 팩터 설정. (피부 셰이더의 화면 공간 산란 마스크 배율, 눈 / 치아처럼 산란하지 않는 부위는 0)
	//==============================================================================
	/**
	 * @param { number } subsurfaceFactor 산란 마스크 배율. (기본 1, 산란하지 않는 부위는 0)
	 */
	setSubsurfaceFactor(subsurfaceFactor) {
		this.#subsurfaceFactor = subsurfaceFactor;
		this.markChanged();
	}

	//==============================================================================
	// 서브서피스 팩터 반환.
	//==============================================================================
	/**
	 * @returns { number } 산란 마스크 배율.
	 */
	getSubsurfaceFactor() {
		return this.#subsurfaceFactor;
	}

	//==============================================================================
	// 알파 컷아웃 사용 여부 설정. (오파시티 텍스처를 나중에 붙인 머티리얼용)
	//==============================================================================
	/**
	 * @param { boolean } useAlphaCutout 참이면 알파 컷아웃을 쓴다.
	 */
	setUseAlphaCutout(useAlphaCutout) {
		this.#useAlphaCutout = useAlphaCutout;
		this.markChanged();
	}

	//==============================================================================
	// 알파 컷아웃 사용 여부 반환. (오파시티 맵 보유 시, 머리카락/속눈썹 등)
	//==============================================================================
	/**
	 * @returns { boolean } 알파 컷아웃을 쓰면 참.
	 */
	getUseAlphaCutout() {
		return this.#useAlphaCutout;
	}

	//==============================================================================
	// 텍스처 바인딩 목록 반환. (유니폼 이름 / 텍스처 유닛 / GL 텍스처)
	//==============================================================================
	/**
	 * @returns { Array<[string, number, WebGLTexture]> } [유니폼 이름, 텍스처 유닛, GL 텍스처] 목록. (기본 슬롯 8 개 뒤에 setTexture 로 넣은 것)
	 */
	getTextureBindings() {
		const textureBindings = [
			["baseColorTexture", TEXTURE_UNIT_BASECOLOR, this.#baseColorTexture],
			["normalTexture", TEXTURE_UNIT_NORMAL, this.#normalTexture],
			["metallicRoughnessTexture", TEXTURE_UNIT_METALLICROUGHNESS, this.#metallicRoughnessTexture],
			["glossinessTexture", TEXTURE_UNIT_GLOSSINESS, this.#glossinessTexture],
			["occlusionTexture", TEXTURE_UNIT_OCCLUSION, this.#occlusionTexture],
			["emissiveTexture", TEXTURE_UNIT_EMISSIVE, this.#emissiveTexture],
			["specularTexture", TEXTURE_UNIT_SPECULAR, this.#specularTexture],
			["opacityTexture", TEXTURE_UNIT_OPACITY, this.#opacityTexture],
		];
		for (const [uniformName, binding] of this.#extraTextureBindings) {
			textureBindings.push([uniformName, binding[0], binding[1]]);
		}
		return textureBindings;
	}

	//==============================================================================
	// 렌더링 컨텍스트 반환.
	//==============================================================================
	/**
	 * @returns { WebGL2RenderingContext | null } 렌더링 컨텍스트. (값으로 지은 머티리얼은 null)
	 */
	getWebGL2RenderingContext() {
		return this.#webGL2RenderingContext;
	}

	//==============================================================================
	// 파괴. (기본 슬롯 텍스처를 지운다, setTexture 로 넣은 추가 텍스처는 넣은 쪽 것이라 남긴다)
	// - createInstance 로 만든 사본은 빌린 텍스처를 지우지 않고 슬롯만 비운다.
	//==============================================================================
	destroy() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (this.#ownedTextureSet.size > 0) {
			for (const glTexture of this.#ownedTextureSet) {
				webGL2RenderingContext.deleteTexture(glTexture);
			}
			this.#ownedTextureSet.clear();
			this.#textureQualityTracker.clear();
		}
		this.#textureByteCount = 0;
		this.#baseColorTexture = null;
		this.#normalTexture = null;
		this.#metallicRoughnessTexture = null;
		this.#glossinessTexture = null;
		this.#occlusionTexture = null;
		this.#emissiveTexture = null;
		this.#specularTexture = null;
		this.#opacityTexture = null;
	}
}
