//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { readTerrainLayers } from "./scene3ddocument.js";
import { Terrain3D } from "./terrain3d.js";
import { TerrainLayerSet } from "./terrainlayerset.js";
import { TerrainMaterial, TerrainToonMaterial } from "./terrainmaterial.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const DEFAULT_TEXTURE_SIZE = 512; // TerrainLayerSet 의 처음 값.
const DEFAULT_LAYER_VALUES = System.Object.freeze({ tileSize: 4, color: [1, 1, 1], roughness: 1, metallic: 0, normalScale: 1 }); // TerrainLayerSet 의 처음 값.
const DEFAULT_PIXEL_ERROR = 5; // Terrain3D 의 처음 값.
const DEFAULT_HEIGHT_TRANSITION = 0.2; // TerrainMaterial 의 처음 값.
const DEFAULT_TRIPLANAR_SHARPNESS = 4; // TerrainMaterial 의 처음 값.


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 칸 하나 읽기. (적지 않았으면 처음 값)
//==============================================================================
function readValue(settings, name, defaultValue) {
	const value = settings[name];
	return value !== undefined && value !== null ? value : defaultValue;
}


//==============================================================================
// 씬의 지형 하나. (물체의 terrain 칸을 Terrain3D 와 TerrainLayerSet 과 지형 재질로 조립한다, Scene3D 가 쥔다)
// - 고칠 때는 두 걸음이다. createPlan 이 새로 읽을 그림을 고르고(아무것도 바꾸지 않는다), 그림을 다 읽은 뒤 apply 가 한 번에 건다.
//   그래서 그림을 읽지 못하면 앞의 모습 그대로다.
// - 바뀐 것만 다시 짓는다. 레이어의 값은 유니폼만, 그림은 그 레이어의 장만, 레이어 수와 그림 크기는 묶음을, 재질의 갈래는 재질을 다시 짓는다.
//==============================================================================
/** @private */
export class SceneTerrain extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { object } */ #renderer;
	/** @private @type { object } */ #dataEntry; // 씬이 쥔 지형 자료의 칸. ({ key, data, ... })
	/** @private @type { Terrain3D | null } */ #terrain;
	/** @private @type { number } */ #patchSize;
	/** @private @type { TerrainLayerSet | null } */ #layerSet;
	/** @private @type { string } */ #layerSetKey;
	/** @private @type { Array<{ color: string, detail: string }> } */ #imageKeyList; // 레이어마다 올린 그림.
	/** @private @type { object | null } */ #material;
	/** @private @type { string } */ #materialKey;
	/** @private @type { object } */ #drawOptions;

	//==============================================================================
	// 생성. (첫 apply 가 GPU 자원을 짓는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } renderer - ToonRenderer.
	 * @param { object } dataEntry - 씬이 쥔 지형 자료의 칸.
	 */
	constructor(renderer, dataEntry) {
		super();

		this.#renderer = renderer;
		this.#dataEntry = dataEntry;
		this.#terrain = null;
		this.#patchSize = 0;
		this.#layerSet = null;
		this.#layerSetKey = "";
		this.#imageKeyList = [];
		this.#material = null;
		this.#materialKey = "";
		this.#drawOptions = {};
	}

	//==============================================================================
	// 지형 자료의 칸 반환.
	//==============================================================================
	/**
	 * @returns { object } 칸.
	 */
	getDataEntry() {
		return this.#dataEntry;
	}

	//==============================================================================
	// 그리는 지형 반환.
	//==============================================================================
	/**
	 * @returns { Terrain3D } 지형.
	 */
	getTerrain() {
		return this.#terrain;
	}

	//==============================================================================
	// 문서에 맞추려면 새로 읽을 그림 고르기. (지금 것은 바꾸지 않는다)
	//==============================================================================
	/**
	 * @param { object } settings - 물체의 terrain 칸.
	 * @param { Function } readFileKey - (그림 경로) → 그 파일의 열쇠. (같은 경로의 새 파일은 열쇠가 다르다)
	 * @returns { object } { layerSetKey, layerCount, textureSize, imageList: [{ index, part ("color" 나 "detail"), key, fileList: [경로 | null, 경로 | null], images }] }.
	 */
	createPlan(settings, readFileKey) {
		const layers = readTerrainLayers(settings);
		// 자료의 레이어가 문서보다 많으면 나머지는 흰 레이어다. (묶음에 없는 레이어만 덮은 자리가 없게)
		const layerCount = System.Math.max(layers.length, this.#dataEntry.data.getLayerCount());
		const pairList = [];
		for (let index = 0; index < layerCount; ++index) {
			const layer = index < layers.length ? layers[index] : {};
			pairList.push({ index: index, part: "color", fileList: [readValue(layer, "baseColorTexture", null), readValue(layer, "heightTexture", null)] });
			pairList.push({ index: index, part: "detail", fileList: [readValue(layer, "normalTexture", null), readValue(layer, "occlusionRoughnessTexture", null)] });
		}
		const hasImage = pairList.some((pair) => pair.fileList.some((file) => file !== null));
		const textureSize = readValue(settings, "textureSize", hasImage ? DEFAULT_TEXTURE_SIZE : 1); // 그림이 하나도 없으면 한 화소면 된다.
		const layerSetKey = `${layerCount}|${textureSize}|${readValue(settings, "anisotropy", "")}`;
		const isLayerSetKept = layerSetKey === this.#layerSetKey;
		const imageList = [];
		for (const pair of pairList) {
			const key = pair.fileList.map((file) => file !== null ? readFileKey(file) : "").join("|");
			const appliedKey = isLayerSetKept ? this.#imageKeyList[pair.index][pair.part] : "|";
			if (key !== appliedKey) {
				imageList.push({ ...pair, key: key, images: [null, null] });
			}
		}
		return { layerSetKey: layerSetKey, layerCount: layerCount, textureSize: textureSize, imageList: imageList };
	}

	//==============================================================================
	// 문서의 값 걸기. (계획의 그림은 다 읽은 것이어야 한다)
	//==============================================================================
	/**
	 * @param { object } settings - 물체의 terrain 칸.
	 * @param { object } plan - createPlan 의 결과. (images 를 채운 것)
	 * @param { object } drawOptions - 물체의 그리기 꼴. (castsShadow, receivesShadow 같은 것)
	 */
	apply(settings, plan, drawOptions) {
		const patchSize = readValue(settings, "patchSize", 0);
		if (this.#terrain === null || this.#patchSize !== patchSize) {
			const position = this.#terrain !== null ? this.#terrain.getPosition() : null;
			this.#deleteTerrain();
			this.#patchSize = patchSize;
			this.#terrain = new Terrain3D(this.#renderer, this.#dataEntry.data, patchSize > 0 ? { patchSize: patchSize } : {});
			if (position !== null) {
				this.#terrain.setPosition(position.x, position.y, position.z);
			}
			this.#materialKey = "";
			this.#drawOptions = {};
		}
		this.#applyLayers(settings, plan);
		this.#applyMaterial(settings);
		this.#terrain.setPixelError(readValue(settings, "pixelError", DEFAULT_PIXEL_ERROR));
		for (const name of new System.Set([...System.Object.keys(this.#drawOptions), ...System.Object.keys(drawOptions)])) {
			if (this.#drawOptions[name] !== drawOptions[name]) {
				this.#terrain.setDrawOption(name, drawOptions[name]);
			}
		}
		this.#drawOptions = drawOptions;
	}

	//==============================================================================
	// 자료의 칸에 새로 끼운 자료로 지형만 다시 짓기. (레이어와 재질과 그리기 꼴은 그대로 이어 쓴다)
	//==============================================================================
	rebuildTerrain() {
		const previousTerrain = this.#terrain;
		const position = previousTerrain.getPosition();
		const terrain = new Terrain3D(this.#renderer, this.#dataEntry.data, this.#patchSize > 0 ? { patchSize: this.#patchSize } : {});
		terrain.setPosition(position.x, position.y, position.z);
		terrain.setMaterial(this.#material);
		terrain.setPixelError(previousTerrain.getPixelError());
		for (const name of System.Object.keys(this.#drawOptions)) {
			terrain.setDrawOption(name, this.#drawOptions[name]);
		}
		this.#terrain = terrain;
		previousTerrain.destroy();
	}

	//==============================================================================
	// 레이어의 값과 그림 걸기.
	//==============================================================================
	#applyLayers(settings, plan) {
		if (this.#layerSetKey !== plan.layerSetKey) {
			if (this.#layerSet !== null) {
				this.#layerSet.destroy();
			}
			this.#layerSetKey = plan.layerSetKey;
			const anisotropy = readValue(settings, "anisotropy", undefined);
			this.#layerSet = new TerrainLayerSet(this.#renderer, { layerCount: plan.layerCount, textureSize: plan.textureSize, anisotropy: anisotropy });
			this.#imageKeyList = System.Array.from({ length: plan.layerCount }, () => ({ color: "|", detail: "|" }));
			this.#materialKey = "";
		}
		const layers = readTerrainLayers(settings);
		for (let index = 0; index < plan.layerCount; ++index) {
			const layer = index < layers.length ? layers[index] : {};
			const values = {};
			for (const name of System.Object.keys(DEFAULT_LAYER_VALUES)) {
				values[name] = readValue(layer, name, DEFAULT_LAYER_VALUES[name]);
			}
			const appliedValues = this.#layerSet.getLayer(index);
			if (System.JSON.stringify(values) !== System.JSON.stringify(appliedValues)) {
				this.#layerSet.setLayer(index, values);
			}
		}
		for (const { index, part, key, images } of plan.imageList) {
			if (part === "color") {
				this.#layerSet.setLayerColorImages(index, images[0], images[1]);
			}
			else {
				this.#layerSet.setLayerDetailImages(index, images[0], images[1]);
			}
			this.#imageKeyList[index][part] = key;
		}
	}

	//==============================================================================
	// 재질 걸기. (갈래가 바뀌면 다시 짓는다)
	//==============================================================================
	#applyMaterial(settings) {
		const isToon = settings.materialType === "toon";
		const isTriplanar = settings.isTriplanar === true;
		const isHeightBlended = settings.isHeightBlended === true;
		const materialKey = `${isToon}|${isTriplanar}|${isHeightBlended}`;
		if (this.#materialKey !== materialKey) {
			this.#deleteMaterial();
			const options = { name: "sceneTerrain", isTriplanar: isTriplanar, isHeightBlended: isHeightBlended };
			this.#material = isToon ? new TerrainToonMaterial(this.#layerSet, options) : new TerrainMaterial(this.#layerSet, options);
			this.#materialKey = materialKey;
			this.#terrain.setMaterial(this.#material);
		}
		const heightTransition = readValue(settings, "heightTransition", DEFAULT_HEIGHT_TRANSITION);
		if (this.#material.getHeightTransition() !== heightTransition) {
			this.#material.setHeightTransition(heightTransition);
		}
		const triplanarSharpness = readValue(settings, "triplanarSharpness", DEFAULT_TRIPLANAR_SHARPNESS);
		if (this.#material.getTriplanarSharpness() !== triplanarSharpness) {
			this.#material.setTriplanarSharpness(triplanarSharpness);
		}
	}

	//==============================================================================
	// 지형 지우기.
	//==============================================================================
	#deleteTerrain() {
		if (this.#terrain !== null) {
			this.#terrain.destroy();
			this.#terrain = null;
		}
	}

	//==============================================================================
	// 재질 지우기. (지은 셰이더 프로그램까지)
	//==============================================================================
	#deleteMaterial() {
		if (this.#material !== null) {
			this.#renderer.deleteMaterial(this.#material);
			this.#material = null;
		}
	}

	//==============================================================================
	// 파괴. (GPU 자원을 모두 놓는다, 지형 자료는 씬의 것이라 남긴다)
	//==============================================================================
	/**
	 * @override
	 */
	destroy() {
		this.#deleteTerrain();
		this.#deleteMaterial();
		if (this.#layerSet !== null) {
			this.#layerSet.destroy();
			this.#layerSet = null;
		}
		super.destroy();
	}
}
