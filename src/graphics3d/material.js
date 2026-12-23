//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { CompressedTexture, isTwoChannelTexture } from "../core/graphic/compressedtexture.js";
import { CullMode, MaterialBase } from "./materialbase.js";
import { isResponseSuccess } from "../resource/responsecheck.js";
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
// 머티리얼. (셰이더 템플릿 참조 + metallic-roughness PBR 파라미터/텍스처, 포맷 중립)
// - 셰이더(템플릿)를 참조하는 인스턴스로, 모델은 머티리얼 인스턴스를 적용만 한다.
// - 임포터가 만든 중립 머티리얼 서술(팩터 + 이미지 바이트)로부터 GL 텍스처를 생성한다.
// - FBX 의 스펙큘러/글로스 맵은 glossiness 경로로 러프니스를 근사한다.
// - 재질 상태(그리기 차례, 섞기, 면 버리기, 깊이, 알파 시험 문턱, 키워드, 그림자, 간접광, 안개)는 MaterialBase 에서 받는다. 면 버리기 처음 값은 off 다. (스킨 모델 렌더러가 양면을 그린다) 이 판에서는 렌더러가 아직 읽지 않는다.
//==============================================================================
/**
 * @example <caption>외부 텍스처로 머티리얼을 지어 모델에 입히기</caption>
 * import { Material, SkinnedModel, SkinnedModelRenderer } from "./build/vanilla.js";
 *
 * const canvas = document.createElement("canvas");
 * const webGL2RenderingContext = canvas.getContext("webgl2");
 * const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
 * const shaderProgram = skinnedModelRenderer.getShaderProgram();
 * const description = Material.createDefaultDescription();
 * description.baseColorFactor = [1.0, 0.8, 0.6];
 * description.roughnessFactor = 0.7;
 * description.baseColorImage = await Material.loadImageDescription("assets/icons/icon.png", { isColorData: true, anisotropy: 4 });
 * const material = await Material.createFromDescription(webGL2RenderingContext, shaderProgram, description);
 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", skinnedModelRenderer);
 * skinnedModel.setMaterial(0, material);
 * const textureBindings = material.getTextureBindings();
 * console.log(textureBindings.length);
 */
export class Material extends MaterialBase {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { ShaderProgram } */ #shaderProgram;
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
	/** @private @type { boolean } */ #ownsTextures; // 기본 슬롯 텍스처를 이 머티리얼이 지었는지. (createInstance 로 갈라진 사본은 원본 것을 빌려 쓴다)
	/** @private @type { number } */ #textureByteCount; // 이 머티리얼이 지은 기본 슬롯 텍스처의 GPU 바이트 수. (밉맵 포함)
	/** @private @type { TextureQualityTracker } */ #textureQualityTracker; // 기본 슬롯 그림 텍스처의 품질(이방성, 해상도 한계) 다시 걸기. (createInstance 사본과 같이 쓴다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { ShaderProgram } shaderProgram 유니폼을 넣을 셰이더 프로그램. (머티리얼 템플릿)
	 */
	constructor(webGL2RenderingContext, shaderProgram) {
		super();

		this.initializeDefaults(CullMode.off, true);
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#shaderProgram = shaderProgram;
		this.#extraTextureBindings = new System.Map();
		this.#subsurfaceFactor = 1;
		this.#baseColorFactor = [1, 1, 1];
		this.#metallicFactor = 1;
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
		this.#ownsTextures = true;
		this.#textureByteCount = 0;
		this.#textureQualityTracker = new TextureQualityTracker();
	}

	//==============================================================================
	// 기본 머티리얼 서술 생성. (정적, 흰색 무광 비금속)
	//==============================================================================
	/**
	 * @returns { object } 기본 서술. ({ baseColorFactor, metallicFactor, roughnessFactor, emissiveFactor } 와 이미지 칸 8 개, 흰색, 메탈릭 0, 러프니스 1, 이미지는 모두 null)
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
		};
		return description;
	}

	//==============================================================================
	// 중립 머티리얼 서술로부터 생성. (정적, 이미지 바이트 → GL 텍스처)
	// - 중간에 이미지를 풀지 못하면 그때까지 지은 텍스처를 지우고 오류를 던진다.
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { ShaderProgram } shaderProgram 참조할 셰이더 프로그램.
	 * @param { object } description 중립 머티리얼 서술. (createDefaultDescription 꼴, 이미지 칸이 null 이면 1x1 단색 텍스처)
	 * @returns { Promise<Material> } 텍스처까지 올린 머티리얼. (이미지를 풀지 못하면 거절된다)
	 */
	static async createFromDescription(webGL2RenderingContext, shaderProgram, description) {
		const material = new Material(webGL2RenderingContext, shaderProgram);
		material.#baseColorFactor = description.baseColorFactor.slice();
		material.#metallicFactor = description.metallicFactor;
		material.#roughnessFactor = description.roughnessFactor;
		material.#emissiveFactor = description.emissiveFactor.slice();
		material.#useGlossiness = description.glossinessImage !== null;
		material.#useAlphaCutout = description.opacityImage !== null;
		try {
			material.#baseColorTexture = await material.#createOwnedTexture(description.baseColorImage, [255, 255, 255, 255]);
			material.#normalTexture = await material.#createOwnedTexture(description.normalImage, [128, 128, 255, 255]);
			material.#metallicRoughnessTexture = await material.#createOwnedTexture(description.metallicRoughnessImage, [255, 255, 255, 255]);
			material.#glossinessTexture = await material.#createOwnedTexture(description.glossinessImage, [255, 255, 255, 255]);
			material.#occlusionTexture = await material.#createOwnedTexture(description.occlusionImage, [255, 255, 255, 255]);
			material.#emissiveTexture = await material.#createOwnedTexture(description.emissiveImage, [255, 255, 255, 255]);
			material.#specularTexture = await material.#createOwnedTexture(description.specularImage, [255, 255, 255, 255]);
			material.#opacityTexture = await material.#createOwnedTexture(description.opacityImage, [255, 255, 255, 255]);
		}
		catch (error) {
			material.destroy();
			throw error;
		}
		return material;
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
		if (textureCreation.levelCount > 1) {
			this.#textureQualityTracker.add(textureCreation.glTexture, textureCreation.requestedAnisotropy, textureCreation.levelCount, textureCreation.qualityChangeSerial);
		}
		return textureCreation.glTexture;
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
		const imageBitmap = await System.createImageBitmap(imageSource, bitmapOptions);
		const glTexture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, glTexture);
		const internalFormat = imageDescription.isColorData ? webGL2RenderingContext.SRGB8_ALPHA8 : webGL2RenderingContext.RGBA8;
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, internalFormat, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, imageBitmap);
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
		const imageDescription = Material.createImageDescription(new System.Uint8Array(arrayBuffer), contentType ? contentType : null, options);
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
	 * import { Material } from "./build/vanilla.js";
	 *
	 * const response = await fetch("assets/icons/icon.png");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const bytes = new Uint8Array(arrayBuffer);
	 * const imageDescription = Material.createImageDescription(bytes, "image/png", { flipY: true, isColorData: true });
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
	 * import { Material, HumanSkinRenderer, SKIN_TEXTURE_UNIT_DETAILHEIGHT } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const humanSkinRenderer = new HumanSkinRenderer(webGL2RenderingContext);
	 * const shaderProgram = humanSkinRenderer.getShaderProgram();
	 * const description = Material.createDefaultDescription();
	 * const material = await Material.createFromDescription(webGL2RenderingContext, shaderProgram, description);
	 * const heightImageDescription = await Material.loadImageDescription("assets/icons/icon.png");
	 * const heightTexture = await material.createTexture(heightImageDescription, [128, 128, 128, 255]);
	 * material.setTexture("detailHeightTexture", SKIN_TEXTURE_UNIT_DETAILHEIGHT, heightTexture);
	 * const textureBindings = material.getTextureBindings();
	 * console.log(textureBindings.length);
	 */
	setTexture(uniformName, textureUnit, glTexture) {
		this.#extraTextureBindings.set(uniformName, [textureUnit, glTexture]);
	}

	//==============================================================================
	// 적용. (참조 셰이더에 유니폼 설정 + 텍스처 유닛 바인드)
	// - 셰이더를 주면 그 셰이더에 넣는다. (렌더러가 같은 원본으로 지은 그림자 거르기 변형을 쓸 때, SkinnedModelRenderer.getActiveShaderProgram)
	//==============================================================================
	/**
	 * @param { ShaderProgram } [shaderProgram] 유니폼을 넣을 셰이더 프로그램. (use 한 것, 기본은 참조 셰이더)
	 */
	apply(shaderProgram = this.getShaderProgram()) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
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
			webGL2RenderingContext.uniform1i(uniformLocation, binding[1]);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + binding[1]);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, binding[2]);
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
	}

	//==============================================================================
	// 참조 셰이더 프로그램 반환. (머티리얼 템플릿의 셰이더)
	//==============================================================================
	/**
	 * @returns { ShaderProgram } 참조 셰이더 프로그램.
	 */
	getShaderProgram() {
		return this.#shaderProgram;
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
	 * import { Material, SkinnedModelRenderer } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * const shaderProgram = skinnedModelRenderer.getShaderProgram();
	 * const description = Material.createDefaultDescription();
	 * const sharedMaterial = await Material.createFromDescription(webGL2RenderingContext, shaderProgram, description);
	 * const instanceMaterial = sharedMaterial.createInstance();
	 * instanceMaterial.setBaseColorFactor([1, 0.4, 0.4]);
	 * console.log(sharedMaterial.getBaseColorFactor().join(", "), instanceMaterial.getBaseColorFactor().join(", "));
	 * instanceMaterial.destroy();
	 * sharedMaterial.destroy();
	 */
	setBaseColorFactor(baseColorFactor) {
		this.#baseColorFactor = [baseColorFactor[0], baseColorFactor[1], baseColorFactor[2]];
	}

	//==============================================================================
	// 머티리얼 사본 만들기. (유니티의 material 과 sharedMaterial 처럼 값만 갈라지고 텍스처는 원본 것을 빌려 쓴다)
	// - 팩터, 플래그, 기본 슬롯 텍스처, setTexture 로 넣은 추가 텍스처를 그대로 베낀다. GPU 텍스처는 새로 올리지 않는다.
	// - 사본의 destroy 는 빌린 텍스처를 지우지 않는다. 원본(텍스처를 지은 머티리얼)을 지우기 전에 사본을 다 쓴다.
	//==============================================================================
	/**
	 * @returns { Material } 같은 셰이더와 텍스처를 쓰고 값은 따로 바꿀 수 있는 사본. (텍스처 바이트 수는 0)
	 */
	createInstance() {
		const material = new Material(this.#webGL2RenderingContext, this.#shaderProgram);
		material.copyMaterialBaseFrom(this);
		material.#baseColorFactor = this.#baseColorFactor.slice();
		material.#metallicFactor = this.#metallicFactor;
		material.#roughnessFactor = this.#roughnessFactor;
		material.#emissiveFactor = this.#emissiveFactor.slice();
		material.#useGlossiness = this.#useGlossiness;
		material.#useAlphaCutout = this.#useAlphaCutout;
		material.#subsurfaceFactor = this.#subsurfaceFactor;
		material.#baseColorTexture = this.#baseColorTexture;
		material.#normalTexture = this.#normalTexture;
		material.#metallicRoughnessTexture = this.#metallicRoughnessTexture;
		material.#glossinessTexture = this.#glossinessTexture;
		material.#occlusionTexture = this.#occlusionTexture;
		material.#emissiveTexture = this.#emissiveTexture;
		material.#specularTexture = this.#specularTexture;
		material.#opacityTexture = this.#opacityTexture;
		material.#extraTextureBindings = new System.Map(this.#extraTextureBindings);
		material.#ownsTextures = false;
		material.#textureByteCount = 0;
		material.#textureQualityTracker = this.#textureQualityTracker;
		return material;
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
	 * @returns { WebGL2RenderingContext } 렌더링 컨텍스트.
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
		const ownedTextureList = [this.#baseColorTexture, this.#normalTexture, this.#metallicRoughnessTexture, this.#glossinessTexture, this.#occlusionTexture, this.#emissiveTexture, this.#specularTexture, this.#opacityTexture];
		for (const glTexture of ownedTextureList) {
			if (glTexture && this.#ownsTextures) {
				webGL2RenderingContext.deleteTexture(glTexture);
			}
		}
		if (this.#ownsTextures) {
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
