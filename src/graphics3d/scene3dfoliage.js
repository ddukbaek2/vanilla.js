//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Foliage3D } from "./foliage3d.js";
import { createCrossPlaneArrays, createGrassTuftArrays } from "./foliagegeometry.js";
import { readFoliageLevels, readFoliageTypes } from "./scene3ddocument.js";
import { readModelParts } from "./scene3draycast.js";
import { VERTEX_FLOAT_COUNT } from "./toon/meshbuilder.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const SURFACE_GRID_LIMIT = 128; // 면을 나누는 격자 한 변의 가장 많은 칸 수.
const SURFACE_EDGE_MARGIN = -0.000001; // 세모의 모서리에 걸친 자리도 안으로 본다. (두 세모 사이로 새지 않게)


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 세모들을 위에서 내려다본 면으로. (심을 면, 겹치면 가장 위의 것, 곧추선 세모는 뺀다)
//==============================================================================
/**
 * @param { Array<Float64Array | Array<number>> } trianglesList - 세모마다 아홉 수(꼭짓점 셋의 x, y, z)를 이어 담은 배열들.
 * @returns { (x: number, z: number) => { height: number, normal: { x: number, y: number, z: number } } | null } 면 읽는 함수. (FoliageData 의 면, 세모가 없는 자리는 null)
 * @private
 */
export function createTriangleSurface(trianglesList) {
	let [minimumX, minimumZ, maximumX, maximumZ] = [System.Infinity, System.Infinity, -System.Infinity, -System.Infinity];
	const flatList = []; // 세모마다 [ax, ay, az, bx, by, bz, cx, cy, cz, 넓이의 두 배].
	for (const triangles of trianglesList) {
		for (let offset = 0; offset + 9 <= triangles.length; offset += 9) {
			const [ax, ay, az, bx, by, bz, cx, cy, cz] = triangles.subarray !== undefined ? triangles.subarray(offset, offset + 9) : triangles.slice(offset, offset + 9);
			const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
			if (!(System.Math.abs(area) > 1e-12)) {
				continue;
			}
			flatList.push([ax, ay, az, bx, by, bz, cx, cy, cz, area]);
			minimumX = System.Math.min(minimumX, ax, bx, cx);
			maximumX = System.Math.max(maximumX, ax, bx, cx);
			minimumZ = System.Math.min(minimumZ, az, bz, cz);
			maximumZ = System.Math.max(maximumZ, az, bz, cz);
		}
	}
	if (flatList.length === 0) {
		return () => null;
	}
	const gridSize = System.Math.max(1, System.Math.min(SURFACE_GRID_LIMIT, System.Math.ceil(System.Math.sqrt(flatList.length))));
	const [scaleX, scaleZ] = [gridSize / System.Math.max(maximumX - minimumX, 1e-9), gridSize / System.Math.max(maximumZ - minimumZ, 1e-9)];
	const readCell = (value, minimum, scale) => System.Math.max(0, System.Math.min(gridSize - 1, System.Math.floor((value - minimum) * scale)));
	const cellList = System.Array.from({ length: gridSize * gridSize }, () => []);
	for (const flat of flatList) {
		const lastColumn = readCell(System.Math.max(flat[0], flat[3], flat[6]), minimumX, scaleX);
		const lastRow = readCell(System.Math.max(flat[2], flat[5], flat[8]), minimumZ, scaleZ);
		for (let row = readCell(System.Math.min(flat[2], flat[5], flat[8]), minimumZ, scaleZ); row <= lastRow; ++row) {
			for (let column = readCell(System.Math.min(flat[0], flat[3], flat[6]), minimumX, scaleX); column <= lastColumn; ++column) {
				cellList[row * gridSize + column].push(flat);
			}
		}
	}
	return (x, z) => {
		if (!(x >= minimumX && x <= maximumX && z >= minimumZ && z <= maximumZ)) {
			return null;
		}
		let height = -System.Infinity;
		let nearest = null;
		for (const flat of cellList[readCell(z, minimumZ, scaleZ) * gridSize + readCell(x, minimumX, scaleX)]) {
			const [ax, ay, az, bx, by, bz, cx, cy, cz, area] = flat;
			const second = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area;
			const third = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
			if (second < SURFACE_EDGE_MARGIN || third < SURFACE_EDGE_MARGIN || second + third > 1 - SURFACE_EDGE_MARGIN) {
				continue;
			}
			const y = ay + (by - ay) * second + (cy - ay) * third;
			if (y > height) {
				height = y;
				nearest = flat;
			}
		}
		if (nearest === null) {
			return null;
		}
		const [ax, ay, az, bx, by, bz, cx, cy, cz, area] = nearest;
		const normalX = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
		const normalZ = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
		const length = System.Math.sqrt(normalX * normalX + area * area + normalZ * normalZ);
		// 위에서 본 면이라 노멀은 늘 위쪽이다. (y 는 -area, 뒤집힌 세모도 같은 면으로 본다)
		const sign = area < 0 ? 1 / length : -1 / length;
		return { height: height, normal: { x: normalX * sign, y: System.Math.abs(area) / length, z: normalZ * sign } };
	};
}

//==============================================================================
// 모형의 세모들. (지금 자세로, 물체 행렬로 옮겨 담는다)
//==============================================================================
/**
 * @param { SkinnedModel } model - 모형.
 * @param { ArrayLike<number> } elements - 옮길 행렬. (열 차례)
 * @returns { Array<Float64Array> } 드로어블마다 세모의 꼭짓점.
 * @private
 */
export function readModelTriangles(model, elements) {
	const skinList = model.getSkinList();
	return model.getDrawableList().map((drawable) => {
		const description = drawable.meshDescription;
		const skin = skinList[description.skinIndex];
		const positions = Foliage3D.bakeVertices(description, skin !== undefined ? skin.jointMatrixArray : null, model).positions;
		return transformTriangles(positions, description.indices, elements);
	});
}

//==============================================================================
// 모형의 꼭짓점과 세모를 하나로 잇기. (지금 자세, 모형 좌표, 충돌 모양을 지을 때)
//==============================================================================
/**
 * @param { SkinnedModel } model - 모형.
 * @returns { { positions: Float32Array, indices: Uint32Array } } 드로어블을 모두 이은 것.
 * @private
 */
export function readModelVertices(model) {
	const skinList = model.getSkinList();
	const partList = model.getDrawableList().map((drawable) => {
		const description = drawable.meshDescription;
		const skin = skinList[description.skinIndex];
		return { positions: Foliage3D.bakeVertices(description, skin !== undefined ? skin.jointMatrixArray : null, model).positions, indices: description.indices };
	});
	const hasIndices = (part) => part.indices !== null && part.indices !== undefined;
	const positions = new System.Float32Array(partList.reduce((count, part) => count + part.positions.length, 0));
	const indices = new System.Uint32Array(partList.reduce((count, part) => count + (hasIndices(part) ? part.indices.length : part.positions.length / 3), 0));
	let positionOffset = 0;
	let indexOffset = 0;
	for (const part of partList) {
		const firstVertex = positionOffset / 3;
		const count = hasIndices(part) ? part.indices.length : part.positions.length / 3;
		for (let index = 0; index < count; ++index) {
			indices[indexOffset + index] = firstVertex + (hasIndices(part) ? part.indices[index] : index);
		}
		positions.set(part.positions, positionOffset);
		positionOffset += part.positions.length;
		indexOffset += count;
	}
	return { positions: positions, indices: indices };
}

//==============================================================================
// 꼭짓점을 행렬로 옮겨 세모마다 이어 담기.
//==============================================================================
/**
 * @param { ArrayLike<number> } positions - 꼭짓점.
 * @param { ArrayLike<number> | null | undefined } indices - 세모의 번호. (없으면 꼭짓점 차례)
 * @param { ArrayLike<number> } elements - 옮길 행렬. (열 차례)
 * @returns { Float64Array } 세모마다 아홉 수.
 * @private
 */
export function transformTriangles(positions, indices, elements) {
	const hasIndices = indices !== null && indices !== undefined;
	const count = hasIndices ? indices.length : positions.length / 3;
	const triangles = new System.Float64Array(count * 3);
	for (let index = 0; index < count; ++index) {
		const offset = (hasIndices ? indices[index] : index) * 3;
		for (let axis = 0; axis < 3; ++axis) {
			triangles[index * 3 + axis] = elements[axis] * positions[offset] + elements[4 + axis] * positions[offset + 1] + elements[8 + axis] * positions[offset + 2] + elements[12 + axis];
		}
	}
	return triangles;
}


//==============================================================================
// 씬의 뿌리기 하나. (물체의 foliage 칸을 Foliage3D 와 종류마다의 메시와 재질로 조립한다, Scene3D 가 쥔다)
// - 고칠 때는 두 걸음이다. 씬이 모형과 재질을 다 읽어 계획(종류마다 단계의 { key, modelEntry, model, optionsList })을 지은 뒤 apply 가 한 번에 건다.
//   그래서 모형을 읽지 못하면 앞의 모습 그대로다.
// - 바뀐 종류만 다시 짓는다. 메시는 단계의 열쇠(모형 파일과 그 번호, 풀과 판의 값)가 같으면 그대로 쓴다.
//==============================================================================
/** @private */
export class SceneFoliage extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { object } */ #renderer;
	/** @private @type { object } */ #dataEntry; // 씬이 쥔 뿌리기 자료의 칸. ({ key, data, ... })
	/** @private @type { Foliage3D } */ #foliage;
	/** @private @type { Array<object> } */ #typeList; // 종류마다 { levelList: [{ key, modelEntry, model, meshSettings, partList, optionsList, rayPartList }], drawKey, reach }.
	/** @private @type { string } */ #windKey;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } renderer - ToonRenderer.
	 * @param { object } dataEntry - 씬이 쥔 뿌리기 자료의 칸.
	 */
	constructor(renderer, dataEntry) {
		super();

		this.#renderer = renderer;
		this.#dataEntry = dataEntry;
		this.#foliage = new Foliage3D(renderer);
		this.#typeList = [];
		this.#windKey = "";
	}

	//==============================================================================
	// 뿌리기 자료의 칸 반환.
	//==============================================================================
	/**
	 * @returns { object } 칸.
	 */
	getDataEntry() {
		return this.#dataEntry;
	}

	//==============================================================================
	// 그리는 뿌리기 반환.
	//==============================================================================
	/**
	 * @returns { Foliage3D } 뿌리기.
	 */
	getFoliage() {
		return this.#foliage;
	}

	//==============================================================================
	// 쓰는 모형의 칸 목록 반환. (씬이 놓을 때, 쓰는 단계마다 하나)
	//==============================================================================
	/**
	 * @returns { Array<object> } 모형의 칸.
	 */
	getModelEntryList() {
		return this.#typeList.flatMap((type) => type.levelList.map((level) => level.modelEntry)).filter((modelEntry) => modelEntry !== null);
	}

	//==============================================================================
	// 문서의 값 걸기. (계획의 모형과 재질은 다 읽은 것이어야 한다)
	//==============================================================================
	/**
	 * @param { object } settings - 물체의 foliage 칸.
	 * @param { Array<Array<object>> } plan - 종류마다 단계의 { key, modelEntry, model, optionsList }. (optionsList 는 부분마다의 그리기 꼴, 모형의 재질 그대로면 null)
	 * @param { object } drawOptions - 물체의 그리기 꼴. (castsShadow, receivesShadow 같은 것)
	 */
	apply(settings, plan, drawOptions) {
		const typeSettings = readFoliageTypes(settings);
		const drawKey = System.JSON.stringify(drawOptions);
		const previousTypeList = this.#typeList;
		this.#typeList = plan.map((levelPlanList, typeIndex) => {
			const previousType = typeIndex < previousTypeList.length ? previousTypeList[typeIndex] : { levelList: [], drawKey: "", reach: 0 };
			const levelSettings = readFoliageLevels(typeSettings[typeIndex]);
			let isChanged = previousType.drawKey !== drawKey || previousType.levelList.length !== levelPlanList.length;
			const levelList = levelPlanList.map((levelPlan, levelIndex) => {
				const previousLevel = previousType.levelList[levelIndex];
				const isMeshKept = previousLevel !== undefined && previousLevel.key === levelPlan.key;
				const partList = isMeshKept ? previousLevel.partList : this.#createParts(levelSettings[levelIndex].mesh, levelPlan.model);
				const isOptionsKept = isMeshKept && partList.every((part, partIndex) => previousLevel.optionsList[partIndex] === levelPlan.optionsList[partIndex]);
				isChanged = isChanged || !isOptionsKept;
				if (isMeshKept) {
					previousLevel.partList = []; // 넘겨받은 메시다.
				}
				return { key: levelPlan.key, modelEntry: levelPlan.modelEntry, model: levelPlan.model, meshSettings: levelSettings[levelIndex].mesh, partList: partList, optionsList: levelPlan.optionsList, rayPartList: isMeshKept ? previousLevel.rayPartList : null };
			});
			const type = { levelList: levelList, drawKey: drawKey, reach: SceneFoliage.#readReach(levelList) };
			if (isChanged) {
				this.#foliage.setTypeLevels(typeIndex, levelList.map((level) => level.partList.map((part, partIndex) => {
					const options = { ...level.optionsList[partIndex], ...drawOptions };
					return { mesh: part.mesh, material: options.material !== undefined ? options.material : part.material, options: options };
				})));
			}
			return type;
		});
		for (let typeIndex = plan.length; typeIndex < previousTypeList.length; ++typeIndex) {
			this.#foliage.setTypeLevels(typeIndex, null);
		}
		this.#deleteParts(previousTypeList);
		const wind = settings.wind !== undefined ? settings.wind : null;
		const windKey = System.JSON.stringify(wind);
		if (this.#windKey !== windKey) {
			this.#windKey = windKey;
			this.#foliage.setWind(wind);
		}
	}

	//==============================================================================
	// 단계 하나의 부분 짓기. (모형의 드로어블마다, 풀과 판은 하나)
	//==============================================================================
	#createParts(meshSettings, model) {
		if (model !== null) {
			return Foliage3D.createModelParts(this.#renderer, model);
		}
		return [{ mesh: this.#renderer.createMesh(SceneFoliage.#createMeshArrays(meshSettings)), material: null }];
	}

	//==============================================================================
	// 풀과 판의 꼭짓점 짓기.
	//==============================================================================
	static #createMeshArrays(meshSettings) {
		const { type, ...options } = meshSettings;
		for (const name of System.Object.keys(options)) {
			if (options[name] === null) {
				delete options[name];
			}
		}
		return type === "grassTuft" ? createGrassTuftArrays(options) : createCrossPlaneArrays(options);
	}

	//==============================================================================
	// 종류의 가장 가까운 단계의 모양. (광선이 맞히는 세모, 처음 맞혀 볼 때 짓는다)
	//==============================================================================
	/**
	 * @param { number } typeIndex - 종류의 번호.
	 * @returns { Array<{ positions: ArrayLike<number>, indices: ArrayLike<number> | null }> } 모양의 목록.
	 */
	readRayParts(typeIndex) {
		const level = typeIndex < this.#typeList.length ? this.#typeList[typeIndex].levelList[0] : undefined;
		if (level === undefined) {
			return [];
		}
		if (level.rayPartList === null) {
			level.rayPartList = level.model !== null ? readModelParts(level.model) : [SceneFoliage.#createMeshRayPart(level.meshSettings)];
		}
		return level.rayPartList;
	}

	//==============================================================================
	// 도형으로 지은 종류의 모양을 광선이 맞히는 세모로.
	//==============================================================================
	/**
	 * @param { object } meshSettings - 종류의 도형 설정.
	 * @returns { { positions: Float32Array, indices: ArrayLike<number> | null } } 꼭짓점의 자리와 세모의 번호.
	 */
	static #createMeshRayPart(meshSettings) {
		const { vertexData, indexData } = SceneFoliage.#createMeshArrays(meshSettings);
		const positions = new System.Float32Array(vertexData.length / VERTEX_FLOAT_COUNT * 3);
		for (let index = 0; index < positions.length; ++index) {
			positions[index] = vertexData[System.Math.floor(index / 3) * VERTEX_FLOAT_COUNT + index % 3];
		}
		return { positions: positions, indices: indexData };
	}

	//==============================================================================
	// 종류가 뿌리에서 닿는 자리. (배율 1, 위아래와 옆)
	//==============================================================================
	static #readReach(levelList) {
		const reach = { side: 0, bottom: 0, top: 0 };
		for (const { mesh } of levelList.flatMap((level) => level.partList)) {
			const [x, y, z] = mesh.boundingCenter;
			reach.side = System.Math.max(reach.side, System.Math.hypot(x, z) + mesh.boundingRadius);
			reach.bottom = System.Math.min(reach.bottom, y - mesh.boundingRadius);
			reach.top = System.Math.max(reach.top, y + mesh.boundingRadius);
		}
		return reach;
	}

	//==============================================================================
	// 심은 것을 두르는 상자. (물체 좌표, 그릴 것이 있는 종류만, 없으면 null)
	//==============================================================================
	/**
	 * @returns { { minimum: Array<number>, maximum: Array<number> } | null } 상자.
	 */
	readBounds() {
		const data = this.#dataEntry.data;
		const minimum = [System.Infinity, System.Infinity, System.Infinity];
		const maximum = [-System.Infinity, -System.Infinity, -System.Infinity];
		for (let typeIndex = 0; typeIndex < this.#typeList.length && typeIndex < data.getTypeCount(); ++typeIndex) {
			const { reach, levelList } = this.#typeList[typeIndex];
			if (!levelList.some((level) => level.partList.length > 0)) {
				continue;
			}
			for (const cell of data.readTypeCells(typeIndex)) {
				const scale = cell.maximumScale;
				for (let axis = 0; axis < 3; ++axis) {
					minimum[axis] = System.Math.min(minimum[axis], cell.minimum[axis] + (axis === 1 ? reach.bottom : -reach.side) * scale);
					maximum[axis] = System.Math.max(maximum[axis], cell.maximum[axis] + (axis === 1 ? reach.top : reach.side) * scale);
				}
			}
		}
		return minimum[0] <= maximum[0] ? { minimum: minimum, maximum: maximum } : null;
	}

	//==============================================================================
	// 메시 지우기. (넘겨준 것은 빈 배열이다)
	//==============================================================================
	#deleteParts(typeList) {
		for (const level of typeList.flatMap((type) => type.levelList)) {
			level.partList.forEach((part) => this.#renderer.deleteMesh(part.mesh));
		}
	}

	//==============================================================================
	// 파괴. (GPU 자원을 모두 놓는다, 뿌리기 자료와 모형은 씬의 것이라 남긴다)
	//==============================================================================
	/**
	 * @override
	 */
	destroy() {
		this.#foliage.destroy();
		this.#deleteParts(this.#typeList);
		this.#typeList = [];
		super.destroy();
	}
}
