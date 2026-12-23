//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { MaterialBase } from "./materialbase.js";
import { ShaderLibrary } from "./shader.js";


//==============================================================================
// Unlit 머티리얼. (빛과 그림자를 받지 않고 정한 색 그대로 그리는 재질, 유니티 URP Unlit, 언리얼 Unlit, 고도 UNSHADED, three.js MeshBasicMaterial 의 자리)
// - 색은 바탕색 x 텍스처 x 꼭짓점 색 x 틴트 + 빛남이다. 안개는 받고(재질의 안개 받음을 끄면 받지 않음) 알파 시험과 비침도 된다.
// - ToonRenderer 의 drawMesh, drawMeshInstanced, drawMeshInstanceBuffer 와 DrawQueue3D 의 그리기 꼴 material 에 준다. (셰이더 "vanilla/unlit")
// - 그림자는 드리운다. 드리우지 않으려면 setCastsShadow(false) 다.
// - 화면에 정한 색을 그대로 내려면 톤 매핑 없이 그리거나 그리기 꼴의 isDrawnAfterPostProcess 로 후처리 뒤에 그린다.
// - 재질 상태(그리기 차례, 섞기, 면 버리기, 깊이, 알파 시험 문턱, 그림자 드리움, 안개)는 MaterialBase 에서 받는다. 면 버리기 처음 값은 back, 안개 받음은 true 다.
//==============================================================================
/**
 * @example <caption>빛과 상관없이 같은 색인 판과 비치는 유리</caption>
 * import { UnlitMaterial, ToonRenderer, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(1, 1, 0.05), Matrix4.createIdentity(), "#ffffff", {});
 * const board = renderer.createMesh(builder.readArrays());
 * const signMaterial = new UnlitMaterial({ name: "sign", baseColorFactor: [0.05, 0.4, 0.9] });
 * const glassMaterial = new UnlitMaterial({ name: "glass", baseColorFactor: [0.6, 0.9, 1], opacity: 0.3 });
 * glassMaterial.setCastsShadow(false);
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 2, 0.1, 50));
 * renderer.drawMesh(board, Matrix4.createIdentity(), { material: signMaterial });
 * renderer.drawMesh(board, Matrix4.createTranslation(0.3, 0, 0.5), { material: glassMaterial });
 * renderer.endFrame();
 */
export class UnlitMaterial extends MaterialBase {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Array<number> } */ #baseColorFactor;
	/** @private @type { number } */ #opacity;
	/** @private @type { Array<number> } */ #emissiveFactor;
	/** @private @type { WebGLTexture | null } */ #baseColorTexture;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } [options] - 재질 값. ({ name, baseColorFactor = [1, 1, 1] (선형), opacity = 1, emissiveFactor = [0, 0, 0] (선형), baseColorTexture, cullMode = CullMode.back, uniformChunk, surfaceChunk, vertexChunk })
	 */
	constructor(options = {}) {
		super(options);

		this.#baseColorFactor = [1, 1, 1];
		this.#opacity = 1;
		this.#emissiveFactor = [0, 0, 0];
		this.#baseColorTexture = null;
		if (options.baseColorFactor !== undefined) {
			this.setBaseColorFactor(options.baseColorFactor);
		}
		if (options.opacity !== undefined) {
			this.setOpacity(options.opacity);
		}
		if (options.emissiveFactor !== undefined) {
			this.setEmissiveFactor(options.emissiveFactor);
		}
		if (options.baseColorTexture !== undefined) {
			this.setBaseColorTexture(options.baseColorTexture);
		}
		if (options.cullMode !== undefined) {
			this.setCullMode(options.cullMode);
		}
	}

	//==============================================================================
	// 바탕색 설정. (선형 rgb)
	//==============================================================================
	/**
	 * @param { Array<number> } baseColorFactor - 바탕색. ([r, g, b], 선형, HDR 이면 1 을 넘어도 된다)
	 */
	setBaseColorFactor(baseColorFactor) {
		this.#baseColorFactor = [baseColorFactor[0], baseColorFactor[1], baseColorFactor[2]];
		this.markChanged();
	}

	//==============================================================================
	// 바탕색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 바탕색. ([r, g, b], 선형)
	 */
	getBaseColorFactor() {
		return this.#baseColorFactor;
	}

	//==============================================================================
	// 불투명도 설정. (0 ~ 1, 바탕색 텍스처의 알파와 그리기 꼴의 alpha 에 곱한다, 1 보다 작으면 비치는 것으로 그린다)
	//==============================================================================
	/**
	 * @param { number } opacity - 불투명도.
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
	// 빛남 설정. (선형 rgb, 바탕색에 더한다)
	//==============================================================================
	/**
	 * @param { Array<number> } emissiveFactor - 더할 색. ([r, g, b], 선형)
	 */
	setEmissiveFactor(emissiveFactor) {
		this.#emissiveFactor = [emissiveFactor[0], emissiveFactor[1], emissiveFactor[2]];
		this.markChanged();
	}

	//==============================================================================
	// 굽는 도구가 쓸 재질 값 읽기. (LightBakeScene 이 부른다, 이 재질의 인자 값, 텍스처는 파일 이름으로 따로 준다)
	// - 게임이 넓힌 재질은 이 함수를 덮어써 조각이 바꾸는 색과 빛남을 굽기에도 전한다. (유니티 셰이더의 Meta 패스 자리)
	//==============================================================================
	/**
	 * @returns { object } { baseColor 선형 [r, g, b], emissive 선형 [r, g, b], metallic, roughness, model ("lit" 은 금속과 거칠기로 튕길 몫을 셈하고, "lambert" 는 바탕색을 그대로 튕기고, "unlit" 은 튕기지 않고 빛남만 낸다) }
	 */
	readLightBakeMaterial() {
		return { baseColor: [0, 0, 0], emissive: this.getEmissiveFactor().slice(), metallic: 0, roughness: 1, model: "unlit" };
	}

	//==============================================================================
	// 빛남 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 더할 색. ([r, g, b], 선형)
	 */
	getEmissiveFactor() {
		return this.#emissiveFactor;
	}

	//==============================================================================
	// 바탕색 텍스처 설정. (null 이면 뺀다, 렌더러의 createTexture(..., { isColorData: true }) 로 지은 것, 재질이 지우지 않는다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } baseColorTexture - 바탕색 텍스처. (알파는 불투명도)
	 */
	setBaseColorTexture(baseColorTexture) {
		this.#baseColorTexture = baseColorTexture;
		if (baseColorTexture !== null) {
			this.enableKeyword("baseTexture");
		}
		else {
			this.disableKeyword("baseTexture");
		}
		this.markChanged();
	}

	//==============================================================================
	// 바탕색 텍스처 반환.
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 바탕색 텍스처. (없으면 null)
	 */
	getBaseColorTexture() {
		return this.#baseColorTexture;
	}

	//==============================================================================
	// 메시 꼴로 그리는 셰이더 반환. (ShaderLibrary 의 "vanilla/unlit", ToonRenderer 를 불러오면 등록된다)
	//==============================================================================
	/**
	 * @returns { Shader | null } 셰이더. (등록 전이면 null)
	 */
	getShader() {
		return ShaderLibrary.find("vanilla/unlit");
	}

	//==============================================================================
	// 메시 꼴 그리기가 묶을 텍스처 목록. (유니폼 이름과 텍스처)
	//==============================================================================
	/**
	 * @returns { Array<Array<any>> } [유니폼 이름, 텍스처] 의 목록.
	 * @private
	 */
	readMeshTextureList() {
		return this.#baseColorTexture !== null ? [["baseColorTexture", this.#baseColorTexture]] : [];
	}

	//==============================================================================
	// 메시 꼴 재질 블록의 재질 칸 쓰기. (meshshaders.js 의 MeshDrawMaterial, 바탕색과 빛남, 텍스처 풀기)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 재질 블록 값. (그리기 꼴이 정하는 칸은 렌더러가 쓴다)
	 * @private
	 */
	writeMeshMaterialBlock(values) {
		values.set(this.#baseColorFactor, 12);
		values[15] = 1;
		values.set(this.#emissiveFactor, 16);
		values[19] = 0;
		values[20] = 0;
		values[21] = 1;
		values[22] = 1;
		values[23] = 1;
	}
}
