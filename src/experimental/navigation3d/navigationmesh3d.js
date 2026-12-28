//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { Vector3 } from "../../base/vector3.js";
import { AABB3D } from "../spatial/aabb3d.js";
import { NAVIGATION3D_MAXIMUM_AREAS, NavigationArea3D, NavigationMeshSettings3D } from "./navigationsettings3d.js";
import { isUsableNumber, isUsableVector } from "../physics3d/physicsmath3d.js";
import { NavigationMeshSource3D } from "./navigationmeshsource3d.js";
import { DIRECTION_X, DIRECTION_Z, NavigationTileWork3D } from "./navigationtilebuilder3d.js";
import { NavigationTile3D, NavigationTileData3D, computeSegmentAmount } from "./navigationtile3d.js";
import { NavigationEdgeResult3D, NavigationPath3D, NavigationPathPoint3D, NavigationPathStatus3D, NavigationPoint3D, NavigationQueryFilter3D, NavigationRaycastResult3D, castRay, collectWalls, findCorridor, findNearestPoint, moveAlongSurface, pullString } from "./navigationquery3d.js";
import { NavigationByteReader3D, NavigationByteWriter3D, readHeader, readTile, writeHeader, writeTile } from "./navigationserializer3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 다각형 번호에서 다각형과 타일 칸이 차지하는 수.
const POLYGON_RANGE = 65536;
const SLOT_RANGE = 1048576;
// 타일 자리의 한도. (원점에서 이만큼)
const TILE_RANGE = 1048576;
// 이음이 없는 다각형의 빈 목록.
const NO_LINKS = [];
// 한 번에 구울 타일의 한도. (타일 칸의 수)
const MAXIMUM_BUILD_TILE_COUNT = SLOT_RANGE;
// 구울 타일을 모으며 볼 자리의 한도. (상자들이 겹쳐도 이만큼까지만 본다)
const MAXIMUM_BUILD_VISIT_COUNT = SLOT_RANGE * 16;
// 길의 한 토막을 나누는 점의 한도.
const MAXIMUM_SAMPLE_COUNT = 65536;
// 읽을 수 있는 다음 이음 번호의 한도.
const MAXIMUM_LINK_ID = 2147483647;


//==============================================================================
// 건너뛰는 이음의 정의. (뛰어내리기, 사다리, 순간 이동)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 두 끝은 searchRadius 안의 가장 가까운 면에 붙는다. 어느 한 끝이라도 면이 없으면 이어지지 않고, 그 타일이 다시 구워지면 다시 붙는다.
//==============================================================================
/**
 * @example <caption>섬 사이의 한쪽 뛰어내리기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const source = new Experimental.NavigationMeshSource3D();
 * source.addShape(Experimental.Box3D.makeBox(4, 0.5, 4), Vector3.create(-6, 1.5, 0));
 * source.addShape(Experimental.Box3D.makeBox(4, 0.5, 4), Vector3.create(6, -0.5, 0));
 * const mesh = Experimental.NavigationMesh3D.build(new Experimental.NavigationMeshSettings3D(), source);
 * const jump = new Experimental.NavigationLinkDefinition3D(Vector3.create(-2.5, 2, 0), Vector3.create(2.5, 0, 0));
 * jump.isBidirectional = false;
 * const jumpId = mesh.addLink(jump);
 * const filter = new Experimental.NavigationQueryFilter3D();
 * const down = mesh.findPath(Vector3.create(-6, 2, 0), Vector3.create(6, 0, 0), filter);
 * const up = mesh.findPath(Vector3.create(6, 0, 0), Vector3.create(-6, 2, 0), filter);
 * console.log(down.points.some((point) => point.linkId === jumpId), up.status === Experimental.NavigationPathStatus3D.partial); // true true
 */
export class NavigationLinkDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector3 } */ start; // 들어가는 자리. (월드)
	/** @type { Vector3 } */ end; // 나오는 자리. (월드)
	/** @type { boolean } */ isBidirectional; // 거꾸로도 건너는지.
	/** @type { number } */ area; // 구역 값. (필터의 막기와 비용이 걸린다)
	/** @type { number } */ cost; // 건너는 비용. (음수면 두 끝의 거리에 구역 비용을 곱한다)
	/** @type { number } */ searchRadius; // 두 끝에서 면을 찾을 수평 거리.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Vector3 } start 들어가는 자리.
	 * @param { Vector3 } end 나오는 자리.
	 */
	constructor(start, end) {
		super();
		this.start = start;
		this.end = end;
		this.isBidirectional = true;
		this.area = NavigationArea3D.walkable;
		this.cost = -1;
		this.searchRadius = 0.5;
	}
}

//==============================================================================
// 메시에 놓인 이음. (안에서 쓴다)
//==============================================================================
class NavigationLinkEntry3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.id = 0;
		this.start = Vector3.zero();
		this.end = Vector3.zero();
		this.isBidirectional = true;
		this.isEnabled = true;
		this.area = 1;
		this.cost = -1;
		this.searchRadius = 0.5;
		this.startPoint = null;
		this.endPoint = null;
	}
}


//==============================================================================
// 내비게이션 메시. (걸을 수 있는 면의 볼록 다각형들과 길 찾기)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 타일로 나뉘어 있어 buildTile 이나 NavigationMeshBuilder3D 로 일부만 다시 굽는다. 타일의 자리는 월드 원점에서 tileSize x cellSize 간격이다.
// - 면은 에이전트의 가운데가 갈 수 있는 자리다. 벽에서 반지름만큼 떨어져 있고, 외곽선을 줄이며 모서리에서 edgeMaximumError 칸까지 더 가까워질 수 있다.
// - 같은 원본과 설정이면 러스트 판과 비트까지 같은 메시와 길이 나온다.
//==============================================================================
/**
 * @example <caption>물리의 정적 모양에서 구워 길 찾기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const source = new Experimental.NavigationMeshSource3D();
 * source.addShape(Experimental.Box3D.makeBox(20, 0.5, 20), Vector3.create(0, -0.5, 0));
 * source.addShape(Experimental.Box3D.makeBox(1, 1, 8), Vector3.create(0, 1, 0));
 * const mesh = Experimental.NavigationMesh3D.build(new Experimental.NavigationMeshSettings3D(), source);
 * const filter = new Experimental.NavigationQueryFilter3D();
 * const path = mesh.findPath(Vector3.create(-10, 0, 0), Vector3.create(10, 0, 0), filter);
 * for (const point of path.points) {
 * 	console.log(point.position.x.toFixed(2), point.position.z.toFixed(2));
 * }
 */
export class NavigationMesh3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { NavigationMeshSettings3D } */ #settings; // 굽는 설정.
	/** @private @type { (NavigationTile3D | null)[] } */ #tileList; // 칸마다의 타일.
	/** @private @type { number[] } */ #saltList; // 칸마다의 소금. (바뀔 때마다 는다)
	/** @private @type { number[] } */ #freeSlotList; // 빈 칸.
	/** @private @type { Map<number, number> } */ #slotOfKey; // 타일 자리에서 칸으로.
	/** @private @type { NavigationLinkEntry3D[] } */ #linkList; // 건너뛰는 이음. (번호 차례)
	/** @private @type { number } */ #nextLinkId; // 다음 이음 번호.
	/** @private @type { Map<number, number[]> } */ #polygonLinks; // 다각형에서 떠나는 이음. (목록의 자리 x 2 + 거꾸로)
	/** @private @type { number } */ #revision; // 바뀔 때마다 느는 수.

	//==============================================================================
	// 생성. (타일이 없는 빈 메시)
	//==============================================================================
	/**
	 * @constructor
	 * @param { NavigationMeshSettings3D } settings 굽는 설정. (복사해 둔다)
	 */
	constructor(settings) {
		super();
		this.#settings = settings.clone();
		this.#tileList = [];
		this.#saltList = [];
		this.#freeSlotList = [];
		this.#slotOfKey = new System.Map();
		this.#linkList = [];
		this.#nextLinkId = 1;
		this.#polygonLinks = new System.Map();
		this.#revision = 1;
	}

	//==============================================================================
	// 원본 전체를 한 번에 굽기. (정적)
	//==============================================================================
	/**
	 * @param { NavigationMeshSettings3D } settings 굽는 설정.
	 * @param { NavigationMeshSource3D } source 원본.
	 * @returns { NavigationMesh3D } 새 메시.
	 */
	static build(settings, source) {
		const mesh = new NavigationMesh3D(settings);
		const builder = new NavigationMeshBuilder3D(mesh, source.getBuildBounds());
		while (!builder.step(mesh, source, 1024)) {
			// 끝까지.
		}
		return mesh;
	}

	//==============================================================================
	// 저장한 바이트에서 읽기. (정적)
	//==============================================================================
	/**
	 * @param { Uint8Array } bytes toBytes 가 준 바이트. (두 엔진이 같은 꼴)
	 * @returns { NavigationMesh3D | null } 새 메시. (꼴이나 버전이 다르거나 자료가 틀리면 null)
	 */
	static fromBytes(bytes) {
		const reader = new NavigationByteReader3D(bytes);
		const settings = readHeader(reader);
		if (settings === null) {
			return null;
		}
		const mesh = new NavigationMesh3D(settings);
		const nextLinkId = reader.readUint32();
		const linkCount = reader.readUint32();
		if (nextLinkId === 0 || nextLinkId > MAXIMUM_LINK_ID) {
			return null;
		}
		const linkList = [];
		const knownIds = new System.Set();
		for (let index = 0; index < linkCount && !reader.isFailed; ++index) {
			const entry = new NavigationLinkEntry3D();
			entry.id = reader.readUint32();
			entry.start = Vector3.create(reader.readFloat64(), reader.readFloat64(), reader.readFloat64());
			entry.end = Vector3.create(reader.readFloat64(), reader.readFloat64(), reader.readFloat64());
			const flags = reader.readUint8();
			entry.isBidirectional = (flags & 1) !== 0;
			entry.isEnabled = (flags & 2) !== 0;
			entry.area = reader.readUint8() % NAVIGATION3D_MAXIMUM_AREAS;
			entry.cost = reader.readFloat64();
			entry.searchRadius = reader.readFloat64();
			// 셈할 수 없는 값, 겹치거나 아직 주지 않은 번호는 틀린 자료다.
			if (!isUsableVector(entry.start) || !isUsableVector(entry.end) || !isUsableNumber(entry.cost) || !isUsableNumber(entry.searchRadius) || entry.searchRadius < 0) {
				return null;
			}
			if (entry.id === 0 || entry.id >= nextLinkId || knownIds.has(entry.id)) {
				return null;
			}
			knownIds.add(entry.id);
			linkList.push(entry);
		}
		const tileCount = reader.readUint32();
		for (let index = 0; index < tileCount && !reader.isFailed; ++index) {
			const data = readTile(reader, mesh.#settings);
			if (data === null || mesh.getTileAt(data.x, data.z) !== null) {
				return null;
			}
			mesh.installTile(data.x, data.z, data);
		}
		if (reader.isFailed || reader.getRemaining() !== 0) {
			return null;
		}
		mesh.#linkList = linkList;
		mesh.#nextLinkId = nextLinkId;
		mesh.#attachLinks(null);
		return mesh;
	}

	//==============================================================================
	// 바이트로 저장하기.
	//==============================================================================
	/**
	 * @returns { Uint8Array } 저장할 바이트. (같은 메시면 두 엔진이 같은 바이트)
	 */
	toBytes() {
		const writer = new NavigationByteWriter3D();
		writeHeader(writer, this.#settings);
		writer.writeUint32(this.#nextLinkId);
		writer.writeUint32(this.#linkList.length);
		for (const entry of this.#linkList) {
			writer.writeUint32(entry.id);
			for (const position of [entry.start, entry.end]) {
				writer.writeFloat64(position.x);
				writer.writeFloat64(position.y);
				writer.writeFloat64(position.z);
			}
			writer.writeUint8((entry.isBidirectional ? 1 : 0) + (entry.isEnabled ? 2 : 0));
			writer.writeUint8(entry.area);
			writer.writeFloat64(entry.cost);
			writer.writeFloat64(entry.searchRadius);
		}
		const tileList = this.getSortedTiles();
		writer.writeUint32(tileList.length);
		for (const tile of tileList) {
			writeTile(writer, tile.data);
		}
		return writer.toBytes();
	}

	//==============================================================================
	// 굽는 설정 반환. (복사본)
	//==============================================================================
	/**
	 * @returns { NavigationMeshSettings3D } 설정.
	 */
	getSettings() {
		return this.#settings.clone();
	}

	//==============================================================================
	// 바뀔 때마다 느는 수 반환. (타일이나 이음이 바뀌었는지 볼 때)
	//==============================================================================
	/**
	 * @returns { number } 수.
	 */
	getRevision() {
		return this.#revision;
	}

	//==============================================================================
	// 타일 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 면이 있는 타일 수.
	 */
	getTileCount() {
		return this.#tileList.length - this.#freeSlotList.length;
	}

	//==============================================================================
	// 다각형 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 다각형 수.
	 */
	getPolygonCount() {
		let count = 0;
		for (const tile of this.#tileList) {
			count += tile === null ? 0 : tile.data.polygonCount;
		}
		return count;
	}

	//==============================================================================
	// 타일 하나를 바로 굽기. (있던 타일은 바뀌고, 걸을 수 있는 면이 없으면 빠진다)
	//==============================================================================
	/**
	 * @param { NavigationMeshSource3D } source 원본.
	 * @param { number } tileX 타일의 x 번호.
	 * @param { number } tileZ 타일의 z 번호.
	 * @returns { boolean } 면이 있으면 참.
	 */
	buildTile(source, tileX, tileZ) {
		if (!System.Number.isInteger(tileX) || !System.Number.isInteger(tileZ) || System.Math.abs(tileX) >= TILE_RANGE || System.Math.abs(tileZ) >= TILE_RANGE) {
			return false;
		}
		const work = new NavigationTileWork3D(this.#settings, tileX, tileZ);
		while (!work.step(source)) {
			// 끝까지.
		}
		this.installTile(tileX, tileZ, work.tileData);
		return work.tileData !== null;
	}

	//==============================================================================
	// 타일 빼기.
	//==============================================================================
	/**
	 * @param { number } tileX 타일의 x 번호.
	 * @param { number } tileZ 타일의 z 번호.
	 * @returns { boolean } 있던 타일이면 참.
	 */
	removeTile(tileX, tileZ) {
		if (this.getTileAt(tileX, tileZ) === null) {
			return false;
		}
		this.installTile(tileX, tileZ, null);
		return true;
	}

	//==============================================================================
	// 건너뛰는 이음 넣기.
	//==============================================================================
	/**
	 * @param { NavigationLinkDefinition3D } definition 이음의 정의.
	 * @returns { number } 이음의 번호. (1 부터)
	 */
	addLink(definition) {
		if (!isUsableVector(definition.start) || !isUsableVector(definition.end) || !isUsableNumber(definition.cost) || !isUsableNumber(definition.searchRadius)) {
			return 0;
		}
		const entry = new NavigationLinkEntry3D();
		entry.id = this.#nextLinkId;
		entry.start = Vector3.create(definition.start.x, definition.start.y, definition.start.z);
		entry.end = Vector3.create(definition.end.x, definition.end.y, definition.end.z);
		entry.isBidirectional = definition.isBidirectional;
		entry.area = System.Math.min(NAVIGATION3D_MAXIMUM_AREAS - 1, System.Math.max(0, System.Math.floor(definition.area)));
		entry.cost = definition.cost;
		entry.searchRadius = System.Math.max(0, definition.searchRadius);
		this.#nextLinkId += 1;
		this.#attachLink(entry);
		this.#linkList.push(entry);
		this.#indexLinks();
		this.#revision += 1;
		return entry.id;
	}

	//==============================================================================
	// 건너뛰는 이음 빼기.
	//==============================================================================
	/**
	 * @param { number } linkId 이음의 번호.
	 * @returns { boolean } 뺐으면 참.
	 */
	removeLink(linkId) {
		for (let index = 0; index < this.#linkList.length; ++index) {
			if (this.#linkList[index].id === linkId) {
				this.#linkList.splice(index, 1);
				this.#indexLinks();
				this.#revision += 1;
				return true;
			}
		}
		return false;
	}

	//==============================================================================
	// 건너뛰는 이음을 켜고 끄기. (끊어진 다리, 잠긴 문)
	//==============================================================================
	/**
	 * @param { number } linkId 이음의 번호.
	 * @param { boolean } isEnabled 켤지.
	 * @returns { boolean } 그 번호가 있으면 참.
	 */
	setLinkEnabled(linkId, isEnabled) {
		for (const entry of this.#linkList) {
			if (entry.id === linkId) {
				entry.isEnabled = isEnabled;
				this.#revision += 1;
				return true;
			}
		}
		return false;
	}

	//==============================================================================
	// 건너뛰는 이음의 두 끝이 면에 붙었는지.
	//==============================================================================
	/**
	 * @param { number } linkId 이음의 번호.
	 * @returns { boolean } 두 끝이 다 붙었으면 참.
	 */
	isLinkConnected(linkId) {
		for (const entry of this.#linkList) {
			if (entry.id === linkId) {
				return entry.startPoint !== null && entry.endPoint !== null;
			}
		}
		return false;
	}

	//==============================================================================
	// 다각형 번호가 살아 있는지. (타일이 다시 구워지면 옛 번호는 무효다)
	//==============================================================================
	/**
	 * @param { number } polygon 다각형 번호.
	 * @returns { boolean } 살아 있으면 참.
	 */
	isPolygonValid(polygon) {
		const slot = System.Math.floor(polygon / POLYGON_RANGE) % SLOT_RANGE;
		if (!(polygon > 0) || slot >= this.#tileList.length) {
			return false;
		}
		const tile = this.#tileList[slot];
		return tile !== null && polygon >= tile.referenceBase && polygon < tile.referenceBase + tile.data.polygonCount;
	}

	//==============================================================================
	// 다각형의 구역 값 반환.
	//==============================================================================
	/**
	 * @param { number } polygon 다각형 번호.
	 * @returns { number } 구역 값. (없는 번호면 NavigationArea3D.notWalkable)
	 */
	getPolygonArea(polygon) {
		if (!this.isPolygonValid(polygon)) {
			return NavigationArea3D.notWalkable;
		}
		const tile = this.getTileOfPolygon(polygon);
		return tile.data.polygonAreas[polygon % POLYGON_RANGE];
	}

	//==============================================================================
	// 다각형의 꼭짓점 반환.
	//==============================================================================
	/**
	 * @param { number } polygon 다각형 번호.
	 * @returns { Vector3[] } 꼭짓점. (월드, 위에서 보아 시계 방향, 없는 번호면 빈 목록)
	 */
	getPolygonVertices(polygon) {
		const vertexList = [];
		if (!this.isPolygonValid(polygon)) {
			return vertexList;
		}
		const tile = this.getTileOfPolygon(polygon);
		const index = polygon % POLYGON_RANGE;
		for (let edge = tile.data.polygonStarts[index]; edge < tile.data.polygonStarts[index + 1]; ++edge) {
			const vertex = tile.data.polygonVertices[edge] * 3;
			vertexList.push(Vector3.create(tile.vertices[vertex], tile.vertices[vertex + 1], tile.vertices[vertex + 2]));
		}
		return vertexList;
	}

	//==============================================================================
	// 자리에서 가장 가까운 면의 자리 찾기.
	//==============================================================================
	/**
	 * @param { Vector3 } position 자리. (월드)
	 * @param { NavigationQueryFilter3D } filter 필터. (searchHalfExtents 안에서 찾는다)
	 * @returns { NavigationPoint3D | null } 면 위의 자리. (없으면 null)
	 */
	findNearestPoint(position, filter) {
		return findNearestPoint(this, position.x, position.y, position.z, filter.searchHalfExtents, filter);
	}

	//==============================================================================
	// 두 자리 사이의 길 찾기. (자리를 가장 가까운 면에 붙이고 찾는다)
	//==============================================================================
	/**
	 * @param { Vector3 } start 시작 자리. (월드)
	 * @param { Vector3 } end 목표 자리. (월드)
	 * @param { NavigationQueryFilter3D } filter 필터.
	 * @returns { NavigationPath3D } 길. (닿을 수 없으면 가장 가까운 데까지의 partial, 면이 없으면 invalid)
	 */
	findPath(start, end, filter) {
		const startPoint = this.findNearestPoint(start, filter);
		const endPoint = this.findNearestPoint(end, filter);
		if (startPoint === null || endPoint === null) {
			return new NavigationPath3D();
		}
		return this.findPathBetween(startPoint, endPoint, filter);
	}

	//==============================================================================
	// 면 위의 두 자리 사이의 길 찾기.
	//==============================================================================
	/**
	 * @param { NavigationPoint3D } startPoint 시작.
	 * @param { NavigationPoint3D } endPoint 목표.
	 * @param { NavigationQueryFilter3D } filter 필터.
	 * @returns { NavigationPath3D } 길. (번호가 무효면 invalid)
	 */
	findPathBetween(startPoint, endPoint, filter) {
		const path = new NavigationPath3D();
		if (!this.isPolygonValid(startPoint.polygon) || !this.isPolygonValid(endPoint.polygon)) {
			return path;
		}
		const corridor = findCorridor(this, startPoint, endPoint, filter);
		const endPosition = corridor.isComplete ? endPoint.position : this.clampToPolygon(corridor.polygonList[corridor.polygonList.length - 1], endPoint.position);
		path.status = corridor.isComplete ? NavigationPathStatus3D.complete : NavigationPathStatus3D.partial;
		path.polygons = corridor.polygonList;
		path.cost = corridor.cost;
		path.points.push(new NavigationPathPoint3D(startPoint.position, startPoint.polygon, 0));
		for (const point of pullString(corridor, startPoint.position, endPosition)) {
			const last = path.points[path.points.length - 1];
			if (point.position.x === last.position.x && point.position.y === last.position.y && point.position.z === last.position.z && last.linkId === 0) {
				last.polygon = point.polygon;
				last.linkId = point.linkId;
				continue;
			}
			// 꺾이지 않는 점은 뺀다.
			if (path.points.length >= 2 && last.linkId === 0 && isStraight(path.points[path.points.length - 2], last, point, this.#settings.cellSize * 0.00001)) {
				path.points.pop();
			}
			path.points.push(point);
		}
		return path;
	}

	//==============================================================================
	// 길을 일정한 간격으로 나눠 면의 높이에 맞추기. (땅 위에 길을 그릴 때)
	//==============================================================================
	/**
	 * @param { NavigationPath3D } path 길. (메시가 바뀌기 전에 찾은 것)
	 * @param { number } spacing 점 사이의 간격. (0 보다 커야 한다)
	 * @returns { Vector3[] } 길 위의 점들. (꺾이는 점은 모두 든다)
	 */
	samplePath(path, spacing) {
		const positionList = [];
		for (let index = 0; index < path.points.length; ++index) {
			const point = path.points[index];
			positionList.push(point.position);
			if (index + 1 === path.points.length || point.linkId !== 0 || !(spacing > 0) || !this.isPolygonValid(point.polygon)) {
				continue;
			}
			const next = path.points[index + 1];
			const offsetX = next.position.x - point.position.x;
			const offsetZ = next.position.z - point.position.z;
			const count = System.Math.min(MAXIMUM_SAMPLE_COUNT, System.Math.ceil(System.Math.sqrt(offsetX * offsetX + offsetZ * offsetZ) / spacing));
			const walk = castRay(this, new NavigationPoint3D(point.position, point.polygon), next.position.x, next.position.z, new NavigationQueryFilter3D());
			let order = 0;
			for (let step = 1; step < count; ++step) {
				const x = point.position.x + offsetX * (step / count);
				const z = point.position.z + offsetZ * (step / count);
				let tile = this.getTileOfPolygon(walk.polygonList[order]);
				while (order + 1 < walk.polygonList.length && !tile.containsPoint(walk.polygonList[order] % POLYGON_RANGE, x, z, this.#settings.cellSize * 0.00001)) {
					order += 1;
					tile = this.getTileOfPolygon(walk.polygonList[order]);
				}
				positionList.push(Vector3.create(x, tile.getHeight(walk.polygonList[order] % POLYGON_RANGE, x, z), z));
			}
		}
		return positionList;
	}

	//==============================================================================
	// 면 위로 광선 쏘기. (위에서 보아 곧게 가며 벽과 막힌 구역에서 멈춘다)
	//==============================================================================
	/**
	 * @param { NavigationPoint3D } startPoint 시작.
	 * @param { Vector3 } end 끝 자리. (높이는 보지 않는다)
	 * @param { NavigationQueryFilter3D } filter 필터.
	 * @returns { NavigationRaycastResult3D | null } 결과. (번호가 무효면 null)
	 */
	raycast(startPoint, end, filter) {
		if (!this.isPolygonValid(startPoint.polygon) || !isUsableVector(startPoint.position) || !isUsableVector(end)) {
			return null;
		}
		const walk = castRay(this, startPoint, end.x, end.z, filter);
		const result = new NavigationRaycastResult3D();
		result.isHit = walk.isHit;
		result.fraction = walk.isHit ? walk.fraction : 1;
		result.normal = Vector3.create(walk.normalX, 0, walk.normalZ);
		result.polygon = walk.polygon;
		const x = walk.isHit ? startPoint.position.x + (end.x - startPoint.position.x) * walk.fraction : end.x;
		const z = walk.isHit ? startPoint.position.z + (end.z - startPoint.position.z) * walk.fraction : end.z;
		const tile = this.getTileOfPolygon(walk.polygon);
		result.position = Vector3.create(x, tile.getHeight(walk.polygon % POLYGON_RANGE, x, z), z);
		return result;
	}

	//==============================================================================
	// 면 위를 미끄러지며 옮기기. (벽에 닿으면 벽을 따라간다, 짧은 이동에 쓴다)
	//==============================================================================
	/**
	 * @param { NavigationPoint3D } startPoint 시작.
	 * @param { Vector3 } target 가려는 자리. (높이는 보지 않는다)
	 * @param { NavigationQueryFilter3D } filter 필터.
	 * @returns { NavigationPoint3D | null } 옮긴 자리. (번호가 무효면 null)
	 */
	moveAlongSurface(startPoint, target, filter) {
		if (!this.isPolygonValid(startPoint.polygon) || !isUsableVector(startPoint.position) || !isUsableVector(target)) {
			return null;
		}
		const move = moveAlongSurface(this, startPoint, target.x, target.z, filter);
		return new NavigationPoint3D(Vector3.create(move.x, move.y, move.z), move.polygon);
	}

	//==============================================================================
	// 가장 가까운 벽 찾기. (면의 가장자리와 막힌 구역의 경계)
	//==============================================================================
	/**
	 * @param { NavigationPoint3D } point 자리.
	 * @param { number } maximumDistance 볼 거리.
	 * @param { NavigationQueryFilter3D } filter 필터.
	 * @returns { NavigationEdgeResult3D | null } 벽의 자리. (거리 안에 없거나 번호가 무효면 null)
	 */
	findClosestEdge(point, maximumDistance, filter) {
		if (!this.isPolygonValid(point.polygon) || !isUsableVector(point.position)) {
			return null;
		}
		const { x, y, z } = point.position;
		const wallList = collectWalls(this, point.polygon, x, z, maximumDistance, filter);
		let best = -1;
		let bestDistance = System.Number.MAX_VALUE;
		let bestX = 0;
		let bestZ = 0;
		for (let wall = 0; wall < wallList.length; wall += 4) {
			const amount = computeSegmentAmount(x, z, wallList[wall], wallList[wall + 1], wallList[wall + 2], wallList[wall + 3]);
			const wallX = wallList[wall] + (wallList[wall + 2] - wallList[wall]) * amount;
			const wallZ = wallList[wall + 1] + (wallList[wall + 3] - wallList[wall + 1]) * amount;
			const distance = (wallX - x) * (wallX - x) + (wallZ - z) * (wallZ - z);
			if (distance < bestDistance) {
				best = wall;
				bestDistance = distance;
				bestX = wallX;
				bestZ = wallZ;
			}
		}
		if (best < 0) {
			return null;
		}
		const distance = System.Math.sqrt(bestDistance);
		let normalX = x - bestX;
		let normalZ = z - bestZ;
		let length = distance;
		if (length < this.#settings.cellSize * 0.0001) {
			normalX = wallList[best + 1] - wallList[best + 3];
			normalZ = wallList[best + 2] - wallList[best];
			length = System.Math.sqrt(normalX * normalX + normalZ * normalZ);
		}
		return new NavigationEdgeResult3D(distance, Vector3.create(bestX, y, bestZ), Vector3.create(normalX / length, 0, normalZ / length));
	}

	//==============================================================================
	// 면 위의 무작위 자리. (넓이에 고르게, 배회와 배치에 쓴다)
	//==============================================================================
	/**
	 * @param { number } firstRandom 0 이상 1 미만의 난수.
	 * @param { number } secondRandom 0 이상 1 미만의 난수.
	 * @param { NavigationQueryFilter3D } filter 필터. (막힌 구역은 뺀다)
	 * @returns { NavigationPoint3D | null } 자리. (면이 없으면 null)
	 */
	findRandomPoint(firstRandom, secondRandom, filter) {
		const tileList = this.getSortedTiles();
		const firstAmount = firstRandom > 0 ? System.Math.min(1, firstRandom) : 0;
		const secondAmount = secondRandom > 0 ? System.Math.min(1, secondRandom) : 0;
		let total = 0;
		let candidateCount = 0;
		for (let pass = 0; pass < 2; ++pass) {
			let remaining = firstAmount * total;
			for (const tile of tileList) {
				const { data, vertices } = tile;
				for (let polygon = 0; polygon < data.polygonCount; ++polygon) {
					if (filter.isAreaBlocked(data.polygonAreas[polygon])) {
						continue;
					}
					const origin = data.polygonVertices[data.polygonStarts[polygon]] * 3;
					for (let edge = data.polygonStarts[polygon] + 1; edge + 1 < data.polygonStarts[polygon + 1]; ++edge) {
						const second = data.polygonVertices[edge] * 3;
						const third = data.polygonVertices[edge + 1] * 3;
						const area = (vertices[second] - vertices[origin]) * (vertices[third + 2] - vertices[origin + 2]) - (vertices[second + 2] - vertices[origin + 2]) * (vertices[third] - vertices[origin]);
						if (pass === 0) {
							total += area;
							candidateCount += area > 0 ? 1 : 0;
							continue;
						}
						if (!(area > 0)) {
							continue;
						}
						// 난수가 1 이거나 뺄셈의 끝수가 남으면 마지막 삼각형의 끝이다.
						candidateCount -= 1;
						if (remaining >= area && candidateCount > 0) {
							remaining -= area;
							continue;
						}
						remaining = System.Math.min(remaining, area);
						// 삼각형 안의 고른 자리. (첫 난수의 나머지와 둘째 난수)
						const spread = System.Math.sqrt(remaining / area);
						const weight2 = spread * (1 - secondAmount);
						const weight3 = spread * secondAmount;
						const x = vertices[origin] + (vertices[second] - vertices[origin]) * weight2 + (vertices[third] - vertices[origin]) * weight3;
						const z = vertices[origin + 2] + (vertices[second + 2] - vertices[origin + 2]) * weight2 + (vertices[third + 2] - vertices[origin + 2]) * weight3;
						return new NavigationPoint3D(Vector3.create(x, tile.getHeight(polygon, x, z), z), tile.getReference(polygon));
					}
				}
			}
		}
		return null;
	}

	//==============================================================================
	// 설정 반환. (안에서 쓴다, 복사하지 않는다)
	//==============================================================================
	/**
	 * @private
	 * @returns { NavigationMeshSettings3D }
	 */
	getSettingsReference() {
		return this.#settings;
	}

	//==============================================================================
	// 자리의 타일 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } tileX
	 * @param { number } tileZ
	 * @returns { NavigationTile3D | null }
	 */
	getTileAt(tileX, tileZ) {
		const slot = this.#slotOfKey.get(getTileKey(tileX, tileZ));
		return slot === undefined ? null : this.#tileList[slot];
	}

	//==============================================================================
	// 다각형 번호의 타일 반환. (안에서 쓴다, 살아 있는 번호여야 한다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } polygon
	 * @returns { NavigationTile3D }
	 */
	getTileOfPolygon(polygon) {
		return this.#tileList[System.Math.floor(polygon / POLYGON_RANGE) % SLOT_RANGE];
	}

	//==============================================================================
	// 다각형에서 떠나는 건너뛰는 이음 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } polygon
	 * @returns { number[] }
	 */
	getPolygonLinks(polygon) {
		const codeList = this.#polygonLinks.get(polygon);
		return codeList === undefined ? NO_LINKS : codeList;
	}

	//==============================================================================
	// 건너뛰는 이음 하나 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } index
	 * @returns { NavigationLinkEntry3D }
	 */
	getLinkEntry(index) {
		return this.#linkList[index];
	}

	//==============================================================================
	// 건너뛰는 이음 수 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { number }
	 */
	getLinkCount() {
		return this.#linkList.length;
	}

	//==============================================================================
	// 타일을 z, x 차례로 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { NavigationTile3D[] }
	 */
	getSortedTiles() {
		const tileList = this.#tileList.filter((tile) => tile !== null);
		tileList.sort((first, second) => first.data.z !== second.data.z ? first.data.z - second.data.z : first.data.x - second.data.x);
		return tileList;
	}

	//==============================================================================
	// 자리를 다각형 위로 붙이기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } polygon
	 * @param { Vector3 } position
	 * @returns { Vector3 }
	 */
	clampToPolygon(polygon, position) {
		const tile = this.getTileOfPolygon(polygon);
		const index = polygon % POLYGON_RANGE;
		let x = position.x;
		let z = position.z;
		if (!tile.containsPoint(index, x, z, 0)) {
			const boundary = new System.Float64Array(2);
			tile.findBoundaryPoint(index, x, z, boundary);
			x = boundary[0];
			z = boundary[1];
		}
		return Vector3.create(x, tile.getHeight(index, x, z), z);
	}

	//==============================================================================
	// 구운 타일을 놓거나 바꾸거나 빼기. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } tileX
	 * @param { number } tileZ
	 * @param { NavigationTileData3D | null } data
	 */
	installTile(tileX, tileZ, data) {
		const key = getTileKey(tileX, tileZ);
		let slot = this.#slotOfKey.get(key);
		if (slot === undefined && data === null) {
			return;
		}
		if (slot === undefined) {
			if (this.#freeSlotList.length > 0) {
				slot = this.#freeSlotList.pop();
			}
			else {
				slot = this.#tileList.length;
				this.#tileList.push(null);
				this.#saltList.push(0);
			}
			this.#slotOfKey.set(key, slot);
		}
		// 소금은 1 부터 65535 까지 돈다.
		this.#saltList[slot] = this.#saltList[slot] % 65535 + 1;
		if (data === null) {
			this.#tileList[slot] = null;
			this.#slotOfKey.delete(key);
			this.#freeSlotList.push(slot);
		}
		else {
			const tile = new NavigationTile3D(data, this.#settings, slot, this.#saltList[slot]);
			this.#tileList[slot] = tile;
			this.#linkTile(tile);
		}
		for (let direction = 0; direction < 4; ++direction) {
			const neighbor = this.getTileAt(tileX + DIRECTION_X[direction], tileZ + DIRECTION_Z[direction]);
			if (neighbor !== null) {
				this.#linkTile(neighbor);
			}
		}
		if (this.#linkList.length > 0) {
			const length = this.#settings.tileSize * this.#settings.cellSize;
			this.#attachLinks(AABB3D.create(tileX * length, 0, tileZ * length, (tileX + 1) * length, 0, (tileZ + 1) * length));
		}
		this.#revision += 1;
	}

	//==============================================================================
	// 타일의 변 이음 다시 잇기.
	//==============================================================================
	/**
	 * @param { NavigationTile3D } tile
	 */
	#linkTile(tile) {
		const data = tile.data;
		tile.clearLinks();
		for (let polygon = 0; polygon < data.polygonCount; ++polygon) {
			let previous = -1;
			for (let edge = data.polygonStarts[polygon]; edge < data.polygonStarts[polygon + 1]; ++edge) {
				const neighbor = data.polygonNeighbors[edge];
				if (neighbor >= 0) {
					previous = tile.addLink(polygon, previous, tile.getReference(neighbor), edge, 0, 1);
				}
				else if (neighbor <= -2) {
					previous = this.#linkBorderEdge(tile, polygon, edge, -2 - neighbor, previous);
				}
			}
		}
	}

	//==============================================================================
	// 타일 끝의 변을 이웃 타일의 변과 잇기. (겹치는 토막마다 하나)
	//==============================================================================
	/**
	 * @param { NavigationTile3D } tile
	 * @param { number } polygon
	 * @param { number } edge
	 * @param { number } direction
	 * @param { number } previous
	 * @returns { number } 마지막 이음.
	 */
	#linkBorderEdge(tile, polygon, edge, direction, previous) {
		const data = tile.data;
		const other = this.getTileAt(data.x + DIRECTION_X[direction], data.z + DIRECTION_Z[direction]);
		if (other === null) {
			return previous;
		}
		const isAlongZ = (direction & 1) === 0;
		const corners = isAlongZ ? data.cornerZ : data.cornerX;
		const otherCorners = isAlongZ ? other.data.cornerZ : other.data.cornerX;
		const from = data.polygonVertices[edge];
		const to = data.polygonVertices[tile.getNextIndex(polygon, edge)];
		const start = corners[from];
		const end = corners[to];
		const heightLimit = this.#settings.agentHeight * 0.3;
		const otherEdges = other.borderEdges[(direction + 2) & 3];
		for (let index = 0; index < otherEdges.length; index += 2) {
			const otherPolygon = otherEdges[index];
			const otherFrom = other.data.polygonVertices[otherEdges[index + 1]];
			const otherTo = other.data.polygonVertices[other.getNextIndex(otherPolygon, otherEdges[index + 1])];
			const otherStart = otherCorners[otherFrom];
			const otherEnd = otherCorners[otherTo];
			const low = System.Math.max(System.Math.min(start, end), System.Math.min(otherStart, otherEnd));
			const high = System.Math.min(System.Math.max(start, end), System.Math.max(otherStart, otherEnd));
			if (high <= low) {
				continue;
			}
			const middle = (low + high) * 0.5;
			const height = data.heights[from] + (data.heights[to] - data.heights[from]) * ((middle - start) / (end - start));
			const otherHeight = other.data.heights[otherFrom] + (other.data.heights[otherTo] - other.data.heights[otherFrom]) * ((middle - otherStart) / (otherEnd - otherStart));
			if (System.Math.abs(height - otherHeight) > heightLimit) {
				continue;
			}
			const amount1 = (low - start) / (end - start);
			const amount2 = (high - start) / (end - start);
			previous = tile.addLink(polygon, previous, other.getReference(otherPolygon), edge, System.Math.min(amount1, amount2), System.Math.max(amount1, amount2));
		}
		return previous;
	}

	//==============================================================================
	// 이음 하나의 두 끝을 면에 붙이기.
	//==============================================================================
	/**
	 * @param { NavigationLinkEntry3D } entry
	 */
	#attachLink(entry) {
		const halfExtents = Vector3.create(entry.searchRadius, System.Math.max(entry.searchRadius, this.#settings.agentHeight * 0.5), entry.searchRadius);
		const filter = new NavigationQueryFilter3D();
		entry.startPoint = findNearestPoint(this, entry.start.x, entry.start.y, entry.start.z, halfExtents, filter);
		entry.endPoint = findNearestPoint(this, entry.end.x, entry.end.y, entry.end.z, halfExtents, filter);
	}

	//==============================================================================
	// 바뀐 타일에 걸친 이음을 다시 붙이기. (null 이면 모두)
	//==============================================================================
	/**
	 * @param { AABB3D | null } bounds
	 */
	#attachLinks(bounds) {
		for (const entry of this.#linkList) {
			let isTouched = bounds === null;
			for (const position of [entry.start, entry.end]) {
				if (bounds !== null && position.x + entry.searchRadius >= bounds.minX && position.x - entry.searchRadius <= bounds.maxX && position.z + entry.searchRadius >= bounds.minZ && position.z - entry.searchRadius <= bounds.maxZ) {
					isTouched = true;
				}
			}
			if (isTouched) {
				this.#attachLink(entry);
			}
		}
		this.#indexLinks();
	}

	//==============================================================================
	// 다각형에서 떠나는 이음의 표 다시 짓기.
	//==============================================================================
	#indexLinks() {
		this.#polygonLinks = new System.Map();
		for (let index = 0; index < this.#linkList.length; ++index) {
			const entry = this.#linkList[index];
			if (entry.startPoint === null || entry.endPoint === null) {
				continue;
			}
			const directionCount = entry.isBidirectional ? 2 : 1;
			for (let direction = 0; direction < directionCount; ++direction) {
				const polygon = direction === 0 ? entry.startPoint.polygon : entry.endPoint.polygon;
				const codeList = this.#polygonLinks.get(polygon);
				if (codeList === undefined) {
					this.#polygonLinks.set(polygon, [index * 2 + direction]);
				}
				else {
					codeList.push(index * 2 + direction);
				}
			}
		}
	}
}

//==============================================================================
// 위에서 보아 가운데 점이 앞뒤 점을 이은 선 위에 있는지. (앞 토막이 이음이면 거짓)
//==============================================================================
/**
 * @param { NavigationPathPoint3D } first
 * @param { NavigationPathPoint3D } middle
 * @param { NavigationPathPoint3D } last
 * @param { number } tolerance
 * @returns { boolean }
 */
function isStraight(first, middle, last, tolerance) {
	if (first.linkId !== 0) {
		return false;
	}
	const firstX = middle.position.x - first.position.x;
	const firstZ = middle.position.z - first.position.z;
	const secondX = last.position.x - first.position.x;
	const secondZ = last.position.z - first.position.z;
	const cross = firstX * secondZ - firstZ * secondX;
	const along = firstX * secondX + firstZ * secondZ;
	const lengthSquared = secondX * secondX + secondZ * secondZ;
	return along >= 0 && along <= lengthSquared && cross * cross <= tolerance * tolerance * lengthSquared;
}

//==============================================================================
// 타일 자리의 열쇠.
//==============================================================================
/**
 * @param { number } tileX
 * @param { number } tileZ
 * @returns { number }
 */
function getTileKey(tileX, tileZ) {
	return (tileX + TILE_RANGE) * (TILE_RANGE * 2) + (tileZ + TILE_RANGE);
}


//==============================================================================
// 나눠 굽기. (프레임마다 몇 토막씩, 다 구운 타일부터 메시에 놓인다)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 굽는 동안에도 메시는 그대로 쓰인다. 결과는 한 번에 구운 것과 같다.
// - 상자들에 닿는 타일만 굽는다. NavigationMeshSource3D.getBuildBounds 를 주면 전체, takeChangedBounds 를 주면 바뀐 자리만이다.
// - 상자들에 닿는 타일이 1048576 개를 넘으면 아무것도 굽지 않는다. (isTileLimitExceeded 가 참, cellSize 나 tileSize 를 키운다)
//==============================================================================
/**
 * @example <caption>한 프레임에 여덟 토막씩 굽기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const source = new Experimental.NavigationMeshSource3D();
 * source.addShape(Experimental.Box3D.makeBox(30, 0.5, 30), Vector3.create(0, -0.5, 0));
 * const mesh = new Experimental.NavigationMesh3D(new Experimental.NavigationMeshSettings3D());
 * const builder = new Experimental.NavigationMeshBuilder3D(mesh, source.getBuildBounds());
 * let frameCount = 0;
 * while (!builder.step(mesh, source, 8)) {
 * 	frameCount += 1;
 * }
 * console.log(frameCount > 0, mesh.getTileCount());
 */
export class NavigationMeshBuilder3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number[] } */ #tileList; // 구울 타일. (x, z 두 값씩, z 와 x 차례)
	/** @private @type { number } */ #tileIndex; // 지금 타일.
	/** @private @type { boolean } */ #isTileLimitExceeded; // 구울 타일이 한도를 넘었는지.
	/** @private @type { NavigationTileWork3D | null } */ #work; // 굽고 있는 타일.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { NavigationMesh3D } mesh 구울 메시.
	 * @param { AABB3D[] } boundsList 구울 자리들. (월드, 둘레의 깎는 폭까지 저절로 넓힌다)
	 */
	constructor(mesh, boundsList) {
		super();
		const settings = mesh.getSettingsReference();
		const tileLength = settings.tileSize * settings.cellSize;
		const margin = settings.getBorderSize() * settings.cellSize;
		let placeList = [];
		let visitCount = 0;
		this.#isTileLimitExceeded = false;
		const knownKeys = new System.Set();
		for (const bounds of boundsList) {
			const firstX = System.Math.max(1 - TILE_RANGE, System.Math.floor((bounds.minX - margin) / tileLength));
			const firstZ = System.Math.max(1 - TILE_RANGE, System.Math.floor((bounds.minZ - margin) / tileLength));
			const lastX = System.Math.min(TILE_RANGE - 1, System.Math.floor((bounds.maxX + margin) / tileLength));
			const lastZ = System.Math.min(TILE_RANGE - 1, System.Math.floor((bounds.maxZ + margin) / tileLength));
			if (!(firstX <= lastX) || !(firstZ <= lastZ)) {
				continue;
			}
			const rangeCount = (lastX - firstX + 1) * (lastZ - firstZ + 1);
			visitCount += rangeCount;
			if (rangeCount > MAXIMUM_BUILD_TILE_COUNT || visitCount > MAXIMUM_BUILD_VISIT_COUNT) {
				this.#isTileLimitExceeded = true;
				break;
			}
			for (let tileZ = firstZ; tileZ <= lastZ; ++tileZ) {
				for (let tileX = firstX; tileX <= lastX; ++tileX) {
					const key = getTileKey(tileX, tileZ);
					if (!knownKeys.has(key)) {
						knownKeys.add(key);
						placeList.push([tileX, tileZ]);
					}
				}
			}
			if (placeList.length > MAXIMUM_BUILD_TILE_COUNT) {
				this.#isTileLimitExceeded = true;
				break;
			}
		}
		if (this.#isTileLimitExceeded) {
			placeList = [];
		}
		placeList.sort((first, second) => first[1] !== second[1] ? first[1] - second[1] : first[0] - second[0]);
		this.#tileList = [];
		for (const place of placeList) {
			this.#tileList.push(place[0], place[1]);
		}
		this.#tileIndex = 0;
		this.#work = null;
	}

	//==============================================================================
	// 몇 토막 굽기. (한 토막은 타일 하나의 한 단계, 보통 1 밀리초 안팎)
	//==============================================================================
	/**
	 * @param { NavigationMesh3D } mesh 만들 때 준 메시.
	 * @param { NavigationMeshSource3D } source 원본. (굽는 중에 바뀌면 지금 타일을 처음부터 다시 굽는다)
	 * @param { number } stepCount 토막 수.
	 * @returns { boolean } 다 구웠으면 참.
	 */
	step(mesh, source, stepCount) {
		for (let count = 0; count < stepCount && this.#tileIndex < this.#tileList.length; ++count) {
			const tileX = this.#tileList[this.#tileIndex];
			const tileZ = this.#tileList[this.#tileIndex + 1];
			if (this.#work === null || (this.#work.phase <= 1 && this.#work.sourceRevision >= 0 && this.#work.sourceRevision !== source.getRevision())) {
				this.#work = new NavigationTileWork3D(mesh.getSettingsReference(), tileX, tileZ);
			}
			if (this.#work.step(source)) {
				mesh.installTile(tileX, tileZ, this.#work.tileData);
				this.#work = null;
				this.#tileIndex += 2;
			}
		}
		return this.#tileIndex >= this.#tileList.length;
	}

	//==============================================================================
	// 구울 타일 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 타일 수. (한도를 넘었으면 0)
	 */
	getTileCount() {
		return this.#tileList.length / 2;
	}

	//==============================================================================
	// 구울 타일이 한도를 넘었는지. (넘으면 아무것도 굽지 않는다)
	//==============================================================================
	/**
	 * @returns { boolean } 넘었으면 참.
	 */
	isTileLimitExceeded() {
		return this.#isTileLimitExceeded;
	}

	//==============================================================================
	// 진행 반환.
	//==============================================================================
	/**
	 * @returns { number } 다 구운 타일의 비. (0 부터 1)
	 */
	getProgress() {
		return this.#tileList.length === 0 ? 1 : this.#tileIndex / this.#tileList.length;
	}
}
