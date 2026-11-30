//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


/**
 * @example <caption>표면 조각으로 줄무늬를 넣고 텍스처와 유니폼을 그리기마다 넘기기</caption>
 * import { ToonRenderer, ToonMaterial, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const material = new ToonMaterial({
 * 	name: "stripe",
 * 	uniformChunk: "uniform sampler2D stripeTexture;\nuniform float stripeShift;\n",
 * 	surfaceChunk: `void applySurface(inout ToonSurface surface) {
 * 		float stripe = texture(stripeTexture, vec2(surface.localPosition.y * 4.0 + stripeShift, 0.5)).r;
 * 		surface.baseColor *= mix(0.5, 1.0, stripe);
 * 	}`,
 * });
 * const stripeTexture = renderer.createTexture({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]) }, { isMipmapped: false, isColorData: false });
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#80c0e0", { hasOutline: true });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), {
 * 	material: material,
 * 	textures: { stripeTexture: stripeTexture },
 * 	onBeforeDraw: (program, context) => context.uniform1f(program.getUniformLocation("stripeShift"), 0.25),
 * });
 * renderer.endFrame();
 * @exampleImage toon-material.webp
 */


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 인스턴스 꼴에 넣을 수 있는 사용자 어트리뷰트 수의 상한. (어트리뷰트 자리 13, 14, 15)
export const TOON_MAXIMUM_INSTANCE_ATTRIBUTES = 3;

// 사용자 인스턴스 어트리뷰트의 첫 자리.
export const TOON_FIRST_INSTANCE_ATTRIBUTE_LOCATION = 13;

// 인스턴스 꼴에서 엔진이 모형 행렬로 읽는 이름. (수 16)
export const TOON_INSTANCE_MATRIX_NAME = "instanceMatrix";

// 인스턴스 꼴에서 엔진이 곱하는 색으로 읽는 이름. (수 4)
export const TOON_INSTANCE_TINT_NAME = "instanceTint";

// 인스턴스 꼴에서 화면 공간 바깥선이 인스턴스마다의 선 번호로 읽는 이름. (수 1, 1 ~ TOON_SCREEN_OUTLINE_MAXIMUM_LINE_ID)
export const TOON_INSTANCE_LINE_ID_NAME = "instanceLineId";

// 선 번호 어트리뷰트의 자리. (사용자 어트리뷰트의 마지막 자리, 선의 판 셰이더가 이 자리에서 읽는다)
export const TOON_INSTANCE_LINE_ID_LOCATION = TOON_FIRST_INSTANCE_ATTRIBUTE_LOCATION + TOON_MAXIMUM_INSTANCE_ATTRIBUTES - 1;

/**
 * 섞는 방식. (alpha 는 곧은 알파 SRC_ALPHA, premultiplied 는 미리 곱한 알파 ONE, additive 는 더하기 ONE, ONE)
 * @example <caption>빛나는 고리를 더하기로 섞기</caption>
 * import { ToonRenderer, ToonBlendMode, MeshBuilder, createTorusGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createTorusGeometry(0.5, 0.05, 8, 32), Matrix4.createIdentity(), "#40c0ff", { glow: 1, isUnlit: true, hasOutline: false });
 * const ringMesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(ringMesh, Matrix4.createIdentity(), { blendMode: ToonBlendMode.additive, alpha: 0.8 });
 * renderer.endFrame();
 */
export const ToonBlendMode = System.Object.freeze({
	alpha: "alpha", // 곧은 알파. (SRC_ALPHA, ONE_MINUS_SRC_ALPHA)
	premultiplied: "premultiplied", // 미리 곱한 알파. (ONE, ONE_MINUS_SRC_ALPHA)
	additive: "additive", // 더하기. (ONE, ONE)
});

/**
 * 매트캡을 섞는 방식. (multiply 는 색에 곱함, add 는 색에 더함, 유니티 툰 셰이더의 MatCap 섞기와 같다)
 * @example <caption>매트캡을 더해 금속 빛 내기</caption>
 * import { ToonRenderer, ToonMatcapBlend, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const matcapTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([40, 40, 48, 255, 255, 255, 255, 255, 40, 40, 48, 255, 120, 120, 140, 255]) }, { isMipmapped: false, isRepeated: false });
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createIdentity(), "#c0a060", { hasOutline: true });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { matcapTexture: matcapTexture, matcapStrength: 0.6, matcapBlend: ToonMatcapBlend.add });
 * renderer.endFrame();
 */
export const ToonMatcapBlend = System.Object.freeze({
	multiply: "multiply", // 색에 곱한다.
	add: "add", // 색에 더한다.
});

/**
 * 그늘 색 텍스처를 쓰는 방식. (multiply 는 그늘 쪽 바탕색에 텍셀을 곱함, replace 는 그늘 쪽 바탕색을 텍셀로 바꿈)
 * multiply 는 길티기어 Xrd 의 틴트 텍스처(그늘에서 얼마나 어두워지는지), replace 는 유니티 툰 셰이더의 1st Shade Map 과 lilToon 의 그늘 색 텍스처(그늘 색을 그림으로) 꼴이다.
 * replace 로 유니티 툰 셰이더처럼 쓰려면 그늘 램프의 그늘 단 색을 밝게 두어 텍스처 색이 그대로 보이게 한다.
 * @example <caption>그늘 쪽만 붉은 기를 곱하기</caption>
 * import { ToonRenderer, ToonShadeColorBlend, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const shadeColorTexture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([230, 150, 170, 255]) }, { isMipmapped: false });
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createIdentity(), "#f0d8c8", { hasOutline: true });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { shadeColorTexture: shadeColorTexture, shadeColorBlend: ToonShadeColorBlend.multiply });
 * renderer.endFrame();
 * renderer.deleteTexture(shadeColorTexture);
 */
export const ToonShadeColorBlend = System.Object.freeze({
	multiply: "multiply", // 그늘 쪽 바탕색에 텍셀을 곱한다.
	replace: "replace", // 그늘 쪽 바탕색을 텍셀로 바꾼다.
});

/**
 * 인스턴스 버퍼의 쓰임. (static 은 한 번 올리고 오래 그림, dynamic 은 자주 고침)
 * @example <caption>매 프레임 고칠 인스턴스 버퍼 짓기</caption>
 * import { ToonRenderer, ToonBufferUsage, Matrix4 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }]);
 * const data = new Float32Array(16 * 2);
 * data.set(Matrix4.createTranslation(-1, 0, 0).getElements(), 0);
 * data.set(Matrix4.createTranslation(1, 0, 0).getElements(), 16);
 * const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data, ToonBufferUsage.dynamic);
 * data.set(Matrix4.createTranslation(1, 0.5, 0).getElements(), 16);
 * renderer.updateInstanceBuffer(instanceBuffer, data);
 */
export const ToonBufferUsage = System.Object.freeze({
	static: "static", // 한 번 올려 오래 쓴다. (STATIC_DRAW)
	dynamic: "dynamic", // 자주 고친다. (DYNAMIC_DRAW)
});

// 머티리얼과 인스턴스 꼴마다 다른 번호를 주는 셈. (렌더러의 프로그램 캐시 열쇠)
let nextMaterialId = 1;
let nextInstanceLayoutId = 1;

// 셰이더 이름으로 쓸 수 있는 글자.
const SHADER_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;


//==============================================================================
// 툰 머티리얼. (ToonRenderer 의 몸 셰이더에 끼울 셰이더 조각, 게임마다의 확장 자리)
// - 엔진의 표준 기능(텍스처, 빛, 틴트, 섞기)으로 되지 않는 무늬나 연출만 조각으로 넣는다. 조각이 없는 칸은 엔진의 빈 함수가 들어간다.
// - uniformChunk: 조각 셰이더의 맨 위 칸에 들어간다. 유니폼, 상수, 함수, 정점 조각이 내보낸 in 을 적는다.
// - surfaceChunk: void applySurface(inout ToonSurface surface) 를 정의한다. 엔진이 꼭짓점 색, 텍스처, 데칼을 셈한 뒤, 틴트와 빛 전에 부른다.
//   ToonSurface { vec3 baseColor (감마 색 공간은 sRGB, 선형 색 공간은 선형, sRGB 색을 섞을 때는 toSurfaceColor 로 바꿔 넣는다), float alpha, vec3 emission (선형), vec3 normal (월드, 단위), float glow (꼭짓점 빛남), bool isUnlit,
//                 vec4 detail (꼭짓점 무늬 번호와 무늬 색), vec2 uv, vec2 uv1 (2 번 UV, 없으면 (0, 1)), vec3 localPosition (모형 좌표), vec3 worldPosition, vec3 viewDirection (면에서 카메라 쪽, 단위),
//                 float shadeOffset (빛을 받는 몫에 더할 값, 그늘 경계를 옮김), float specularMask (하이라이트 배), float rimMask (림 빛 배), float matcapMask (매트캡 세기 배, 그리기 꼴 maskTexture 의 B, 없으면 1) }
// - lightChunk: void applyLight(ToonSurface surface, inout ToonLighting lighting) 를 정의한다. 엔진이 해, 바탕빛, 채움, 점광과 스포트라이트, 하이라이트, 림을 모은 뒤 합치기 전에 부른다.
//   ToonLighting { vec3 irradiance (바탕색에 곱할 빛, 그늘 램프를 거친 것), vec3 specular (더할 하이라이트), vec3 rim (더할 림 빛), float shadow (0 ~ 1), float sunLevel (해를 받는 밝기 단계 0 ~ 1) }
//   합치기는 max(바탕색 x irradiance, 바탕색 x minimumBrightness) + specular x specularMask + rim x rimMask + 빛남 이다. (minimumBrightness 는 그리기 꼴, 기본 0)
// - vertexChunk: 정점 셰이더(몸, 바깥선, 그림자 깊이 셋 모두)의 맨 위 칸에 들어가고 void applyVertex(inout ToonVertex vertex) 를 정의한다. 월드로 옮기기 전에 부른다.
//   ToonVertex { vec3 localPosition, vec3 localNormal, vec3 color, vec2 material, vec4 detail, vec2 uv, vec2 uv1, vec4 tint, vec4 emissive, mat4 modelMatrix }
//   인스턴스 꼴(ToonInstanceLayout)의 사용자 어트리뷰트는 그 이름의 in 으로 읽는다. 셋 모두에 들어가므로 몸에만 있는 out 은 쓰지 않는다. (꼭짓점 어트리뷰트 이름 대신 vertex 의 칸을 쓴다)
//   노멀은 mat3(modelMatrix) 로 옮긴다. 크기가 고르지 않으면 localNormal 을 그 크기의 제곱으로 나눠 둔다.
// - 셰이더에는 엔진의 toLinear(vec3) (sRGB 를 선형으로, 감마 색 공간은 pow 2.2, 선형 색 공간은 sRGB 표준 곡선), toSurfaceColor(vec3) (sRGB 를 baseColor 의 공간으로) 와 RECIPROCAL_PI 가 있다.
//   선형 색 공간(ColorSpace.linear)이면 소스에 #define VANILLA_COLOR_SPACE_LINEAR 1 이 있고 엔진이 묶는 색 텍스처는 GPU 가 선형으로 풀어 준다. (ToonRenderer.createTexture 의 isColorData)
// - 텍스처는 그리기의 options.textures({ 유니폼 이름: 텍스처 })로 넘긴다. 엔진이 쓰지 않는 유닛(8 부터, TOON_MAXIMUM_MATERIAL_TEXTURES 개까지)을 차례로 묶고 그 이름의 sampler2D 유니폼에 유닛을 넣는다.
// - 그리기마다 다른 유니폼은 options.onBeforeDraw(program, webGL2RenderingContext) 에서 쓴다. 엔진의 유니폼은 엔진이 다시 쓰므로 머티리얼의 것만 쓴다.
//==============================================================================
/**
 * @example <caption>빛 조각으로 림을 키우고 정점 조각으로 기울이기</caption>
 * import { ToonRenderer, ToonMaterial } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const material = new ToonMaterial({
 * 	name: "leanRim",
 * 	lightChunk: "void applyLight(ToonSurface surface, inout ToonLighting lighting) { lighting.rim *= 2.0; }",
 * 	vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.x += vertex.localPosition.y * 0.2; }",
 * });
 * if (!renderer.prepareMaterial(material)) {
 * 	throw new Error("shader failed: " + material.getName());
 * }
 */
export class ToonMaterial {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #id;
	/** @private @type { string } */ #name;
	/** @private @type { string } */ #uniformChunk;
	/** @private @type { string } */ #surfaceChunk;
	/** @private @type { string } */ #lightChunk;
	/** @private @type { string } */ #vertexChunk;
	/** @private @type { number } */ #samplerCount; // 유니폼 조각의 샘플러 수. (처음 물을 때 센다, -1 이면 아직)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } [chunks] - { name, uniformChunk, surfaceChunk, lightChunk, vertexChunk } (없는 칸은 빈 글)
	 */
	constructor(chunks = {}) {
		this.#id = nextMaterialId;
		nextMaterialId += 1;
		this.#name = typeof chunks.name === "string" ? chunks.name : "";
		this.#uniformChunk = typeof chunks.uniformChunk === "string" ? chunks.uniformChunk : "";
		this.#surfaceChunk = typeof chunks.surfaceChunk === "string" ? chunks.surfaceChunk : "";
		this.#lightChunk = typeof chunks.lightChunk === "string" ? chunks.lightChunk : "";
		this.#vertexChunk = typeof chunks.vertexChunk === "string" ? chunks.vertexChunk : "";
		this.#samplerCount = -1;
	}

	//==============================================================================
	// 번호 반환. (머티리얼마다 다르다)
	//==============================================================================
	/**
	 * @returns { number } 머티리얼 번호.
	 */
	getId() {
		return this.#id;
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
	// 유니폼 조각이 선언한 샘플러 수. (몸 조각 셰이더의 샘플러 한도 TOON_MAXIMUM_SOLID_SAMPLERS 를 셀 때 렌더러가 쓴다)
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
			this.#samplerCount = readSamplerCount(this.#uniformChunk);
		}
		return this.#samplerCount;
	}
}


//==============================================================================
// GLSL 글의 sampler 유니폼 수 세기. (ToonMaterial.getSamplerCount)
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


//==============================================================================
// 인스턴스 꼴. (인스턴스 하나의 어트리뷰트 차례, ToonRenderer.createInstanceBuffer 와 drawMeshInstanceBuffer 가 쓴다)
// - 어트리뷰트마다 { name, size }. 이름이 instanceMatrix(16) 면 모형 행렬, instanceTint(4) 면 곱하는 색으로 엔진이 읽는다.
//   instanceMatrix 는 아핀 3x4 로 읽고 아래 줄 네 칸(원소 3, 7, 11, 15)은 그 인스턴스의 빛남(sRGB r, g, b 와 선형 세기, vertex.emissive)이다. Matrix4 원소를 그대로 담으면 빛남이 없다.
// - instanceLineId(1) 는 화면 공간 바깥선의 인스턴스마다 선 번호다. (ToonScreenOutline.drawMeshInstanceBuffer, ToonDrawQueue.addMeshInstanceBuffer)
//   사용자 어트리뷰트의 마지막 자리(TOON_INSTANCE_LINE_ID_LOCATION)를 쓰므로 이것이 있으면 사용자 어트리뷰트는 하나 적게 넣는다. 정점 조각도 그 이름으로 읽을 수 있다.
// - 그 밖의 이름은 사용자 어트리뷰트다. TOON_MAXIMUM_INSTANCE_ATTRIBUTES 개까지, 크기 1 ~ 4. 정점 조각이 그 이름의 in 으로 읽는다. (자리 13 부터)
// - instanceMatrix 가 없으면 모형 행렬은 단위 행렬이다. 정점 조각이 vertex.modelMatrix 를 지어 넣는다. (자리, 돌림, 크기를 몇 수로만 담을 때)
// - instanceTint 가 없으면 틴트는 1 이다.
//==============================================================================
/**
 * @example <caption>행렬 없이 자리와 크기만 담는 꼴</caption>
 * import { ToonRenderer, ToonInstanceLayout, ToonMaterial } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const instanceLayout = new ToonInstanceLayout([{ name: "instanceOffset", size: 3 }, { name: "instanceScale", size: 1 }, { name: "instanceTint", size: 4 }]);
 * const material = new ToonMaterial({
 * 	name: "scatter",
 * 	vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition = vertex.localPosition * instanceScale + instanceOffset; }",
 * });
 * renderer.prepareMaterial(material, instanceLayout);
 * const data = new Float32Array(instanceLayout.getFloatCount() * 2);
 * data.set([0, 0, 0, 1, 1, 1, 1, 1, 2, 0, 0, 0.5, 1, 0.6, 0.6, 1]);
 * const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data);
 */
export class ToonInstanceLayout {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #id;
	/** @private @type { Array<object> } */ #attributes; // { name, size, offset (수 단위), location (사용자 어트리뷰트와 선 번호만, 아니면 -1) }
	/** @private @type { number } */ #floatCount;
	/** @private @type { boolean } */ #hasMatrix;
	/** @private @type { boolean } */ #hasTint;
	/** @private @type { boolean } */ #hasLineId;

	//==============================================================================
	// 생성. (이름이 겹치거나, 크기가 맞지 않거나, 사용자 어트리뷰트가 너무 많으면 던진다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { Array<object> } attributes - { name, size } 의 배열.
	 */
	constructor(attributes) {
		this.#id = nextInstanceLayoutId;
		nextInstanceLayoutId += 1;
		this.#attributes = [];
		this.#floatCount = 0;
		this.#hasMatrix = false;
		this.#hasTint = false;
		this.#hasLineId = false;
		const names = new System.Set();
		let customCount = 0;
		const hasLineId = attributes.some((attribute) => {
			return attribute.name === TOON_INSTANCE_LINE_ID_NAME;
		});
		const maximumCustomCount = hasLineId ? TOON_MAXIMUM_INSTANCE_ATTRIBUTES - 1 : TOON_MAXIMUM_INSTANCE_ATTRIBUTES;
		this.#hasLineId = hasLineId;
		for (const attribute of attributes) {
			const name = attribute.name;
			const size = attribute.size;
			if (typeof name !== "string" || !SHADER_NAME_PATTERN.test(name) || names.has(name)) {
				throw new System.Error(`인스턴스 어트리뷰트 이름이 맞지 않습니다: ${name}`);
			}
			names.add(name);
			let location = -1;
			if (name === TOON_INSTANCE_MATRIX_NAME) {
				if (size !== 16) {
					throw new System.Error("instanceMatrix 의 크기는 16 입니다.");
				}
				this.#hasMatrix = true;
			}
			else if (name === TOON_INSTANCE_TINT_NAME) {
				if (size !== 4) {
					throw new System.Error("instanceTint 의 크기는 4 입니다.");
				}
				this.#hasTint = true;
			}
			else if (name === TOON_INSTANCE_LINE_ID_NAME) {
				if (size !== 1) {
					throw new System.Error("instanceLineId 의 크기는 1 입니다.");
				}
				location = TOON_INSTANCE_LINE_ID_LOCATION;
			}
			else {
				if (!System.Number.isInteger(size) || size < 1 || size > 4) {
					throw new System.Error(`인스턴스 어트리뷰트 ${name} 의 크기는 1 ~ 4 입니다.`);
				}
				if (customCount >= maximumCustomCount) {
					throw new System.Error(`사용자 인스턴스 어트리뷰트는 ${maximumCustomCount} 개까지입니다. (instanceLineId 가 있으면 하나 적다)`);
				}
				location = TOON_FIRST_INSTANCE_ATTRIBUTE_LOCATION + customCount;
				customCount += 1;
			}
			this.#attributes.push({ name: name, size: size, offset: this.#floatCount, location: location });
			this.#floatCount += size;
		}
	}

	//==============================================================================
	// 번호 반환. (꼴마다 다르다)
	//==============================================================================
	/**
	 * @returns { number } 꼴 번호.
	 */
	getId() {
		return this.#id;
	}

	//==============================================================================
	// 어트리뷰트 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<object> } { name, size, offset, location } 의 배열. (offset 은 수 단위, location 은 사용자 어트리뷰트와 instanceLineId 만, 아니면 -1)
	 */
	getAttributes() {
		return this.#attributes;
	}

	//==============================================================================
	// 인스턴스 하나의 수 개수.
	//==============================================================================
	/**
	 * @returns { number } 인스턴스 하나의 수 개수.
	 */
	getFloatCount() {
		return this.#floatCount;
	}

	//==============================================================================
	// 모형 행렬이 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } instanceMatrix 가 있으면 true.
	 */
	hasMatrix() {
		return this.#hasMatrix;
	}

	//==============================================================================
	// 틴트가 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } instanceTint 가 있으면 true.
	 */
	hasTint() {
		return this.#hasTint;
	}

	//==============================================================================
	// 인스턴스마다의 선 번호가 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } instanceLineId 가 있으면 true.
	 * @example <caption>행렬, 틴트, 선 번호를 담는 꼴</caption>
	 * import { ToonInstanceLayout } from "./vanilla.js";
	 * const instanceLayout = new ToonInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }, { name: "instanceLineId", size: 1 }]);
	 * if (!instanceLayout.hasLineId() || instanceLayout.getFloatCount() !== 21) {
	 * 	throw new Error("line id layout failed");
	 * }
	 */
	hasLineId() {
		return this.#hasLineId;
	}

	//==============================================================================
	// 사용자 어트리뷰트의 셰이더 선언. (in float / vec2 / vec3 / vec4 이름;)
	//==============================================================================
	/**
	 * @returns { string } 사용자 어트리뷰트마다 한 줄인 in 선언. (없으면 빈 글)
	 */
	readDeclarationSource() {
		const typeNames = ["", "float", "vec2", "vec3", "vec4"];
		let source = "";
		for (const attribute of this.#attributes) {
			if (attribute.location < 0) {
				continue;
			}
			source += `in ${typeNames[attribute.size]} ${attribute.name};\n`;
		}
		return source;
	}
}
