//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { NavigationMeshSettings3D } from "./navigationsettings3d.js";


//==============================================================================
// 구운 타일. (안에서 쓴다, 공개 API 아님)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 다각형의 꼭짓점은 xz 평면에서 반시계다. (변의 왼쪽이 안)
// - 이웃 값: 0 이상 같은 타일의 다각형, -1 벽, -2 이하는 -(방향 + 2) 로 그 방향의 타일과 이어진 변.
// - 러스트 vanilla-engine 의 experimental::navigation3d::navigationtile3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 구운 결과. (저장하는 자료 그대로)
//==============================================================================
export class NavigationTileData3D extends Object {
	//==============================================================================
	// 생성. (빈 타일)
	//==============================================================================
	/**
	 * @param { number } x
	 * @param { number } z
	 */
	constructor(x, z) {
		super();
		this.x = x;
		this.z = z;
		this.cornerX = []; // 꼭짓점의 칸 모서리. (타일 안)
		this.cornerZ = [];
		this.heights = []; // 꼭짓점의 높이. (f32 로 반올림한 값)
		this.polygonCount = 0;
		this.polygonStarts = [0];
		this.polygonVertices = [];
		this.polygonNeighbors = [];
		this.polygonAreas = [];
		this.detailVertexStarts = [0];
		this.detailVertices = []; // 더한 높이 점. (칸 단위 x, z, 월드 높이)
		this.detailTriangleStarts = [0];
		this.detailTriangles = []; // 다각형 꼭짓점 수보다 작으면 꼭짓점, 아니면 더한 높이 점.
		this.failureCount = 0; // 온전히 나누지 못한 구역 수. (시험용)
	}
}

//==============================================================================
// 메시에 놓인 타일.
//==============================================================================
export class NavigationTile3D extends Object {
	//==============================================================================
	// 생성. (월드 좌표를 셈해 둔다)
	//==============================================================================
	/**
	 * @param { NavigationTileData3D } data
	 * @param { NavigationMeshSettings3D } settings
	 * @param { number } slot
	 * @param { number } salt
	 */
	constructor(data, settings, slot, salt) {
		super();
		const cellSize = settings.cellSize;
		const originX = data.x * settings.tileSize;
		const originZ = data.z * settings.tileSize;
		this.data = data;
		this.slot = slot;
		this.salt = salt;
		this.referenceBase = (salt * 1048576 + slot) * 65536;
		this.vertices = new System.Float64Array(data.cornerX.length * 3);
		for (let vertex = 0; vertex < data.cornerX.length; ++vertex) {
			this.vertices[vertex * 3] = (originX + data.cornerX[vertex]) * cellSize;
			this.vertices[vertex * 3 + 1] = data.heights[vertex];
			this.vertices[vertex * 3 + 2] = (originZ + data.cornerZ[vertex]) * cellSize;
		}
		this.detailVertices = new System.Float64Array(data.detailVertices.length);
		for (let index = 0; index + 2 < data.detailVertices.length; index += 3) {
			this.detailVertices[index] = (originX + data.detailVertices[index]) * cellSize;
			this.detailVertices[index + 1] = data.detailVertices[index + 2];
			this.detailVertices[index + 2] = (originZ + data.detailVertices[index + 1]) * cellSize;
		}

		// 다각형마다의 상자. (높이 메시까지)
		this.bounds = new System.Float64Array(data.polygonCount * 6);
		for (let polygon = 0; polygon < data.polygonCount; ++polygon) {
			for (let axis = 0; axis < 3; ++axis) {
				let minimum = System.Number.MAX_VALUE;
				let maximum = -System.Number.MAX_VALUE;
				for (let index = data.polygonStarts[polygon]; index < data.polygonStarts[polygon + 1]; ++index) {
					const value = this.vertices[data.polygonVertices[index] * 3 + axis];
					minimum = System.Math.min(minimum, value);
					maximum = System.Math.max(maximum, value);
				}
				for (let index = data.detailVertexStarts[polygon]; index < data.detailVertexStarts[polygon + 1]; ++index) {
					const value = this.detailVertices[index * 3 + axis];
					minimum = System.Math.min(minimum, value);
					maximum = System.Math.max(maximum, value);
				}
				this.bounds[polygon * 6 + axis] = minimum;
				this.bounds[polygon * 6 + axis + 3] = maximum;
			}
		}

		// 타일 끝의 변. (방향마다 다각형, 변 번호)
		this.borderEdges = [[], [], [], []];
		for (let polygon = 0; polygon < data.polygonCount; ++polygon) {
			for (let index = data.polygonStarts[polygon]; index < data.polygonStarts[polygon + 1]; ++index) {
				if (data.polygonNeighbors[index] <= -2) {
					this.borderEdges[-2 - data.polygonNeighbors[index]].push(polygon, index);
				}
			}
		}

		// 이음. (다각형마다 이어진 목록, 변의 어느 토막이 어느 다각형으로 가는지)
		this.linkFirst = new System.Int32Array(data.polygonCount).fill(-1);
		this.linkNext = [];
		this.linkTarget = [];
		this.linkEdge = [];
		this.linkLow = [];
		this.linkHigh = [];
	}

	//==============================================================================
	// 다각형 번호. (메시 전체에서 하나)
	//==============================================================================
	/**
	 * @param { number } polygon
	 * @returns { number }
	 */
	getReference(polygon) {
		return this.referenceBase + polygon;
	}

	//==============================================================================
	// 변의 두 끝 꼭짓점. (변 번호는 polygonVertices 의 자리)
	//==============================================================================
	/**
	 * @param { number } polygon
	 * @param { number } edge
	 * @returns { number } 다음 꼭짓점의 자리.
	 */
	getNextIndex(polygon, edge) {
		return edge + 1 < this.data.polygonStarts[polygon + 1] ? edge + 1 : this.data.polygonStarts[polygon];
	}

	//==============================================================================
	// 이음의 문턱 쓰기. (오른쪽 끝 x y z, 왼쪽 끝 x y z)
	//==============================================================================
	/**
	 * @param { number } polygon
	 * @param { number } link
	 * @param { Float64Array | number[] } target
	 * @param { number } offset
	 */
	writePortal(polygon, link, target, offset) {
		const edge = this.linkEdge[link];
		const from = this.data.polygonVertices[edge] * 3;
		const to = this.data.polygonVertices[this.getNextIndex(polygon, edge)] * 3;
		const low = this.linkLow[link];
		const high = this.linkHigh[link];
		for (let axis = 0; axis < 3; ++axis) {
			const start = this.vertices[from + axis];
			const end = this.vertices[to + axis];
			target[offset + axis] = low <= 0 ? start : start + (end - start) * low;
			target[offset + 3 + axis] = high >= 1 ? end : start + (end - start) * high;
		}
	}

	//==============================================================================
	// 위에서 보아 점이 다각형 안에 있는지. (tolerance 만큼 밖도 안으로 친다)
	//==============================================================================
	/**
	 * @param { number } polygon
	 * @param { number } x
	 * @param { number } z
	 * @param { number } tolerance
	 * @returns { boolean }
	 */
	containsPoint(polygon, x, z, tolerance) {
		for (let edge = this.data.polygonStarts[polygon]; edge < this.data.polygonStarts[polygon + 1]; ++edge) {
			const from = this.data.polygonVertices[edge] * 3;
			const to = this.data.polygonVertices[this.getNextIndex(polygon, edge)] * 3;
			const edgeX = this.vertices[to] - this.vertices[from];
			const edgeZ = this.vertices[to + 2] - this.vertices[from + 2];
			const cross = edgeX * (z - this.vertices[from + 2]) - edgeZ * (x - this.vertices[from]);
			if (cross < 0 && cross * cross > tolerance * tolerance * (edgeX * edgeX + edgeZ * edgeZ)) {
				return false;
			}
		}
		return true;
	}

	//==============================================================================
	// 위에서 보아 다각형 둘레에서 점과 가장 가까운 자리. (x, z 를 쓴다)
	//==============================================================================
	/**
	 * @param { number } polygon
	 * @param { number } x
	 * @param { number } z
	 * @param { Float64Array } target 두 값.
	 * @returns { number } 거리의 제곱.
	 */
	findBoundaryPoint(polygon, x, z, target) {
		let best = System.Number.MAX_VALUE;
		for (let edge = this.data.polygonStarts[polygon]; edge < this.data.polygonStarts[polygon + 1]; ++edge) {
			const from = this.data.polygonVertices[edge] * 3;
			const to = this.data.polygonVertices[this.getNextIndex(polygon, edge)] * 3;
			const amount = computeSegmentAmount(x, z, this.vertices[from], this.vertices[from + 2], this.vertices[to], this.vertices[to + 2]);
			const pointX = amount >= 1 ? this.vertices[to] : this.vertices[from] + (this.vertices[to] - this.vertices[from]) * amount;
			const pointZ = amount >= 1 ? this.vertices[to + 2] : this.vertices[from + 2] + (this.vertices[to + 2] - this.vertices[from + 2]) * amount;
			const distance = (pointX - x) * (pointX - x) + (pointZ - z) * (pointZ - z);
			if (distance < best) {
				best = distance;
				target[0] = pointX;
				target[1] = pointZ;
			}
		}
		return best;
	}

	//==============================================================================
	// 다각형 위의 높이. (높이 메시에서, 밖이면 가장 가까운 삼각형의 값)
	//==============================================================================
	/**
	 * @param { number } polygon
	 * @param { number } x
	 * @param { number } z
	 * @returns { number }
	 */
	getHeight(polygon, x, z) {
		const data = this.data;
		let bestInside = -System.Number.MAX_VALUE;
		let bestHeight = 0;
		for (let triangle = data.detailTriangleStarts[polygon]; triangle < data.detailTriangleStarts[polygon + 1]; ++triangle) {
			const a = this.getDetailPoint(polygon, data.detailTriangles[triangle * 3]);
			const b = this.getDetailPoint(polygon, data.detailTriangles[triangle * 3 + 1]);
			const c = this.getDetailPoint(polygon, data.detailTriangles[triangle * 3 + 2]);
			const first = a >= 0 ? this.vertices : this.detailVertices;
			const second = b >= 0 ? this.vertices : this.detailVertices;
			const third = c >= 0 ? this.vertices : this.detailVertices;
			const firstIndex = a >= 0 ? a : -1 - a;
			const secondIndex = b >= 0 ? b : -1 - b;
			const thirdIndex = c >= 0 ? c : -1 - c;
			const originX = first[firstIndex];
			const originZ = first[firstIndex + 2];
			const edge1X = second[secondIndex] - originX;
			const edge1Z = second[secondIndex + 2] - originZ;
			const edge2X = third[thirdIndex] - originX;
			const edge2Z = third[thirdIndex + 2] - originZ;
			const total = edge1X * edge2Z - edge1Z * edge2X;
			if (total <= 0) {
				continue;
			}
			let weight2 = ((x - originX) * edge2Z - (z - originZ) * edge2X) / total;
			let weight3 = (edge1X * (z - originZ) - edge1Z * (x - originX)) / total;
			let weight1 = 1 - weight2 - weight3;
			const inside = System.Math.min(weight1, System.Math.min(weight2, weight3));
			if (inside <= bestInside) {
				continue;
			}
			bestInside = inside;
			if (inside < 0) {
				weight1 = System.Math.max(0, weight1);
				weight2 = System.Math.max(0, weight2);
				weight3 = System.Math.max(0, weight3);
				const sum = weight1 + weight2 + weight3;
				weight2 /= sum;
				weight3 /= sum;
			}
			const originY = first[firstIndex + 1];
			bestHeight = originY + (second[secondIndex + 1] - originY) * weight2 + (third[thirdIndex + 1] - originY) * weight3;
			if (inside >= 0) {
				break;
			}
		}
		return bestHeight;
	}

	//==============================================================================
	// 높이 메시의 점 자리. (꼭짓점이면 vertices 의 자리, 더한 점이면 -1 - detailVertices 의 자리)
	//==============================================================================
	/**
	 * @param { number } polygon
	 * @param { number } point
	 * @returns { number }
	 */
	getDetailPoint(polygon, point) {
		const data = this.data;
		const vertexCount = data.polygonStarts[polygon + 1] - data.polygonStarts[polygon];
		if (point < vertexCount) {
			return data.polygonVertices[data.polygonStarts[polygon] + point] * 3;
		}
		return -1 - (data.detailVertexStarts[polygon] + point - vertexCount) * 3;
	}

	//==============================================================================
	// 이음 비우기.
	//==============================================================================
	clearLinks() {
		this.linkFirst.fill(-1);
		this.linkNext = [];
		this.linkTarget = [];
		this.linkEdge = [];
		this.linkLow = [];
		this.linkHigh = [];
	}

	//==============================================================================
	// 이음 하나 더하기.
	//==============================================================================
	/**
	 * @param { number } polygon
	 * @param { number } previous 앞 이음. (없으면 -1)
	 * @param { number } target
	 * @param { number } edge
	 * @param { number } low
	 * @param { number } high
	 * @returns { number } 이음 번호.
	 */
	addLink(polygon, previous, target, edge, low, high) {
		const link = this.linkNext.length;
		this.linkNext.push(-1);
		this.linkTarget.push(target);
		this.linkEdge.push(edge);
		this.linkLow.push(low);
		this.linkHigh.push(high);
		if (previous < 0) {
			this.linkFirst[polygon] = link;
		}
		else {
			this.linkNext[previous] = link;
		}
		return link;
	}
}

//==============================================================================
// 위에서 보아 선분에서 점과 가장 가까운 자리의 비. (0 부터 1)
//==============================================================================
/**
 * @param { number } x
 * @param { number } z
 * @param { number } startX
 * @param { number } startZ
 * @param { number } endX
 * @param { number } endZ
 * @returns { number }
 */
export function computeSegmentAmount(x, z, startX, startZ, endX, endZ) {
	const directionX = endX - startX;
	const directionZ = endZ - startZ;
	const lengthSquared = directionX * directionX + directionZ * directionZ;
	if (lengthSquared <= 0) {
		return 0;
	}
	const amount = ((x - startX) * directionX + (z - startZ) * directionZ) / lengthSquared;
	if (amount <= 0) {
		return 0;
	}
	return amount >= 1 ? 1 : amount;
}
