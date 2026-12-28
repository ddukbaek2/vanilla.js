//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { createSceneGeometry } from "../../src/graphics3d/scene3dsettings.js";
import { readFitTransform, readPositionBounds } from "../../src/graphics3d/scene3dbounds.js";
import { Vector3 } from "../../src/base/vector3.js";
import { isGroundObject, isShapedObject, readTransform } from "./scenedata.js";
import {
	addVector, composeMatrix, dotVector, IDENTITY_MATRIX, IDENTITY_QUATERNION, intersectRayBounds, intersectRayTriangles, invertMatrix, multiplyMatrix, normalizeQuaternion, normalizeVector, scaleVector, transformBounds, transformDirection, transformPoint, uniteBounds,
} from "./scenemath.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const SHAPE_CACHE_LIMIT = 256; // 치수를 끄는 동안 지나간 모양이 쌓이지 않게.
const TERRAIN_CELL_LIMIT = 128; // 테두리와 뼈대 선으로 그리는 지형의 한 변의 칸 수.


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
	/** @private @type { WeakMap<object, Array<object>> } */ #prefabCache; // 프리팹 안의 첫 물체 → 보이는 모양들. (프리팹을 다시 펼치면 물체가 새것이라 저절로 낡는다)
	/** @private @type { WeakMap<object, object> } */ #terrainCache; // TerrainData → { revision, geometry }. (테두리와 뼈대 선에 쓰는 성긴 격자)

	/**
	 * @param { SceneDocument } document - 고치고 있는 씬.
	 */
	constructor(document) {
		this.#document = document;
		this.#meshCache = new System.WeakMap();
		this.#shapeCache = new System.Map();
		this.#poseCache = new System.WeakMap();
		this.#fitCache = new System.WeakMap();
		this.#prefabCache = new System.WeakMap();
		this.#terrainCache = new System.WeakMap();
	}

	//==============================================================================
	// 지형의 성긴 격자. (테두리와 뼈대 선에만 쓴다, 고르기는 지형의 광선으로 본디 격자를 본다)
	//==============================================================================
	#readTerrainGeometry(sceneObject) {
		const data = sceneObject.getTerrainData();
		const revision = this.#document.getTerrainRevision(data);
		const cached = this.#terrainCache.get(data);
		if (cached !== undefined && cached.revision === revision) {
			return cached.geometry;
		}
		const cellCount = data.getResolution() - 1;
		const step = System.Math.max(1, cellCount / TERRAIN_CELL_LIMIT);
		const count = cellCount / step + 1;
		const heights = data.getHeights();
		const positions = new System.Float32Array(count * count * 3);
		for (let row = 0; row < count; ++row) {
			for (let column = 0; column < count; ++column) {
				const offset = (row * count + column) * 3;
				positions[offset] = column * step * data.getCellWidth();
				positions[offset + 1] = heights[row * step * (cellCount + 1) + column * step];
				positions[offset + 2] = row * step * data.getCellDepth();
			}
		}
		// 칸 수가 같으면 세모와 모서리의 번호도 같다. (자리만 새로 올린다)
		const geometry = { positions: positions, cellCount: count - 1 };
		this.#terrainCache.set(data, { revision: revision, geometry: geometry });
		return geometry;
	}

	//==============================================================================
	// 지형 하나에 빛줄기 쏘기. (위의 물체에 가리지 않는다, 붓이 쓴다)
	//==============================================================================
	/**
	 * @param { string } name - 지형 물체의 이름.
	 * @param { { origin: Array<number>, direction: Array<number> } } ray - 월드의 빛줄기.
	 * @returns { object | null } { distance, point, normal }.
	 */
	pickTerrain(name, ray) {
		const scene = this.#document.getScene();
		const sceneObject = scene !== null ? scene.findObject(name) : null;
		return sceneObject !== null && sceneObject.getTerrain() !== null ? raycastTerrain(sceneObject, ray) : null;
	}

	//==============================================================================
	// 심을 땅 하나에 빛줄기 쏘기. (지형이나 도형이나 모형, 다른 물체에 가리지 않는다)
	//==============================================================================
	/**
	 * @param { string } name - 땅이 되는 물체의 이름.
	 * @param { { origin: Array<number>, direction: Array<number> } } ray - 월드의 빛줄기.
	 * @returns { object | null } { distance, point, normal }.
	 */
	pickGround(name, ray) {
		const object = this.#document.getLayout().findObject(name);
		return object !== null && object.terrain !== undefined ? this.pickTerrain(name, ray) : this.pick(ray, (otherName) => otherName !== name);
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
	#readModelFit({ object, sceneObject }) {
		const cached = this.#fitCache.get(object);
		if (cached !== undefined) {
			return cached;
		}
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
	// 물체가 그리는 모양들. (도형이나 모델이나 지형이면 하나, 프리팹이면 안의 보이는 것 모두, 빈 물체면 없다)
	//==============================================================================
	/**
	 * @param { string } name - 문서에 있는 물체의 이름.
	 * @returns { Array<object> } { object (물체의 값), sceneObject, matrix (월드) }.
	 */
	readShapeList(name) {
		const layout = this.#document.getLayout();
		const object = layout.findObject(name);
		const scene = this.#document.getScene();
		if (object === null || scene === null) {
			return [];
		}
		if (object.mesh !== undefined || object.model !== undefined) {
			return [{ object: object, sceneObject: scene.findObject(name), matrix: layout.getWorldMatrix(name) }];
		}
		if (isGroundObject(object)) {
			return [{ object: object, sceneObject: scene.findObject(name), matrix: createTranslation(layout.getWorldMatrix(name)) }];
		}
		if (object.prefab === undefined) {
			return [];
		}
		const worldMatrix = layout.getWorldMatrix(name);
		return this.#readPrefabShapes(scene.findObject(name)).map((shape) => ({ object: shape.object, sceneObject: shape.sceneObject, matrix: isGroundObject(shape.object) ? createTranslation(multiplyMatrix(worldMatrix, shape.localMatrix)) : multiplyMatrix(worldMatrix, shape.localMatrix) }));
	}

	//==============================================================================
	// 프리팹 안의 보이는 모양들. (놓은 물체에서 본 행렬, 다 읽지 않았으면 빈 배열)
	//==============================================================================
	#readPrefabShapes(rootObject) {
		const partList = rootObject !== null ? rootObject.getPrefabObjectList() : [];
		if (partList.length === 0) {
			return [];
		}
		const cached = this.#prefabCache.get(partList[0]);
		if (cached !== undefined) {
			return cached;
		}
		const partTable = new System.Map(); // 이름 → { matrix, isShown }. (부모가 늘 먼저 있는 것은 아니라 찾을 때 셈한다)
		const settingsTable = new System.Map(partList.map((part) => [part.getName(), part.getSettings()]));
		const read = (partName) => {
			const settings = settingsTable.get(partName);
			if (settings === undefined) {
				return { matrix: IDENTITY_MATRIX, isShown: true }; // 놓은 물체.
			}
			if (!partTable.has(partName)) {
				const parent = read(settings.parent);
				const transform = readTransform(settings);
				partTable.set(partName, { matrix: multiplyMatrix(parent.matrix, composeMatrix(transform.position, normalizeQuaternion(transform.rotation), transform.scale)), isShown: parent.isShown && settings.isVisible !== false });
			}
			return partTable.get(partName);
		};
		const shapeList = partList.map((part) => ({ object: settingsTable.get(part.getName()), sceneObject: part, ...read(part.getName()) })).filter((part) => part.isShown && isShapedObject(part.object)).map((part) => ({ object: part.object, sceneObject: part.sceneObject, localMatrix: part.matrix }));
		this.#prefabCache.set(partList[0], shapeList);
		return shapeList;
	}

	//==============================================================================
	// 모양 하나의 물체 좌표의 상자. (모델은 맞춘 크기까지, 다 읽지 않았으면 null)
	//==============================================================================
	#readShapeBounds(shape) {
		if (shape.object.mesh !== undefined) {
			return this.readMeshGeometry(shape.object.mesh).bounds;
		}
		if (shape.object.terrain !== undefined) {
			const terrain = shape.sceneObject !== null ? shape.sceneObject.getTerrain() : null;
			return terrain !== null ? terrain.getBounds() : null;
		}
		if (shape.object.foliage !== undefined) {
			return shape.sceneObject !== null ? shape.sceneObject.getModelBounds() : null; // 심은 것을 두르는 상자.
		}
		const fit = this.#readModelFit(shape);
		return fit === null ? null : (fit.fitMatrix !== null ? transformBounds(fit.fitMatrix, fit.bounds) : fit.bounds);
	}

	getWorldBounds(name) {
		let bounds = null;
		for (const shape of this.readShapeList(name)) {
			const shapeBounds = this.#readShapeBounds(shape);
			bounds = shapeBounds !== null ? uniteBounds(bounds, transformBounds(shape.matrix, shapeBounds)) : bounds;
		}
		return bounds;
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
	readDrawItemList(name) {
		return this.readShapeList(name).map((shape) => this.#readDrawItem(shape)).filter((item) => item !== null);
	}

	#readDrawItem(shape) {
		if (shape.object.foliage !== undefined) {
			return null; // 심은 것마다 테두리를 두르면 땅이 덮인다.
		}
		if (shape.object.mesh !== undefined) {
			return { mesh: shape.object.mesh, matrix: shape.matrix };
		}
		if (shape.object.terrain !== undefined) {
			return shape.sceneObject !== null && shape.sceneObject.getTerrain() !== null ? { terrain: this.#readTerrainGeometry(shape.sceneObject), matrix: shape.matrix } : null;
		}
		const fit = this.#readModelFit(shape);
		if (fit === null) {
			return null;
		}
		const model = shape.sceneObject.getModel();
		return model !== null ? { model: model, matrix: fit.fitMatrix !== null ? multiplyMatrix(shape.matrix, fit.fitMatrix) : shape.matrix } : null;
	}

	//==============================================================================
	// 물체의 세모들. (모델은 지금 자세로)
	//==============================================================================
	#readPartList({ object, sceneObject }) {
		if (object.mesh !== undefined) {
			return [this.readMeshGeometry(object.mesh)];
		}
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
		let nearest = null;
		for (const object of layout.getObjects()) {
			if ((!isShapedObject(object) && object.prefab === undefined) || isIgnored(object.name) || !layout.isShown(object.name)) {
				continue;
			}
			for (const shape of this.readShapeList(object.name)) {
				if (shape.object.terrain !== undefined) {
					const hit = shape.sceneObject !== null && shape.sceneObject.getTerrain() !== null ? raycastTerrain(shape.sceneObject, ray) : null;
					if (hit !== null && (nearest === null || hit.distance < nearest.distance)) {
						nearest = { name: object.name, distance: hit.distance, matrix: null, normal: hit.normal };
					}
					continue;
				}
				const item = this.#readDrawItem(shape);
				const inverseMatrix = item !== null ? invertMatrix(item.matrix) : null;
				if (inverseMatrix === null) {
					continue;
				}
				// 클립이 도는 모델은 자세가 상자를 벗어날 수 있어 넉넉히 잡는다.
				const restBounds = item.mesh !== undefined ? this.readMeshGeometry(item.mesh).bounds : growBounds(this.#readModelFit(shape).bounds, shape.object.animation !== undefined ? 0.6 : 0.02);
				const localRay = { origin: transformPoint(inverseMatrix, ray.origin), direction: transformDirection(inverseMatrix, ray.direction) };
				const distance = intersectRayBounds(localRay, restBounds);
				if (distance !== null) {
					candidateList.push({ name: object.name, shape: shape, distance: distance, localRay: localRay, matrix: item.matrix });
				}
			}
		}
		candidateList.sort((first, second) => first.distance - second.distance);
		for (const candidate of candidateList) {
			if (nearest !== null && candidate.distance > nearest.distance) {
				break;
			}
			for (const part of this.#readPartList(candidate.shape)) {
				const hit = intersectRayTriangles(candidate.localRay, part.positions, part.indices);
				if (hit !== null && (nearest === null || hit.distance < nearest.distance)) {
					nearest = { name: candidate.name, distance: hit.distance, matrix: candidate.matrix, localNormal: hit.normal };
				}
			}
		}
		if (nearest === null) {
			return null;
		}
		if (nearest.matrix === null) {
			return { name: nearest.name, distance: nearest.distance, point: addVector(ray.origin, scaleVector(ray.direction, nearest.distance)), normal: nearest.normal };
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
	 * @param { object } ray - 그 점의 빛줄기. (지형은 이 빛줄기가 닿은 칸의 꼭짓점만 본다)
	 * @returns { Array<number> | null } 월드의 꼭짓점.
	 */
	findNearestVertex(nameList, project, x, y, maximumDistance, ray) {
		let nearestPoint = null;
		let nearestDistance = maximumDistance;
		let nearestDepth = System.Infinity;
		for (const name of nameList) {
			for (const shape of this.readShapeList(name)) {
				const item = this.#readDrawItem(shape);
				for (const part of item !== null ? (shape.object.terrain !== undefined ? readTerrainCorners(shape, ray) : this.#readPartList(shape)) : []) {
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
		}
		return nearestPoint;
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 빛줄기로 지형 맞히기. (월드의 자리와 바깥쪽)
//==============================================================================
function raycastTerrain(sceneObject, ray) {
	const hit = sceneObject.getTerrain().raycast(sceneObject.getTerrainData(), Vector3.create(...ray.origin), Vector3.create(...ray.direction));
	return hit !== null ? { distance: hit.distance, point: hit.position.toArray(), normal: hit.normal.toArray() } : null;
}

//==============================================================================
// 빛줄기가 닿은 지형 칸의 네 꼭짓점. (지형 좌표, 닿지 않으면 빈 배열)
//==============================================================================
function readTerrainCorners(shape, ray) {
	const hit = raycastTerrain(shape.sceneObject, ray);
	if (hit === null) {
		return [];
	}
	const data = shape.sceneObject.getTerrainData();
	const resolution = data.getResolution();
	const column = System.Math.min(System.Math.floor((hit.point[0] - shape.matrix[12]) / data.getCellWidth()), resolution - 2);
	const row = System.Math.min(System.Math.floor((hit.point[2] - shape.matrix[14]) / data.getCellDepth()), resolution - 2);
	const cornerList = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, z]) => [System.Math.max(column, 0) + x, System.Math.max(row, 0) + z]);
	return [{ positions: cornerList.flatMap(([x, z]) => [x * data.getCellWidth(), data.getHeights()[z * resolution + x], z * data.getCellDepth()]) }];
}

//==============================================================================
// 옮기기만 남긴 행렬. (지형은 부모가 돌거나 커도 곧게 제 크기로 놓인다)
//==============================================================================
function createTranslation(matrix) {
	return composeMatrix([matrix[12], matrix[13], matrix[14]], IDENTITY_QUATERNION, [1, 1, 1]);
}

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
