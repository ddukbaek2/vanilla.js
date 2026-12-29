//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector3 } from "../base/vector3.js";
import { Quaternion } from "../base/quaternion.js";
import { HullData3D, createHullData, buildConvexHull, computeHullMass } from "./hullbuilder3d.js";
import { isUsableNumber, writeRotationMatrix } from "./physicsmath3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 볼록 다면체의 꼭짓점 한도.
export const PHYSICS3D_MAXIMUM_HULL_VERTICES = 64;
// 메시 나무 잎 하나에 담는 삼각형 수.
const MESH_LEAF_TRIANGLES = 4;
// 이보다 얕게 꺾인 모서리는 평평한 것으로 본다. (꺾인 각의 사인)
const FLAT_EDGE_SINE = 0.002;


//==============================================================================
// 모양의 종류.
//==============================================================================
/** @enum { number } */
export const ShapeType3D = System.Object.freeze({
	sphere: 0, // 공.
	capsule: 1, // 캡슐.
	box: 2, // 상자.
	convexHull: 3, // 볼록 다면체.
	triangleMesh: 4, // 삼각형 메시. (동적 몸에는 붙이지 못한다)
	heightField: 5, // 높이판. (동적 몸에는 붙이지 못한다)
});


//==============================================================================
// 공. (몸 기준 중심과 반지름)
//==============================================================================
/**
 * @example <caption>반지름 0.5 인 공</caption>
 * import { Sphere3D, Vector3 } from "./vanilla.js";
 *
 * const sphere = Sphere3D.create(Vector3.zero(), 0.5);
 * console.log(sphere.center.y, sphere.radius);
 */
export class Sphere3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector3 } */ center; // 중심. (몸 기준)
	/** @type { number } */ radius; // 반지름.

	//==============================================================================
	// 생성. (원점, 반지름 0.5)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.center = Vector3.zero();
		this.radius = 0.5;
	}

	//==============================================================================
	// 만들기. (정적)
	//==============================================================================
	/**
	 * @param { Vector3 } center 중심. (몸 기준)
	 * @param { number } radius 반지름. (0 보다 커야 한다)
	 * @returns { Sphere3D } 새 공.
	 */
	static create(center, radius) {
		const sphere = new Sphere3D();
		sphere.center = Vector3.create(center.x, center.y, center.z);
		sphere.radius = radius;
		return sphere;
	}
}


//==============================================================================
// 캡슐. (두 중심을 잇는 선분에 반지름을 두른 것)
//==============================================================================
/**
 * @example <caption>서 있는 캡슐</caption>
 * import { Capsule3D, Vector3 } from "./vanilla.js";
 *
 * const capsule = Capsule3D.create(Vector3.create(0, -0.5, 0), Vector3.create(0, 0.5, 0), 0.3);
 * console.log(capsule.center1.y, capsule.center2.y, capsule.radius);
 */
export class Capsule3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector3 } */ center1; // 첫 반구의 중심. (몸 기준)
	/** @type { Vector3 } */ center2; // 둘째 반구의 중심. (몸 기준)
	/** @type { number } */ radius; // 반지름.

	//==============================================================================
	// 생성. (세로로 선 길이 2, 반지름 0.5)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.center1 = Vector3.create(0, -0.5, 0);
		this.center2 = Vector3.create(0, 0.5, 0);
		this.radius = 0.5;
	}

	//==============================================================================
	// 만들기. (정적)
	//==============================================================================
	/**
	 * @param { Vector3 } center1 첫 반구의 중심.
	 * @param { Vector3 } center2 둘째 반구의 중심. (첫 중심과 같으면 공으로 만든다)
	 * @param { number } radius 반지름. (0 보다 커야 한다)
	 * @returns { Capsule3D } 새 캡슐.
	 */
	static create(center1, center2, radius) {
		const capsule = new Capsule3D();
		capsule.center1 = Vector3.create(center1.x, center1.y, center1.z);
		capsule.center2 = Vector3.create(center2.x, center2.y, center2.z);
		capsule.radius = radius;
		return capsule;
	}
}


//==============================================================================
// 상자. (몸 기준 중심, 돌림, 반 크기)
//==============================================================================
/**
 * @example <caption>정육면체와 비켜 놓은 상자</caption>
 * import { Box3D, Quaternion, Vector3 } from "./vanilla.js";
 *
 * const cube = Box3D.makeBox(0.5, 0.5, 0.5);
 * const arm = Box3D.makeOffsetBox(1, 0.1, 0.1, Vector3.create(1, 0, 0), Quaternion.identity());
 * console.log(cube.halfWidth, arm.center.x);
 */
export class Box3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector3 } */ center; // 중심. (몸 기준)
	/** @type { Quaternion } */ rotation; // 돌림. (몸 기준)
	/** @type { number } */ halfWidth; // x 반 크기.
	/** @type { number } */ halfHeight; // y 반 크기.
	/** @type { number } */ halfDepth; // z 반 크기.

	//==============================================================================
	// 생성. (한 변이 1 인 정육면체)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.center = Vector3.zero();
		this.rotation = Quaternion.identity();
		this.halfWidth = 0.5;
		this.halfHeight = 0.5;
		this.halfDepth = 0.5;
	}

	//==============================================================================
	// 몸 원점에 놓인 상자 만들기. (정적)
	//==============================================================================
	/**
	 * @param { number } halfWidth x 반 크기.
	 * @param { number } halfHeight y 반 크기.
	 * @param { number } halfDepth z 반 크기.
	 * @returns { Box3D } 새 상자.
	 */
	static makeBox(halfWidth, halfHeight, halfDepth) {
		const box = new Box3D();
		box.halfWidth = halfWidth;
		box.halfHeight = halfHeight;
		box.halfDepth = halfDepth;
		return box;
	}

	//==============================================================================
	// 비켜 놓고 돌린 상자 만들기. (정적)
	//==============================================================================
	/**
	 * @param { number } halfWidth x 반 크기.
	 * @param { number } halfHeight y 반 크기.
	 * @param { number } halfDepth z 반 크기.
	 * @param { Vector3 } center 중심. (몸 기준)
	 * @param { Quaternion } rotation 돌림. (몸 기준, 단위 쿼터니언)
	 * @returns { Box3D } 새 상자.
	 */
	static makeOffsetBox(halfWidth, halfHeight, halfDepth, center, rotation) {
		const box = Box3D.makeBox(halfWidth, halfHeight, halfDepth);
		box.center = Vector3.create(center.x, center.y, center.z);
		box.rotation = Quaternion.create(rotation.x, rotation.y, rotation.z, rotation.w);
		return box;
	}
}

//==============================================================================
// 상자의 다면체 자료. (꼭짓점 번호의 비트가 축의 부호, 면은 +x -x +y -y +z -z 차례, 안에서 쓴다)
//==============================================================================
/**
 * @param { Box3D } box
 * @returns { HullData3D }
 */
export function createBoxHull(box) {
	const matrix = new System.Float64Array(9);
	writeRotationMatrix(box.rotation.x, box.rotation.y, box.rotation.z, box.rotation.w, matrix, 0);
	const vertices = new System.Float64Array(24);
	for (let index = 0; index < 8; ++index) {
		const x = (index & 1) !== 0 ? box.halfWidth : -box.halfWidth;
		const y = (index & 2) !== 0 ? box.halfHeight : -box.halfHeight;
		const z = (index & 4) !== 0 ? box.halfDepth : -box.halfDepth;
		vertices[index * 3] = matrix[0] * x + matrix[1] * y + matrix[2] * z + box.center.x;
		vertices[index * 3 + 1] = matrix[3] * x + matrix[4] * y + matrix[5] * z + box.center.y;
		vertices[index * 3 + 2] = matrix[6] * x + matrix[7] * y + matrix[8] * z + box.center.z;
	}
	const faceStarts = [0, 4, 8, 12, 16, 20, 24];
	const faceVertices = [1, 3, 7, 5, 0, 4, 6, 2, 2, 6, 7, 3, 0, 1, 5, 4, 4, 5, 7, 6, 0, 2, 3, 1];
	return createHullData(vertices, faceStarts, faceVertices);
}


//==============================================================================
// 볼록 다면체. (점 무리를 감싼 껍질)
// - 꼭짓점이 한도보다 많으면 바깥에서 먼 점부터 채운 어림 껍질이 된다. (원래 껍질 안에 든다)
//==============================================================================
/**
 * @example <caption>점 무리에서 팔면체 만들기</caption>
 * import { ConvexHull3D, Vector3 } from "./vanilla.js";
 *
 * const points = [Vector3.create(1, 0, 0), Vector3.create(-1, 0, 0), Vector3.create(0, 1, 0), Vector3.create(0, -1, 0), Vector3.create(0, 0, 1), Vector3.create(0, 0, -1), Vector3.zero()];
 * const hull = ConvexHull3D.makeHull(points);
 * console.log(hull.getVertexCount(), hull.getFaceCount(), hull.getVolume().toFixed(4));
 */
export class ConvexHull3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { HullData3D } */ #hull;

	//==============================================================================
	// 생성. (makeHull 이 만든다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { HullData3D } hull 다면체 자료.
	 */
	constructor(hull) {
		super();
		this.#hull = hull;
	}

	//==============================================================================
	// 점 무리를 감싼 볼록 다면체 만들기. (정적)
	//==============================================================================
	/**
	 * @param { Vector3[] } points 점들. (몸 기준)
	 * @param { number } maximumVertices 꼭짓점 한도. (4 이상 PHYSICS3D_MAXIMUM_HULL_VERTICES 이하, 기본 32)
	 * @returns { ConvexHull3D | null } 새 다면체. (점이 넷보다 적거나 한 평면에 놓였으면 null)
	 */
	static makeHull(points, maximumVertices = 32) {
		const positions = new System.Float64Array(points.length * 3);
		for (let index = 0; index < points.length; ++index) {
			positions[index * 3] = points[index].x;
			positions[index * 3 + 1] = points[index].y;
			positions[index * 3 + 2] = points[index].z;
		}
		return ConvexHull3D.makeHullFromPositions(positions, maximumVertices);
	}

	//==============================================================================
	// 수 목록에서 볼록 다면체 만들기. (정적, 메시 정점 그대로)
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } positions 점들. (x, y, z 세 값씩)
	 * @param { number } maximumVertices 꼭짓점 한도. (기본 32)
	 * @returns { ConvexHull3D | null } 새 다면체. (만들 수 없으면 null)
	 */
	static makeHullFromPositions(positions, maximumVertices = 32) {
		const limit = System.Math.max(4, System.Math.min(PHYSICS3D_MAXIMUM_HULL_VERTICES, System.Math.floor(maximumVertices)));
		for (let index = 0; index < positions.length; ++index) {
			if (!isUsableNumber(positions[index])) {
				return null;
			}
		}
		const hull = buildConvexHull(System.Float64Array.from(positions), limit);
		if (hull === null) {
			return null;
		}
		return new ConvexHull3D(hull);
	}

	//==============================================================================
	// 다면체 자료 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { HullData3D }
	 */
	getHullData() {
		return this.#hull;
	}

	//==============================================================================
	// 꼭짓점 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 꼭짓점 수.
	 */
	getVertexCount() {
		const hull = this.getHullData();
		return hull.vertexCount;
	}

	//==============================================================================
	// 면 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 다각형 면 수.
	 */
	getFaceCount() {
		const hull = this.getHullData();
		return hull.faceCount;
	}

	//==============================================================================
	// 꼭짓점 목록 반환. (복사본)
	//==============================================================================
	/**
	 * @returns { Vector3[] } 꼭짓점. (몸 기준)
	 */
	getVertices() {
		const hull = this.getHullData();
		const vertexList = [];
		for (let index = 0; index < hull.vertexCount; ++index) {
			vertexList.push(Vector3.create(hull.vertices[index * 3], hull.vertices[index * 3 + 1], hull.vertices[index * 3 + 2]));
		}
		return vertexList;
	}

	//==============================================================================
	// 부피 반환.
	//==============================================================================
	/**
	 * @returns { number } 부피.
	 */
	getVolume() {
		const hull = this.getHullData();
		return computeHullMass(hull)[0];
	}
}


//==============================================================================
// 삼각형 모서리의 종류. (안에서 쓴다)
//==============================================================================
export const TRIANGLE_EDGE_BOUNDARY = 0; // 이웃이 없다.
export const TRIANGLE_EDGE_CONVEX = 1; // 볼록하게 꺾였다.
export const TRIANGLE_EDGE_FLAT = 2; // 평평하거나 오목하다. (걸리지 않아야 하는 모서리)

//==============================================================================
// 삼각형 메시. (정적이거나 운동학인 몸에만 붙인다)
// - 앞면은 앞에서 보아 반시계로 도는 쪽이다. 앞면 쪽에서 온 것만 막는다. (isDoubleSided 면 두 쪽 다)
// - 같은 자리의 점은 하나로 합쳐 이웃 삼각형을 찾고, 평평하거나 오목한 모서리에는 걸리지 않게 한다.
//==============================================================================
/**
 * @example <caption>두 삼각형으로 바닥 만들기</caption>
 * import { TriangleMesh3D } from "./vanilla.js";
 *
 * const positions = [-5, 0, -5, -5, 0, 5, 5, 0, 5, 5, 0, -5];
 * const mesh = TriangleMesh3D.create(positions, [0, 1, 2, 0, 2, 3]);
 * console.log(mesh.getTriangleCount(), mesh.isDoubleSided());
 */
export class TriangleMesh3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { TriangleMeshData3D } */ #data;

	//==============================================================================
	// 생성. (create 가 만든다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { TriangleMeshData3D } data 메시 자료.
	 */
	constructor(data) {
		super();
		this.#data = data;
	}

	//==============================================================================
	// 만들기. (정적)
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } positions 점들. (x, y, z 세 값씩, 몸 기준)
	 * @param { ArrayLike<number> } indices 삼각형의 점 번호. (세 개씩)
	 * @param { boolean } isDoubleSided 두 쪽 다 막을지. (기본 거짓)
	 * @returns { TriangleMesh3D | null } 새 메시. (쓸 수 있는 삼각형이 없으면 null)
	 */
	static create(positions, indices, isDoubleSided = false) {
		const data = buildTriangleMesh(positions, indices, isDoubleSided);
		if (data === null) {
			return null;
		}
		return new TriangleMesh3D(data);
	}

	//==============================================================================
	// 메시 자료 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { TriangleMeshData3D }
	 */
	getMeshData() {
		return this.#data;
	}

	//==============================================================================
	// 삼각형 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 삼각형 수. (넓이가 없는 것은 뺀 수)
	 */
	getTriangleCount() {
		const data = this.getMeshData();
		return data.triangleCount;
	}

	//==============================================================================
	// 두 쪽 다 막는지.
	//==============================================================================
	/**
	 * @returns { boolean } 두 쪽 다 막으면 참.
	 */
	isDoubleSided() {
		const data = this.getMeshData();
		return data.isDoubleSided;
	}
}

//==============================================================================
// 삼각형 메시 자료. (안에서 쓴다)
//==============================================================================
export class TriangleMeshData3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.isDoubleSided = false;
		this.triangleCount = 0;
		this.vertices = new System.Float64Array(0); // 점. (세 값씩)
		this.triangleVertices = new System.Int32Array(0); // 삼각형의 점 번호. (나무 잎 차례)
		this.normals = new System.Float64Array(0); // 면 법선.
		this.edgeKinds = new System.Uint8Array(0); // 모서리 종류. (삼각형마다 셋)
		this.neighborNormals = new System.Float64Array(0); // 모서리 건너 이웃의 법선. (삼각형마다 아홉)
		// 나무. (잎이면 nodeRight 가 -1 이고 nodeLeft 가 첫 삼각형, nodeCount 가 삼각형 수)
		this.nodeBounds = new System.Float64Array(0);
		this.nodeLeft = new System.Int32Array(0);
		this.nodeRight = new System.Int32Array(0);
		this.nodeCount = new System.Int32Array(0);
	}
}

//==============================================================================
// 메시 자료 짓기. (점 합치기, 법선, 이웃, 나무, 안에서 쓴다)
//==============================================================================
/**
 * @param { ArrayLike<number> } positions
 * @param { ArrayLike<number> } indices
 * @param { boolean } isDoubleSided
 * @returns { TriangleMeshData3D | null }
 */
function buildTriangleMesh(positions, indices, isDoubleSided) {
	const sourceVertexCount = System.Math.floor(positions.length / 3);
	const sourceTriangleCount = System.Math.floor(indices.length / 3);

	// 자리가 같은 점 합치기. (정렬해 이웃한 것끼리 견준다)
	const orderList = [];
	for (let index = 0; index < sourceVertexCount; ++index) {
		if (!isUsableNumber(positions[index * 3]) || !isUsableNumber(positions[index * 3 + 1]) || !isUsableNumber(positions[index * 3 + 2])) {
			return null;
		}
		orderList.push(index);
	}
	orderList.sort((first, second) => {
		for (let axis = 0; axis < 3; ++axis) {
			const difference = positions[first * 3 + axis] - positions[second * 3 + axis];
			if (difference !== 0) {
				return difference < 0 ? -1 : 1;
			}
		}
		return first - second;
	});
	const weldedIndex = new System.Int32Array(sourceVertexCount);
	for (let order = 0; order < sourceVertexCount; ++order) {
		const vertex = orderList[order];
		weldedIndex[vertex] = vertex;
		if (order > 0) {
			const previous = orderList[order - 1];
			if (positions[previous * 3] === positions[vertex * 3] && positions[previous * 3 + 1] === positions[vertex * 3 + 1] && positions[previous * 3 + 2] === positions[vertex * 3 + 2]) {
				weldedIndex[vertex] = weldedIndex[previous];
			}
		}
	}

	// 넓이가 있는 삼각형만 모은다.
	const triangleList = [];
	const normalList = [];
	for (let triangle = 0; triangle < sourceTriangleCount; ++triangle) {
		const index1 = indices[triangle * 3];
		const index2 = indices[triangle * 3 + 1];
		const index3 = indices[triangle * 3 + 2];
		if (!(index1 >= 0 && index1 < sourceVertexCount && index2 >= 0 && index2 < sourceVertexCount && index3 >= 0 && index3 < sourceVertexCount) || !System.Number.isInteger(index1) || !System.Number.isInteger(index2) || !System.Number.isInteger(index3)) {
			return null;
		}
		const vertex1 = weldedIndex[index1];
		const vertex2 = weldedIndex[index2];
		const vertex3 = weldedIndex[index3];
		if (vertex1 === vertex2 || vertex2 === vertex3 || vertex3 === vertex1) {
			continue;
		}
		const edge1X = positions[vertex2 * 3] - positions[vertex1 * 3];
		const edge1Y = positions[vertex2 * 3 + 1] - positions[vertex1 * 3 + 1];
		const edge1Z = positions[vertex2 * 3 + 2] - positions[vertex1 * 3 + 2];
		const edge2X = positions[vertex3 * 3] - positions[vertex1 * 3];
		const edge2Y = positions[vertex3 * 3 + 1] - positions[vertex1 * 3 + 1];
		const edge2Z = positions[vertex3 * 3 + 2] - positions[vertex1 * 3 + 2];
		const normalX = edge1Y * edge2Z - edge1Z * edge2Y;
		const normalY = edge1Z * edge2X - edge1X * edge2Z;
		const normalZ = edge1X * edge2Y - edge1Y * edge2X;
		const length = System.Math.sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ);
		const edgeLength1 = edge1X * edge1X + edge1Y * edge1Y + edge1Z * edge1Z;
		const edgeLength2 = edge2X * edge2X + edge2Y * edge2Y + edge2Z * edge2Z;
		if (!(length > 0.000000001 * (edgeLength1 + edgeLength2))) {
			continue;
		}
		triangleList.push(vertex1);
		triangleList.push(vertex2);
		triangleList.push(vertex3);
		normalList.push(normalX / length);
		normalList.push(normalY / length);
		normalList.push(normalZ / length);
	}
	const triangleCount = System.Math.floor(triangleList.length / 3);
	if (triangleCount === 0) {
		return null;
	}

	// 모서리를 (작은 점, 큰 점, 삼각형, 변) 차례로 줄 세워 이웃을 찾는다.
	const edgeOrderList = [];
	for (let edge = 0; edge < triangleCount * 3; ++edge) {
		edgeOrderList.push(edge);
	}
	const edgeLow = new System.Int32Array(triangleCount * 3);
	const edgeHigh = new System.Int32Array(triangleCount * 3);
	for (let triangle = 0; triangle < triangleCount; ++triangle) {
		for (let side = 0; side < 3; ++side) {
			const startVertex = triangleList[triangle * 3 + side];
			const endVertex = triangleList[triangle * 3 + (side + 1) % 3];
			edgeLow[triangle * 3 + side] = startVertex < endVertex ? startVertex : endVertex;
			edgeHigh[triangle * 3 + side] = startVertex < endVertex ? endVertex : startVertex;
		}
	}
	edgeOrderList.sort((first, second) => {
		if (edgeLow[first] !== edgeLow[second]) {
			return edgeLow[first] - edgeLow[second];
		}
		if (edgeHigh[first] !== edgeHigh[second]) {
			return edgeHigh[first] - edgeHigh[second];
		}
		return first - second;
	});
	const neighborEdge = new System.Int32Array(triangleCount * 3).fill(-1);
	let runStart = 0;
	while (runStart < edgeOrderList.length) {
		let runEnd = runStart + 1;
		while (runEnd < edgeOrderList.length && edgeLow[edgeOrderList[runEnd]] === edgeLow[edgeOrderList[runStart]] && edgeHigh[edgeOrderList[runEnd]] === edgeHigh[edgeOrderList[runStart]]) {
			runEnd += 1;
		}
		// 도는 방향이 서로 거꾸로인 첫 짝끼리 잇는다.
		for (let first = runStart; first < runEnd; ++first) {
			const firstEdge = edgeOrderList[first];
			if (neighborEdge[firstEdge] >= 0) {
				continue;
			}
			for (let second = first + 1; second < runEnd; ++second) {
				const secondEdge = edgeOrderList[second];
				if (neighborEdge[secondEdge] < 0 && triangleList[firstEdge] !== triangleList[secondEdge]) {
					neighborEdge[firstEdge] = secondEdge;
					neighborEdge[secondEdge] = firstEdge;
					break;
				}
			}
		}
		runStart = runEnd;
	}

	// 나무. (가운데로 나누기: 상자의 가장 긴 축에서 삼각형 중심 차례로 반씩)
	const triangleOrder = [];
	const centroids = new System.Float64Array(triangleCount * 3);
	for (let triangle = 0; triangle < triangleCount; ++triangle) {
		triangleOrder.push(triangle);
		for (let axis = 0; axis < 3; ++axis) {
			centroids[triangle * 3 + axis] = (positions[triangleList[triangle * 3] * 3 + axis] + positions[triangleList[triangle * 3 + 1] * 3 + axis] + positions[triangleList[triangle * 3 + 2] * 3 + axis]) / 3;
		}
	}
	const boundsList = [];
	const leftList = [];
	const rightList = [];
	const countList = [];
	const taskList = [0, triangleCount, -1];
	while (taskList.length > 0) {
		const parentLink = taskList.pop();
		const end = taskList.pop();
		const start = taskList.pop();
		const node = leftList.length;
		if (parentLink >= 0) {
			rightList[parentLink] = node;
		}
		const bounds = [System.Number.MAX_VALUE, System.Number.MAX_VALUE, System.Number.MAX_VALUE, -System.Number.MAX_VALUE, -System.Number.MAX_VALUE, -System.Number.MAX_VALUE];
		const centerBounds = [System.Number.MAX_VALUE, System.Number.MAX_VALUE, System.Number.MAX_VALUE, -System.Number.MAX_VALUE, -System.Number.MAX_VALUE, -System.Number.MAX_VALUE];
		for (let order = start; order < end; ++order) {
			const triangle = triangleOrder[order];
			for (let axis = 0; axis < 3; ++axis) {
				for (let corner = 0; corner < 3; ++corner) {
					const value = positions[triangleList[triangle * 3 + corner] * 3 + axis];
					bounds[axis] = System.Math.min(bounds[axis], value);
					bounds[axis + 3] = System.Math.max(bounds[axis + 3], value);
				}
				centerBounds[axis] = System.Math.min(centerBounds[axis], centroids[triangle * 3 + axis]);
				centerBounds[axis + 3] = System.Math.max(centerBounds[axis + 3], centroids[triangle * 3 + axis]);
			}
		}
		for (let index = 0; index < 6; ++index) {
			boundsList.push(bounds[index]);
		}
		leftList.push(start);
		rightList.push(-1);
		countList.push(end - start);
		if (end - start <= MESH_LEAF_TRIANGLES) {
			continue;
		}
		let splitAxis = 0;
		for (let axis = 1; axis < 3; ++axis) {
			if (centerBounds[axis + 3] - centerBounds[axis] > centerBounds[splitAxis + 3] - centerBounds[splitAxis]) {
				splitAxis = axis;
			}
		}
		const rangeList = triangleOrder.slice(start, end);
		rangeList.sort((first, second) => {
			const difference = centroids[first * 3 + splitAxis] - centroids[second * 3 + splitAxis];
			if (difference !== 0) {
				return difference < 0 ? -1 : 1;
			}
			return first - second;
		});
		for (let index = 0; index < rangeList.length; ++index) {
			triangleOrder[start + index] = rangeList[index];
		}
		// 왼쪽 자식은 바로 다음 번호, 오른쪽 자식은 뒤에 이어 준다.
		const middle = start + System.Math.floor((end - start) / 2);
		leftList[node] = node + 1;
		countList[node] = 0;
		taskList.push(middle);
		taskList.push(end);
		taskList.push(node);
		taskList.push(start);
		taskList.push(middle);
		taskList.push(-1);
	}

	// 나무 잎 차례로 옮겨 적는다.
	const data = new TriangleMeshData3D();
	data.isDoubleSided = isDoubleSided;
	data.triangleCount = triangleCount;
	data.vertices = System.Float64Array.from(positions);
	data.triangleVertices = new System.Int32Array(triangleCount * 3);
	data.normals = new System.Float64Array(triangleCount * 3);
	data.edgeKinds = new System.Uint8Array(triangleCount * 3);
	data.neighborNormals = new System.Float64Array(triangleCount * 9);
	for (let order = 0; order < triangleCount; ++order) {
		const triangle = triangleOrder[order];
		for (let side = 0; side < 3; ++side) {
			data.triangleVertices[order * 3 + side] = triangleList[triangle * 3 + side];
			data.normals[order * 3 + side] = normalList[triangle * 3 + side];
			const neighbor = neighborEdge[triangle * 3 + side];
			if (neighbor < 0) {
				data.edgeKinds[order * 3 + side] = TRIANGLE_EDGE_BOUNDARY;
				continue;
			}
			const neighborTriangle = System.Math.floor(neighbor / 3);
			const neighborCorner = triangleList[neighborTriangle * 3 + (neighbor % 3 + 2) % 3];
			const base = triangleList[triangle * 3 + side];
			for (let axis = 0; axis < 3; ++axis) {
				data.neighborNormals[order * 9 + side * 3 + axis] = normalList[neighborTriangle * 3 + axis];
			}
			data.edgeKinds[order * 3 + side] = classifyTriangleEdge(
				normalList[triangle * 3], normalList[triangle * 3 + 1], normalList[triangle * 3 + 2],
				normalList[neighborTriangle * 3], normalList[neighborTriangle * 3 + 1], normalList[neighborTriangle * 3 + 2],
				positions[neighborCorner * 3] - positions[base * 3], positions[neighborCorner * 3 + 1] - positions[base * 3 + 1], positions[neighborCorner * 3 + 2] - positions[base * 3 + 2]
			);
		}
	}
	data.nodeBounds = System.Float64Array.from(boundsList);
	data.nodeLeft = System.Int32Array.from(leftList);
	data.nodeRight = System.Int32Array.from(rightList);
	data.nodeCount = System.Int32Array.from(countList);
	return data;
}

//==============================================================================
// 두 삼각형이 만나는 모서리의 종류. (이웃의 맞은편 점이 면보다 아래고 꺾인 각이 뚜렷하면 볼록, 안에서 쓴다)
//==============================================================================
/**
 * @param { number } normalX
 * @param { number } normalY
 * @param { number } normalZ
 * @param { number } neighborX
 * @param { number } neighborY
 * @param { number } neighborZ
 * @param { number } offsetX 모서리에서 이웃의 맞은편 점까지.
 * @param { number } offsetY
 * @param { number } offsetZ
 * @returns { number }
 */
export function classifyTriangleEdge(normalX, normalY, normalZ, neighborX, neighborY, neighborZ, offsetX, offsetY, offsetZ) {
	const crossX = normalY * neighborZ - normalZ * neighborY;
	const crossY = normalZ * neighborX - normalX * neighborZ;
	const crossZ = normalX * neighborY - normalY * neighborX;
	const sineSquared = crossX * crossX + crossY * crossY + crossZ * crossZ;
	const alignment = normalX * neighborX + normalY * neighborY + normalZ * neighborZ;
	if (alignment > 0 && sineSquared < FLAT_EDGE_SINE * FLAT_EDGE_SINE) {
		return TRIANGLE_EDGE_FLAT;
	}
	const height = normalX * offsetX + normalY * offsetY + normalZ * offsetZ;
	return height < 0 ? TRIANGLE_EDGE_CONVEX : TRIANGLE_EDGE_FLAT;
}


//==============================================================================
// 높이판. (격자의 높이로 된 땅, 정적이거나 운동학인 몸에만 붙인다)
// - 몸 원점이 첫 점 자리고 칸은 +x 와 +z 로 이어진다. 높이 (column, row) 는 heights[row * columnCount + column] 이고 y 다. 위에서 온 것만 막는다.
// - 칸 하나는 (column, row) 와 (column + 1, row + 1) 을 잇는 대각선으로 나눈 삼각형 둘이다.
//==============================================================================
/**
 * @example <caption>가운데가 솟은 땅</caption>
 * import { HeightField3D } from "./vanilla.js";
 *
 * const heights = [0, 0, 0, 0, 1, 0, 0, 0, 0];
 * const heightField = HeightField3D.create(3, 3, heights, 2, 2);
 * console.log(heightField.getColumnCount(), heightField.getHeight(1, 1));
 */
export class HeightField3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { HeightFieldData3D } */ #data;

	//==============================================================================
	// 생성. (create 가 만든다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { HeightFieldData3D } data 높이판 자료.
	 */
	constructor(data) {
		super();
		this.#data = data;
	}

	//==============================================================================
	// 만들기. (정적)
	//==============================================================================
	/**
	 * @param { number } columnCount x 쪽 점 수. (2 이상)
	 * @param { number } rowCount z 쪽 점 수. (2 이상)
	 * @param { ArrayLike<number> } heights 높이. (columnCount x rowCount 개)
	 * @param { number } cellWidth x 쪽 점 사이 거리. (0 보다 커야 한다)
	 * @param { number } cellDepth z 쪽 점 사이 거리. (0 보다 커야 한다)
	 * @returns { HeightField3D | null } 새 높이판. (값이 맞지 않으면 null)
	 */
	static create(columnCount, rowCount, heights, cellWidth, cellDepth) {
		if (!System.Number.isInteger(columnCount) || !System.Number.isInteger(rowCount) || columnCount < 2 || rowCount < 2 || heights.length < columnCount * rowCount || !(cellWidth > 0) || !(cellDepth > 0) || !isUsableNumber((columnCount - 1) * cellWidth) || !isUsableNumber((rowCount - 1) * cellDepth)) {
			return null;
		}
		const data = new HeightFieldData3D();
		data.columnCount = columnCount;
		data.rowCount = rowCount;
		data.cellWidth = cellWidth;
		data.cellDepth = cellDepth;
		data.heights = System.Float64Array.from(heights);
		data.minimumHeight = data.heights[0];
		data.maximumHeight = data.heights[0];
		for (let index = 0; index < columnCount * rowCount; ++index) {
			if (!isUsableNumber(data.heights[index])) {
				return null;
			}
			data.minimumHeight = System.Math.min(data.minimumHeight, data.heights[index]);
			data.maximumHeight = System.Math.max(data.maximumHeight, data.heights[index]);
		}
		return new HeightField3D(data);
	}

	//==============================================================================
	// 지형 자료로 만들기. (정적, 충돌과 길 찾기가 그리는 땅과 같은 면을 쓴다)
	// - 높이 배열을 베끼지 않고 나눠 쓴다. 지형을 고친 뒤에는 다시 만들어 모양을 바꿔 붙인다. (높이의 범위와 자고 있는 몸은 저절로 바뀌지 않는다)
	// - 뚫린 칸(TerrainData.paintHoles)에는 부딪히지 않고 길 찾기의 면도 없다.
	// - 몸은 지형의 첫 점(Terrain3D.getPosition)에 둔다. 길 찾기는 NavigationMeshSource3D.addShape 에 같은 자리로 넣는다.
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지형 자료.
	 * @returns { HeightField3D } 새 높이판.
	 * @example <caption>지형을 충돌 모양으로</caption>
 * import { HeightField3D } from "./vanilla.js";
	 * import { TerrainData } from "./vanilla.js";
		 *
	 * const terrainData = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
	 * terrainData.raiseHeights({ x: 16, z: 16, radius: 8, strength: 3 });
	 * const heightField = HeightField3D.createFromTerrain(terrainData);
	 * console.log(heightField.getColumnCount(), heightField.getHeight(16, 16));
	 */
	static createFromTerrain(terrainData) {
		const data = new HeightFieldData3D();
		const heights = terrainData.getHeights();
		data.columnCount = terrainData.getResolution();
		data.rowCount = terrainData.getResolution();
		data.cellWidth = terrainData.getCellWidth();
		data.cellDepth = terrainData.getCellDepth();
		data.heights = heights;
		data.holes = terrainData.getHoles();
		data.minimumHeight = heights[0];
		data.maximumHeight = heights[0];
		for (const height of heights) {
			data.minimumHeight = System.Math.min(data.minimumHeight, height);
			data.maximumHeight = System.Math.max(data.maximumHeight, height);
		}
		return new HeightField3D(data);
	}

	//==============================================================================
	// 높이판 자료 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { HeightFieldData3D }
	 */
	getHeightFieldData() {
		return this.#data;
	}

	//==============================================================================
	// x 쪽 점 수 반환.
	//==============================================================================
	/**
	 * @returns { number } x 쪽 점 수.
	 */
	getColumnCount() {
		const data = this.getHeightFieldData();
		return data.columnCount;
	}

	//==============================================================================
	// z 쪽 점 수 반환.
	//==============================================================================
	/**
	 * @returns { number } z 쪽 점 수.
	 */
	getRowCount() {
		const data = this.getHeightFieldData();
		return data.rowCount;
	}

	//==============================================================================
	// 점의 높이 반환.
	//==============================================================================
	/**
	 * @param { number } column x 쪽 번호.
	 * @param { number } row z 쪽 번호.
	 * @returns { number } 높이. (밖이면 0)
	 */
	getHeight(column, row) {
		const data = this.getHeightFieldData();
		if (!(column >= 0 && column < data.columnCount && row >= 0 && row < data.rowCount)) {
			return 0;
		}
		return data.heights[row * data.columnCount + column];
	}

	//==============================================================================
	// 칸이 뚫렸는지. (createFromTerrain 으로 지은 것만 뚫릴 수 있다)
	//==============================================================================
	/**
	 * @param { number } column x 쪽 칸 번호. (0 ~ getColumnCount() - 2)
	 * @param { number } row z 쪽 칸 번호.
	 * @returns { boolean } 뚫렸으면 true. (밖이면 false)
	 */
	isHole(column, row) {
		const data = this.getHeightFieldData();
		const cellColumnCount = data.columnCount - 1;
		return column >= 0 && column < cellColumnCount && row >= 0 && row < data.rowCount - 1 && isHeightFieldHole(data, row * cellColumnCount + column);
	}
}

//==============================================================================
// 높이판 자료. (안에서 쓴다)
//==============================================================================
export class HeightFieldData3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.columnCount = 0;
		this.rowCount = 0;
		this.cellWidth = 1;
		this.cellDepth = 1;
		this.heights = new System.Float64Array(0);
		this.holes = null; // 칸마다 하나, 뚫렸으면 1. (뚫린 칸이 없으면 null)
		this.minimumHeight = 0;
		this.maximumHeight = 0;
	}
}

//==============================================================================
// 높이판의 칸이 뚫렸는지. (안에서 쓴다)
//==============================================================================
/**
 * @param { HeightFieldData3D } field
 * @param { number } cell 칸 번호. (줄 차례)
 * @returns { boolean }
 */
export function isHeightFieldHole(field, cell) {
	return field.holes !== null && field.holes[cell] !== 0;
}
