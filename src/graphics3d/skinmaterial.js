//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { LitMaterial, readFallbackTexture } from "./litmaterial.js";
import { CullMode } from "./materialbase.js";
import { ShaderLibrary } from "./shader.js";
import { isSkinHairShading, isSkinOverlayShading, readSkinShadingKeyword, SKIN_SHADING_EYE, SKIN_SHADING_FLUID, SKIN_SHADING_SKIN, SKIN_TEXTURE_UNIT_DETAILHEIGHT, SKIN_TEXTURE_UNIT_LAYERCOLOR, SKIN_TEXTURE_UNIT_LAYERNORMAL, SKIN_TEXTURE_UNIT_MASKATLAS, SKIN_TEXTURE_UNIT_MICRO, WRINKLE_CHANNEL_COUNT } from "./skinshader.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 머리카락 컷아웃의 처음 문턱. (바탕색 텍스처의 알파, 문턱보다 옅은 가장자리는 섞는 패스가 그린다)
const HAIR_CUTOUT_CUTOFF = 0.5;

// 부위의 추가 텍스처. (셰이더의 샘플러 이름 → 스킨 모형 꼴의 텍스처 유닛)
const SKIN_TEXTURE_UNIT_TABLE = System.Object.freeze({
	detailHeightTexture: SKIN_TEXTURE_UNIT_DETAILHEIGHT,
	microTexture: SKIN_TEXTURE_UNIT_MICRO,
	maskAtlasTexture: SKIN_TEXTURE_UNIT_MASKATLAS,
	layerNormalTexture: SKIN_TEXTURE_UNIT_LAYERNORMAL,
	layerColorTexture: SKIN_TEXTURE_UNIT_LAYERCOLOR,
});

// 메시 꼴이 바탕 재질에서 받는 텍스처의 이름. (바탕 재질의 이름 → 메시 꼴 피부 셰이더의 이름, 없는 것은 읽지 않는다)
const LIT_TEXTURE_NAME_TABLE = System.Object.freeze({
	baseColorTexture: "baseColorTexture",
	normalMapTexture: "normalMapTexture",
	metallicRoughnessTexture: "metallicRoughnessTexture",
	occlusionTexture: "occlusionTexture",
	specularTexture: "specularTexture",
	opacityTexture: "opacityAlphaTexture",
});


//==============================================================================
// 사람 피부 머티리얼. (피부, 눈, 머리카락, 차폐, 유체, 얼굴 털, 언리얼 Subsurface Profile 과 Eye 와 Hair, 유니티 HDRP 의 Subsurface Scattering 과 Eye 와 Hair 셰이더 자리)
// - LitMaterial 을 상속한다. 바탕색, 노멀 맵, 러프니스, 가림, 스펙큘러, 오파시티 텍스처와 재질 상태(그리기 차례, 면 버리기, 그림자, 간접광, 안개)는 그대로 받고, 금속과 글로시니스와 빛남 텍스처는 읽지 않는다. (빛남 팩터는 더한다)
// - 부위 하나가 재질 하나다. (setShading) 부위마다 켠 셈만 셰이더에 들어간다. 부위를 정하면 면 버리기와 섞는 방식과 그림자 드리움과 안개 받음을 그 부위의 처음 값으로 놓는다.
//   피부와 눈은 불투명하고 뒷면을 버린다. 머리카락과 얼굴 털은 바탕색 텍스처의 알파로 자르고(문턱 0.5) 양면이다. 차폐(눈꺼풀 그늘)는 어둡게 섞고 유체(눈물선, 침)는 반짝임만 더하며, 둘은 그림자를 드리우지 않고 안개를 받지 않는다.
// - 두 길로 그린다. 값과 셈(skinshader.js)은 두 길이 같다.
//   메시 꼴: ToonRenderer 의 drawMesh, DrawQueue3D 의 addMesh 와 addSkinnedModel. 셰이더 "vanilla/skinMesh" 로 그려 툰, Lit 재질과 한 장면에서 같은 빛(LightEnvironment 의 해, 채움 빛, 점광과 스포트라이트), 같은 그림자, 같은 환경맵과 프로브와 라이트맵과 안개를 받는다.
//     환경맵이 없으면 하늘과 땅 반구를 비춘다. 표면 아래 흐림은 후처리가 한다. (PostProcessStack.setSubsurfaceScattering, 그리기 줄에 맡긴 후처리에서 피부 부위만)
//   스킨 모형: HumanSkinRenderer 가 방향광 셋과 절차 스튜디오 반사로 그려 판 넷에 나눠 낸다. SkinMaterial 은 이 재질의 값으로, 다른 머티리얼은 그 렌더러의 값으로 그린다.
// - 텍스처를 주면 그 셈을 스스로 켠다. 주름은 텍스처 셋(마스크, 노멀, 색)을 모두 주고 setWrinkleMaps 로 켠다.
// - 머리카락은 섞는 패스에서 한 번 더 그린다. (문턱보다 옅은 가장자리, setHairFringe) DrawQueue3D.addSkinnedModel 은 스스로 담고, addMesh 로 그리면 getFringeMaterial 의 재질로 한 번 더 담는다.
// - 흔들림의 시각은 렌더러의 프레임 시각이다. (Renderer3D.setFrameTime, 엔진 안에서는 스스로 들어간다)
//==============================================================================
/**
 * @example <caption>피부 공과 툰 상자를 같은 해와 그림자 아래 그리기</caption>
 * import { SkinMaterial, ToonRenderer, DrawQueue3D, MeshBuilder, createSphereGeometry, createBoxGeometry, ShadowMap, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const sphereBuilder = new MeshBuilder();
 * sphereBuilder.addPart(createSphereGeometry(0.5, 48, 32), Matrix4.createTranslation(0, 0.5, 0), "#ffffff", {});
 * const sphere = renderer.createMesh(sphereBuilder.readArrays());
 * const floorBuilder = new MeshBuilder();
 * floorBuilder.addPart(createBoxGeometry(4, 0.1, 4), Matrix4.createTranslation(0, -0.05, 0), "#90a0b0", {});
 * const floor = renderer.createMesh(floorBuilder.readArrays());
 * const skinMaterial = new SkinMaterial({ name: "face", baseColorFactor: [0.72, 0.46, 0.36], roughnessRange: [0.35, 0.6] });
 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.4, -1, -0.3), 3, 0.1, 20);
 * renderer.setSunDirection([-0.4, -1, -0.3]);
 * renderer.setShadow(shadowMap, 0.8);
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 50);
 * camera.lookAt(Vector3.create(1.5, 1.5, 3), Vector3.create(0, 0.4, 0), Vector3.create(0, 1, 0));
 * const queue = new DrawQueue3D();
 * queue.addMesh(floor, Matrix4.createIdentity());
 * queue.addMesh(sphere, Matrix4.createIdentity(), { material: skinMaterial });
 * queue.drawShadows(renderer, shadowMap);
 * queue.draw(renderer, camera);
 */
export class SkinMaterial extends LitMaterial {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #shadingMode = SKIN_SHADING_SKIN; // 부위. (SKIN_SHADING_*)
	/** @private @type { boolean } */ #isFringe = false; // 머리카락의 옅은 가장자리를 섞는 재질인지. (getFringeMaterial 이 지은 것)
	/** @private @type { boolean } */ #isHairFringeUsed = true; // 옅은 가장자리를 섞는 패스를 그릴지.
	/** @private @type { SkinMaterial | null } */ #fringeMaterial = null; // 옅은 가장자리를 섞는 재질. (처음 쓸 때 짓는다)
	/** @private @type { number } */ #fringeVersion = -1; // 그 재질에 마지막으로 베낀 바뀜 차례 번호.
	/** @private @type { Map<string, WebGLTexture> } */ #skinTextureTable = new System.Map(); // 부위의 추가 텍스처. (셰이더의 샘플러 이름 → 텍스처)
	/** @private @type { number } */ #detailStrength = 6;
	/** @private @type { number } */ #detailTexelSize = 1 / 4096;
	/** @private @type { number } */ #cavityStrength = 6;
	/** @private @type { Array<number> } */ #roughnessRange = [0.32, 0.62];
	/** @private @type { number } */ #specularStrength = 1;
	/** @private @type { number } */ #sheenStrength = 0.35;
	/** @private @type { number } */ #subsurfaceAmount = 1;
	/** @private @type { number } */ #microTiling = 0;
	/** @private @type { number } */ #microStrength = 0;
	/** @private @type { boolean } */ #isWrinkleUsed = false;
	/** @private @type { Float32Array } */ #wrinkleChannelWeights = new System.Float32Array(WRINKLE_CHANNEL_COUNT * 3);
	/** @private @type { number } */ #wrinkleTileMask = 0;
	/** @private @type { number } */ #wrinkleNormalStrength = 1;
	/** @private @type { number } */ #wrinkleColorStrength = 1;
	/** @private @type { number } */ #eyeIrisRadius = 0.133;
	/** @private @type { number } */ #eyePupilRadius = 0.04;
	/** @private @type { number } */ #eyeIrisDepth = 0.05;
	/** @private @type { number } */ #eyeClosure = 0;
	/** @private @type { Array<number> } */ #hairSpecularShift = [-0.12, 0.14];
	/** @private @type { Array<number> } */ #hairSpecularPower = [180, 28];
	/** @private @type { Array<number> } */ #hairSpecularIntensity = [0.35, 0.5, 0.25];
	/** @private @type { number } */ #hairRootShade = 0.45;
	/** @private @type { number } */ #hairSwayAmplitude = 0;
	/** @private @type { number } */ #hairSwayFrequency = 1.5;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } [options] 재질 값. (LitMaterial 의 options 에 더해 { shading = SKIN_SHADING_SKIN, specularTexture, opacityTexture, detailTexture, detailStrength = 6, detailTexelSize = 1 / 4096, cavityStrength = 6, roughnessRange = [0.32, 0.62], specularStrength = 1, sheenStrength = 0.35, subsurfaceAmount = 1,
	 *   microTexture, microTiling, microStrength, irisColorTexture, irisNormalTexture, hairTangentTexture, hairSwayAmplitude = 0, hairSwayFrequency = 1.5 })
	 *   옛 생성자 꼴이면 WebGL2RenderingContext 다. (createFromDescription 이 쓴다)
	 * @param { ShaderProgram | null } [shaderProgram] 옛 생성자 꼴의 참조 셰이더 프로그램. (HumanSkinRenderer.getShaderProgram)
	 */
	constructor(options = {}, shaderProgram = undefined) {
		super(options, shaderProgram);

		const isContextGiven = shaderProgram !== undefined || (options !== null && typeof options.createTexture === "function");
		if (!isContextGiven) {
			this.applySkinOptions(options);
		}
	}

	//==============================================================================
	// 값으로 짓는 생성자의 피부 값 넣기. (주지 않은 칸은 처음 값 그대로)
	//==============================================================================
	/**
	 * @param { object } options 재질 값.
	 * @private
	 */
	applySkinOptions(options) {
		if (options.shading !== undefined) {
			this.setShading(options.shading);
			if (options.cullMode !== undefined) {
				this.setCullMode(options.cullMode);
			}
		}
		if (options.specularTexture !== undefined) {
			this.setSpecularTexture(options.specularTexture);
		}
		if (options.opacityTexture !== undefined) {
			this.setOpacityTexture(options.opacityTexture);
		}
		if (options.detailTexture !== undefined) {
			this.setDetailTexture(options.detailTexture);
		}
		this.setDetail(options.detailStrength !== undefined ? options.detailStrength : this.#detailStrength, options.detailTexelSize !== undefined ? options.detailTexelSize : this.#detailTexelSize, options.cavityStrength !== undefined ? options.cavityStrength : this.#cavityStrength);
		if (options.roughnessRange !== undefined) {
			this.setRoughnessRange(options.roughnessRange[0], options.roughnessRange[1]);
		}
		if (options.specularStrength !== undefined) {
			this.setSpecularStrength(options.specularStrength);
		}
		if (options.sheenStrength !== undefined) {
			this.setSheenStrength(options.sheenStrength);
		}
		if (options.subsurfaceAmount !== undefined) {
			this.setSubsurfaceAmount(options.subsurfaceAmount);
		}
		if (options.microTexture !== undefined) {
			this.setMicroTexture(options.microTexture);
		}
		if (options.microTiling !== undefined || options.microStrength !== undefined) {
			this.setMicroDetail(options.microTiling !== undefined ? options.microTiling : this.#microTiling, options.microStrength !== undefined ? options.microStrength : this.#microStrength);
		}
		if (options.irisColorTexture !== undefined || options.irisNormalTexture !== undefined) {
			this.setIrisTextures(options.irisColorTexture !== undefined ? options.irisColorTexture : null, options.irisNormalTexture !== undefined ? options.irisNormalTexture : null);
		}
		if (options.hairTangentTexture !== undefined) {
			this.setHairTangentTexture(options.hairTangentTexture);
		}
		if (options.hairSwayAmplitude !== undefined || options.hairSwayFrequency !== undefined) {
			this.setHairSway(options.hairSwayAmplitude !== undefined ? options.hairSwayAmplitude : 0, options.hairSwayFrequency !== undefined ? options.hairSwayFrequency : this.#hairSwayFrequency);
		}
	}

	//==============================================================================
	// 중립 머티리얼 서술로부터 생성. (정적, 이미지 바이트 → GL 텍스처, LitMaterial.createFromDescription 과 같은 서술)
	// - 바탕색 이미지는 값 그대로 올린 sRGB(isColorData 거짓)를 기본으로 본다. 셰이더가 푼다. (HumanSkinRenderer 가 읽는 꼴과 같다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { ShaderProgram | null } shaderProgram 참조할 셰이더 프로그램. (null 이면 렌더러 없이 짓는다)
	 * @param { object } description 중립 머티리얼 서술. (LitMaterial.createDefaultDescription 꼴)
	 * @returns { Promise<SkinMaterial> } 텍스처까지 올린 머티리얼. (이미지를 풀지 못하면 거절된다)
	 * @example <caption>그림 파일로 피부 머티리얼 짓기</caption>
	 * import { SkinMaterial } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const description = SkinMaterial.createDefaultDescription();
	 * description.baseColorImage = await SkinMaterial.loadImageDescription("assets/icons/icon.png");
	 * const material = await SkinMaterial.createFromDescription(webGL2RenderingContext, null, description);
	 * material.setRoughnessRange(0.4, 0.7);
	 * console.log(material instanceof SkinMaterial);
	 * material.destroy();
	 */
	static async createFromDescription(webGL2RenderingContext, shaderProgram, description) {
		const material = await LitMaterial.applyDescription(new SkinMaterial(webGL2RenderingContext, shaderProgram), description);
		const baseColorImage = description.baseColorImage;
		material.markEncodedColorTextures(baseColorImage !== null && baseColorImage !== undefined && baseColorImage.isColorData !== true, false);
		return material;
	}

	//==============================================================================
	// Lit 머티리얼로부터 생성. (정적, 모형 파일이 지은 재질의 값과 텍스처를 빌려 피부로 그린다)
	// - 텍스처는 원본 것을 빌린다. 원본을 지우기 전에 다 쓴다. (LitMaterial.createInstance 와 같다)
	//==============================================================================
	/**
	 * @param { LitMaterial } litMaterial 값을 가져올 머티리얼. (SkinnedModel.getMaterial 의 것)
	 * @param { number } [shading] 부위. (SKIN_SHADING_*, 기본 SKIN_SHADING_SKIN)
	 * @returns { SkinMaterial } 피부 머티리얼. (팩터, 텍스처, 재질 상태는 원본의 사본, 부위가 정하는 상태는 그 부위의 처음 값)
	 * @example <caption>모형 파일의 재질을 피부로 바꿔 그리기</caption>
	 * import { SkinMaterial, SkinnedModel, ToonRenderer, DrawQueue3D, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
	 * skinnedModel.setMaterial(0, SkinMaterial.createFromLitMaterial(skinnedModel.getMaterial(0)));
	 * skinnedModel.update(0);
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.9, 1, 2000);
	 * camera.lookAt(Vector3.create(0, 120, 260), Vector3.create(0, 40, 0), Vector3.create(0, 1, 0));
	 * const queue = new DrawQueue3D();
	 * queue.addSkinnedModel(skinnedModel, Matrix4.createIdentity());
	 * queue.draw(renderer, camera);
	 */
	static createFromLitMaterial(litMaterial, shading = SKIN_SHADING_SKIN) {
		const material = new SkinMaterial(litMaterial.getWebGL2RenderingContext(), litMaterial.getShaderProgram());
		material.copyLitMaterialFrom(litMaterial);
		for (const [uniformName, , glTexture] of litMaterial.getTextureBindings()) {
			if (SKIN_TEXTURE_UNIT_TABLE[uniformName] !== undefined) {
				material.setSkinTexture(uniformName, glTexture); // HumanSkinRenderer 의 머티리얼에 setTexture 로 넣은 부위의 추가 텍스처.
			}
		}
		if (shading !== SKIN_SHADING_SKIN) {
			material.setShading(shading);
		}
		return material;
	}

	//==============================================================================
	// 부위 설정. (그 부위의 셈만 셰이더에 넣는다, 면 버리기와 섞는 방식과 그림자 드리움과 안개 받음도 그 부위의 처음 값으로 놓는다, 머리말)
	//==============================================================================
	/**
	 * @param { number } shading 부위. (SKIN_SHADING_SKIN, SKIN_SHADING_EYE, SKIN_SHADING_HAIR, SKIN_SHADING_OCCLUSION, SKIN_SHADING_FLUID, SKIN_SHADING_FACIALHAIR, 모르는 값이면 SKIN)
	 */
	setShading(shading) {
		const shadingMode = readSkinShadingKeyword(shading) !== null ? shading : SKIN_SHADING_SKIN;
		const previousKeyword = readSkinShadingKeyword(this.#shadingMode);
		if (previousKeyword !== null) {
			this.disableKeyword(previousKeyword);
		}
		this.#shadingMode = shadingMode;
		const keyword = readSkinShadingKeyword(shadingMode);
		if (keyword !== null) {
			this.enableKeyword(keyword);
		}
		const isOverlay = isSkinOverlayShading(shadingMode);
		this.setCullMode(isOverlay || isSkinHairShading(shadingMode) ? CullMode.off : CullMode.back);
		this.setBlendMode(isOverlay ? (shadingMode === SKIN_SHADING_FLUID ? "additive" : "alpha") : null);
		this.setCastsShadow(!isOverlay);
		this.setReceivesFog(!isOverlay);
		this.refreshTextureKeywords();
		this.markChanged();
	}

	//==============================================================================
	// 부위 반환.
	//==============================================================================
	/**
	 * @returns { number } 부위. (SKIN_SHADING_*)
	 */
	getShading() {
		return this.#shadingMode;
	}

	//==============================================================================
	// 추가 텍스처 설정. (피부 셰이더의 이름이면 그 셈의 키워드도 켠다)
	//==============================================================================
	/**
	 * @override
	 * @param { string } uniformName 셰이더의 sampler2D 유니폼 이름. (detailHeightTexture, microTexture, maskAtlasTexture, layerNormalTexture, layerColorTexture 는 피부 셰이더의 것)
	 * @param { number } textureUnit 텍스처 유닛 번호. (스킨 모형 꼴이 묶는 유닛, 9 이상)
	 * @param { WebGLTexture } glTexture 묶을 GL 텍스처. (destroy 가 지우지 않는다)
	 */
	setTexture(uniformName, textureUnit, glTexture) {
		super.setTexture(uniformName, textureUnit, glTexture);
		if (SKIN_TEXTURE_UNIT_TABLE[uniformName] !== undefined) {
			this.#skinTextureTable.set(uniformName, glTexture);
			this.refreshTextureKeywords();
		}
	}

	//==============================================================================
	// 피부 셰이더의 추가 텍스처 하나 넣기. (null 이면 뺀다)
	//==============================================================================
	/**
	 * @param { string } uniformName 셰이더의 이름.
	 * @param { WebGLTexture | null } glTexture 텍스처.
	 * @private
	 */
	setSkinTexture(uniformName, glTexture) {
		this.setTexture(uniformName, SKIN_TEXTURE_UNIT_TABLE[uniformName], glTexture);
	}

	//==============================================================================
	// 추가 텍스처의 재질 키워드 맞추기. (부위가 읽고 텍스처가 있는 것만 켠다)
	//==============================================================================
	/**
	 * @private
	 */
	refreshTextureKeywords() {
		const hasTexture = (uniformName) => this.#skinTextureTable.get(uniformName) !== undefined && this.#skinTextureTable.get(uniformName) !== null;
		const isSkin = this.#shadingMode === SKIN_SHADING_SKIN;
		const isEye = this.#shadingMode === SKIN_SHADING_EYE;
		const isWrinkled = isSkin && this.#isWrinkleUsed && hasTexture("maskAtlasTexture") && hasTexture("layerNormalTexture") && hasTexture("layerColorTexture");
		const keywordStateList = [
			["skinDetail", isSkin && hasTexture("detailHeightTexture")],
			["skinMicro", isSkin && hasTexture("microTexture")],
			["skinWrinkle", isWrinkled],
			["skinLayerNormal", isWrinkled || ((isEye || isSkinHairShading(this.#shadingMode)) && hasTexture("layerNormalTexture"))],
			["skinLayerColor", isWrinkled || (isEye && hasTexture("layerColorTexture"))],
		];
		for (const [keyword, isEnabled] of keywordStateList) {
			if (isEnabled) {
				this.enableKeyword(keyword);
			}
			else {
				this.disableKeyword(keyword);
			}
		}
	}

	//==============================================================================
	// 높이 디테일 텍스처 설정. (모공의 높이 R, 밝을수록 높다, null 이면 뺀다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } detailTexture 높이 텍스처. (밉맵이 있어야 골의 차폐가 난다)
	 */
	setDetailTexture(detailTexture) {
		this.setSkinTexture("detailHeightTexture", detailTexture);
	}

	//==============================================================================
	// 높이 디테일의 세기 설정. (높이 텍스처가 있을 때만 닿는다)
	//==============================================================================
	/**
	 * @param { number } detailStrength 높이 미분 디테일 배율. (0 이면 디테일 노멀 없음, 처음 6)
	 * @param { number } detailTexelSize 높이 맵 한 텍셀의 UV 크기. (1 / 높이 맵 해상도, 처음 1 / 4096)
	 * @param { number } cavityStrength 캐비티 배율. (높이와 저역 높이의 차에 곱한다, 0 이면 골의 차폐 없음, 처음 6)
	 */
	setDetail(detailStrength, detailTexelSize, cavityStrength) {
		this.#detailStrength = detailStrength;
		this.#detailTexelSize = detailTexelSize;
		this.#cavityStrength = cavityStrength;
		this.markChanged();
	}

	//==============================================================================
	// 높이 디테일의 세기 반환.
	//==============================================================================
	/**
	 * @returns { { detailStrength: number, detailTexelSize: number, cavityStrength: number } } 세기. (새 객체)
	 */
	getDetail() {
		return { detailStrength: this.#detailStrength, detailTexelSize: this.#detailTexelSize, cavityStrength: this.#cavityStrength };
	}

	//==============================================================================
	// 러프니스 범위 설정. (스펙큘러 텍스처 1 → 최소, 0 → 최대, 러프니스 팩터와 텍스처를 더 곱한다)
	//==============================================================================
	/**
	 * @param { number } minimumRoughness 스펙큘러 텍스처가 1 인 곳(없으면 모든 곳)의 러프니스. (처음 0.32)
	 * @param { number } maximumRoughness 스펙큘러 텍스처가 0 인 곳의 러프니스. (처음 0.62)
	 */
	setRoughnessRange(minimumRoughness, maximumRoughness) {
		this.#roughnessRange = [minimumRoughness, maximumRoughness];
		this.markChanged();
	}

	//==============================================================================
	// 러프니스 범위 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } [최소, 최대]. (새 배열)
	 */
	getRoughnessRange() {
		return this.#roughnessRange.slice();
	}

	//==============================================================================
	// 스펙큘러 강도 설정. (피부 F0 0.028 의 배율)
	//==============================================================================
	/**
	 * @param { number } specularStrength 피부 F0 배율. (처음 1)
	 */
	setSpecularStrength(specularStrength) {
		this.#specularStrength = specularStrength;
		this.markChanged();
	}

	//==============================================================================
	// 스펙큘러 강도 반환.
	//==============================================================================
	/**
	 * @returns { number } 피부 F0 배율.
	 */
	getSpecularStrength() {
		return this.#specularStrength;
	}

	//==============================================================================
	// 잔털 산란 강도 설정. (비스듬히 본 살갗의 옅은 테)
	//==============================================================================
	/**
	 * @param { number } sheenStrength 잔털 산란 세기. (처음 0.35)
	 */
	setSheenStrength(sheenStrength) {
		this.#sheenStrength = sheenStrength;
		this.markChanged();
	}

	//==============================================================================
	// 잔털 산란 강도 반환.
	//==============================================================================
	/**
	 * @returns { number } 잔털 산란 세기.
	 */
	getSheenStrength() {
		return this.#sheenStrength;
	}

	//==============================================================================
	// 표면 아래 흐림의 몫 설정. (setSubsurfaceFactor 와 곱한 것이 흐림의 몫이다, 0 이면 흐리지 않는다, 피부 부위만)
	//==============================================================================
	/**
	 * @param { number } subsurfaceAmount 흐림의 몫. (0 ~ 1, 처음 1)
	 */
	setSubsurfaceAmount(subsurfaceAmount) {
		this.#subsurfaceAmount = subsurfaceAmount;
		this.markChanged();
	}

	//==============================================================================
	// 표면 아래 흐림의 몫 반환.
	//==============================================================================
	/**
	 * @returns { number } 흐림의 몫.
	 */
	getSubsurfaceAmount() {
		return this.#subsurfaceAmount;
	}

	//==============================================================================
	// 마이크로 텍스처 설정. (rgb 노멀, a 캐비티, 작은 무늬를 되풀이해 붙인다, null 이면 뺀다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } microTexture 마이크로 텍스처.
	 */
	setMicroTexture(microTexture) {
		this.setSkinTexture("microTexture", microTexture);
	}

	//==============================================================================
	// 마이크로 노멀의 되풀이와 세기 설정.
	//==============================================================================
	/**
	 * @param { number } microTiling 되풀이 횟수. (UV 에 곱한다, 처음 0)
	 * @param { number } microStrength 노멀과 캐비티 세기. (처음 0, 0 이면 없음)
	 */
	setMicroDetail(microTiling, microStrength) {
		this.#microTiling = microTiling;
		this.#microStrength = microStrength;
		this.markChanged();
	}

	//==============================================================================
	// 마이크로 노멀의 되풀이와 세기 반환.
	//==============================================================================
	/**
	 * @returns { { microTiling: number, microStrength: number } } 되풀이와 세기. (새 객체)
	 */
	getMicroDetail() {
		return { microTiling: this.#microTiling, microStrength: this.#microStrength };
	}

	//==============================================================================
	// 주름 텍스처 설정. (표정마다 접히는 자리, null 이면 뺀다, 셋을 모두 주어야 주름이 선다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } maskTexture 마스크 아틀라스. (4x4 타일 x RGBA, 채널 64 개)
	 * @param { WebGLTexture | null } normalTexture 주름 노멀 아틀라스. (2x2 타일에 셋)
	 * @param { WebGLTexture | null } colorTexture 주름 색 아틀라스. (2x2 타일에 셋, 회색 0.5 가 그대로)
	 */
	setWrinkleTextures(maskTexture, normalTexture, colorTexture) {
		this.setSkinTexture("maskAtlasTexture", maskTexture);
		this.setSkinTexture("layerNormalTexture", normalTexture);
		this.setSkinTexture("layerColorTexture", colorTexture);
	}

	//==============================================================================
	// 주름 사용과 세기 설정.
	//==============================================================================
	/**
	 * @param { boolean } isWrinkleUsed 참이면 주름을 쓴다. (처음 거짓)
	 * @param { number } [normalStrength] 주름 노멀 배율. (기본 1)
	 * @param { number } [colorStrength] 주름 색 배율. (기본 1)
	 */
	setWrinkleMaps(isWrinkleUsed, normalStrength = 1, colorStrength = 1) {
		this.#isWrinkleUsed = isWrinkleUsed === true;
		this.#wrinkleNormalStrength = normalStrength;
		this.#wrinkleColorStrength = colorStrength;
		this.refreshTextureKeywords();
		this.markChanged();
	}

	//==============================================================================
	// 주름 채널 가중치 설정. (채널 = 마스크 아틀라스 타일 x 4 + RGBA 차례, 다 넣은 뒤 finishWrinkleChannelWeights)
	//==============================================================================
	/**
	 * @param { number } channelIndex 채널 번호. (0 ~ 63)
	 * @param { number } weight1 주름 맵 1 기여.
	 * @param { number } weight2 주름 맵 2 기여.
	 * @param { number } weight3 주름 맵 3 기여.
	 * @example <caption>표정 채널 가중치를 넣고 마무리하기</caption>
	 * import { SkinMaterial } from "./vanilla.js";
	 * const material = new SkinMaterial({ name: "face" });
	 * material.setWrinkleMaps(true, 1, 0.8);
	 * material.setWrinkleChannelWeight(0, 0.7, 0, 0);
	 * material.setWrinkleChannelWeight(5, 0, 0.4, 0);
	 * material.finishWrinkleChannelWeights();
	 */
	setWrinkleChannelWeight(channelIndex, weight1, weight2, weight3) {
		this.#wrinkleChannelWeights[channelIndex * 3] = weight1;
		this.#wrinkleChannelWeights[channelIndex * 3 + 1] = weight2;
		this.#wrinkleChannelWeights[channelIndex * 3 + 2] = weight3;
	}

	//==============================================================================
	// 주름 채널 가중치 마무리. (가중치가 있는 타일만 골라 셰이더가 빈 타일을 건너뛰게 한다)
	//==============================================================================
	finishWrinkleChannelWeights() {
		const weights = this.#wrinkleChannelWeights;
		let tileMask = 0;
		for (let channelIndex = 0; channelIndex < WRINKLE_CHANNEL_COUNT; ++channelIndex) {
			const weightSum = weights[channelIndex * 3] + weights[channelIndex * 3 + 1] + weights[channelIndex * 3 + 2];
			if (weightSum > 0.002) {
				tileMask |= 1 << (channelIndex >> 2);
			}
		}
		if (tileMask !== this.#wrinkleTileMask) {
			this.#wrinkleTileMask = tileMask;
			this.markChanged();
		}
	}

	//==============================================================================
	// 홍채 텍스처 설정. (눈 부위, 바탕색 텍스처는 공막이고 UV 의 가운데가 동공이다, null 이면 뺀다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } colorTexture 홍채 색. (색 텍스처, 색 공간은 setBaseColorTexture 와 같다)
	 * @param { WebGLTexture | null } normalTexture 홍채 노멀.
	 */
	setIrisTextures(colorTexture, normalTexture) {
		this.setSkinTexture("layerColorTexture", colorTexture);
		this.setSkinTexture("layerNormalTexture", normalTexture);
	}

	//==============================================================================
	// 눈의 크기 설정. (UV 단위)
	//==============================================================================
	/**
	 * @param { number } irisRadius 홍채 반경. (처음 0.133)
	 * @param { number } pupilRadius 동공 반경. (처음 0.04)
	 * @param { number } irisDepth 홍채 평면 깊이. (각막 굴절 시차의 세기, 처음 0.05)
	 */
	setEyeParameters(irisRadius, pupilRadius, irisDepth) {
		this.#eyeIrisRadius = irisRadius;
		this.#eyePupilRadius = pupilRadius;
		this.#eyeIrisDepth = irisDepth;
		this.markChanged();
	}

	//==============================================================================
	// 눈의 크기 반환.
	//==============================================================================
	/**
	 * @returns { { irisRadius: number, pupilRadius: number, irisDepth: number } } 크기. (새 객체)
	 */
	getEyeParameters() {
		return { irisRadius: this.#eyeIrisRadius, pupilRadius: this.#eyePupilRadius, irisDepth: this.#eyeIrisDepth };
	}

	//==============================================================================
	// 눈꺼풀 감김 정도 설정. (눈알을 눈꺼풀 그늘만큼 어둡게)
	//==============================================================================
	/**
	 * @param { number } eyeClosure 감긴 정도. (0 뜬 눈 ~ 1 감은 눈)
	 */
	setEyeClosure(eyeClosure) {
		const safeEyeClosure = System.Math.max(0, System.Math.min(1, eyeClosure));
		if (safeEyeClosure !== this.#eyeClosure) {
			this.#eyeClosure = safeEyeClosure;
			this.markChanged();
		}
	}

	//==============================================================================
	// 눈꺼풀 감김 정도 반환.
	//==============================================================================
	/**
	 * @returns { number } 감긴 정도. (0 ~ 1)
	 */
	getEyeClosure() {
		return this.#eyeClosure;
	}

	//==============================================================================
	// 머리카락 카드 탄젠트 텍스처 설정. (rgb 카드 안의 가닥 방향, a 가닥 좌표 0 뿌리 ~ 1 끝, null 이면 빼고 UV 의 아래쪽을 가닥 방향으로 본다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } tangentTexture 카드 탄젠트 텍스처.
	 */
	setHairTangentTexture(tangentTexture) {
		this.setSkinTexture("layerNormalTexture", tangentTexture);
	}

	//==============================================================================
	// 머리카락의 반짝임 설정. (1차 백색 로브와 2차 색 로브)
	//==============================================================================
	/**
	 * @param { Array<number> } specularShift 가닥을 따라 민 정도 [1차, 2차]. (처음 [-0.12, 0.14])
	 * @param { Array<number> } specularPower 지수 [1차, 2차]. (처음 [180, 28])
	 * @param { Array<number> } specularIntensity 세기 [1차, 2차, 투과 역광]. (처음 [0.35, 0.5, 0.25])
	 * @param { number } rootShade 뿌리 차폐 세기. (0 이면 없음, 처음 0.45)
	 */
	setHairParameters(specularShift, specularPower, specularIntensity, rootShade) {
		this.#hairSpecularShift = [specularShift[0], specularShift[1]];
		this.#hairSpecularPower = [specularPower[0], specularPower[1]];
		this.#hairSpecularIntensity = [specularIntensity[0], specularIntensity[1], specularIntensity[2]];
		this.#hairRootShade = rootShade;
		this.markChanged();
	}

	//==============================================================================
	// 머리카락의 반짝임 반환.
	//==============================================================================
	/**
	 * @returns { { specularShift: Array<number>, specularPower: Array<number>, specularIntensity: Array<number>, rootShade: number } } 반짝임. (새 객체)
	 */
	getHairParameters() {
		return { specularShift: this.#hairSpecularShift.slice(), specularPower: this.#hairSpecularPower.slice(), specularIntensity: this.#hairSpecularIntensity.slice(), rootShade: this.#hairRootShade };
	}

	//==============================================================================
	// 머리카락 흔들림 설정. (메시 꼴, 머리카락 부위만, 시각은 렌더러의 프레임 시각, 그림자도 같이 흔들린다)
	//==============================================================================
	/**
	 * @param { number } amplitude 흔들림 진폭. (모형 공간의 길이, 가닥 끝일수록 크고 0 이면 없음, 처음 0)
	 * @param { number } [frequency] 흔들림 주파수. (시각에 곱하는 배율, 기본 1.5)
	 */
	setHairSway(amplitude, frequency = 1.5) {
		this.#hairSwayAmplitude = amplitude;
		this.#hairSwayFrequency = frequency;
		this.markChanged();
	}

	//==============================================================================
	// 머리카락 흔들림 반환.
	//==============================================================================
	/**
	 * @returns { { amplitude: number, frequency: number } } 흔들림. (새 객체)
	 */
	getHairSway() {
		return { amplitude: this.#hairSwayAmplitude, frequency: this.#hairSwayFrequency };
	}

	//==============================================================================
	// 머리카락의 옅은 가장자리를 섞는 패스를 그릴지 설정. (거짓이면 컷아웃만, 성능 위주)
	//==============================================================================
	/**
	 * @param { boolean } isHairFringeUsed 참이면 섞는 패스에 한 번 더 그린다. (처음 참)
	 */
	setHairFringe(isHairFringeUsed) {
		this.#isHairFringeUsed = isHairFringeUsed === true;
		this.markChanged();
	}

	//==============================================================================
	// 머리카락의 옅은 가장자리를 섞는 재질 반환. (머리카락과 얼굴 털 부위만, 컷아웃이 버린 알파 0.03 ~ 0.5 를 비치는 것으로 그린다)
	// - 이 재질의 값과 텍스처를 그대로 따른다. (부를 때 바뀐 값을 베낀다) 지우지 않는다.
	//==============================================================================
	/**
	 * @returns { SkinMaterial | null } 재질. (머리카락 부위가 아니거나 setHairFringe(false) 면 null)
	 * @example <caption>머리카락 카드를 컷아웃과 옅은 가장자리로 두 번 담기</caption>
	 * import { SkinMaterial, SKIN_SHADING_HAIR, ToonRenderer, DrawQueue3D, MeshBuilder, createBoxGeometry, Matrix4 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(0.2, 1, 0.01), Matrix4.createIdentity(), "#ffffff", {});
	 * const card = renderer.createMesh(builder.readArrays());
	 * const hairMaterial = new SkinMaterial({ name: "hair", shading: SKIN_SHADING_HAIR, baseColorFactor: [0.3, 0.18, 0.1] });
	 * const queue = new DrawQueue3D();
	 * queue.addMesh(card, Matrix4.createIdentity(), { material: hairMaterial });
	 * queue.addMesh(card, Matrix4.createIdentity(), { material: hairMaterial.getFringeMaterial(), castsShadow: false });
	 * if (queue.getItemCount() !== 2) {
	 * 	throw new Error("unexpected item count " + queue.getItemCount());
	 * }
	 */
	getFringeMaterial() {
		if (this.#isFringe || !this.#isHairFringeUsed || !isSkinHairShading(this.#shadingMode)) {
			return null;
		}
		if (this.#fringeMaterial === null) {
			this.#fringeMaterial = new SkinMaterial(this.getWebGL2RenderingContext(), this.getShaderProgram());
			this.#fringeMaterial.#isFringe = true;
		}
		if (this.#fringeVersion !== this.getVersion()) {
			const fringeMaterial = this.#fringeMaterial;
			this.#fringeVersion = this.getVersion();
			fringeMaterial.copyLitMaterialFrom(this);
			fringeMaterial.copySkinValuesFrom(this);
			fringeMaterial.enableKeyword("skinFringe");
			fringeMaterial.setBlendMode("alpha");
			fringeMaterial.setAlphaCutoff(0);
			fringeMaterial.setRenderQueue(-1);
			fringeMaterial.setCastsShadow(false);
			fringeMaterial.markChanged();
		}
		return this.#fringeMaterial;
	}

	//==============================================================================
	// 다른 피부 머티리얼의 피부 값 베끼기. (createInstance 와 getFringeMaterial 이 부른다)
	//==============================================================================
	/**
	 * @param { SkinMaterial } source 베낄 머티리얼.
	 * @private
	 */
	copySkinValuesFrom(source) {
		this.#shadingMode = source.#shadingMode;
		this.#isHairFringeUsed = source.#isHairFringeUsed;
		this.#skinTextureTable = new System.Map(source.#skinTextureTable);
		this.#detailStrength = source.#detailStrength;
		this.#detailTexelSize = source.#detailTexelSize;
		this.#cavityStrength = source.#cavityStrength;
		this.#roughnessRange = source.#roughnessRange.slice();
		this.#specularStrength = source.#specularStrength;
		this.#sheenStrength = source.#sheenStrength;
		this.#subsurfaceAmount = source.#subsurfaceAmount;
		this.#microTiling = source.#microTiling;
		this.#microStrength = source.#microStrength;
		this.#isWrinkleUsed = source.#isWrinkleUsed;
		this.#wrinkleChannelWeights = source.#wrinkleChannelWeights.slice();
		this.#wrinkleTileMask = source.#wrinkleTileMask;
		this.#wrinkleNormalStrength = source.#wrinkleNormalStrength;
		this.#wrinkleColorStrength = source.#wrinkleColorStrength;
		this.#eyeIrisRadius = source.#eyeIrisRadius;
		this.#eyePupilRadius = source.#eyePupilRadius;
		this.#eyeIrisDepth = source.#eyeIrisDepth;
		this.#eyeClosure = source.#eyeClosure;
		this.#hairSpecularShift = source.#hairSpecularShift.slice();
		this.#hairSpecularPower = source.#hairSpecularPower.slice();
		this.#hairSpecularIntensity = source.#hairSpecularIntensity.slice();
		this.#hairRootShade = source.#hairRootShade;
		this.#hairSwayAmplitude = source.#hairSwayAmplitude;
		this.#hairSwayFrequency = source.#hairSwayFrequency;
	}

	//==============================================================================
	// 머티리얼 사본 만들기. (값만 갈라지고 텍스처는 원본 것을 빌려 쓴다, LitMaterial.createInstance)
	//==============================================================================
	/**
	 * @override
	 * @returns { SkinMaterial } 같은 텍스처를 쓰고 값은 따로 바꿀 수 있는 사본.
	 */
	createInstance() {
		const material = new SkinMaterial(this.getWebGL2RenderingContext(), this.getShaderProgram());
		material.copyLitMaterialFrom(this);
		material.copySkinValuesFrom(this);
		return material;
	}

	//==============================================================================
	// 메시 꼴로 그리는 셰이더 반환. (ShaderLibrary 의 "vanilla/skinMesh", ToonRenderer 를 불러오면 등록된다)
	//==============================================================================
	/**
	 * @override
	 * @returns { Shader | null } 셰이더. (등록 전이면 null)
	 */
	getShader() {
		return ShaderLibrary.find("vanilla/skinMesh");
	}

	//==============================================================================
	// 굽는 도구와 화면 공간 반사가 쓸 재질 값 읽기. (피부 셰이더는 금속 값을 읽지 않으니 금속이 아닌 것으로 준다)
	//==============================================================================
	/**
	 * @override
	 * @returns { object } LitMaterial.readLightBakeMaterial 과 같은 꼴.
	 * @private
	 */
	readLightBakeMaterial() {
		const surface = super.readLightBakeMaterial();
		surface.metallic = 0;
		return surface;
	}

	//==============================================================================
	// 메시 꼴 그리기의 알파 시험 문턱. (머리카락은 정하지 않으면 0.5, 섞는 패스 전용이면 0)
	//==============================================================================
	/**
	 * @override
	 * @returns { number } 알파 시험 문턱. (0 이면 끔)
	 * @private
	 */
	readMeshAlphaCutoff() {
		if (this.#isFringe || isSkinOverlayShading(this.#shadingMode)) {
			return 0;
		}
		const alphaCutoff = super.readMeshAlphaCutoff();
		return alphaCutoff === 0 && isSkinHairShading(this.#shadingMode) ? HAIR_CUTOUT_CUTOFF : alphaCutoff;
	}

	//==============================================================================
	// 메시 꼴 그리기가 바탕색 텍스처의 알파를 읽지 않는지. (머리카락과 섞는 패스 전용 부위는 늘 읽는다)
	//==============================================================================
	/**
	 * @override
	 * @returns { boolean } 읽지 않으면 true.
	 * @private
	 */
	isMeshAlphaIgnored() {
		return !isSkinHairShading(this.#shadingMode) && !isSkinOverlayShading(this.#shadingMode) && super.isMeshAlphaIgnored();
	}

	//==============================================================================
	// 메시 꼴 그리기가 묶을 텍스처 목록. (바탕 재질의 것 가운데 피부 셰이더가 읽는 것과 부위의 추가 텍스처)
	//==============================================================================
	/**
	 * @override
	 * @returns { Array<Array<any>> } [유니폼 이름, 텍스처] 의 목록.
	 * @private
	 */
	readMeshTextureList() {
		const textureList = [];
		for (const [uniformName, glTexture] of super.readMeshTextureList()) {
			if (SKIN_TEXTURE_UNIT_TABLE[uniformName] !== undefined) {
				continue; // 부위의 추가 텍스처는 켠 키워드의 것만 아래에서 넣는다.
			}
			const meshName = LIT_TEXTURE_NAME_TABLE[uniformName];
			if (meshName !== undefined) {
				textureList.push([meshName, glTexture]);
			}
			else if (uniformName !== "glossinessTexture" && uniformName !== "emissiveTexture") {
				textureList.push([uniformName, glTexture]); // 재질 조각이 선언한 텍스처.
			}
		}
		for (const [keyword, uniformName] of [["skinDetail", "detailHeightTexture"], ["skinMicro", "microTexture"], ["skinWrinkle", "maskAtlasTexture"], ["skinLayerNormal", "layerNormalTexture"], ["skinLayerColor", "layerColorTexture"]]) {
			if (this.isKeywordEnabled(keyword)) {
				textureList.push([uniformName, this.#skinTextureTable.get(uniformName)]);
			}
		}
		return textureList;
	}

	//==============================================================================
	// 메시 꼴 재질 블록의 재질 칸 쓰기. (meshshaders.js 의 피부 재질 블록, 앞의 열한 줄은 LitMaterial 과 같고 뒤의 여덟 줄이 피부 값이다)
	//==============================================================================
	/**
	 * @override
	 * @param { Float32Array } values 재질 블록 값. (그리기 꼴이 정하는 칸은 렌더러가 쓴다)
	 * @private
	 */
	writeMeshMaterialBlock(values) {
		super.writeMeshMaterialBlock(values);
		values[44] = this.#detailStrength;
		values[45] = this.#detailTexelSize;
		values[46] = this.#cavityStrength;
		values[47] = this.#subsurfaceAmount * this.getSubsurfaceFactor();
		values[48] = this.#roughnessRange[0];
		values[49] = this.#roughnessRange[1];
		values[50] = this.#specularStrength;
		values[51] = this.#sheenStrength;
		values[52] = this.#microTiling;
		values[53] = this.#microStrength;
		values[54] = this.#wrinkleNormalStrength;
		values[55] = this.#wrinkleColorStrength;
		values[56] = this.#eyeIrisRadius;
		values[57] = this.#eyePupilRadius;
		values[58] = this.#eyeIrisDepth;
		values[59] = this.#eyeClosure;
		values[60] = this.#hairSpecularShift[0];
		values[61] = this.#hairSpecularShift[1];
		values[62] = this.#hairSpecularPower[0];
		values[63] = this.#hairSpecularPower[1];
		values.set(this.#hairSpecularIntensity, 64);
		values[67] = this.#hairRootShade;
		values[68] = this.#hairSwayAmplitude;
		values[69] = this.#hairSwayFrequency;
		values[70] = this.#wrinkleTileMask;
		values.fill(0, 71, 76);
	}

	//==============================================================================
	// 재질 블록에 담지 못하는 유니폼 올리기. (주름 채널 가중치 64 개)
	//==============================================================================
	/**
	 * @override
	 * @param { WebGL2RenderingContext } webGL2RenderingContext GL 컨텍스트.
	 * @param { ShaderProgram } shaderProgram 지금 쓰는 프로그램.
	 * @private
	 */
	uploadMeshUniforms(webGL2RenderingContext, shaderProgram) {
		if (this.#wrinkleTileMask !== 0 && this.isKeywordEnabled("skinWrinkle")) {
			webGL2RenderingContext.uniform3fv(shaderProgram.getUniformLocation("wrinkleChannelWeights[0]"), this.#wrinkleChannelWeights);
		}
	}

	//==============================================================================
	// 같은 모형을 섞는 패스에 한 번 더 그릴 재질. (머리카락의 옅은 가장자리)
	//==============================================================================
	/**
	 * @override
	 * @returns { SkinMaterial | null } 재질. (getFringeMaterial 과 같다)
	 * @private
	 */
	readBlendedPassMaterial() {
		return this.getFringeMaterial();
	}

	//==============================================================================
	// 표면 아래 흐림을 받는 재질인지. (피부 부위이고 흐림의 몫이 0 보다 큰 것)
	//==============================================================================
	/**
	 * @override
	 * @returns { boolean } 받으면 true.
	 * @private
	 */
	isSubsurfaceScattered() {
		return this.#shadingMode === SKIN_SHADING_SKIN && this.#subsurfaceAmount * this.getSubsurfaceFactor() > 0;
	}

	//==============================================================================
	// 적용. (LitMaterial.apply 와 같고, 주지 않은 추가 텍스처의 유닛에 1x1 텍스처를 묶는다, 앞의 재질이 묶은 것을 읽지 않게)
	//==============================================================================
	/**
	 * @override
	 * @param { ShaderProgram } [shaderProgram] 유니폼을 넣을 셰이더 프로그램. (use 한 것, 기본은 참조 셰이더)
	 */
	apply(shaderProgram = this.getShaderProgram()) {
		super.apply(shaderProgram);
		const webGL2RenderingContext = shaderProgram.getWebGL2RenderingContext();
		for (const uniformName in SKIN_TEXTURE_UNIT_TABLE) {
			const glTexture = this.#skinTextureTable.get(uniformName);
			if (glTexture !== undefined && glTexture !== null) {
				continue;
			}
			const uniformLocation = shaderProgram.getUniformLocation(uniformName);
			if (uniformLocation === null) {
				continue;
			}
			const textureUnit = SKIN_TEXTURE_UNIT_TABLE[uniformName];
			const fallbackTexture = readFallbackTexture(webGL2RenderingContext, uniformName === "microTexture" || uniformName === "layerNormalTexture");
			webGL2RenderingContext.uniform1i(uniformLocation, textureUnit);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + textureUnit);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, fallbackTexture);
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
	}

	//==============================================================================
	// 스킨 모형 꼴의 피부 유니폼 올리기. (HumanSkinRenderer 가 프로그램이나 재질이 바뀔 때 부른다, 빛과 흔들림의 시각은 그 렌더러가 넣는다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext GL 컨텍스트.
	 * @param { ShaderProgram } shaderProgram use 한 "vanilla/skin" 프로그램.
	 * @private
	 */
	uploadSkinUniforms(webGL2RenderingContext, shaderProgram) {
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("normalStrength"), this.getNormalScale());
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("detailStrength"), this.#detailStrength);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("detailTexelSize"), this.#detailTexelSize);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("cavityStrength"), this.#cavityStrength);
		webGL2RenderingContext.uniform2f(shaderProgram.getUniformLocation("roughnessRange"), this.#roughnessRange[0], this.#roughnessRange[1]);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("specularStrength"), this.#specularStrength);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("sheenStrength"), this.#sheenStrength);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("subsurfaceAmount"), this.#subsurfaceAmount);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("microTiling"), this.#microTiling);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("microStrength"), this.#microStrength);
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("useWrinkleMaps"), this.#isWrinkleUsed ? 1 : 0);
		const wrinkleChannelWeightsLocation = shaderProgram.getUniformLocation("wrinkleChannelWeights[0]");
		if (wrinkleChannelWeightsLocation !== null) {
			webGL2RenderingContext.uniform3fv(wrinkleChannelWeightsLocation, this.#wrinkleChannelWeights);
		}
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("wrinkleTileMask"), this.#wrinkleTileMask);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("wrinkleNormalStrength"), this.#wrinkleNormalStrength);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("wrinkleColorStrength"), this.#wrinkleColorStrength);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("eyeIrisRadius"), this.#eyeIrisRadius);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("eyePupilRadius"), this.#eyePupilRadius);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("eyeIrisDepth"), this.#eyeIrisDepth);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("eyeClosure"), this.#eyeClosure);
		webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("hairSpecularShift"), this.#hairSpecularShift[0], this.#hairSpecularShift[1], 0);
		webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("hairSpecularPower"), this.#hairSpecularPower[0], this.#hairSpecularPower[1], 0);
		webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("hairSpecularIntensity"), this.#hairSpecularIntensity[0], this.#hairSpecularIntensity[1], this.#hairSpecularIntensity[2]);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("hairRootShade"), this.#hairRootShade);
	}
}
