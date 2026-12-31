//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { FoliageData } from "../../src/graphics3d/foliagedata.js";
import { Scene3D } from "../../src/graphics3d/scene3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const THUMBNAIL_SIZE = 168;
const FOLIAGE_FILE_NAME = "item.foliage";
const THUMBNAIL_SCENE = {
	kind: "scene3d", version: 1, activeCamera: "main",
	cameras: [{ name: "main", fieldOfView: 0.5, eyePosition: [2.2, 1.7, 3.2], targetPosition: [0, 0, 0], fit: { object: "item", margin: 1.12 } }],
	light: { isEnergyNormalized: true, sunDirection: [-0.4, -0.9, -0.55], sunColor: [2.6, 2.5, 2.35], skyColor: [0.62, 0.66, 0.74], groundColor: [0.3, 0.28, 0.27], fillDirection: [0.9, -0.2, -0.3], fillColor: [0.4, 0.42, 0.5] },
	environment: { backgroundColor: [0.0176, 0.0176, 0.0188] },
};
const DEFAULT_MATERIAL = { name: "item", type: "lit", baseColorFactor: [0.56, 0.55, 0.53], roughnessFactor: 0.55 };


//==============================================================================
// 애셋의 작은 그림과 치수. (씬과 같은 컨텍스트로 씬을 그리기 바로 앞에 귀퉁이에 그려 옮겨 담는다, 화면에는 보이지 않는다)
//==============================================================================
export class ThumbnailMaker {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { Array<object> } */ #waitingList; // 그릴 차례. ({ scene, resolve })
	/** @private @type { Promise<any> } */ #loadPromise; // 읽기는 하나씩.

	constructor(webGL2RenderingContext) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#waitingList = [];
		this.#loadPromise = System.Promise.resolve();
	}

	//==============================================================================
	// 그림 하나 맡기기.
	//==============================================================================
	/**
	 * @param { object } object - 그릴 물체. (mesh 나 model 이나 prefab)
	 * @param { object | null } material - 입힐 재질. (null 은 회색, 모델은 저의 재질)
	 * @param { Function } readFile - (경로) => Uint8Array | null.
	 * @returns { Promise<object> } { url, bounds, clipNameList, triangleCount }.
	 */
	make(object, material, readFile) {
		const promise = this.#loadPromise.then(() => this.#make(object, material, readFile));
		this.#loadPromise = promise.catch(() => {});
		return promise;
	}

	//==============================================================================
	// 내장 풀이나 판 하나의 그림 맡기기. (하나만 심은 뿌리기로 그린다)
	//==============================================================================
	/**
	 * @param { object } mesh - 씬 파일의 단계의 mesh.
	 * @param { object | null } material - 입힐 재질. (null 은 메시의 색 그대로)
	 * @param { Function } readFile - (경로) => Uint8Array | null.
	 * @returns { Promise<object> } make 와 같은 것.
	 */
	makeFoliage(mesh, material, readFile) {
		const level = material !== null ? { mesh: mesh, material: "item" } : { mesh: mesh };
		const foliageData = FoliageData.create();
		foliageData.addType({ levels: [{ source: "", endDistance: 1000 }] });
		foliageData.addInstance(0, { position: [0, 0, 0] });
		return this.make({ foliage: { file: FOLIAGE_FILE_NAME, types: [{ levels: [level] }] } }, material, (path) => path === FOLIAGE_FILE_NAME ? foliageData.writeBytes() : readFile(path));
	}

	async #make(object, material, readFile) {
		const usedMaterial = material !== null ? { ...material, name: "item" } : (object.mesh !== undefined ? DEFAULT_MATERIAL : null);
		const item = { ...object, name: "item", streaming: undefined };
		if (usedMaterial !== null && object.foliage === undefined) {
			item.material = "item";
		}
		const data = { ...THUMBNAIL_SCENE, materials: usedMaterial !== null ? [usedMaterial] : [], objects: [item] };
		const scene = await Scene3D.createFromFiles(this.#webGL2RenderingContext, System.JSON.stringify(data), async (path) => readFile(path));
		return new System.Promise((resolve, reject) => {
			this.#waitingList.push({ scene: scene, resolve: resolve, reject: reject });
		});
	}

	//==============================================================================
	// 차례의 것 하나 그리기. (씬을 그리기 바로 앞에 부른다)
	//==============================================================================
	/**
	 * @returns { boolean } 그렸으면 true.
	 */
	drawNext() {
		const waiting = this.#waitingList.shift();
		if (waiting === undefined) {
			return false;
		}
		const { scene } = waiting;
		const canvas = this.#webGL2RenderingContext.canvas;
		const size = System.Math.min(THUMBNAIL_SIZE, canvas.width, canvas.height);
		try {
			scene.getRenderer().setAsyncProgramBuild(false);
			for (let count = 0; count < 2; ++count) {
				scene.draw(null, [0, 0, size, size]);
			}
			const picture = System.document.createElement("canvas");
			picture.width = size;
			picture.height = size;
			picture.getContext("2d").drawImage(canvas, 0, canvas.height - size, size, size, 0, 0, size, size);
			const sceneObject = scene.findObject("item");
			const model = sceneObject.getModel();
			waiting.resolve({
				url: picture.toDataURL("image/webp", 0.9), bounds: model !== null ? sceneObject.getModelBounds() : sceneObject.getBounds(), clipNameList: sceneObject.getAnimationNameList(),
				triangleCount: model !== null ? model.getDrawableList().reduce((sum, drawable) => sum + (drawable.isIndexed ? drawable.indexCount : drawable.vertexCount) / 3, 0) : 0,
			});
		}
		catch (error) {
			waiting.reject(error);
		}
		scene.destroy();
		return true;
	}
}
