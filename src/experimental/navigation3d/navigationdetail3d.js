//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { NavigationTileWork3D } from "./navigationtilebuilder3d.js";
import { NavigationContourSet3D } from "./navigationcontour3d.js";
import { NavigationHeightBoard3D, computeInCircle, flipEdge } from "./navigationpolygon3d.js";
import { NavigationTileData3D } from "./navigationtile3d.js";


//==============================================================================
// 다각형의 높이 메시. (안에서 쓴다, 공개 API 아님)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 다각형의 변과 안쪽을 일정한 간격으로 재어, 지금 면과 실제 높이가 한도보다 다른 점을 가장 큰 것부터 넣고 델로네로 다시 뒤집는다.
//   변의 점은 두 다각형이 같은 방향에서 재므로 이웃한 두 면의 변이 같다.
// - 러스트 vanilla-engine 의 experimental::navigation3d::navigationdetail3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 이보다 납작한 삼각형은 만들지 않는다. (넓이의 두 배, 칸 단위)
const FLAT_AREA = 0.000001;
// 외접원 견주기의 봐주는 폭. (실수 좌표라 둔다)
const CIRCLE_TOLERANCE = 0.0000001;
// 다각형 하나에 더하는 점의 한도.
const MAXIMUM_DETAIL_POINTS = 256;


//==============================================================================
// 다각형 하나의 삼각형 그물.
//==============================================================================
class NavigationDetailMesh3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.x = [];
		this.z = [];
		this.height = [];
		this.triangles = [];
		this.neighbors = [];
		this.stack = [];
	}

	//==============================================================================
	// 점 더하기.
	//==============================================================================
	/**
	 * @param { number } x
	 * @param { number } z
	 * @param { number } height
	 * @returns { number }
	 */
	addPoint(x, z, height) {
		this.x.push(x);
		this.z.push(z);
		this.height.push(height);
		return this.x.length - 1;
	}

	//==============================================================================
	// 세 점의 넓이의 두 배. (반시계면 양수)
	//==============================================================================
	/**
	 * @param { number } first
	 * @param { number } second
	 * @param { number } third
	 * @returns { number }
	 */
	area(first, second, third) {
		return (this.x[second] - this.x[first]) * (this.z[third] - this.z[first]) - (this.z[second] - this.z[first]) * (this.x[third] - this.x[first]);
	}

	//==============================================================================
	// 두 변을 이웃으로 잇기. (음수면 바깥)
	//==============================================================================
	/**
	 * @param { number } edge
	 * @param { number } other
	 */
	link(edge, other) {
		this.neighbors[edge] = other;
		if (other >= 0) {
			this.neighbors[other] = edge;
		}
	}

	//==============================================================================
	// 새 삼각형. (이웃은 부르는 쪽이 잇는다)
	//==============================================================================
	/**
	 * @param { number } a
	 * @param { number } b
	 * @param { number } c
	 * @returns { number } 첫 변의 번호.
	 */
	addTriangle(a, b, c) {
		const base = this.triangles.length;
		this.triangles.push(a, b, c);
		this.neighbors.push(-1, -1, -1);
		return base;
	}

	//==============================================================================
	// 변 위의 점으로 변을 나누기. (이웃이 있으면 두 삼각형 다)
	//==============================================================================
	/**
	 * @param { number } edge
	 * @param { number } point
	 */
	splitEdge(edge, point) {
		const other = this.neighbors[edge];
		const first = edge - edge % 3;
		const a = this.triangles[edge];
		const b = this.triangles[first + (edge + 1) % 3];
		const c = this.triangles[first + (edge + 2) % 3];
		const neighborBC = this.neighbors[first + (edge + 1) % 3];
		const neighborCA = this.neighbors[first + (edge + 2) % 3];
		const second = this.addTriangle(point, b, c);
		this.triangles[first] = a;
		this.triangles[first + 1] = point;
		this.triangles[first + 2] = c;
		this.neighbors[first] = -1;
		this.link(first + 1, second + 2);
		this.link(first + 2, neighborCA);
		this.link(second + 1, neighborBC);
		this.stack.push(first + 2, second + 1);
		if (other >= 0) {
			const third = other - other % 3;
			const d = this.triangles[third + (other + 2) % 3];
			const neighborAD = this.neighbors[third + (other + 1) % 3];
			const neighborDB = this.neighbors[third + (other + 2) % 3];
			const fourth = this.addTriangle(point, a, d);
			this.triangles[third] = b;
			this.triangles[third + 1] = point;
			this.triangles[third + 2] = d;
			this.link(third + 1, fourth + 2);
			this.link(third + 2, neighborDB);
			this.link(fourth + 1, neighborAD);
			this.link(first, fourth);
			this.link(second, third);
			this.stack.push(third + 2, fourth + 1);
		}
		this.legalize();
	}

	//==============================================================================
	// 삼각형 안의 점으로 셋으로 나누기.
	//==============================================================================
	/**
	 * @param { number } triangle
	 * @param { number } point
	 */
	splitTriangle(triangle, point) {
		const first = triangle * 3;
		const a = this.triangles[first];
		const b = this.triangles[first + 1];
		const c = this.triangles[first + 2];
		const neighborBC = this.neighbors[first + 1];
		const neighborCA = this.neighbors[first + 2];
		const second = this.addTriangle(b, c, point);
		const third = this.addTriangle(c, a, point);
		this.triangles[first + 2] = point;
		this.link(second, neighborBC);
		this.link(third, neighborCA);
		this.link(first + 1, second + 2);
		this.link(second + 1, third + 2);
		this.link(third + 1, first + 2);
		this.stack.push(first, second, third);
		this.legalize();
	}

	//==============================================================================
	// 쌓인 변을 델로네가 되게 뒤집기.
	//==============================================================================
	legalize() {
		let budget = 64 + this.triangles.length * 4;
		while (this.stack.length > 0 && budget > 0) {
			budget -= 1;
			const edge = this.stack.pop();
			const other = this.neighbors[edge];
			if (other < 0) {
				continue;
			}
			const first = edge - edge % 3;
			const second = other - other % 3;
			const a = this.triangles[edge];
			const b = this.triangles[first + (edge + 1) % 3];
			const c = this.triangles[first + (edge + 2) % 3];
			const d = this.triangles[second + (other + 2) % 3];
			if (computeInCircle(this.x, this.z, a, b, c, d) > CIRCLE_TOLERANCE && this.area(c, a, d) > FLAT_AREA && this.area(d, b, c) > FLAT_AREA) {
				flipEdge(this.triangles, this.neighbors, edge, this.stack);
			}
		}
		this.stack = [];
	}
}

//==============================================================================
// 변의 높이 점 넣기.
//==============================================================================
/**
 * @param { NavigationDetailMesh3D } mesh
 * @param { NavigationHeightBoard3D } heightBoard
 * @param { number } start
 * @param { number } end
 * @param { number } sampleStep 점의 간격. (칸)
 * @param { number } maximumError
 */
function sampleEdge(mesh, heightBoard, start, end, sampleStep, maximumError) {
	// 두 다각형이 같은 점을 재도록 앞선 끝에서 잰다.
	const isSwapped = mesh.x[start] > mesh.x[end] || (mesh.x[start] === mesh.x[end] && mesh.z[start] > mesh.z[end]);
	const from = isSwapped ? end : start;
	const to = isSwapped ? start : end;
	const offsetX = mesh.x[to] - mesh.x[from];
	const offsetZ = mesh.z[to] - mesh.z[from];
	const count = System.Math.ceil(System.Math.sqrt(offsetX * offsetX + offsetZ * offsetZ) / sampleStep);
	if (count < 2) {
		return;
	}
	const heightList = [mesh.height[from]];
	const isChosen = [0];
	for (let index = 1; index < count; ++index) {
		heightList.push(heightBoard.sample(mesh.x[from] + offsetX * (index / count), mesh.z[from] + offsetZ * (index / count)));
		isChosen.push(0);
	}
	heightList.push(mesh.height[to]);
	isChosen.push(0);
	const stack = [0, count];
	let chosenCount = 0;
	while (stack.length > 0) {
		const last = stack.pop();
		const first = stack.pop();
		let farthest = -1;
		let farthestError = maximumError;
		for (let index = first + 1; index < last; ++index) {
			const expected = heightList[first] + (heightList[last] - heightList[first]) * ((index - first) / (last - first));
			const error = System.Math.abs(heightList[index] - expected);
			if (error > farthestError) {
				farthest = index;
				farthestError = error;
			}
		}
		if (farthest >= 0) {
			isChosen[farthest] = 1;
			chosenCount += 1;
			stack.push(farthest, last, first, farthest);
		}
	}
	if (chosenCount === 0) {
		return;
	}
	let previous = start;
	for (let step = 1; step < count; ++step) {
		const index = isSwapped ? count - step : step;
		if (isChosen[index] === 0) {
			continue;
		}
		let edge = -1;
		for (let candidate = 0; candidate < mesh.triangles.length; ++candidate) {
			if (mesh.neighbors[candidate] < 0 && mesh.triangles[candidate] === previous && mesh.triangles[candidate - candidate % 3 + (candidate + 1) % 3] === end) {
				edge = candidate;
				break;
			}
		}
		if (edge < 0) {
			return;
		}
		const point = mesh.addPoint(mesh.x[from] + offsetX * (index / count), mesh.z[from] + offsetZ * (index / count), heightList[index]);
		mesh.splitEdge(edge, point);
		previous = point;
	}
}

//==============================================================================
// 안쪽의 높이 점 넣기. (차이가 가장 큰 것부터)
//==============================================================================
/**
 * @param { NavigationDetailMesh3D } mesh
 * @param { NavigationHeightBoard3D } heightBoard
 * @param { number } vertexCount 다각형의 꼭짓점 수.
 * @param { number } sampleStep
 * @param { number } maximumError
 */
function sampleInside(mesh, heightBoard, vertexCount, sampleStep, maximumError) {
	let minimumX = mesh.x[0];
	let maximumX = mesh.x[0];
	let minimumZ = mesh.z[0];
	let maximumZ = mesh.z[0];
	for (let index = 1; index < vertexCount; ++index) {
		minimumX = System.Math.min(minimumX, mesh.x[index]);
		maximumX = System.Math.max(maximumX, mesh.x[index]);
		minimumZ = System.Math.min(minimumZ, mesh.z[index]);
		maximumZ = System.Math.max(maximumZ, mesh.z[index]);
	}
	const sampleX = [];
	const sampleZ = [];
	const sampleHeight = [];
	for (let row = System.Math.ceil(minimumZ / sampleStep); row * sampleStep < maximumZ; ++row) {
		for (let column = System.Math.ceil(minimumX / sampleStep); column * sampleStep < maximumX; ++column) {
			const x = column * sampleStep;
			const z = row * sampleStep;
			let isInside = true;
			for (let index = 0; index < vertexCount && isInside; ++index) {
				const next = (index + 1) % vertexCount;
				const edgeX = mesh.x[next] - mesh.x[index];
				const edgeZ = mesh.z[next] - mesh.z[index];
				const cross = edgeX * (z - mesh.z[index]) - edgeZ * (x - mesh.x[index]);
				isInside = cross > 0.5 * sampleStep * System.Math.sqrt(edgeX * edgeX + edgeZ * edgeZ);
			}
			if (!isInside) {
				continue;
			}
			const height = heightBoard.sample(x, z);
			if (!System.Number.isNaN(height)) {
				sampleX.push(x);
				sampleZ.push(z);
				sampleHeight.push(height);
			}
		}
	}
	const isUsed = new System.Uint8Array(sampleX.length);
	while (mesh.x.length < MAXIMUM_DETAIL_POINTS) {
		let best = -1;
		let bestError = maximumError;
		let bestTriangle = -1;
		for (let sample = 0; sample < sampleX.length; ++sample) {
			if (isUsed[sample] !== 0) {
				continue;
			}
			const triangle = findDetailTriangle(mesh, sampleX[sample], sampleZ[sample]);
			if (triangle < 0) {
				continue;
			}
			const error = System.Math.abs(sampleHeight[sample] - interpolateHeight(mesh, triangle, sampleX[sample], sampleZ[sample]));
			if (error > bestError) {
				best = sample;
				bestError = error;
				bestTriangle = triangle;
			}
		}
		if (best < 0) {
			return;
		}
		isUsed[best] = 1;
		const point = mesh.addPoint(sampleX[best], sampleZ[best], sampleHeight[best]);
		let flatEdge = -1;
		for (let side = 0; side < 3; ++side) {
			const edge = bestTriangle * 3 + side;
			if (mesh.area(mesh.triangles[edge], mesh.triangles[bestTriangle * 3 + (side + 1) % 3], point) <= FLAT_AREA) {
				flatEdge = edge;
			}
		}
		if (flatEdge >= 0) {
			mesh.splitEdge(flatEdge, point);
		}
		else {
			mesh.splitTriangle(bestTriangle, point);
		}
	}
}

//==============================================================================
// 자리를 담은 삼각형. (없으면 -1)
//==============================================================================
/**
 * @param { NavigationDetailMesh3D } mesh
 * @param { number } x
 * @param { number } z
 * @returns { number }
 */
function findDetailTriangle(mesh, x, z) {
	for (let base = 0; base < mesh.triangles.length; base += 3) {
		let isInside = true;
		for (let side = 0; side < 3 && isInside; ++side) {
			const from = mesh.triangles[base + side];
			const to = mesh.triangles[base + (side + 1) % 3];
			isInside = (mesh.x[to] - mesh.x[from]) * (z - mesh.z[from]) - (mesh.z[to] - mesh.z[from]) * (x - mesh.x[from]) >= -FLAT_AREA;
		}
		if (isInside) {
			return base / 3;
		}
	}
	return -1;
}

//==============================================================================
// 삼각형 위의 높이.
//==============================================================================
/**
 * @param { NavigationDetailMesh3D } mesh
 * @param { number } triangle
 * @param { number } x
 * @param { number } z
 * @returns { number }
 */
function interpolateHeight(mesh, triangle, x, z) {
	const a = mesh.triangles[triangle * 3];
	const b = mesh.triangles[triangle * 3 + 1];
	const c = mesh.triangles[triangle * 3 + 2];
	const total = mesh.area(a, b, c);
	const weightB = ((x - mesh.x[a]) * (mesh.z[c] - mesh.z[a]) - (z - mesh.z[a]) * (mesh.x[c] - mesh.x[a])) / total;
	const weightC = ((mesh.x[b] - mesh.x[a]) * (z - mesh.z[a]) - (mesh.z[b] - mesh.z[a]) * (x - mesh.x[a])) / total;
	return mesh.height[a] + (mesh.height[b] - mesh.height[a]) * weightB + (mesh.height[c] - mesh.height[a]) * weightC;
}

//==============================================================================
// 다각형 하나의 높이 메시를 지어 타일 자료에 붙이기.
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { NavigationContourSet3D } contours
 * @param { NavigationHeightBoard3D } heightBoard
 * @param { number[] } vertices 다각형의 꼭짓점 번호.
 * @param { number[] } triangleList 다각형을 이루는 삼각형. (꼭짓점 번호 셋씩)
 * @param { NavigationTileData3D } tileData
 */
export function buildPolygonDetail(work, contours, heightBoard, vertices, triangleList, tileData) {
	const settings = work.settings;
	const mesh = new NavigationDetailMesh3D();
	const vertexCount = vertices.length;
	for (const vertex of vertices) {
		mesh.addPoint(contours.vertexX[vertex], contours.vertexZ[vertex], contours.vertexHeight[vertex]);
	}
	for (let base = 0; base < triangleList.length; base += 3) {
		mesh.addTriangle(vertices.indexOf(triangleList[base]), vertices.indexOf(triangleList[base + 1]), vertices.indexOf(triangleList[base + 2]));
	}
	if (settings.detailSampleDistance > 0) {
		for (let edge = 0; edge < mesh.triangles.length; ++edge) {
			const from = mesh.triangles[edge];
			const to = mesh.triangles[edge - edge % 3 + (edge + 1) % 3];
			for (let other = 0; other < edge; ++other) {
				if (mesh.triangles[other] === to && mesh.triangles[other - other % 3 + (other + 1) % 3] === from) {
					mesh.link(edge, other);
				}
			}
		}
		const sampleStep = System.Math.max(1, System.Math.floor(settings.detailSampleDistance / settings.cellSize + 0.5));
		for (let index = 0; index < vertexCount; ++index) {
			sampleEdge(mesh, heightBoard, index, (index + 1) % vertexCount, sampleStep, settings.detailMaximumError);
		}
		sampleInside(mesh, heightBoard, vertexCount, sampleStep, settings.detailMaximumError);
	}
	for (let point = vertexCount; point < mesh.x.length; ++point) {
		tileData.detailVertices.push(System.Math.fround(mesh.x[point]), System.Math.fround(mesh.z[point]), System.Math.fround(mesh.height[point]));
	}
	for (const point of mesh.triangles) {
		tileData.detailTriangles.push(point);
	}
	tileData.detailVertexStarts.push(tileData.detailVertices.length / 3);
	tileData.detailTriangleStarts.push(tileData.detailTriangles.length / 3);
}
