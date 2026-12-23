//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { PhysicsMath2D } from "../physics2d/physicsmath2d.js";
import { NavigationMeshSettings3D } from "./navigationsettings3d.js";
import { NavigationMeshSource3D, NavigationSourceEntry3D, SOURCE_CHUNK_TRIANGLES, SOURCE_CONVEX, SOURCE_VOLUME } from "./navigationmeshsource3d.js";
import { NavigationContourSet3D, buildContours } from "./navigationcontour3d.js";
import { buildTilePolygons } from "./navigationpolygon3d.js";
import { NavigationTileData3D } from "./navigationtile3d.js";


//==============================================================================
// 타일 하나 굽기. (안에서 쓴다, 공개 API 아님)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 복셀로 걸을 수 있는 면을 뽑아 다각형으로 되돌리는 큰 흐름은 Recast(Mikko Mononen)가 알린 방식이다. 코드를 옮기지 않고 이 엔진의 셈으로 짰다.
//   다른 점: 세로를 양자화하지 않고 높이 구간을 f64 로 둔다. 깎기는 유클리드 거리다. 구역은 물 채우기로 잘게 나누지 않고 겹치지 않는 덩이째로 쓴다.
// - 러스트 vanilla-engine 의 experimental::navigation3d::navigationtilebuilder3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 방향의 칸 차이. (0 -x, 1 +z, 2 +x, 3 -z)
export const DIRECTION_X = System.Int32Array.of(-1, 0, 1, 0);
export const DIRECTION_Z = System.Int32Array.of(0, 1, 0, -1);
// 한 번에 칸으로 자르는 삼각형 수.
const RASTER_TRIANGLES_PER_STEP = 2048;
// 칸 경계에 딱 맞춘 모양이 옆 칸에 걸치지 않게 봐주는 폭. (칸 수)
const CELL_SNAP = 0.000001;
// 구역을 겹치지 않게 나누는 씨 늘리기의 최대 되풀이.
const MAXIMUM_LAYER_PASS_COUNT = 64;
// 비어 있는 위와 아래.
const FAR_HEIGHT = System.Number.MAX_VALUE;
// 막힌 칸을 아직 못 찾은 거리.
const FAR_OFFSET = 16384;


//==============================================================================
// 굽는 동안의 자료.
//==============================================================================
export class NavigationTileWork3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { NavigationMeshSettings3D } settings
	 * @param { number } tileX
	 * @param { number } tileZ
	 */
	constructor(settings, tileX, tileZ) {
		super();
		this.settings = settings;
		this.tileX = tileX;
		this.tileZ = tileZ;
		this.size = settings.tileSize;
		this.border = settings.getBorderSize();
		this.width = this.size + 2 * this.border;
		this.originCellX = tileX * this.size - this.border;
		this.originCellZ = tileZ * this.size - this.border;
		this.slopeCosine = PhysicsMath2D.computeRotation(settings.slopeLimit).cosine;
		this.tolerance = 0.001 * settings.cellSize;
		this.climb = settings.stepHeight + this.tolerance;
		this.mergeGap = System.Math.max(settings.agentHeight * 0.5, this.climb);
		this.phase = 0;
		this.entryIndex = 0;
		this.chunkIndex = 0;
		this.sourceRevision = -1;
		this.isEmpty = true;
		this.contours = new NavigationContourSet3D();
		this.tileData = null;

		// 막힌 구간. (칸마다 아래에서 위로 이은 목록)
		const columnCount = this.width * this.width;
		this.columnHead = new System.Int32Array(columnCount).fill(-1);
		this.spanCount = 0;
		this.freeSpan = -1;
		this.spanCapacity = columnCount * 2;
		this.spanNext = new System.Int32Array(this.spanCapacity);
		this.spanArea = new System.Uint8Array(this.spanCapacity);
		this.spanBottom = new System.Float64Array(this.spanCapacity);
		this.spanTop = new System.Float64Array(this.spanCapacity);
		this.spanLow = new System.Float64Array(this.spanCapacity); // 걸을 수 있는 면의 가장 낮은 높이.
		this.spanHigh = new System.Float64Array(this.spanCapacity); // 걸을 수 있는 면의 가장 높은 높이.
		this.spanCoverage = new System.Float64Array(this.spanCapacity); // 걸을 수 있는 면이 칸을 덮은 비.

		// 속이 찬 모양 하나를 모으는 판.
		this.solidBottom = new System.Float64Array(columnCount);
		this.solidTop = new System.Float64Array(columnCount);
		this.solidLow = new System.Float64Array(columnCount);
		this.solidHigh = new System.Float64Array(columnCount);
		this.solidCoverage = new System.Float64Array(columnCount);
		this.solidStamp = new System.Int32Array(columnCount);
		this.solidStampValue = 0;
		this.solidColumnList = [];

		// 삼각형을 자르는 자리.
		this.clipTriangle = new System.Float64Array(48);
		this.clipRow = new System.Float64Array(48);
		this.clipRest = new System.Float64Array(48);
		this.clipCell = new System.Float64Array(48);
		this.clipCellRest = new System.Float64Array(48);
		this.clipCounts = new System.Int32Array(2);

		// 설 수 있는 자리.
		this.openCount = 0;
		this.openStart = new System.Int32Array(columnCount + 1);
		this.openColumn = new System.Int32Array(0);
		this.openLow = new System.Float64Array(0);
		this.openHigh = new System.Float64Array(0);
		this.openCeiling = new System.Float64Array(0);
		this.openArea = new System.Uint8Array(0);
		this.openLink = new System.Int32Array(0); // 이웃. (자리마다 넷, 없으면 -1)
		this.openRegion = new System.Int32Array(0); // 구역. (타일 안의 걸을 수 있는 자리만 1 부터)
		this.regionCount = 0;
		this.regionArea = [0];
		this.regionFirst = [-1];
	}

	//==============================================================================
	// 한 토막 굽기. (삼각형 자르기는 여러 번, 나머지는 단계마다 한 번)
	//==============================================================================
	/**
	 * @param { NavigationMeshSource3D } source
	 * @returns { boolean } 다 구웠으면 참. (tileData 가 결과, 빈 타일이면 null)
	 */
	step(source) {
		if (this.phase === 0) {
			this.sourceRevision = source.getRevision();
			if (!this.#rasterize(source.getEntries())) {
				return false;
			}
			if (this.isEmpty) {
				return true;
			}
			this.phase = 1;
			return false;
		}
		if (this.phase === 1) {
			buildOpenSpans(this);
			markAreaVolumes(this, source.getEntries());
			this.phase = 2;
			return false;
		}
		if (this.phase === 2) {
			erodeOpenSpans(this);
			buildRegions(this);
			this.phase = 3;
			return false;
		}
		if (this.phase === 3) {
			if (this.regionCount === 0) {
				return true;
			}
			buildContours(this, this.contours);
			this.phase = 4;
			return false;
		}
		const tileData = new NavigationTileData3D(this.tileX, this.tileZ);
		buildTilePolygons(this, this.contours, tileData);
		this.tileData = tileData.polygonCount > 0 ? tileData : null;
		return true;
	}

	//==============================================================================
	// 원본의 삼각형을 칸으로 자르기. (다 했으면 참)
	//==============================================================================
	/**
	 * @param { NavigationSourceEntry3D[] } entryList
	 * @returns { boolean }
	 */
	#rasterize(entryList) {
		const cellSize = this.settings.cellSize;
		const minimumX = this.originCellX * cellSize;
		const minimumZ = this.originCellZ * cellSize;
		const maximumX = (this.originCellX + this.width) * cellSize;
		const maximumZ = (this.originCellZ + this.width) * cellSize;
		let budget = RASTER_TRIANGLES_PER_STEP;
		while (this.entryIndex < entryList.length) {
			const entry = entryList[this.entryIndex];
			const bounds = entry.bounds;
			if (entry.kind === SOURCE_VOLUME || entry.indices.length === 0 || bounds.maxX < minimumX || bounds.minX > maximumX || bounds.maxZ < minimumZ || bounds.minZ > maximumZ) {
				this.entryIndex += 1;
				this.chunkIndex = 0;
				continue;
			}
			const isSolid = entry.kind === SOURCE_CONVEX;
			const triangleCount = System.Math.floor(entry.indices.length / 3);
			const chunkCount = System.Math.ceil(triangleCount / SOURCE_CHUNK_TRIANGLES);
			while (this.chunkIndex < chunkCount) {
				// 속이 찬 모양은 하나를 끊지 않고 끝낸다.
				if (budget <= 0 && !isSolid) {
					return false;
				}
				const chunk = this.chunkIndex;
				this.chunkIndex += 1;
				const chunkBounds = entry.chunkBounds;
				if (chunkBounds[chunk * 6 + 3] < minimumX || chunkBounds[chunk * 6] > maximumX || chunkBounds[chunk * 6 + 5] < minimumZ || chunkBounds[chunk * 6 + 2] > maximumZ) {
					continue;
				}
				const end = System.Math.min(triangleCount, (chunk + 1) * SOURCE_CHUNK_TRIANGLES);
				for (let triangle = chunk * SOURCE_CHUNK_TRIANGLES; triangle < end; ++triangle) {
					this.#rasterizeTriangle(entry, triangle, isSolid);
				}
				budget -= end - chunk * SOURCE_CHUNK_TRIANGLES;
			}
			if (isSolid) {
				this.#flushSolid(entry.area);
			}
			this.entryIndex += 1;
			this.chunkIndex = 0;
			if (budget <= 0 && this.entryIndex < entryList.length) {
				return false;
			}
		}
		return true;
	}

	//==============================================================================
	// 삼각형 하나를 칸으로 자르기.
	//==============================================================================
	/**
	 * @param { NavigationSourceEntry3D } entry
	 * @param { number } triangle
	 * @param { boolean } isSolid
	 */
	#rasterizeTriangle(entry, triangle, isSolid) {
		const cellSize = this.settings.cellSize;
		const positions = entry.positions;
		const first = entry.indices[triangle * 3] * 3;
		const second = entry.indices[triangle * 3 + 1] * 3;
		const third = entry.indices[triangle * 3 + 2] * 3;
		const clipTriangle = this.clipTriangle;
		for (let axis = 0; axis < 3; ++axis) {
			clipTriangle[axis] = positions[first + axis];
			clipTriangle[3 + axis] = positions[second + axis];
			clipTriangle[6 + axis] = positions[third + axis];
		}

		// 칸 범위.
		const minimumX = System.Math.min(clipTriangle[0], System.Math.min(clipTriangle[3], clipTriangle[6]));
		const maximumX = System.Math.max(clipTriangle[0], System.Math.max(clipTriangle[3], clipTriangle[6]));
		const minimumZ = System.Math.min(clipTriangle[2], System.Math.min(clipTriangle[5], clipTriangle[8]));
		const maximumZ = System.Math.max(clipTriangle[2], System.Math.max(clipTriangle[5], clipTriangle[8]));
		const firstRow = System.Math.floor(minimumZ / cellSize + CELL_SNAP) - this.originCellZ;
		const firstColumn = System.Math.floor(minimumX / cellSize + CELL_SNAP) - this.originCellX;
		let lastRow = System.Math.ceil(maximumZ / cellSize - CELL_SNAP) - 1 - this.originCellZ;
		let lastColumn = System.Math.ceil(maximumX / cellSize - CELL_SNAP) - 1 - this.originCellX;
		if (lastRow < firstRow || lastColumn < firstColumn) {
			// 칸 경계에 딱 맞춰 선 면. 속이 찬 모양은 윗면과 아랫면이 이미 덮으니 바깥 칸까지 막지 않는다.
			if (isSolid) {
				return;
			}
			lastRow = System.Math.max(firstRow, lastRow);
			lastColumn = System.Math.max(firstColumn, lastColumn);
		}
		if (lastRow < 0 || firstRow >= this.width || lastColumn < 0 || firstColumn >= this.width) {
			return;
		}
		this.isEmpty = false;

		// 걸을 수 있는 기울기인지.
		const edge1X = clipTriangle[3] - clipTriangle[0];
		const edge1Y = clipTriangle[4] - clipTriangle[1];
		const edge1Z = clipTriangle[5] - clipTriangle[2];
		const edge2X = clipTriangle[6] - clipTriangle[0];
		const edge2Y = clipTriangle[7] - clipTriangle[1];
		const edge2Z = clipTriangle[8] - clipTriangle[2];
		const normalX = edge1Y * edge2Z - edge1Z * edge2Y;
		const normalY = edge1Z * edge2X - edge1X * edge2Z;
		const normalZ = edge1X * edge2Y - edge1Y * edge2X;
		const normalLength = System.Math.sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ);
		const upward = entry.isDoubleSided && normalY < 0 ? -normalY : normalY;
		const isWalkable = entry.area !== 0 && upward > 0 && upward >= (this.slopeCosine - 0.000001) * normalLength;
		const area = isWalkable ? entry.area : 0;

		let polygon = clipTriangle;
		let polygonCount = 3;
		let rest = this.clipRest;
		const counts = this.clipCounts;
		if (firstRow < 0) {
			splitPolygon(polygon, polygonCount, 2, this.originCellZ * cellSize, this.clipRow, rest, counts);
			const swap = polygon;
			polygon = rest;
			rest = swap;
			polygonCount = counts[1];
		}
		const startRow = System.Math.max(0, firstRow);
		const endRow = System.Math.min(this.width - 1, lastRow);
		for (let row = startRow; row <= endRow && polygonCount >= 3; ++row) {
			let rowPolygon = polygon;
			let rowCount = polygonCount;
			if (row < lastRow) {
				splitPolygon(polygon, polygonCount, 2, (this.originCellZ + row + 1) * cellSize, this.clipRow, rest, counts);
				const swap = polygon;
				polygon = rest;
				rest = swap;
				polygonCount = counts[1];
				rowPolygon = this.clipRow;
				rowCount = counts[0];
			}
			if (rowCount >= 3) {
				this.#rasterizeRow(rowPolygon, rowCount, row, area, isSolid);
			}
		}
	}

	//==============================================================================
	// 한 줄로 자른 조각을 칸마다 자르기.
	//==============================================================================
	/**
	 * @param { Float64Array } rowPolygon
	 * @param { number } rowCount
	 * @param { number } row
	 * @param { number } area
	 * @param { boolean } isSolid
	 */
	#rasterizeRow(rowPolygon, rowCount, row, area, isSolid) {
		const cellSize = this.settings.cellSize;
		let minimumX = rowPolygon[0];
		let maximumX = rowPolygon[0];
		for (let index = 1; index < rowCount; ++index) {
			const value = rowPolygon[index * 3];
			if (value < minimumX) {
				minimumX = value;
			}
			if (value > maximumX) {
				maximumX = value;
			}
		}
		const firstColumn = System.Math.floor(minimumX / cellSize + CELL_SNAP) - this.originCellX;
		const lastColumn = System.Math.max(firstColumn, System.Math.ceil(maximumX / cellSize - CELL_SNAP) - 1 - this.originCellX);
		if (lastColumn < 0 || firstColumn >= this.width) {
			return;
		}
		const counts = this.clipCounts;
		let polygon = rowPolygon;
		let polygonCount = rowCount;
		let rest = this.clipCellRest;
		if (firstColumn < 0) {
			splitPolygon(polygon, polygonCount, 0, this.originCellX * cellSize, this.clipCell, rest, counts);
			const swap = polygon;
			polygon = rest;
			rest = swap;
			polygonCount = counts[1];
		}
		const startColumn = System.Math.max(0, firstColumn);
		const endColumn = System.Math.min(this.width - 1, lastColumn);
		for (let column = startColumn; column <= endColumn && polygonCount >= 3; ++column) {
			let cellPolygon = polygon;
			let cellCount = polygonCount;
			if (column < lastColumn) {
				splitPolygon(polygon, polygonCount, 0, (this.originCellX + column + 1) * cellSize, this.clipCell, rest, counts);
				const swap = polygon;
				polygon = rest;
				rest = swap;
				polygonCount = counts[1];
				cellPolygon = this.clipCell;
				cellCount = counts[0];
			}
			if (cellCount < 3) {
				continue;
			}
			let low = cellPolygon[1];
			let high = cellPolygon[1];
			for (let index = 1; index < cellCount; ++index) {
				const value = cellPolygon[index * 3 + 1];
				if (value < low) {
					low = value;
				}
				if (value > high) {
					high = value;
				}
			}
			let coverage = 0;
			if (area !== 0) {
				for (let index = 1; index + 1 < cellCount; ++index) {
					const ax = cellPolygon[index * 3] - cellPolygon[0];
					const az = cellPolygon[index * 3 + 2] - cellPolygon[2];
					const bx = cellPolygon[index * 3 + 3] - cellPolygon[0];
					const bz = cellPolygon[index * 3 + 5] - cellPolygon[2];
					coverage += ax * bz - az * bx;
				}
				coverage = System.Math.abs(coverage) * 0.5 / (cellSize * cellSize);
			}
			const cell = row * this.width + column;
			if (isSolid) {
				this.#addSolid(cell, low, high, area, coverage);
			}
			else {
				this.#addSpan(cell, low, high, low, high, area, coverage);
			}
		}
	}

	//==============================================================================
	// 속이 찬 모양의 조각을 판에 모으기.
	//==============================================================================
	/**
	 * @param { number } cell
	 * @param { number } low
	 * @param { number } high
	 * @param { number } area
	 * @param { number } coverage
	 */
	#addSolid(cell, low, high, area, coverage) {
		if (this.solidStamp[cell] !== this.solidStampValue + 1) {
			this.solidStamp[cell] = this.solidStampValue + 1;
			this.solidColumnList.push(cell);
			this.solidBottom[cell] = low;
			this.solidTop[cell] = high;
			this.solidLow[cell] = FAR_HEIGHT;
			this.solidHigh[cell] = -FAR_HEIGHT;
			this.solidCoverage[cell] = 0;
		}
		if (low < this.solidBottom[cell]) {
			this.solidBottom[cell] = low;
		}
		if (high > this.solidTop[cell]) {
			this.solidTop[cell] = high;
		}
		if (area !== 0) {
			if (low < this.solidLow[cell]) {
				this.solidLow[cell] = low;
			}
			if (high > this.solidHigh[cell]) {
				this.solidHigh[cell] = high;
			}
			this.solidCoverage[cell] += coverage;
		}
	}

	//==============================================================================
	// 모은 속이 찬 모양을 구간으로 넣기.
	//==============================================================================
	/**
	 * @param { number } area
	 */
	#flushSolid(area) {
		for (let index = 0; index < this.solidColumnList.length; ++index) {
			const cell = this.solidColumnList[index];
			const isWalkable = this.solidHigh[cell] >= this.solidLow[cell];
			this.#addSpan(cell, this.solidBottom[cell], this.solidTop[cell], this.solidLow[cell], this.solidHigh[cell], isWalkable ? area : 0, this.solidCoverage[cell]);
		}
		this.solidColumnList = [];
		this.solidStampValue += 1;
	}

	//==============================================================================
	// 구간 하나 넣기. (겹치거나 사이가 좁은 것은 합친다)
	//==============================================================================
	/**
	 * @param { number } cell
	 * @param { number } bottom
	 * @param { number } top
	 * @param { number } low
	 * @param { number } high
	 * @param { number } area
	 * @param { number } coverage
	 */
	#addSpan(cell, bottom, top, low, high, area, coverage) {
		const gap = this.mergeGap;
		const climb = this.climb;
		let previous = -1;
		let current = this.columnHead[cell];
		while (current >= 0) {
			if (this.spanBottom[current] > top + gap) {
				break;
			}
			const next = this.spanNext[current];
			if (this.spanTop[current] + gap < bottom) {
				previous = current;
				current = next;
				continue;
			}
			// 걸을 수 있는 면은 위의 것이 이기고, 턱보다 가까우면 한 면으로 묶는다.
			const currentArea = this.spanArea[current];
			if (currentArea !== 0) {
				const currentLow = this.spanLow[current];
				const currentHigh = this.spanHigh[current];
				if (area === 0 || currentHigh - high > climb) {
					low = currentLow;
					high = currentHigh;
					area = currentArea;
					coverage = this.spanCoverage[current];
				}
				else if (high - currentHigh <= climb) {
					if (currentHigh > high) {
						area = currentArea;
						high = currentHigh;
					}
					if (currentLow < low) {
						low = currentLow;
					}
					coverage += this.spanCoverage[current];
				}
			}
			if (this.spanBottom[current] < bottom) {
				bottom = this.spanBottom[current];
			}
			if (this.spanTop[current] > top) {
				top = this.spanTop[current];
			}
			if (previous < 0) {
				this.columnHead[cell] = next;
			}
			else {
				this.spanNext[previous] = next;
			}
			this.spanNext[current] = this.freeSpan;
			this.freeSpan = current;
			current = next;
		}
		let span = this.freeSpan;
		if (span >= 0) {
			this.freeSpan = this.spanNext[span];
		}
		else {
			if (this.spanCount === this.spanCapacity) {
				this.#growSpans();
			}
			span = this.spanCount;
			this.spanCount += 1;
		}
		this.spanBottom[span] = bottom;
		this.spanTop[span] = top;
		this.spanLow[span] = low;
		this.spanHigh[span] = high;
		this.spanArea[span] = area;
		this.spanCoverage[span] = coverage;
		this.spanNext[span] = current;
		if (previous < 0) {
			this.columnHead[cell] = span;
		}
		else {
			this.spanNext[previous] = span;
		}
	}

	//==============================================================================
	// 구간 자리 늘리기.
	//==============================================================================
	#growSpans() {
		this.spanCapacity *= 2;
		this.spanNext = growArray(this.spanNext, this.spanCapacity, System.Int32Array);
		this.spanArea = growArray(this.spanArea, this.spanCapacity, System.Uint8Array);
		this.spanBottom = growArray(this.spanBottom, this.spanCapacity, System.Float64Array);
		this.spanTop = growArray(this.spanTop, this.spanCapacity, System.Float64Array);
		this.spanLow = growArray(this.spanLow, this.spanCapacity, System.Float64Array);
		this.spanHigh = growArray(this.spanHigh, this.spanCapacity, System.Float64Array);
		this.spanCoverage = growArray(this.spanCoverage, this.spanCapacity, System.Float64Array);
	}
}

//==============================================================================
// 배열을 늘려 옮기기.
//==============================================================================
/**
 * @param { any } source
 * @param { number } capacity
 * @param { any } arrayType
 * @returns { any }
 */
function growArray(source, capacity, arrayType) {
	const target = new arrayType(capacity);
	target.set(source);
	return target;
}

//==============================================================================
// 볼록 조각을 축에 수직인 선에서 둘로 자르기. (선 위의 점은 두 쪽에 다 든다)
//==============================================================================
/**
 * @param { Float64Array } source
 * @param { number } count
 * @param { number } axis 0 이면 x, 2 면 z.
 * @param { number } position
 * @param { Float64Array } lower
 * @param { Float64Array } upper
 * @param { Int32Array } counts 두 쪽의 점 수. (아래, 위)
 */
function splitPolygon(source, count, axis, position, lower, upper, counts) {
	let lowerCount = 0;
	let upperCount = 0;
	let previous = (count - 1) * 3;
	let previousSide = position - source[previous + axis];
	for (let index = 0; index < count; ++index) {
		const current = index * 3;
		const side = position - source[current + axis];
		if ((previousSide > 0 && side < 0) || (previousSide < 0 && side > 0)) {
			const amount = previousSide / (previousSide - side);
			for (let component = 0; component < 3; ++component) {
				const value = component === axis ? position : source[previous + component] + (source[current + component] - source[previous + component]) * amount;
				lower[lowerCount * 3 + component] = value;
				upper[upperCount * 3 + component] = value;
			}
			lowerCount += 1;
			upperCount += 1;
		}
		if (side >= 0) {
			lower[lowerCount * 3] = source[current];
			lower[lowerCount * 3 + 1] = source[current + 1];
			lower[lowerCount * 3 + 2] = source[current + 2];
			lowerCount += 1;
		}
		if (side <= 0) {
			upper[upperCount * 3] = source[current];
			upper[upperCount * 3 + 1] = source[current + 1];
			upper[upperCount * 3 + 2] = source[current + 2];
			upperCount += 1;
		}
		previous = current;
		previousSide = side;
	}
	counts[0] = lowerCount;
	counts[1] = upperCount;
}

//==============================================================================
// 설 수 있는 자리를 뽑고 이웃을 잇고 낭떠러지에 걸친 칸을 막기.
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 */
function buildOpenSpans(work) {
	const width = work.width;
	const height = work.settings.agentHeight - work.tolerance;
	const climb = work.climb;

	// 뽑기. (위가 키만큼 비었고, 걸을 수 있는 면이 막힌 위끝에서 턱 안에 있는 것)
	let openCount = 0;
	for (let cell = 0; cell < width * width; ++cell) {
		work.openStart[cell] = openCount;
		for (let span = work.columnHead[cell]; span >= 0; span = work.spanNext[span]) {
			if (isStandable(work, span, height, climb)) {
				openCount += 1;
			}
		}
	}
	work.openStart[width * width] = openCount;
	work.openCount = openCount;
	work.openColumn = new System.Int32Array(openCount);
	work.openLow = new System.Float64Array(openCount);
	work.openHigh = new System.Float64Array(openCount);
	work.openCeiling = new System.Float64Array(openCount);
	work.openArea = new System.Uint8Array(openCount);
	work.openLink = new System.Int32Array(openCount * 4).fill(-1);
	work.openRegion = new System.Int32Array(openCount);
	const isPartial = new System.Uint8Array(openCount);
	let open = 0;
	for (let cell = 0; cell < width * width; ++cell) {
		for (let span = work.columnHead[cell]; span >= 0; span = work.spanNext[span]) {
			if (!isStandable(work, span, height, climb)) {
				continue;
			}
			const next = work.spanNext[span];
			work.openColumn[open] = cell;
			work.openLow[open] = work.spanLow[span];
			work.openHigh[open] = work.spanHigh[span];
			work.openCeiling[open] = next < 0 ? FAR_HEIGHT : work.spanBottom[next];
			work.openArea[open] = work.spanArea[span];
			isPartial[open] = work.spanCoverage[span] < 1 - 0.0001 ? 1 : 0;
			open += 1;
		}
	}

	// 이웃 잇기. (+z 와 +x 만 보고 두 쪽에 함께 적는다)
	for (let row = 0; row < width; ++row) {
		for (let column = 0; column < width; ++column) {
			const cell = row * width + column;
			for (let index = work.openStart[cell]; index < work.openStart[cell + 1]; ++index) {
				for (let direction = 1; direction <= 2; ++direction) {
					const neighborColumn = column + DIRECTION_X[direction];
					const neighborRow = row + DIRECTION_Z[direction];
					if (neighborColumn >= width || neighborRow >= width) {
						continue;
					}
					const neighborCell = neighborRow * width + neighborColumn;
					for (let neighbor = work.openStart[neighborCell]; neighbor < work.openStart[neighborCell + 1]; ++neighbor) {
						if (work.openLink[neighbor * 4 + ((direction + 2) & 3)] >= 0) {
							continue;
						}
						const riseGap = work.openLow[neighbor] - work.openHigh[index];
						const dropGap = work.openLow[index] - work.openHigh[neighbor];
						if (riseGap > climb || dropGap > climb) {
							continue;
						}
						const ceiling = System.Math.min(work.openCeiling[index], work.openCeiling[neighbor]);
						const floor = System.Math.max(work.openHigh[index], work.openHigh[neighbor]);
						if (ceiling - floor < height) {
							continue;
						}
						work.openLink[index * 4 + direction] = neighbor;
						work.openLink[neighbor * 4 + ((direction + 2) & 3)] = index;
						break;
					}
				}
			}
		}
	}

	// 낭떠러지. (칸을 덜 덮은 면은 모서리가 칸 안에 있으니 뺀다)
	for (let row = 0; row < width; ++row) {
		for (let column = 0; column < width; ++column) {
			const cell = row * width + column;
			for (let index = work.openStart[cell]; index < work.openStart[cell + 1]; ++index) {
				if (isPartial[index] === 0) {
					continue;
				}
				for (let direction = 0; direction < 4; ++direction) {
					const neighborColumn = column + DIRECTION_X[direction];
					const neighborRow = row + DIRECTION_Z[direction];
					if (work.openLink[index * 4 + direction] >= 0 || neighborColumn < 0 || neighborRow < 0 || neighborColumn >= width || neighborRow >= width) {
						continue;
					}
					if (isDrop(work, index, neighborRow * width + neighborColumn, height, climb)) {
						work.openArea[index] = 0;
						break;
					}
				}
			}
		}
	}
}

//==============================================================================
// 구간 위에 설 수 있는지.
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { number } span
 * @param { number } height
 * @param { number } climb
 * @returns { boolean }
 */
function isStandable(work, span, height, climb) {
	if (work.spanArea[span] === 0 || work.spanTop[span] - work.spanHigh[span] > climb) {
		return false;
	}
	const next = work.spanNext[span];
	return next < 0 || work.spanBottom[next] - work.spanHigh[span] >= height;
}

//==============================================================================
// 옆 칸으로 몸이 나갈 수 있는데 바닥이 턱보다 낮은지. (낭떠러지)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { number } index
 * @param { number } neighborCell
 * @param { number } height
 * @param { number } climb
 * @returns { boolean }
 */
function isDrop(work, index, neighborCell, height, climb) {
	let floor = -FAR_HEIGHT;
	let span = work.columnHead[neighborCell];
	for (;;) {
		const ceiling = span < 0 ? FAR_HEIGHT : work.spanBottom[span];
		const top = System.Math.min(ceiling, work.openCeiling[index]);
		const bottom = System.Math.max(floor, work.openHigh[index]);
		if (top - bottom >= height && work.openLow[index] - floor > climb) {
			return true;
		}
		if (span < 0) {
			return false;
		}
		floor = work.spanTop[span];
		span = work.spanNext[span];
	}
}

//==============================================================================
// 구역 상자 칠하기. (칸 가운데의 면이 상자 안에 들면 값을 바꾼다)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { NavigationSourceEntry3D[] } entryList
 */
function markAreaVolumes(work, entryList) {
	const cellSize = work.settings.cellSize;
	const width = work.width;
	for (const entry of entryList) {
		if (entry.kind !== SOURCE_VOLUME) {
			continue;
		}
		const bounds = entry.bounds;
		const firstColumn = System.Math.max(0, System.Math.floor(bounds.minX / cellSize) - work.originCellX - 1);
		const lastColumn = System.Math.min(width - 1, System.Math.floor(bounds.maxX / cellSize) - work.originCellX + 1);
		const firstRow = System.Math.max(0, System.Math.floor(bounds.minZ / cellSize) - work.originCellZ - 1);
		const lastRow = System.Math.min(width - 1, System.Math.floor(bounds.maxZ / cellSize) - work.originCellZ + 1);
		for (let row = firstRow; row <= lastRow; ++row) {
			for (let column = firstColumn; column <= lastColumn; ++column) {
				const cell = row * width + column;
				const offsetX = (work.originCellX + column + 0.5) * cellSize - entry.boxCenter[0];
				const offsetZ = (work.originCellZ + row + 0.5) * cellSize - entry.boxCenter[2];
				for (let index = work.openStart[cell]; index < work.openStart[cell + 1]; ++index) {
					const offsetY = work.openHigh[index] - entry.boxCenter[1];
					let isInside = work.openArea[index] !== 0;
					for (let axis = 0; axis < 3 && isInside; ++axis) {
						const local = entry.boxMatrix[axis] * offsetX + entry.boxMatrix[3 + axis] * offsetY + entry.boxMatrix[6 + axis] * offsetZ;
						isInside = System.Math.abs(local) <= entry.halfExtents[axis] + work.tolerance;
					}
					if (isInside) {
						work.openArea[index] = entry.area;
					}
				}
			}
		}
	}
}

//==============================================================================
// 막힌 칸에서 반지름보다 가까운 자리 깎기.
// - 자리마다 가장 가까운 막힌 칸까지의 칸 차이를 이웃에서 이어받는다. (앞으로 한 번, 뒤로 한 번)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 */
function erodeOpenSpans(work) {
	const radius = work.settings.agentRadius;
	if (radius <= 0) {
		return;
	}
	const width = work.width;
	const openCount = work.openCount;
	const openLink = work.openLink;
	const offsetX = new System.Int32Array(openCount).fill(FAR_OFFSET);
	const offsetZ = new System.Int32Array(openCount).fill(FAR_OFFSET);
	for (let index = 0; index < openCount; ++index) {
		if (work.openArea[index] === 0) {
			offsetX[index] = 0;
			offsetZ[index] = 0;
			continue;
		}
		for (let direction = 0; direction < 4; ++direction) {
			if (openLink[index * 4 + direction] < 0) {
				offsetX[index] = DIRECTION_X[direction];
				offsetZ[index] = DIRECTION_Z[direction];
				break;
			}
		}
	}
	for (let row = 0; row < width; ++row) {
		const rowStart = work.openStart[row * width];
		const rowEnd = work.openStart[(row + 1) * width];
		for (let index = rowStart; index < rowEnd; ++index) {
			relaxOffset(openLink, offsetX, offsetZ, index, 0, 3);
			relaxOffset(openLink, offsetX, offsetZ, index, 3, 2);
		}
		for (let index = rowEnd - 1; index >= rowStart; --index) {
			relaxOffset(openLink, offsetX, offsetZ, index, 2, 3);
		}
	}
	for (let row = width - 1; row >= 0; --row) {
		const rowStart = work.openStart[row * width];
		const rowEnd = work.openStart[(row + 1) * width];
		for (let index = rowEnd - 1; index >= rowStart; --index) {
			relaxOffset(openLink, offsetX, offsetZ, index, 2, 1);
			relaxOffset(openLink, offsetX, offsetZ, index, 1, 0);
		}
		for (let index = rowStart; index < rowEnd; ++index) {
			relaxOffset(openLink, offsetX, offsetZ, index, 0, 1);
		}
	}
	const limit = radius / work.settings.cellSize - 0.000001;
	for (let index = 0; index < openCount; ++index) {
		const gapX = System.Math.max(0, System.Math.abs(offsetX[index]) - 1);
		const gapZ = System.Math.max(0, System.Math.abs(offsetZ[index]) - 1);
		if ((offsetX[index] === 0 && offsetZ[index] === 0) || gapX * gapX + gapZ * gapZ < limit * limit) {
			work.openArea[index] = 0;
		}
	}
}

//==============================================================================
// 한 방향의 이웃과 그 옆 이웃에서 막힌 칸까지의 차이 이어받기.
//==============================================================================
/**
 * @param { Int32Array } openLink
 * @param { Int32Array } offsetX
 * @param { Int32Array } offsetZ
 * @param { number } index
 * @param { number } direction
 * @param { number } secondDirection 대각선으로 한 번 더 갈 방향.
 */
function relaxOffset(openLink, offsetX, offsetZ, index, direction, secondDirection) {
	const neighbor = openLink[index * 4 + direction];
	if (neighbor < 0) {
		return;
	}
	let candidateX = offsetX[neighbor] + DIRECTION_X[direction];
	let candidateZ = offsetZ[neighbor] + DIRECTION_Z[direction];
	if (candidateX * candidateX + candidateZ * candidateZ < offsetX[index] * offsetX[index] + offsetZ[index] * offsetZ[index]) {
		offsetX[index] = candidateX;
		offsetZ[index] = candidateZ;
	}
	const diagonal = openLink[neighbor * 4 + secondDirection];
	if (diagonal < 0) {
		return;
	}
	candidateX = offsetX[diagonal] + DIRECTION_X[direction] + DIRECTION_X[secondDirection];
	candidateZ = offsetZ[diagonal] + DIRECTION_Z[direction] + DIRECTION_Z[secondDirection];
	if (candidateX * candidateX + candidateZ * candidateZ < offsetX[index] * offsetX[index] + offsetZ[index] * offsetZ[index]) {
		offsetX[index] = candidateX;
		offsetZ[index] = candidateZ;
	}
}

//==============================================================================
// 자리가 타일 안에 있는지. (둘레로 더 구운 칸이 아닌지)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { number } index
 * @returns { boolean }
 */
export function isInsideTile(work, index) {
	const cell = work.openColumn[index];
	const column = cell % work.width - work.border;
	const row = System.Math.floor(cell / work.width) - work.border;
	return column >= 0 && row >= 0 && column < work.size && row < work.size;
}

//==============================================================================
// 구역 나누기. (같은 값으로 이어지고, 위에서 보아 겹치지 않는 덩이)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 */
function buildRegions(work) {
	const openCount = work.openCount;
	const openArea = work.openArea;
	const openLink = work.openLink;
	const openRegion = work.openRegion;
	const isInside = new System.Uint8Array(openCount);
	for (let index = 0; index < openCount; ++index) {
		if (openArea[index] !== 0 && isInsideTile(work, index)) {
			isInside[index] = 1;
		}
	}

	// 작은 외딴 덩이 빼기. (값이 달라도 이어졌으면 한 덩이, 타일 밖으로 이어졌으면 남긴다)
	const queue = new System.Int32Array(openCount);
	const isVisited = new System.Uint8Array(openCount);
	const cellArea = work.settings.cellSize * work.settings.cellSize;
	for (let start = 0; start < openCount; ++start) {
		if (isInside[start] === 0 || isVisited[start] !== 0) {
			continue;
		}
		let queueCount = 1;
		let isBorderTouched = false;
		queue[0] = start;
		isVisited[start] = 1;
		for (let order = 0; order < queueCount; ++order) {
			const index = queue[order];
			for (let direction = 0; direction < 4; ++direction) {
				const neighbor = openLink[index * 4 + direction];
				if (neighbor < 0 || openArea[neighbor] === 0) {
					continue;
				}
				if (isInside[neighbor] === 0) {
					isBorderTouched = true;
				}
				else if (isVisited[neighbor] === 0) {
					isVisited[neighbor] = 1;
					queue[queueCount] = neighbor;
					queueCount += 1;
				}
			}
		}
		if (!isBorderTouched && queueCount * cellArea < work.settings.minimumRegionArea) {
			for (let order = 0; order < queueCount; ++order) {
				openArea[queue[order]] = 0;
				isInside[queue[order]] = 0;
			}
		}
	}

	// 같은 값으로 이어진 덩이마다 겹치지 않게 나눈다.
	isVisited.fill(0);
	const columnStamp = new System.Int32Array(work.width * work.width);
	let stamp = 0;
	for (let start = 0; start < openCount; ++start) {
		if (isInside[start] === 0 || isVisited[start] !== 0) {
			continue;
		}
		const area = openArea[start];
		let queueCount = 1;
		let isOverlapped = false;
		queue[0] = start;
		isVisited[start] = 1;
		stamp += 1;
		for (let order = 0; order < queueCount; ++order) {
			const index = queue[order];
			const cell = work.openColumn[index];
			if (columnStamp[cell] === stamp) {
				isOverlapped = true;
			}
			columnStamp[cell] = stamp;
			for (let direction = 0; direction < 4; ++direction) {
				const neighbor = openLink[index * 4 + direction];
				if (neighbor >= 0 && isInside[neighbor] !== 0 && isVisited[neighbor] === 0 && openArea[neighbor] === area) {
					isVisited[neighbor] = 1;
					queue[queueCount] = neighbor;
					queueCount += 1;
				}
			}
		}
		const componentList = queue.slice(0, queueCount);
		if (!isOverlapped) {
			const region = addRegion(work, area, start);
			for (let order = 0; order < queueCount; ++order) {
				openRegion[componentList[order]] = region;
			}
			continue;
		}
		splitLayers(work, componentList, area, isInside);
	}
}

//==============================================================================
// 구역 하나 더하기.
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { number } area
 * @param { number } first 구역에 드는 자리 하나.
 * @returns { number } 구역 번호.
 */
function addRegion(work, area, first) {
	work.regionCount += 1;
	work.regionArea.push(area);
	work.regionFirst.push(first);
	return work.regionCount;
}

//==============================================================================
// 위에서 보아 겹치는 덩이를 겹치지 않는 구역들로 나누기.
// - 씨에서 한꺼번에 넓혀 가까운 씨가 갖는다. 같은 칸을 이미 가진 구역은 그 자리를 거절하고, 끝까지 임자가 없으면 거절된 첫 자리가 새 씨가 된다.
//   (계단으로 이어진 두 층은 위층의 첫 겹친 자리가 씨가 되어 계단 중간에서 나뉜다)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { Int32Array } componentList
 * @param { number } area
 * @param { Uint8Array } isInside
 */
function splitLayers(work, componentList, area, isInside) {
	const openLink = work.openLink;
	const openRegion = work.openRegion;
	const openArea = work.openArea;
	const seedList = [componentList[0]];
	const firstRegion = work.regionCount + 1;
	const queue = new System.Int32Array(componentList.length);
	const isMarked = new System.Uint8Array(work.openCount);
	for (let pass = 0; ; ++pass) {
		for (let order = 0; order < componentList.length; ++order) {
			openRegion[componentList[order]] = 0;
		}
		let queueCount = 0;
		for (let seed = 0; seed < seedList.length; ++seed) {
			if (openRegion[seedList[seed]] === 0) {
				openRegion[seedList[seed]] = firstRegion + seed;
				queue[queueCount] = seedList[seed];
				queueCount += 1;
			}
		}
		const refusedList = [];
		for (let order = 0; order < queueCount; ++order) {
			const index = queue[order];
			const region = openRegion[index];
			for (let direction = 0; direction < 4; ++direction) {
				const neighbor = openLink[index * 4 + direction];
				if (neighbor < 0 || isInside[neighbor] === 0 || openArea[neighbor] !== area || openRegion[neighbor] !== 0) {
					continue;
				}
				const cell = work.openColumn[neighbor];
				let isTaken = false;
				for (let other = work.openStart[cell]; other < work.openStart[cell + 1]; ++other) {
					if (openRegion[other] === region) {
						isTaken = true;
						break;
					}
				}
				if (isTaken) {
					refusedList.push(neighbor);
					continue;
				}
				openRegion[neighbor] = region;
				queue[queueCount] = neighbor;
				queueCount += 1;
			}
		}
		if (queueCount === componentList.length) {
			break;
		}
		// 임자 없는 덩이마다 거절된 첫 자리를 씨로 더한다. (되풀이가 너무 길면 남은 덩이를 따로 다시 나눈다)
		const leftoverQueue = new System.Int32Array(componentList.length - queueCount);
		const isLastPass = pass + 1 >= MAXIMUM_LAYER_PASS_COUNT;
		const leftoverList = [];
		isMarked.fill(0);
		for (let order = 0; order < refusedList.length; ++order) {
			const seed = refusedList[order];
			if (openRegion[seed] !== 0 || isMarked[seed] !== 0) {
				continue;
			}
			let leftoverCount = 1;
			leftoverQueue[0] = seed;
			isMarked[seed] = 1;
			for (let position = 0; position < leftoverCount; ++position) {
				for (let direction = 0; direction < 4; ++direction) {
					const neighbor = openLink[leftoverQueue[position] * 4 + direction];
					if (neighbor >= 0 && isInside[neighbor] !== 0 && openArea[neighbor] === area && openRegion[neighbor] === 0 && isMarked[neighbor] === 0) {
						isMarked[neighbor] = 1;
						leftoverQueue[leftoverCount] = neighbor;
						leftoverCount += 1;
					}
				}
			}
			if (isLastPass) {
				leftoverList.push(leftoverQueue.slice(0, leftoverCount));
			}
			else {
				seedList.push(seed);
			}
		}
		if (isLastPass) {
			for (let seed = 0; seed < seedList.length; ++seed) {
				addRegion(work, area, seedList[seed]);
			}
			for (const leftover of leftoverList) {
				splitLayers(work, leftover, area, isInside);
			}
			return;
		}
	}
	for (let seed = 0; seed < seedList.length; ++seed) {
		addRegion(work, area, seedList[seed]);
	}
}
