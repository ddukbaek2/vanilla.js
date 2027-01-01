//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Quaternion } from "../../src/base/quaternion.js";
import { Vector3 } from "../../src/base/vector3.js";
import { joinScenePath } from "../../src/graphics3d/scene3ddocument.js";
import { NavigationMesh3D, NavigationMeshBuilder3D } from "../../src/navigation3d/navigationmesh3d.js";
import { BodyDefinition3D } from "../../src/physics3d/body3d.js";
import { PhysicsDebugDraw3D } from "../../src/physics3d/physicsdebugdraw3d.js";
import { PhysicsWorld3D } from "../../src/physics3d/physicsworld3d.js";
import { ShapeDefinition3D } from "../../src/physics3d/shape3d.js";
import { SceneColliderReader3D } from "../../src/scenecollision3d/scenecolliderreader3d.js";
import { SceneNavigation3D } from "../../src/scenecollision3d/scenenavigation3d.js";
import { readList, readValue } from "./scenedata.js";
import { readErrorText } from "./viewertext.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const NAVIGATION_FILE_NAME = "level.navigation"; // 처음 구울 때의 파일 이름.
const COLLIDER_COLOR = [0.42, 0.95, 0.55, 0.85];
const SELECTED_COLLIDER_COLOR = [1, 0.82, 0.36, 1];
const SENSOR_COLOR = [0.36, 0.86, 1, 0.85];
const VOLUME_COLOR = [1, 0.5, 0.86, 0.95];
const STREAMING_COLOR = [0.45, 0.8, 1, 0.95];
const NAVIGATION_FILL_COLOR = [0.16, 0.52, 1, 0.3];
const NAVIGATION_EDGE_COLOR = [0.5, 0.78, 1, 0.45];
const NAVIGATION_WALL_COLOR = [0.86, 0.95, 1, 0.95];
// 1 번이 아닌 구역의 면. (번호를 차례로 돌려 쓴다)
const AREA_FILL_COLOR_LIST = [[1, 0.62, 0.16, 0.36], [0.76, 0.4, 1, 0.36], [0.2, 0.86, 0.62, 0.36], [1, 0.36, 0.42, 0.36], [0.95, 0.9, 0.3, 0.36]];
const NAVIGATION_LIFT = 0.08; // 땅에 묻히지 않게 띄우는 높이. (미터)
const LINE_MILLISECONDS = 8; // 한 프레임에 충돌 선을 짓는 시간.
const BAKE_MILLISECONDS = 12; // 한 프레임에 굽는 시간.
const TERRAIN_LINE_COUNT = 96; // 지형에 긋는 가로줄과 세로줄의 수.


//==============================================================================
// 에디터의 충돌과 길 찾기. (겹쳐 보이는 선과 면, 나눠 굽기)
// - 씬의 충돌 칸을 엔진과 같은 읽개로 읽어 물체마다 선을 짓는다. 바뀐 물체만 다시 짓고, 많은 것은 여러 프레임에 나눠 짓는다.
// - 굽는 동안에도 고칠 수 있다. 굽는 데 드는 것을 고쳤으면 처음부터 다시 굽는다. (앞뒤가 섞인 메시가 남지 않게)
//==============================================================================
export class CollisionView {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { SceneDocument } */ #document;
	/** @private @type { object } */ #handlers; // { changed, baked ({ bytes, sourceHash, tileCount, polygonCount, seconds }), failed (까닭의 글 이름이나 오류) }.
	/** @private @type { Scene3D | null } */ #scene; // 읽개가 보는 씬.
	/** @private @type { SceneColliderReader3D | null } */ #reader;
	/** @private @type { SceneNavigation3D | null } */ #navigation;
	/** @private @type { boolean } */ #isColliderShown;
	/** @private @type { boolean } */ #isNavigationShown;
	/** @private @type { boolean } */ #isDirty; // 씬이 바뀌어 다시 읽어야 하는지.
	/** @private @type { boolean } */ #isHashDirty;
	/** @private @type { Array<object> } */ #groupList;
	/** @private @type { Array<object> } */ #volumeList;
	/** @private @type { Map<string, Error> } */ #errorTable; // 충돌을 짓지 못한 물체의 이름 → 까닭. (SceneError3D)
	/** @private @type { Map<string, Float32Array> } */ #lineTable; // 무리의 shapeKey → 선의 점들.
	/** @private @type { Map<string, object> } */ #failedTable; // 짓지 못한 shapeKey → 까닭.
	/** @private @type { PhysicsWorld3D } */ #scratchWorld; // 모양 하나씩 선으로 바꿀 때 쓰는 빈 세계.
	/** @private @type { Uint8Array | null } */ #meshBytes; // 읽은 구운 파일.
	/** @private @type { NavigationMesh3D | null } */ #mesh;
	/** @private @type { Array<object> | null } */ #meshItemList; // 길 찾기 메시의 면과 선.
	/** @private @type { boolean } */ #isStale;
	/** @private @type { object | null } */ #bake; // 굽는 중인 것. ({ mesh, builder, source, sourceHash, startTime, isDisturbed })

	/**
	 * @param { SceneDocument } document - 고치고 있는 씬.
	 * @param { object } handlers - { changed (칸과 단추를 맞출 때), baked (다 구웠을 때), failed (오류) }.
	 */
	constructor(document, handlers) {
		this.#document = document;
		this.#handlers = handlers;
		this.#isColliderShown = false;
		this.#isNavigationShown = false;
		this.#scratchWorld = new PhysicsWorld3D();
		this.#volumeList = [];
		this.#useScene(null);
	}

	//==============================================================================
	// 볼 씬 바꾸기. (앞 씬에서 지은 것은 모두 버린다)
	//==============================================================================
	#useScene(scene) {
		this.#scene = scene;
		this.#reader = scene !== null ? new SceneColliderReader3D(scene) : null;
		this.#navigation = scene !== null ? new SceneNavigation3D(scene) : null;
		this.#isDirty = true;
		this.#isHashDirty = true;
		this.#groupList = [];
		this.#volumeList = [];
		this.#errorTable = new System.Map();
		this.#lineTable = new System.Map();
		this.#failedTable = new System.Map();
		this.#meshBytes = null;
		this.#mesh = null;
		this.#meshItemList = null;
		this.#isStale = false;
		this.#bake = null;
	}

	//==============================================================================
	// 씬이 바뀐 것 알리기.
	//==============================================================================
	markChanged() {
		if (this.#document.getScene() !== this.#scene) {
			this.#useScene(this.#document.getScene());
		}
		this.#isDirty = true;
		this.#isHashDirty = true;
		if (this.#bake !== null) {
			this.#bake.isDisturbed = true;
		}
	}

	isColliderShown() {
		return this.#isColliderShown;
	}

	setColliderShown(isShown) {
		this.#isColliderShown = isShown;
	}

	isNavigationShown() {
		return this.#isNavigationShown;
	}

	setNavigationShown(isShown) {
		this.#isNavigationShown = isShown;
	}

	//==============================================================================
	// 충돌을 짓지 못한 까닭. (물체의 이름, 지금 언어의 글, 지을 수 있으면 null)
	//==============================================================================
	readError(name) {
		this.#readGroups();
		const error = this.#errorTable.get(name);
		return error !== undefined ? readErrorText(error) : null;
	}

	//==============================================================================
	// 물체의 충돌 모양의 종류. (적지 않은 type 이 무엇으로 정해졌는지, 충돌이 없거나 짓지 못하면 null)
	//==============================================================================
	readShapeKind(name) {
		this.#readGroups();
		const group = this.#groupList.find((entry) => entry.key === name);
		return group !== undefined ? group.recipe.kind : null;
	}

	//==============================================================================
	// 모형에서 잰 크기. (크기를 손으로 적기 시작할 때의 값)
	//==============================================================================
	readFittedValues(name, type) {
		return this.#reader !== null ? this.#reader.readFittedValues(name, type) : null;
	}

	//==============================================================================
	// 충돌 모양의 수. (프리팹 안의 것과 심은 것까지)
	//==============================================================================
	countShapes() {
		this.#readGroups();
		return this.#groupList.reduce((count, group) => count + (group.cell !== null ? group.cell.ids.length : 1), 0);
	}

	//==============================================================================
	// 씬의 충돌 칸 읽기. (바뀌었을 때만, 붓질하는 동안에는 앞에 읽은 것을 쓴다)
	//==============================================================================
	#readGroups() {
		if (!this.#isDirty || this.#reader === null || this.#document.isTerrainStroking() || this.#document.isFoliageStroking()) {
			return;
		}
		this.#isDirty = false;
		const errorList = [];
		const { groupList, volumeList } = this.#reader.read(errorList);
		this.#groupList = groupList;
		this.#volumeList = volumeList;
		this.#errorTable = new System.Map(errorList.map(({ name, error }) => [name, error]));
		const usedKeySet = new System.Set(groupList.map((group) => group.shapeKey));
		for (const table of [this.#lineTable, this.#failedTable]) {
			for (const key of [...table.keys()]) {
				if (!usedKeySet.has(key)) {
					table.delete(key);
				}
			}
		}
		for (const group of groupList) {
			if (group.recipe !== null && (group.recipe.kind === "convexHull" || group.recipe.kind === "triangleMesh") && !this.#lineTable.has(group.shapeKey) && !this.#failedTable.has(group.shapeKey)) {
				try {
					this.#reader.createGeometry(group, group.recipe); // 지을 수 있는지. (지은 것은 읽개가 쥐고 있다가 선을 그을 때 쓴다)
				}
				catch (error) {
					this.#failedTable.set(group.shapeKey, error);
				}
			}
			if (this.#failedTable.has(group.shapeKey)) {
				this.#errorTable.set(group.key, this.#failedTable.get(group.shapeKey));
			}
		}
		this.#reader.releaseGeometries(usedKeySet);
	}

	//==============================================================================
	// 한 프레임. (굽는 중이면 이어 굽는다)
	//==============================================================================
	update() {
		if (this.#bake !== null) {
			this.#stepBake();
		}
	}

	//==============================================================================
	// 겹쳐 그릴 것. (viewportrenderer 의 drawShapes 에 준다)
	//==============================================================================
	readShapeItems() {
		const itemList = [];
		const selectedNameSet = new System.Set(this.#document.getSelectedObjectNameList());
		const isVolumeRead = this.#isColliderShown || this.#isNavigationShown || readList(this.#document.getData(), "objects").some((object) => object.navigationVolume !== undefined && selectedNameSet.has(object.name));
		if (isVolumeRead) {
			this.#readGroups();
		}
		if (this.#isColliderShown) {
			const layout = this.#document.getLayout();
			const isSelected = (name) => {
				const rootName = layout.findObject(name) !== null ? name : name.split("/")[0]; // 프리팹 안의 것은 놓은 물체를 따른다.
				return selectedNameSet.has(rootName);
			};
			const endTime = System.performance.now() + LINE_MILLISECONDS;
			for (const group of this.#groupList) {
				let positions = this.#lineTable.get(group.shapeKey);
				if (positions === undefined && !this.#failedTable.has(group.shapeKey) && System.performance.now() < endTime) {
					positions = this.#createLines(group);
					this.#lineTable.set(group.shapeKey, positions);
				}
				if (positions !== undefined && positions.length > 0) {
					const color = isSelected(group.object.getName()) ? SELECTED_COLLIDER_COLOR : (group.settings.isSensor ? SENSOR_COLOR : COLLIDER_COLOR);
					itemList.push({ positions: positions, matrix: composeMatrix(group.position, group.rotation), color: group.recipe !== null && group.recipe.kind === "heightField" ? [...color.slice(0, 3), color[3] * 0.45] : color, isFilled: false });
				}
			}
		}
		if (isVolumeRead) {
			for (const volume of this.#volumeList) {
				if (this.#isColliderShown || this.#isNavigationShown || selectedNameSet.has(volume.key)) {
					itemList.push({ positions: this.#readVolumeLines(volume), matrix: composeMatrix(volume.position, volume.rotation), color: VOLUME_COLOR, isFilled: false });
				}
			}
		}
		// 고른 구역의 나눠 읽는 상자.
		for (const object of readList(this.#document.getData(), "objects")) {
			if (selectedNameSet.has(object.name) && object.streaming !== undefined && object.streaming.size !== undefined) {
				const { center, size } = object.streaming;
				itemList.push({ positions: createBoxLines(center !== undefined ? center : [0, 0, 0], size.map((length) => length * 0.5)), matrix: this.#document.getLayout().getWorldMatrix(object.name), color: STREAMING_COLOR, isFilled: false });
			}
		}
		if (this.#isNavigationShown && this.readMesh() !== null) {
			if (this.#meshItemList === null) {
				this.#meshItemList = createMeshItems(this.#mesh);
			}
			itemList.push(...this.#meshItemList);
		}
		return itemList;
	}

	#readVolumeLines(volume) {
		let positions = volume.lines; // 구역은 읽을 때마다 새로 만들어져 여기에 쥐어도 묵지 않는다.
		if (positions === undefined) {
			positions = createBoxLines(volume.recipe.center, volume.recipe.halfExtents);
			volume.lines = positions;
		}
		return positions;
	}

	//==============================================================================
	// 무리 하나의 선. (무리의 좌표)
	//==============================================================================
	#createLines(group) {
		if (group.recipe !== null && group.recipe.kind === "heightField") {
			return createTerrainLines(group.recipe.entry.data);
		}
		try {
			const world = this.#scratchWorld;
			const bodyId = world.createBody(new BodyDefinition3D());
			const definition = new ShapeDefinition3D();
			definition.isMassUpdated = false;
			this.#reader.readRecipes(group).forEach(({ recipe }) => world.createShape(bodyId, definition, this.#reader.createGeometry(group, recipe)));
			const positions = composeLinePositions(PhysicsDebugDraw3D.buildLines(world));
			world.destroyBody(bodyId);
			return positions;
		}
		catch (error) {
			this.#scratchWorld = new PhysicsWorld3D();
			this.#failedTable.set(group.shapeKey, error);
			return new System.Float32Array(0);
		}
	}

	//==============================================================================
	// 씬에 적힌 구운 메시. (적지 않았거나 파일이 없거나 깨졌으면 null)
	//==============================================================================
	readMesh() {
		const file = readValue(this.#document.getData(), ["navigation", "file"]);
		const bytes = typeof file === "string" ? this.#document.getFileBytes(joinScenePath("", file)) : null;
		if (bytes !== this.#meshBytes) {
			this.#meshBytes = bytes;
			this.#mesh = bytes !== null ? NavigationMesh3D.fromBytes(bytes) : null;
			this.#meshItemList = null;
		}
		return this.#mesh;
	}

	//==============================================================================
	// 구운 것의 상태. ("none", "missing" 파일이 없거나 깨짐, "stale" 낡음, "fresh")
	//==============================================================================
	readBakeState() {
		const navigation = this.#document.getData().navigation;
		if (navigation === undefined || navigation === null || typeof navigation.file !== "string") {
			return "none";
		}
		if (this.readMesh() === null) {
			return "missing";
		}
		if (this.#isHashDirty && this.#navigation !== null && !this.#document.isInteracting() && !this.#document.isTerrainStroking() && !this.#document.isFoliageStroking()) {
			this.#isHashDirty = false;
			try {
				this.#isStale = this.#navigation.isStale();
			}
			catch (error) {
				this.#isStale = true; // 지을 수 없는 충돌이 생겼다. (그 까닭은 물체의 칸에 뜬다)
			}
		}
		return this.#isStale ? "stale" : "fresh";
	}

	//==============================================================================
	// 굽기 시작. (이미 굽는 중이면 처음부터 다시)
	//==============================================================================
	startBake() {
		if (this.#document.getScene() !== this.#scene) {
			this.markChanged();
		}
		this.#bake = null;
		try {
			this.#navigation = new SceneNavigation3D(this.#scene);
			const sourceHash = this.#navigation.computeSourceHash();
			const source = this.#navigation.getSource();
			const mesh = new NavigationMesh3D(this.#navigation.createSettings());
			const builder = new NavigationMeshBuilder3D(mesh, source.getBuildBounds());
			if (builder.isTileLimitExceeded()) {
				this.#handlers.failed("bakeTooLarge");
				return;
			}
			if (builder.getTileCount() === 0) {
				this.#handlers.failed("bakeEmpty");
				return;
			}
			this.#bake = { mesh: mesh, builder: builder, source: source, sourceHash: sourceHash, startTime: System.performance.now(), isDisturbed: false };
			this.#handlers.changed();
		}
		catch (error) {
			this.#handlers.failed(error);
		}
	}

	cancelBake() {
		this.#bake = null;
		this.#handlers.changed();
	}

	isBaking() {
		return this.#bake !== null;
	}

	getBakeProgress() {
		return this.#bake !== null ? this.#bake.builder.getProgress() : 1;
	}

	#stepBake() {
		const bake = this.#bake;
		if (this.#document.isInteracting() || this.#document.isTerrainStroking() || this.#document.isFoliageStroking()) {
			bake.isDisturbed = true; // 손을 뗀 뒤에 잇는다.
			return;
		}
		if (bake.isDisturbed) {
			bake.isDisturbed = false;
			let sourceHash = "";
			try {
				sourceHash = this.#navigation.computeSourceHash();
			}
			catch (error) {
				this.#bake = null;
				this.#handlers.changed();
				this.#handlers.failed(error);
				return;
			}
			if (sourceHash !== bake.sourceHash) {
				this.startBake();
				return;
			}
		}
		const endTime = System.performance.now() + BAKE_MILLISECONDS;
		let isFinished = false;
		while (!isFinished && System.performance.now() < endTime) {
			isFinished = bake.builder.step(bake.mesh, bake.source, 1);
		}
		if (isFinished) {
			this.#bake = null;
			this.#handlers.baked({ bytes: bake.mesh.toBytes(), sourceHash: bake.sourceHash, tileCount: bake.mesh.getTileCount(), polygonCount: bake.mesh.getPolygonCount(), seconds: (System.performance.now() - bake.startTime) / 1000 });
		}
		this.#handlers.changed();
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 자리와 돌림의 행렬. (열 차례)
//==============================================================================
export function composeMatrix(position, rotation) {
	const { x, y, z, w } = rotation;
	return new System.Float32Array([
		1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
		2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
		2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
		position.x, position.y, position.z, 1,
	]);
}

//==============================================================================
// 선분들의 점을 한 줄로.
//==============================================================================
export function composeLinePositions(lineList) {
	const positions = new System.Float32Array(lineList.length * 6);
	lineList.forEach(({ start, end }, index) => positions.set([start.x, start.y, start.z, end.x, end.y, end.z], index * 6));
	return positions;
}

//==============================================================================
// 상자의 모서리 선.
//==============================================================================
function createBoxLines(center, halfExtents) {
	const corners = System.Array.from({ length: 8 }, (item, corner) => [0, 1, 2].map((axis) => center[axis] + ((corner >> axis) & 1 ? 1 : -1) * halfExtents[axis]));
	return new System.Float32Array([[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]].flatMap(([first, second]) => [...corners[first], ...corners[second]]));
}

//==============================================================================
// 지형의 선. (줄의 수만 줄이고 줄마다 모든 점을 지나 땅에 붙는다, 양옆의 칸이 모두 뚫린 자리는 비운다)
//==============================================================================
function createTerrainLines(terrainData) {
	const resolution = terrainData.getResolution();
	const heights = terrainData.getHeights();
	const [cellWidth, cellDepth] = [terrainData.getCellWidth(), terrainData.getCellDepth()];
	const step = System.Math.max(1, System.Math.ceil((resolution - 1) / TERRAIN_LINE_COUNT));
	const rowList = [];
	for (let row = 0; row < resolution - 1; row += step) {
		rowList.push(row);
	}
	rowList.push(resolution - 1);
	const positions = new System.Float32Array(rowList.length * (resolution - 1) * 12);
	let offset = 0;
	const add = (x, z) => {
		positions[offset] = x * cellWidth;
		positions[offset + 1] = heights[z * resolution + x];
		positions[offset + 2] = z * cellDepth;
		offset += 3;
	};
	const isSolid = (x, z) => x >= 0 && z >= 0 && x < resolution - 1 && z < resolution - 1 && !terrainData.isHole(x, z);
	for (const row of rowList) {
		for (let index = 0; index < resolution - 1; ++index) {
			if (isSolid(index, row) || isSolid(index, row - 1)) {
				add(index, row);
				add(index + 1, row);
			}
			if (isSolid(row, index) || isSolid(row - 1, index)) {
				add(row, index);
				add(row, index + 1);
			}
		}
	}
	return offset === positions.length ? positions : positions.slice(0, offset);
}

//==============================================================================
// 길 찾기 메시의 면과 선. (구역마다 다른 색, 걸을 수 있는 끝은 밝게)
//==============================================================================
function createMeshItems(mesh) {
	const fillTable = new System.Map(); // 구역 → 세모의 점들.
	const edgeList = [];
	const wallList = [];
	const readDetail = (tile, point) => point >= 0 ? [tile.vertices[point], tile.vertices[point + 1], tile.vertices[point + 2]] : [tile.detailVertices[-1 - point], tile.detailVertices[-point], tile.detailVertices[1 - point]];
	for (const tile of mesh.getSortedTiles()) {
		const { data, vertices } = tile;
		for (let polygon = 0; polygon < data.polygonCount; ++polygon) {
			const area = data.polygonAreas[polygon];
			if (!fillTable.has(area)) {
				fillTable.set(area, []);
			}
			const fillList = fillTable.get(area);
			for (let index = data.detailTriangleStarts[polygon] * 3; index < data.detailTriangleStarts[polygon + 1] * 3; ++index) {
				const [x, y, z] = readDetail(tile, tile.getDetailPoint(polygon, data.detailTriangles[index]));
				fillList.push(x, y + NAVIGATION_LIFT, z);
			}
			for (let edge = data.polygonStarts[polygon]; edge < data.polygonStarts[polygon + 1]; ++edge) {
				const neighbor = data.polygonNeighbors[edge];
				if (neighbor > polygon) {
					continue;
				}
				const from = data.polygonVertices[edge] * 3;
				const to = data.polygonVertices[tile.getNextIndex(polygon, edge)] * 3;
				(neighbor === -1 ? wallList : edgeList).push(vertices[from], vertices[from + 1] + NAVIGATION_LIFT, vertices[from + 2], vertices[to], vertices[to + 1] + NAVIGATION_LIFT, vertices[to + 2]);
			}
		}
	}
	const matrix = composeMatrix(Vector3.create(0, 0, 0), Quaternion.create(0, 0, 0, 1));
	return [
		...System.Array.from(fillTable, ([area, list]) => ({ positions: new System.Float32Array(list), matrix: matrix, color: area <= 1 ? NAVIGATION_FILL_COLOR : AREA_FILL_COLOR_LIST[(area - 2) % AREA_FILL_COLOR_LIST.length], isFilled: true })),
		{ positions: new System.Float32Array(edgeList), matrix: matrix, color: NAVIGATION_EDGE_COLOR, isFilled: false },
		{ positions: new System.Float32Array(wallList), matrix: matrix, color: NAVIGATION_WALL_COLOR, isFilled: false },
	].filter((item) => item.positions.length > 0);
}
