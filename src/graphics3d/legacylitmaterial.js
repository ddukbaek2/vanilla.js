//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { isTwoChannelTexture } from "../core/graphic/compressedtexture.js";
import { CullMode } from "./materialbase.js";
import { LitMaterial, readFallbackTexture } from "./litmaterial.js";
import { ShaderLibrary } from "./shader.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 재질 텍스처의 자리. (LitMaterial.getTextureBindings 의 이름 → 메시 꼴 셰이더의 샘플러 이름)
const TEXTURE_SLOT_TABLE = System.Object.freeze({
	baseColorTexture: "baseColorTexture",
	normalTexture: "normalMapTexture",
	metallicRoughnessTexture: "metallicRoughnessTexture",
	glossinessTexture: "glossinessTexture",
	occlusionTexture: "occlusionTexture",
	emissiveTexture: "emissiveTexture",
	specularTexture: "specularTexture",
	opacityTexture: "opacityTexture",
});

// 알파 컷아웃(오파시티 맵)의 문턱.
const ALPHA_CUTOUT_CUTOFF = 0.5;

// 재질마다 그것을 따라가는 옛 겉모습 재질 하나. (LegacyLitMaterial.from)
const followingMaterialTable = new System.WeakMap();


//==============================================================================
// 옛 겉모습 Lit 재질. (SkinnedModelRenderer 가 그려 온 화면을 공통 그리기 길에서 그리는 셰이딩 모형, 셰이더 "vanilla/legacyLit")
// - LitMaterial 과 값, 텍스처, 빛의 셈(GGX)이 같고 겉모습만 다르다.
//   색 공간을 바꾸지 않는다: 바탕색 그림과 빛남과 틴트를 받은 값 그대로 셈하고, 셈한 색을 그대로 내보낸다. (감마와 선형 색 공간, setHdrOutput 과 상관없다)
//   바탕빛은 해 그림자 안에서 0.6 배다. 해 그림자의 치우침은 ShadowMap.setBias 가 아니라 정해진 깊이(0 ~ 1 깊이로 0.0018, 거르기 hard 는 0.0012)다.
//   양면이고 뒷면은 보는 쪽으로 노멀을 뒤집는다. 오파시티 맵만 알파 시험에 들고, 바탕색 그림의 알파와 꼭짓점 색과 노멀 세기(normalScale)는 읽지 않는다.
//   안개는 LitMaterial 처럼 장면 빛(LightEnvironment.setFog)의 것이다. (SkinnedModelRenderer 는 늘 켠다)
// - 공통 그리기 길(ToonRenderer 의 그리기 함수, DrawQueue3D)의 그리기 꼴 material 에 준다. 툰, Lit, Unlit 과 한 장면에서 같은 빛과 그림자를 받고
//   선의 판과 바깥선, 모서리 어둠, 디졸브, LOD 교차 페이드, 점광과 그 그림자, 라이트맵, 프로브, 스텐실, 틴트를 같이 받는다.
// - 짓는 길은 둘이다. new LegacyLitMaterial({ ...값 }) 은 LitMaterial 처럼 값으로 짓고, LegacyLitMaterial.from(재질) 은 있는 LitMaterial 의 값과 텍스처를 따라가는 재질을 준다.
//   따라가는 재질은 값을 베끼지 않고 그릴 때마다 원본에서 읽는다. 값을 바꾸려면 원본을 바꾼다. (이 재질의 값 칸은 보지 않는다)
//   원본에서 읽는 것은 팩터, 텍스처, 글로시니스와 알파 컷아웃, 그림자 꿰뚫음, 그리기 차례 값, 스텐실, 깊이 비교, 깊이 쓰기다. (SkinnedModelRenderer 가 재질에서 읽는 것)
//   glTF 의 양면, 알파 모드, 알파 문턱과 그림자를 드리울지, 그림자와 안개와 간접광을 받을지는 따르지 않는다. (양면, 불투명, 모두 드리우고 받음)
//   그림자를 드리우지 않게 하려면 줄에 담는 꼴의 castsShadow 를 끄거나 이 재질의 setCastsShadow(false) 를 부른다.
//==============================================================================
/**
 * @example <caption>스킨 모형을 옛 겉모습으로 툰 모형과 같은 줄에 담기</caption>
 * import { DrawQueue3D, LegacyLitMaterial, Matrix4, SkinnedModel, ToonRenderer, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
 * skinnedModel.update(0);
 * const queue = new DrawQueue3D();
 * const material = LegacyLitMaterial.from(skinnedModel.getMaterial(0));
 * queue.addSkinnedModel(skinnedModel, Matrix4.createIdentity(), { material: material });
 * queue.drawWithMatrices(renderer, Matrix4.createLookAt(Vector3.create(150, 100, 250), Vector3.create(0, 40, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.9, 2, 1, 1000));
 * if (material !== LegacyLitMaterial.from(skinnedModel.getMaterial(0)) || material.getShader().getName() !== "vanilla/legacyLit") {
 * 	throw new Error("unexpected legacy material");
 * }
 */
export class LegacyLitMaterial extends LitMaterial {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { LitMaterial | null } */ #sourceMaterial = null; // 따라갈 재질. (값으로 지었으면 null)
	/** @private @type { Array<any> } */ #sourceValues = []; // 마지막으로 본 원본의 값. (배열의 수를 제자리에서 바꾸거나 값 읽기를 덮어쓴 재질까지 알아보게)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } [options] - 재질 값. (LitMaterial 의 생성자와 같다, cullMode 의 처음 값만 CullMode.off)
	 */
	constructor(options = {}) {
		super(options);
		if (options.cullMode === undefined) {
			this.initializeDefaults(CullMode.off, true);
		}
	}

	//==============================================================================
	// 재질을 따라가는 옛 겉모습 재질 꺼내기. (재질마다 하나, 다시 부르면 같은 것, 옛 겉모습 재질을 주면 그대로)
	//==============================================================================
	/**
	 * @param { LitMaterial } material - 따라갈 재질.
	 * @returns { LegacyLitMaterial } 옛 겉모습 재질.
	 * @example <caption>원본의 값을 바꾸면 따라간다</caption>
	 * import { LegacyLitMaterial, LitMaterial } from "./vanilla.js";
	 * const source = new LitMaterial({ baseColorFactor: [1, 1, 1] });
	 * const material = LegacyLitMaterial.from(source);
	 * source.setBaseColorFactor([1, 0, 0]);
	 * if (material.getBaseColorFactor()[1] !== 0) {
	 * 	throw new Error("the legacy material should follow its source");
	 * }
	 */
	static from(material) {
		if (material instanceof LegacyLitMaterial) {
			return material;
		}
		let followingMaterial = followingMaterialTable.get(material);
		if (followingMaterial === undefined) {
			followingMaterial = new LegacyLitMaterial({ name: material.getName() });
			followingMaterial.#sourceMaterial = material;
			followingMaterialTable.set(material, followingMaterial);
		}
		return followingMaterial;
	}

	//==============================================================================
	// 따라가는 재질 반환. (값으로 지었으면 null)
	//==============================================================================
	/**
	 * @returns { LitMaterial | null } 원본 재질.
	 */
	getSourceMaterial() {
		return this.#sourceMaterial;
	}

	//==============================================================================
	// 셰이더 반환. (ShaderLibrary 의 "vanilla/legacyLit")
	//==============================================================================
	/**
	 * @returns { Shader } 셰이더.
	 */
	getShader() {
		return ShaderLibrary.find("vanilla/legacyLit");
	}

	//==============================================================================
	// 바뀜 차례 번호 반환. (따라가는 재질이면 원본의 번호를 더한 것, 원본의 값이 번호 없이 바뀌었으면 하나 올린다)
	//==============================================================================
	/**
	 * @returns { number } 번호.
	 */
	getVersion() {
		const source = this.#sourceMaterial;
		if (source === null) {
			return super.getVersion();
		}
		if (this.#isSourceValueChanged(source)) {
			this.markChanged();
		}
		return super.getVersion() + source.getVersion();
	}

	//==============================================================================
	// 원본의 값이 마지막으로 본 것과 다른지. (다르면 지금 값을 담아 둔다, 할당 없음)
	//==============================================================================
	/**
	 * @param { LitMaterial } source - 원본.
	 * @returns { boolean } 다르면 true.
	 */
	#isSourceValueChanged(source) {
		const values = this.#sourceValues;
		const baseColorFactor = source.getBaseColorFactor();
		const emissiveFactor = source.getEmissiveFactor();
		const metallicFactor = source.getMetallicFactor();
		const roughnessFactor = source.getRoughnessFactor();
		const isSame = values[0] === baseColorFactor[0] && values[1] === baseColorFactor[1] && values[2] === baseColorFactor[2] && values[3] === emissiveFactor[0] && values[4] === emissiveFactor[1] && values[5] === emissiveFactor[2] && values[6] === metallicFactor && values[7] === roughnessFactor;
		if (isSame) {
			return false;
		}
		values[0] = baseColorFactor[0];
		values[1] = baseColorFactor[1];
		values[2] = baseColorFactor[2];
		values[3] = emissiveFactor[0];
		values[4] = emissiveFactor[1];
		values[5] = emissiveFactor[2];
		values[6] = metallicFactor;
		values[7] = roughnessFactor;
		return true;
	}

	//==============================================================================
	// 베이스 컬러 팩터 반환. (따라가는 재질이면 원본의 것, 아래의 값들도 같다)
	//==============================================================================
	/**
	 * @returns { number[] } [r, g, b]
	 */
	getBaseColorFactor() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getBaseColorFactor() : super.getBaseColorFactor();
	}

	//==============================================================================
	// 메탈릭 팩터 반환.
	//==============================================================================
	/**
	 * @returns { number } 메탈릭 배율.
	 */
	getMetallicFactor() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getMetallicFactor() : super.getMetallicFactor();
	}

	//==============================================================================
	// 러프니스 팩터 반환.
	//==============================================================================
	/**
	 * @returns { number } 러프니스 배율.
	 */
	getRoughnessFactor() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getRoughnessFactor() : super.getRoughnessFactor();
	}

	//==============================================================================
	// 이미시브 팩터 반환.
	//==============================================================================
	/**
	 * @returns { number[] } [r, g, b]
	 */
	getEmissiveFactor() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getEmissiveFactor() : super.getEmissiveFactor();
	}

	//==============================================================================
	// 글로시니스 경로 사용 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 글로시니스 텍스처로 러프니스를 구하면 참.
	 */
	getUseGlossiness() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getUseGlossiness() : super.getUseGlossiness();
	}

	//==============================================================================
	// 알파 컷아웃 사용 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 오파시티 맵으로 버리면 참.
	 */
	getUseAlphaCutout() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getUseAlphaCutout() : super.getUseAlphaCutout();
	}

	//==============================================================================
	// 텍스처 바인딩 목록 반환. ([유니폼 이름, 유닛, 텍스처])
	//==============================================================================
	/**
	 * @returns { Array<Array<any>> } LitMaterial.getTextureBindings 와 같은 꼴.
	 */
	getTextureBindings() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getTextureBindings() : super.getTextureBindings();
	}

	//==============================================================================
	// 그림자 꿰뚫음 계수 반환.
	//==============================================================================
	/**
	 * @returns { number } 계수. (1 / 월드 거리, 0 이면 끔)
	 */
	getShadowExtinction() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getShadowExtinction() : super.getShadowExtinction();
	}

	//==============================================================================
	// 그리기 차례 값 반환.
	//==============================================================================
	/**
	 * @returns { number } 그리기 차례 값. (-1 이면 정하지 않음)
	 */
	getRenderQueue() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getRenderQueue() : super.getRenderQueue();
	}

	//==============================================================================
	// 스텐실 상태 반환.
	//==============================================================================
	/**
	 * @returns { StencilState | null } 스텐실 상태. (없으면 null)
	 */
	getStencilState() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getStencilState() : super.getStencilState();
	}

	//==============================================================================
	// 깊이 비교 반환.
	//==============================================================================
	/**
	 * @returns { string } CompareFunction.
	 */
	getDepthCompare() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getDepthCompare() : super.getDepthCompare();
	}

	//==============================================================================
	// 깊이 쓰기 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 쓰면 true.
	 */
	getDepthWrite() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.getDepthWrite() : super.getDepthWrite();
	}

	//==============================================================================
	// 사본 만들기. (따라가는 재질이면 원본의 사본을 따라가는 새 재질, 값으로 지었으면 값과 텍스처를 베낀 옛 겉모습 재질)
	//==============================================================================
	/**
	 * @returns { LegacyLitMaterial } 값을 따로 바꿀 수 있는 사본.
	 */
	createInstance() {
		if (this.#sourceMaterial !== null) {
			return LegacyLitMaterial.from(this.#sourceMaterial.createInstance());
		}
		const material = new LegacyLitMaterial();
		material.copyLitMaterialFrom(this);
		return material;
	}

	//==============================================================================
	// 굽는 도구가 쓸 재질 값 읽기. (따라가는 재질이면 원본의 것)
	//==============================================================================
	/**
	 * @returns { object } LitMaterial.readLightBakeMaterial 과 같은 꼴.
	 */
	readLightBakeMaterial() {
		return this.#sourceMaterial !== null ? this.#sourceMaterial.readLightBakeMaterial() : super.readLightBakeMaterial();
	}

	//==============================================================================
	// 메시 꼴 그리기의 알파 시험 문턱. (정한 문턱, 정하지 않았고 오파시티 맵으로 버리는 재질이면 0.5)
	//==============================================================================
	/**
	 * @returns { number } 문턱. (0 이면 끔)
	 * @private
	 */
	readMeshAlphaCutoff() {
		const alphaCutoff = this.getAlphaCutoff();
		return alphaCutoff === 0 && this.getUseAlphaCutout() ? ALPHA_CUTOUT_CUTOFF : alphaCutoff;
	}

	//==============================================================================
	// 메시 꼴 그리기의 그림자 꿰뚫음 계수.
	//==============================================================================
	/**
	 * @returns { number } 계수.
	 * @private
	 */
	readMeshShadowExtinction() {
		return this.getShadowExtinction();
	}

	//==============================================================================
	// 메시 꼴이 풀어야 할 색 텍스처가 있는지. (색을 풀지 않으니 늘 없다)
	//==============================================================================
	/**
	 * @returns { boolean } false.
	 * @private
	 */
	hasMeshEncodedColorTexture() {
		return false;
	}

	//==============================================================================
	// 재질이 지은 텍스처의 품질 다시 걸기. (텍스처를 지은 원본의 것)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @private
	 */
	applyMeshTextureQuality(webGL2RenderingContext) {
		if (this.#sourceMaterial !== null) {
			this.#sourceMaterial.applyMeshTextureQuality(webGL2RenderingContext);
			return;
		}
		super.applyMeshTextureQuality(webGL2RenderingContext);
	}

	//==============================================================================
	// 메시 꼴 그리기가 묶을 텍스처 목록. (늘 여덟, 비운 자리는 1x1 텍스처, setTexture 로 같은 이름에 넣은 것이 먼저다)
	// - 값으로 지은 재질의 비운 자리는 흰 것과 평평한 노멀이다. 옛 생성자로 지은 재질은 묶지 않은 유닛을 읽던 값(검정) 그대로다.
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext | null } [webGL2RenderingContext] - 렌더링 컨텍스트. (비운 자리의 텍스처를 지을 때, null 이면 비운 자리는 null)
	 * @returns { Array<Array<any>> } [샘플러 이름, 텍스처] 의 목록.
	 * @private
	 */
	readMeshTextureList(webGL2RenderingContext = null) {
		const origin = this.#sourceMaterial !== null ? this.#sourceMaterial : this;
		const isUnboundBlack = origin.getWebGL2RenderingContext() !== null;
		const textureTable = new System.Map();
		for (const [bindingName, , glTexture] of this.getTextureBindings()) {
			const samplerName = TEXTURE_SLOT_TABLE[bindingName] !== undefined ? TEXTURE_SLOT_TABLE[bindingName] : bindingName;
			const isEmpty = glTexture === null || glTexture === undefined;
			textureTable.set(samplerName, isEmpty && webGL2RenderingContext !== null ? readFallbackTexture(webGL2RenderingContext, bindingName === "normalTexture", isUnboundBlack) : glTexture);
		}
		return [...textureTable];
	}

	//==============================================================================
	// 메시 꼴 재질 블록의 재질 칸 쓰기. (자리는 meshshaders.js 의 MeshDrawMaterial, 텍스처 풀기 자리에 글로시니스 맵을 읽을지를 쓴다)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 쓸 칸.
	 * @private
	 */
	writeMeshMaterialBlock(values) {
		const normalBinding = this.getTextureBindings().find((binding) => binding[0] === "normalTexture");
		values.set(this.getBaseColorFactor(), 12);
		values[15] = 1;
		values.set(this.getEmissiveFactor(), 16);
		values[19] = isTwoChannelTexture(normalBinding[2]) ? 1 : 0;
		values[20] = this.getMetallicFactor();
		values[21] = this.getRoughnessFactor();
		values[22] = this.getUseGlossiness() ? 1 : 0;
		values[23] = 0;
	}
}
