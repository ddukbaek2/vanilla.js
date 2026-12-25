//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { CompareFunction, StencilState, readCompareFunctionIndex } from "./stencilstate.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
/**
 * 면 버리기. (back 은 뒷면을 버림, front 는 앞면을 버림, off 는 양면을 그림)
 * 유니티 셰이더의 Cull Back, Front, Off 와 같다. (three.js 의 side FrontSide, BackSide, DoubleSide 와 거꾸로 짝이다)
 * @example <caption>양면으로 그릴 재질</caption>
 * import { ToonMaterial, CullMode } from "./vanilla.js";
 * const material = new ToonMaterial({ name: "leaf" });
 * material.setCullMode(CullMode.off);
 * if (material.getCullMode() !== CullMode.off) {
 * 	throw new Error("cull mode " + material.getCullMode());
 * }
 * @example <caption>재질을 바꾸지 않고 그리기 하나만 양면으로</caption>
 * import { ToonRenderer, CullMode, MeshBuilder, createLatheGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createLatheGeometry([[0.1, 0], [0.4, 0.1], [0.5, 0.4]], 32), Matrix4.createIdentity(), "#80c0e0", { hasOutline: false });
 * const bowlMesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1.5, 2), Vector3.create(0, 0.2, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(bowlMesh, Matrix4.createIdentity(), { cullMode: CullMode.off });
 * renderer.endFrame();
 */
export const CullMode = System.Object.freeze({
	back: "back", // 뒷면을 버린다. (툰 재질의 처음 값)
	front: "front", // 앞면을 버린다. (뒷면만 그린다)
	off: "off", // 버리지 않고 양면을 그린다. (서술로 지은 LitMaterial 의 처음 값)
});

/**
 * 간접광(바탕빛)을 받는 길. (auto 는 렌더러가 정함, hemisphere 는 하늘과 땅 반구, environment 는 환경맵, probe 는 라이트 프로브, lightmap 은 구운 라이트맵)
 * auto 는 그리기가 라이트맵 자리(꼴의 lightmapIndex)를 가졌으면 라이트맵을, 아니면 장면 빛의 라이트 프로브를, 없으면 환경맵을, 그것도 없으면 반구를 받는다. lightmap 도 같고, probe 는 라이트맵을 건너뛴다. environment 는 라이트 프로브를 건너뛴다. (격자가 닿지 않는 먼 배경, 유니티 Light Probes Off)
 * 유니티 MeshRenderer 의 Receive Global Illumination(Light Probes, Lightmaps) 자리다. 반구 밖의 길은 렌더러가 그 길을 갖춘 판부터 읽는다.
 * @example <caption>정적 배경 재질이 라이트맵을 받게 하기</caption>
 * import { LitMaterial, IndirectSource } from "./vanilla.js";
 * const material = new LitMaterial({ name: "wall" });
 * material.setReceivesIndirect(IndirectSource.lightmap);
 * if (material.getReceivesIndirect() !== IndirectSource.lightmap) {
 * 	throw new Error("indirect " + material.getReceivesIndirect());
 * }
 */
export const IndirectSource = System.Object.freeze({
	auto: "auto", // 렌더러가 정한다. (처음 값)
	hemisphere: "hemisphere", // 하늘과 땅 반구 바탕빛.
	environment: "environment", // 장면 빛의 환경맵. (라이트 프로브는 받지 않는다, 환경맵이 없으면 반구)
	probe: "probe", // 라이트 프로브.
	lightmap: "lightmap", // 구운 라이트맵.
});

// 그리기 차례 값의 범위. (-1 은 셰이딩 모형과 그리기 꼴이 정함, 유니티 Material.renderQueue 와 같은 범위)
const RENDER_QUEUE_FROM_SHADER = -1;
const RENDER_QUEUE_MAXIMUM = 5000;

// 재질이 그리기 차례 값(MaterialBase.getRenderQueue)을 정하지 않았을 때의 값. (유니티 렌더 큐 Geometry, AlphaTest, Transparent)
const RENDER_QUEUE_OPAQUE = 2000; // 불투명한 것.
const RENDER_QUEUE_ALPHA_TEST = 2450; // 그리기 꼴에 alphaCutoff 를 주거나 디졸브를 켠 불투명한 것. (버리기 문이 있는 몸, 순 불투명한 것 뒤)
const RENDER_QUEUE_FAKE_SHADOW = 2500; // 가짜 그림자. (불투명한 것 뒤, 비치는 것 앞, 유니티 렌더 큐 GeometryLast)
const RENDER_QUEUE_TRANSPARENT = 3000; // 비치는 것.

// 섞는 방식으로 받는 값. (ToonBlendMode 의 값, toon/toonmaterial.js 가 이 파일을 불러오므로 그 파일을 되불러오지 않고 값만 둔다)
const BLEND_MODE_VALUES = System.Object.freeze(["alpha", "premultiplied", "additive"]);

// 재질마다 다른 번호를 주는 셈. (렌더러의 프로그램 캐시 열쇠, 0 은 재질 없음)
let nextMaterialId = 1;


//==============================================================================
// 재질 바탕. (모든 셰이딩 모형의 재질이 같이 드는 상태, LitMaterial, SkinMaterial, UnlitMaterial, ToonMaterial 이 상속한다)
// - 그리기 차례(renderQueue), 섞는 방식, 면 버리기, 깊이 시험과 비교와 쓰기, 스텐실, 알파 시험 문턱, 재질 키워드, 셰이더 조각, 그림자 드리움과 받음, 간접광 받는 길, 안개 받음, 번호와 바뀜 차례 번호를 든다.
//   유니티 Material(renderQueue, EnableKeyword), 언리얼 Blend Mode 와 Two Sided, 고도 BaseMaterial3D, three.js Material(side, depthTest, depthWrite, alphaTest) 의 공통 칸과 같은 자리다.
// - 그리기 줄(DrawQueue3D)이 그리기 차례 값(renderQueue)과 그림자 드리움(castsShadow)을 읽는다.
//   셰이더를 든 재질(getShader 가 null 이 아닌 LitMaterial, UnlitMaterial)은 나머지 값(섞는 방식, 면 버리기, 깊이 시험과 쓰기, 알파 시험 문턱, 키워드, 그림자 받음, 안개 받음)도 렌더러가 읽는다. 그리기 꼴이 준 blendMode, alphaCutoff, cullMode 가 재질 값보다 먼저다.
//   스텐실(setStencilState)과 깊이 비교(setDepthCompare)와 면 버리기(setCullMode)는 ToonMaterial 도 렌더러가 읽는다. 그리기 꼴의 stencilState, depthCompare, renderQueue, depthWrite, cullMode 가 재질 값보다 먼저다.
//   스킨 모형 렌더러(SkinnedModelRenderer, HumanSkinRenderer)는 그리기 차례(모델 안의 차례), 스텐실, 깊이 비교, 깊이 쓰기 끔을 읽는다.
//   ToonMaterial 의 나머지 값은 담아 두기만 한다. (툰 그리기는 렌더러와 그리기 꼴(drawMesh 의 options)이 정한다)
// - 셰이더 조각(uniformChunk, surfaceChunk, lightChunk, vertexChunk)과 이름은 생성 때 받고 바뀌지 않는다. (ToonMaterial 이 몸 셰이더에 끼운다, 렌더러가 번호로 프로그램을 캐시한다)
// - 값을 바꾸는 함수는 값이 실제로 바뀔 때만 바뀜 차례 번호(getVersion)를 하나 올린다.
//==============================================================================
/**
 * @example <caption>재질의 그리기 상태를 정하고 바뀜 차례 번호로 다시 올릴지 가르기</caption>
 * import { ToonMaterial, ToonBlendMode, CullMode } from "./vanilla.js";
 * const material = new ToonMaterial({ name: "glass" });
 * const version = material.getVersion();
 * material.setBlendMode(ToonBlendMode.premultiplied);
 * material.setRenderQueue(3000);
 * material.setDepthWrite(false);
 * material.setCullMode(CullMode.off);
 * material.enableKeyword("rimLight");
 * if (material.getVersion() === version || !material.isKeywordEnabled("rimLight")) {
 * 	throw new Error("material state not stored");
 * }
 */
export class MaterialBase extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #id;
	/** @private @type { number } */ #version;
	/** @private @type { string } */ #name;
	/** @private @type { string } */ #uniformChunk;
	/** @private @type { string } */ #surfaceChunk;
	/** @private @type { string } */ #lightChunk;
	/** @private @type { string } */ #vertexChunk;
	/** @private @type { number } */ #renderQueue; // 그리기 차례 값. (-1 이면 셰이딩 모형과 그리기 꼴이 정함)
	/** @private @type { string | null } */ #blendMode; // ToonBlendMode 의 값. (null 이면 섞지 않음, 불투명)
	/** @private @type { string } */ #cullMode;
	/** @private @type { boolean } */ #depthTest;
	/** @private @type { boolean } */ #depthWrite;
	/** @private @type { string } */ #depthCompare; // 깊이 비교. (CompareFunction)
	/** @private @type { StencilState | null } */ #stencilState; // 스텐실 상태. (null 이면 스텐실을 쓰지 않음)
	/** @private @type { number } */ #alphaCutoff; // 알파 시험 문턱. (0 이면 끔)
	/** @private @type { Set<string> } */ #keywordSet;
	/** @private @type { boolean } */ #castsShadow;
	/** @private @type { boolean } */ #receivesShadow;
	/** @private @type { string } */ #receivesIndirect;
	/** @private @type { boolean } */ #receivesFog;
	/** @private @type { number } */ #samplerCount = -1; // 유니폼 조각의 샘플러 수. (처음 물을 때 센다, -1 이면 아직)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } [chunks] - { name, uniformChunk, surfaceChunk, lightChunk, vertexChunk } (없는 칸은 빈 글)
	 */
	constructor(chunks = {}) {
		super();

		this.#id = nextMaterialId;
		nextMaterialId += 1;
		this.#version = 0;
		this.#name = typeof chunks.name === "string" ? chunks.name : "";
		this.#uniformChunk = typeof chunks.uniformChunk === "string" ? chunks.uniformChunk : "";
		this.#surfaceChunk = typeof chunks.surfaceChunk === "string" ? chunks.surfaceChunk : "";
		this.#lightChunk = typeof chunks.lightChunk === "string" ? chunks.lightChunk : "";
		this.#vertexChunk = typeof chunks.vertexChunk === "string" ? chunks.vertexChunk : "";
		this.#renderQueue = RENDER_QUEUE_FROM_SHADER;
		this.#blendMode = null;
		this.#cullMode = CullMode.back;
		this.#depthTest = true;
		this.#depthWrite = true;
		this.#depthCompare = CompareFunction.lessEqual;
		this.#stencilState = null;
		this.#alphaCutoff = 0;
		this.#keywordSet = new System.Set();
		this.#castsShadow = true;
		this.#receivesShadow = true;
		this.#receivesIndirect = IndirectSource.auto;
		this.#receivesFog = true;
	}

	//==============================================================================
	// 셰이딩 모형마다의 처음 값 넣기. (상속한 재질의 생성자가 부른다, 바뀜 차례 번호를 올리지 않는다)
	//==============================================================================
	/**
	 * @param { string } cullMode - 처음 면 버리기. (CullMode)
	 * @param { boolean } receivesFog - 처음 안개 받음.
	 * @private
	 */
	initializeDefaults(cullMode, receivesFog) {
		this.#cullMode = cullMode;
		this.#receivesFog = receivesFog;
	}

	//==============================================================================
	// 다른 재질의 상태 베끼기. (번호와 바뀜 차례 번호는 그대로, 사본을 만드는 상속한 재질이 부른다)
	//==============================================================================
	/**
	 * @param { MaterialBase } source - 베낄 재질.
	 * @private
	 */
	copyMaterialBaseFrom(source) {
		this.#name = source.#name;
		this.#uniformChunk = source.#uniformChunk;
		this.#surfaceChunk = source.#surfaceChunk;
		this.#lightChunk = source.#lightChunk;
		this.#vertexChunk = source.#vertexChunk;
		this.#samplerCount = source.#samplerCount;
		this.#renderQueue = source.#renderQueue;
		this.#blendMode = source.#blendMode;
		this.#cullMode = source.#cullMode;
		this.#depthTest = source.#depthTest;
		this.#depthWrite = source.#depthWrite;
		this.#depthCompare = source.#depthCompare;
		this.#stencilState = source.#stencilState;
		this.#alphaCutoff = source.#alphaCutoff;
		this.#keywordSet = new System.Set(source.#keywordSet);
		this.#castsShadow = source.#castsShadow;
		this.#receivesShadow = source.#receivesShadow;
		this.#receivesIndirect = source.#receivesIndirect;
		this.#receivesFog = source.#receivesFog;
	}

	//==============================================================================
	// 값이 바뀜. (바뀜 차례 번호를 하나 올린다)
	//==============================================================================
	/**
	 * @private
	 */
	markChanged() {
		this.#version += 1;
	}

	//==============================================================================
	// 번호 반환. (재질마다 다르다, 1 부터)
	//==============================================================================
	/**
	 * @returns { number } 재질 번호.
	 */
	getId() {
		return this.#id;
	}

	//==============================================================================
	// 바뀜 차례 번호 반환. (생성 때 0, 값을 바꾸는 함수가 값을 바꿀 때마다 하나 커진다)
	// - 렌더러가 재질 블록을 다시 올릴지 가를 때 쓴다. (지난번에 본 번호와 다르면 다시 올린다)
	//==============================================================================
	/**
	 * @returns { number } 바뀜 차례 번호.
	 * @example
	 * import { ToonMaterial } from "./vanilla.js";
	 * const material = new ToonMaterial();
	 * material.setAlphaCutoff(0.5);
	 * material.setAlphaCutoff(0.5);
	 * if (material.getVersion() !== 1) {
	 * 	throw new Error("version " + material.getVersion());
	 * }
	 */
	getVersion() {
		return this.#version;
	}

	//==============================================================================
	// 이름 반환. (알림 글에 쓴다)
	//==============================================================================
	/**
	 * @returns { string } 이름. (주지 않았으면 빈 글)
	 */
	getName() {
		return this.#name;
	}

	//==============================================================================
	// 유니폼 조각 반환.
	//==============================================================================
	/**
	 * @returns { string } 유니폼 조각. (없으면 빈 글)
	 */
	getUniformChunk() {
		return this.#uniformChunk;
	}

	//==============================================================================
	// 표면 조각 반환.
	//==============================================================================
	/**
	 * @returns { string } 표면 조각. (없으면 빈 글)
	 */
	getSurfaceChunk() {
		return this.#surfaceChunk;
	}

	//==============================================================================
	// 빛 조각 반환.
	//==============================================================================
	/**
	 * @returns { string } 빛 조각. (없으면 빈 글)
	 */
	getLightChunk() {
		return this.#lightChunk;
	}

	//==============================================================================
	// 정점 조각 반환.
	//==============================================================================
	/**
	 * @returns { string } 정점 조각. (없으면 빈 글)
	 */
	getVertexChunk() {
		return this.#vertexChunk;
	}

	//==============================================================================
	// 재질이 든 셰이더 반환. (null 이면 렌더러의 셰이더로 그린다, ToonMaterial 과 재질 없는 그리기는 툰)
	// - 셰이딩 모형을 새로 짓는 재질은 이것을 덮어써 자기 Shader 를 준다. (LitMaterial, UnlitMaterial 을 상속하면 그 셰이더와 값을 그대로 받는다)
	//==============================================================================
	/**
	 * @returns { Shader | null } 셰이더.
	 * @example
	 * import { LitMaterial, ToonMaterial } from "./vanilla.js";
	 * if (new LitMaterial().getShader().getName() !== "vanilla/litMesh" || new ToonMaterial().getShader() !== null) {
	 * 	throw new Error("unexpected shader");
	 * }
	 */
	getShader() {
		return null;
	}

	//==============================================================================
	// 불투명도 반환. (그리기 꼴의 alpha 에 곱한다, 셰이더를 든 재질이 덮어쓴다)
	//==============================================================================
	/**
	 * @returns { number } 불투명도. (0 ~ 1, 바탕은 늘 1)
	 */
	getOpacity() {
		return 1;
	}

	//==============================================================================
	// 메시 꼴 그리기의 재질 블록에 곱할 불투명도. (LitMaterial 이 덮어쓴다, 비치는 것인지는 getOpacity 로 가른다)
	//==============================================================================
	/**
	 * @returns { number } 불투명도. (0 ~ 1, 바탕은 getOpacity 와 같다)
	 * @private
	 */
	readMeshOpacity() {
		return this.getOpacity();
	}

	//==============================================================================
	// 메시 꼴 그리기가 바탕색 텍스처와 꼭짓점 색의 알파를 읽지 않는지. (LitMaterial 이 덮어쓴다, 모형 파일이 불투명으로 정한 재질)
	//==============================================================================
	/**
	 * @returns { boolean } 읽지 않으면 true. (기본 false)
	 * @private
	 */
	isMeshAlphaIgnored() {
		return false;
	}

	//==============================================================================
	// 메시 꼴 그리기의 알파 시험 문턱. (그리기 꼴이 alphaCutoff 를 주지 않았을 때, 셰이더를 든 재질이 덮어쓸 수 있다)
	//==============================================================================
	/**
	 * @returns { number } 알파 시험 문턱. (0 이면 끔)
	 * @private
	 */
	readMeshAlphaCutoff() {
		return this.getAlphaCutoff();
	}

	//==============================================================================
	// 메시 꼴 그리기의 그림자 꿰뚫음 계수. (그리기 꼴이 shadowExtinction 을 주지 않았을 때, 값을 가진 재질이 덮어쓴다, LitMaterial)
	//==============================================================================
	/**
	 * @returns { number } 계수. (1 / 월드 거리, 0 이면 끔)
	 * @private
	 */
	readMeshShadowExtinction() {
		return 0;
	}

	//==============================================================================
	// 메시 꼴 그리기가 묶을 텍스처 목록. (셰이더를 든 재질이 덮어쓴다, 셰이더의 내장 샘플러가 아닌 이름은 유니폼 조각이 선언한 것으로 보고 빈 유닛에 묶는다)
	//==============================================================================
	/**
	 * @returns { Array<Array<any>> } [유니폼 이름, 텍스처] 의 목록.
	 * @private
	 */
	readMeshTextureList() {
		return [];
	}

	//==============================================================================
	// 메시 꼴이 선형 색 공간에서도 풀어야 할 색 텍스처가 있는지. (LitMaterial 이 덮어쓴다, 모형 파일의 그림을 값 그대로 올린 것)
	//==============================================================================
	/**
	 * @returns { boolean } 있으면 true. (기본 false)
	 * @private
	 */
	hasMeshEncodedColorTexture() {
		return false;
	}

	//==============================================================================
	// 재질이 지은 텍스처의 품질 다시 걸기. (LitMaterial 이 덮어쓴다, 메시 꼴 그리기 앞에 렌더러가 부른다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - GL 컨텍스트.
	 * @private
	 */
	applyMeshTextureQuality(webGL2RenderingContext) {
	}

	//==============================================================================
	// 메시 꼴 재질 블록의 재질 칸 쓰기. (셰이더를 든 재질이 덮어쓴다, 자리는 meshshaders.js 의 MeshDrawMaterial)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 재질 블록 값.
	 * @private
	 */
	writeMeshMaterialBlock(values) {
	}

	//==============================================================================
	// 재질 블록에 담지 못하는 재질의 유니폼 올리기. (메시 꼴 몸 그리기마다 렌더러가 텍스처를 묶은 뒤 부른다, 셰이더를 든 재질이 덮어쓴다)
	// - 렌더러가 쓰는 이름(빛, 그림자, 행렬)은 여기서 쓰지 않는다. (렌더러는 그 값을 기억해 두고 같으면 다시 올리지 않는다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - GL 컨텍스트.
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @private
	 */
	uploadMeshUniforms(webGL2RenderingContext, shaderProgram) {
	}

	//==============================================================================
	// 같은 모형을 섞는 패스에 한 번 더 그릴 재질. (그리기 줄의 addSkinnedModel 이 비치는 것으로 같이 담는다, SkinMaterial 의 머리카락이 덮어쓴다)
	//==============================================================================
	/**
	 * @returns { MaterialBase | null } 재질. (없으면 null, 바탕은 늘 null)
	 * @private
	 */
	readBlendedPassMaterial() {
		return null;
	}

	//==============================================================================
	// 표면 아래 흐림을 받는 재질인지. (셰이더가 ShaderPass.subsurface 를 내는 재질이 덮어쓴다, 그리기 줄이 그 패스에 그릴 것을 고른다)
	//==============================================================================
	/**
	 * @returns { boolean } 받으면 true. (바탕은 늘 false)
	 * @private
	 */
	isSubsurfaceScattered() {
		return false;
	}

	//==============================================================================
	// 유니폼 조각이 선언한 샘플러 수. (렌더러가 몸 조각 셰이더의 샘플러 한도를 셀 때 쓴다, 툰은 TOON_MAXIMUM_SOLID_SAMPLERS)
	// - 주석을 빼고 uniform 선언 가운데 형식이 sampler 인 것(sampler2D, samplerCube, isampler2D 같은 것)을 센다. 배열은 원소 수다.
	// - 쓰지 않는 선언도 센다. (셰이더 컴파일러가 빼 줄지는 기기마다 달라 어느 기기에서나 같게 센다)
	//==============================================================================
	/**
	 * @returns { number } 샘플러 수. (없으면 0)
	 * @example
	 * import { ToonMaterial } from "./vanilla.js";
	 * const material = new ToonMaterial({ name: "stripes", uniformChunk: "uniform sampler2D stripeTexture;\nuniform sampler2D noiseTextures[2];\nuniform float stripeShift;\n" });
	 * if (material.getSamplerCount() !== 3) {
	 * 	throw new Error("sampler count " + material.getSamplerCount());
	 * }
	 */
	getSamplerCount() {
		if (this.#samplerCount < 0) {
			this.#samplerCount = readSamplerCount(this.getUniformChunk());
		}
		return this.#samplerCount;
	}

	//==============================================================================
	// 그리기 차례 값 설정. (-1 이면 셰이딩 모형과 그리기 꼴이 정함)
	// - 유니티 Material.renderQueue 와 같은 값이다. 배경 1000, 불투명 2000, 알파 시험 2450, 비치는 것 3000, 겹쳐 그리기 4000 꼴로 쓴다.
	// - 정수로 자르고 -1 ~ 5000 안으로 넣는다. 수가 아니면 -1 이다. 그리기 꼴의 renderQueue 가 재질 값보다 먼저다.
	//==============================================================================
	/**
	 * @param { number } renderQueue - 그리기 차례 값.
	 * @example
	 * import { ToonMaterial } from "./vanilla.js";
	 * const material = new ToonMaterial();
	 * material.setRenderQueue(2450.7);
	 * if (material.getRenderQueue() !== 2450) {
	 * 	throw new Error("render queue " + material.getRenderQueue());
	 * }
	 */
	setRenderQueue(renderQueue) {
		const safeRenderQueue = readRenderQueueValue(renderQueue);
		if (safeRenderQueue === this.#renderQueue) {
			return;
		}
		this.#renderQueue = safeRenderQueue;
		this.markChanged();
	}

	//==============================================================================
	// 그리기 차례 값 반환.
	//==============================================================================
	/**
	 * @returns { number } 그리기 차례 값. (-1 이면 셰이딩 모형과 그리기 꼴이 정함)
	 */
	getRenderQueue() {
		return this.#renderQueue;
	}

	//==============================================================================
	// 섞는 방식 설정. (null 이면 섞지 않음, 불투명)
	// - ToonBlendMode 의 값이 아니면 바꾸지 않는다.
	//==============================================================================
	/**
	 * @param { string | null } blendMode - 섞는 방식. (ToonBlendMode 의 값이나 null)
	 */
	setBlendMode(blendMode) {
		if (blendMode !== null && !BLEND_MODE_VALUES.includes(blendMode)) {
			return;
		}
		if (blendMode === this.#blendMode) {
			return;
		}
		this.#blendMode = blendMode;
		this.markChanged();
	}

	//==============================================================================
	// 섞는 방식 반환.
	//==============================================================================
	/**
	 * @returns { string | null } 섞는 방식. (ToonBlendMode 의 값, 섞지 않으면 null)
	 */
	getBlendMode() {
		return this.#blendMode;
	}

	//==============================================================================
	// 면 버리기 설정. (CullMode 의 값이 아니면 바꾸지 않는다)
	//==============================================================================
	/**
	 * @param { string } cullMode - 면 버리기. (CullMode)
	 */
	setCullMode(cullMode) {
		if (!System.Object.values(CullMode).includes(cullMode) || cullMode === this.#cullMode) {
			return;
		}
		this.#cullMode = cullMode;
		this.markChanged();
	}

	//==============================================================================
	// 굽는 도구가 쓸 재질 값 읽기. (LightBakeScene 이 부른다, 처음은 바탕색 흰색을 그대로 튕기는 면이다)
	// - 게임이 넓힌 재질은 이 함수를 덮어써 조각이 바꾸는 색과 빛남을 굽기에도 전한다. (유니티 셰이더의 Meta 패스 자리)
	//==============================================================================
	/**
	 * @returns { object } { baseColor 선형 [r, g, b], emissive 선형 [r, g, b], metallic, roughness, model ("lit" 은 금속과 거칠기로 튕길 몫을 셈하고, "lambert" 는 바탕색을 그대로 튕기고, "unlit" 은 튕기지 않고 빛남만 낸다) }
	 */
	readLightBakeMaterial() {
		return { baseColor: [1, 1, 1], emissive: [0, 0, 0], metallic: 0, roughness: 1, model: "lambert" };
	}

	//==============================================================================
	// 면 버리기 반환.
	//==============================================================================
	/**
	 * @returns { string } 면 버리기. (CullMode, 처음 값은 back, 서술로 지은 LitMaterial 은 off)
	 */
	getCullMode() {
		return this.#cullMode;
	}

	//==============================================================================
	// 깊이 시험 설정. (처음 true)
	//==============================================================================
	/**
	 * @param { boolean } depthTest - 깊이 시험을 할지.
	 */
	setDepthTest(depthTest) {
		const safeDepthTest = depthTest === true;
		if (safeDepthTest === this.#depthTest) {
			return;
		}
		this.#depthTest = safeDepthTest;
		this.markChanged();
	}

	//==============================================================================
	// 깊이 시험 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 깊이 시험을 하는지.
	 */
	getDepthTest() {
		return this.#depthTest;
	}

	//==============================================================================
	// 깊이 쓰기 설정. (처음 true, 비치는 재질은 흔히 끈다)
	//==============================================================================
	/**
	 * @param { boolean } depthWrite - 깊이를 쓸지.
	 */
	setDepthWrite(depthWrite) {
		const safeDepthWrite = depthWrite === true;
		if (safeDepthWrite === this.#depthWrite) {
			return;
		}
		this.#depthWrite = safeDepthWrite;
		this.markChanged();
	}

	//==============================================================================
	// 깊이 쓰기 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 깊이를 쓰는지.
	 */
	getDepthWrite() {
		return this.#depthWrite;
	}

	//==============================================================================
	// 깊이 비교 설정. (처음 lessEqual, CompareFunction 의 값이 아니면 바꾸지 않는다)
	// - 그리는 화소의 깊이를 판의 깊이와 견준다. greater 는 가려진 자리만, always 는 늘 그린다. (유니티 ZTest)
	// - 깊이 시험을 끄면(setDepthTest(false)) 보지 않는다. 그림자 깊이 판과 선의 판에는 걸지 않는다.
	// - ToonMaterial 도 렌더러가 읽는다. 그리기 꼴의 depthCompare 가 먼저다.
	//==============================================================================
	/**
	 * @param { string } depthCompare - 깊이 비교. (CompareFunction)
	 * @example <caption>가려진 자리에만 비치는 실루엣 재질</caption>
	 * import { UnlitMaterial, CompareFunction, ToonBlendMode } from "./vanilla.js";
	 * const material = new UnlitMaterial({ name: "silhouette" });
	 * material.setBlendMode(ToonBlendMode.alpha);
	 * material.setDepthCompare(CompareFunction.greater);
	 * const version = material.getVersion();
	 * material.setDepthCompare("farther");
	 * if (material.getDepthCompare() !== CompareFunction.greater || material.getVersion() !== version) {
	 * 	throw new Error("depth compare " + material.getDepthCompare());
	 * }
	 */
	setDepthCompare(depthCompare) {
		if (readCompareFunctionIndex(depthCompare) < 0 || depthCompare === this.#depthCompare) {
			return;
		}
		this.#depthCompare = depthCompare;
		this.markChanged();
	}

	//==============================================================================
	// 깊이 비교 반환.
	//==============================================================================
	/**
	 * @returns { string } 깊이 비교. (CompareFunction, 처음 lessEqual)
	 */
	getDepthCompare() {
		return this.#depthCompare;
	}

	//==============================================================================
	// 스텐실 상태 설정. (처음 null, null 이면 스텐실을 견주지도 바꾸지도 않는다)
	// - 몸과 바깥선 껍데기에 같이 걸린다. 그리기 꼴의 stencilState 가 먼저다. 판에 스텐실이 있어야 한다. (StencilState 머리말)
	// - ToonMaterial 도 렌더러가 읽는다. StencilState 가 아니면 null 로 본다. 유니티 재질의 _StencilRef, _StencilComp 칸과 같은 자리다.
	//==============================================================================
	/**
	 * @param { StencilState | null } stencilState - 스텐실 상태.
	 * @example <caption>그린 자리에 스텐실 7 을 남기는 재질</caption>
	 * import { LitMaterial, StencilState, StencilOperation } from "./vanilla.js";
	 * const material = new LitMaterial({ name: "portal" });
	 * material.setStencilState(new StencilState({ reference: 7, passOperation: StencilOperation.replace }));
	 * if (material.getStencilState().reference !== 7) {
	 * 	throw new Error("stencil reference " + material.getStencilState().reference);
	 * }
	 * material.setStencilState(null);
	 */
	setStencilState(stencilState) {
		const safeStencilState = stencilState instanceof StencilState ? stencilState : null;
		if (safeStencilState === this.#stencilState) {
			return;
		}
		this.#stencilState = safeStencilState;
		this.markChanged();
	}

	//==============================================================================
	// 스텐실 상태 반환.
	//==============================================================================
	/**
	 * @returns { StencilState | null } 스텐실 상태. (처음 null)
	 */
	getStencilState() {
		return this.#stencilState;
	}

	//==============================================================================
	// 알파 시험 문턱 설정. (0 이면 끔, 알파가 문턱보다 작은 조각을 버린다)
	// - 0 ~ 1 안으로 넣는다. 수가 아니면 0 이다. (유니티 _ALPHATEST_ON 과 _Cutoff, 언리얼 Masked 의 Opacity Mask Clip Value 자리)
	//==============================================================================
	/**
	 * @param { number } alphaCutoff - 알파 시험 문턱. (0 ~ 1)
	 */
	setAlphaCutoff(alphaCutoff) {
		const safeAlphaCutoff = System.Number.isFinite(alphaCutoff) ? System.Math.max(0, System.Math.min(1, alphaCutoff)) : 0;
		if (safeAlphaCutoff === this.#alphaCutoff) {
			return;
		}
		this.#alphaCutoff = safeAlphaCutoff;
		this.markChanged();
	}

	//==============================================================================
	// 알파 시험 문턱 반환.
	//==============================================================================
	/**
	 * @returns { number } 알파 시험 문턱. (0 이면 끔)
	 */
	getAlphaCutoff() {
		return this.#alphaCutoff;
	}

	//==============================================================================
	// 재질 키워드 켜기. (셰이딩 모형의 셰이더 변형을 고르는 이름, 유니티 Material.EnableKeyword 와 같다)
	// - 빈 글이나 글이 아닌 것은 받지 않는다.
	//==============================================================================
	/**
	 * @param { string } keyword - 켤 키워드.
	 * @example
	 * import { ToonMaterial } from "./vanilla.js";
	 * const material = new ToonMaterial();
	 * material.enableKeyword("normalMap");
	 * material.enableKeyword("alphaTest");
	 * material.disableKeyword("normalMap");
	 * if (material.readKeywordList().join(",") !== "alphaTest") {
	 * 	throw new Error("keywords " + material.readKeywordList().join(","));
	 * }
	 */
	enableKeyword(keyword) {
		if (typeof keyword !== "string" || keyword === "" || this.#keywordSet.has(keyword)) {
			return;
		}
		this.#keywordSet.add(keyword);
		this.markChanged();
	}

	//==============================================================================
	// 재질 키워드 끄기. (켜지 않은 키워드면 아무것도 하지 않는다)
	//==============================================================================
	/**
	 * @param { string } keyword - 끌 키워드.
	 */
	disableKeyword(keyword) {
		if (!this.#keywordSet.has(keyword)) {
			return;
		}
		this.#keywordSet.delete(keyword);
		this.markChanged();
	}

	//==============================================================================
	// 재질 키워드가 켜졌는지 반환.
	//==============================================================================
	/**
	 * @param { string } keyword - 볼 키워드.
	 * @returns { boolean } 켜졌으면 true.
	 */
	isKeywordEnabled(keyword) {
		return this.#keywordSet.has(keyword);
	}

	//==============================================================================
	// 켠 재질 키워드 목록 읽기. (이름 차례로 늘어놓은 새 배열)
	//==============================================================================
	/**
	 * @returns { Array<string> } 켠 키워드. (없으면 빈 배열)
	 */
	readKeywordList() {
		return [...this.#keywordSet].sort();
	}

	//==============================================================================
	// 그림자 드리움 설정. (처음 true)
	//==============================================================================
	/**
	 * @param { boolean } castsShadow - 그림자 판에 그릴지.
	 */
	setCastsShadow(castsShadow) {
		const safeCastsShadow = castsShadow === true;
		if (safeCastsShadow === this.#castsShadow) {
			return;
		}
		this.#castsShadow = safeCastsShadow;
		this.markChanged();
	}

	//==============================================================================
	// 그림자 드리움 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 그림자 판에 그리는지.
	 */
	getCastsShadow() {
		return this.#castsShadow;
	}

	//==============================================================================
	// 그림자 받음 설정. (처음 true)
	//==============================================================================
	/**
	 * @param { boolean } receivesShadow - 그림자를 받을지.
	 */
	setReceivesShadow(receivesShadow) {
		const safeReceivesShadow = receivesShadow === true;
		if (safeReceivesShadow === this.#receivesShadow) {
			return;
		}
		this.#receivesShadow = safeReceivesShadow;
		this.markChanged();
	}

	//==============================================================================
	// 그림자 받음 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 그림자를 받는지.
	 */
	getReceivesShadow() {
		return this.#receivesShadow;
	}

	//==============================================================================
	// 간접광 받는 길 설정. (IndirectSource 의 값이 아니면 바꾸지 않는다)
	//==============================================================================
	/**
	 * @param { string } receivesIndirect - 간접광 받는 길. (IndirectSource)
	 */
	setReceivesIndirect(receivesIndirect) {
		if (!System.Object.values(IndirectSource).includes(receivesIndirect) || receivesIndirect === this.#receivesIndirect) {
			return;
		}
		this.#receivesIndirect = receivesIndirect;
		this.markChanged();
	}

	//==============================================================================
	// 간접광 받는 길 반환.
	//==============================================================================
	/**
	 * @returns { string } 간접광 받는 길. (IndirectSource, 처음 auto)
	 */
	getReceivesIndirect() {
		return this.#receivesIndirect;
	}

	//==============================================================================
	// 안개 받음 설정.
	//==============================================================================
	/**
	 * @param { boolean } receivesFog - 안개를 받을지.
	 */
	setReceivesFog(receivesFog) {
		const safeReceivesFog = receivesFog === true;
		if (safeReceivesFog === this.#receivesFog) {
			return;
		}
		this.#receivesFog = safeReceivesFog;
		this.markChanged();
	}

	//==============================================================================
	// 안개 받음 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 안개를 받는지. (처음 값은 LitMaterial 과 UnlitMaterial 이 true, ToonMaterial 이 false)
	 */
	getReceivesFog() {
		return this.#receivesFog;
	}
}


//==============================================================================
// 그리기 차례 값 맞추기. (정수로 자르고 -1 ~ 5000 안으로, 수가 아니면 -1, 재질의 setRenderQueue 와 그리기 꼴의 renderQueue 가 같이 쓴다)
//==============================================================================
/**
 * @param { any } renderQueue - 받은 값.
 * @returns { number } 그리기 차례 값. (-1 이면 정하지 않음)
 */
export function readRenderQueueValue(renderQueue) {
	return System.Number.isFinite(renderQueue) ? System.Math.max(RENDER_QUEUE_FROM_SHADER, System.Math.min(RENDER_QUEUE_MAXIMUM, System.Math.trunc(renderQueue))) : RENDER_QUEUE_FROM_SHADER;
}

//==============================================================================
// 그리기 하나의 그리기 차례 값 읽기. (그리기 꼴이 정한 값, 없으면 재질이 정한 값, 그것도 없으면 그리기 꼴의 갈래로)
// - 그리기 꼴의 renderQueue 와 재질의 setRenderQueue 로 정한 값(0 ~ 5000)이 먼저다. 둘 다 정하지 않았으면(-1) 비치는 것 3000, 알파 시험이나 디졸브 2450, 불투명한 것 2000 이다.
// - 가짜 그림자(isFakeShadow)는 그리기 꼴이 정한 값, 없으면 2500 이다. (재질의 값은 그 재질로 그리는 몸의 것이라 보지 않는다)
// - 불투명한 것과 비치는 것을 가르는 것은 그대로 그리기 꼴이다. (값은 각 목록 안의 차례만 정한다, 불투명한 것은 값, 셰이더, 재질, 모형, 텍스처 차례, 비치는 것은 값 다음에 먼 것부터)
//==============================================================================
/**
 * @param { number } drawRenderQueue - 그리기 꼴이 정한 값. (-1 이면 정하지 않음)
 * @param { object | null } material - 그리기 꼴의 재질. (MaterialBase 를 상속한 것이나 null)
 * @param { boolean } isTransparent - 비치는 것인지.
 * @param { boolean } isDiscarding - 몸에 버리기 문이 있는지. (꼴의 alphaCutoff 가 0 보다 크거나 디졸브를 켠 것)
 * @param { boolean } isFakeShadow - 가짜 그림자인지.
 * @returns { number } 그리기 차례 값.
 */
export function readItemRenderQueue(drawRenderQueue, material, isTransparent, isDiscarding, isFakeShadow) {
	if (isFakeShadow) {
		return drawRenderQueue >= 0 ? drawRenderQueue : RENDER_QUEUE_FAKE_SHADOW;
	}
	const renderQueue = drawRenderQueue >= 0 ? drawRenderQueue : (material !== null ? material.getRenderQueue() : -1);
	if (renderQueue >= 0) {
		return renderQueue;
	}
	if (isTransparent) {
		return RENDER_QUEUE_TRANSPARENT;
	}
	return isDiscarding ? RENDER_QUEUE_ALPHA_TEST : RENDER_QUEUE_OPAQUE;
}

//==============================================================================
// 그리기 하나의 면 버리기 읽기. (그리기 꼴의 cullMode, 주지 않았으면 재질의 것, 재질도 없으면 back)
// - 몸, 그림자 깊이, 가짜 그림자, 선의 판이 모두 이것으로 고른다. CullMode 의 값이 아니면 주지 않은 것으로 본다.
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { string } 면 버리기. (CullMode)
 * @private
 */
export function readDrawCullMode(options) {
	const cullMode = options.cullMode;
	if (cullMode === CullMode.back || cullMode === CullMode.front || cullMode === CullMode.off) {
		return cullMode;
	}
	const material = options.material;
	return material !== undefined && material !== null ? material.getCullMode() : CullMode.back;
}

//==============================================================================
// GLSL 글의 sampler 유니폼 수 세기. (MaterialBase.getSamplerCount)
//==============================================================================
/**
 * @param { string } source - 유니폼 조각.
 * @returns { number } 샘플러 수. (배열은 원소 수, 원소 수를 수로 읽지 못하면 하나)
 */
function readSamplerCount(source) {
	const text = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
	let count = 0;
	for (const match of text.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+([^;{]+);/g)) {
		if (!/^[iu]?sampler/.test(match[1])) {
			continue;
		}
		for (const declarator of match[2].split(",")) {
			const sizeMatch = /\[\s*(\d+)\s*\]/.exec(declarator);
			count += sizeMatch !== null ? System.Number(sizeMatch[1]) : 1;
		}
	}
	return count;
}
