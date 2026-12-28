//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { createSceneGeometry } from "../../src/graphics3d/scene3dsettings.js";
import { readFitTransform, readPositionBounds } from "../../src/graphics3d/scene3dbounds.js";
import {
	addVector, composeMatrix, dotVector, IDENTITY_QUATERNION, intersectRayBounds, intersectRayTriangles, invertMatrix, multiplyMatrix, normalizeVector, scaleVector, transformBounds, transformDirection, transformPoint, uniteBounds,
} from "./scenemath.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const SHAPE_CACHE_LIMIT = 256; // 치수를 끄는 동안 지나간 모양이 쌓이지 않게.


//==============================================================================
// 물체의 모양 읽기와 화면에서 고르기. (엔진에 고르기가 없어 도구가 CPU 로 잰다)
// - 상자로 먼저 거르고 맞은 것만 세모까지 본다. 모델은 지금 자세의 꼭짓점을 셈해 담아 둔다.
//==============================================================================
export class ScenePicker {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { SceneDocument } */ #document;
	/** @private @type { WeakMap<object, object> } */ #meshCache; // 물체의 mesh → { positions, indices, bounds }.
	/** @private @type { Map<string, object> } */ #shapeCache; // 도형의 치수 → 같은 것.
	/** @private @type { WeakMap<object, object> } */ #poseCache; // SkinnedModel → { time, clipName, partList }.
	/** @private @type { WeakMap<object, object> } */ #fitCache; // 물체의 문서 → { model, bounds, fitMatrix }.

	/**
	 * @param { SceneDocument } document - 고치고 있는 씬.
	 */
	constructor(document) {
		this.#document = document;
		this.#meshCache = new System.WeakMap();
		this.#shapeCache = new System.Map();
		this.#poseCache = new System.WeakMap();
		this.#fitCache = new System.WeakMap();
	}

	//==============================================================================
	// 도형의 모양.
	//==============================================================================
	readMeshGeometry(mesh) {
		let geometry = this.#meshCache.get(mesh);
		if (geometry === undefined) {
			// 치수가 같은 도형은 물체가 여럿이어도 하나를 나눠 쓴다.
			const key = System.JSON.stringify(mesh);
			geometry = this.#shapeCache.get(key);
			if (geometry === undefined) {
				const { positions, indices } = createSceneGeometry(mesh);
				geometry = { positions: positions, indices: indices, bounds: readPositionBounds(positions) };
				if (this.#shapeCache.size >= SHAPE_CACHE_LIMIT) {
					this.#shapeCache.clear();
				}
				this.#shapeCache.set(key, geometry);
			}
			this.#meshCache.set(mesh, geometry);
		}
		return geometry;
	}

	//==============================================================================
	// 모델과 그 맞춤. (다 읽지 않았으면 null)
	//==============================================================================
	readModelFit(name) {
		const object = this.#document.getLayout().findObject(name);
		if (object === null || object.model === undefined || this.#document.getScene() === null) {
			return null;
		}
		const cached = this.#fitCache.get(object);
		if (cached !== undefined) {
			return cached;
		}
		const sceneObject = this.#document.getScene().findObject(name);
		const model = sceneObject !== null ? sceneObject.getModel() : null;
		const bounds = model !== null ? sceneObject.getModelBounds() : null;
		if (bounds === null) {
			return null;
		}
		let fitMatrix = null;
		if (object.fit !== undefined) {
			const fit = readFitTransform(bounds, object.fit.size !== undefined ? object.fit.size : 1, object.fit.axis !== undefined ? object.fit.axis : "largest");
			fitMatrix = composeMatrix(fit.translation, IDENTITY_QUATERNION, [fit.scale, fit.scale, fit.scale]);
		}
		const entry = { bounds: bounds, fitMatrix: fitMatrix };
		if (this.#document.getScene().isReady()) {
			this.#fitCache.set(object, entry);
		}
		return entry;
	}

	//==============================================================================
	// 물체 좌표의 상자. (모델은 맞춘 크기까지, 모양이 없으면 null)
	//==============================================================================
	getLocalBounds(name) {
		const object = this.#document.getLayout().findObject(name);
		if (object === null) {
			return null;
		}
		if (object.mesh !== undefined) {
			return this.readMeshGeometry(object.mesh).bounds;
		}
		const fit = this.readModelFit(name);
		return fit === null ? null : (fit.fitMatrix !== null ? transformBounds(fit.fitMatrix, fit.bounds) : fit.bounds);
	}

	getWorldBounds(name) {
		const bounds = this.getLocalBounds(name);
		return bounds !== null ? transformBounds(this.#document.getLayout().getWorldMatrix(name), bounds) : null;
	}

	//==============================================================================
	// 물체들과 딸린 것까지 두르는 월드의 상자.
	//==============================================================================
	getBranchBounds(nameList) {
		const layout = this.#document.getLayout();
		let bounds = null;
		for (const name of new System.Set(nameList.flatMap((rootName) => layout.readBranchNameList(rootName)))) {
			bounds = uniteBounds(bounds, this.getWorldBounds(name));
		}
		return bounds;
	}

	//==============================================================================
	// 그리는 모양과 행렬. (테두리와 뼈대 선)
	//==============================================================================
	readDrawItem(name) {
		const object = this.#document.getLayout().findObject(name);
		if (object === null) {
			return null;
		}
		const worldMatrix = this.#document.getLayout().getWorldMatrix(name);
		if (object.mesh !== undefined) {
			return { mesh: object.mesh, matrix: worldMatrix };
		}
		const fit = this.readModelFit(name);
		if (fit === null) {
			return null;
		}
		const model = this.#document.getScene().findObject(name).getModel();
		return model !== null ? { model: model, matrix: fit.fitMatrix !== null ? multiplyMatrix(worldMatrix, fit.fitMatrix) : worldMatrix } : null;
	}

	//==============================================================================
	// 물체의 세모들. (모델은 지금 자세로)
	//==============================================================================
	readPartList(name) {
		const object = this.#document.getLayout().findObject(name);
		if (object !== null && object.mesh !== undefined) {
			return [this.readMeshGeometry(object.mesh)];
		}
		const sceneObject = this.#document.getScene().findObject(name);
		const model = sceneObject !== null ? sceneObject.getModel() : null;
		if (model === null) {
			return [];
		}
		const time = sceneObject.getAnimationTime();
		const clipName = object.animation !== undefined ? String(object.animation.clip) : "";
		const cached = this.#poseCache.get(model);
		if (cached !== undefined && cached.time === time && cached.clipName === clipName) {
			return cached.partList;
		}
		const skinList = model.getSkinList();
		const partList = model.getDrawableList().map((drawable) => {
			const { positions, joints, weights, indices } = drawable.meshDescription;
			const posedPositions = poseVertices(positions, joints, weights, skinList[drawable.skinIndex].jointMatrixArray);
			return { positions: posedPositions, indices: indices !== undefined && indices !== null ? indices : System.Array.from({ length: positions.length / 3 }, (item, index) => index) };
		});
		this.#poseCache.set(model, { time: time, clipName: clipName, partList: partList });
		return partList;
	}

	//==============================================================================
	// 빛줄기에 맞는 가장 가까운 물체. (숨은 것과 뺄 것은 건너뛴다)
	//==============================================================================
	/**
	 * @param { { origin: Array<number>, direction: Array<number> } } ray - 월드의 빛줄기.
	 * @param { Function } [isIgnored] - (이름) => boolean. 건너뛸 물체.
	 * @returns { object | null } { name, distance, point, normal }.
	 */
	pick(ray, isIgnored = () => false) {
		const layout = this.#document.getLayout();
		const candidateList = [];
		for (const object of layout.getObjects()) {
			const isShape = object.mesh !== undefined || object.model !== undefined;
			if (!isShape || isIgnored(object.name) || !layout.isShown(object.name)) {
				continue;
			}
			const item = this.readDrawItem(object.name);
			if (item === null) {
				continue;
			}
			// 클립이 도는 모델은 자세가 상자를 벗어날 수 있어 넉넉히 잡는다.
			const restBounds = item.mesh !== undefined ? this.readMeshGeometry(item.mesh).bounds : growBounds(this.readModelFit(object.name).bounds, object.animation !== undefined ? 0.6 : 0.02);
			const inverseMatrix = invertMatrix(item.matrix);
			if (inverseMatrix === null) {
				continue;
			}
			const localRay = { origin: transformPoint(inverseMatrix, ray.origin), direction: transformDirection(inverseMatrix, ray.direction) };
			const distance = intersectRayBounds(localRay, restBounds);
			if (distance !== null) {
				candidateList.push({ name: object.name, distance: distance, localRay: localRay, matrix: item.matrix });
			}
		}
		candidateList.sort((first, second) => first.distance - second.distance);
		let nearest = null;
		for (const candidate of candidateList) {
			if (nearest !== null && candidate.distance > nearest.distance) {
				break;
			}
			for (const part of this.readPartList(candidate.name)) {
				const hit = intersectRayTriangles(candidate.localRay, part.positions, part.indices);
				if (hit !== null && (nearest === null || hit.distance < nearest.distance)) {
					nearest = { name: candidate.name, distance: hit.distance, matrix: candidate.matrix, localNormal: hit.normal };
				}
			}
		}
		if (nearest === null) {
			return null;
		}
		// 면의 법선은 역행렬의 전치로 옮긴다. (크기가 축마다 달라도 곧게)
		const inverse = invertMatrix(nearest.matrix);
		const [x, y, z] = nearest.localNormal;
		let normal = normalizeVector([inverse[0] * x + inverse[1] * y + inverse[2] * z, inverse[4] * x + inverse[5] * y + inverse[6] * z, inverse[8] * x + inverse[9] * y + inverse[10] * z]);
		if (dotVector(normal, ray.direction) > 0) {
			normal = scaleVector(normal, -1);
		}
		return { name: nearest.name, distance: nearest.distance, point: addVector(ray.origin, scaleVector(ray.direction, nearest.distance)), normal: normal };
	}

	//==============================================================================
	// 화면의 점에 가장 가까운 꼭짓점. (꼭짓점에 붙이기)
	//==============================================================================
	/**
	 * @param { Array<string> } nameList - 볼 물체들.
	 * @param { Function } project - (월드의 점) => { x, y, depth } | null.
	 * @param { number } x - 화면의 점.
	 * @param { number } y - 화면의 점.
	 * @param { number } maximumDistance - 이보다 먼 것은 버린다. (화면 점)
	 * @returns { Array<number> | null } 월드의 꼭짓점.
	 */
	findNearestVertex(nameList, project, x, y, maximumDistance) {
		let nearestPoint = null;
		let nearestDistance = maximumDistance;
		let nearestDepth = System.Infinity;
		for (const name of nameList) {
			const item = this.readDrawItem(name);
			if (item === null) {
				continue;
			}
			for (const part of this.readPartList(name)) {
				for (let index = 0; index < part.positions.length; index += 3) {
					const point = transformPoint(item.matrix, [part.positions[index], part.positions[index + 1], part.positions[index + 2]]);
					const projected = project(point);
					if (projected === null) {
						continue;
					}
					const distance = System.Math.hypot(projected.x - x, projected.y - y);
					// 화면에서 거의 같은 자리면 앞에 있는 것을 고른다.
					if (distance < nearestDistance - 1 || (distance < nearestDistance + 1 && distance < maximumDistance && projected.depth < nearestDepth)) {
						nearestDistance = distance;
						nearestDepth = projected.depth;
						nearestPoint = point;
					}
				}
			}
		}
		return nearestPoint;
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
function growBounds(bounds, amount) {
	const margin = System.Math.max(...bounds.maximum.map((value, axis) => value - bounds.minimum[axis])) * amount;
	return { minimum: bounds.minimum.map((value) => value - margin), maximum: bounds.maximum.map((value) => value + margin) };
}

//==============================================================================
// 꼭짓점을 관절 행렬로 옮기기.
//==============================================================================
function poseVertices(positions, joints, weights, matrices) {
	const result = new System.Float32Array(positions.length);
	for (let vertexIndex = 0; vertexIndex * 3 < positions.length; ++vertexIndex) {
		const x = positions[vertexIndex * 3];
		const y = positions[vertexIndex * 3 + 1];
		const z = positions[vertexIndex * 3 + 2];
		for (let slot = 0; slot < 4; ++slot) {
			const weight = weights[vertexIndex * 4 + slot];
			const offset = joints[vertexIndex * 4 + slot] * 16;
			if (!(weight > 0) || offset + 16 > matrices.length) {
				continue;
			}
			for (let row = 0; row < 3; ++row) {
				result[vertexIndex * 3 + row] += weight * (matrices[offset + row] * x + matrices[offset + 4 + row] * y + matrices[offset + 8 + row] * z + matrices[offset + 12 + row]);
			}
		}
	}
	return result;
}
