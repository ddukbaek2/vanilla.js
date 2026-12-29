//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector3 } from "../base/vector3.js";
import { Quaternion } from "../base/quaternion.js";
import { AABB3D } from "../base/aabb3d.js";
import { PhysicsMath2D } from "../base/physicsmath2d.js";
import { isUsableNumber, isUsableRotation, isUsableVector, writeRotationMatrix } from "../physics3d/physicsmath3d.js";
import { Box3D, Capsule3D, ConvexHull3D, HeightField3D, Sphere3D, TriangleMesh3D, createBoxHull, isHeightFieldHole } from "../physics3d/geometry3d.js";
import { HullData3D } from "../physics3d/hullbuilder3d.js";
import { NAVIGATION3D_MAXIMUM_AREAS, NavigationArea3D } from "./navigationsettings3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 원본 하나의 종류. (안에서 쓴다)
export const SOURCE_TRIANGLES = 0; // 겉만 있는 삼각형 무리.
export const SOURCE_CONVEX = 1; // 속이 찬 볼록 모양.
export const SOURCE_VOLUME = 2; // 구역 값을 바꾸는 상자.
// 상자 하나로 묶는 삼각형 수. (타일 밖의 삼각형을 한꺼번에 건너뛴다)
export const SOURCE_CHUNK_TRIANGLES = 64;
// 공과 캡슐을 삼각형으로 나누는 수. (둘레, 반구 하나의 줄)
const ROUND_SEGMENT_COUNT = 16;
const ROUND_RING_COUNT = 4;


//==============================================================================
// 원본 하나. (안에서 쓴다)
//==============================================================================
export class NavigationSourceEntry3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.id = 0;
		this.kind = SOURCE_TRIANGLES;
		this.area = 0;
		this.isDoubleSided = false;
		this.localPositions = new System.Float64Array(0);
		this.indices = new System.Int32Array(0);
		this.positions = new System.Float64Array(0); // 월드로 옮긴 점.
		this.chunkBounds = new System.Float64Array(0);
		this.bounds = new AABB3D();
		this.matrix = new System.Float64Array(9);
		this.origin = new System.Float64Array(3);
		this.halfExtents = new System.Float64Array(3); // 구역 상자의 반 크기.
		this.boxMatrix = new System.Float64Array(9); // 구역 상자의 월드 돌림.
		this.boxCenter = new System.Float64Array(3);
		this.localBox = null;
	}
}


//==============================================================================
// 내비게이션 메시의 원본. (굽는 데 쓰는 지형, 정적 모양, 구역 상자를 모아 둔 것)
// - 삼각형은 앞에서 보아 반시계가 앞면이고, 앞면이 위를 보면서 비탈 한도보다 완만한 것만 걸을 수 있다. 나머지는 막기만 한다.
// - 볼록 모양(공, 캡슐, 상자, 볼록 다면체)은 속까지 찬 것으로 넣는다. 삼각형 메시와 높이판은 겉만 있다.
// - 넣은 것을 옮기거나 빼면 바뀐 자리가 쌓이고, takeChangedBounds 로 꺼내 NavigationMeshBuilder3D 에 넘기면 닿은 타일만 다시 굽는다.
//==============================================================================
/**
 * @example <caption>바닥과 상자를 넣고 상자를 옮기기</caption>
 * import { Box3D, NavigationMesh3D, NavigationMeshBuilder3D, NavigationMeshSettings3D, NavigationMeshSource3D, Quaternion, Vector3 } from "./vanilla.js";
 *
 * const source = new NavigationMeshSource3D();
 * source.addTriangles([-10, 0, -10, -10, 0, 10, 10, 0, 10, 10, 0, -10], [0, 1, 2, 0, 2, 3]);
 * const crateId = source.addShape(Box3D.makeBox(1, 1, 1), Vector3.create(0, 1, 0));
 * const settings = new NavigationMeshSettings3D();
 * const mesh = NavigationMesh3D.build(settings, source);
 *
 * source.takeChangedBounds();
 * source.setTransform(crateId, Vector3.create(4, 1, 0), Quaternion.identity());
 * const builder = new NavigationMeshBuilder3D(mesh, source.takeChangedBounds());
 * while (!builder.step(mesh, source, 4)) {
 * 	// one frame
 * }
 * console.log(builder.getProgress()); // 1
 */
export class NavigationMeshSource3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { NavigationSourceEntry3D[] } */ #entryList; // 넣은 차례의 원본.
	/** @private @type { number } */ #nextId; // 다음 번호.
	/** @private @type { number } */ #revision; // 바뀔 때마다 느는 수.
	/** @private @type { AABB3D[] } */ #changedBoundsList; // 바뀐 자리.

	//==============================================================================
	// 생성. (빈 원본)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.#entryList = [];
		this.#nextId = 1;
		this.#revision = 1;
		this.#changedBoundsList = [];
	}

	//==============================================================================
	// 삼각형 무리 넣기. (월드 좌표, 지형과 건물 메시)
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } positions 점들. (x, y, z 세 값씩, 월드)
	 * @param { ArrayLike<number> } indices 삼각형의 점 번호. (세 개씩)
	 * @param { number } area 구역 값. (기본 NavigationArea3D.walkable)
	 * @returns { number } 원본의 번호. (유한하지 않은 값이나 없는 점 번호가 있으면 0)
	 */
	addTriangles(positions, indices, area = NavigationArea3D.walkable) {
		const vertexCount = System.Math.floor(positions.length / 3);
		for (let index = 0; index < positions.length; ++index) {
			if (!isUsableNumber(positions[index])) {
				return 0;
			}
		}
		for (let index = 0; index < indices.length; ++index) {
			if (!(indices[index] >= 0 && indices[index] < vertexCount)) {
				return 0;
			}
		}
		const entry = new NavigationSourceEntry3D();
		entry.kind = SOURCE_TRIANGLES;
		entry.localPositions = System.Float64Array.from(positions);
		entry.indices = System.Int32Array.from(indices);
		return this.#addEntry(entry, Vector3.zero(), Quaternion.identity(), area);
	}

	//==============================================================================
	// 물리의 모양 넣기. (PhysicsWorld3D 의 정적 몸과 같은 모양, 자리, 돌림을 그대로 준다)
	//==============================================================================
	/**
	 * @param { Sphere3D | Capsule3D | Box3D | ConvexHull3D | TriangleMesh3D | HeightField3D } geometry 모양.
	 * @param { Vector3 } position 자리. (기본 원점)
	 * @param { Quaternion } rotation 돌림. (단위 쿼터니언, 기본 돌리지 않음)
	 * @param { number } area 윗면의 구역 값. (notWalkable 이면 막기만 한다)
	 * @returns { number } 원본의 번호.
	 */
	addShape(geometry, position = Vector3.zero(), rotation = Quaternion.identity(), area = NavigationArea3D.walkable) {
		const entry = new NavigationSourceEntry3D();
		if (geometry instanceof TriangleMesh3D) {
			const meshData = geometry.getMeshData();
			entry.kind = SOURCE_TRIANGLES;
			entry.isDoubleSided = meshData.isDoubleSided;
			entry.localPositions = meshData.vertices;
			entry.indices = meshData.triangleVertices;
		}
		else if (geometry instanceof HeightField3D) {
			entry.kind = SOURCE_TRIANGLES;
			writeHeightFieldTriangles(geometry, entry);
		}
		else {
			entry.kind = SOURCE_CONVEX;
			if (geometry instanceof Sphere3D) {
				writeCapsuleTriangles(geometry.center, geometry.center, geometry.radius, entry);
			}
			else if (geometry instanceof Capsule3D) {
				writeCapsuleTriangles(geometry.center1, geometry.center2, geometry.radius, entry);
			}
			else if (geometry instanceof Box3D) {
				writeHullTriangles(createBoxHull(geometry), entry);
			}
			else {
				writeHullTriangles(geometry.getHullData(), entry);
			}
		}
		return this.#addEntry(entry, position, rotation, area);
	}

	//==============================================================================
	// 구역 상자 넣기. (상자 안에 든 면의 구역 값을 바꾼다, notWalkable 이면 반지름만큼 떨어져 막는다)
	// - 겹치면 나중에 넣은 것이 이긴다.
	//==============================================================================
	/**
	 * @param { Box3D } box 상자.
	 * @param { Vector3 } position 자리.
	 * @param { Quaternion } rotation 돌림. (단위 쿼터니언)
	 * @param { number } area 새 구역 값.
	 * @returns { number } 원본의 번호.
	 */
	addAreaVolume(box, position, rotation, area) {
		const entry = new NavigationSourceEntry3D();
		entry.kind = SOURCE_VOLUME;
		entry.localBox = Box3D.makeOffsetBox(box.halfWidth, box.halfHeight, box.halfDepth, box.center, box.rotation);
		entry.halfExtents[0] = box.halfWidth;
		entry.halfExtents[1] = box.halfHeight;
		entry.halfExtents[2] = box.halfDepth;
		writeHullTriangles(createBoxHull(box), entry);
		return this.#addEntry(entry, position, rotation, area);
	}

	//==============================================================================
	// 자리와 돌림 바꾸기. (옛 자리와 새 자리가 모두 바뀐 자리로 쌓인다)
	//==============================================================================
	/**
	 * @param { number } sourceId 원본의 번호.
	 * @param { Vector3 } position 새 자리.
	 * @param { Quaternion } rotation 새 돌림. (단위 쿼터니언)
	 * @returns { boolean } 그 번호가 있으면 참.
	 */
	setTransform(sourceId, position, rotation) {
		const entry = this.#findEntry(sourceId);
		if (entry === null || !isUsableVector(position) || !isUsableRotation(rotation)) {
			return false;
		}
		this.#changedBoundsList.push(copyBounds(entry.bounds));
		transformEntry(entry, position, rotation);
		this.#changedBoundsList.push(copyBounds(entry.bounds));
		this.#revision += 1;
		return true;
	}

	//==============================================================================
	// 빼기.
	//==============================================================================
	/**
	 * @param { number } sourceId 원본의 번호.
	 * @returns { boolean } 뺐으면 참.
	 */
	remove(sourceId) {
		const entry = this.#findEntry(sourceId);
		if (entry === null) {
			return false;
		}
		this.#changedBoundsList.push(copyBounds(entry.bounds));
		this.#entryList.splice(this.#entryList.indexOf(entry), 1);
		this.#revision += 1;
		return true;
	}

	//==============================================================================
	// 넣은 것의 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 원본 수.
	 */
	getCount() {
		return this.#entryList.length;
	}

	//==============================================================================
	// 모두를 감싸는 상자 반환.
	//==============================================================================
	/**
	 * @returns { AABB3D | null } 경계 상자. (비었으면 null)
	 */
	getBounds() {
		let bounds = null;
		for (const entry of this.#entryList) {
			if (entry.indices.length === 0) {
				continue;
			}
			bounds = bounds === null ? copyBounds(entry.bounds) : AABB3D.combine(bounds, entry.bounds);
		}
		return bounds;
	}

	//==============================================================================
	// 구울 자리의 상자들 반환. (삼각형 묶음마다 하나, 멀리 떨어진 덩이 사이의 빈 자리가 빠진다)
	// - NavigationMeshBuilder3D 에 넘기면 원본 전체를 굽는다. 넓은 맵에서는 getBounds 하나보다 볼 타일이 적다.
	//==============================================================================
	/**
	 * @returns { AABB3D[] } 상자들. (걸을 면이 없는 구역 상자는 뺀다)
	 * @example <caption>멀리 떨어진 두 섬 굽기</caption>
	 * import { Box3D, NavigationMesh3D, NavigationMeshBuilder3D, NavigationMeshSettings3D, NavigationMeshSource3D, Vector3 } from "./vanilla.js";
		 *
	 * const source = new NavigationMeshSource3D();
	 * source.addShape(Box3D.makeBox(5, 0.5, 5), Vector3.create(0, -0.5, 0));
	 * source.addShape(Box3D.makeBox(5, 0.5, 5), Vector3.create(5000, -0.5, 0));
	 * const mesh = new NavigationMesh3D(new NavigationMeshSettings3D());
	 * const builder = new NavigationMeshBuilder3D(mesh, source.getBuildBounds());
	 * while (!builder.step(mesh, source, 64)) {
	 * 	// one frame
	 * }
	 * console.log(builder.getTileCount() < 20, mesh.getTileCount() > 0); // true true
	 */
	getBuildBounds() {
		const boundsList = [];
		for (const entry of this.#entryList) {
			if (entry.kind === SOURCE_VOLUME) {
				continue;
			}
			const chunkBounds = entry.chunkBounds;
			for (let offset = 0; offset < chunkBounds.length; offset += 6) {
				boundsList.push(AABB3D.create(chunkBounds[offset], chunkBounds[offset + 1], chunkBounds[offset + 2], chunkBounds[offset + 3], chunkBounds[offset + 4], chunkBounds[offset + 5]));
			}
		}
		return boundsList;
	}

	//==============================================================================
	// 바뀐 자리를 꺼내고 비우기. (지난번 꺼낸 뒤에 넣고 옮기고 뺀 것의 상자들)
	//==============================================================================
	/**
	 * @returns { AABB3D[] } 바뀐 상자들.
	 */
	takeChangedBounds() {
		const boundsList = this.#changedBoundsList;
		this.#changedBoundsList = [];
		return boundsList;
	}

	//==============================================================================
	// 바뀔 때마다 느는 수 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { number }
	 */
	getRevision() {
		return this.#revision;
	}

	//==============================================================================
	// 원본 목록 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { NavigationSourceEntry3D[] }
	 */
	getEntries() {
		return this.#entryList;
	}

	//==============================================================================
	// 원본 하나를 목록에 넣기.
	//==============================================================================
	/**
	 * @param { NavigationSourceEntry3D } entry
	 * @param { Vector3 } position
	 * @param { Quaternion } rotation
	 * @param { number } area
	 * @returns { number }
	 */
	#addEntry(entry, position, rotation, area) {
		if (!isUsableVector(position) || !isUsableRotation(rotation) || !entry.localPositions.every(isUsableNumber)) {
			return 0;
		}
		entry.id = this.#nextId;
		entry.area = System.Math.min(NAVIGATION3D_MAXIMUM_AREAS - 1, System.Math.max(0, System.Math.floor(area)));
		this.#nextId += 1;
		transformEntry(entry, position, rotation);
		this.#entryList.push(entry);
		this.#changedBoundsList.push(copyBounds(entry.bounds));
		this.#revision += 1;
		return entry.id;
	}

	//==============================================================================
	// 번호로 찾기.
	//==============================================================================
	/**
	 * @param { number } sourceId
	 * @returns { NavigationSourceEntry3D | null }
	 */
	#findEntry(sourceId) {
		for (const entry of this.#entryList) {
			if (entry.id === sourceId) {
				return entry;
			}
		}
		return null;
	}
}

//==============================================================================
// 상자 복사.
//==============================================================================
/**
 * @param { AABB3D } bounds
 * @returns { AABB3D }
 */
function copyBounds(bounds) {
	return AABB3D.create(bounds.minX, bounds.minY, bounds.minZ, bounds.maxX, bounds.maxY, bounds.maxZ);
}

//==============================================================================
// 점을 월드로 옮기고 상자 다시 셈하기.
//==============================================================================
/**
 * @param { NavigationSourceEntry3D } entry
 * @param { Vector3 } position
 * @param { Quaternion } rotation
 */
function transformEntry(entry, position, rotation) {
	const matrix = entry.matrix;
	writeRotationMatrix(rotation.x, rotation.y, rotation.z, rotation.w, matrix, 0);
	entry.origin[0] = position.x;
	entry.origin[1] = position.y;
	entry.origin[2] = position.z;
	const local = entry.localPositions;
	const positions = new System.Float64Array(local.length);
	for (let index = 0; index + 2 < local.length; index += 3) {
		positions[index] = matrix[0] * local[index] + matrix[1] * local[index + 1] + matrix[2] * local[index + 2] + position.x;
		positions[index + 1] = matrix[3] * local[index] + matrix[4] * local[index + 1] + matrix[5] * local[index + 2] + position.y;
		positions[index + 2] = matrix[6] * local[index] + matrix[7] * local[index + 1] + matrix[8] * local[index + 2] + position.z;
	}
	entry.positions = positions;
	if (entry.kind === SOURCE_VOLUME) {
		const box = entry.localBox;
		const boxRotation = new System.Float64Array(9);
		writeRotationMatrix(box.rotation.x, box.rotation.y, box.rotation.z, box.rotation.w, boxRotation, 0);
		for (let row = 0; row < 3; ++row) {
			for (let column = 0; column < 3; ++column) {
				entry.boxMatrix[row * 3 + column] = matrix[row * 3] * boxRotation[column] + matrix[row * 3 + 1] * boxRotation[3 + column] + matrix[row * 3 + 2] * boxRotation[6 + column];
			}
			entry.boxCenter[row] = matrix[row * 3] * box.center.x + matrix[row * 3 + 1] * box.center.y + matrix[row * 3 + 2] * box.center.z + entry.origin[row];
		}
	}
	computeEntryBounds(entry);
}

//==============================================================================
// 삼각형 묶음마다의 상자와 전체 상자 셈하기.
//==============================================================================
/**
 * @param { NavigationSourceEntry3D } entry
 */
function computeEntryBounds(entry) {
	const triangleCount = System.Math.floor(entry.indices.length / 3);
	const chunkCount = System.Math.ceil(triangleCount / SOURCE_CHUNK_TRIANGLES);
	const chunkBounds = new System.Float64Array(chunkCount * 6);
	const bounds = AABB3D.create(0, 0, 0, 0, 0, 0);
	for (let chunk = 0; chunk < chunkCount; ++chunk) {
		const start = chunk * SOURCE_CHUNK_TRIANGLES * 3;
		const end = System.Math.min(triangleCount, (chunk + 1) * SOURCE_CHUNK_TRIANGLES) * 3;
		for (let axis = 0; axis < 3; ++axis) {
			let minimum = entry.positions[entry.indices[start] * 3 + axis];
			let maximum = minimum;
			for (let index = start + 1; index < end; ++index) {
				const value = entry.positions[entry.indices[index] * 3 + axis];
				if (value < minimum) {
					minimum = value;
				}
				if (value > maximum) {
					maximum = value;
				}
			}
			chunkBounds[chunk * 6 + axis] = minimum;
			chunkBounds[chunk * 6 + axis + 3] = maximum;
		}
		const chunkBox = AABB3D.create(chunkBounds[chunk * 6], chunkBounds[chunk * 6 + 1], chunkBounds[chunk * 6 + 2], chunkBounds[chunk * 6 + 3], chunkBounds[chunk * 6 + 4], chunkBounds[chunk * 6 + 5]);
		const combined = chunk === 0 ? chunkBox : AABB3D.combine(bounds, chunkBox);
		bounds.set(combined.minX, combined.minY, combined.minZ, combined.maxX, combined.maxY, combined.maxZ);
	}
	entry.chunkBounds = chunkBounds;
	entry.bounds = bounds;
}

//==============================================================================
// 높이판을 삼각형으로 쓰기. (물리와 같은 대각선)
//==============================================================================
/**
 * @param { HeightField3D } heightField
 * @param { NavigationSourceEntry3D } entry
 */
function writeHeightFieldTriangles(heightField, entry) {
	const data = heightField.getHeightFieldData();
	const columnCount = data.columnCount;
	const rowCount = data.rowCount;
	const positions = new System.Float64Array(columnCount * rowCount * 3);
	for (let row = 0; row < rowCount; ++row) {
		for (let column = 0; column < columnCount; ++column) {
			const index = row * columnCount + column;
			positions[index * 3] = column * data.cellWidth;
			positions[index * 3 + 1] = data.heights[index];
			positions[index * 3 + 2] = row * data.cellDepth;
		}
	}
	const holeCount = data.holes !== null ? data.holes.reduce((count, hole) => count + (hole !== 0 ? 1 : 0), 0) : 0;
	const indices = new System.Int32Array(((columnCount - 1) * (rowCount - 1) - holeCount) * 6);
	let offset = 0;
	for (let row = 0; row + 1 < rowCount; ++row) {
		for (let column = 0; column + 1 < columnCount; ++column) {
			if (isHeightFieldHole(data, row * (columnCount - 1) + column)) {
				continue;
			}
			const first = row * columnCount + column;
			indices[offset] = first;
			indices[offset + 1] = first + columnCount;
			indices[offset + 2] = first + columnCount + 1;
			indices[offset + 3] = first;
			indices[offset + 4] = first + columnCount + 1;
			indices[offset + 5] = first + 1;
			offset += 6;
		}
	}
	entry.localPositions = positions;
	entry.indices = indices;
}

//==============================================================================
// 볼록 다면체의 면을 삼각형으로 쓰기.
//==============================================================================
/**
 * @param { HullData3D } hull
 * @param { NavigationSourceEntry3D } entry
 */
function writeHullTriangles(hull, entry) {
	const indexList = [];
	for (let face = 0; face < hull.faceCount; ++face) {
		const start = hull.faceStarts[face];
		for (let index = start + 1; index + 1 < hull.faceStarts[face + 1]; ++index) {
			indexList.push(hull.faceVertices[start]);
			indexList.push(hull.faceVertices[index]);
			indexList.push(hull.faceVertices[index + 1]);
		}
	}
	entry.localPositions = hull.vertices;
	entry.indices = System.Int32Array.from(indexList);
}

//==============================================================================
// 캡슐과 공을 삼각형으로 쓰기. (두 반구의 줄을 아래에서 위로 쌓는다)
//==============================================================================
/**
 * @param { Vector3 } center1
 * @param { Vector3 } center2
 * @param { number } radius
 * @param { NavigationSourceEntry3D } entry
 */
function writeCapsuleTriangles(center1, center2, radius, entry) {
	let axisX = center2.x - center1.x;
	let axisY = center2.y - center1.y;
	let axisZ = center2.z - center1.z;
	const axisLength = System.Math.sqrt(axisX * axisX + axisY * axisY + axisZ * axisZ);
	if (axisLength > 0) {
		axisX /= axisLength;
		axisY /= axisLength;
		axisZ /= axisLength;
	}
	else {
		axisX = 0;
		axisY = 1;
		axisZ = 0;
	}
	// 축에 수직인 두 방향. (first x second = axis)
	let firstX = 0;
	let firstY = 0;
	let firstZ = 0;
	if (System.Math.abs(axisY) < 0.9) {
		firstX = axisZ;
		firstZ = -axisX;
	}
	else {
		firstY = -axisZ;
		firstZ = axisY;
	}
	const firstLength = System.Math.sqrt(firstX * firstX + firstY * firstY + firstZ * firstZ);
	firstX /= firstLength;
	firstY /= firstLength;
	firstZ /= firstLength;
	const secondX = axisY * firstZ - axisZ * firstY;
	const secondY = axisZ * firstX - axisX * firstZ;
	const secondZ = axisX * firstY - axisY * firstX;

	const positionList = [];
	positionList.push(center1.x - axisX * radius);
	positionList.push(center1.y - axisY * radius);
	positionList.push(center1.z - axisZ * radius);
	for (let ring = 0; ring < ROUND_RING_COUNT * 2; ++ring) {
		// 아래 반구는 -90 도 바로 위부터 0 도까지, 위 반구는 0 도부터 90 도 바로 아래까지.
		const isUpper = ring >= ROUND_RING_COUNT;
		const step = isUpper ? ring - ROUND_RING_COUNT : ring + 1 - ROUND_RING_COUNT;
		const latitude = PhysicsMath2D.computeRotation(0.5 * System.Math.PI * step / ROUND_RING_COUNT);
		const center = isUpper ? center2 : center1;
		for (let segment = 0; segment < ROUND_SEGMENT_COUNT; ++segment) {
			const longitude = PhysicsMath2D.computeRotation(2 * System.Math.PI * segment / ROUND_SEGMENT_COUNT);
			const alongFirst = radius * latitude.cosine * longitude.cosine;
			const alongSecond = radius * latitude.cosine * longitude.sine;
			const alongAxis = radius * latitude.sine;
			positionList.push(center.x + firstX * alongFirst + secondX * alongSecond + axisX * alongAxis);
			positionList.push(center.y + firstY * alongFirst + secondY * alongSecond + axisY * alongAxis);
			positionList.push(center.z + firstZ * alongFirst + secondZ * alongSecond + axisZ * alongAxis);
		}
	}
	positionList.push(center2.x + axisX * radius);
	positionList.push(center2.y + axisY * radius);
	positionList.push(center2.z + axisZ * radius);

	const indexList = [];
	const topIndex = 1 + ROUND_RING_COUNT * 2 * ROUND_SEGMENT_COUNT;
	for (let segment = 0; segment < ROUND_SEGMENT_COUNT; ++segment) {
		const next = (segment + 1) % ROUND_SEGMENT_COUNT;
		indexList.push(0, 1 + next, 1 + segment);
		for (let ring = 0; ring + 1 < ROUND_RING_COUNT * 2; ++ring) {
			const lower = 1 + ring * ROUND_SEGMENT_COUNT;
			const upper = lower + ROUND_SEGMENT_COUNT;
			indexList.push(lower + segment, lower + next, upper + next);
			indexList.push(lower + segment, upper + next, upper + segment);
		}
		const last = topIndex - ROUND_SEGMENT_COUNT;
		indexList.push(topIndex, last + segment, last + next);
	}
	entry.localPositions = System.Float64Array.from(positionList);
	entry.indices = System.Int32Array.from(indexList);
}
