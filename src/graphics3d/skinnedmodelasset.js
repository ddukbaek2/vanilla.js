//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";


//==============================================================================
// 전역 변수 목록.
//==============================================================================
// 자산 캐시. (셰이더 프로그램 → 자산 키 → 자산, 렌더러 없이 읽은 자산은 셰이더 프로그램 자리에 렌더링 컨텍스트를 둔다)
const assetCacheTable = new System.Map();

// 렌더링 컨텍스트마다 잃은 수. (컨텍스트 → { count }, readContextLossCount 가 처음 볼 때 이벤트를 건다)
const contextLossTable = new System.WeakMap();

// 캐시에 넣은 차례를 주는 셈. (같은 키의 자산이 여럿일 때 먼저 넣은 것을 고른다)
let nextRegisterSerial = 1;


//==============================================================================
// 컨텍스트를 잃은 수 읽기. (잃으면 그 앞에 올린 버퍼와 텍스처는 되살린 컨텍스트에서 쓸 수 없다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext 렌더링 컨텍스트.
 * @returns { number } 이 컨텍스트를 처음 본 뒤로 잃은 수.
 */
export function readContextLossCount(webGL2RenderingContext) {
	let contextLoss = contextLossTable.get(webGL2RenderingContext);
	if (contextLoss === undefined) {
		contextLoss = { count: 0 };
		contextLossTable.set(webGL2RenderingContext, contextLoss);
		const countedLoss = contextLoss;
		const canvas = webGL2RenderingContext.canvas;
		if (canvas && typeof canvas.addEventListener === "function") {
			canvas.addEventListener("webglcontextlost", () => {
				countedLoss.count += 1;
			});
		}
	}
	return contextLoss.count;
}


//==============================================================================
// 스킨드 모델 자산. (같은 파일에서 지은 모델 인스턴스들이 나눠 쓰는 풀린 자료와 GPU 자원)
// - 메시 버퍼와 버텍스 어레이, 머티리얼 원형과 그 텍스처, 모프 텍스처, 노드와 스킨 원형, 애니메이션 클립을 한 벌만 든다.
//   (유니티의 메시와 sharedMaterial, three.js 의 BufferGeometry 와 Material 을 복제본들이 나눠 쓰는 것과 같다)
// - 인스턴스(SkinnedModel)는 이것을 참조 수로 나눠 쓴다. 인스턴스마다 따로 갖는 것은 포즈, 애니메이션 재생 상태, 모프 가중치,
//   갈라진 머티리얼(getMaterial), 와이어프레임 버퍼, addMorphTarget 으로 갈라진 모프 텍스처다.
// - 마지막 인스턴스가 destroy 하면(참조 수 0) GPU 자원을 지우고 캐시에서 빠진다.
// - 캐시는 셰이더 프로그램과 자산 키(normalizeKey 로 정규화한 주소나 자산 이름)로 찾는다. SkinnedModel.loadFromUrl 같은 받기가 이것을 쓴다.
// - 렌더러 없이 읽은 자산은 셰이더 프로그램이 없다. 올린 버퍼와 텍스처는 렌더러를 주고 읽은 것과 같으므로 두 길은 자산을 나눠 쓴다.
//   렌더러 없이 찾으면 어느 렌더러로 올렸든 같은 컨텍스트에서 키가 같은 자산을 준다.
//   렌더러를 주고 찾았는데 렌더러 없이 읽은 자산만 있으면 그 자산이 그 렌더러의 셰이더 프로그램을 받아 그 렌더러의 것이 된다. (다시 올리지 않는다)
//==============================================================================
/**
 * @example <caption>같은 GLB 를 두 번 받으면 자산 하나를 나눠 쓴다</caption>
 * import { SkinnedModel, SkinnedModelAsset } from "./build/vanilla.js";
 *
 * const canvas = document.createElement("canvas");
 * const webGL2RenderingContext = canvas.getContext("webgl2");
 * const firstModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
 * const secondModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "./examples/ancientmountain/assets/fox.glb");
 * const skinnedModelAsset = firstModel.getAsset();
 * console.log(skinnedModelAsset === secondModel.getAsset(), skinnedModelAsset.getReferenceCount(), skinnedModelAsset.getKey());
 * firstModel.destroy();
 * secondModel.destroy();
 * console.log(skinnedModelAsset.getReferenceCount(), skinnedModelAsset.isDestroyed(), SkinnedModelAsset.getCachedCount());
 */
export class SkinnedModelAsset extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { ShaderProgram | null } */ #shaderProgram; // 머티리얼이 참조하는 셰이더 프로그램. (렌더러 없이 읽었으면 null, 렌더러가 찾아 쓰면 그 렌더러의 것)
	/** @private @type { number } */ #contextLossCount; // 올릴 때 컨텍스트를 잃었던 수. (지금 수와 다르면 GPU 자원이 사라진 자산)
	/** @private @type { number } */ #registerSerial; // 캐시에 넣은 차례.
	/** @private @type { string | null } */ #key;
	/** @private @type { number } */ #referenceCount;
	/** @private @type { boolean } */ #isDestroyed;
	/** @private @type { object[] } */ #drawableList;
	/** @private @type { Material[] } */ #materialList;
	/** @private @type { object[] } */ #nodeList;
	/** @private @type { number[] } */ #rootNodeIndices;
	/** @private @type { object[] } */ #skinList;
	/** @private @type { object[] } */ #animationList;
	/** @private @type { number } */ #bufferByteCount;
	/** @private @type { WebGLBuffer | null } */ #constantAttributeBuffer; // 공통 그리기 길의 값 하나짜리 어트리뷰트 버퍼. (드로어블의 버텍스 어레이가 모두 같이 쓴다, 없으면 null)
	/** @private @type { object[] } */ #layoutVertexArrayList = []; // 표준이 아닌 꼭짓점 꼴의 버텍스 어레이. ({ sourceVertexArray, layoutKey, vertexArray }, SkinnedModel.readDrawableVertexArray 가 처음 쓸 때 짓는다)

	//==============================================================================
	// 생성. (SkinnedModel.uploadMeshesAndMaterials 가 올린 뒤 짓는다, 참조 수 1)
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 자원을 지은 렌더링 컨텍스트.
	 * @param { ShaderProgram | null } shaderProgram 머티리얼이 참조하는 셰이더 프로그램. (렌더러 없이 올렸으면 null)
	 * @param { object } content 나눠 쓸 자료. ({ drawableList, materialList, nodeList, rootNodeIndices, skinList, animationList, bufferByteCount, constantAttributeBuffer, contextLossCount }, 드로어블은 원형으로 두고 인스턴스가 베낀다)
	 */
	constructor(webGL2RenderingContext, shaderProgram, content) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#shaderProgram = shaderProgram;
		this.#contextLossCount = content.contextLossCount !== undefined ? content.contextLossCount : readContextLossCount(webGL2RenderingContext);
		this.#registerSerial = 0;
		this.#key = null;
		this.#referenceCount = 1;
		this.#isDestroyed = false;
		this.#drawableList = content.drawableList;
		this.#materialList = content.materialList;
		this.#nodeList = content.nodeList;
		this.#rootNodeIndices = content.rootNodeIndices;
		this.#skinList = content.skinList;
		this.#animationList = content.animationList;
		this.#bufferByteCount = content.bufferByteCount;
		this.#constantAttributeBuffer = content.constantAttributeBuffer ? content.constantAttributeBuffer : null;
	}

	//==============================================================================
	// 자산 키 정규화. (정적, 역슬래시를 / 로, "." 과 ".." 마디를 풀고 빈 마디를 줄인다, 앞의 "주소틀://" 과 뒤의 ?, # 은 그대로)
	// - 같은 파일을 "./a/b.glb", "a/c/../b.glb" 처럼 다르게 적어도 같은 키가 되게 한다. 기준 주소로 절대 주소를 만들지는 않는다.
	//==============================================================================
	/**
	 * @param { string } path 자산 주소나 이름.
	 * @returns { string } 정규화한 키.
	 * @example <caption>다르게 적은 같은 경로</caption>
	 * import { SkinnedModelAsset } from "./build/vanilla.js";
	 *
	 * console.log(SkinnedModelAsset.normalizeKey("./assets/models/../fox.glb"));
	 * console.log(SkinnedModelAsset.normalizeKey("assets\\fox.glb"));
	 * console.log(SkinnedModelAsset.normalizeKey("https://example.com/a/./b/../fox.glb?v=2"));
	 */
	static normalizeKey(path) {
		let text = path.replace(/\\/g, "/");
		let suffix = "";
		const suffixIndex = text.search(/[?#]/);
		if (suffixIndex >= 0) {
			suffix = text.substring(suffixIndex);
			text = text.substring(0, suffixIndex);
		}
		let prefix = "";
		const schemeMatch = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*/.exec(text);
		if (schemeMatch) {
			prefix = schemeMatch[0];
			text = text.substring(prefix.length);
		}
		else if (text.startsWith("/")) {
			prefix = "/";
		}
		const segmentList = [];
		for (const segment of text.split("/")) {
			if (segment === "" || segment === ".") {
				continue;
			}
			if (segment === ".." && segmentList.length > 0 && segmentList[segmentList.length - 1] !== "..") {
				segmentList.pop();
				continue;
			}
			segmentList.push(segment);
		}
		const joinedPath = segmentList.join("/");
		if (prefix !== "" && prefix !== "/" && joinedPath !== "") {
			return prefix + "/" + joinedPath + suffix;
		}
		return prefix + joinedPath + suffix;
	}

	//==============================================================================
	// 캐시에서 찾기. (정적, 키가 같고 살아 있는 자산)
	// - 셰이더 프로그램을 주면 그 프로그램의 자산이다. 없고 렌더러 없이 읽은 자산이 있으면 그 자산에 이 프로그램을 붙여 준다.
	// - 셰이더 프로그램을 주지 않으면(렌더러 없이) 어느 렌더러로 올렸든 키가 같은 자산이다. (렌더러 없이 읽은 것이 먼저, 그 다음은 먼저 넣은 것)
	//==============================================================================
	/**
	 * @param { string } assetKey 자산 키. (normalizeKey 로 정규화한다)
	 * @param { ShaderProgram | null } [shaderProgram] 모델을 그릴 셰이더 프로그램. (렌더러의 getShaderProgram, 기본 null 이면 렌더러 없이 찾는다)
	 * @param { WebGL2RenderingContext | null } [webGL2RenderingContext] 렌더러 없이 찾을 때 그릴 컨텍스트. (기본 null 이면 가리지 않는다, 캔버스가 여럿이면 준다)
	 * @returns { SkinnedModelAsset | null } 찾은 자산. (없으면 null)
	 * @example <caption>이름으로 넣은 자산을 렌더러 없이 찾아 나눠 쓰기</caption>
	 * import { SkinnedModel, SkinnedModelAsset } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
	 * const skinnedModel = await SkinnedModel.loadFromBytes(webGL2RenderingContext, await response.arrayBuffer());
	 * SkinnedModelAsset.register("fox", skinnedModel.getAsset());
	 * const otherModel = SkinnedModel.createFromAsset(SkinnedModelAsset.find("fox"));
	 * console.log(otherModel.getAsset() === skinnedModel.getAsset(), otherModel.getAsset().getReferenceCount());
	 */
	static find(assetKey, shaderProgram = null, webGL2RenderingContext = null) {
		const normalizedKey = SkinnedModelAsset.normalizeKey(assetKey);
		if (shaderProgram === null) {
			return SkinnedModelAsset.#findAnyAsset(normalizedKey, webGL2RenderingContext);
		}
		const assetTable = assetCacheTable.get(shaderProgram);
		const asset = assetTable ? assetTable.get(normalizedKey) : undefined;
		return asset ? asset : SkinnedModelAsset.#adoptPlainAsset(normalizedKey, shaderProgram);
	}

	//==============================================================================
	// 렌더러를 가리지 않고 찾기. (정적, 렌더러 없이 읽은 것이 먼저, 그 다음은 먼저 넣은 것, 컨텍스트를 잃기 전에 올린 것은 뺀다)
	//==============================================================================
	static #findAnyAsset(normalizedKey, webGL2RenderingContext) {
		let foundAsset = null;
		for (const assetTable of assetCacheTable.values()) {
			const asset = assetTable.get(normalizedKey);
			if (asset === undefined || (webGL2RenderingContext !== null && asset.#webGL2RenderingContext !== webGL2RenderingContext) || !asset.#isContextAlive()) {
				continue;
			}
			if (asset.#shaderProgram === null) {
				return asset;
			}
			if (foundAsset === null || asset.#registerSerial < foundAsset.#registerSerial) {
				foundAsset = asset;
			}
		}
		return foundAsset;
	}

	//==============================================================================
	// 렌더러 없이 읽은 자산에 셰이더 프로그램 붙이기. (정적, 같은 컨텍스트에 있으면 머티리얼 원형까지 그 프로그램을 참조하게 하고 그 프로그램의 자산으로 옮긴다)
	//==============================================================================
	static #adoptPlainAsset(normalizedKey, shaderProgram) {
		for (const assetTable of assetCacheTable.values()) {
			const asset = assetTable.get(normalizedKey);
			if (asset === undefined || asset.#shaderProgram !== null || asset.#webGL2RenderingContext !== shaderProgram.getWebGL2RenderingContext() || !asset.#isContextAlive()) {
				continue;
			}
			asset.#removeFromCache();
			asset.#shaderProgram = shaderProgram;
			for (const material of asset.#materialList) {
				material.adoptShaderProgram(shaderProgram);
			}
			SkinnedModelAsset.register(normalizedKey, asset);
			return asset;
		}
		return null;
	}

	//==============================================================================
	// 올린 GPU 자원이 살아 있는 컨텍스트의 것인지. (올린 뒤 컨텍스트를 잃었으면 거짓)
	//==============================================================================
	#isContextAlive() {
		return this.#contextLossCount === readContextLossCount(this.#webGL2RenderingContext);
	}

	//==============================================================================
	// 캐시의 자리. (셰이더 프로그램, 렌더러 없이 읽었으면 렌더링 컨텍스트)
	//==============================================================================
	#readCacheOwner() {
		return this.#shaderProgram !== null ? this.#shaderProgram : this.#webGL2RenderingContext;
	}

	//==============================================================================
	// 캐시에 넣기. (정적, 자산에 키를 붙인다. 같은 자리에 있던 자산은 캐시에서만 빠지고 쓰던 인스턴스는 그대로 쓴다)
	//==============================================================================
	/**
	 * @param { string } assetKey 자산 키. (normalizeKey 로 정규화한다)
	 * @param { SkinnedModelAsset } asset 넣을 자산. (지워진 자산이면 오류를 던진다)
	 * @example <caption>번들에서 꺼낸 바이트로 지은 모델을 이름으로 나눠 쓰기</caption>
	 * import { SkinnedModel, SkinnedModelAsset, SkinnedModelRenderer } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
	 * const arrayBuffer = await response.arrayBuffer();
	 * const skinnedModel = await SkinnedModel.loadFromBytes(webGL2RenderingContext, arrayBuffer, skinnedModelRenderer);
	 * SkinnedModelAsset.register("fox", skinnedModel.getAsset());
	 * const shaderProgram = skinnedModelRenderer.getShaderProgram();
	 * const foundAsset = SkinnedModelAsset.find("fox", shaderProgram);
	 * const otherModel = SkinnedModel.createFromAsset(foundAsset);
	 * console.log(foundAsset.getReferenceCount(), otherModel.getDrawableList().length);
	 * otherModel.destroy();
	 * skinnedModel.destroy();
	 */
	static register(assetKey, asset) {
		if (asset.isDestroyed()) {
			throw new Error("SkinnedModelAsset: destroyed asset cannot be registered.");
		}
		const normalizedKey = SkinnedModelAsset.normalizeKey(assetKey);
		// 다른 이름으로 들어 있었으면 먼저 뺀다. (비어서 지워진 표에 넣지 않게)
		if (asset.#key !== null && asset.#key !== normalizedKey) {
			asset.#removeFromCache();
		}
		const cacheOwner = asset.#readCacheOwner();
		let assetTable = assetCacheTable.get(cacheOwner);
		if (!assetTable) {
			assetTable = new System.Map();
			assetCacheTable.set(cacheOwner, assetTable);
		}
		const previousAsset = assetTable.get(normalizedKey);
		if (previousAsset && previousAsset !== asset) {
			previousAsset.#key = null;
		}
		asset.#key = normalizedKey;
		asset.#registerSerial = nextRegisterSerial;
		nextRegisterSerial += 1;
		assetTable.set(normalizedKey, asset);
	}

	//==============================================================================
	// 캐시 비우기. (정적, 모든 자산을 캐시에서 뺀다. 쓰던 인스턴스는 그대로 그리고, 마지막 인스턴스가 destroy 할 때 GPU 자원이 지워진다)
	// - 다음 받기는 파일을 새로 풀어 새 자산을 짓는다.
	//==============================================================================
	/**
	 * @example <caption>판을 바꿀 때 캐시를 비우기</caption>
	 * import { SkinnedModelAsset } from "./build/vanilla.js";
	 *
	 * SkinnedModelAsset.clearCache();
	 * console.log(SkinnedModelAsset.getCachedCount());
	 */
	static clearCache() {
		for (const assetTable of assetCacheTable.values()) {
			for (const asset of assetTable.values()) {
				asset.#key = null;
			}
		}
		assetCacheTable.clear();
	}

	//==============================================================================
	// 캐시에 든 자산 수. (정적, 모든 셰이더 프로그램 합)
	//==============================================================================
	/**
	 * @returns { number } 캐시에 든 자산 수.
	 */
	static getCachedCount() {
		let cachedCount = 0;
		for (const assetTable of assetCacheTable.values()) {
			cachedCount += assetTable.size;
		}
		return cachedCount;
	}

	//==============================================================================
	// 참조 늘리기. (인스턴스가 자산을 나눠 쓰기 시작할 때, SkinnedModel.createFromAsset 이 부른다)
	//==============================================================================
	/**
	 * @returns { void } (지워진 자산이면 오류를 던진다)
	 */
	retain() {
		if (this.#isDestroyed) {
			throw new Error("SkinnedModelAsset: asset already destroyed.");
		}
		this.#referenceCount += 1;
	}

	//==============================================================================
	// 참조 줄이기. (인스턴스가 destroy 할 때, 0 이 되면 GPU 자원을 지우고 캐시에서 빠진다)
	//==============================================================================
	/**
	 * @returns { boolean } 이번에 자원을 지웠으면 참.
	 */
	release() {
		if (this.#isDestroyed) {
			return false;
		}
		this.#referenceCount -= 1;
		if (this.#referenceCount > 0) {
			return false;
		}
		this.#referenceCount = 0;
		this.#removeFromCache();
		this.#destroyResources();
		return true;
	}

	//==============================================================================
	// 캐시에서 이 자산 빼기. (같은 자리에 다른 자산이 들어 있으면 건드리지 않는다)
	//==============================================================================
	#removeFromCache() {
		if (this.#key === null) {
			return;
		}
		const cacheOwner = this.#readCacheOwner();
		const assetTable = assetCacheTable.get(cacheOwner);
		if (assetTable && assetTable.get(this.#key) === this) {
			assetTable.delete(this.#key);
			if (assetTable.size === 0) {
				assetCacheTable.delete(cacheOwner);
			}
		}
		this.#key = null;
	}

	//==============================================================================
	// GPU 자원 지우기. (원형 드로어블의 버텍스 어레이, 버퍼, 모프 텍스처와 머티리얼 원형의 텍스처)
	//==============================================================================
	#destroyResources() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		for (const layoutVertexArray of this.#layoutVertexArrayList) {
			webGL2RenderingContext.deleteVertexArray(layoutVertexArray.vertexArray);
		}
		this.#layoutVertexArrayList = [];
		for (const drawable of this.#drawableList) {
			webGL2RenderingContext.deleteVertexArray(drawable.vertexArray);
			for (const vertexBuffer of drawable.vertexBufferList) {
				webGL2RenderingContext.deleteBuffer(vertexBuffer);
			}
			if (drawable.indexBuffer) {
				webGL2RenderingContext.deleteBuffer(drawable.indexBuffer);
			}
			if (drawable.morphTexture) {
				webGL2RenderingContext.deleteTexture(drawable.morphTexture);
			}
			if (drawable.outlineVertexArray) {
				webGL2RenderingContext.deleteVertexArray(drawable.outlineVertexArray);
				webGL2RenderingContext.deleteBuffer(drawable.outlineBuffer);
				webGL2RenderingContext.deleteBuffer(drawable.outlineIndexBuffer);
				webGL2RenderingContext.deleteTexture(drawable.outlineMorphTexture);
			}
		}
		if (this.#constantAttributeBuffer !== null) {
			webGL2RenderingContext.deleteBuffer(this.#constantAttributeBuffer);
			this.#constantAttributeBuffer = null;
		}
		for (const material of this.#materialList) {
			material.destroy();
		}
		this.#drawableList = [];
		this.#materialList = [];
		this.#isDestroyed = true;
	}

	//==============================================================================
	// 자산 키 반환.
	//==============================================================================
	/**
	 * @returns { string | null } 캐시에 넣은 키. (넣지 않았거나 캐시에서 빠졌으면 null)
	 */
	getKey() {
		return this.#key;
	}

	//==============================================================================
	// 참조 수 반환. (이 자산을 나눠 쓰는 살아 있는 인스턴스 수)
	//==============================================================================
	/**
	 * @returns { number } 참조 수. (지워졌으면 0)
	 */
	getReferenceCount() {
		return this.#referenceCount;
	}

	//==============================================================================
	// 지워졌는지.
	//==============================================================================
	/**
	 * @returns { boolean } 마지막 인스턴스가 destroy 해 GPU 자원을 지웠으면 참.
	 */
	isDestroyed() {
		return this.#isDestroyed;
	}

	//==============================================================================
	// GPU 바이트 수. (정점, 인덱스 버퍼와 모프 텍스처와 머티리얼 원형 텍스처, 밉맵 포함, 인스턴스 수와 상관없이 한 벌)
	//==============================================================================
	/**
	 * @returns { number } 이 자산이 GPU 에 올린 바이트 수. (지워졌으면 0)
	 */
	getGpuByteCount() {
		if (this.#isDestroyed) {
			return 0;
		}
		let gpuByteCount = this.#bufferByteCount;
		for (const material of this.#materialList) {
			gpuByteCount += material.getTextureByteCount();
		}
		return gpuByteCount;
	}

	//==============================================================================
	// 값 하나짜리 어트리뷰트 버퍼 반환. (SkinnedModel 이 드로어블의 공통 길 모형을 지을 때 쓴다)
	//==============================================================================
	/**
	 * @returns { WebGLBuffer | null } 버퍼. (지워졌으면 null)
	 * @private
	 */
	getConstantAttributeBuffer() {
		return this.#constantAttributeBuffer;
	}

	//==============================================================================
	// 렌더링 컨텍스트 반환.
	//==============================================================================
	/**
	 * @returns { WebGL2RenderingContext } 자원을 지은 렌더링 컨텍스트.
	 */
	getWebGL2RenderingContext() {
		return this.#webGL2RenderingContext;
	}

	//==============================================================================
	// 셰이더 프로그램 반환.
	//==============================================================================
	/**
	 * @returns { ShaderProgram | null } 머티리얼이 참조하는 셰이더 프로그램. (렌더러 없이 읽었고 아직 렌더러가 찾아 쓰지 않았으면 null)
	 */
	getShaderProgram() {
		return this.#shaderProgram;
	}

	//==============================================================================
	// 원형 드로어블 목록 반환. (인스턴스는 이것을 베껴 버퍼와 머티리얼 원형을 나눠 쓴다, 바꾸지 않는다)
	//==============================================================================
	/**
	 * @returns { object[] } 원형 드로어블 목록.
	 */
	getDrawableList() {
		return this.#drawableList;
	}

	//==============================================================================
	// 머티리얼 원형 목록 반환. (기본 머티리얼이 마지막, 이 자산이 지었고 마지막 인스턴스가 destroy 할 때 지운다)
	//==============================================================================
	/**
	 * @returns { Material[] } 머티리얼 원형 목록. (sharedMaterial, 값을 바꾸면 이 자산을 쓰는 모든 인스턴스가 바뀐다)
	 */
	getMaterialList() {
		return this.#materialList;
	}

	//==============================================================================
	// 노드 원형 목록 반환. (올릴 때의 노드, 인스턴스는 이것을 베껴 포즈를 따로 든다)
	//==============================================================================
	/**
	 * @returns { object[] } 노드 원형 목록.
	 */
	getNodeList() {
		return this.#nodeList;
	}

	//==============================================================================
	// 루트 노드 목록 반환.
	//==============================================================================
	/**
	 * @returns { number[] } 루트 노드 번호 목록.
	 */
	getRootNodeIndices() {
		return this.#rootNodeIndices;
	}

	//==============================================================================
	// 스킨 원형 목록 반환. (조인트와 역바인드 행렬은 나눠 쓰고, 조인트 행렬 배열은 인스턴스마다 따로)
	//==============================================================================
	/**
	 * @returns { object[] } 스킨 원형 목록.
	 */
	getSkinList() {
		return this.#skinList;
	}

	//==============================================================================
	// 애니메이션 클립 목록 반환. (인스턴스가 모두 같은 목록을 나눠 쓴다, addAnimationsFromFbx* 로 더한 클립도 모두에게 보인다)
	//==============================================================================
	/**
	 * @returns { object[] } 애니메이션 클립 목록.
	 */
	getAnimationList() {
		return this.#animationList;
	}

	//==============================================================================
	// 꼭짓점 꼴의 버텍스 어레이 찾기. (원형 드로어블의 표준 꼴 버텍스 어레이와 꼴 열쇠로, 없으면 null)
	//==============================================================================
	/**
	 * @param { WebGLVertexArrayObject } sourceVertexArray 원형 드로어블의 버텍스 어레이. (인스턴스 드로어블도 같은 것)
	 * @param { string } layoutKey SkinnedModel.readVertexLayout 이 낸 꼴의 key.
	 * @returns { WebGLVertexArrayObject | null } 지어 둔 버텍스 어레이.
	 * @private
	 */
	findLayoutVertexArray(sourceVertexArray, layoutKey) {
		for (const layoutVertexArray of this.#layoutVertexArrayList) {
			if (layoutVertexArray.sourceVertexArray === sourceVertexArray && layoutVertexArray.layoutKey === layoutKey) {
				return layoutVertexArray.vertexArray;
			}
		}
		return null;
	}

	//==============================================================================
	// 꼭짓점 꼴의 버텍스 어레이 맡기기. (마지막 인스턴스가 destroy 할 때 같이 지운다)
	//==============================================================================
	/**
	 * @param { WebGLVertexArrayObject } sourceVertexArray 원형 드로어블의 버텍스 어레이.
	 * @param { string } layoutKey 꼴의 key.
	 * @param { WebGLVertexArrayObject } vertexArray 그 꼴로 지은 버텍스 어레이.
	 * @private
	 */
	addLayoutVertexArray(sourceVertexArray, layoutKey, vertexArray) {
		this.#layoutVertexArrayList.push({ sourceVertexArray: sourceVertexArray, layoutKey: layoutKey, vertexArray: vertexArray });
	}
}
