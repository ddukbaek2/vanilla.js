//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Quaternion } from "../base/quaternion.js";
import { Vector3 } from "../base/vector3.js";
import { readFitTransform } from "../graphics3d/scene3dbounds.js";
import { MESH_PARAMETER_TABLE, readFoliageTypes } from "../graphics3d/scene3ddocument.js";
import { createSceneGeometry } from "../graphics3d/scene3dsettings.js";
import { Box3D, Capsule3D, ConvexHull3D, HeightField3D, Sphere3D, TriangleMesh3D } from "../physics3d/geometry3d.js";
import { SceneHash3D } from "./scenehash3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const FOLIAGE_VALUE_COUNT = 12; // 심은 것 하나의 값의 수. (FoliageData 의 칸)
const DEFAULT_HULL_VERTICES = 32; // 볼록 다면체의 꼭짓점 한도의 처음 값.
const MINIMUM_SCALE = 1e-6; // 이보다 작은 배율은 0 으로 본다.
const MINIMUM_FLATNESS = 1e-6; // 세 축이 이보다 납작하게 눌리면 부피가 없는 것으로 본다.
const SCALE_STEP = 1 / 1048576; // 배율의 눈금. (가장 큰 배율에 대한 비, 32 비트 행렬의 잔차를 지운다)
const SHEAR_TOLERANCE = 1e-5; // 이보다 작은 기울임은 없는 것으로 본다. (가장 큰 배율에 대한 비)
const UNIFORM_TOLERANCE = 0.001; // 두 축의 배율이 같다고 볼 한도. (비)
const MINIMUM_HALF_EXTENT = 0.01; // 모형에서 잰 상자의 가장 얇은 반 두께. (납작한 판)
const SHAPE_KIND_LIST = ["box", "sphere", "capsule", "convexHull", "triangleMesh", "heightField", "volume"]; // 지문에 적는 차례.
const AXIS_NAME_LIST = ["x", "y", "z"];


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 적은 값인지. (null 과 undefined 는 적지 않은 것)
//==============================================================================
function isGiven(value) {
	return value !== null && value !== undefined;
}

//==============================================================================
// 적은 값, 없으면 처음 값.
//==============================================================================
function chooseGiven(value, fallback) {
	return isGiven(value) ? value : fallback;
}

//==============================================================================
// 3x3 행렬(열 셋을 이어 담은 아홉 수)로 자리 옮기기.
//==============================================================================
function transformPoint(matrix, x, y, z) {
	return [
		matrix[0] * x + matrix[3] * y + matrix[6] * z,
		matrix[1] * x + matrix[4] * y + matrix[7] * z,
		matrix[2] * x + matrix[5] * y + matrix[8] * z,
	];
}

//==============================================================================
// 열 하나의 길이.
//==============================================================================
function readColumnLength(matrix, column) {
	const [x, y, z] = [matrix[column * 3], matrix[column * 3 + 1], matrix[column * 3 + 2]];
	return System.Math.sqrt(x * x + y * y + z * z);
}

//==============================================================================
// 배율을 눈금에 맞추기. (가장 큰 값보다 큰 2 의 거듭제곱의 1048576 분의 1, 돌림마다 다른 32 비트 잔차를 지워 같은 배율의 모양을 나눠 쓴다)
//==============================================================================
function snapScale(matrix) {
	let largest = 0;
	for (const value of matrix) {
		largest = System.Math.max(largest, System.Math.abs(value));
	}
	let power = 1;
	while (power < largest) {
		power *= 2;
	}
	while (power * 0.5 >= largest) {
		power *= 0.5;
	}
	const step = power * SCALE_STEP;
	return matrix.map((value, index) => {
		// 기울임의 자리(대각이 아닌 칸)는 부모를 여러 번 곱한 잔차까지 지운다.
		const isShearing = index % 4 !== 0;
		return isShearing && System.Math.abs(value) < power * SHEAR_TOLERANCE ? 0 : System.Math.floor(value / step + 0.5) * step + 0;
	});
}

//==============================================================================
// 돌림 행렬(열 셋)에서 사원수. (가장 큰 성분부터 구한다)
//==============================================================================
function createRotation(x, y, z) {
	const trace = x[0] + y[1] + z[2];
	let values = null;
	if (trace > 0) {
		const scale = System.Math.sqrt(trace + 1) * 2;
		values = [(y[2] - z[1]) / scale, (z[0] - x[2]) / scale, (x[1] - y[0]) / scale, scale / 4];
	}
	else if (x[0] > y[1] && x[0] > z[2]) {
		const scale = System.Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
		values = [scale / 4, (y[0] + x[1]) / scale, (z[0] + x[2]) / scale, (y[2] - z[1]) / scale];
	}
	else if (y[1] > z[2]) {
		const scale = System.Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
		values = [(y[0] + x[1]) / scale, scale / 4, (z[1] + y[2]) / scale, (z[0] - x[2]) / scale];
	}
	else {
		const scale = System.Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
		values = [(z[0] + x[2]) / scale, (z[1] + y[2]) / scale, scale / 4, (x[1] - y[0]) / scale];
	}
	const length = System.Math.sqrt(values[0] * values[0] + values[1] * values[1] + values[2] * values[2] + values[3] * values[3]);
	return Quaternion.create(values[0] / length, values[1] / length, values[2] / length, values[3] / length);
}

//==============================================================================
// 월드 행렬을 자리, 돌림, 남은 배율로 나누기. (물리의 몸은 자리와 돌림만 가지니 배율과 기울임과 뒤집힘은 모양에 굳힌다)
//==============================================================================
/**
 * @param { ArrayLike<number> } elements - 월드 행렬. (열 차례)
 * @returns { { position: Vector3, rotation: Quaternion, scale: Array<number>, isSheared: boolean } | null } 나눈 것. (scale 은 열 셋을 이은 3x3, 배율이 0 인 축이 있으면 null)
 */
function readFrame(elements) {
	const columns = [[elements[0], elements[1], elements[2]], [elements[4], elements[5], elements[6]], [elements[8], elements[9], elements[10]]];
	const dot = (first, second) => first[0] * second[0] + first[1] * second[1] + first[2] * second[2];
	const lengths = columns.map((column) => System.Math.sqrt(dot(column, column)));
	if (!lengths.every((length) => length > MINIMUM_SCALE)) {
		return null;
	}
	const x = columns[0].map((value) => value / lengths[0]);
	const along = dot(x, columns[1]);
	const side = columns[1].map((value, axis) => value - x[axis] * along);
	const sideLength = System.Math.sqrt(dot(side, side));
	if (!(sideLength > lengths[1] * MINIMUM_FLATNESS)) {
		return null;
	}
	const y = side.map((value) => value / sideLength);
	const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
	const depth = dot(z, columns[2]);
	if (!(System.Math.abs(depth) > lengths[2] * MINIMUM_FLATNESS)) {
		return null;
	}
	const scale = snapScale([lengths[0], 0, 0, along, sideLength, 0, dot(x, columns[2]), dot(y, columns[2]), depth]);
	return {
		position: Vector3.create(elements[12] + 0, elements[13] + 0, elements[14] + 0),
		rotation: createRotation(x, y, z),
		scale: scale,
		isSheared: scale[3] !== 0 || scale[6] !== 0 || scale[7] !== 0,
	};
}

//==============================================================================
// 세모를 노멀 쪽으로 감기. (부딪히는 쪽은 감는 방향이 정하고 그리는 쪽은 노멀이 정해서, 감는 방향이 거꾸로인 도형을 바로잡는다)
//==============================================================================
function orientTriangles(positions, normals, indices) {
	for (let index = 0; index + 2 < indices.length; index += 3) {
		const [a, b, c] = [indices[index] * 3, indices[index + 1] * 3, indices[index + 2] * 3];
		const first = [0, 1, 2].map((axis) => positions[b + axis] - positions[a + axis]);
		const second = [0, 1, 2].map((axis) => positions[c + axis] - positions[a + axis]);
		const cross = [first[1] * second[2] - first[2] * second[1], first[2] * second[0] - first[0] * second[2], first[0] * second[1] - first[1] * second[0]];
		const side = [0, 1, 2].map((axis) => normals[a + axis] + normals[b + axis] + normals[c + axis]);
		if (cross[0] * side[0] + cross[1] * side[1] + cross[2] * side[2] < 0) {
			[indices[index + 1], indices[index + 2]] = [indices[index + 2], indices[index + 1]];
		}
	}
	return indices;
}

//==============================================================================
// 세로로 선 캡슐이나 축을 따라 누운 캡슐의 모양. (두 끝의 사이가 없으면 공)
//==============================================================================
function createCapsuleRecipe(center, direction, halfLength, radius) {
	if (!(halfLength > radius * 1e-6)) {
		return { kind: "sphere", center: center, radius: radius };
	}
	return {
		kind: "capsule",
		center1: center.map((value, axis) => value - direction[axis] * halfLength),
		center2: center.map((value, axis) => value + direction[axis] * halfLength),
		radius: radius,
	};
}

//==============================================================================
// 가장 긴 축의 번호. (같으면 세로)
//==============================================================================
function readLongestAxis(size) {
	let axis = 1;
	for (const candidate of [0, 2]) {
		axis = size[candidate] > size[axis] ? candidate : axis;
	}
	return axis;
}

//==============================================================================
// 충돌 칸의 재질과 거르기. (처음 값은 ShapeDefinition3D 와 같다)
//==============================================================================
function readShapeSettings(collider) {
	return {
		friction: chooseGiven(collider.friction, 0.6),
		restitution: chooseGiven(collider.restitution, 0),
		categoryBits: chooseGiven(collider.categoryBits, 1),
		maskBits: chooseGiven(collider.maskBits, 0xffffffff),
		groupIndex: chooseGiven(collider.groupIndex, 0),
		isSensor: collider.isSensor === true,
	};
}

//==============================================================================
// 심은 것 하나의 충돌 모양. (뿌리기의 좌표, 배율은 너비와 높이로 나눠 건다)
//==============================================================================
/**
 * @param { object } collider - 종류의 collider 칸.
 * @param { ArrayLike<number> } values - 심은 칸의 값들.
 * @param { number } offset - 그 심은 것의 첫 값.
 * @returns { object } 모양.
 */
function createFoliageRecipe(collider, values, offset) {
	const [x, y, z] = [values[offset + 4], values[offset + 5], values[offset + 6]];
	const rotation = [x, y, z, System.Math.sqrt(System.Math.max(0, 1 - x * x - y * y - z * z))];
	const [widthScale, heightScale] = [values[offset + 3], values[offset + 7]];
	const defaultHeight = collider.type === "box" ? collider.size[1] / 2 : collider.type === "capsule" ? collider.height / 2 : collider.radius;
	const center = chooseGiven(collider.center, [0, defaultHeight, 0]);
	const turn = (point) => {
		// v + 2w(q x v) + 2 q x (q x v)
		const crossX = 2 * (rotation[1] * point[2] - rotation[2] * point[1]);
		const crossY = 2 * (rotation[2] * point[0] - rotation[0] * point[2]);
		const crossZ = 2 * (rotation[0] * point[1] - rotation[1] * point[0]);
		return [
			point[0] + rotation[3] * crossX + (rotation[1] * crossZ - rotation[2] * crossY),
			point[1] + rotation[3] * crossY + (rotation[2] * crossX - rotation[0] * crossZ),
			point[2] + rotation[3] * crossZ + (rotation[0] * crossY - rotation[1] * crossX),
		];
	};
	const turnedCenter = turn([center[0] * widthScale, center[1] * heightScale, center[2] * widthScale]);
	const place = [values[offset] + turnedCenter[0], values[offset + 1] + turnedCenter[1], values[offset + 2] + turnedCenter[2]];
	if (collider.type === "box") {
		const size = collider.size;
		return { kind: "box", halfExtents: [size[0] * widthScale / 2, size[1] * heightScale / 2, size[2] * widthScale / 2], center: place, rotation: rotation };
	}
	if (collider.type === "sphere") {
		return { kind: "sphere", center: place, radius: collider.radius * System.Math.max(widthScale, heightScale) };
	}
	const radius = collider.radius * widthScale;
	return createCapsuleRecipe(place, turn([0, 1, 0]), collider.height * heightScale / 2 - radius, radius);
}

//==============================================================================
// 모양의 지문에 값 담기. (모양의 종류와 값, 꼭짓점을 쓰는 것은 그 꼭짓점의 지문까지)
//==============================================================================
/**
 * @param { SceneHash3D } hash - 지문.
 * @param { object } recipe - 모양.
 * @private
 */
export function writeRecipeHash(hash, recipe) {
	hash.addInteger(SHAPE_KIND_LIST.indexOf(recipe.kind));
	switch (recipe.kind) {
		case "box":
		case "volume": {
			hash.addNumbers(recipe.halfExtents);
			hash.addNumbers(recipe.center);
			hash.addNumbers(recipe.rotation);
			return;
		}
		case "sphere": {
			hash.addNumbers(recipe.center);
			hash.addNumber(recipe.radius);
			return;
		}
		case "capsule": {
			hash.addNumbers(recipe.center1);
			hash.addNumbers(recipe.center2);
			hash.addNumber(recipe.radius);
			return;
		}
		case "heightField": {
			const data = recipe.entry.data;
			hash.addInteger(data.getResolution());
			hash.addNumber(data.getCellWidth());
			hash.addNumber(data.getCellDepth());
			hash.addFloats(data.getHeights());
			return;
		}
		default: {
			hash.addInteger(recipe.source.hash.getFirst());
			hash.addInteger(recipe.source.hash.getSecond());
			hash.addNumbers(recipe.scale);
			hash.addNumber(recipe.fitScale);
			hash.addNumbers(recipe.fitTranslation);
			hash.addInteger(recipe.kind === "convexHull" ? recipe.maximumVertices : recipe.isDoubleSided ? 1 : 0);
		}
	}
}


//==============================================================================
// 씬의 충돌 칸 읽기. (안에서 쓴다, ScenePhysics3D 와 SceneNavigation3D 가 같은 모양을 얻는다)
// - read 는 물체마다(뿌리기는 심은 칸마다) 무리 하나를 돌려준다. 무리의 열쇠가 같고 모양의 글이 같으면 바뀌지 않은 것이라, 부르는 쪽이 바뀐 무리만 다시 짓는다.
// - 물리의 몸은 자리와 돌림만 가진다. 배율, 기울임, 뒤집힘은 모양에 굳힌다. 사칙과 제곱근만 써서 두 엔진이 비트까지 같다.
//==============================================================================
/**
 * @private
 */
export class SceneColliderReader3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Scene3D } */ #scene;
	/** @private @type { Map<string, object> } */ #sourceTable; // 원본의 열쇠 → 꼭짓점. ({ positions, indices, minimum, maximum, hash })
	/** @private @type { Map<string, object> } */ #geometryTable; // 모양의 글 → 물리의 모양. (같은 모형과 배율은 하나를 나눠 쓴다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Scene3D } scene - 읽을 씬.
	 */
	constructor(scene) {
		super();
		this.#scene = scene;
		this.#sourceTable = new System.Map();
		this.#geometryTable = new System.Map();
	}

	//==============================================================================
	// 충돌 무리와 구역 상자 읽기.
	//==============================================================================
	/**
	 * @param { Array<{ name: string, message: string }> | null } errorList - 짓지 못하는 물체의 까닭을 담을 목록. (null 이면 던진다)
	 * @returns { { groupList: Array<object>, volumeList: Array<object> } } 무리 { key, object, shapeKey, position, rotation, settings, area, isIgnored, recipe 나 cell } 와 구역 상자 { key, shapeKey, position, rotation, area, recipe }.
	 */
	read(errorList = null) {
		const recordList = this.#scene.readCollisionRecords();
		const recordTable = new System.Map(recordList.map((record) => [record.data.name, record]));
		const navigationTable = new System.Map();
		const usedSourceSet = new System.Set();
		const groupList = [];
		const volumeList = [];
		for (const record of recordList) {
			const name = record.data.name;
			try {
				if (isGiven(record.data.navigationVolume)) {
					volumeList.push(this.#createVolume(record));
				}
				if (record.foliage !== null) {
					this.#addFoliageGroups(record, this.#readNavigation(record, recordTable, navigationTable), recordTable, groupList);
					continue;
				}
				const collider = record.data.collider;
				if (!isGiven(collider) || collider.type === "none" || this.#isColliderDisabled(record, recordTable)) {
					continue;
				}
				const group = this.#createGroup(record, collider, usedSourceSet);
				if (group !== null) {
					const navigation = this.#readNavigation(record, recordTable, navigationTable);
					groupList.push({ ...group, area: navigation.area, isIgnored: navigation.isIgnored });
				}
			}
			catch (error) {
				if (errorList === null) {
					throw error;
				}
				errorList.push({ name: name, message: error.message });
			}
		}
		for (const key of [...this.#sourceTable.keys()]) {
			if (!usedSourceSet.has(key)) {
				this.#sourceTable.delete(key);
			}
		}
		return { groupList: groupList, volumeList: volumeList };
	}

	//==============================================================================
	// 크기를 적지 않은 충돌이 쓰는 값. (물체의 좌표, 도구가 적는 칸의 처음 값)
	//==============================================================================
	/**
	 * @param { string } name - 물체의 이름.
	 * @param { string } type - "box", "sphere", "capsule".
	 * @returns { object | null } collider 에 적을 칸. ({ center, size }, { center, radius }, { center, radius, height, axis }, 모형이 없으면 null)
	 */
	readFittedValues(name, type) {
		const record = this.#scene.readCollisionRecords().find((entry) => entry.data.name === name);
		if (record === undefined || (record.modelKey === "" && !isGiven(record.data.mesh))) {
			return null;
		}
		const { center, size } = this.#readExtents(record, new System.Set());
		if (type === "box") {
			return { center: center, size: size.map((length) => System.Math.max(length, MINIMUM_HALF_EXTENT * 2)) };
		}
		if (type === "sphere") {
			return { center: center, radius: System.Math.max(...size) / 2 };
		}
		const axis = readLongestAxis(size);
		return { center: center, radius: System.Math.max(size[(axis + 1) % 3], size[(axis + 2) % 3]) / 2, height: size[axis], axis: AXIS_NAME_LIST[axis] };
	}

	//==============================================================================
	// 무리의 모양들. (심은 칸이면 하나마다, 그 밖에는 하나)
	//==============================================================================
	/**
	 * @param { object } group - read 의 무리.
	 * @returns { Array<{ recipe: object, instanceId: number | null }> } 모양과 심은 것의 번호.
	 */
	readRecipes(group) {
		if (group.cell === null) {
			return [{ recipe: group.recipe, instanceId: null }];
		}
		const { ids, values } = group.cell;
		return System.Array.from(ids, (id, index) => ({ recipe: createFoliageRecipe(group.collider, values, index * FOLIAGE_VALUE_COUNT), instanceId: id }));
	}

	//==============================================================================
	// 모양을 물리의 모양으로 짓기.
	//==============================================================================
	/**
	 * @param { object } group - read 의 무리. (오류 글에 쓸 이름)
	 * @param { object } recipe - readRecipes 의 모양.
	 * @returns { object } 물리의 모양. (지을 수 없으면 물체의 이름을 적은 오류를 던진다)
	 */
	createGeometry(group, recipe) {
		switch (recipe.kind) {
			case "box": {
				const [x, y, z, w] = recipe.rotation;
				return Box3D.makeOffsetBox(recipe.halfExtents[0], recipe.halfExtents[1], recipe.halfExtents[2], Vector3.create(...recipe.center), Quaternion.create(x, y, z, w));
			}
			case "sphere": {
				return Sphere3D.create(Vector3.create(...recipe.center), recipe.radius);
			}
			case "capsule": {
				return Capsule3D.create(Vector3.create(...recipe.center1), Vector3.create(...recipe.center2), recipe.radius);
			}
			case "heightField": {
				return HeightField3D.createFromTerrain(recipe.entry.data);
			}
			default: {
				return this.#createVertexGeometry(group, recipe);
			}
		}
	}

	//==============================================================================
	// 쓰지 않는 모양 놓기. (맞추기를 마친 뒤에 부른다)
	//==============================================================================
	/**
	 * @param { Set<string> } usedKeySet - 지금 쓰는 무리의 shapeKey.
	 */
	releaseGeometries(usedKeySet) {
		for (const key of [...this.#geometryTable.keys()]) {
			if (!usedKeySet.has(key)) {
				this.#geometryTable.delete(key);
			}
		}
	}

	//==============================================================================
	// 꼭짓점을 쓰는 모양 짓기. (볼록 다면체와 삼각형 메시, 같은 글이면 지은 것을 나눠 쓴다)
	//==============================================================================
	#createVertexGeometry(group, recipe) {
		let geometry = this.#geometryTable.get(group.shapeKey);
		if (geometry !== undefined) {
			return geometry;
		}
		const { positions, indices } = recipe.source;
		const points = new System.Float64Array(positions.length);
		for (let index = 0; index + 2 < positions.length; index += 3) {
			const point = [0, 1, 2].map((axis) => positions[index + axis] * recipe.fitScale + recipe.fitTranslation[axis]);
			points.set(transformPoint(recipe.scale, point[0], point[1], point[2]), index);
		}
		if (recipe.kind === "convexHull") {
			geometry = ConvexHull3D.makeHullFromPositions(points, recipe.maximumVertices);
			if (geometry === null) {
				throw new System.Error(`Scene3D: 물체 "${group.object.getName()}" 의 볼록 다면체를 짓지 못했다. (부피가 없거나 수가 너무 크다, 납작한 것은 triangleMesh 나 box 로 적는다)`);
			}
		}
		else {
			let triangleIndices = indices;
			if (recipe.scale[8] < 0) {
				// 뒤집힌 배율은 세모의 앞뒤를 바꾼다. (감는 쪽을 되돌린다)
				triangleIndices = System.Uint32Array.from(indices);
				for (let index = 0; index + 2 < triangleIndices.length; index += 3) {
					[triangleIndices[index + 1], triangleIndices[index + 2]] = [triangleIndices[index + 2], triangleIndices[index + 1]];
				}
			}
			geometry = TriangleMesh3D.create(points, triangleIndices, recipe.isDoubleSided);
			if (geometry === null) {
				throw new System.Error(`Scene3D: 물체 "${group.object.getName()}" 의 충돌 메시를 짓지 못했다. (쓸 수 있는 세모가 없거나 수가 너무 크다)`);
			}
		}
		this.#geometryTable.set(group.shapeKey, geometry);
		return geometry;
	}

	//==============================================================================
	// 프리팹의 충돌을 놓은 자리에서 껐는지. (놓은 물체의 collider 가 none)
	//==============================================================================
	#isColliderDisabled(record, recordTable) {
		if (record.root === null) {
			return false;
		}
		for (let current = record; current !== undefined && current.data !== record.root;) {
			current = recordTable.get(current.data.parent);
			if (current !== undefined && isGiven(current.data.prefab) && isGiven(current.data.collider) && current.data.collider.type === "none") {
				return true;
			}
		}
		return false;
	}

	//==============================================================================
	// 물체의 길 찾기 값. (적지 않은 칸은 가장 가까운 부모의 것, 유니티의 NavMeshModifier 처럼 딸린 것에도 걸린다)
	//==============================================================================
	#readNavigation(record, recordTable, navigationTable) {
		const chainList = [];
		let result = { area: 1, isIgnored: false };
		for (let current = record; current !== undefined; current = recordTable.get(current.data.parent)) {
			const known = navigationTable.get(current.data.name);
			if (known !== undefined) {
				result = known;
				break;
			}
			chainList.push(current);
		}
		for (const current of chainList.reverse()) {
			const navigation = current.data.navigation;
			if (isGiven(navigation)) {
				result = { area: chooseGiven(navigation.area, result.area), isIgnored: chooseGiven(navigation.isIgnored, result.isIgnored) };
			}
			navigationTable.set(current.data.name, result);
		}
		return result;
	}

	//==============================================================================
	// 물체의 자리와 배율 읽기. (배율이 0 이면 던진다)
	//==============================================================================
	#readRecordFrame(record) {
		const frame = readFrame(record.worldMatrix.getElements());
		if (frame === null) {
			throw new System.Error(`Scene3D: 물체 "${record.data.name}" 의 충돌을 짓지 못했다. (배율이 0 인 축이 있거나 부모의 배율에 납작하게 눌렸다)`);
		}
		return frame;
	}

	//==============================================================================
	// 구역 상자 짓기.
	//==============================================================================
	#createVolume(record) {
		const volume = record.data.navigationVolume;
		const frame = this.#readRecordFrame(record);
		const center = chooseGiven(volume.center, [0, 0, 0]);
		const recipe = {
			kind: "volume",
			halfExtents: volume.size.map((length, axis) => length * readColumnLength(frame.scale, axis) / 2),
			center: transformPoint(frame.scale, center[0], center[1], center[2]),
			rotation: [0, 0, 0, 1],
		};
		return {
			key: record.data.name,
			shapeKey: `${recipe.halfExtents.join(",")}|${recipe.center.join(",")}`,
			position: frame.position,
			rotation: frame.rotation,
			area: chooseGiven(volume.area, 0),
			recipe: recipe,
		};
	}

	//==============================================================================
	// 뿌리기의 무리들. (종류마다 심은 칸 하나가 무리 하나, 심거나 지운 칸만 다시 짓는다)
	//==============================================================================
	#addFoliageGroups(record, navigation, recordTable, groupList) {
		if (this.#isColliderDisabled(record, recordTable)) {
			return;
		}
		const elements = record.worldMatrix.getElements();
		const data = record.foliage.data;
		readFoliageTypes(record.data.foliage).forEach((type, typeIndex) => {
			const collider = type.collider;
			if (!isGiven(collider) || collider.type === "none" || typeIndex >= data.getTypeCount()) {
				return;
			}
			const settings = readShapeSettings(collider);
			const colliderKey = System.JSON.stringify([collider.type, collider.center, collider.size, collider.radius, collider.height]);
			for (const cell of [...data.readTypeCells(typeIndex)].sort((first, second) => first.key - second.key)) {
				if (cell.ids.length === 0) {
					continue;
				}
				groupList.push({
					key: `${record.data.name}#${typeIndex}#${cell.key}`,
					object: record.object,
					shapeKey: `${record.foliage.key}|${data.getIdentity()}|${typeIndex}|${cell.key}|${cell.generation}|${colliderKey}`,
					position: Vector3.create(elements[12] + 0, elements[13] + 0, elements[14] + 0),
					rotation: Quaternion.create(0, 0, 0, 1),
					settings: settings,
					area: navigation.area,
					isIgnored: navigation.isIgnored,
					recipe: null,
					cell: cell,
					collider: collider,
				});
			}
		});
	}

	//==============================================================================
	// 물체 하나의 무리 짓기. (모형을 아직 읽지 않았으면 null)
	//==============================================================================
	#createGroup(record, collider, usedSourceSet) {
		const data = record.data;
		const base = { key: data.name, object: record.object, settings: readShapeSettings(collider), cell: null, collider: null };
		if (isGiven(data.terrain)) {
			if (record.terrain === null) {
				return null;
			}
			const elements = record.worldMatrix.getElements();
			return {
				...base,
				shapeKey: `${record.terrain.key}|${record.terrain.heightRevision}`,
				position: Vector3.create(elements[12] + 0, elements[13] + 0, elements[14] + 0),
				rotation: Quaternion.create(0, 0, 0, 1),
				recipe: { kind: "heightField", entry: record.terrain },
			};
		}
		const hasSource = record.modelKey !== "" || isGiven(data.mesh);
		if (isGiven(data.model) && record.modelKey === "") {
			return null;
		}
		const isSized = (collider.type === "box" && isGiven(collider.size)) || (collider.type === "sphere" && isGiven(collider.radius)) || (collider.type === "capsule" && isGiven(collider.radius) && isGiven(collider.height));
		if (!hasSource && !isSized) {
			return null; // 모형을 기다리는 빈 자리.
		}
		const frame = this.#readRecordFrame(record);
		const type = isGiven(collider.type) ? collider.type : this.#chooseType(data, frame);
		const recipe = type === "convexHull" || type === "triangleMesh" ? this.#createVertexRecipe(record, collider, type, frame, usedSourceSet) : this.#createSolidRecipe(record, collider, type, frame, usedSourceSet);
		return { ...base, shapeKey: this.#readRecipeKey(recipe), position: frame.position, rotation: frame.rotation, recipe: recipe };
	}

	//==============================================================================
	// 종류를 적지 않은 충돌의 모양 고르기. (기본 도형은 같은 꼴, 고르지 않게 늘린 공과 캡슐과 원기둥은 볼록 다면체, 모형과 그 밖의 도형은 메시)
	//==============================================================================
	#chooseType(data, frame) {
		if (!isGiven(data.mesh)) {
			return "triangleMesh";
		}
		const [x, y, z] = [0, 1, 2].map((column) => readColumnLength(frame.scale, column));
		const isNear = (first, second) => System.Math.abs(first - second) <= UNIFORM_TOLERANCE * System.Math.max(first, second);
		switch (chooseGiven(data.mesh.type, "box")) {
			case "box":
			case "roundedBox": {
				return "box";
			}
			case "sphere": {
				return !frame.isSheared && isNear(x, y) && isNear(x, z) && isNear(y, z) ? "sphere" : "convexHull";
			}
			case "capsule": {
				return !frame.isSheared && isNear(x, z) ? "capsule" : "convexHull";
			}
			case "cylinder": {
				return "convexHull";
			}
			default: {
				return "triangleMesh";
			}
		}
	}

	//==============================================================================
	// 모양의 글. (같으면 같은 모양이다)
	//==============================================================================
	#readRecipeKey(recipe) {
		switch (recipe.kind) {
			case "box": {
				return `box|${recipe.halfExtents.join(",")}|${recipe.center.join(",")}`;
			}
			case "sphere": {
				return `sphere|${recipe.center.join(",")}|${recipe.radius}`;
			}
			case "capsule": {
				return `capsule|${recipe.center1.join(",")}|${recipe.center2.join(",")}|${recipe.radius}`;
			}
			default: {
				return `${recipe.kind}|${recipe.source.key}|${recipe.scale.join(",")}|${recipe.fitScale}|${recipe.fitTranslation.join(",")}|${recipe.kind === "convexHull" ? recipe.maximumVertices : recipe.isDoubleSided}`;
			}
		}
	}

	//==============================================================================
	// 기본 도형이나 모형의 꼭짓점. (32 비트로 맞춰 두 엔진이 같다)
	//==============================================================================
	#acquireSource(key, usedSourceSet, createSource) {
		usedSourceSet.add(key);
		let source = this.#sourceTable.get(key);
		if (source === undefined) {
			const { positions, indices } = createSource();
			const minimum = [System.Infinity, System.Infinity, System.Infinity];
			const maximum = [-System.Infinity, -System.Infinity, -System.Infinity];
			for (let index = 0; index < positions.length; ++index) {
				minimum[index % 3] = System.Math.min(minimum[index % 3], positions[index]);
				maximum[index % 3] = System.Math.max(maximum[index % 3], positions[index]);
			}
			const hash = new SceneHash3D();
			hash.addFloats(positions);
			hash.addIntegers(indices);
			source = { key: key, positions: positions, indices: indices, minimum: minimum, maximum: maximum, hash: hash };
			this.#sourceTable.set(key, source);
		}
		return source;
	}

	//==============================================================================
	// 물체의 꼭짓점 꺼내기. (settings 는 기본 도형의 값, 모형이면 보지 않는다)
	//==============================================================================
	#readSource(record, settings, usedSourceSet) {
		if (record.modelKey !== "") {
			return this.#acquireSource(record.modelKey, usedSourceSet, () => this.#scene.readCollisionModel(record.modelKey));
		}
		return this.#acquireSource(`mesh|${System.JSON.stringify(settings)}`, usedSourceSet, () => {
			const geometry = createSceneGeometry(settings);
			const positions = System.Float32Array.from(geometry.positions);
			return { positions: positions, indices: orientTriangles(positions, System.Float32Array.from(geometry.normals), System.Uint32Array.from(geometry.indices)) };
		});
	}

	//==============================================================================
	// 기본 도형의 값. (적지 않은 칸은 처음 값, 모양과 상관없는 칸은 뺀다)
	//==============================================================================
	#readMeshSettings(mesh) {
		const type = chooseGiven(mesh.type, "box");
		const settings = { type: type };
		for (const name of System.Object.keys(MESH_PARAMETER_TABLE[type])) {
			settings[name] = chooseGiven(mesh[name], MESH_PARAMETER_TABLE[type][name]);
		}
		return settings;
	}

	//==============================================================================
	// 물체의 fit. (모형 좌표에서 물체 좌표로)
	//==============================================================================
	#readFit(data, source) {
		if (!isGiven(data.fit) || source.positions.length === 0) {
			return { scale: 1, translation: [0, 0, 0] };
		}
		const fit = readFitTransform({ minimum: source.minimum, maximum: source.maximum }, chooseGiven(data.fit.size, 1), chooseGiven(data.fit.axis, "largest"));
		return { scale: fit.scale, translation: fit.translation.map((value) => value + 0) };
	}

	//==============================================================================
	// 볼록 다면체와 삼각형 메시의 모양.
	//==============================================================================
	#createVertexRecipe(record, collider, type, frame, usedSourceSet) {
		const maximumVertices = chooseGiven(collider.maximumVertices, DEFAULT_HULL_VERTICES);
		let settings = null;
		if (isGiven(record.data.mesh)) {
			settings = this.#readMeshSettings(record.data.mesh);
			// 둥근 도형은 꼭짓점 한도에 맞춰 고르게 나눈다. (촘촘한 것에서 골라내면 옆면이 비틀린다)
			if (type === "convexHull" && settings.type === "cylinder") {
				settings.radialSegments = System.Math.min(settings.radialSegments, System.Math.max(3, System.Math.floor(maximumVertices / 2)));
			}
			else if (type === "convexHull" && settings.type === "sphere") {
				const heightSegments = maximumVertices >= 62 ? 6 : 4;
				settings.heightSegments = System.Math.min(settings.heightSegments, heightSegments);
				settings.widthSegments = System.Math.min(settings.widthSegments, System.Math.max(4, System.Math.floor((maximumVertices - 2) / (heightSegments - 1))));
			}
		}
		const source = this.#readSource(record, settings, usedSourceSet);
		const fit = this.#readFit(record.data, source);
		return { kind: type, source: source, scale: frame.scale, fitScale: fit.scale, fitTranslation: fit.translation, maximumVertices: maximumVertices, isDoubleSided: collider.isDoubleSided === true };
	}

	//==============================================================================
	// 물체 좌표의 가운데와 크기. (기본 도형은 값에서, 모형은 꼭짓점의 상자에서)
	//==============================================================================
	#readExtents(record, usedSourceSet) {
		const data = record.data;
		if (isGiven(data.mesh)) {
			const settings = this.#readMeshSettings(data.mesh);
			if (settings.type === "box" || settings.type === "roundedBox") {
				return { center: [0, 0, 0], size: [settings.width, settings.height, settings.depth] };
			}
			if (settings.type === "sphere") {
				return { center: [0, 0, 0], size: [settings.radius * 2, settings.radius * 2, settings.radius * 2] };
			}
			if (settings.type === "capsule") {
				return { center: [0, 0, 0], size: [settings.radius * 2, settings.length + settings.radius * 2, settings.radius * 2] };
			}
			return this.#readSourceExtents(data, this.#readSource(record, settings, usedSourceSet));
		}
		if (record.modelKey === "") {
			return { center: [0, 0, 0], size: [0, 0, 0] };
		}
		return this.#readSourceExtents(data, this.#readSource(record, null, usedSourceSet));
	}

	//==============================================================================
	// 꼭짓점의 상자를 물체 좌표의 가운데와 크기로.
	//==============================================================================
	#readSourceExtents(data, source) {
		if (source.positions.length === 0) {
			throw new System.Error(`Scene3D: 물체 "${data.name}" 의 모형에 메시가 없어 충돌의 크기를 재지 못했다. (collider 에 크기를 적는다)`);
		}
		const fit = this.#readFit(data, source);
		return {
			center: source.minimum.map((value, axis) => (value + source.maximum[axis]) / 2 * fit.scale + fit.translation[axis]),
			size: source.minimum.map((value, axis) => (source.maximum[axis] - value) * fit.scale),
		};
	}

	//==============================================================================
	// 상자와 공과 캡슐의 모양. (배율은 유니티의 규칙: 공은 가장 큰 축, 캡슐은 길이에 그 축과 반지름에 나머지 가운데 큰 축, 기울어진 상자는 여덟 귀의 볼록 다면체)
	//==============================================================================
	#createSolidRecipe(record, collider, type, frame, usedSourceSet) {
		const isEveryGiven = isGiven(collider.center) && ((type === "box" && isGiven(collider.size)) || (type === "sphere" && isGiven(collider.radius)) || (type === "capsule" && isGiven(collider.radius) && isGiven(collider.height)));
		const extents = isEveryGiven ? null : this.#readExtents(record, usedSourceSet);
		const center = isGiven(collider.center) ? collider.center : extents.center;
		const place = transformPoint(frame.scale, center[0], center[1], center[2]);
		const lengths = [0, 1, 2].map((column) => readColumnLength(frame.scale, column));
		if (type === "box") {
			const size = isGiven(collider.size) ? collider.size : extents.size.map((length) => System.Math.max(length, MINIMUM_HALF_EXTENT * 2));
			if (!frame.isSheared) {
				return { kind: "box", halfExtents: size.map((length, axis) => length * lengths[axis] / 2), center: place, rotation: [0, 0, 0, 1] };
			}
			const key = `corners|${size.join(",")}|${center.join(",")}`;
			const source = this.#acquireSource(key, usedSourceSet, () => {
				const positions = new System.Float32Array(24);
				for (let corner = 0; corner < 8; ++corner) {
					for (let axis = 0; axis < 3; ++axis) {
						positions[corner * 3 + axis] = center[axis] + ((corner >> axis) & 1 ? 0.5 : -0.5) * size[axis];
					}
				}
				return { positions: positions, indices: new System.Uint32Array(0) };
			});
			return { kind: "convexHull", source: source, scale: frame.scale, fitScale: 1, fitTranslation: [0, 0, 0], maximumVertices: 8, isDoubleSided: false };
		}
		if (type === "sphere") {
			const radius = isGiven(collider.radius) ? collider.radius : System.Math.max(extents.size[0], extents.size[1], extents.size[2]) / 2;
			return { kind: "sphere", center: place, radius: radius * System.Math.max(lengths[0], lengths[1], lengths[2]) };
		}
		let axis = isGiven(collider.axis) ? AXIS_NAME_LIST.indexOf(collider.axis) : 1;
		if (!isGiven(collider.axis) && extents !== null) {
			axis = readLongestAxis(extents.size);
		}
		const [firstSide, secondSide] = [(axis + 1) % 3, (axis + 2) % 3];
		const radius = isGiven(collider.radius) ? collider.radius : System.Math.max(extents.size[firstSide], extents.size[secondSide]) / 2;
		const height = isGiven(collider.height) ? collider.height : extents.size[axis];
		const scaledRadius = radius * System.Math.max(lengths[firstSide], lengths[secondSide]);
		const direction = [0, 1, 2].map((row) => frame.scale[axis * 3 + row] / lengths[axis]);
		return createCapsuleRecipe(place, direction, height * lengths[axis] / 2 - scaledRadius, scaledRadius);
	}
}
