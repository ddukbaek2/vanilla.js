//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Quaternion } from "../base/quaternion.js";
import { Vector3 } from "../base/vector3.js";
import { SceneError3D } from "../graphics3d/sceneerror3d.js";
import { NavigationMesh3D } from "../navigation3d/navigationmesh3d.js";
import { NavigationMeshSource3D } from "../navigation3d/navigationmeshsource3d.js";
import { NavigationQueryFilter3D } from "../navigation3d/navigationquery3d.js";
import { NavigationMeshSettings3D } from "../navigation3d/navigationsettings3d.js";
import { Box3D } from "../physics3d/geometry3d.js";
import { SceneColliderReader3D, writeRecipeHash } from "./scenecolliderreader3d.js";
import { SceneHash3D } from "./scenehash3d.js";
import { isSamePlace } from "./scenephysics3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const HASH_VERSION = 1; // 굽는 셈이 바뀌면 올린다. (앞의 것으로 구운 파일이 낡은 것이 된다)
const SETTING_NAME_LIST = ["cellSize", "tileSize", "agentRadius", "agentHeight", "stepHeight", "slopeLimit", "minimumRegionArea", "edgeMaximumError", "detailSampleDistance", "detailMaximumError"];


//==============================================================================
// 씬에서 길 찾기 메시 굽기와 읽기. (유니티의 NavMeshSurface, 언리얼의 Nav Mesh Bounds 자리)
// - 물리와 같은 충돌 모양으로 원본을 채운다. 센서와, navigation.isIgnored 를 켠 물체는 뺀다.
// - 굽는 설정과 구역의 비용은 씬 파일의 navigation 에 적는다. 물체의 navigation.area 는 그 윗면의 구역 값이고, navigationVolume 은 안에 든 면의 구역을 바꾸는 상자다. (0 이면 막는다)
// - 게임은 구워 둔 파일을 loadBaked 로 읽어 굽지 않고 시작한다. 구운 뒤에 맵이 바뀌었는지는 isStale 이 안다. (구울 때의 지문이 씬 파일에 적혀 있다)
// - 나눠 읽는 씬(물체의 streaming)은 읽어 둔 구역만 보인다. 굽거나 isStale 을 부르기 앞에 Scene3D.setStreamingEnabled(false) 와 waitUntilStreamed 로 모두 읽는다. 구운 파일로 길을 찾는 것은 구역을 내려놓아도 그대로 된다.
// - 게임 중에 맵이 바뀌면 synchronize 를 부르고 getSource().takeChangedBounds() 를 NavigationMeshBuilder3D 에 주어 바뀐 타일만 다시 굽는다.
//==============================================================================
/**
 * @example <caption>씬을 굽고, 구운 것을 파일로 두고, 다시 읽어 길 찾기</caption>
 * import { NavigationPathStatus3D, Scene3D, SceneNavigation3D, Vector3 } from "./vanilla.js";
 *
 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
 * scene.setNavigationSettings({ agentRadius: 0.4, cellSize: 0.2 });
 * await scene.addObject({ name: "floor", mesh: { type: "box", width: 20, height: 1, depth: 20 }, position: [0, -0.5, 0], collider: {} });
 * await scene.addObject({ name: "wall", mesh: { type: "box", width: 1, height: 3, depth: 12 }, position: [0, 1.5, 0], collider: {} });
 * const navigation = new SceneNavigation3D(scene);
 * navigation.storeBaked(navigation.build(), "room.navigation");
 * const mesh = await navigation.loadBaked();
 * const path = mesh.findPath(Vector3.create(-5, 0, 0), Vector3.create(5, 0, 0), navigation.createQueryFilter());
 * if (navigation.isStale() || path.status !== NavigationPathStatus3D.complete) {
 * 	throw new Error("the baked mesh should be fresh and give a path around the wall");
 * }
 * scene.findObject("wall").setSettings({ position: [3, 1.5, 0] });
 * if (!navigation.isStale()) {
 * 	throw new Error("the baked mesh should be stale after the wall moved");
 * }
 * scene.destroy();
 */
export class SceneNavigation3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Scene3D } */ #scene;
	/** @private @type { SceneColliderReader3D } */ #reader;
	/** @private @type { NavigationMeshSource3D } */ #source;
	/** @private @type { Map<string, object> } */ #entryTable; // 무리의 열쇠 → { shapeKey, area, position, rotation, sourceIdList }.
	/** @private @type { string } */ #volumeKey; // 넣은 구역 상자들의 글.
	/** @private @type { Array<number> } */ #volumeIdList;
	/** @private @type { Map<string, SceneHash3D> } */ #hashTable; // 무리의 글 → 지문. (바뀌지 않은 물체의 꼭짓점을 다시 훑지 않는다)

	//==============================================================================
	// 생성. (원본은 처음 쓸 때 채운다, 구운 파일만 읽는 게임은 모양을 짓지 않는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { Scene3D } scene - 씬.
	 */
	constructor(scene) {
		super();
		this.#scene = scene;
		this.#reader = new SceneColliderReader3D(scene);
		this.#source = new NavigationMeshSource3D();
		this.#entryTable = new System.Map();
		this.#volumeKey = "";
		this.#volumeIdList = [];
		this.#hashTable = new System.Map();
	}

	//==============================================================================
	// 원본을 씬에 맞추기. (바뀐 물체만 다시 넣는다, 바뀐 자리는 원본의 takeChangedBounds 에 쌓인다)
	// - 지을 수 없는 물체가 있으면 그 이름을 적은 오류를 던지고 원본은 앞의 모습 그대로다.
	//==============================================================================
	/**
	 * @returns { number } 넣거나 옮기거나 뺀 무리의 수. (0 이면 바뀐 것이 없다)
	 */
	synchronize() {
		const { groupList, volumeList } = this.#reader.read();
		const usedList = groupList.filter((group) => SceneNavigation3D.#isUsed(group));
		const planList = [];
		const keySet = new System.Set();
		for (const group of usedList) {
			keySet.add(group.key);
			const entry = this.#entryTable.get(group.key);
			if (entry !== undefined && entry.shapeKey === group.shapeKey && entry.area === group.area) {
				if (!isSamePlace(entry.position, group.position) || !isSamePlace(entry.rotation, group.rotation)) {
					planList.push({ group: group, entry: entry, geometryList: null });
				}
				continue;
			}
			planList.push({ group: group, entry: entry, geometryList: this.#reader.readRecipes(group).map(({ recipe }) => this.#reader.createGeometry(group, recipe)) });
		}
		let changeCount = 0;
		for (const [key, entry] of [...this.#entryTable]) {
			if (!keySet.has(key)) {
				entry.sourceIdList.forEach((sourceId) => this.#source.remove(sourceId));
				this.#entryTable.delete(key);
				changeCount += 1;
			}
		}
		for (const { group, entry, geometryList } of planList) {
			changeCount += 1;
			if (geometryList === null) {
				entry.sourceIdList.forEach((sourceId) => this.#source.setTransform(sourceId, group.position, group.rotation));
				entry.position = group.position;
				entry.rotation = group.rotation;
				continue;
			}
			if (entry !== undefined) {
				entry.sourceIdList.forEach((sourceId) => this.#source.remove(sourceId));
			}
			const sourceIdList = geometryList.map((geometry) => this.#source.addShape(geometry, group.position, group.rotation, group.area));
			this.#entryTable.set(group.key, { shapeKey: group.shapeKey, area: group.area, position: group.position, rotation: group.rotation, sourceIdList: sourceIdList });
		}
		changeCount += this.#synchronizeVolumes(volumeList);
		this.#reader.releaseGeometries(new System.Set([...this.#entryTable.values()].map((entry) => entry.shapeKey)));
		return changeCount;
	}

	//==============================================================================
	// 원본 반환. (씬에 맞춘 것, NavigationMeshBuilder3D 에 준다. 게임이 제 것을 더 넣어도 된다)
	//==============================================================================
	/**
	 * @returns { NavigationMeshSource3D } 원본. (부를 때마다 씬에 맞춘다)
	 */
	getSource() {
		this.synchronize();
		return this.#source;
	}

	//==============================================================================
	// 굽는 설정 만들기. (씬 파일의 navigation, 적지 않은 칸은 NavigationMeshSettings3D 의 처음 값)
	//==============================================================================
	/**
	 * @returns { NavigationMeshSettings3D } 새 설정.
	 */
	createSettings() {
		const settings = new NavigationMeshSettings3D();
		const values = this.#readValues();
		for (const name of SETTING_NAME_LIST) {
			if (values[name] !== null && values[name] !== undefined) {
				settings[name] = values[name];
			}
		}
		return settings;
	}

	//==============================================================================
	// 찾기 필터 만들기. (씬 파일의 navigation.areas 의 비용과 막기를 건 것)
	//==============================================================================
	/**
	 * @returns { NavigationQueryFilter3D } 새 필터.
	 */
	createQueryFilter() {
		const filter = new NavigationQueryFilter3D();
		const areaList = System.Array.isArray(this.#readValues().areas) ? this.#readValues().areas : [];
		for (const area of areaList) {
			if (area.cost !== null && area.cost !== undefined) {
				filter.setAreaCost(area.index, area.cost);
			}
			filter.setAreaBlocked(area.index, area.isBlocked === true);
		}
		return filter;
	}

	//==============================================================================
	// 한 번에 굽기. (큰 맵은 화면이 멈추니 NavigationMeshBuilder3D 로 나눠 굽는다)
	//==============================================================================
	/**
	 * @returns { NavigationMesh3D } 구운 메시.
	 */
	build() {
		return NavigationMesh3D.build(this.createSettings(), this.getSource());
	}

	//==============================================================================
	// 구운 메시를 씬에 담기. (바이트를 그 경로의 파일로 두고, 경로와 지금 지문을 씬 파일의 navigation 에 적는다)
	// - 저장할 때 돌려준 바이트를 씬 파일 옆의 그 경로에 쓰고, 씬은 toJsonText 로 쓴다.
	//==============================================================================
	/**
	 * @param { NavigationMesh3D } mesh - 구운 메시.
	 * @param { string | null } file - 씬 파일에서 본 경로. (null 이면 적혀 있던 경로, 없으면 던진다)
	 * @returns { Uint8Array } 파일로 쓸 바이트.
	 */
	storeBaked(mesh, file = null) {
		const path = file !== null ? file : this.#readValues().file;
		if (typeof path !== "string") {
			throw new SceneError3D("navigationFileMissing", "Scene3D: 구운 길 찾기 메시를 둘 파일의 경로가 없다. (storeBaked 의 file 이나 씬 파일의 navigation.file)", { pathList: ["navigation.file"] });
		}
		const bytes = mesh.toBytes();
		this.#scene.setNavigationSettings({ file: path, sourceHash: this.computeSourceHash() });
		this.#scene.setFileBytes(path, bytes);
		return bytes;
	}

	//==============================================================================
	// 구운 파일 읽기. (씬 파일의 navigation.file, 게임은 굽지 않고 이것으로 시작한다)
	//==============================================================================
	/**
	 * @returns { Promise<NavigationMesh3D | null> } 메시. (파일을 적지 않았으면 null, 읽지 못하거나 깨진 파일이면 거절된다)
	 */
	async loadBaked() {
		const file = this.#readValues().file;
		if (file === null || file === undefined) {
			return null;
		}
		const mesh = NavigationMesh3D.fromBytes(await this.#scene.readFileBytes(file));
		if (mesh === null) {
			throw new SceneError3D("navigationUnreadable", `Scene3D: 구운 길 찾기 메시 ${file} 을(를) 읽지 못했다. (꼴이 아니거나 깨졌다)`, { pathList: [file] });
		}
		return mesh;
	}

	//==============================================================================
	// 구운 뒤에 맵이 바뀌었는지. (충돌 모양, 자리, 구역, 굽는 설정 가운데 하나라도 다르면 참, 구운 적이 없어도 참)
	// - 물체의 이름과 차례, 재질, 마찰, 구역의 비용은 메시를 바꾸지 않아 보지 않는다.
	//==============================================================================
	/**
	 * @returns { boolean } 다시 구워야 하면 참.
	 */
	isStale() {
		return this.#readValues().sourceHash !== this.computeSourceHash();
	}

	//==============================================================================
	// 지금 씬의 지문. (굽는 데 드는 것 모두, 두 엔진이 같은 글이다)
	//==============================================================================
	/**
	 * @returns { string } 16 진수 열여섯 글자.
	 */
	computeSourceHash() {
		const { groupList, volumeList } = this.#reader.read();
		const hash = new SceneHash3D();
		const usedTable = new System.Map();
		hash.addInteger(HASH_VERSION);
		const settings = this.createSettings();
		SETTING_NAME_LIST.forEach((name) => hash.addNumber(settings[name]));
		for (const volume of volumeList) {
			hash.addNumbers([volume.position.x, volume.position.y, volume.position.z, volume.rotation.x, volume.rotation.y, volume.rotation.z, volume.rotation.w]);
			hash.addInteger(volume.area);
			writeRecipeHash(hash, volume.recipe);
		}
		for (const group of groupList) {
			if (!SceneNavigation3D.#isUsed(group)) {
				continue;
			}
			// 심은 것은 하나마다 더해 심은 차례를 보지 않는다.
			let shapeHash = this.#hashTable.get(group.shapeKey);
			if (shapeHash === undefined) {
				shapeHash = new SceneHash3D();
				for (const { recipe } of this.#reader.readRecipes(group)) {
					const recipeHash = new SceneHash3D();
					writeRecipeHash(recipeHash, recipe);
					shapeHash.merge(recipeHash);
				}
			}
			usedTable.set(group.shapeKey, shapeHash);
			const groupHash = new SceneHash3D();
			groupHash.addInteger(shapeHash.getFirst());
			groupHash.addInteger(shapeHash.getSecond());
			groupHash.addNumbers([group.position.x, group.position.y, group.position.z, group.rotation.x, group.rotation.y, group.rotation.z, group.rotation.w]);
			groupHash.addInteger(group.area);
			hash.merge(groupHash);
		}
		this.#hashTable = usedTable;
		return hash.toText();
	}

	//==============================================================================
	// 길 찾기에 드는 무리인지. (센서와 뺀 물체가 아닌 것)
	//==============================================================================
	static #isUsed(group) {
		return !group.settings.isSensor && !group.isIgnored;
	}

	//==============================================================================
	// 씬 파일의 navigation. (적지 않았으면 빈 객체)
	//==============================================================================
	#readValues() {
		const values = this.#scene.getNavigationSettings();
		return values !== null ? values : {};
	}

	//==============================================================================
	// 구역 상자 맞추기. (겹치면 뒤의 것이 이기니 하나라도 바뀌면 문서의 차례로 모두 다시 넣는다)
	//==============================================================================
	#synchronizeVolumes(volumeList) {
		const volumeKey = volumeList.map((volume) => [volume.shapeKey, volume.area, volume.position.x, volume.position.y, volume.position.z, volume.rotation.x, volume.rotation.y, volume.rotation.z, volume.rotation.w].join("|")).join("\n");
		if (volumeKey === this.#volumeKey) {
			return 0;
		}
		this.#volumeIdList.forEach((sourceId) => this.#source.remove(sourceId));
		this.#volumeIdList = volumeList.map((volume) => {
			const [halfWidth, halfHeight, halfDepth] = volume.recipe.halfExtents;
			return this.#source.addAreaVolume(Box3D.makeOffsetBox(halfWidth, halfHeight, halfDepth, Vector3.create(...volume.recipe.center), Quaternion.create(0, 0, 0, 1)), volume.position, volume.rotation, volume.area);
		});
		this.#volumeKey = volumeKey;
		return 1;
	}
}
